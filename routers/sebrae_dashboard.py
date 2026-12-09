"""Chamados Sebrae na tela Automação: importar o Dashboard, listar os novos, gerar as linhas para colar e
atualizar uma CÓPIA do Dashboard.

O Dashboard original nunca é alterado por aqui; no SoftExpert só a confirmação de associar o chamado ao usuário e, a pedido do
usuário (D = FINALIZADO), a finalização do chamado pela rotina ``fechar`` (scripts/sebrae_fechar.py).
O importado fica em ``data/state`` (números já lançados, listas A/B, chamados abertos e a cópia do .xlsx); a leitura
do SoftExpert é a rotina ``sebrae`` (scripts/sebrae_leitura.py).
Ver docs/operacao/sincronizar-chamados-sebrae.md ("Tela no site").
"""

from __future__ import annotations

import asyncio
import base64
import logging
import re
from pathlib import Path
from typing import Any, Dict, List, Literal, Mapping, Optional, Sequence, Tuple

from fastapi import APIRouter, Body, File, Query, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from core.errors import DomainBusyError, DomainConflictError, DomainValidationError
from core.config import REGIONAL_REPRESENTATIVE_DEFAULTS_FILE, REGIONAL_REPRESENTATIVES_FILE, format_size_limit
from core.integrity import atomic_write_json, lock_paths
from domains import (
    local_setup, observacoes_vinculadas, sebrae_credenciais, sebrae_dashboard_gravacao, sebrae_finalizacao as fin,
    sebrae_historico, sebrae_novos, sebrae_observacoes as obs, sebrae_os_recusadas,
)
from domains import sebrae_categoria  # noqa: F401 - reexportado: os testes fazem patch.object(rota_sebrae.sebrae_categoria, ...)
from domains.sebrae_chamados import chave_do_numero, mascarar_cpfs
from domains import sebrae_dashboard_atualizacao as atualizacao, sebrae_dashboard_importacao as importacao, sebrae_dashboard_tela as tela
from domains import sebrae_dashboard_rotinas as rotinas
from domains.sebrae_dashboard import DashboardInvalido, ler_coluna_c
from domains.sebrae_dashboard_tela import NOME_ATUALIZADO as NOME_ATUALIZADO, SebraeDashboardServices as SebraeDashboardServices  # reexportados (main.py e testes)

MAX_CHAMADOS_POR_EXPORTACAO = 200
logger = logging.getLogger(__name__)


class ChamadoManual(BaseModel):
    model_config = ConfigDict(extra="forbid")

    numero: str = Field(..., min_length=1, max_length=40)
    A: str = Field("", max_length=200)
    B: str = Field("", max_length=200)
    D: str = Field("", max_length=40)
    J: str = Field("", max_length=40)
    R: str = Field("", max_length=40)
    S: str = Field("", max_length=200)
    G: str = Field("", max_length=sebrae_novos.MAX_TITULO)  # title typed on the site; blank keeps the one from SoftExpert/Dashboard


class AtualizarPayload(BaseModel):
    """``chamados``: novos, escritos nas primeiras linhas livres. ``edicoes``: antigos EM ABERTO/sem status, só campos manuais."""

    model_config = ConfigDict(extra="forbid")

    chamados: List[ChamadoManual] = Field(default_factory=list, max_length=MAX_CHAMADOS_POR_EXPORTACAO)
    edicoes: List[ChamadoManual] = Field(default_factory=list, max_length=MAX_CHAMADOS_POR_EXPORTACAO)
    versao_importacao: str = Field("", max_length=128)
    finalizar_softexpert: bool = False  # só True (diálogo "Atualizar e finalizar") dispara a rotina fechar em massa; irreversível
    enviar_sharepoint: bool = False  # True (clique em "Atualizar Dashboard") inicia a rotina enviar depois da cópia gravada, se a fechar não rodou
    # Decisão do usuário (25/11/2026): UTICs que o usuário confirmou na tela como finalizados por outro técnico; só eles, se a leitura
    # e a fechar não os acharem, viram ``finalizado_outro_tecnico`` (A, B, D=FINALIZADO e R conferidos antes; só com ``finalizar_softexpert``).
    confirmar_outro_tecnico: List[str] = Field(default_factory=list, max_length=MAX_CHAMADOS_POR_EXPORTACAO)
    # Decisão do usuário (03/12/2026): só o clique em "Forçar finalização" (modal do 409 `chamado_aberto_softexpert`) manda True;
    # libera D=FINALIZADO de chamado ainda aberto na última leitura da fila. O Assistente nunca manda.
    forcar_finalizacao: bool = Field(False, strict=True)

    @field_validator("confirmar_outro_tecnico")
    @classmethod
    def canonizar_confirmados(cls, numeros: List[str]) -> List[str]:
        """Revisão (04/12/2026): normaliza uma vez na entrada (" utic-…" vira "UTIC-…") para o domínio comparar chaves canônicas;
        valor sem UTIC válido fica só com strip e não casa com nada (as edições exigem o número exato da planilha, senão 422)."""
        canonicos = []
        for numero in numeros:
            try:
                canonicos.append(chave_do_numero(numero))
            except ValueError:
                canonicos.append(str(numero).strip())
        return list(dict.fromkeys(canonicos))


class FinalizarPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    numero: str = Field(..., min_length=1, max_length=40)
    versao_importacao: str = Field("", max_length=128)
    confirmado: bool = False  # clique explícito após o diálogo "Confirmar finalização"; sem isso nada é disparado
    # DT ENCERRAMENTO (R) "dd/MM/aaaa HH:mm" informada pelo usuário (Assistente); vazia, vale o R deste chamado em `chamados`/`edicoes` ou no Dashboard importado.
    encerramento: str = Field("", max_length=40)
    # Mesmo corpo do "Atualizar Dashboard" (todos os novos em `chamados`, todos os antigos editados em `edicoes`): a cópia de saída é refeita da importada, então mandar só este chamado apagaria os demais.
    chamados: List[ChamadoManual] = Field(default_factory=list, max_length=MAX_CHAMADOS_POR_EXPORTACAO)
    edicoes: List[ChamadoManual] = Field(default_factory=list, max_length=MAX_CHAMADOS_POR_EXPORTACAO)
    # Decisão do usuário (25/11/2026): confirmação explícita, na tela, de que este chamado foi finalizado por outro técnico; o Assistente nunca manda.
    confirmar_outro_tecnico: bool = Field(False, strict=True)
    forcar_finalizacao: bool = Field(False, strict=True)  # mesmo campo do AtualizarPayload; o Assistente nunca manda


class DescricaoPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    descricao_finalizacao: str = Field("", max_length=fin.MAX_DESCRICAO * 2)  # the exact limit is checked (and explained) by the domain


class DescricaoEditadaPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    descricao: str = Field("", max_length=fin.MAX_DESCRICAO * 2)  # limite exato e mensagem ficam no domínio


class ObservacaoPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    observacao: str = Field("", max_length=4000)


class OsRecusadaPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    os: str = Field(max_length=64)  # letras, números e hífen até 32 (sem espaços, em maiúsculas); a mensagem exata vem do domínio


class DestaquePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    destaque: bool = Field(..., strict=True)


class FichaPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ficha: Dict[str, Any]

    @field_validator("ficha")
    @classmethod
    def validar_campos(cls, ficha: Dict[str, Any]) -> Dict[str, Any]:
        for campo in ("titulo", "solicitante"):
            if campo in ficha and not isinstance(ficha[campo], str):
                raise ValueError(f"{campo} precisa ser texto.")
        for campo in ("fatos", "detalhes"):
            if campo in ficha and (not isinstance(ficha[campo], list) or any(
                not isinstance(par, list) or len(par) != 2 or not all(isinstance(valor, str) for valor in par)
                for par in ficha[campo]
            )):
                raise ValueError(f"{campo} precisa ser uma lista de pares de textos.")
        if "manuais" in ficha and (not isinstance(ficha["manuais"], dict) or any(
            not isinstance(valor, str) for valor in ficha["manuais"].values()
        )):
            raise ValueError("manuais precisa ser um objeto com valores textuais.")
        return ficha


class RecuperacaoEnvioPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    envio_id: str = Field(..., pattern=r"^[a-f0-9]{32}$")
    acao: Literal["limpar", "confirmar_recebimento", "declarar_nao_enviado", "concluir_legado"]
    confirmacao: str = Field("", max_length=100)


class LerAntigosPayload(BaseModel):
    """Corpo opcional de ``POST /api/sebrae/antigos/ler``: com ``numero``, relê só esse antigo em aberto."""

    model_config = ConfigDict(extra="forbid")

    numero: str = Field(..., min_length=1, max_length=40)


class ConflitosPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    escolhas: Dict[str, Literal["sharepoint", "site"]] = Field(..., max_length=500)
    enviar: bool = Field(False, strict=True)
    versao_importacao: str = Field("", max_length=128)


class ReenvioSnapshotPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    envio_id: str = Field(..., pattern=r"^[a-f0-9]{32}$")
    sha256: str = Field(..., pattern=r"^[a-f0-9]{64}$")
    confirmado: bool = Field(False, strict=True)


class DesfazerOutroTecnicoPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    numero: str = Field(..., max_length=40)
    confirmado: bool = Field(False, strict=True)


