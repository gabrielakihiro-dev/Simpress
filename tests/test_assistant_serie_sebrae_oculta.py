"""Assistente: série do Sebrae responde como "não encontrado"; o cartão do equipamento continua completo."""

import unittest
from types import MappingProxyType
from unittest import mock

from domains.assistant_api import SimpressApi
from tests.test_assistant import FakeExplica, codigos, registro

MAPA = MappingProxyType({"NBG10001": True, "NBG11001": False})


def api(*series):
    fake = FakeExplica({s: registro(s, modelo="Modelo Teste") for s in series})
    return SimpressApi(fake), fake


@mock.patch("domains.inventory_state.cadastro_sebrae", return_value=MAPA)
class SerieSebraeOcultaTests(unittest.TestCase):
    def test_consultar_equipamento_do_sebrae_nao_e_encontrado(self, _):
        sebrae, fake = api("NBG10-001")
        resultado = sebrae.consultar_equipamento("NBG10-001")
        self.assertEqual(resultado["encontrado"], False)
        self.assertIn("não foi encontrado no cadastro oficial", resultado["mensagem"])
        self.assertEqual(fake.calls, [])  # nem consultou o cartão
        simpress, _ = api("NBG11-001")
        self.assertTrue(simpress.consultar_equipamento("NBG11-001")["encontrado"])

    def test_explicar_divergencia_do_sebrae_responde_como_ausente(self, _):
        sebrae, _ = api("NBG10-001")
        resultado = sebrae.explicar_divergencia("NBG10-001")
        self.assertEqual(codigos(resultado), ["ausente_na_simpress"])
        self.assertEqual(resultado["secoes"] if "secoes" in resultado else [], [])
        simpress, _ = api("NBG11-001")
        self.assertNotIn("ausente_na_simpress", codigos(simpress.explicar_divergencia("NBG11-001")))


if __name__ == "__main__":
    unittest.main()
