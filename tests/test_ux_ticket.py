from contextlib import contextmanager
import json
import logging
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import mock

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from core.config import client_billing_cnpj
from domains import ux_chamados, ux_ticket
from domains.ux_ticket import TicketsUX, enderecos_correspondentes
from routers import ux_ticket as ux_ticket_router

PATO_BRANCO = "AV TUPI, 333 - BORTOT, Pato Branco - PR, 85504000"
OPCOES = [
    "AV TUPI, 3330 - BORTOT, Pato Branco - PR, 85504000",
    PATO_BRANCO,
    "AV TUPI, 333 - CENTRO, Pato Branco - PR, 85501000",
    "RUA TUPI, 333 - BORTOT, Pato Branco - PR, 85504000",
]


class Portal:
    def __init__(self):
        self.opcoes = list(OPCOES)
        self.abas = {}
        self.ceps = []
        self.escolhas = []
        self.formularios = []
        self.envios = 0
        self.falhar_envio = False
        self.falhar_antes = False
        self.fechadas = []
        self.ceps_escolha = []
        self.ceps_formulario = []

    @contextmanager
    def conectar(self):
        yield self

    def preparar(self, serial, aba, cep):
        self.abas[aba] = serial
        self.ceps.append(cep)
        return "HP 250R G9", list(self.opcoes)

    def preparar_transferencia(self, serial, aba):
        self.abas[aba] = serial
        return "HP 250R G9"

    def escolher_endereco(self, serial, modelo, aba, endereco, cep):
        self.escolhas.append((aba, endereco))
        self.ceps_escolha.append(cep)

    def preencher(self, serial, modelo, aba, cep, formulario):
        if self.abas.get(aba) != serial or modelo != "HP 250R G9":
            raise ux_chamados.ErroUX(409, "Aba ou equipamento mudou.")
        self.formularios.append(formulario)
        self.ceps_formulario.append(cep)

    def enviar(self, aba, antes_do_clique):
        if self.falhar_antes:
            raise ux_chamados.ErroUX(409, "Conferência final falhou.", codigo="ux_tentativas_esgotadas")
        antes_do_clique()
        self.envios += 1
        if self.falhar_envio:
            raise TimeoutError("sem número")
        return "987654"

    def fechar(self, aba):
        self.fechadas.append(aba)


