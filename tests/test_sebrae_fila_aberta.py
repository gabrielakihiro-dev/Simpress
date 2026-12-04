"""Regra "chamado ainda aberto no SoftExpert" (decisão do usuário, 03/12/2026), só com dados sintéticos."""

import json
import tempfile
import unittest
from pathlib import Path

from core.errors import DomainBusyError, DomainConflictError
from domains import sebrae_fila_aberta as fila
from domains import sebrae_finalizacao as fin
from domains import sebrae_novos
from domains.sebrae_chamados import ChamadoSoftExpert

A, B, C = "UTIC-2026-0001", "UTIC-2026-0002", "UTIC-2026-0003"
LIDA_EM = "2026-12-03T09:15:00-03:00"


class FilaAbertaTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.novos = sebrae_novos.caminhos_padrao(self.dir).novos

    def gravar_fila(self, numeros, lida_em=LIDA_EM):
        sebrae_novos.salvar_novos(self.novos, [], [], 0, {}, fila_aberta=numeros, fila_lida_em=lida_em)

    def test_sem_leitura_registrada_nada_bloqueia(self):
        self.assertEqual(fila.ainda_abertos(self.dir, [A]), ("", []))
        sebrae_novos.salvar_novos(self.novos, [ChamadoSoftExpert(B)], [], 0, {})  # arquivo antigo, sem a fila
        self.assertIsNone(sebrae_novos.ler_fila_aberta(self.novos))
        self.assertEqual(fila.exigir_fora_da_fila(self.dir, [A], False), fila.Liberacao())

    def test_bloqueia_so_quem_esta_na_fila_e_ignora_linha_sem_utic(self):
        self.gravar_fila([A, B])
        self.assertEqual(fila.ainda_abertos(self.dir, [C, "linha:7", "", A, A]), (LIDA_EM, [A]))
        with self.assertRaises(DomainConflictError) as erro:
            fila.exigir_fora_da_fila(self.dir, [B, A, C], False)
        self.assertEqual(erro.exception.status_code, 409)
        self.assertEqual(erro.exception.detail, {
            "codigo": "chamado_aberto_softexpert",
            "msg": "Chamado ainda aberto no SoftExpert na última leitura (03/12/2026 09:15). Leia a fila de novo ou force a finalização no Dashboard.",
            "numeros": [A, B], "sem_dados": [], "fila_lida_em": LIDA_EM, "fila_lida_em_texto": "03/12/2026 09:15",
        })

    def test_sem_dados_lista_so_os_bloqueados_que_nao_iriam_a_fechar(self):
        self.gravar_fila([A, B])
        with self.assertRaises(DomainConflictError) as erro:
            fila.exigir_fora_da_fila(self.dir, [A, B], False, sem_dados=[B, C, "linha:3"])
        self.assertEqual(erro.exception.detail["sem_dados"], [B])

    def test_chave_linha_n_vira_os_utics_da_coluna_c_da_linha(self):
        abertos = [{"numero": "linha:7", "chamado": f"27371 / {A}"}, {"numero": "linha:9", "chamado": f"{B} e {C}"},
                   {"numero": "linha:11", "chamado": "Sem chamado"}]
        self.assertEqual(fila.resolver_chaves([C, "linha:7", "linha:9", "linha:11", "linha:99"], abertos), [C, A, B, C])

    def test_forcar_so_com_true_e_a_auditoria_nao_tem_dado_pessoal_nem_vai_a_tela(self):
        self.gravar_fila([A])
        for quase in (1, "true", None):
            with self.subTest(forcar=quase), self.assertRaises(DomainConflictError):
                fila.exigir_fora_da_fila(self.dir, [A], quase)
        liberacao = fila.exigir_fora_da_fila(self.dir, [A], True)
        self.assertEqual(liberacao, fila.Liberacao(LIDA_EM, (A,)))
        with self.assertLogs("domains.sebrae_fila_aberta", "INFO") as logs:
            fila.registrar_forcados(self.dir, liberacao)
        self.assertEqual(logs.output, [f"INFO:domains.sebrae_fila_aberta:{A}: finalização forçada no Dashboard (aberto na leitura da fila de {LIDA_EM})."])
        item = fin.ler_estado(self.dir)[A]
        self.assertEqual([set(f) for f in item["forcadas"]], [{"em", "fila_lida_em"}])
        self.assertNotIn("forcadas", fin.publico(item))
        self.assertFalse(fin.ja_finalizado(self.dir, A))
        self.assertEqual(fila.ainda_abertos(self.dir, [A]), (LIDA_EM, [A]))  # forçar não libera o próximo envio (04/12/2026)

    def test_falha_ao_registrar_o_forcado_vira_503(self):
        from core.errors import DomainBusyError
        from unittest.mock import patch
        self.gravar_fila([A])
        liberacao = fila.exigir_fora_da_fila(self.dir, [A], True)
        with patch.object(fin, "registrar_finalizacao_forcada", side_effect=OSError("disco")), self.assertRaises(DomainBusyError):
            fila.registrar_forcados(self.dir, liberacao)

    def test_auditoria_guarda_so_os_ultimos_eventos(self):
        for i in range(fin.MAX_FORCADAS + 3):
            fin.registrar_finalizacao_forcada(self.dir, A, f"leitura {i}")
        forcadas = fin.ler_estado(self.dir)[A]["forcadas"]
        self.assertEqual(len(forcadas), fin.MAX_FORCADAS)
        self.assertEqual(forcadas[-1]["fila_lida_em"], f"leitura {fin.MAX_FORCADAS + 2}")

    def test_finalizado_pela_rotina_fechar_libera(self):
        self.gravar_fila([A, B])
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_OK, "30/10/2026 14:05")
        fin.registrar_finalizacao(self.dir, B, fin.STATUS_OUTRO_TECNICO, "30/10/2026 14:05")
        self.assertEqual(fila.ainda_abertos(self.dir, [A, B]), (LIDA_EM, []))
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_ERRO)
        self.assertEqual(fila.ainda_abertos(self.dir, [A])[1], [A])  # erro do portal não libera

    def test_estado_da_finalizacao_ilegivel_responde_503(self):
        self.gravar_fila([A])
        (self.dir / "sebrae_finalizacao.json").write_text("{ quebrado", encoding="utf-8")
        with self.assertRaises(DomainBusyError):
            fila.exigir_fora_da_fila(self.dir, [A], False)

    def test_salvar_novos_sem_fila_preserva_a_anterior_e_lista_vazia_explicita_zera(self):
        self.gravar_fila([B, A])
        dados = json.loads(self.novos.read_text(encoding="utf-8"))
        self.assertEqual((dados["fila_aberta"], dados["fila_lida_em"]), ([A, B], LIDA_EM))
        sebrae_novos.salvar_novos(self.novos, [ChamadoSoftExpert(C)], [], 0, {})
        self.assertEqual(sebrae_novos.ler_fila_aberta(self.novos), (LIDA_EM, frozenset({A, B})))
        self.gravar_fila([], "2026-12-03T11:00:00-03:00")
        self.assertEqual(sebrae_novos.ler_fila_aberta(self.novos), ("2026-12-03T11:00:00-03:00", frozenset()))

    def test_data_da_leitura_fora_do_iso_volta_o_texto(self):
        self.assertEqual(fila.data_da_leitura("agora"), "agora")
        self.assertEqual(fila.data_da_leitura("2026-12-03T09:15:42"), "03/12/2026 09:15")


if __name__ == "__main__":
    unittest.main()