def create_sebrae_dashboard_router(services: SebraeDashboardServices) -> APIRouter:
    router = APIRouter()

    def _base_guard() -> Path:
        return rotinas.base_guard(services)

    def _exigir_versao(versao: str) -> None:
        atual = sebrae_novos.ler_existentes(services.caminhos().existentes)
        if atual is None:
            raise DomainValidationError("Importe o Dashboard antes de atualizar ou finalizar.", status_code=422)
        if not versao or versao != atual["versao"]:
            raise DomainConflictError("O Dashboard foi reimportado ou a tela está desatualizada. Recarregue e confira os campos antes de atualizar ou finalizar. Nada foi gravado ou finalizado.")

    def _pasta_estado() -> Path:
        return tela.pasta_estado(services)

    def _nomes_representantes() -> List[Any]:
        """Nomes dos representantes regionais (padrão local e alterados); arquivo ilegível vale só o padrão."""
        try:
            salvos, _ = local_setup.load_regional_representatives(REGIONAL_REPRESENTATIVES_FILE)
        except Exception as erro:  # noqa: BLE001 - só serve para mascarar nomes; o padrão continua valendo
            logger.warning("Representantes regionais ilegíveis; vale só o padrão (%s).", type(erro).__name__)
            salvos = {}
        # O padrão vem do arquivo local (o código tem os nomes em branco): sem ele os nomes reais deixariam de ser mascarados.
        padroes_efetivos, _ = local_setup.effective_regional_representative_defaults(REGIONAL_REPRESENTATIVE_DEFAULTS_FILE)
        padroes = [dados.get("nome") for dados in padroes_efetivos.values()]
        return [*padroes, *(dados.get("nome") for dados in salvos.values() if isinstance(dados, dict))]

    def _nomes_pessoas() -> List[Any]:
        """Nomes conhecidos de pessoas (inventário e representantes): nunca viram palavra do índice nem saem para a IA."""
        return [*(registro.get("nome") for registro in services.registros()), *_nomes_representantes()]

    @router.get("/api/sebrae/novos")
    def novos_chamados():
        """Dashboard importado e chamados novos lidos do SoftExpert, com as colunas automáticas já calculadas."""
        return JSONResponse(tela.estado(services, _nomes_pessoas), headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/dashboard")
    async def importar_dashboard(file: UploadFile = File(...), automatico: bool = Query(False)):
        nome = re.split(r"[/\\]", str(file.filename or ""))[-1]
        if not nome.lower().endswith(".xlsx"):
            raise DomainValidationError("Selecione o Dashboard Operacional_SEBRAE em .xlsx.", status_code=422)
        limite = services.max_upload_bytes()
        conteudo = await file.read(limite + 1)
        if not conteudo:
            raise DomainValidationError("O arquivo do Dashboard está vazio.", status_code=422)
        if len(conteudo) > limite:
            raise DomainValidationError(f"O Dashboard excede o limite de {format_size_limit(limite)}.", status_code=413)
        try:
            numeros = await asyncio.to_thread(ler_coluna_c, conteudo)
        except DashboardInvalido as erro:
            raise DomainValidationError(str(erro), status_code=422) from None
        return await asyncio.to_thread(_importar_bloqueado, conteudo, numeros, nome, automatico)

    def _importar_bloqueado(conteudo: bytes, numeros: Any, nome: str, automatico: bool):
        with lock_paths([_base_guard()]):
            ativa = rotinas.rotina_em_andamento(services)
            if ativa is None and services.runner is not None and (orfaos := fin.descartar_job_orfao(_pasta_estado())) is not None:  # mesma regra de ``rotinas.exigir_rotina_livre``
                logger.warning("Pedido de finalização órfão descartado (%s chamado(s)).", orfaos)
            if fin.job_pendente(_pasta_estado()) or (ativa is not None and ativa.get("rotina") in ("fechar", "enviar")):
                raise DomainConflictError("Aguarde a finalização em andamento antes de reimportar o Dashboard.")
            corpo = importacao.importar(services, conteudo, numeros, nome, automatico, _nomes_pessoas)
            return JSONResponse(corpo, headers={"Cache-Control": "no-store"})

    @router.get("/api/sebrae/historico")
    def listar_historico(
        limite: int = Query(50, ge=1, le=200),
        pagina: int = Query(1, ge=1, le=1000),
        tipo: str = Query("", pattern="^(importacao|busca)?$"),
    ):
        """Importações e buscas, da mais recente para a mais antiga; itens leves (só contagens)."""
        try:
            corpo = sebrae_historico.listar(services.caminhos().historico, limite, pagina, tipo)
        except sebrae_historico.HistoricoIlegivel as erro:
            raise DomainBusyError(str(erro)) from None
        return JSONResponse(corpo, headers={"Cache-Control": "no-store"})

    @router.get("/api/sebrae/historico/{entrada_id}")
    def detalhe_historico(entrada_id: str):
        try:
            entrada = sebrae_historico.obter(services.caminhos().historico, entrada_id)
        except sebrae_historico.HistoricoIlegivel as erro:
            raise DomainBusyError(str(erro)) from None
        if entrada is None:
            raise DomainValidationError("Entrada do histórico não encontrada.", status_code=404)
        return JSONResponse(entrada, headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/dashboard/atualizar")
    def atualizar_dashboard(payload: AtualizarPayload):
        """Cópia do Dashboard importado com os chamados novos e as edições; o original e a cópia guardada ficam intactos.

        Responsável, Status e Tipo podem ficar em branco (a linha é gravada sem eles). Série, Modelo, Cidade e OS vazios dos
        antigos em aberto são preenchidos pelo nome da coluna I. 422 se não houver importação válida, se um Status/Tipo
        preenchido for inválido, se o chamado repetir ou se a Tabela3 não tiver linhas livres."""
        with lock_paths([_base_guard()]):
            _exigir_versao(payload.versao_importacao)
            # fechar/enviar (ou o pedido esperando) gravam D e R na mesma saída: refazê-la agora a deixaria sem o recém-finalizado
            rotinas.exigir_sem_finalizacao(services, "Aguarde a finalização ou o envio em andamento antes de atualizar o Dashboard. Nada foi gravado.")
            confirmados = dict.fromkeys(payload.confirmar_outro_tecnico, "") if payload.finalizar_softexpert else None
            # Os que vão à fechar entram na cópia sem D/R (a fechar grava depois do ok); o FINALIZADO que fica passa pela fila (409).
            adiados: List[str] = []
            sem_dados: List[str] = []  # pulados por falta de descrição ou R: o 409 de chamado aberto os lista (forçar não os finaliza)

            def adiar(marcados: Mapping[str, Any]) -> List[str]:
                numeros, pulados, _ = rotinas.triar_marcados(services, marcados)
                adiados[:] = numeros
                sem_dados[:] = [p["numero"] for p in pulados if p["motivo"] in (fin.STATUS_SEM_DESCRICAO, fin.STATUS_SEM_ENCERRAMENTO)]
                return adiados

            importado, resultado, conteudo, gravada, edicoes = _gravar_atualizacao(
                payload.chamados, payload.edicoes, exigir_encerramento=True, confirmados=confirmados,
                adiar=adiar if payload.finalizar_softexpert else None, forcar=payload.forcar_finalizacao, sem_dados=sem_dados,
            )
            fechar = (
                # o download já saiu sem D e R dos adiados: ``adiados`` faz a tela avisar que o Dashboard ficou sem FINALIZADO
                {**rotinas.fechar_inativo("A cópia de saída não foi gravada; nada foi finalizado."), "adiados": list(adiados)} if not gravada
                else rotinas.finalizar_marcados(services, {**{c.numero: {"D": c.D, "R": c.R} for c in payload.chamados}, **edicoes}, payload.confirmar_outro_tecnico)
                if payload.finalizar_softexpert
                else rotinas.fechar_inativo("finalização no SoftExpert não confirmada")
            )
            return JSONResponse({
                "arquivo": NOME_ATUALIZADO,
                "base": {"arquivo": importado["arquivo"], "importado_em": importado["importado_em"]},
                "linhas": [
                    {"numero": g.numero, "linha": g.linha, "tipo": g.tipo, "celulas": list(g.celulas)} for g in resultado.linhas
                ],
                "conteudo_base64": base64.b64encode(conteudo).decode("ascii"),
                "fechar": fechar,
                "enviar": rotinas.enviar_apos_atualizar(
                    services, payload.enviar_sharepoint, gravada, bool(fechar["iniciado"]), payload.finalizar_softexpert,
                ),
            }, headers={"Cache-Control": "no-store"})

    def _gravar_atualizacao(
        chamados: Sequence[ChamadoManual], edicoes: Sequence[ChamadoManual], *, aceita_vazio: bool = False,
        exigir_encerramento: bool = False, confirmados: Optional[Mapping[str, str]] = None,
        adiar: Any = None, forcar: bool = False, sem_dados: Sequence[str] = (),
    ):
        return atualizacao.gravar_atualizacao(
            services, [c.model_dump() for c in chamados], [e.model_dump() for e in edicoes], _nomes_pessoas,
            aceita_vazio=aceita_vazio, exigir_encerramento=exigir_encerramento, confirmados=confirmados, adiar=adiar, forcar=forcar,
            sem_dados=sem_dados,
        )

    def _chave_ou_vazio(numero: Any) -> str:
        try:
            return chave_do_numero(str(numero or ""))
        except ValueError:
            return ""

    def _entre_os_abertos(numero: str) -> Tuple[str, bool]:
        """``(numero, True)`` para antigo EM ABERTO/sem status do Dashboard importado ou novo da última busca; sem Dashboard importado, 422."""
        numero = fin.validar_numero(numero)
        abertos = sebrae_novos.chamados_em_aberto(services.caminhos())
        if abertos is None:
            raise DomainValidationError("Importe o Dashboard antes.", status_code=422)
        return numero, numero in abertos

    def _caminho_finalizavel(numero: str, *, finalizado_no_dashboard: bool = False) -> Tuple[str, Optional[Dict[str, Any]]]:
        """``(numero, None)``: antigo EM ABERTO/sem status do Dashboard importado ou novo da última busca (ainda fora do Dashboard).
        ``(numero, dados)``: decisão do usuário (05/12/2026), FINALIZADO no Dashboard e ainda aberto na fila do SoftExpert
        (``rotinas.finalizado_so_no_dashboard``); só com ``finalizado_no_dashboard``, fechado por padrão (revisão de 05/12/2026): só
        PUT /finalizacao, PUT /ficha, POST /anexo, POST /finalizar-softexpert e DELETE /anexo (os dois de anexo, fora dos abertos, decidem o
        caminho sob a trava da base e só agem sem finalização pendente ou rodando) o ligam. Fora disso, o 422 de sempre."""
        numero, aberto = _entre_os_abertos(numero)
        if aberto:
            return numero, None
        dados = rotinas.finalizado_so_no_dashboard(services, numero) if finalizado_no_dashboard else None
        if dados is not None:
            return numero, dados
        raise DomainValidationError(f"{numero} não é um chamado antigo EM ABERTO nem um chamado novo da busca.", status_code=422)

    def _exigir_finalizavel(numero: str, *, finalizado_no_dashboard: bool = False) -> str:
        return _caminho_finalizavel(numero, finalizado_no_dashboard=finalizado_no_dashboard)[0]

    @router.put("/api/sebrae/chamados/{numero}/finalizacao")
    def definir_descricao(numero: str, payload: DescricaoPayload):
        """Texto de "Detalhes do Atendimento Realizado" deste chamado; vazio apaga."""
        numero = _exigir_finalizavel(numero, finalizado_no_dashboard=True)
        item = fin.definir_descricao(_pasta_estado(), numero, payload.descricao_finalizacao)
        return JSONResponse({"numero": numero, **fin.publico(item)}, headers={"Cache-Control": "no-store"})

    @router.put("/api/sebrae/chamados/{numero}/descricao")
    def definir_descricao_editada(numero: str, payload: DescricaoEditadaPayload):
        """Lápis do cartão: texto do bloco "Descrição" editado neste site. Vai à coluna H da cópia do Dashboard no próximo "Atualizar"
        (linha nova ou antigo em aberto de chave UTIC); o SoftExpert e a rotina ``fechar`` nunca o recebem. Vazio restaura o original só
        no site: não apaga nem desfaz um H já enviado (o usuário corrige à mão no Dashboard)."""
        numero = _exigir_finalizavel(numero)  # linha FINALIZADO não recebe H do site
        item = fin.definir_descricao_editada(_pasta_estado(), numero, sebrae_novos.descricao_segura(payload.descricao))
        # `descricao` = o que o cartão passa a mostrar; ao restaurar, o texto original lido do SoftExpert
        return JSONResponse(
            {"numero": numero, "descricao": item.get("descricao_editada") or _descricao_original(numero), **fin.publico(item)},
            headers={"Cache-Control": "no-store"},
        )

    def _descricao_original(numero: str) -> str:
        caminhos = services.caminhos()
        novos = sebrae_novos.ler_novos(caminhos.novos)
        achado = next((c.descricao for c in novos["chamados"] if c.numero == numero), None) if novos else None
        if achado is not None:
            return achado
        # antigo: a coluna H do Dashboard vale primeiro (o cartão mostra a mesma), depois a leitura do SoftExpert
        importado = sebrae_novos.ler_existentes(caminhos.existentes)
        no_dashboard = next((str(a.get("descricao") or "") for a in (importado or {}).get("abertos", []) if str(a.get("numero")) == numero), "")
        return no_dashboard or sebrae_novos.ler_antigos(sebrae_novos.caminho_antigos(caminhos)).get(numero, {}).get("descricao", "")

    @router.put("/api/sebrae/chamados/{numero}/ficha")
    def definir_ficha(numero: str, payload: FichaPayload):
        """Cartão do chamado como estava na tela ao finalizar; aparece de novo em "Chamados finalizados"."""
        numero = _exigir_finalizavel(numero, finalizado_no_dashboard=True)
        fin.definir_ficha(_pasta_estado(), numero, payload.ficha)
        return JSONResponse({"numero": numero}, headers={"Cache-Control": "no-store"})

    @router.put("/api/sebrae/chamados/{numero}/observacao")
    def definir_observacao(numero: str, payload: ObservacaoPayload):
        """Anotação interna do chamado (salva automaticamente em disco, sem tocar SoftExpert nem Dashboard); vai igual às OS vinculadas."""
        resultado = observacoes_vinculadas.salvar_pelo_chamado(
            _pasta_estado(), services.observacoes_os() if services.observacoes_os else None, numero, payload.observacao, services.vinculos_efetivos,
        )
        return JSONResponse(resultado, headers={"Cache-Control": "no-store"})

    @router.put("/api/sebrae/chamados/{numero}/os-recusada")
    def recusar_os(numero: str, payload: OsRecusadaPayload):
        """Recusa (ou mantém) a OS sugerida: o par chamado + OS nunca mais é sugerido nem trocado sozinho (só local)."""
        sebrae_os_recusadas.recusar(_pasta_estado(), fin.validar_numero(numero), payload.os)  # só UTIC-AAAA-N: linha:N não identifica o chamado
        return JSONResponse({"ok": True}, headers={"Cache-Control": "no-store"})

    @router.put("/api/sebrae/chamados/{numero}/os-manter")
    def manter_os(numero: str, payload: OsRecusadaPayload):
        """Mantém a OS que já está na E (aviso "sem relação" encerrado); só local, nada é gravado no Dashboard."""
        sebrae_os_recusadas.manter(_pasta_estado(), fin.validar_numero(numero), payload.os)  # só UTIC-AAAA-N: linha:N não identifica o chamado
        return JSONResponse({"ok": True}, headers={"Cache-Control": "no-store"})

    @router.put("/api/sebrae/chamados/{numero}/os-remover")
    def remover_os(numero: str, payload: OsRecusadaPayload):
        """Recusa a OS e manda limpar a E: a próxima gravação do Dashboard esvazia só a E que ainda for essa OS."""
        sebrae_os_recusadas.remover(_pasta_estado(), fin.validar_numero(numero), payload.os)  # só UTIC-AAAA-N: linha:N não identifica o chamado
        return JSONResponse({"ok": True}, headers={"Cache-Control": "no-store"})

    @router.put("/api/sebrae/chamados/{numero}/os-juntas")
    def juntar_os(numero: str, payload: OsRecusadaPayload):
        """Manter as duas (04/12/2026): a OS sugerida fica no chamado junto com a da E; só local, a E muda só quando a dela finalizar."""
        sebrae_os_recusadas.juntar(_pasta_estado(), fin.validar_numero(numero), payload.os)  # só UTIC-AAAA-N: linha:N não identifica o chamado
        return JSONResponse({"ok": True}, headers={"Cache-Control": "no-store"})

    @router.put("/api/sebrae/chamados/{numero}/destaque")
    def definir_destaque(numero: str, payload: DestaquePayload):
        """Destaque manual do chamado (só local, inclusive finalizado; fica até o usuário tirar)."""
        resultado = obs.definir_destaque(_pasta_estado(), numero, payload.destaque)
        return JSONResponse(resultado, headers={"Cache-Control": "no-store"})

    @router.get("/api/sebrae/chamados/{numero}/credenciais")
    def credenciais_do_chamado(numero: str):
        """Senhas do chamado, só no clique em "Mostrar senha" do F5 (exceção de LGPD autorizada em 19/11/2026); nunca em log."""
        numero = fin.validar_numero(numero)
        return JSONResponse(
            {"numero": numero, "credenciais": sebrae_credenciais.ler(_pasta_estado(), numero)},
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/api/sebrae/observacoes")
    def listar_observacoes():
        """Lista as anotações internas, com o texto das OS vinculadas quando o chamado não tem o seu (nunca grava)."""
        return JSONResponse({"observacoes": tela.observacoes_efetivas(services)}, headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/chamados/{numero}/anexo")
    async def anexar_pdf(numero: str, file: UploadFile = File(...)):
        """Um PDF opcional por chamado (extensão, assinatura %PDF e tamanho conferidos); o novo substitui o anterior."""
        numero, aberto = await asyncio.to_thread(_entre_os_abertos, numero)
        limite = min(services.max_upload_bytes(), fin.MAX_PDF_BYTES)
        conteudo = await file.read(limite + 1)
        if aberto:  # caminho antigo, sem trava (a ``enviar`` segura a trava da base durante o envio ao SharePoint)
            item = await asyncio.to_thread(fin.anexar_pdf, _pasta_estado(), numero, file.filename, conteudo, limite)
        else:
            numero, item = await asyncio.to_thread(_anexar_pdf_sob_trava, numero, file.filename, conteudo, limite)
        return JSONResponse({"numero": numero, **fin.publico(item)}, headers={"Cache-Control": "no-store"})

    def _anexar_pdf_sob_trava(numero: str, nome: Any, conteudo: bytes, limite: int) -> Tuple[str, Dict[str, Any]]:
        # Revisão (05/12/2026): fora dos abertos, o caminho é decidido de novo sob a trava da base (uma reimportação não deixa a decisão
        # velha); FINALIZADO no Dashboard e aberto na fila só troca o PDF sem pedido de finalização esperando nem fechar/enviar rodando.
        with lock_paths([_base_guard()]):
            numero, so_no_dashboard = _caminho_finalizavel(numero, finalizado_no_dashboard=True)
            if so_no_dashboard is not None:
                rotinas.exigir_sem_finalizacao(
                    services, f"Aguarde a finalização ou o envio em andamento antes de trocar o PDF de {numero}. Nada foi alterado.",
                )
            return numero, fin.anexar_pdf(_pasta_estado(), numero, nome, conteudo, limite)

    @router.delete("/api/sebrae/chamados/{numero}/anexo")
    def remover_pdf(numero: str, somente_pendentes: bool = False):
        pasta = _pasta_estado()
        if somente_pendentes:
            return _remover_pdf(pasta, fin.validar_numero(numero), somente_pendentes)
        numero, aberto = _entre_os_abertos(numero)
        if aberto:  # caminho antigo, sem trava (a ``enviar`` segura a trava da base durante o envio ao SharePoint)
            return _remover_pdf(pasta, numero, somente_pendentes)
        # Revisão (05/12/2026): fora dos abertos, o caminho é decidido de novo sob a mesma trava da rota de finalizar (uma reimportação
        # não deixa a decisão velha); FINALIZADO no Dashboard e aberto na fila só remove o PDF sem finalização esperando nem rodando.
        with lock_paths([_base_guard()]):
            numero, so_no_dashboard = _caminho_finalizavel(numero, finalizado_no_dashboard=True)
            if so_no_dashboard is not None:
                rotinas.exigir_sem_finalizacao(
                    services, f"Aguarde a finalização ou o envio em andamento antes de remover o PDF de {numero}. Nada foi removido.",
                )
            return _remover_pdf(pasta, numero, somente_pendentes)

    def _remover_pdf(pasta: Path, numero: str, somente_pendentes: bool) -> JSONResponse:
        try:
            item = fin.remover_pdf(pasta, numero, somente_pendentes=somente_pendentes)
        except DomainBusyError as error:
            item = fin.ler_estado(pasta).get(numero, {})
            if not item.get("pdf_remocao"):
                raise
            return JSONResponse({"numero": numero, **fin.publico(item), "detail": error.detail}, status_code=503, headers={"Cache-Control": "no-store"})
        return JSONResponse({"numero": numero, **fin.publico(item)}, headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/finalizar-softexpert", status_code=202)
    def finalizar_softexpert(payload: FinalizarPayload):
        """Finaliza UM chamado no SoftExpert. Irreversível: só antigos em aberto, novos da busca ou, só por esta rota (a tela não tem botão
        para esse caso), FINALIZADO no Dashboard e aberto na fila do SoftExpert (05/12/2026), com descrição."""
        with lock_paths([_base_guard()]):
            _exigir_versao(payload.versao_importacao)
            if not payload.confirmado:
                raise DomainValidationError("Confirme a finalização no SoftExpert antes de enviar.", status_code=422)
            numero, so_no_dashboard = _caminho_finalizavel(payload.numero, finalizado_no_dashboard=True)
            if so_no_dashboard is not None and payload.confirmar_outro_tecnico:  # revisão de 05/12/2026: o D já é FINALIZADO
                raise DomainValidationError(
                    f"{numero} já está FINALIZADO no Dashboard; não use 'finalizado por outro técnico' aqui.", status_code=422,
                )
            pasta = _pasta_estado()
            if fin.ja_finalizado(pasta, numero):
                raise DomainConflictError(f"{numero} já está entre os chamados finalizados.")
            descricao, pdf = fin.dados_para_finalizar(pasta, numero)
            if not descricao:
                raise DomainValidationError("Preencha a descrição para finalizar o chamado antes de finalizar.", status_code=422)
            # Decisão do usuário (05/12/2026): FINALIZADO no Dashboard e aberto na fila do SoftExpert só finaliza com o PDF anexado
            # quando é remoção de acesso ou desligamento (regra DESLIGAMENTO de sebrae_categoria); o PDF é só para esses.
            if so_no_dashboard is not None and so_no_dashboard["desligamento"] and pdf is None and not fin.pdf_ja_enviado(pasta, numero):
                raise DomainValidationError(
                    f"{numero} é de remoção de acesso ou desligamento: anexe o PDF no chamado antes de finalizar no SoftExpert.", status_code=422,
                )
            # Regra de 24/11/2026: o R vem do usuário, nunca da hora atual; conferido antes de gravar a cópia (D=FINALIZADO sem SoftExpert não vai à saída).
            quando = rotinas.encerramento_do_pedido(services, numero, payload.encerramento, [(i.numero, i.R) for i in [*payload.edicoes, *payload.chamados]])
            gravado = so_no_dashboard["encerramento"] if so_no_dashboard is not None else ""
            if so_no_dashboard is not None and not gravado:
                # Revisão (05/12/2026): R vazio ou só com a data na linha FINALIZADO; o R do corpo nunca a sobrescreve.
                raise DomainValidationError(
                    f"{numero} está FINALIZADO no Dashboard sem DT ENCERRAMENTO (coluna R) com data e hora; corrija a coluna R no Dashboard e importe de novo.",
                    status_code=422,
                )
            if gravado:
                # O R já gravado na linha FINALIZADO vale (05/12/2026): a fechar regrava o mesmo valor; outro R seria sobrescrita silenciosa.
                if (quando or payload.encerramento.strip()) and quando != gravado:
                    raise DomainValidationError(
                        f"{numero} já tem DT ENCERRAMENTO {gravado} no Dashboard; finalize com essa data ou corrija a coluna R no Dashboard e importe de novo.",
                        status_code=422,
                    )
                quando = gravado
            if not quando:
                raise DomainValidationError(atualizacao.falta_encerramento(numero), status_code=422)
            # Decisão do usuário (25/11/2026): só com a confirmação explícita o R vira "finalizado por outro técnico" (se a leitura não achou o chamado).
            confirmados = {numero: quando} if payload.confirmar_outro_tecnico else {}
            # Os campos manuais entram na cópia de saída antes da rotina, que depois só grava R e D: sem isso o Dashboard enviado ao SharePoint perderia A, B, J e S.
            # Este chamado vai à cópia sem D e R (03/12/2026): só a fechar os grava, depois do ok; erro do portal deixa o Dashboard sem FINALIZADO.
            if payload.chamados or payload.edicoes:
                if services.runner is not None:
                    rotinas.exigir_rotina_livre(services, pasta)  # a rotina ocupada recusa antes de refazer a cópia; rotinas.disparar confere de novo dentro do lock
                gravacao = _gravar_atualizacao(
                    payload.chamados, payload.edicoes, aceita_vazio=True, confirmados=confirmados,
                    adiar=lambda _marcados: {numero}, forcar=payload.forcar_finalizacao,
                )
                if gravacao is not None and not gravacao[3]:
                    raise DomainBusyError("Não consegui gravar os campos manuais na cópia do Dashboard; nada foi finalizado.")
            elif confirmados:  # sem campos manuais no corpo, D nunca é FINALIZADO: recusa com o que falta
                importado = sebrae_novos.ler_existentes(services.caminhos().existentes) or {}
                guardado = next((a.get("valores") or {} for a in importado.get("abertos", []) if str(a.get("numero")) == numero), {})
                atualizacao.exigir_outro_tecnico(numero, {**guardado, "R": quando})
            rotinas.disparar(
                services, [numero], encerramentos_manuais=rotinas.encerramentos_manuais(services, confirmados), encerramentos={numero: quando},
                exige_pdf=[numero] if so_no_dashboard is not None and so_no_dashboard["desligamento"] else [],
                finalizado_no_dashboard=[numero] if so_no_dashboard is not None else [],
            )
            return JSONResponse({"iniciado": True, "numeros": [numero]}, status_code=202, headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/finalizacao/desfazer-outro-tecnico")
    def desfazer_outro_tecnico(payload: DesfazerOutroTecnicoPayload):
        """Desfaz o registro local "finalizado por outro técnico": o chamado volta aos abertos para corrigir D e R pelo cartão.

        Só dados locais mudam (estado e último resultado da rotina); nada vai ao SoftExpert, ao SharePoint nem dispara rotina."""
        if not payload.confirmado:
            raise DomainValidationError("Confirme para desfazer a finalização.", status_code=422)
        numero = fin.validar_numero(payload.numero)
        pasta = _pasta_estado()
        with lock_paths([_base_guard(), fin.caminho_job(pasta)]):
            rotinas.exigir_rotina_livre(services, pasta)  # um pedido pendente com R manual registraria o chamado de novo
            try:  # aqui não há `start` depois para barrar: sem ler o runner, uma `fechar` rodando regravaria o resultado
                rotinas.rotina_em_andamento(services)
            except Exception as exc:  # noqa: BLE001
                raise DomainBusyError("Não foi possível conferir se há rotina em execução. Tente de novo.") from exc
            fin.exigir_outro_tecnico(pasta, numero)
            # O resultado vem antes do estado: se a gravação dele falhar, o estado continua igual e a nova tentativa funciona.
            resultado = fin.ler_resultado(pasta)
            itens = resultado.get("resultados") if isinstance(resultado, dict) else None
            if isinstance(itens, list):
                mudou = False
                for r in itens:
                    if isinstance(r, dict) and str(r.get("numero") or "").strip().upper() == numero:
                        r.update(status=fin.STATUS_NAO_ENCONTRADO, encerrado_em="")  # a tela não devolve o R nem o move de volta para Finalizados
                        mudou = True
                if mudou and resultado is not None:
                    fin.gravar_resultado(pasta, resultado)
            fin.desfazer_outro_tecnico(pasta, numero)
        return JSONResponse({"numero": numero, "desfeito": True}, headers={"Cache-Control": "no-store"})

    @router.get("/api/sebrae/finalizar-softexpert")
    def resultado_finalizacao():
        """Resultado da última rotina ``fechar`` (um item por chamado) e o aviso do SharePoint, se houver cópia pendente."""
        pasta = _pasta_estado()
        resultado = fin.ler_resultado(pasta)
        rodando = False
        if services.runner is not None:
            try:
                ativo = rotinas.rotina_em_andamento(services)
                rodando = ativo is not None and ativo.get("rotina") == "fechar"
            except Exception as erro:  # noqa: BLE001 - sem o estado do runner, vale o que o arquivo diz
                logger.warning("Não foi possível ler o estado da rotina de fechar (%s).", type(erro).__name__)
                rodando = bool(resultado and resultado.get("em_andamento"))
        return JSONResponse({
            "em_andamento": rodando, "resultado": resultado, "sharepoint": fin.aviso_do_pendente(pasta),
            "conflitos": len((fin.ler_conflitos(pasta) or {}).get("conflitos") or []),
        }, headers={"Cache-Control": "no-store"})

    def _com_titulo_e_solicitante(conflitos: List[Any], atual: Optional[Mapping[str, Any]]) -> List[Any]:
        """Cópia de cada conflito com ``titulo`` (G) e ``solicitante`` (I) do chamado, só para a tela: nunca gravados nem em log.

        Fonte: a base importada (``abertos``, que já guarda G e I; a chave é o UTIC só quando ele é único na planilha) e, para
        chamado novo ausente da base, ``sebrae_novos.json``. ``linha:<n>``, UTIC repetido ou não achado: vazio, sem adivinhar a linha."""
        fontes: Dict[str, Tuple[str, str]] = {}
        if atual:
            novos = sebrae_novos.ler_novos(services.caminhos().novos) or {}
            for chamado in novos.get("chamados") or []:
                if chamado.numero not in atual["numeros"]:  # na base, só a linha da base vale (repetido fica vazio)
                    fontes.setdefault(chamado.numero, (chamado.titulo, chamado.solicitante))
            for aberto in atual["abertos"]:
                numero = str(aberto.get("numero") or "")
                if numero and not numero.startswith(sebrae_dashboard_gravacao.CHAVE_DE_LINHA):
                    fontes[numero] = (str(aberto.get("titulo") or ""), str(aberto.get("usuario") or ""))
        saida: List[Any] = []
        for conflito in conflitos:
            if isinstance(conflito, dict):
                titulo, solicitante = fontes.get(str(conflito.get("chamado") or ""), ("", ""))
                conflito = {**conflito, "titulo": mascarar_cpfs(titulo), "solicitante": mascarar_cpfs(solicitante)}
            saida.append(conflito)
        return saida

    @router.get("/api/sebrae/dashboard/conflitos")
    def listar_conflitos():
        """Células em conflito entre o SharePoint e o site (valores só aqui e na tela) e as escolhas já feitas; vazio sem conflito."""
        dados = fin.ler_conflitos(_pasta_estado()) or {}
        atual = sebrae_novos.ler_existentes(services.caminhos().existentes)
        return JSONResponse({
            "conflitos": _com_titulo_e_solicitante(dados.get("conflitos") or [], atual), "escolhas": fin.escolhas_dos_conflitos(_pasta_estado()),
            "criado_em": str(dados.get("criado_em") or ""), "versao_importacao": atual["versao"] if atual else "",
        }, headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/dashboard/conflitos")
    def escolher_conflitos(payload: ConflitosPayload):
        """Grava as escolhas por conflito (``sharepoint`` ou ``site``); com ``enviar`` inicia a rotina ``enviar`` de novo.

        Exige a ``versao_importacao`` atual (409 se ausente ou antiga). ``site`` num conflito com ``aceita_site`` falso é 422."""
        pasta = _pasta_estado()
        arquivo = fin.caminho_conflitos(pasta)
        with lock_paths([_base_guard()]), lock_paths([arquivo]):  # mesma ordem da importação: uma reimportação não entra entre conferir e gravar
            _exigir_versao(payload.versao_importacao)
            dados = fin.ler_conflitos(pasta) or {}
            conflitos = [conflito for conflito in dados.get("conflitos") or [] if isinstance(conflito, dict)]
            ids = {str(conflito.get("id")) for conflito in conflitos}
            if not ids:
                raise DomainValidationError("Não há conflitos de edição para escolher.", status_code=422)
            if any(chave not in ids for chave in payload.escolhas):
                raise DomainValidationError("Há escolha para um conflito que não existe mais; recarregue a lista.", status_code=422)
            so_sharepoint = {str(conflito.get("id")) for conflito in conflitos if conflito.get("aceita_site") is False}  # an old conflict without the key accepts both
            if any(valor == "site" and chave in so_sharepoint for chave, valor in payload.escolhas.items()):
                raise DomainValidationError("Esse conflito só pode manter o valor do SharePoint.", status_code=422)
            escolhas = {**fin.escolhas_dos_conflitos(pasta), **payload.escolhas}
            atomic_write_json(arquivo, {**dados, "escolhas": escolhas})
        envio = rotinas.iniciar_envio(services) if payload.enviar else {"iniciado": False, "motivo": ""}
        return JSONResponse({"escolhas": escolhas, "enviar": envio}, headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/antigos/ler", status_code=202)
    def ler_antigos(payload: Optional[LerAntigosPayload] = Body(None)):
        """Botão de ler os chamados antigos no SoftExpert: inicia a rotina ``antigos`` (só leitura, só os que ainda não foram lidos).

        Com ``{numero}`` (botão "Conferir este chamado"), relê só esse antigo em aberto, mesmo já lido; 422 se não for um."""
        if services.runner is None:
            raise DomainBusyError("A automação não está disponível neste servidor.")
        existentes = sebrae_novos.ler_existentes(services.caminhos().existentes)
        if existentes is None:
            raise DomainValidationError("Importe o Dashboard antes.", status_code=422)
        if payload is None:
            services.runner().start("antigos")  # 409 quando outra rotina roda
        else:
            numero = fin.validar_numero(payload.numero)
            if numero not in {n for a in existentes["abertos"] if (n := _chave_ou_vazio(a.get("numero")))}:
                raise DomainValidationError(f"{numero} não é um chamado antigo EM ABERTO do Dashboard importado.", status_code=422)
            services.runner().start("antigos", numero=numero)
        return JSONResponse({"iniciado": True}, status_code=202, headers={"Cache-Control": "no-store"})

    @router.get("/api/sebrae/antigos/ler")
    def resultado_antigos():
        """``em_andamento`` e o resumo da última leitura de antigos (``lidos``, ``falhas``, ``sem_utic``, ``ja_lidos``); ``resultado`` é null antes da primeira."""
        rodando = False
        if services.runner is not None:
            try:
                ativo = rotinas.rotina_em_andamento(services)
                rodando = ativo is not None and ativo.get("rotina") == "antigos"
            except Exception as erro:  # noqa: BLE001 - sem o estado do runner, vale o arquivo
                logger.warning("Não foi possível ler o estado da rotina de antigos (%s).", type(erro).__name__)
                pass
        resultado = sebrae_novos.ler_resultado_antigos(services.caminhos())
        return JSONResponse({"em_andamento": rodando, "resultado": resultado}, headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/dashboard/pendente/reenviar", status_code=202)
    def reenviar_pendente():
        """Botão Tentar substituir de novo: a rotina reenvia a cópia pendente mais recente, com a mesma conferência do SharePoint."""
        fin.exigir_envio_livre(_pasta_estado())
        if fin.pendente_mais_recente(_pasta_estado()) is None:
            raise DomainValidationError("Não há cópia pendente do Dashboard para enviar.", status_code=422)
        rotinas.disparar(services, [], acao=fin.ACAO_REENVIAR)
        return JSONResponse({"iniciado": True}, status_code=202, headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/dashboard/envio/recuperar")
    def recuperar_envio(payload: RecuperacaoEnvioPayload):
        def em_andamento() -> bool:
            if services.runner is None:
                return bool((fin.ler_resultado(_pasta_estado()) or {}).get("em_andamento"))
            try:
                ativo = services.runner().state()
                if ativo.get("estado") not in ("livre", "em_andamento"):
                    raise ValueError("estado desconhecido")
                return ativo["estado"] == "em_andamento"
            except Exception as error:
                raise DomainBusyError("Não foi possível confirmar que a automação está livre. Tente novamente.") from error

        resultado = fin.recuperar_envio(_pasta_estado(), payload.envio_id, payload.acao, confirmacao=payload.confirmacao, em_andamento=em_andamento)
        return JSONResponse(resultado, headers={"Cache-Control": "no-store"})

    @router.post("/api/sebrae/dashboard/envio/reenviar-snapshot", status_code=202)
    def reenviar_snapshot(payload: ReenvioSnapshotPayload):
        if not payload.confirmado:
            raise DomainValidationError("Confirme o reenvio separado desta cópia revisada.", status_code=422)
        rotinas.disparar(services, [], acao=fin.ACAO_REENVIAR_SNAPSHOT, envio_id=payload.envio_id, sha256=payload.sha256)
        return JSONResponse({"iniciado": True, "envio_id": payload.envio_id, "sha256": payload.sha256}, status_code=202, headers={"Cache-Control": "no-store"})

    @router.get("/api/sebrae/dashboard/envio/{envio_id}/snapshot")
    def snapshot_envio(envio_id: str):
        with lock_paths([fin.caminho_envio(_pasta_estado())]):
            conteudo = fin.conteudo_snapshot_envio(_pasta_estado(), envio_id)
        return Response(conteudo, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={
            "Cache-Control": "no-store", "Content-Disposition": f'attachment; filename="{fin.NOME_DASHBOARD}"',
        })

    return router
