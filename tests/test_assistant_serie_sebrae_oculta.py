"""Assistente: série do Sebrae responde como "não encontrado"; o cartão do equipamento continua completo."""

import unittest
from types import MappingProxyType
from unittest import mock

from domains.assistant_api import SimpressApi
from domains.assistant_api_comum import serie_oculta
from domains.equipment_search import situacao_sebrae_do_cadastro
from domains.assistant_tools import (
    _describe_anotar_linha_do_tempo, _describe_apelido, _describe_controle_remoto, _describe_nome_pessoa, _describe_pendencia,
    _describe_remover_hostname, _describe_restaurar_hostname, _describe_transferencia, _describe_usuario, _describe_vincular_os,
)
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


class FakeAcoes(FakeExplica):
    """Responde a lista de pendências e o resto das rotas lidas pelo Assistente; a série do Sebrae vem na lista (a rota real já a filtra)."""

    def __call__(self, method, path, params, body):
        if path == "/api/usuarios/pendencias":
            self.calls.append((method, path, params, body))
            return 200, {"pendencias": [{"id": "p-sebrae", "serie": "NBG10-001"}, {"id": "p-simpress", "serie": "NBG11-001"}]}
        return super().__call__(method, path, params, body)


CNPJ = "11222333000181"


@mock.patch("domains.inventory_state.cadastro_sebrae", return_value=MAPA)
class AcoesEConsultasOcultasTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeAcoes({}, {})
        self.api = SimpressApi(self.fake)

    def _nao_encontrado(self, resultado):
        texto = str(resultado.get("mensagem") or resultado.get("erro"))
        self.assertIn("não foi encontrado no cadastro oficial", texto)

    def _sem_chamadas_de_escrita(self):
        self.assertEqual(self.fake.writes(), [])

    def test_consultas_do_endpoint_e_linha_do_tempo_nao_chamam_a_rota(self, _):
        self._nao_encontrado(self.api.consultar_endpoint("nbg10-001"))
        self._nao_encontrado(self.api.abrir_controle_remoto("NBG10-001"))
        self._nao_encontrado(self.api.linha_do_tempo_chamados("NBG10-001"))
        self._nao_encontrado(self.api.consultar_divergencia_localidade("NBG10-001"))
        self.assertEqual(self.api.listar_anotacoes_historico("ev1", "NBG10-001"), {"total": 0, "itens": [], "omitidos": 0})
        self.assertEqual(self.fake.calls, [])  # nem Chrome, nem histórico

    def test_consultas_com_serie_simpress_seguem_para_a_rota(self, _):
        self.api.consultar_endpoint("NBG11-001")
        self.api.linha_do_tempo_chamados("NBG11-001")
        self.assertEqual([c[1] for c in self.fake.calls], ["/api/endpoint/consultar", "/api/operacoes/chamados/linha-do-tempo/NBG11-001"])

    def test_macbook_do_endpoint_sem_s_inicial_segue_o_mapa_oficial(self, _):
        cadastro = {  # mapa pelo caminho real (situacao_sebrae_do_cadastro), com o alias do MacBook único
            "XYZ789": {"serial": "XYZ789", "tipo": "Notebook", "modelo": "HP ZBook G11"},  # Simpress
            "SXYZ789": {"serial": "SXYZ789", "tipo": "Notebook", "modelo": "Modelo Teste"},  # Sebrae, não é MacBook
            "SMAC123": {"serial": "SMAC123", "tipo": "Notebook", "modelo": "MacBook Pro 16"},  # MacBook do Sebrae
            "SABC123": {"serial": "SABC123", "tipo": "Notebook", "modelo": "Modelo Teste"},  # Sebrae, S inicial não-MacBook
        }
        with mock.patch("domains.inventory_state.cadastro_sebrae", return_value=situacao_sebrae_do_cadastro(cadastro)):
            self.assertFalse(serie_oculta("XYZ789"))  # a: Simpress não some por haver SXYZ789 do Sebrae
            self.api.consultar_endpoint("XYZ789")
            self.assertEqual([c[1] for c in self.fake.calls], ["/api/endpoint/consultar"])
            self.assertTrue(serie_oculta("MAC123"))  # b: alias único do MacBook do Sebrae
            self._nao_encontrado(self.api.consultar_endpoint("MAC123"))
            self.assertFalse(serie_oculta("ABC123"))  # c: sem S, não-MacBook
        self.assertEqual(len(self.fake.calls), 1)

    def test_alias_do_macbook_nao_esconde_serie_simpress_que_ja_esta_no_cadastro(self, _):
        cadastro = {
            "XYZ789": {"serial": "XYZ789", "tipo": "Notebook", "modelo": "HP ZBook G11"},  # Simpress
            "SXYZ789": {"serial": "SXYZ789", "tipo": "Notebook", "modelo": "MacBook Pro 16"},  # MacBook do Sebrae
        }
        mapa = situacao_sebrae_do_cadastro(cadastro)
        self.assertTrue(mapa["SXYZ789"])
        self.assertFalse(mapa["XYZ789"])  # a guarda `alias not in situacao` impede o alias de sobrescrever
        with mock.patch("domains.inventory_state.cadastro_sebrae", return_value=mapa):
            self.assertFalse(serie_oculta("XYZ789"))
            self.assertTrue(serie_oculta("SXYZ789"))

    def test_vinculos_os_escondem_a_serie_do_sebrae_com_e_sem_filtro(self, _):
        with mock.patch.object(SimpressApi, "_vinculos_os", return_value=(True, [
                {"serie": "NBG10-001", "os": "1", "chamado": "UTIC-2026-1", "fonte": "oracle"},
                {"serie": "NBG11-001", "os": "2", "chamado": "UTIC-2026-2", "fonte": "oracle"}])):
            self.assertEqual([v["serie"] for v in self.api.listar_vinculos_os()["vinculos"]], ["NBG11-001"])
            self.assertEqual(self.api.listar_vinculos_os("NBG10-001"), {"total": 0, "vinculos": []})

    def test_acoes_com_serie_do_sebrae_sao_recusadas_antes_do_cartao_e_da_escrita(self, _):
        casos = (
            (_describe_vincular_os, {"fonte": "oracle", "serie": "NBG10-001", "os": "9", "chamado": "UTIC-2026-42"}),
            (_describe_anotar_linha_do_tempo, {"serie": "NBG10-001", "evento_id": "e1", "item_id": "i1", "anotacao": "x"}),
            (_describe_remover_hostname, {"serie": "NBG10-001", "hostname": "PRNOTE-X"}),
            (_describe_restaurar_hostname, {"serie": "NBG10-001", "hostname": "PRNOTE-X"}),
            (_describe_transferencia, {"serial": "NBG10-001", "entrega_cnpj": CNPJ, "entrega_endereco": "Rua A, 1", "entrega_contato": "Ana"}),
            (_describe_controle_remoto, {"serial": "NBG10-001"}),
        )
        for descrever, args in casos:
            with self.assertRaises(ValueError, msg=descrever.__name__) as erro:
                descrever(*((self.api, args) if descrever not in (_describe_transferencia, _describe_controle_remoto) else (args,)))
            self.assertIn("não foi encontrado no cadastro oficial", str(erro.exception), descrever.__name__)
        self.assertEqual(self.fake.calls, [])

    def test_acoes_da_api_tambem_recusam_sem_gravar(self, _):
        self._nao_encontrado(self.api.vincular_os("oracle", "NBG10-001", "9", "UTIC-2026-42"))
        self._nao_encontrado(self.api.remover_hostname_endpoint("NBG10-001", "PRNOTE-X"))
        self._nao_encontrado(self.api.restaurar_hostname_endpoint("NBG10-001", "PRNOTE-X"))
        self._nao_encontrado(self.api.registrar_transferencia(
            {"serial": "NBG10-001", "entrega_cnpj": CNPJ, "entrega_endereco": "Rua A, 1", "entrega_contato": "Ana"}))
        self._nao_encontrado(self.api.preparar_chamado_ux("NBG10-001", True))
        self._nao_encontrado(self.api.enviar_chamado_ux({"session_id": "s", "serial": "NBG10-001", "problema": "p", "descricao": "d"}))
        self._sem_chamadas_de_escrita()
        self.assertEqual(self.fake.calls, [])

    def test_pendencia_de_serie_do_sebrae_responde_como_inexistente_antes_do_cartao(self, _):
        with self.assertRaises(ValueError) as erro:
            _describe_pendencia(self.api, {"pendencia_id": "p-sebrae", "decisao": "permitir"})
        with self.assertRaises(ValueError) as inexistente:
            _describe_pendencia(self.api, {"pendencia_id": "nao-existe", "decisao": "permitir"})
        self.assertEqual(str(erro.exception), str(inexistente.exception))  # mesma resposta: não revela a série
        resultado = self.api.decidir_pendencia_usuario("p-sebrae", "permitir")
        self.assertEqual(resultado["erro"], str(inexistente.exception))
        self.assertEqual(self.fake.writes(), [])
        self.assertIn("p-simpress", _describe_pendencia(self.api, {"pendencia_id": "p-simpress", "decisao": "permitir"}))

    def test_explicar_divergencia_do_sebrae_nao_consulta_o_cadastro(self, _):
        self.api.explicar_divergencia("NBG10-001")
        self.assertNotIn("/api/equipamento/NBG10-001", [c[1] for c in self.fake.calls])


