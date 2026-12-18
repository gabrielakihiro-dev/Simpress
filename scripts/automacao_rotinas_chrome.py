"""Automação das rotinas de OS e de inventários no Google Chrome com Playwright.

O Chrome de automação usa um perfil próprio (``~/.chrome-automation``) e fica
escutando a porta de depuração local 9333. O script se conecta a ele pelo CDP,
abre uma aba nova para cada sistema e deixa o navegador aberto no final, para
que os logins (Oracle, UX Simpress e Endpoint Central) continuem válidos entre
as execuções. O Chrome pessoal do usuário não é tocado.

Rotinas:
- ``os``: Oracle (Gestão de Solicitações) + UX (Acompanhamento de pedidos),
  lote em ``data/state/entrada_chamados``.
- ``inventarios``: UX (Meus equipamentos) + Endpoint Central (Todos os
  computadores), lote em ``data/state/entrada_automatica``.
- ``usuarios``: confere no Endpoint Central as pendências de usuário logado
  (``scripts/verificar_usuarios_endpoint.py``); também roda no fim de ``inventarios`` e ``ambas``.
- ``ambas``: as duas, em sequência.
- ``login``: abre Endpoint, UX e Oracle e adianta o que não é senha/MFA (domínio ``pr-sebrae`` e
  "Fazer login" no Endpoint com a senha já preenchida pelo Chrome; conta Microsoft da Simpress no UX e no
  Oracle); depois espera o usuário.
- ``dashboard``: baixa uma cópia do Dashboard Operacional_SEBRAE no Excel Online (só leitura),
  importa no site local e roda a busca de chamados novos (``sebrae``).
- ``antigos``: lê no SoftExpert (só leitura) os chamados antigos em aberto com UTIC que ainda não foram lidos.

Cada exportação é clicada uma única vez; o arquivo é capturado pelo evento de
download do Playwright e gravado na pasta de Downloads com o nome original.
O login é sempre feito pelo usuário na janela do Chrome; o script apenas espera.
"""

from __future__ import annotations

import argparse
import ctypes.wintypes
import http.client
import importlib.util
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import zipfile
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable, Optional, TypeVar, cast
from urllib.parse import urlsplit

if TYPE_CHECKING:
    from playwright.sync_api import BrowserContext, Download, Page

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:  # o script roda sozinho (python scripts/...) e lê a configuração local do projeto
    sys.path.insert(0, str(ROOT))
from core.config import CLIENT_NOT_CONFIGURED, SUPPORTED_CONTRACT_LEGAL_NAME, client_contract, endpoint_url, local_setting  # noqa: E402

ONEDRIVE_DOWNLOADS = Path.home() / "OneDrive - SEBRAE" / "Downloads"
DOWNLOADS_DIR = ONEDRIVE_DOWNLOADS if ONEDRIVE_DOWNLOADS.is_dir() else Path.home() / "Downloads"
CHROME_PROFILE_DIR = Path(os.environ.get("SIMPRESS_CHROME_PROFILE", str(Path.home() / ".chrome-automation")))
CDP_PORT = int(os.environ.get("SIMPRESS_CHROME_PORT", "9333"))
CDP_URL = f"http://127.0.0.1:{CDP_PORT}"
ERROS_DIR = ROOT / "data" / "logs" / "automacao_chrome"

ORACLE_URL = "https://simpress.custhelp.com/AgentWeb/"
UX_PEDIDOS_URL = "https://ux.simpress.com.br/equipamentos/acompanhamento"
UX_EQUIPAMENTOS_URL = "https://ux.simpress.com.br/MeusEquipamentos/Index"
# Link do Endpoint: SIMPRESS_ENDPOINT_URL ou `endpoint_url` em config/contas_automacao.json (Configuração local),
# senão o padrão. Lido ao importar: a rotina (subprocesso) usa o novo na próxima execução; a consulta ao vivo, após reiniciar.
ENDPOINT_URL = endpoint_url()
# Telas de login abertas por `login` ("Abrir Chrome para login"); mesmo host do ENDPOINT_URL.
ENDPOINT_LOGIN_URL = f"{urlsplit(ENDPOINT_URL).scheme}://{urlsplit(ENDPOINT_URL).netloc}/client#/login"
UX_LOGIN_URL = "https://ux.simpress.com.br/ng/autenticacao/login"
# Contas e pasta são dados pessoais: vêm da variável de ambiente ou de config/contas_automacao.json (git-ignorado);
# sem nenhum dos dois ficam vazias e a rotina espera o usuário (ou recusa, no caso da pasta do Dashboard).
# None = ler na hora do uso (valor salvo pelo site vale sem reiniciar o servidor); texto (inclusive "") força o valor, como nos testes.
ENDPOINT_USUARIO: Optional[str] = None
ENDPOINT_DOMINIO = "pr-sebrae"  # valor do <select name="domainName"> (padrão da tela: "Autenticação local")
# Pasta do SharePoint de onde `dashboard` baixa (Mais ações > Baixar) e que recebe o arquivo final gerado pelo site ("Atualizar Dashboard").
DASHBOARD_PASTA_URL = local_setting("SIMPRESS_DASHBOARD_PASTA_URL", "dashboard_pasta_url")
DASHBOARD_FINAL = "Dashboard Operacional_SEBRAE.xlsx"  # nome gravado por routers/sebrae_dashboard.py
# Cópia do último "Atualizar Dashboard" (gravada pelo site); é a que `enviar` sobe, nunca um arquivo de Downloads.
DASHBOARD_SAIDA_DIR = ROOT / "data" / "state" / "sebrae_dashboard_saida"
# Contas escolhidas/digitadas na tela da Microsoft (só o e-mail; senha e MFA são sempre do usuário).
EMAIL_DASHBOARD = local_setting("SIMPRESS_DASHBOARD_EMAIL", "dashboard_email")
EMAIL_SOFTEXPERT = local_setting("SIMPRESS_SOFTEXPERT_EMAIL", "softexpert_email")

LOGIN_TIMEOUT_S = 10 * 60
CARREGAMENTO_MS = 90_000
DOWNLOAD_MS = 5 * 60_000
# Espera pela cópia que o próprio Chrome grava quando o Playwright recebe o download vazio.
COPIA_CHROME_S = 60
# Menor área (CSS px) em que os sites mantêm o layout de desktop usado pela rotina.
TELA_MINIMA = (1440, 720)
# Sinal de cancelamento: o painel local (ou ``--cancelar``) cria o arquivo e a rotina para no próximo ponto de espera;
# se ela não parar em CANCELAMENTO_FORCADO_S, o vigia da trava encerra o driver do Playwright (chamada travada).
CANCELAR_ARQUIVO = ROOT / "data" / "state" / "automacao_chrome.cancelar"
# Maior que uma fatia de espera (1 s) e uma janela de estabilidade (0,6 s): a parada normal vem antes.
CANCELAMENTO_FORCADO_S = 10.0
_inicio_execucao = 0.0


class RotinaErro(RuntimeError):
    """Falha de uma etapa que interrompe a rotina sem repetir cliques."""


def contrato_configurado() -> str:
    """Contrato do cliente (config/cliente.json), lido a cada chamada; sem ele a rotina para antes de abrir o site."""
    contrato = client_contract()
    if not contrato:
        raise RotinaErro(CLIENT_NOT_CONFIGURED)
    return contrato


def contrato_nome(contrato: str) -> str:
    """Texto que o UX mostra para o contrato: código, hífen e razão social."""
    return f"{contrato} - {SUPPORTED_CONTRACT_LEGAL_NAME}"


class EtapaInstavel(RotinaErro):
    """Falha recuperável de navegação (interferência detectada ou estado inesperado); nunca usada nos cliques irreversíveis."""


class DashboardDivergente(RotinaErro):
    """O Dashboard do SharePoint não é o importado; ``sha256`` identifica o arquivo baixado (a mesma divergência não adianta repetir)."""

    def __init__(self, mensagem: str, sha256: str) -> None:
        super().__init__(mensagem)
        self.sha256 = sha256


class EnvioNaoConfirmado(RotinaErro):
    """O upload do Dashboard terminou sem o aviso de concluído; ``andamento``: o SharePoint ainda mostrava o envio em andamento
    (navegar cancelaria o upload, então a rotina não confere baixando de novo)."""

    def __init__(self, mensagem: str, andamento: bool) -> None:
        super().__init__(mensagem)
        self.andamento = andamento


class EnvioNaoIniciado(RotinaErro):
    """O SharePoint recusou antes de qualquer substituição (só "Keep both", aviso de bloqueio na cópia pendente): nada subiu."""


class DashboardEmConflito(RotinaErro):
    """O SharePoint e o site alteraram a mesma célula: nada é enviado nem guardado como cópia pendente; a escolha é feita na tela.

    ``em_conflito`` é o que ``sebrae_finalizacao.erro_de_conflito`` e ``sebrae_fechar`` reconhecem (este script não é importado por eles)."""

    em_conflito = True


class RotinaCancelada(BaseException):
    """Pedido de cancelamento; deriva de BaseException para não ser engolido por ``except Exception``."""


class RotinaEncerrada(RotinaErro):
    """O vigia do cancelamento encerrou o driver do Playwright: a rotina terminou à força, não falhou."""


ENCERRADA_PELO_CANCELAMENTO = "Rotina encerrada pelo cancelamento; o Chrome continua aberto."
CANCELADA_PELO_USUARIO = "Rotina cancelada pelo usuário."


def pedir_cancelamento() -> None:
    CANCELAR_ARQUIVO.parent.mkdir(parents=True, exist_ok=True)
    CANCELAR_ARQUIVO.write_text(agora_iso(), encoding="utf-8")


def apagar_sinal_cancelamento() -> None:
    try:
        CANCELAR_ARQUIVO.unlink(missing_ok=True)
    except OSError:
        pass


def iniciar_controle_cancelamento() -> None:
    """Descarta um sinal deixado por execução anterior; só pedidos feitos depois do início valem."""
    global _inicio_execucao
    _inicio_execucao = time.time()
    apagar_sinal_cancelamento()


def cancelamento_pedido() -> bool:
    try:
        # Folga de 2 s: o relógio de arquivos do Windows é mais grosso que time.time().
        return CANCELAR_ARQUIVO.stat().st_mtime >= _inicio_execucao - 2
    except OSError:
        return False


def verificar_cancelamento(detalhe: str = "") -> None:
    if cancelamento_pedido():
        raise RotinaCancelada(detalhe)


def aguardar_estado(locator, state: str, timeout_ms: int | None = None) -> None:
    """``locator.wait_for`` em fatias de 1 s, conferindo o pedido de cancelamento entre elas."""
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    limite = time.time() + (CARREGAMENTO_MS if timeout_ms is None else timeout_ms) / 1000
    while True:
        verificar_cancelamento()
        restante = int((limite - time.time()) * 1000)
        try:
            locator.wait_for(state=state, timeout=max(1, min(1000, restante)))
            return
        except PlaywrightTimeout:
            if restante <= 1000:
                raise


def acionar_quando_pronto(
    acao,
    descricao: str,
    timeout_ms: int | None = None,
    confirmar=None,
    intervalo_s: float = 1.0,
) -> None:
    """Repete ``acao`` até funcionar (e ``confirmar()``, se houver, ser verdadeiro).

    Serve para telas que já mostram o elemento no DOM enquanto ainda exibem o esqueleto de
    carregamento: o clique falha ou não tem efeito até a tela ficar pronta. Confere o pedido de
    cancelamento a cada tentativa e, esgotado o prazo, levanta ``RotinaErro`` com a descrição.
    """
    limite = time.time() + (CARREGAMENTO_MS if timeout_ms is None else timeout_ms) / 1000
    ultimo_erro = ""
    while True:
        verificar_cancelamento()
        if confirmar is not None and confirmar():
            return
        try:
            acao()
            if confirmar is None or confirmar():
                return
            ultimo_erro = "a ação não teve efeito"
        except Exception as erro:
            ultimo_erro = str(erro).strip().splitlines()[0] if str(erro).strip() else type(erro).__name__
        if time.time() >= limite:
            segundos = (CARREGAMENTO_MS if timeout_ms is None else timeout_ms) // 1000
            raise RotinaErro(f"{descricao}: a tela não ficou pronta em {segundos} s ({ultimo_erro}).")
        time.sleep(intervalo_s)


_pagina_ativa_recuperacao: "Page | None" = None


def definir_pagina_ativa_para_recuperacao(pagina: "Page | None") -> None:
    """Página usada pelo recuperar padrão de ``etapa_resiliente`` (Escape) quando o chamador não passa um ``recuperar`` próprio."""
    global _pagina_ativa_recuperacao
    _pagina_ativa_recuperacao = pagina


def obter_posicao_cursor() -> tuple[int, int]:
    """Posição do cursor do sistema (Windows); o CDP move o cursor só dentro do renderer, nunca este."""
    ponto = ctypes.wintypes.POINT()
    ctypes.windll.user32.GetCursorPos(ctypes.byref(ponto))
    return (ponto.x, ponto.y)


def cursor_mudou(baseline: tuple[int, int], folga_px: int = 4) -> bool:
    """True se o cursor do sistema se moveu mais que ``folga_px`` desde ``baseline`` (sinal de interferência humana real)."""
    x, y = obter_posicao_cursor()
    return abs(x - baseline[0]) > folga_px or abs(y - baseline[1]) > folga_px


def aguardar_estabilidade_pre_clique(
    verificar: Callable[[], bool], descricao: str, espera_s: float = 0.6, janelas: int = 20
) -> None:
    """Confere, por breves silêncios, que o cursor não se moveu e ``verificar()`` ainda é verdade antes de um clique irreversível.

    Nunca repete o clique: só a espera é refeita (até ``janelas`` vezes, ~12 s com os padrões) quando o cursor se
    move ou o estado muda, nunca o clique em si. Esperar é seguro porque o clique ainda não aconteceu; um prazo
    curto abortaria Finalizar/Enviar anexo no meio do fluxo e deixaria o chamado a meio caminho. Levanta
    ``RotinaErro`` normal (nunca ``EtapaInstavel``) só depois de esgotar todas as janelas.
    """
    for tentativa in range(1, janelas + 1):
        baseline = obter_posicao_cursor()
        time.sleep(espera_s)
        verificar_cancelamento()
        cursor_instavel = cursor_mudou(baseline)
        if not cursor_instavel and verificar():
            marcar_clique_irreversivel()
            return
        if tentativa == janelas:
            motivo = "o cursor do sistema se moveu" if cursor_instavel else "o estado mudou"
            raise RotinaErro(f"{descricao}: {motivo} antes do clique; não cliquei para não repetir uma ação irreversível.")


def _recuperar_padrao() -> None:
    pagina = _pagina_ativa_recuperacao
    if pagina is not None:
        try:
            pagina.keyboard.press("Escape")
        except Exception:
            pass
    time.sleep(1)


T = TypeVar("T")


def etapa_resiliente(
    etapa: Callable[[], T],
    descricao: str,
    tentativas: int = 3,
    recuperar: Callable[[], None] | None = None,
) -> T:
    """Refaz ``etapa`` do zero ao levantar ``EtapaInstavel``; esgotadas as ``tentativas``, relança a falha original."""
    for tentativa in range(1, tentativas + 1):
        try:
            return etapa()
        except EtapaInstavel as erro:
            if tentativa >= tentativas:
                raise
            log("Etapa", f"{descricao}: tentativa {tentativa}/{tentativas} instável ({descrever_erro(erro, so_tipo=True)}); refazendo.")
            (recuperar or _recuperar_padrao)()
            verificar_cancelamento()
    raise AssertionError("inacessível: o loop sempre retorna ou relança")


def log(origem: str, mensagem: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] [{origem}] {mensagem}", flush=True)


def avisar(titulo: str, mensagem: str) -> None:
    """Aviso do Windows (melhor esforço; ``SIMPRESS_AVISOS=0`` desliga)."""
    try:
        from scripts.avisos_windows import notificar
    except ImportError:
        from avisos_windows import notificar  # type: ignore[no-redef]
    notificar(titulo, mensagem, log=lambda texto: log("Aviso do Windows", texto))


def agora_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


# --------------------------------------------------------------------------
# Log por execução (data/logs/automacao_chrome/<AAAAMMDD_HHMMSS>_<rotina>.log + .json)
# --------------------------------------------------------------------------

LOGS_MANTIDOS = 100


class _Espelho:
    """Repete no arquivo de log tudo o que vai para o console, com flush a cada escrita."""

    def __init__(self, console, execucao: "ExecucaoLog") -> None:
        self.console = console
        self.execucao = execucao
        self.pendente = ""

    def write(self, texto: str) -> int:
        self.console.write(texto)
        self.execucao.gravar(texto)
        self.pendente += texto
        *linhas, self.pendente = self.pendente.split("\n")
        for linha in linhas:
            if linha.startswith("[FALHA] "):
                self.execucao.falhas.append(linha[len("[FALHA] "):].strip())
        return len(texto)

    def flush(self) -> None:
        self.console.flush()

    def __getattr__(self, nome: str):
        return getattr(self.console, nome)


class ExecucaoLog:
    def __init__(self, rotina: str, pasta: Path) -> None:
        pasta.mkdir(parents=True, exist_ok=True)
        self.rotina = rotina
        self.caminho = nome_livre(pasta, f"{datetime.now():%Y%m%d_%H%M%S}_{rotina}.log")
        self.resumo_caminho = self.caminho.with_suffix(".json")
        self.inicio = agora_iso()
        self.lotes: list[str] = []
        self.capturas: list[str] = []
        self.falhas: list[str] = []
        self.detalhes: dict[str, Any] = {}
        self.arquivo = self.caminho.open("w", encoding="utf-8", newline="\n")
        self.originais = (sys.stdout, sys.stderr)
        sys.stdout = _Espelho(sys.stdout, self)  # type: ignore[assignment]
        sys.stderr = _Espelho(sys.stderr, self)  # type: ignore[assignment]
        self.salvar_resumo("em_andamento", None, None)

    def gravar(self, texto: str) -> None:
        if not self.arquivo.closed:
            self.arquivo.write(texto)
            self.arquivo.flush()

    def salvar_resumo(self, status: str, codigo: int | None, fim: str | None, mensagem: str = "") -> None:
        resumo: dict[str, Any] = {
            "rotina": self.rotina,
            "inicio": self.inicio,
            "fim": fim,
            "status": status,
            "codigo": codigo,
            "mensagem": mensagem,
            "log": str(self.caminho),
            "lotes": self.lotes,
            "capturas": self.capturas,
        }
        if self.detalhes:
            resumo["detalhes"] = self.detalhes
        temporario = self.resumo_caminho.with_suffix(".json.tmp")
        temporario.write_text(json.dumps(resumo, ensure_ascii=False, indent=2), encoding="utf-8")
        temporario.replace(self.resumo_caminho)

    def finalizar(self, codigo: int) -> None:
        sys.stdout, sys.stderr = self.originais
        if codigo == 0:
            status, mensagem = "concluido", ""
        elif codigo == 130:
            status, mensagem = "cancelado", "Rotina interrompida pelo usuário."
        else:
            status = "falha"
            mensagem = " | ".join(self.falhas) or f"A rotina terminou com código {codigo}."
        rotulos = {"concluido": "concluído", "cancelado": "cancelado", "falha": "falha"}
        linha = f"[{datetime.now():%H:%M:%S}] [Execução] Status: {rotulos[status]} (código {codigo})"
        self.gravar(f"\n{linha}" + (f": {mensagem}" if status == "falha" else "") + "\n")
        self.arquivo.close()
        self.salvar_resumo(status, codigo, agora_iso(), mensagem)


_EXECUCAO: ExecucaoLog | None = None


def limpar_logs_antigos(pasta: Path, manter: int = LOGS_MANTIDOS) -> None:
    """Mantém os ``manter`` logs mais recentes (e seus .json); capturas .png não são tocadas."""
    # Os .site.log/.site.json são da tela Automação do site, que limpa os próprios registros.
    proprios = [log for log in pasta.glob("*.log") if not log.name.endswith(".site.log")]
    for antigo in sorted(proprios, reverse=True)[manter:]:
        for arquivo in (antigo, antigo.with_suffix(".json")):
            try:
                arquivo.unlink(missing_ok=True)
            except OSError:
                pass


def iniciar_log_execucao(rotina: str) -> Path:
    global _EXECUCAO
    if _EXECUCAO is not None:
        return _EXECUCAO.caminho
    _EXECUCAO = ExecucaoLog(rotina, ERROS_DIR)
    limpar_logs_antigos(ERROS_DIR)
    return _EXECUCAO.caminho


def finalizar_log_execucao(codigo: int) -> int:
    """Grava a linha de status e o resumo JSON; devolve o próprio código para o ``SystemExit``."""
    global _EXECUCAO
    if _EXECUCAO is not None:
        execucao, _EXECUCAO = _EXECUCAO, None
        execucao.finalizar(codigo)
    return codigo


def caminho_log_atual() -> Path | None:
    """Caminho do log da execução em andamento (``None`` fora de uma execução)."""
    return _EXECUCAO.caminho if _EXECUCAO is not None else None


def registrar_lote(lote_id: str) -> None:
    if _EXECUCAO is not None:
        _EXECUCAO.lotes.append(lote_id)
        _EXECUCAO.salvar_resumo("em_andamento", None, None)


def registrar_captura(caminho: Path) -> None:
    if _EXECUCAO is not None:
        _EXECUCAO.capturas.append(str(caminho))
        _EXECUCAO.salvar_resumo("em_andamento", None, None)


def registrar_detalhes(chave: str, valor: Any) -> None:
    if _EXECUCAO is not None:
        _EXECUCAO.detalhes[chave] = valor
        _EXECUCAO.salvar_resumo("em_andamento", None, None)


# --------------------------------------------------------------------------
# Chrome de automação (porta própria, perfil próprio, sobrevive ao script)
# --------------------------------------------------------------------------

def localizar_chrome() -> Path:
    candidatos = [
        Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Google/Chrome/Application/chrome.exe",
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Google/Chrome/Application/chrome.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Google/Chrome/Application/chrome.exe",
    ]
    for caminho in candidatos:
        if caminho.is_file():
            return caminho
    raise RotinaErro("Google Chrome não encontrado. Instale o Chrome ou ajuste localizar_chrome().")


def cdp_ativo() -> bool:
    try:
        with urllib.request.urlopen(f"{CDP_URL}/json/version", timeout=2) as resposta:
            return resposta.status == 200
    except (OSError, http.client.HTTPException):
        return False


def encerrar_chrome_do_perfil() -> int:
    """Fecha só os processos do Chrome que usam o perfil de automação."""
    perfil = str(CHROME_PROFILE_DIR).replace("'", "''")
    comando = (
        "$n=0; Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | "
        f"Where-Object {{ $_.CommandLine -like '*--user-data-dir=*{perfil}*' }} | "
        "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $n++ }; $n"
    )
    resultado = subprocess.run(
        ["powershell", "-NoProfile", "-Command", comando], capture_output=True, text=True, check=False
    )
    try:
        return int((resultado.stdout or "0").strip().splitlines()[-1])
    except (ValueError, IndexError):
        return 0