class EnderecoTests(unittest.TestCase):
    def test_real_pato_branco_case_matches_exactly_one_option(self):
        for endereco in (
            "Av. Tupi, 333 - Bortot - Pato Branco/PR - CEP 85504-000",
            "AV TUPI, 333 - BORTOT - Pato Branco/PR - CEP 85504-000",
            "Av Tupi, nº 333 - Bortot",
        ):
            with self.subTest(endereco=endereco):
                self.assertEqual(enderecos_correspondentes(OPCOES, endereco, "Pato Branco", "85504-000"), [PATO_BRANCO])

    def test_accents_and_case_are_ignored_but_nothing_is_inferred(self):
        opcoes = ["R JOSÉ DE ALENCAR, 10 - CENTRO, São José dos Pinhais - PR, 83005000"]
        self.assertEqual(enderecos_correspondentes(opcoes, "r jose de alencar, 10", "Sao Jose dos Pinhais", "83005000"), opcoes)
        # "Rua" is never mapped to "R": no inference, the user chooses.
        self.assertEqual(enderecos_correspondentes(opcoes, "Rua José de Alencar, 10", "São José dos Pinhais", "83005000"), [])
        self.assertEqual(enderecos_correspondentes(opcoes, "R José de Alencar, 10", "Curitiba", "83005000"), [])
        self.assertEqual(enderecos_correspondentes(opcoes, "R José de Alencar, 10", "São José dos Pinhais", "8300500"), [])

    def test_real_ux_lists_of_08_11_2026_pick_one_address(self):
        # Option strings shaped like the real UX lists of the 30-city simulation (fictitious addresses).
        casos = {
            "Vila Alfa": ("R DAS ACACIAS, 100 - SALA 01 - Vila Alfa/PR - CEP 85000-100", "85000-100",
                          ["R DAS ACACIAS, 100 , SALA 01 - Centro, Vila Alfa - PR, 85000100"], 0),
            "Vila Beta": ("R BR do Ipe, 20 - Em Frente Mercado Modelo - Vila Beta/PR - CEP 85000-200", "85000-200",
                          ["R BARAO DO IPE, 20 , SALA 3 - CENTRO, Vila Beta - PR, 85000200",
                           "R Caetê, 150 - Centro, Vila Beta - PR, 85000200",
                           "R BR do Ipe, 20 , Em Frente Mercado Modelo - Centro, Vila Beta - PR, 85000200"], 2),
            "Vila Gama": ("AV Professor Exemplo Netto, 1116 - TERREO - Vila Gama/PR - CEP 85000-300", "85000-300",
                          ["AV Professor Exemplo Netto, 1116 , TERREO - Zona 7, Vila Gama - PR, 85000300",
                           "AV Professor Exemplo Neto, 116 - Zona 7, Vila Gama - PR, 85000300"], 0),
            "Vila Delta": ("AV das Nuvens, 500 - Vila Delta/PR - CEP 85000-400", "85000-400",
                           ["AV das Nuvens, 500 - AER, Vila Delta - PR, 85000400",
                            "AV das Nuvens, 500 - AEROPORTO, Vila Delta - PR, 85000400"], 1),
            "Vila Epsilon": ("R Caeté, 150 - Vila Epsilon/PR - CEP 85000-500", "85000-500",
                             ["R Caeté, 150 - Prado Velho, Vila Epsilon - PR, 85000500",
                              "R Caeté, 150 , SEDE - Prado Velho, Vila Epsilon - PR, 85000500"], 0),
            "Vila Zeta": ("AV Goias, 700 - Sala 9 - Vila Zeta/PR - CEP 85000-600", "85000-600",
                          ["AV Goiás, 700 - Zona de Armazém, Vila Zeta - PR, 85000600",
                           "AV Goias, 700 , Sala 9 - Centro, Vila Zeta - PR, 85000600"], 1),
            "Vila Eta": ("AV Modelo de Souza, 2339 - Vila Eta/PR - CEP 85000-700", "85000-700",
                         ["AV MODELO DE SOUZA, 2339 - CENTRO, Vila Eta - PR, 85000700",
                          "AV Modelo de Souza, 2339 - Centro, Vila Eta - PR, 85000700"], 1),
        }
        for cidade, (endereco, cep, opcoes, certa) in casos.items():
            with self.subTest(cidade=cidade):
                self.assertEqual(enderecos_correspondentes(opcoes, endereco, cidade, cep), [opcoes[certa]])

    def test_two_different_complements_or_neighbourhoods_still_go_to_the_user(self):
        opcoes = ["AV X, 10 , SALA 1 - Centro, Vila Teta - PR, 84500056", "AV X, 10 , SALA 2 - Centro, Vila Teta - PR, 84500056"]
        self.assertEqual(enderecos_correspondentes(opcoes, "AV X, 10 - Vila Teta/PR - CEP 84500-056", "Vila Teta", "84500-056"), [])
        opcoes = ["AV X, 10 - Centro, Vila Teta - PR, 84500056", "AV X, 10 - Vila Nova, Vila Teta - PR, 84500056"]
        self.assertEqual(enderecos_correspondentes(opcoes, "AV X, 10 - Vila Teta/PR - CEP 84500-056", "Vila Teta", "84500-056"), opcoes)


