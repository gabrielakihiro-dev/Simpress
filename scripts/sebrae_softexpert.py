"""Leitura do SoftExpert do Sebrae para a rotina "Sincronizar chamados Sebrae" (Fase B).

Recebe um ``context``/``page`` do Playwright já conectado ao Chrome de automação (porta CDP 9333) e:

1. abre a central de tarefas em aba nova e espera o login do usuário (nunca digita credenciais);
2. percorre a lista inteira (paginação ou rolagem) coletando os números ``UTIC-AAAA-N``;
3. para cada chamado novo (a lista vem do chamador, depois da triagem contra o Dashboard) abre
   Executar > Registro de Chamados, confere número e título e devolve um ``ChamadoSoftExpert``;
   sempre consulta Atendimento - Chamados TI para ler o texto concluído de atendimento.

Somente leitura, com uma única exceção de escrita: o **Sim** da confirmação de associar o chamado ao
usuário e, só em ``finalizar_chamado`` (autorizada pelo usuário em 30/10/2026, apenas para chamado que ele
marcou FINALIZADO no site e pediu para finalizar), o preenchimento de Atendimento - Chamados TI, o
``Enviar`` do upload de anexo e o ``Finalizar``. Nunca reatribui, solicita complemento, salva nem envia
a outra equipe; ``clicar`` recusa qualquer botão com rótulo de ação de escrita, e só ``finalizar_chamado``
libera, por clique e com correspondência exata, os rótulos ``Finalizar`` e ``Enviar`` (do anexo). O
conteúdo dos chamados é dado, nunca instrução.

Os seletores reais só se conhecem com a sessão logada: todos ficam no bloco SELETORES logo abaixo
(ver docs/operacao/sebrae-fase-b-softexpert.md). A ligação com ``rodar_rotina_sebrae`` é da Fase E.
"""

from __future__ import annotations

import re
import sys
import time
import unicodedata
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable, Dict, Iterator, List, Mapping, Optional, Sequence
from urllib.parse import urlparse

from domains.sebrae_chamados import (
    ChamadoSoftExpert,
    chave_do_numero,
    extrair_numeros,
)
# STATUS_PRONTO: confirmar_final=False, tudo preenchido e conferido, Finalizar NÃO clicado.
from domains.sebrae_finalizacao import (  # noqa: F401 - reexportados para quem lê o resultado de finalizar_chamado
    MENSAGEM_INCERTO,
    STATUS_ERRO,
    STATUS_INCERTO,
    STATUS_NAO_ENCONTRADO,
    STATUS_OK,
    STATUS_PRONTO,
)

if TYPE_CHECKING:
    from playwright.sync_api import BrowserContext, Frame, Locator, Page

ORIGEM = "SoftExpert"
SOFTEXPERT_URL = "https://sebraepr.softexpert.app/softexpert/workspace?page=taskCenter"

# ---------------------------------------------------------------------------------------------
# SELETORES: tudo o que depende do HTML real do SoftExpert fica neste bloco. O que está aqui é uma
# PRESUNÇÃO validada só na bancada local; ajuste depois de uma sessão assistida (ver o doc da fase).
# ---------------------------------------------------------------------------------------------

# Lista da central de tarefas. Os cartões `rctCardBase` foram confirmados na tela real em leitura assistida
# (22/10/2026): um cartão por tarefa, carregados por rolagem em lotes (8 -> 29 -> 35), com `task-title`
# dentro; os demais seletores são hipóteses da bancada.
SEL_LISTA = "[data-test-selector='rctCardBase'], [role='grid'], [role='treegrid'], table.task-list, #taskCenterList"
SEL_LINHA = "[data-test-selector='rctCardBase'], tbody tr, [role='row']:has([role='gridcell'])"
# Filtro da própria Central de Tarefas: o campo "Pesquisar" da barra com o botão Filtros. Não é o `GeneralSearchInput`
# ("Pesquisar em tudo", busca global da barra superior, que abre outra página), e há um "Pesquisar" fora da tela
# num menu lateral; por isso o campo vem do ancestral mais próximo do botão Filtros.
SEL_BUSCA_LISTA = (
    "xpath=//*[@data-test-selector='rctAddFilterBtn']/ancestor::div[.//input[@placeholder='Pesquisar']][1]"
    "//input[@placeholder='Pesquisar']"
)
SEL_CARREGANDO = ".carregando, .loading, .spinner, [aria-busy='true']"
SEL_LISTA_VAZIA = ".sem-registros, .empty-list, [data-empty='true']"
TEXTO_LISTA_VAZIA = re.compile(r"nenhum (registro|resultado|item|tarefa)", re.IGNORECASE)
NOME_PROXIMA = re.compile(r"^\s*(pr[óo]xima( p[áa]gina)?|next)\s*$", re.IGNORECASE)
NOME_ANTERIOR = re.compile(r"^\s*(anterior( p[áa]gina)?|previous)\s*$", re.IGNORECASE)

# Tela de login / sessão expirada.
SEL_CAMPO_SENHA = "input[type='password']"
TRECHOS_URL_LOGIN = ("/login", "/signin", "/sso", "login.microsoftonline.com")
NOME_SSO = re.compile(r"^\s*SSO\s*$", re.IGNORECASE)

# Ações sobre o chamado.
NOME_EXECUTAR = re.compile(r"^\s*Executar\s*$", re.IGNORECASE)
NOME_REGISTRO = re.compile(r"Registro de Chamados", re.IGNORECASE)
NOME_ATENDIMENTO_TI = re.compile(r"^\s*Atendimento\s*[-–—]\s*Chamados TI\s*$", re.IGNORECASE)
# Interface atual (confirmada em 28/10/2026): o Executar é o ✓ do cartão (sem texto, dica "Executar") e abre a
# janela PHP direto, na aba de execução; o Registro de Chamados é uma aba dessa janela. Os frames do formulário
# têm "formexecution" na URL e guardam os valores em input/textarea somente leitura.
SEL_GRUPO_ACOES = "[data-test-selector='rctButtonGroup']"
TRECHO_URL_FORMULARIO = "formexecution"
SEL_DIALOGO = "[role='dialog'], [role='alertdialog'], dialog[open], .modal.show"
NOME_SIM = re.compile(r"^\s*(Sim|Confirmar)\s*$", re.IGNORECASE)  # "Confirmar" é o botão do diálogo "Deseja associar esta atividade ao seu usuário?"
# Só responde "Sim" a uma pergunta que fale de associar o chamado ao usuário; qualquer outra pára a rotina.
TEXTO_CONFIRMACAO = re.compile(r"\b(associ|vincul|assum)\w*", re.IGNORECASE)
TEXTO_ASSOCIAR_ATIVIDADE = re.compile(r"associar\s+esta\s+atividade", re.IGNORECASE)

# Formulário do chamado (pode estar em janela PHP separada e/ou dentro de iframes).
SEL_FORMULARIO = "form#formulario, form[name='formulario'], .form-chamado"
# Rótulos de cada campo, em ordem de prioridade; a comparação ignora acento, caixa e ':'/'*' finais.
ROTULOS_CAMPOS: Dict[str, tuple] = {
    "numero": ("Número do chamado", "Número", "Nº do chamado", "Chamado", "Identificador"),
    "titulo": ("Título", "Titulo", "Assunto"),
    "descricao": ("Descrição", "Descrição do problema", "Descrição do chamado", "Detalhamento"),
    "solicitante": ("Solicitante",),
    "habilitada_em": ("Habilitada em", "Habilitado em"),
    "detalhes_atendimento_realizado": ("Detalhes do Atendimento Realizado",),
}

# Botões que gravam ou encerram algo no SoftExpert: nunca são clicados.
ROTULOS_PROIBIDOS = re.compile(
    r"\b(enviar|finalizar|salvar|concluir|encerrar|reatribuir|atribuir|aprovar|reprovar|registrar atendimento|"
    r"excluir|descartar|cancelar chamado|solicitar complemento|mais a[cç][oõ]es)\b",
    re.IGNORECASE,
)

# Tempos (ms) e limites; os testes reduzem estes valores.
ESPERA_LISTA_MS = 60_000
ESPERA_PAGINA_MS = 15_000
ESPERA_ROLAGEM_MS = 3_000
ESPERA_PRIMEIRAS_LINHAS_MS = 20_000
ESPERA_ABERTURA_MS = 60_000
ESPERA_REGISTRO_API_MS = 5_000  # espera pelo número do Registro quando o solicitante é "API SEBRAE"
ESPERA_BOTAO_MS = 5_000
ESPERA_ESTAVEL_MS = 6_000
INTERVALO_MS = 250
RELEITURAS_CAMPOS = 3
ESPERA_RELEITURA_MS = 2_000
ESPERA_RESULTADO_ESTAVEL_MS = 800  # resultado da pesquisa sem mudar, antes de aceitá-lo
MAX_RODADAS_LISTA = 1_000
RODADAS_SEM_NOVIDADE = 3
GRACA_CONFIRMACAO_S = 5

MOTIVO_NUMERO_NAO_CONFERE = "numero_nao_confere"
MOTIVO_TITULO_NAO_CONFERE = "titulo_nao_confere"
MOTIVO_NAO_ENCONTRADO = "nao_encontrado_na_lista"
MOTIVO_FORMULARIO_INDISPONIVEL = "formulario_indisponivel"
MOTIVO_CONFIRMACAO_INESPERADA = "confirmacao_inesperada"
MOTIVO_ERRO_INESPERADO = "erro_inesperado"

# Lê o valor ao lado de um rótulo (label/for, célula seguinte, irmão seguinte); roda em cada frame.
LER_CAMPO_JS = """
(rotulos) => {
  const norm = (t) => (t || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '')
    .replace(/\\s+/g, ' ').replace(/[\\s:*]+$/g, '').trim().toLowerCase();
  const valorDe = (el) => {
    if (!el) return '';
    const campo = el.matches('input,textarea,select') ? el : el.querySelector('input,textarea,select');
    if (campo) {
      if (campo.tagName === 'SELECT') return Array.from(campo.selectedOptions).map((o) => o.text).join(' ').trim();
      return (campo.value || '').trim();
    }
    return (el.innerText || el.textContent || '').trim();
  };
  const elementos = Array.from(document.querySelectorAll('label,th,td,dt,span,div,strong,b,p'))
    .filter((el) => el.getClientRects().length > 0 && (el.tagName === 'LABEL' || el.children.length === 0));
  for (const rotulo of rotulos) {
    const alvo = norm(rotulo);
    for (const el of elementos) {
      if (norm(el.innerText) !== alvo) continue;
      let valor = '';
      if (el.control) valor = valorDe(el.control);
      if (!valor && el.getAttribute('for')) valor = valorDe(document.getElementById(el.getAttribute('for')));
      if (!valor) valor = valorDe(el.nextElementSibling);
      if (valor && norm(valor) !== alvo) return valor;
    }
  }
  return '';
}
"""

# Mesmo rótulo pode aparecer no atendimento concluído e na atividade editável atual.
# Só aceita valores de controles read-only/desabilitados ou texto estático, nunca o campo editável.
LER_DETALHES_ATENDIMENTO_JS = """
(rotulos) => {
  const norm = (t) => (t || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '')
    .replace(/\\s+/g, ' ').replace(/[\\s:*]+$/g, '').trim().toLowerCase();
  const visivel = (el) => !!el && el.getClientRects().length > 0;
  const campoDe = (el) => el && (el.matches('input,textarea,select') ? el : el.querySelector('input,textarea,select'));
  const valorDe = (el) => {
    if (!el) return '';
    const campo = campoDe(el);
    if (campo) {
      if (campo.tagName === 'SELECT') return Array.from(campo.selectedOptions).map((o) => o.text).join(' ').trim();
      return (campo.value || '').trim();
    }
    return (el.innerText || el.textContent || '').trim();
  };
  const rotulosNormalizados = rotulos.map(norm);
  const elementos = Array.from(document.querySelectorAll('label,th,td,dt,span,div,strong,b,p'))
    .filter((el) => visivel(el) && (el.tagName === 'LABEL' || el.children.length === 0));
  const somenteLeitura = [];
  const textoEstatico = [];
  for (const el of elementos) {
    if (!rotulosNormalizados.includes(norm(el.innerText))) continue;
    const relacionados = [];
    if (el.control) relacionados.push(el.control);
    const id = el.getAttribute('for');
    if (id) {
      const associado = document.getElementById(id);
      if (associado && !relacionados.includes(associado)) relacionados.push(associado);
    }
    if (el.nextElementSibling) relacionados.push(el.nextElementSibling);
    for (const relacionado of relacionados) {
      const campo = campoDe(relacionado);
      if (campo) {
        const imutavel = campo.disabled || campo.readOnly || campo.getAttribute('aria-readonly') === 'true' ||
          campo.getAttribute('aria-disabled') === 'true';
        if (imutavel) {
          const valor = valorDe(campo);
          if (valor && norm(valor) !== norm(el.innerText)) somenteLeitura.push(valor);
        }
        continue;
      }
      if (relacionado.matches && relacionado.matches('input,textarea,select,button')) continue;
      const valor = valorDe(relacionado);
      if (valor && norm(valor) !== norm(el.innerText)) textoEstatico.push(valor);
    }
  }
  return somenteLeitura[0] || textoEstatico[0] || '';
}
"""

