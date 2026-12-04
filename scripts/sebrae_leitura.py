"""Rotina ``sebrae``: lê no SoftExpert os chamados que o Dashboard importado ainda não tem.

Só leitura, com uma exceção: a confirmação de associar o chamado ao usuário (botão Sim) que o SoftExpert
pede ao abrir o formulário é aceita por ``sebrae_softexpert.extrair_chamado``. Entrada: ``data/state/sebrae_dashboard_existentes.json`` (coluna C do Dashboard importado no site).
Saída: ``data/state/sebrae_novos.json`` (CPF e senhas já mascarados), que a tela do site mostra como formulário.
As senhas achadas vão só para ``data/state/sebrae_credenciais.json`` (``domains/sebrae_credenciais.py``; exceção autorizada em 19/11/2026).
Depois dos novos, lê também os antigos em aberto com UTIC que ainda não estão em ``sebrae_antigos_softexpert.json``
(cache incremental, mascarado; título, descrição etc. para a tela Chamados).
Nada mais é gravado no SoftExpert nem no Excel; o chamado de cada leitura é fechado sem salvar. Ver
docs/operacao/sincronizar-chamados-sebrae.md ("Tela no site").

As utilidades do runner (log, cancelamento, abas, login) entram por ``rotinas``, o módulo do runner em uso,
para não existir uma segunda cópia dele quando roda como ``__main__``.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, Iterable, List, Optional, Sequence, cast

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core.errors import DomainBusyError  # noqa: E402
from domains import sebrae_credenciais, sebrae_historico, sebrae_novos  # noqa: E402
from domains.sebrae_chamados import ChamadoSoftExpert, chave_do_numero, extrair_numeros  # noqa: E402
from domains.sebrae_dashboard import triar_novos  # noqa: E402
from scripts import sebrae_softexpert  # noqa: E402

if TYPE_CHECKING:
    from playwright.sync_api import BrowserContext, Page

STATE_DIR = ROOT / "data" / "state"
MARCA_LOGIN_NAO_CONCLUIDO = "Login não concluído"
TENTATIVAS_POR_CHAMADO = 2  # the PHP window sometimes takes longer than the wait; one more try is enough


class _NaoEncontrado(str):
    """Reason text for a ticket missing from the task center (e.g. closed by another technician); still a plain str for callers."""


class _LoginNaoConcluido(Exception):
    """The re-login wait ran out: every next ticket would wait the whole login time again, so the run stops."""


LOGIN_NAO_CONCLUIDO = f"{MARCA_LOGIN_NAO_CONCLUIDO}: entre no SoftExpert e execute de novo."


def _fechar_aba(pagina: Optional["Page"]) -> None:
    try:
        if pagina is not None and not pagina.is_closed():
            pagina.close()
    except Exception:  # closing a tab is housekeeping; it must not hide the result of the run
        pass


def _ler_chamado(
    context: "BrowserContext", pagina: "Page", numero: str, rotinas: Any, modulo: Any
) -> "ChamadoSoftExpert | str":
    """The ticket, or the reason it could not be read (never page content)."""
    motivo = ""
    for tentativa in range(1, TENTATIVAS_POR_CHAMADO + 1):
        try:
            try:
                return modulo.extrair_chamado(context, pagina, numero)
            except modulo.SessaoExpirada:
                rotinas.log("Sebrae", f"{numero}: sessão expirada; aguardando novo login.")
                pagina.goto(modulo.SOFTEXPERT_URL, wait_until="domcontentloaded", timeout=rotinas.CARREGAMENTO_MS)
                try:
                    modulo.garantir_login(pagina, permitir_sso=True)
                except rotinas.RotinaErro as erro:  # only cancellation and login are translated; other errors keep their path
                    if str(erro).startswith(MARCA_LOGIN_NAO_CONCLUIDO):
                        raise _LoginNaoConcluido() from None
                    raise
                return modulo.extrair_chamado(context, pagina, numero)
        except modulo.ChamadoNaoEncontrado as erro:
            return _NaoEncontrado(erro)  # a missing ticket does not change on a retry
        except modulo.ChamadoNaoConfere as erro:
            return str(erro)  # neither does a different ticket
        except modulo.SoftExpertErro as erro:
            motivo = str(erro)
            rotinas.log("Sebrae", f"{numero}: tentativa {tentativa} falhou ({type(erro).__name__}).")
    return motivo


def _registrar_busca(historico: Path, triagem: Any, lidos: List[ChamadoSoftExpert], erros: Dict[str, str], log: Any) -> None:
    """The history is a log of the run; it never changes the run's result."""
    try:
        sebrae_historico.registrar_busca(
            historico, lidos=[c.numero for c in lidos], ignorados=len(triagem.ignorados),
            pendentes=[numero for numero, _ in triagem.pendentes], erros=list(erros),
        )
    except Exception as erro:  # noqa: BLE001 - log only the type, never ticket data
        log(f"Histórico não gravado ({type(erro).__name__}).")


