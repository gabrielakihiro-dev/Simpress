"""Monthly report for the contract manager, built only from data the application already keeps.

See docs/operacao/relatorio-mensal.md for where each number comes from.
"""

from __future__ import annotations

import calendar
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from io import BytesIO
from pathlib import Path
import re
from typing import Any, Callable, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from core.config import CLIENT_NOT_CONFIGURED, SUPPORTED_CONTRACT_LEGAL_NAME, client_contract
from core.errors import DomainBusyError, DomainValidationError
from domains import sebrae_finalizacao, sebrae_novos
from domains.history_insights import is_restoration, PINNED_BASELINE_ID
from domains.inventory_comparison import (
    filtrar_backup_e_administrador,
    filter_curitiba_hostname_location_mismatches,
    filter_sebrae_owned_unmatched_items,
)
from domains.regras_negocio import sem_servidor
from domains.sebrae_chamados import chave_do_numero, extrair_numeros, interpretar_data, mascarar_cpfs
from domains.sebrae_dashboard import ler_datas_chamados, omitir_credenciais
from domains.ticket_reporting import (
    _is_closed,
    _parse_date,
    ticket_report_snapshots,
)

MONTH_NAMES = (
    "janeiro", "fevereiro", "março", "abril", "maio", "junho",
    "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
)
SECTION_ENDPOINT = "Sem correspondência — no endpoint"
SECTION_SIMPRESS = "Sem correspondência — na Simpress"
SECTION_LOCATION = "Localidade divergente"
OPENED = "Aberta no mês"
CLOSED = "Concluída no mês"
PENDING = "Pendente no fim do mês"
NO_RECORDS = "Sem registros no mês"
_SIMPRESS_FINISHED_TOKENS = ("entreg", "cancel", "conclu", "finaliz", "encerr")
SEBRAE_OPENED = "Aberto no mês"
SEBRAE_CLOSED = "Finalizado no mês"
SEBRAE_FINISHED_OK = sebrae_finalizacao.STATUS_OK
SAO_PAULO = sebrae_finalizacao.FUSO
_SEBRAE_OLD_NUMBER = re.compile(r"(?<!\d)\d{5}(?!\d)")  # pre-UTIC SoftExpert numbers (e.g. 27206)


class InvalidReportMonthError(DomainValidationError):
    default_status_code = 422


@dataclass(frozen=True)
class ReportMonth:
    year: int
    month: int
    cutoff: Optional[date] = None

    @property
    def start(self) -> date:
        return date(self.year, self.month, 1)

    @property
    def end(self) -> date:
        month_end = date(self.year, self.month, calendar.monthrange(self.year, self.month)[1])
        if self.cutoff is not None and self.start <= self.cutoff < month_end:
            return self.cutoff
        return month_end

    @property
    def is_partial(self) -> bool:
        return self.cutoff is not None

    @property
    def key(self) -> str:
        return f"{self.year:04d}-{self.month:02d}"

    @property
    def label(self) -> str:
        return f"{MONTH_NAMES[self.month - 1]} de {self.year}"

    def contains(self, value: Optional[date]) -> bool:
        return value is not None and self.start <= value <= self.end


def parse_report_month(value: Any, today: date) -> ReportMonth:
    """Accept AAAA-MM up to the current month."""
    match = re.fullmatch(r"(\d{4})-(\d{2})", str(value or "").strip())
    if not match or not 1 <= int(match.group(2)) <= 12 or int(match.group(1)) < 2000:
        raise InvalidReportMonthError("Selecione um mês válido no formato AAAA-MM.")
    month = ReportMonth(int(match.group(1)), int(match.group(2)))
    if month.start > today.replace(day=1):
        raise InvalidReportMonthError("Selecione o mês atual ou um mês anterior.")
    return ReportMonth(month.year, month.month, cutoff=today) if month.start == today.replace(day=1) else month


# Inventory ---------------------------------------------------------------

def inventory_section(equipment: Iterable[Mapping[str, Any]], stats: Mapping[str, Any]) -> Dict[str, Any]:
    """Counts from the official EquipamentosDetalhes cache (one entry per unique serial)."""
    items = list(equipment)
    by_type = Counter(str(item.get("tipo") or "").strip() or "Sem tipo" for item in items)
    by_unit = Counter(
        (str(item.get("retirada_cidade") or "").strip() or "Sem cidade",
         str(item.get("endereco_instalacao") or "").strip())
        for item in items
    )
    raw_duplicates = stats.get("series_duplicadas")
    duplicates = raw_duplicates if isinstance(raw_duplicates, dict) else {}
    empty_rows = stats.get("linhas_sem_serie")
    return {
        "total": len(items),
        "unidades": len(by_unit),
        "por_tipo": sorted(by_type.items(), key=lambda entry: (-entry[1], entry[0].casefold())),
        "por_unidade": sorted(
            ((city, address, count) for (city, address), count in by_unit.items()),
            key=lambda entry: (-entry[2], entry[0].casefold(), entry[1].casefold()),
        ),
        "linhas_sem_serie": empty_rows if isinstance(empty_rows, int) else 0,
        "series_duplicadas": sorted(str(serial) for serial in duplicates),
        "arquivo_origem": str(stats.get("arquivo_origem") or ""),
        "carregada_em": str(stats.get("ultima_atualizacao") or ""),
    }


