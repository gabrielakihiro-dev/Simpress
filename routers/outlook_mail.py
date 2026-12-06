"""API local dos e-mails por modelo pelo Outlook (Home): modelos, contatos do Entra e criação ou envio do e-mail.

``POST /api/outlook/email`` aceita ``multipart/form-data`` (campos de texto e arquivos repetidos ``anexos``, lidos em
blocos direto para a pasta temporária do envio) e, sem anexos, o JSON de antes (``EnviarEmailPayload``).
"""
import logging
import subprocess
from pathlib import Path
from typing import Any, Callable, Literal, Optional, TypeVar

from fastapi import APIRouter, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, StrictBool, StrictStr, ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from core.config import OUTLOOK_ANEXOS_TMP_DIR
from domains.outlook_anexos import (
    CAMPO_ARQUIVO, MAX_CORPO_FORMULARIO, MSG_ANEXOS_GRANDES, MSG_FORMULARIO, ErroAnexo, LeitorFormulario,
    pasta_envio,
)
from domains.outlook_mail import (
    SCRIPT_PS1, Diretorio, EmailOutlook, ErroOutlook, Executor, ModelosEmail, conta_coleta, contas_publicas,
)

T = TypeVar("T")
logger = logging.getLogger(__name__)


class NovoModeloPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nome: Optional[str] = None
    copiar_de: Optional[str] = None


class AtualizarModeloPayload(BaseModel):
    """Parcial: só os campos enviados mudam; os limites e a conta são validados pelo domínio."""
    model_config = ConfigDict(extra="forbid")

    nome: Optional[str] = None
    conta: Optional[str] = None
    para: Optional[str] = None
    cc: Optional[str] = None
    assunto: Optional[str] = None
    corpo: Optional[str] = None


class SalvarColetaPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    para: StrictStr
    cc: StrictStr
    corpo: Optional[StrictStr] = None


class ResolverPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tokens: list[str]


class EnviarEmailPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    conta: str
    para: str = ""
    cc: str = ""
    assunto: str = ""
    corpo: str = ""
    nome: str = ""
    setor: str = ""
    modo: Literal["abrir", "enviar"]
    confirmado: StrictBool = False
    origem: Optional[Literal["coleta"]] = None  # "coleta": só abre, Para/Cc validados como e-mails


# JSON sem anexos: o maior pedido válido tem poucos KB.
MAX_BYTES_JSON = 256 * 1024
_TEXTO = {"type": "string"}
# Contrato do POST /email para o OpenAPI (e o api-tipos.gerado.d.ts): o corpo é lido à mão para limitar os anexos
# enquanto chegam, então o FastAPI não o descreve sozinho. Nenhuma rota declara o EnviarEmailPayload como corpo:
# ``ESQUEMAS_OPENAPI`` o põe em components/schemas (main.py), para o $ref abaixo e o tipo do front-end.
ESQUEMAS_OPENAPI: dict[str, Any] = {
    "EnviarEmailPayload": EnviarEmailPayload.model_json_schema(ref_template="#/components/schemas/{model}"),
}
_CORPO_ENVIAR_EMAIL: dict[str, Any] = {
    "requestBody": {
        "required": True,
        "content": {
            # Sem anexos: o JSON de antes (confirmado booleano).
            "application/json": {"schema": {"$ref": "#/components/schemas/EnviarEmailPayload"}},
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["conta", "modo"],
                    "properties": {
                        "conta": _TEXTO, "para": _TEXTO, "cc": _TEXTO, "assunto": _TEXTO, "corpo": _TEXTO,
                        "nome": _TEXTO, "setor": _TEXTO,
                        "modo": {"type": "string", "enum": ["abrir", "enviar"]},
                        "confirmado": {"type": "string", "enum": ["true", "false"]},
                        "origem": {"type": "string", "enum": ["coleta"]},
                        CAMPO_ARQUIVO: {"type": "array", "items": {"type": "string", "format": "binary"}},
                    },
                },
            },
        },
    },
}


def _resposta_erro(falha: ErroOutlook | ErroAnexo) -> JSONResponse:
    return JSONResponse(status_code=falha.status, content={"detail": str(falha), "codigo": falha.codigo})


def executar(acao: Callable[[], T]) -> T | JSONResponse:
    """Mapeia ErroOutlook para ``{detail, codigo}``; erro inesperado vira 500 sem conteúdo do pedido no log."""
    try:
        return acao()
    except (ErroOutlook, ErroAnexo) as falha:
        return _resposta_erro(falha)
    except Exception as erro:
        # Nada do pedido (corpo, nomes, termo buscado) vai ao log: só a classe do erro.
        logger.warning("Outlook e-mail: erro inesperado %s", type(erro).__name__)
        return JSONResponse(
            status_code=500,
            content={"detail": "Erro inesperado ao preparar o e-mail. Tente de novo.", "codigo": "erro_inesperado"},
        )


async def _ler_limitado(request: Request, limite: int) -> bytes:
    """Corpo inteiro até ``limite`` bytes; acima disso, 413 sem ler o resto."""
    partes: list[bytes] = []
    total = 0
    async for bloco in request.stream():
        total += len(bloco)
        if total > limite:
            raise ErroAnexo(413, MSG_FORMULARIO, codigo="pedido_grande")
        partes.append(bloco)
    return b"".join(partes)


