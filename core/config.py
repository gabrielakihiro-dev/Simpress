"""Project-relative paths and limits used by the local application."""

import json
import os
import re
import tempfile
from collections.abc import Mapping
from pathlib import Path


# Versão do app: FastAPI (main.py) e manifesto do Pacote local (domains/pacote_local.py).
APP_VERSION = "1.3.0"
BASE_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = BASE_DIR / "data"
STATE_DIR = DATA_DIR / "state"
LOG_DIR = DATA_DIR / "logs"
STATIC_DIR = BASE_DIR / "static"
INPUT_DIR = DATA_DIR / "planilhas_entrada"
_automatic_inventory_inbox_override = str(os.environ.get("SIMPRESS_IMPORT_INBOX_DIR") or "").strip()
AUTOMATIC_INVENTORY_INBOX_DIR = Path(
    _automatic_inventory_inbox_override or STATE_DIR / "entrada_automatica"
).expanduser()
if not AUTOMATIC_INVENTORY_INBOX_DIR.is_absolute():
    AUTOMATIC_INVENTORY_INBOX_DIR = BASE_DIR / AUTOMATIC_INVENTORY_INBOX_DIR
AUTOMATIC_INVENTORY_INBOX_DIR = AUTOMATIC_INVENTORY_INBOX_DIR.resolve(strict=False)
AUTOMATIC_INVENTORY_IMPORT_POLL_SECONDS = 10
_automatic_ticket_inbox_override = str(os.environ.get("SIMPRESS_TICKET_IMPORT_INBOX_DIR") or "").strip()
AUTOMATIC_TICKET_INBOX_DIR = Path(
    _automatic_ticket_inbox_override or STATE_DIR / "entrada_chamados"
).expanduser()
if not AUTOMATIC_TICKET_INBOX_DIR.is_absolute():
    AUTOMATIC_TICKET_INBOX_DIR = BASE_DIR / AUTOMATIC_TICKET_INBOX_DIR
AUTOMATIC_TICKET_INBOX_DIR = AUTOMATIC_TICKET_INBOX_DIR.resolve(strict=False)
AUTOMATIC_TICKET_IMPORT_POLL_SECONDS = 10
# Last month's contract report is saved here once (docs/operacao/relatorio-mensal-automatico.md).
MONTHLY_REPORTS_DIR = DATA_DIR / "relatorios_mensais"
MONTHLY_REPORT_FIRST_CHECK_SECONDS = 30
MONTHLY_REPORT_CHECK_SECONDS = 3600
TEMPLATE_FILE = INPUT_DIR / "(MODELO) - TRANSFERENCIA SIMPRESS.xlsx"
DETAILS_UPLOAD_FILE = INPUT_DIR / "EquipamentosDetalhes_atual.xlsx"
ENDPOINT_UPLOAD_FILE = INPUT_DIR / "InvAllComputersSummary_atual.xlsx"
EXPORT_MODEL_FILE = BASE_DIR / "modelos" / "EquipamentosDetalhes-exportacao.xlsx"
UPLOAD_BACKUPS_DIR = INPUT_DIR / "_backups"

