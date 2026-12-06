"""Regras de negócio de referência (AGENTS.md), com dados fictícios.

- MacBook: série do Endpoint sem ``S`` inicial só equivale à do cadastro com ``S`` se o resultado for único.
- Hostname de Curitiba (``PRNOTESJP``/``PRNOTERL``/``PRNOTEARC``) com hífen, espaço ou marcador ``(M)``.
"""

import unittest

from domains.coverage import cidade_do_cadastro
from domains.inventory_comparison import (
    compare_uploaded_workbooks,
    is_curitiba_hostname_exception,
    location_for_computer_name,
)
from domains.regras_negocio import (
    cadastro_e_macbook,
    e_serie_sebrae,
    hostname_backup_com_cidade,
    hostname_de_curitiba,
    hostname_de_servidor,
    sem_servidor,
    hostname_e_macbook,
    e_modelo_simpress,
    e_serie_padrao_simpress,
    serie_fora_pela_regra,
)
from domains.equipment_search import situacao_sebrae_do_cadastro
from domains.sebrae_cruzamento import registros_de_equipamentos


def source_table(records, sheet="Inventario"):
    return {"sheet": sheet, "headers": set(), "records": records}


def _cidade_cobertura(apelido):
    return cidade_do_cadastro({"apelido": apelido, "retirada_cidade": "Cidade Fictícia"})


def _cidade_cruzamento(apelido):
    registros = registros_de_equipamentos([
        {"nome_pessoa": "Pessoa Teste", "apelido": apelido, "retirada_cidade": "Cidade Fictícia", "serial": "X"},
    ])
    return registros[0]["cidade"]


class MacbookSerialCollisionTests(unittest.TestCase):
    def test_endpoint_serial_matching_two_details_rows_stays_ambiguous(self):
        endpoint = source_table([{"NOMEDOCOMPUTADOR": "PRMACEND01", "ROTULODESERVICONUMERODESERIE": "XYZ0001"}])
        details = source_table([
            {"NUMEROSERIE": "SXYZ0001", "APELIDO": "PRMACAAA01", "CIDADE": "Cidade Fictícia"},
            {"NUMEROSERIE": "XYZ0001", "APELIDO": "PRMACBBB01", "CIDADE": "Cidade Fictícia"},
        ])

        result = compare_uploaded_workbooks(endpoint, details, {})

        self.assertEqual(result["equipamentos_sincronizados"], 0)
        self.assertEqual(len(result["registros_ambiguos"]), 1)
        item = result["registros_ambiguos"][0]
        self.assertIn("XYZ0001", item["serie"])
        self.assertIn("SXYZ0001", item["serie"])
        self.assertEqual(item["fontes"]["EquipamentosDetalhes"], "ambíguo")
        self.assertEqual(item["fontes"]["no endpoint"], "presente")
        self.assertEqual([entry["chave"] for entry in result["correspondencias_ambiguas"]], ["XYZ0001"])
        self.assertEqual(result["ausentes_no_endpoint"], [])
        self.assertEqual(result["ausentes_em_detalhes"], [])


class CuritibaHostnameVariantsTests(unittest.TestCase):
    # `PRNOTE-SJP01` e `PRNOTE SJP01` são Curitiba; o marcador `(M)` no fim não muda isso.

    def test_comparison_treats_hyphen_space_and_manual_marker_as_curitiba(self):
        for hostname in ("PRNOTE-SJP01", "PRNOTE SJP01", "PRNOTESJP01 (M)"):
            with self.subTest(hostname=hostname):
                self.assertTrue(is_curitiba_hostname_exception(hostname))
                self.assertEqual(location_for_computer_name(hostname), "Curitiba")

    def test_coverage_and_crossing_treat_manual_marker_as_curitiba(self):
        self.assertEqual(_cidade_cobertura("PRNOTESJP01 (M)"), "Curitiba")
        self.assertEqual(_cidade_cruzamento("PRNOTESJP01 (M)"), "Curitiba")

    def test_coverage_and_crossing_treat_hyphen_and_space_as_curitiba(self):
        for hostname in ("PRNOTE-SJP01", "PRNOTE SJP01"):
            with self.subTest(hostname=hostname):
                self.assertEqual(_cidade_cobertura(hostname), "Curitiba")
                self.assertEqual(_cidade_cruzamento(hostname), "Curitiba")