class TicketsUXTests(unittest.TestCase):
    def setUp(self):
        sem_trava = mock.patch.dict(os.environ)
        sem_trava.start()
        self.addCleanup(sem_trava.stop)
        os.environ.pop(ux_chamados.VAR_SEM_ENVIO, None)
        pasta = TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.state = Path(pasta.name)
        self.portal = Portal()
        self.relogio = 10.0
        self.servico = TicketsUX(self.state, self.portal.conectar, clock=lambda: self.relogio)
        self.solicitante = dict(nome="Pessoa Fictícia", email="teste@example.test", telefone="(41) 99999-0000")

    def preparar(self, **alteracoes):
        return self.servico.preparar(**{
            "serial": "abc123", "entrega_endereco": "Av. Tupi, 333 - Bortot - Pato Branco/PR - CEP 85504-000",
            "entrega_cidade": "Pato Branco", "entrega_cep": "85504-000", "entrega_cnpj": "11.222.333/0002-62",
            "arquivo_nome": "Transferencia_ABC123_Curitiba-Pato_Branco.xlsx", "arquivo": b"xlsx", **alteracoes,
        })

    def preparar_transporte(self, **alteracoes):
        return self.servico.preparar_alterar_endereco(**{
            "serial": "abc123", "arquivo_nome": "Transferencia_ABC123_Curitiba-PatoBranco.xlsx", "arquivo": b"xlsx",
            **alteracoes,
        })

    def executar(self, sessao, **alteracoes):
        return self.servico.executar(**{
            "session_id": sessao["session_id"], "serial": "ABC123", "descricao": "Atualizar o endereço do equipamento.",
            "solicitante": self.solicitante, "chamado_interno": "", "enviar": False, "confirmado": False, **alteracoes,
        })

    def historico(self):
        return json.loads((self.state / ux_ticket.HISTORY_NAME).read_text(encoding="utf-8"))

    def test_prepare_picks_the_single_matching_address_and_returns_the_billing_cnpj(self):
        sessao = self.preparar()
        self.assertEqual(sessao["status"], "preparado")
        self.assertEqual(sessao["endereco"], PATO_BRANCO)
        self.assertEqual(sessao["cnpj_faturamento"], client_billing_cnpj())
        self.assertEqual(sessao["cnpj_instalacao"], "11.222.333/0002-62")
        # No local profile file here and the code default is blank: the modal gets empty fields (public repository).
        self.assertEqual(sessao["solicitante"], {"nome": "", "email": "", "telefone": ""})
        self.assertEqual(self.portal.ceps, ["85504-000"])
        self.assertEqual([e for _, e in self.portal.escolhas], [PATO_BRANCO])
        self.assertEqual(self.portal.ceps_escolha, ["85504-000"])  # the adapter can redo the flow from scratch
        self.executar(sessao)
        self.assertEqual(self.portal.ceps_formulario, ["85504-000"])

    def test_prefill_comes_from_the_local_profile_file_and_a_broken_file_gives_blank_fields(self):
        perfil = self.state / ux_chamados.PROFILE_NAME
        perfil.write_text(json.dumps({
            "nome": "Pessoa Exemplo", "email": "nome.exemplo@pr.sebrae.com.br", "telefone": "(41) 90000-0000",
            "ramal": "", "departamento_cargo": "Setor Exemplo / Cargo Exemplo",
        }), encoding="utf-8")
        esperado = {"nome": "Pessoa Exemplo", "email": "nome.exemplo@pr.sebrae.com.br", "telefone": "(41) 90000-0000"}
        self.assertEqual(self.preparar()["solicitante"], esperado)
        self.assertEqual(self.preparar_transporte()["solicitante"], esperado)
        perfil.write_text("{não é json", encoding="utf-8")  # a broken profile never blocks the modal
        self.assertEqual(self.preparar_transporte()["solicitante"], {"nome": "", "email": "", "telefone": ""})

    def test_ambiguous_address_returns_the_list_and_requires_an_exact_choice(self):
        self.portal.opcoes = [PATO_BRANCO, PATO_BRANCO.replace("BORTOT", "BORTOT II")]
        sessao = self.preparar()
        self.assertEqual(sessao["status"], "endereco_ambiguo")
        self.assertIsNone(sessao["endereco"])
        self.assertEqual(self.portal.escolhas, [])
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.executar(sessao)
        self.assertEqual((erro.exception.status, erro.exception.codigo), (409, "endereco_ambiguo"))
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.servico.escolher_endereco(session_id=sessao["session_id"], serial="ABC123", endereco="AV TUPI, 333")
        self.assertEqual(erro.exception.status, 422)
        escolha = self.servico.escolher_endereco(session_id=sessao["session_id"], serial="abc123", endereco=self.portal.opcoes[1])
        self.assertEqual(escolha["status"], "preparado")
        self.assertEqual(self.executar(sessao)["status"], "preenchido")
        self.assertEqual(self.portal.formularios[-1].endereco, self.portal.opcoes[1])

    def test_prepare_validations_never_reach_the_portal(self):
        for alteracoes in (
            {"entrega_cep": "8550400"},
            {"entrega_cep": "85501-000"},  # differs from the CEP inside the unit address
            {"entrega_cnpj": "123"},
            {"arquivo": b"x" * (5 * 1024 * 1024 + 1)},
        ):
            with self.subTest(alteracoes=list(alteracoes)), self.assertRaises(ux_chamados.ErroUX) as erro:
                self.preparar(**alteracoes)
            self.assertEqual(erro.exception.status, 422)
        self.assertEqual(self.portal.ceps, [])

    def test_simulation_fills_the_form_without_writing_history(self):
        sessao = self.preparar()
        resultado = self.executar(sessao, chamado_interno="AB-123")
        self.assertEqual(resultado, {"status": "preenchido", "serial": "ABC123"})
        formulario = self.portal.formularios[-1]
        self.assertEqual(formulario.cnpj_faturamento, client_billing_cnpj())
        self.assertEqual(formulario.cnpj_instalacao, "11.222.333/0002-62")
        self.assertEqual((formulario.nome, formulario.chamado_interno), ("Pessoa Fictícia", "AB-123"))
        self.assertEqual(formulario.arquivo_nome, "Transferencia_ABC123_Curitiba-Pato_Branco.xlsx")
        self.assertEqual(self.portal.envios, 0)
        self.assertFalse((self.state / ux_ticket.HISTORY_NAME).exists())
        self.assertEqual(self.executar(sessao)["status"], "preenchido")  # Simular twice on the same session

    def test_invalid_form_data_is_refused_before_the_portal(self):
        sessao = self.preparar()
        for alteracoes in (
            {"descricao": "Novo endereço: [preencher]"},
            {"descricao": "Endereço novo:"},
            {"descricao": "   "},
            {"descricao": "x" * 2501},
            {"solicitante": {**self.solicitante, "telefone": " "}},
            {"chamado_interno": "12345678901"},
        ):
            with self.subTest(alteracoes=list(alteracoes)), self.assertRaises(ux_chamados.ErroUX) as erro:
                self.executar(sessao, **alteracoes)
            self.assertEqual(erro.exception.status, 422)
            self.assertNotIn("preencher", str(erro.exception))
        self.assertEqual(self.portal.formularios, [])

    def test_real_send_barriers(self):
        sessao = self.preparar()
        for alteracoes, mensagem in (
            ({"enviar": True}, "confirmação"),
            ({"enviar": True, "confirmado": True, "serial": "BRM551RN1Y"}, "BRM551RN1Y"),
        ):
            with self.subTest(mensagem=mensagem), self.assertRaises(ux_chamados.ErroUX) as erro:
                self.executar(sessao, **alteracoes)
            self.assertEqual(erro.exception.status, 422)
        os.environ[ux_chamados.VAR_SEM_ENVIO] = "1"
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.executar(sessao, enviar=True, confirmado=True)
        self.assertEqual(erro.exception.status, 422)
        self.assertEqual(self.portal.formularios, [])
        self.assertEqual(self.portal.envios, 0)
        del os.environ[ux_chamados.VAR_SEM_ENVIO]
        self.assertEqual(self.executar(sessao)["status"], "preenchido")  # simulation keeps working

    def test_confirmed_send_records_only_the_minimal_history_and_closes_the_tab(self):
        sessao = self.preparar()
        resultado = self.executar(sessao, enviar=True, confirmado=True)
        self.assertEqual(resultado, {"status": "enviado", "serial": "ABC123", "ticket": "987654"})
        self.assertEqual(self.portal.envios, 1)
        self.assertEqual(len(self.portal.fechadas), 1)
        [registro] = self.historico()
        self.assertEqual(set(registro), {"serie", "data", "ticket", "estado"})
        self.assertEqual((registro["serie"], registro["ticket"], registro["estado"]), ("ABC123", "987654", "enviado"))
        texto = (self.state / ux_ticket.HISTORY_NAME).read_text(encoding="utf-8")
        for dado in ("Pessoa", "11.222", "TUPI", "Atualizar"):
            self.assertNotIn(dado, texto)
        with self.assertRaises(ux_chamados.ErroUX):
            self.executar(sessao, enviar=True, confirmado=True)  # the session is gone: never clicks twice
        self.assertEqual(self.preparar()["ultimo_envio"]["ticket"], "987654")

    def test_uncertain_send_requires_manual_check_before_the_next_preparation(self):
        self.portal.falhar_envio = True
        sessao = self.preparar()
        resultado = self.executar(sessao, enviar=True, confirmado=True)
        self.assertEqual(resultado["status"], "incerto")
        self.assertEqual(self.portal.envios, 1)
        self.assertEqual(len(self.portal.fechadas), 1)
        self.assertEqual(self.historico()[0]["estado"], "incerto")
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.preparar()
        self.assertEqual((erro.exception.status, erro.exception.codigo), (409, "envio_incerto"))
        self.assertEqual(self.preparar(conferido=True)["status"], "preparado")
        [registro] = self.historico()
        self.assertEqual(registro["estado"], "incerto")
        self.assertIn("conferido_em", registro)

    def test_uncertain_send_logs_only_the_exception_type(self):
        def enviar(aba, antes_do_clique):
            antes_do_clique()
            raise TimeoutError("SEGREDO-123")

        with mock.patch.object(self.portal, "enviar", side_effect=enviar):
            with self.assertLogs(ux_ticket.logger, level="WARNING") as capturado:
                self.assertEqual(self.executar(self.preparar(), enviar=True, confirmado=True)["status"], "incerto")
        saida = "\n".join(capturado.output)
        self.assertIn("TimeoutError", saida)
        self.assertNotIn("SEGREDO-123", saida)

    def test_failure_before_the_click_is_not_uncertain_and_keeps_the_session(self):
        self.portal.falhar_antes = True
        sessao = self.preparar()
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.executar(sessao, enviar=True, confirmado=True)
        self.assertEqual(erro.exception.codigo, "ux_tentativas_esgotadas")
        self.assertEqual(self.portal.envios, 0)
        self.assertEqual(self.portal.fechadas, [])
        self.assertFalse((self.state / ux_ticket.HISTORY_NAME).exists())
        self.portal.falhar_antes = False
        self.assertEqual(self.executar(sessao, enviar=True, confirmado=True)["status"], "enviado")  # same session

    def test_pending_uncertain_send_blocks_the_click_without_a_new_record(self):
        sessao = self.preparar()
        (self.state / ux_ticket.HISTORY_NAME).write_text(json.dumps([
            {"serie": "ABC123", "data": "2026-11-07T10:00:00-03:00", "ticket": None, "estado": "incerto"},
        ]), encoding="utf-8")
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.executar(sessao, enviar=True, confirmado=True)
        self.assertEqual(erro.exception.codigo, "envio_incerto")
        self.assertEqual(self.portal.envios, 0)
        self.assertEqual(len(self.historico()), 1)

    def test_alterar_endereco_session_keeps_the_workbook_without_cnpj_or_internal_number(self):
        sessao = self.preparar_transporte()
        self.assertEqual((sessao["status"], sessao["tipo"], sessao["serial"]), ("preparado", ux_ticket.TIPO_ENDERECO, "ABC123"))
        self.assertEqual(sessao["arquivo"], "Transferencia_ABC123_Curitiba-PatoBranco.xlsx")
        self.assertNotIn("cnpj_faturamento", sessao)
        self.assertEqual(self.portal.ceps, [])  # no Meus Endereços / CEP step
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.servico.escolher_endereco(session_id=sessao["session_id"], serial="ABC123", endereco=PATO_BRANCO)
        self.assertEqual(erro.exception.status, 422)
        self.executar(sessao, chamado_interno="12345678")
        formulario = self.portal.formularios[-1]
        # Anexo do Excel no ticket Transporte: pedido do usuário de 09/12/2026.
        self.assertEqual(
            (formulario.tipo, formulario.chamado_interno, formulario.arquivo_nome, formulario.arquivo),
            (ux_ticket.TIPO_ENDERECO, "", "Transferencia_ABC123_Curitiba-PatoBranco.xlsx", b"xlsx"),
        )

    def test_alterar_endereco_refuses_an_empty_or_too_big_workbook_before_the_portal(self):
        for arquivo, mensagem in ((b"", "A planilha gerada veio vazia."),
                                  (b"x" * (ux_ticket.ANEXO_MAX + 1), "A planilha gerada passa de 5 MB, o limite de anexo do UX.")):
            with self.subTest(tamanho=len(arquivo)), self.assertRaises(ux_chamados.ErroUX) as erro:
                self.preparar_transporte(arquivo=arquivo)
            self.assertEqual((erro.exception.status, str(erro.exception)), (422, mensagem))
        self.assertEqual(self.portal.abas, {})

    def test_alterar_endereco_keeps_the_real_send_gates(self):
        sessao = self.preparar_transporte(serial="BRM551RN1Y")
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.executar(sessao, serial="BRM551RN1Y", enviar=True, confirmado=True)
        self.assertEqual((erro.exception.status, str(erro.exception)), (422, ux_chamados.MSG_SERIE_TESTE))
        sessao = self.preparar_transporte()
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.executar(sessao, enviar=True, confirmado=False)
        self.assertEqual((erro.exception.status, str(erro.exception)), (422, "O envio real do ticket exige confirmação."))
        with mock.patch.dict(os.environ, {ux_chamados.VAR_SEM_ENVIO: "1"}), self.assertRaises(ux_chamados.ErroUX) as erro:
            self.executar(sessao, enviar=True, confirmado=True)
        self.assertEqual((erro.exception.status, str(erro.exception)), (422, ux_chamados.MSG_SEM_ENVIO))
        self.assertEqual(self.portal.envios, 0)
        resultado = self.executar(sessao, enviar=True, confirmado=True)
        self.assertEqual((resultado["status"], self.portal.envios), ("enviado", 1))

    def test_cancel_and_expiry_close_the_session_tab(self):
        primeira = self.preparar()
        self.servico.cancelar(primeira["session_id"])
        self.assertEqual(len(self.portal.fechadas), 1)
        with self.assertRaises(ux_chamados.ErroUX):
            self.servico.cancelar(primeira["session_id"])
        segunda = self.preparar()
        self.relogio += ux_ticket.SESSION_TTL
        with self.assertRaises(ux_chamados.ErroUX) as erro:
            self.executar(segunda)
        self.assertEqual(erro.exception.status, 409)
        self.assertEqual(len(self.portal.fechadas), 2)


