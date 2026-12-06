"""Regra Simpress na busca, sugestão, listagem, dossiê e pendências: some só da resposta; cache e cadastro seguem inteiros. Dados sintéticos."""

import io
import unittest
from contextlib import redirect_stdout
from types import SimpleNamespace
from unittest.mock import patch

with (
    patch("core.integrity.recover_pending_transactions", return_value=None),
    patch("openpyxl.load_workbook", side_effect=RuntimeError("operational data blocked")),
    redirect_stdout(io.StringIO()),
):
    import main
from domains import inventory_state, user_holds


def _item(serial, modelo, tipo="Notebook", usuario=""):
    return {"serial": serial, "modelo": modelo, "tipo": tipo, "categoria": "notebook" if tipo == "Notebook" else "monitor",
            "apelido": "", "usuarios_logados": usuario}


class RegraSimpressBuscaTests(unittest.TestCase):
    def setUp(self):
        self.cache = {
            "NBSEB00001": _item("NBSEB00001", "HP 640 G9", usuario="zeca.teste"),  # notebook sem G11: Sebrae
            "NBG11OK001": _item("NBG11OK001", "HP 640 G11", usuario="zeca.teste"),
            "BRJ5512X01": _item("BRJ5512X01", "HP 640 G9", usuario="zeca.teste"),  # série Simpress
            "MONITOR001": _item("MONITOR001", "Dell P2422", tipo="Monitor"),
        }
        patcher = patch.object(inventory_state, "equipamentos_cache", self.cache)
        patcher.start()
        self.addCleanup(patcher.stop)

    def _series(self, itens):
        return sorted(str(i.get("serial")) for i in itens)

    def test_busca_lista_e_sugestao_escondem_o_notebook_do_sebrae(self):
        self.assertEqual(self._series(main._buscar_equipamentos_por_termo("HP")), ["BRJ5512X01", "NBG11OK001"])
        self.assertEqual(main._buscar_equipamentos_por_termo("NBSEB00001"), [])
        self.assertEqual(self._series(main._buscar_equipamentos_por_termo("dell")), ["MONITOR001"])
        self.assertEqual(self._series(main._listar_equipamentos_simpress_indexados()), ["BRJ5512X01", "MONITOR001", "NBG11OK001"])
        self.assertEqual(main._equipment_series_for_term("NBSEB00001"), [])
        # O índice e o cache seguem completos (edição e exportação dependem deles).
        self.assertIn("NBSEB00001", inventory_state.equipamentos_cache)
        self.assertEqual(len(main._listar_equipamentos_indexados()), 4)

    def test_dossie_recusa_so_o_notebook_do_sebrae(self):
        self.assertIsNone(main._equipment_dossier_header("NBSEB00001"))
        self.assertEqual(main._equipment_dossier_header("NBG11OK001")["serie"], "NBG11OK001")
        self.assertEqual(main._equipment_dossier_header("BRJ5512X01")["serie"], "BRJ5512X01")
        self.assertEqual(main._equipment_dossier_header("MONITOR001")["serie"], "MONITOR001")

    def test_pendencias_escondem_a_serie_do_sebrae_e_resolver_segue_completo(self):
        holds = {
            k: {"id": f"id-{k}", "serial": k, "tipo": "x", "estado": "pendente", "usuario_atual": "", "usuario_endpoint": ""}
            for k in ("NBSEB00001", "NBG11OK001")
        }
        services = SimpleNamespace(serie_fora_da_simpress=main._serie_fora_da_simpress)
        with patch.object(user_holds, "read_holds", return_value=holds), patch.object(user_holds, "_users_file", return_value=None):
            self.assertEqual([h["serie"] for h in user_holds.list_holds(services)["pendencias"]], ["NBG11OK001"])
            semregra = SimpleNamespace(serie_fora_da_simpress=None)
            self.assertEqual(len(user_holds.list_holds(semregra)["pendencias"]), 2)


if __name__ == "__main__":
    unittest.main()