class SerieSComSebraeIrmaTests(unittest.TestCase):
    """XYZ789 (Simpress, ZBook G11) e SXYZ789 (MacBook do Sebrae): o cartão da irmã com S nunca é buscado nem exposto."""

    def setUp(self):
        cadastro = {
            "XYZ789": {"serial": "XYZ789", "tipo": "Notebook", "modelo": "HP ZBook G11"},
            "SXYZ789": {"serial": "SXYZ789", "tipo": "Notebook", "modelo": "MacBook Pro 16"},
        }
        patcher = mock.patch("domains.inventory_state.cadastro_sebrae", return_value=situacao_sebrae_do_cadastro(cadastro))
        patcher.start()
        self.addCleanup(patcher.stop)

    def api(self, *series):
        fake = FakeExplica({s: registro(s, modelo="MacBook Pro 16" if s.startswith("S") else "HP ZBook G11") for s in series}, {})
        return SimpressApi(fake), fake

    def test_so_a_serie_simpress_e_visivel(self):
        self.assertFalse(serie_oculta("XYZ789"))
        self.assertTrue(serie_oculta("SXYZ789"))

    def test_xyz789_simpress_e_encontrada_nas_duas_ferramentas(self):
        api, _ = self.api("XYZ789", "SXYZ789")
        self.assertTrue(api.consultar_equipamento("XYZ789")["encontrado"])
        self.assertEqual(codigos(api.explicar_divergencia("XYZ789")), ["sem_causa_conhecida"])

    def test_consultar_nao_vaza_o_cartao_do_sebrae_com_s(self):
        api, fake = self.api("SXYZ789")  # a rota de XYZ789 responde 404
        resultado = api.consultar_equipamento("XYZ789")
        self.assertEqual(resultado["encontrado"], False)
        self.assertNotIn("/api/equipamento/SXYZ789", [c[1] for c in fake.calls])

    def test_explicar_nao_usa_o_cartao_do_sebrae_com_s(self):
        api, fake = self.api("SXYZ789")
        resultado = api.explicar_divergencia("XYZ789")
        self.assertEqual(codigos(resultado), ["ausente_na_simpress"])
        self.assertNotIn("/api/equipamento/SXYZ789", [c[1] for c in fake.calls])


