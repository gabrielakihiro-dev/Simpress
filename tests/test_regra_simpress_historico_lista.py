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
            "sem_acesso_7_dias": 4, "ausentes_no_endpoint": 9,
        },
        "comparacao": {
            "apelidos_sem_atualizacao": [dict(item) for item in linhas],
            "divergencias_local": [dict(item) for item in linhas],
            "sem_acesso_7_dias": [dict(item) for item in linhas],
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
        self.assertEqual(listado["ausentes_no_endpoint"], 9)  # sem lista no evento: fica o gravado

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