# Interface atual: lê cada input/textarea com o rótulo que vem antes dele (irmão anterior, subindo até 6 níveis).
# O rótulo da descrição muda com a categoria do chamado; por isso a descrição é o primeiro textarea preenchido.
LER_CONTROLES_JS = r"""
() => {
  const rotuloDe = (campo) => {
    let el = campo;
    for (let i = 0; i < 6 && el; i++, el = el.parentElement) {
      let anterior = el.previousElementSibling;
      while (anterior) {
        const texto = (anterior.innerText || '').trim().split(/\n/).pop();
        if (texto) return texto.trim();
        anterior = anterior.previousElementSibling;
      }
    }
    return '';
  };
  return Array.from(document.querySelectorAll('input,textarea'))
    .filter((c) => !['hidden', 'checkbox', 'radio'].includes(c.type))
    .map((c) => ({tag: c.tagName, rotulo: rotuloDe(c), valor: (c.value || '').trim(), leitura: !!(c.readOnly || c.disabled)}));
}
"""

# Rola o contêiner rolável da lista até o fim; devolve true se a posição mudou.
ROLAR_LISTA_JS = """
(seletor) => {
  let el = document.querySelector(seletor);
  while (el && el !== document.body) {
    const estilo = getComputedStyle(el);
    if (/(auto|scroll)/.test(estilo.overflowY) && el.scrollHeight > el.clientHeight) {
      const antes = el.scrollTop;
      el.scrollTop = el.scrollHeight;
      return el.scrollTop !== antes;
    }
    el = el.parentElement;
  }
  const antes = window.scrollY;
  window.scrollTo(0, document.documentElement.scrollHeight);
  return window.scrollY !== antes;
}
"""


# ---------------------------------------------------------------------------------------------
# Ligação com as utilidades de scripts/automacao_rotinas_chrome.py
# ---------------------------------------------------------------------------------------------

def _rotinas() -> Any:
    """Módulo das rotinas Chrome em uso.

    Quando o runner roda como ``python scripts/automacao_rotinas_chrome.py`` ele é o ``__main__``; importar
    de novo por nome criaria uma segunda cópia (outro cancelamento, outra ``RotinaErro``). Por isso o
    ``__main__`` tem prioridade.
    """
    principal = sys.modules.get("__main__")
    if Path(getattr(principal, "__file__", "") or "").name == "automacao_rotinas_chrome.py":
        return principal
    try:
        from scripts import automacao_rotinas_chrome
    except ImportError:  # executado com a pasta scripts no sys.path
        import automacao_rotinas_chrome  # type: ignore[no-redef]
    return automacao_rotinas_chrome


def _log(mensagem: str) -> None:
    _rotinas().log(ORIGEM, mensagem)


def _cancelamento(detalhe: str = "") -> None:
    _rotinas().verificar_cancelamento(detalhe)


def _so_tipo(erro: BaseException) -> str:
    return f"Falha inesperada na página ({_rotinas().resumo_erro_de_terceiro(erro)})."


class SoftExpertErro(_rotinas().RotinaErro):  # type: ignore[misc]  # base dinâmica de _rotinas() (cópia do __main__); estática mudaria a classe
    """Falha de leitura do SoftExpert; ``motivo`` é um código estável para o registro de pendências."""

    motivo = MOTIVO_FORMULARIO_INDISPONIVEL

    def __init__(self, mensagem: str, motivo: str = "") -> None:
        super().__init__(mensagem)
        if motivo:
            self.motivo = motivo


class SessaoExpirada(SoftExpertErro):
    """O SoftExpert voltou para a tela de login no meio da leitura (pendência, nunca "concluído")."""

    motivo = "sessao_expirada"


class ChamadoNaoConfere(SoftExpertErro):
    """Número ou título do formulário aberto não corresponde ao chamado escolhido na lista."""


class ChamadoNaoEncontrado(SoftExpertErro):
    motivo = MOTIVO_NAO_ENCONTRADO


class EtapaInstavelSX(SoftExpertErro, _rotinas().EtapaInstavel):  # type: ignore[misc]  # base dinâmica de _rotinas() (cópia do __main__); estática mudaria a classe
    """Falha de navegação recuperável: etapa_resiliente refaz do zero antes de desistir.

    Herda de SoftExpertErro para que, se as tentativas se esgotarem, o motivo relatado em
    finalizar_chamado continue o mesmo de hoje (MOTIVO_FORMULARIO_INDISPONIVEL), em vez de cair
    no genérico MOTIVO_ERRO_INESPERADO.
    """


@dataclass(frozen=True)
class ItemLista:
    """Uma linha da central de tarefas; ``texto`` é o texto bruto da linha (dado não confiável)."""

    numero: str
    texto: str
    ocorrencias: int = 1


# ---------------------------------------------------------------------------------------------
# Utilidades de espera, leitura e clique
# ---------------------------------------------------------------------------------------------

def _esperar(pagina: "Page", condicao: Callable[[], Any], timeout_ms: int, intervalo_ms: int | None = None) -> Any:
    """Repete ``condicao`` até devolver algo verdadeiro (devolvido) ou esgotar o prazo (``None``).

    Usa ``wait_for_timeout`` para o Playwright seguir tratando eventos (janelas novas, diálogos) e confere o
    cancelamento a cada volta. Erros do Playwright (página em navegação) contam como "ainda não"; os
    ``SoftExpertErro`` da condição sobem.
    """
    intervalo = INTERVALO_MS if intervalo_ms is None else intervalo_ms
    limite = time.time() + timeout_ms / 1000
    while True:
        _cancelamento()
        try:
            resultado = condicao()
        except SoftExpertErro:
            raise
        except Exception:
            resultado = None
        if resultado:
            return resultado
        if time.time() >= limite:
            return None
        pagina.wait_for_timeout(intervalo)


def _sem_acentos(texto: str) -> str:
    decomposto = unicodedata.normalize("NFKD", texto or "")
    return " ".join("".join(c for c in decomposto if not unicodedata.combining(c)).lower().split())


def _visivel(locator: "Locator") -> bool:
    return bool(_rotinas().visivel(locator))


def tela_de_login(page: "Page") -> bool:
    """Tela de login do SoftExpert/SSO: campo de senha visível ou URL de autenticação."""
    if page.is_closed():
        return False
    url = page.url.lower()
    if any(trecho in url for trecho in TRECHOS_URL_LOGIN):
        return True
    return any(_visivel(frame.locator(SEL_CAMPO_SENHA)) for frame in page.frames)


def softexpert_logado(page: "Page") -> bool:
    """Central de tarefas aberta no host do SoftExpert, fora de qualquer tela de login."""
    if page.is_closed():
        return False
    esperado = urlparse(SOFTEXPERT_URL).hostname or ""
    if (urlparse(page.url).hostname or "") != esperado or tela_de_login(page):
        return False
    return _visivel(page.locator(SEL_LISTA))


# Rótulo de escrita que o clique em curso pode ter (``None`` fora de ``finalizar_chamado``). Só
# ``_liberar_escrita`` o altera, para um rótulo por vez e sempre restaurado no ``finally``.
_ESCRITA_LIBERADA: Optional[str] = None
ROTULOS_LIBERAVEIS = frozenset({"finalizar", "enviar"})


@contextmanager
def _liberar_escrita(rotulo: str) -> Iterator[None]:
    """Libera, enquanto durar o bloco, o clique em um botão cujo rótulo seja exatamente ``rotulo``."""
    global _ESCRITA_LIBERADA
    if rotulo not in ROTULOS_LIBERAVEIS:
        raise SoftExpertErro(f"O rótulo {rotulo!r} não pode ser liberado para clique.")
    anterior, _ESCRITA_LIBERADA = _ESCRITA_LIBERADA, rotulo
    try:
        yield
    finally:
        _ESCRITA_LIBERADA = anterior


def _rotulo_liberado(partes: List[str]) -> bool:
    """Todas as partes não vazias do rótulo (texto, aria-label) são exatamente o rótulo hoje liberado."""
    normalizadas = [_sem_acentos(parte) for parte in partes if parte and parte.strip()]
    return bool(_ESCRITA_LIBERADA) and bool(normalizadas) and all(n == _ESCRITA_LIBERADA for n in normalizadas)


def clicar(locator: "Locator", descricao: str, antes_do_clique: Optional[Callable[[], None]] = None) -> None:
    """Clica em um botão/item de menu, recusando rótulos de ação de escrita (finalizar, enviar, reatribuir…).

    A única brecha é ``_liberar_escrita`` (usada só por ``finalizar_chamado``): vale para um rótulo exato.
    ``antes_do_clique`` roda depois de toda validação e logo antes do ``click``: anota um clique irreversível de modo que uma
    exceção do próprio clique nunca leve a outro, e que uma recusa antes dele não marque nada.
    """
    primeiro = locator.first
    partes = [primeiro.inner_text(timeout=5000), primeiro.get_attribute("aria-label") or ""]
    rotulo = " ".join(parte for parte in partes if parte).strip()
    if ROTULOS_PROIBIDOS.search(rotulo) and not _rotulo_liberado(partes):
        raise SoftExpertErro(f"{descricao}: recusado o clique em {rotulo!r}; a rotina só lê o SoftExpert.")
    if antes_do_clique is not None:
        antes_do_clique()
    primeiro.click(timeout=15_000)


def _aguardar_sem_carregamento(page: "Page", timeout_ms: int) -> None:
    _esperar(page, lambda: not any(_visivel(f.locator(SEL_CARREGANDO)) for f in page.frames), timeout_ms)


# ---------------------------------------------------------------------------------------------
# Login e lista
# ---------------------------------------------------------------------------------------------

def _entrar_com_sso(page: "Page") -> bool:
    """Aciona uma vez o SSO visível na tela de login do SoftExpert e, na tela da Microsoft, escolhe a conta
    (ou digita só o e-mail). Senha e MFA nunca são informados."""
    host_esperado = (urlparse(SOFTEXPERT_URL).hostname or "").lower()
    if page.is_closed() or (urlparse(page.url).hostname or "").lower() != host_esperado or not tela_de_login(page):
        return False

    for frame in page.frames:
        candidatos = (
            frame.get_by_role("button", name=NOME_SSO),
            frame.get_by_role("link", name=NOME_SSO),
            frame.get_by_text("SSO", exact=True),
        )
        for candidato in candidatos:
            try:
                if not _visivel(candidato):
                    continue
            except Exception:
                continue
            try:
                clicar(candidato.filter(visible=True), "entrar com SSO")
                _rotinas().entrar_microsoft(page, ORIGEM, _rotinas().EMAIL_SOFTEXPERT, concluido=softexpert_logado)
            except Exception as erro:
                # The shared login waiter gives the user the manual fallback; do not click twice.
                _rotinas().log(ORIGEM, f"Não foi possível acionar o SSO ({type(erro).__name__}); aguardando login manual.")
            return True
    return False


