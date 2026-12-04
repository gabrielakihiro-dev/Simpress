"""Chamado ainda aberto no SoftExpert não recebe D=FINALIZADO à mão no Dashboard (decisão do usuário, 03/12/2026).

Fonte: a última leitura completa da fila de chamados (rotina de Novos, ``fila_aberta`` e ``fila_lida_em`` em
``data/state/sebrae_novos.json``). Um UTIC dessa fila que ia ao Dashboard como FINALIZADO sem passar pela rotina ``fechar``
(edição manual, "Atualizar sem finalizar", ou registro "finalizado por outro técnico") é recusado com 409, salvo
``forcar_finalizacao: true`` (clique do usuário no modal). Ficam livres: chamado já finalizado por este site (``ok`` ou outro
técnico) e qualquer chamado quando nenhuma leitura da fila foi registrada. Forçar não libera o próximo envio: cada envio com
D=FINALIZADO de chamado na fila exige ``forcar`` de novo (revisão de 04/12/2026).
O caminho ``ok`` da rotina ``fechar`` nunca passa por aqui: o próprio SoftExpert confirmou.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable, List, Mapping, Sequence, Tuple

from core.errors import DomainBusyError, DomainConflictError
from core.integrity import FileBusyError
from domains import sebrae_finalizacao as fin, sebrae_novos
from domains.sebrae_chamados import chave_do_numero, extrair_numeros
from domains.sebrae_dashboard_gravacao import CHAVE_DE_LINHA

logger = logging.getLogger("domains.sebrae_fila_aberta")

CODIGO = "chamado_aberto_softexpert"


@dataclass(frozen=True)
class Liberacao:
    """``forcados``: UTICs que só passaram por ``forcar`` (o chamador grava a auditoria antes de gravar a cópia ou devolver o download)."""

    fila_lida_em: str = ""
    forcados: Tuple[str, ...] = ()


def data_da_leitura(fila_lida_em: str) -> str:
    """``dd/MM/aaaa HH:mm`` da hora gravada pela leitura; texto original se não for ISO."""
    try:
        return datetime.fromisoformat(fila_lida_em).strftime("%d/%m/%Y %H:%M")
    except ValueError:
        return fila_lida_em


def mensagem(fila_lida_em: str) -> str:
    return (f"Chamado ainda aberto no SoftExpert na última leitura ({data_da_leitura(fila_lida_em)}). "
            "Leia a fila de novo ou force a finalização no Dashboard.")


def _chaves(numeros: Iterable[str]) -> List[str]:
    achados = set()
    for numero in numeros:
        try:
            achados.add(chave_do_numero(str(numero or "")))
        except ValueError:  # ``linha:<n>`` (sem UTIC) nunca está na fila do SoftExpert
            continue
    return sorted(achados)


def resolver_chaves(chaves: Iterable[str], abertos: Sequence[Mapping[str, Any]]) -> List[str]:
    """``linha:<n>`` (UTIC repetido no Dashboard ou célula C com mais de um UTIC) vira os UTICs da coluna C dessa linha aberta
    (``abertos``: ``ChamadoAberto.como_dict()``), para não escapar do bloqueio; as outras chaves ficam como vieram."""
    por_chave = {str(a.get("numero") or ""): str(a.get("chamado") or "") for a in abertos}
    resolvidas: List[str] = []
    for chave in chaves:
        chave = str(chave or "")
        resolvidas.extend(extrair_numeros(por_chave.get(chave, "")) if chave.startswith(CHAVE_DE_LINHA) else [chave])
    return resolvidas


def ainda_abertos(state_dir: Path, numeros: Iterable[str]) -> Tuple[str, List[str]]:
    """(hora da última leitura, UTICs de ``numeros`` que ela listou como abertos e que ainda não estão liberados)."""
    chaves = _chaves(numeros)
    if not chaves:
        return "", []
    fila = sebrae_novos.ler_fila_aberta(sebrae_novos.caminhos_padrao(state_dir).novos)
    if fila is None:
        return "", []
    lida_em, abertos = fila
    candidatos = [n for n in chaves if n in abertos]
    if not candidatos:
        return lida_em, []
    estado = fin.ler_estado(state_dir)  # ilegível: DomainBusyError (503), nada é gravado
    return lida_em, [
        n for n in candidatos
        if not fin.ja_finalizado_no_item(estado.get(n, {}))
    ]


def exigir_fora_da_fila(state_dir: Path, numeros: Iterable[str], forcar: bool, sem_dados: Iterable[str] = ()) -> Liberacao:
    """409 (``codigo`` = ``chamado_aberto_softexpert``) se algum de ``numeros`` ainda estava aberto na última leitura e
    ``forcar`` não é True. Com ``forcar``, devolve os forçados; chame ``registrar_forcados`` antes de gravar a cópia.
    ``sem_dados``: marcados que não vão à ``fechar`` por falta de descrição ou R; o 409 lista os bloqueados entre eles
    (só o número), para o modal avisar que forçar não finaliza no SoftExpert."""
    lida_em, bloqueados = ainda_abertos(state_dir, numeros)
    if not bloqueados:
        return Liberacao(lida_em)
    if forcar is not True:
        faltam = set(_chaves(sem_dados))
        raise DomainConflictError({
            "codigo": CODIGO, "msg": mensagem(lida_em), "numeros": bloqueados, "sem_dados": [n for n in bloqueados if n in faltam],
            "fila_lida_em": lida_em, "fila_lida_em_texto": data_da_leitura(lida_em),
        })
    return Liberacao(lida_em, tuple(bloqueados))


def registrar_forcados(state_dir: Path, liberacao: Liberacao) -> None:
    """Auditoria "finalização forçada no Dashboard" (só número, data/hora e hora da leitura). Falha levanta (503): nada é gravado nem devolvido depois.

    O registro é a tentativa confirmada pelo usuário (clique em "Forçar finalização"): é gravado antes da cópia e pode ficar
    mesmo se a gravação seguinte falhar (503)."""
    for numero in liberacao.forcados:
        try:
            fin.registrar_finalizacao_forcada(state_dir, numero, liberacao.fila_lida_em)
        except (OSError, FileBusyError) as erro:  # DomainBusyError (estado ilegível) já é 503
            raise DomainBusyError("Não consegui registrar a finalização forçada; nada foi gravado. Tente de novo.") from erro
        logger.info("%s: finalização forçada no Dashboard (aberto na leitura da fila de %s).", numero, liberacao.fila_lida_em)
