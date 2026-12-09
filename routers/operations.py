"""Operational views over saved comparison history and service tickets."""

import json
from datetime import datetime, timezone
import logging
from io import BytesIO
from pathlib import Path
from typing import Annotated, Any, Callable, Dict, List, Literal, Optional, Sequence, Tuple

from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from core.errors import DomainBusyError, DomainError
from core.logging_setup import redact_reference
from domains import ticket_import
from domains.alias_changes import validate_equipment_serial
from domains import equipment_dossier
from domains.busca_chamados_os import buscar_chamados, buscar_os, descricoes_oracle
from domains.equipment_dossier import DossierSources, build_os_section, build_timeline, current_orders, empty_os_section
from domains.history_insights import compare_updates, is_restoration, latest_update, pending_rows
from domains.history_annotations import (
    MAX_ANNOTATION_LENGTH,
    annotation_view,
    sync_history_annotation,
    load_history_annotations,
)
from domains.ticket_import import (
    MAX_TICKET_WORKBOOK_BYTES,  # Re-exported: the upload limit is part of this route's contract.
    TicketImportError,
    TicketImportServices,
    TicketWorkbookSource,
    ticket_annotation_row_hash,
)
from domains.os_marcas_finalizacao import NOME_ARQUIVO as NOME_ARQUIVO_MARCAS, FontesMarcas, alterar_marca, ler_marcas
from domains import observacoes_vinculadas
from domains import sebrae_vinculos
from domains.sebrae_vinculos import ticket_os_link_key, vinculos_da_finalizacao
from domains.ticket_reconciliation import serial_key, reconcile_ticket_workbooks
from domains import ticket_reporting
from domains.ticket_reporting import (
    TICKET_SNAPSHOT_FIELDS,
    annotate_ticket_os_signals,
    build_ticket_timeline_index,
    build_ticket_workbook,
    compare_ticket_snapshots,
    filter_ticket_records,
    normalize_ticket_snapshot,
    ticket_report_snapshots,
    ticket_snapshot_metadata,
)
from core.integrity import AtomicFileTransaction, FileBusyError, FileTransactionError


logger = logging.getLogger(__name__)


