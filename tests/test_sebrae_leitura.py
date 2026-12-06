import tempfile
import types
import unittest
from pathlib import Path

from domains import sebrae_historico, sebrae_novos
from domains.sebrae_chamados import ChamadoSoftExpert
from scripts import sebrae_leitura


class SoftExpertErro(Exception):
    pass


class SessaoExpirada(SoftExpertErro):
    pass


class ChamadoNaoConfere(SoftExpertErro):
    pass


class ChamadoNaoEncontrado(SoftExpertErro):
    pass


class Aba:
    def is_closed(self):
        return getattr(self, "fechada", False)

    def close(self):
        self.fechada = True


def item(numero, titulo):
    return types.SimpleNamespace(numero=numero, texto=f"{numero} {titulo}")


class Rotinas:
    class RotinaErro(RuntimeError):
        pass

    CARREGAMENTO_MS = 1

    def __init__(self):
        self.logs = []
        self.cancelar_em = None

    def agora_iso(self):
        return "agora"

    def log(self, origem, texto):
        self.logs.append(texto)

    def verificar_cancelamento(self, detalhe=""):
        if self.cancelar_em and self.cancelar_em in detalhe:
            raise KeyboardInterrupt


def modulo(itens, leituras, aba, declarada_vazia=True):
    chamadas = []

    def extrair(contexto, pagina, numero):
        chamadas.append(numero)
        resultado = leituras[numero]
        if isinstance(resultado, list):  # one result per attempt
            resultado = resultado.pop(0)
        if isinstance(resultado, Exception):
            raise resultado
        return resultado

    return types.SimpleNamespace(
        SoftExpertErro=SoftExpertErro, SessaoExpirada=SessaoExpirada, ChamadoNaoConfere=ChamadoNaoConfere,
        ChamadoNaoEncontrado=ChamadoNaoEncontrado, SOFTEXPERT_URL="https://x", chamadas=chamadas,
        abrir_softexpert=lambda contexto: aba, listar_chamados=lambda pagina: itens, extrair_chamado=extrair,
        garantir_login=lambda pagina, permitir_sso=False: None, fila_declarada_vazia=lambda pagina: declarada_vazia,
    )


class LeituraTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.caminhos = sebrae_novos.caminhos_padrao(self.dir)
        self.rotinas = Rotinas()
        self.aba = Aba()

    def rodar(self, itens, leituras):
        mod = modulo(itens, leituras, self.aba)
        codigo = sebrae_leitura.executar(None, self.rotinas, state_dir=self.dir, modulo=mod)
        return codigo, mod

    def test_sem_dashboard_importado_recusa_antes_de_abrir_o_softexpert(self):
        mod = modulo([], {}, self.aba)
        with self.assertRaisesRegex(Rotinas.RotinaErro, "Importe o Dashboard"):
            sebrae_leitura.executar(None, self.rotinas, state_dir=self.dir, modulo=mod)
        self.assertFalse(getattr(self.aba, "fechada", False))

    def test_le_os_novos_inclusive_alertas_do_endpoint_e_registra_ignorados_e_erros(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        itens = [
            item("UTIC-2026-0001", "Já lançado"),
            item("UTIC-2026-0002", "Teclado"),
            item("UTIC-2026-0003", "Endpoint Central - Computer(s) Added"),
            item("UTIC-2026-0004", "Sumiu"),
        ]
        leituras = {
            "UTIC-2026-0002": ChamadoSoftExpert("UTIC-2026-0002", titulo="Teclado", solicitante="Ana"),
            "UTIC-2026-0003": ChamadoSoftExpert("UTIC-2026-0003", titulo="Endpoint Central - Computer(s) Added"),
            "UTIC-2026-0004": ChamadoNaoEncontrado("não achei"),
        }
        codigo, mod = self.rodar(itens, leituras)
        self.assertEqual((codigo, mod.chamadas), (0, ["UTIC-2026-0002", "UTIC-2026-0003", "UTIC-2026-0004"]))
        salvo = sebrae_novos.ler_novos(self.caminhos.novos)
        self.assertEqual([c.numero for c in salvo["chamados"]], ["UTIC-2026-0002", "UTIC-2026-0003"])
        self.assertEqual((salvo["ignorados"], salvo["pendentes"]), (1, []))
        self.assertEqual(salvo["erros"], {"UTIC-2026-0004": "não achei"})
        self.assertTrue(self.aba.fechada)

    def test_falha_do_formulario_tenta_de_novo_uma_vez(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        leituras = {"UTIC-2026-0002": [SoftExpertErro("não abriu"), ChamadoSoftExpert("UTIC-2026-0002")]}
        codigo, mod = self.rodar([item("UTIC-2026-0002", "x")], leituras)
        self.assertEqual(mod.chamadas, ["UTIC-2026-0002", "UTIC-2026-0002"])
        self.assertEqual(len(sebrae_novos.ler_novos(self.caminhos.novos)["chamados"]), 1)

    def test_falha_persistente_vira_erro_do_chamado_sem_derrubar_a_rotina(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        leituras = {"UTIC-2026-0002": [SoftExpertErro("a"), SoftExpertErro("b")]}
        self.rodar([item("UTIC-2026-0002", "x")], leituras)
        self.assertEqual(sebrae_novos.ler_novos(self.caminhos.novos)["erros"], {"UTIC-2026-0002": "b"})

    def test_cancelamento_mantem_o_que_ja_foi_lido_e_fecha_a_aba(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        self.rotinas.cancelar_em = "UTIC-2026-0003"
        leituras = {n: ChamadoSoftExpert(n) for n in ("UTIC-2026-0002", "UTIC-2026-0003")}
        with self.assertRaises(KeyboardInterrupt):
            self.rodar([item(n, "x") for n in leituras], leituras)
        self.assertEqual([c.numero for c in sebrae_novos.ler_novos(self.caminhos.novos)["chamados"]], ["UTIC-2026-0002"])
        self.assertTrue(self.aba.fechada)

    def test_execucao_interrompida_preserva_os_novos_anteriores_e_a_completa_substitui(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        numeros = ("UTIC-2026-0002", "UTIC-2026-0003", "UTIC-2026-0004")
        self.rodar([item(n, "x") for n in numeros], {n: ChamadoSoftExpert(n, titulo="antigo") for n in numeros})
        self.rotinas.cancelar_em = "UTIC-2026-0003"  # cai depois do 1º chamado
        leituras = {n: ChamadoSoftExpert(n, titulo="relido") for n in numeros}
        with self.assertRaises(KeyboardInterrupt):
            self.rodar([item(n, "x") for n in numeros], leituras)
        salvo = {c.numero: c.titulo for c in sebrae_novos.ler_novos(self.caminhos.novos)["chamados"]}
        self.assertEqual(salvo, {"UTIC-2026-0002": "relido", "UTIC-2026-0003": "antigo", "UTIC-2026-0004": "antigo"})
        self.rotinas.cancelar_em = None
        self.rodar([item(n, "x") for n in numeros[:2]], leituras)  # completa: o 0004 saiu do SoftExpert e não volta
        self.assertEqual([c.numero for c in sebrae_novos.ler_novos(self.caminhos.novos)["chamados"]], list(numeros[:2]))

    def _interrompida_com_anteriores(self, existentes, listados):
        numeros = ("UTIC-2026-0002", "UTIC-2026-0003", "UTIC-2026-0004")
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        self.rodar([item(n, "x") for n in numeros], {n: ChamadoSoftExpert(n, titulo="antigo") for n in numeros})
        sebrae_novos.salvar_existentes(self.caminhos.existentes, existentes, "d.xlsx")
        self.rotinas.cancelar_em = "UTIC-2026-0003"
        with self.assertRaises(KeyboardInterrupt):
            self.rodar([item(n, "x") for n in listados], {n: ChamadoSoftExpert(n, titulo="relido") for n in listados})
        return {c.numero for c in sebrae_novos.ler_novos(self.caminhos.novos)["chamados"]}

    def test_interrompida_nao_traz_de_volta_chamado_que_sumiu_da_listagem(self):
        salvos = self._interrompida_com_anteriores(["UTIC-2026-0001"], ["UTIC-2026-0002", "UTIC-2026-0003"])
        self.assertEqual(salvos, {"UTIC-2026-0002", "UTIC-2026-0003"})  # o 0004 saiu do SoftExpert

    def test_interrompida_nao_traz_de_volta_chamado_que_ja_entrou_no_dashboard(self):
        salvos = self._interrompida_com_anteriores(["UTIC-2026-0001", "UTIC-2026-0004"], ["UTIC-2026-0002", "UTIC-2026-0003", "UTIC-2026-0004"])
        self.assertEqual(salvos, {"UTIC-2026-0002", "UTIC-2026-0003"})

    def test_grava_a_fila_aberta_inteira_com_a_hora_da_listagem(self):
        # Decisão do usuário (03/12/2026): a última leitura da fila diz se o chamado ainda está aberto no SoftExpert (inclui os já lançados).
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        itens = [item("UTIC-2026-0001", "Já lançado"), item("UTIC-2026-0002", "Teclado"), item("sem número", "lixo")]
        self.rodar(itens, {"UTIC-2026-0002": ChamadoSoftExpert("UTIC-2026-0002")})
        self.assertEqual(sebrae_novos.ler_fila_aberta(self.caminhos.novos), ("agora", frozenset({"UTIC-2026-0001", "UTIC-2026-0002"})))

    def test_lista_vazia_sem_o_aviso_de_lista_vazia_mantem_a_fila_aberta_anterior(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        self.rodar([item("UTIC-2026-0001", "Já lançado")], {})
        self.rotinas.agora_iso = lambda: "depois"
        mod = modulo([], {}, self.aba, declarada_vazia=False)
        sebrae_leitura.executar(None, self.rotinas, state_dir=self.dir, modulo=mod)
        self.assertEqual(sebrae_novos.ler_fila_aberta(self.caminhos.novos), ("agora", frozenset({"UTIC-2026-0001"})))
        self.assertTrue(any("fila aberta da leitura anterior foi mantida" in t for t in self.rotinas.logs))

    def test_lista_completa_vazia_zera_a_fila_aberta_anterior(self):
        # listar_chamados levanta em erro de paginação (nunca devolve parcial); vazia com o aviso do SoftExpert = central vazia
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        self.rodar([item("UTIC-2026-0001", "Já lançado")], {})
        self.rotinas.agora_iso = lambda: "depois"
        self.rodar([], {})
        self.assertEqual(sebrae_novos.ler_fila_aberta(self.caminhos.novos), ("depois", frozenset()))
        self.assertTrue(any("nenhum chamado fica marcado como aberto" in t for t in self.rotinas.logs))

    def test_lista_sem_nenhum_utic_valido_mantem_a_fila_aberta_anterior(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        self.rodar([item("UTIC-2026-0001", "Já lançado")], {})
        self.rotinas.agora_iso = lambda: "depois"
        self.rodar([item("sem número", "lixo")], {})
        self.assertEqual(sebrae_novos.ler_fila_aberta(self.caminhos.novos), ("agora", frozenset({"UTIC-2026-0001"})))
        self.assertTrue(any("fila aberta da leitura anterior foi mantida" in t for t in self.rotinas.logs))

    def test_leitura_interrompida_ja_grava_a_fila_da_listagem_e_falha_na_lista_nao_mexe_nela(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        self.rotinas.cancelar_em = "UTIC-2026-0003"
        leituras = {n: ChamadoSoftExpert(n) for n in ("UTIC-2026-0002", "UTIC-2026-0003")}
        with self.assertRaises(KeyboardInterrupt):
            self.rodar([item(n, "x") for n in leituras], leituras)
        fila = ("agora", frozenset(leituras))
        self.assertEqual(sebrae_novos.ler_fila_aberta(self.caminhos.novos), fila)  # a listagem foi completa
        mod = modulo([], {}, self.aba)
        mod.listar_chamados = lambda pagina: (_ for _ in ()).throw(SessaoExpirada("login"))
        with self.assertRaises(Rotinas.RotinaErro):
            sebrae_leitura.executar(None, self.rotinas, state_dir=self.dir, modulo=mod)
        self.assertEqual(sebrae_novos.ler_fila_aberta(self.caminhos.novos), fila)

    def buscas(self):
        return [i for i in sebrae_historico.listar(self.caminhos.historico)["itens"] if i["tipo"] == "busca"]

    def test_busca_entra_no_historico_so_com_numeros(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        itens = [
            item("UTIC-2026-0001", "Já lançado"),
            item("UTIC-2026-0002", "Teclado"),
            item("UTIC-2026-0003", "Endpoint Central - Computer(s) Added"),
            item("UTIC-2026-0004", "Sumiu"),
        ]
        leituras = {
            "UTIC-2026-0002": ChamadoSoftExpert("UTIC-2026-0002", titulo="Teclado", solicitante="Ana"),
            "UTIC-2026-0003": ChamadoSoftExpert("UTIC-2026-0003", titulo="Endpoint Central - Computer(s) Added"),
            "UTIC-2026-0004": ChamadoNaoEncontrado("não achei"),
        }
        self.rodar(itens, leituras)
        (busca,) = self.buscas()
        self.assertEqual((busca["n_lidos"], busca["ignorados"], busca["n_pendentes"], busca["n_erros"]), (2, 1, 0, 1))
        detalhe = sebrae_historico.obter(self.caminhos.historico, busca["id"])
        self.assertEqual((detalhe["lidos"], detalhe["pendentes"], detalhe["erros"]),
                         (["UTIC-2026-0002", "UTIC-2026-0003"], [], ["UTIC-2026-0004"]))
        texto = self.caminhos.historico.read_text(encoding="utf-8")
        self.assertNotIn("Teclado", texto)
        self.assertNotIn("não achei", texto)

    def test_cancelamento_ainda_registra_o_que_a_busca_leu(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        self.rotinas.cancelar_em = "UTIC-2026-0003"
        leituras = {n: ChamadoSoftExpert(n) for n in ("UTIC-2026-0002", "UTIC-2026-0003")}
        with self.assertRaises(KeyboardInterrupt):
            self.rodar([item(n, "x") for n in leituras], leituras)
        (busca,) = self.buscas()
        self.assertEqual(sebrae_historico.obter(self.caminhos.historico, busca["id"])["lidos"], ["UTIC-2026-0002"])

    def test_sessao_expirada_na_lista_nao_registra_busca(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        mod = modulo([], {}, self.aba)
        mod.listar_chamados = lambda pagina: (_ for _ in ()).throw(SessaoExpirada("login"))
        with self.assertRaises(Rotinas.RotinaErro):
            sebrae_leitura.executar(None, self.rotinas, state_dir=self.dir, modulo=mod)
        self.assertFalse(self.caminhos.historico.exists())

    def test_historico_ilegivel_nao_derruba_a_busca_nem_e_sobrescrito(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        self.caminhos.historico.write_text("{ quebrado", encoding="utf-8")
        leituras = {"UTIC-2026-0002": ChamadoSoftExpert("UTIC-2026-0002")}
        codigo, _ = self.rodar([item("UTIC-2026-0002", "x")], leituras)
        self.assertEqual(codigo, 0)
        self.assertEqual(len(sebrae_novos.ler_novos(self.caminhos.novos)["chamados"]), 1)
        self.assertEqual(self.caminhos.historico.read_text(encoding="utf-8"), "{ quebrado")
        self.assertTrue(any("Histórico não gravado (HistoricoIlegivel)" in t for t in self.rotinas.logs))

    def test_sessao_expirada_na_lista_pede_login(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        mod = modulo([], {}, self.aba)

        def cai(pagina):
            raise SessaoExpirada("login")

        mod.listar_chamados = cai
        with self.assertRaisesRegex(Rotinas.RotinaErro, "Login não concluído"):
            sebrae_leitura.executar(None, self.rotinas, state_dir=self.dir, modulo=mod)

    def preparar_antigos(self, *numeros):
        sebrae_novos.salvar_existentes(
            self.caminhos.existentes, [], "d.xlsx", abertos=[{"numero": n, "titulo": ""} for n in numeros],
        )

    def rodar_antigos(self, leituras):
        mod = modulo([], leituras, self.aba)
        codigo = sebrae_leitura.executar_antigos(None, self.rotinas, state_dir=self.dir, modulo=mod)
        return codigo, mod

    def antigos(self):
        return sebrae_novos.ler_antigos(sebrae_novos.caminho_antigos(self.caminhos))

    def test_antigos_com_cache_ilegivel_para_no_comeco_sem_ler_nem_sobrescrever(self):
        self.preparar_antigos("UTIC-2026-0010")
        destino = sebrae_novos.caminho_antigos(self.caminhos)
        destino.write_text("{ quebrado", encoding="utf-8")
        mod = modulo([], {"UTIC-2026-0010": ChamadoSoftExpert("UTIC-2026-0010")}, self.aba)
        with self.assertRaisesRegex(Rotinas.RotinaErro, "ilegível e foi preservado"):
            sebrae_leitura.executar_antigos(None, self.rotinas, state_dir=self.dir, modulo=mod)
        self.assertEqual((mod.chamadas, destino.read_text(encoding="utf-8")), ([], "{ quebrado"))

    def test_novos_nao_leem_antigos(self):
        self.preparar_antigos("UTIC-2026-0010")
        codigo, mod = self.rodar([], {})
        self.assertEqual((codigo, mod.chamadas), (0, []))
        self.assertEqual(self.antigos(), {})

    def test_antigos_le_so_utic_sem_cache_e_pula_linha_e_legado(self):
        self.preparar_antigos("UTIC-2026-0010", "UTIC-2026-0011", "linha:4", "21697")
        sebrae_novos.salvar_antigo(
            sebrae_novos.caminho_antigos(self.caminhos), ChamadoSoftExpert("UTIC-2026-0011", titulo="Já lido"), "ontem",
        )
        leituras = {"UTIC-2026-0010": ChamadoSoftExpert(
            "UTIC-2026-0010", titulo="Mouse", descricao="d", solicitante="Ana", habilitada_em="26/10/2026",
            detalhes_atendimento_realizado="feito")}
        codigo, mod = self.rodar_antigos(leituras)
        self.assertEqual((codigo, mod.chamadas), (0, ["UTIC-2026-0010"]))
        antigos = self.antigos()
        self.assertEqual(set(antigos), {"UTIC-2026-0010", "UTIC-2026-0011"})
        self.assertEqual(antigos["UTIC-2026-0011"]["titulo"], "Já lido")  # not read again
        self.assertEqual(
            {k: v for k, v in antigos["UTIC-2026-0010"].items() if k != "lido_em"},
            {"titulo": "Mouse", "descricao": "d", "solicitante": "Ana", "habilitada_em": "26/10/2026", "atendimento": "feito"},
        )
        self.assertEqual(antigos["UTIC-2026-0010"]["lido_em"], "agora")
        resultado = sebrae_novos.ler_resultado_antigos(self.caminhos)
        self.assertEqual(
            {k: resultado[k] for k in ("concluido", "lidos", "falhas", "sem_utic", "ja_lidos")},
            {"concluido": True, "lidos": ["UTIC-2026-0010"], "falhas": {}, "sem_utic": 2, "ja_lidos": 1},
        )
        self.assertTrue(self.aba.fechada)

    def test_antigos_segunda_execucao_nao_abre_o_softexpert_nem_rele(self):
        self.preparar_antigos("UTIC-2026-0010")
        self.rodar_antigos({"UTIC-2026-0010": ChamadoSoftExpert("UTIC-2026-0010")})
        codigo, mod = self.rodar_antigos({})
        self.assertEqual((codigo, mod.chamadas), (0, []))

    def test_falha_de_um_antigo_nao_derruba_os_outros_e_fica_sem_cache(self):
        self.preparar_antigos("UTIC-2026-0010", "UTIC-2026-0011", "UTIC-2026-0012")
        leituras = {
            "UTIC-2026-0010": ChamadoNaoEncontrado("não achei"),
            "UTIC-2026-0011": RuntimeError("inesperado"),
            "UTIC-2026-0012": ChamadoSoftExpert("UTIC-2026-0012", titulo="Ok"),
        }
        codigo, _ = self.rodar_antigos(leituras)
        self.assertEqual(codigo, 0)
        self.assertEqual(set(self.antigos()), {"UTIC-2026-0012"})
        resultado = sebrae_novos.ler_resultado_antigos(self.caminhos)
        self.assertEqual(resultado["falhas"], {"UTIC-2026-0010": "não achei", "UTIC-2026-0011": "RuntimeError"})
        self.assertEqual(resultado["nao_encontrados"], ["UTIC-2026-0010"])  # só o ausente da central pinta o cartão; erro genérico não

    def test_antigos_cancelamento_mantem_o_que_ja_foi_lido(self):
        self.preparar_antigos("UTIC-2026-0010", "UTIC-2026-0011")
        self.rotinas.cancelar_em = "UTIC-2026-0011"
        leituras = {n: ChamadoSoftExpert(n) for n in ("UTIC-2026-0010", "UTIC-2026-0011")}
        with self.assertRaises(KeyboardInterrupt):
            self.rodar_antigos(leituras)
        self.assertEqual(set(self.antigos()), {"UTIC-2026-0010"})
        self.assertFalse(sebrae_novos.ler_resultado_antigos(self.caminhos)["concluido"])
        self.assertTrue(self.aba.fechada)

    def rodar_um(self, numero, leituras):
        mod = modulo([], leituras, self.aba)
        codigo = sebrae_leitura.executar_antigos(None, self.rotinas, state_dir=self.dir, modulo=mod, numero=numero)
        return codigo, mod

    def test_um_numero_em_cache_e_relido_e_o_cache_atualizado(self):
        self.preparar_antigos("UTIC-2026-0010", "UTIC-2026-0011")
        destino = sebrae_novos.caminho_antigos(self.caminhos)
        sebrae_novos.salvar_antigo(destino, ChamadoSoftExpert("UTIC-2026-0010", titulo="Velho"), "ontem")
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"nao_encontrados": ["UTIC-2026-0010", "UTIC-2026-0011"]})
        codigo, mod = self.rodar_um("utic-2026-0010", {"UTIC-2026-0010": ChamadoSoftExpert("UTIC-2026-0010", titulo="Novo")})
        self.assertEqual((codigo, mod.chamadas), (0, ["UTIC-2026-0010"]))
        self.assertEqual(self.antigos()["UTIC-2026-0010"]["titulo"], "Novo")
        resultado = sebrae_novos.ler_resultado_antigos(self.caminhos)
        self.assertEqual(
            {k: resultado[k] for k in ("numero", "total", "lidos", "nao_encontrados", "concluido")},
            {"numero": "UTIC-2026-0010", "total": 1, "lidos": ["UTIC-2026-0010"], "nao_encontrados": ["UTIC-2026-0011"], "concluido": True},
        )

    def test_um_numero_nao_achado_sai_do_cache_e_entra_em_nao_encontrados_sem_perder_os_outros(self):
        self.preparar_antigos("UTIC-2026-0010", "UTIC-2026-0011")
        destino = sebrae_novos.caminho_antigos(self.caminhos)
        for n in ("UTIC-2026-0010", "UTIC-2026-0011"):
            sebrae_novos.salvar_antigo(destino, ChamadoSoftExpert(n), "ontem")
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"nao_encontrados": ["UTIC-2026-0012"]})
        codigo, mod = self.rodar_um("UTIC-2026-0010", {"UTIC-2026-0010": ChamadoNaoEncontrado("não achei")})
        self.assertEqual((codigo, mod.chamadas), (0, ["UTIC-2026-0010"]))
        self.assertEqual(set(self.antigos()), {"UTIC-2026-0011"})
        resultado = sebrae_novos.ler_resultado_antigos(self.caminhos)
        self.assertEqual(resultado["nao_encontrados"], ["UTIC-2026-0012", "UTIC-2026-0010"])
        self.assertEqual(resultado["falhas"], {"UTIC-2026-0010": "não achei"})

    def test_um_numero_cancelado_antes_de_ler_mantem_o_selo_e_o_cache(self):
        self.preparar_antigos("UTIC-2026-0010")
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"nao_encontrados": ["UTIC-2026-0010"]})
        self.rotinas.cancelar_em = "UTIC-2026-0010"
        with self.assertRaises(KeyboardInterrupt):
            self.rodar_um("UTIC-2026-0010", {})
        resultado = sebrae_novos.ler_resultado_antigos(self.caminhos)
        self.assertEqual((resultado["nao_encontrados"], resultado["concluido"]), (["UTIC-2026-0010"], False))

    def test_um_numero_que_nao_e_antigo_em_aberto_recusa_sem_abrir_o_softexpert(self):
        self.preparar_antigos("UTIC-2026-0010")
        for numero in ("UTIC-2026-0099", "abc"):
            with self.subTest(numero=numero), self.assertRaises(Rotinas.RotinaErro):
                self.rodar_um(numero, {})
        self.assertFalse(sebrae_novos.caminho_resultado_antigos(self.caminhos).exists())

    def test_antigos_mascara_cpf_e_senha_no_arquivo(self):
        self.preparar_antigos("UTIC-2026-0010")
        leitura = ChamadoSoftExpert(
            "UTIC-2026-0010", titulo="CPF 123.456.789-09", descricao="CPF 123.456.789-09 senha: Segredo123",
            detalhes_atendimento_realizado="CPF 987.654.321-00")
        self.rodar_antigos({"UTIC-2026-0010": leitura})
        texto = sebrae_novos.caminho_antigos(self.caminhos).read_text(encoding="utf-8")
        for sensivel in ("123.456.789-09", "987.654.321-00", "Segredo123"):
            self.assertNotIn(sensivel, texto)
        self.assertIn("***.***.***-**", texto)

    def test_antigos_sem_dashboard_importado_recusa(self):
        with self.assertRaisesRegex(Rotinas.RotinaErro, "Importe o Dashboard"):
            self.rodar_antigos({})

    def test_antigos_login_nao_concluido_pede_login(self):
        self.preparar_antigos("UTIC-2026-0010")
        mod = modulo([], {}, self.aba)

        def cai(contexto):
            raise SessaoExpirada("login")

        mod.abrir_softexpert = cai
        with self.assertRaisesRegex(Rotinas.RotinaErro, "Login não concluído"):
            sebrae_leitura.executar_antigos(None, self.rotinas, state_dir=self.dir, modulo=mod)

    def mod_relogin_falha(self, itens, numeros):
        """1º lido; o 2º cai na sessão e o relogin esgota (``RotinaErro`` puro, como ``aguardar_login``); o 3º não pode ser tentado."""
        leituras = {numeros[0]: ChamadoSoftExpert(numeros[0]), numeros[1]: SessaoExpirada("login"),
                    numeros[2]: ChamadoSoftExpert(numeros[2])}
        mod = modulo(itens, leituras, self.aba)

        def garantir_login(pagina, permitir_sso=False):
            raise Rotinas.RotinaErro("Login não concluído em 5 minutos.")

        mod.garantir_login = garantir_login
        self.aba.goto = lambda *a, **k: None
        return mod

    def test_antigos_relogin_nao_concluido_para_a_rotina_e_guarda_o_ja_lido(self):
        numeros = ("UTIC-2026-0010", "UTIC-2026-0011", "UTIC-2026-0012")
        self.preparar_antigos(*numeros)
        mod = self.mod_relogin_falha([], numeros)
        with self.assertRaisesRegex(Rotinas.RotinaErro, f"^{sebrae_leitura.MARCA_LOGIN_NAO_CONCLUIDO}"):
            sebrae_leitura.executar_antigos(None, self.rotinas, state_dir=self.dir, modulo=mod)
        self.assertNotIn("UTIC-2026-0012", mod.chamadas)
        self.assertEqual(set(self.antigos()), {"UTIC-2026-0010"})
        self.assertFalse(sebrae_novos.ler_resultado_antigos(self.caminhos)["concluido"])
        self.assertTrue(self.aba.fechada)

    def test_novos_relogin_nao_concluido_para_a_rotina_e_guarda_o_ja_lido(self):
        numeros = ("UTIC-2026-0002", "UTIC-2026-0003", "UTIC-2026-0004")
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0001"], "d.xlsx")
        mod = self.mod_relogin_falha([item(n, "x") for n in numeros], numeros)
        with self.assertRaisesRegex(Rotinas.RotinaErro, f"^{sebrae_leitura.MARCA_LOGIN_NAO_CONCLUIDO}"):
            sebrae_leitura.executar(None, self.rotinas, state_dir=self.dir, modulo=mod)
        self.assertNotIn("UTIC-2026-0004", mod.chamadas)
        self.assertEqual([c.numero for c in sebrae_novos.ler_novos(self.caminhos.novos)["chamados"]], ["UTIC-2026-0002"])
        self.assertTrue(self.aba.fechada)


    def test_ausentes_no_dashboard_guarda_so_numero_titulo_e_data_sem_o_texto_da_linha(self):
        # 0001 aberto no Dashboard (antigo), 0002 na coluna C com status encerrado (ausente), 0003 novo
        sebrae_novos.salvar_existentes(
            self.caminhos.existentes, ["UTIC-2026-0001", "UTIC-2026-0002"], "d.xlsx",
            abertos=[{"numero": "UTIC-2026-0001", "chamado": "UTIC-2026-0001"}],
        )
        itens = [
            types.SimpleNamespace(numero="UTIC-2026-0001", texto="UTIC-2026-0001 - Aberto antigo"),
            types.SimpleNamespace(numero="UTIC-2026-0002", texto="UTIC-2026-0002 - Impressora sem conexão\nSolicitante Ana Souza\nHabilitada em\n26/10/2026, 09:15:00"),
            types.SimpleNamespace(numero="UTIC-2026-0003", texto="UTIC-2026-0003 Teclado"),
        ]
        leituras = {"UTIC-2026-0003": ChamadoSoftExpert("UTIC-2026-0003", titulo="Teclado")}
        self.rodar(itens, leituras)
        bruto = self.caminhos.novos.read_text(encoding="utf-8")
        self.assertNotIn("Ana Souza", bruto)
        self.assertNotIn('"texto"', bruto)
        ausentes = sebrae_novos.ler_novos(self.caminhos.novos)["ausentes_dashboard"]
        self.assertEqual(ausentes, [{"numero": "UTIC-2026-0002", "titulo": "Impressora sem conexão", "habilitada_em": "26/10/2026, 09:15:00", "status_dashboard": ""}])

    def test_linha_aberta_de_chave_linha_n_nao_vira_ausente_no_dashboard(self):
        # UTIC repetido no Dashboard (linha antiga FINALIZADO + linha nova EM ABERTO): a aberta tem chave linha:<n>
        sebrae_novos.salvar_existentes(
            self.caminhos.existentes, ["UTIC-2026-0002"], "d.xlsx",
            abertos=[{"numero": "linha:7", "chamado": "UTIC-2026-0002"}],
        )
        self.rodar([types.SimpleNamespace(numero="UTIC-2026-0002", texto="UTIC-2026-0002 - Impressora")], {})
        self.assertEqual(sebrae_novos.ler_novos(self.caminhos.novos)["ausentes_dashboard"], [])

    def test_fila_declarada_vazia_so_com_o_aviso_dentro_da_lista_e_sem_carregamento(self):
        from scripts import sebrae_softexpert as S

        class Loc:
            def __init__(self, visivel, filhos=None):
                self.visivel, self.filhos = visivel, filhos or {}

            def filter(self, visible=True):
                return self

            def count(self):
                return 1 if self.visivel else 0

            def locator(self, seletor):
                return self.filhos.get(seletor, Loc(False))

            def get_by_text(self, _texto):
                return self.filhos.get("texto", Loc(False))

        class Pagina:
            def __init__(self, carregando, aviso_na_lista, aviso_fora):
                self.carregando, self.aviso_na_lista, self.aviso_fora = carregando, aviso_na_lista, aviso_fora

            def locator(self, seletor):
                if seletor == S.SEL_CARREGANDO:
                    return Loc(self.carregando)
                if seletor == S.SEL_LISTA:
                    return Loc(True, {"texto": Loc(self.aviso_na_lista)})
                return Loc(self.aviso_fora)

            def get_by_text(self, _texto):
                return Loc(self.aviso_fora)

        self.assertTrue(S.fila_declarada_vazia(Pagina(False, True, False)))
        self.assertFalse(S.fila_declarada_vazia(Pagina(True, True, False)))  # ainda carregando: mantém a fila anterior
        self.assertFalse(S.fila_declarada_vazia(Pagina(False, False, True)))  # aviso fora da lista: mantém a fila anterior

    def test_ausente_sem_titulo_seguro_fica_com_titulo_vazio(self):
        sebrae_novos.salvar_existentes(self.caminhos.existentes, ["UTIC-2026-0002"], "d.xlsx")
        itens = [types.SimpleNamespace(numero="UTIC-2026-0002", texto="UTIC-2026-0002\nAna Souza\nImpressora")]
        self.rodar(itens, {})
        ausentes = sebrae_novos.ler_novos(self.caminhos.novos)["ausentes_dashboard"]
        self.assertEqual([(a["numero"], a["titulo"]) for a in ausentes], [("UTIC-2026-0002", "")])


if __name__ == "__main__":
    unittest.main()
