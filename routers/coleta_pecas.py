"""API local da coleta de peças (APOIO_013, Transporte F2): dados padrão e geração do xlsx (``domains/coleta_pecas.py``)."""
import io
import logging
from pathlib import Path
from typing import Any, Callable, Literal, TypeVar
from urllib.parse import quote

from fastapi import APIRouter
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from domains import coleta_pecas
from domains.coleta_pecas import ColetaPadroes, ColetaPadroesEntrada, ColetaPayload, ErroColeta

T = TypeVar("T")
logger = logging.getLogger(__name__)

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


class PadroesColeta(BaseModel):
    """``padroes``: o que o formulário usa; ``padroes_modelo``: os valores do modelo (para "voltar ao modelo")."""

    padroes: ColetaPadroes
    origem: Literal["arquivo", "modelo", "vazio"]
    padroes_modelo: ColetaPadroes
    modelo: Literal["ok", "ausente", "ilegivel", "invalido"]
    arquivo_invalido: bool


def executar(acao: Callable[[], T]) -> T | JSONResponse:
    """``ErroColeta`` vira ``{detail, codigo}``; o log leva só o código (nunca nome, matrícula, telefone ou modelo)."""
    try:
        return acao()
    except ErroColeta as falha:
        logger.warning("Coleta de peças: codigo=%s", falha.codigo)
        return JSONResponse(status_code=falha.status, content={"detail": str(falha), "codigo": falha.codigo})
    except Exception as erro:
        logger.warning("Coleta de peças: erro inesperado %s", type(erro).__name__)
        return JSONResponse(
            status_code=500,
            content={"detail": "Erro inesperado na coleta de peças. Tente de novo.", "codigo": "erro_inesperado"},
        )


def create_coleta_pecas_router(modelo: Path, padroes: Path, historico: Path) -> APIRouter:
    router = APIRouter()

    @router.get("/api/coleta-pecas/padroes", response_model=PadroesColeta)
    def ler_padroes() -> Any:
        return executar(lambda: coleta_pecas.ler_padroes(padroes, modelo))

    @router.put("/api/coleta-pecas/padroes", response_model=PadroesColeta)
    def salvar_padroes(payload: ColetaPadroesEntrada) -> Any:
        return executar(lambda: coleta_pecas.salvar_padroes(padroes, modelo, payload))

    @router.post(
        "/api/gerar-planilha/coleta",
        response_class=StreamingResponse,
        responses={200: {"content": {XLSX: {}}, "description": "Planilha APOIO_013 preenchida."}},
    )
    def gerar(payload: ColetaPayload) -> Any:
        def acao() -> StreamingResponse:
            nome, dados = coleta_pecas.gerar_planilha(modelo, payload)
            # Falha no histórico não impede o download; o domínio registra só a classe do erro.
            coleta_pecas.registrar_historico(historico, payload)
            return StreamingResponse(
                io.BytesIO(dados),
                media_type=XLSX,
                headers={
                    "Content-Disposition": f"attachment; filename=\"{nome}\"; filename*=UTF-8''{quote(nome)}",
                },
            )

        return executar(acao)

    return router
