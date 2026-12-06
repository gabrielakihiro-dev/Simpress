"""Predicado único e alias `S` do MacBook: Cobertura e busca respondem igual (dados sintéticos)."""

import io
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

with (
    patch("core.integrity.recover_pending_transactions", return_value=None),
    patch("openpyxl.load_workbook", side_effect=RuntimeError("operational data blocked")),
    redirect_stdout(io.StringIO()),
):
    import main
from domains import coverage
from domains.equipment_search import situacao_sebrae_do_cadastro


def _item(serial, modelo, tipo):
    return {"serial": serial, "modelo": modelo, "tipo": tipo}


class MacbookAliasTests(unittest.TestCase):
    def test_macbook_sem_s_tem_a_mesma_resposta_na_cobertura_e_na_busca(self):
        mapa = situacao_sebrae_do_cadastro({"SABC123": _item("SABC123", "MacBook Air M1", "Notebook")})
        self.assertTrue(mapa["SABC123"])
        self.assertTrue(mapa["ABC123"])
        self.assertTrue(coverage.eh_sebrae("ABC123", mapa))
        self.assertTrue(main._serie_fora_da_simpress("ABC123", mapa))

    def test_serie_nao_mac_com_s_no_cadastro_nao_e_afetada(self):
        mapa = situacao_sebrae_do_cadastro({"SX123": _item("SX123", "HP 640 G9", "Notebook")})
        self.assertNotIn("X123", mapa)
        self.assertFalse(coverage.eh_sebrae("X123", mapa))
        self.assertFalse(main._serie_fora_da_simpress("X123", mapa))

    def test_alias_que_ja_e_outra_serie_do_cadastro_nao_e_sobrescrito(self):
        mapa = situacao_sebrae_do_cadastro({
            "SABC123": _item("SABC123", "MacBook Air M1", "Notebook"),
            "ABC123": _item("ABC123", "HP 640 G11", "Notebook"),
        })
        self.assertFalse(mapa["ABC123"])


if __name__ == "__main__":
    unittest.main()