MAX_UPLOAD_BYTES = 60 * 1024 * 1024
MAX_UX_ALIAS_BYTES = 20 * 1024 * 1024
MAX_UPLOAD_REQUEST_BYTES = 2 * MAX_UPLOAD_BYTES + 1024 * 1024
MAX_API_REQUEST_BYTES = 1024 * 1024
# Assistant voice message: 16 kHz mono 16-bit WAV, 120 s = about 3.7 MiB.
MAX_ASSISTANT_AUDIO_BYTES = 5 * 1024 * 1024
# Assistant attachment (PDF, .docx or image): the route also limits each type (images are smaller).
MAX_ASSISTANT_ATTACHMENT_BYTES = 10 * 1024 * 1024
MAX_CONCURRENT_UPLOAD_REQUESTS = 1
# Max idle gap between request body chunks; frees the single upload slot from stalled clients.
REQUEST_BODY_IDLE_TIMEOUT_SECONDS = 30.0
MAX_CONCURRENT_WORKBOOK_PARSERS = 1
HISTORY_RETENTION_DAYS = 60
# Home alert: the official EquipamentosDetalhes base older than this many days (docs/operacao/alerta-base-desatualizada.md).
STALE_BASE_ALERT_DAYS = 7
# Home alert: open tickets without an Oracle update for this many days (docs/operacao/alertas-os-divergencias.md).
STALE_TICKET_ALERT_DAYS = 7
# Notification alert: notebooks/MacBooks without Endpoint access; after the limit the Endpoint drops the row
# (docs/operacao/alertas-os-divergencias.md, section "Sem acesso há 60 dias").
LONG_UNUSED_WARNING_DAYS = 55
LONG_UNUSED_LIMIT_DAYS = 60
MAX_XLSX_ARCHIVE_ENTRIES = 10000
MAX_XLSX_UNCOMPRESSED_BYTES = 192 * 1024 * 1024
# Technical safeguards for the read-only inventory parser, not business row limits.
MAX_XLSX_WORKSHEETS = 128
MAX_XLSX_WORKSHEET_ROWS = 70_000
MAX_XLSX_WORKSHEET_COLUMNS = 16_384
MAX_XLSX_TOTAL_CELLS = 3_500_000
MAX_XLSX_TOTAL_MERGED_CELLS = MAX_XLSX_TOTAL_CELLS
MAX_XLSX_CONTROL_XML_BYTES = 8 * 1024 * 1024


def format_size_limit(byte_count: int) -> str:
    """Render a byte limit for user-facing messages, so labels follow the configured values."""
    if byte_count >= 1024 * 1024:
        return f"{byte_count / (1024 * 1024):g} MB"
    if byte_count >= 1024:
        return f"{byte_count / 1024:g} KB"
    return f"{byte_count} bytes"

CUSTOM_UNIDADES_FILE = STATE_DIR / "unidades_custom.json"
MODIFIED_APELIDOS_FILE = STATE_DIR / "apelidos_modificados" / "apelidos_modificados.json"
MANUAL_USERS_FILE = STATE_DIR / "usuarios_manuais" / "usuarios_manuais.json"
ENTRA_USERS_FILE = STATE_DIR / "usuarios_entra_pr.json"
MANUAL_PERSON_NAMES_FILE = STATE_DIR / "nomes_pessoas_manuais.json"
ENTRA_INBOX_DIR = STATE_DIR / "entrada_usuarios_entra"
REMOVED_ENDPOINT_HOSTNAMES_FILE = STATE_DIR / "hostnames_removidos" / "hostnames_removidos.json"
# Remoções no Endpoint Central com resultado incerto (ou sem gravação local): bloqueiam um novo clique irreversível.
ENDPOINT_REMOVAL_PENDING_FILE = STATE_DIR / "endpoint_remocoes_pendentes.json"
ALIAS_HISTORY_FILE = STATE_DIR / "historico_alteracoes.json"
# Aviso do sino "hostnames atualizados": regravado a cada importação do InvAll.
ENDPOINT_HOSTNAMES_ATUALIZADOS_FILE = STATE_DIR / "endpoint_hostnames_atualizados.json"
COMPARISON_HISTORY_FILE = STATE_DIR / "historico_comparacoes" / "historico_comparacoes.json"
TICKET_REPORT_FILE = STATE_DIR / "historico_chamados.json"
TRANSFER_HISTORY_FILE = STATE_DIR / "historico_transferencias.json"
COVERAGE_FILE = STATE_DIR / "operacao_cobertura.json"
COVERAGE_ARCHIVE_FILE = STATE_DIR / "operacao_cobertura_arquivados.json"
BACKUPS_REGIONAIS_FILE = STATE_DIR / "backups_regionais.json"
ASSISTANT_INSTRUCTIONS_FILE = STATE_DIR / "assistente_instrucoes.json"
ASSISTANT_NOTES_FILE = STATE_DIR / "assistente_notas.json"
ASSISTANT_WEB_SEARCH_FILE = STATE_DIR / "assistente_busca_web.json"
TRANSACTION_ROOT = BASE_DIR