class RouterTests(unittest.TestCase):
    def setUp(self):
        sem_trava = mock.patch.dict(os.environ)
        sem_trava.start()
        self.addCleanup(sem_trava.stop)
        os.environ.pop(ux_chamados.VAR_SEM_ENVIO, None)
        pasta = TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.portal = Portal()
        self.state = Path(pasta.name)
        self.servico = TicketsUX(self.state, self.portal.conectar)
        app = FastAPI()
        app.include_router(ux_ticket_router.create_ux_ticket_router(self.servico, lambda: Path("modelo.xlsx")))
        self.client = TestClient(app)
        planilha = mock.patch.object(
            ux_ticket_router, "gerar_planilha_transferencia_bytes", return_value=("Transferencia_ABC123_A-B.xlsx", b"xlsx"),
        )
        self.gerar = planilha.start()
        self.addCleanup(planilha.stop)
        self.corpo = {
            "serial": "ABC123", "entrega_cidade": "Pato Branco", "entrega_cnpj": "11.222.333/0002-62",
            "entrega_endereco": "Av. Tupi, 333 - Bortot - Pato Branco/PR - CEP 85504-000", "entrega_contato": "Pessoa",
            "entrega_cep": "85504-000",
        }

    def enviar(self, sessao, **alteracoes):
        return self.client.post("/api/ux/gerar-ticket/enviar", json={
            "session_id": sessao["session_id"], "serial": "ABC123", "descricao": "Atualizar endereço.",
            "solicitante": {"nome": "Pessoa", "email": "p@example.test", "telefone": "41999990000"}, **alteracoes,
        })

    def test_default_solicitante_route_is_blank_without_a_profile_and_serves_the_local_profile_without_touching_chrome(self):
        resposta = self.client.get("/api/ux/gerar-ticket/solicitante")
        self.assertEqual(resposta.status_code, 200)
        self.assertEqual(resposta.json(), {"nome": "", "email": "", "telefone": ""})
        (self.state / ux_chamados.PROFILE_NAME).write_text(json.dumps({
            "nome": "Pessoa Exemplo", "email": "nome.exemplo@pr.sebrae.com.br", "telefone": "(41) 90000-0000",
            "ramal": "", "departamento_cargo": "Setor Exemplo / Cargo Exemplo",
        }), encoding="utf-8")
        resposta = self.client.get("/api/ux/gerar-ticket/solicitante")
        self.assertEqual(
            resposta.json(), {"nome": "Pessoa Exemplo", "email": "nome.exemplo@pr.sebrae.com.br", "telefone": "(41) 90000-0000"},
        )
        self.assertEqual(self.portal.abas, {})  # the route never opens the portal

    def test_routes_prepare_simulate_and_cancel(self):
        resposta = self.client.post("/api/ux/gerar-ticket/preparar", json=self.corpo)
        self.assertEqual(resposta.status_code, 200, resposta.text)
        sessao = resposta.json()
        self.assertEqual((sessao["status"], sessao["arquivo"]), ("preparado", "Transferencia_ABC123_A-B.xlsx"))
        self.assertEqual(self.gerar.call_args.args[1], Path("modelo.xlsx"))
        self.assertEqual(self.enviar(sessao).json()["status"], "preenchido")
        self.assertEqual(self.enviar(sessao, enviar="true", confirmado=True).status_code, 422)  # strict booleans
        self.assertEqual(self.enviar(sessao, chamado_interno="12345678901").status_code, 422)
        self.assertEqual(self.enviar(sessao, solicitante={"nome": "", "email": "p@example.test", "telefone": "1"}).status_code, 422)
        resposta = self.client.post("/api/ux/gerar-ticket/cancelar", json={"session_id": sessao["session_id"]})
        self.assertEqual(resposta.json(), {"status": "cancelado"})

    def test_alterar_endereco_route_builds_the_workbook_and_attaches_it_to_the_session(self):
        corpo = {campo: valor for campo, valor in self.corpo.items() if campo != "entrega_cep"}
        resposta = self.client.post("/api/ux/gerar-ticket/preparar-alterar-endereco", json=corpo)
        self.assertEqual(resposta.status_code, 200, resposta.text)
        sessao = resposta.json()
        self.assertEqual((sessao["status"], sessao["tipo"], sessao["arquivo"]),
                         ("preparado", "endereco", "Transferencia_ABC123_A-B.xlsx"))
        self.gerar.assert_called_once()
        self.assertEqual(self.gerar.call_args.args[0].entrega_contato, "Pessoa")
        self.assertEqual(self.gerar.call_args.args[1], Path("modelo.xlsx"))
        texto = (
            "Prezados,\n\nSolicito alteração do endereço do equipamento da Unidade de "
            "Curitiba/PR para Pato Branco/PR."
        )
        self.assertEqual(self.enviar(sessao, descricao=texto).json()["status"], "preenchido")
        formulario = self.portal.formularios[-1]
        self.assertEqual((formulario.descricao, formulario.tipo), (texto, "endereco"))
        self.assertEqual((formulario.arquivo_nome, formulario.arquivo), ("Transferencia_ABC123_A-B.xlsx", b"xlsx"))
        self.assertEqual(self.client.post(
            "/api/ux/gerar-ticket/preparar-alterar-endereco", json={**corpo, "conferido": "true"},
        ).status_code, 422)  # strict boolean

    def test_alterar_endereco_route_refuses_missing_workbook_fields_before_opening_the_portal(self):
        corpo = {campo: valor for campo, valor in self.corpo.items() if campo != "entrega_cep"}
        sem_contato = {campo: valor for campo, valor in corpo.items() if campo != "entrega_contato"}
        self.assertEqual(self.client.post("/api/ux/gerar-ticket/preparar-alterar-endereco", json=sem_contato).status_code, 422)
        self.assertEqual(self.client.post(
            "/api/ux/gerar-ticket/preparar-alterar-endereco", json={"serial": "ABC123"},
        ).status_code, 422)  # the old série-only body
        self.gerar.assert_not_called()
        mensagem = 'Preencha o campo obrigatório "Celular" para gerar a planilha oficial.'
        self.gerar.side_effect = HTTPException(status_code=422, detail=mensagem)
        resposta = self.client.post("/api/ux/gerar-ticket/preparar-alterar-endereco", json=corpo)
        self.assertEqual((resposta.status_code, resposta.json()["detail"]), (422, mensagem))
        self.assertEqual(self.portal.abas, {})  # no UX tab was opened

    def test_alterar_endereco_route_refuses_extra_fields_and_control_characters_in_the_serie(self):
        # Same guards as SeriePayload (routers/ux_chamados.py): unknown field or a série with a control character is 422.
        corpo = {campo: valor for campo, valor in self.corpo.items() if campo != "entrega_cep"}
        for nome, invalido in (("campo a mais", {**corpo, "inesperado": "x"}), ("BEL na série", {**corpo, "serial": "ABC\u0007123"})):
            with self.subTest(nome):
                resposta = self.client.post("/api/ux/gerar-ticket/preparar-alterar-endereco", json=invalido)
                self.assertEqual(resposta.status_code, 422, resposta.text)
        self.gerar.assert_not_called()
        self.assertEqual(self.portal.abas, {})  # no UX tab was opened

    def test_transport_request_text_is_accepted_as_the_ticket_description_unchanged(self):
        # Default Registro of "Gerar ticket no UX" = the F2 "Texto para Transporte" (montarTextoSolicitacaoTransporte).
        texto = (
            "Prezados,\n\nSolicito o transporte do equipamento da unidade do Sebrae de Curitiba/PR para a unidade do Sebrae"
            " de Pato Branco/PR\n\nO transporte dos equipamentos é previsto em edital e de responsabilidade da Simpress.\n\n"
            "Endereço para Retirada: Rua Fictícia, 1 - Centro - Curitiba/PR\n"
            "Endereço para Entrega: Av. Tupi, 333 - Bortot - Pato Branco/PR - CEP 85504-000"
        )
        sessao = self.client.post("/api/ux/gerar-ticket/preparar", json=self.corpo).json()
        resposta = self.enviar(sessao, descricao=texto)
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.json()["status"], "preenchido")
        self.assertEqual(self.portal.formularios[-1].descricao, texto)
        # Without the delivery address the text ends in ":" and stays blocked, as in the modal.
        self.assertEqual(self.enviar(sessao, descricao=texto.split("\nEndereço para Entrega")[0] + "\nEndereço para Entrega:").status_code, 422)

    def test_test_series_real_send_is_refused_with_422(self):
        sessao = self.client.post("/api/ux/gerar-ticket/preparar", json={**self.corpo, "serial": "BRM551RN1Y"}).json()
        resposta = self.enviar(sessao, serial="BRM551RN1Y", enviar=True, confirmado=True)
        self.assertEqual(resposta.status_code, 422)
        self.assertEqual(self.portal.envios, 0)

    def test_unexpected_playwright_error_becomes_plain_message_and_logs_only_the_class(self):
        def falhar(*_args):
            raise RuntimeError("selector input#nome value=Pessoa CNPJ 11.222.333/0002-62")
        self.portal.preparar = falhar
        with self.assertLogs("routers.ux_chamados", level=logging.WARNING) as logs:
            resposta = self.client.post("/api/ux/gerar-ticket/preparar", json=self.corpo)
        self.assertEqual(resposta.status_code, 503)
        self.assertEqual(resposta.json()["codigo"], "ux_falha")
        self.assertNotIn("11.222", resposta.text + "".join(logs.output))
        self.assertEqual(logs.output, ["WARNING:routers.ux_chamados:UX: RuntimeError"])

    def test_busy_chrome_and_unavailable_chrome_keep_their_status(self):
        for status, codigo in ((409, None), (503, "chrome_indisponivel")):
            @contextmanager
            def ocupado():
                raise ux_chamados.ErroUX(status, "Chrome", codigo=codigo)
                yield
            self.servico._conectar = ocupado
            resposta = self.client.post("/api/ux/gerar-ticket/preparar", json=self.corpo)
            self.assertEqual((resposta.status_code, resposta.json()["codigo"]), (status, codigo))


if __name__ == "__main__":
    unittest.main()
