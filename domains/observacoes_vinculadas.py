"""Observação do andamento igual entre o chamado (F5) e as OS vinculadas a ele (F6), decidido em 08/12/2026.

Grupo = um chamado ``UTIC-AAAA-N`` + toda OS ligada a ele pelo vínculo efetivo (manual > finalizacao > dashboard,
``sebrae_vinculos.vinculos_efetivos``). OS ligada a mais de um chamado é ambígua e fica fora; ``linha:N`` nunca sincroniza.
Leitura: texto do chamado, se houver; senão o da OS do grupo com ``atualizado_em`` mais novo, desde que a OS não
tenha guardado outro chamado como origem (campo ``chamado``). Nenhuma leitura grava; falha de vínculo só degrada.
Gravação: cada lado valida o texto ORIGINAL (mesma função, mesmo resultado); vínculos lidos em modo estrito (falha = 503
sem gravar nada); os dois arquivos ficam travados juntos; a ordem garante que uma falha no meio deixa a leitura coerente
(com texto: chamado primeiro; sem texto: OS primeiro, chamado por último). Log só com o tipo do erro, nunca com o texto.
"""

from __future__ import annotations

import logging
import re
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, Iterator, List, Mapping, Optional, Tuple

from core.errors import DomainBusyError, DomainValidationError
from core.integrity import FileBusyError, lock_paths
from domains import os_observacoes as os_obs
from domains import sebrae_observacoes as obs
from domains import sebrae_vinculos

logger = logging.getLogger(__name__)

Vinculos = Callable[[], Iterable[Mapping[str, Any]]]
Canon = Tuple[int, int]
_UTIC = re.compile(r"UTIC-(\d{4})-(\d+)")
_MAIS_ANTIGO = datetime.min.replace(tzinfo=obs.FUSO)


def _canon(numero: Any) -> Optional[Canon]:
    """``UTIC-2026-0094`` e ``UTIC-2026-94`` são o mesmo chamado; ``linha:N`` não tem canônico."""
    achado = _UTIC.fullmatch(str(numero or "").strip().upper())
    return (int(achado.group(1)), int(achado.group(2))) if achado else None


def _quando(texto: str) -> datetime:
    try:
        momento = datetime.fromisoformat(texto)
    except (TypeError, ValueError):
        return _MAIS_ANTIGO
    return momento if momento.tzinfo else momento.replace(tzinfo=obs.FUSO)


class _Grupos:
    """Grupos do vínculo efetivo: ``os_do_chamado[canon] = {chave_os: (serie, os)}`` e o inverso, sem OS ambígua."""

    def __init__(self, vinculos: Iterable[Mapping[str, Any]]):
        destinos: Dict[str, set] = {}
        ordens: Dict[str, Tuple[str, str]] = {}
        self.nome: Dict[Canon, str] = {}
        for vinculo in vinculos:
            canon = _canon(vinculo.get("chamado"))
            if canon is None:
                continue
            try:
                chave = os_obs.chave_os(vinculo.get("serie"), vinculo.get("os"))
            except DomainValidationError:
                continue
            destinos.setdefault(chave, set()).add(canon)
            ordens.setdefault(chave, (str(vinculo.get("serie") or ""), str(vinculo.get("os") or "")))
            self.nome.setdefault(canon, f"UTIC-{canon[0]}-{canon[1]}")
        self.chamado_da_os: Dict[str, Canon] = {chave: next(iter(alvos)) for chave, alvos in destinos.items() if len(alvos) == 1}
        self.os_do_chamado: Dict[Canon, Dict[str, Tuple[str, str]]] = {}
        for chave, canon in self.chamado_da_os.items():
            self.os_do_chamado.setdefault(canon, {})[chave] = ordens[chave]


def _mais_novo(entradas: Iterable[Mapping[str, Any]]) -> Optional[Mapping[str, Any]]:
    com_texto = [entrada for entrada in entradas if entrada.get("observacao")]
    return max(com_texto, key=lambda entrada: _quando(str(entrada.get("atualizado_em") or ""))) if com_texto else None


def _por_canon(chamados: Mapping[str, Mapping[str, Any]]) -> Dict[Canon, List[Mapping[str, Any]]]:
    """Entradas dos chamados agrupadas pelo canônico, na ordem do arquivo (o ``max`` de ``_mais_novo`` desempata igual)."""
    indice: Dict[Canon, List[Mapping[str, Any]]] = {}
    for numero, item in chamados.items():
        canon = _canon(numero)
        if canon is not None:
            indice.setdefault(canon, []).append(item)
    return indice


def _efetivo(canon: Canon, chamados: Mapping[Canon, List[Mapping[str, Any]]], das_os: Mapping[str, Mapping[str, Any]], grupos: _Grupos) -> Tuple[str, str]:
    """(texto, atualizado_em) do grupo: o chamado vence; sem texto no chamado, a OS mais nova cuja origem é este chamado
    (ou sem origem gravada); senão vazio. A origem impede que uma OS religada empreste o texto do chamado anterior."""
    escolhido = _mais_novo(chamados.get(canon, []))
    if escolhido is None:
        escolhido = _mais_novo(
            das_os[chave] for chave in grupos.os_do_chamado.get(canon, {})
            if chave in das_os and _canon(das_os[chave].get("chamado")) in (None, canon)
        )
    if escolhido is None:
        return "", ""
    return str(escolhido["observacao"]), str(escolhido.get("atualizado_em") or "")