class FakeListasHistorico(FakeExplica):
    """Rotas de lista do Assistente com uma série do Sebrae e uma da Simpress em cada."""

    ROTAS = {
        "/api/historico-transferencias": {"total": 2, "itens": [{"serial": "NBG10-001", "nome_pessoa": "Ana"}, {"serial": "NBG11-001"}]},
        "/api/historico-alteracoes": {"eventos": [{"id": "a", "serial": "NBG10-001"}, {"id": "b", "serial": "NBG11-001"}]},
        "/api/equipamento/apelidos-modificados": {"apelidos": {"NBG10001": "PRNOTE-S", "NBG11001": "PRNOTE-X"}},
    }

    def __call__(self, method, path, params, body):
        if path in self.ROTAS:
            self.calls.append((method, path, params, body))
            return 200, self.ROTAS[path]
        return super().__call__(method, path, params, body)


@mock.patch("domains.inventory_state.cadastro_sebrae", return_value=MAPA)
class ListasHistoricoOcultasTests(unittest.TestCase):
    def setUp(self):
        self.fake = FakeListasHistorico({"NBG10-001": registro("NBG10-001"), "NBG11-001": registro("NBG11-001")}, {})
        self.api = SimpressApi(self.fake)

    def test_transferencias_nao_consultam_o_cartao_da_serie_do_sebrae(self, _):
        resultado = self.api.listar_transferencias()
        self.assertEqual([i["serial"] for i in resultado["dados"]["itens"]], ["NBG11-001"])  # o item do Sebrae nem sai
        self.assertEqual(resultado["dados"]["total"], 1)
        self.assertNotIn("/api/equipamento/NBG10-001", [c[1] for c in self.fake.calls])
        self.assertIn("/api/equipamento/NBG11-001", [c[1] for c in self.fake.calls])

    def test_historico_de_alteracoes_esconde_o_sebrae_e_nao_o_conta(self, _):
        resultado = self.api.listar_historico_alteracoes()
        self.assertEqual(resultado["total"], 1)
        self.assertEqual([e["serial"] for e in resultado["eventos"]], ["NBG11-001"])

    def test_apelidos_modificados_escondem_o_sebrae_e_nao_o_contam(self, _):
        resultado = self.api.listar_apelidos_modificados()
        self.assertEqual(resultado["total"], 1)
        self.assertEqual([i["serial"] for i in resultado["itens"]], ["NBG11001"])


if __name__ == "__main__":
    unittest.main()
