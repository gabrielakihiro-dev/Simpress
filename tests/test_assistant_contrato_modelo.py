"""Guarda da refatoração de `assistant_api`: o que vai ao modelo e a fachada pública não mudam."""

import hashlib
import inspect
import json
import unittest

from domains import assistant_api
from domains.assistant_api import SimpressApi
from domains.assistant_chat import SYSTEM_PROMPT
from domains.assistant_instrucoes import montar_prompt
from domains.assistant_tools import FERRAMENTAS_LOCAIS_UX, schemas_para_mensagem, tool_schemas

# Hash de cada parte do que vai ao modelo, capturado no origin/main (sem a divisão de assistant_api).
# Se a mudança em ferramenta, prompt ou assinatura for intencional, atualize a seção que mudou.
SHA256_POR_SECAO = {
    "tool_schemas_true": "9ac0de7e02977f1685fefb5d413860699f1c15ba8a1407f37f05b0d39270e337",
    "tool_schemas_false": "b1ff9f08a1fe706bba5f2b45f87133e6a0f1c6c519d23630de1a62d6690e008d",
    "mensagens": "21a89c95ef34369013902a7944e72416124cf0e32e8aea4b367eac3572e2fc14",
    "ferramentas_locais_ux": "9f553132586c39cedaadae3e17483b41168bf424d532d8dc21780f2ebef4b3ba",
    "system_prompt": "c617dc667a9c4ccb31006fc1b8f960baccd5006bd885d0b597eb87617052122a",
    "montar_prompt": "56dfdae7941fd10f6e5ecbfcfcc4e3510e52e44a8f65ce2c43c51aa322f15171",
    "membros": "5a49bf59566edae3dab62df09abd5caa09ca01341dac0d031b058d94f1fe0337",
    "assinaturas": "afdce359bcb6f19de64a8a55b66042bada4c7e9825068c22d3e0bd3466b3a443",
}

NOMES_DA_FACHADA = (
    "ACOES_APELIDO_MANUAL", "ArquivoUpload", "AVISO_BACKUPS_NO_PAINEL", "DECISOES_VALIDAS", "FONTES_VINCULO_OS", "MAX_ANOTACAO",
    "MAX_ITENS_LISTA", "MAX_TEXTO_CHAMADO", "MOTIVOS_AUTOMACAO", "ROTINAS_VALIDAS", "SimpressApi", "Transport",
    "_MOTIVOS", "_dict", "_exemplo_comparacao", "_motivo_codigo", "_rotular_item", "asgi_transport",
    "diferencas_representante", "montar_contato_origem", "representante_efetivo", "validar_anotacao", "validar_transferencia",
    "validar_vinculo_os",
)


def _parametros(funcao: object) -> list:
    return [[p.name, p.kind.name, repr(p.default)] for p in inspect.signature(funcao).parameters.values()]  # type: ignore[arg-type]


def _secoes() -> dict:
    publicos = sorted(n for n in dir(SimpressApi) if not n.startswith("__"))
    return {
        "tool_schemas_true": tool_schemas(True),
        "tool_schemas_false": tool_schemas(False),
        "mensagens": {t: schemas_para_mensagem(t) for t in ("quantos equipamentos?", "chamados do sebrae", "olá")},
        "ferramentas_locais_ux": sorted(FERRAMENTAS_LOCAIS_UX),
        "system_prompt": SYSTEM_PROMPT,
        "montar_prompt": montar_prompt(SYSTEM_PROMPT, "x"),
        "membros": publicos,
        # nome, tipo e default de cada parâmetro; sem anotações, que o Python 3.14 escreve de outro jeito (X | None)
        "assinaturas": {n: _parametros(getattr(SimpressApi, n)) for n in publicos if callable(getattr(SimpressApi, n))},
    }


def _hash(valor: object) -> str:
    return hashlib.sha256(json.dumps(valor, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")).hexdigest()


class ContratoModeloTests(unittest.TestCase):
    def test_snapshot_do_que_vai_ao_modelo(self) -> None:
        secoes = _secoes()
        atual = {nome: _hash(valor) for nome, valor in secoes.items()}
        mudou = sorted(n for n in SHA256_POR_SECAO if atual.get(n) != SHA256_POR_SECAO[n])
        # Para achar a ferramenta que mudou, a falha lista o hash curto de cada schema.
        por_ferramenta = {s["function"]["name"]: _hash(s)[:12] for s in secoes["tool_schemas_true"]}
        self.assertEqual(
            atual, SHA256_POR_SECAO,
            f"Ferramentas, prompt ou API do Assistente mudaram nas seções {mudou}; se foi intencional, atualize SHA256_POR_SECAO. "
            f"Hash por ferramenta: {por_ferramenta}",
        )

    def test_fachada_reexporta_os_nomes_usados_fora(self) -> None:
        faltando = [n for n in NOMES_DA_FACHADA if not hasattr(assistant_api, n)]
        self.assertEqual(faltando, [])


if __name__ == "__main__":
    unittest.main()