# Comparison --------------------------------------------------------------

def _event_local_date(event: Mapping[str, Any]) -> Optional[datetime]:
    try:
        parsed = datetime.fromisoformat(str(event.get("horario") or "").replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    return parsed.astimezone().replace(tzinfo=None) if parsed.tzinfo else parsed


def comparison_section(
    history: Sequence[Any],
    month: ReportMonth,
    display: Callable[[Dict[str, Any]], Dict[str, Any]],
) -> Dict[str, Any]:
    """Latest inventory update up to the end of the month, with the current history rules."""
    updates: List[Tuple[datetime, Dict[str, Any]]] = []
    for event in history:
        if not isinstance(event, dict) or is_restoration(event) or event.get("id") == PINNED_BASELINE_ID:
            continue
        moment = _event_local_date(event)
        if moment is not None and moment.date() <= month.end:
            updates.append((moment, event))
    in_month = sum(1 for moment, _event in updates if month.contains(moment.date()))
    if not updates:
        return {"horario": None, "evento_id": None, "atualizacoes_no_mes": 0, "linhas": [], "contagens": {
            SECTION_ENDPOINT: 0, SECTION_SIMPRESS: 0, SECTION_LOCATION: 0,
        }}
    moment, latest = max(updates, key=lambda entry: entry[0])
    view = display(latest).get("comparacao") or {}

    def rows(key: str) -> List[Dict[str, Any]]:
        value = view.get(key)
        return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []

    # The display view already applies these rules; repeating them keeps the report safe on its own.
    sections = (
        (SECTION_ENDPOINT, filter_sebrae_owned_unmatched_items(rows("ausentes_no_endpoint"))),
        (SECTION_SIMPRESS, filter_sebrae_owned_unmatched_items(rows("ausentes_em_detalhes"))),
        (SECTION_LOCATION, filter_curitiba_hostname_location_mismatches(rows("divergencias_local"))),
    )
    lines = [
        {
            "secao": section,
            "hostname": str(item.get("computador") or ""),
            "serie": str(item.get("serie") or ""),
            "local_previsto": str(item.get("local_previsto") or ""),
            "local_simpress": str(item.get("local_detalhes") or ""),
        }
        for section, items in sections
        for item in items
    ]
    return {
        "horario": moment,
        # Read-only link for the screen: lets F8 open this exact event in the Resumo (F3).
        "evento_id": str(latest.get("id") or "") or None,
        "atualizacoes_no_mes": in_month,
        "linhas": lines,
        "contagens": {section: len(items) for section, items in sections},
    }


# Tickets -----------------------------------------------------------------

def _key(value: Any) -> str:
    return re.sub(r"\s+", "", str(value or "")).upper()


def _string_values(value: Any) -> List[str]:
    candidates = value if isinstance(value, (list, tuple)) else [value]
    result: List[str] = []
    for candidate in candidates:
        text = str(candidate or "").strip()
        if text and text not in result:
            result.append(text)
    return result


def _stage_dates(value: Any, stage_key: str) -> List[str]:
    stages = value if isinstance(value, list) else []
    return [
        str(stage.get("data") or "").strip()
        for stage in stages
        if isinstance(stage, dict) and stage.get("chave") == stage_key and str(stage.get("data") or "").strip()
    ]


def _date_values(values: Iterable[Any]) -> Tuple[List[date], List[str]]:
    parsed: List[date] = []
    invalid: List[str] = []
    for value in values:
        text = str(value or "").strip()
        if not text:
            continue
        found = _parse_date(text)
        if found is None:
            if text not in invalid:
                invalid.append(text)
        elif found not in parsed:
            parsed.append(found)
    return parsed, invalid


def _insufficient_order(
    snapshot: Mapping[str, Any], serial: str, identifiers: Sequence[str], reason: str,
) -> Dict[str, Any]:
    return {
        "fonte": "Simpress",
        "serie": serial,
        "identificadores": list(identifiers),
        "motivo": reason,
        "importacao": str(snapshot.get("id") or ""),
        "atualizado_em": str(snapshot.get("atualizado_em") or ""),
    }


def _simpress_orders_in_snapshot(
    snapshot: Mapping[str, Any],
) -> Tuple[Dict[str, Dict[str, Any]], List[Dict[str, Any]]]:
    """Build one record per order in one import before cross-import latest-version deduplication."""
    grouped: Dict[str, Dict[str, Any]] = {}
    insufficient: List[Dict[str, Any]] = []
    tickets = snapshot.get("chamados")
    if not isinstance(tickets, list):
        return grouped, insufficient

    for ticket in tickets:
        if not isinstance(ticket, dict):
            continue
        serial = str(ticket.get("serie") or "").strip()
        simpress = ticket.get("simpress")
        if not isinstance(simpress, dict):
            continue

        if "pedidos_detalhados" in simpress:
            details = simpress.get("pedidos_detalhados")
            if not isinstance(details, list) or (not details and _string_values(simpress.get("pedidos"))):
                insufficient.append(_insufficient_order(
                    snapshot, serial, _string_values(simpress.get("pedidos")),
                    "O registro novo não contém uma lista válida de pedidos detalhados.",
                ))
                continue
            order_details = [(item, False) for item in details if isinstance(item, dict)]
            for item in details:
                if not isinstance(item, dict):
                    insufficient.append(_insufficient_order(
                        snapshot, serial, _string_values(simpress.get("pedidos")),
                        "Há um pedido detalhado em formato inválido.",
                    ))
        else:
            # Legacy snapshots stored parallel lists on the current series. Only a single
            # distinct order can be associated without guessing which date/status belongs to it.
            identifiers = _string_values(simpress.get("pedidos"))
            has_order_data = any(simpress.get(field) for field in (
                "datas_pedido", "status", "etapas_pedido", "pedido_em_andamento",
            ))
            if len(identifiers) != 1:
                if identifiers or has_order_data:
                    insufficient.append(_insufficient_order(
                        snapshot, serial, identifiers,
                        "Importação legada sem vínculo individual entre cada pedido, data e status.",
                    ))
                continue
            order_details = [({
                "identificador": identifiers[0],
                "status": simpress.get("status"),
                "datas_pedido": simpress.get("datas_pedido"),
                "etapas_pedido": simpress.get("etapas_pedido"),
                "associacao_incompleta": False,
                "status_incompleto": not bool(_string_values(simpress.get("status"))),
            }, True)]

        for detail, legacy in order_details:
            identifier = str(detail.get("identificador") or detail.get("pedido") or "").strip()
            key = _key(identifier)
            if not key:
                insufficient.append(_insufficient_order(
                    snapshot, serial, [], "Registro de pedido sem identificador individual.",
                ))
                continue
            record = grouped.setdefault(key, {
                "fonte": "Simpress",
                "identificador": identifier,
                "series": [],
                "status_values": [],
                "created_values": [],
                "created_invalid": [],
                "delivery_values": [],
                "delivery_invalid": [],
                "associacao_incompleta": False,
                "status_incompleto": False,
                "legado": False,
            })
            if serial and serial not in record["series"]:
                record["series"].append(serial)
            for status in _string_values(detail.get("status")):
                if status not in record["status_values"]:
                    record["status_values"].append(status)

            created_values: List[Any] = []
            created_values.extend(_string_values(detail.get("data_pedido")))
            created_values.extend(_string_values(detail.get("datas_pedido")))
            created_values.extend(_stage_dates(detail.get("etapas_pedido"), "data_pedido"))
            created_dates, created_invalid = _date_values(created_values)
            record["created_values"].extend(value for value in created_dates if value not in record["created_values"])
            record["created_invalid"].extend(value for value in created_invalid if value not in record["created_invalid"])

            delivery_values = _stage_dates(detail.get("etapas_pedido"), "entregue")
            delivery_values.extend(_string_values(detail.get("data_entrega")))
            delivery_dates, delivery_invalid = _date_values(delivery_values)
            record["delivery_values"].extend(value for value in delivery_dates if value not in record["delivery_values"])
            record["delivery_invalid"].extend(value for value in delivery_invalid if value not in record["delivery_invalid"])
            record["associacao_incompleta"] = record["associacao_incompleta"] or bool(detail.get("associacao_incompleta"))
            record["status_incompleto"] = record["status_incompleto"] or bool(detail.get("status_incompleto"))
            record["legado"] = record["legado"] or legacy

    for record in grouped.values():
        created_values = record["created_values"]
        record["criacao"] = created_values[0] if len(created_values) == 1 else None
        record["conclusao"] = max(record["delivery_values"]) if record["delivery_values"] else None
        record["status"] = ", ".join(record["status_values"])
        record["serie"] = ", ".join(record["series"])
        statuses = [value.casefold() for value in record["status_values"]]
        record["encerrada"] = bool(statuses) and all(
            any(token in status for token in _SIMPRESS_FINISHED_TOKENS)
            for status in statuses
        )
        record["snapshot_id"] = str(snapshot.get("id") or "")
        record["atualizado_em"] = str(snapshot.get("atualizado_em") or "")
    return grouped, insufficient


def _simpress_insufficient_reason(record: Mapping[str, Any], month: ReportMonth) -> str:
    if record.get("associacao_incompleta"):
        return "Uma linha associa vários pedidos; datas e status não podem ser atribuídos com segurança."
    if record.get("created_invalid"):
        return "A data do pedido é inválida e não pode ser posicionada no mês."
    created_values = record.get("created_values")
    if isinstance(created_values, list) and len(created_values) > 1:
        return "A importação contém datas de pedido divergentes para o mesmo identificador."
    if record.get("delivery_invalid") and not record.get("delivery_values"):
        return "A data de entrega está inválida e não pode ser posicionada no mês."
    created = record.get("criacao")
    completed = record.get("conclusao")
    if created is None and completed is None:
        return "Não há data do pedido nem data de entrega para posicionar este registro no mês."
    if record.get("status_incompleto") and completed is None and (created is None or created <= month.end):
        return "Há equipamento sem status neste pedido; não é possível confirmar se ele seguia em andamento."
    if not record.get("status") and completed is None and (created is None or created <= month.end):
        return "O status não foi registrado e não é possível confirmar se o pedido seguia em andamento."
    return ""


def _month_situation(month: ReportMonth, opened: Optional[date], closed: Optional[date], finished: bool) -> List[str]:
    situation = []
    if month.contains(opened):
        situation.append(OPENED)
    if month.contains(closed):
        situation.append(CLOSED)
    open_at_end = opened is not None and opened <= month.end and (
        (closed is None and not finished) or (closed is not None and closed > month.end)
    )
    if open_at_end:
        situation.append(PENDING)
    return situation


def _oracle_records(snapshots: Iterable[Mapping[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """Oracle OS deduplicated across imports; the newest snapshot wins."""
    oracle: Dict[str, Dict[str, Any]] = {}
    for snapshot in snapshots:
        for ticket in snapshot.get("chamados") or []:
            if not isinstance(ticket, dict):
                continue
            serial = str(ticket.get("serie") or "")
            for item in ticket.get("oracle") or []:
                if not isinstance(item, dict):
                    continue
                identifier = str(item.get("ordem_servico") or item.get("solicitacao") or "").strip()
                key = _key(identifier) or f"{_key(serial)}|{item.get('data_criacao') or ''}"
                oracle[key] = {
                    "fonte": "Oracle",
                    "identificador": identifier,
                    "serie": str(item.get("serie") or serial),
                    "status": " / ".join(
                        part for part in (str(item.get("status") or ""), str(item.get("sub_status") or "")) if part
                    ),
                    "criacao": _parse_date(item.get("data_criacao")),
                    "conclusao": _parse_date(item.get("data_conclusao")),
                    "encerrada": _is_closed(item),
                }
    return oracle


def tickets_section(report: Mapping[str, Any], month: ReportMonth) -> Dict[str, Any]:
    """Count each Oracle OS and Simpress pedido once; newer imports replace older order state."""
    simpress: Dict[str, Dict[str, Any]] = {}
    insufficient: List[Dict[str, Any]] = []
    snapshots = ticket_report_snapshots(dict(report))
    oracle = _oracle_records(snapshots)
    for snapshot in snapshots:
        snapshot_orders, snapshot_insufficient = _simpress_orders_in_snapshot(snapshot)
        insufficient.extend(snapshot_insufficient)
        # An explicitly incomplete newer observation must supersede older counts too.
        # Otherwise the report counts a stale order while listing it as insufficient.
        blocked_orders = {
            _key(identifier)
            for item in snapshot_insufficient
            for identifier in item["identificadores"]
        }
        for key in blocked_orders:
            simpress.pop(key, None)
        # A snapshot map already combines equipment rows. Reassignment here makes the
        # latest import authoritative when the same request appears again.
        for key, record in snapshot_orders.items():
            if key not in blocked_orders:
                simpress[key] = record

    def count(records: Mapping[str, Dict[str, Any]], source: str) -> Dict[str, int]:
        counts = {"abertas": 0, "concluidas": 0, "pendentes": 0, "encerradas_sem_data": 0}
        for key, record in records.items():
            reason = _simpress_insufficient_reason(record, month) if source == "Simpress" else ""
            if reason:
                insufficient.append({
                    "fonte": source,
                    "serie": ", ".join(record.get("series") or [str(record.get("serie") or "")]),
                    "identificadores": [str(record.get("identificador") or "")],
                    "motivo": reason,
                    "importacao": str(record.get("snapshot_id") or ""),
                    "atualizado_em": str(record.get("atualizado_em") or ""),
                })
                continue
            record["situacao"] = _month_situation(month, record["criacao"], record["conclusao"], record["encerrada"])
            counts["abertas"] += OPENED in record["situacao"]
            counts["concluidas"] += CLOSED in record["situacao"]
            counts["pendentes"] += PENDING in record["situacao"]
            counts["encerradas_sem_data"] += bool(
                record["encerrada"] and record["conclusao"] is None
                and record["criacao"] is not None and record["criacao"] <= month.end
            )
        return counts

    oracle_counts = count(oracle, "Oracle")
    simpress_counts = count(simpress, "Simpress")
    detail = sorted(
        (record for record in [*oracle.values(), *simpress.values()] if record.get("situacao")),
        key=lambda record: (record["fonte"], record["criacao"] or date.min, record["identificador"]),
    )
    insufficient.sort(key=lambda item: (
        str(item.get("fonte") or ""), str(item.get("serie") or ""),
        str(item.get("identificadores") or []), str(item.get("importacao") or ""),
    ))
    return {
        "oracle": oracle_counts,
        "simpress": simpress_counts,
        "linhas": detail,
        "dados_insuficientes": insufficient,
        "importacoes": len(snapshots),
        "ultima_importacao": str(report.get("atualizado_em") or ""),
    }


# Trends ------------------------------------------------------------------

def _window_average(
    oracle: Mapping[str, Mapping[str, Any]], start: date, end: date,
) -> Tuple[Optional[float], int, int]:
    days = [
        (record["conclusao"] - record["criacao"]).days
        for record in oracle.values()
        if record["conclusao"] and record["criacao"] and start <= record["conclusao"] <= end
        and record["conclusao"] >= record["criacao"]
    ]
    undated = sum(
        1 for record in oracle.values()
        if record["encerrada"] and record["conclusao"] is None
        and record["criacao"] is not None and start <= record["criacao"] <= end
    )
    return (round(sum(days) / len(days), 1) if days else None), len(days), undated


def build_trends(
    *, dias: int, today: date, comparison_history: Sequence[Any], ticket_report: Mapping[str, Any],
    cadastro_sebrae: Optional[Mapping[str, bool]] = None,
) -> Dict[str, Any]:
    """Aggregates only: mean OS duration (current vs previous window) and the no-access series."""
    start = today - timedelta(days=dias - 1)
    previous_start = start - timedelta(days=dias)
    oracle = _oracle_records(ticket_report_snapshots(dict(ticket_report)))
    mean, closed, undated = _window_average(oracle, start, today)
    previous_mean, previous_closed, _undated = _window_average(oracle, previous_start, start - timedelta(days=1))
    points: List[Tuple[datetime, Dict[str, Any]]] = []
    oldest: Optional[date] = None
    for event in comparison_history:
        if not isinstance(event, dict) or is_restoration(event) or event.get("id") == PINNED_BASELINE_ID:
            continue
        moment = _event_local_date(event)
        summary, comparison = event.get("resumo"), event.get("comparacao")
        listed = comparison.get("sem_acesso_7_dias") if isinstance(comparison, dict) else None
        raw = summary.get("sem_acesso_7_dias") if isinstance(summary, dict) else None
        has_raw = isinstance(raw, int) and not isinstance(raw, bool)
        if moment is None or not (isinstance(listed, list) or has_raw):
            continue
        oldest = moment.date() if oldest is None else min(oldest, moment.date())
        if not start <= moment.date() <= today:
            continue
        # Mesma regra do F3 e do sino (sem Backup e Administrador); evento antigo sem lista usa o resumo.
        total = len(sem_servidor(filtrar_backup_e_administrador(listed), cadastro_sebrae, so_endpoint=True)) if isinstance(listed, list) else raw
        points.append((moment, {"horario": str(event.get("horario")), "data": moment.date().isoformat(), "total": total}))
    points.sort(key=lambda entry: entry[0])
    return {
        "dias": dias,
        "inicio": start.isoformat(),
        "data_corte": today.isoformat(),
        "tempo_medio_os": {
            "media_dias": mean, "encerradas": closed, "encerradas_sem_data": undated,
            "media_dias_anterior": previous_mean, "encerradas_anterior": previous_closed,
        },
        "sem_acesso_7_dias": {
            "pontos": [point for _moment, point in points],
            "historico_desde": oldest.isoformat() if oldest else None,
        },
    }


# Report ------------------------------------------------------------------

def build_monthly_report(
    month: ReportMonth,
    *,
    equipment: Iterable[Mapping[str, Any]],
    stats: Mapping[str, Any],
    comparison_history: Sequence[Any],
    comparison_display: Callable[[Dict[str, Any]], Dict[str, Any]],
    ticket_report: Mapping[str, Any],
    generated_at: datetime,
) -> Dict[str, Any]:
    return {
        "mes": month,
        "gerado_em": generated_at,
        "inventario": inventory_section(equipment, stats),
        "comparacao": comparison_section(comparison_history, month, comparison_display),
        "os": tickets_section(ticket_report, month),
    }


# Chamados (F5) -----------------------------------------------------------
# Only on GET /api/relatorio-mensal/dados: summary_rows and the workbook never read the "sebrae" key.

def _sebrae_text(value: Any) -> str:
    return " ".join(mascarar_cpfs(omitir_credenciais(value)).split())


def _sebrae_ticket_key(cell: Any, row: Any) -> Tuple[str, str]:
    """(chave, chamado) of a Dashboard row: its first UTIC, else an old 5-digit number, else ``linha:N``."""
    if isinstance(cell, float) and cell.is_integer():
        cell = int(cell)
    text = "" if cell is None else str(cell).strip()
    utics = extrair_numeros(text)
    if utics:
        return utics[0], utics[0]
    old = _SEBRAE_OLD_NUMBER.search(text)
    if old:
        return old.group(0), old.group(0)
    return f"linha:{row}", _sebrae_text(text)


def _sebrae_utic(value: Any) -> str:
    try:
        return chave_do_numero(str(value or ""))
    except ValueError:
        return ""  # a stale ``linha:N`` key would point at a row that may have moved since


def _sebrae_date(value: Any) -> Optional[date]:
    """São Paulo calendar day of a ticket date; naive values (Dashboard, SoftExpert) already are São Paulo time."""
    if isinstance(value, datetime):
        return value.astimezone(SAO_PAULO).date() if value.tzinfo else value.date()
    if isinstance(value, date):
        return value
    text = str(value or "").strip()
    parsed = interpretar_data(text)
    if parsed is None:
        try:
            parsed = datetime.fromisoformat(text)  # site timestamps
        except ValueError:
            try:
                parsed = datetime.strptime(text, "%d/%m/%Y")  # day typed by hand in the Dashboard
            except ValueError:
                return None
    return parsed.astimezone(SAO_PAULO).date() if parsed.tzinfo else parsed.date()


def _ficha_serial(ficha: Mapping[str, Any]) -> str:
    for fact in ficha.get("fatos") or ():
        if isinstance(fact, (list, tuple)) and len(fact) >= 2 and re.fullmatch(r"s[ée]rie", str(fact[0]).strip(), re.I):
            return str(fact[1] or "").strip()
    return ""


def sebrae_tickets_section(sources: Mapping[str, Any], month: ReportMonth) -> Dict[str, Any]:
    """Tickets of the Chamados tab (F5) opened or finished in ``month``.

    ``sources``: ``dashboard`` (rows of ``sebrae_dashboard.ler_datas_chamados``), ``novos`` (``ChamadoSoftExpert``
    of the last search) and ``finalizacao`` (``sebrae_finalizacao.ler_estado``). One ticket per key: the UTIC of
    column C, else its old 5-digit number, else ``linha:N``; a repeated key keeps its first opening and last
    closing. A finish by the site (status ``ok``) wins over column R. ``sem_data`` counts tickets without any date.
    """
    tickets: Dict[str, Dict[str, Any]] = {}

    def ticket(key: str, shown: str, title: Any, serial: Any) -> Dict[str, Any]:
        item = tickets.setdefault(key, {"chave": key, "chamado": shown, "titulo": "", "serie": "",
                                        "abertura": None, "finalizacao": None})
        item["titulo"] = item["titulo"] or _sebrae_text(title)
        item["serie"] = item["serie"] or str(serial or "").strip()
        return item

    for row in sources.get("dashboard") or ():
        item = ticket(*_sebrae_ticket_key(row.get("chamado"), row.get("linha")), row.get("titulo"), row.get("serie"))
        item["abertura"] = min(filter(None, (item["abertura"], _sebrae_date(row.get("abertura")))), default=None)
        item["finalizacao"] = max(filter(None, (item["finalizacao"], _sebrae_date(row.get("encerramento")))), default=None)
    for novo in sources.get("novos") or ():
        key = _sebrae_utic(getattr(novo, "numero", ""))
        if key:
            item = ticket(key, key, getattr(novo, "titulo", ""), "")
            item["abertura"] = item["abertura"] or _sebrae_date(getattr(novo, "habilitada_em", ""))
    for number, record in (sources.get("finalizacao") or {}).items():
        record = record if isinstance(record, Mapping) else {}
        finish_raw = record.get("finalizacao")
        finish = finish_raw if isinstance(finish_raw, Mapping) else {}
        closed = _sebrae_date(finish.get("encerrado_em")) or _sebrae_date(finish.get("em"))
        key = _sebrae_utic(number)
        if finish.get("status") == SEBRAE_FINISHED_OK and closed and key:
            ficha_raw = record.get("ficha")
            ficha = ficha_raw if isinstance(ficha_raw, Mapping) else {}
            ticket(key, key, ficha.get("titulo"), _ficha_serial(ficha))["finalizacao"] = closed

    rows: List[Dict[str, Any]] = []
    undated = 0
    for item in tickets.values():
        opened, closed = item["abertura"], item["finalizacao"]
        if opened is None and closed is None:
            undated += 1
            continue
        in_month = [(label, day) for label, day in ((SEBRAE_OPENED, opened), (SEBRAE_CLOSED, closed)) if month.contains(day)]
        if in_month:
            rows.append({**item, "abertura": opened.isoformat() if opened else None,
                         "finalizacao": closed.isoformat() if closed else None,
                         "situacoes": [label for label, _day in in_month], "_recente": max(day for _label, day in in_month)})
    rows.sort(key=lambda row: row["chave"])
    rows.sort(key=lambda row: row.pop("_recente"), reverse=True)  # most recent date of the month first
    return {
        "abertos": sum(SEBRAE_OPENED in row["situacoes"] for row in rows),
        "finalizados": sum(SEBRAE_CLOSED in row["situacoes"] for row in rows),
        "sem_data": undated,
        "linhas": rows,
    }


def sebrae_sources_from_state(state_dir: Path) -> Optional[Dict[str, Any]]:
    """The three local sources of ``sebrae_tickets_section``; ``None`` without an imported Dashboard. Reads only."""
    caminhos = sebrae_novos.caminhos_padrao(state_dir)
    existentes = sebrae_novos.ler_existentes(caminhos.existentes)
    if existentes is None:
        return None
    conteudo = sebrae_novos.ler_planilha(sebrae_novos.caminho_planilha(caminhos), existentes["sha256"])
    if conteudo is None:
        raise DomainBusyError("A cópia do Dashboard importado não foi encontrada; importe-o de novo na aba Automação (F4).")
    novos = sebrae_novos.ler_novos(caminhos.novos, existentes["numeros"]) or {}
    return {
        "dashboard": ler_datas_chamados(conteudo),
        "novos": novos.get("chamados") or [],
        "finalizacao": sebrae_finalizacao.ler_estado(sebrae_finalizacao.pasta_estado(caminhos.existentes)),
    }


def _date_text(value: Any) -> str:
    if isinstance(value, datetime):
        return value.strftime("%d/%m/%Y %H:%M")
    if isinstance(value, date):
        return value.strftime("%d/%m/%Y")
    if isinstance(value, str) and value:
        parsed = _parse_date(value)
        return parsed.strftime("%d/%m/%Y") if parsed else value
    return ""


def summary_rows(report: Mapping[str, Any]) -> List[Tuple[str, str, Any, str]]:
    """(bloco, indicador, valor, origem) shown on the Resumo sheet."""
    inventory = report["inventario"]
    comparison = report["comparacao"]
    tickets = report["os"]
    base = f"Base oficial EquipamentosDetalhes ({inventory['arquivo_origem'] or 'arquivo não informado'})"
    oracle, simpress = tickets["oracle"], tickets["simpress"]
    rows: List[Tuple[str, str, Any, str]] = [
        ("Inventário", "Equipamentos na base", inventory["total"], f"{base}: séries únicas."),
        ("Inventário", "Unidades com equipamentos", inventory["unidades"], "Cidade + endereço de instalação distintos."),
        ("Inventário", "Linhas sem número de série", inventory["linhas_sem_serie"], "Não entram no total."),
        ("Inventário", "Séries duplicadas", len(inventory["series_duplicadas"]),
         ", ".join(inventory["series_duplicadas"]) or "Nenhuma; cada série conta uma vez."),
        ("Última comparação", "Data da comparação", _date_text(comparison["horario"]) or NO_RECORDS,
         "Atualização de inventário mais recente até o fim do mês."),
        ("Última comparação", SECTION_ENDPOINT, comparison["contagens"][SECTION_ENDPOINT], "Histórico de planilhas."),
        ("Última comparação", SECTION_SIMPRESS, comparison["contagens"][SECTION_SIMPRESS],
         "Histórico de planilhas, sem os notebooks próprios do Sebrae."),
        ("Última comparação", SECTION_LOCATION, comparison["contagens"][SECTION_LOCATION],
         "Histórico de planilhas; PRNOTESJP, PRNOTERL e PRNOTEARC contam como Curitiba."),
        ("Última comparação", "Atualizações registradas no mês", comparison["atualizacoes_no_mes"], "Histórico de planilhas."),
        ("OS do mês", "OS Oracle abertas no mês", oracle["abertas"], "Data de criação no Oracle."),
        ("OS do mês", "OS Oracle concluídas no mês", oracle["concluidas"], "Data de conclusão no Oracle."),
        ("OS do mês", "OS Oracle pendentes no fim do mês", oracle["pendentes"], "Criadas até o fim do mês e sem conclusão até ele."),
        ("OS do mês", "Pedidos Simpress abertos no mês", simpress["abertas"], "Data do pedido na Simpress."),
        ("OS do mês", "Pedidos Simpress entregues no mês", simpress["concluidas"], "Etapa Pedido entregue na Simpress."),
        ("OS do mês", "Pedidos Simpress em andamento no fim do mês", simpress["pendentes"], "Feitos até o fim do mês e sem entrega até ele."),
        ("OS do mês", "Encerrados sem data", oracle["encerradas_sem_data"] + simpress["encerradas_sem_data"],
         "Status encerrado sem data de conclusão ou entrega; fora das contagens do mês."),
        ("OS do mês", "Ocorrências sem dados por pedido", len(tickets["dados_insuficientes"]),
         "Importações sem vínculo individual ou datas/status suficientes; não entram nas contagens do mês."),
    ]
    return rows


_HEADER_FILL = PatternFill("solid", fgColor="10213A")
_BLOCK_FILL = PatternFill("solid", fgColor="E6F4FA")
_HEADER_FONT = Font(bold=True, color="FFFFFF")


def _safe(value: Any) -> Any:
    if value is None:
        return ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value
    text = str(value)[:32767]
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text


def _table(sheet: Any, headers: Sequence[str], rows: Iterable[Sequence[Any]], empty: str = NO_RECORDS) -> None:
    sheet.append(list(headers))
    for cell in sheet[sheet.max_row]:
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
    count = 0
    for row in rows:
        sheet.append([_safe(value) for value in row])
        count += 1
    if not count:
        sheet.append([empty])
    sheet.freeze_panes = "A2"
    _fit(sheet)


def _fit(sheet: Any) -> None:
    for column in sheet.columns:
        width = max((len(str(cell.value or "")) for cell in column), default=8)
        sheet.column_dimensions[get_column_letter(column[0].column)].width = min(max(width + 2, 10), 70)


def report_filename(month: ReportMonth) -> str:
    return f"Relatorio-mensal-{month.key}.xlsx"


def build_monthly_report_workbook(report: Mapping[str, Any]) -> Tuple[BytesIO, str]:
    contract = client_contract()
    if not contract:
        raise DomainValidationError(CLIENT_NOT_CONFIGURED, status_code=422)
    month: ReportMonth = report["mes"]
    workbook = Workbook()
    summary = workbook.active
    summary.title = "Resumo"
    summary.append([f"Relatório mensal — {month.label}"])
    summary["A1"].font = Font(bold=True, size=14)
    summary.append([f"Contrato {contract} - {SUPPORTED_CONTRACT_LEGAL_NAME}"])
    summary.append([f"Gerado em {_date_text(report['gerado_em'])}"])
    inventory = report["inventario"]
    summary.append([f"Inventário: base atual ({inventory['arquivo_origem'] or 'sem arquivo'}, carregada em {inventory['carregada_em'] or '-'})."])
    tickets = report["os"]
    summary.append([
        f"OS: {tickets['importacoes']} importação(ões) no histórico; última em {_date_text(tickets['ultima_importacao']) or '-'}."
    ])
    summary.append([])
    summary.append(["Indicador", "Valor", "Origem"])
    for cell in summary[summary.max_row]:
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
    current_block = None
    for block, label, value, origin in summary_rows(report):
        if block != current_block:
            summary.append([block])
            summary[summary.max_row][0].font = Font(bold=True)
            for cell in summary[summary.max_row][:3]:
                cell.fill = _BLOCK_FILL
            current_block = block
        summary.append([_safe(label), _safe(value), _safe(origin)])
        summary[summary.max_row][1].alignment = Alignment(horizontal="right")
    summary.column_dimensions["A"].width = 46
    summary.column_dimensions["B"].width = 18
    summary.column_dimensions["C"].width = 80

    _table(workbook.create_sheet("Inventário por tipo"), ("Tipo", "Equipamentos"), inventory["por_tipo"])
    _table(workbook.create_sheet("Inventário por unidade"), ("Cidade", "Endereço", "Equipamentos"), inventory["por_unidade"])
    _table(
        workbook.create_sheet("Comparação"),
        ("Seção", "Hostname", "Série", "Local previsto", "Local na Simpress"),
        ((line["secao"], line["hostname"], line["serie"], line["local_previsto"], line["local_simpress"])
         for line in report["comparacao"]["linhas"]),
        "Sem pendências na última comparação.",
    )
    _table(
        workbook.create_sheet("OS do mês"),
        ("Fonte", "OS/Pedido", "Série", "Status", "Criação", "Conclusão", "Situação no mês"),
        ((record["fonte"], record["identificador"], record["serie"], record["status"],
          _date_text(record["criacao"]), _date_text(record["conclusao"]), "; ".join(record["situacao"]))
         for record in tickets["linhas"]),
    )
    _table(
        workbook.create_sheet("OS sem dados"),
        ("Fonte", "Série", "OS/Pedidos possíveis", "Motivo", "Importação", "Data da importação"),
        ((item["fonte"], item["serie"], ", ".join(item["identificadores"]), item["motivo"],
          item["importacao"], item["atualizado_em"])
         for item in tickets["dados_insuficientes"]),
        "Sem dados insuficientes.",
    )
    output = BytesIO()
    workbook.save(output)
    output.seek(0)
    return output, report_filename(month)