def _guardar_credenciais(state_dir: Path, chamado: ChamadoSoftExpert, log: Any) -> None:
    """Senhas do chamado para o botão "Mostrar senha" do F5; uma falha aqui nunca derruba a leitura (log só do tipo)."""
    try:
        sebrae_credenciais.guardar(
            state_dir, chamado.numero, chamado.titulo, chamado.descricao, chamado.detalhes_atendimento_realizado
        )
    except Exception as erro:  # noqa: BLE001 - never log the value
        log(f"{chamado.numero}: senha não guardada ({type(erro).__name__}).")


def _antigos_a_ler(existentes: Any, cache: Any) -> "tuple[List[str], int, int]":
    """(UTIC still without cache, rows without UTIC, already cached); ``linha:<n>`` and legacy numbers have no UTIC."""
    chaves: List[str] = []
    sem_utic = ja_lidos = 0
    for aberto in existentes["abertos"]:
        try:
            chave = chave_do_numero(str(aberto.get("numero") or ""))
        except ValueError:
            sem_utic += 1
            continue
        if chave in cache:
            ja_lidos += 1
        elif chave not in chaves:
            chaves.append(chave)
    return chaves, sem_utic, ja_lidos


def _titulo_da_linha(texto: str, numero: str) -> str:
    """Title only when the row's own line is ``<UTIC> - <title>``; otherwise empty (the raw row may carry a requester name)."""
    for linha in (texto or "").splitlines():
        achado = re.fullmatch(rf"\s*{re.escape(numero)}\s*[-–:]\s*(.+?)\s*", linha)
        if achado and "Habilitada" not in achado.group(1):
            return achado.group(1)
    return ""


def _ausentes_dashboard(itens: Sequence[Any], ignorados: Iterable[str], existentes: Any) -> List[Dict[str, str]]:
    """Open in the SoftExpert queue and listed in column C, but not an open row of the Dashboard. Never keeps the raw row text."""
    # Pelos UTICs da coluna C: a linha aberta com chave ``linha:<n>`` (UTIC repetido ou C com dois UTICs) também conta.
    em_aberto = {n for aberto in existentes["abertos"] for n in extrair_numeros(f"{aberto.get('numero') or ''} {aberto.get('chamado') or ''}")}
    na_coluna_c = set(ignorados) - em_aberto
    return [
        {"numero": item.numero, "titulo": _titulo_da_linha(item.texto, item.numero), "habilitada_em": sebrae_softexpert.habilitada_da_lista(item.texto)}
        for item in itens if item.numero in na_coluna_c
    ]


