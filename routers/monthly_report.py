"""Monthly report export for the contract manager (docs/operacao/relatorio-mensal.md)."""

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from io import BytesIO
import json
import logging
from pathlib import Path
from typing import Any, Callable, Dict, List, Mapping, Optional, Tuple

from fastapi import APIRouter, Query
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

import openpyxl

from core.errors import DomainBusyError, DomainError, DomainValidationError
from core.integrity import AtomicFileTransaction
from domains.sebrae_dashboard import DashboardInvalido
from domains.monthly_report import (
    ReportMonth,
    build_monthly_report,
    build_monthly_report_workbook,
    build_trends,
    parse_report_month,
    report_filename,
    sebrae_tickets_section,
)

logger = logging.getLogger(__name__)


class TempoMedioOs(BaseModel):
    media_dias: Optional[float]
    encerradas: int
    encerradas_sem_data: int
    media_dias_anterior: Optional[float]
    encerradas_anterior: int


class PontoSemAcesso(BaseModel):
    horario: str
    data: str
    total: int


class SemAcesso7Dias(BaseModel):
    pontos: List[PontoSemAcesso]
    historico_desde: Optional[str]


class TendenciasRelatorioMensal(BaseModel):
    dias: int
    inicio: str
    data_corte: str
    tempo_medio_os: TempoMedioOs
    sem_acesso_7_dias: SemAcesso7Dias


@dataclass(frozen=True)
class MonthlyReportServices:
    # (equipment entries, stats) from the official EquipamentosDetalhes cache.
    inventory_snapshot: Callable[[], Tuple[List[Dict[str, Any]], Dict[str, Any]]]
    load_comparison_history: Callable[[], List[Dict[str, Any]]]
    comparison_history_for_display: Callable[[Dict[str, Any]], Dict[str, Any]]
    ticket_report_path: Callable[[], Path]
    today: Callable[[], date] = date.today
    now: Callable[[], datetime] = datetime.now
    # Sources of the Chamados tab (F5) for the data route only; None = no Dashboard imported.
    sebrae_sources: Callable[[], Optional[Dict[str, Any]]] = lambda: None
    # Série normalizada -> notebook/Mac do Sebrae; tira essas séries da tendência de sem acesso. Vazio: nada sai.
    cadastro_sebrae: Callable[[], Mapping[str, bool]] = dict


def _read_ticket_report(path: Path) -> Dict[str, Any]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        raise DomainBusyError("O acompanhamento de chamados não pôde ser lido.") from None
    if not isinstance(data, dict):
        raise DomainBusyError("O acompanhamento de chamados está inválido.")
    return data


def _build_report(services: MonthlyReportServices, month: ReportMonth) -> Dict[str, Any]:
    equipment, stats = services.inventory_snapshot()
    if not equipment:
        raise DomainBusyError("A base oficial EquipamentosDetalhes não está carregada.")
    return build_monthly_report(
        month,
        equipment=equipment,
        stats=stats,
        comparison_history=services.load_comparison_history(),
        comparison_display=services.comparison_history_for_display,
        ticket_report=_read_ticket_report(services.ticket_report_path()),
        generated_at=services.now(),
    )


def _sebrae_section(services: MonthlyReportServices, month: ReportMonth) -> Optional[Dict[str, Any]]:
    """Monthly count of the F5 tickets; a failure is reported in the section and never blocks the report."""
    try:
        sources = services.sebrae_sources()
        return None if sources is None else sebrae_tickets_section(sources, month)
    except DomainError as error:
        return {"erro": str(error.detail)}
    except DashboardInvalido as error:  # its message is written for the user
        return {"erro": str(error)}
    except Exception as error:  # noqa: BLE001 - any read failure of the F5 files stays inside this section
        logger.warning("Chamados (F5) fora do relatório mensal: %s", type(error).__name__)
        return {"erro": "Não foi possível ler os chamados da aba Chamados (F5)."}


def _build_workbook(services: MonthlyReportServices, month: ReportMonth) -> Tuple[BytesIO, str]:
    return build_monthly_report_workbook(_build_report(services, month))


def previous_report_month(today: date) -> ReportMonth:
    last_day = today.replace(day=1) - timedelta(days=1)
    return ReportMonth(last_day.year, last_day.month)


def _validate_workbook(path: Path) -> None:
    # Opened as a stream: the staged temp file does not carry the .xlsx extension.
    with path.open("rb") as handle:
        openpyxl.load_workbook(handle, read_only=True).close()


def generate_previous_month_report(
    services: MonthlyReportServices,
    reports_dir: Path,
    transaction_root: Path,
) -> Optional[Path]:
    """Save last month's report once; returns the new file, or None when nothing was written.

    An existing file is never replaced. Without the official base the run is skipped and the
    next check tries again, so the report is never saved with an empty inventory.
    """
    month = previous_report_month(services.today())
    target = reports_dir / report_filename(month)
    if target.exists():
        return None
    try:
        output, _filename = _build_workbook(services, month)
    except DomainBusyError as error:
        logger.info("Relatório mensal de %s adiado: %s", month.key, error)
        return None
    reports_dir.mkdir(parents=True, exist_ok=True)
    with AtomicFileTransaction(transaction_root, [target]) as transaction:
        # Re-checked under the lock: another process may have saved it meanwhile.
        if target.exists():
            return None
        transaction.stage_bytes(target, output.getvalue(), _validate_workbook)
        transaction.commit()
    logger.info("Relatório mensal de %s gerado automaticamente em %s.", month.key, target.name)
    return target


def create_monthly_report_router(services: MonthlyReportServices) -> APIRouter:
    router = APIRouter()

    @router.get("/api/relatorio-mensal/dados")
    def dados_relatorio_mensal(mes: str = Query(..., max_length=7)) -> Dict[str, Any]:
        month = parse_report_month(mes, services.today())
        report = _build_report(services, month)
        report["mes"] = {
            "year": month.year, "month": month.month, "key": month.key, "label": month.label,
            "parcial": month.is_partial, "data_corte": month.end.isoformat(),
        }
        report["sebrae"] = _sebrae_section(services, month)
        return jsonable_encoder(report)

    @router.get("/api/relatorio-mensal/tendencias", response_model=TendenciasRelatorioMensal)
    def tendencias_relatorio_mensal(dias: int = Query(...)) -> Dict[str, Any]:
        if dias not in (30, 90):
            raise DomainValidationError("O período deve ser de 30 ou 90 dias.", status_code=422)
        return build_trends(
            dias=dias,
            today=services.today(),
            comparison_history=services.load_comparison_history(),
            ticket_report=_read_ticket_report(services.ticket_report_path()),
            cadastro_sebrae=services.cadastro_sebrae(),
        )

    @router.get("/api/relatorio-mensal")
    def exportar_relatorio_mensal(mes: str = Query(..., max_length=7)) -> StreamingResponse:
        month = parse_report_month(mes, services.today())
        output, filename = _build_workbook(services, month)
        return StreamingResponse(
            output,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    return router