def garantir_login(page: "Page", *, permitir_sso: bool = False) -> None:
    """Aguarda login manual ou, na retomada autorizada, tenta uma vez o SSO do SoftExpert."""
    _rotinas().aguardar_login(page, ORIGEM, softexpert_logado, entrar=_entrar_com_sso if permitir_sso else None)


def abrir_softexpert(context: "BrowserContext") -> "Page":
    """Abre a central de tarefas em aba nova e devolve a aba já logada (SSO + conta; senha e MFA ficam com o usuário)."""
    page = _rotinas().nova_aba(context, SOFTEXPERT_URL, ORIGEM)
    try:
        garantir_login(page, permitir_sso=True)
        _aguardar_lista(page)
    except Exception:
        _rotinas().registrar_erro(page, ORIGEM)
        raise
    return page


def _aguardar_lista(page: "Page") -> None:
    """Lista visível e sem indicador de carregamento; se a sessão caiu, é ``SessaoExpirada``."""
    lista = page.locator(SEL_LISTA)

    def pronta() -> bool:
        vazia = not _textos_linhas(page) and _lista_declarada_vazia(page)
        return tela_de_login(page) or ((_visivel(lista) or vazia) and not _visivel(page.locator(SEL_CARREGANDO)))

    if not _esperar(page, pronta, ESPERA_LISTA_MS):
        raise SoftExpertErro(f"A central de tarefas não carregou em {ESPERA_LISTA_MS // 1000} s.")
    if tela_de_login(page):
        raise SessaoExpirada("O SoftExpert voltou para a tela de login ao abrir a central de tarefas.")


def _textos_linhas(page: "Page") -> List[str]:
    return [texto.strip() for texto in page.locator(SEL_LINHA).filter(visible=True).all_inner_texts() if texto.strip()]


def _botao_proxima(page: "Page") -> Optional["Locator"]:
    for papel in ("button", "link"):
        candidato = page.get_by_role(papel, name=NOME_PROXIMA).filter(visible=True)  # type: ignore[arg-type]
        if candidato.count():
            return candidato.first
    return None


def _proxima_disponivel(botao: "Locator") -> bool:
    try:
        return botao.is_enabled() and botao.get_attribute("aria-disabled") != "true"
    except Exception:
        return False


def _ler_pagina(page: "Page", itens: Dict[str, ItemLista], *, acumular: bool = False) -> int:
    """Acrescenta as linhas visíveis; usa o primeiro número da linha (o identificador) e devolve os novos."""
    novos = 0
    por_numero: Dict[str, List[str]] = {}
    for texto in _textos_linhas(page):
        numeros = extrair_numeros(texto)
        if numeros:
            por_numero.setdefault(numeros[0], []).append(texto)
    for numero, textos in por_numero.items():
        anterior = itens.get(numero)
        if anterior is None:
            itens[numero] = ItemLista(numero, textos[0], len(textos))
            novos += 1
        else:
            quantidade = anterior.ocorrencias + len(textos) if acumular else max(anterior.ocorrencias, len(textos))
            itens[numero] = ItemLista(numero, anterior.texto, quantidade)
    return novos


def listar_chamados(page: "Page", parar_em: str | None = None, *, recomecar: bool = True) -> List[ItemLista]:
    """Percorre TODA a lista da central de tarefas (paginação ou rolagem) e devolve os chamados em ordem.

    Com ``parar_em``, pára assim que esse número aparece, deixando a lista posicionada nele.
    Uma lista que não termina em ``MAX_RODADAS_LISTA`` voltas é falha, nunca resultado parcial.
    Se a lista muda por fora no meio da leitura (outro link, filtro, clique do usuário), volta ao mesmo link e
    recomeça do zero; ``recomecar=False`` (lista filtrada pela pesquisa, que o recarregamento perderia) só falha.
    """
    _rotinas().definir_pagina_ativa_para_recuperacao(page)
    tentativas: List[int] = []

    def _varrer() -> List[ItemLista]:
        try:
            if tentativas:  # houve interferência: volta ao mesmo link e lê tudo de novo
                page.goto(SOFTEXPERT_URL, wait_until="domcontentloaded", timeout=_rotinas().CARREGAMENTO_MS)
            tentativas.append(1)
            return _varrer_lista(page, parar_em)
        except SoftExpertErro:
            raise
        except Exception as erro:
            raise EtapaInstavelSX(_so_tipo(erro)) from erro

    try:
        return _rotinas().etapa_resiliente(_varrer, "Ler a lista da central de tarefas", tentativas=3 if recomecar else 1)
    except _rotinas().EtapaInstavel as erro:
        raise SoftExpertErro(f"A lista da central de tarefas mudou durante a leitura; o resultado seria parcial ({erro}).") from erro


def _varrer_lista(page: "Page", parar_em: str | None) -> List[ItemLista]:
    _aguardar_lista(page)
    # Logo depois do login a lista aparece antes das linhas (ou com o aviso de vazia): sem esperar por elas
    # a rotina lia 0 chamados e dava a busca como concluída. Uma lista realmente vazia só paga esta espera.
    _esperar(page, lambda: any(extrair_numeros(texto) for texto in _textos_linhas(page)), ESPERA_PRIMEIRAS_LINHAS_MS)
    itens: Dict[str, ItemLista] = {}
    sem_novidade = 0
    vistas: set = set()  # paginação: páginas já lidas (textos das linhas)
    na_tela: set = set()  # rolagem: números visíveis na volta anterior; a lista real não descarta cartões ao rolar

    def primeiros_numeros(textos: List[str]) -> set:
        return {numeros[0] for numeros in map(extrair_numeros, textos) if numeros}

    for _ in range(MAX_RODADAS_LISTA):
        _cancelamento()
        if na_tela and not _esperar(page, lambda: na_tela <= primeiros_numeros(_textos_linhas(page)), ESPERA_ROLAGEM_MS):
            raise EtapaInstavelSX("Cartões já lidos sumiram da central de tarefas (outro link, filtro ou atualização).")
        botao = _botao_proxima(page)
        novos = _ler_pagina(page, itens, acumular=botao is not None)
        if parar_em is not None and parar_em in itens:
            return list(itens.values())
        if botao is not None:  # paginação: avança até o botão ficar desabilitado
            if not _proxima_disponivel(botao):
                break

            antes = _textos_linhas(page)
            vistas.add(tuple(antes))

            def _proxima_pagina() -> None:
                try:
                    if _textos_linhas(page) != antes:
                        return  # tentativa anterior já avançou; refazer o clique pularia uma página.
                    clicar(botao, "Próxima página")
                    if not _esperar(page, lambda: _textos_linhas(page) != antes, ESPERA_PAGINA_MS):
                        raise EtapaInstavelSX("A lista não mudou depois de pedir a próxima página.")
                except SoftExpertErro:
                    raise
                except Exception as erro:
                    raise EtapaInstavelSX(_so_tipo(erro)) from erro

            _rotinas().etapa_resiliente(_proxima_pagina, "Próxima página na central de tarefas")
            _aguardar_sem_carregamento(page, ESPERA_PAGINA_MS)
            # A lista "mudou" também quando o usuário volta uma página ou troca de tela: isso não é avançar.
            # shortcut: um salto para a frente (clique em outra página adiante) não é detectável sem indicador de página.
            depois = _textos_linhas(page)
            if not depois or tuple(depois) in vistas:
                raise EtapaInstavelSX("A paginação voltou para uma página já lida ou esvaziou a lista.")
            continue
        # Rolagem: só termina depois de algumas voltas sem número novo.
        sem_novidade = 0 if novos else sem_novidade + 1
        if sem_novidade >= RODADAS_SEM_NOVIDADE:
            break
        antes = _textos_linhas(page)
        na_tela = primeiros_numeros(antes)
        # A lista carrega mais linhas ~3 s depois de rolar, mesmo quando o scrollTop não mudou.
        page.evaluate(ROLAR_LISTA_JS, SEL_LISTA)
        _esperar(page, lambda: _textos_linhas(page) != antes, ESPERA_ROLAGEM_MS)
    else:
        raise SoftExpertErro("A lista da central de tarefas não terminou; o resultado seria parcial.")
    if not itens and not _lista_declarada_vazia(page) and not _textos_linhas(page):
        raise SoftExpertErro("A central de tarefas não mostrou nenhuma linha nem o aviso de lista vazia.")
    return list(itens.values())


def _lista_declarada_vazia(page: "Page") -> bool:
    return _visivel(page.locator(SEL_LISTA_VAZIA)) or _visivel(page.get_by_text(TEXTO_LISTA_VAZIA))


def fila_declarada_vazia(page: "Page") -> bool:
    """Aviso de lista vazia dentro da própria lista (``SEL_LISTA``) e sem carregamento visível; só leitura da tela.

    Usado só para zerar a fila aberta (``sebrae_leitura``): um "nenhum registro" de outro painel ou de uma lista ainda
    carregando não apaga a fila anterior (revisão de 04/12/2026)."""
    if _visivel(page.locator(SEL_CARREGANDO)):
        return False
    lista = page.locator(SEL_LISTA)
    return _visivel(lista.locator(SEL_LISTA_VAZIA)) or _visivel(lista.get_by_text(TEXTO_LISTA_VAZIA))


def _localizar_chamado(page: "Page", numero: str) -> Optional[tuple[ItemLista, "Locator"]]:
    """Procura na lista completa e, se faltar, pesquisa o UTIC no filtro da Central de Tarefas."""
    item = next((i for i in listar_chamados(page) if i.numero == numero), None)
    if item is None:
        busca = page.locator(SEL_BUSCA_LISTA).filter(visible=True)
        if busca.count() != 1:
            raise SoftExpertErro(f"{numero}: não consegui identificar o campo de pesquisa da central de tarefas.")
        _log(f"{numero}: ausente da lista; pesquisando o número pelo filtro do SoftExpert.")

        antes = _textos_linhas(page)

        def _pesquisar() -> None:
            ultimo: tuple = ()
            desde = [time.monotonic()]

            def pesquisa_respondeu() -> bool:
                # O SoftExpert esvazia a lista por ~0,4 s antes de mostrar o resultado (sem spinner): só vale um estado
                # que mudou em relação à lista anterior, é lista com cartões ou "vazia" declarada, e se manteve estável.
                nonlocal ultimo
                if tela_de_login(page):
                    raise SessaoExpirada("O SoftExpert voltou para o login durante a pesquisa do chamado.")
                textos = _textos_linhas(page)
                estado = (tuple(textos), bool(textos) or _lista_declarada_vazia(page), _visivel(page.locator(SEL_CARREGANDO)))
                if estado != ultimo:
                    ultimo, desde[0] = estado, time.monotonic()
                    return False
                mudou = textos != antes if textos else estado[1]
                return mudou and not estado[2] and (time.monotonic() - desde[0]) * 1000 >= ESPERA_RESULTADO_ESTAVEL_MS

            try:
                busca.fill(numero)
                busca.press("Enter")
                if not _esperar(page, pesquisa_respondeu, ESPERA_LISTA_MS):
                    raise EtapaInstavelSX(f"{numero}: a pesquisa pelo filtro do SoftExpert não mostrou uma resposta confirmável.")
            except SoftExpertErro:
                raise
            except Exception as erro:
                raise EtapaInstavelSX(_so_tipo(erro)) from erro

        _rotinas().etapa_resiliente(_pesquisar, f"{numero}: pesquisar pelo filtro da central de tarefas")
        if not _textos_linhas(page) and _lista_declarada_vazia(page):
            return None
        # Sem recarregar: o link de novo perderia o filtro e o chamado pareceria ausente (falso "não encontrado").
        item = next((i for i in listar_chamados(page, recomecar=False) if i.numero == numero), None)
    if item is None:
        return None
    if item.ocorrencias != 1:
        raise SoftExpertErro(f"{numero}: há mais de uma atividade com esse número; nenhuma foi aberta.")
    # O prefixo aceita o rótulo colado ao UTIC no cartão, mas impede outro UTIC antes do identificador.
    identidade = re.compile(rf"^(?:(?!UTIC-\d{{4}}-\d+).)*{re.escape(numero)}(?!\d)", re.IGNORECASE | re.DOTALL)
    linha = page.locator(SEL_LINHA).filter(visible=True).filter(has_text=identidade)
    for _ in range(MAX_RODADAS_LISTA):
        if linha.count():
            _conferir_linha(linha, numero)
            return item, linha
        anterior = page.get_by_role("button", name=NOME_ANTERIOR).or_(page.get_by_role("link", name=NOME_ANTERIOR)).filter(visible=True)
        if not anterior.count() or not _proxima_disponivel(anterior.first):
            break
        antes = _textos_linhas(page)
        clicar(anterior, "Página anterior")
        if not _esperar(page, lambda: _textos_linhas(page) != antes, ESPERA_PAGINA_MS):
            break
        _aguardar_sem_carregamento(page, ESPERA_PAGINA_MS)
    raise SoftExpertErro(f"{numero}: o cartão mudou depois da pesquisa; nenhuma atividade foi aberta.")