class RegrasNegocioTests(unittest.TestCase):
    def test_hostname_de_curitiba(self):
        for hostname in ("PRNOTESJP01", "PRNOTE-RL02", "PRNOTEARC3", "prnote sjp01", "PRNOTESJP01 (M)"):
            with self.subTest(hostname=hostname):
                self.assertTrue(hostname_de_curitiba(hostname))
        for hostname in ("PRNOTECWB01", "PRMACSJP01", "PRNOTE", "", None):
            with self.subTest(hostname=hostname):
                self.assertFalse(hostname_de_curitiba(hostname))

    def test_hostname_de_servidor(self):
        for hostname in ("PRNOTETREINGPV1", "prnotetreinugp4", "PRNOTE-TREINA1"):
            with self.subTest(hostname=hostname):
                self.assertTrue(hostname_de_servidor(hostname))
        for hostname in ("PRNOTETI01", "PRNOTESJP1", "PRNOTETRE1", "", None):
            with self.subTest(hostname=hostname):
                self.assertFalse(hostname_de_servidor(hostname))

    def test_sem_servidor_hostname_decide_sozinho_e_apelido_so_sem_hostname(self):
        notebook_com_apelido_de_servidor = {"computador": "PRNOTEABC", "apelido": "PRNOTETREIN1"}
        servidor = {"computador": "PRNOTETREIN2", "apelido": "PRNOTEABC"}
        self.assertEqual(sem_servidor([notebook_com_apelido_de_servidor, servidor]), [notebook_com_apelido_de_servidor])
        so_apelidos_do_cadastro = {"apelido_invall": "PRNOTETREIN1", "apelido_equipamentos_detalhes": "PRNOTEABC"}
        self.assertEqual(sem_servidor([so_apelidos_do_cadastro]), [so_apelidos_do_cadastro])

    def test_hostname_prsrv_e_servidor_como_prnotetrein(self):
        for hostname in ("PRSRVVM01", "prsrv-vm02", "PRNOTETREIN01"):
            with self.subTest(hostname=hostname):
                self.assertTrue(hostname_de_servidor(hostname))
        self.assertFalse(hostname_de_servidor("PRNOTESRV1"))

    def test_serie_fora_do_mapa_so_sai_quando_a_linha_e_so_do_endpoint(self):
        mapa = {"OUTRA": False}
        itens = [{"serie": "BRJ0MON999", "computador": "-"}, {"serie": "BRJ6000G11", "computador": "-"}]
        self.assertEqual(sem_servidor(itens, mapa), itens)
        self.assertEqual(sem_servidor(itens, mapa, so_endpoint=True), [])
        self.assertEqual(sem_servidor([{"serie": "BRJ5512ABC"}], mapa, so_endpoint=True), [{"serie": "BRJ5512ABC"}])

    def test_modelo_simpress_g11_zbook_zb_e_macbook_pro_14(self):
        for modelo in ("HP 640 G11", "hp  640 g11", "ZBook Fury", "Zbook", "HP ZB PWR G11", 'MacBook Pro 14"'):
            with self.subTest(modelo=modelo):
                self.assertTrue(e_modelo_simpress(modelo))
        for modelo in ("HP 640 G10", "MacBook Air 13", "MacBook Pro 16", "PROBOOK 440 G110", "MACBOOK PRO 140", None, ""):
            with self.subTest(modelo=modelo):
                self.assertFalse(e_modelo_simpress(modelo))

    def test_serie_padrao_simpress_ignora_caixa_e_hifen(self):
        self.assertTrue(e_serie_padrao_simpress("brj-5512abc"))
        self.assertTrue(e_serie_padrao_simpress("BRJ5492X0"))
        self.assertFalse(e_serie_padrao_simpress("BRJ100X0XX"))

    def test_situacao_sebrae_do_cadastro(self):
        def item(serial, modelo, tipo="Notebook"):
            return {serial: {"serial": serial, "modelo": modelo, "tipo": tipo}}
        cache = {
            **item("CWT0XX0X01", "HP 640 G10"), **item("CWT0XX0X02", "HP 640 G11"),
            **item("BRJ5512X03", "HP 640 G10"), **item("SMAC0X0X04", "MacBook Air 13"),
            **item("SMAC0X0X05", "MacBook Pro 14", "MacBook"), **item("MON0X0X06", "Dell 24", "Monitor"),
            **item("FON0X0X07", "Jabra", "Headset"),
        }
        self.assertEqual(situacao_sebrae_do_cadastro(cache), {
            "CWT0XX0X01": True, "CWT0XX0X02": False, "BRJ5512X03": False, "SMAC0X0X04": True,
            "SMAC0X0X05": False, "MON0X0X06": False, "FON0X0X07": False,
            "MAC0X0X04": True, "MAC0X0X05": False,  # alias sem `S` só de MacBook (série única)
        })

    def test_serie_fora_pela_regra(self):
        cadastro = {"CWT0XX0X01": True, "SXYZ1": False, "SABC2": True}
        self.assertTrue(serie_fora_pela_regra("CWT0XX0X01", cadastro))
        self.assertFalse(serie_fora_pela_regra("CWT0XX0X99", cadastro))  # fora do mapa: fica
        self.assertTrue(serie_fora_pela_regra("CWT0XX0X99", cadastro, so_endpoint=True))  # só no Endpoint
        self.assertFalse(serie_fora_pela_regra("BRJ5512X99", cadastro, so_endpoint=True))
        self.assertFalse(serie_fora_pela_regra("BRJ5492X0", cadastro))
        self.assertFalse(serie_fora_pela_regra("ABC2", cadastro))  # sem alias no mapa, o `S` não vale (só MacBook, no mapa)
        self.assertFalse(serie_fora_pela_regra("CWT0XX0X99", {}))  # mapa vazio desliga a regra

    def test_sem_servidor_com_cadastro_tira_notebook_do_sebrae(self):
        cadastro = {"CWT0XX0X01": True, "BRJ5512X03": False}
        sebrae = {"serie": "CWT0XX0X01", "computador": "PRNOTEFAKE1"}
        simpress = {"serie": "BRJ5512X03", "computador": "PRNOTEFAKE2"}
        mista = {"serie": "CWT0XX0X01 / BRJ5512X03", "computador": "PRNOTEFAKE3"}
        sem_serie = {"computador": "PRNOTEFAKE4"}
        itens = [sebrae, simpress, mista, sem_serie]
        self.assertEqual(sem_servidor(itens, cadastro), [simpress, mista, sem_serie])
        self.assertEqual(sem_servidor(itens), itens)

    def test_hostname_backup_com_cidade(self):
        siglas = ("CWB", "PAB", "AB-X")
        for nome in ("PRNOTEBKPCWB01", "PRNOTEBKPCWB02", "PRNOTEBKCWB02", "prnotebkp-cwb-01", "PRNOTEBKP CWB",
                     "PRNOTEBKPAB01", "PRNOTEBKABX"):
            self.assertTrue(hostname_backup_com_cidade(nome, siglas), nome)
        for nome in ("PRNOTEBKPXYZ01", "PRNOTEBKP01", "PRNOTEBK", "PRNOTECWB01", "PRNOTEBKPCWBX01", "", None):
            self.assertFalse(hostname_backup_com_cidade(nome, siglas), nome)
        # CWB entrou em SERIE_LOCAL_MAP: o backup de Curitiba deixa de ser série sem mapeamento.
        self.assertEqual(location_for_computer_name("PRNOTEBKPCWB01"), "Curitiba")

    def test_hostname_e_macbook_olha_o_hostname_do_endpoint(self):
        for hostname in ("PRMACEND01", "PRMAC-END01", "prmac end01"):
            with self.subTest(hostname=hostname):
                self.assertTrue(hostname_e_macbook(hostname))
        for hostname in ("PRNOTEEND01", "MACBOOK01", "", None):
            with self.subTest(hostname=hostname):
                self.assertFalse(hostname_e_macbook(hostname))

    def test_cadastro_e_macbook_olha_os_campos_do_cadastro(self):
        self.assertTrue(cadastro_e_macbook("Notebook", "MacBook Air 13"))
        self.assertTrue(cadastro_e_macbook(None, "macbook pro"))
        self.assertFalse(cadastro_e_macbook("Notebook", "Modelo Fictício 14"))
        self.assertFalse(cadastro_e_macbook("Mac", "Book"))
        self.assertFalse(cadastro_e_macbook())
        # O hostname não é campo de cadastro: `PRMAC` sozinho não torna o equipamento MacBook.
        self.assertFalse(cadastro_e_macbook("PRMACEND01"))

    def test_e_serie_sebrae_ignora_caixa_hifen_e_espaco(self):
        for serie in ("BRT100XA01", "brt100xa01", "brt-100xa01", " BRT 200XB0R "):
            with self.subTest(serie=serie):
                self.assertTrue(e_serie_sebrae(serie))
        for serie in ("BRT100XA09", "", None):
            with self.subTest(serie=serie):
                self.assertFalse(e_serie_sebrae(serie))


if __name__ == "__main__":
    unittest.main()