class _Out(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DossieMudanca(_Out):
    campo: Any = None
    anterior: Any = None
    atual: Any = None


class DossieEventoOs(_Out):
    atualizado_em: str
    tipo: str
    mudancas: List[DossieMudanca]


class DossieHistoricoOs(_Out):
    titulo: str
    eventos: List[DossieEventoOs]
    total: int


class DossieUtic(_Out):
    chamado: str
    origem: str


class DossieOrdem(_Out):
    fonte: str
    serie: str
    os: str
    status: str
    fila: str
    dias_aberta: Optional[int]
    utic: Optional[DossieUtic]


class DossieOs(_Out):
    estado: str
    mensagem: str
    total_importacoes: int
    ultima_importacao_em: str
    presente_na_ultima: bool
    ultima_vez_observada_em: Optional[str]
    ordens: List[DossieOrdem]
    historico: DossieHistoricoOs


class DossieEvento(_Out):
    quando: str
    so_data: bool
    tipo: Literal["apelido_usuario", "transferencia", "os", "sebrae", "cobertura"]
    titulo: str
    detalhes: List[str]


class DossieLinhaDoTempo(_Out):
    eventos: List[DossieEvento]
    total: int
    limite: int
    indisponiveis: List[str]


class Dossie(_Out):
    serie: str
    modelo: str
    os: DossieOs
    linha_do_tempo: DossieLinhaDoTempo


class TicketTimelineAnnotationPayload(BaseModel):
    anotacao: str = Field(..., max_length=MAX_ANNOTATION_LENGTH)
    revisao_id: Optional[str] = Field(None, pattern=r"^[a-f0-9]{32}$")
    base_revisoes: List[str] = Field(default_factory=list, max_length=100)
    resolver_conflito: bool = False


class TicketOsLinkPayload(BaseModel):
    fonte: Literal["simpress", "oracle"]
    serie: str = Field(..., min_length=1, max_length=128)
    os: str = Field(..., min_length=1, max_length=160)
    ano: int = Field(..., ge=2000, le=9999)
    numero: str = Field("", max_length=24, pattern=r"^\d*$")

    @field_validator("serie", "os")
    @classmethod
    def trim_identifier(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Informe a série e o número da OS.")
        return normalized


class OsObservacaoPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    serie: str = Field(..., min_length=1, max_length=128)
    os: str = Field(..., min_length=1, max_length=160)
    observacao: str = Field("", max_length=4000)

    @field_validator("serie", "os")
    @classmethod
    def trim_identifier(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Informe a série e o número da OS.")
        return normalized


class OsMarcaPayload(BaseModel):
    """Ação do usuário sobre a marca de OS finalizada; a ação e a existência da marca são validadas no domínio (422)."""
    model_config = ConfigDict(extra="forbid")
    serie: str = Field(..., min_length=1, max_length=128)
    os: str = Field(..., min_length=1, max_length=160)
    chamado: str = Field(..., min_length=1, max_length=40)
    acao: str = Field(..., max_length=20)

    @field_validator("serie", "os", "chamado")
    @classmethod
    def trim_identifier(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Informe a série, a OS e o chamado da marca.")
        return normalized


class TicketExportPayload(BaseModel):
    """Exportação igual à tela da aba OS: só as séries que passam no filtro atual da tela."""
    snapshot_id: str = Field("", max_length=200)
    series: List[Annotated[str, Field(max_length=100)]] = Field(..., max_length=5000)
    search: str = Field("", max_length=500)
    relation: str = Field("", max_length=100)
    attention_only: bool = False


class BuscaChamadoItem(BaseModel):
    numero: str
    aba: Literal["novos", "antigos", "finalizados"]
    campo: Literal["numero", "titulo", "descricao", "solicitante", "os_vinculada"]


class BuscaOsItem(BaseModel):
    fonte: Literal["simpress", "oracle"]
    os: str
    serie: str
    status: str
    utic: Optional[str]
    campo: Literal["os", "serie", "equipamento", "descricao", "chamado_vinculado"]


class BuscaChamadosOsResposta(BaseModel):
    chamados: List[BuscaChamadoItem]
    os: List[BuscaOsItem]


def create_operations_router(
    *,
    load_comparison_history: Callable[[], List[Dict[str, Any]]],
    comparison_history_for_display: Callable[[Dict[str, Any]], Dict[str, Any]],
    ticket_report_path: Callable[[], Path],
    transaction_root: Callable[[], Path],
    history_annotations_directory: Optional[Callable[[], Path]] = None,
    local_annotation_outbox_directory: Optional[Callable[[], Path]] = None,
    history_annotations_sync_enabled: Optional[Callable[[], bool]] = None,
    load_history_annotation_records: Optional[Callable[..., List[Dict[str, Any]]]] = None,
    ticket_import_services: Optional[TicketImportServices] = None,
    ticket_os_links_file: Optional[Callable[[], Path]] = None,
    dashboard_vinculos: Optional[Callable[[Dict[str, Any]], List[Dict[str, Any]]]] = None,
    ticket_os_notes_file: Optional[Callable[[], Path]] = None,
    ticket_os_marks_file: Optional[Callable[[], Path]] = None,
    ticket_os_marks_sources: Optional[Callable[[], FontesMarcas]] = None,
    sebrae_notes_dir: Optional[Callable[[], Path]] = None,
    equipment_header: Optional[Callable[[str], Optional[Dict[str, Any]]]] = None,
    sebrae_tickets: Optional[Callable[[], Dict[str, List[Tuple[str, Dict[str, str]]]]]] = None,
    equipment_series_for_term: Optional[Callable[[str], List[str]]] = None,
    dossier_sources: Optional[DossierSources] = None,
):
    """Build the operations routes; ``ticket_import_services`` shares the import with the inbox.

    ``dashboard_vinculos(report)`` proposes links derived from the Sebrae Dashboard (``origem: "dashboard"``).
    ``ticket_os_marks_sources()`` gives what the server knows now for the marks of finalized OS (``FontesMarcas``).
    ``sebrae_notes_dir()`` gives the state folder of the ticket notes (F5); with it, OS notes mirror the linked ticket's (none: no mirror).
    ``equipment_header(serial)`` gives ``{"serie", "modelo"}`` of a registered equipment, else ``None`` (dossier route).
    ``sebrae_tickets()`` gives ``{"novos"|"antigos"|"finalizados": [(UTIC number, {"titulo", "solicitante", "descricao"})]}`` (search route; none: no tickets).
    ``equipment_series_for_term(term)`` gives the series of the equipment the Home search finds for the term (search route).
    ``dossier_sources`` reads the other sources of the dossier timeline (none wired = no events from them)."""
    router = APIRouter()

    @router.get("/api/operacoes/pendencias")
    def get_operational_pending_items():
        event = latest_update(load_comparison_history())
        if event is None:
            return {"evento": None, "pendencias": []}
        view = comparison_history_for_display(event)
        return {
            "evento": {"id": event.get("id"), "horario": event.get("horario")},
            "pendencias": pending_rows(view),
        }

    @router.get("/api/operacoes/evolucao")
    def get_update_evolution(anterior: str, atual: str):
        history = [event for event in load_comparison_history() if isinstance(event, dict)]
        previous = next((event for event in history if str(event.get("id") or "") == anterior), None)
        current = next((event for event in history if str(event.get("id") or "") == atual), None)
        if previous is None or current is None:
            raise HTTPException(status_code=404, detail="Uma das atualizações selecionadas não existe no histórico.")
        if previous is current:
            raise HTTPException(status_code=422, detail="Selecione duas atualizações diferentes.")
        if is_restoration(previous) or is_restoration(current):
            raise HTTPException(status_code=422, detail="Selecione duas atualizações de inventário, sem restaurações.")
        return compare_updates(
            comparison_history_for_display(previous),
            comparison_history_for_display(current),
        )

    def load_ticket_report() -> Dict[str, Any]:
        path = ticket_report_path()
        if not path.exists():
            return {
                "atualizado_em": None,
                "fontes": {},
                "resumo": {
                    "series_total": 0, "conferidas": 0, "divergentes": 0,
                    "sem_os": 0, "somente_simpress": 0, "somente_oracle": 0,
                },
                "chamados": [],
                "historico": [],
            }
        try:
            stat = path.stat()
            signature = (str(path), stat.st_mtime_ns, stat.st_size)
            entry = report_cache.get("relatorio")
            if entry and entry[0] == signature:
                return entry[1]
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, json.JSONDecodeError):
            raise HTTPException(status_code=503, detail="O acompanhamento de chamados não pôde ser lido.") from None
        if not isinstance(data, dict) or not isinstance(data.get("chamados"), list):
            raise HTTPException(status_code=503, detail="O acompanhamento de chamados está inválido.")
        # Shared read-only by every GET until the file's mtime or size changes; callers copy before changing it.
        # One tuple per key: GETs run in parallel threads, so each read sees a whole entry or none.
        report_cache["relatorio"] = (signature, data)
        return data

    report_cache: Dict[str, Any] = {}

    def read_ticket_os_links(path: Path) -> Dict[str, Any]:
        try:
            return sebrae_vinculos.read_ticket_os_links(path)
        except DomainError as error:
            raise HTTPException(status_code=error.status_code, detail=error.detail) from None

    def ticket_os_links_path() -> Path:
        return ticket_os_links_file() if ticket_os_links_file else ticket_report_path().parent / "os_chamados_vinculos.json"

    @router.get("/api/operacoes/chamados/vinculos-os")
    def get_ticket_os_links():
        return {"vinculos": effective_ticket_os_links()}

    def effective_ticket_os_links() -> List[Dict[str, Any]]:
        """Manual > finalizacao > dashboard (``sebrae_vinculos.vinculos_efetivos``); a failure of the marks or the Dashboard never breaks it.
        The marks never feed the resolver that builds them (``ticket_os_marks_sources``), and nothing here is stored.
        shortcut: derived links are never stored, so clearing one in the editor makes it reappear; upgrade if a "dismissed" list is needed."""
        manual = read_ticket_os_links(ticket_os_links_path())["vinculos"]
        da_finalizacao = None if ticket_os_marks_file is None else (
            lambda: vinculos_da_finalizacao(ler_marcas(ticket_os_marks_path(), ticket_os_marks_fontes()), load_ticket_report()))
        do_dashboard = None if dashboard_vinculos is None else (lambda: dashboard_vinculos(load_ticket_report()))
        return sebrae_vinculos.vinculos_efetivos(manual, da_finalizacao, do_dashboard, logger)

    def derived_ticket_os_links(manual: Dict[str, Any]) -> List[Dict[str, Any]]:
        """Dashboard-derived links for the dossier; a manual link on the same key always wins, and a failure never breaks the GET."""
        if dashboard_vinculos is None:
            return []
        try:
            return sebrae_vinculos.derived_links(dashboard_vinculos(load_ticket_report()), manual)
        except Exception as error:  # noqa: BLE001 - log only the type, never ticket data
            logger.warning("Vínculos de OS derivados do Dashboard indisponíveis (%s).", type(error).__name__)
            return []

    def validate_staged_ticket_os_links(staged: Path) -> None:
        read_ticket_os_links(staged)

    @router.put("/api/operacoes/chamados/vinculos-os")
    def save_ticket_os_link(payload: TicketOsLinkPayload):
        path = ticket_os_links_path()
        key = ticket_os_link_key(payload.fonte, payload.serie, payload.os)
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            with AtomicFileTransaction(transaction_root(), [path]) as transaction:
                state = read_ticket_os_links(path)
                links = dict(state["vinculos"])
                saved = None
                if payload.numero:
                    saved = {
                        "fonte": payload.fonte,
                        "serie": payload.serie,
                        "os": payload.os,
                        "ano": payload.ano,
                        "numero": payload.numero,
                        "chamado": f"UTIC-{payload.ano}-{payload.numero}",
                        # the newest manual link of a UTIC wins (``sebrae_vinculos.vinculo_do_chamado``); fixed width keeps text order = time order
                        "salvo_em": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
                    }
                    links[key] = saved
                else:
                    links.pop(key, None)
                updated = {"version": 1, "vinculos": links}
                encoded = json.dumps(updated, ensure_ascii=False, indent=2).encode("utf-8")
                transaction.stage_bytes(
                    path,
                    encoded,
                    validate_staged_ticket_os_links,
                )
                transaction.commit()
        except HTTPException:
            raise
        except FileBusyError:
            raise HTTPException(status_code=409, detail="Os vínculos de OS estão sendo atualizados por outra operação local.") from None
        except (OSError, FileTransactionError):
            logger.exception("Não foi possível salvar o vínculo manual da OS %s.", redact_reference(payload.os))
            raise HTTPException(status_code=503, detail="Não foi possível salvar o vínculo manual da OS.") from None
        return {"vinculo": saved}

    def ticket_os_notes_path() -> Path:
        return ticket_os_notes_file() if ticket_os_notes_file else ticket_report_path().parent / "os_observacoes.json"

    def sebrae_notes_state_dir() -> Optional[Path]:
        return sebrae_notes_dir() if sebrae_notes_dir else None

    @router.get("/api/operacoes/chamados/observacoes")
    def get_ticket_os_notes():
        # linked ticket and OS show the same text (``observacoes_vinculadas``); the GET never writes
        return {"observacoes": observacoes_vinculadas.ler_das_os(ticket_os_notes_path(), sebrae_notes_state_dir(), effective_ticket_os_links)}

    @router.put("/api/operacoes/chamados/observacoes")
    def save_ticket_os_note(payload: OsObservacaoPayload):
        return observacoes_vinculadas.salvar_pela_os(
            ticket_os_notes_path(), sebrae_notes_state_dir(), payload.serie, payload.os, payload.observacao, effective_ticket_os_links
        )

    def ticket_os_marks_path() -> Path:
        return ticket_os_marks_file() if ticket_os_marks_file else ticket_report_path().parent / NOME_ARQUIVO_MARCAS

    def ticket_os_marks_fontes() -> FontesMarcas:
        if ticket_os_marks_sources is None:
            return FontesMarcas()
        try:
            return ticket_os_marks_sources()
        except DomainError:
            raise
        except Exception as error:  # noqa: BLE001 - log only the type, never ticket data
            logger.warning("Fontes das marcas de OS finalizada indisponíveis (%s).", type(error).__name__)
            raise DomainBusyError("Não foi possível ler os chamados finalizados agora. Tente novamente em instantes.") from None

    @router.get("/api/operacoes/chamados/marcas-finalizacao")
    def get_ticket_os_marks():
        return {"marcas": ler_marcas(ticket_os_marks_path(), ticket_os_marks_fontes())}

    @router.put("/api/operacoes/chamados/marcas-finalizacao")
    def save_ticket_os_mark(payload: OsMarcaPayload):
        marca = alterar_marca(ticket_os_marks_path(), ticket_os_marks_fontes(), payload.serie, payload.os, payload.chamado, payload.acao)
        return {"marca": marca}

    def displayed_ticket_snapshots(report: Dict[str, Any]) -> List[Dict[str, Any]]:
        return ticket_reporting.displayed_ticket_snapshots(report, report_cache)

    services = ticket_import_services or TicketImportServices(
        ticket_report_path=ticket_report_path,
        transaction_root=transaction_root,
        annotation_directory=lambda: (
            history_annotations_directory() if history_annotations_directory
            else ticket_report_path().parent / "anotacoes_historico"
        ),
        annotation_outbox_directory=lambda: (
            local_annotation_outbox_directory() if local_annotation_outbox_directory
            else ticket_report_path().parent / "anotacoes_historico_pendentes"
        ),
        load_annotation_records=load_history_annotation_records or load_history_annotations,
        # Late-bound: this module's collaborators stay replaceable, as they were before the extraction.
        reconcile_workbooks=lambda *args, **kwargs: reconcile_ticket_workbooks(*args, **kwargs),
        transaction_factory=lambda root, targets: AtomicFileTransaction(root, targets),
        publish_annotation=lambda *args, **kwargs: sync_history_annotation(*args, **kwargs),
        now=lambda: datetime.now(),
    )

    def latest_ticket_annotations(strict: bool = False) -> Dict[tuple[str, str], Dict[str, Any]]:
        return ticket_import.latest_ticket_annotations(services, strict)

    def _ticket_timeline_with_annotations(snapshots: Sequence[Dict[str, Any]], serial: str) -> List[Dict[str, Any]]:
        return ticket_import.ticket_timeline_with_annotations(services, snapshots, serial)

    def _persist_ticket_annotation(
        *, event_id: str, item_id: str, serial: str, event_time: str, row_hash: str, annotation: str,
        revision_id: Optional[str] = None, base_revisions: Optional[List[str]] = None,
    ) -> bool:
        try:
            return ticket_import.persist_ticket_annotation(
                services, transaction_root=transaction_root(),
                transaction_factory=lambda root, targets: AtomicFileTransaction(root, targets),
                event_id=event_id, item_id=item_id, serial=serial, event_time=event_time, row_hash=row_hash,
                annotation=annotation, revision_id=revision_id, base_revisions=base_revisions,
            )
        except DomainError as error:
            raise HTTPException(status_code=error.status_code, detail=error.detail) from None
        except (OSError, FileBusyError, FileTransactionError):
            logger.exception("Não foi possível enfileirar a anotação do chamado %s.", redact_reference(serial))
            raise HTTPException(status_code=503, detail="Não foi possível salvar a anotação localmente.") from None

    @router.get("/api/operacoes/chamados")
    def get_ticket_report():
        report = load_ticket_report()
        snapshots = displayed_ticket_snapshots(report)
        current = next((item for item in reversed(snapshots) if item), None)
        response = {key: value for key, value in report.items() if key not in {"historico", "importacoes_automaticas"}}
        response = annotate_ticket_os_signals(normalize_ticket_snapshot(response))
        response["snapshot_id"] = current.get("id", "") if current else ""
        response["historico"] = [
            ticket_snapshot_metadata(item)
            for item in reversed(snapshots)
        ]
        return response

    @router.get("/api/operacoes/chamados/historico")
    def get_ticket_history():
        snapshots = displayed_ticket_snapshots(load_ticket_report())
        return {"eventos": [ticket_snapshot_metadata(item) for item in reversed(snapshots)], "total": len(snapshots)}

    @router.delete("/api/operacoes/chamados/historico/antigas")
    def delete_old_ticket_imports():
        path = ticket_report_path()
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            with AtomicFileTransaction(transaction_root(), [path]) as transaction:
                report = load_ticket_report()
                snapshots = ticket_report_snapshots(report)
                if len(snapshots) <= 1:
                    latest = snapshots[-1] if snapshots else None
                    return {
                        "removidas": 0,
                        "mantida": ticket_snapshot_metadata(latest) if latest else None,
                        "total": len(snapshots),
                    }

                latest = snapshots[-1]
                cleaned_report = dict(report)
                cleaned_report.update({field: latest.get(field) for field in TICKET_SNAPSHOT_FIELDS})
                cleaned_report["snapshot_id"] = latest["id"]
                cleaned_report["historico"] = [latest]
                transaction.update_json(path, lambda _current: cleaned_report, {})
                transaction.commit()
        except FileBusyError:
            raise HTTPException(status_code=409, detail="O acompanhamento está sendo atualizado por outra operação local.") from None
        except (OSError, FileTransactionError):
            raise HTTPException(status_code=500, detail="Não foi possível remover as importações antigas do acompanhamento.") from None

        return {
            "removidas": len(snapshots) - 1,
            "mantida": ticket_snapshot_metadata(latest),
            "total": 1,
        }

    @router.get("/api/operacoes/chamados/snapshot/{snapshot_id}")
    def get_ticket_snapshot(snapshot_id: str):
        snapshot = next(
            (item for item in displayed_ticket_snapshots(load_ticket_report()) if item.get("id") == snapshot_id),
            None,
        )
        if snapshot is None:
            raise HTTPException(status_code=404, detail="A versão selecionada não existe no histórico de chamados.")
        return annotate_ticket_os_signals(snapshot)

    @router.get("/api/operacoes/chamados/evolucao")
    def get_ticket_evolution(anterior: str, atual: str):
        snapshots = displayed_ticket_snapshots(load_ticket_report())
        previous = next((item for item in snapshots if item.get("id") == anterior), None)
        current = next((item for item in snapshots if item.get("id") == atual), None)
        if previous is None or current is None:
            raise HTTPException(status_code=404, detail="Uma das versões selecionadas não existe no histórico de chamados.")
        if anterior == atual:
            raise HTTPException(status_code=422, detail="Selecione duas versões diferentes para comparar.")
        return compare_ticket_snapshots(previous, current)

    @router.get("/api/operacoes/chamados/linha-do-tempo/{serial}")
    def get_ticket_timeline(serial: str, snapshot_id: str = ""):
        snapshots = displayed_ticket_snapshots(load_ticket_report())
        if snapshot_id:
            selected_index = next((index for index, item in enumerate(snapshots) if item.get("id") == snapshot_id), None)
            if selected_index is None:
                raise HTTPException(status_code=404, detail="A versão selecionada não existe no histórico de chamados.")
            snapshots = snapshots[:selected_index + 1]
        events = _ticket_timeline_with_annotations(snapshots, serial)
        if not events:
            raise HTTPException(status_code=404, detail="Não há histórico para esta série.")
        return {"serie": events[-1]["serie"], "eventos": events, "total": len(events)}

    @router.get("/api/buscar/chamados-os", response_model=BuscaChamadosOsResposta)
    def buscar_chamados_os(q: str = Query(..., min_length=2, max_length=200)):
        """Read-only: Sebrae tickets and OS found by number, series, equipment or text; only ``campo`` says where, the term is never logged."""
        ordens: List[Dict[str, Any]] = []
        try:
            snapshots = displayed_ticket_snapshots(load_ticket_report())
            # same priority as GET vinculos-os (manual > finalizacao > dashboard); the keys are already unique
            links = {ticket_os_link_key(i["fonte"], i["serie"], i["os"]): i for i in effective_ticket_os_links()}
            rows = snapshots[-1].get("chamados", []) if snapshots else []
            series: List[str] = []
            if equipment_series_for_term is not None:
                try:
                    series = equipment_series_for_term(q)
                except Exception as error:  # the search of equipment is optional; log only the type
                    logger.warning("Busca de OS: equipamentos indisponíveis (%s).", type(error).__name__)
            ordens = buscar_os(current_orders(rows, links, ticket_os_link_key), q, None, series, descricoes_oracle(rows))
        except HTTPException as error:
            logger.warning("Busca de OS: fonte indisponível (HTTP %s).", error.status_code)
        try:
            fontes = sebrae_tickets() if sebrae_tickets is not None else {}
        except Exception as error:  # noqa: BLE001 - the tickets are optional here; log only the type
            logger.warning("Busca de chamados: fonte indisponível (%s).", type(error).__name__)
            fontes = {}
        chamados = buscar_chamados(fontes, q, None, ordens)
        ordens, chamados = ordens[:5], chamados[:5]
        return {"chamados": chamados, "os": ordens}

    def dossier_source(kind: str, read: Optional[Callable[[], Any]], missing: List[str]) -> List[Any]:
        """Events of one source; a failure marks it in ``missing`` and never reaches the others (log: key and error type)."""
        try:
            return read() if read else []
        except Exception as error:  # noqa: BLE001 - never log source data
            logger.warning("Dossiê do equipamento: fonte %s indisponível (%s).", kind, type(error).__name__)
            missing.append(kind)
            return []

    def dossier_links() -> List[Dict[str, Any]]:
        """Every link of the series' tickets: manual, finalização and Dashboard (a failure propagates)."""
        manual = read_ticket_os_links(ticket_os_links_path())["vinculos"]
        marked: List[Dict[str, Any]] = []
        if ticket_os_marks_file is not None:
            marked = vinculos_da_finalizacao(ler_marcas(ticket_os_marks_path(), ticket_os_marks_fontes()), load_ticket_report())
        return [*manual.values(), *marked, *derived_ticket_os_links(manual)]

    @router.get("/api/equipamento/{serial}/dossie", response_model=Dossie)
    def get_equipment_dossier(serial: str):
        """Read-only: header from the registry, the OS section and the timeline; the order of the checks is part of the contract."""
        try:
            clean_serial = validate_equipment_serial(serial)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from None
        header = equipment_header(clean_serial) if equipment_header else None
        if header is None:
            raise HTTPException(status_code=404, detail="Equipamento não encontrado na base local.")
        try:
            snapshots = displayed_ticket_snapshots(load_ticket_report())
            manual = read_ticket_os_links(ticket_os_links_path())["vinculos"]
            links = {
                **{ticket_os_link_key(item["fonte"], item["serie"], item["os"]): item for item in derived_ticket_os_links(manual)},
                **manual,
            }
            section = build_os_section(snapshots, clean_serial, links, ticket_os_link_key)
        except HTTPException as error:
            logger.warning("Dossiê do equipamento: fonte de OS indisponível (HTTP %s).", error.status_code)
            section = empty_os_section("indisponivel")
        key = equipment_dossier.series_key(clean_serial)
        src = dossier_sources or DossierSources()
        apelidos, transferencias, cobertura, encerrados = src.apelidos, src.transferencias, src.cobertura, src.sebrae_encerrados
        missing: List[str] = []
        sources: Dict[str, Optional[List[Any]]] = {
            "apelido_usuario": dossier_source("apelido_usuario", (
                lambda: equipment_dossier.alias_user_events(apelidos(), key)) if apelidos else None, missing),
            "transferencia": dossier_source("transferencia", (
                lambda: equipment_dossier.transfer_events(transferencias(), key)) if transferencias else None, missing),
            "os": equipment_dossier.os_events(section),
            "sebrae": dossier_source("sebrae", lambda: equipment_dossier.sebrae_events(
                dossier_links(), encerrados() if encerrados else None, key), missing),
            "cobertura": dossier_source("cobertura", (
                lambda: equipment_dossier.coverage_events(*cobertura(), key)) if cobertura else None, missing),
        }
        if section["estado"] == "indisponivel":
            missing.append("os")
        timeline = build_timeline({kind: None if kind in missing else events for kind, events in sources.items()})
        return {"serie": header["serie"], "modelo": header["modelo"], "os": section, "linha_do_tempo": timeline}

    @router.put("/api/operacoes/chamados/linha-do-tempo/{event_id}/{item_id}")
    def save_ticket_timeline_annotation(event_id: str, item_id: str, payload: TicketTimelineAnnotationPayload):
        snapshots = displayed_ticket_snapshots(load_ticket_report())
        snapshot = next((item for item in snapshots if item.get("id") == event_id), None)
        if snapshot is None:
            raise HTTPException(status_code=404, detail="A importação desta linha do tempo não existe mais.")
        timeline_index = build_ticket_timeline_index([snapshot])
        event = timeline_index.events_by_item_id.get(item_id)
        if event is None:
            raise HTTPException(status_code=404, detail="A linha do tempo selecionada não existe nesta importação.")
        if len(payload.base_revisoes) > 1 and not payload.resolver_conflito:
            raise HTTPException(409, detail="Confirme explicitamente a resolução do conflito.")
        synced = _persist_ticket_annotation(
            event_id=event_id,
            item_id=item_id,
            serial=str(event.get("serie") or ""),
            event_time=str(event.get("atualizado_em") or ""),
            row_hash=ticket_annotation_row_hash(event),
            annotation=payload.anotacao,
            revision_id=payload.revisao_id, base_revisions=payload.base_revisoes,
        )
        sync_enabled = bool(history_annotations_sync_enabled and history_annotations_sync_enabled())
        return {
            "sucesso": True,
            **annotation_view(latest_ticket_annotations()[(event_id, item_id)]),
            "sincronizacao": "sincronizada" if sync_enabled and synced else "pendente" if sync_enabled else "local",
        }

    def _ticket_export_response(
        snapshot_id: str,
        filters: Dict[str, Any],
        select_tickets: Callable[[Sequence[Dict[str, Any]]], List[Dict[str, Any]]],
    ) -> StreamingResponse:
        snapshots = displayed_ticket_snapshots(load_ticket_report())
        try:
            snapshot, tickets, timelines = ticket_import.ticket_export_selection(services, snapshots, snapshot_id, select_tickets)
        except DomainError as error:
            raise HTTPException(status_code=error.status_code, detail=error.detail) from None
        output = build_ticket_workbook(snapshot, tickets, filters, timelines=timelines)
        date_label = str(snapshot.get("atualizado_em") or datetime.now().astimezone().isoformat())[:10].replace("-", "")
        return StreamingResponse(
            BytesIO(output),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="Acompanhamento_de_Chamados_{date_label}.xlsx"'},
        )

    @router.get("/api/operacoes/chamados/exportar")
    def export_ticket_report(
        snapshot_id: str = "",
        relation: str = "",
        status: str = "",
        queue: str = "",
        city: str = "",
        provider: str = "",
        search: str = "",
        stale_days: int = 3,
        age_filter: str = "",
        attention_only: bool = False,
    ):
        filters = {
            "relation": relation, "status": status, "queue": queue, "city": city,
            "provider": provider, "search": search, "stale_days": 3,
            "age_filter": age_filter, "attention_only": attention_only,
        }
        return _ticket_export_response(snapshot_id, filters, lambda chamados: filter_ticket_records(
            chamados,
            relation=relation,
            status=status,
            queue=queue,
            city=city,
            provider=provider,
            search=search,
            stale_days=3,
            age_filter=age_filter,
            attention_only=attention_only,
        ))

    # A tela da aba OS manda as séries que passam no filtro dela (busca por usuário, hostname e UTIC, Relação e Triagem):
    # o servidor não refiltra, só limita às séries recebidas e mantém a ordem do GET. Busca, relação e atenção servem só ao Resumo.
    @router.post("/api/operacoes/chamados/exportar")
    def export_ticket_report_from_screen(payload: TicketExportPayload):
        wanted = {key for key in map(serial_key, payload.series) if key}
        filters = {
            "relation": payload.relation, "search": payload.search, "stale_days": 3,
            "attention_only": payload.attention_only,
        }
        return _ticket_export_response(payload.snapshot_id, filters, lambda chamados: [
            ticket for ticket in filter_ticket_records(chamados, stale_days=3)
            if serial_key(ticket.get("serie")) in wanted
        ])

    @router.post("/api/operacoes/chamados/importar")
    def import_ticket_workbooks(
        simpress_file: UploadFile = File(...),
        oracle_file: UploadFile = File(...),
        automatic_import_id: Optional[str] = None,
    ):
        try:
            return ticket_import.import_ticket_workbooks(
                services,
                TicketWorkbookSource(simpress_file.filename, simpress_file.file.read),
                TicketWorkbookSource(oracle_file.filename, oracle_file.file.read),
                automatic_import_id,
            )
        except TicketImportError as error:
            raise HTTPException(status_code=error.status_code, detail=error.detail) from None

    return router
