"""Assistente: série do Sebrae responde como "não encontrado"; o cartão do equipamento continua completo."""

import unittest
from types import MappingProxyType
from unittest import mock

from domains.assistant_api import SimpressApi
from domains.assistant_tools import _describe_apelido, _describe_nome_pessoa, _describe_usuario
from tests.test_assistant import FakeExplica, codigos, registro

MAPA = MappingProxyType({"NBG10001": True, "NBG11001": False})


def api(*series):
    comparacao = {"ausentes_no_endpoint": [{"serie": s, "computador": "PRNOTE-X"} for s in series]}
    fake = FakeExplica({s: registro(s, modelo="Modelo Teste") for s in series}, comparacao)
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
        self.assertEqual(resultado["secoes_da_ultima_comparacao"], [])  # a linha existe na comparação, mas some da resposta
        simpress, _ = api("NBG11-001")
        visivel = simpress.explicar_divergencia("NBG11-001")
        self.assertNotIn("ausente_na_simpress", codigos(visivel))
        self.assertEqual([s["secao"] for s in visivel["secoes_da_ultima_comparacao"]], ["ausentes_no_endpoint"])

    def test_editar_apelido_e_usuario_do_sebrae_sao_recusados_sem_cartao_e_sem_gravacao(self, _):
        sebrae, fake = api("NBG10-001")
        for descrever, args in ((_describe_apelido, {"apelido": "X"}), (_describe_usuario, {"usuario": "x"}), (_describe_nome_pessoa, {"nome": "Ana"})):
            with self.assertRaises(ValueError) as erro:
                descrever(sebrae, {"serial": "nbg10-001", **args})
            self.assertIn("não foi encontrado no cadastro oficial", str(erro.exception))
        self.assertEqual(sebrae.atualizar_apelido("NBG10-001", "X")["sucesso"], False)
        self.assertEqual(sebrae.atualizar_usuario("NBG10-001", "x")["sucesso"], False)
        self.assertEqual([c for c in fake.calls if c[0] == "POST"], [])  # nada gravado nem consultado
        simpress, _ = api("NBG11-001")
        self.assertIn("NBG11-001", _describe_apelido(simpress, {"serial": "NBG11-001", "apelido": "X"}))  # G11 segue normal

    def test_usuarios_logados_e_pessoa_da_serie_vem_vazios_para_o_sebrae(self, _):
        sebrae, fake = api("NBG10-001")
        self.assertEqual(sebrae.usuarios_logados(["NBG10-001"]), {"total": 0, "itens": []})
        self.assertEqual(sebrae.usuarios_logados([]), {"erro": "Informe ao menos uma série."})
        self.assertIsNone(sebrae.pessoa_da_serie("NBG10-001"))
        self.assertIsNone(sebrae.equipamento_atual("NBG10-001"))
        self.assertEqual(fake.calls, [])

    def test_macbook_do_sebrae_com_prefixo_s_nao_vaza(self, _):
        with mock.patch("domains.inventory_state.cadastro_sebrae", return_value=MappingProxyType({"SXYZ789": True})):
            fake = FakeExplica({"SXYZ789": registro("SXYZ789", modelo="MacBook Pro")}, {})
            sebrae = SimpressApi(fake)
            self.assertFalse(sebrae.consultar_equipamento("XYZ789")["encontrado"])
            self.assertEqual(codigos(sebrae.explicar_divergencia("XYZ789")), ["ausente_na_simpress"])
            self.assertNotIn("/api/equipamento/SXYZ789", [c[1] for c in fake.calls])


if __name__ == "__main__":
    unittest.main()
