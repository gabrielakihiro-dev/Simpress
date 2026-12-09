"""Observação do andamento igual entre chamado (F5) e OS vinculadas (F6), decisões de 08/12/2026 (dados sintéticos)."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

from core.errors import DomainBusyError, DomainError
from domains import observacoes_vinculadas as ov
from domains import os_marcas_finalizacao, os_observacoes as os_obs
from domains import sebrae_novos, sebrae_observacoes as obs, sebrae_os_recusadas, sebrae_vinculos
from routers.operations import create_operations_router
from routers.sebrae_dashboard import SebraeDashboardServices, create_sebrae_dashboard_router
from tests.test_sebrae_dashboard_gravacao import _antes_da_coluna_p, montar, texto

ROTA_OS = "/api/operacoes/chamados/observacoes"


def vinculo(serie, ordem, ano, numero, fonte="simpress"):
    return {"fonte": fonte, "serie": serie, "os": ordem, "ano": ano, "numero": numero}


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.arquivo_os = self.dir / "os_observacoes.json"
        self.arquivo_vinculos = self.dir / "os_chamados_vinculos.json"
        self.caminhos = sebrae_novos.caminhos_padrao(self.dir)
        self.do_dashboard = None  # fonte de vínculo do Dashboard (função), trocada nos testes de falha
        self.ligar(vinculo("SN-A", "100", 2026, "1"), vinculo("SN-B", "200", 2026, "1"))
        app = FastAPI()

        @app.exception_handler(DomainError)
        async def erro(_request, error):
            return JSONResponse({"detail": error.detail}, status_code=error.status_code)

        app.include_router(create_operations_router(
            load_comparison_history=lambda: [], comparison_history_for_display=lambda event: event,
            ticket_report_path=lambda: self.dir / "tickets.json", transaction_root=lambda: self.dir,
            ticket_os_links_file=lambda: self.arquivo_vinculos, ticket_os_notes_file=lambda: self.arquivo_os,
            sebrae_notes_dir=lambda: self.dir,
            dashboard_vinculos=lambda _relatorio: self.do_dashboard() if self.do_dashboard else [],
        ))
        app.include_router(create_sebrae_dashboard_router(SebraeDashboardServices(
            caminhos=lambda: self.caminhos, max_upload_bytes=lambda: 10 * 1024 * 1024, registros=lambda: [],
            relatorio_chamados=lambda: None, observacoes_os=lambda: self.arquivo_os, vinculos_efetivos=self.efetivos,
        )))
        self.cliente = TestClient(app)

    def ligar(self, *vinculos):
        dados = {sebrae_vinculos.ticket_os_link_key(v["fonte"], v["serie"], v["os"]): v for v in vinculos}
        self.arquivo_vinculos.write_text(json.dumps({"version": 1, "vinculos": dados}), encoding="utf-8")

    def efetivos(self):
        return sebrae_vinculos.vinculos_efetivos(sebrae_vinculos.read_ticket_os_links(self.arquivo_vinculos)["vinculos"], None, self.do_dashboard)

    def bruto(self):
        """Conteúdo cru dos dois arquivos (bytes ou None), para provar que nada foi gravado."""
        return tuple(c.read_bytes() if c.exists() else None for c in (obs.caminho_observacoes(self.dir), self.arquivo_os))

    def gravados(self):
        """Texto gravado em disco: ({chamado: observacao}, {chave_os: observacao})."""
        lidos = [json.loads(c.read_text(encoding="utf-8")) if c.exists() else {} for c in (obs.caminho_observacoes(self.dir), self.arquivo_os)]
        return tuple({k: i["observacao"] for k, i in dados.items()} for dados in lidos)

    def pelo_chamado(self, numero, texto_):
        return self.cliente.put(f"/api/sebrae/chamados/{numero}/observacao", json={"observacao": texto_})

    def pela_os(self, serie, ordem, texto_):
        return self.cliente.put(ROTA_OS, json={"serie": serie, "os": ordem, "observacao": texto_})

    def no_f5(self):
        return {n: item["observacao"] for n, item in self.cliente.get("/api/sebrae/observacoes").json()["observacoes"].items()}

    def no_f6(self):
        return {os_obs.chave_os(i["serie"], i["os"]): i["observacao"] for i in self.cliente.get(ROTA_OS).json()["observacoes"]}

    def gravar_os(self, serie, ordem, texto_, quando):
        dados = json.loads(self.arquivo_os.read_text(encoding="utf-8")) if self.arquivo_os.exists() else {}
        dados[os_obs.chave_os(serie, ordem)] = {"serie": serie, "os": ordem, "observacao": texto_, "atualizado_em": quando}
        self.arquivo_os.write_text(json.dumps(dados), encoding="utf-8")


A, B = os_obs.chave_os("SN-A", "100"), os_obs.chave_os("SN-B", "200")


class SincronizacaoTest(Base):
    def test_salvar_no_f5_grava_igual_em_cada_os_do_grupo(self):
        resposta = self.pelo_chamado("UTIC-2026-1", "Aguardando peça")
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.json()["observacao"], "Aguardando peça")
        self.assertEqual(self.no_f6(), {A: "Aguardando peça", B: "Aguardando peça"})
        gravado = json.loads(self.arquivo_os.read_text(encoding="utf-8"))
        self.assertEqual({k: v["observacao"] for k, v in gravado.items()}, {A: "Aguardando peça", B: "Aguardando peça"})

    def test_salvar_no_f6_grava_o_chamado_e_as_outras_os(self):
        resposta = self.pela_os("SN-A", "100", "Técnico agendado")
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.json()["observacao"], "Técnico agendado")
        self.assertEqual(obs.ler_observacoes(self.dir)["UTIC-2026-1"]["observacao"], "Técnico agendado")
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Técnico agendado"})
        self.assertEqual(self.no_f6(), {A: "Técnico agendado", B: "Técnico agendado"})

    def test_texto_limpo_uma_vez_vai_igual_aos_dois_lados(self):
        self.pela_os("SN-A", "100", "=CPF 123.456.789-09")
        no_f5 = self.no_f5()["UTIC-2026-1"]
        self.assertNotIn("123.456.789-09", no_f5)
        self.assertTrue(no_f5.startswith("'="))
        self.assertEqual(self.no_f6(), {A: no_f5, B: no_f5})

    def test_limpar_apaga_todos_os_lados_e_mantem_o_destaque(self):
        self.cliente.put("/api/sebrae/chamados/UTIC-2026-1/destaque", json={"destaque": True})
        self.pelo_chamado("UTIC-2026-1", "Texto")
        self.assertEqual(self.pela_os("SN-B", "200", "  ").status_code, 200)
        entrada = obs.ler_observacoes(self.dir)["UTIC-2026-1"]
        self.assertEqual((entrada["observacao"], entrada["destaque"]), ("", True))
        self.assertEqual(json.loads(self.arquivo_os.read_text(encoding="utf-8")), {})
        self.assertEqual(self.no_f6(), {})
        self.pelo_chamado("UTIC-2026-1", "De novo")
        self.pelo_chamado("UTIC-2026-1", "")
        self.assertTrue(obs.ler_observacoes(self.dir)["UTIC-2026-1"]["destaque"])
        self.assertEqual(self.no_f6(), {})

    def test_conflito_antigo_mostra_o_texto_do_chamado_nos_dois_lados(self):
        obs.salvar_observacao(self.dir, "UTIC-2026-1", "Do chamado")
        self.gravar_os("SN-A", "100", "Da OS, mais nova", "2099-01-01T00:00:00-03:00")
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Do chamado"})
        self.assertEqual(self.no_f6(), {A: "Do chamado", B: "Do chamado"})

    def test_chamado_vazio_mostra_a_os_mais_nova_nos_dois_lados(self):
        self.gravar_os("SN-A", "100", "Antiga", "2026-12-01T10:00:00-03:00")
        self.gravar_os("SN-B", "200", "Nova", "2026-12-02T10:00:00")  # sem fuso vale como horário de Brasília
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Nova"})
        self.assertEqual(self.no_f6(), {A: "Nova", B: "Nova"})

    def test_os_ambigua_nao_sincroniza_e_as_outras_sim(self):
        self.ligar(vinculo("SN-A", "100", 2026, "1"), vinculo("SN-B", "200", 2026, "1"), vinculo("SN-B", "200", 2026, "2", fonte="oracle"))
        self.gravar_os("SN-B", "200", "Só da ambígua", "2026-12-01T10:00:00-03:00")
        self.pelo_chamado("UTIC-2026-1", "Do chamado 1")
        self.assertEqual(self.no_f6(), {A: "Do chamado 1", B: "Só da ambígua"})
        self.pela_os("SN-B", "200", "Mudou a ambígua")
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Do chamado 1"})

    def test_linha_n_nunca_sincroniza(self):
        self.ligar(vinculo("SN-A", "100", 2026, "3"))
        self.assertEqual(self.pelo_chamado("linha:3", "Chamado antigo").status_code, 200)
        self.assertFalse(self.arquivo_os.exists())
        self.assertEqual(self.no_f6(), {})

    def test_vinculo_removido_deixa_cada_lado_com_o_seu_texto(self):
        self.pelo_chamado("UTIC-2026-1", "Junto")
        self.ligar()
        self.pelo_chamado("UTIC-2026-1", "Só do chamado")
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Só do chamado"})
        self.assertEqual(self.no_f6(), {A: "Junto", B: "Junto"})

    def test_grafia_com_zeros_e_o_mesmo_chamado(self):
        self.ligar(vinculo("SN-A", "100", 2026, "94"))
        obs.salvar_observacao(self.dir, "UTIC-2026-0094", "Com zeros")
        self.assertEqual(self.no_f6(), {A: "Com zeros"})
        self.pela_os("SN-A", "100", "Pela OS")
        self.assertEqual(self.no_f5(), {"UTIC-2026-0094": "Pela OS"})

    def test_os_sem_chamado_gravado_cria_a_entrada_do_chamado_e_o_f5_a_ve(self):
        self.pela_os("SN-B", "200", "Sem entrada antes")
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Sem entrada antes"})
        self.assertEqual(ov.texto_de({"UTIC-2026-1": {"observacao": "x"}}, "UTIC-2026-0001"), "x")

    def test_get_nunca_grava(self):
        self.gravar_os("SN-A", "100", "Só na OS", "2026-12-01T10:00:00-03:00")
        antes = self.arquivo_os.read_bytes()
        self.no_f5()
        self.no_f6()
        self.assertEqual(self.arquivo_os.read_bytes(), antes)
        self.assertFalse(obs.caminho_observacoes(self.dir).exists())


class FalhasTest(Base):
    def test_arquivo_das_os_ilegivel_nao_derruba_o_f5_e_bloqueia_a_gravacao_sem_gravar_nada(self):
        obs.salvar_observacao(self.dir, "UTIC-2026-1", "Antes")
        antes = obs.caminho_observacoes(self.dir).read_bytes()
        self.arquivo_os.write_text("[1]", encoding="utf-8")
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Antes"})
        resposta = self.pelo_chamado("UTIC-2026-1", "Depois")
        self.assertEqual(resposta.status_code, 503)
        self.assertEqual(obs.caminho_observacoes(self.dir).read_bytes(), antes)
        self.assertEqual(self.arquivo_os.read_text(encoding="utf-8"), "[1]")

    def test_vinculos_ilegiveis_degradam_a_leitura_e_bloqueiam_a_gravacao(self):
        self.gravar_os("SN-A", "100", "Da OS", "2026-12-01T10:00:00-03:00")
        self.arquivo_vinculos.write_text("{", encoding="utf-8")
        with self.assertLogs("domains.observacoes_vinculadas", "WARNING") as logs:
            self.assertEqual(self.no_f6(), {A: "Da OS"})
        self.assertNotIn("Da OS", "\n".join(logs.output))
        self.assertEqual(self.pela_os("SN-A", "100", "Nova").status_code, 503)
        self.assertEqual(self.no_f6(), {A: "Da OS"})
        self.assertFalse(obs.caminho_observacoes(self.dir).exists())


class TelaF5Test(Base):
    def test_cartao_do_f5_mostra_o_texto_da_os_vinculada(self):
        base = _antes_da_coluna_p(montar(("UTIC-2026-0001", "UTIC-2026-0002"), status=("EM ABERTO", "FINALIZADO")), 2, texto("E2", "100"))
        resposta = self.cliente.post("/api/sebrae/dashboard", files={"file": ("Dashboard.xlsx", base, "application/octet-stream")})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.pela_os("SN-A", "100", "Visto na OS")
        aberto = self.cliente.get("/api/sebrae/novos").json()["importado"]["abertos"][0]
        self.assertEqual((aberto["numero"], aberto["observacao"]), ("UTIC-2026-0001", "Visto na OS"))


class EstritoNaGravacaoTest(Base):
    """Vínculo que só vem do Dashboard: se a fonte falha, o PUT responde 503 e nada é gravado; a leitura degrada."""

    def setUp(self):
        super().setUp()
        self.ligar()
        link = {**vinculo("SN-A", "100", 2026, "1"), "chamado": "UTIC-2026-1", "origem": "dashboard"}
        self.do_dashboard = lambda: [link]
        self.assertEqual(self.pelo_chamado("UTIC-2026-1", "Antigo").status_code, 200)

        def falha():
            raise RuntimeError("Dashboard ocupado")
        self.do_dashboard = falha

    def test_put_no_f5_e_no_f6_com_dashboard_falhando_responde_503_sem_gravar(self):
        antes = self.bruto()
        for resposta in (self.pela_os("SN-A", "100", "Novo pela OS"), self.pelo_chamado("UTIC-2026-1", ""), self.pelo_chamado("UTIC-2026-1", "Outro")):
            self.assertEqual(resposta.status_code, 503, resposta.text)
            self.assertEqual(self.bruto(), antes)
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Antigo"})  # leitura degrada para o que cada lado tem
        self.assertEqual(self.no_f6(), {A: "Antigo"})

    def test_fora_do_modo_estrito_a_falha_so_degrada(self):
        with self.assertLogs("domains.sebrae_vinculos", "WARNING") as logs:
            self.assertEqual(self.efetivos(), [])
        self.assertIn("RuntimeError", "\n".join(logs.output))


class ValidacaoUnicaTest(Base):
    """O texto original vai a cada gravação (validada uma vez em cada lado, com o mesmo resultado); nunca o já limpo."""

    PERTO_DO_LIMITE = ("=" + "x" * 3999, "senha: abc " + "y" * (4000 - len("senha: abc ")))

    def test_texto_no_limite_sem_grupo_no_f5_e_no_f6(self):
        for texto_ in self.PERTO_DO_LIMITE:
            self.assertEqual(self.pelo_chamado("UTIC-2026-2", texto_).status_code, 200)
            self.assertEqual(self.pela_os("SN-Z", "1", texto_).status_code, 200)
            chamados, das_os = self.gravados()
            self.assertEqual(chamados["UTIC-2026-2"], obs.validar_observacao(texto_))
            self.assertEqual(das_os[os_obs.chave_os("SN-Z", "1")], obs.validar_observacao(texto_))

    def test_texto_no_limite_com_grupo_grava_igual_byte_a_byte(self):
        for texto_ in self.PERTO_DO_LIMITE:
            for resposta in (self.pelo_chamado("UTIC-2026-1", texto_), self.pela_os("SN-B", "200", texto_)):
                self.assertEqual(resposta.status_code, 200, resposta.text)
                chamados, das_os = self.gravados()
                esperado = obs.validar_observacao(texto_)
                self.assertNotIn("abc", esperado)
                # Máscara aplicada uma vez só (nunca cru nem mascarado de novo): o valor esperado, não só igualdade entre lados.
                self.assertEqual(esperado.count("[DADO SENSÍVEL OMITIDO]"), 1 if texto_.startswith("senha") else 0)
                self.assertEqual(esperado.startswith("'="), texto_.startswith("="))
                self.assertEqual({v.encode("utf-8") for v in (chamados["UTIC-2026-1"], das_os[A], das_os[B])}, {esperado.encode("utf-8")})


class OrigemDoTextoTest(Base):
    """A OS guarda o chamado que originou o texto: religada a outro chamado vazio, ela não empresta o texto antigo."""

    def test_os_religada_a_chamado_vazio_nao_mostra_o_texto_do_anterior(self):
        self.pelo_chamado("UTIC-2026-1", "Texto do chamado 1")
        gravado = json.loads(self.arquivo_os.read_text(encoding="utf-8"))
        self.assertEqual({gravado[A]["chamado"], gravado[B]["chamado"]}, {"UTIC-2026-1"})
        self.ligar(vinculo("SN-A", "100", 2026, "2"), vinculo("SN-B", "200", 2026, "1"))
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Texto do chamado 1"})
        self.assertEqual(self.no_f6(), {B: "Texto do chamado 1"})  # A está no grupo do 2 (vazio): vazia nos dois lados
        self.assertNotIn('"chamado"', self.cliente.get(ROTA_OS).text)
        self.pela_os("SN-A", "100", "Agora do 2")
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Texto do chamado 1", "UTIC-2026-2": "Agora do 2"})

    def test_resposta_do_put_da_os_nao_expoe_o_campo_chamado(self):
        resposta = self.pela_os("SN-A", "100", "Pela OS")
        self.assertEqual(set(resposta.json()), {"serie", "os", "observacao", "atualizado_em"})
        self.assertEqual(json.loads(self.arquivo_os.read_text(encoding="utf-8"))[A]["chamado"], "UTIC-2026-1")

    def test_os_gravada_fora_do_grupo_nao_guarda_chamado_e_serve_de_texto_se_ligada_depois(self):
        self.ligar()
        self.pela_os("SN-A", "100", "Nota solta")
        self.assertNotIn("chamado", json.loads(self.arquivo_os.read_text(encoding="utf-8"))[A])
        self.ligar(vinculo("SN-A", "100", 2026, "5"))
        self.assertEqual(self.no_f5(), {"UTIC-2026-5": "Nota solta"})

    def test_gravar_outra_os_sem_grupo_preserva_o_chamado_das_demais(self):
        self.pelo_chamado("UTIC-2026-1", "Do grupo")
        self.pela_os("SN-Z", "1", "Solta")
        gravado = json.loads(self.arquivo_os.read_text(encoding="utf-8"))
        self.assertEqual({gravado[A]["chamado"], gravado[B]["chamado"]}, {"UTIC-2026-1"})


class TravaConjuntaTest(Base):
    def test_gravacao_do_grupo_trava_os_dois_arquivos_juntos(self):
        travas = []
        original = ov.lock_paths

        def espiao(caminhos, *args, **kwargs):
            travas.append(sorted(Path(c).name for c in caminhos))
            return original(caminhos, *args, **kwargs)

        with patch.object(ov, "lock_paths", espiao):
            self.pelo_chamado("UTIC-2026-1", "F5")
            self.pela_os("SN-A", "100", "F6")
        self.assertEqual(travas, [["os_observacoes.json", "sebrae_observacoes.json"]] * 2)


class GrafiasIrmasTest(Base):
    def test_limpar_apaga_as_duas_grafias_e_preserva_o_destaque_de_uma(self):
        self.ligar(vinculo("SN-A", "100", 2026, "94"))
        for numero in ("UTIC-2026-0094", "UTIC-2026-94"):
            obs.salvar_observacao(self.dir, numero, "Texto")
        obs.definir_destaque(self.dir, "UTIC-2026-0094", True)
        self.pelo_chamado("UTIC-2026-1", "x")  # outro chamado, sem OS no grupo: não muda
        self.assertEqual(self.pela_os("SN-A", "100", "").status_code, 200)
        gravado = obs.ler_observacoes(self.dir)
        self.assertEqual(set(gravado), {"UTIC-2026-0094", "UTIC-2026-1"})
        self.assertEqual((gravado["UTIC-2026-0094"]["observacao"], gravado["UTIC-2026-0094"]["destaque"]), ("", True))
        obs.salvar_observacao(self.dir, "UTIC-2026-94", "De novo")
        self.assertEqual(self.pelo_chamado("UTIC-2026-94", "").status_code, 200)
        gravado = obs.ler_observacoes(self.dir)
        self.assertEqual({n: (i["observacao"], i["destaque"]) for n, i in gravado.items() if n != "UTIC-2026-1"}, {"UTIC-2026-0094": ("", True)})
        self.assertEqual(self.gravados()[1], {})


class FalhaParcialTest(Base):
    def test_os_falha_depois_do_chamado_gravado_responde_503_e_a_leitura_fica_com_o_texto_novo(self):
        """Resultado documentado: nada é desfeito; o chamado fica com o novo, a OS com o antigo, e a leitura mostra o novo nos dois lados."""
        self.pelo_chamado("UTIC-2026-1", "Antigo")
        with patch.object(os_obs, "salvar_observacao", side_effect=DomainBusyError("ocupado")):
            self.assertEqual(self.pelo_chamado("UTIC-2026-1", "Novo").status_code, 503)
        self.assertEqual(self.gravados(), ({"UTIC-2026-1": "Novo"}, {A: "Antigo", B: "Antigo"}))
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Novo"})
        self.assertEqual(self.no_f6(), {A: "Novo", B: "Novo"})

    def test_limpar_com_o_chamado_falhando_depois_das_os_responde_503_e_a_leitura_fica_com_o_texto_antigo(self):
        """Resultado documentado: as OS ficam vazias, o chamado com o antigo, e a leitura mostra o antigo nos dois lados; limpar de novo termina."""
        self.pelo_chamado("UTIC-2026-1", "Antigo")
        with patch.object(obs, "salvar_observacao", side_effect=DomainBusyError("ocupado")):
            self.assertEqual(self.pelo_chamado("UTIC-2026-1", "").status_code, 503)
        self.assertEqual(self.gravados(), ({"UTIC-2026-1": "Antigo"}, {}))
        self.assertEqual(self.no_f5(), {"UTIC-2026-1": "Antigo"})
        self.assertEqual(self.no_f6(), {A: "Antigo", B: "Antigo"})
        self.assertEqual(self.pelo_chamado("UTIC-2026-1", "").status_code, 200)
        self.assertEqual(self.gravados(), ({}, {}))


class LigacaoRealDoMainTest(unittest.TestCase):
    """``main._vinculos_os_efetivos`` com vínculo manual e Dashboard sintéticos numa pasta temporária (nunca em data/).

    Grupo do UTIC-2026-7: SN-M/700 (manual) e SN-D/500 (só pelo Dashboard). Cada fonte ilegível recusa a gravação (503)
    sem tocar nos dois arquivos; fora da gravação a leitura degrada."""

    def setUp(self):
        import main
        self.main = main
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.state = state = Path(tmp.name)
        self.relatorio = state / "historico_chamados.json"
        self.relatorio.write_text(json.dumps({"chamados": [
            {"serie": "SN-M", "simpress": {"ordens_servico": ["700"]}, "oracle": []},
            {"serie": "SN-D", "simpress": {"ordens_servico": ["500"]}, "oracle": []},
        ]}), encoding="utf-8")
        chave = sebrae_vinculos.ticket_os_link_key("simpress", "SN-M", "700")
        (state / "os_chamados_vinculos.json").write_text(json.dumps({"version": 1, "vinculos": {chave: vinculo("SN-M", "700", 2026, "7")}}), encoding="utf-8")
        sebrae_novos.caminhos_padrao(state).existentes.write_text(json.dumps({
            "numeros": ["UTIC-2026-7"], "abertos": [{"numero": "UTIC-2026-7", "chamado": "UTIC-2026-7", "automaticos": {"K": "SN-D", "E": "500"}}],
        }), encoding="utf-8")
        self.arquivo_os = state / "os_observacoes.json"
        for alvo in (patch.object(main, "STATE_DIR", state), patch.object(main, "TICKET_REPORT_FILE", self.relatorio),
                     patch.object(main, "_dashboard_endpoint_index", lambda: {})):  # base carregada (vazia): sem equivalência MacBook
            alvo.start()
            self.addCleanup(alvo.stop)
        self.assertEqual({(v["serie"], v.get("origem")) for v in main._vinculos_os_efetivos()}, {("SN-M", None), ("SN-D", "dashboard")})
        ov.salvar_pela_os(self.arquivo_os, state, "SN-M", "700", "Sintético", main._vinculos_os_efetivos)
        gravado = json.loads(self.arquivo_os.read_text(encoding="utf-8"))
        self.assertEqual({i["os"]: i["observacao"] for i in gravado.values()}, {"700": "Sintético", "500": "Sintético"})
        self.assertEqual(obs.ler_observacoes(state)["UTIC-2026-7"]["observacao"], "Sintético")

    def assert_limpar_recusado_sem_gravar(self):
        antes = (self.arquivo_os.read_bytes(), obs.caminho_observacoes(self.state).read_bytes())
        with self.assertRaises(DomainBusyError) as erro:
            ov.salvar_pelo_chamado(self.state, self.arquivo_os, "UTIC-2026-7", "", self.main._vinculos_os_efetivos)
        self.assertEqual(erro.exception.status_code, 503)
        self.assertEqual((self.arquivo_os.read_bytes(), obs.caminho_observacoes(self.state).read_bytes()), antes)
        return erro.exception

    def test_relatorio_ilegivel_bloqueia_e_a_leitura_degrada(self):
        self.relatorio.write_text("{", encoding="utf-8")
        self.assert_limpar_recusado_sem_gravar()
        self.assertEqual(ov.ler_dos_chamados(self.state, self.arquivo_os, self.main._vinculos_os_efetivos)["UTIC-2026-7"]["observacao"], "Sintético")

    def test_relatorio_sem_lista_de_chamados_bloqueia(self):
        self.relatorio.write_text(json.dumps({"chamados": {}}), encoding="utf-8")
        self.main._vinculos_os_efetivos()  # a GET outside the strict mode caches this report first
        self.assert_limpar_recusado_sem_gravar()

    def test_marcas_de_finalizacao_ilegiveis_bloqueiam(self):
        os_marcas_finalizacao.caminho_marcas(self.state).write_text("{", encoding="utf-8")
        self.assert_limpar_recusado_sem_gravar()

    def test_dashboard_importado_ilegivel_bloqueia_e_restaurado_o_grupo_segue_igual(self):
        existentes = sebrae_novos.caminhos_padrao(self.state).existentes
        bom = existentes.read_bytes()
        existentes.write_text("{", encoding="utf-8")
        self.assert_limpar_recusado_sem_gravar()
        self.assertEqual([v["serie"] for v in self.main._vinculos_os_efetivos()], ["SN-M"])  # leitura degrada sem o Dashboard
        existentes.write_bytes(bom)
        self.assertEqual(ov.ler_dos_chamados(self.state, self.arquivo_os, self.main._vinculos_os_efetivos)["UTIC-2026-7"]["observacao"], "Sintético")

    def test_dashboard_importado_sem_lista_de_numeros_ou_com_abertos_invalido_bloqueia(self):
        existentes = sebrae_novos.caminhos_padrao(self.state).existentes
        for invalido in ({"abertos": []}, {"numeros": ["UTIC-2026-7"], "abertos": "x"}):
            with self.subTest(invalido=invalido):
                existentes.write_text(json.dumps(invalido), encoding="utf-8")
                self.assert_limpar_recusado_sem_gravar()

    def test_recusas_ilegiveis_bloqueiam(self):
        sebrae_os_recusadas.caminho_recusadas(self.state).write_text("{", encoding="utf-8")
        self.assert_limpar_recusado_sem_gravar()

    def test_vinculos_manuais_ilegiveis_bloqueiam(self):
        (self.state / "os_chamados_vinculos.json").write_text("{", encoding="utf-8")
        self.assert_limpar_recusado_sem_gravar()

    def test_base_de_equipamentos_nao_carregada_bloqueia_so_a_gravacao(self):
        with patch.object(self.main, "_dashboard_endpoint_index", lambda: None):
            erro = self.assert_limpar_recusado_sem_gravar()
            self.assertIn("base de equipamentos", str(erro))
            self.assertIn(("SN-D", "dashboard"), {(v["serie"], v.get("origem")) for v in self.main._vinculos_os_efetivos()})


class GravacaoPelaF6ComRelatorioInvalidoTest(unittest.TestCase):
    """``PUT /api/operacoes/chamados/observacoes`` com a ligação real do router (``effective_ticket_os_links`` + ``load_ticket_report``)."""

    def test_relatorio_invalido_responde_503_e_nao_muda_os_bytes(self):
        with tempfile.TemporaryDirectory() as pasta:
            raiz = Path(pasta)
            arquivo_os = raiz / "os_observacoes.json"
            arquivo_os.write_text(json.dumps({os_obs.chave_os("SN-A", "100"): {"serie": "SN-A", "os": "100", "observacao": "Sintético", "atualizado_em": "2026-12-01T10:00:00"}}), encoding="utf-8")
            (raiz / "tickets.json").write_text("{", encoding="utf-8")
            antes = arquivo_os.read_bytes()
            app = FastAPI()

            @app.exception_handler(DomainError)
            async def erro(_request, error):
                return JSONResponse({"detail": error.detail}, status_code=error.status_code)

            app.include_router(create_operations_router(
                load_comparison_history=lambda: [], comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: raiz / "tickets.json", transaction_root=lambda: raiz,
                ticket_os_links_file=lambda: raiz / "os_chamados_vinculos.json", ticket_os_notes_file=lambda: arquivo_os,
                sebrae_notes_dir=lambda: raiz, dashboard_vinculos=lambda relatorio: [],
            ))
            resposta = TestClient(app).put(ROTA_OS, json={"serie": "SN-A", "os": "100", "observacao": "Outro texto"})
            self.assertEqual(resposta.status_code, 503, resposta.text)
            self.assertEqual(arquivo_os.read_bytes(), antes)
            self.assertFalse(obs.caminho_observacoes(raiz).exists())


if __name__ == "__main__":
    unittest.main()
