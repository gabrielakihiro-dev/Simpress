"""State and rows of the Dashboard-import flow (docs/operacao/sincronizar-chamados-sebrae.md, "Tela no site").

Two small JSON files in ``data/state`` (outside Git): the ticket numbers already logged in the imported
Dashboard, and the new tickets read from SoftExpert (CPF and passwords already masked). The site shows a
form per new ticket and returns the rows to paste. Beside the first file sits a copy of the imported ``.xlsx``:
"Atualizar Dashboard" writes into a COPY of it (domains/sebrae_dashboard_gravacao.py); the original is never touched.
"""

from __future__ import annotations

import uuid

import hashlib
import json
import os
import tempfile
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, FrozenSet, Iterable, List, Mapping, Optional, Sequence, Tuple

from core.errors import DomainBusyError
from core.integrity import atomic_write_json, lock_paths
from domains import sebrae_cruzamento, sebrae_os_nova, sebrae_vinculos
from domains.equipment_search import normalize_search_term
from domains.sebrae_chamados import ChamadoSoftExpert, mascarar_cpfs
from domains.sebrae_dashboard import (
    CRUZ_AUSENTE,
    CRUZ_UNICO,
    Cruzamento,
    _texto_de_celula,
    cruzar_por_nome,
    linhas_para_colar,
    montar_linha,
    omitir_credenciais,
)

STATUS_ABERTO = "EM ABERTO"
STATUS_FINALIZADO = "FINALIZADO"
TIPOS_CHAMADO = ("INCIDENTE", "SOLICITAÇÃO")
MAX_CAMPO_MANUAL = 80
MAX_TITULO = 300  # title (G) typed on the site
MAX_CAMPO_ANTIGO = 4000  # per text field of an old ticket read from SoftExpert (same cut as the finalization text)
_FORMATO_ENCERRAMENTO = "%d/%m/%Y %H:%M"
MENSAGEM_EXPORTADA = "Planilha Exportada com Sucesso!"


class ManuaisInvalidos(ValueError):
    """A manual field is missing or has a value the Dashboard does not accept; the message is for the user."""


@dataclass(frozen=True)
class Caminhos:
    existentes: Path
    novos: Path
    historico: Path


def caminhos_padrao(state_dir: Path) -> Caminhos:
    return Caminhos(
        state_dir / "sebrae_dashboard_existentes.json", state_dir / "sebrae_novos.json",
        state_dir / "sebrae_historico.json",
    )


def caminho_planilha(caminhos: Caminhos) -> Path:
    """Copy of the imported Dashboard, next to the file that lists its ticket numbers."""
    return caminhos.existentes.with_name("sebrae_dashboard_importado.xlsx")


def caminho_saida(caminhos: Caminhos, nome: str) -> Path:
    """Last file produced by "Atualizar Dashboard"; the ``enviar`` routine uploads this one, never a file from Downloads."""
    return caminhos.existentes.with_name("sebrae_dashboard_saida") / nome


def caminho_arquivo(caminhos: Caminhos) -> Path:
    """Archive of the tickets that left the open list (domains/sebrae_arquivo.py), next to the import state."""
    return caminhos.existentes.with_name("sebrae_chamados_encerrados.json")


def caminho_antigos(caminhos: Caminhos) -> Path:
    """Cache of the old open tickets read from SoftExpert (``salvar_antigo``), next to the import state."""
    return caminhos.existentes.with_name("sebrae_antigos_softexpert.json")


def caminho_resultado_antigos(caminhos: Caminhos) -> Path:
    """Summary of the last "ler antigos" run (read, failed, skipped), next to the import state."""
    return caminhos.existentes.with_name("sebrae_antigos_resultado.json")


def _gravar(caminho: Path, dados: Mapping[str, Any]) -> None:
    atomic_write_json(caminho, dict(dados))  # fsync, validação e lock do core.integrity; o xlsx continua em ``_gravar_bytes``


def _gravar_bytes(caminho: Path, conteudo: bytes) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    descritor, temporario = tempfile.mkstemp(dir=caminho.parent, suffix=".tmp")
    try:
        with os.fdopen(descritor, "wb") as arquivo:
            arquivo.write(conteudo)
        os.replace(temporario, caminho)
    except BaseException:
        try:
            os.unlink(temporario)
        except OSError:
            pass
        raise


