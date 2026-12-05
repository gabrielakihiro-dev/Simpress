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
    "tool_schemas_true": "af778e43755fb59e5a9d80f378901161276a4a2099178f5733ae0e0a6c6f63eb",
    "tool_schemas_false": "901b8a3475dd3e94a41ad2825dfe15ca30e8e3278e3e318f0b8ab5fa07268a34",
    "mensagens": "54ac027323c700f91c6f251f882b98502777381afc1109859322402f41d9aa90",
    "ferramentas_locais_ux": "9f553132586c39cedaadae3e17483b41168bf424d532d8dc21780f2ebef4b3ba",
    "system_prompt": "7dab7e2f92478907a5b7506b42d7cbd01e3e67471abd49f713107fdc573dff67",
    "montar_prompt": "56e019827ecfe60d1571adec18c5caeaa3f1ef57d951e976b1036ae66b419033",
    "membros": "5c94858e9b30915e6f9e997d03b039b68a9d3c7e938928b3b97101d4d3311664",
    "assinaturas": "72b191c705d69fc8a32506de04684c917a2d4adde572990b2b68355ef7c71412",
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