def _por_chave(lista_os: Iterable[Mapping[str, Any]]) -> Dict[str, Mapping[str, Any]]:
    resultado: Dict[str, Mapping[str, Any]] = {}
    for item in lista_os:
        try:
            resultado[os_obs.chave_os(item.get("serie"), item.get("os"))] = item
        except DomainValidationError:
            continue
    return resultado


def texto_de(mapa: Mapping[str, Mapping[str, Any]], numero: Any) -> str:
    """Texto do chamado no mapa de ``ler_dos_chamados``: chave exata; sem texto nela, a mesma UTIC com outra grafia (``0094`` = ``94``)."""
    chave = str(numero or "")
    texto = str((mapa.get(chave) or {}).get("observacao") or "")
    canon = _canon(chave)
    if texto or canon is None:
        return texto
    return next((str(item.get("observacao")) for outro, item in mapa.items() if item.get("observacao") and _canon(outro) == canon), "")


def ler_dos_chamados(state_dir: Path, arquivo_os: Optional[Path], vinculos: Vinculos) -> Dict[str, Dict[str, Any]]:
    """Mesmo formato de ``sebrae_observacoes.ler_observacoes``, com o texto efetivo do grupo.

    Chamado sem entrada própria entra (sem destaque) quando o grupo tem texto. Falha no arquivo das OS ou nos
    vínculos não derruba a F5: volta só o que o chamado tem."""
    proprias = obs.ler_observacoes(state_dir)
    if arquivo_os is None:
        return proprias
    try:
        das_os = _por_chave(os_obs.ler_observacoes(arquivo_os, com_chamado=True))
        if not das_os:  # sem texto nas OS o efetivo de cada chamado é o próprio: dispensa resolver vínculos
            return proprias
        grupos = _Grupos(vinculos())
    except Exception as error:  # noqa: BLE001 - leitura degrada; só o tipo vai ao log
        logger.warning("Observações vinculadas às OS indisponíveis na leitura dos chamados (%s).", type(error).__name__)
        return proprias
    resultado = dict(proprias)
    indice = _por_canon(proprias)
    for numero, item in proprias.items():
        canon = _canon(numero)
        if canon in grupos.os_do_chamado:
            texto, quando = _efetivo(canon, indice, das_os, grupos)
            resultado[numero] = {**item, "observacao": texto, "atualizado_em": quando}
    for canon in grupos.os_do_chamado:
        if canon not in indice:
            texto, quando = _efetivo(canon, indice, das_os, grupos)
            if texto:
                resultado[grupos.nome[canon]] = {"observacao": texto, "atualizado_em": quando, "destaque": False, "destaque_em": ""}
    return resultado


def ler_das_os(arquivo_os: Path, state_dir: Optional[Path], vinculos: Vinculos) -> List[Dict[str, str]]:
    """Mesmo formato de ``os_observacoes.ler_observacoes``, com o texto efetivo do grupo.

    OS vinculada sem registro próprio entra quando o grupo tem texto; OS do grupo sem texto efetivo (só guarda o de
    outro chamado) fica de fora, igual ao chamado. Arquivo das OS ilegível continua sendo erro; falha no arquivo dos
    chamados ou nos vínculos degrada para o que a OS tem. O campo interno ``chamado`` nunca sai daqui."""
    if state_dir is None:
        return os_obs.ler_observacoes(arquivo_os)
    com_origem = os_obs.ler_observacoes(arquivo_os, com_chamado=True)
    proprias = [{k: v for k, v in item.items() if k != "chamado"} for item in com_origem]
    try:
        chamados = obs.ler_observacoes(state_dir)
        if not proprias and not any(item["observacao"] for item in chamados.values()):
            return proprias
        grupos = _Grupos(vinculos())
    except Exception as error:  # noqa: BLE001 - leitura degrada; só o tipo vai ao log
        logger.warning("Observações vinculadas aos chamados indisponíveis na leitura das OS (%s).", type(error).__name__)
        return proprias
    das_os = _por_chave(com_origem)
    indice = _por_canon(chamados)
    resultado: List[Dict[str, str]] = []
    for item in proprias:
        canon = grupos.chamado_da_os.get(_chave_ou_vazio(item))
        if canon is None:
            resultado.append(item)
            continue
        texto, quando = _efetivo(canon, indice, das_os, grupos)
        if texto:
            resultado.append({**item, "observacao": texto, "atualizado_em": quando})
    for canon, ordens in grupos.os_do_chamado.items():
        texto, quando = _efetivo(canon, indice, das_os, grupos)
        if texto:
            resultado.extend(
                {"serie": serie, "os": ordem, "observacao": texto, "atualizado_em": quando}
                for chave, (serie, ordem) in ordens.items() if chave not in das_os
            )
    return resultado