def _fila_aberta(itens: Sequence[Any], declarada_vazia: bool) -> Optional[List[str]]:
    """UTIC (formato canônico) de cada item da listagem completa (``listar_chamados`` levanta em erro de paginação e nunca
    devolve lista parcial). Lista vazia só devolve ``[]`` (zera a fila anterior) quando o SoftExpert mostrou o aviso de lista
    vazia (``declarada_vazia``); sem o aviso, ou com itens e nenhum UTIC válido, devolve ``None`` e a anterior fica."""
    numeros: set[str] = set()
    for item in itens:
        try:
            numeros.add(chave_do_numero(str(getattr(item, "numero", "") or "")))
        except ValueError:
            continue
    if numeros:
        return sorted(numeros)
    return [] if not itens and declarada_vazia else None


def _declarada_vazia(modulo: Any, pagina: Any) -> bool:
    """O aviso de lista vazia do SoftExpert está na tela; qualquer erro ao conferir vale como "não" (mantém a fila anterior)."""
    try:
        return bool(modulo.fila_declarada_vazia(pagina))  # aviso dentro da lista e sem carregamento visível
    except Exception:  # noqa: BLE001 - só leitura da tela; na dúvida, não zera
        return False


def executar(
    context: "BrowserContext",
    rotinas: Any,
    *,
    state_dir: Path = STATE_DIR,
    modulo: Any = sebrae_softexpert,
) -> int:
    caminhos = sebrae_novos.caminhos_padrao(state_dir)
    existentes = sebrae_novos.ler_existentes(caminhos.existentes)
    print(f"\n=== LER CHAMADOS NOVOS DO SOFTEXPERT (início {rotinas.agora_iso()}) ===", flush=True)
    if existentes is None:
        raise rotinas.RotinaErro("Importe o Dashboard no site antes de buscar os chamados novos.")
    log = lambda texto: rotinas.log("Sebrae", texto)  # noqa: E731
    pagina: Optional["Page"] = None
    triagem = None
    ausentes: List[Dict[str, str]] = []
    lidos: List[ChamadoSoftExpert] = []
    erros: Dict[str, str] = {}
    try:
        try:
            pagina = modulo.abrir_softexpert(context)
            itens = modulo.listar_chamados(pagina)
        except modulo.SessaoExpirada:
            raise rotinas.RotinaErro(LOGIN_NAO_CONCLUIDO) from None
        # Fila completa (só os UTIC) e a hora da listagem: a última leitura diz se um chamado ainda está aberto no SoftExpert
        # antes de o Dashboard receber D=FINALIZADO à mão (decisão do usuário, 03/12/2026). A listagem completa substitui a anterior;
        # vazia, só com o aviso de lista vazia do SoftExpert. Falha ou exceção (inclusive SessaoExpirada) não chega aqui e a anterior fica.
        fila, fila_lida_em = _fila_aberta(itens, not itens and _declarada_vazia(modulo, pagina)), rotinas.agora_iso()
        if fila is None:
            log("A lista não trouxe números UTIC confirmados; a fila aberta da leitura anterior foi mantida.")
        elif not fila:
            log("A lista da central veio vazia; nenhum chamado fica marcado como aberto no SoftExpert.")
        triagem = triar_novos({item.numero: item.texto for item in itens}, existentes["numeros"])
        log(
            f"Lista: {len(itens)} chamado(s); {len(triagem.ignorados)} já no Dashboard, "
            f"{len(triagem.pendentes)} pendente(s), {len(triagem.novos)} novo(s)."
        )
        ausentes = _ausentes_dashboard(itens, triagem.ignorados, existentes)
        if ausentes:
            log(f"{len(ausentes)} chamado(s) aberto(s) no SoftExpert sem linha aberta no Dashboard.")
        anteriores = (sebrae_novos.ler_novos(caminhos.novos, existentes["numeros"]) or {"chamados": []})["chamados"]
        a_ler = set(triagem.novos)

        def salvar_parcial() -> None:
            # Quem ainda não foi relido continua da execução anterior (se segue na listagem); só o fim com sucesso substitui de vez.
            relidos = {c.numero for c in lidos} | set(erros)
            restantes = [c for c in anteriores if c.numero in a_ler and c.numero not in relidos]
            sebrae_novos.salvar_novos(caminhos.novos, [*lidos, *restantes], triagem.pendentes, len(triagem.ignorados), erros, ausentes_dashboard=ausentes,
                                      fila_aberta=fila, fila_lida_em=fila_lida_em)

        for numero in triagem.novos:
            rotinas.verificar_cancelamento(f"Cancelado antes de ler {numero}.")
            resultado = _ler_chamado(context, pagina, numero, rotinas, modulo)
            if isinstance(resultado, str):
                erros[numero] = resultado
                log(f"{numero}: não lido ({resultado}).")
            else:
                lidos.append(resultado)
                _guardar_credenciais(state_dir, resultado, log)
                log(f"{numero}: lido.")
            # Saved after each ticket: a cancel or a crash keeps what was already read and what the previous run left.
            salvar_parcial()
        sebrae_novos.salvar_novos(caminhos.novos, lidos, triagem.pendentes, len(triagem.ignorados), erros, ausentes_dashboard=ausentes,
                                  fila_aberta=fila, fila_lida_em=fila_lida_em)
    except _LoginNaoConcluido:
        raise rotinas.RotinaErro(LOGIN_NAO_CONCLUIDO) from None
    finally:
        _fechar_aba(pagina)
        if triagem is not None:  # also after a cancel: the history shows what that run did read
            _registrar_busca(caminhos.historico, triagem, lidos, erros, log)
    log(f"Concluído: {len(lidos)} lido(s), {len(erros)} com erro.")
    print(
        "\n[SUCESSO] Chamados novos lidos; abra a tela Automação para preencher e atualizar o Dashboard."
        if not erros
        else f"\n[SUCESSO] {len(lidos)} chamado(s) lido(s); {len(erros)} não puderam ser lidos (veja o log).",
        flush=True,
    )
    return 0