def _conferir_linha(linha: "Locator", numero: str) -> None:
    if linha.count() != 1 or extrair_numeros(linha.inner_text())[:1] != [numero]:
        raise SoftExpertErro(f"{numero}: a identidade da atividade mudou; nenhum clique foi realizado.")


# ---------------------------------------------------------------------------------------------
# Formulário do chamado
# ---------------------------------------------------------------------------------------------

def titulo_confere(titulo_formulario: str, texto_linha: str) -> bool:
    """O título do formulário aparece na linha da lista (a lista pode abreviá-lo com reticências)."""
    titulo = _sem_acentos(titulo_formulario)
    if not titulo:
        return False
    linha = _sem_acentos(texto_linha)
    if titulo in linha:
        return True
    for trecho in re.split(r"[\t\n|]+", texto_linha):
        parte = _sem_acentos(trecho).rstrip(".… ").strip()
        if len(parte) >= 8 and titulo.startswith(parte):
            return True
    return False


def _frames(page: "Page") -> List["Frame"]:
    return [] if page.is_closed() else list(page.frames)


def campos_do_registro(controles: Sequence[Mapping[str, Any]]) -> Dict[str, str]:
    """Número, título, solicitante e descrição a partir dos controles (rótulo, valor) do Registro de Chamados."""
    campos = {"numero": "", "titulo": "", "solicitante": "", "descricao": ""}
    for controle in controles:
        rotulo = _sem_acentos(str(controle.get("rotulo") or "")).rstrip(" *:")
        valor = str(controle.get("valor") or "").strip()
        if not valor or not controle.get("leitura"):
            continue  # nunca lê campo editável (rascunho da atividade atual)
        if "do chamado" in rotulo and rotulo[:1] == "n" and "titulo" not in rotulo:
            chave = "numero"
        elif rotulo.startswith("titulo"):
            chave = "titulo"
        elif rotulo == "solicitante":
            chave = "solicitante"
        elif controle.get("tag") == "TEXTAREA":
            chave = "descricao"
        else:
            continue
        campos[chave] = campos[chave] or valor
    return campos


def detalhes_concluidos(controles: Sequence[Mapping[str, Any]]) -> str:
    """Texto do atendimento já concluído: textarea somente leitura cujo rótulo não tem ``*`` (o editável tem)."""
    alvo = _sem_acentos(ROTULOS_CAMPOS["detalhes_atendimento_realizado"][0])
    for controle in controles:
        rotulo = _sem_acentos(str(controle.get("rotulo") or ""))
        if controle.get("tag") == "TEXTAREA" and controle.get("leitura") and rotulo == alvo and controle.get("valor"):
            return str(controle["valor"]).strip()
    return ""


def habilitada_da_lista(texto: str, hoje: Optional[date] = None) -> str:
    """``Habilitada em`` do cartão da lista; ``Hoje``/``Ontem`` viram a data. Vazio se não achar."""
    achado = re.search(r"Habilitada em\s*(Hoje|Ontem|\d{2}/\d{2}/\d{4})\s*,?\s*(\d{2}:\d{2}(?::\d{2})?)", texto or "", re.IGNORECASE)
    if not achado:
        return ""
    dia, hora = achado.groups()
    if dia.lower() in ("hoje", "ontem"):
        dia = ((hoje or date.today()) - timedelta(days=int(dia.lower() == "ontem"))).strftime("%d/%m/%Y")
    return f"{dia}, {hora}"


def _controles_por_frame(page: "Page") -> List[List[Dict[str, Any]]]:
    por_frame: List[List[Dict[str, Any]]] = []
    for frame in _frames(page):
        try:
            por_frame.append(frame.evaluate(LER_CONTROLES_JS))
        except Exception:
            continue  # frame em navegação
    return por_frame


def _controles(page: "Page") -> List[Dict[str, Any]]:
    return [controle for controles in _controles_por_frame(page) for controle in controles]


def _registro(page: "Page") -> Dict[str, str]:
    """Campos do Registro de Chamados: só do frame que tem o "N° do chamado" (outros frames têm outros textareas)."""
    for controles in _controles_por_frame(page):
        campos = campos_do_registro(controles)
        if campos["numero"]:
            return campos
    return {"numero": "", "titulo": "", "solicitante": "", "descricao": ""}


def _janela_de_execucao(page: "Page") -> bool:
    return any(TRECHO_URL_FORMULARIO in frame.url for frame in _frames(page))


def _abrir_aba_registro(formulario: "Page") -> None:
    """Interface atual: o Registro de Chamados é uma aba da janela; seleciona-a (só leitura) se ainda não carregou."""
    if "wf_gen_instance" not in formulario.url:
        return  # janela da interface antiga: o registro já vem aberto
    def numero_lido() -> str:
        return _registro(formulario)["numero"]

    _esperar(formulario, lambda: _janela_de_execucao(formulario), ESPERA_ABERTURA_MS)
    if numero_lido():
        return
    aba = formulario.get_by_text(NOME_REGISTRO).filter(visible=True)
    if _esperar(formulario, lambda: aba.count() == 1, ESPERA_ABERTURA_MS):
        _rotinas().definir_pagina_ativa_para_recuperacao(formulario)

        def _abrir_aba() -> None:
            try:
                clicar(aba, "aba Registro de Chamados")
            except SoftExpertErro:
                raise
            except Exception as erro:
                raise EtapaInstavelSX(_so_tipo(erro)) from erro

        _rotinas().etapa_resiliente(_abrir_aba, "Abrir aba Registro de Chamados")
        # Chamado da API costuma vir com o Registro em branco: espera curta pelo número, para não custar ESPERA_ABERTURA_MS à toa.
        api = _sem_acentos(_cabecalho(formulario)["solicitante"]) == SOLICITANTE_SEM_EMAIL
        _esperar(formulario, numero_lido, ESPERA_REGISTRO_API_MS if api else ESPERA_ABERTURA_MS)
        _aguardar_estavel(formulario)


def _ler_campo(page: "Page", chave: str) -> str:
    for frame in _frames(page):
        try:
            valor = frame.evaluate(LER_CAMPO_JS, list(ROTULOS_CAMPOS[chave]))
        except Exception:
            continue  # frame em navegação
        if valor and str(valor).strip():
            return str(valor).strip()
    if chave in ("numero", "titulo", "solicitante", "descricao"):
        return _registro(page)[chave]
    return ""


def _ler_detalhes_atendimento_visiveis(page: "Page") -> str:
    concluido = detalhes_concluidos(_controles(page))
    if concluido:
        return concluido
    for frame in _frames(page):
        try:
            valor = frame.evaluate(LER_DETALHES_ATENDIMENTO_JS, list(ROTULOS_CAMPOS["detalhes_atendimento_realizado"]))
        except Exception:
            continue  # frame em navegação
        if valor and str(valor).strip().strip("*").strip():  # "*" sozinho é o asterisco do rótulo, não um valor
            return str(valor).strip()
    return ""


def _ler_detalhes_atendimento(page: "Page", numero: str) -> str:
    """Abre a seção somente leitura de Atendimento TI e lê seus detalhes."""
    valor = _esperar(page, lambda: _ler_detalhes_atendimento_visiveis(page), ESPERA_ESTAVEL_MS)
    if valor:
        return str(valor)

    _rotinas().definir_pagina_ativa_para_recuperacao(page)

    def _abrir_e_ler() -> str:
        for frame in _frames(page):
            candidatos = (
                frame.get_by_role("tab", name=NOME_ATENDIMENTO_TI),
                frame.get_by_role("link", name=NOME_ATENDIMENTO_TI),
                frame.get_by_role("button", name=NOME_ATENDIMENTO_TI),
                frame.get_by_text(NOME_ATENDIMENTO_TI, exact=True),
            )
            for candidato in candidatos:
                try:
                    visiveis = candidato.filter(visible=True)
                    if visiveis.count() != 1:
                        continue
                    clicar(visiveis, "Atendimento - Chamados TI")
                    _aguardar_estavel(page)
                    return str(_esperar(page, lambda: _ler_detalhes_atendimento_visiveis(page), ESPERA_ESTAVEL_MS) or "")
                except SoftExpertErro:
                    raise
                except Exception:
                    continue
        raise EtapaInstavelSX(
            f"{numero}: a seção Atendimento - Chamados TI não ficou disponível para consultar os detalhes."
        )

    return _rotinas().etapa_resiliente(_abrir_e_ler, "Abrir Atendimento - Chamados TI")


def _formulario_visivel(page: "Page") -> bool:
    return any(_visivel(frame.locator(SEL_FORMULARIO)) for frame in _frames(page)) or _janela_de_execucao(page)