SUPPORTED_CONTRACT_LEGAL_NAME = "SERV DE APOIO AS MICRO E PEQ EMP DO PARANA SEBRAE PR"

# The transfer origin contact is personal data and is never versioned. It comes from the
# SIMPRESS_TRANSFER_ORIGIN_* environment variables or, field by field, from this git-ignored
# file (see config/contato_origem.exemplo.json); missing values stay empty.
TRANSFER_ORIGIN_CONTACT_FILE = BASE_DIR / "config" / "contato_origem.json"
# Personal accounts and the Dashboard folder used by the automation and the Outlook e-mail are never versioned either:
# environment variable first, then this git-ignored file (see config/contas_automacao.exemplo.json), else empty.
AUTOMATION_ACCOUNTS_FILE = BASE_DIR / "config" / "contas_automacao.json"


def local_setting(variable: str, key: str, path: Path = AUTOMATION_ACCOUNTS_FILE) -> str:
    """Environment variable (blank counts as missing), then ``key`` in the local JSON file, then ""."""
    value = str(os.environ.get(variable) or "").strip()
    if value:
        return value
    try:
        stored = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return ""
    from_file = stored.get(key) if isinstance(stored, dict) else None
    return from_file.strip() if isinstance(from_file, str) else ""


ENDPOINT_URL_PADRAO = "https://centralendpoint.pr.sebrae.com.br/webclient#/uems/inventory/computers"


def endpoint_url(path: Path = AUTOMATION_ACCOUNTS_FILE) -> str:
    """Link do Endpoint: SIMPRESS_ENDPOINT_URL, `endpoint_url` (Configuração local), senão o padrão. Fonte única
    das automações e dos links da interface."""
    return local_setting("SIMPRESS_ENDPOINT_URL", "endpoint_url", path) or ENDPOINT_URL_PADRAO


# The client's contract, billing CNPJ and own notebook series are real client data and never versioned:
# environment variable first, then this git-ignored file (see config/cliente.exemplo.json, written by the first
# access), else empty. Read on every call, so a file saved by the first access applies without restarting.
CLIENT_CONFIG_FILE = BASE_DIR / "config" / "cliente.json"
CLIENT_NOT_CONFIGURED = (
    "Dados do cliente não configurados nesta instalação (config/cliente.json). "
    "Preencha contrato e CNPJ de faturamento no primeiro acesso."
)


def client_contract() -> str:
    """Contract number of the client ("" when not configured or malformed: fail closed)."""
    value = local_setting("SIMPRESS_CLIENTE_CONTRATO", "contrato", CLIENT_CONFIG_FILE)
    return value if re.fullmatch(r"[1-9]\d{0,11}", value) else ""


def client_billing_cnpj() -> str:
    """Billing CNPJ used by the UX ticket ("" when not configured or malformed: fail closed)."""
    value = local_setting("SIMPRESS_CLIENTE_CNPJ_FATURAMENTO", "cnpj_faturamento", CLIENT_CONFIG_FILE)
    return value if re.fullmatch(r"\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}", value) else ""


_own_serials_cache: tuple[tuple, tuple[str, ...]] = ((), ())


