"""Ponto A: o resumo da listagem do Histórico usa a mesma regra Simpress/Sebrae da visão de detalhe (dados fictícios)."""

import unittest
from functools import partial
from types import SimpleNamespace
from unittest.mock import patch

from domains import history_comparisons
from domains.inventory_comparison import comparison_history_for_display

CADASTRO = {"NBSEBRAE01": True, "NBG11OK001": False, "BRJ5512X01": False, "MON0000001": False}


def _evento():
    linhas = [
        {"serie": "NBSEBRAE01", "computador": "PRNOTEAAA01"},
        {"serie": "NBG11OK001", "computador": "PRNOTEAAA02"},
        {"serie": "BRJ5512X01", "computador": "PRNOTEAAA03"},
        {"serie": "MON0000001", "computador": "PRMONAAA01"},
    ]
    return {
        "id": "ev1", "horario": "2026-12-05T10:00:00-03:00",
        "resumo": {
            "total_endpoint": 7, "apelidos_sem_atualizacao": 4, "divergencias_local": 4, "ausentes_em_detalhes": 2,
            "sem_acesso_7_dias": 4, "ausentes_no_endpoint": 2, "apelidos_atualizados": 4,
            "divergencias_apelidos_manuais": 4,
        },
        "comparacao": {
            "apelidos_sem_atualizacao": [{**item, "motivo": "Série duplicada"} for item in linhas],
            "divergencias_local": [dict(item) for item in linhas],
            "sem_acesso_7_dias": [dict(item) for item in linhas],
            "apelidos_atualizados": [dict(item) for item in linhas],
            "divergencias_apelidos_manuais": [{**item, "resolucao": "pendente"} for item in linhas],
            "ausentes_no_endpoint": [{"serie": "NBSEBRAE01", "computador": "PRNOTEAAA01"}, {"serie": "BRJ5512X01", "computador": "PRNOTEAAA03"}],
            "ausentes_em_detalhes": [
                {"serie": "ZZNOVO0001", "computador": "PRMACAAA09", "ausente_em": ["EquipamentosDetalhes"]},
                {"serie": "BRJ5512X02", "computador": "PRMACAAA10", "ausente_em": ["EquipamentosDetalhes"]},
            ],
        },
    }