def _chave_ou_vazio(item: Mapping[str, Any]) -> str:
    try:
        return os_obs.chave_os(item.get("serie"), item.get("os"))
    except DomainValidationError:
        return ""


def _numeros_do_canon(state_dir: Path, canon: Canon) -> List[str]:
    return [numero for numero in obs.ler_observacoes(state_dir) if _canon(numero) == canon]


def _grupos_para_gravar(vinculos: Vinculos) -> _Grupos:
    """Vínculos em modo estrito: falha do Dashboard ou das marcas vira 503 antes de gravar (grupo menor perderia texto)."""
    with sebrae_vinculos.estrito():
        return _Grupos(vinculos())


@contextmanager
def _trava_conjunta(state_dir: Path, arquivo_os: Path) -> Iterator[None]:
    """Os dois arquivos juntos (``lock_paths`` é reentrante): F5 e F6 nunca intercalam a gravação de um grupo."""
    try:
        with lock_paths([obs.caminho_observacoes(state_dir), arquivo_os]):
            yield
    except FileBusyError as error:
        raise DomainBusyError("O registro de observações está ocupado no momento. Tente novamente em instantes.") from error


def salvar_pelo_chamado(state_dir: Path, arquivo_os: Optional[Path], numero: Any, texto: Any, vinculos: Vinculos) -> Dict[str, Any]:
    """Grava o chamado e cada OS do grupo com o mesmo texto; devolve o retorno de ``sebrae_observacoes.salvar_observacao``.

    Vínculos e arquivos são lidos antes de qualquer gravação: se falharem, nada é gravado. Cada gravação recebe o texto
    original (validar de novo o já limpo estouraria o limite com o apóstrofo ou a máscara)."""
    chave = obs.validar_numero_observacao(numero)
    limpo = obs.validar_observacao(texto)  # só decide vazio ou não
    canon = _canon(chave)
    if canon is None or arquivo_os is None:
        return obs.salvar_observacao(state_dir, chave, texto)
    grupos = _grupos_para_gravar(vinculos)
    ordens = list(grupos.os_do_chamado.get(canon, {}).values())
    if not ordens:
        return obs.salvar_observacao(state_dir, chave, texto)
    with _trava_conjunta(state_dir, arquivo_os):
        os_obs.ler_observacoes(arquivo_os)  # arquivo das OS ilegível: para antes de gravar o chamado
        irmaos = [outro for outro in _numeros_do_canon(state_dir, canon) if outro != chave]
        if limpo:
            resposta = obs.salvar_observacao(state_dir, chave, texto)
            for outro in irmaos:
                obs.salvar_observacao(state_dir, outro, texto)
            for serie, ordem in ordens:
                os_obs.salvar_observacao(arquivo_os, serie, ordem, texto, grupos.nome[canon])
            return resposta
        for serie, ordem in ordens:
            os_obs.salvar_observacao(arquivo_os, serie, ordem, "")
        for outro in irmaos:
            obs.salvar_observacao(state_dir, outro, "")
        return obs.salvar_observacao(state_dir, chave, "")


def salvar_pela_os(arquivo_os: Path, state_dir: Optional[Path], serie: str, ordem_servico: str, texto: Any, vinculos: Vinculos) -> Dict[str, str]:
    """Grava a OS, o chamado do grupo (destaque preservado) e as outras OS com o mesmo texto; devolve a entrada da OS.

    Vínculos e arquivos são lidos antes de qualquer gravação: se falharem, nada é gravado. Cada gravação recebe o texto original."""
    chave = os_obs.chave_os(serie, ordem_servico)
    limpo = obs.validar_observacao(texto)  # só decide vazio ou não
    if state_dir is None:
        return os_obs.salvar_observacao(arquivo_os, serie, ordem_servico, texto)
    grupos = _grupos_para_gravar(vinculos)
    canon = grupos.chamado_da_os.get(chave)
    if canon is None:
        return os_obs.salvar_observacao(arquivo_os, serie, ordem_servico, texto)
    nome = grupos.nome[canon]
    outras = [ordem for outra, ordem in grupos.os_do_chamado[canon].items() if outra != chave]
    with _trava_conjunta(state_dir, arquivo_os):
        os_obs.ler_observacoes(arquivo_os)  # arquivo das OS ilegível: para antes de gravar o chamado
        chamados = _numeros_do_canon(state_dir, canon) or [nome]
        if limpo:
            for numero in chamados:
                obs.salvar_observacao(state_dir, numero, texto)
            entrada = os_obs.salvar_observacao(arquivo_os, serie, ordem_servico, texto, nome)
            for outra_serie, outra_ordem in outras:
                os_obs.salvar_observacao(arquivo_os, outra_serie, outra_ordem, texto, nome)
            return entrada
        entrada = os_obs.salvar_observacao(arquivo_os, serie, ordem_servico, "")
        for outra_serie, outra_ordem in outras:
            os_obs.salvar_observacao(arquivo_os, outra_serie, outra_ordem, "")
        for numero in chamados:
            obs.salvar_observacao(state_dir, numero, "")
        return entrada