def _tamanho_declarado(request: Request) -> int:
    valor = request.headers.get("content-length", "")
    return int(valor) if valor.isascii() and valor.isdigit() else -1


def create_outlook_mail_router(
    arquivo_modelos: Path, arquivo_entra: Path, *, executar_processo: Executor = subprocess.run,
    script: Path = SCRIPT_PS1, arquivo_padrao_cabo: Optional[Path] = None, pasta_anexos: Path = OUTLOOK_ANEXOS_TMP_DIR,
) -> APIRouter:
    router = APIRouter(prefix="/api/outlook")
    modelos = ModelosEmail(arquivo_modelos, arquivo_padrao_cabo=arquivo_padrao_cabo)
    diretorio = Diretorio(arquivo_entra)
    email = EmailOutlook(executar=executar_processo, script=script)

    @router.get("/email/configuracao")
    def configuracao() -> Any:
        return executar(lambda: {
            "contas": contas_publicas(), "modelos": modelos.listar(), "diretorio": diretorio.resumo(),
            "conta_coleta": conta_coleta(),
        })

    @router.post("/email/modelos")
    def criar_modelo(payload: NovoModeloPayload) -> Any:
        return executar(lambda: modelos.criar(payload.nome, payload.copiar_de))

    @router.put("/email/modelos/{modelo_id}")
    def atualizar_modelo(modelo_id: str, payload: AtualizarModeloPayload) -> Any:
        return executar(lambda: modelos.atualizar(modelo_id, payload.model_dump(exclude_unset=True)))

    @router.put("/email/coleta")
    def salvar_coleta(payload: SalvarColetaPayload) -> Any:
        return executar(lambda: modelos.salvar_coleta(payload.para, payload.cc, payload.corpo))

    @router.delete("/email/modelos/{modelo_id}")
    def excluir_modelo(modelo_id: str) -> Any:
        def acao() -> dict[str, bool]:
            modelos.excluir(modelo_id)
            return {"ok": True}

        return executar(acao)

    @router.post("/email/modelos/{modelo_id}/restaurar")
    def restaurar_modelo(modelo_id: str) -> Any:
        return executar(lambda: modelos.restaurar(modelo_id))

    @router.get("/contatos")
    def contatos(q: str = Query("", max_length=200)) -> Any:
        return executar(lambda: {"contatos": diretorio.buscar(q)})

    @router.post("/contatos/resolver")
    def resolver(payload: ResolverPayload) -> Any:
        return executar(lambda: {"resultados": diretorio.resolver(payload.tokens)})

    async def enviar_json(request: Request) -> Any:
        """Contrato anterior, sem anexos (o 422 do Pydantic sai igual ao de antes)."""
        if _tamanho_declarado(request) > MAX_BYTES_JSON:
            raise ErroAnexo(413, MSG_FORMULARIO, codigo="pedido_grande")
        bruto = await _ler_limitado(request, MAX_BYTES_JSON)
        try:
            payload = EnviarEmailPayload.model_validate_json(bruto)
        except ValidationError as erro:
            raise RequestValidationError([
                {**item, "loc": ("body", *item.get("loc", ()))} for item in erro.errors(include_input=False)
            ]) from None
        dados = payload.model_dump()
        return await run_in_threadpool(executar, lambda: email.processar(dados))

    async def enviar_formulario(request: Request, tipo: str) -> Any:
        """Lê o formulário em blocos para a pasta do envio; a pasta some no ``finally`` em qualquer saída."""
        if _tamanho_declarado(request) > MAX_CORPO_FORMULARIO:
            raise ErroAnexo(413, MSG_ANEXOS_GRANDES, codigo="anexos_grandes")
        with pasta_envio(pasta_anexos) as pasta:
            leitor = LeitorFormulario(tipo, pasta)
            try:
                async for bloco in request.stream():
                    leitor.alimentar(bloco)
                dados, anexos = leitor.finalizar()
            finally:
                leitor.fechar()
            # O PowerShell pode levar até 3 min: fora do laço de eventos, para o servidor seguir respondendo.
            return await run_in_threadpool(
                executar, lambda: email.processar(dados, anexos=anexos, pasta_anexos=pasta),
            )

    @router.post("/email", openapi_extra=_CORPO_ENVIAR_EMAIL)
    async def enviar_email(request: Request) -> Any:
        tipo = request.headers.get("content-type", "")
        midia = tipo.split(";", 1)[0].strip().lower()
        try:
            if midia == "multipart/form-data":
                return await enviar_formulario(request, tipo)
            # Como antes: JSON declarado ou sem Content-Type; outro tipo (texto, urlencoded) é recusado sem ler o corpo.
            if midia not in ("", "application/json") and not midia.endswith("+json"):
                raise ErroAnexo(422, MSG_FORMULARIO, codigo="formulario_invalido")
            return await enviar_json(request)
        except ErroAnexo as falha:
            # Só o código: nome de arquivo e campos do pedido nunca vão ao log.
            logger.warning("Outlook e-mail: anexos recusados codigo=%s", falha.codigo)
            return _resposta_erro(falha)
        except ClientDisconnect:
            logger.warning("Outlook e-mail: pedido interrompido pelo navegador")
            return JSONResponse(status_code=400, content={"detail": MSG_FORMULARIO, "codigo": "formulario_invalido"})

    return router