def _ler(caminho: Path, estrito: bool = False) -> Optional[Dict[str, Any]]:
    """``None`` quando ausente. Ilegível ou inválido: ``None`` na leitura de tela; com ``estrito`` (antes de regravar), ``DomainBusyError``,
    para que o arquivo preservado nunca vire "vazio" e seja sobrescrito."""
    try:
        dados = json.loads(caminho.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as erro:
        if estrito:
            raise DomainBusyError(f"O arquivo {caminho.name} está ilegível e foi preservado. Tente de novo em instantes ou restaure uma cópia válida.") from erro
        return None
    if not isinstance(dados, dict):
        if estrito:
            raise DomainBusyError(f"O arquivo {caminho.name} tem estrutura inválida e foi preservado. Restaure uma cópia válida.")
        return None
    return dados


def agora_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


# ---------------------------------------------------------------------------- imported Dashboard

def salvar_existentes(
    caminho: Path,
    numeros: Iterable[str],
    arquivo: str,
    importado_em: str = "",
    sha256: str = "",
    listas: Optional[Mapping[str, Sequence[str]]] = None,
    abertos: Sequence[Mapping[str, Any]] = (),
    finalizados: Iterable[str] = (),
) -> int:
    """``finalizados``: UTIC with D=FINALIZADO in the imported Dashboard (only numbers; tells the "ausente" warning apart).
    ``sha256``/``listas``/``abertos`` describe the stored copy (see ``salvar_planilha``): the hash guards the
    copy, ``listas`` feeds the A and B selects, ``abertos`` are the old tickets that can still be edited."""
    ordenados = sorted(set(numeros))
    # names stay (the match by name needs them); CPF and passwords never reach the file
    seguros = [{**a, **{k: _seguro(a[k]) for k in ("titulo", "descricao", "usuario") if k in a}} for a in abertos]
    anterior = _ler(caminho, estrito=True) or {}
    # same file bytes: keep the version, so a screen left open does not get a false 409 after the 30 min import
    igual = bool(sha256) and anterior.get("sha256") == sha256 and bool(anterior.get("versao"))
    _gravar(caminho, {
        "versao": str(anterior["versao"]) if igual else uuid.uuid4().hex, "arquivo": arquivo[:200], "importado_em": importado_em or agora_iso(), "numeros": ordenados,
        "sha256": sha256, "listas": {k: list(v) for k, v in (listas or {}).items()}, "abertos": seguros,
        "numeros_finalizados": sorted({str(n) for n in finalizados if n}),
    })
    return len(ordenados)


def mapear_chaves_de_linha(antes: Iterable[Mapping[str, Any]], depois: Iterable[Mapping[str, Any]]) -> Dict[str, Optional[str]]:
    """Each old ``linha:<n>`` key -> the key the same ticket has after a new import, ``None`` when it cannot be told.

    A row is the same ticket when C, G, I and H are equal in both imports and that content is unique on both sides:
    the row number alone says nothing once the sheet was sorted or reordered. Repeated or missing content is never guessed.
    Second chance (the title G may have been edited on the site and written to the Dashboard): a key still without
    a pair is matched by C, I and H alone, only when I or H is filled (a row with only C in common is never paired),
    that content is unique on both sides and the destination key is not taken by another pair.
    Both sides must come from the stored copy (``ler_existentes``), so the CPF/password masking is the same."""
    from domains.sebrae_dashboard_gravacao import CHAVE_DE_LINHA  # imported here: that module imports this one

    def agrupar(itens: Sequence[Mapping[str, Any]], campos: Sequence[str]) -> Dict[Tuple[str, ...], List[str]]:
        grupos: Dict[Tuple[str, ...], List[str]] = {}
        for item in itens:
            conteudo = tuple(str(item.get(campo) or "") for campo in campos)
            grupos.setdefault(conteudo, []).append(str(item.get("numero") or ""))
        return grupos

    itens_antes, itens_depois = list(antes), list(depois)
    completo = ("chamado", "titulo", "usuario", "descricao")
    sem_titulo = ("chamado", "usuario", "descricao")
    anteriores, atuais = agrupar(itens_antes, completo), agrupar(itens_depois, completo)
    mapa: Dict[str, Optional[str]] = {
        chave: atuais[conteudo][0] if len(chaves) == 1 and len(atuais.get(conteudo, ())) == 1 else None
        for conteudo, chaves in anteriores.items() for chave in chaves if chave.startswith(CHAVE_DE_LINHA)
    }
    if all(destino is not None for destino in mapa.values()):
        return mapa
    anteriores_sem, atuais_sem = agrupar(itens_antes, sem_titulo), agrupar(itens_depois, sem_titulo)
    for item in itens_antes:
        chave = str(item.get("numero") or "")
        if mapa.get(chave, "") is not None:  # not a ``linha:`` key, or already paired
            continue
        conteudo = tuple(str(item.get(campo) or "") for campo in sem_titulo)
        if not (conteudo[1] or conteudo[2]):  # só o C em comum não diz que é o mesmo chamado
            continue
        destinos = atuais_sem.get(conteudo, ())
        if len(anteriores_sem[conteudo]) == 1 and len(destinos) == 1 and destinos[0] not in mapa.values():
            mapa[chave] = destinos[0]
    return mapa


def ordenar_pela_coluna_c(itens: Iterable[Any], valor_c: Callable[[Any], Optional[str]]) -> List[Any]:
    """``itens`` in the order of Excel's "Classificar do Menor para o Maior" on column C (``valor_c`` gives each item's C); ties keep their order."""
    # imported here: domains.sebrae_dashboard_gravacao imports this module
    from domains.sebrae_dashboard_gravacao import chave_coluna_c

    return sorted(itens, key=lambda item: chave_coluna_c(valor_c(item)))


def ler_existentes(caminho: Path, estrito: bool = False) -> Optional[Dict[str, Any]]:
    """``None``: nunca importado (ausente). Com ``estrito``, arquivo ilegível levanta ``DomainBusyError`` em vez de virar ``None``."""
    dados = _ler(caminho, estrito)
    if dados is not None and estrito and not (isinstance(dados.get("numeros"), list) and isinstance(dados.get("abertos", []), list)):
        raise DomainBusyError(f"O arquivo {caminho.name} tem estrutura inválida e foi preservado. Restaure uma cópia válida.")
    if dados is None or not isinstance(dados.get("numeros"), list):
        return None
    listas = dados.get("listas")
    abertos = dados.get("abertos")
    listas = listas if isinstance(listas, dict) else {}
    abertos = abertos if isinstance(abertos, list) else []
    finalizados = dados.get("numeros_finalizados")  # ausente em arquivo antigo: vazio, o aviso mantém o texto "ausente"
    return {"versao": str(dados.get("versao") or dados.get("sha256") or ""), "arquivo": str(dados.get("arquivo") or ""), "importado_em": str(dados.get("importado_em") or ""),
            "numeros": frozenset(str(n) for n in dados["numeros"]), "sha256": str(dados.get("sha256") or ""),
            "numeros_finalizados": frozenset(str(n) for n in finalizados if isinstance(n, str)) if isinstance(finalizados, list) else frozenset(),
            "listas": {str(k): [str(i) for i in v] for k, v in listas.items() if isinstance(v, list)},
            # sorted on read, so a file stored before this order existed shows it without a new import
            "abertos": ordenar_pela_coluna_c((a for a in abertos if isinstance(a, dict)), lambda a: str(a.get("chamado") or ""))}


def salvar_planilha(caminho: Path, conteudo: bytes) -> str:
    """Stores the imported Dashboard (atomic) and returns its SHA-256."""
    _gravar_bytes(caminho, conteudo)
    return hashlib.sha256(conteudo).hexdigest()


def ler_planilha(caminho: Path, sha256: str) -> Optional[bytes]:
    """The stored copy, or ``None`` when it is missing or no longer matches the hash saved at import."""
    try:
        conteudo = caminho.read_bytes()
    except OSError:
        return None
    return conteudo if sha256 and hashlib.sha256(conteudo).hexdigest() == sha256 else None


# ---------------------------------------------------------------------------- new tickets (read from SoftExpert)

def _seguro(texto: Any) -> str:
    return mascarar_cpfs(omitir_credenciais(texto))


def _campos_seguros(c: ChamadoSoftExpert, limite: Optional[int] = None) -> Dict[str, str]:
    """The ticket fields the screen shows, with CPF and passwords already masked (and cut to ``limite``, if given)."""
    campos = {
        "titulo": _seguro(c.titulo), "descricao": _seguro(c.descricao), "solicitante": _seguro(c.solicitante),
        "habilitada_em": c.habilitada_em, "atendimento": _seguro(c.detalhes_atendimento_realizado),
    }
    return {k: v[:limite] for k, v in campos.items()} if limite else campos


def salvar_novos(
    caminho: Path,
    chamados: Sequence[ChamadoSoftExpert],
    pendentes: Sequence[Tuple[str, str]],
    ignorados: int,
    erros: Mapping[str, str],
    lidos_em: str = "",
    ausentes_dashboard: Sequence[Mapping[str, Any]] = (),
    fila_aberta: Optional[Sequence[str]] = None,
    fila_lida_em: str = "",
) -> None:
    """``fila_aberta``: UTIC of the whole SoftExpert queue (only numbers) listed at ``fila_lida_em``; ``[]`` (a complete, empty
    listing) clears it; ``None`` keeps the previous list and date (a failed listing never erases the last good one; decision of
    the user, 03/12/2026)."""
    if fila_aberta is None:
        anterior = ler_fila_aberta(caminho)
        fila_lida_em, fila_aberta = (anterior[0], sorted(anterior[1])) if anterior else ("", [])
    _gravar(caminho, {
        "lidos_em": lidos_em or agora_iso(),
        "fila_lida_em": str(fila_lida_em or ""),
        "fila_aberta": sorted({str(n) for n in fila_aberta if n}),
        "ignorados": int(ignorados),
        "pendentes": [{"numero": n, "motivo": m} for n, m in pendentes],
        "erros": {str(n): str(m)[:200] for n, m in erros.items()},
        # UTIC open in the SoftExpert queue, in column C of the Dashboard but not an open row there: only number, title and date.
        "ausentes_dashboard": [
            {"numero": str(a.get("numero") or ""), "titulo": _seguro(a.get("titulo"))[:200], "habilitada_em": str(a.get("habilitada_em") or "")}
            for a in ausentes_dashboard
        ],
        "chamados": [
            {"numero": c.numero, **_campos_seguros(c)}
            for c in chamados
        ],
    })


def ler_fila_aberta(caminho: Path) -> Optional[Tuple[str, FrozenSet[str]]]:
    """``(fila_lida_em, UTICs)`` of the last full SoftExpert queue listing; ``None`` when no listing was recorded (file missing,
    unreadable or written before this field existed)."""
    dados = _ler(caminho)
    if dados is None or not isinstance(dados.get("fila_aberta"), list) or not str(dados.get("fila_lida_em") or ""):
        return None
    return str(dados["fila_lida_em"]), frozenset(str(n) for n in dados["fila_aberta"] if isinstance(n, str) and n)


def ler_novos(caminho: Path, ja_lancados: Iterable[str] = (), abertos: Iterable[str] = (), finalizados: Iterable[str] = ()) -> Optional[Dict[str, Any]]:
    """New tickets minus those the Dashboard already has (a re-import hides what the user pasted).

    ``abertos``: UTIC keys of the old open rows of the imported Dashboard; they leave ``ausentes_dashboard`` (re-import).
    ``finalizados``: UTIC with D=FINALIZADO in the imported Dashboard; their warning item gets ``status_dashboard`` ``FINALIZADO``
    (else ``""``), computed on every read so a re-import is followed."""
    dados = _ler(caminho)
    if dados is None or not isinstance(dados.get("chamados"), list):
        return None
    lancados = set(ja_lancados)
    chamados = [
        ChamadoSoftExpert(
            numero=str(item.get("numero") or ""), titulo=str(item.get("titulo") or ""),
            descricao=str(item.get("descricao") or ""), solicitante=str(item.get("solicitante") or ""),
            habilitada_em=str(item.get("habilitada_em") or ""),
            detalhes_atendimento_realizado=str(item.get("atendimento") or ""),
        )
        for item in dados["chamados"]
        if isinstance(item, dict) and str(item.get("numero") or "") not in lancados
    ]
    chamados = ordenar_pela_coluna_c(chamados, lambda c: c.numero)  # the order the Dashboard will have, column C ascending
    pendentes = [p for p in dados.get("pendentes") or [] if isinstance(p, dict) and p.get("numero") not in lancados]
    em_aberto = set(abertos)
    finalizados_no_dashboard = set(finalizados)
    ausentes = [
        {"numero": str(a.get("numero") or ""), "titulo": str(a.get("titulo") or ""), "habilitada_em": str(a.get("habilitada_em") or ""),
         "status_dashboard": "FINALIZADO" if str(a.get("numero") or "") in finalizados_no_dashboard else ""}
        for a in dados.get("ausentes_dashboard") or []
        if isinstance(a, dict) and a.get("numero") and str(a["numero"]) not in em_aberto
    ]
    return {"lidos_em": str(dados.get("lidos_em") or ""), "ignorados": int(dados.get("ignorados") or 0),
            "pendentes": pendentes, "erros": dados.get("erros") or {}, "chamados": chamados, "ausentes_dashboard": ausentes}


def chamados_em_aberto(caminhos: Caminhos) -> Optional[FrozenSet[str]]:
    """Números que ainda podem ser finalizados: antigo EM ABERTO/sem status do Dashboard importado ou novo da última
    busca (ainda fora do Dashboard). ``None``: Dashboard nunca importado."""
    importado = ler_existentes(caminhos.existentes)
    if importado is None:
        return None
    novos = ler_novos(caminhos.novos, importado["numeros"])
    return frozenset({
        *(str(a.get("numero")) for a in importado["abertos"]),
        *(c.numero for c in (novos["chamados"] if novos is not None else [])),
    })


def ler_antigos(caminho: Path, estrito: bool = False) -> Dict[str, Dict[str, str]]:
    """``{numero: registro}`` of the old open tickets already read from SoftExpert; missing file: ``{}``; broken file: ``{}``
    (``DomainBusyError`` com ``estrito``, que ``salvar_antigo`` usa para não sobrescrever o cache)."""
    dados = _ler(caminho, estrito) or {}
    return {
        str(n): {k: str(r.get(k) or "") for k in ("titulo", "descricao", "solicitante", "habilitada_em", "atendimento", "lido_em")}
        for n, r in dados.items() if isinstance(r, dict)
    }


def descricao_segura(texto: Any) -> str:
    """Texto digitado pelo usuário na descrição do chamado, com CPF e senhas mascarados como os lidos do SoftExpert."""
    return _seguro(texto)


def descricao_para_celula(texto: Any) -> str:
    """Descrição editada no cartão como vai à coluna H do Dashboard: uma linha, CPF e senha mascarados, sem virar fórmula."""
    return _texto_de_celula(descricao_segura(texto))


def aplicar_descricoes_novos(chamados: Sequence[ChamadoSoftExpert], editadas: Mapping[str, str]) -> List[ChamadoSoftExpert]:
    """Chamados novos com a descrição editada no site no lugar da lida (vira a coluna H da linha nova e alimenta o cruzamento por nome)."""
    return [replace(c, descricao=editadas[c.numero]) if c.numero in editadas else c for c in chamados]


def aplicar_descricoes_antigos(antigos: Mapping[str, Mapping[str, str]], editadas: Mapping[str, str]) -> Dict[str, Dict[str, str]]:
    """Leitura dos antigos com a descrição editada no lugar da lida; chamado ainda não lido fica de fora (não há descrição a corrigir)."""
    return {n: ({**r, "descricao": editadas[n]} if n in editadas else dict(r)) for n, r in antigos.items()}


def salvar_resultado_antigos(caminhos: Caminhos, resultado: Mapping[str, Any]) -> None:
    _gravar(caminho_resultado_antigos(caminhos), resultado)


def ler_resultado_antigos(caminhos: Caminhos) -> Optional[Dict[str, Any]]:
    return _ler(caminho_resultado_antigos(caminhos))


def salvar_antigo(caminho: Path, chamado: ChamadoSoftExpert, lido_em: str = "") -> None:
    """Adds (or replaces) one old ticket in the cache, masked; atomic and under lock like the other state files."""
    with lock_paths([caminho]):
        todos = ler_antigos(caminho, estrito=True)
        todos[chamado.numero] = {**_campos_seguros(chamado, MAX_CAMPO_ANTIGO), "lido_em": lido_em or agora_iso()}
        _gravar(caminho, todos)


def remover_antigo(caminho: Path, numero: str) -> None:
    """Tira um chamado do cache (o SoftExpert não o achou na releitura): sem isso o selo "Não encontrado" nunca aparece."""
    with lock_paths([caminho]):
        todos = ler_antigos(caminho, estrito=True)
        if todos.pop(numero, None) is not None:
            _gravar(caminho, todos)


def _mesmo_texto(a: Any, b: Any) -> bool:
    return " ".join(str(a or "").split()).casefold() == " ".join(str(b or "").split()).casefold()


def titulo_em_h(aberto: Mapping[str, Any], lido: Optional[Mapping[str, str]]) -> bool:
    """Column H holds the SoftExpert title instead of the description (title typed into H; seen in UTIC-2026-0833)."""
    if not lido:
        return False
    titulo, descricao = str(lido.get("titulo") or ""), str(lido.get("descricao") or "")
    return bool(titulo.strip() and descricao.strip()) and _mesmo_texto(aberto.get("descricao"), titulo) and not _mesmo_texto(descricao, titulo)


def complementar_antigos(abertos: Sequence[Mapping[str, Any]], antigos: Mapping[str, Mapping[str, str]]) -> List[Mapping[str, Any]]:
    """Old open tickets with the SoftExpert description and requester filling what the Dashboard row has empty (H, I)
    and the opening date (``abertura``: column P of the row, else the SoftExpert ``habilitada_em``).
    Feeds the same name cross-reference the new tickets get; the Dashboard values win when present, except an H that
    is only the SoftExpert title (``titulo_em_h``), which gives way to the read description."""
    resultado: List[Mapping[str, Any]] = []
    for aberto in abertos:
        lido = antigos.get(str(aberto.get("numero") or ""))
        resultado.append(aberto if not lido else {
            **aberto, "descricao": lido["descricao"] if titulo_em_h(aberto, lido) else aberto.get("descricao") or lido["descricao"],
            "usuario": aberto.get("usuario") or lido["solicitante"],
            "abertura": aberto.get("abertura") or lido.get("habilitada_em") or "",
        })
    return resultado


def preenchimentos_softexpert(abertos: Sequence[Mapping[str, Any]], antigos: Mapping[str, Mapping[str, str]]) -> Dict[str, Dict[str, str]]:
    """G (title) and I (requester) still empty in old open tickets, from the SoftExpert read (``ler_antigos``, already masked).
    H is given only with G, when H is just that title (``titulo_em_h``): the title goes to G and the read description to H
    (exception to "never over an existing value", authorized by the user on 11/11/2026). Keys are the ``numero`` of ``abertos``."""
    resultado: Dict[str, Dict[str, str]] = {}
    for aberto in abertos:
        numero = str(aberto.get("numero") or "")
        lido = antigos.get(numero)
        if not lido:
            continue
        novos: Dict[str, str] = {}
        if not str(aberto.get("titulo") or "").strip() and str(lido.get("titulo") or "").strip():
            novos["G"] = _texto_de_celula(lido["titulo"])
            if titulo_em_h(aberto, lido):
                novos["H"] = _texto_de_celula(lido["descricao"])
        if not str(aberto.get("usuario") or "").strip() and str(lido.get("solicitante") or "").strip():
            novos["I"] = _texto_de_celula(lido["solicitante"])
        if novos:
            resultado[numero] = novos
    return resultado


# ---------------------------------------------------------------------------- rows

def _por_nome(registros: Sequence[Mapping[str, Any]]) -> Dict[str, List[Mapping[str, Any]]]:
    """Records grouped by the exact name key ``cruzar_por_nome`` compares, in their original order: it skips every
    other record, so passing only the group gives the same result without normalising every name once per ticket."""
    grupos: Dict[str, List[Mapping[str, Any]]] = {}
    for registro in registros:
        grupos.setdefault(normalize_search_term(" ".join(str(registro.get("nome") or "").split())), []).append(registro)
    return grupos


def _cruzar_nome(nome: str, registros: Sequence[Mapping[str, Any]], grupos: Mapping[str, Sequence[Mapping[str, Any]]]) -> Cruzamento:
    if not (registros and nome):
        return Cruzamento(CRUZ_AUSENTE)
    return cruzar_por_nome(nome, grupos.get(normalize_search_term(" ".join(str(nome).split())), ()))


def _cruzar(
    chamado: ChamadoSoftExpert, registros: Sequence[Mapping[str, Any]], relatorio: Optional[Mapping[str, Any]],
    vinculos: Sequence[Mapping[str, Any]] = (), grupos: Optional[Mapping[str, Sequence[Mapping[str, Any]]]] = None,
) -> Tuple[Cruzamento, str]:
    nome, _ = sebrae_cruzamento.nome_do_chamado(chamado.descricao, chamado.solicitante, registros)
    cruzamento = _cruzar_nome(nome, registros, _por_nome(registros) if grupos is None else grupos)
    # a manual link of the ticket table wins over the OS of the serial; the serial's newest OS only counts when related to the ticket (``os_relacionada``)
    os_ = sebrae_vinculos.os_do_chamado(vinculos, chamado.numero) or sebrae_os_nova.os_da_chegada(
        relatorio, cruzamento.serie, None, chamado.numero, chamado.habilitada_em, f"{chamado.titulo} {chamado.descricao}")
    return cruzamento, os_


def formulario(
    chamados: Sequence[ChamadoSoftExpert],
    registros: Sequence[Mapping[str, Any]],
    relatorio: Optional[Mapping[str, Any]],
    vinculos: Sequence[Mapping[str, Any]] = (),
) -> List[Dict[str, Any]]:
    """One item per new ticket: the automatic columns, the cross-reference status and its candidate count."""
    itens = []
    grupos = _por_nome(registros)
    for chamado in chamados:
        cruzamento, os_ = _cruzar(chamado, registros, relatorio, vinculos, grupos)
        itens.append({
            "numero": chamado.numero,
            "linha": montar_linha(chamado, cruzamento, os_),
            "habilitada_em": chamado.habilitada_em,  # "Habilitada em" bruto do SoftExpert; o cartão mostra "Aberto em"
            "cruzamento": {"status": cruzamento.status, "candidatos": cruzamento.candidatos},
            **sebrae_cruzamento.avisos_de_nome(chamado.descricao, chamado.solicitante, registros),
        })
    return itens


def preenchimentos(
    abertos: Sequence[Mapping[str, Any]],
    registros: Sequence[Mapping[str, Any]],
    relatorio: Optional[Mapping[str, Any]],
    vinculos: Sequence[Mapping[str, Any]] = (),
    indice_endpoint: Optional[Mapping[str, Any]] = None,
    recusadas: Optional[Mapping[str, Sequence[str]]] = None,
) -> Dict[str, Dict[str, str]]:
    """E, K, L and N still empty in old open tickets: the unique equipment of the name in column I gives K, L and N;
    E is the latest OS of the serial the row has or just got that is related to the ticket and not refused for it (``recusadas``, ``os_da_chegada``). K, L and N are never mixed with a different serial
    already in the row. A manual ``vinculos`` entry of the row's UTIC gives E first, even without a serial. ``abertos`` are ``ChamadoAberto.como_dict()`` items; keys of the result are their ``numero``.
    With ``indice_endpoint`` (Endpoint index plus Simpress base serials) E also finds a MacBook whose report serial
    has the other ``S`` spelling, only when that match is unique; K and the report's values stay as they are.
    shortcut: K vs the row's serial still compares as upper-case text (no ``S`` rule), upgrade if one row misses K/L/N because of it."""
    resultado: Dict[str, Dict[str, str]] = {}
    grupos = _por_nome(registros)
    for item in abertos:
        atuais = {letra: str(valor or "").strip() for letra, valor in (item.get("automaticos") or {}).items()}
        usuario = str(item.get("usuario") or "")
        # the person cited in the description wins over the requester; two cited people: nothing by name (a serial the row already has still gives E)
        nome, _ = sebrae_cruzamento.nome_do_chamado(item.get("descricao"), usuario, registros)
        cruzamento = _cruzar_nome(nome, registros, grupos)
        serie_atual = atuais.get("K", "")
        coerente = cruzamento.status == CRUZ_UNICO and (not serie_atual or serie_atual.upper() == cruzamento.serie.strip().upper())
        novos = {"K": cruzamento.serie, "L": cruzamento.modelo, "N": cruzamento.cidade} if coerente else {}
        serie = serie_atual or (cruzamento.serie if coerente else "")
        os_vinculada = sebrae_vinculos.os_do_chamado(vinculos, str(item.get("numero") or ""))
        if os_vinculada:
            novos["E"] = os_vinculada
        elif serie:
            novos["E"] = sebrae_os_nova.os_da_chegada(
                relatorio, serie, indice_endpoint, item.get("numero"), item.get("abertura"),
                f"{item.get('titulo') or ''} {item.get('descricao') or ''}", (recusadas or {}).get(str(item.get("numero") or ""), ()))
        faltam = {letra: _texto_de_celula(valor) for letra, valor in novos.items() if valor and not atuais.get(letra)}
        if faltam:
            resultado[str(item.get("numero") or "")] = faltam
    return resultado


def validar_manuais(manuais: Mapping[str, Any], exigir: bool = True) -> Dict[str, str]:
    """Columns A, B, D, J, R and S as the Dashboard stores them; raises ``ManuaisInvalidos`` with a user message.
    With ``exigir=False`` (Atualizar Dashboard) A, D and J may stay blank; a filled D or J is still restricted."""
    def texto(letra: str) -> str:
        valor = " ".join(str(manuais.get(letra) or "").split())
        if len(valor) > MAX_CAMPO_MANUAL:
            raise ManuaisInvalidos(f"A coluna {letra} aceita até {MAX_CAMPO_MANUAL} caracteres.")
        return _texto_de_celula(valor)

    resultado = {letra: texto(letra) for letra in "ABS"}
    if exigir and not resultado["A"]:
        raise ManuaisInvalidos("Informe o RESPONSÁVEL (coluna A).")
    status = " ".join(str(manuais.get("D") or "").split()).upper()
    if status not in (STATUS_ABERTO, STATUS_FINALIZADO) and (exigir or status):
        raise ManuaisInvalidos("Escolha o STATUS CHAMADO (coluna D): EM ABERTO ou FINALIZADO.")
    tipo = " ".join(str(manuais.get("J") or "").split()).upper()
    if tipo not in TIPOS_CHAMADO and (exigir or tipo):
        raise ManuaisInvalidos("Escolha o TIPO DO CHAMADO (coluna J): INCIDENTE ou SOLICITAÇÃO.")
    encerramento = " ".join(str(manuais.get("R") or "").split())
    if encerramento:
        try:
            datetime.strptime(encerramento, _FORMATO_ENCERRAMENTO)
        except ValueError:
            raise ManuaisInvalidos("DT ENCERRAMENTO (coluna R) deve ser dd/MM/aaaa HH:mm.") from None
    return {**resultado, "D": status, "J": tipo, "R": encerramento}


def titulo_editado(manuais: Mapping[str, Any]) -> str:
    """Title (column G) typed on the site, as the Dashboard stores it; ``""`` when blank, so the SoftExpert title stays.

    Only the Dashboard copy gets it: the ticket is still found by its UTIC number, never by this text."""
    valor = " ".join(str(manuais.get("G") or "").split())
    if len(valor) > MAX_TITULO:
        raise ManuaisInvalidos(f"A coluna G aceita até {MAX_TITULO} caracteres.")
    return _texto_de_celula(valor)


def validar_listas(manuais: Mapping[str, str], listas: Mapping[str, Sequence[str]], atuais: Optional[Mapping[str, str]] = None) -> None:
    """A and B must come from the LISTAS sheet read at import. An old ticket may keep an off-list value it already has."""
    from domains.sebrae_categoria import CATEGORIAS_NOVAS  # tardio: sebrae_categoria importa a gravação

    for letra in "AB":
        valor, opcoes = str(manuais.get(letra) or ""), listas.get(letra) or ()
        if letra == "B" and opcoes:  # categorias aprovadas em 09/11/2026: a atualização as acrescenta em LISTAS!D
            opcoes = [*opcoes, *CATEGORIAS_NOVAS]
        if valor and opcoes and valor not in opcoes and valor != str((atuais or {}).get(letra) or ""):
            raise ManuaisInvalidos(f"A coluna {letra} só aceita os valores da lista do Dashboard (aba LISTAS).")


def linhas_completas(
    chamados: Sequence[ChamadoSoftExpert],
    manuais_por_numero: Mapping[str, Mapping[str, Any]],
    registros: Sequence[Mapping[str, Any]],
    relatorio: Optional[Mapping[str, Any]],
    listas: Optional[Mapping[str, Sequence[str]]] = None,
    exigir: bool = True,
    vinculos: Sequence[Mapping[str, Any]] = (),
) -> List[Dict[str, str]]:
    """Full rows (automatic plus manual columns), in the order of ``chamados``. With ``exigir`` every ticket needs
    valid A, D and J; without it (Atualizar Dashboard) blanks pass and a ticket missing from ``manuais_por_numero`` is blank."""
    if not chamados:
        raise ManuaisInvalidos("Não há chamados novos para exportar.")
    linhas: List[Dict[str, str]] = []
    grupos = _por_nome(registros)
    for chamado in chamados:
        if exigir and chamado.numero not in manuais_por_numero:
            raise ManuaisInvalidos(f"Preencha os campos manuais do {chamado.numero}.")
        try:
            enviados = manuais_por_numero.get(chamado.numero) or {}
            manuais = validar_manuais(enviados, exigir)
            validar_listas(manuais, listas or {})
            titulo = titulo_editado(enviados)
        except ManuaisInvalidos as erro:
            raise ManuaisInvalidos(f"{chamado.numero}: {erro}") from None
        cruzamento, os_ = _cruzar(chamado, registros, relatorio, vinculos, grupos)
        linha = {**montar_linha(chamado, cruzamento, os_), **manuais}
        if titulo:
            linha["G"] = titulo
        linhas.append(linha)
    return linhas


def exportar(
    chamados: Sequence[ChamadoSoftExpert],
    manuais_por_numero: Mapping[str, Mapping[str, Any]],
    registros: Sequence[Mapping[str, Any]],
    relatorio: Optional[Mapping[str, Any]],
    listas: Optional[Mapping[str, Sequence[str]]] = None,
    vinculos: Sequence[Mapping[str, Any]] = (),
) -> Dict[str, Any]:
    """Rows A:P and R:S to paste, in the order of ``chamados``. Every ticket needs valid manual fields."""
    linhas = linhas_completas(chamados, manuais_por_numero, registros, relatorio, listas, vinculos=vinculos)
    bloco_ap, bloco_rs = linhas_para_colar(linhas)
    return {"quantidade": len(linhas), "bloco_a_p": bloco_ap, "bloco_r_s": bloco_rs, "mensagem": MENSAGEM_EXPORTADA}


def dashboard_saida_pendente(caminhos: Caminhos) -> bool:
    """An updated output stays pending until a confirmed send covers its bytes: sent as is, or merged with SharePoint (``sha256_origem``)."""
    from core.integrity import FileBusyError
    from domains.sebrae_finalizacao import ler_envio, ler_enviado
    saida = caminho_saida(caminhos, "Dashboard Operacional_SEBRAE.xlsx")
    if not saida.is_file():
        return False
    digest = hashlib.sha256(saida.read_bytes()).hexdigest()
    state_dir = caminhos.existentes.parent
    if digest == ler_enviado(state_dir):
        return False
    try:
        registro = ler_envio(state_dir)
    except (DomainBusyError, FileBusyError):  # unreadable or busy send record: keep it pending (the safe default)
        return True
    return not (registro and registro["status"] in ("confirmado", "concluido")
                and digest in (registro["sha256"], registro.get("sha256_origem")))
