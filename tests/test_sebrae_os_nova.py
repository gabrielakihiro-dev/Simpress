"""OS nova sugerida (F5): casos 1 a 3, recusas, chave forte, ``trocas_e`` e o registro ``sebrae_os_recusadas.json``.

Todos os dados são sintéticos (nenhum nome, texto ou número real)."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core.errors import DomainBusyError, DomainValidationError
from domains import sebrae_os_recusadas as recusadas_store
from domains.sebrae_os_nova import juntas_ativas, limpar_e, os_da_chegada, os_finalizada, os_novas, trocas_e


def oracle(os_, assunto="", descricao="", data="2026-11-01T10:00:00"):
    return {"ordem_servico": os_, "assunto": assunto, "descricao": descricao, "data_criacao": data}


def linha(serie, simpress=(), oracle_=(), chamados_cliente=()):
    return {
        "serie": serie, "oracle": list(oracle_),
        "simpress": {"ordens_servico": list(simpress), "chamados_cliente": list(chamados_cliente)},
    }


def aberto(numero="UTIC-2026-0094", K="SER1", E="", titulo="Notebook lento", descricao="", usuario=""):
    return {"numero": numero, "titulo": titulo, "descricao": descricao, "usuario": usuario, "automaticos": {"K": K, "E": E}}


def calcular(abertos, chamados, vinculos=(), recusadas=None, registros=(), indice=None, mantidas=None):
    return os_novas(abertos, {"chamados": chamados}, list(vinculos), recusadas or {}, list(registros), indice, mantidas)


class CasoEPreenchidaTest(unittest.TestCase):
    def test_os_mais_nova_sem_chave_forte_e_sugestao_com_os_dois_textos_e_o_corpo_do_aceitar(self):
        chamados = [linha("SER1", oracle_=[
            oracle("100", "Teclado quebrado", "Troca de teclado", "2026-10-01T08:00:00"),
            oracle("200", "Tela piscando", "Notebook com a tela piscando", "2026-11-05T09:30:00"),
        ])]
        resultado = calcular([aberto(E="100", titulo="Tela do notebook piscando")], chamados)
        self.assertEqual(list(resultado), ["UTIC-2026-0094"])
        sugestao = resultado["UTIC-2026-0094"]
        self.assertEqual(sugestao["tipo"], "sugestao")
        self.assertEqual(sugestao["atual"], {"os": "100", "assunto": "Teclado quebrado", "descricao": "Troca de teclado", "data": "01/10/2026"})
        self.assertEqual(sugestao["nova"], {
            "os": "200", "serie": "SER1", "fonte": "oracle", "assunto": "Tela piscando",
            "descricao": "Notebook com a tela piscando", "data": "05/11/2026",
        })
        self.assertEqual(sugestao["aceitar"], {"fonte": "oracle", "serie": "SER1", "os": "200", "ano": 2026, "numero": "0094"})
        self.assertEqual(sugestao["sinais"], {"mesma_serie": True, "nome": False, "assunto": True, "numero_chamado": False})
        self.assertEqual(set(sugestao), {"tipo", "atual", "nova", "sinais", "aceitar"})

    def test_chave_forte_no_texto_da_os_troca_sozinha_e_a_mais_nova_entre_as_fortes_ganha(self):
        chamados = [linha("SER1", oracle_=[
            oracle("100", "Antiga"),
            oracle("200", "Chamado UTIC-2026-0094 aberto", "Substituir bateria"),
            oracle("250", "Sem relação", "Outro assunto"),
            oracle("300", "Referente ao utic 2026 94", "Mesmo caso"),
            oracle("400", "Sem chave forte", "Última OS da série"),
        ])]
        sugestao = calcular([aberto(E="100")], chamados)["UTIC-2026-0094"]
        self.assertEqual((sugestao["tipo"], sugestao["nova"]["os"]), ("troca", "300"))
        self.assertTrue(sugestao["sinais"]["numero_chamado"])
        self.assertEqual(sugestao["atual"]["os"], "100")

    def test_chave_forte_so_de_os_mais_velha_ou_igual_a_e_nao_troca(self):
        chamados = [linha("SER1", oracle_=[oracle("100", "UTIC-2026-0094"), oracle("200", "Sem chave")])]
        self.assertEqual(calcular([aberto(E="200")], chamados), {})

    def test_numero_com_mais_digitos_nao_vale_como_chave_forte(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200", "UTIC-2026-0940")])]
        sugestao = calcular([aberto(E="100")], chamados)["UTIC-2026-0094"]
        self.assertEqual((sugestao["tipo"], sugestao["sinais"]["numero_chamado"]), ("sugestao", False))

    def test_chave_forte_no_chamado_cliente_do_ux_de_os_so_da_simpress(self):
        chamados = [linha("SER1", simpress=["100", "200"], chamados_cliente=["UTIC-2026-0094 / outro texto"])]
        sugestao = calcular([aberto(E="100")], chamados)["UTIC-2026-0094"]
        self.assertEqual((sugestao["tipo"], sugestao["nova"]["os"], sugestao["nova"]["fonte"]), ("troca", "200", "simpress"))
        self.assertEqual(sugestao["nova"]["assunto"], "")
        self.assertEqual(sugestao["aceitar"]["fonte"], "simpress")

    def test_os_recusada_para_o_chamado_nunca_volta_e_a_proxima_candidata_aparece(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200"), oracle("300")])]
        self.assertEqual(calcular([aberto(E="100")], chamados, recusadas={"UTIC-2026-0094": ["200", "300"]}), {})
        sugestao = calcular([aberto(E="100")], chamados, recusadas={"UTIC-2026-0094": ["300"]})["UTIC-2026-0094"]
        self.assertEqual(sugestao["nova"]["os"], "200")
        outro = calcular([aberto(E="100")], chamados, recusadas={"UTIC-2026-0001": ["300"]})["UTIC-2026-0094"]
        self.assertEqual(outro["nova"]["os"], "300")  # a recusa vale só para o chamado dela

    def test_troca_com_chave_forte_recusada_cai_para_a_sugestao_da_mais_nova(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200", "UTIC-2026-0094"), oracle("300")])]
        sugestao = calcular([aberto(E="100")], chamados, recusadas={"UTIC-2026-0094": ["200"]})["UTIC-2026-0094"]
        self.assertEqual((sugestao["tipo"], sugestao["nova"]["os"]), ("sugestao", "300"))

    def test_e_fora_da_serie_qualquer_os_da_serie_e_candidata_mesmo_com_numero_menor(self):
        chamados = [linha("SER1", oracle_=[oracle("50", "Da série")])]
        sugestao = calcular([aberto(E="999")], chamados)["UTIC-2026-0094"]
        self.assertEqual((sugestao["tipo"], sugestao["nova"]["os"]), ("sugestao", "50"))
        self.assertEqual(sugestao["atual"], {"os": "999", "assunto": "", "descricao": "", "data": ""})  # fora do relatório: só o número

    def test_e_fora_da_serie_com_chave_forte_troca(self):
        chamados = [linha("SER1", oracle_=[oracle("50", "UTIC-2026-0094")])]
        self.assertEqual(calcular([aberto(E="999")], chamados)["UTIC-2026-0094"]["tipo"], "troca")

    def test_e_igual_a_unica_os_da_serie_nao_gera_nada(self):
        self.assertEqual(calcular([aberto(E="100")], [linha("SER1", oracle_=[oracle("100")])]), {})

    def test_vinculo_manual_vale_como_e_efetiva_no_lugar_da_planilha(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200"), oracle("300")])]
        vinculo = {"fonte": "oracle", "serie": "SER1", "os": "200", "ano": 2026, "numero": "0094", "chamado": "UTIC-2026-0094", "origem": "manual"}
        sugestao = calcular([aberto(E="100")], chamados, vinculos=[vinculo])["UTIC-2026-0094"]
        self.assertEqual((sugestao["atual"]["os"], sugestao["nova"]["os"]), ("200", "300"))

    def test_macbook_usa_a_outra_grafia_da_serie_so_com_resultado_unico(self):
        chamados = [linha("CXC9F072K1", oracle_=[oracle("100"), oracle("200")])]
        indice = {"unique": {"CXC9F072K1": "PRMAC001"}, "details_serials": {"SCXC9F072K1"}}
        achado = calcular([aberto(K="SCXC9F072K1", E="100")], chamados, indice=indice)["UTIC-2026-0094"]
        self.assertEqual((achado["nova"]["os"], achado["nova"]["serie"], achado["aceitar"]["serie"]), ("200", "CXC9F072K1", "CXC9F072K1"))
        self.assertEqual(calcular([aberto(K="SCXC9F072K1", E="100")], chamados), {})

    def test_sinal_de_nome_na_os_da_mesma_serie(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200", "Mouse", "Equipamento da Camila Lopes sem mouse")])]
        sugestao = calcular([aberto(E="100", usuario="Camila Lopes")], chamados)["UTIC-2026-0094"]
        self.assertTrue(sugestao["sinais"]["nome"])
        sem_nome = calcular([aberto(E="100", usuario="Pedro")], chamados)["UTIC-2026-0094"]
        self.assertFalse(sem_nome["sinais"]["nome"])  # nome com uma palavra só não vale


class CasoEVaziaTest(unittest.TestCase):
    def test_serie_com_os_e_e_vazia_e_preenchimento_automatico_nao_sugestao(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200", "UTIC-2026-0094")])]
        self.assertEqual(calcular([aberto(E="")], chamados), {})

    def test_serie_sem_os_e_sem_chave_forte_nem_nome_nao_gera_nada(self):
        chamados = [linha("OUTRA", oracle_=[oracle("500", "Assunto qualquer", "Sem relação")])]
        self.assertEqual(calcular([aberto(E="", K="SER1", usuario="Camila Lopes")], chamados), {})

    def test_sem_os_pela_chave_forte_em_outra_serie_sem_trocar_nada_sozinha(self):
        chamados = [linha("OUTRA", oracle_=[oracle("500", "UTIC-2026-0094 notebook", "Descrição", "2026-11-10T12:00:00"), oracle("600", "Nada")])]
        sugestao = calcular([aberto(E="", K="SER1")], chamados)["UTIC-2026-0094"]
        self.assertEqual(sugestao["tipo"], "sem_os")
        self.assertIsNone(sugestao["atual"])
        self.assertEqual(sugestao["nova"]["os"], "500")
        self.assertEqual(sugestao["nova"]["serie"], "OUTRA")
        self.assertEqual(sugestao["aceitar"], {"fonte": "oracle", "serie": "OUTRA", "os": "500", "ano": 2026, "numero": "0094"})
        self.assertEqual(sugestao["sinais"], {"mesma_serie": False, "nome": False, "assunto": False, "numero_chamado": True})

    def test_sem_os_pelo_nome_com_duas_palavras_ou_mais(self):
        chamados = [linha("OUTRA", oracle_=[
            oracle("500", "Impressora", "Atendimento a Camila Lopes na regional"), oracle("600", "Outro caso", "Para Pedro Alves"),
        ])]
        sugestao = calcular([aberto(E="", K="SER1", usuario="Camila Lopes")], chamados)["UTIC-2026-0094"]
        self.assertEqual((sugestao["tipo"], sugestao["nova"]["os"]), ("sem_os", "500"))
        self.assertTrue(sugestao["sinais"]["nome"])
        self.assertFalse(sugestao["sinais"]["numero_chamado"])
        self.assertEqual(calcular([aberto(E="", K="SER1", usuario="Camila")], chamados), {})  # uma palavra não basta

    def test_mais_de_uma_os_pela_chave_forte_ou_pelo_nome_e_ambiguo_e_nao_gera_nada(self):
        duas_fortes = [linha("A", oracle_=[oracle("500", "UTIC-2026-0094")]), linha("B", oracle_=[oracle("600", "utic-2026-94")])]
        self.assertEqual(calcular([aberto(E="", K="SER1")], duas_fortes), {})
        dois_nomes = [linha("A", oracle_=[oracle("500", "Camila Lopes")]), linha("B", oracle_=[oracle("600", "Camila Lopes")])]
        self.assertEqual(calcular([aberto(E="", K="SER1", usuario="Camila Lopes")], dois_nomes), {})

    def test_chave_forte_tem_prioridade_sobre_o_nome(self):
        chamados = [linha("A", oracle_=[oracle("500", "Camila Lopes"), oracle("600", "UTIC-2026-0094")])]
        sugestao = calcular([aberto(E="", K="SER1", usuario="Camila Lopes")], chamados)["UTIC-2026-0094"]
        self.assertEqual((sugestao["nova"]["os"], sugestao["sinais"]["numero_chamado"]), ("600", True))

    def test_solicitante_de_sistema_nao_conta_como_nome_para_achar_a_os(self):
        chamados = [linha("A", oracle_=[oracle("500", "Impressora", "Atendimento a API SEBRAE na regional")])]
        self.assertEqual(calcular([aberto(E="", K="SER1", usuario="API SEBRAE")], chamados), {})
        pessoa = calcular([aberto(E="", K="SER1", usuario="Camila Lopes")], [linha("A", oracle_=[oracle("500", "Camila Lopes")])])
        self.assertEqual(pessoa["UTIC-2026-0094"]["nova"]["os"], "500")  # o mesmo caminho com uma pessoa continua valendo

    def test_os_recusada_nao_volta_no_caso_sem_os(self):
        chamados = [linha("A", oracle_=[oracle("500", "UTIC-2026-0094")])]
        self.assertEqual(calcular([aberto(E="", K="SER1")], chamados, recusadas={"UTIC-2026-0094": ["500"]}), {})

    def test_os_so_da_simpress_com_chamado_cliente_tambem_conta(self):
        chamados = [linha("A", simpress=["500"], chamados_cliente=["UTIC-2026-0094"])]
        sugestao = calcular([aberto(E="", K="SER1")], chamados)["UTIC-2026-0094"]
        self.assertEqual((sugestao["nova"]["os"], sugestao["nova"]["fonte"], sugestao["aceitar"]["fonte"]), ("500", "simpress", "simpress"))

    def test_chamado_sem_serie_e_sem_e_so_procura_no_relatorio_inteiro(self):
        chamados = [linha("A", oracle_=[oracle("500", "UTIC-2026-0094")])]
        self.assertEqual(calcular([aberto(E="", K="")], chamados)["UTIC-2026-0094"]["tipo"], "sem_os")

    def test_vinculo_manual_com_e_vazia_na_planilha_vira_caso_1(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200")])]
        vinculo = {"fonte": "oracle", "serie": "SER1", "os": "100", "ano": 2026, "numero": "0094", "chamado": "UTIC-2026-0094", "origem": "manual"}
        self.assertEqual(calcular([aberto(E="")], chamados, vinculos=[vinculo])["UTIC-2026-0094"]["nova"]["os"], "200")


class OsNaEDeOutroChamadoTest(unittest.TestCase):
    """Uma OS que já está na E efetiva de OUTRO chamado aberto nunca vira sugestão, troca nem "sem OS" (decisão de 17/11/2026)."""

    def vinculo(self, numero, os_):
        return {"fonte": "oracle", "serie": "SER1", "os": os_, "ano": 2026, "numero": numero, "chamado": f"UTIC-2026-{numero}", "origem": "manual"}

    def test_caso_1_os_da_e_de_outro_chamado_da_mesma_serie_nao_e_sugerida(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200")])]
        a, b = aberto("UTIC-2026-0001", E="100"), aberto("UTIC-2026-0002", E="200")
        self.assertEqual(calcular([a, b], chamados), {})
        sozinho = calcular([a], chamados)  # sem o outro chamado a 200 volta a ser a candidata
        self.assertEqual(sozinho["UTIC-2026-0001"]["nova"]["os"], "200")

    def test_caso_1_chave_forte_na_os_de_outro_chamado_tambem_nao_troca(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200", "UTIC-2026-0001 aberto"), oracle("300")])]
        a, b = aberto("UTIC-2026-0001", E="100"), aberto("UTIC-2026-0002", E="200")
        resultado = calcular([a, b], chamados)  # a OS 200 cita o chamado 1, mas é da E do chamado 2: só a 300 resta
        self.assertEqual((resultado["UTIC-2026-0001"]["tipo"], resultado["UTIC-2026-0001"]["nova"]["os"]), ("sugestao", "300"))

    def test_caso_1_vinculo_manual_de_outro_chamado_conta_como_a_e_dele(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200")])]
        a, b = aberto("UTIC-2026-0001", E="100"), aberto("UTIC-2026-0002", E="")
        self.assertEqual(calcular([a, b], chamados, vinculos=[self.vinculo("0002", "200")]), {})

    def test_caso_3_os_achada_pelo_nome_que_ja_esta_na_e_de_outro_chamado_nao_e_sugerida(self):
        chamados = [linha("OUTRA", oracle_=[oracle("500", "Camila Lopes")])]
        sem_dono = calcular([aberto("UTIC-2026-0001", E="", K="SER1", usuario="Camila Lopes")], chamados)
        self.assertEqual(sem_dono["UTIC-2026-0001"]["nova"]["os"], "500")
        a, b = aberto("UTIC-2026-0001", E="", K="SER1", usuario="Camila Lopes"), aberto("UTIC-2026-0002", E="500", K="OUTRA")
        self.assertNotIn("UTIC-2026-0001", calcular([a, b], chamados))

    def test_caso_3_chave_forte_na_os_que_esta_na_e_de_outro_chamado_nao_e_sugerida(self):
        chamados = [linha("OUTRA", oracle_=[oracle("500", "UTIC-2026-0001 notebook")])]
        a, b = aberto("UTIC-2026-0001", E="", K="SER1"), aberto("UTIC-2026-0002", E="500", K="OUTRA")
        self.assertEqual(calcular([a, b], chamados), {})


class EntradasInvalidasTest(unittest.TestCase):
    def test_linha_sem_utic_completo_ou_ano_fora_da_faixa_e_ignorada(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200")])]
        abertos = [aberto("linha:2", E="100"), aberto("27371 / UTIC-2026-0094", E="100"), aberto("UTIC-1999-0001", E="100")]
        self.assertEqual(calcular(abertos, chamados), {})

    def test_sem_relatorio_ou_relatorio_sem_chamados(self):
        self.assertEqual(os_novas([aberto(E="100")], None, [], {}, []), {})
        self.assertEqual(os_novas([aberto(E="100")], {"chamados": "x"}, [], {}, []), {})

    def test_assunto_diferente_nao_acende_o_sinal(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200", "Impressora travada", "Papel preso")])]
        sugestao = calcular([aberto(E="100", titulo="Notebook sem bateria")], chamados)["UTIC-2026-0094"]
        self.assertFalse(sugestao["sinais"]["assunto"])

    def test_um_chamado_por_numero_com_varios_abertos(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200")]), linha("SER2", oracle_=[oracle("10"), oracle("20")])]
        resultado = calcular([aberto("UTIC-2026-0001", K="SER1", E="100"), aberto("UTIC-2026-0002", K="SER2", E="10")], chamados)
        self.assertEqual({n: s["nova"]["os"] for n, s in resultado.items()}, {"UTIC-2026-0001": "200", "UTIC-2026-0002": "20"})


class TrocasETest(unittest.TestCase):
    def sugestao(self, tipo, nova="200"):
        return {"tipo": tipo, "nova": {"os": nova}}

    def test_troca_entra_e_sugestao_nao(self):
        abertos = [aberto("UTIC-2026-0001", E="100"), aberto("UTIC-2026-0002", E="100")]
        sugestoes = {"UTIC-2026-0001": self.sugestao("troca"), "UTIC-2026-0002": self.sugestao("sugestao")}
        self.assertEqual(trocas_e(sugestoes, abertos, []), {"UTIC-2026-0001": "200"})

    def test_vinculo_manual_diferente_da_e_preenchida_entra_e_o_igual_ou_com_e_vazia_nao(self):
        abertos = [aberto("UTIC-2026-0001", E="100"), aberto("UTIC-2026-0002", E="300"), aberto("UTIC-2026-0003", E="")]
        vinculos = [
            {"fonte": "oracle", "serie": "S", "os": os_, "ano": 2026, "numero": numero, "chamado": f"UTIC-2026-{numero}", "origem": "manual"}
            for os_, numero in (("200", "0001"), ("300", "0002"), ("400", "0003"))
        ]
        self.assertEqual(trocas_e({}, abertos, vinculos), {"UTIC-2026-0001": "200"})

    def test_troca_vale_mais_que_o_vinculo_manual_e_igual_a_e_gravada_e_filtrada(self):
        abertos = [aberto("UTIC-2026-0001", E="100"), aberto("UTIC-2026-0002", E="200")]
        vinculo = {"fonte": "oracle", "serie": "S", "os": "150", "ano": 2026, "numero": "0001", "chamado": "UTIC-2026-0001", "origem": "manual"}
        sugestoes = {"UTIC-2026-0001": self.sugestao("troca", "300"), "UTIC-2026-0002": self.sugestao("troca", "200")}
        self.assertEqual(trocas_e(sugestoes, abertos, [vinculo]), {"UTIC-2026-0001": "300"})

    def test_e_vazia_com_vinculo_manual_e_os_mais_nova_com_chave_forte_troca_para_a_nova(self):
        # E da planilha vazia + vínculo manual 100 + OS 200 mais nova citando o chamado: a 200 vai para a E (não a 100)
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200", "UTIC-2026-0094 notebook")])]
        vinculo = {"fonte": "oracle", "serie": "SER1", "os": "100", "ano": 2026, "numero": "0094", "chamado": "UTIC-2026-0094"}
        abertos = [aberto(E="")]
        sugestoes = calcular(abertos, chamados, vinculos=[vinculo])
        self.assertEqual((sugestoes["UTIC-2026-0094"]["tipo"], sugestoes["UTIC-2026-0094"]["atual"]["os"]), ("troca", "100"))
        self.assertEqual(trocas_e(sugestoes, abertos, [vinculo]), {"UTIC-2026-0094": "200"})
        recusada = calcular(abertos, chamados, vinculos=[vinculo], recusadas={"UTIC-2026-0094": ["200"]})
        self.assertEqual(trocas_e(recusada, abertos, [vinculo]), {})  # recusar antes do "Atualizar" impede a troca

    def test_chamado_que_nao_esta_em_abertos_e_ignorado(self):
        self.assertEqual(trocas_e({"UTIC-2026-0009": self.sugestao("troca")}, [aberto("UTIC-2026-0001", E="100")], []), {})


class RecusadasTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.pasta = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_sem_arquivo_le_vazio_e_recusar_grava_no_formato_do_registro(self):
        self.assertEqual(recusadas_store.ler(self.pasta), {})
        self.assertEqual(recusadas_store.recusar(self.pasta, "utic-2026-0094", "ab12"), {"numero": "UTIC-2026-0094", "os": "AB12"})
        gravado = json.loads((self.pasta / "sebrae_os_recusadas.json").read_text(encoding="utf-8"))
        self.assertEqual(gravado, {"version": 1, "recusadas": {"UTIC-2026-0094": ["AB12"]}})
        self.assertEqual(recusadas_store.ler(self.pasta), {"UTIC-2026-0094": ["AB12"]})

    def test_repetir_a_mesma_recusa_nao_duplica_e_outra_os_e_outro_chamado_se_somam(self):
        recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "7400000")
        recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "7400000")
        recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "7400001")
        recusadas_store.recusar(self.pasta, "linha:5", "7400000")
        self.assertEqual(recusadas_store.ler(self.pasta), {"UTIC-2026-0094": ["7400000", "7400001"], "linha:5": ["7400000"]})

    def test_os_com_espaco_ou_hifen_e_gravada_na_mesma_chave_do_cruzamento(self):
        self.assertEqual(recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "os 100")["os"], "OS100")
        self.assertEqual(recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "os-9")["os"], "OS-9")
        recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "OS100")  # a mesma OS escrita de outro jeito não duplica
        self.assertEqual(recusadas_store.ler(self.pasta), {"UTIC-2026-0094": ["OS100", "OS-9"]})

    def test_os_recusada_com_espaco_no_relatorio_nunca_volta_a_ser_sugerida(self):
        chamados = [linha("SER1", oracle_=[oracle("os 200")])]  # E fora da série: toda OS dela é candidata
        self.assertEqual(calcular([aberto(E="999")], chamados)["UTIC-2026-0094"]["nova"]["os"], "os 200")
        recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "os 200")
        self.assertEqual(calcular([aberto(E="999")], chamados, recusadas=recusadas_store.ler(self.pasta)), {})

    def test_ler_ou_none_devolve_o_registro_ou_none_quando_ilegivel_sem_dado_no_log(self):
        self.assertEqual(recusadas_store.ler_ou_none(self.pasta), {})
        recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "100")
        self.assertEqual(recusadas_store.ler_ou_none(self.pasta), {"UTIC-2026-0094": ["100"]})
        (self.pasta / "sebrae_os_recusadas.json").write_text("{ nao e json", encoding="utf-8")
        with self.assertLogs(recusadas_store.logger, level="WARNING") as log:
            self.assertIsNone(recusadas_store.ler_ou_none(self.pasta))
        self.assertEqual(recusadas_store.ler_ou_vazio(self.pasta), {})
        self.assertNotIn("UTIC", "".join(log.output))

    def test_os_invalida_e_numero_invalido_dao_422_e_nada_e_gravado(self):
        for invalida in ("", "  ", "12_34", "7/1", "a" * 33, "7400000;rm", None):
            with self.assertRaises(DomainValidationError) as erro:
                recusadas_store.recusar(self.pasta, "UTIC-2026-0094", invalida)
            self.assertEqual(erro.exception.status_code, 422)
        with self.assertRaises(DomainValidationError) as erro:
            recusadas_store.recusar(self.pasta, "chamado-qualquer", "100")
        self.assertEqual(erro.exception.status_code, 422)
        self.assertFalse((self.pasta / "sebrae_os_recusadas.json").exists())

    def test_arquivo_ilegivel_ou_de_estrutura_errada_e_preservado_e_recusar_para(self):
        arquivo = self.pasta / "sebrae_os_recusadas.json"
        for conteudo in ("{ nao e json", json.dumps({"version": 2, "recusadas": {}}), json.dumps({"version": 1, "recusadas": {"UTIC-2026-1": "100"}})):
            arquivo.write_text(conteudo, encoding="utf-8")
            with self.assertRaises(DomainBusyError):
                recusadas_store.ler(self.pasta)
            with self.assertRaises(DomainBusyError):
                recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "100")
            self.assertEqual(arquivo.read_text(encoding="utf-8"), conteudo)
            with self.assertLogs(recusadas_store.logger, level="WARNING") as log:
                self.assertEqual(recusadas_store.ler_ou_vazio(self.pasta), {})
            self.assertNotIn("UTIC", "".join(log.output))  # o log leva só o tipo do erro

    def test_arquivo_travado_no_windows_diz_ocupado_e_nao_ilegivel(self):
        arquivo = self.pasta / "sebrae_os_recusadas.json"
        arquivo.write_text(json.dumps({"version": 1, "recusadas": {}}), encoding="utf-8")
        with mock.patch.object(Path, "read_text", side_effect=PermissionError("travado")):
            with self.assertRaises(DomainBusyError) as erro:
                recusadas_store.ler(self.pasta)
            self.assertIn("ocupado", str(erro.exception.detail))
            self.assertNotIn("ilegível", str(erro.exception.detail))
            self.assertEqual(erro.exception.status_code, 503)
            with self.assertLogs(recusadas_store.logger, level="WARNING") as log:
                self.assertIsNone(recusadas_store.ler_ou_none(self.pasta))
            self.assertIn("PermissionError", "".join(log.output))  # só o tipo do erro
        with mock.patch.object(recusadas_store, "atomic_write_json", side_effect=PermissionError("travado")):
            with self.assertRaises(DomainBusyError) as erro:
                recusadas_store.recusar(self.pasta, "UTIC-2026-0094", "100")
            self.assertIn("ocupado", str(erro.exception.detail))
        self.assertEqual(json.loads(arquivo.read_text(encoding="utf-8")), {"version": 1, "recusadas": {}})

    def test_chave_fora_do_formato_no_json_editado_a_mao_fica_de_fora(self):
        (self.pasta / "sebrae_os_recusadas.json").write_text(
            json.dumps({"version": 1, "recusadas": {"UTIC-2026-0094": ["100", " "], "qualquer": ["200"]}}), encoding="utf-8",
        )
        self.assertEqual(recusadas_store.ler(self.pasta), {"UTIC-2026-0094": ["100"]})


if __name__ == "__main__":
    unittest.main()


class OsRelacionadaTest(unittest.TestCase):
    """Regra de 18/11/2026: a OS da série só vale para o chamado se o cita, nasceu no dia da abertura ou depois, ou tem assunto parecido."""

    CHAMADO = "UTIC-2026-2000"
    ABERTURA = "17/11/2026 09:00"
    TITULO = "Vistoria completa na minha máquina"

    def chegada(self, chamados, abertura=ABERTURA, recusadas=()):
        return os_da_chegada({"chamados": chamados}, "SER1", None, self.CHAMADO, abertura, self.TITULO, recusadas)

    def antiga(self, assunto="Corretiva Mobile", descricao="Kit de teclado e mouse", data="2026-11-13T10:00:00"):
        return [linha("SER1", oracle_=[oracle("7365311", assunto, descricao, data)])]

    def test_os_anterior_com_outro_assunto_nao_preenche_e_so_o_nome_da_pessoa_nao_basta(self):
        self.assertEqual(self.chegada(self.antiga()), "")
        self.assertEqual(self.chegada(self.antiga(descricao="Kit de teclado e mouse da Maria Silva")), "")

    def test_os_anterior_com_assunto_parecido_preenche(self):
        self.assertEqual(self.chegada(self.antiga("Vistoria completa da máquina")), "7365311")

    def test_os_do_dia_da_abertura_ou_posterior_preenche(self):
        self.assertEqual(self.chegada(self.antiga(data="2026-11-17T08:00:00")), "7365311")
        self.assertEqual(self.chegada(self.antiga(data="2026-11-18T08:00:00")), "7365311")

    def test_os_que_cita_o_chamado_preenche_mesmo_anterior(self):
        self.assertEqual(self.chegada(self.antiga("Ref UTIC-2026-2000")), "7365311")

    def test_sem_data_na_os_ou_na_abertura_preenche(self):
        self.assertEqual(self.chegada([linha("SER1", simpress=["500"])]), "500")
        self.assertEqual(self.chegada(self.antiga(), abertura=""), "7365311")

    def test_pega_a_mais_nova_relacionada_e_pula_a_recusada(self):
        chamados = [linha("SER1", oracle_=[
            oracle("100", "Vistoria completa", "", "2026-11-10T10:00:00"), oracle("200", "Corretiva Mobile", "", "2026-11-13T10:00:00"),
            oracle("300", "Vistoria completa da máquina", "", "2026-11-12T10:00:00"),
        ])]
        self.assertEqual(self.chegada(chamados), "300")  # a 200 é mais nova mas não tem relação
        self.assertEqual(self.chegada(chamados, recusadas=["300"]), "100")

    def sem_relacao(self, **extra):
        return calcular([{**aberto(self.CHAMADO, E="7365311", titulo=self.TITULO), "abertura": self.ABERTURA}], self.antiga(), **extra)

    def test_e_ja_preenchida_sem_relacao_vira_sem_relacao_com_a_os_atual_e_os_sinais(self):
        self.assertEqual(self.sem_relacao(), {self.CHAMADO: {
            "tipo": "sem_relacao",
            "atual": {"os": "7365311", "assunto": "Corretiva Mobile", "descricao": "Kit de teclado e mouse", "data": "13/11/2026"},
            "sinais": {"assunto": False, "numero_chamado": False, "data_anterior": True},
        }})

    def test_manter_recusar_e_vinculo_manual_calam_o_sem_relacao(self):
        self.assertEqual(self.sem_relacao(mantidas={self.CHAMADO: ["7365311"]}), {})
        self.assertEqual(self.sem_relacao(recusadas={self.CHAMADO: ["7365311"]}), {})
        vinculo = {"fonte": "oracle", "serie": "SER1", "os": "7365311", "ano": 2026, "numero": "2000", "chamado": self.CHAMADO, "origem": "manual"}
        self.assertEqual(self.sem_relacao(vinculos=[vinculo]), {})
        self.assertEqual(self.sem_relacao(mantidas={"UTIC-2026-0001": ["7365311"]})[self.CHAMADO]["tipo"], "sem_relacao")  # Manter vale só para o chamado dele

    def test_troca_ou_sugestao_de_os_mais_nova_tem_prioridade_sobre_o_sem_relacao(self):
        chamados = [linha("SER1", oracle_=[oracle("7365311", "Corretiva Mobile", "", "2026-11-13T10:00:00"), oracle("7365400", "UTIC-2026-2000", "", "2026-11-17T10:00:00")])]
        resultado = calcular([{**aberto(self.CHAMADO, E="7365311", titulo=self.TITULO), "abertura": self.ABERTURA}], chamados)
        self.assertEqual((resultado[self.CHAMADO]["tipo"], resultado[self.CHAMADO]["nova"]["os"]), ("troca", "7365400"))


class LimparETest(unittest.TestCase):
    ABERTOS = [aberto("UTIC-2026-2000", E="7365311"), aberto("UTIC-2026-2001", E="7365312"), aberto("UTIC-2026-2002", E="")]

    def test_limpa_so_a_e_que_ainda_e_a_os_removida(self):
        removidas = {"UTIC-2026-2000": ["7365311"], "UTIC-2026-2001": ["999"], "UTIC-2026-2002": ["7365313"]}
        self.assertEqual(limpar_e(self.ABERTOS, removidas, [], {}), {"UTIC-2026-2000": "7365311"})

    def test_vinculo_manual_e_troca_na_mesma_gravacao_vencem_a_remocao(self):
        removidas = {"UTIC-2026-2000": ["7365311"]}
        vinculo = {"fonte": "oracle", "serie": "SER1", "os": "7365311", "ano": 2026, "numero": "2000", "chamado": "UTIC-2026-2000", "origem": "manual"}
        self.assertEqual(limpar_e(self.ABERTOS, removidas, [vinculo], {}), {})
        self.assertEqual(limpar_e(self.ABERTOS, removidas, [], {"UTIC-2026-2000": "7365400"}), {})


class ManterERemoverTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.pasta = Path(self._tmp.name)

    def arquivo(self):
        return json.loads((self.pasta / "sebrae_os_recusadas.json").read_text(encoding="utf-8"))

    def test_manter_grava_so_em_mantidas_e_nao_recusa(self):
        self.assertEqual(recusadas_store.manter(self.pasta, "utic-2026-2000", "7365311"), {"numero": "UTIC-2026-2000", "os": "7365311"})
        self.assertEqual(recusadas_store.mantidas(self.pasta), {"UTIC-2026-2000": ["7365311"]})
        self.assertEqual((recusadas_store.ler(self.pasta), recusadas_store.removidas(self.pasta)), ({}, {}))

    def test_remover_recusa_e_marca_a_remocao_sem_duplicar_e_preserva_as_outras_chaves(self):
        recusadas_store.manter(self.pasta, "UTIC-2026-2001", "5")
        recusadas_store.remover(self.pasta, "UTIC-2026-2000", "7365311")
        recusadas_store.remover(self.pasta, "UTIC-2026-2000", "7365311")
        recusadas_store.recusar(self.pasta, "UTIC-2026-2000", "8")
        self.assertEqual(self.arquivo(), {
            "version": 1, "recusadas": {"UTIC-2026-2000": ["7365311", "8"]},
            "mantidas": {"UTIC-2026-2001": ["5"]}, "removidas": {"UTIC-2026-2000": ["7365311"]},
        })

    def test_entrada_invalida_e_recusada_como_na_recusa(self):
        with self.assertRaises(DomainValidationError):
            recusadas_store.remover(self.pasta, "chamado-qualquer", "100")
        with self.assertRaises(DomainValidationError):
            recusadas_store.manter(self.pasta, "UTIC-2026-2000", "os com espaço!")


class ManterAsDuasTest(unittest.TestCase):
    """Terceira opção "Manter as duas" (pedido do usuário de 04/12/2026): a OS da E e a sugerida ficam no chamado; a que
    finaliza sai sozinha. Finalizada = ``data_conclusao`` na Oracle ou ``Pedido entregue`` com data completa no Simpress."""

    CHAMADO = "UTIC-2026-0094"

    def vinculo(self, os_, numero="0094"):
        return {"fonte": "oracle", "serie": "SER1", "os": os_, "ano": 2026, "numero": numero, "chamado": f"UTIC-2026-{numero}", "origem": "manual"}

    def concluida(self, os_, assunto=""):
        return {**oracle(os_, assunto), "data_conclusao": "2026-12-01T10:00:00"}

    def ativas(self, abertos, chamados, juntas, vinculos=()):
        return juntas_ativas(abertos, None if chamados is None else {"chamados": chamados}, list(vinculos), juntas)

    def test_a_as_duas_abertas_sem_troca_e_a_sugestao_some_e_a_junta_fica_no_cartao(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200")])]
        abertos, juntas = [aberto(E="100")], {self.CHAMADO: ["200"]}
        sugestoes = os_novas(abertos, {"chamados": chamados}, [], {}, [], None, None, juntas=juntas)
        self.assertEqual(sugestoes, {})
        self.assertEqual(trocas_e(sugestoes, abertos, [], {"chamados": chamados}, juntas), {})
        self.assertEqual(self.ativas(abertos, chamados, juntas), {self.CHAMADO: ["200"]})

    def test_b_os_da_e_finalizada_na_oracle_troca_para_a_junta_aberta(self):
        chamados = [linha("SER1", oracle_=[self.concluida("100"), oracle("200")])]
        abertos, juntas = [aberto(E="100")], {self.CHAMADO: ["200"]}
        sugestoes = os_novas(abertos, {"chamados": chamados}, [], {}, [], juntas=juntas)
        self.assertEqual(trocas_e(sugestoes, abertos, [], {"chamados": chamados}, juntas), {self.CHAMADO: "200"})
        self.assertEqual(trocas_e(sugestoes, abertos, []), {})  # sem relatório e juntas (chamador antigo): nada muda
        depois = [aberto(E="200")]  # depois da gravação a junta é a E: sai do cartão e nada mais troca
        self.assertEqual(self.ativas(depois, chamados, juntas), {})
        self.assertEqual(trocas_e({}, depois, [], {"chamados": chamados}, juntas), {})

    def test_b_com_varias_juntas_abertas_a_de_maior_numero_vence(self):
        chamados = [linha("SER1", oracle_=[self.concluida("100"), oracle("300"), oracle("250"), self.concluida("400")])]
        juntas = {self.CHAMADO: ["250", "300", "400"]}
        self.assertEqual(trocas_e({}, [aberto(E="100")], [], {"chamados": chamados}, juntas), {self.CHAMADO: "300"})

    def test_c_junta_finalizada_sai_do_cartao_e_a_e_fica(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), self.concluida("200")])]
        abertos, juntas = [aberto(E="100")], {self.CHAMADO: ["200"]}
        self.assertEqual(self.ativas(abertos, chamados, juntas), {})
        self.assertEqual(trocas_e({}, abertos, [], {"chamados": chamados}, juntas), {})
        self.assertEqual(os_novas(abertos, {"chamados": chamados}, [], {}, [], juntas=juntas), {})  # nem volta como sugestão

    def test_d_e_fora_do_relatorio_nunca_finaliza_nem_sai_sozinha(self):
        chamados = [linha("SER1", oracle_=[oracle("7374211")])]  # a OS da E (7420633) não está no relatório
        abertos, juntas = [aberto(E="7420633")], {self.CHAMADO: ["7374211"]}
        self.assertFalse(os_finalizada(chamados, "7420633"))
        self.assertEqual(trocas_e({}, abertos, [], {"chamados": chamados}, juntas), {})
        self.assertEqual(self.ativas(abertos, chamados, juntas), {self.CHAMADO: ["7374211"]})
        self.assertEqual(os_novas(abertos, {"chamados": chamados}, [], {}, [], juntas=juntas), {})

    def test_e_junta_ausente_da_importacao_vale_como_aberta(self):
        chamados = [linha("SER1", oracle_=[self.concluida("100")])]  # a junta 200 sumiu do relatório
        abertos, juntas = [aberto(E="100")], {self.CHAMADO: ["200"]}
        self.assertFalse(os_finalizada(chamados, "200"))
        self.assertEqual(self.ativas(abertos, chamados, juntas), {self.CHAMADO: ["200"]})
        # leitura literal de "Ausência na planilha não confirma resolução.": a E finalizada dá lugar à junta mesmo fora do relatório
        self.assertEqual(trocas_e({}, abertos, [], {"chamados": chamados}, juntas), {self.CHAMADO: "200"})
        self.assertEqual(self.ativas(abertos, None, juntas), {self.CHAMADO: ["200"]})  # sem relatório nada finaliza
        self.assertEqual(trocas_e({}, abertos, [], None, juntas), {})  # nem a E

    def test_f_vinculo_manual_para_os_aberta_vence_e_para_os_finalizada_perde_para_a_junta(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("150"), self.concluida("160"), oracle("200")])]
        abertos, juntas, relatorio = [aberto(E="100")], {self.CHAMADO: ["200"]}, {"chamados": chamados}
        self.assertEqual(trocas_e({}, abertos, [self.vinculo("150")], relatorio, juntas), {self.CHAMADO: "150"})
        self.assertEqual(trocas_e({}, abertos, [self.vinculo("160")], relatorio, juntas), {self.CHAMADO: "200"})
        self.assertEqual(self.ativas(abertos, chamados, juntas, [self.vinculo("150")]), {self.CHAMADO: ["200"]})

    def test_f_troca_por_chave_forte_vence_a_junta(self):
        chamados = [linha("SER1", oracle_=[self.concluida("100"), oracle("200"), oracle("300", "UTIC-2026-0094")])]
        abertos, juntas, relatorio = [aberto(E="100")], {self.CHAMADO: ["200"]}, {"chamados": chamados}
        sugestoes = os_novas(abertos, relatorio, [], {}, [], juntas=juntas)
        self.assertEqual(sugestoes[self.CHAMADO]["tipo"], "troca")
        trocas = trocas_e(sugestoes, abertos, [], relatorio, juntas)
        self.assertEqual(trocas, {self.CHAMADO: "300"})
        self.assertEqual(limpar_e(abertos, {self.CHAMADO: ["100"]}, [], trocas), {})  # quem tem troca não é limpo

    def test_g_simpress_pedido_entregue_com_data_completa_conta_como_finalizada(self):
        def simpress(chave, data):
            return {"serie": "SER2", "oracle": [], "simpress": {"ordens_servico": ["S-100"], "etapa_atual": {"chave": chave, "rotulo": "x", "data": data}}}
        self.assertTrue(os_finalizada([simpress("entregue", " 03/12/2026 ")], "s-100"))
        self.assertFalse(os_finalizada([simpress("entregue", "12/2026")], "S-100"))
        self.assertFalse(os_finalizada([simpress("entregue", "")], "S-100"))
        self.assertFalse(os_finalizada([simpress("faturado", "03/12/2026")], "S-100"))
        self.assertFalse(os_finalizada([simpress("entregue", "03/12/2026")], "S-200"))
        self.assertFalse(os_finalizada([{"serie": "SER2", "simpress": {"ordens_servico": ["S-100"], "etapa_atual": None}}], "S-100"))
        self.assertFalse(os_finalizada([linha("SER1", oracle_=[{**oracle("100"), "data_conclusao": "  "}])], "100"))
        chamados = [linha("SER1", oracle_=[oracle("100")]), simpress("entregue", "03/12/2026")]
        juntas = {self.CHAMADO: ["S-100"]}
        self.assertEqual(self.ativas([aberto(E="100")], chamados, juntas), {})  # a junta entregue sai do cartão

    def test_h_junta_ativa_de_um_chamado_nao_e_sugerida_a_outro_chamado_aberto(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200", "UTIC-2026-0002")])]
        a, b = aberto("UTIC-2026-0001", E="100"), aberto("UTIC-2026-0002", E="50")
        juntas = {"UTIC-2026-0001": ["200"]}
        self.assertNotIn("UTIC-2026-0002", os_novas([a, b], {"chamados": chamados}, [], {}, [], juntas=juntas))
        self.assertEqual(os_novas([a, b], {"chamados": chamados}, [], {}, [])["UTIC-2026-0002"]["nova"]["os"], "200")
        finalizada = [linha("SER1", oracle_=[oracle("100"), {**oracle("200", "UTIC-2026-0002"), "data_conclusao": "2026-12-01"}])]
        self.assertEqual(os_novas([a, b], {"chamados": finalizada}, [], {}, [], juntas=juntas)["UTIC-2026-0002"]["nova"]["os"], "200")

    def test_i_terceira_os_mais_nova_ainda_e_sugerida(self):
        chamados = [linha("SER1", oracle_=[oracle("100"), oracle("200"), oracle("300")])]
        sugestoes = os_novas([aberto(E="100")], {"chamados": chamados}, [], {}, [], juntas={self.CHAMADO: ["200"]})
        self.assertEqual((sugestoes[self.CHAMADO]["tipo"], sugestoes[self.CHAMADO]["nova"]["os"]), ("sugestao", "300"))

    def test_junta_ativa_cala_o_sem_relacao_da_os_atual(self):
        chamados = [linha("SER1", oracle_=[oracle("7365311", "Corretiva Mobile", "", "2026-11-13T10:00:00"), oracle("7365300", "Outra", "", "2026-11-12T10:00:00")])]
        item = {**aberto("UTIC-2026-2000", E="7365311", titulo="Instalar programa"), "abertura": "09/12/2026 08:00"}
        self.assertEqual(calcular([item], chamados)["UTIC-2026-2000"]["tipo"], "sem_relacao")
        self.assertEqual(os_novas([item], {"chamados": chamados}, [], {}, [], juntas={"UTIC-2026-2000": ["7365300"]}), {})

    def test_juntas_ativas_normaliza_e_dedupe_e_ignora_chamado_fora_dos_abertos(self):
        chamados = [linha("SER1", oracle_=[oracle("100")])]
        juntas = {self.CHAMADO: ["a-1", "A-1", "100"], "UTIC-2026-0777": ["9"]}
        self.assertEqual(self.ativas([aberto(E="100")], chamados, juntas), {self.CHAMADO: ["A-1"]})

    # Revisão de 04/12/2026: a E nunca volta para OS finalizada, e a junta registrada nunca reativa o aviso sem relação.

    def test_cenario_a_vinculo_finalizado_junta_vira_e_e_finaliza_sem_voltar_ao_vinculo(self):
        juntas, vinculos = {self.CHAMADO: ["200"]}, [self.vinculo("160")]
        aberta = {"chamados": [linha("SER1", oracle_=[self.concluida("100"), self.concluida("160"), oracle("200")])]}
        self.assertEqual(trocas_e({}, [aberto(E="100")], vinculos, aberta, juntas), {self.CHAMADO: "200"})
        promovida = [aberto(E="200")]  # Dashboard reimportado com E = junta; o vínculo 160 continua
        self.assertEqual(trocas_e({}, promovida, vinculos, aberta, juntas), {})
        self.assertEqual(juntas_ativas(promovida, aberta, vinculos, juntas), {})  # os_juntas == [] com E gravada = junta
        fechada = {"chamados": [linha("SER1", oracle_=[self.concluida("100"), self.concluida("160"), self.concluida("200")])]}
        self.assertEqual(trocas_e({}, promovida, vinculos, fechada, juntas), {})  # nunca volta para a 160 finalizada

    def test_cenario_a_com_duas_juntas_a_e_junta_aberta_nao_pula_para_a_outra(self):
        juntas, vinculos, promovida = {self.CHAMADO: ["200", "300"]}, [self.vinculo("160")], [aberto(E="200")]
        abertas = {"chamados": [linha("SER1", oracle_=[self.concluida("160"), oracle("200"), oracle("300")])]}
        self.assertEqual(trocas_e({}, promovida, vinculos, abertas, juntas), {})
        self.assertEqual(juntas_ativas(promovida, abertas, vinculos, juntas), {self.CHAMADO: ["300"]})
        fechou_200 = {"chamados": [linha("SER1", oracle_=[self.concluida("160"), self.concluida("200"), oracle("300")])]}
        self.assertEqual(trocas_e({}, promovida, vinculos, fechou_200, juntas), {self.CHAMADO: "300"})

    def test_cenario_b_manter_as_duas_e_depois_aceitar_terceira_os(self):
        juntas = {self.CHAMADO: ["200"]}
        def relatorio(*fechadas):
            return {"chamados": [linha("SER1", oracle_=[self.concluida(o) if o in fechadas else oracle(o) for o in ("100", "200", "300")])]}
        self.assertEqual(trocas_e({}, [aberto(E="100")], [self.vinculo("300")], relatorio(), juntas), {self.CHAMADO: "300"})
        self.assertEqual(trocas_e({}, [aberto(E="300")], [self.vinculo("300")], relatorio("300"), juntas), {self.CHAMADO: "200"})
        self.assertEqual(trocas_e({}, [aberto(E="200")], [self.vinculo("300")], relatorio("300"), juntas), {})
        self.assertEqual(trocas_e({}, [aberto(E="200")], [self.vinculo("300")], relatorio("300", "200"), juntas), {})

    def test_depois_da_promocao_a_os_atual_da_sugestao_e_a_junta_da_e_nao_o_vinculo_finalizado(self):
        chamados = [linha("SER1", oracle_=[self.concluida("160"), oracle("200"), oracle("300")])]
        sugestoes = os_novas([aberto(E="200")], {"chamados": chamados}, [self.vinculo("160")], {}, [], juntas={self.CHAMADO: ["200"]})
        sugestao = sugestoes[self.CHAMADO]
        self.assertEqual((sugestao["tipo"], sugestao["atual"]["os"], sugestao["nova"]["os"]), ("sugestao", "200", "300"))
        aberto_160 = [linha("SER1", oracle_=[oracle("160"), oracle("200"), oracle("300")])]  # vínculo aberto: continua valendo
        self.assertEqual(os_novas([aberto(E="200")], {"chamados": aberto_160}, [self.vinculo("160")], {}, [], juntas={self.CHAMADO: ["200"]})[self.CHAMADO]["atual"]["os"], "160")

    def test_junta_vira_e_com_vinculo_finalizado_continua_dona_para_outro_chamado(self):
        chamados = [linha("SER1", oracle_=[self.concluida("160"), oracle("200", "UTIC-2026-0002")])]
        a, b = aberto("UTIC-2026-0001", E="200"), aberto("UTIC-2026-0002", E="50")
        vinculos = [self.vinculo("160", "0001")]
        self.assertNotIn("UTIC-2026-0002", os_novas([a, b], {"chamados": chamados}, vinculos, {}, [], juntas={"UTIC-2026-0001": ["200"]}))

    def test_junta_finalizada_nao_reativa_o_sem_relacao(self):
        chamados = [linha("SER1", oracle_=[
            oracle("7365311", "Corretiva Mobile", "", "2026-11-13T10:00:00"),
            {**oracle("7365300", "Outra", "", "2026-11-12T10:00:00"), "data_conclusao": "2026-12-01"},
        ])]
        item = {**aberto("UTIC-2026-2000", E="7365311", titulo="Instalar programa"), "abertura": "09/12/2026 08:00"}
        self.assertEqual(os_novas([item], {"chamados": chamados}, [], {}, [], juntas={"UTIC-2026-2000": ["7365300"]}), {})

    def test_junta_promovida_a_e_nao_reativa_o_sem_relacao(self):
        chamados = [linha("SER1", oracle_=[
            {**oracle("7365300", "Outra", "", "2026-11-12T10:00:00"), "data_conclusao": "2026-12-01"},
            oracle("7365311", "Corretiva Mobile", "", "2026-11-13T10:00:00"),
        ])]
        item = {**aberto("UTIC-2026-2000", E="7365311", titulo="Instalar programa"), "abertura": "09/12/2026 08:00"}
        self.assertEqual(calcular([item], chamados)["UTIC-2026-2000"]["tipo"], "sem_relacao")
        self.assertEqual(os_novas([item], {"chamados": chamados}, [], {}, [], juntas={"UTIC-2026-2000": ["7365311"]}), {})

    def test_oracle_com_varias_solicitacoes_so_finaliza_com_todas_concluidas(self):
        uma_aberta = [linha("SER1", oracle_=[self.concluida("100"), oracle("100")])]
        self.assertFalse(os_finalizada(uma_aberta, "100"))
        self.assertFalse(os_finalizada([linha("SER1", oracle_=[self.concluida("100")]), linha("SER2", oracle_=[oracle("100")])], "100"))
        self.assertTrue(os_finalizada([linha("SER1", oracle_=[self.concluida("100"), self.concluida("100")])], "100"))
        self.assertEqual(trocas_e({}, [aberto(E="100")], [], {"chamados": uma_aberta + [linha("SER1", oracle_=[oracle("200")])]}, {self.CHAMADO: ["200"]}), {})

    def test_ordens_servico_que_nao_e_lista_vale_como_vazia(self):
        for ordens in (100, "S-100", None, {"S-100": 1}):
            chamados = [{"serie": "SER2", "oracle": [], "simpress": {"ordens_servico": ordens, "etapa_atual": {"chave": "entregue", "data": "03/12/2026"}}}]
            self.assertFalse(os_finalizada(chamados, "S-100"))
            self.assertEqual(trocas_e({}, [aberto(E="S-100")], [], {"chamados": chamados}, {self.CHAMADO: ["200"]}), {})

    def test_junta_que_e_e_de_outro_chamado_aberto_nao_e_promovida(self):
        chamados = [linha("SER1", oracle_=[self.concluida("100"), oracle("200")])]
        a, b = aberto(E="100"), aberto("UTIC-2026-0002", E="200")
        self.assertEqual(trocas_e({}, [a, b], [], {"chamados": chamados}, {self.CHAMADO: ["200"]}), {})
        vinculo_b = [self.vinculo("200", "0002")]
        self.assertEqual(trocas_e({}, [a, aberto("UTIC-2026-0002", E="50")], vinculo_b, {"chamados": chamados}, {self.CHAMADO: ["200"]}), {"UTIC-2026-0002": "200"})

    # Caminhos degradados (revisão de 04/12/2026): sem saber se o vínculo finalizou, a E não volta para ele às cegas.

    def test_registro_ilegivel_so_troca_pelo_vinculo_para_os_aberta_no_relatorio(self):
        relatorio = {"chamados": [linha("SER1", oracle_=[self.concluida("160"), oracle("200"), oracle("300", "UTIC-2026-0094")])]}
        promovida, vinculos = [aberto(E="200")], [self.vinculo("160")]  # E gravada = junta promovida; vínculo 160 finalizado
        sugestoes = {self.CHAMADO: {"tipo": "troca", "nova": {"os": "300"}}}
        self.assertEqual(trocas_e(sugestoes, promovida, vinculos, relatorio, None, registro_ilegivel=True), {})
        self.assertEqual(trocas_e({}, [aberto(E="100")], [self.vinculo("150")], relatorio, None, registro_ilegivel=True), {})  # 150 fora do relatório
        self.assertEqual(trocas_e({}, [aberto(E="100")], [self.vinculo("150")]), {self.CHAMADO: "150"})  # chamador antigo: igual
        # vínculo para OS aberta no relatório: troca mesmo sem conhecer as juntas; a troca por chave forte fica ignorada
        self.assertEqual(trocas_e({}, [aberto(E="100")], [self.vinculo("200")], relatorio, None, registro_ilegivel=True), {self.CHAMADO: "200"})
        self.assertEqual(trocas_e(sugestoes, [aberto(E="100")], [self.vinculo("200")], relatorio, None, registro_ilegivel=True), {self.CHAMADO: "200"})
        promocao = {"chamados": [linha("SER1", oracle_=[self.concluida("100"), oracle("200")])]}  # sem juntas conhecidas, nada é promovido
        self.assertEqual(trocas_e({}, [aberto(E="100")], [], promocao, {self.CHAMADO: ["200"]}, registro_ilegivel=True), {})
        for sem_relatorio in (None, {"chamados": []}, {"chamados": "x"}):
            self.assertEqual(trocas_e({}, [aberto(E="100")], [self.vinculo("200")], sem_relatorio, None, registro_ilegivel=True), {}, sem_relatorio)
        finalizada = {"chamados": [linha("SER1", oracle_=[self.concluida("160"), oracle("200")])]}  # E gravada que não é junta; vínculo 160 finalizado no relatório
        self.assertEqual(trocas_e({}, [aberto(E="100")], [self.vinculo("160")], finalizada, None, registro_ilegivel=True), {})

    def test_sem_relatorio_a_junta_na_e_nao_volta_para_o_vinculo(self):
        juntas, vinculos = {self.CHAMADO: ["200"]}, [self.vinculo("160")]
        for relatorio in (None, {"chamados": []}, {"chamados": "x"}):
            self.assertEqual(trocas_e({}, [aberto(E="200")], vinculos, relatorio, juntas), {}, relatorio)
            # E que não é junta do chamado: o vínculo manual continua valendo, como antes
            self.assertEqual(trocas_e({}, [aberto(E="100")], vinculos, relatorio, juntas), {self.CHAMADO: "160"}, relatorio)
            self.assertEqual(trocas_e({}, [aberto(E="200")], vinculos, relatorio, {}), {self.CHAMADO: "160"}, relatorio)  # sem juntas

    def test_vinculo_fora_do_relatorio_nao_tira_a_junta_da_e(self):
        # L (160) finalizou, a junta 200 virou a E; a importação nova não traz mais a 160: a E fica na 200, sem alternar
        juntas, vinculos, promovida = {self.CHAMADO: ["200", "250"]}, [self.vinculo("160")], [aberto(E="200")]
        relatorio = {"chamados": [linha("SER1", oracle_=[oracle("200"), oracle("250"), oracle("300")])]}
        self.assertEqual(trocas_e({}, promovida, vinculos, relatorio, juntas), {})
        sugestao = os_novas(promovida, relatorio, vinculos, {}, [], juntas=juntas)[self.CHAMADO]
        self.assertEqual((sugestao["tipo"], sugestao["atual"]["os"], sugestao["nova"]["os"]), ("sugestao", "200", "300"))
        self.assertEqual(juntas_ativas(promovida, relatorio, vinculos, juntas), {self.CHAMADO: ["250"]})
        # o vínculo para OS conhecidamente aberta no relatório continua tirando a junta da E
        aberto_160 = {"chamados": [linha("SER1", oracle_=[oracle("160"), oracle("200"), oracle("250")])]}
        self.assertEqual(trocas_e({}, promovida, vinculos, aberto_160, juntas), {self.CHAMADO: "160"})


class JuntasRegistroTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.pasta = Path(self._tmp.name)
        self.arquivo = self.pasta / "sebrae_os_recusadas.json"

    def test_juntar_grava_so_em_juntas_sem_recusar_sem_duplicar_e_preserva_as_outras_chaves(self):
        self.assertEqual(recusadas_store.juntas(self.pasta), {})
        recusadas_store.recusar(self.pasta, "UTIC-2026-1942", "8")
        self.assertEqual(recusadas_store.juntar(self.pasta, "utic-2026-1942", " 7374211 "), {"numero": "UTIC-2026-1942", "os": "7374211"})
        recusadas_store.juntar(self.pasta, "UTIC-2026-1942", "7374211")
        self.assertEqual(recusadas_store.juntas(self.pasta), {"UTIC-2026-1942": ["7374211"]})
        self.assertEqual(json.loads(self.arquivo.read_text(encoding="utf-8")), {
            "version": 1, "recusadas": {"UTIC-2026-1942": ["8"]}, "juntas": {"UTIC-2026-1942": ["7374211"]},
        })

    def test_entrada_invalida_da_422_e_nada_e_gravado(self):
        for numero, os_ in (("chamado-qualquer", "100"), ("UTIC-2026-1942", "os com espaço!"), ("UTIC-2026-1942", "")):
            with self.assertRaises(DomainValidationError) as erro:
                recusadas_store.juntar(self.pasta, numero, os_)
            self.assertEqual(erro.exception.status_code, 422)
        self.assertFalse(self.arquivo.exists())

    def test_registro_ilegivel_ou_ocupado_da_503_e_e_preservado(self):
        for conteudo in ("{ nao e json", json.dumps({"version": 1, "recusadas": {}, "juntas": {"UTIC-2026-1942": "7374211"}})):
            self.arquivo.write_text(conteudo, encoding="utf-8")
            with self.assertRaises(DomainBusyError) as erro:
                recusadas_store.juntas(self.pasta)
            self.assertEqual(erro.exception.status_code, 503)
            with self.assertRaises(DomainBusyError):
                recusadas_store.juntar(self.pasta, "UTIC-2026-1942", "7374211")
            self.assertEqual(self.arquivo.read_text(encoding="utf-8"), conteudo)
        self.arquivo.write_text(json.dumps({"version": 1, "recusadas": {}}), encoding="utf-8")
        with mock.patch.object(recusadas_store, "atomic_write_json", side_effect=PermissionError("travado")):
            with self.assertRaises(DomainBusyError) as erro:
                recusadas_store.juntar(self.pasta, "UTIC-2026-1942", "7374211")
            self.assertIn("ocupado", str(erro.exception.detail))

    def test_chave_fora_do_formato_no_json_editado_a_mao_fica_de_fora(self):
        self.arquivo.write_text(json.dumps({"version": 1, "recusadas": {}, "juntas": {"UTIC-2026-1942": ["1", " "], "x": ["2"]}}), encoding="utf-8")
        self.assertEqual(recusadas_store.juntas(self.pasta), {"UTIC-2026-1942": ["1"]})