def continuar_de_onde_parou_gravado() -> bool:
    """True se o perfil já está em "Continuar de onde parou" (session.restore_on_startup = 1)."""
    for nome in ("Preferences", "Secure Preferences"):
        try:
            dados = json.loads((CHROME_PROFILE_DIR / "Default" / nome).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(dados, dict) and (dados.get("session") or {}).get("restore_on_startup") == 1:
            return True
    return False


# Roda em processo próprio: quem chama garantir_chrome pode já estar dentro de um sync_playwright.
_SCRIPT_CONTINUAR_DE_ONDE_PAROU = """
import sys
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
    browser = pw.chromium.connect_over_cdp(sys.argv[1], timeout=10000)
    page = browser.contexts[0].new_page()
    try:
        page.goto("chrome://settings/onStartup")
        page.evaluate("new Promise(r => chrome.settingsPrivate.setPref('session.restore_on_startup', 1, '', r))")
    finally:
        page.close()
"""


def manter_login_ao_fechar() -> None:
    """Liga "Continuar de onde parou" no perfil de automação.

    Sem isso, fechar o Chrome pelo X apaga os cookies de sessão e o Endpoint, o UX e a Microsoft
    pedem login de novo; --restore-last-session só os guarda no fechamento pelo CDP. A gravação
    passa pela página de configurações porque o Chrome desfaz edições diretas no Preferences.
    """
    if continuar_de_onde_parou_gravado():
        return
    try:
        resultado = subprocess.run(
            [sys.executable, "-c", _SCRIPT_CONTINUAR_DE_ONDE_PAROU, CDP_URL],
            capture_output=True, text=True, timeout=30, check=False,
        )
        ok = resultado.returncode == 0
    except (OSError, subprocess.SubprocessError):
        ok = False
    if ok:
        log("Chrome", 'Perfil de automação em "Continuar de onde parou": o login fica guardado ao fechar pelo X.')
    else:
        log("Chrome", 'Não foi possível ligar "Continuar de onde parou"; fechar pelo X pode pedir login de novo.')


def garantir_chrome() -> None:
    """Reaproveita o Chrome de automação na porta CDP ou o inicia destacado do script."""
    if cdp_ativo():
        log("Chrome", f"Reaproveitando o Chrome de automação na porta {CDP_PORT}.")
        return
    # Uma janela antiga do perfil sem a porta (por exemplo, da versão anterior) bloqueia o perfil.
    if encerrar_chrome_do_perfil():
        log("Chrome", "Janela antiga do perfil de automação fechada para liberar o perfil.")
        limite_perfil = time.time() + 8
        time.sleep(2)
        while time.time() < limite_perfil and encerrar_chrome_do_perfil():
            time.sleep(0.5)
    CHROME_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    flags = 0
    if os.name == "nt":
        flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    subprocess.Popen(
        [
            str(localizar_chrome()),
            f"--remote-debugging-port={CDP_PORT}",
            f"--user-data-dir={CHROME_PROFILE_DIR}",
            "--no-first-run",
            "--no-default-browser-check",
            "--start-maximized",
            # Sem isto o Chrome descarta os cookies de sessão ao fechar e o Endpoint Central pede
            # o login de novo; com a restauração da última sessão eles ficam no perfil.
            "--restore-last-session",
            "about:blank",
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=flags,
        close_fds=True,
    )
    limite = time.time() + 30
    while time.time() < limite:
        if cdp_ativo():
            log("Chrome", f"Chrome de automação iniciado (porta {CDP_PORT}, perfil {CHROME_PROFILE_DIR}).")
            manter_login_ao_fechar()
            return
        time.sleep(0.5)
    raise RotinaErro(f"O Chrome não abriu a porta {CDP_PORT}. Feche as janelas do perfil de automação e tente de novo.")


# --------------------------------------------------------------------------
# Utilidades de página
# --------------------------------------------------------------------------

def visivel(locator) -> bool:
    try:
        return locator.filter(visible=True).count() > 0
    except Exception:
        return False


def esperar_visivel(locator, timeout_ms: int) -> bool:
    try:
        locator.filter(visible=True).first.wait_for(state="visible", timeout=timeout_ms)
        return True
    except Exception:
        return False


def presente(locator) -> bool:
    """Existe no DOM, mesmo oculto (por exemplo, num menu recolhido de tela estreita)."""
    try:
        return locator.count() > 0
    except Exception:
        return False


# Abas desenhadas em TELA_MINIMA: a sessão CDP guardada mantém a emulação viva.
_telas_ajustadas: dict = {}


def tamanho_emulado(largura: int, altura: int) -> tuple[int, int] | None:
    """Tamanho a emular para a área atual da aba, ou None se ela já comporta o layout de desktop."""
    if largura >= TELA_MINIMA[0] and altura >= TELA_MINIMA[1]:
        return None
    return max(largura, TELA_MINIMA[0]), max(altura, TELA_MINIMA[1])


def garantir_tela_minima(page: "Page", origem: str) -> None:
    """Com a janela do Chrome pequena, desenha a aba em TELA_MINIMA sem redimensionar a janela.

    Os sites escondem menus e saudações em telas estreitas e a rotina deixaria de achá-los.
    A emulação vale só enquanto a sessão CDP existir: some ao liberar a aba, ao fechá-la ou
    quando a rotina termina, mesmo após erro.
    """
    try:
        if page in _telas_ajustadas or page.is_closed():
            return
        largura, altura = page.evaluate("() => [window.innerWidth, window.innerHeight]")
        tamanho = tamanho_emulado(int(largura), int(altura))
        if tamanho is None:
            return
        sessao = page.context.new_cdp_session(page)
        sessao.send(
            "Emulation.setDeviceMetricsOverride",
            {"width": tamanho[0], "height": tamanho[1], "deviceScaleFactor": 0, "mobile": False},
        )
    except Exception as erro:
        log(origem, f"Não foi possível ajustar o tamanho da página ({descrever_erro(erro)}); seguindo com o da janela.")
        return
    _telas_ajustadas[page] = sessao
    page.once("close", lambda *_: _telas_ajustadas.pop(page, None))
    log(origem, f"Janela pequena ({largura}x{altura}); a página será desenhada em {tamanho[0]}x{tamanho[1]}.")


def liberar_tela_minima(page: "Page") -> None:
    """Volta a aba ao tamanho real da janela (por exemplo, para o usuário fazer o login)."""
    sessao = _telas_ajustadas.pop(page, None)
    if sessao is None:
        return
    try:
        sessao.send("Emulation.clearDeviceMetricsOverride")
        sessao.detach()
    except Exception:
        pass


def nova_aba(context: "BrowserContext", url: str, origem: str) -> "Page":
    verificar_cancelamento()
    page = context.new_page()
    log(origem, f"Abrindo {url}")
    status = getattr(page.goto(url, wait_until="domcontentloaded", timeout=CARREGAMENTO_MS), "status", None)
    if isinstance(status, int) and status >= 500:  # servidor fora do ar: falha já, sem reload
        raise RotinaErro(f"{url} respondeu HTTP {status}; tente de novo em alguns minutos.")
    garantir_tela_minima(page, origem)
    return page


def clicar_sso(page: "Page", origem: str) -> bool:
    """Clica uma vez no botão/link "SSO" visível da tela de login (em qualquer frame), se existir."""
    nome = re.compile(r"^\s*SSO\s*$", re.IGNORECASE)
    for frame in page.frames:
        for candidato in (
            frame.get_by_role("button", name=nome),
            frame.get_by_role("link", name=nome),
            frame.get_by_text("SSO", exact=True),
        ):
            try:
                alvo = candidato.filter(visible=True)
                if alvo.count():
                    log(origem, "Clicando em 'SSO'...")
                    alvo.first.click()
                    return True
            except Exception:
                continue
    return False


def aguardar_login(
    page: "Page",
    origem: str,
    logado: Callable[["Page"], bool],
    entrar: Callable[["Page"], bool] | None = None,
    email: str | None = None,
    esperar_usuario: bool = True,
    apos_acao_s: int = 45,
) -> bool:
    """Espera o login sem digitar senha nem MFA (no máximo o e-mail, em ``entrar``).

    ``entrar`` pode acionar uma única vez o acesso com a conta já conectada (SSO);
    ``email`` escolhe essa conta (ou digita o e-mail) na tela da Microsoft, se ela aparecer.
    Se o login não concluir, o usuário é chamado para entrar na própria janela.
    Com ``esperar_usuario=False`` só faz as tentativas automáticas e devolve ``False`` sem esperar o
    usuário (quem chama espera várias abas juntas); devolve ``True`` quando a aba já está logada.
    """
    limite = time.time() + 15
    tentou_entrar = escolheu_conta = clicou_sso = False
    while time.time() < limite:  # dá tempo para redirecionamentos de SSO
        verificar_cancelamento()
        if logado(page):
            log(origem, "Sessão ativa.")
            garantir_tela_minima(page, origem)
            return True
        if email and not clicou_sso and "microsoftonline" not in page.url.lower() and clicar_sso(page, origem):
            clicou_sso = True
            limite = time.time() + apos_acao_s
        if email is not None and not escolheu_conta and "microsoftonline" in page.url.lower():
            escolheu_conta = True
            entrar_microsoft(page, origem, email, concluido=logado)
            limite = time.time() + apos_acao_s
        if entrar is not None and not tentou_entrar and entrar(page):
            tentou_entrar = True
            limite = time.time() + apos_acao_s
        page.wait_for_timeout(1000)
    if tentou_entrar:
        log(origem, "O acesso com a conta conectada não concluiu o login.")
    liberar_tela_minima(page)  # o login aparece no tamanho real da janela
    if not esperar_usuario:
        return False
    page.bring_to_front()
    log(origem, "AÇÃO NECESSÁRIA: faça o login na janela do Chrome de automação.")
    avisar(f"Simpress: login necessário no {origem}", "Faça o login na janela do Chrome de automação; a rotina continua sozinha.")
    log(origem, "A rotina continua sozinha assim que o login terminar (Ctrl+C ou --cancelar interrompe).")
    limite = time.time() + LOGIN_TIMEOUT_S
    aviso_metade_enviado = False
    while time.time() < limite:
        verificar_cancelamento()
        if logado(page):
            log(origem, "Login detectado; continuando.")
            page.wait_for_timeout(2000)
            garantir_tela_minima(page, origem)
            return True
        if not aviso_metade_enviado and time.time() >= limite - LOGIN_TIMEOUT_S / 2:
            aviso_metade_enviado = True
            minutos_restantes = LOGIN_TIMEOUT_S // 60 // 2
            log(origem, f"Login ainda pendente; faltam cerca de {minutos_restantes} min para o tempo esgotar.")
            avisar(f"Simpress: login ainda pendente no {origem}", "Faça o login na janela do Chrome de automação antes que o tempo esgote.")
        page.wait_for_timeout(2000)
    raise RotinaErro(f"Login não concluído em {LOGIN_TIMEOUT_S // 60} minutos.")


# Campo de e-mail da tela "Entrar" da Microsoft (o layout novo varia o type/name); nunca o de senha.
CAMPO_EMAIL_MICROSOFT = (
    "input[type='email'], input[name='loginfmt'], input[name='login'], input[autocomplete='username'], "
    "input[type='text'], input:not([type]), [role='textbox']"
)


def entrar_microsoft(
    page: "Page",
    origem: str,
    email: str,
    concluido: Callable[["Page"], bool] | None = None,
    espera_s: int = 30,
) -> None:
    """Na tela de login da Microsoft: clica na conta ``email`` ou, sem ela, em "Use another account",
    digita só o e-mail e avança. Nunca digita senha nem MFA: depois disso o usuário assume.

    Cada passo é feito uma única vez; termina ao aparecer a senha, quando ``concluido(page)`` ficar
    verdadeiro ou ao esgotar ``espera_s``.
    """
    if not email:  # sem conta configurada nunca escolhe nem digita outra: o usuário escolhe
        log(origem, "[AVISO] Conta Microsoft não configurada (variável de ambiente ou config/contas_automacao.json); "
            "AÇÃO NECESSÁRIA: escolha a conta na janela do Chrome de automação.")
        return
    escolheu = digitou = diagnosticou = False
    escolhas = 0
    ultima_escolha = 0.0
    inicio = time.time()
    limite = inicio + espera_s
    while time.time() < limite:
        verificar_cancelamento()
        if page.is_closed() or (concluido is not None and concluido(page)):
            return
        if "microsoftonline" not in page.url.lower():
            page.wait_for_timeout(500)
            continue
        if visivel(page.locator("input[type='password']")):
            return
        # A lista de contas pode voltar (por exemplo, no recarregamento do SSO): escolhe de novo, no máximo 3 vezes.
        if escolheu and escolhas < 3 and time.time() - ultima_escolha >= 10:
            escolheu = False
        if not escolheu and not digitou:
            # Só a conta pedida, pelo e-mail exato: nunca outra conta da lista (por exemplo, a do Sebrae).
            conta = page.get_by_text(re.compile(rf"^\s*{re.escape(email)}\s*$", re.IGNORECASE)).filter(visible=True)
            campo = page.locator(CAMPO_EMAIL_MICROSOFT).filter(visible=True)
            # "Use another account", "Another account", "Acessar Outra Conta", "Outra Conta".
            outra = page.get_by_text(re.compile(r"(another|outra)\s+(account|conta)", re.IGNORECASE)).filter(visible=True)
            if conta.count() and not campo.count():
                log(origem, "Escolhendo a conta configurada...")
                conta.first.click()
                escolheu = True
                escolhas += 1
                ultima_escolha = time.time()
            elif campo.count():
                log(origem, "Digitando o e-mail da conta configurada e avançando (a senha fica com você)...")
                campo.first.fill(email)
                avancar = page.locator("#idSIButton9, input[type='submit']").filter(visible=True)
                if avancar.count():
                    avancar.first.click()
                else:
                    campo.first.press("Enter")
                digitou = True
            elif outra.count():
                log(origem, "Conta não listada; clicando em 'Outra Conta'...")
                outra.first.click()
            elif not diagnosticou and time.time() - inicio >= 10:
                diagnosticou = True  # a tela não bateu com nenhum passo: registra o que há nela para ajustar depois
                try:
                    campos = page.locator("input").evaluate_all(
                        "els => els.filter(e => e.offsetParent !== null).map(e => `${e.type}/${e.name}/${e.id}`)"
                    )
                except Exception:
                    campos = []
                log(origem, f"Tela da Microsoft não reconhecida (campos visíveis: {campos}); aguardando você.")
        page.wait_for_timeout(500)


def nome_livre(pasta: Path, nome: str) -> Path:
    """Mesmo padrão do Chrome: 'arquivo (1).xlsx' quando o nome já existe."""
    destino = pasta / nome
    contador = 1
    while destino.exists():
        destino = pasta / f"{Path(nome).stem} ({contador}){Path(nome).suffix}"
        contador += 1
    return destino


def arquivo_valido(arquivo: Path) -> bool:
    """Não vazio e, para XLSX/ZIP, com a assinatura de ZIP (o XLSX também é um ZIP)."""
    try:
        if arquivo.stat().st_size == 0:
            return False
    except OSError:
        return False
    return arquivo.suffix.lower() not in (".xlsx", ".zip") or zipfile.is_zipfile(arquivo)


def pastas_download_chrome() -> list[Path]:
    """Pastas onde o próprio Chrome de automação pode ter gravado o arquivo."""
    pastas = [DOWNLOADS_DIR]
    try:
        preferencias = json.loads((CHROME_PROFILE_DIR / "Default" / "Preferences").read_text(encoding="utf-8"))
        padrao = (preferencias.get("download") or {}).get("default_directory")
        if padrao:
            pastas.append(Path(padrao))
    except (OSError, ValueError, AttributeError):
        pass
    pastas.append(Path.home() / "Downloads")
    unicas: list[Path] = []
    for pasta in pastas:
        if pasta not in unicas:
            unicas.append(pasta)
    return unicas


def padrao_do_nome(nome: str) -> "re.Pattern[str]":
    """'nome.ext' e as variações 'nome (N).ext' que o Chrome cria quando o nome já existe."""
    sugerido = Path(nome)
    return re.compile(re.escape(sugerido.stem) + r"(?: \(\d+\))?" + re.escape(sugerido.suffix), re.IGNORECASE)


def padrao_do_prefixo(prefixo: str) -> "re.Pattern[str]":
    """Exportação esperada pelo início do nome (expressão regular), em XLSX ou ZIP."""
    return re.compile(f"(?:{prefixo})" + r".*\.(?:xlsx|zip)", re.IGNORECASE)


def copia_do_chrome(padrao: "re.Pattern[str]", desde: float, ignorar: Path | None = None) -> Path | None:
    """Arquivo válido mais recente que o próprio Chrome gravou com esse nome a partir de ``desde``."""
    achados: list[tuple[float, Path]] = []
    for pasta in pastas_download_chrome():
        try:
            arquivos = list(pasta.iterdir())
        except OSError:
            continue
        for arquivo in arquivos:
            if arquivo == ignorar or not padrao.fullmatch(arquivo.name):
                continue
            try:
                modificado = arquivo.stat().st_mtime
            except OSError:
                continue
            if modificado >= desde - 1 and arquivo_valido(arquivo):
                achados.append((modificado, arquivo))
    return max(achados)[1] if achados else None


def usar_copia_do_chrome(copia: Path, origem: str) -> Path:
    """Traz para DOWNLOADS_DIR (onde a importação procura) o arquivo que o Chrome gravou em outra pasta."""
    if copia.parent != DOWNLOADS_DIR:
        DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
        destino = nome_livre(DOWNLOADS_DIR, copia.name)
        shutil.copy2(copia, destino)
        copia = destino
    log(origem, f"Arquivo salvo (cópia do Chrome): {copia.name} ({copia.stat().st_size:,} bytes)".replace(",", "."))
    return copia


def salvar_download(download: "Download", origem: str, desde: float | None = None) -> Path:
    """Grava o download e confere o conteúdo.

    Se outra conexão ao Chrome (porta 9333) trocar o comportamento de download, o Chrome grava o
    arquivo direto na pasta dele e o Playwright entrega uma cópia vazia: nesse caso usa a cópia do Chrome.
    """
    falha = download.failure()
    if falha:
        raise RotinaErro(f"Download falhou: {falha}")
    desde = time.time() - DOWNLOAD_MS / 1000 if desde is None else desde
    DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
    nome = download.suggested_filename
    destino = nome_livre(DOWNLOADS_DIR, nome)
    try:
        download.save_as(destino)
    except Exception as erro:
        log(origem, f"O Playwright não conseguiu gravar o download ({descrever_erro(erro)}).")
    if arquivo_valido(destino):
        log(origem, f"Arquivo salvo: {destino.name} ({destino.stat().st_size:,} bytes)".replace(",", "."))
        return destino

    tamanho = destino.stat().st_size if destino.exists() else 0
    log(origem, f"O arquivo recebido veio inválido ({tamanho} bytes); procurando a cópia gravada pelo próprio Chrome...")
    # A cópia inválida sai do caminho: a importação escolhe o download mais recente pelo nome.
    if destino.exists():
        if tamanho == 0:
            destino.unlink()
        else:
            destino.replace(nome_livre(destino.parent, destino.name + ".invalido"))
    padrao = padrao_do_nome(nome)
    limite = time.time() + COPIA_CHROME_S
    copia = copia_do_chrome(padrao, desde, destino)
    while copia is None and time.time() < limite:
        verificar_cancelamento()
        time.sleep(1)
        copia = copia_do_chrome(padrao, desde, destino)
    if copia is None:
        raise RotinaErro(
            f"O download de {nome} chegou vazio e o Chrome não gravou uma cópia válida em "
            f"{', '.join(str(p) for p in pastas_download_chrome())}."
        )
    return usar_copia_do_chrome(copia, origem)


def exportar_com_download(page: "Page", origem: str, clicar: Callable[[], None], prefixo: "str | re.Pattern[str] | None" = None) -> Path:
    """Clica uma única vez na exportação e grava o arquivo recebido.

    Com ``prefixo`` (início esperado do nome, ou um padrão já pronto do nome inteiro), também aceita o
    arquivo que o próprio Chrome gravar quando o aviso de download não chega ao Playwright (outra
    conexão à porta 9333 trocou o destino).
    """
    verificar_cancelamento()
    garantir_tela_minima(page, origem)
    desde = time.time()
    padrao = prefixo if isinstance(prefixo, re.Pattern) else padrao_do_prefixo(prefixo) if prefixo else None
    recebidos: list["Download"] = []

    def receber_download(download: "Download") -> None:
        # Playwright guarda atributos no callback; list.append não os aceita.
        recebidos.append(download)

    page.once("download", receber_download)
    try:
        clicar()
        limite = time.time() + DOWNLOAD_MS / 1000
        while not recebidos:  # espera em fatias para atender a um pedido de cancelamento
            if time.time() >= limite:
                raise RotinaErro(f"O download não começou em {DOWNLOAD_MS // 60_000} minutos.")
            verificar_cancelamento()
            page.wait_for_timeout(500)
            copia = copia_do_chrome(padrao, desde) if padrao is not None and not recebidos else None
            if copia is not None:
                log(origem, "O aviso de download não chegou ao Playwright; usando o arquivo gravado pelo Chrome.")
                return usar_copia_do_chrome(copia, origem)
        return salvar_download(recebidos[0], origem, desde)
    finally:
        page.remove_listener("download", receber_download)


def registrar_erro(page: "Page | None", origem: str) -> None:
    if page is None or page.is_closed():
        return
    try:
        ERROS_DIR.mkdir(parents=True, exist_ok=True)
        caminho = ERROS_DIR / f"{datetime.now():%Y%m%d_%H%M%S}_{origem.replace(' ', '_')}.png"
        page.screenshot(path=str(caminho))
        registrar_captura(caminho)
        log(origem, f"Captura da tela no erro: {caminho}")
    except Exception:
        pass


# --------------------------------------------------------------------------
# Oracle Service Cloud
# --------------------------------------------------------------------------

def oracle_logado(page: "Page") -> bool:
    return "custhelp.com/agentweb" in page.url.lower() and visivel(
        page.get_by_role("button", name="Navigation", exact=True)
    )


def reabrir_filtros_oracle(page: "Page", campo) -> bool:
    """Gestão de Solicitações aberta com resultados: o funil "Pesquisar" da barra reabre os filtros."""
    if not visivel(page.get_by_text(re.compile(r"Registros:\s*Total"))):
        return False
    funil = page.locator("button", has_text=re.compile(r"^\s*Pesquisar\s*$")).filter(visible=True)
    if not visivel(funil):
        return False
    log("Oracle", "Gestão de Solicitações aberta com resultados; reabrindo os filtros.")
    funil.first.click()
    return esperar_visivel(campo, 15000)


def abrir_pelo_menu_oracle(page: "Page") -> None:
    log("Oracle", "Abrindo pelo Menu: ☰ > Operação > Gestão > Gestão de Solicitações...")
    page.get_by_role("button", name="Navigation", exact=True).filter(visible=True).first.click()
    item = page.get_by_role("link", name="Gestão de Solicitações", exact=True).filter(visible=True)
    if not esperar_visivel(item, 3000):
        # Os grupos do menu alternam ao clicar: só abre o que estiver fechado.
        gestao = page.get_by_text("Gestão", exact=True).filter(visible=True)
        if not esperar_visivel(gestao, 2000):
            page.get_by_text("Operação", exact=True).filter(visible=True).first.click()
            gestao.first.wait_for(state="visible", timeout=10000)
        gestao.first.click()
        item.first.wait_for(state="visible", timeout=10000)
    item.first.click()


def abrir_gestao_solicitacoes(page: "Page", tentativas: int = 3):
    """Devolve o campo Contrato/Item, abrindo a Gestão de Solicitações só quando preciso.

    1. Se a Gestão de Solicitações já aparece ao abrir o Oracle, segue direto para o campo.
    2. Senão, abre pelo Menu.
    3. Se o Menu falhar, volta ao link do Oracle e abre pelo Menu de novo.
    """
    campo = page.get_by_role("textbox", name="Contrato/Item", exact=True).filter(visible=True)
    if esperar_visivel(campo, 8000) or reabrir_filtros_oracle(page, campo):
        log("Oracle", "Gestão de Solicitações já estava na tela.")
        return campo.first
    for tentativa in range(1, tentativas + 1):
        try:
            abrir_pelo_menu_oracle(page)
            if esperar_visivel(campo, 20000) or reabrir_filtros_oracle(page, campo):
                return campo.first
            log("Oracle", f"O Menu não exibiu o campo Contrato/Item (tentativa {tentativa}/{tentativas}).")
        except Exception as erro:
            log("Oracle", f"Falha ao abrir pelo Menu (tentativa {tentativa}/{tentativas}): {descrever_erro(erro)}")
        if tentativa < tentativas:
            log("Oracle", "Voltando ao link do Oracle para abrir pelo Menu novamente...")
            page.keyboard.press("Escape")
            # Nunca page.reload(): na tela da Microsoft o SAMLRequest se perde (AADSTS750054).
            page.goto(ORACLE_URL, wait_until="domcontentloaded", timeout=CARREGAMENTO_MS)
            aguardar_login(page, "Oracle", oracle_logado, email=EMAIL_DASHBOARD)
            if esperar_visivel(campo, 8000) or reabrir_filtros_oracle(page, campo):
                return campo.first
    raise RotinaErro("Não foi possível abrir a Gestão de Solicitações pelo Menu do Oracle.")


def exportar_oracle(context: "BrowserContext") -> Path:
    filtro = f"{contrato_configurado()}/%"  # antes de abrir a aba: sem contrato configurado nada é aberto
    page = nova_aba(context, ORACLE_URL, "Oracle")
    try:
        aguardar_login(page, "Oracle", oracle_logado, email=EMAIL_DASHBOARD)
        definir_pagina_ativa_para_recuperacao(page)

        def _pesquisar() -> None:
            try:
                # Reabre a Gestão de Solicitações a cada tentativa: se algo dentro do Oracle foi fechado
                # (não a aba) no meio da pesquisa anterior, o campo antigo pode não existir mais.
                campo = abrir_gestao_solicitacoes(page)
                log("Oracle", f"Preenchendo Contrato/Item com {filtro}...")
                campo.click()
                campo.press("Control+A")
                campo.press_sequentially(filtro, delay=60)
                campo.press("Tab")
                if campo.input_value().strip() != filtro:
                    campo.fill(filtro)
                if campo.input_value().strip() != filtro:
                    raise RotinaErro(f"O campo Contrato/Item ficou com {campo.input_value()!r}.")

                log("Oracle", "Pesquisando...")
                page.get_by_role("button", name="Pesquisar", exact=True).filter(visible=True).first.click()
                total = page.get_by_text(re.compile(r"Registros:\s*Total")).filter(visible=True).first
                aguardar_estado(total, "visible")
                log("Oracle", f"Pesquisa concluída ({total.inner_text().strip()}).")
            except RotinaErro:
                raise
            except Exception as erro:
                # Cobre o caso relatado: algo fechado dentro do Oracle trava a espera do resultado sem
                # erro visível (Playwright TimeoutError puro); a Camada B refaz a pesquisa do zero.
                raise EtapaInstavel(str(erro)) from erro

        etapa_resiliente(_pesquisar, "Pesquisa no Oracle (Contrato/Item)")

        def _abrir_menu_exportar():
            try:
                log("Oracle", "Exportando: ⋮ > Exportar > Excel...")
                page.locator("button.runtimeOptions").filter(visible=True).first.click()
                excel = page.locator('button[automationid$="coreExcelExport"]').filter(visible=True)
                submenu = page.locator("button.ws-submenu-menu-button.Exportar").filter(visible=True).first
                submenu.wait_for(state="visible", timeout=10000)
                submenu.hover()
                if not visivel(excel):
                    submenu.click()
                excel.first.wait_for(state="visible", timeout=10000)
                return excel
            except Exception as erro:
                raise EtapaInstavel(str(erro)) from erro

        excel = etapa_resiliente(_abrir_menu_exportar, "Abrir menu Exportar > Excel no Oracle")
        arquivo = exportar_com_download(page, "Oracle", excel.first.click, r"Gest[ãa]o de Solicita[çc][õo]es")
    except Exception:
        registrar_erro(page, "Oracle")
        raise
    page.close()
    return arquivo


# --------------------------------------------------------------------------
# UX Simpress
# --------------------------------------------------------------------------

def ux_logado(page: "Page") -> bool:
    # "Olá, <nome>" fica num menu recolhido em janelas estreitas: basta existir na página.
    url = page.url.lower()
    return "ux.simpress.com.br" in url and "autenticacao" not in url and "login" not in url and presente(
        page.get_by_text(re.compile(r"^\s*Olá,", re.IGNORECASE))
    )


def ux_entrar(page: "Page") -> bool:
    """Na tela de autenticação do UX, clica uma vez em "Acesso Time Simpress" (SSO da conta conectada)."""
    if "autenticacao" not in page.url.lower():
        return False
    botao = page.locator("#loginAzID")
    if not visivel(botao):
        botao = page.get_by_role("button", name=re.compile(r"acesso\s+times?\s+simpress", re.IGNORECASE))
    if not visivel(botao):
        return False
    log("UX Simpress", "Tela de login: clicando em 'Acesso Time Simpress' com a conta conectada...")
    botao.filter(visible=True).first.click()
    return True


def abrir_ux(context: "BrowserContext", url: str) -> "Page":
    page = nova_aba(context, url, "UX Simpress")
    aguardar_login(page, "UX Simpress", ux_logado, entrar=ux_entrar, email=EMAIL_DASHBOARD)
    filtro = page.locator("#CodigosContratosFiltro")
    for tentativa in range(3):
        # Depois do SSO o UX pode redirecionar para o Dashboard alguns segundos depois; volta para a tela pedida.
        if page.url.lower().startswith(url.lower()) and esperar_visivel(filtro, 20000):
            return page
        log("UX Simpress", f"Tela atual {page.url}; voltando para {url}...")
        page.goto(url, wait_until="domcontentloaded", timeout=CARREGAMENTO_MS)
        aguardar_login(page, "UX Simpress", ux_logado, entrar=ux_entrar, email=EMAIL_DASHBOARD)
    if not esperar_visivel(filtro, 30000):
        raise RotinaErro(f"A tela {url} não carregou o filtro Contrato/Nome.")
    return page


def aguardar_ux_livre(page: "Page") -> None:
    """Espera sumir o aviso "Aguarde..." que o UX mostra enquanto carrega."""
    aguardar_estado(page.get_by_text("Aguarde...", exact=True).filter(visible=True).first, "hidden")


def selecionar_contrato_ux(page: "Page") -> None:
    contrato = contrato_configurado()
    nome_contrato = contrato_nome(contrato)
    campo = page.locator("#CodigosContratosFiltro").first
    aguardar_estado(campo, "visible")
    aguardar_ux_livre(page)
    definir_pagina_ativa_para_recuperacao(page)

    def _selecionar() -> None:
        log("UX Simpress", f"Selecionando o contrato {nome_contrato}...")
        campo.click()
        desmarcar = page.get_by_text("Desmarcar todos", exact=True).filter(visible=True)
        if campo.input_value().strip() and visivel(desmarcar):
            desmarcar.first.click()
        busca = page.get_by_placeholder("Buscar Contrato/Nome").filter(visible=True).first
        busca.wait_for(state="visible", timeout=10000)
        busca.fill("")
        busca.press_sequentially(contrato, delay=50)
        opcoes = page.locator(f'li[data-valor="{contrato}"]').filter(visible=True)
        opcao = opcoes.first
        opcao.wait_for(state="visible", timeout=15000)
        if opcoes.count() != 1:
            raise RotinaErro("A opção do contrato não é única.")
        texto = (opcao.get_attribute("data-texto") or "").strip()
        if texto != nome_contrato:
            raise RotinaErro(f"A opção do contrato não confere: {texto!r}.")
        if opcao.locator("i.icon-ok-squared").count() == 0:
            opcao.click()
        if opcao.locator("i.icon-ok-squared").count() == 0:
            raise EtapaInstavel("A opção do contrato não ficou marcada (✓).")
        # Fecha a lista clicando no título da tela (fora do seletor); o UX então recarrega os
        # filtros dependentes ("Aguarde...") e só depois grava o código no campo.
        page.locator("h1, h2").filter(visible=True).first.click()
        limite = time.time() + 60
        while time.time() < limite and (campo.get_attribute("data-valor") or "") != contrato:
            verificar_cancelamento()
            page.wait_for_timeout(500)
        aguardar_ux_livre(page)
        valor = campo.input_value().strip()
        codigo = campo.get_attribute("data-valor") or ""
        if valor != nome_contrato or codigo != contrato:
            raise EtapaInstavel(f"O campo Contrato/Nome ficou com {valor!r} (código {codigo!r}).")
        log("UX Simpress", "Contrato confirmado no campo (✓).")

    def _tentar() -> None:
        try:
            _selecionar()
        except RotinaErro:
            raise
        except Exception as erro:
            raise EtapaInstavel(str(erro)) from erro

    etapa_resiliente(_tentar, "Selecionar contrato no UX")


def ux_no_contrato(page: "Page", url: str) -> bool:
    """A aba continua na tela da rotina e com o contrato certo no filtro (nada de outro link nem outro contrato)."""
    # Mesma rota com ou sem "/Index", barra final, query ou âncora; outro link do menu não passa.
    atual, tela = (re.sub(r"(/index)?/*([?#].*)?$", "", u.lower()) for u in (page.url, url))
    contrato = client_contract()
    if not contrato:
        return False  # sem contrato configurado nenhuma aba está "no contrato certo"
    campo = page.locator("#CodigosContratosFiltro")
    return (
        (atual == tela or atual.startswith(tela + "/"))
        and campo.count() == 1
        and campo.input_value().strip() == contrato_nome(contrato)
        and campo.get_attribute("data-valor") == contrato
    )


def voltar_ao_contrato_ux(page: "Page", url: str) -> bool:
    """Fora da tela ou do contrato: volta ao mesmo link e seleciona o contrato de novo; True quando precisou voltar."""
    if ux_no_contrato(page, url):
        return False
    log("UX Simpress", f"[AVISO] A aba saiu da tela ou do contrato ({page.url}); voltando para {url} e retomando...")
    page.goto(url, wait_until="domcontentloaded", timeout=CARREGAMENTO_MS)
    aguardar_login(page, "UX Simpress", ux_logado, entrar=ux_entrar, email=EMAIL_DASHBOARD)
    selecionar_contrato_ux(page)
    return True


UX_EDICOES_TIMEOUT_MS = 30000


def atualizar_apelidos_ux(context: "BrowserContext", arquivo: Path) -> int:
    """Escrita autorizada no F7 em 03/11/2026; qualquer ambiguidade impede nova gravação."""
    page = None
    salvamento_pedido = False
    try:
        if not arquivo.is_file() or arquivo.suffix.lower() != ".xlsx" or arquivo.stat().st_size == 0:
            raise RotinaErro("A planilha exportada não está disponível; nenhuma edição foi salva.")
        contrato = contrato_configurado()
        nome_contrato = contrato_nome(contrato)
        page = abrir_ux(context, UX_EQUIPAMENTOS_URL)

        def unico(locator, nome):
            from playwright.sync_api import TimeoutError as PlaywrightTimeout

            visiveis = locator.filter(visible=True)
            try:
                aguardar_estado(visiveis.first, "visible", timeout_ms=UX_EDICOES_TIMEOUT_MS)
            except PlaywrightTimeout as erro:
                raise RotinaErro(f"{nome} não apareceu em {UX_EDICOES_TIMEOUT_MS // 1000} s; nenhuma edição foi salva.") from erro
            if visiveis.count() != 1:
                raise RotinaErro(f"{nome} não é inequívoco; nenhuma edição foi salva.")
            return visiveis

        def controle(escopo, nome):
            # O UX põe um ícone (fonte de glifos) antes do texto no nome acessível; por isso o prefixo não-alfanumérico é aceito.
            rotulo = re.compile(rf"^[\W_]*{re.escape(nome)}\s*$", re.IGNORECASE)
            return unico(escopo.get_by_role("button", name=rotulo).or_(escopo.get_by_role("link", name=rotulo)), nome)

        if page.locator("#CodigosContratosFiltro").count() != 1:
            raise RotinaErro("O filtro de contrato não é único.")
        selecionar_contrato_ux(page)
        definir_pagina_ativa_para_recuperacao(page)

        def _abrir_editor():
            try:
                voltar_ao_contrato_ux(page, UX_EQUIPAMENTOS_URL)  # outro link ou contrato antes do upload: retoma no mesmo link
            except RotinaErro:
                raise  # login expirado ou contrato que não confere não se resolvem repetindo
            except Exception as erro:
                raise EtapaInstavel(str(erro)) from erro
            try:
                controle(page, "Buscar").click()
                aguardar_ux_livre(page)
                controle(page, "Editar apelido e id").click()
                # O diálogo real do UX (#editarApelidoModal) não tem aria-label: o nome vem do título (h5).
                editor = unico(page.get_by_role("dialog").filter(
                    has=page.get_by_role("heading", name=re.compile(r"^Editar apelido e id$", re.IGNORECASE))), "Editor de apelido e id")
                enviar = controle(editor, "Enviar planilha")
                return editor, enviar
            except Exception as erro:  # botão sumido ou diálogo duplicado por um clique: refaz pelo mesmo link
                raise EtapaInstavel(str(erro)) from erro

        editor, enviar = etapa_resiliente(_abrir_editor, "Abrir o editor de apelido e id no UX")
        verificar_cancelamento()
        aguardar_estabilidade_pre_clique(lambda: visivel(enviar), "Enviar planilha (upload de apelidos no UX)")
        with page.expect_file_chooser(timeout=UX_EDICOES_TIMEOUT_MS) as escolha:
            enviar.click()
        seletor = escolha.value
        if seletor.is_multiple():
            raise RotinaErro("O seletor aceita vários arquivos; o upload não é inequívoco.")
        seletor.set_files(str(arquivo))
        unico(editor.get_by_text(arquivo.name, exact=True), "Nome da planilha enviada")
        inputs = editor.locator('input[type="file"]')
        if inputs.count() != 1 or inputs.evaluate("e => e.files.length !== 1 || e.files[0].name !== " + json.dumps(arquivo.name)):
            raise RotinaErro("O arquivo selecionado no editor não confere; nenhuma edição foi salva.")
        campo = page.locator("#CodigosContratosFiltro")
        if campo.input_value().strip() != nome_contrato or campo.get_attribute("data-valor") != contrato:
            raise RotinaErro("O contrato mudou antes da gravação; nenhuma edição foi salva.")
        # No UX real o botão só aparece depois de escolher o arquivo.
        salvar = controle(editor, "Salvar edições")
        # shortcut: confirmação explícita por rótulo (o toast real traz o × do botão fechar no texto); ampliar apenas com evidência do aviso real do UX.
        confirmacao = page.get_by_role("alert").filter(has_text=re.compile(
            r"^[\s×]*(?:Edições salvas|Apelidos e (?:id|IdCliente) atualizados) com sucesso!?\s*$", re.IGNORECASE))
        if confirmacao.filter(visible=True).count():
            raise RotinaErro("Já havia confirmação na tela; não é seguro associá-la a esta gravação.")
        if not salvar.is_enabled():
            raise RotinaErro("Salvar edições está desabilitado; nenhuma edição foi salva.")
        verificar_cancelamento()
        # Só confere (tela e contrato) e aborta; Salvar edições nunca é repetido nem retomado.
        aguardar_estabilidade_pre_clique(
            lambda: ux_no_contrato(page, UX_EQUIPAMENTOS_URL) and salvar.is_enabled(), "Salvar edições (UX)")
        log("UX Simpress", "Planilha conferida; clicando uma vez em Salvar edições...")
        salvamento_pedido = True
        salvar.click(timeout=UX_EDICOES_TIMEOUT_MS)
        unico(confirmacao, "Confirmação de gravação")
        log("UX Simpress", "Apelidos e id atualizados no UX Simpress; gravação confirmada.")
        return 0
    except RotinaCancelada as erro:
        if salvamento_pedido:
            registrar_erro(page, "UX Simpress")
            raise RotinaErro("Cancelamento solicitado depois de Salvar edições; o resultado é incerto. Confira o UX manualmente antes de tentar novamente; o clique não será repetido.") from erro
        raise
    except Exception as erro:
        registrar_erro(page, "UX Simpress")
        if salvamento_pedido:
            raise RotinaErro("Salvar edições foi acionado uma vez, mas a confirmação não foi inequívoca. Confira o UX manualmente antes de tentar de novo; o clique não será repetido.") from erro
        raise RotinaErro(f"Atualização UX interrompida antes de Salvar edições: {descrever_erro(erro)}") from erro


def exportar_ux_pedidos(context: "BrowserContext") -> Path:
    page = None
    try:
        contrato = contrato_configurado()
        nome_contrato = contrato_nome(contrato)
        page = abrir_ux(context, UX_PEDIDOS_URL)
        selecionar_contrato_ux(page)
        definir_pagina_ativa_para_recuperacao(page)
        resumo = page.get_by_text(re.compile(r"\d+\s+pedidos?\s+encontrados?")).filter(visible=True).first

        def _buscar() -> None:
            try:
                voltar_ao_contrato_ux(page, UX_PEDIDOS_URL)
                page.get_by_role("button", name="Buscar", exact=True).filter(visible=True).first.click()
                aguardar_estado(resumo, "visible")
                log("UX Simpress", f"Busca concluída: {resumo.inner_text().strip()}.")
                contratos = page.locator("strong", has_text=re.compile(r"^\s*Contrato:\s*$")).locator("xpath=..")
                textos = [t.replace("Contrato:", "").strip() for t in contratos.all_inner_texts()]
                divergentes = [t for t in textos if t != nome_contrato]
                if not textos or divergentes:
                    raise RotinaErro(f"Cartões com contrato diferente de {contrato}: {divergentes or 'nenhum cartão'}.")
                log("UX Simpress", f"{len(textos)} cartões visíveis conferidos com o contrato {contrato}.")
            except RotinaErro:
                raise
            except Exception as erro:
                raise EtapaInstavel(str(erro)) from erro

        etapa_resiliente(_buscar, "Buscar pedidos no UX")
        excel = page.locator('a.export-option[data-extensao="xlsx"]').filter(visible=True).first

        def _abrir_exportar() -> None:
            try:
                if voltar_ao_contrato_ux(page, UX_PEDIDOS_URL):
                    _buscar()  # voltou ao link: a busca anterior se perdeu
                log("UX Simpress", "Exportando: Baixar detalhes > Excel...")
                page.get_by_role("button", name="Baixar detalhes").filter(visible=True).first.click()
                excel.wait_for(state="visible", timeout=10000)
                if not ux_no_contrato(page, UX_PEDIDOS_URL):
                    raise EtapaInstavel("A tela ou o contrato mudou antes do Excel.")
            except RotinaErro:
                raise
            except Exception as erro:
                raise EtapaInstavel(str(erro)) from erro

        etapa_resiliente(_abrir_exportar, "Abrir exportação Excel no UX (pedidos)")
        arquivo = exportar_com_download(page, "UX Simpress", excel.click, r"Acompanhamento[_ ]de[_ ]pedidos")
    except Exception:
        registrar_erro(page, "UX Simpress")
        raise
    page.close()
    return arquivo


def exportar_ux_equipamentos(context: "BrowserContext") -> Path:
    page = None
    try:
        contrato_configurado()  # antes de abrir a aba: sem contrato configurado nada é aberto
        page = abrir_ux(context, UX_EQUIPAMENTOS_URL)
        selecionar_contrato_ux(page)
        definir_pagina_ativa_para_recuperacao(page)
        exportar = page.locator("#ExportarDropdown").filter(visible=True).first

        def _buscar() -> None:
            try:
                voltar_ao_contrato_ux(page, UX_EQUIPAMENTOS_URL)
                page.locator("#buscar").click()
                aguardar_estado(exportar, "visible")
            except RotinaErro:
                raise
            except Exception as erro:
                raise EtapaInstavel(str(erro)) from erro

        etapa_resiliente(_buscar, "Buscar equipamentos no UX")
        log("UX Simpress", "Busca concluída; exportando: Baixar detalhes > Excel...")
        excel = page.locator("#ExportarXlsx").filter(visible=True).first

        def _abrir_exportar() -> None:
            try:
                if voltar_ao_contrato_ux(page, UX_EQUIPAMENTOS_URL):
                    _buscar()  # voltou ao link: a busca anterior se perdeu
                exportar.click()
                excel.wait_for(state="visible", timeout=10000)
                if not ux_no_contrato(page, UX_EQUIPAMENTOS_URL):
                    raise EtapaInstavel("A tela ou o contrato mudou antes do Excel.")
            except RotinaErro:
                raise
            except Exception as erro:
                raise EtapaInstavel(str(erro)) from erro

        etapa_resiliente(_abrir_exportar, "Abrir exportação Excel no UX (equipamentos)")
        arquivo = exportar_com_download(page, "UX Simpress", excel.click, "EquipamentosDetalhes")
    except Exception:
        registrar_erro(page, "UX Simpress")
        raise
    page.close()
    return arquivo


# --------------------------------------------------------------------------
# Endpoint Central
# --------------------------------------------------------------------------

def endpoint_vigiar_avisos(page: "Page") -> None:
    """Fecha sozinho o aviso "New Hotfix Available" do Endpoint quando ele cobre a tela.

    O Playwright chama o tratador durante qualquer ação (clique, digitação) que o aviso esteja bloqueando;
    sem isso o clique espera 30 s e falha com ``Locator.click: Timeout 30000ms exceeded``.
    """
    aviso = page.locator(".server-update--notification").filter(has_text=re.compile(r"Do it later", re.IGNORECASE)).first

    def fechar(_aviso) -> None:
        log("Endpoint Central", "Aviso de atualização do Endpoint: clicando em 'Do it Later'...")
        try:
            aviso.get_by_text(re.compile(r"^\s*Do it later\s*$", re.IGNORECASE)).first.click(timeout=5000)
        except Exception:  # sem o botão, o X (aparece só com o mouse sobre o aviso)
            aviso.hover(timeout=3000)
            aviso.locator("[class*='close' i]").filter(visible=True).first.click(timeout=3000)

    page.add_locator_handler(aviso, fechar)


def endpoint_logado(page: "Page") -> bool:
    return (
        urlsplit(str(page.url)).hostname == urlsplit(ENDPOINT_URL).hostname
        and "#/uems" in page.url.lower()
        and not visivel(page.locator('input[type="password"]').filter(visible=True))
    )


def endpoint_senha_preenchida(page: "Page") -> bool:
    """A senha já veio do Chrome (preenchimento automático)? Só confere se há algo; nunca lê nem guarda o valor."""
    try:
        return bool(
            page.locator("input[name='j_password']").first.evaluate(
                "e => e.value.length > 0 || e.matches(':-webkit-autofill')"
            )
        )
    except Exception:
        return False


def endpoint_escolher_dominio(page: "Page") -> bool:
    """Troca "Autenticação local" por ``pr-sebrae`` na lista da tela de login; True só se a troca ficou confirmada."""
    seletor = page.locator("select[name='domainName']")
    texto = page.locator(".zselectbox__text").filter(visible=True)

    def escolhido() -> bool:
        return seletor.input_value() == ENDPOINT_DOMINIO and ENDPOINT_DOMINIO in texto.first.inner_text()

    try:
        if escolhido():
            return True
        page.locator(".zselectbox__selected").filter(visible=True).first.click()
        opcao = page.locator(".zdropdownlist li").filter(has_text=re.compile(rf"^\s*{re.escape(ENDPOINT_DOMINIO)}\s*$"))
        opcao.filter(visible=True).first.click(timeout=5000)
        for _ in range(10):
            if escolhido():
                return True
            page.wait_for_timeout(300)
    except Exception as erro:
        log("Endpoint Central", f"Não consegui escolher '{ENDPOINT_DOMINIO}' na lista ({descrever_erro(erro)}).")
    return False


def usuario_endpoint() -> str:
    """Login do Endpoint, lido a cada uso: variável de ambiente, depois ``config/contas_automacao.json``."""
    if ENDPOINT_USUARIO is not None:
        return ENDPOINT_USUARIO
    return local_setting("SIMPRESS_ENDPOINT_USUARIO", "endpoint_usuario")


def endpoint_entrar(page: "Page") -> bool:
    """Tela de login do Endpoint: preenche só o usuário (se vazio), escolhe o domínio ``pr-sebrae`` e clica em
    "Fazer login" apenas quando o Chrome já preencheu a senha. Nunca digita senha nem o código do autenticador."""
    if "#/login" not in page.url.lower():
        return False
    usuario = page.locator("input[name='j_username']").filter(visible=True)
    if not visivel(page.locator("input[name='j_password']")) or not usuario.count():
        return False
    for _ in range(6):  # o preenchimento automático do Chrome pode chegar um pouco depois da tela
        if endpoint_senha_preenchida(page):
            break
        page.wait_for_timeout(500)
    com_senha = endpoint_senha_preenchida(page)
    if not usuario.first.input_value().strip():
        usuario_configurado = usuario_endpoint()
        if not usuario_configurado:  # sem usuário configurado não preenche nem clica: o usuário termina o login
            log("Endpoint Central", "[AVISO] Usuário do Endpoint não configurado (SIMPRESS_ENDPOINT_USUARIO ou "
                "config/contas_automacao.json); AÇÃO NECESSÁRIA: digite o usuário e faça o login.")
            return True
        log("Endpoint Central", f"Preenchendo o usuário {usuario_configurado}...")
        usuario.first.fill(usuario_configurado)
    log("Endpoint Central", f"Escolhendo '{ENDPOINT_DOMINIO}' na lista de autenticação...")
    if not endpoint_escolher_dominio(page):
        return True  # sem a lista confirmada não envia a senha; o usuário termina
    if not com_senha:
        log("Endpoint Central", "Senha não preenchida pelo Chrome; digite a senha e clique em 'Fazer login'.")
        return True
    log("Endpoint Central", "Clicando em 'Fazer login' (o código do autenticador fica com você)...")
    page.locator("button[type='submit']").filter(has_text=re.compile(r"Fazer\s+login", re.IGNORECASE)).filter(
        visible=True
    ).first.click()
    return True


def selecionar_todos_computadores(page: "Page") -> None:
    todos = page.locator('input[type="radio"][value="InvAllComputersSummary"]').first
    aguardar_estado(todos, "attached")
    # O radio existe no DOM antes de a tela terminar de carregar (esqueleto), mas ainda não é clicável.
    acionar_quando_pronto(
        lambda: todos.check(force=True, timeout=2000),
        "'Todos os computadores' não ficou selecionado",
        confirmar=todos.is_checked,
    )


ENDPOINT_CABECALHOS = (
    "Nome do computador",
    "Rótulo de serviço/Número de série",
    "Usuário do último logon",
)


def validar_xlsx_endpoint(arquivo: Path, total_tela: int | None = None) -> int:
    """Confere cabeçalho e contagem do XLSX do Endpoint antes da importação; devolve as linhas de dados."""
    from openpyxl import load_workbook
    from domains.uploaded_workbooks import normalize_workbook_header

    try:
        planilha = load_workbook(arquivo, read_only=True, data_only=True)
    except Exception as erro:
        raise RotinaErro(f"Não foi possível abrir o XLSX do Endpoint: {erro}") from erro
    try:
        linhas = planilha.active.iter_rows(values_only=True)
        cabecalho = next(linhas, None) or ()
        normalizado = {normalize_workbook_header(c) for c in cabecalho if c is not None}
        faltando = [
            c for c in ENDPOINT_CABECALHOS
            if normalize_workbook_header(c) not in normalizado
        ]
        if faltando:
            raise RotinaErro(f"O XLSX do Endpoint não tem as colunas esperadas: {faltando}.")
        total = sum(1 for linha in linhas if any(c not in (None, "") for c in linha))
    finally:
        planilha.close()
    if total == 0:
        raise RotinaErro("O XLSX do Endpoint não tem linhas de dados.")
    if total_tela is not None and abs(total - total_tela) > max(5, total_tela // 10):
        raise RotinaErro(
            f"O XLSX do Endpoint tem {total} linhas, mas a tela mostra {total_tela}: modo de exportação possivelmente errado."
        )
    log("Endpoint Central", f"XLSX conferido: {total} linhas de dados" + (f" (tela: {total_tela})." if total_tela is not None else "."))
    return total


def confirmar_modo_todos(page: "Page") -> None:
    todos = page.locator('input[type="radio"][value="InvAllComputersSummary"]').first
    verificados = page.locator('input[type="radio"][value="InvComputersSummary"]').first
    if not todos.is_checked() or (verificados.count() and verificados.is_checked()):
        raise RotinaErro("O modo 'Todos os computadores' não está ativo (ou 'Computadores verificados' continua marcado).")


def exportar_endpoint(context: "BrowserContext") -> Path:
    from scripts import verificar_usuarios_endpoint

    page = nova_aba(context, ENDPOINT_URL, "Endpoint Central")
    endpoint_vigiar_avisos(page)
    try:
        aguardar_login(page, "Endpoint Central", endpoint_logado, entrar=endpoint_entrar, email=EMAIL_SOFTEXPERT)
        if "inventory/computers" not in page.url:
            page.goto(ENDPOINT_URL, wait_until="domcontentloaded", timeout=CARREGAMENTO_MS)

        definir_pagina_ativa_para_recuperacao(page)
        todos = page.locator('input[type="radio"][value="InvAllComputersSummary"]').first
        exportar = page.locator("#InvAllComputersSummary-export").filter(visible=True).first
        xlsx = page.locator('input[name="exportFormat"][value="xls"]')
        consentimento = page.locator('input[name="userConsent"]')

        def _abrir_exportar() -> None:
            try:
                fora = "inventory/computers" not in page.url
                if not fora:
                    try:  # outra tela dentro do inventário (ex.: detalhe de um computador) não tem o seletor de modo
                        todos.wait_for(state="attached", timeout=10000)
                    except Exception:
                        fora = True
                if fora:
                    log("Endpoint Central", "[AVISO] A aba saiu da grade de computadores; voltando ao mesmo endereço e retomando.")
                    page.goto(ENDPOINT_URL, wait_until="domcontentloaded", timeout=CARREGAMENTO_MS)
                    aguardar_login(page, "Endpoint Central", endpoint_logado, entrar=endpoint_entrar, email=EMAIL_SOFTEXPERT)
                log("Endpoint Central", "Selecionando 'Todos os computadores'...")
                selecionar_todos_computadores(page)
                confirmar_modo_todos(page)
                # Filtro deixado na barra de pesquisa (rotina de usuários ou o próprio usuário) cortaria a exportação.
                verificar_usuarios_endpoint._limpar_caixas_preenchidas(page)
                aguardar_estado(exportar, "visible")
                log("Endpoint Central", "Exportando: Exportar > XLSX + declaração de privacidade...")
                exportar.click()
                xlsx.first.wait_for(state="attached", timeout=15000)
                if not xlsx.first.is_checked():
                    page.locator("label.radiobox", has=xlsx).first.click()
                if not consentimento.first.is_checked():
                    page.locator("label.checkbox--form", has=consentimento).first.click()
                if not (xlsx.first.is_checked() and consentimento.first.is_checked()):
                    raise EtapaInstavel("Formato XLSX ou declaração de privacidade não ficaram marcados.")
            except RotinaErro:
                raise
            except Exception as erro:
                raise EtapaInstavel(str(erro)) from erro

        etapa_resiliente(_abrir_exportar, "Abrir exportação XLSX no Endpoint")
        arquivo = exportar_com_download(
            page, "Endpoint Central", page.locator("#export_option_submit").filter(visible=True).first.click,
            "InvAllComputersSummary",
        )
        try:  # total da paginação ("1 - 25 de N"); sem leitura confiável, confere só cabeçalho e linhas
            grade = verificar_usuarios_endpoint.ler_grade(page)
            total_tela = None if grade["carregando"] else (grade["total"] or None)
        except Exception:
            total_tela = None
        validar_xlsx_endpoint(arquivo, total_tela=total_tela)
    except Exception:
        registrar_erro(page, "Endpoint Central")
        raise
    page.close()
    return arquivo


# --------------------------------------------------------------------------
# Importação local (pastas de entrada)
# --------------------------------------------------------------------------

def ambiente_utf8() -> dict[str, str]:
    return {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}


def preparar_lote(script: str, inicio: str) -> dict:
    comando = [sys.executable, str(ROOT / "scripts" / script), "--since", inicio, "--downloads-dir", str(DOWNLOADS_DIR)]
    resultado = subprocess.run(
        comando, capture_output=True, text=True, encoding="utf-8", cwd=str(ROOT), env=ambiente_utf8(), check=False
    )
    if resultado.returncode != 0:
        raise RotinaErro(f"{script} falhou: {(resultado.stderr or resultado.stdout).strip()}")
    lote = json.loads(resultado.stdout)
    log("Importação", f"Lote {lote['lote_id']} em {lote['estado']}" + (" (reutilizado)" if lote.get("reutilizado") else ""))
    return lote


def processar_fila(script: str) -> None:
    # A saída do processamento passa pelo print para chegar também ao log da execução.
    with subprocess.Popen(
        [sys.executable, str(ROOT / "scripts" / script)],
        cwd=str(ROOT), env=ambiente_utf8(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, encoding="utf-8", errors="replace",
    ) as processo:
        for linha in processo.stdout or []:
            print(linha.rstrip("\r\n"), flush=True)
    if processo.returncode != 0:
        log("Importação", f"{script} terminou com código {processo.returncode}; conferindo o resultado do lote.")


def confirmar_lote(inbox: Path, lote_id: str, timeout_s: int = 180) -> dict:
    """Aguarda o _resultado.json do lote (o servidor local também pode consumi-lo)."""
    limite = time.time() + timeout_s
    while time.time() < limite:
        for estado in ("processadas", "falhas"):
            pasta = inbox / estado
            if not pasta.is_dir():
                continue
            for candidato in sorted(pasta.glob(f"{lote_id}*")):
                if candidato.name != lote_id and not candidato.name.startswith(f"{lote_id}--"):
                    continue
                arquivo = candidato / "_resultado.json"
                if arquivo.is_file():
                    dados = json.loads(arquivo.read_text(encoding="utf-8"))
                    dados["pasta"] = str(candidato)
                    return dados
        # O lote já foi publicado: o cancelamento só para de esperar; a importação segue sozinha.
        verificar_cancelamento(
            f"O lote {lote_id} já estava em pendentes e a importação continua; confira o _resultado.json em {inbox}."
        )
        time.sleep(2)
    raise RotinaErro(f"O lote {lote_id} não foi processado em {timeout_s} s; confira {inbox}.")


def importar(nome: str, script_preparo: str, script_fila: str, inbox: Path, inicio: str) -> int:
    print(f"\n--- Importando {nome} pela pasta local ---", flush=True)
    verificar_cancelamento()  # último ponto antes de publicar o lote; depois disso a importação vai até o fim
    lote = preparar_lote(script_preparo, inicio)
    if lote["estado"] == "pendentes":
        processar_fila(script_fila)
    resultado = confirmar_lote(inbox, lote["lote_id"])
    registrar_lote(lote["lote_id"])
    if resultado.get("status") == "concluido":
        LOTES_CONFIRMADOS.append(lote["lote_id"])
    log("Importação", f"status={resultado.get('status')} | {resultado.get('detalhe', '')}")
    log("Importação", f"Recibo: {resultado['pasta']}\\_resultado.json")
    return 0 if resultado.get("status") == "concluido" else 1


# --------------------------------------------------------------------------
# Trava de execução única (o .bat e o site disputam o mesmo Chrome)
# --------------------------------------------------------------------------

TRAVA_PATH = ROOT / "data" / "state" / "automacao_chrome.lock"
# Trava vazia ou ilegível mais nova que isso pode estar sendo gravada agora.
TRAVA_GRAVACAO_S = 10


def caminho_ultimo_uso() -> Path:
    """Carimbo tocado a cada aquisição/liberação da trava; o servidor mede a ociosidade do Chrome por ele."""
    return TRAVA_PATH.with_name(TRAVA_PATH.name + ".ultimo_uso")


def marcar_uso() -> None:
    try:
        caminho_ultimo_uso().touch()
    except OSError:
        pass  # só adia o fechamento por ociosidade; nunca deve derrubar a rotina


def ultimo_uso() -> float | None:
    try:
        return caminho_ultimo_uso().stat().st_mtime
    except OSError:
        return None


class TravaOcupada(RuntimeError):
    """Outra execução viva já controla o Chrome de automação."""


def pid_vivo(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)  # type: ignore[attr-defined]
        handle = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not handle:
            return ctypes.get_last_error() == 5  # ERROR_ACCESS_DENIED: existe, mas é de outro usuário
        try:
            codigo = ctypes.c_ulong()
            if kernel32.GetExitCodeProcess(handle, ctypes.byref(codigo)):
                return codigo.value == 259  # STILL_ACTIVE
            return True
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _ler_arquivo_trava() -> dict | None:
    try:
        dados = json.loads(TRAVA_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        dados = None
    if isinstance(dados, dict) and isinstance(dados.get("pid"), int):
        return dados
    try:
        recente = time.time() - TRAVA_PATH.stat().st_mtime < TRAVA_GRAVACAO_S
    except FileNotFoundError:
        return None
    # Conteúdo incompleto: trata como em gravação (ocupada) só enquanto for recente.
    return {"pid": -1, "rotina": "?", "inicio": ""} if recente else {"pid": 0}


def ler_trava() -> dict | None:
    """Estado da execução em andamento ({pid, rotina, inicio}) ou None se livre ou órfã."""
    dados = _ler_arquivo_trava()
    if dados is None:
        return None
    if dados["pid"] == -1 or pid_vivo(dados["pid"]):
        return dados
    return None


def descrever_trava(dados: dict) -> str:
    try:
        desde = datetime.fromisoformat(str(dados.get("inicio"))).strftime("%H:%M")
    except ValueError:
        desde = "?"
    pid = dados.get("pid") if dados.get("pid", -1) > 0 else "?"
    return f"Já existe uma rotina em andamento (rotina {dados.get('rotina', '?')}, PID {pid}, desde {desde})"


def adquirir_trava(rotina: str) -> None:
    TRAVA_PATH.parent.mkdir(parents=True, exist_ok=True)
    for _ in range(3):
        try:
            fd = os.open(TRAVA_PATH, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            ocupada = ler_trava()
            if ocupada is not None:
                raise TravaOcupada(descrever_trava(ocupada)) from None
            try:  # órfã: o PID gravado não existe mais
                TRAVA_PATH.unlink()
            except FileNotFoundError:
                pass
            continue
        with os.fdopen(fd, "w", encoding="utf-8") as arquivo:
            json.dump({"pid": os.getpid(), "rotina": rotina, "inicio": agora_iso()}, arquivo)
        marcar_uso()
        return
    raise TravaOcupada("Não foi possível obter a trava da automação; tente de novo em instantes.")


def liberar_trava() -> None:
    dados = _ler_arquivo_trava()
    if dados is not None and dados.get("pid") == os.getpid():
        try:
            TRAVA_PATH.unlink()
        except FileNotFoundError:
            pass
        marcar_uso()


_trava_ativa: "trava_execucao | None" = None


def registrar_driver(pw) -> None:
    """Chame logo depois de ``with sync_playwright() as pw`` dentro da trava: o vigia do cancelamento encerra esse driver.

    Registro depois do encerramento forçado é recusado (``RotinaCancelada``) e a rotina termina como cancelada.
    """
    trava = _trava_ativa
    if trava is None:
        return
    with trava._guarda:
        if trava.encerrada:  # o vigia já disparou e não volta: um driver novo ficaria sem encerrador
            raise RotinaCancelada()
        try:
            # shortcut: atributo privado do Playwright (conferido na 1.64); se mudar, o teste que o fixa falha e o
            # cancelamento volta a esperar o próximo ponto de espera.
            proc = pw._impl_obj._connection._transport._proc
            pid = proc.pid
        except AttributeError:
            log("Cancelamento", "PID do driver do Playwright não encontrado; o cancelamento espera o próximo ponto de espera.")
            return
        if isinstance(pid, int) and pid > 0:
            trava.drivers.append(proc)


def marcar_clique_irreversivel() -> None:
    """Chame logo antes de um clique irreversível: daqui até o fim da trava o vigia não encerra mais o driver.

    Morto depois do clique, o Playwright falharia com erro genérico, que o fluxo poderia tratar como falha comum
    e liberar um reenvio; as esperas pós-clique já têm prazo e terminam em ``incerto``.
    """
    trava = _trava_ativa
    if trava is None:
        return
    with trava._guarda:
        if trava.encerrada:  # o vigia ganhou a corrida: o driver já morreu e o clique não pode acontecer
            raise RotinaCancelada()
        trava.clique_irreversivel = True


class trava_execucao:
    """Mantém a trava durante o bloco e a libera em erro ou Ctrl+C.

    Enquanto o bloco roda, um vigia confere o sinal de cancelamento; pedido depois do início e a rotina ainda viva
    ``CANCELAMENTO_FORCADO_S`` depois, ele encerra os drivers do Playwright registrados (``registrar_driver``). A
    chamada travada falha na hora, e a saída do bloco vira ``RotinaEncerrada``. Nunca encerra pelo PID da trava (no
    servidor é o próprio servidor) nem o Chrome, que foi aberto destacado e mantém os logins.
    """

    def __init__(self, rotina: str) -> None:
        self.rotina = rotina
        self.drivers: list[Any] = []  # asyncio.subprocess.Process de cada driver
        self.clique_irreversivel = False
        self.encerrada = False
        self._inicio = 0.0
        self._fim = threading.Event()
        self._guarda = threading.Lock()

    def __enter__(self) -> None:
        global _trava_ativa
        adquirir_trava(self.rotina)
        self._inicio = time.time()
        _trava_ativa = self
        threading.Thread(target=self._vigiar, name=f"vigia-cancelamento-{self.rotina}", daemon=True).start()

    def _cancelamento_pedido(self) -> bool:
        try:
            # Mesma folga de cancelamento_pedido; o início é desta trava, não o global do script.
            return CANCELAR_ARQUIVO.stat().st_mtime >= self._inicio - 2
        except OSError:
            return False

    def _vigiar(self) -> None:
        while not self._fim.wait(1):
            if not self._cancelamento_pedido():
                continue
            if self._fim.wait(CANCELAMENTO_FORCADO_S):
                return  # parou sozinha no ponto de espera
            with self._guarda:
                if self._fim.is_set() or self.clique_irreversivel or not self._cancelamento_pedido():
                    return  # depois de um clique irreversível, só o cancelamento cooperativo
                self.encerrada = True
                sinalizados = 0
                for proc in self.drivers:
                    if proc.returncode is not None:
                        continue  # driver já saiu: o pid pode ser de outro processo
                    try:
                        os.kill(proc.pid, signal.SIGTERM)  # no Windows é TerminateProcess
                        sinalizados += 1
                    except OSError:
                        pass
            if sinalizados:
                log("Cancelamento", f"A rotina não parou em {CANCELAMENTO_FORCADO_S:.0f} s; driver do Playwright encerrado.")
            else:
                log("Cancelamento", f"A rotina não parou em {CANCELAMENTO_FORCADO_S:.0f} s; nenhum driver encerrado; novo registro é recusado.")
            return

    def __exit__(self, _tipo, erro, _tb) -> None:
        global _trava_ativa
        with self._guarda:
            self._fim.set()
        if _trava_ativa is self:
            _trava_ativa = None
        liberar_trava()
        # O cancelamento cooperativo sai como BaseException, que o servidor não trata, e a chamada que o vigia
        # interrompeu como erro comum do Playwright: para quem chamou, ambos viram RotinaEncerrada. Retorno normal fica.
        if isinstance(erro, RotinaCancelada):
            raise RotinaEncerrada(" ".join(filter(None, [CANCELADA_PELO_USUARIO, str(erro)]))) from erro
        if self.encerrada and isinstance(erro, Exception):
            raise RotinaEncerrada(ENCERRADA_PELO_CANCELAMENTO) from erro


# --------------------------------------------------------------------------
# Rotinas
# --------------------------------------------------------------------------

LOTES_CONFIRMADOS: list[str] = []


def com_aviso(nome: str, rotina: Callable[["BrowserContext"], int], context: "BrowserContext") -> int:
    """Roda a rotina e avisa no Windows o fim, com os lotes confirmados ou o erro."""
    LOTES_CONFIRMADOS.clear()
    try:
        codigo = rotina(context)
    except Exception as erro:
        if not cancelamento_pedido():  # parada pelo cancelamento não é falha
            avisar(f"Simpress: rotina de {nome} falhou", descrever_erro(erro))
        raise
    if codigo == 0:
        avisar(f"Simpress: rotina de {nome} concluída", "Lotes confirmados: " + (", ".join(LOTES_CONFIRMADOS) or "nenhum"))
    else:
        avisar(f"Simpress: rotina de {nome} não concluída", "O lote não foi confirmado; confira o log e o _resultado.json.")
    return codigo


def conectar(p):
    garantir_chrome()
    browser = p.chromium.connect_over_cdp(CDP_URL)
    if not browser.contexts:
        raise RotinaErro("O Chrome de automação não expôs nenhum contexto de navegação.")
    context = browser.contexts[0]
    # Abas anteriores ficam abertas (pedido do usuário, 09/11/2026): preservam sessão, cache e cookies.
    return browser, context


def rodar_rotina_os(context: "BrowserContext") -> int:
    from core.config import AUTOMATIC_TICKET_INBOX_DIR

    inicio = agora_iso()
    print(f"\n=== ROTINA DE OS SIMPRESS (início {inicio}) ===", flush=True)
    oracle = exportar_oracle(context)
    ux = exportar_ux_pedidos(context)
    log("Downloads", f"Oracle: {oracle.name} | UX: {ux.name}")
    codigo = importar(
        "chamados", "prepare_ticket_downloads.py", "process_ticket_inbox.py", AUTOMATIC_TICKET_INBOX_DIR, inicio
    )
    print("\n[SUCESSO] Rotina de OS concluída." if codigo == 0 else "\n[FALHA] Rotina de OS não foi concluída.")
    return codigo


def rodar_rotina_inventarios(context: "BrowserContext") -> int:
    from core.config import AUTOMATIC_INVENTORY_INBOX_DIR

    inicio = agora_iso()
    print(f"\n=== ROTINA DE INVENTÁRIOS (início {inicio}) ===", flush=True)
    ux = exportar_ux_equipamentos(context)
    endpoint = exportar_endpoint(context)
    log("Downloads", f"UX: {ux.name} | Endpoint: {endpoint.name}")
    codigo = importar(
        "inventários", "prepare_inventory_downloads.py", "process_inventory_inbox.py",
        AUTOMATIC_INVENTORY_INBOX_DIR, inicio,
    )
    print("\n[SUCESSO] Rotina de inventários concluída." if codigo == 0 else "\n[FALHA] Rotina de inventários não foi concluída.")
    if codigo == 0:
        verificar_usuarios_apos_inventarios(context)
        verificar_staged_computers_apos_inventarios(context)
    return codigo


def rodar_rotina_usuarios(context: "BrowserContext") -> int:
    from scripts import verificar_usuarios_endpoint

    print(f"\n=== VERIFICAR USUÁRIOS (início {agora_iso()}) ===", flush=True)
    codigo = verificar_usuarios_endpoint.verificar_usuarios_endpoint(context, sys.modules[__name__])
    print("\n[SUCESSO] Verificação de usuários concluída.", flush=True)
    return codigo


def verificar_usuarios_apos_inventarios(context: "BrowserContext") -> None:
    """Fim de Inventários/Ambas: falha da verificação não desfaz a importação já confirmada."""
    try:
        rodar_rotina_usuarios(context)
    except Exception as erro:
        print(f"\n[AVISO] Verificação de usuários não concluída: {descrever_erro(erro)}", flush=True)


def rodar_rotina_staged_computers(context: "BrowserContext") -> int:
    from scripts import staged_computers_endpoint

    print(f"\n=== STAGED COMPUTERS (início {agora_iso()}) ===", flush=True)
    codigo = staged_computers_endpoint.verificar_staged_computers(context, sys.modules[__name__])
    print("\n[SUCESSO] Busca em Staged Computers concluída.", flush=True)
    return codigo


def verificar_staged_computers_apos_inventarios(context: "BrowserContext") -> None:
    """Depois da verificação de usuários: falha aqui também só vira aviso (a importação já está confirmada)."""
    try:
        rodar_rotina_staged_computers(context)
    except Exception as erro:
        print(f"\n[AVISO] Busca em Staged Computers não concluída: {descrever_erro(erro)}", flush=True)


def rodar_rotina_sebrae(context: "BrowserContext") -> int:
    # Só leitura do SoftExpert: o resultado vai para data/state/sebrae_novos.json e o site mostra o formulário.
    from scripts import sebrae_leitura

    return sebrae_leitura.executar(context, sys.modules[__name__])


def rodar_rotina_antigos(context: "BrowserContext", numero: str = "") -> int:
    # Só leitura do SoftExpert: lê os chamados antigos em aberto (com UTIC) que ainda não estão em data/state/sebrae_antigos_softexpert.json;
    # com `numero`, relê só esse chamado (botão "Conferir este chamado" do F5), mesmo que já esteja no cache.
    from scripts import sebrae_leitura

    return sebrae_leitura.executar_antigos(context, sys.modules[__name__], numero=numero)


def rodar_rotina_fechar(context: "BrowserContext", sem_finalizar: bool = False) -> int:
    # Única rotina que ESCREVE no SoftExpert: finaliza só os chamados do pedido gravado pelo site (data/state/sebrae_fechar_job.json).
    from scripts import sebrae_fechar

    return sebrae_fechar.executar(context, sys.modules[__name__], sem_finalizar=sem_finalizar)


# --------------------------------------------------------------------------
# Dashboard Sebrae (pasta DASHBOARD SEBRAE do SharePoint): baixar, importar no site e buscar chamados novos
# --------------------------------------------------------------------------

# Rótulos nos dois idiomas; o nome na lista pode vir sem a extensão. Cópias ("... (1)", "Cópia") não casam.
_NOME_DASHBOARD_NA_LISTA = re.compile(r"^" + re.escape(Path(DASHBOARD_FINAL).stem) + r"(?:\.xlsx)?$", re.IGNORECASE)
_MENU_MAIS_ACOES = re.compile(r"More actions|Mais a[cç][õo]es", re.IGNORECASE)
_MENU_BAIXAR = re.compile(r"^\s*(Download|Baixar)\s*$", re.IGNORECASE)
# Nome gravado pelo Chrome: "nome.xlsx" ou "nome (N).xlsx"; "(atualizado)" e .zip ficam de fora.
_DASHBOARD_BAIXADO = padrao_do_nome(DASHBOARD_FINAL)
_MENU_DUPLICATA = re.compile(r"^\s*(Duplicate|Duplicata)\s*$", re.IGNORECASE)
_BOTAO_SUBSTITUIR = re.compile(r"^\s*(Replace|Substituir)\s*$", re.IGNORECASE)
_BOTAO_MANTER_AMBOS = re.compile(r"^\s*(Keep both|Manter ambos)\s*$", re.IGNORECASE)
# Avisos de sucesso do OneDrive (módulo 5729 de ondemand.resx.js, en-us e pt-br): "Uploaded {0} item(s)[ to {1}]",
# "Uploaded {0} to {1}", "{0} carregado para {1}", "{0} item(ns) carregado(s)". As falhas ("wasn't uploaded to",
# "não foi carregado para") e o andamento ("Uploading", "Carregando") ficam de fora. Sintaxe válida também em JS.
# Ancorado no início e, no {0}, só a contagem ou o nome do Dashboard (inclusive a cópia "(pendente …)"): get_by_text também lê
# os nomes dos arquivos da pasta, e um arquivo chamado "Relatório carregado para RH.xlsx" não pode confirmar o envio (26/11/2026).
_NOME_ENVIADO = re.escape(Path(DASHBOARD_FINAL).stem) + r"(?: \(pendente [^)]*\))?(?:\.xlsx)?"
_AVISO_ENVIO_CONCLUIDO = re.compile(
    rf"^\s*uploaded (?:\d+ items?\b|{_NOME_ENVIADO} to \S)"
    rf"|^\s*(?:\d+ ite(?:m|ns)|{_NOME_ENVIADO}) carregad[oa]s?\b"
    r"|^\s*(?:uploads? (?:complete|finished)|(?:upload|envio|carregamento) conclu[ií]do)[.!]?\s*$",
    re.IGNORECASE,
)
# Aviso do OneDrive de arquivo bloqueado (26/11/2026: toast fora de diálogo, "The file … is locked for shared use by …", com
# "Retry"): estreito de propósito ("in use" casava com "Sign in user"). O texto traz o e-mail de quem abriu: só se testa se está
# visível, nunca se lê, clica nem espera nele. Sintaxe válida também em JS.
_AVISO_DASHBOARD_BLOQUEADO = re.compile(
    r"is locked (?:for|by)|locked for (?:shared|exclusive) use|bloquead[oa] (?:para|por)|checked out (?:to|by|for)"
    r"|em uso por|is in use by|being (?:used|edited) by|sendo (?:usad|editad)[oa] por",
    re.IGNORECASE,
)
# Elementos fora da lista de arquivos: um arquivo chamado "Relatório locked for shared use.xlsx" não é aviso.
_FORA_DA_LISTA = "xpath=//*[not(ancestor-or-self::*[@role='row' or @role='grid' or @role='gridcell'])]"
# Aba do Excel Online com o Dashboard, pela URL decodificada (Doc.aspx?…file=<nome>.xlsx ou /:x:/…/<nome>.xlsx); as cópias
# ("… - Copiar.xlsx") não contam, nem a visualização (action=view/embedview), que não bloqueia o arquivo.
_DASHBOARD_NA_ABA = re.compile(r"(?:^|[/=])" + re.escape(DASHBOARD_FINAL) + r"(?:$|[?&#])", re.IGNORECASE)
_EXCEL_ONLINE = re.compile(r"/_layouts/15/doc\.aspx|/:x:/", re.IGNORECASE)
_SO_VISUALIZACAO = re.compile(r"[?&]action=(?:view|embedview|interactivepreview)(?:&|#|$)", re.IGNORECASE)
# "Save Conflict: Your changes conflict with those made concurrently by another user": o Replace foi recusado. Estreito de
# propósito: get_by_text também lê os nomes dos arquivos da pasta.
_AVISO_CONFLITO = re.compile(r"save conflict|changes conflict with|conflito (?:de|ao) (?:salva|grava)", re.IGNORECASE)
# Fim real da Duplicata ("Copied 1 item"): a linha da cópia aparece antes de o SharePoint terminar de copiar.
_AVISO_COPIA_CONCLUIDA = re.compile(r"copied \d+ items?|copiad[oa]s? \d+ ite|\d+ ite(?:m|ns) copiad", re.IGNORECASE)
# Cópia em andamento ("Copying 1 item"): no teste real de 08/11/2026 durou mais de 30 s e a linha só surgiu no fim.
_AVISO_COPIANDO = re.compile(r"copying \d+ items?|copiando \d+ ite", re.IGNORECASE)
# Andamento do envio (chaves k, l e m do módulo 5729): "Uploading 1 item to X", "Carregando Dashboard... para X". Só as formas do envio:
# "Carregando" sozinho é o rótulo genérico da lista carregando.
_AVISO_ENVIANDO = re.compile(r"uploading (?:\d+ items?\b|.+? to \S)|carregando (?:\d+ ite(?:m|ns)\b|.+? para \S)", re.IGNORECASE)
# Botão da barra de seleção ("X 1 selected", "1 selecionado") ou "Limpar seleção": a barra de comandos age sobre a linha selecionada.
_BOTAO_LIMPAR_SELECAO = re.compile(
    r"^\s*(?:\d+\s+(?:items?\s+|ite(?:m|ns)\s+)?(?:selected|selecionad[oa]s?)|clear selection|limpar sele[cç][aã]o)", re.IGNORECASE,
)
ESPERA_LISTA_S = 60  # 25/11/2026: logo depois do login a lista da pasta levou mais de 15 s para mostrar o Dashboard
ESPERA_INICIO_ENVIO_S = 60  # sem diálogo Replace/Keep both nem andamento nesse prazo, o upload não começou
ESPERA_ENVIO_CONCLUIDO_S = 90
ESPERA_NOVA_VERSAO_S = 20  # entre os dois downloads da conferência do recebimento (a versão nova pode demorar a aparecer)
# Cópia local do que estava no SharePoint antes de sobrepor (a cópia "Duplicata" fica lá, intocada).
DASHBOARD_BACKUPS_DIR = ROOT / "data" / "state" / "sebrae_backups"
DASHBOARD_BACKUPS_MAX = 20
MSG_SHAREPOINT_MUDOU = "O Dashboard no SharePoint mudou depois da importação; importe de novo."
MSG_SHAREPOINT_PROXIMO_PASSO = (
    " Nada foi substituído no SharePoint. Use Baixar, importar e buscar (a cópia gerada fica guardada em preservados "
    "e o rascunho volta), depois Atualizar Dashboard e Enviar ao SharePoint."
)
LINHAS_NA_MENSAGEM = 5
# Dashboard aberto (no Excel de alguém ou numa aba deste Chrome): a rotina espera. As duas marcas são o contrato que o painel lê no log.
ESPERA_DASHBOARD_LIVRE_S = 15 * 60  # prazo único por execução, contado da primeira espera; nunca reiniciado
INTERVALO_SONDA_DASHBOARD_S = 5
INTERVALO_NOVA_TENTATIVA_ENVIO_S = 60  # o aviso de bloqueio não some sozinho: espera isso antes de voltar à pasta e escolher de novo
MARCA_DASHBOARD_ABERTO = "AÇÃO NECESSÁRIA: feche o Dashboard"
MARCA_DASHBOARD_LIBERADO = "Dashboard liberado"
MSG_DASHBOARD_ABERTO = (
    f"{MARCA_DASHBOARD_ABERTO} no Excel (aberto por você ou por outra pessoa). A rotina continua sozinha quando ele for liberado; "
    "se não for você, use Cancelar execução."
)
AVISO_DASHBOARD_ABERTO = "Feche o Dashboard no Excel; o envio ao SharePoint continua sozinho quando ele for liberado."
MSG_DASHBOARD_LIBERADO = f"{MARCA_DASHBOARD_LIBERADO}; continuando."
MSG_DASHBOARD_ESPERA_ENCERRADA = f"{MARCA_DASHBOARD_LIBERADO} da espera."
GOTO_PASTA_MS = 30_000  # volta à pasta depois do aviso de bloqueio: prazo curto, o vigia do cancelamento já não age aqui
GOTO_CANCELAMENTO_MS = 8_000  # saída da pasta ao cancelar antes do Replace: o cancelamento termina perto dos 10 s
# "em uso ou bloqueado" nas mensagens: domains/assistant_api_comum.py reconhece a falha por esse trecho (dashboard_em_uso_no_sharepoint).
MSG_DASHBOARD_CONTINUOU_ABERTO = (
    f"O Dashboard continuou em uso ou bloqueado (aberto no Excel) por {ESPERA_DASHBOARD_LIVRE_S // 60} min; nada foi substituído no SharePoint. Feche-o e envie de novo."
)
MSG_COPIA_BLOQUEADA = "O SharePoint recusou o envio: o arquivo está em uso ou bloqueado; nada foi enviado."
MSG_BLOQUEIO_DEPOIS_DO_REPLACE = (
    "Não vi o aviso de envio concluído: o SharePoint mostrou o aviso de arquivo bloqueado depois do Replace; "
    "o Dashboard pode não ter sido substituído."
)


def _localizar_linha_do_dashboard(page: "Page"):
    return page.get_by_role("row").filter(has=page.get_by_text(_NOME_DASHBOARD_NA_LISTA))


def _linha_do_dashboard(page: "Page"):
    linha = _localizar_linha_do_dashboard(page)
    if not esperar_visivel(linha, ESPERA_LISTA_S * 1000):
        raise RotinaErro(f'Não achei "{DASHBOARD_FINAL}" na pasta DASHBOARD SEBRAE.')
    return linha.filter(visible=True).first  # 27/11/2026: linhas duplicadas ocultas no DOM; .first podia ser uma oculta


def _aviso_de_bloqueio_visivel(page: "Page") -> bool:
    """Aviso de arquivo bloqueado visível em qualquer lugar da página, fora da lista de arquivos (nunca lê o texto: traz e-mail)."""
    return visivel(page.get_by_text(_AVISO_DASHBOARD_BLOQUEADO).and_(page.locator(_FORA_DA_LISTA)))


def _aba_do_dashboard_aberta(page: "Page") -> bool:
    """Outra aba deste Chrome com o Dashboard aberto para edição no Excel Online; a aba da rotina não conta.

    Só ``aba.url`` (guardada pelo Playwright, sem ida ao navegador): ``title()`` pode travar numa aba ocupada, e depois da Duplicata
    o vigia do cancelamento não encerra mais o driver.
    """
    from urllib.parse import unquote_plus

    try:
        outras = [aba for aba in page.context.pages if aba is not page]
    except Exception:
        return False
    for aba in outras:
        try:
            url = unquote_plus(aba.url)
        except Exception:
            continue
        if _EXCEL_ONLINE.search(url) and _DASHBOARD_NA_ABA.search(url) and not _SO_VISUALIZACAO.search(url):
            return True
    return False

def _dashboard_em_uso(page: "Page") -> bool:
    return _aba_do_dashboard_aberta(page) or _aviso_de_bloqueio_visivel(page)


class EsperaDashboard:
    """Espera pelo Dashboard numa execução: prazo único (``ESPERA_DASHBOARD_LIVRE_S``, em ``time.monotonic``).

    Cada espera grava ``MARCA_DASHBOARD_ABERTO`` no começo e uma linha com ``MARCA_DASHBOARD_LIBERADO`` assim que o Dashboard fica
    livre ou a rotina sai por qualquer caminho (``encerrar``, no ``finally``): o painel nunca fica preso no aviso. O ``avisar`` do
    Windows sai uma vez por execução: as novas tentativas depois do aviso de bloqueio não repetem a notificação.
    """

    def __init__(self) -> None:
        self.limite: "float | None" = None
        self.aberto = False
        self.notificado = False

    def avisar_aberto(self) -> None:
        if self.limite is None:
            self.limite = time.monotonic() + ESPERA_DASHBOARD_LIVRE_S
        if not self.aberto:
            self.aberto = True
            log("Dashboard", MSG_DASHBOARD_ABERTO)
        if not self.notificado:
            self.notificado = True
            avisar("Dashboard aberto", AVISO_DASHBOARD_ABERTO)

    def liberado(self) -> None:
        if self.aberto:
            self.aberto = False
            log("Dashboard", MSG_DASHBOARD_LIBERADO)

    def encerrar(self) -> None:
        """Saída da rotina com a espera aberta (cancelamento, prazo, erro): fecha o aviso do painel."""
        if self.aberto:
            self.aberto = False
            log("Dashboard", MSG_DASHBOARD_ESPERA_ENCERRADA)

    def esperar(self, page: "Page", segundos: float) -> None:
        """Espera ``segundos`` em fatias de 1 s, conferindo o cancelamento; estourado o prazo total, para sem substituir nada."""
        fim = time.monotonic() + segundos
        while True:
            verificar_cancelamento()
            agora = time.monotonic()
            if self.limite is not None and agora >= self.limite:
                raise RotinaErro(MSG_DASHBOARD_CONTINUOU_ABERTO)
            if agora >= fim:
                return
            page.wait_for_timeout(1000)


def _voltar_a_pasta_depois_do_bloqueio(page: "Page", espera: EsperaDashboard) -> None:
    """O aviso de bloqueio não some quando o arquivo é liberado: volta à pasta com goto LOGO (o aviso e o "Retry" dele somem, e o
    upload que falhou é descartado; nunca reload) e só depois espera o intervalo de nova tentativa. Nunca clica em "Retry"."""
    page.goto(pasta_dashboard_url(), wait_until="domcontentloaded", timeout=GOTO_PASTA_MS)
    verificar_cancelamento()
    aguardar_login(page, "Dashboard", pasta_dashboard_logada, entrar=pasta_dashboard_entrar)
    espera.esperar(page, INTERVALO_NOVA_TENTATIVA_ENVIO_S)


def aguardar_dashboard_livre(page: "Page", espera: EsperaDashboard) -> bool:
    """Espera enquanto o Dashboard estiver aberto (aba do Excel neste Chrome ou aviso de bloqueio); ``True`` se esperou.

    Não grava o fim da espera: depois do goto o aviso some mesmo com o arquivo ainda bloqueado. O fim sai no diálogo Replace ou no
    aviso de concluído (``_acompanhar_envio``), antes da Duplicata (quem chama) ou na saída da rotina (``EsperaDashboard.encerrar``).
    Depois de uma espera que aconteceu após o download conferido, quem chama confere de novo o SharePoint.
    """
    # A trava sebrae_dashboard_base.guard (rodar_rotina_enviar) continua presa durante a espera: importação e atualização esperam junto.
    if not _dashboard_em_uso(page):
        return False
    espera.avisar_aberto()
    while True:
        if _aviso_de_bloqueio_visivel(page):
            _voltar_a_pasta_depois_do_bloqueio(page, espera)
        else:
            espera.esperar(page, INTERVALO_SONDA_DASHBOARD_S)
        if not _dashboard_em_uso(page):
            return True


def _linhas_selecionadas(page: "Page"):
    return page.get_by_role("row", selected=True)


def limpar_selecao(page: "Page") -> None:
    """Deixa a pasta sem linha selecionada: a barra de comandos da seleção (Open/Share/Download/Duplicate) age sobre ela.

    25/11/2026: a cópia recém-criada pela Duplicata ficou selecionada ("1 selected") e o "Download" encontrado era o dessa barra.
    """
    # 26/11/2026, DOM real: o "X 1 selected" é <button role="menuitem" data-automationid="clearSelectionCommand"> e o nome
    # acessível começa com o glifo do ícone; só por role=button e pelo regex nunca era achado (caía no Escape, que não desmarca).
    botao = (
        page.locator('[data-automationid="clearSelectionCommand"]')
        .or_(page.get_by_role("button", name=_BOTAO_LIMPAR_SELECAO))
        .filter(visible=True)
    )
    # O botão "X 1 selected" também conta: a linha pode não expor aria-selected.
    if not visivel(_linhas_selecionadas(page)) and not visivel(botao):
        return
    log("Dashboard", "Há linha selecionada na pasta; limpando a seleção antes de continuar.")
    if visivel(botao):
        botao.first.click()
    else:
        page.keyboard.press("Escape")
    for _ in range(10):
        page.wait_for_timeout(500)
        if not visivel(_linhas_selecionadas(page)) and not visivel(botao):
            return
    raise EtapaInstavel("Não consegui limpar a seleção de linhas na pasta DASHBOARD SEBRAE.")


def _item_do_menu_da_linha(page: "Page", linha, nome: "re.Pattern[str]"):
    """Seleção limpa > "Mais ações" da linha do Dashboard principal > item ``nome`` do menu de contexto aberto.

    shortcut: o escopo é ``role=menu`` (o menu de contexto), que exclui a barra de comandos (``menubar``, cujos botões também são
    ``menuitem``, conferido no DOM real em 26/11/2026); o menu de contexto em si não foi conferido em ensaio supervisionado. A guarda abaixo garante que nenhuma outra linha está selecionada.
    """
    limpar_selecao(page)
    _abrir_mais_acoes(linha)
    item = page.get_by_role("menu").get_by_role("menuitem", name=nome).first
    item.wait_for(state="visible", timeout=15000)
    page.wait_for_timeout(500)  # o menu re-renderiza logo depois de abrir (25/11/2026: o item visível não aceitava a ação)
    item.wait_for(state="visible", timeout=15000)
    # Abrir o menu pode selecionar a linha do principal; qualquer outra linha selecionada faria a barra agir sobre ela.
    if visivel(_linhas_selecionadas(page).filter(has_not=page.get_by_text(_NOME_DASHBOARD_NA_LISTA))):
        page.keyboard.press("Escape")
        raise EtapaInstavel("Outra linha da pasta ficou selecionada com o menu aberto; refazendo.")
    return item


def pasta_dashboard_url() -> str:
    """Endereço da pasta do Dashboard no SharePoint; sem configuração a rotina recusa antes de abrir qualquer aba."""
    if not DASHBOARD_PASTA_URL:
        raise RotinaErro(
            "Pasta do Dashboard não configurada: defina SIMPRESS_DASHBOARD_PASTA_URL ou dashboard_pasta_url "
            "em config/contas_automacao.json (veja config/contas_automacao.exemplo.json)."
        )
    return DASHBOARD_PASTA_URL


def voltar_para_pasta_dashboard(page: "Page") -> None:
    """Fora da pasta DASHBOARD SEBRAE (clique em outro link): volta ao mesmo endereço e retoma; chamada dentro das etapas repetidas."""
    if esperar_visivel(_localizar_linha_do_dashboard(page), 15000):
        return
    log("Dashboard", "[AVISO] A aba saiu da pasta DASHBOARD SEBRAE; voltando ao mesmo endereço e retomando.")
    page.goto(pasta_dashboard_url(), wait_until="domcontentloaded", timeout=CARREGAMENTO_MS)
    aguardar_login(page, "Dashboard", pasta_dashboard_logada, entrar=pasta_dashboard_entrar)


def _abrir_mais_acoes(linha) -> None:
    linha.hover()  # os três pontinhos só aparecem com o mouse na linha (ou com ela selecionada)
    linha.get_by_role("button", name=_MENU_MAIS_ACOES).first.click()


def baixar_dashboard_da_pasta(page: "Page") -> Path:
    """Linha do arquivo > Mais ações (...) > Baixar. Só lê: o Dashboard no SharePoint não é alterado."""
    linha = _linha_do_dashboard(page)

    def clicar() -> None:
        log("Dashboard", "Clicando em Mais ações > Baixar...")
        _item_do_menu_da_linha(page, linha, _MENU_BAIXAR).click()

    arquivo = exportar_com_download(page, "Dashboard", clicar, _DASHBOARD_BAIXADO)
    if arquivo.suffix.lower() != ".xlsx":
        raise RotinaErro(f"O SharePoint entregou {arquivo.name}, não um .xlsx; desmarque outros itens da pasta e tente de novo.")
    log("Dashboard", f"Dashboard baixado em {arquivo}")
    return arquivo


def exportar_dashboard_sebrae(context: "BrowserContext") -> Path:
    page = None
    try:
        page = nova_aba(context, pasta_dashboard_url(), "Dashboard")
        aguardar_login(page, "Dashboard", pasta_dashboard_logada, entrar=pasta_dashboard_entrar)
        definir_pagina_ativa_para_recuperacao(page)

        def _baixar() -> Path:
            # Nada irreversível acontece aqui (só download); um RotinaErro de extensão errada
            # (ex.: arquivo incompleto por desincronização) também deve repetir, não abortar.
            try:
                voltar_para_pasta_dashboard(page)
                return baixar_dashboard_da_pasta(page)
            except Exception as erro:
                raise EtapaInstavel(str(erro)) from erro

        arquivo = etapa_resiliente(_baixar, "Baixar Dashboard da pasta")
    except Exception:
        registrar_erro(page, "Dashboard")
        raise
    page.close()
    return arquivo


def montar_multipart(nome: str, conteudo: bytes) -> tuple[bytes, str]:
    """Corpo ``multipart/form-data`` com o campo ``file`` (o que ``POST /api/sebrae/dashboard`` espera)."""
    limite = f"----simpress{os.urandom(8).hex()}"
    nome_seguro = re.sub(r'["\r\n\\]', "_", nome)
    cabecalho = (
        f'--{limite}\r\nContent-Disposition: form-data; name="file"; filename="{nome_seguro}"\r\n'
        "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n"
    )
    corpo = cabecalho.encode("utf-8") + conteudo + f"\r\n--{limite}--\r\n".encode("utf-8")
    return corpo, f"multipart/form-data; boundary={limite}"


def cabecalho_sessao_simpress() -> dict[str, str]:
    """Cookie e X-Simpress-Sessao da sessão local para chamar /api/* do servidor que iniciou esta rotina (security/sessao_local.py)."""
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    from security import sessao_local

    porta = int(os.environ.get("SIMPRESS_PORT", "8000"))
    segredo = sessao_local.ler_segredo(porta)
    return sessao_local.cabecalhos_sessao(porta, segredo) if segredo else {}


def _detalhe_do_erro_http(erro: urllib.error.HTTPError) -> str:
    """``detail`` da resposta de erro; o 422 leva só ``campo`` (``main.py``) ou ``loc`` (Pydantic cru) e ``msg``, nunca ``input`` (LGPD)."""
    try:
        detalhe = json.load(erro).get("detail")
    except Exception:
        return ""
    if isinstance(detalhe, list):
        return "; ".join(
            f"{item.get('campo') or '.'.join(str(parte) for parte in item.get('loc') or ())}: {item.get('msg') or ''}"
            for item in detalhe if isinstance(item, dict)
        )
    return str(detalhe or "")


def importar_dashboard_no_site(arquivo: Path) -> dict:
    corpo, tipo = montar_multipart(arquivo.name, arquivo.read_bytes())
    url = f"http://127.0.0.1:{int(os.environ.get('SIMPRESS_PORT', '8000'))}/api/sebrae/dashboard?automatico=true"
    pedido = urllib.request.Request(
        url, data=corpo, method="POST", headers={"Content-Type": tipo, **cabecalho_sessao_simpress()}
    )
    repetiu = False
    while True:
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(pedido, timeout=120) as resposta:
                return json.load(resposta)
        except urllib.error.HTTPError as erro:
            # 409/503 com Retry-After: o servidor recusou antes de importar (ocupado); só aí repete, uma vez
            espera = erro.headers.get("Retry-After") if erro.code in (409, 503) and erro.headers is not None else None
            if espera is not None and not repetiu:
                repetiu = True
                erro.close()
                try:
                    time.sleep(min(max(float(espera), 0.0), 5.0))
                except ValueError:
                    time.sleep(2)
                continue
            raise RotinaErro(f"O site recusou o Dashboard (HTTP {erro.code}): {_detalhe_do_erro_http(erro)}".rstrip(": ")) from erro
        except (http.client.HTTPException, ValueError) as erro:  # ValueError: JSON inválido ou bytes fora do UTF-8
            # resposta cortada ou ilegível: a importação pode ter sido aplicada, então nunca repete
            raise RotinaErro(
                f"O servidor Simpress respondeu de forma incompleta ({type(erro).__name__}); confira a importação no site antes de repetir."
            ) from erro
        except (urllib.error.URLError, OSError) as erro:
            raise RotinaErro(f"O servidor Simpress não respondeu em {url}: {erro}") from erro


def rodar_rotina_dashboard(context: "BrowserContext") -> int:
    print(f"\n=== DASHBOARD SEBRAE (início {agora_iso()}) ===", flush=True)
    arquivo = exportar_dashboard_sebrae(context)
    verificar_cancelamento()
    dados = importar_dashboard_no_site(arquivo)
    importado = dados.get("importado") or {}
    log("Dashboard", f"Dashboard importado: {importado.get('arquivo', arquivo.name)} ({importado.get('total', '?')} chamados).")
    aviso = dados.get("aviso")
    if aviso:  # avisos do site: SharePoint editado à mão (cópia guardada) e senhas de chamados que sumiram da coluna C não apagadas
        log("Dashboard", aviso)
        avisar("Dashboard Sebrae", aviso)
    verificar_cancelamento()
    codigo = rodar_rotina_sebrae(context)
    print("\n[SUCESSO] Dashboard importado e busca concluída." if codigo == 0 else "\n[FALHA] A busca de chamados novos não foi concluída.", flush=True)
    return codigo


def arquivo_final_dashboard() -> Path:
    """Arquivo que o site gravou em ``data/state`` no último "Atualizar Dashboard" (não o de Downloads, que pode ser a cópia baixada do SharePoint)."""
    arquivo = DASHBOARD_SAIDA_DIR / DASHBOARD_FINAL
    if not arquivo.is_file():
        raise RotinaErro(f'Não achei "{DASHBOARD_FINAL}" gerado pelo site. Use "Atualizar Dashboard" no site antes de enviar.')
    return arquivo


def _botao_enviar(page: "Page"):
    """Botão que abre o menu de envio: "Criar ou carregar"/"Create or upload" na tela Shared do OneDrive, "Carregar"/"Upload" na biblioteca."""
    return page.get_by_role("button", name=re.compile(r"^(?:Create or upload|Criar ou carregar|Upload|Carregar)$")).or_(
        page.get_by_role("menuitem", name=re.compile(r"^(?:Upload|Carregar)$"))).first


def pasta_dashboard_logada(page: "Page") -> bool:
    url = page.url.lower()
    return "sharepoint.com" in url and "login" not in url and visivel(_botao_enviar(page))


def pasta_dashboard_entrar(page: "Page") -> bool:
    if "microsoftonline" not in page.url.lower():
        return False
    entrar_microsoft(page, "Dashboard", EMAIL_DASHBOARD, concluido=pasta_dashboard_logada)
    return True


LIMITE_AVISO_COPIAS = 5
# Nome inteiro (ancorado) do Dashboard seguido de "Copiar", "- Cópia", "Copy" (com ou sem número), "(1)" ou só um número ("… 1",
# "…1"); outro arquivo com o mesmo prefixo ("..._teste", "(atualizado)", "(pendente …)") não conta. Ancorado porque o texto da
# linha junta nome, data e tamanho: "Dashboard Operacional_SEBRAE" + "1 minuto atrás" não pode virar cópia.
# shortcut: padrão da 2ª cópia não conferido no DOM real; conferir no ensaio da pasta de teste após o merge
_COPIA_DO_DASHBOARD = re.compile(
    r"^\s*" + re.escape(Path(DASHBOARD_FINAL).stem)
    + r"\s*(?:[-–]\s*)?(?:(?:Copiar|C[óo]pia|Copy)(?:\s*(?:\d+|\(\d+\)))?|\(\d+\)|\d+)(?:\.xlsx)?\s*$",
    re.IGNORECASE,
)


ESPERA_COPIA_NA_LISTA_S = 30
ESPERA_COPIA_CONCLUIDA_S = 300


def _quantos_dashboards_na_lista(page: "Page") -> int:
    """Linhas visíveis cujo nome contém o nome do Dashboard: o original e cópias ("... (1)", "... - Cópia")."""
    linhas = page.get_by_role("row").filter(visible=True)  # 27/11/2026: linha duplicada oculta inflava o total
    return linhas.filter(has_text=re.compile(re.escape(Path(DASHBOARD_FINAL).stem), re.IGNORECASE)).count()


def _copias_na_lista(page: "Page") -> int:
    return page.get_by_role("row").filter(visible=True).filter(has=page.get_by_text(_COPIA_DO_DASHBOARD)).count()


def duplicar_dashboard_na_pasta(page: "Page") -> None:
    """Linha do arquivo > Mais ações (...) > Duplicata. A cópia é só segurança: nunca é aberta, baixada, renomeada nem apagada."""
    linha = _linha_do_dashboard(page)
    antes = _quantos_dashboards_na_lista(page)
    copias = _copias_na_lista(page)
    log("Dashboard", f"Cópias de segurança já na pasta: {copias}.")
    if copias > LIMITE_AVISO_COPIAS:
        log("Dashboard", f"Aviso: há {copias} cópias de segurança na pasta DASHBOARD SEBRAE; apague as antigas à mão (a rotina não apaga).")
    log("Dashboard", "Criando a cópia de segurança (Mais ações > Duplicata)...")

    def _abrir_menu_duplicata():
        try:
            voltar_para_pasta_dashboard(page)
            return _item_do_menu_da_linha(page, linha, _MENU_DUPLICATA)
        except RotinaErro:
            raise
        except Exception as erro:
            raise EtapaInstavel(str(erro)) from erro

    # Só a navegação (abrir o menu) é refeita: o clique que cria a cópia nunca é repetido por conta própria.
    duplicata = etapa_resiliente(_abrir_menu_duplicata, "Abrir menu Mais ações > Duplicata")
    # Repetir criaria outra cópia na pasta: a guarda só confere o menu aberto e aborta; nunca clica de novo.
    # shortcut: não prova que o menu aberto é o da linha do Dashboard (o SharePoint não liga o menu à linha no DOM); um clique
    # no "..." de outro arquivo da mesma pasta durante a espera duplicaria esse arquivo (só cria uma cópia, nada é apagado).
    aguardar_estabilidade_pre_clique(duplicata.is_visible, "Duplicata (cópia de segurança no SharePoint)")
    duplicata.click()
    inicio = time.time()
    linha_nova = copia_concluida = copiando = False
    # Sobrepor o original enquanto o SharePoint ainda copia gera "Save Conflict" (08/11/2026): espera o aviso "Copied 1 item".
    while time.time() < inicio + ESPERA_COPIA_CONCLUIDA_S:
        verificar_cancelamento()
        # Sem .first: o ensaio de 27/11/2026 teve 2 avisos "Copying", o primeiro oculto (visivel já filtra os visíveis).
        copia_concluida = copia_concluida or visivel(page.get_by_text(_AVISO_COPIA_CONCLUIDA))
        copiando = visivel(page.get_by_text(_AVISO_COPIANDO))
        linha_nova = linha_nova or _quantos_dashboards_na_lista(page) > antes
        if linha_nova and copia_concluida:
            log("Dashboard", "Cópia de segurança criada na pasta (não será alterada).")
            return
        # Sem linha nova nem "Copying 1 item" em 30 s: o clique não iniciou cópia nenhuma.
        if not linha_nova and not copiando and not copia_concluida and time.time() >= inicio + ESPERA_COPIA_NA_LISTA_S:
            raise RotinaErro("A cópia (Duplicata) não apareceu na pasta do SharePoint; não substituí o Dashboard.")
        page.wait_for_timeout(1000)
    if copiando:
        raise RotinaErro(
            f"A cópia (Duplicata) ainda estava em andamento depois de {ESPERA_COPIA_CONCLUIDA_S} s; não substituí o Dashboard. "
            "Espere a cópia terminar e tente de novo."
        )
    if not linha_nova:
        raise RotinaErro("A cópia (Duplicata) não apareceu na pasta do SharePoint; não substituí o Dashboard.")
    # Aviso perdido entre duas leituras ou em outro idioma: segue; um conflito no envio é detectado e nada é repetido.
    log("Dashboard", f"Cópia de segurança na pasta, sem o aviso de cópia concluída em {ESPERA_COPIA_CONCLUIDA_S} s; seguindo.")


def conferir_dashboard_do_sharepoint(baixado: Path) -> "bytes | None":
    """Pré-checagem obrigatória: o arquivo do SharePoint tem de ser o que o site importou (mesmo hash ou mesmos valores em todas as colunas de dado dos chamados).

    Devolve ``None`` quando o baixado é byte a byte o importado (o arquivo gerado vai como está); senão, a cópia de referência cuja CHAMADOS
    tem os valores do baixado (a importada ou a do último envio): as outras abas do SharePoint podem ter mudado e são preservadas por
    ``montar_sobre_o_sharepoint``."""
    import hashlib

    from domains import sebrae_finalizacao, sebrae_novos
    from domains.sebrae_dashboard import DashboardInvalido
    from domains.sebrae_dashboard_gravacao import valores_dos_chamados

    caminhos = sebrae_novos.caminhos_padrao(DASHBOARD_SAIDA_DIR.parent)
    existentes = sebrae_novos.ler_existentes(caminhos.existentes)
    if existentes is None:
        raise RotinaErro("O site não tem um Dashboard importado; use a rotina dashboard antes de enviar.")
    conteudo = baixado.read_bytes()
    hash_baixado = hashlib.sha256(conteudo).hexdigest()
    if existentes["sha256"] and hash_baixado == existentes["sha256"]:
        return None
    # Segundo envio em diante: o SharePoint já tem o arquivo que o próprio site enviou, e não o importado.
    # Um envio mesclado levou edições de terceiros que o próximo arquivo gerado não tem: nunca vale como "sem mudança"; cai no merge.
    mesclado = sebrae_finalizacao.enviado_mesclado(DASHBOARD_SAIDA_DIR.parent)
    if not mesclado and hash_baixado == sebrae_finalizacao.ler_enviado(DASHBOARD_SAIDA_DIR.parent):
        return conteudo
    # O SharePoint reserializa o xlsx depois do envio (hash novo, valores iguais): compara com a cópia do último envio e, sem ela, com a importada.
    referencias = [
        ref for ref in (None if mesclado else sebrae_finalizacao.ler_copia_enviada(DASHBOARD_SAIDA_DIR.parent), sebrae_novos.ler_planilha(sebrae_novos.caminho_planilha(caminhos), existentes["sha256"]))
        if ref is not None
    ]
    if not referencias:
        # sem cópia para comparar não há motivo a informar
        raise DashboardDivergente(MSG_SHAREPOINT_MUDOU + MSG_SHAREPOINT_PROXIMO_PASSO, hash_baixado)
    try:
        valores = valores_dos_chamados(conteudo)
        valores_das_referencias = [valores_dos_chamados(ref) for ref in referencias]
    except DashboardInvalido as erro:
        raise RotinaErro(f"Não consegui conferir o Dashboard do SharePoint: {erro}") from erro
    for referencia, valores_da_referencia in zip(referencias, valores_das_referencias):
        if valores == valores_da_referencia:
            return referencia
    # explica pela cópia mais próxima do baixado (a enviada pode ser anterior à importada)
    motivo = _motivo_da_divergencia(valores, valores_das_referencias)
    raise DashboardDivergente(f"{MSG_SHAREPOINT_MUDOU} {motivo}{MSG_SHAREPOINT_PROXIMO_PASSO}", hash_baixado)


MSG_SEM_PRESERVAR = (
    "Não consegui aplicar as alterações do site sobre o Dashboard do SharePoint preservando as outras abas; nada foi substituído. "
    "Use Baixar, importar e buscar, depois Atualizar Dashboard e Enviar ao SharePoint."
)


def _preservou(gerado: bytes, resultado: bytes, baixado: bytes, removidas: "dict[str, list[str]]") -> bool:
    """Confere, célula a célula e por UTIC, se o ``resultado`` tem as alterações do ``gerado`` sem perder nada do ``baixado``.

    Célula preenchida no gerado: igual no resultado. Vazia: o valor do baixado (ou E vazia, se for uma OS removida pelo usuário).
    Linha do baixado cujo UTIC não está no gerado (ex.: chamado novo do envio anterior): idêntica. UTIC repetido ou ausente:
    comparação antiga, linha inteira."""
    from collections import Counter

    from domains.sebrae_chamados import extrair_numeros
    from domains.sebrae_dashboard_gravacao import COLUNAS_DE_DADO, valores_dos_chamados
    from domains.sebrae_vinculos import _os_chave

    c, e = COLUNAS_DE_DADO.index("C"), COLUNAS_DE_DADO.index("E")

    def separar(conteudo: bytes) -> "tuple[dict, Counter]":
        linhas = list(valores_dos_chamados(conteudo).values())
        utics = [achados[0] if len(achados := extrair_numeros(linha[c])) == 1 else "" for linha in linhas]
        contagem = Counter(utics)
        unicas = {u: linha for u, linha in zip(utics, linhas) if u and contagem[u] == 1}
        return unicas, Counter(linha for u, linha in zip(utics, linhas) if u not in unicas)

    (g, g_resto), (r, r_resto), (s, _) = separar(gerado), separar(resultado), separar(baixado)
    if g_resto != r_resto or set(r) != set(g) | set(s):
        return False
    for utic, linha in r.items():
        no_site, no_sharepoint = g.get(utic), s.get(utic, ("",) * len(linha))
        if no_site is None:
            if linha != no_sharepoint:
                return False
            continue
        for i, (valor, site, sp) in enumerate(zip(linha, no_site, no_sharepoint)):
            if site != "" and valor != site:
                return False
            removida = i == e and valor == "" and _os_chave(sp) in {_os_chave(os_) for os_ in removidas.get(utic, ())}
            if site == "" and valor != sp and not removida:
                return False
    return True


def montar_sobre_o_sharepoint(baixado: Path, gerado: bytes, referencia: bytes) -> bytes:
    """O arquivo a enviar parte do Dashboard baixado agora: só as células da CHAMADOS que o site mudou em relação a ``referencia``.

    A CHAMADOS do SharePoint tem os valores de ``referencia`` (``conferir_dashboard_do_sharepoint``), mas as outras abas (ex.: Laudos
    editada à mão) podem ter mudado: ``reaplicar`` regrava só a aba CHAMADOS e copia as demais partes do zip byte a byte. A
    ``referencia`` pode ser a cópia do último envio, com chamados e E que o ``gerado`` (montado da importação) não tem: o resultado
    é conferido por célula (``_preservou``) e a E só se apaga com Remover registrado; senão para sem enviar.
    """
    from domains import sebrae_finalizacao, sebrae_os_recusadas
    from domains.sebrae_dashboard import DashboardInvalido
    from domains.sebrae_dashboard_gravacao import reaplicar

    state_dir = DASHBOARD_SAIDA_DIR.parent
    try:
        removidas = sebrae_os_recusadas.removidas(state_dir)
    except sebrae_os_recusadas.DomainBusyError as erro:
        removidas = {}  # registro ilegível ou ocupado: nenhuma E de chamado com UTIC é apagada (o Remover não chega ao SharePoint)
        log("Dashboard", f"Registro de OS removidas indisponível ({type(erro).__name__}); nenhuma OS removida será apagada da coluna E neste envio.")
    sharepoint = baixado.read_bytes()
    try:
        resultado = reaplicar(referencia, gerado, sharepoint, escolhas=sebrae_finalizacao.escolhas_dos_conflitos(state_dir), removidas=removidas)
        certo = resultado.conteudo is not None and not resultado.conflitos and _preservou(gerado, resultado.conteudo, sharepoint, removidas)
    except DashboardInvalido as erro:
        raise RotinaErro(f"{MSG_SEM_PRESERVAR} ({erro})") from erro
    if not certo or resultado.conteudo is None:
        raise RotinaErro(MSG_SEM_PRESERVAR)
    return resultado.conteudo


def mesclar_dashboard_com_sharepoint(baixado: Path, gerado: bytes, base_origem: "str | None", divergencia: DashboardDivergente) -> "bytes | None":
    """Mudança real no SharePoint: reaplica só as células que o site alterou sobre o Dashboard baixado (3-way por célula).

    Devolve os bytes a enviar, ou ``None`` quando o merge não é permitido (o ``gerado`` não veio da importação atual ou não há cópia
    dela): a rotina então para como antes, com ``MSG_SHAREPOINT_MUDOU``. Conflitos vão para ``sebrae_dashboard_conflitos.json`` e levantam
    ``DashboardEmConflito``; a mensagem leva só a contagem e as letras das colunas.
    """
    import hashlib

    from domains import sebrae_finalizacao, sebrae_novos
    from domains.sebrae_dashboard import DashboardInvalido
    from domains.sebrae_dashboard_gravacao import reaplicar

    state_dir = DASHBOARD_SAIDA_DIR.parent
    caminhos = sebrae_novos.caminhos_padrao(state_dir)
    existentes = sebrae_novos.ler_existentes(caminhos.existentes)
    if existentes is None or not existentes["sha256"] or base_origem != existentes["sha256"]:
        return None
    base = sebrae_novos.ler_planilha(sebrae_novos.caminho_planilha(caminhos), existentes["sha256"])
    if base is None:
        return None
    sharepoint = baixado.read_bytes()
    try:
        resultado = reaplicar(
            base, gerado, sharepoint, enviado=sebrae_finalizacao.enviado_da_importacao(state_dir),
            escolhas=sebrae_finalizacao.escolhas_dos_conflitos(state_dir),
        )
    except DashboardInvalido as erro:
        raise RotinaErro(f"{divergencia} Não consegui mesclar as alterações do site: {erro}") from erro
    if resultado.conflitos:
        try:
            sebrae_finalizacao.gravar_conflitos(
                state_dir, base_sha256=existentes["sha256"], sharepoint_sha256=hashlib.sha256(sharepoint).hexdigest(),
                gerado_sha256=hashlib.sha256(gerado).hexdigest(), conflitos=resultado.conflitos,
            )
        except (OSError, RuntimeError) as erro:  # RuntimeError: FileBusyError da trava de arquivo
            raise RotinaErro("O SharePoint e o site alteraram as mesmas células, mas não consegui guardar os conflitos; nada foi enviado.") from erro
        colunas = ", ".join(sorted({letra for conflito in resultado.conflitos for letra in str(conflito["coluna"]).split(",")}))  # linha_apagada: "D,R"
        raise DashboardEmConflito(
            f"Conflito de edição: {len(resultado.conflitos)} célula(s) do Dashboard foram alteradas no SharePoint e no site (colunas {colunas}). "
            "Nada foi enviado nem guardado como cópia pendente; escolha na tela qual valor manter e envie de novo."
        )
    if resultado.conteudo is None:
        raise RotinaErro(f"{divergencia} Não consegui mesclar as alterações do site.")
    return resultado.conteudo


def _motivo_da_divergencia(baixado: dict, referencias: list) -> str:
    """Por que o baixado difere da referência mais próxima (linha -> valores); só números de linha, nunca o conteúdo dos chamados."""
    from collections import Counter

    if any(Counter(baixado.values()) == Counter(referencia.values()) for referencia in referencias):
        return "Só a ordem das linhas mudou (filtro/ordenação no Excel)."

    def sem_par(linhas: dict, outras: dict) -> list:
        # linhas sem igual no outro lado, por conteúdo e sem depender da posição (uma ordenação mudaria todas)
        restante = Counter(outras.values())
        sobras = []
        for numero in sorted(linhas):
            if restante[linhas[numero]] > 0:
                restante[linhas[numero]] -= 1
            else:
                sobras.append(numero)
        return sobras

    linhas = min(((sem_par(baixado, ref) or sem_par(ref, baixado)) for ref in referencias), key=len)
    resto = len(linhas) - LINHAS_NA_MENSAGEM
    lista = ", ".join(str(numero) for numero in linhas[:LINHAS_NA_MENSAGEM])
    return f"Linhas diferentes da importação: {lista}{f' (+{resto})' if resto > 0 else ''}."


def guardar_backup_do_dashboard(baixado: Path) -> Path:
    """Copia o Dashboard recém-baixado do SharePoint para ``sebrae_backups`` e mantém só os ``DASHBOARD_BACKUPS_MAX`` mais recentes."""
    from core.integrity import atomic_copy_file

    stem = Path(DASHBOARD_FINAL).stem
    destino = DASHBOARD_BACKUPS_DIR / f"{stem}_{datetime.now():%Y%m%d_%H%M%S}.xlsx"
    DASHBOARD_BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
    atomic_copy_file(baixado, destino)
    for antigo in sorted(DASHBOARD_BACKUPS_DIR.glob(f"{stem}_*.xlsx"), key=lambda p: p.name)[:-DASHBOARD_BACKUPS_MAX]:
        try:
            antigo.unlink()
        except OSError:
            log("Dashboard", f"Não consegui apagar o backup antigo {antigo.name}.")
    log("Dashboard", f"Backup do Dashboard do SharePoint salvo em {destino}")
    return destino


MSG_CONFLITO_SHAREPOINT = (
    "O SharePoint recusou a substituição por conflito de gravação (Save Conflict): outra alteração no Dashboard ao mesmo tempo, "
    "como a cópia de segurança ainda em andamento ou o arquivo aberto no Excel Online. Feche o Dashboard no Excel Online, "
    "confira a pasta DASHBOARD SEBRAE e registre a conferência na tela antes de enviar de novo."
)


def enviar_arquivo_para_pasta(
    page: "Page", arquivo: Path, *, espera: "EsperaDashboard | None" = None, ao_retomar: "Callable[[], None] | None" = None,
    marcar_incerto: "Callable[[], None] | None" = None,
) -> None:
    """Carregar > Carregamento de arquivos (na tela Shared: Criar ou carregar > Carregamento de arquivos) na pasta aberta, sobrepondo o original com "Replace".

    Se o SharePoint oferecer só "Keep both", recusa: criaria um segundo arquivo em vez de atualizar o Dashboard.

    Com ``espera`` (envio do Dashboard): Dashboard aberto antes de escolher o arquivo, ou aviso de bloqueio antes do Replace (o upload
    falhou e nada subiu), espera (``aguardar_dashboard_livre``), roda ``ao_retomar`` (confere que o SharePoint não mudou) e escolhe o
    arquivo de novo. Sem ``espera`` (cópia pendente, outro nome), o aviso de bloqueio para o envio (``EnvioNaoIniciado``).

    ``marcar_incerto`` roda uma vez, só quando algo pode ter subido: logo antes do clique em Replace, no aviso de concluído ou de conflito
    sem Replace, ou em qualquer falha depois de escolher o arquivo que não prove que nada subiu (aviso de bloqueio, só "Keep both").
    Cancelar antes disso não marca.
    """
    log("Dashboard", f"Enviando {arquivo.name} ({arquivo.stat().st_size:,} bytes)...".replace(",", "."))
    definir_pagina_ativa_para_recuperacao(page)
    marcado = False

    def _incerto() -> None:
        nonlocal marcado
        if not marcado:
            marcado = True
            if marcar_incerto is not None:
                marcar_incerto()

    def _abrir_menu_e_escolher_arquivo() -> None:
        try:
            voltar_para_pasta_dashboard(page)  # outro link antes do upload: volta à pasta e só então abre o Carregar
            limpar_selecao(page)
            _botao_enviar(page).click()
            arquivos = page.get_by_role("menuitem", name=re.compile(r"^(?:Files?(?: upload)?|Carregamento de arquivos)$")).first
            arquivos.wait_for(state="visible", timeout=15000)
            with page.expect_file_chooser(timeout=15000) as escolha:
                arquivos.click()
            escolha.value.set_files(str(arquivo))
        except RotinaErro:
            raise
        except Exception as erro:
            raise EtapaInstavel(str(erro)) from erro

    retomar = False
    while True:  # cada volta depois do aviso de bloqueio passa por EsperaDashboard.esperar: o prazo total limita
        # Dashboard aberto antes de escolher o arquivo; depois de qualquer espera aqui (já depois do download conferido), confere de novo.
        if espera is not None and aguardar_dashboard_livre(page, espera):
            retomar = True
        if retomar and ao_retomar is not None:
            ao_retomar()
        retomar = False
        # Uma nova escolha só acontece com a prova de que a anterior não subiu nada (aviso de bloqueio antes do Replace).
        etapa_resiliente(_abrir_menu_e_escolher_arquivo, "Abrir menu de upload e escolher arquivo")
        try:
            bloqueado = _acompanhar_envio(page, espera, _incerto)
        except EnvioNaoIniciado:
            raise
        except Exception:
            _incerto()
            raise
        if not bloqueado:
            return
        assert espera is not None  # sem espera, o aviso de bloqueio já levantou EnvioNaoIniciado
        espera.avisar_aberto()
        _voltar_a_pasta_depois_do_bloqueio(page, espera)  # goto logo (o "Retry" do aviso some) e só depois espera
        retomar = True


def _fechar_dialogo_de_nome(page: "Page") -> str:
    """Escape no diálogo Replace/Keep both: "fechado" (estava visível e sumiu com o Escape), "ausente" (já não estava visível antes
    do Escape) ou "aberto" (continua visível, ou sem como conferir)."""
    try:
        botoes = page.get_by_role("button", name=_BOTAO_SUBSTITUIR).or_(page.get_by_role("button", name=_BOTAO_MANTER_AMBOS))
        if botoes.filter(visible=True).count() == 0:
            return "ausente"
        page.keyboard.press("Escape")
        page.wait_for_timeout(500)
        return "fechado" if botoes.filter(visible=True).count() == 0 else "aberto"
    except Exception:
        return "aberto"


def _sair_para_a_pasta(page: "Page") -> bool:
    """goto na pasta com prazo curto: descarta o upload pendente e qualquer diálogo Replace que ainda fosse aparecer. ``False`` se falhou."""
    try:
        page.goto(pasta_dashboard_url(), wait_until="domcontentloaded", timeout=GOTO_CANCELAMENTO_MS)
        return True
    except Exception:
        return False


def _cancelar_sem_replace_armado(page: "Page", incerto: Callable[[], None], *, dialogo_visto: bool) -> None:
    """Cancelado depois de escolher o arquivo e antes do Replace: nada pode ficar armado na aba que fica para trás.

    Diálogo que fechou com o Escape, ou que nunca apareceu: goto na pasta; sem conseguir navegar, incerto. Diálogo que continuou na
    tela, ou que sumiu sozinho depois de visto (um clique de outra pessoa em Replace?): incerto e goto de melhor esforço.
    """
    situacao = _fechar_dialogo_de_nome(page)
    if situacao == "aberto" or (situacao == "ausente" and dialogo_visto):
        incerto()
        _sair_para_a_pasta(page)
    elif not _sair_para_a_pasta(page):
        incerto()


def _acompanhar_envio(page: "Page", espera: "EsperaDashboard | None", incerto: Callable[[], None]) -> bool:
    """Acompanha o upload depois de escolher o arquivo; ``True``: o aviso de bloqueio apareceu antes do Replace (nada subiu).

    Cancelado antes do Replace: ``_cancelar_sem_replace_armado`` e relança."""
    estado = {"dialogo_visto": False, "replace": False}
    try:
        return _acompanhar_upload(page, espera, incerto, estado)
    except RotinaCancelada:
        if not estado["replace"]:
            _cancelar_sem_replace_armado(page, incerto, dialogo_visto=estado["dialogo_visto"])
        raise


def _acompanhar_upload(page: "Page", espera: "EsperaDashboard | None", incerto: Callable[[], None], estado: "dict[str, bool]") -> bool:
    log("Dashboard", "Arquivo escolhido; esperando o diálogo Replace/Keep both, o andamento ou o aviso de envio concluído.")
    # Só os visíveis: 27/11/2026, elementos duplicados ocultos no DOM enganavam o .first e a contagem.
    substituir = page.get_by_role("button", name=_BOTAO_SUBSTITUIR).filter(visible=True)
    manter = page.get_by_role("button", name=_BOTAO_MANTER_AMBOS).filter(visible=True)
    inicio = time.time()
    substituiu = andamento_visto = False
    while (agora := time.time()) < inicio + ESPERA_ENVIO_CONCLUIDO_S:
        verificar_cancelamento()
        # Antes do aviso de concluído; nunca clica em "Retry"/"Tentar de novo" do aviso.
        if visivel(page.get_by_text(_AVISO_CONFLITO)):
            incerto()
            raise RotinaErro(MSG_CONFLITO_SHAREPOINT)
        # Só o aviso confirma: o texto da linha muda sozinho (data relativa) mesmo se o envio falhar.
        if visivel(page.get_by_text(_AVISO_ENVIO_CONCLUIDO)):
            incerto()
            if espera is not None:
                espera.liberado()
            log("Dashboard", "Aviso de envio concluído visto.")
            return False
        if _aviso_de_bloqueio_visivel(page):
            if substituiu:  # depois do Replace nada pausa nem repete: a rotina confere baixando de novo
                raise EnvioNaoConfirmado(MSG_BLOQUEIO_DEPOIS_DO_REPLACE, andamento=visivel(page.get_by_text(_AVISO_ENVIANDO)))
            if espera is None:
                raise EnvioNaoIniciado(MSG_COPIA_BLOQUEADA)
            log("Dashboard", "O SharePoint recusou o envio com o aviso de arquivo bloqueado; nada subiu. Não cliquei em Retry.")
            return True
        # O diálogo de nome repetido pode aparecer a qualquer momento da espera; Replace no máximo uma vez.
        if not substituiu and visivel(substituir.or_(manter)):
            estado["dialogo_visto"] = True
            if not visivel(substituir):
                try:
                    page.keyboard.press("Escape")
                except Exception:
                    pass
                raise EnvioNaoIniciado('O SharePoint ofereceu só "Keep both" (manter os dois); não enviei para não criar um segundo arquivo.')
            if espera is not None:
                espera.liberado()
            log("Dashboard", "Diálogo de nome repetido visto; clicando em Replace uma única vez.")
            try:
                aguardar_estabilidade_pre_clique(lambda: visivel(substituir), "Substituir o Dashboard no SharePoint")
            except RotinaErro as erro:  # o Replace não foi clicado por esta rotina
                situacao = _fechar_dialogo_de_nome(page)
                if situacao == "fechado":  # estava na tela e o Escape fechou: nada foi substituído
                    raise EnvioNaoIniciado(str(erro)) from erro
                incerto()
                if situacao == "aberto":
                    _sair_para_a_pasta(page)  # melhor esforço: não deixa o Replace armado na aba
                    raise RotinaErro(f"{erro} O diálogo Replace/Keep both continuou na tela; confira a pasta antes de enviar de novo.") from erro
                raise RotinaErro(
                    f"{erro} O diálogo Replace/Keep both sumiu antes do meu clique; o Dashboard pode ter sido substituído. "
                    "Confira a pasta antes de enviar de novo."
                ) from erro
            incerto()  # depois da guarda, logo antes do clique: guarda estourada com o diálogo fechado não deixa o registro incerto
            estado["replace"] = True
            substituir.first.click()
            substituiu = True
            inicio = time.time()  # o prazo de conclusão conta a partir do Replace
            log("Dashboard", "Replace clicado.")
        # 27/11/2026: o andamento aparece antes do diálogo Replace; sozinho, não marca o envio como incerto.
        if not andamento_visto and visivel(page.get_by_text(_AVISO_ENVIANDO)):
            andamento_visto = True
            log("Dashboard", "Andamento do envio visto.")
        if not substituiu and not andamento_visto and agora >= inicio + ESPERA_INICIO_ENVIO_S:
            raise EnvioNaoConfirmado(
                f"O upload não começou: em {ESPERA_INICIO_ENVIO_S} s não vi o diálogo Replace/Keep both nem o andamento do envio; "
                "não escolhi o arquivo de novo.", andamento=False,
            )
        page.wait_for_timeout(1000)
    raise EnvioNaoConfirmado(
        f"Não vi o aviso de envio concluído em {ESPERA_ENVIO_CONCLUIDO_S} s; o Dashboard pode ter sido enviado. Confira a pasta antes de repetir.",
        andamento=visivel(page.get_by_text(_AVISO_ENVIANDO)),
    )


MSG_NAO_RECEBIDO = (
    "O SharePoint não recebeu o Dashboard: baixei o arquivo de novo, duas vezes, e ele ainda tem os valores de antes do envio. "
    "Nada foi substituído; pode usar Enviar ao SharePoint de novo."
)


def conferir_recebimento(page: "Page", enviado: bytes, antes: bytes) -> "bool | None":
    """Sem o aviso de concluído e sem andamento: baixa o Dashboard principal de novo (só leitura) e compara os valores da CHAMADOS.

    ``True``: tem os valores enviados. ``False``: nos dois downloads (com ``ESPERA_NOVA_VERSAO_S`` entre eles) ainda tem os valores de
    ``antes`` (o download antes do envio). ``None`` (incerto): enviado e ``antes`` têm os mesmos valores (a comparação não distingue),
    o SharePoint tem outros valores, ou o download falhou. Nunca clica em Replace nem escolhe o arquivo de novo.
    """
    from domains.sebrae_dashboard import DashboardInvalido
    from domains.sebrae_dashboard_gravacao import valores_dos_chamados

    try:
        valores_enviados, valores_antes = valores_dos_chamados(enviado), valores_dos_chamados(antes)
    except DashboardInvalido:
        return None
    if valores_enviados == valores_antes:
        log("Dashboard", "O arquivo enviado tem na CHAMADOS os mesmos valores de antes do envio; baixar de novo não distingue.")
        return None
    for tentativa in (1, 2):
        verificar_cancelamento()
        try:
            voltar_para_pasta_dashboard(page)
            agora = valores_dos_chamados(baixar_dashboard_da_pasta(page).read_bytes())
        except Exception as erro:  # qualquer falha aqui deixa o envio incerto, como antes
            log("Dashboard", f"Não consegui baixar o Dashboard para conferir o envio ({type(erro).__name__}).")
            return None
        if agora == valores_enviados:
            return True
        if agora != valores_antes:
            log("Dashboard", "O Dashboard baixado não tem nem os valores enviados nem os de antes do envio.")
            return None
        if tentativa == 1:
            log("Dashboard", f"O Dashboard baixado ainda tem os valores de antes do envio; esperando {ESPERA_NOVA_VERSAO_S} s e baixando de novo.")
            page.wait_for_timeout(ESPERA_NOVA_VERSAO_S * 1000)
    return False


def _registrar_erro_do_envio(page: "Page | None", *, no_envio: bool) -> None:
    """Captura do erro só antes do envio: depois de começar a escolher o arquivo, o aviso do SharePoint (com o e-mail de quem abriu
    o Dashboard) pode estar na tela numa variante que o padrão não reconhece. Falha fechada (LGPD)."""
    if no_envio:
        log("Dashboard", "Captura da tela pulada: pode haver dado pessoal na tela (aviso do SharePoint).")
        return
    registrar_erro(page, "Dashboard")


def enviar_copia_pendente(context: "BrowserContext", arquivo: Path) -> None:
    """Sobe ``arquivo`` à pasta com o nome que ele já tem, sem duplicar, baixar nem conferir: nunca substitui o Dashboard original (o nome é outro).

    Sem espera pelo Dashboard aberto: o nome é outro, e o fechar chama isto logo depois de um envio que falhou justamente por isso.
    Aviso de bloqueio aqui: ``EnvioNaoIniciado`` (nada subiu)."""
    if arquivo.name.lower() == DASHBOARD_FINAL.lower():
        raise RotinaErro("A cópia pendente não pode ter o nome do Dashboard: substituiria o original sem conferência.")
    page = None
    no_envio = False
    try:
        page = nova_aba(context, pasta_dashboard_url(), "Dashboard")
        aguardar_login(page, "Dashboard", pasta_dashboard_logada, entrar=pasta_dashboard_entrar)
        no_envio = True
        enviar_arquivo_para_pasta(page, arquivo)
    except Exception:
        _registrar_erro_do_envio(page, no_envio=no_envio)
        raise
    page.close()


def rodar_rotina_enviar(context: "BrowserContext", arquivo: "Path | None" = None, *, envio_id: "str | None" = None) -> int:
    from core.integrity import lock_paths
    # Import/update use this same cross-process guard: the bytes cannot change during upload.
    with lock_paths([DASHBOARD_SAIDA_DIR.parent / "sebrae_dashboard_base.guard"]):
        return _rodar_rotina_enviar_protegida(context, arquivo, envio_id=envio_id)


def _rodar_rotina_enviar_protegida(context: "BrowserContext", arquivo: "Path | None" = None, *, envio_id: "str | None" = None) -> int:
    """``arquivo`` só é passado para reenviar uma cópia pendente (com o nome do Dashboard); sem ele vai o arquivo gravado pelo site."""
    import hashlib

    from domains import sebrae_finalizacao

    print(f"\n=== ENVIAR DASHBOARD ATUALIZADO (início {agora_iso()}) ===", flush=True)
    state_dir = DASHBOARD_SAIDA_DIR.parent
    pasta_dashboard_url()  # recusa antes de qualquer gravação de estado se a pasta não estiver configurada
    if envio_id is None:
        sebrae_finalizacao.exigir_envio_livre(state_dir)
    arquivo = arquivo if arquivo is not None else arquivo_final_dashboard()
    page = None
    espera = EsperaDashboard()  # um prazo só para todas as esperas desta execução
    no_envio = False
    try:
        page = nova_aba(context, pasta_dashboard_url(), "Dashboard")
        aguardar_login(page, "Dashboard", pasta_dashboard_logada, entrar=pasta_dashboard_entrar)
        definir_pagina_ativa_para_recuperacao(page)
        # Antes da Duplicata (nada baixado ainda: o download conferido vem depois, sem retomada aqui). Aqui só a aba conta (aba nova).
        if aguardar_dashboard_livre(page, espera):
            espera.liberado()

        # Sem retry aqui: duplicar_dashboard_na_pasta já refaz só a navegação internamente
        # (etapa_resiliente em _abrir_menu_duplicata); envolver a função inteira repetiria
        # o clique que cria a cópia se a espera pós-clique falhar por interferência do mouse.
        duplicar_dashboard_na_pasta(page)
        verificar_cancelamento()

        divergencia_anterior: list = []  # sha256 do download que já reprovou na conferência
        montado: list = []  # [bytes] do Dashboard do SharePoint com as células do site reaplicadas; vazio: vai o arquivo gerado
        terceiro: list = []  # [True]: um terceiro mudou a CHAMADOS do SharePoint (merge); só montado sobre ele: vazio

        def _baixar_e_conferir() -> Path:
            # Baixar e conferir formam uma única etapa: nada irreversível acontece aqui (só leitura),
            # então um download corrompido/desincronizado pela interferência do mouse (inclusive o
            # incidente real: a conferência reprovou um arquivo bom) refaz as duas do zero em vez de
            # abortar. Se o novo download reprova com o MESMO conteúdo (sha256) do anterior, a mudança
            # no SharePoint é real: repetir não muda nada e a rotina para na 2ª tentativa, com a
            # mensagem original (MSG_SHAREPOINT_MUDOU no início) e o motivo. Mudança real: antes de parar, tenta reaplicar só as
            # células do site sobre o arquivo do SharePoint; conflito ou erro levantado aqui sai direto, sem nova tentativa.
            baixado = None
            montado.clear()  # nunca vale o merge de um download anterior
            terceiro.clear()
            try:
                voltar_para_pasta_dashboard(page)
                baixado = baixar_dashboard_da_pasta(page)
                referencia = conferir_dashboard_do_sharepoint(baixado)
            except DashboardDivergente as erro:
                if divergencia_anterior == [erro.sha256]:
                    gerado = arquivo.read_bytes()
                    conteudo_mesclado = mesclar_dashboard_com_sharepoint(
                        cast(Path, baixado), gerado, sebrae_finalizacao.base_do_conteudo(state_dir, gerado), erro,
                    )
                    if conteudo_mesclado is None:
                        raise RotinaErro(str(erro)) from erro
                    montado[:], terceiro[:] = [conteudo_mesclado], [True]
                    log("Dashboard", "O SharePoint mudou; as células alteradas pelo site foram reaplicadas sobre ele.")
                    return cast(Path, baixado)
                divergencia_anterior[:] = [erro.sha256]
                raise EtapaInstavel(str(erro)) from erro
            except Exception as erro:
                raise EtapaInstavel(str(erro)) from erro
            if referencia is not None:  # o SharePoint não é byte a byte o importado: as outras abas dele são preservadas (25/11/2026)
                montado[:] = [montar_sobre_o_sharepoint(baixado, arquivo.read_bytes(), referencia)]  # erro aqui é terminal
                log("Dashboard", "As alterações do site foram aplicadas sobre o Dashboard baixado agora; as outras abas ficam como estão no SharePoint.")
            return baixado

        baixado = etapa_resiliente(_baixar_e_conferir, "Baixar e conferir Dashboard da pasta")
        guardar_backup_do_dashboard(baixado)
        verificar_cancelamento()
        conteudo = arquivo.read_bytes()
        base_origem = sebrae_finalizacao.base_do_conteudo(state_dir, conteudo)  # importação em que o arquivo foi montado (None: desconhecida)
        if envio_id is None:
            envio_id = sebrae_finalizacao.preparar_envio(state_dir, conteudo)
        if montado:  # a cópia privada e o registro passam a ser os do arquivo que vai de fato ao SharePoint
            sebrae_finalizacao.substituir_conteudo_envio(state_dir, envio_id, montado[0], mesclado=bool(terceiro))
            conteudo = montado[0]
        registro = sebrae_finalizacao.ler_envio(state_dir)
        if registro is None or registro["id"] != envio_id or registro["sha256"] != hashlib.sha256(conteudo).hexdigest():
            raise RotinaErro("O arquivo mudou antes do envio; nenhuma substituição foi iniciada.")
        snapshot = sebrae_finalizacao.snapshot_envio(state_dir, envio_id)
        envio = envio_id
        incerto: list = []

        def _marcar_incerto() -> None:
            # "incerto" só a partir do que pode ter subido (enviar_arquivo_para_pasta decide quando); antes disso a falha é "falhou".
            if not incerto:
                sebrae_finalizacao.marcar_envio_incerto(state_dir, envio)
                incerto.append(True)

        def _retomar() -> None:
            # Depois de esperar o Dashboard ser fechado: o SharePoint tem de ter os valores do download conferido, em todas as abas que o
            # envio sobrescreve. Só fechar o Excel Online grava versão nova, com outros bytes (ensaio de 27/11/2026). Só leitura; nunca
            # refaz a conferência nem o merge (as outras abas do montado vêm do download anterior). Mudou um valor: para sem enviar.
            from domains.sebrae_dashboard import DashboardInvalido
            from domains.sebrae_dashboard_gravacao import mesmos_valores, valores_das_abas

            def _baixar_de_novo() -> bytes:
                verificar_cancelamento()
                try:
                    voltar_para_pasta_dashboard(page)
                    verificar_cancelamento()
                    novo = baixar_dashboard_da_pasta(page)
                    if novo.resolve() == baixado.resolve():  # nunca compara o download conferido com ele mesmo
                        raise RotinaErro("o download novo devolveu o arquivo do download anterior")
                    return novo.read_bytes()
                except Exception as erro:
                    raise EtapaInstavel(str(erro)) from erro

            atual = etapa_resiliente(_baixar_de_novo, "Baixar o Dashboard de novo depois da espera")
            conferido = baixado.read_bytes()
            if hashlib.sha256(atual).hexdigest() == hashlib.sha256(conferido).hexdigest():
                log("Dashboard", "O Dashboard no SharePoint continua igual ao conferido; seguindo com o envio.")
                return
            try:
                iguais = mesmos_valores(atual, conferido) and valores_das_abas(atual) == valores_das_abas(conferido)
            except DashboardInvalido:
                iguais = False  # ilegível: na dúvida, para
            if not iguais:
                raise RotinaErro(MSG_SHAREPOINT_MUDOU + MSG_SHAREPOINT_PROXIMO_PASSO)
            log("Dashboard", "O SharePoint gravou uma versão nova do Dashboard ao fechá-lo, com os mesmos valores do conferido; seguindo com o envio.")

        no_envio = True
        try:
            enviar_arquivo_para_pasta(page, snapshot, espera=espera, ao_retomar=_retomar, marcar_incerto=_marcar_incerto)
            _marcar_incerto()  # voltou sem erro: o aviso de concluído foi visto
        except EnvioNaoConfirmado as erro:
            _marcar_incerto()  # a conferência abaixo (registrar_envio_nao_recebido) exige "incerto"
            if erro.andamento:  # navegar (goto) para baixar cancelaria o upload em andamento
                log("Dashboard", "O SharePoint ainda mostra o envio em andamento; não navego para não cancelá-lo. O resultado fica incerto.")
                raise
            recebido = conferir_recebimento(page, conteudo, baixado.read_bytes())
            if recebido is None:
                raise
            if not recebido:
                sebrae_finalizacao.registrar_envio_nao_recebido(state_dir, envio_id)
                raise RotinaErro(f"{MSG_NAO_RECEBIDO} ({erro})") from erro
            log("Dashboard", "Sem o aviso, mas o Dashboard baixado de novo tem os valores enviados: envio confirmado pela conferência.")
        if snapshot.read_bytes() != conteudo:
            raise RotinaErro("O arquivo local mudou durante o envio. O resultado é incerto; confira o SharePoint manualmente.")
        sebrae_finalizacao.confirmar_envio(state_dir, envio_id)
        # A cópia local com o FINALIZADO acabou de subir: o aviso "falta Enviar ao SharePoint" da fechar sai do resultado.
        # Falha aqui não desfaz o envio; o aviso só fica até a próxima rotina.
        try:
            resultado_fechar = sebrae_finalizacao.ler_resultado(state_dir)
            if isinstance(resultado_fechar, dict) and resultado_fechar.pop("copia_local_sem_envio", None) is not None:
                sebrae_finalizacao.gravar_resultado(state_dir, resultado_fechar)
        except (OSError, RuntimeError, sebrae_finalizacao.DomainBusyError) as erro:
            log("Dashboard", f"Envio confirmado; não consegui tirar o aviso de cópia local sem envio ({type(erro).__name__}).")
        # Guarda o hash do que subiu: o próximo envio reconhece esse arquivo no SharePoint como "sem mudança de terceiros".
        # Falha aqui não desfaz o envio: o SharePoint já aceitou; o próximo envio só cai na comparação de valores.
        try:
            enviado = snapshot.read_bytes()
            sebrae_finalizacao.gravar_enviado(
                DASHBOARD_SAIDA_DIR.parent, hashlib.sha256(enviado).hexdigest(), enviado, base_sha256=base_origem, mesclado=bool(terceiro),
            )
        except (OSError, RuntimeError) as erro:  # RuntimeError: FileBusyError da trava de arquivo
            log("Dashboard", f"Não consegui guardar o hash do arquivo enviado ({erro}); o próximo envio usará só a comparação de valores.")
        try:
            sebrae_finalizacao.concluir_conflitos(state_dir)  # o envio terminou: a lista some, as escolhas valem até a próxima importação
        except (OSError, RuntimeError) as erro:
            log("Dashboard", f"Não consegui apagar o arquivo de conflitos ({type(erro).__name__}); ele some na próxima importação.")
        try:
            if not sebrae_finalizacao.descartar_pendentes(state_dir, envio_id=envio_id):
                log("Dashboard", "Envio confirmado; cópias locais preservadas exigem conferência manual. Não reenvie automaticamente.")
        except (OSError, RuntimeError, sebrae_finalizacao.DomainBusyError) as erro:
            log("Dashboard", f"Envio confirmado; a limpeza ficou pendente ({type(erro).__name__}). Confira as cópias locais manualmente.")
        page.close()
        print(f"\n[SUCESSO] {arquivo.name} sobreposto na pasta DASHBOARD SEBRAE (cópia de segurança e backup local feitos).", flush=True)
        return 0
    except Exception:
        if envio_id is not None:
            estado_envio = sebrae_finalizacao.envio_do_id(state_dir, envio_id)
            if estado_envio["status"] in ("confirmado", "concluido"):
                try:
                    log("Dashboard", "Envio confirmado; uma etapa local posterior falhou. O estado da limpeza foi preservado.")
                except Exception:
                    pass  # A logging/close error cannot undo a matching durable confirmation.
                return 0
            sebrae_finalizacao.cancelar_envio_preparado(state_dir, envio_id)
        _registrar_erro_do_envio(page, no_envio=no_envio)
        raise
    except RotinaCancelada:
        # BaseException: fora do except acima. Cancelado antes do que pode ter subido, o registro ainda "preparado" vira "falhou".
        if envio_id is not None:
            sebrae_finalizacao.cancelar_envio_preparado(state_dir, envio_id)
        raise
    finally:
        espera.encerrar()  # nenhuma saída deixa o painel preso em "AÇÃO NECESSÁRIA: feche o Dashboard"


def abrir_para_login(context: "BrowserContext") -> int:
    """Abre Endpoint, UX e Oracle e adianta tudo o que não é senha nem MFA; depois espera o usuário nas abas pendentes.

    O login da UX e o do Oracle são o mesmo (conta Microsoft da Simpress): quando um conclui, a outra aba é
    reaberta pelo endereço do sistema para aproveitar a sessão em vez de pedir o login de novo.
    """
    # (nome, url, logado, entrar, email, segundos de espera depois da ação, compartilha o login da Simpress)
    sites = (
        ("Endpoint Central", ENDPOINT_LOGIN_URL, endpoint_logado, endpoint_entrar, None, 5, False),
        ("UX Simpress", UX_LOGIN_URL, ux_logado, ux_entrar, EMAIL_DASHBOARD, 45, True),
        ("Oracle", ORACLE_URL, oracle_logado, None, EMAIL_DASHBOARD, 45, True),
    )
    abas = []
    for site in sites:
        try:
            abas.append((site, nova_aba(context, site[1], site[0])))
        except RotinaEncerrada:
            raise
        except RotinaErro as erro:  # ex.: site com HTTP 5xx; as outras abas seguem (RotinaCancelada é BaseException e passa)
            log(site[0], f"Não foi possível abrir a página ({descrever_erro(erro)}).")

    def tentar(site, page, recarregar: bool = False) -> bool:
        nome, url, logado, entrar, email, apos, _compartilha = site
        try:
            if recarregar:
                # Nunca page.reload(): na tela da Microsoft (saml2?sso_reload=true) o SAMLRequest se perde e dá AADSTS750054.
                page.goto(url, wait_until="domcontentloaded", timeout=CARREGAMENTO_MS)
            return aguardar_login(
                page, nome, logado, entrar=entrar, email=email, esperar_usuario=False, apos_acao_s=apos
            )
        except Exception as erro:  # uma aba com problema não impede as outras
            log(nome, f"Não foi possível adiantar o login ({descrever_erro(erro)}).")
            return False

    pendentes = []
    simpress_logada = False
    for site, page in abas:
        if tentar(site, page, recarregar=site[6] and simpress_logada):
            simpress_logada = simpress_logada or site[6]
        else:
            pendentes.append((site, page))

    if pendentes:
        _esperar_logins(pendentes, tentar)
    log("Login", "Login detectado; todas as abas estão prontas.")
    print(
        "\nAbas do Endpoint Central, UX Simpress e Oracle abertas e logadas no Chrome de automação.\n"
        "O navegador continua aberto e as rotinas reaproveitam a sessão.",
        flush=True,
    )
    return 0


def _esperar_logins(pendentes: list, tentar: Callable) -> None:
    """Espera o usuário concluir o login (senha/MFA) nas abas pendentes, sem repetir nenhuma ação automática."""

    def chamar_usuario() -> None:
        nomes = ", ".join(site[0] for site, _ in pendentes)
        pendentes[0][1].bring_to_front()
        log("Login", f"AÇÃO NECESSÁRIA: faça o login na janela do Chrome de automação ({nomes}).")
        avisar("Simpress: login necessário", f"Faça o login na janela do Chrome de automação ({nomes}); a rotina continua sozinha.")

    chamar_usuario()
    limite = time.time() + LOGIN_TIMEOUT_S
    while pendentes:
        verificar_cancelamento()
        mudou = False
        for item in list(pendentes):
            site, page = item
            if item not in pendentes:  # já resolvida pelo recarregamento da aba irmã
                continue
            if page.is_closed():
                log(site[0], "A aba foi fechada; seguindo sem ela.")
                pendentes.remove(item)
                mudou = True
            elif site[2](page):
                log(site[0], "Login concluído.")
                pendentes.remove(item)
                mudou = True
                # UX e Oracle usam a mesma conta: a outra aba só precisa reabrir para entrar.
                for outro in [p for p in pendentes if site[6] and p[0][6]]:
                    if tentar(*outro, recarregar=True):
                        pendentes.remove(outro)
        if not pendentes:
            return
        if mudou:
            chamar_usuario()
        if time.time() >= limite:
            raise RotinaErro(
                f"Login não concluído em {LOGIN_TIMEOUT_S // 60} minutos ({', '.join(s[0] for s, _ in pendentes)})."
            )
        pendentes[0][1].wait_for_timeout(2000)


def _aguardar_sessao_precheck(page: "Page", logado_fn: Callable[["Page"], bool], max_s: float = 5.0) -> bool:
    """Espera curta cooperativa para SPAs hidratarem/redirecionarem antes de classificar a sessão."""
    prazo = time.monotonic() + max_s
    while True:
        verificar_cancelamento()
        if logado_fn(page):
            return True
        if time.monotonic() >= prazo:
            return False
        time.sleep(0.5)


def rodar_rotina_precheck(context: "BrowserContext") -> int:
    """Verifica no Chrome CDP se as sessões dos portais estão ativas ou precisam de login."""
    from scripts import sebrae_softexpert as sx

    portais: tuple[tuple[str, str, Callable[["Page"], bool]], ...] = (
        ("UX Simpress", UX_LOGIN_URL, ux_logado),
        ("Endpoint Central", ENDPOINT_LOGIN_URL, endpoint_logado),
        ("Oracle Service Cloud", ORACLE_URL, oracle_logado),
        ("SoftExpert", sx.SOFTEXPERT_URL, sx.softexpert_logado),
    )
    resultados: list[dict[str, Any]] = []
    log("Pré-checagem", "Verificando sessões nos portais (UX Simpress, Endpoint Central, Oracle, SoftExpert)...")
    for nome, url, logado_fn in portais:
        verificar_cancelamento()
        try:
            page = nova_aba(context, url, nome)
            ativo = _aguardar_sessao_precheck(page, logado_fn)
            status = "ativa" if ativo else "expirada"
            rotulo = "Sessão ativa" if ativo else "Sessão expirada / login necessário"
            log("Pré-checagem", f"{nome}: {rotulo}.")
            resultados.append({"portal": nome, "status": status, "rotulo": rotulo})
        except (RotinaCancelada, RotinaEncerrada):
            raise
        except Exception as erro:
            detalhe = descrever_erro(erro, so_tipo=True)
            log("Pré-checagem", f"{nome}: erro ao verificar ({detalhe}).")
            resultados.append({"portal": nome, "status": "erro", "rotulo": f"Erro ao verificar ({detalhe})"})

    ativas = sum(1 for item in resultados if item["status"] == "ativa")
    pendentes = sum(1 for item in resultados if item["status"] != "ativa")
    resumo = {"portais": resultados, "ativas": ativas, "pendentes": pendentes}
    registrar_detalhes("precheck", resumo)
    log("Pré-checagem", f"Resumo: {ativas} sessão(ões) ativa(s), {pendentes} pendente(s).")
    return 0


def rodar_rotina_manha(context: "BrowserContext") -> int:
    """Executa em fila única sob a trava: inventarios -> os -> sebrae."""
    etapas: tuple[tuple[str, str, Callable[[], int]], ...] = (
        ("inventarios", "Inventários", lambda: com_aviso("inventários", rodar_rotina_inventarios, context)),
        ("os", "OS", lambda: com_aviso("OS", rodar_rotina_os, context)),
        ("sebrae", "Sebrae", lambda: rodar_rotina_sebrae(context)),
    )
    relatorio: list[dict[str, Any]] = []
    codigos: list[int] = []
    log("Manhã", "Iniciando Sequência da Manhã: inventarios -> os -> sebrae.")
    for chave, nome, fn in etapas:
        verificar_cancelamento()
        log("Manhã", f"Iniciando etapa '{nome}'...")
        try:
            codigo = fn()
            status = "concluido" if codigo == 0 else "falha"
            codigos.append(codigo)
            relatorio.append({"etapa": chave, "nome": nome, "status": status, "codigo": codigo})
            log("Manhã", f"Etapa '{nome}' finalizada com status '{status}' (código {codigo}).")
        except (RotinaCancelada, RotinaEncerrada, KeyboardInterrupt):
            raise
        except Exception as erro:
            detalhe = descrever_erro(erro, so_tipo=True)
            print(f"\n[FALHA] Etapa '{nome}': {detalhe}", flush=True)
            codigos.append(1)
            relatorio.append({"etapa": chave, "nome": nome, "status": "falha", "codigo": 1, "erro": detalhe})

    registrar_detalhes("manha", {"etapas": relatorio})
    log("Manhã", "Relatório consolidado da Sequência da Manhã:")
    for item in relatorio:
        log("Manhã", f"- {item['nome']} ({item['etapa']}): {item['status']} (código {item['codigo']})")
    return 0 if all(c == 0 for c in codigos) else 1


def executar(rotina: str, sem_finalizar: bool = False, planilha_ux: Path | None = None, numero: str = "") -> int:
    # A trava vem antes do Playwright: uma execução bloqueada responde mesmo sem ele instalado.
    with trava_execucao(rotina):
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            registrar_driver(p)
            # Só depois da trava: uma execução bloqueada não pode apagar o pedido feito para a que está rodando.
            iniciar_controle_cancelamento()
            browser, context = conectar(p)
            try:
                if rotina == "login":
                    return abrir_para_login(context)
                if rotina == "os":
                    return com_aviso("OS", rodar_rotina_os, context)
                if rotina == "inventarios":
                    return com_aviso("inventários", rodar_rotina_inventarios, context)
                if rotina == "ux_apelidos":
                    if planilha_ux is None:
                        raise RotinaErro("A rotina de apelidos exige a planilha do F7.")
                    return atualizar_apelidos_ux(context, planilha_ux)
                if rotina == "usuarios":
                    return com_aviso("usuários", rodar_rotina_usuarios, context)
                if rotina == "dashboard":
                    return rodar_rotina_dashboard(context)
                if rotina == "enviar":
                    return rodar_rotina_enviar(context)
                if rotina == "sebrae":
                    # Sem com_aviso: o aviso do Windows sai do resultado e só quando algo muda (sem repetição).
                    return rodar_rotina_sebrae(context)
                if rotina == "fechar":
                    return rodar_rotina_fechar(context, sem_finalizar)
                if rotina == "antigos":
                    return rodar_rotina_antigos(context, numero)
                if rotina == "precheck":
                    return rodar_rotina_precheck(context)
                if rotina == "manha":
                    return rodar_rotina_manha(context)
                codigos = []
                for nome, etapa in (("OS", rodar_rotina_os), ("inventários", rodar_rotina_inventarios)):
                    verificar_cancelamento()
                    try:
                        codigos.append(com_aviso(nome, etapa, context))
                    except Exception as erro:  # a falha de uma rotina não impede a outra
                        print(f"\n[FALHA] {descrever_erro(erro)}", flush=True)
                        codigos.append(1)
                return 0 if all(c == 0 for c in codigos) else 1
            finally:
                # Só desconecta: o Chrome continua aberto e mantém os logins.
                browser.close()


def resumo_erro_de_terceiro(erro: BaseException) -> str:
    """Tipo e, se houver, a chamada do Playwright (``Locator.click``); o resto da mensagem traz texto da página (LGPD)."""
    chamada = re.match(r"\w+\.\w+(?=:)", (str(erro).strip().splitlines() or [""])[0])
    return type(erro).__name__ + (f" em {chamada.group(0)}" if chamada else "")


def descrever_erro(erro: Exception, *, so_tipo: bool = False) -> str:
    """``so_tipo``: erro de terceiros (Playwright), mesmo embrulhado em ``RotinaErro``, vira só o resumo (LGPD)."""
    if isinstance(erro, RotinaErro):
        causa = erro.__cause__
        if so_tipo and causa is not None and not isinstance(causa, RotinaErro):
            return resumo_erro_de_terceiro(causa)
        return str(erro)
    if so_tipo:
        return resumo_erro_de_terceiro(erro)
    # Erros do Playwright trazem o log de chamadas inteiro; a primeira linha basta no terminal.
    primeira = (str(erro).strip().splitlines() or [""])[0]
    return f"{type(erro).__name__}: {primeira}"


COMANDO_INSTALAR_PLAYWRIGHT = r".venv\Scripts\python.exe -m pip install -r requirements.txt"


def mensagem_playwright_ausente() -> str:
    return (
        "O pacote Python 'playwright' não está instalado neste ambiente, e a automação precisa dele.\n"
        "Instale as dependências do projeto (na pasta do projeto) e execute a rotina de novo:\n"
        f"    {COMANDO_INSTALAR_PLAYWRIGHT}\n"
        "Não é preciso baixar navegadores: a automação usa o Google Chrome instalado."
    )


def playwright_instalado() -> bool:
    return importlib.util.find_spec("playwright") is not None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--rotina", choices=["os", "inventarios", "usuarios", "ambas", "login", "sebrae", "dashboard", "enviar", "fechar", "antigos", "ux_apelidos", "precheck", "manha"], default="os")
    parser.add_argument("--planilha-ux", type=Path, help="arquivo exato exportado pelo F7; somente com --rotina ux_apelidos")
    parser.add_argument("--numero", default="", help="chamado UTIC-AAAA-NNNN; somente com --rotina antigos (relê só esse chamado)")
    parser.add_argument(
        "--sem-finalizar", action="store_true",
        help="só com --rotina fechar: preenche e confere o formulário, mas não clica em Finalizar nem altera o Dashboard",
    )
    parser.add_argument(
        "--cancelar", action="store_true", help="pede o cancelamento da rotina em andamento (o Chrome continua aberto) e sai"
    )
    args = parser.parse_args()
    if args.cancelar:
        pedir_cancelamento()
        print(f"Pedido de cancelamento registrado em {CANCELAR_ARQUIVO}.", flush=True)
        return 0
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    iniciar_log_execucao(args.rotina)
    if not playwright_instalado():
        print(f"\n[ERRO] {mensagem_playwright_ausente()}", flush=True)
        return 3
    try:
        if args.numero and args.rotina != "antigos":
            print("\n[ERRO] --numero só vale com --rotina antigos.", flush=True)
            return 1
        return executar(args.rotina, args.sem_finalizar, args.planilha_ux, args.numero)
    except TravaOcupada as erro:
        print(f"\n[BLOQUEADO] {erro}", flush=True)
        return 2
    except RotinaEncerrada as encerrada:
        apagar_sinal_cancelamento()
        print(f"\n[CANCELADO] {encerrada}", flush=True)
        return 130
    except RotinaCancelada as cancelamento:
        apagar_sinal_cancelamento()
        detalhe = str(cancelamento)
        print("\n[CANCELADO] " + CANCELADA_PELO_USUARIO + (f" {detalhe}" if detalhe else ""), flush=True)
        return 130
    except KeyboardInterrupt:
        print("\n[CANCELADO] Rotina interrompida pelo usuário; nenhum lote foi importado depois disso.", flush=True)
        return 130
    except Exception as erro:
        print(f"\n[FALHA] {descrever_erro(erro)}", flush=True)
        return 1


if __name__ == "__main__":
    raise SystemExit(finalizar_log_execucao(main()))