class HistoricoListaTests(unittest.TestCase):
    def _servicos(self, cadastro=CADASTRO):
        return SimpleNamespace(
            cadastro_sebrae=lambda: cadastro,
            comparison_history_for_display=partial(comparison_history_for_display, cadastro_sebrae=cadastro),
        )

    def _listar(self, servicos, evento):
        with patch.object(history_comparisons.history_restore, "event_has_restorable_backup", return_value=False):
            return history_comparisons.history_listing(servicos, [evento], {})["eventos"][0]

    def test_contagem_da_lista_sai_so_das_listas_gravadas_e_bate_com_o_detalhe(self):
        servicos = self._servicos()
        listado = self._listar(servicos, _evento())["resumo"]
        detalhe = servicos.comparison_history_for_display(_evento())["resumo"]
        # Contas à mão: das 4 linhas, só NBSEBRAE01 sai; dos 2 ausentes só no Endpoint, só ZZNOVO0001 (fora do padrão) sai.
        self.assertEqual(listado["divergencias_local"], 3)
        self.assertEqual(listado["sem_acesso_7_dias"], 3)
        self.assertEqual(listado["apelidos_sem_atualizacao"], 3)
        self.assertEqual(listado["ausentes_em_detalhes"], 1)
        for campo in ("divergencias_local", "sem_acesso_7_dias", "ausentes_em_detalhes"):
            self.assertEqual(listado[campo], detalhe[campo], campo)
        self.assertEqual(listado["total_endpoint"], 7)
        self.assertEqual(listado["ausentes_no_endpoint"], 1)
        # Todo campo que o chip da lista mostra (historico-puro.ts) ou que o detalhe conta bate com o detalhe.
        # Por desenho a lista não repete o filtro de Backup/Administrador: os dados deste teste não têm nenhum. `apelidos_sem_atualizacao` só bate
        # aqui porque o motivo é "Série duplicada": o detalhe também descarta linhas por motivo e por cruzamento com
        # ausentes_no_endpoint e ambiguidades (`filter_update_review_items`), que a lista não refaz.
        for campo in ("apelidos_atualizados", "apelidos_sem_atualizacao", "divergencias_apelidos_manuais", "divergencias_local",
                      "sem_acesso_7_dias", "ausentes_em_detalhes", "ausentes_no_endpoint", "correspondencias_ambiguas"):
            self.assertEqual(listado.get(campo), detalhe.get(campo), campo)
        self.assertEqual(listado["apelidos_atualizados"], 3)
        self.assertEqual(listado["divergencias_apelidos_manuais"], 3)

    def test_apelido_manual_resolvido_nao_conta_na_lista_nem_no_detalhe(self):
        evento = _evento()
        evento["comparacao"]["divergencias_apelidos_manuais"][1]["resolucao"] = "resolvida"  # NBG11OK001
        servicos = self._servicos()
        listado = self._listar(servicos, evento)["resumo"]["divergencias_apelidos_manuais"]
        detalhe = servicos.comparison_history_for_display(evento)["resumo"]["divergencias_apelidos_manuais"]
        self.assertEqual((listado, detalhe), (2, 2))  # 4 linhas - Sebrae - resolvida

    def _ambiguo(self, ambiguas, registros, bruto):
        evento = {
            "id": "ev2", "horario": "2026-12-05T10:00:00-03:00", "resumo": {"correspondencias_ambiguas": bruto},
            "comparacao": {"tipo_operacao": "atualizacao", "correspondencias_ambiguas": ambiguas, "registros_ambiguos": registros},
        }
        servicos = self._servicos()
        return (
            self._listar(servicos, evento)["resumo"]["correspondencias_ambiguas"],
            servicos.comparison_history_for_display(evento)["resumo"]["correspondencias_ambiguas"],
        )

    def test_duplicidade_sebrae_sem_registro_conta_igual_na_lista_e_no_detalhe(self):
        duplicidade = {"tipo": "Número de série duplicado", "chave": "NBSEBRAE01", "mensagem": "dup", "fontes": [{"fonte": "EquipamentosDetalhes"}]}
        self.assertEqual(self._ambiguo([duplicidade], [], 1), (0, 0))  # antes: lista 1, detalhe 0
        self.assertEqual(self._ambiguo([{**duplicidade, "chave": "NBG11OK001"}], [], 1), (1, 1))

    def test_ambiguidade_simpress_nao_duplicidade_mais_registro_sebrae_conta_igual(self):
        outra = {"tipo": "Apelido ambíguo", "chave": "PRNOTEAAA02", "mensagem": "x"}
        registro = {"computador": "PRNOTEAAA01", "serie": "NBSEBRAE01", "fontes": {}, "motivo": "m"}
        self.assertEqual(self._ambiguo([outra], [registro], 2), (1, 1))  # antes: lista 0, detalhe 1

    def test_ambiguidade_retida_so_com_series_sebrae_some_e_a_mista_fica(self):
        def issue(*series):
            return {"tipo": "Série divergente para o mesmo hostname/Apelido", "chave": "PRNOTEAAA01", "mensagem": "x",
                    "fontes": [{"fonte": "Endpoint", "serie": s} for s in series]}
        self.assertEqual(self._ambiguo([issue("NBSEBRAE01", "NBSEBRAE01")], [], 1), (0, 0))  # todas Sebrae: some dos dois lados
        self.assertEqual(self._ambiguo([issue("NBSEBRAE01", "NBG11OK001")], [], 1), (1, 1))  # misto: continua
        self.assertEqual(self._ambiguo([issue("NBG11OK001", "BRJ5512X01")], [], 1), (1, 1))  # nenhuma Sebrae: continua
        # O detalhe mostra a mesma lista que o total conta.
        evento = {"id": "e4", "horario": "2026-12-05T10:00:00-03:00", "resumo": {"correspondencias_ambiguas": 2},
                  "comparacao": {"tipo_operacao": "atualizacao", "registros_ambiguos": [],
                                 "correspondencias_ambiguas": [issue("NBSEBRAE01"), issue("NBSEBRAE01", "NBG11OK001")]}}
        visao = self._servicos().comparison_history_for_display(evento)
        self.assertEqual(len(visao["comparacao"]["correspondencias_ambiguas"]), 1)

    def test_ambiguidade_ignora_base_principal_e_lado_sem_serie_fica_visivel(self):
        def issue(*fontes):
            return {"tipo": "Série divergente para o mesmo hostname/Apelido", "chave": "PRNOTEAAA01", "mensagem": "x", "fontes": list(fontes)}
        base = {"fonte": "Base principal", "serie": "NBG11OK001"}
        endpoint = {"fonte": "Endpoint", "serie": "NBSEBRAE01"}
        self.assertEqual(self._ambiguo([issue(base, endpoint)], [], 1), (0, 0))  # Base principal não conta, como no detalhe
        self.assertEqual(self._ambiguo([issue(endpoint, {"fonte": "EquipamentosDetalhes"})], [], 1), (1, 1))  # lado sem série: fica
        self.assertEqual(self._ambiguo([issue(endpoint, {"fonte": "EquipamentosDetalhes", "serie": ""})], [], 1), (1, 1))

    def test_ambiguidade_com_so_uma_das_listas_fica_bruta_na_lista_e_no_detalhe(self):
        servicos = self._servicos()
        for chave in ("correspondencias_ambiguas", "registros_ambiguos"):
            item = {"tipo": "Apelido ambíguo", "chave": "A"} if chave == "correspondencias_ambiguas" else {"computador": "X", "serie": "NBSEBRAE01", "fontes": {}}
            evento = {"id": "e5", "horario": "2026-12-05T10:00:00-03:00", "resumo": {"correspondencias_ambiguas": 5},
                      "comparacao": {"tipo_operacao": "atualizacao", chave: [item]}}
            self.assertEqual(self._listar(servicos, evento)["resumo"]["correspondencias_ambiguas"], 5, chave)
            self.assertEqual(servicos.comparison_history_for_display(evento)["resumo"]["correspondencias_ambiguas"], 5, chave)

    def test_ambiguidade_sem_as_duas_listas_fica_bruta(self):
        evento = {"id": "e3", "horario": "2026-12-05T10:00:00-03:00", "resumo": {"correspondencias_ambiguas": 5},
                  "comparacao": {"correspondencias_ambiguas": [{"tipo": "Apelido ambíguo", "chave": "A"}]}}
        self.assertEqual(self._listar(self._servicos(), evento)["resumo"]["correspondencias_ambiguas"], 5)

    def test_painel_refaz_o_resumo_so_do_evento_mais_recente(self):
        antigo = {**_evento(), "id": "ev0", "horario": "2026-12-01T10:00:00-03:00"}
        chamadas = []
        original = history_comparisons.history_listing_summary
        def contando(evento, cadastro=None):
            chamadas.append(evento["id"])
            return original(evento, cadastro)
        with patch.object(history_comparisons.history_restore, "event_has_restorable_backup", return_value=False), \
                patch.object(history_comparisons, "history_listing_summary", contando):
            lista = history_comparisons.history_listing(self._servicos(), [antigo, _evento()], {}, True)["eventos"]
            completa = history_comparisons.history_listing(self._servicos(), [antigo, _evento()], {})["eventos"]
        self.assertEqual(chamadas[:1], ["ev1"])  # painel: um só, o mais novo (mesmo vindo depois na lista gravada)
        self.assertEqual(len(chamadas), 3)  # 1 do painel + 2 da listagem completa
        self.assertEqual(lista[0]["resumo"], completa[0]["resumo"])
        self.assertEqual(lista[1]["resumo"], antigo["resumo"])  # os demais ficam brutos: o painel não os lê

    def test_listagem_nao_chama_a_visao_de_detalhe(self):
        servicos = self._servicos()
        servicos.comparison_history_for_display = lambda *a, **k: self.fail("a listagem não deve transformar linhas")
        self.assertEqual(self._listar(servicos, _evento())["resumo"]["divergencias_local"], 3)

    def test_evento_so_com_resumo_gravado_fica_bruto(self):
        evento = {"id": "ev0", "horario": "2026-12-05T09:00:00-03:00", "resumo": {"total_endpoint": 5, "divergencias_local": 9}}
        self.assertEqual(self._listar(self._servicos(), evento)["resumo"], evento["resumo"])

    def test_sem_mapa_a_contagem_fica_bruta(self):
        self.assertEqual(self._listar(self._servicos({}), _evento())["resumo"]["divergencias_local"], 4)


if __name__ == "__main__":
    unittest.main()