def client_own_serials() -> tuple[str, ...]:
    """Raw serials of the client's own notebooks, left out of comparisons (comma list in the env, list in the file)."""
    global _own_serials_cache
    from_env = str(os.environ.get("SIMPRESS_CLIENTE_SERIES_SEBRAE_FORA") or "").strip()
    if from_env:
        return tuple(item.strip() for item in from_env.split(",") if item.strip())
    try:
        info = CLIENT_CONFIG_FILE.stat()
    except OSError:
        return ()
    # Comparisons call this once per row: parse again only when the file changed (path, mtime and size).
    key = (str(CLIENT_CONFIG_FILE), info.st_mtime_ns, info.st_size)
    if _own_serials_cache[0] == key:
        return _own_serials_cache[1]
    try:
        stored = json.loads(CLIENT_CONFIG_FILE.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return ()
    series = stored.get("series_sebrae_fora") if isinstance(stored, dict) else None
    result = tuple(str(item).strip() for item in series if str(item).strip()) if isinstance(series, list) else ()
    _own_serials_cache = (key, result)
    return result


def require_client_contract() -> str:
    """The configured contract, or ValueError with the first-access message (never a guessed value)."""
    contract = client_contract()
    if not contract:
        raise ValueError(CLIENT_NOT_CONFIGURED)
    return contract


# Per-city overrides of the SEBRAE/PR regional representatives (what the user edited on the Transferência screen).
REGIONAL_REPRESENTATIVES_FILE = BASE_DIR / "config" / "representantes_regionais.json"
# Local (git-ignored) default name, e-mail and phone of each representative; the versioned code keeps only the cities and
# hours. Shape: config/representantes_regionais_padrao.exemplo.json. Without this file the defaults are blank.
REGIONAL_REPRESENTATIVE_DEFAULTS_FILE = STATE_DIR / "representantes_regionais_padrao.json"
# Local (git-ignored, read-only) default text of the Outlook "Modelo 1 - Cabo": any of conta, para, cc, assunto, corpo.
# Shape: config/outlook_modelo_cabo_padrao.exemplo.json. Without this file the generic code default is used.
OUTLOOK_MODELO_CABO_DEFAULTS_FILE = STATE_DIR / "outlook_modelo_cabo_padrao.json"
# Coleta de peças (Transporte F2): modelo local APOIO_013 (fora do Git, tem dados pessoais), dados padrão do formulário
# e histórico só com data, NF, quantidade, estado e horário (domains/coleta_pecas.py).
COLETA_PECAS_MODEL_FILE = INPUT_DIR / "_modelos" / "coleta_pecas.xlsx"
COLETA_PECAS_PADROES_FILE = STATE_DIR / "coleta_pecas_padroes.json"
COLETA_PECAS_HISTORICO_FILE = STATE_DIR / "coleta_pecas_historico.json"
# Attachments of one Outlook e-mail live only while it is prepared, in a random subfolder deleted right after. Outside the
# repository on purpose: never in static/, in the local package, in backups nor in a OneDrive-synced Desktop. Resolved
# once so the 8.3 short name of %TEMP% (C:\Users\ADMINI~1) never reaches the PowerShell prefix check.
OUTLOOK_ANEXOS_TMP_DIR = Path(tempfile.gettempdir()).resolve() / "simpress_outlook_anexos"


def resolve_history_annotations_dir(base_dir: Path, environment: Mapping[str, str] | None = None) -> tuple[Path, bool]:
    """Choose a shared annotation folder when OneDrive or an override is available."""
    env = os.environ if environment is None else environment
    override = str(env.get("SIMPRESS_ANNOTATIONS_DIR") or "").strip()
    if override:
        path = Path(override).expanduser()
        if not path.is_absolute():
            path = Path(base_dir) / path
        return path.resolve(strict=False), True

    for variable in ("OneDriveCommercial", "OneDrive"):
        root = str(env.get(variable) or "").strip()
        if root and Path(root).expanduser().is_dir():
            return Path(root).expanduser() / "Aplicativos" / "Simpress" / "AnotacoesHistorico", True

    return Path(base_dir) / "anotacoes_historico", False


HISTORY_ANNOTATIONS_DIR, HISTORY_ANNOTATIONS_SYNC_ENABLED = resolve_history_annotations_dir(BASE_DIR)
LOCAL_HISTORY_ANNOTATION_OUTBOX_DIR = STATE_DIR / "anotacoes_historico_pendentes"