def _antigo_unico(existentes: Any, numero: str, rotinas: Any) -> str:
    """UTIC key of ``numero`` when it is still an old open ticket of the imported Dashboard (the import may change after the click)."""
    try:
        chave = chave_do_numero(numero)
    except ValueError:
        raise rotinas.RotinaErro("Informe o número do chamado no formato UTIC-AAAA-NNNN.") from None
    for aberto in existentes["abertos"]:
        try:
            if chave_do_numero(str(aberto.get("numero") or "")) == chave:
                return chave
        except ValueError:
            continue
    raise rotinas.RotinaErro(f"{chave} não é um chamado antigo em aberto do Dashboard importado.")


def _nao_encontrados_anteriores(caminhos: Any) -> List[str]:
    """``nao_encontrados`` of the previous run, kept by a one-ticket read so the other tickets keep their badge."""
    anterior = sebrae_novos.ler_resultado_antigos(caminhos)
    lista = anterior.get("nao_encontrados") if isinstance(anterior, dict) else None
    return [str(n) for n in lista if isinstance(n, str)] if isinstance(lista, list) else []


def executar_antigos(
    context: "BrowserContext",
    rotinas: Any,
    *,
    state_dir: Path = STATE_DIR,
    modulo: Any = sebrae_softexpert,
    numero: str = "",
) -> int:
    """Rotina ``antigos``: reads in SoftExpert the old open tickets (with UTIC) that are not in the cache yet.

    Incremental: a ticket already in ``sebrae_antigos_softexpert.json`` is never read again. One ticket failing never
    stops the others; a cancel keeps what was read. The summary goes to ``sebrae_antigos_resultado.json``.

    With ``numero`` (button "Conferir este chamado"): reads only that ticket, even if cached. Not found leaves the cache
    (so the "Não encontrado" badge shows); found updates it. The other tickets' ``nao_encontrados`` are kept."""
    caminhos = sebrae_novos.caminhos_padrao(state_dir)
    existentes = sebrae_novos.ler_existentes(caminhos.existentes)
    print(f"\n=== LER CHAMADOS ANTIGOS DO SOFTEXPERT (início {rotinas.agora_iso()}) ===", flush=True)
    if existentes is None:
        raise rotinas.RotinaErro("Importe o Dashboard no site antes de ler os chamados antigos.")
    log = lambda texto: rotinas.log("Sebrae", texto)  # noqa: E731
    destino = sebrae_novos.caminho_antigos(caminhos)
    try:  # cache ilegível: para já, sem ler chamado nenhum (cada leitura seria perdida e o arquivo preservado)
        cache = sebrae_novos.ler_antigos(destino, estrito=True)
    except DomainBusyError:
        raise rotinas.RotinaErro("O cache dos chamados antigos está ilegível e foi preservado; restaure uma cópia válida e execute de novo.") from None
    if numero:
        a_ler, sem_utic, ja_lidos = [_antigo_unico(existentes, numero, rotinas)], 0, 0
        # This ticket's old badge stays until its read ends: a cancel before the read must not erase it.
        nao_encontrados = _nao_encontrados_anteriores(caminhos)
    else:
        a_ler, sem_utic, ja_lidos = _antigos_a_ler(existentes, cache)
        nao_encontrados = []
    resultado: Dict[str, Any] = {
        "em": rotinas.agora_iso(), "concluido": False, "total": len(a_ler), "lidos": [], "falhas": {},
        "nao_encontrados": nao_encontrados, "sem_utic": sem_utic, "ja_lidos": ja_lidos,
    }
    if numero:
        resultado["numero"] = a_ler[0]
    salvar = lambda: sebrae_novos.salvar_resultado_antigos(caminhos, resultado)  # noqa: E731
    if numero:
        log(f"Conferindo só o antigo {a_ler[0]}.")
    else:
        log(f"Antigos em aberto: {len(a_ler)} para ler, {ja_lidos} já lidos, {sem_utic} sem UTIC.")
    pagina: Optional["Page"] = None
    try:
        if a_ler:
            try:
                pagina = modulo.abrir_softexpert(context)
            except modulo.SessaoExpirada:
                raise rotinas.RotinaErro(LOGIN_NAO_CONCLUIDO) from None
        for chave in a_ler:
            rotinas.verificar_cancelamento(f"Cancelado antes de ler {chave}.")
            try:
                lido = _ler_chamado(context, cast("Page", pagina), chave, rotinas, modulo)
                if isinstance(lido, str):
                    resultado["falhas"][chave] = lido[:200]
                    if isinstance(lido, _NaoEncontrado):
                        if chave in cache:  # releitura de um só: sem sair do cache, tela.nao_encontrados ignora o chamado
                            sebrae_novos.remover_antigo(destino, chave)
                        if chave not in resultado["nao_encontrados"]:
                            resultado["nao_encontrados"].append(chave)
                    log(f"{chave}: antigo não lido ({lido}).")
                else:
                    sebrae_novos.salvar_antigo(destino, lido, rotinas.agora_iso())
                    _guardar_credenciais(state_dir, lido, log)
                    if chave in resultado["nao_encontrados"]:
                        resultado["nao_encontrados"].remove(chave)
                    resultado["lidos"].append(chave)
                    log(f"{chave}: antigo lido.")
            except _LoginNaoConcluido:
                raise rotinas.RotinaErro(LOGIN_NAO_CONCLUIDO) from None
            except Exception as erro:  # noqa: BLE001 - one old ticket never stops the others; log only the type
                resultado["falhas"][chave] = type(erro).__name__
                log(f"{chave}: antigo não lido ({type(erro).__name__}).")
            salvar()
        resultado["concluido"] = True
    finally:
        _fechar_aba(pagina)
        salvar()
    log(f"Concluído: {len(resultado['lidos'])} lido(s), {len(resultado['falhas'])} com falha.")
    print(
        f"\n[SUCESSO] {len(resultado['lidos'])} chamado(s) antigo(s) lido(s); {len(resultado['falhas'])} não puderam ser lidos (veja o log).",
        flush=True,
    )
    return 0