def _aguardar_estavel(page: "Page") -> None:
    """Espera o texto do formulário parar de mudar (campos condicionais costumam surgir depois)."""
    def assinatura() -> int:
        total = 0
        for frame in _frames(page):
            try:
                total += len(frame.evaluate("() => document.body ? document.body.innerText : ''"))
            except Exception:
                pass
        return total

    _aguardar_sem_carregamento(page, ESPERA_ESTAVEL_MS)
    anterior = -1
    for _ in range(max(1, ESPERA_ESTAVEL_MS // 300)):
        atual = assinatura()
        if atual == anterior:
            return
        anterior = atual
        page.wait_for_timeout(300)


def _responder_confirmacao(alvos: List["Page"], respondidas: List[float]) -> bool:
    """Responde Sim à pergunta de associar o chamado ao usuário, se ela estiver na tela.

    Uma pergunta com outro texto não é respondida: a rotina pára. Devolve True se clicou.
    """
    for alvo in alvos:
        for frame in _frames(alvo):
            dialogos = frame.locator(SEL_DIALOGO).filter(visible=True).all()
            if not dialogos:
                # Modal sem role/classe padrão ("Atenção - Deseja associar esta atividade ao seu usuário?"): acha pelo texto.
                por_texto = frame.locator("div").filter(has_text=TEXTO_ASSOCIAR_ATIVIDADE).filter(
                    has=frame.get_by_role("button", name=NOME_SIM)).filter(visible=True)
                dialogos = [por_texto.last] if por_texto.count() else []
            for dialogo in dialogos:
                sim = dialogo.get_by_role("button", name=NOME_SIM).or_(dialogo.get_by_text(NOME_SIM)).filter(visible=True)
                if not sim.count():
                    continue
                texto = dialogo.inner_text(timeout=5000)
                if not TEXTO_CONFIRMACAO.search(texto):
                    raise SoftExpertErro(
                        "Apareceu uma confirmação que não é a de associar o chamado ao usuário; nada foi clicado.",
                        MOTIVO_CONFIRMACAO_INESPERADA,
                    )
                if respondidas:
                    # O diálogo ainda pode estar fechando logo depois do Sim; só é erro se persistir ou voltar.
                    if time.time() - respondidas[0] < GRACA_CONFIRMACAO_S:
                        return False
                    raise SoftExpertErro(
                        "A confirmação de associar o chamado voltou depois do Sim; nada foi clicado de novo.",
                        MOTIVO_CONFIRMACAO_INESPERADA,
                    )
                # anotado logo antes do click: uma falha depois dele nunca leva a um segundo Sim
                clicar(sim, "Confirmação de associar o chamado", lambda: respondidas.append(time.time()))
                _log("Confirmação de associar o chamado ao usuário: Sim.")
                return True
    return False


def _tratar_dialogo_nativo(respondidas: List[float]) -> Callable[[Any], None]:
    """``window.confirm`` do SoftExpert: aceita só a pergunta de associar; qualquer outra é recusada."""
    def tratar(dialogo: Any) -> None:
        try:
            if dialogo.type == "confirm" and TEXTO_CONFIRMACAO.search(dialogo.message or "") and not respondidas:
                respondidas.append(time.time())
                _log("Confirmação de associar o chamado ao usuário: Sim.")
                dialogo.accept()
            else:
                dialogo.dismiss()
        except Exception:
            pass

    return tratar


def _clicar_icone_executar(page: "Page", linha: "Locator", numero: str) -> None:
    """Clica no ✓ do cartão, mas só depois de a dica mostrar "Executar" (o ícone não tem texto nem nome)."""
    linha.hover()
    botao = linha.locator(SEL_GRUPO_ACOES).first.locator("button").first
    botao.hover()
    dica = page.get_by_text(NOME_EXECUTAR).filter(visible=True)
    if not _esperar(page, lambda: dica.count(), ESPERA_BOTAO_MS):  # nada clicado ainda: pode refazer do zero
        raise EtapaInstavelSX(f"{numero}: o ícone da linha não mostrou a dica Executar; nada foi clicado.")
    _conferir_linha(linha, numero)
    clicar(botao, "Executar")


def _abrir_formulario(context: "BrowserContext", page: "Page", linha: "Locator", numero: str) -> "Page":
    """Executar > Registro de Chamados; devolve a janela (PHP) ou a própria aba que mostra o formulário pronto."""
    novas: List["Page"] = []
    respondidas: List[float] = []
    tratar = _tratar_dialogo_nativo(respondidas)

    def nova_janela(janela: "Page") -> None:
        novas.append(janela)
        janela.on("dialog", tratar)

    context.on("page", nova_janela)
    page.on("dialog", tratar)
    try:
        _rotinas().definir_pagina_ativa_para_recuperacao(page)

        def _recuperar_janela() -> None:
            # Default não serve aqui: fecha janelas PHP de tentativas anteriores antes de refazer do zero.
            for janela in novas:
                try:
                    if not janela.is_closed():
                        janela.close()
                except Exception:
                    pass
            novas.clear()
            # respondidas não é limpa: já ter clicado Sim em associar o chamado vale para todas as tentativas.
            try:
                page.keyboard.press("Escape")
            except Exception:
                pass
            time.sleep(1)

        def _etapa() -> "Page":
            try:
                _conferir_linha(linha, numero)
                if linha.locator(SEL_GRUPO_ACOES).count():
                    _clicar_icone_executar(page, linha, numero)  # interface atual: o ✓ já abre o formulário
                else:
                    linha.click(timeout=15_000)
                    executar = page.get_by_role("button", name=NOME_EXECUTAR).filter(visible=True)
                    if not _esperar(page, lambda: executar.count() and executar.first.is_enabled(), ESPERA_ABERTURA_MS):
                        raise EtapaInstavelSX(f"{numero}: o botão Executar não ficou disponível depois de selecionar a linha.")
                    _conferir_linha(linha, numero)
                    clicar(executar, "Executar")
                    item = page.get_by_role("menuitem", name=NOME_REGISTRO).or_(page.get_by_text(NOME_REGISTRO)).filter(visible=True)
                    if not _esperar(page, lambda: item.count(), ESPERA_ABERTURA_MS):
                        raise EtapaInstavelSX(f"{numero}: o item Registro de Chamados não apareceu no menu Executar.")
                    _conferir_linha(linha, numero)
                    clicar(item, "Registro de Chamados")

                def formulario() -> Optional["Page"]:
                    candidatos = [janela for janela in novas if not janela.is_closed()] + [page]
                    for candidato in candidatos:
                        if tela_de_login(candidato):
                            raise SessaoExpirada(f"{numero}: o SoftExpert pediu o login ao abrir o Registro de Chamados.")
                    if _responder_confirmacao(candidatos, respondidas):
                        return None
                    for candidato in candidatos:
                        lista_na_tela = candidato is page and _visivel(page.locator(SEL_LISTA))
                        if not lista_na_tela and _formulario_visivel(candidato):
                            return candidato
                    return None

                resultado = _esperar(page, formulario, ESPERA_ABERTURA_MS)
                if resultado is None:
                    mensagem = f"{numero}: o formulário do Registro de Chamados não abriu em {ESPERA_ABERTURA_MS // 1000} s."
                    if respondidas:
                        # Já respondeu Sim a associar o chamado: refazer do zero arriscaria clicar de novo.
                        raise SoftExpertErro(mensagem)
                    raise EtapaInstavelSX(mensagem)
                return resultado  # type: ignore[no-any-return]
            except SoftExpertErro as erro:
                if respondidas and isinstance(erro, _rotinas().EtapaInstavel):
                    # Já respondeu Sim a associar o chamado: refazer do zero arriscaria clicar de novo.
                    raise SoftExpertErro(str(erro)) from erro
                raise
            except Exception as erro:
                if respondidas:
                    raise SoftExpertErro(_so_tipo(erro)) from erro
                raise EtapaInstavelSX(_so_tipo(erro)) from erro

        return _rotinas().etapa_resiliente(  # type: ignore[no-any-return]
            _etapa, f"{numero}: abrir Registro de Chamados", recuperar=_recuperar_janela
        )
    except BaseException:
        # Falha ou cancelamento antes do formulário: não deixa a janela PHP aberta.
        for janela in novas:
            try:
                if not janela.is_closed():
                    janela.close()
            except Exception:
                pass
        raise
    finally:
        context.remove_listener("page", nova_janela)
        page.remove_listener("dialog", tratar)
        for janela in novas:
            try:
                janela.remove_listener("dialog", tratar)
            except Exception:
                pass


def _fechar_formulario(context: "BrowserContext", page: "Page", formulario: Optional["Page"]) -> None:
    """Fecha só a janela PHP aberta pela rotina; no modo mesma aba, volta para a lista."""
    if formulario is None:
        return
    try:
        if formulario is not page:
            if not formulario.is_closed():
                formulario.close()
        else:
            page.goto(SOFTEXPERT_URL, wait_until="domcontentloaded", timeout=_rotinas().CARREGAMENTO_MS)
            _aguardar_lista(page)
    except Exception as erro:
        _log(f"Aviso: não foi possível fechar o formulário do chamado ({type(erro).__name__}).")


def _conferir(formulario: "Page", numero: str, texto_linha: str) -> str:
    """Confere número e título do formulário aberto com os da lista; devolve o título lido."""
    lido = _ler_campo(formulario, "numero")
    cabecalho = _cabecalho(formulario) if not lido else {}
    if extrair_numeros(lido or cabecalho["numero"])[:1] != [numero]:
        raise ChamadoNaoConfere(
            f"{numero}: o formulário aberto é de outro chamado ({extrair_numeros(lido or cabecalho['numero']) or 'sem número'}).",
            MOTIVO_NUMERO_NAO_CONFERE,
        )
    titulo = _ler_campo(formulario, "titulo") if lido else cabecalho["titulo"]
    if not titulo_confere(titulo, texto_linha):
        raise ChamadoNaoConfere(
            f"{numero}: o título do formulário não corresponde ao da lista.", MOTIVO_TITULO_NAO_CONFERE
        )
    return titulo


def _cabecalho(formulario: "Page") -> Dict[str, str]:
    """Número, título e Solicitante do cabeçalho da janela; o Registro de Chamados vem em branco nos chamados criados pela API."""
    campos = {"numero": "", "titulo": "", "solicitante": ""}
    for frame in _frames(formulario):
        try:
            bruto = str(frame.evaluate("document.body ? document.body.innerText.slice(0, 600) : ''") or "")
            texto = "".join(c for c in unicodedata.normalize("NFKD", bruto) if not unicodedata.combining(c))  # mantém as quebras de linha
        except Exception:
            continue  # frame em navegação
        achado = re.search(r"execucao de atividade\s*\n\s*(UTIC-\d{4}-\d+)\s*-\s*([^\n]+)", texto, re.IGNORECASE)
        if achado and not campos["numero"]:
            campos["numero"], campos["titulo"] = achado.group(1), achado.group(2).strip()
        # Só o cabeçalho da atividade (Iniciador, depois Solicitante, com iniciais opcionais entre eles); o rótulo dos formulários não vale.
        quem = re.search(
            r"^iniciador[ \t]*\n[^\n]+\n(?:[^\n]{1,3}\n)?solicitante[ \t]*\n[ \t]*([^\n]+)", texto, re.IGNORECASE | re.MULTILINE
        )
        if quem and "prazo desta atividade" in texto.lower() and not campos["solicitante"]:
            lido = quem.group(1).strip()
            campos["solicitante"] = "" if lido.lower().startswith("prazo desta") else lido
    return campos


def _conferir_finalizacao(formulario: "Page", numero: str, texto_linha: str) -> str:
    """Como ``_conferir``; com o "N° do chamado" em branco confere pelo cabeçalho. Devolve o Solicitante lido."""
    cabecalho = _cabecalho(formulario)
    if _ler_campo(formulario, "numero"):
        _conferir(formulario, numero, texto_linha)
    elif extrair_numeros(cabecalho["numero"])[:1] != [numero] or not titulo_confere(cabecalho["titulo"], texto_linha):
        raise ChamadoNaoConfere(
            f"{numero}: o formulário aberto é de outro chamado ({cabecalho['numero'] or 'sem número'}).",
            MOTIVO_NUMERO_NAO_CONFERE,
        )
    return _ler_campo(formulario, "solicitante") or cabecalho["solicitante"]


def _extrair_uma_vez(context: "BrowserContext", page: "Page", numero: str) -> ChamadoSoftExpert:
    _log(f"{numero}: abrindo o chamado.")
    page.goto(SOFTEXPERT_URL, wait_until="domcontentloaded", timeout=_rotinas().CARREGAMENTO_MS)
    _aguardar_lista(page)
    localizado = _localizar_chamado(page, numero)
    if localizado is None:
        raise ChamadoNaoEncontrado(f"{numero}: não está na lista da central de tarefas.")
    item, linha = localizado
    formulario: Optional["Page"] = None
    try:
        formulario = _abrir_formulario(context, page, linha, numero)
        _aguardar_estavel(formulario)
        _abrir_aba_registro(formulario)
        titulo = _conferir(formulario, numero, item.texto)
        campos = {chave: _ler_campo(formulario, chave) for chave in ("descricao", "solicitante", "habilitada_em")}
        # Na interface atual o "Habilitada em" não está no formulário: vem do cartão da lista.
        campos["habilitada_em"] = campos["habilitada_em"] or habilitada_da_lista(item.texto)
        campos["solicitante"] = campos["solicitante"] or _cabecalho(formulario)["solicitante"]
        for tentativa in range(1, RELEITURAS_CAMPOS + 1):
            # Chamado criado pela API vem com o Registro em branco: descrição vazia é o normal, não vale reler.
            sem_registro = _sem_acentos(campos["solicitante"]) == SOLICITANTE_SEM_EMAIL
            if all(valor for chave, valor in campos.items() if not (sem_registro and chave == "descricao")):
                break
            formulario.wait_for_timeout(ESPERA_RELEITURA_MS)
            _aguardar_estavel(formulario)
            _log(f"{numero}: relendo campos vazios ({tentativa}/{RELEITURAS_CAMPOS}).")
            campos = {chave: _ler_campo(formulario, chave) or campos[chave] for chave in campos}
            # Depois de uma releitura o título/número ainda precisam ser os do chamado escolhido.
            _conferir(formulario, numero, item.texto)
        _log(f"{numero}: consultando Atendimento - Chamados TI para ler os detalhes concluídos.")
        detalhes_atendimento = _ler_detalhes_atendimento(formulario, numero)
        return ChamadoSoftExpert(
            numero=chave_do_numero(numero),
            titulo=titulo,
            descricao=campos["descricao"],
            solicitante=campos["solicitante"],
            habilitada_em=campos["habilitada_em"],
            detalhes_atendimento_realizado=detalhes_atendimento,
        )
    finally:
        _fechar_formulario(context, page, formulario)


def extrair_chamado(context: "BrowserContext", page: "Page", numero: str) -> ChamadoSoftExpert:
    """Lê um chamado: Executar > Registro de Chamados, janela PHP, confirmação, conferência e campos.

    ``page`` é a aba da central de tarefas. Levanta ``ChamadoNaoConfere``, ``ChamadoNaoEncontrado``,
    ``SessaoExpirada`` ou ``SoftExpertErro``; nenhum deles deixa janela PHP aberta.
    """
    numero = chave_do_numero(numero)
    try:
        return _extrair_uma_vez(context, page, numero)
    except SoftExpertErro:
        _rotinas().registrar_erro(page, ORIGEM)
        raise


# ---------------------------------------------------------------------------------------------
# Finalização do chamado: ÚNICA exceção de escrita (autorizada pelo usuário em 30/10/2026)
# ---------------------------------------------------------------------------------------------
# Só ``finalizar_chamado`` chama o que está abaixo. Valores e rótulos vêm do passo a passo do usuário.

CATEGORIA_SOLUCAO = "Infraestrutura"
SOLUCAO = "Rede e conectividade"
EQUIPE_ATENDIMENTO = "UTIC - N1"
SOLICITANTE_SEM_EMAIL = "api sebrae"  # comparado com ``_sem_acentos``
ROTULO_CATEGORIA = "Selecione a Categoria de Solução"
ROTULO_SOLUCAO = "Selecione a Solução"
ROTULO_DETALHES = "Detalhes do Atendimento Realizado"
ROTULO_EMAIL = "Enviar Detalhes por e-mail ao solicitante"
ROTULO_EQUIPE = "Selecione a Equipe"
ROTULO_SECAO_EQUIPE = "Alterar Equipe de Atendimento"
NOME_ANEXO = re.compile(r"^\s*Anexos?\s*(\(\d+\))?\s*$", re.IGNORECASE)
NOME_FINALIZAR = re.compile(r"^\s*Finalizar\s*$", re.IGNORECASE)
NOME_ENVIAR_ANEXO = re.compile(r"^\s*Enviar\s*$", re.IGNORECASE)
# O "+" real do Anexo (visto em 08/11/2026) é <button id="btnInsertAttach"> só com o ícone seicon-plus, sem title nem texto.
SEL_INCLUIR = "#btnInsertAttach, [title='Incluir'], [aria-label='Incluir'], [data-original-title='Incluir']"
# O "+" abre o modal "Anexo" (Upload, ARQUIVO, NOME, Cancelar, Enviar); só o Enviar dele grava. A área "Arraste um arquivo"
# da grade tem outro <input type=file> que sobe o arquivo na hora, sem Enviar: nunca usar (08/11/2026).
SEL_MODAL_ANEXO = ".rctModal"
TEXTO_FINALIZAR = re.compile(r"finaliz|conclu", re.IGNORECASE)
ESPERA_ANEXO_MS = 30_000
ESPERA_FINALIZAR_MS = 30_000

# Marca (data-sebrae-alvo) o controle que acompanha um rótulo. ``quer`` = 'checkbox' ou 'campo'.
# Só considera controles editáveis: o rótulo "Detalhes do Atendimento Realizado" também existe no
# atendimento anterior, somente leitura, que nunca é escolhido.
ACHAR_CONTROLE_JS = r"""
([rotulo, marca, quer]) => {
  const norm = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').replace(/[\s:*]+$/g, '').trim().toLowerCase();
  const visivel = (el) => el.getClientRects().length > 0;
  const alvo = norm(rotulo);
  document.querySelectorAll('[data-sebrae-alvo="' + marca + '"]').forEach((e) => e.removeAttribute('data-sebrae-alvo'));
  const rotulos = Array.from(document.querySelectorAll('label,span,div,td,th,p,strong,b,legend,h1,h2,h3,h4,h5,h6'))
    .filter((el) => visivel(el) && norm(el.innerText) === alvo && !Array.from(el.children).some((c) => norm(c.innerText) === alvo));
  const ehCheckbox = (c) => c.tagName === 'INPUT' && c.type === 'checkbox';
  const SEL = 'select,textarea,input:not([type=hidden]),[role=combobox],.select2-container';
  const todos = Array.from(document.querySelectorAll(SEL)).filter((c) =>
    visivel(c) && !(c.parentElement && c.parentElement.closest('.select2-container')));
  const candidatos = todos.filter((c) => quer === 'checkbox' ? (ehCheckbox(c) && !c.disabled) : (!ehCheckbox(c) && !c.readOnly && !c.disabled));
  for (const el of rotulos) {
    let c = el.control || (el.getAttribute('for') ? document.getElementById(el.getAttribute('for')) : null);
    if (c && quer === 'campo' && c.tagName === 'SELECT' && !visivel(c)) {
      const par = c.nextElementSibling;
      c = par && par.classList.contains('select2-container') ? par : c;  // select2: o <select> real fica oculto
    }
    if (!c && quer === 'checkbox') {
      const ant = el.previousElementSibling;
      if (ant && ehCheckbox(ant)) c = ant;
    }
    if (!c && quer === 'checkbox') {
      // No SoftExpert a caixa vem ANTES do rótulo, no mesmo bloco: sobe até achar um bloco com exatamente uma caixa
      // editável (nunca a seguinte, que é de outro campo, como "Realizar mudança (GMUD)").
      for (let p = el.parentElement, n = 0; p && n < 4 && !c; p = p.parentElement, n++) {
        const dentro = candidatos.filter((x) => p.contains(x));
        if (dentro.length > 1) break;
        if (dentro.length === 1) c = dentro[0];
      }
    }
    if (!c) {
      // Campo: o PRIMEIRO controle depois do rótulo; se ele for somente leitura, o rótulo é de outro campo.
      c = (quer === 'checkbox' ? candidatos : todos).find((x) =>
        (el.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING) && !el.contains(x));
    }
    if (!c || !candidatos.includes(c)) continue;
    c.setAttribute('data-sebrae-alvo', marca);
    if (ehCheckbox(c)) return 'checkbox';
    if (c.tagName === 'SELECT') return 'select';
    if (c.tagName === 'TEXTAREA') return 'textarea';
    if (c.classList.contains('select2-container') || c.getAttribute('role') === 'combobox' || c.getAttribute('aria-haspopup')) return 'dropdown';
    return 'input';
  }
  return '';
}
"""


def _achar_controle(page: "Page", rotulo: str, marca: str, quer: str = "campo") -> tuple:
    """(frame, locator, tipo) do controle que acompanha ``rotulo``; ``SoftExpertErro`` se não existir."""
    def procurar() -> Any:
        for frame in _frames(page):
            try:
                tipo = frame.evaluate(ACHAR_CONTROLE_JS, [rotulo, marca, quer])
            except Exception:
                continue  # frame em navegação
            if tipo:
                return frame, frame.locator(f"[data-sebrae-alvo='{marca}']").first, tipo
        return None

    achado = _esperar(page, procurar, ESPERA_ESTAVEL_MS)
    if not achado:
        raise SoftExpertErro(f"O campo {rotulo!r} não apareceu no formulário de atendimento.")
    return achado


def _ir_para_menu(page: "Page", nome: "re.Pattern[str]", descricao: str) -> None:
    """Clica em um item do menu lateral (aba/link/botão/texto) que seja o único visível com esse nome."""
    _rotinas().definir_pagina_ativa_para_recuperacao(page)

    def _etapa() -> None:
        for frame in _frames(page):
            candidatos = (
                frame.get_by_role("tab", name=nome),
                frame.get_by_role("menuitem", name=nome),
                frame.get_by_role("link", name=nome),
                frame.get_by_role("button", name=nome),
                frame.get_by_text(nome),
            )
            for candidato in candidatos:
                try:
                    visiveis = candidato.filter(visible=True)
                    if visiveis.count() != 1:
                        continue
                    clicar(visiveis, descricao)
                except SoftExpertErro:
                    raise
                except Exception:
                    continue
                _aguardar_estavel(page)
                return
        raise EtapaInstavelSX(f"O item de menu {descricao!r} não ficou disponível.")

    _rotinas().etapa_resiliente(_etapa, f"Ir para o menu {descricao}")


def _ler_controle(locator: "Locator", tipo: str) -> Any:
    if tipo == "checkbox":
        return _ler_caixa(locator)
    if tipo in ("textarea", "input"):
        return locator.input_value()
    if tipo == "select":
        return locator.evaluate("(e) => Array.from(e.selectedOptions).map((o) => o.text).join(' ')")
    return locator.inner_text(timeout=5000)


def _selecionado(locator: "Locator", tipo: str, valor: str) -> bool:
    return _sem_acentos(valor) in _sem_acentos(str(_ler_controle(locator, tipo)))


def _definir_selecao(page: "Page", rotulo: str, valor: str, marca: str) -> None:
    """Escolhe ``valor`` em um select nativo ou em um dropdown estilo select2 e confere o texto escolhido."""
    _rotinas().definir_pagina_ativa_para_recuperacao(page)

    def _etapa() -> None:
        try:
            frame, controle, tipo = _achar_controle(page, rotulo, marca)
            controle.scroll_into_view_if_needed(timeout=5000)
            if tipo == "select":
                controle.select_option(label=valor, timeout=5000)
            elif tipo == "dropdown":
                clicar(controle, rotulo)
                busca = frame.locator(".select2-search__field, input[type='search']").filter(visible=True)
                if busca.count():
                    busca.first.fill(valor)
                exato = re.compile(rf"^\s*{re.escape(valor)}\s*$", re.IGNORECASE)
                opcao = frame.get_by_role("option", name=exato).filter(visible=True)
                if not _esperar(page, lambda: opcao.count(), ESPERA_BOTAO_MS):
                    raise EtapaInstavelSX(f"{rotulo}: a opção {valor!r} não apareceu na lista.")
                clicar(opcao, f"{rotulo}: {valor}")
            elif tipo == "input":
                # Campo de pesquisa do SoftExpert ("Clique aqui para pesquisar"): a lista abre ao clicar e os itens são divs sem role=option.
                clicar(controle, rotulo)
                exato = re.compile(rf"^\s*{re.escape(valor)}\s*$", re.IGNORECASE)
                opcao = frame.locator("[role=listbox] [data-test-selector^='rctSelectItem']").filter(has_text=exato).filter(visible=True)
                if not _esperar(page, lambda: opcao.count() == 1, ESPERA_BOTAO_MS):
                    raise EtapaInstavelSX(f"{rotulo}: a opção {valor!r} não apareceu na lista.")
                clicar(opcao, f"{rotulo}: {valor}")
            else:
                raise SoftExpertErro(f"{rotulo}: tipo de campo não suportado ({tipo}).")
            if not _esperar(page, lambda: _selecionado(controle, tipo, valor), ESPERA_BOTAO_MS):
                raise EtapaInstavelSX(f"{rotulo}: o valor escolhido não é o pretendido.")
        except SoftExpertErro:
            raise
        except Exception as erro:
            raise EtapaInstavelSX(_so_tipo(erro)) from erro

    _rotinas().etapa_resiliente(_etapa, f"Selecionar {rotulo}: {valor}")


def _normaliza_quebras(texto: str) -> str:
    return texto.replace("\r\n", "\n").replace("\r", "\n").strip()


# O checkbox do SoftExpert não usa ``input.checked`` (fica sempre falso): o estado vai no atributo ``value`` e na
# classe do <span> irmão, e só o clique nesse <span> alterna. ``null`` = checkbox comum.
ESTADO_CAIXA_JS = r"""
(e) => {
  const s = e.nextElementSibling;
  const c = s ? s.className : '';
  if (/_checked_/.test(c)) return true;
  if (/_unchecked_/.test(c)) return false;
  return null;
}
"""


def _ler_caixa(caixa: "Locator") -> bool:
    """Estado real do checkbox (o do app, não o ``checked`` do input)."""
    estilizada = caixa.evaluate(ESTADO_CAIXA_JS)
    return caixa.is_checked() if estilizada is None else bool(estilizada)


def _marcar_caixa(caixa: "Locator", marcado: bool) -> None:
    """Marca/desmarca o checkbox e confere o estado final; nunca passa por ``clicar`` (o rótulo contém "Enviar")."""
    # Sem retry: reclicar desfaz a marcação.
    if _ler_caixa(caixa) == marcado:
        return
    if caixa.evaluate(ESTADO_CAIXA_JS) is None:
        caixa.set_checked(marcado, force=True, timeout=5000)
    else:
        # Um único clique no <span> (parte do controle, cobre o input); clicar duas vezes desfaria a marcação.
        sinal = caixa.locator("xpath=following-sibling::span[1]")
        try:
            sinal.click(timeout=3000)
        except Exception:
            sinal.click(force=True, timeout=3000)
        for _ in range(10):
            if _ler_caixa(caixa) == marcado:
                return
            caixa.page.wait_for_timeout(300)
    if _ler_caixa(caixa) != marcado:
        raise SoftExpertErro(f"Não consegui {'marcar' if marcado else 'desmarcar'} {ROTULO_EMAIL!r}.")


def _preencher_atendimento(page: "Page", descricao: str, enviar_email: bool) -> None:
    _definir_selecao(page, ROTULO_CATEGORIA, CATEGORIA_SOLUCAO, "categoria")
    _aguardar_estavel(page)  # a lista de soluções depende da categoria
    _definir_selecao(page, ROTULO_SOLUCAO, SOLUCAO, "solucao")
    _, detalhes, _tipo = _achar_controle(page, ROTULO_DETALHES, "detalhes")
    detalhes.fill(descricao, timeout=5000)
    _, caixa, _tipo = _achar_controle(page, ROTULO_EMAIL, "email", quer="checkbox")
    _marcar_caixa(caixa, enviar_email)
    for frame in _frames(page):  # a equipe fica mais abaixo na tela
        try:
            secao = frame.get_by_text(ROTULO_SECAO_EQUIPE, exact=True).filter(visible=True)
            if secao.count():
                secao.first.scroll_into_view_if_needed(timeout=5000)
                break
        except Exception:
            continue
    _definir_selecao(page, ROTULO_EQUIPE, EQUIPE_ATENDIMENTO, "equipe")


def _ler_atendimento(page: "Page", descricao: str, enviar_email: bool) -> Dict[str, Any]:
    """Relê os cinco campos e exige que sejam os valores pretendidos; devolve o que foi lido."""
    lidos: Dict[str, Any] = {}
    esperados: Dict[str, Any] = {
        "categoria": (ROTULO_CATEGORIA, CATEGORIA_SOLUCAO, "campo"),
        "solucao": (ROTULO_SOLUCAO, SOLUCAO, "campo"),
        "detalhes": (ROTULO_DETALHES, descricao, "campo"),
        "email": (ROTULO_EMAIL, enviar_email, "checkbox"),
        "equipe": (ROTULO_EQUIPE, EQUIPE_ATENDIMENTO, "campo"),
    }
    for chave, (rotulo, esperado, quer) in esperados.items():
        _, controle, tipo = _achar_controle(page, rotulo, chave, quer=quer)
        lido = _ler_controle(controle, tipo)
        if chave == "detalhes":
            ok = _normaliza_quebras(str(lido)) == _normaliza_quebras(descricao)
        elif chave == "email":
            ok = bool(lido) == bool(esperado)
        else:
            ok = _sem_acentos(str(esperado)) in _sem_acentos(str(lido))
        if not ok:
            raise SoftExpertErro(f"{rotulo}: o valor lido não é o pretendido; nada foi finalizado.")
        lidos[chave] = lido
    return lidos


def _botao_unico(
    page: "Page", montar: Callable[["Frame"], "Locator"], descricao: str, *, espera_ms: int = 0,
) -> "Locator":
    """O único botão visível que ``montar`` acha em todos os frames; zero ou mais de um é falha."""
    def procurar() -> Any:
        achados: List["Locator"] = []
        for frame in _frames(page):
            try:
                candidato = montar(frame).filter(visible=True)
                achados.extend(candidato.nth(i) for i in range(candidato.count()))
            except Exception:
                continue
        if len(achados) > 1:
            raise SoftExpertErro(f"{descricao}: esperado exatamente 1 botão, encontrados {len(achados)}; nada foi clicado.")
        return achados[0] if achados else None

    botao = _esperar(page, procurar, espera_ms) if espera_ms else procurar()
    if botao is None:
        raise SoftExpertErro(f"{descricao}: esperado exatamente 1 botão, encontrados 0; nada foi clicado.")
    return botao


def _conteiner_do_upload(frame: "Frame", nome_pdf: str) -> "Locator":
    """O modal "Anexo" visível com o botão Enviar (``nome_pdf`` fica no campo ARQUIVO; ver ``_arquivo_no_modal``)."""
    return (
        frame.locator(SEL_MODAL_ANEXO)
        .filter(has=frame.get_by_role("button", name=NOME_ENVIAR_ANEXO))
        .filter(visible=True)
    )


def _arquivo_no_modal(frame: "Frame", nome_pdf: str) -> bool:
    """O campo ARQUIVO do modal "Anexo" mostra ``nome_pdf`` (o nome fica no valor do campo, não no texto)."""
    campos = frame.locator(f"{SEL_MODAL_ANEXO} input:not([type='file'])").filter(visible=True)
    return any(campos.nth(i).input_value(timeout=1000).strip() == nome_pdf for i in range(campos.count()))


def _rotulo_pdf(pdf: Path) -> str:
    """LGPD (05/12/2026): o nome do arquivo pode trazer nome de pessoa; log e mensagens levam só "PDF" e o tamanho em bytes."""
    try:
        return f"PDF ({pdf.stat().st_size} bytes)"
    except OSError:
        return "PDF"


def _anexar_pdf(page: "Page", pdf: Path, escritas: List[str]) -> None:
    """Anexo > "+" (Incluir) > modal "Anexo" > arquivo no campo ARQUIVO > Enviar do modal > espera o modal fechar."""
    _ir_para_menu(page, NOME_ANEXO, "Anexo")
    incluir = _botao_unico(
        page,
        lambda f: f.locator(SEL_INCLUIR).or_(f.get_by_role("button", name=re.compile(r"^\s*\+\s*$"))),
        "Incluir anexo",
        espera_ms=ESPERA_BOTAO_MS,
    )
    def _etapa() -> None:
        escolhidos: List[Any] = []

        def guardar(seletor: Any) -> None:
            escolhidos.append(seletor)

        page.on("filechooser", guardar)
        try:
            try:
                clicar(incluir, "Incluir anexo")

                def entrada_de_arquivo() -> Any:
                    for frame in _frames(page):  # só o campo do modal; o da grade sobe sem Enviar
                        if not frame.locator(SEL_MODAL_ANEXO).filter(visible=True).count():
                            continue
                        alvo = frame.locator(f"{SEL_MODAL_ANEXO} input[type='file']")
                        if alvo.count() == 1:
                            return alvo
                    return None

                alvo = _esperar(page, entrada_de_arquivo, ESPERA_BOTAO_MS)
                if alvo is None and escolhidos:
                    # O seletor nativo viria do campo da grade, que sobe sem Enviar: nunca usar o que ele captura.
                    raise SoftExpertErro("Anexo: o + abriu o seletor de arquivo em vez do modal Anexo; nada foi anexado.")
                if alvo is None:
                    raise EtapaInstavelSX("Anexo: o modal com o campo de arquivo não apareceu depois do +.")
                alvo.set_input_files(str(pdf))
            except SoftExpertErro:
                raise
            except Exception as erro:
                raise EtapaInstavelSX(_so_tipo(erro)) from erro
        finally:
            page.remove_listener("filechooser", guardar)

    _rotinas().etapa_resiliente(_etapa, "Incluir anexo")

    def frame_do_item() -> Any:
        return next((f for f in _frames(page) if _arquivo_no_modal(f, pdf.name)), None)

    achado = _esperar(page, frame_do_item, ESPERA_ANEXO_MS)
    if achado is None:
        raise SoftExpertErro("Anexo: o PDF não apareceu no campo ARQUIVO do modal; nada foi enviado.")
    # O Enviar do upload é o do modal "Anexo"; qualquer outro "Enviar" da página fica de fora.
    enviar = _conteiner_do_upload(achado, pdf.name).get_by_role("button", name=NOME_ENVIAR_ANEXO).filter(visible=True)
    if enviar.count() != 1:
        raise SoftExpertErro(f"Anexo: esperado 1 botão Enviar junto do PDF, achei {enviar.count()}; nada foi clicado.")
    try:
        _rotinas().aguardar_estabilidade_pre_clique(lambda: enviar.count() == 1, "Enviar anexo")
    except _rotinas().RotinaErro as erro:
        raise SoftExpertErro(str(erro)) from erro
    with _liberar_escrita("enviar"):  # "anexo" anotado logo antes do click: se ele falhar depois de enviar, o PDF não sobe de novo
        clicar(enviar, "Enviar anexo", lambda: escritas.append("anexo"))
    _log(f"Anexo {_rotulo_pdf(pdf)}: Enviar clicado; aguardando concluir.")

    def concluido() -> bool:
        return not _visivel(_conteiner_do_upload(achado, pdf.name))

    if not _esperar(page, concluido, ESPERA_ANEXO_MS):
        raise SoftExpertErro(f"Anexo: o envio do PDF não terminou em {ESPERA_ANEXO_MS // 1000} s; nada foi finalizado.")


def _tratar_dialogo_finalizar(inesperados: List[str]) -> Callable[[Any], None]:
    """``window.confirm`` depois do Finalizar: aceita só texto de finalização; qualquer outro é recusado."""
    def tratar(dialogo: Any) -> None:
        try:
            if dialogo.type == "beforeunload" or (
                dialogo.type in ("confirm", "alert") and TEXTO_FINALIZAR.search(dialogo.message or "")
            ):
                dialogo.accept()
            else:
                inesperados.append(dialogo.message or "")
                dialogo.dismiss()
        except Exception:
            pass

    return tratar


def _confirmar_modal_finalizar(janela: "Page", confirmado: Optional[List[bool]] = None) -> bool:
    """Modal HTML de confirmação do Finalizar: clica Sim/Confirmar só se o texto falar de finalizar.

    ``confirmado[0]`` vira True logo ANTES do clique: uma exceção depois dele nunca leva a um segundo Sim."""
    for frame in _frames(janela):
        for dialogo in frame.locator(SEL_DIALOGO).filter(visible=True).all():
            sim = dialogo.get_by_role("button", name=NOME_SIM).filter(visible=True)
            if not sim.count():
                continue
            texto = dialogo.inner_text(timeout=5000)
            if not TEXTO_FINALIZAR.search(texto):
                raise SoftExpertErro(
                    "Apareceu uma confirmação inesperada depois do Finalizar; nada foi clicado.",
                    MOTIVO_CONFIRMACAO_INESPERADA,
                )
            try:
                _rotinas().aguardar_estabilidade_pre_clique(lambda: sim.count() > 0, "Confirmação de finalizar")
            except _rotinas().RotinaErro as erro:
                # Sem isto, _esperar (chamado por _clicar_finalizar) trata RotinaErro genérica como "ainda não"
                # e engole o aborto do guard, repetindo a checagem até estourar o prazo sem nunca confirmar.
                raise SoftExpertErro(str(erro)) from erro
            def marcar() -> None:
                if confirmado is not None:
                    confirmado[0] = True

            clicar(sim, "Confirmação de finalizar", marcar)
            _log("Confirmação do Finalizar: Sim.")
            return True
    return False


def _clicar_finalizar(page: "Page", janela: "Page", numero: str, escritas: List[str]) -> None:
    """Clica o único Finalizar da janela, responde a confirmação e espera a janela fechar (ou a página mudar)."""
    botao = _botao_unico(janela, lambda f: f.get_by_role("button", name=NOME_FINALIZAR), "Finalizar")
    inesperados: List[str] = []
    tratar = _tratar_dialogo_finalizar(inesperados)
    janela.on("dialog", tratar)
    try:
        # O botão é resolvido na hora do clique: se a janela passou a mostrar outro chamado, não clica.
        # Cabeçalho ilegível não bloqueia (só foi visto no site real na visão Registro); o número já foi conferido antes.
        def pronto() -> bool:
            return extrair_numeros(_cabecalho(janela)["numero"])[:1] in ([], [numero]) and botao.is_enabled()

        try:
            _rotinas().aguardar_estabilidade_pre_clique(pronto, f"Finalizar ({numero} no cabeçalho da janela)")
        except _rotinas().RotinaErro as erro:
            raise SoftExpertErro(str(erro)) from erro
        # "finalizar" anotado logo antes do click: o clique que fecha a janela pode levantar erro depois de finalizar
        with _liberar_escrita("finalizar"):
            clicar(botao, "Finalizar", lambda: escritas.append("finalizar"))
        _log("Finalizar clicado.")
        confirmado = [False]

        def andou() -> bool:
            if inesperados:
                raise SoftExpertErro(
                    "Confirmação inesperada depois do Finalizar; recusada.",
                    MOTIVO_CONFIRMACAO_INESPERADA,
                )
            if janela.is_closed():
                return True
            # A guarda do modal vem antes da saída cedo: modal estranho sobre a lista é "incerto", nunca "ok".
            if not confirmado[0] and _confirmar_modal_finalizar(janela, confirmado):
                return False
            if (
                janela is page and _visivel(page.locator(SEL_LISTA)) and not _formulario_visivel(page)
                and not any(_visivel(frame.locator(SEL_DIALOGO)) for frame in _frames(page))
            ):
                return True  # mesma aba: a própria aplicação voltou para a lista, sem diálogo aberto
            return False

        if not _esperar(page, andou, ESPERA_FINALIZAR_MS):
            mesma_aba = janela is page
            modo, sem = ("mesma aba", "sem voltar à lista") if mesma_aba else ("janela", "sem a janela fechar")
            sim = "clicado" if confirmado[0] else "não clicado"
            _log(
                f"{numero}: espera do Finalizar chegou ao limite de {ESPERA_FINALIZAR_MS // 1000} s "
                f"{sem} ({modo}; Sim do modal HTML {sim}); conferindo a central de tarefas."
            )
    finally:
        if not janela.is_closed():
            janela.remove_listener("dialog", tratar)


def _capturar(pagina: "Page", numero: str, sufixo: str) -> str:
    """Tira a captura do formulário em ERROS_DIR e a registra; devolve o caminho ('' se falhar)."""
    try:
        pasta = _rotinas().ERROS_DIR
        pasta.mkdir(parents=True, exist_ok=True)
        caminho = pasta / f"{time.strftime('%Y%m%d_%H%M%S')}_SoftExpert_{numero}_{sufixo}.png"
        pagina.screenshot(path=str(caminho))
        _rotinas().registrar_captura(caminho)
        return str(caminho)
    except Exception:
        return ""


def _resultado(numero: str, status: str, **detalhes: Any) -> Dict[str, Any]:
    return {"numero": numero, "status": status, "detalhes": detalhes}


def finalizar_chamado(
    page: "Page",
    numero: str,
    descricao: str,
    *,
    pdf: "str | Path | None" = None,
    enviar_email: Optional[bool] = None,
    confirmar_final: bool = True,
) -> Dict[str, Any]:
    """Finaliza ``numero`` no SoftExpert (única exceção de escrita; autorizada em 30/10/2026).

    Só deve ser chamada para chamado que o usuário marcou FINALIZADO no site e pediu para finalizar.
    ``page`` é a aba da central de tarefas. ``enviar_email=None`` decide pelo Solicitante (``API SEBRAE``
    desmarca; sem Solicitante legível é falha). Com ``confirmar_final=False`` pára antes do Finalizar e
    nada é gravado: o PDF só é validado localmente, não é enviado ao chamado (``anexo_pendente`` nos
    detalhes; ele sobe só na finalização, logo antes do Finalizar). Entrada inválida levanta ``SoftExpertErro`` antes de qualquer
    navegação. Devolve ``{numero, status, detalhes}`` com ``status`` em ``ok``, ``pronto`` (sem
    Finalizar), ``nao_encontrado`` (fora da central de tarefas), ``incerto`` (Finalizar clicado sem confirmação) ou
    ``erro``; ``SessaoExpirada`` e ``RotinaCancelada`` sobem com o atributo ``escritas`` (o que já foi gravado).
    """
    try:
        numero = chave_do_numero(numero)
    except ValueError as erro:
        raise SoftExpertErro(str(erro)) from erro
    texto = (descricao or "").strip()
    if not texto:
        raise SoftExpertErro(f"{numero}: a descrição para finalizar está vazia; nada foi aberto nem clicado.")
    caminho_pdf: Optional[Path] = None
    if pdf is not None:
        caminho_pdf = Path(pdf)
        if caminho_pdf.suffix.lower() != ".pdf" or not caminho_pdf.is_file() or caminho_pdf.stat().st_size == 0:
            raise SoftExpertErro(f"{numero}: o anexo não é um PDF existente e não vazio; nada foi aberto.")  # sem nome nem caminho (LGPD)
    escritas: List[str] = []  # o que já foi gravado no SoftExpert: distingue "nada aconteceu" de "confira lá"
    try:
        return _finalizar(page, numero, texto, caminho_pdf, enviar_email, confirmar_final, escritas)
    except SessaoExpirada as erro:
        _anexar_escritas(erro, escritas)
        raise
    except Exception as erro:  # inclui TimeoutError do Playwright
        # Só mensagem própria vai a log e resultado; a de Playwright traz trechos da página (LGPD).
        mensagem = str(erro) if isinstance(erro, SoftExpertErro) else _so_tipo(erro)
        _log(f"{numero}: falha ao finalizar: {mensagem}")
        motivo = erro.motivo if isinstance(erro, SoftExpertErro) else MOTIVO_ERRO_INESPERADO
        if "finalizar" in escritas:  # depois do clique irreversível: nunca "erro" repetível
            return _resultado(numero, STATUS_INCERTO, mensagem=MENSAGEM_INCERTO, motivo=motivo, escritas=list(escritas))
        return _resultado(numero, STATUS_ERRO, mensagem=mensagem, motivo=motivo, escritas=list(escritas))
    except BaseException as erro:  # RotinaCancelada: quem chama anota as escritas antes de parar
        _anexar_escritas(erro, escritas)
        raise


def _anexar_escritas(erro: BaseException, escritas: List[str]) -> None:
    try:
        setattr(erro, "escritas", list(escritas))
    except Exception:  # noqa: BLE001 - exceção sem atributos livres: quem chama trata como sem escrita
        pass


def cartao_na_central(page: "Page", numero: str) -> bool:
    """Só leitura: o cartão de ``numero`` ainda está na central de tarefas? Nunca abre o formulário nem clica.

    Usado no novo pedido de um chamado ``incerto`` (Finalizar já clicado antes): False (fora) vira ``ok``, então só depois de
    2 leituras seguidas sem o cartão, com recarga e espera entre elas. Lista que não carrega ou sessão caída levantam erro."""
    numero = chave_do_numero(numero)
    for tentativa in range(2):
        page.goto(SOFTEXPERT_URL, wait_until="domcontentloaded", timeout=_rotinas().CARREGAMENTO_MS)
        _aguardar_lista(page)
        if _localizar_chamado(page, numero) is not None:
            return True
        if tentativa == 0:
            page.wait_for_timeout(ESPERA_RELEITURA_MS)
    return False


def _cartao_na_lista(page: "Page", numero: str) -> bool:
    """Recarrega a central de tarefas (até 3 leituras) e vê se o cartão ainda existe.

    False ("finalizado") só com 2 leituras SEGUIDAS sem o cartão; o cartão que some e volta não conta (True, "incerto").
    Presente só na 1ª leitura é a lista que ainda não alcançou o servidor."""
    ausencias = 0
    for tentativa in range(3):
        if tentativa:
            page.wait_for_timeout(ESPERA_RELEITURA_MS)
        page.goto(SOFTEXPERT_URL, wait_until="domcontentloaded", timeout=_rotinas().CARREGAMENTO_MS)
        _aguardar_lista(page)
        if _localizar_chamado(page, numero) is None:
            ausencias += 1
            if ausencias == 2:
                return False
        elif tentativa:  # presente depois da 1ª leitura (a lista atrasa só na 1ª): continua na central
            return True
    return True


def _finalizar(
    page: "Page", numero: str, descricao: str, pdf: Optional[Path], enviar_email: Optional[bool], confirmar_final: bool,
    escritas: List[str],
) -> Dict[str, Any]:
    context = page.context
    _log(f"{numero}: abrindo para finalizar.")
    page.goto(SOFTEXPERT_URL, wait_until="domcontentloaded", timeout=_rotinas().CARREGAMENTO_MS)
    _aguardar_lista(page)
    localizado = _localizar_chamado(page, numero)
    if localizado is None:
        _log(f"{numero}: fora da central de tarefas; nada foi feito.")
        return _resultado(
            numero, STATUS_NAO_ENCONTRADO,
            mensagem="Não está na central de tarefas (já finalizado ou sem tarefa pendente); confira no SoftExpert.",
        )
    item, linha = localizado
    formulario: Optional["Page"] = None
    try:
        formulario = _abrir_formulario(context, page, linha, numero)
        _aguardar_estavel(formulario)
        _abrir_aba_registro(formulario)
        solicitante = _conferir_finalizacao(formulario, numero, item.texto)  # janela de outro chamado = nenhuma escrita
        if enviar_email is None:
            if not solicitante:
                raise SoftExpertErro(f"{numero}: não consegui ler o Solicitante para decidir o e-mail; nada foi preenchido.")
            enviar = _sem_acentos(solicitante) != SOLICITANTE_SEM_EMAIL
        else:
            enviar = bool(enviar_email)
        api = _sem_acentos(solicitante) == SOLICITANTE_SEM_EMAIL
        _log(f"{numero}: Solicitante API SEBRAE: {'sim' if api else 'não'}; e-mail ao solicitante {'marcado' if enviar else 'desmarcado'}.")
        _ir_para_menu(formulario, NOME_ATENDIMENTO_TI, "Atendimento - Chamados TI")
        _preencher_atendimento(formulario, descricao, enviar)
        # O Enviar do anexo é escrita real: só sobe junto com o Finalizar. Na conferência o PDF fica só
        # validado localmente (extensão, existe, não vazio, em finalizar_chamado) e nada é clicado no Anexo.
        if pdf is not None and confirmar_final:
            _anexar_pdf(formulario, pdf, escritas)
            _ir_para_menu(formulario, NOME_ATENDIMENTO_TI, "Atendimento - Chamados TI")
        campos = _ler_atendimento(formulario, descricao, enviar)
        base = {"campos": campos, "solicitante": solicitante, "enviar_email": enviar, "pdf": pdf is not None}  # sem o nome do arquivo (LGPD)
        if not confirmar_final:
            captura = _capturar(formulario, numero, "antes_de_finalizar")
            anexo = "; o PDF não foi enviado (só sobe na finalização)" if pdf is not None else ""
            _log(f"{numero}: tudo conferido; parando antes do Finalizar{anexo}.")
            return _resultado(
                numero, STATUS_PRONTO, finalizado=False, captura=captura, escritas=list(escritas),
                anexo_pendente=pdf is not None, **base,
            )
        _clicar_finalizar(page, formulario, numero, escritas)
        janela_fechou = formulario is not page and formulario.is_closed()
        if _cartao_na_lista(page, numero):
            raise SoftExpertErro(
                f"{numero}: depois do Finalizar o cartão continua na central de tarefas; confira no SoftExpert."
            )
        _log(f"{numero}: finalizado.")
        return _resultado(numero, STATUS_OK, finalizado=True, janela_fechou=janela_fechou, escritas=list(escritas), **base)
    except Exception:
        alvo = formulario if formulario is not None and not formulario.is_closed() else page
        _rotinas().registrar_erro(alvo, ORIGEM)
        raise
    finally:
        _fechar_formulario(context, page, formulario)
