import base64
import io
import json
import tempfile
import threading
import unittest
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from pydantic import ValidationError

from core.errors import DomainBusyError, DomainConflictError, DomainError
from core.integrity import FileBusyError, lock_paths
from domains import os_marcas_finalizacao as marcas
from domains import sebrae_finalizacao as fin
from domains import sebrae_dashboard_gravacao, sebrae_novos, sebrae_vinculos
from domains.assistant_api import SimpressApi, asgi_transport
from domains.sebrae_chamados import ChamadoSoftExpert
from routers.sebrae_dashboard import FichaPayload, SebraeDashboardServices, create_sebrae_dashboard_router
from tests.test_sebrae_dashboard_gravacao import _trocar_na_folha, linha_xml, montar, partes_de, texto

A, B, C = "UTIC-2026-0001", "UTIC-2026-0002", "UTIC-2026-0003"
PDF = b"%PDF-1.4\n%fake\n"
R_USUARIO = "30/10/2026 14:05"
R_1405 = r'<c r="R\d+"[^>]*><v>46325\.586'
ATUALIZAR = "/api/sebrae/dashboard/atualizar"
FINALIZAR = "/api/sebrae/finalizar-softexpert"
REENVIAR = "/api/sebrae/dashboard/pendente/reenviar"


class FichaPayloadTest(unittest.TestCase):
    def test_post_reenvio_bloqueia_aviso_legado_antes_de_gravar_job(self):
        raiz = Path(tempfile.mkdtemp())
        caminhos = sebrae_novos.caminhos_padrao(raiz)
        fin.gravar_resultado(raiz, {"sharepoint": {"falhou": False, "limpeza_pendente": True}})
        runner = RunnerFalso()
        router = create_sebrae_dashboard_router(SebraeDashboardServices(
            caminhos=lambda: caminhos, max_upload_bytes=lambda: 1024, registros=lambda: [],
            relatorio_chamados=lambda: None, runner=lambda: runner,
        ))
        post = next(route.endpoint for route in router.routes if route.path == REENVIAR)
        with self.assertRaises(DomainConflictError):
            post()
        self.assertFalse(fin.caminho_job(raiz).exists())
        self.assertEqual(runner.iniciadas, [])

    def test_recusa_campos_incompativeis_com_o_cartao_sem_coagir_valores(self):
        for ficha in ({"detalhes": "texto"}, {"fatos": {}}, {"detalhes": [None]},
                      {"fatos": [["rótulo"]]}, {"detalhes": [["rótulo", 4]]},
                      {"titulo": {}}, {"solicitante": []}, {"manuais": []}, {"manuais": {"A": {}}}):
            with self.subTest(ficha=ficha), self.assertRaises(ValidationError):
                FichaPayload(ficha=ficha)

    def test_aceita_ficha_parcial_e_pares_textuais(self):
        ficha = {"titulo": "Teclado", "detalhes": [["Descrição", "Travando"]], "manuais": {"A": "CLIENTE"}}
        self.assertEqual(FichaPayload(ficha=ficha).ficha, ficha)


class RunnerFalso:
    def __init__(self):
        self.iniciadas = []
        self.erro = None
        self.estado = {"estado": "livre"}

    def start(self, rotina, numero=""):
        if self.erro is not None:
            raise self.erro
        self.iniciadas.append(f"{rotina}:{numero}" if numero else rotina)
        return {"estado": "em_andamento", "rotina": rotina}

    def state(self):
        return self.estado


class RecuperacaoEnvioTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        caminhos = sebrae_novos.caminhos_padrao(self.dir)
        self.runner = RunnerFalso()
        self.router = create_sebrae_dashboard_router(SebraeDashboardServices(
            caminhos=lambda: caminhos, max_upload_bytes=lambda: 1024, registros=lambda: [],
            relatorio_chamados=lambda: None, runner=lambda: self.runner,
        ))
        sebrae_novos.salvar_existentes(caminhos.existentes, [], "Dashboard.xlsx", sha256="a" * 64)
        self.envio = fin.preparar_envio(self.dir, b"snapshot")
        fin.marcar_envio_incerto(self.dir, self.envio)

    def endpoint(self, path):
        return next(route.endpoint for route in self.router.routes if route.path == path)

    def test_rota_recusa_stale_worker_ativo_e_libera_so_por_declaracao_explicita(self):
        from routers.sebrae_dashboard import RecuperacaoEnvioPayload
        recuperar = self.endpoint("/api/sebrae/dashboard/envio/recuperar")
        def payload(envio):
            return RecuperacaoEnvioPayload(envio_id=envio, acao="declarar_nao_enviado", confirmacao="CONFIRMO NAO APLICADO")
        with self.assertRaises(DomainConflictError):
            recuperar(payload("a" * 32))
        self.runner.estado = {"estado": "em_andamento", "rotina": "enviar"}
        with self.assertRaises(DomainConflictError):
            recuperar(payload(self.envio))
        self.runner.estado = {"estado": "livre"}
        resposta = recuperar(payload(self.envio))
        self.assertEqual(json.loads(resposta.body)["status"], "falhou")
        self.assertEqual(self.runner.iniciadas, [])
        self.assertFalse(fin.caminho_job(self.dir).exists())

    def test_snapshot_local_exige_id_atual_e_hash_intacto(self):
        baixar = self.endpoint("/api/sebrae/dashboard/envio/{envio_id}/snapshot")
        self.assertEqual(baixar(self.envio).body, b"snapshot")
        with self.assertRaises(DomainConflictError):
            baixar("a" * 32)
        fin.snapshot_envio(self.dir, self.envio).write_bytes(b"alterado")
        with self.assertRaises(DomainConflictError):
            baixar(self.envio)

    def test_reenvio_separado_da_snapshot_nao_consulta_fila_e_exige_id_hash_e_clique(self):
        from routers.sebrae_dashboard import ReenvioSnapshotPayload
        sha = fin.ler_envio(self.dir)["sha256"]
        fin.recuperar_envio(self.dir, self.envio, "declarar_nao_enviado", confirmacao="CONFIRMO NAO APLICADO")
        enviar = self.endpoint("/api/sebrae/dashboard/envio/reenviar-snapshot")
        with self.assertRaises(DomainError):
            enviar(ReenvioSnapshotPayload(envio_id=self.envio, sha256=sha))
        with self.assertRaises(DomainConflictError):
            enviar(ReenvioSnapshotPayload(envio_id="a" * 32, sha256=sha, confirmado=True))
        self.runner.estado = {"estado": "em_andamento"}
        with self.assertRaises(DomainConflictError):
            enviar(ReenvioSnapshotPayload(envio_id=self.envio, sha256=sha, confirmado=True))
        self.runner.estado = {"estado": "livre"}
        with patch.object(fin, "pendente_mais_recente", side_effect=AssertionError("não consultar fila")):
            self.assertEqual(enviar(ReenvioSnapshotPayload(envio_id=self.envio, sha256=sha, confirmado=True)).status_code, 202)
        job = fin.consumir_job(self.dir)
        self.assertEqual((job["acao"], job["envio_id"], job["sha256"]), ("reenviar_snapshot", self.envio, sha))


class FinalizarBase(unittest.TestCase):
    com_runner = True

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.caminhos = sebrae_novos.caminhos_padrao(self.dir)
        self.limite = 10 * 1024 * 1024
        self.runner = RunnerFalso()
        app = FastAPI()

        @app.exception_handler(DomainError)
        async def erro(_request, error):
            return JSONResponse({"detail": error.detail}, status_code=error.status_code)

        app.include_router(create_sebrae_dashboard_router(SebraeDashboardServices(
            caminhos=lambda: self.caminhos, max_upload_bytes=lambda: self.limite, registros=lambda: [],
            relatorio_chamados=lambda: {"chamados": []}, runner=(lambda: self.runner) if self.com_runner else None,
            **self.servicos_extras(),
        )))
        self.app = app
        self.cliente = TestClient(app)

    def servicos_extras(self):
        return {}

    def post(self, url, **kwargs):
        if url in ("/api/sebrae/dashboard/atualizar", "/api/sebrae/finalizar-softexpert", "/api/sebrae/dashboard/conflitos") and isinstance(kwargs.get("json"), dict):
            atual = sebrae_novos.ler_existentes(self.caminhos.existentes)
            kwargs["json"].setdefault("versao_importacao", atual["versao"] if atual else "")
        if url == FINALIZAR and isinstance(kwargs.get("json"), dict) and "numero" in kwargs["json"]:
            kwargs["json"].setdefault("encerramento", R_USUARIO)  # regra de 24/11/2026: sem R digitado não finaliza; "" pede o 422
        return self.cliente.post(url, **kwargs)

    def importar(self, conteudo=None):
        conteudo = montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO")) if conteudo is None else conteudo
        resposta = self.post("/api/sebrae/dashboard", files={"file": ("Dashboard.xlsx", conteudo, "application/octet-stream")})
        self.assertEqual(resposta.status_code, 200, resposta.text)

    def descrever(self, *numeros):
        for numero in numeros:
            fin.definir_descricao(self.dir, numero, f"feito {numero}")

    def job(self):
        return fin.consumir_job(self.dir)


class DescricaoEAnexoTest(FinalizarBase):
    def setUp(self):
        super().setUp()
        self.importar()

    def put(self, numero, texto):
        return self.cliente.put(f"/api/sebrae/chamados/{numero}/finalizacao", json={"descricao_finalizacao": texto})

    def test_ficha_enviada_pela_api_e_mascarada_antes_de_persistir(self):
        resposta = self.cliente.put(f"/api/sebrae/chamados/{A}/ficha", json={"ficha": {"titulo": "password é Segredo123", "valores": {"A": "=1+1"}}})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        salvo = fin.ler_estado(self.dir)[A]["ficha"]
        self.assertNotIn("Segredo123", salvo["titulo"])
        self.assertEqual(salvo["valores"]["A"], "'=1+1")

    def test_descricao_fica_guardada_e_aparece_no_estado_do_chamado(self):
        resposta = self.put(A, "Troquei o cabo")
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.json()["descricao_finalizacao"], "Troquei o cabo")
        abertos = {a["numero"]: a for a in self.cliente.get("/api/sebrae/novos").json()["importado"]["abertos"]}
        self.assertEqual(abertos[A]["softexpert"]["descricao_finalizacao"], "Troquei o cabo")
        self.assertEqual(abertos[B]["softexpert"], {"descricao_finalizacao": "", "descricao_definida": False, "descricao_editada": "", "pdf": None, "finalizacao": None})
        self.assertEqual(self.put(A, "").json()["descricao_finalizacao"], "")

    def test_descricao_apagada_conta_como_definida_e_so_o_campo_ausente_nao(self):
        # a tela só aplica "Revisado." (API SEBRAE) quando descricao_definida é False; apagar a descrição não pode reabrir isso
        self.assertIs(fin.publico(None)["descricao_definida"], False)
        self.assertIs(self.put(A, "Revisado.").json()["descricao_definida"], True)
        self.assertIs(self.put(A, "").json()["descricao_definida"], True)
        abertos = {a["numero"]: a for a in self.cliente.get("/api/sebrae/novos").json()["importado"]["abertos"]}
        self.assertEqual((abertos[A]["softexpert"]["descricao_finalizacao"], abertos[A]["softexpert"]["descricao_definida"]), ("", True))
        self.assertIs(abertos[B]["softexpert"]["descricao_definida"], False)
        self.assertIs(self.post(f"/api/sebrae/chamados/{B}/anexo", files={"file": ("laudo.pdf", PDF, "application/pdf")}).json()["descricao_definida"], False)  # só PDF não define descrição

    def test_descricao_recusa_texto_grande_chamado_fechado_numero_ruim_e_campo_extra(self):
        self.assertEqual(self.put(A, "x" * 4001).status_code, 422)
        self.assertEqual(self.put(C, "x").status_code, 422)  # FINALIZADO no Dashboard: não está entre os abertos
        self.assertEqual(self.put("UTIC-2026-9999", "x").status_code, 422)
        self.assertEqual(self.put("abc", "x").status_code, 422)
        extra = self.cliente.put(f"/api/sebrae/chamados/{A}/finalizacao", json={"descricao_finalizacao": "x", "z": 1})
        self.assertEqual(extra.status_code, 422)
        self.assertEqual(fin.ler_estado(self.dir), {})

    def put_descricao(self, numero, texto):
        return self.cliente.put(f"/api/sebrae/chamados/{numero}/descricao", json={"descricao": texto})

    def test_descricao_editada_antigo_lido_vale_na_leitura_e_restaurar_volta_ao_original(self):
        sebrae_novos.salvar_antigo(sebrae_novos.caminho_antigos(self.caminhos), ChamadoSoftExpert(A, "Titulo", "Texto lido", "Maria"))
        resposta = self.put_descricao(A, "Texto lido CPF 123.456.789-09 senha: abc123 e mais info")
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertNotIn("123.456.789-09", resposta.json()["descricao"])  # mascarado ao salvar
        abertos = {a["numero"]: a for a in self.cliente.get("/api/sebrae/novos").json()["importado"]["abertos"]}
        self.assertEqual(abertos[A]["leitura_softexpert"]["descricao"], resposta.json()["descricao"])
        self.assertEqual(abertos[A]["softexpert"]["descricao_editada"], resposta.json()["descricao"])
        self.assertEqual(abertos[B]["softexpert"]["descricao_editada"], "")
        restaurada = self.put_descricao(A, "  ")
        self.assertEqual((restaurada.json()["descricao"], restaurada.json()["descricao_editada"]), ("Texto lido", ""))
        abertos = {a["numero"]: a for a in self.cliente.get("/api/sebrae/novos").json()["importado"]["abertos"]}
        self.assertEqual(abertos[A]["leitura_softexpert"]["descricao"], "Texto lido")

    def test_descricao_editada_novo_vira_a_coluna_h_da_linha_nova(self):
        novo = "UTIC-2026-0009"
        sebrae_novos.salvar_novos(self.caminhos.novos, [ChamadoSoftExpert(novo, "T", "Original", "Joao")], [], 0, {})
        self.assertEqual(self.put_descricao(novo, "Original + detalhe").json()["descricao"], "Original + detalhe")
        formulario = {f["numero"]: f for f in self.cliente.get("/api/sebrae/novos").json()["novos"]["formulario"]}
        self.assertEqual(formulario[novo]["linha"]["H"], "Original + detalhe")
        self.assertEqual(self.put_descricao(novo, "").json()["descricao"], "Original")

    def test_descricao_editada_recusa_texto_grande_chamado_fechado_numero_ruim_e_campo_extra(self):
        self.assertEqual(self.put_descricao(A, "x" * (fin.MAX_DESCRICAO * 2 + 1)).status_code, 422)
        self.assertEqual(self.put_descricao(C, "x").status_code, 422)  # FINALIZADO no Dashboard
        self.assertEqual(self.put_descricao("UTIC-2026-9999", "x").status_code, 422)
        self.assertEqual(self.put_descricao("abc", "x").status_code, 422)
        extra = self.cliente.put(f"/api/sebrae/chamados/{A}/descricao", json={"descricao": "x", "z": 1})
        self.assertEqual(extra.status_code, 422)
        self.assertEqual(fin.ler_estado(self.dir), {})

    def anexo(self, nome="laudo.pdf", dados=PDF, numero=A):
        return self.post(f"/api/sebrae/chamados/{numero}/anexo", files={"file": (nome, dados, "application/pdf")})

    def test_anexo_pdf_e_guardado_substituido_e_removido(self):
        resposta = self.anexo()
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.json()["pdf"], {"nome": "laudo.pdf", "tamanho": len(PDF)})
        self.assertEqual(fin.dados_para_finalizar(self.dir, A)[1].read_bytes(), PDF)
        self.anexo("outro.pdf", PDF + b"1")
        self.assertEqual(fin.dados_para_finalizar(self.dir, A)[1].name, "outro.pdf")
        apagado = self.cliente.delete(f"/api/sebrae/chamados/{A}/anexo")
        self.assertEqual(apagado.status_code, 200)
        self.assertIsNone(apagado.json()["pdf"])
        self.assertIsNone(fin.dados_para_finalizar(self.dir, A)[1])

    def test_anexo_recusa_assinatura_extensao_vazio_tamanho_e_chamado_fechado(self):
        self.assertEqual(self.anexo(dados=b"MZ not a pdf").status_code, 422)
        self.assertEqual(self.anexo("a.txt").status_code, 422)
        self.assertEqual(self.anexo(dados=b"").status_code, 422)
        self.assertEqual(self.anexo(numero=C).status_code, 422)
        self.limite = 8
        self.assertEqual(self.anexo().status_code, 413)
        self.assertIsNone(fin.dados_para_finalizar(self.dir, A)[1])

    def test_remocao_pdf_503_informa_estado_persistido_e_retry_preserva_pdf_novo(self):
        self.anexo()
        antigo = fin.dados_para_finalizar(self.dir, A)[1]
        url = f"/api/sebrae/chamados/{A}/anexo"
        with patch.object(fin.shutil, "rmtree", side_effect=PermissionError("ocupado")):
            resposta = self.cliente.delete(url)
        self.assertEqual(resposta.status_code, 503, resposta.text)
        dados = resposta.json()
        self.assertEqual(dados.get("numero"), A)
        self.assertIsNone(dados["pdf"])
        self.assertIs(dados["pdf_remocao_pendente"], True)
        self.assertIn("pendente", dados["detail"])
        self.assertEqual(resposta.headers["cache-control"], "no-store")
        self.assertNotIn("pdf", fin.ler_estado(self.dir)[A])
        self.assertTrue(antigo.exists())

        self.anexo("novo.pdf", PDF + b"novo")
        novo = fin.dados_para_finalizar(self.dir, A)[1]
        with patch.object(fin.shutil, "rmtree", side_effect=PermissionError("ocupado")):
            retry = self.cliente.delete(url + "?somente_pendentes=true")
        self.assertEqual(retry.status_code, 503, retry.text)
        self.assertEqual(retry.json()["pdf"], {"nome": "novo.pdf", "tamanho": len(PDF + b"novo")})
        self.assertIs(retry.json()["pdf_remocao_pendente"], True)
        concluido = self.cliente.delete(url + "?somente_pendentes=true")
        self.assertEqual(concluido.status_code, 200, concluido.text)
        self.assertEqual(concluido.json()["pdf"]["nome"], "novo.pdf")
        self.assertNotIn("pdf_remocao_pendente", concluido.json())
        self.assertFalse(antigo.exists())
        self.assertEqual(novo.read_bytes(), PDF + b"novo")

    def test_remocao_pdf_503_sem_pedido_persistido_nao_inventa_estado(self):
        self.anexo()
        with patch.object(fin, "remover_pdf", side_effect=DomainBusyError("estado indisponível")):
            resposta = self.cliente.delete(f"/api/sebrae/chamados/{A}/anexo")
        self.assertEqual(resposta.status_code, 503)
        self.assertEqual(resposta.json(), {"detail": "estado indisponível"})
        self.assertEqual(fin.dados_para_finalizar(self.dir, A)[1].read_bytes(), PDF)

    def test_nome_com_pasta_nunca_sai_da_pasta_do_chamado(self):
        resposta = self.anexo("../../../fora.pdf")
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.json()["pdf"]["nome"], "fora.pdf")
        caminho = fin.dados_para_finalizar(self.dir, A)[1]
        self.assertIn(fin.pasta_anexos(self.dir, A).resolve(), caminho.resolve().parents)
        self.assertEqual(caminho.name, "fora.pdf")
        self.assertFalse((self.dir.parent / "fora.pdf").exists())


class FinalizarUmTest(FinalizarBase):
    def setUp(self):
        super().setUp()
        self.importar()

    def test_dispara_a_rotina_fechar_com_o_pedido_de_um_chamado(self):
        self.descrever(A)
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(resposta.json(), {"iniciado": True, "numeros": [A]})
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        job = self.job()
        self.assertEqual((job["acao"], job["numeros"], job["confirmar_final"]), (fin.ACAO_FINALIZAR, [A], True))

    def test_campos_manuais_do_chamado_entram_na_copia_de_saida_antes_da_rotina(self):
        self.descrever(A)
        manuais = {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "FINALIZADO", "J": "INCIDENTE"}
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [manuais]})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        saida = sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx").read_bytes()
        for valor in ("CLIENTE", "REDE", "INCIDENTE"):
            self.assertIn(valor, linha_xml(saida, 2))
        self.assertNotIn("FINALIZADO", linha_xml(saida, 2))  # 03/12/2026: D e R só depois do ok da rotina fechar
        self.assertEqual(self.runner.iniciadas, ["fechar"])

    def test_edicoes_de_outros_chamados_seguem_na_copia_e_o_r_das_edicoes_vai_a_ela(self):
        self.descrever(A)
        manuais = [
            {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "FINALIZADO", "J": "INCIDENTE", "R": "01/01/2026 09:00"},
            {"numero": B, "A": "OUTRO CLIENTE", "D": "EM ABERTO", "J": "INCIDENTE"},
        ]
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": manuais})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        saida = sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx").read_bytes()
        self.assertIn("OUTRO CLIENTE", linha_xml(saida, 3))
        self.assertNotIn("46023.375", linha_xml(saida, 2))  # 03/12/2026: o R do chamado a finalizar só vai à cópia depois do ok da rotina fechar
        self.assertIn("CLIENTE", linha_xml(saida, 2))

    def test_chamado_nao_encontrado_no_softexpert_finaliza_pelo_cartao_sem_r_manual(self):
        # o cartão não exige o R das edições, só o do pedido (corpo `encerramento`); o R digitado vale para o job
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"falhas": {A: "não está na lista"}, "nao_encontrados": [A]})
        self.descrever(A)
        manuais = {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "FINALIZADO", "J": "INCIDENTE"}
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [manuais]})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.job()  # a rotina consome o pedido; com ele esperando, o Atualizar responde 409 (26/11/2026)
        atualizar = self.post(ATUALIZAR, json={"edicoes": [{"numero": A, "D": "FINALIZADO"}]})
        self.assertEqual(atualizar.status_code, 422, atualizar.text)  # o mesmo chamado, pelo Atualizar, exige o R

    def test_sem_encerramento_valido_responde_422_sem_disparar(self):
        self.descrever(A)
        for ruim in ("", "2026-11-05", "31/02/2026 10:00"):
            with self.subTest(r=ruim):
                resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "encerramento": ruim})
                self.assertEqual(resposta.status_code, 422, resposta.text)
                self.assertEqual(resposta.json()["detail"], f"Informe a DT ENCERRAMENTO (coluna R) do chamado {A} antes de finalizar.")
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())

    def test_encerramento_do_corpo_vai_ao_job_e_manuais_so_tem_os_nao_encontrados(self):
        self.descrever(A)
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "encerramento": "05/11/2026  14:30"})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        job = self.job()
        self.assertEqual((job["encerramentos"], job["encerramentos_manuais"]), ({A: "05/11/2026 14:30"}, {}))  # A foi achado no SoftExpert

    def test_encerramento_das_edicoes_vale_e_nao_encontrado_entra_tambem_em_manuais(self):
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"falhas": {A: "não está na lista"}, "nao_encontrados": [A]})
        self.descrever(A)
        manuais = {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "FINALIZADO", "J": "INCIDENTE", "R": "05/11/2026 14:30"}
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "encerramento": "", "edicoes": [manuais], "confirmar_outro_tecnico": True})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        job = self.job()
        self.assertEqual((job["encerramentos"], job["encerramentos_manuais"]), ({A: "05/11/2026 14:30"}, {A: "05/11/2026 14:30"}))

    def test_campos_manuais_invalidos_recusam_sem_disparar(self):
        self.descrever(A)
        invalido = {"numero": A, "A": "CLIENTE", "D": "TALVEZ", "J": "INCIDENTE"}
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [invalido]})
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())

    def test_sem_confirmado_nada_e_disparado(self):
        self.descrever(A)
        for corpo in ({"numero": A},{"numero": A, "confirmado": False}):
            resposta = self.post(FINALIZAR, json=corpo)
            self.assertEqual(resposta.status_code, 422, resposta.text)
            self.assertIn("Confirme", resposta.json()["detail"])
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())

    def test_recusa_sem_descricao_chamado_fechado_numero_ruim_e_campo_extra_sem_disparar(self):
        self.assertEqual(self.post(FINALIZAR, json={"numero": A, "confirmado": True}).status_code, 422)  # no description
        self.descrever(C)
        self.assertEqual(self.post(FINALIZAR, json={"numero": C, "confirmado": True}).status_code, 422)
        self.assertEqual(self.post(FINALIZAR, json={"numero": "linha:2", "confirmado": True}).status_code, 422)
        self.assertEqual(self.post(FINALIZAR, json={"numero": A, "confirmado": True, "forcar": True}).status_code, 422)
        self.assertEqual(self.post(FINALIZAR, json={}).status_code, 422)
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())

    def test_chamado_ja_finalizado_responde_409_sem_disparar(self):
        self.descrever(A)
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_OK, "30/10/2026 14:05")
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True})
        self.assertEqual(resposta.status_code, 409)
        self.assertEqual(self.runner.iniciadas, [])

    def test_chamado_incerto_e_aceito_de_novo_para_a_rotina_so_conferir_a_central(self):
        # Finalizar clicado sem confirmação (26/11/2026): a rota aceita; a rotina fechar só confere a central, sem clicar.
        self.descrever(A)
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_INCERTO)
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.runner.iniciadas, ["fechar"])

    def test_rotina_em_andamento_responde_409_e_o_pedido_nao_fica_guardado(self):
        self.descrever(A)
        self.runner.erro = DomainConflictError("Já há uma rotina em execução.")
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True})
        self.assertEqual(resposta.status_code, 409)
        self.assertIn("rotina", resposta.json()["detail"])
        self.assertFalse(fin.caminho_job(self.dir).exists())

    def test_pedido_anterior_ainda_nao_consumido_responde_409_e_nao_e_sobrescrito(self):
        self.descrever(A, B)
        fin.gravar_job(self.dir, [B])
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True})
        self.assertEqual(resposta.status_code, 409)
        self.assertEqual(self.job()["numeros"], [B])
        self.assertEqual(self.runner.iniciadas, [])

    def test_rotina_em_andamento_recusa_com_409_antes_de_refazer_a_copia_de_saida(self):
        self.descrever(A)
        self.assertEqual(self.post(ATUALIZAR, json={"edicoes": [{"numero": B, "A": "ANTES", "D": "EM ABERTO", "J": "INCIDENTE"}]}).status_code, 200)
        saida = sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx")
        antes = saida.read_bytes()
        self.runner.estado = {"estado": "em_andamento", "rotina": "sebrae"}
        manuais = {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "FINALIZADO", "J": "INCIDENTE"}
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [manuais]})
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertIn("rotina", resposta.json()["detail"])
        self.assertEqual(saida.read_bytes(), antes)
        self.assertEqual(self.runner.iniciadas, [])
        self.assertFalse(fin.caminho_job(self.dir).exists())

    def test_pedido_pendente_recusa_com_409_antes_de_refazer_a_copia_de_saida(self):
        self.descrever(A, B)
        self.assertEqual(self.post(ATUALIZAR, json={"edicoes": [{"numero": B, "A": "ANTES", "D": "EM ABERTO", "J": "INCIDENTE"}]}).status_code, 200)
        saida = sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx")
        antes = saida.read_bytes()
        fin.gravar_job(self.dir, [B])
        manuais = {"numero": A, "A": "CLIENTE", "D": "FINALIZADO", "J": "INCIDENTE"}
        self.assertEqual(self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [manuais]}).status_code, 409)
        self.assertEqual(saida.read_bytes(), antes)
        self.assertEqual(self.job()["numeros"], [B])

    def test_pedido_orfao_com_executor_livre_e_descartado_so_depois_do_prazo(self):
        self.descrever(A, B)
        self.assertEqual(self.post(FINALIZAR, json={"numero": A, "confirmado": True}).status_code, 202)  # a rotina saiu sem consumir
        agora = fin.agora_local()
        with patch.object(fin, "agora_local", return_value=agora + fin.JOB_ORFAO - timedelta(seconds=10)):
            self.assertEqual(self.post(FINALIZAR, json={"numero": B, "confirmado": True}).status_code, 409)
        self.runner.estado = {"estado": "em_andamento", "rotina": "fechar"}  # rotina viva: nunca é órfão
        with patch.object(fin, "agora_local", return_value=agora + fin.JOB_ORFAO + timedelta(minutes=1)):
            self.assertEqual(self.post(FINALIZAR, json={"numero": B, "confirmado": True}).status_code, 409)
        self.assertTrue(fin.job_pendente(self.dir))
        self.runner.estado = {"estado": "livre"}
        with patch.object(fin, "agora_local", return_value=agora + fin.JOB_ORFAO + timedelta(minutes=1)), \
                self.assertLogs("routers.sebrae_dashboard", "WARNING") as logs:
            self.assertEqual(self.post(FINALIZAR, json={"numero": B, "confirmado": True}).status_code, 202)
        self.assertIn("órfão descartado (1 chamado(s))", logs.output[0])  # só a quantidade, nunca o número
        self.assertEqual(fin.consumir_job(self.dir, agora + fin.JOB_ORFAO + timedelta(minutes=1))["numeros"], [B])

    def test_pedido_orfao_tambem_nao_trava_a_importacao(self):
        self.descrever(A)
        self.assertEqual(self.post(FINALIZAR, json={"numero": A, "confirmado": True}).status_code, 202)
        agora = fin.agora_local() + fin.JOB_ORFAO + timedelta(minutes=1)
        conteudo = montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO"))
        self.runner.estado = {"estado": "em_andamento", "rotina": "fechar"}  # rotina viva: continua 409
        with patch.object(fin, "agora_local", return_value=agora):
            resposta = self.post("/api/sebrae/dashboard", files={"file": ("D.xlsx", conteudo, "application/octet-stream")})
        self.assertEqual(resposta.status_code, 409)
        self.runner.estado = {"estado": "livre"}
        with patch.object(fin, "agora_local", return_value=agora):
            resposta = self.post("/api/sebrae/dashboard", files={"file": ("D.xlsx", conteudo, "application/octet-stream")})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertFalse(fin.caminho_job(self.dir).exists())

    def test_falha_ao_apagar_o_orfao_mantem_o_409(self):
        self.descrever(A, B)
        self.assertEqual(self.post(FINALIZAR, json={"numero": A, "confirmado": True}).status_code, 202)
        agora = fin.agora_local() + fin.JOB_ORFAO + timedelta(minutes=1)
        with patch.object(fin, "agora_local", return_value=agora), patch.object(Path, "unlink", side_effect=PermissionError("OneDrive")):
            self.assertEqual(self.post(FINALIZAR, json={"numero": B, "confirmado": True}).status_code, 409)
        self.assertTrue(fin.caminho_job(self.dir).exists())
        self.assertIsNone(fin.descartar_job_orfao(self.dir, agora - timedelta(minutes=2)))  # dentro do prazo: fica

    def test_pedido_velho_nao_trava_um_novo(self):
        self.descrever(A)
        antigo = (fin.agora_local() - fin.JOB_VALIDADE - timedelta(minutes=5)).isoformat(timespec="seconds")
        fin.caminho_job(self.dir).write_text(json.dumps({
            "criado_em": antigo, "acao": fin.ACAO_FINALIZAR, "numeros": [B], "confirmar_final": True, "pulados": [],
        }), encoding="utf-8")
        self.assertEqual(self.post(FINALIZAR, json={"numero": A, "confirmado": True}).status_code, 202)
        self.assertEqual(self.job()["numeros"], [A])


class ChamadoNovoTest(FinalizarBase):
    """Chamado novo da última busca (ainda fora do Dashboard) também tem descrição, PDF e finalização."""
    N = "UTIC-2026-1378"

    def setUp(self):
        super().setUp()
        self.importar()
        sebrae_novos.salvar_novos(self.caminhos.novos, [ChamadoSoftExpert(
            self.N, titulo="Travando", descricao="Meu notebook trava", solicitante="Camila Lopes",
            habilitada_em="26/10/2026, 17:25:23", detalhes_atendimento_realizado="Encaminhado",
        )], [], 0, {})

    def put(self, numero, texto):
        return self.cliente.put(f"/api/sebrae/chamados/{numero}/finalizacao", json={"descricao_finalizacao": texto})

    def test_descricao_aparece_no_item_do_formulario(self):
        self.assertEqual(self.put(self.N, "Troquei o cabo").status_code, 200)
        item = self.cliente.get("/api/sebrae/novos").json()["novos"]["formulario"][0]
        self.assertEqual(item["softexpert"]["descricao_finalizacao"], "Troquei o cabo")

    def test_anexo_e_finalizacao_individual_aceitam_chamado_novo_e_numero_desconhecido_segue_recusado(self):
        anexo = self.post(f"/api/sebrae/chamados/{self.N}/anexo", files={"file": ("laudo.pdf", PDF, "application/pdf")})
        self.assertEqual(anexo.status_code, 200, anexo.text)
        self.descrever(self.N)
        resposta = self.post(FINALIZAR, json={"numero": self.N, "confirmado": True})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.job()["numeros"], [self.N])
        self.assertEqual(self.put("UTIC-2026-9999", "x").status_code, 422)
        self.assertEqual(self.post(FINALIZAR, json={"numero": "UTIC-2026-9999", "confirmado": True}).status_code, 422)

    def test_assistente_anexa_o_pdf_pelo_transporte_na_rota_real(self):
        # 08/11/2026: the Assistant sends the PDF through the same route as the screen, via the in-process transport.
        api = SimpressApi(asgi_transport(lambda: self.app, 8000))
        for numero, nome, dados in ((self.N, "laudo.pdf", PDF), (self.N, 'ou"tro\r\n.pdf', PDF + b"\x00\xff1")):
            self.assertEqual(api.anexar_pdf_chamado_sebrae(numero, nome, dados)["sucesso"], True)
            guardado = fin.dados_para_finalizar(self.dir, numero)[1]
            self.assertEqual(guardado.read_bytes(), dados)
        self.assertTrue(guardado.name.endswith(".pdf") and "\n" not in guardado.name)
        recusado = api.anexar_pdf_chamado_sebrae(self.N, "laudo.pdf", b"MZ not a pdf")
        self.assertEqual((recusado["sucesso"], recusado["erro"].startswith("Erro 422")), (False, True))
        self.assertEqual(api.anexar_pdf_chamado_sebrae("UTIC-2026-9999", "laudo.pdf", PDF)["sucesso"], False)

    def test_em_massa_chamado_novo_marcado_finalizado_com_descricao_vai_para_a_rotina(self):
        self.descrever(self.N)
        novo = {"numero": self.N, "A": "CLIENTE", "B": "REDE", "D": "FINALIZADO", "J": "INCIDENTE", "R": R_USUARIO}
        resposta = self.post(ATUALIZAR, json={"chamados": [novo], "finalizar_softexpert": True})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.json()["fechar"]["numeros"], [self.N])
        self.assertEqual(self.runner.iniciadas, ["fechar"])


    def test_atualizar_com_dois_novos_e_depois_finalizar_um_antigo_deixa_os_tres_na_saida(self):
        outro = "UTIC-2026-1379"
        sebrae_novos.salvar_novos(self.caminhos.novos, [
            ChamadoSoftExpert(self.N, titulo="Travando", descricao="Meu notebook trava", solicitante="Camila Lopes", habilitada_em="26/10/2026, 17:25:23"),
            ChamadoSoftExpert(outro, titulo="Sem rede", descricao="Sem internet", solicitante="Camila Lopes", habilitada_em="26/10/2026, 17:30:00"),
        ], [], 0, {})
        novos = [{"numero": n, "A": "NOVO CLIENTE", "B": "REDE", "D": "EM ABERTO", "J": "INCIDENTE"} for n in (self.N, outro)]
        resposta = self.post(ATUALIZAR, json={"chamados": novos})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.descrever(A)
        terceiro = {"numero": A, "A": "TERCEIRO", "B": "REDE", "D": "FINALIZADO", "J": "INCIDENTE"}
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "chamados": novos, "edicoes": [terceiro]})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        saida = sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx").read_bytes()
        self.assertIn("TERCEIRO", linha_xml(saida, 2))
        self.assertIn(self.N, linha_xml(saida, 5))
        self.assertIn(outro, linha_xml(saida, 6))
        self.assertEqual(self.runner.iniciadas, ["fechar"])


class SemRunnerTest(FinalizarBase):
    com_runner = False

    def test_sem_automacao_no_servidor_responde_503_e_nao_deixa_pedido(self):
        self.importar()
        self.descrever(A)
        self.assertEqual(self.post(FINALIZAR, json={"numero": A, "confirmado": True}).status_code, 503)
        self.assertFalse(fin.caminho_job(self.dir).exists())

    def test_sem_executor_o_pedido_velho_nao_e_descartado(self):
        fin.gravar_job(self.dir, [A])
        conteudo = montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO"))
        with patch.object(fin, "agora_local", return_value=fin.agora_local() + fin.JOB_ORFAO + timedelta(minutes=1)):
            resposta = self.post("/api/sebrae/dashboard", files={"file": ("D.xlsx", conteudo, "application/octet-stream")})
        self.assertEqual(resposta.status_code, 409)
        self.assertTrue(fin.caminho_job(self.dir).exists())


def com_r_texto(conteudo, n, valor):
    """Same workbook with column R of row ``n`` as a text cell (an old R typed in the Dashboard; a serial always reads with the time)."""
    partes = partes_de(conteudo)
    folha = partes["xl/worksheets/sheet4.xml"].decode()
    partes["xl/worksheets/sheet4.xml"] = folha.replace(f'<c r="T{n}"', f'<c r="R{n}" s="5" t="inlineStr"><is><t>{valor}</t></is></c><c r="T{n}"', 1).encode()
    saida = io.BytesIO()
    with zipfile.ZipFile(saida, "w", zipfile.ZIP_DEFLATED) as arquivo:
        for nome, dados in partes.items():
            arquivo.writestr(nome, dados)
    return saida.getvalue()


class RGravadoNoDashboardTest(FinalizarBase):
    """R lido do Dashboard importado (`rotinas.encerramento_do_pedido`): só vale com data e hora; só a data quebraria a gravação da coluna R."""

    def importar_com_r(self, valor):
        self.importar(com_r_texto(montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO")), 2, valor))
        self.descrever(A)

    def test_r_gravado_com_data_e_hora_vale_sem_encerramento_no_corpo(self):
        self.importar_com_r("05/11/2026 09:30")
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "encerramento": ""})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.job()["encerramentos"], {A: "05/11/2026 09:30"})

    def test_r_gravado_so_com_a_data_responde_422_sem_disparar(self):
        self.importar_com_r("05/11/2026")
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "encerramento": ""})
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"Informe a DT ENCERRAMENTO (coluna R) do chamado {A} antes de finalizar.")
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())

    def test_encerramento_so_com_a_data_no_corpo_responde_422(self):
        self.importar()
        self.descrever(A)
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "encerramento": "05/11/2026"})
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(self.runner.iniciadas, [])

    def test_atualizar_com_d_finalizado_e_r_gravado_so_com_a_data_pede_o_r(self):
        self.importar_com_r("05/11/2026")
        resposta = self.post(ATUALIZAR, json={"edicoes": [{"numero": A, "D": "FINALIZADO"}], "finalizar_softexpert": True})
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(self.runner.iniciadas, [])

    def test_r_digitado_com_hora_sobrescreve_o_r_gravado_so_com_a_data(self):
        self.importar_com_r("05/11/2026")
        resposta = self.post(ATUALIZAR, json={"edicoes": [{"numero": A, "R": "05/11/2026 09:30"}], "finalizar_softexpert": False})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        saida = sebrae_novos.caminho_saida(self.caminhos, resposta.json()["arquivo"]).read_bytes()
        lida = {c.numero: c.valores for c in sebrae_dashboard_gravacao.chamados_para_editar(saida)}
        self.assertEqual(lida[A]["R"], "05/11/2026 09:30")


class ReaplicarEncerramentosTest(FinalizarBase):
    """Decisão do usuário (26/11/2026): o Atualizar não mexe em chamado que o Dashboard importado já traz FINALIZADO com R válido."""

    def saida(self, resposta):
        from tests.test_sebrae_dashboard_gravacao import por_chamado

        self.assertEqual(resposta.status_code, 200, resposta.text)
        return por_chamado(base64.b64decode(resposta.json()["conteudo_base64"]))

    def importar_c_com_r(self, valor):
        self.importar(com_r_texto(montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO")), 4, valor))
        fin.registrar_finalizacao(self.dir, C, fin.STATUS_OK, "20/11/2026 10:00")
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_OK, "21/11/2026 11:00")

    def test_finalizado_com_r_valido_na_base_fica_e_o_em_aberto_registrado_recebe_d_e_r(self):
        self.importar_c_com_r("19/11/2026 08:30")  # R digitado à mão, diferente do registrado
        linhas = self.saida(self.post(ATUALIZAR, json={"edicoes": [{"numero": B, "J": "INCIDENTE"}]}))
        self.assertEqual((linhas[C]["D"], linhas[C]["R"]), ("FINALIZADO", "19/11/2026 08:30"))
        self.assertEqual((linhas[A]["D"], linhas[A]["R"]), ("FINALIZADO", "21/11/2026 11:00"))

    def test_finalizado_com_r_em_data_do_excel_na_base_fica(self):
        # caso real: o R do Dashboard reimportado é número de data do Excel (como a fechar e o Excel gravam), não texto
        base = montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO"))
        self.importar(sebrae_dashboard_gravacao.registrar_encerramentos(base, {C: "19/11/2026 08:30"})[0].conteudo)
        fin.registrar_finalizacao(self.dir, C, fin.STATUS_OK, "20/11/2026 10:00")
        linhas = self.saida(self.post(ATUALIZAR, json={"edicoes": [{"numero": B, "J": "INCIDENTE"}]}))
        self.assertEqual((linhas[C]["D"], linhas[C]["R"]), ("FINALIZADO", "19/11/2026 08:30"))

    def test_finalizado_com_r_so_com_a_data_recebe_o_r_registrado(self):
        self.importar_c_com_r("19/11/2026")  # só a data conta como falta de R (regra de 25/11/2026)
        linhas = self.saida(self.post(ATUALIZAR, json={"edicoes": [{"numero": B, "J": "INCIDENTE"}]}))
        self.assertEqual((linhas[C]["D"], linhas[C]["R"]), ("FINALIZADO", "20/11/2026 10:00"))

    def test_fechar_continua_gravando_o_r_do_usuario_mesmo_em_linha_ja_finalizada(self):
        from tests.test_sebrae_dashboard_gravacao import por_chamado

        # a gravação logo depois da finalização (rotina fechar) não usa manter_finalizados
        base = com_r_texto(montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO")), 4, "19/11/2026 08:30")
        resultado, estados = sebrae_dashboard_gravacao.registrar_encerramentos(base, {C: "20/11/2026 10:00"})
        self.assertEqual(estados, {C: sebrae_dashboard_gravacao.ENCERRAMENTO_GRAVADO})
        self.assertEqual(por_chamado(resultado.conteudo)[C]["R"], "20/11/2026 10:00")
        _, mantidos = sebrae_dashboard_gravacao.registrar_encerramentos(base, {C: "20/11/2026 10:00"}, manter_finalizados=True)
        self.assertEqual(mantidos, {C: sebrae_dashboard_gravacao.ENCERRAMENTO_MANTIDO})


class EdicaoComRSoComADataTest(FinalizarBase):
    """Regra de 25/11/2026: R guardado só com a data conta como falta de R; editar A, B, J ou S não pode travar o Atualizar (26/11/2026)."""

    def setUp(self):
        super().setUp()
        self.importar(com_r_texto(montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO")), 2, "05/11/2026"))

    def test_editar_so_b_de_antigo_com_r_so_com_a_data_grava_sem_mexer_no_r(self):
        resposta = self.post(ATUALIZAR, json={"edicoes": [{"numero": A, "B": "REDE", "J": "INCIDENTE", "S": "DISPONIBILIDADE"}]})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        saida = sebrae_novos.caminho_saida(self.caminhos, resposta.json()["arquivo"]).read_bytes()
        lida = {c.numero: c.valores for c in sebrae_dashboard_gravacao.chamados_para_editar(saida)}
        self.assertEqual((lida[A]["B"], lida[A]["J"], lida[A]["R"]), ("REDE", "INCIDENTE", "05/11/2026"))  # o R guardado fica

    def test_d_finalizado_sem_r_continua_pedindo_o_r(self):
        resposta = self.post(ATUALIZAR, json={"edicoes": [{"numero": A, "B": "REDE", "D": "FINALIZADO"}]})
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"Informe a DT ENCERRAMENTO (coluna R) do chamado {A} antes de finalizar.")

    def test_r_digitado_fora_do_formato_continua_recusado(self):
        resposta = self.post(ATUALIZAR, json={"edicoes": [{"numero": A, "R": "05/11/2026"}]})
        self.assertEqual(resposta.status_code, 422, resposta.text)


class AtualizarComFinalizacaoEmCursoTest(FinalizarBase):
    """26/11/2026: com ``fechar``/``enviar`` rodando ou pedido esperando, o Atualizar responde 409 sem regravar a saída."""

    def setUp(self):
        super().setUp()
        self.importar()
        self.saida = sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx")

    def atualizar(self):
        return self.post(ATUALIZAR, json={"edicoes": [{"numero": A, "J": "INCIDENTE"}]})

    def test_fechar_ou_enviar_rodando_responde_409_sem_gravar(self):
        for rotina in ("fechar", "enviar"):
            with self.subTest(rotina=rotina):
                self.runner.estado = {"estado": "em_andamento", "rotina": rotina}
                resposta = self.atualizar()
                self.assertEqual(resposta.status_code, 409, resposta.text)
                self.assertIn("Nada foi gravado", resposta.json()["detail"])
                self.assertFalse(self.saida.exists())

    def test_pedido_de_finalizacao_esperando_responde_409(self):
        fin.gravar_job(self.dir, [B])
        self.assertTrue(fin.job_pendente(self.dir))
        resposta = self.atualizar()
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertFalse(self.saida.exists())

    def test_pedido_orfao_nao_trava_o_atualizar(self):
        fin.gravar_job(self.dir, [B])
        agora = fin.agora_local() + fin.JOB_ORFAO + timedelta(minutes=1)
        with patch.object(fin, "agora_local", return_value=agora):
            resposta = self.atualizar()
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertFalse(fin.job_pendente(self.dir))

    def test_estado_do_executor_ilegivel_responde_503_sem_gravar(self):
        with patch.object(self.runner, "state", side_effect=OSError("ilegível")):
            resposta = self.atualizar()
        self.assertEqual(resposta.status_code, 503, resposta.text)
        self.assertFalse(self.saida.exists())

    def test_outra_rotina_rodando_nao_bloqueia(self):
        self.runner.estado = {"estado": "em_andamento", "rotina": "antigos"}
        self.assertEqual(self.atualizar().status_code, 200)
        self.assertTrue(self.saida.exists())


class AtualizarBase(FinalizarBase):
    def setUp(self):
        super().setUp()
        self.importar()

    def edicao(self, numero, d="FINALIZADO", **extra):
        r = {"R": R_USUARIO} if d == "FINALIZADO" else {}  # regra de 24/11/2026: D=FINALIZADO leva o R digitado
        return {"numero": numero, "A": "CLIENTE", "B": "REDE", "D": d, "J": "INCIDENTE", **r, **extra}

    def atualizar(self, *edicoes, finalizar_softexpert=True, enviar_sharepoint=None, **extra):
        corpo = {"edicoes": list(edicoes), "finalizar_softexpert": finalizar_softexpert, **extra}
        if enviar_sharepoint is not None:
            corpo["enviar_sharepoint"] = enviar_sharepoint
        resposta = self.post(ATUALIZAR, json=corpo)
        self.assertEqual(resposta.status_code, 200, resposta.text)
        return resposta.json()


class AtualizarEnviaTest(AtualizarBase):
    """"Atualizar Dashboard" inicia a rotina enviar sozinho (pedido de 09/11/2026), exceto quando a fechar já roda."""

    def test_a_com_pedido_e_copia_gravada_inicia_so_a_enviar(self):
        corpo = self.atualizar(self.edicao(A, d="EM ABERTO"), finalizar_softexpert=False, enviar_sharepoint=True)
        self.assertEqual(corpo["enviar"], {"iniciado": True, "motivo": ""})
        self.assertFalse(corpo["fechar"]["iniciado"])
        self.assertEqual(self.runner.iniciadas, ["enviar"])
        self.assertTrue(sebrae_novos.caminho_saida(self.caminhos, corpo["arquivo"]).is_file())  # a rotina lê esta cópia
        self.assertFalse(fin.caminho_job(self.dir).exists())

    def test_b_copia_nao_gravada_nao_inicia_nada_e_a_atualizacao_segue(self):
        with patch.object(sebrae_novos, "salvar_planilha", side_effect=OSError("disco")):
            corpo = self.atualizar(self.edicao(A, d="EM ABERTO"), enviar_sharepoint=True)
        self.assertEqual(corpo["enviar"], {"iniciado": False, "motivo": "A cópia de saída não foi gravada; nada foi enviado."})
        self.assertFalse(corpo["fechar"]["iniciado"])
        self.assertTrue(corpo["conteudo_base64"])  # o download do usuário segue
        self.assertEqual(self.runner.iniciadas, [])

    def test_c_com_chamado_a_finalizar_so_a_fechar_roda_e_nao_a_enviar(self):
        self.descrever(A)
        corpo = self.atualizar(self.edicao(A), enviar_sharepoint=True)
        self.assertTrue(corpo["fechar"]["iniciado"])
        self.assertEqual(corpo["enviar"], {"iniciado": False, "motivo": "a rotina fechar já envia ao SharePoint"})
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertEqual(self.job()["numeros"], [A])

    def test_d_finalizar_pedido_com_tudo_pulado_nao_envia(self):
        # Enviaria D=FINALIZADO sem SoftExpert e geraria marca falsa de "outro técnico".
        corpo = self.atualizar(self.edicao(A), enviar_sharepoint=True)  # sem descrição: pulado
        self.assertEqual(corpo["fechar"]["pulados"], [{"numero": A, "motivo": "sem_descricao"}])
        self.assertEqual(corpo["enviar"], {"iniciado": False, "motivo": "nenhum chamado foi finalizado no SoftExpert"})
        self.assertEqual(self.runner.iniciadas, [])
        self.assertFalse(fin.caminho_job(self.dir).exists())

    def test_d_sem_finalizar_com_pedido_inicia_a_enviar(self):
        corpo = self.atualizar(self.edicao(A), finalizar_softexpert=False, enviar_sharepoint=True)  # confirmado na tela
        self.assertEqual(corpo["enviar"], {"iniciado": True, "motivo": ""})
        self.assertEqual(self.runner.iniciadas, ["enviar"])
        self.runner.iniciadas.clear()
        corpo = self.atualizar(self.edicao(B, d="EM ABERTO"), finalizar_softexpert=False, enviar_sharepoint=True)  # nenhum D virou FINALIZADO
        self.assertFalse(corpo["fechar"]["iniciado"])
        self.assertEqual(corpo["fechar"]["numeros"], [])
        self.assertEqual(corpo["enviar"], {"iniciado": True, "motivo": ""})
        self.assertEqual(self.runner.iniciadas, ["enviar"])

    def test_e_rotina_ocupada_responde_200_com_o_motivo_e_nao_inicia(self):
        self.runner.estado = {"estado": "em_andamento", "rotina": "dashboard"}
        corpo = self.atualizar(self.edicao(A, d="EM ABERTO"), finalizar_softexpert=False, enviar_sharepoint=True)
        self.assertFalse(corpo["enviar"]["iniciado"])
        self.assertIn("rotina em execução", corpo["enviar"]["motivo"])
        self.assertEqual(self.runner.iniciadas, [])
        self.assertTrue(corpo["conteudo_base64"])
        self.runner.estado = {"estado": "livre"}
        self.runner.erro = DomainConflictError("Já há uma rotina em execução (o .bat).")
        corpo = self.atualizar(self.edicao(A, d="EM ABERTO"), finalizar_softexpert=False, enviar_sharepoint=True)
        self.assertEqual(corpo["enviar"], {"iniciado": False, "motivo": "Já há uma rotina em execução (o .bat)."})

    def test_e_envio_anterior_incerto_ou_falha_ao_iniciar_nao_derrubam_a_atualizacao(self):
        envio = fin.preparar_envio(self.dir, b"snapshot")
        fin.marcar_envio_incerto(self.dir, envio)
        corpo = self.atualizar(self.edicao(A, d="EM ABERTO"), finalizar_softexpert=False, enviar_sharepoint=True)
        self.assertFalse(corpo["enviar"]["iniciado"])
        self.assertTrue(corpo["enviar"]["motivo"])
        self.assertEqual(self.runner.iniciadas, [])
        fin.recuperar_envio(self.dir, envio, "declarar_nao_enviado", confirmacao="CONFIRMO NAO APLICADO")
        self.runner.erro = RuntimeError("segredo interno")
        corpo = self.atualizar(self.edicao(A, d="EM ABERTO"), finalizar_softexpert=False, enviar_sharepoint=True)
        self.assertEqual(corpo["enviar"], {"iniciado": False, "motivo": "Não foi possível iniciar o envio ao SharePoint."})
        self.assertNotIn("segredo", json.dumps(corpo["enviar"]))

    def test_f_sem_pedido_o_comportamento_antigo_segue_intacto(self):
        for pedido in (None, False):
            corpo = self.atualizar(self.edicao(A, d="EM ABERTO"), finalizar_softexpert=False, enviar_sharepoint=pedido)
            self.assertEqual(corpo["enviar"], {"iniciado": False, "motivo": ""})
            self.assertTrue(corpo["conteudo_base64"])
        self.assertEqual(self.runner.iniciadas, [])
        self.descrever(A)
        corpo = self.atualizar(self.edicao(A))  # finalizar sem pedido de envio: só a fechar
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertEqual(corpo["enviar"]["iniciado"], False)


class AtualizarEnviaSemRunnerTest(AtualizarBase):
    com_runner = False

    def test_sem_automacao_no_servidor_o_motivo_vai_na_resposta(self):
        corpo = self.atualizar(self.edicao(A, d="EM ABERTO"), finalizar_softexpert=False, enviar_sharepoint=True)
        self.assertEqual(corpo["enviar"], {"iniciado": False, "motivo": "A automação não está disponível neste servidor."})
        self.assertTrue(corpo["conteudo_base64"])


class FinalizadoPorOutroTecnicoTest(AtualizarBase):
    """Regra do usuário (12/11/2026): D=FINALIZADO + R num antigo que a leitura do SoftExpert não achou vai no job como R manual.
    Decisão do usuário (25/11/2026): só com a confirmação explícita dele (`confirmar_outro_tecnico`) e A, B, D=FINALIZADO e R preenchidos."""

    R = "12/11/2026 09:30"

    def nao_encontrado(self):
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"falhas": {A: "não está na lista"}, "nao_encontrados": [A]})

    def saida(self):
        return sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx").read_bytes()

    def test_atualizar_com_d_finalizado_e_r_em_nao_encontrado_confirmado_grava_o_r_manual_no_job(self):
        self.nao_encontrado()
        self.descrever(A)
        corpo = self.atualizar(self.edicao(A, R=self.R), confirmar_outro_tecnico=[A])
        self.assertEqual(corpo["fechar"]["numeros"], [A])
        self.assertEqual(self.job()["encerramentos_manuais"], {A: self.R})
        self.assertNotIn("FINALIZADO", linha_xml(self.saida(), 2))  # 03/12/2026: D e R vão à cópia só depois da rotina fechar

    def test_confirmacao_com_numero_nao_canonico_e_normalizada_na_entrada(self):
        """Revisão (04/12/2026): " utic-…" em `confirmar_outro_tecnico` vira a chave canônica antes do domínio comparar."""
        self.nao_encontrado()
        self.descrever(A)
        corpo = self.atualizar(self.edicao(A, R=self.R), confirmar_outro_tecnico=[f"  {A.lower()} "])
        self.assertEqual(corpo["fechar"]["numeros"], [A])
        self.assertEqual(self.job()["encerramentos_manuais"], {A: self.R})

    def test_atualizar_sem_confirmacao_finaliza_normal_sem_r_manual(self):
        self.nao_encontrado()
        self.descrever(A)
        corpo = self.atualizar(self.edicao(A, R=self.R))
        self.assertEqual(corpo["fechar"]["numeros"], [A])  # a fechar ainda tenta: achou, ok; não achou, nao_encontrado
        self.assertEqual(self.job()["encerramentos_manuais"], {})

    def test_atualizar_sem_r_ou_com_chamado_achado_ou_nunca_lido_nao_grava_r_manual(self):
        self.descrever(A)
        self.assertEqual(self.atualizar(self.edicao(A, R=self.R), confirmar_outro_tecnico=[A])["fechar"]["numeros"], [A])  # nunca lido na central
        self.assertEqual(self.job()["encerramentos_manuais"], {})
        sebrae_novos.salvar_antigo(sebrae_novos.caminho_antigos(self.caminhos), ChamadoSoftExpert(A, titulo="Achou"), "agora")
        self.assertEqual(self.atualizar(self.edicao(A, R=self.R), confirmar_outro_tecnico=[A])["fechar"]["numeros"], [A])  # a leitura achou o chamado
        self.assertEqual(self.job()["encerramentos_manuais"], {})

    def test_so_o_chamado_nao_encontrado_leva_r_manual_numa_lista_com_outros(self):
        self.nao_encontrado()
        self.descrever(A, B)
        self.atualizar(self.edicao(A, R=self.R), self.edicao(B, R="11/11/2026 10:00"), confirmar_outro_tecnico=[A, B])
        self.assertEqual(self.job()["encerramentos_manuais"], {A: self.R})

    def test_atualizar_confirmado_incompleto_responde_422_sem_gravar_nem_disparar(self):
        self.nao_encontrado()
        self.descrever(A)
        casos = (
            (self.edicao(A, B="", R=self.R), "preencha B (Categoria)."),
            (self.edicao(A, d="EM ABERTO", R=self.R), "preencha D (FINALIZADO)."),
            (self.edicao(A, d="EM ABERTO"), "preencha D (FINALIZADO) e R (DT ENCERRAMENTO, dd/MM/aaaa HH:mm)."),
        )
        for edicao, falta in casos:
            with self.subTest(falta=falta):
                resposta = self.post(ATUALIZAR, json={"edicoes": [edicao], "finalizar_softexpert": True, "confirmar_outro_tecnico": [A]})
                self.assertEqual(resposta.status_code, 422, resposta.text)
                self.assertEqual(resposta.json(), {"detail": f"Para registrar {A} como finalizado por outro técnico, {falta}"})
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())
        self.assertFalse(sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx").exists())

    def test_um_confirmado_invalido_recusa_o_pedido_inteiro(self):
        self.nao_encontrado()
        self.descrever(A, B)
        resposta = self.post(ATUALIZAR, json={
            "edicoes": [self.edicao(A, R=self.R), self.edicao(B, B="")], "finalizar_softexpert": True, "confirmar_outro_tecnico": [A, B],
        })
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertIn(B, resposta.json()["detail"])
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())

    def test_confirmado_com_a_vazio_lista_todas_as_faltas(self):
        vazio = '<c r="A2" s="60" t="inlineStr"><is><t>SIMPRESS</t></is></c>'
        self.importar(_trocar_na_folha(montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO")), vazio, ""))
        self.nao_encontrado()
        self.descrever(A)
        resposta = self.post(FINALIZAR, json={
            "numero": A, "confirmado": True, "confirmar_outro_tecnico": True, "edicoes": [{"numero": A, "J": "INCIDENTE"}],
        })
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"Para registrar {A} como finalizado por outro técnico, preencha A (Cliente/Simpress), B (Categoria) e D (FINALIZADO).")
        self.assertEqual(self.runner.iniciadas, [])

    def test_cartao_finalizar_confirmado_grava_o_r_manual_no_job(self):
        self.nao_encontrado()
        self.descrever(A)
        resposta = self.post(FINALIZAR, json={
            "numero": A, "confirmado": True, "encerramento": self.R, "edicoes": [self.edicao(A, R=self.R)], "confirmar_outro_tecnico": True,
        })
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.job()["encerramentos_manuais"], {A: self.R})

    def test_cartao_finalizar_sem_confirmacao_sem_r_ou_sem_d_finalizado_nao_grava_r_manual(self):
        self.nao_encontrado()
        self.descrever(A)
        for corpo in ({}, {"edicoes": [self.edicao(A, R=self.R)]}, {"edicoes": [self.edicao(A, d="EM ABERTO", R=self.R)]}):
            with self.subTest(corpo=corpo):
                self.runner.iniciadas.clear()
                resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, **corpo})
                self.assertEqual(resposta.status_code, 202, resposta.text)
                self.assertEqual(self.job()["encerramentos_manuais"], {})

    def test_cartao_confirmado_incompleto_responde_422_sem_gravar_nem_disparar(self):
        self.nao_encontrado()
        self.descrever(A)
        for corpo in ({}, {"edicoes": [self.edicao(A, d="EM ABERTO", R=self.R)]}, {"edicoes": [self.edicao(A, B="", R=self.R)]}):
            with self.subTest(corpo=corpo):
                resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "confirmar_outro_tecnico": True, **corpo})
                self.assertEqual(resposta.status_code, 422, resposta.text)
                self.assertTrue(resposta.json()["detail"].startswith(f"Para registrar {A} como finalizado por outro técnico, preencha "))
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())
        self.assertFalse(sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx").exists())

    def test_nao_encontrado_sem_confirmacao_nao_chega_a_copia_como_finalizado(self):
        # Invariante: a fechar envia esta cópia ao SharePoint se algum chamado do pedido der ok; o não encontrado não confirmado não vai FINALIZADO.
        self.nao_encontrado()
        self.descrever(A, B)
        self.atualizar(self.edicao(A, R=self.R), self.edicao(B, R="11/11/2026 10:00"))
        self.assertEqual(self.job()["numeros"], [A, B])  # A ainda vai à fechar: se ela achar, a rotina grava D e R
        saida = self.saida()
        self.assertNotIn("FINALIZADO", linha_xml(saida, 2))
        self.assertNotRegex(linha_xml(saida, 2), r'<c r="R2"')
        self.assertIn("REDE", linha_xml(saida, 2))  # os outros campos manuais seguem
        self.assertNotIn("FINALIZADO", linha_xml(saida, 3))  # 03/12/2026: B também só recebe D e R depois do ok da rotina fechar
        self.assertIn("REDE", linha_xml(saida, 3))

    def test_cartao_nao_encontrado_sem_confirmacao_nao_chega_a_copia_como_finalizado(self):
        self.nao_encontrado()
        self.descrever(A)
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [self.edicao(A, R=self.R)]})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertNotIn("FINALIZADO", linha_xml(self.saida(), 2))
        self.assertIn("REDE", linha_xml(self.saida(), 2))

    def test_sem_finalizar_no_softexpert_a_copia_segue_igual(self):
        # Item 7 (só relatado): "Atualizar" sem finalizar mantém D=FINALIZADO na cópia, como antes.
        self.nao_encontrado()
        self.atualizar(self.edicao(A, R=self.R), finalizar_softexpert=False)
        self.assertIn("FINALIZADO", linha_xml(self.saida(), 2))

    def test_assistente_nunca_confirma_outro_tecnico_na_rota_real(self):
        # Decisão do usuário (25/11/2026): o Assistente finaliza sem confirmar; um não encontrado termina em nao_encontrado na fechar.
        self.nao_encontrado()
        self.descrever(A)
        api = SimpressApi(asgi_transport(lambda: self.app, 8000))
        versao = sebrae_novos.ler_existentes(self.caminhos.existentes)["versao"]
        self.assertTrue(api.finalizar_chamado_softexpert(A, versao_importacao=versao, encerramento=self.R)["sucesso"])
        job = self.job()
        self.assertEqual((job["numeros"], job["encerramentos"], job["encerramentos_manuais"]), ([A], {A: self.R}, {}))


class DesfazerOutroTecnicoTest(AtualizarBase):
    """Pedido do usuário (13/11/2026): desfazer só o registro local "finalizado por outro técnico" e corrigir D e R pelo cartão."""

    R = "12/11/2026 09:30"
    R_SERIAL = r'<c r="R\d+"[^>]*><v>46338\.39'
    DESFAZER = "/api/sebrae/finalizacao/desfazer-outro-tecnico"

    def registrar(self):
        self.descrever(A)
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_OUTRO_TECNICO, self.R)
        fin.gravar_resultado(self.dir, {"iniciado_em": "x", "em_andamento": False, "resultados": [
            {"numero": A, "status": fin.STATUS_OUTRO_TECNICO, "encerrado_em": self.R, "mensagem": "não está na lista"},
            {"numero": B, "status": fin.STATUS_OK, "encerrado_em": "30/10/2026 14:05", "mensagem": ""},
        ]})

    def desfazer(self, numero=A, confirmado=True):
        return self.post(self.DESFAZER, json={"numero": numero, "confirmado": confirmado})

    def test_sem_confirmado_responde_422_e_nada_muda(self):
        self.registrar()
        for corpo in ({"numero": A}, {"numero": A, "confirmado": False}, {"numero": A, "confirmado": "true"}):
            with self.subTest(corpo=corpo):
                self.assertEqual(self.post(self.DESFAZER, json=corpo).status_code, 422)
        self.assertTrue(fin.ja_finalizado(self.dir, A))

    def test_recusa_ok_inexistente_e_numero_invalido_com_422(self):
        self.registrar()
        fin.registrar_finalizacao(self.dir, B, fin.STATUS_OK, "30/10/2026 14:05")
        for numero in (B, C, "abc"):
            with self.subTest(numero=numero):
                self.assertEqual(self.desfazer(numero).status_code, 422)
        self.assertTrue(fin.ja_finalizado(self.dir, B))
        self.assertNotIn(C, fin.ler_estado(self.dir))

    def test_pedido_pendente_ou_rotina_rodando_responde_409_sem_desfazer(self):
        self.registrar()
        self.descrever(B)
        self.assertEqual(self.post(FINALIZAR, json={"numero": B, "confirmado": True}).status_code, 202)  # deixa o pedido pendente
        self.assertEqual(self.desfazer().status_code, 409)
        self.job()
        self.runner.estado = {"estado": "em_andamento", "rotina": "antigos"}
        self.assertEqual(self.desfazer().status_code, 409)
        self.assertTrue(fin.ja_finalizado(self.dir, A))
        self.assertEqual(fin.ler_resultado(self.dir)["resultados"][0]["status"], fin.STATUS_OUTRO_TECNICO)  # o resultado também fica

    def test_runner_ilegivel_responde_503_sem_desfazer(self):
        self.registrar()
        with patch.object(self.runner, "state", side_effect=RuntimeError("sem estado")):
            self.assertEqual(self.desfazer().status_code, 503)
        self.assertTrue(fin.ja_finalizado(self.dir, A))
        self.assertEqual(fin.ler_resultado(self.dir)["resultados"][0]["status"], fin.STATUS_OUTRO_TECNICO)

    def test_falha_ao_gravar_o_resultado_nao_desfaz_o_estado_e_a_nova_tentativa_funciona(self):
        self.registrar()
        with patch.object(fin, "gravar_resultado", side_effect=DomainBusyError("ocupado")):
            self.assertEqual(self.desfazer().status_code, 503)
        self.assertTrue(fin.ja_finalizado(self.dir, A))
        self.assertEqual(self.desfazer().status_code, 200)
        self.assertEqual(fin.ler_resultado(self.dir)["resultados"][0]["status"], fin.STATUS_NAO_ENCONTRADO)

    def test_sucesso_tira_a_finalizacao_reescreve_o_resultado_e_nao_dispara_nada(self):
        self.registrar()
        resposta = self.desfazer(A.lower())
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.json(), {"numero": A, "desfeito": True})
        self.assertEqual(resposta.headers["cache-control"], "no-store")
        self.assertNotIn("finalizacao", fin.ler_estado(self.dir)[A])
        self.assertEqual(fin.dados_para_finalizar(self.dir, A)[0], f"feito {A}")
        itens = {r["numero"]: r for r in fin.ler_resultado(self.dir)["resultados"]}
        self.assertEqual((itens[A]["status"], itens[A]["encerrado_em"], itens[A]["mensagem"]), (fin.STATUS_NAO_ENCONTRADO, "", "não está na lista"))
        self.assertEqual((itens[B]["status"], itens[B]["encerrado_em"]), (fin.STATUS_OK, "30/10/2026 14:05"))
        self.assertEqual(self.runner.iniciadas, [])
        self.assertFalse(fin.caminho_job(self.dir).exists())
        self.assertNotIn(A, [f["numero"] for f in self.cliente.get("/api/sebrae/novos").json()["importado"]["finalizados"]])
        self.assertEqual(self.desfazer().status_code, 422)  # já desfeito

    def test_sem_resultado_gravado_desfaz_do_mesmo_jeito(self):
        self.descrever(A)
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_OUTRO_TECNICO, self.R)
        self.assertEqual(self.desfazer().status_code, 200)
        self.assertIsNone(fin.ler_resultado(self.dir))

    def test_correcao_pelo_cartao_registrar_desfazer_e_atualizar_deixa_d_aberto_e_r_vazio(self):
        self.registrar()
        antes = base64.b64decode(self.atualizar(self.edicao(B, d="EM ABERTO"), finalizar_softexpert=False)["conteudo_base64"])
        self.assertRegex(linha_xml(antes, 2), self.R_SERIAL)  # o R do outro técnico estava indo para a cópia
        self.assertEqual(self.desfazer().status_code, 200)
        corpo = self.atualizar(self.edicao(A, d="EM ABERTO"), finalizar_softexpert=False)
        linha = linha_xml(base64.b64decode(corpo["conteudo_base64"]), 2)
        self.assertNotRegex(linha, r'<c r="R\d+"[^>]*><v>')
        self.assertIn("EM ABERTO", linha)
        self.assertNotIn("FINALIZADO", linha)
        self.assertEqual(self.runner.iniciadas, [])


class AtualizarDispara(AtualizarBase):

    def test_chamado_marcado_finalizado_com_descricao_vai_para_a_rotina_e_sem_descricao_e_pulado(self):
        self.descrever(A)
        corpo = self.atualizar(self.edicao(A), self.edicao(B))
        self.assertEqual(corpo["fechar"], {
            "iniciado": True, "motivo": "", "numeros": [A], "pulados": [{"numero": B, "motivo": "sem_descricao"}],
        })
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertEqual(self.job()["numeros"], [A])
        self.assertTrue(sebrae_novos.caminho_saida(self.caminhos, corpo["arquivo"]).is_file())  # the routine reads this file

    def test_titulo_g_editado_nao_muda_o_pedido_de_finalizacao_que_a_rotina_recebe(self):
        # The SoftExpert routines find a ticket by its UTIC number only: a typed title must not change who is finalized or skipped.
        self.descrever(A)
        sem_g = self.atualizar(self.edicao(A), self.edicao(B))
        job_sem_g = self.job()
        com_g = self.atualizar(self.edicao(A, G="Título totalmente diferente"), self.edicao(B, G="Outro título editado"))
        job_com_g = self.job()
        self.assertEqual((com_g["fechar"], job_com_g), (sem_g["fechar"], job_sem_g))
        self.assertEqual((com_g["fechar"]["numeros"], com_g["fechar"]["pulados"]), ([A], [{"numero": B, "motivo": "sem_descricao"}]))
        self.assertEqual(job_com_g["numeros"], [A])
        saida = sebrae_novos.caminho_saida(self.caminhos, com_g["arquivo"]).read_bytes()
        self.assertIn("Título totalmente diferente", linha_xml(saida, 2))  # the title reached the Dashboard copy...
        self.assertEqual(self.runner.iniciadas, ["fechar", "fechar"])  # ...and the routine still ran for the same ticket

    def test_titulo_g_e_descricao_h_editados_nao_mudam_o_pedido_nem_os_dados_que_a_rotina_recebe(self):
        # The pencil text goes to column H of the Dashboard copy only: the job and the text/PDF the routine reads stay the same.
        self.descrever(A)
        sem = self.atualizar(self.edicao(A), self.edicao(B))
        job_sem, dados_sem = self.job(), fin.dados_para_finalizar(self.dir, A)
        for numero, texto in ((A, "Descrição editada no lápis de A"), (B, "Descrição editada no lápis de B")):
            self.assertEqual(self.cliente.put(f"/api/sebrae/chamados/{numero}/descricao", json={"descricao": texto}).status_code, 200)
        com = self.atualizar(self.edicao(A, G="Título editado de A"), self.edicao(B, G="Título editado de B"))
        pedido_gravado = fin.caminho_job(self.dir).read_text(encoding="utf-8")
        job_com, dados_com = self.job(), fin.dados_para_finalizar(self.dir, A)
        self.assertEqual((com["fechar"], job_com, dados_com), (sem["fechar"], job_sem, dados_sem))
        self.assertEqual((com["fechar"]["numeros"], com["fechar"]["pulados"]), ([A], [{"numero": B, "motivo": "sem_descricao"}]))
        self.assertEqual(dados_com, ("feito " + A, None))  # only descricao_finalizacao, never descricao_editada
        for editado in ("lápis", "l\u00e1pis", "Título editado", "T\u00edtulo editado"):
            self.assertNotIn(editado, pedido_gravado)
        saida = sebrae_novos.caminho_saida(self.caminhos, com["arquivo"]).read_bytes()
        self.assertIn("Descrição editada no lápis de A", linha_xml(saida, 2))  # the Dashboard copy has the H...
        self.assertIn("Título editado de A", linha_xml(saida, 2))  # ...and the G
        self.assertEqual(self.runner.iniciadas, ["fechar", "fechar"])

    def test_titulo_g_nao_e_guardado_no_pedido_da_rotina(self):
        self.descrever(A)
        self.atualizar(self.edicao(A, G="Título que não pode ir ao pedido"))
        self.assertNotIn("Título que não", fin.caminho_job(self.dir).read_text(encoding="utf-8"))

    def test_sem_finalizar_softexpert_atualiza_o_dashboard_mas_nao_dispara_a_rotina(self):
        self.descrever(A)
        for corpo in ({"edicoes": [self.edicao(A)]}, {"edicoes": [self.edicao(A)], "finalizar_softexpert": False}):
            resposta = self.post(ATUALIZAR, json=corpo)
            self.assertEqual(resposta.status_code, 200, resposta.text)
            self.assertEqual(resposta.json()["fechar"], {
                "iniciado": False, "motivo": "finalização no SoftExpert não confirmada", "numeros": [], "pulados": [],
            })
            self.assertTrue(resposta.json()["conteudo_base64"])
        self.assertEqual(self.runner.iniciadas, [])
        self.assertFalse(fin.caminho_job(self.dir).exists())

    def test_d_finalizado_sem_r_responde_422_e_nao_dispara_nem_grava_saida(self):
        self.descrever(A)
        for corpo in ({"edicoes": [self.edicao(A, R="")], "finalizar_softexpert": True},
                      {"edicoes": [self.edicao(A, R="2026-11-05")], "finalizar_softexpert": True}):
            resposta = self.post(ATUALIZAR, json=corpo)
            self.assertEqual(resposta.status_code, 422, resposta.text)
            self.assertIn("DT ENCERRAMENTO", resposta.json()["detail"])
        self.assertEqual(self.runner.iniciadas, [])
        self.assertFalse(fin.caminho_job(self.dir).exists())

    def test_r_das_edicoes_vai_ao_job_como_encerramento(self):
        self.descrever(A)
        self.atualizar(self.edicao(A, R="05/11/2026 14:30"))
        job = self.job()
        self.assertEqual((job["numeros"], job["encerramentos"], job["encerramentos_manuais"]), ([A], {A: "05/11/2026 14:30"}, {}))

    def test_so_dispara_quando_d_vira_finalizado(self):
        self.descrever(A)
        corpo = self.atualizar(self.edicao(A, d="EM ABERTO"))
        self.assertEqual(corpo["fechar"], {"iniciado": False, "motivo": "", "numeros": [], "pulados": []})
        self.assertEqual(self.runner.iniciadas, [])

    def test_chamado_ja_finalizado_no_softexpert_nao_e_refeito(self):
        self.descrever(A)
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_OK, "30/10/2026 14:05")
        corpo = self.atualizar(self.edicao(A))
        self.assertEqual(corpo["fechar"]["pulados"], [{"numero": A, "motivo": "ja_finalizado"}])
        self.assertEqual(self.runner.iniciadas, [])

    def test_linha_sem_utic_nunca_chega_ao_softexpert(self):
        self.importar(montar(("Sem chamado", A), ultima=9, status=("EM ABERTO", "EM ABERTO")))
        corpo = self.atualizar({"numero": "linha:2", "D": "FINALIZADO", "R": R_USUARIO})
        self.assertEqual(corpo["fechar"]["pulados"], [{"numero": "linha:2", "motivo": "sem_numero"}])
        self.assertEqual(self.runner.iniciadas, [])

    def test_rotina_ocupada_nao_derruba_a_atualizacao_e_o_motivo_vai_na_resposta(self):
        self.descrever(A)
        self.runner.erro = DomainConflictError("Já há uma rotina em execução.")
        corpo = self.atualizar(self.edicao(A))
        self.assertFalse(corpo["fechar"]["iniciado"])
        self.assertIn("rotina", corpo["fechar"]["motivo"])
        self.assertFalse(fin.caminho_job(self.dir).exists())
        self.assertTrue(corpo["conteudo_base64"])

    def test_encerramento_ja_gravado_volta_para_a_coluna_r_quando_a_saida_e_refeita(self):
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_OK, "30/10/2026 14:05")
        corpo = self.atualizar({"numero": B, "B": "REDE"})
        saida = sebrae_novos.caminho_saida(self.caminhos, corpo["arquivo"]).read_bytes()
        self.assertRegex(linha_xml(saida, 2), R_1405)
        self.assertNotRegex(linha_xml(saida, 3), R_1405)
        self.assertEqual(saida, base64.b64decode(corpo["conteudo_base64"]))

    def test_encerramento_so_de_nao_encontrado_nao_vira_data(self):
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_NAO_ENCONTRADO)
        saida = base64.b64decode(self.atualizar({"numero": B, "B": "REDE"})["conteudo_base64"])
        self.assertNotRegex(linha_xml(saida, 2), R_1405)


class ResultadoEReenvioTest(FinalizarBase):
    def setUp(self):
        super().setUp()
        self.importar()

    def pendente(self):
        origem = self.dir / "origem.xlsx"
        origem.write_bytes(montar())
        return fin.guardar_pendente(self.dir, origem, datetime(2026, 10, 30, 17, 5, tzinfo=timezone.utc), motivo="sem login", tickets=[A])

    def test_sem_nada_o_resultado_vem_vazio(self):
        self.assertEqual(self.cliente.get(FINALIZAR).json(), {"em_andamento": False, "resultado": None, "sharepoint": None, "conflitos": 0})
        self.assertNotIn("fechar", self.cliente.get("/api/sebrae/novos").json())

    def test_resultado_e_aviso_do_sharepoint_aparecem_e_em_andamento_segue_o_runner(self):
        fin.gravar_resultado(self.dir, {"em_andamento": False, "resultados": [{"numero": A, "status": "ok"}]})
        pendente = self.pendente()
        self.runner.estado = {"estado": "em_andamento", "rotina": "fechar"}
        corpo = self.cliente.get(FINALIZAR).json()
        self.assertTrue(corpo["em_andamento"])
        self.assertEqual(corpo["resultado"]["resultados"][0]["numero"], A)
        self.assertEqual((corpo["sharepoint"]["falhou"], corpo["sharepoint"]["copia_local"]), (True, str(pendente)))
        self.assertEqual(len(corpo["sharepoint"]["sugestoes"]), 2)
        self.runner.estado = {"estado": "em_andamento", "rotina": "sebrae"}
        self.assertFalse(self.cliente.get(FINALIZAR).json()["em_andamento"])
        estado = self.cliente.get("/api/sebrae/novos").json()
        self.assertIn("fechar", estado)
        self.assertTrue(estado["sharepoint"]["falhou"])

    def test_reenviar_sem_copia_pendente_responde_422(self):
        self.assertEqual(self.post(REENVIAR).status_code, 422)
        self.assertEqual(self.runner.iniciadas, [])

    def test_reenviar_grava_pedido_de_reenvio_e_dispara_a_rotina(self):
        self.pendente()
        resposta = self.post(REENVIAR)
        self.assertEqual((resposta.status_code, resposta.json()), (202, {"iniciado": True}))
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertEqual(self.job()["acao"], fin.ACAO_REENVIAR)

    def test_reenviar_com_rotina_ocupada_responde_409(self):
        self.pendente()
        self.runner.erro = DomainConflictError("Já há uma rotina em execução.")
        self.assertEqual(self.post(REENVIAR).status_code, 409)
        self.assertFalse(fin.caminho_job(self.dir).exists())


ANTIGOS = "/api/sebrae/antigos/ler"


class LerAntigosTest(FinalizarBase):
    def test_dispara_a_rotina_antigos_com_202(self):
        self.importar()
        resposta = self.post(ANTIGOS)
        self.assertEqual((resposta.status_code, resposta.json()), (202, {"iniciado": True}))
        self.assertEqual(self.runner.iniciadas, ["antigos"])

    def test_rotina_ocupada_responde_409(self):
        self.importar()
        self.runner.erro = DomainConflictError("Já há uma rotina em execução.")
        self.assertEqual(self.post(ANTIGOS).status_code, 409)

    def test_sem_dashboard_importado_responde_422_sem_iniciar(self):
        self.assertEqual(self.post(ANTIGOS).status_code, 422)
        self.assertEqual(self.runner.iniciadas, [])

    def test_estado_traz_em_andamento_e_o_resumo_da_ultima_leitura(self):
        self.assertEqual(self.cliente.get(ANTIGOS).json(), {"em_andamento": False, "resultado": None})
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"concluido": True, "lidos": ["UTIC-2026-0001"], "falhas": {}})
        self.runner.estado = {"estado": "em_andamento", "rotina": "antigos"}
        corpo = self.cliente.get(ANTIGOS).json()
        self.assertTrue(corpo["em_andamento"])
        self.assertEqual(corpo["resultado"]["lidos"], ["UTIC-2026-0001"])
        self.runner.estado = {"estado": "em_andamento", "rotina": "sebrae"}
        self.assertFalse(self.cliente.get(ANTIGOS).json()["em_andamento"])


    def test_com_numero_dispara_so_esse_antigo(self):
        self.importar()
        resposta = self.post(ANTIGOS, json={"numero": "utic-2026-0001"})
        self.assertEqual((resposta.status_code, resposta.json()), (202, {"iniciado": True}))
        self.assertEqual(self.runner.iniciadas, [f"antigos:{A}"])

    def test_numero_invalido_ou_que_nao_e_antigo_em_aberto_responde_422(self):
        self.importar()
        for corpo in ({"numero": "abc"}, {"numero": C}, {"numero": "UTIC-2026-0999"}, {"numero": A, "extra": 1}):
            with self.subTest(corpo=corpo):
                self.assertEqual(self.post(ANTIGOS, json=corpo).status_code, 422)
        self.assertEqual(self.runner.iniciadas, [])


class LerAntigosSemRunnerTest(FinalizarBase):
    com_runner = False

    def test_sem_runner_responde_503(self):
        self.importar()
        self.assertEqual(self.post(ANTIGOS).status_code, 503)


def vinculo_manual(chamado, os, serie="BRX0001", fonte="simpress"):
    return {"fonte": fonte, "serie": serie, "os": os, "chamado": chamado}


class OsVinculadaCongeladaTest(FinalizarBase):
    """Foto da OS vinculada ao chamado, tirada quando a finalização é pedida (marca de OS finalizada da aba OS)."""

    def setUp(self):
        self.vinculos = []
        super().setUp()
        self.importar()
        self.descrever(A)

    def servicos_extras(self):
        return {"vinculos_os": lambda: self.vinculos}

    def finalizar_um(self):
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True})
        self.assertEqual(resposta.status_code, 202, resposta.text)

    def atualizar_finalizando(self):
        edicao = {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "FINALIZADO", "J": "INCIDENTE", "R": R_USUARIO}
        resposta = self.post(ATUALIZAR, json={"edicoes": [edicao], "finalizar_softexpert": True})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertTrue(resposta.json()["fechar"]["iniciado"])

    def congelada(self):
        return fin.ler_estado(self.dir)[A]["os_vinculada"]

    def test_finalizar_um_congela_o_vinculo_manual_e_a_foto_vale_mesmo_se_o_vinculo_mudar_depois(self):
        self.vinculos = [vinculo_manual(A, "1234", serie="BRX9")]
        self.finalizar_um()
        foto = self.congelada()
        self.assertEqual({k: foto[k] for k in ("fonte", "serie", "os", "origem")}, {"fonte": "simpress", "serie": "BRX9", "os": "1234", "origem": "manual"})
        self.assertTrue(foto["em"])
        self.vinculos = [vinculo_manual(A, "9999")]
        self.assertEqual(self.congelada(), foto)

    def test_atualizar_dashboard_com_finalizar_softexpert_congela_o_vinculo(self):
        self.vinculos = [vinculo_manual(A, "1234")]
        self.atualizar_finalizando()
        self.assertEqual((self.congelada()["os"], self.congelada()["origem"]), ("1234", "manual"))
        self.assertEqual(self.job()["numeros"], [A])

    def test_atualizar_sem_finalizar_softexpert_nao_congela_nada(self):
        self.vinculos = [vinculo_manual(A, "1234")]
        edicao = {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "FINALIZADO", "J": "INCIDENTE", "R": R_USUARIO}
        resposta = self.post(ATUALIZAR, json={"edicoes": [edicao], "finalizar_softexpert": False})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertNotIn("os_vinculada", fin.ler_estado(self.dir).get(A, {}))

    def test_vinculo_derivado_vale_quando_nao_ha_manual_e_o_manual_vence_o_derivado(self):
        derivados = [{"fonte": "oracle", "serie": "BRX2", "os": "20", "chamado": A, "origem": "dashboard"}]
        with patch.object(sebrae_vinculos, "vinculos_derivados", return_value=derivados):
            self.finalizar_um()
        self.assertEqual({k: self.congelada()[k] for k in ("fonte", "serie", "os", "origem")}, {"fonte": "oracle", "serie": "BRX2", "os": "20", "origem": "dashboard"})
        fin.consumir_job(self.dir)  # a rotina já leu o pedido: um novo pode ser gravado
        self.vinculos = [vinculo_manual(A, "10")]
        with patch.object(sebrae_vinculos, "vinculos_derivados", return_value=derivados):
            self.finalizar_um()
        self.assertEqual((self.congelada()["os"], self.congelada()["origem"]), ("10", "manual"))

    def test_varias_os_no_mesmo_chamado_congela_a_maior(self):
        self.vinculos = [vinculo_manual(A, "10"), vinculo_manual(A, "12", serie="BRX7"), vinculo_manual(A, "11")]
        self.finalizar_um()
        self.assertEqual((self.congelada()["os"], self.congelada()["serie"]), ("12", "BRX7"))

    def test_sem_vinculo_congela_nulo_e_a_finalizacao_segue(self):
        self.finalizar_um()
        self.assertIn("os_vinculada", fin.ler_estado(self.dir)[A])
        self.assertIsNone(self.congelada())
        self.assertEqual(self.runner.iniciadas, ["fechar"])

    def test_vinculos_derivados_quebrados_nunca_bloqueiam_a_finalizacao(self):
        with patch.object(sebrae_vinculos, "vinculos_derivados", side_effect=RuntimeError("falha simulada")):
            self.finalizar_um()  # só valem os manuais (nenhum): a finalização segue
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertEqual(self.job()["numeros"], [A])

    def espiar_derivados(self):
        chamadas = []

        def derivados(abertos, relatorio, indice=None, recusadas=None, *, chave_forte=True, manuais=()):
            chamadas.append((recusadas, chave_forte))
            return [{"fonte": "oracle", "serie": "BRX2", "os": "20", "chamado": A, "origem": "dashboard"}]

        return chamadas, derivados

    def test_recusas_legiveis_congelam_com_a_troca_por_chave_forte_ligada(self):
        chamadas, derivados = self.espiar_derivados()
        with patch.object(sebrae_vinculos, "vinculos_derivados", side_effect=derivados):
            self.finalizar_um()
        self.assertEqual(chamadas, [({}, True)])

    def test_registro_de_recusas_ilegivel_congela_sem_troca_por_chave_forte_e_a_finalizacao_segue(self):
        arquivo = self.dir / "sebrae_os_recusadas.json"
        arquivo.write_text("{ nao e json", encoding="utf-8")
        chamadas, derivados = self.espiar_derivados()
        with patch.object(sebrae_vinculos, "vinculos_derivados", side_effect=derivados):
            self.finalizar_um()
        self.assertEqual(chamadas, [(None, False)])  # estrito: sem recusas lidas, a troca por chave forte fica desligada
        self.assertEqual(self.congelada()["os"], "20")
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertEqual(arquivo.read_text(encoding="utf-8"), "{ nao e json")  # o registro ilegível é preservado

    def test_falha_no_congelamento_deixa_o_job_gravado_e_sem_foto(self):
        with patch.object(fin, "congelar_os_vinculada", side_effect=RuntimeError("falha simulada")):
            self.finalizar_um()
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertNotIn("os_vinculada", fin.ler_estado(self.dir).get(A, {}))
        self.assertEqual(self.job()["numeros"], [A])

    def test_pedido_anterior_ainda_nao_consumido_responde_409_e_nao_refaz_a_foto(self):
        self.vinculos = [vinculo_manual(A, "1234")]
        self.finalizar_um()
        foto = self.congelada()
        self.vinculos = [vinculo_manual(A, "5678")]
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True})
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertEqual(self.congelada(), foto)


class MarcaSaiuDoDashboardTest(FinalizarBase):
    """Fonte c da marca: chamado aberto na importação anterior que sumiu da nova, sem finalização pelo site."""

    def setUp(self):
        self.vinculos = [vinculo_manual(A, "1234", serie="BRX1"), vinculo_manual(B, "2222", serie="BRX2")]
        super().setUp()
        self.arquivo = marcas.caminho_marcas(self.dir)
        self.importar()  # abertos: A e B (C já vem FINALIZADO)

    def servicos_extras(self):
        return {"vinculos_os": lambda: self.vinculos}

    def importar_so(self, *numeros, status=None):
        status = status or tuple("EM ABERTO" for _ in numeros)
        self.importar(montar(numeros, ultima=9, status=status))

    def registros(self):
        if not self.arquivo.exists():
            return {}
        return json.loads(self.arquivo.read_text(encoding="utf-8"))["marcas"]

    def test_chamado_que_sumiu_dos_abertos_gera_registro_congelado_com_a_os_do_vinculo(self):
        self.importar_so(B)
        registros = list(self.registros().values())
        self.assertEqual(len(registros), 1)
        registro = registros[0]
        self.assertEqual(
            {k: registro[k] for k in ("serie", "os", "chamado", "origem", "motivo")},
            {"serie": "BRX1", "os": "1234", "chamado": A, "origem": "outro_tecnico", "motivo": "saiu_do_dashboard"},
        )
        self.assertTrue(registro["detectado_em"])

    def test_chamado_que_segue_aberto_nao_gera_registro(self):
        self.importar_so(A, B)
        self.assertEqual(self.registros(), {})

    def test_chamado_finalizado_pelo_site_nao_vira_marca_de_outro_tecnico(self):
        fin.registrar_finalizacao(self.dir, A, fin.STATUS_OK, "30/10/2026 14:05")
        self.importar_so(B)
        self.assertEqual(self.registros(), {})

    def test_finalizado_no_novo_dashboard_sem_ok_do_site_conta_como_saida(self):
        self.importar_so(A, B, status=("FINALIZADO", "EM ABERTO"))
        self.assertEqual([r["chamado"] for r in self.registros().values()], [A])

    def test_sem_vinculo_nenhum_registro_e_gravado(self):
        self.vinculos = []
        with patch.object(sebrae_vinculos, "vinculos_derivados", return_value=[]):
            self.importar_so(B)
        self.assertEqual(self.registros(), {})

    def test_vinculo_derivado_e_calculado_com_os_abertos_antigos(self):
        vistos = []

        def derivados(abertos, relatorio, indice=None, recusadas=None, *, chave_forte=True, manuais=()):
            vistos.append(sorted(a["numero"] for a in abertos))
            return [{"fonte": "oracle", "serie": "BRX3", "os": "30", "chamado": A, "origem": "dashboard"}]

        self.vinculos = []
        with patch.object(sebrae_vinculos, "vinculos_derivados", side_effect=derivados):
            self.importar_so(B)
        self.assertEqual(vistos, [[A, B]])  # os abertos ANTIGOS: a linha de A já saiu do novo Dashboard
        self.assertEqual([(r["serie"], r["os"]) for r in self.registros().values()], [("BRX3", "30")])

    def test_registro_de_recusas_ilegivel_registra_a_marca_sem_troca_por_chave_forte_e_a_importacao_segue(self):
        (self.dir / "sebrae_os_recusadas.json").write_text("{ nao e json", encoding="utf-8")
        chamadas = []

        def derivados(abertos, relatorio, indice=None, recusadas=None, *, chave_forte=True, manuais=()):
            chamadas.append((recusadas, chave_forte))
            return [{"fonte": "oracle", "serie": "BRX3", "os": "30", "chamado": A, "origem": "dashboard"}]

        self.vinculos = []  # sem vínculo manual, o derivado é consultado
        with patch.object(sebrae_vinculos, "vinculos_derivados", side_effect=derivados):
            self.importar_so(B)  # ``importar`` exige 200: o registro ilegível não derruba a importação
        self.assertEqual(chamadas, [(None, False)])  # estrito: sem recusas lidas, a troca por chave forte fica desligada
        self.assertEqual([r["os"] for r in self.registros().values()], ["30"])

    def test_marcas_ilegiveis_param_a_importacao_antes_de_gravar_e_preservam_o_arquivo(self):
        self.arquivo.write_text("{quebrado", encoding="utf-8")
        antes = sebrae_novos.ler_existentes(self.caminhos.existentes)
        conteudo = montar((B,), ultima=9, status=("EM ABERTO",))
        resposta = self.post("/api/sebrae/dashboard", files={"file": ("Dashboard.xlsx", conteudo, "application/octet-stream")})
        self.assertEqual(resposta.status_code, 503, resposta.text)
        self.assertEqual(self.arquivo.read_text(encoding="utf-8"), "{quebrado")
        self.assertEqual(sebrae_novos.ler_existentes(self.caminhos.existentes), antes)  # a importação anterior segue valendo

    def test_falha_inesperada_ao_detectar_nao_bloqueia_a_importacao_e_so_registra_o_tipo_no_log(self):
        antes = sebrae_novos.ler_existentes(self.caminhos.existentes)
        conteudo = montar((B,), ultima=9, status=("EM ABERTO",))
        with patch.object(marcas, "detectar_saidas", side_effect=RuntimeError("falha simulada")):
            with self.assertLogs("routers.sebrae_dashboard", level="WARNING") as log:
                resposta = self.post("/api/sebrae/dashboard", files={"file": ("Dashboard.xlsx", conteudo, "application/octet-stream")})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertNotIn("falha simulada", resposta.text)
        self.assertTrue(any("RuntimeError" in r.getMessage() and "falha simulada" not in r.getMessage() for r in log.records))
        self.assertNotEqual(sebrae_novos.ler_existentes(self.caminhos.existentes), antes)  # o novo Dashboard foi importado
        self.assertEqual(self.registros(), {})

    def test_saida_com_serie_que_normaliza_para_vazio_nao_bloqueia_a_importacao_e_as_demais_sao_gravadas(self):
        self.vinculos = [vinculo_manual(A, "1234", serie="-"), vinculo_manual(B, "2222", serie="BRX2")]
        with self.assertLogs(marcas.logger, level="WARNING") as log:  # prova que a saída de A chegou ao tratamento novo
            self.importar(montar((C,), ultima=9, status=("FINALIZADO",)))  # ``importar`` exige 200; A e B saíram
        self.assertTrue(any("erro=DomainValidationError" in r.getMessage() and A not in r.getMessage() for r in log.records))
        self.assertEqual([(r["chamado"], r["serie"]) for r in self.registros().values()], [(B, "BRX2")])


class MarcasDerivadosDoServidorTest(unittest.TestCase):
    """``main._marcas_derivados`` (marcas de OS lidas pelo servidor) também grava: recusas ilegíveis desligam a troca por chave forte."""

    def chamar(self, conteudo=None):
        import main

        chamadas = []

        def derivados(abertos, relatorio, indice=None, recusadas=None, *, chave_forte=True, manuais=()):
            chamadas.append((recusadas, chave_forte))
            return []

        with tempfile.TemporaryDirectory() as pasta:
            if conteudo is not None:
                (Path(pasta) / "sebrae_os_recusadas.json").write_text(conteudo, encoding="utf-8")
            with patch.object(main, "STATE_DIR", Path(pasta)), patch.object(main, "_dashboard_ticket_report", return_value=None),                     patch.object(sebrae_vinculos, "vinculos_derivados", side_effect=derivados):
                self.assertEqual(main._marcas_derivados({"abertos": []}, [])(), [])
        return chamadas

    def test_registro_legivel_liga_a_chave_forte_e_ilegivel_desliga(self):
        self.assertEqual(self.chamar(), [({}, True)])
        self.assertEqual(self.chamar("{ nao e json"), [(None, False)])


class ConflitosRotasTest(FinalizarBase):
    URL = "/api/sebrae/dashboard/conflitos"
    CONFLITOS = [
        {"id": "aaaaaaaaaaaa", "chamado": A, "coluna": "J", "sharepoint": "valor do SP", "site": "valor do site", "tipo": "celula", "aceita_site": True},
        {"id": "bbbbbbbbbbbb", "chamado": B, "coluna": "", "sharepoint": "", "site": "", "tipo": "linha_apagada"},  # conflito antigo, sem ``aceita_site``: aceita os dois
        {"id": "dddddddddddd", "chamado": "linha:2", "coluna": "J", "sharepoint": "", "site": "valor do site", "tipo": "celula", "aceita_site": False},
    ]

    def setUp(self):
        super().setUp()
        self.importar()
        self.versao = sebrae_novos.ler_existentes(self.caminhos.existentes)["versao"]

    def gravar(self, escolhas=None):
        fin.gravar_conflitos(self.dir, base_sha256="a" * 64, sharepoint_sha256="b" * 64, gerado_sha256="c" * 64, conflitos=self.CONFLITOS)
        if escolhas:
            dados = fin.ler_conflitos(self.dir)
            fin.caminho_conflitos(self.dir).write_text(json.dumps({**dados, "escolhas": escolhas}), encoding="utf-8")

    def test_post_confere_a_versao_dentro_da_trava_da_importacao(self):
        # 26/11/2026: uma reimportação não pode entrar entre conferir a versão e gravar as escolhas
        from core import integrity

        self.gravar()
        chave = integrity._canonical(self.caminhos.existentes.parent / "sebrae_dashboard_base.guard")
        original, vistos = sebrae_novos.ler_existentes, []

        def espiao(caminho):
            trava = integrity._PROCESS_LOCKS.get(chave)
            vistos.append(trava is not None and trava._is_owned())
            return original(caminho)
        with patch.object(sebrae_novos, "ler_existentes", side_effect=espiao):
            resposta = self.cliente.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "site"}, "versao_importacao": self.versao})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(vistos, [True])

    def test_get_sem_arquivo_responde_vazio_e_sem_cache(self):
        resposta = self.cliente.get(self.URL)
        self.assertEqual(resposta.status_code, 200)
        self.assertEqual(resposta.json(), {"conflitos": [], "escolhas": {}, "criado_em": "", "versao_importacao": self.versao})
        self.assertEqual(resposta.headers["cache-control"], "no-store")
        self.caminhos.existentes.unlink()
        self.assertEqual(self.cliente.get(self.URL).json()["versao_importacao"], "")  # sem importação

    def test_get_com_arquivo_devolve_conflitos_escolhas_e_data(self):
        self.gravar({"aaaaaaaaaaaa": "site"})
        corpo = self.cliente.get(self.URL).json()
        self.assertEqual([{k: v for k, v in c.items() if k not in ("titulo", "solicitante")} for c in corpo["conflitos"]], self.CONFLITOS)
        self.assertEqual(corpo["escolhas"], {"aaaaaaaaaaaa": "site"})
        self.assertTrue(corpo["criado_em"])
        self.assertEqual(corpo["versao_importacao"], self.versao)

    def test_get_traz_titulo_e_solicitante_da_base_ou_dos_novos_mascarados_sem_gravar(self):
        repetido, finalizado, novo, sumido = "UTIC-2026-0004", "UTIC-2026-0005", "UTIC-2026-0006", "UTIC-2026-0099"
        # gravados crus, sem a máscara da importação: a resposta mascara de novo
        existentes = json.loads(self.caminhos.existentes.read_text(encoding="utf-8"))
        existentes.update(numeros=[A, B, repetido, finalizado], abertos=[
            {"numero": A, "chamado": A, "titulo": "Troca de toner CPF 529.982.247-25", "usuario": "Pessoa Sintética 529.982.247-25"},
            {"numero": "linha:2", "chamado": "Sem chamado", "titulo": "Sem UTIC", "usuario": "Outra"},
            {"numero": "linha:5", "chamado": repetido, "titulo": "Primeira", "usuario": "X"},
            {"numero": "linha:6", "chamado": repetido, "titulo": "Segunda", "usuario": "Y"},
        ])
        self.caminhos.existentes.write_text(json.dumps(existentes), encoding="utf-8")
        self.caminhos.novos.write_text(json.dumps({"chamados": [
            {"numero": novo, "titulo": "Novo 111.444.777-35", "solicitante": "Solicitante Novo"},
            {"numero": finalizado, "titulo": "Do SoftExpert", "solicitante": "Não usar"},  # está na base: vale só a base
        ]}), encoding="utf-8")
        conflitos = [
            {**self.CONFLITOS[0]},
            {**self.CONFLITOS[2]},  # linha:2
            {"id": "eeeeeeeeeeee", "chamado": repetido, "coluna": "J", "sharepoint": "a", "site": "b", "tipo": "celula", "aceita_site": False},
            {"id": "ffffffffffff", "chamado": finalizado, "coluna": "J", "sharepoint": "a", "site": "b", "tipo": "celula", "aceita_site": True},
            {"id": "111111111111", "chamado": novo, "coluna": "J", "sharepoint": "a", "site": "b", "tipo": "celula", "aceita_site": True},
            {"id": "222222222222", "chamado": sumido, "coluna": "J", "sharepoint": "a", "site": "b", "tipo": "celula", "aceita_site": True},
        ]
        fin.gravar_conflitos(self.dir, base_sha256="a" * 64, sharepoint_sha256="b" * 64, gerado_sha256="c" * 64, conflitos=conflitos)
        antes = fin.caminho_conflitos(self.dir).read_bytes()
        corpo = self.cliente.get(self.URL).json()
        self.assertEqual([(c["id"], c["titulo"], c["solicitante"]) for c in corpo["conflitos"]], [
            ("aaaaaaaaaaaa", "Troca de toner CPF ***.***.***-**", "Pessoa Sintética ***.***.***-**"),
            ("dddddddddddd", "", ""), ("eeeeeeeeeeee", "", ""), ("ffffffffffff", "", ""),
            ("111111111111", "Novo ***.***.***-**", "Solicitante Novo"), ("222222222222", "", ""),
        ])
        self.assertNotIn("529.982.247-25", json.dumps(corpo))
        self.assertEqual(fin.caminho_conflitos(self.dir).read_bytes(), antes)  # o GET não grava o arquivo

    def test_estado_da_finalizacao_traz_a_contagem_de_conflitos(self):
        self.assertEqual(self.cliente.get(FINALIZAR).json()["conflitos"], 0)
        self.gravar()
        self.assertEqual(self.cliente.get(FINALIZAR).json()["conflitos"], 3)
        fin.concluir_conflitos(self.dir)
        self.assertEqual(self.cliente.get(FINALIZAR).json()["conflitos"], 0)

    def test_post_grava_escolhas_somando_as_anteriores_e_mantem_os_outros_campos(self):
        self.gravar({"aaaaaaaaaaaa": "site"})
        antes = fin.ler_conflitos(self.dir)
        resposta = self.post(self.URL, json={"escolhas": {"bbbbbbbbbbbb": "sharepoint"}})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        esperado = {"aaaaaaaaaaaa": "site", "bbbbbbbbbbbb": "sharepoint"}
        self.assertEqual(resposta.json(), {"escolhas": esperado, "enviar": {"iniciado": False, "motivo": ""}})
        depois = fin.ler_conflitos(self.dir)
        self.assertEqual(depois["escolhas"], esperado)
        self.assertEqual({k: v for k, v in depois.items() if k != "escolhas"}, {k: v for k, v in antes.items() if k != "escolhas"})
        self.assertEqual(self.runner.iniciadas, [])

    def test_post_recusa_id_inexistente_valor_invalido_campo_extra_e_sem_conflitos(self):
        self.assertEqual(self.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "site"}}).status_code, 422)  # sem arquivo
        self.gravar()
        antes = fin.caminho_conflitos(self.dir).read_bytes()
        for corpo in (
            {"escolhas": {"cccccccccccc": "site"}},
            {"escolhas": {"aaaaaaaaaaaa": "site", "cccccccccccc": "sharepoint"}},
            {"escolhas": {"aaaaaaaaaaaa": "outro"}},
            {"escolhas": {"aaaaaaaaaaaa": "site"}, "enviar": "sim"},
            {"escolhas": {"aaaaaaaaaaaa": "site"}, "extra": 1},
            {},
        ):
            with self.subTest(corpo=corpo):
                self.assertEqual(self.post(self.URL, json=corpo).status_code, 422)
        self.assertEqual(fin.caminho_conflitos(self.dir).read_bytes(), antes)
        self.assertEqual(self.runner.iniciadas, [])
        fin.concluir_conflitos(self.dir)  # lista vazia: nada a escolher
        self.assertEqual(self.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "site"}}).status_code, 422)

    def test_post_sem_versao_ou_com_versao_antiga_responde_409_e_nao_grava_nem_inicia_o_envio(self):
        self.gravar()
        antes = fin.caminho_conflitos(self.dir).read_bytes()
        for versao in ("", "0" * 32):
            for enviar in (False, True):
                with self.subTest(versao=versao, enviar=enviar):
                    resposta = self.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "sharepoint"}, "enviar": enviar, "versao_importacao": versao})
                    self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertEqual(fin.caminho_conflitos(self.dir).read_bytes(), antes)
        self.assertEqual(self.runner.iniciadas, [])
        self.caminhos.existentes.unlink()  # sem importação nenhuma
        self.assertEqual(self.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "sharepoint"}, "versao_importacao": self.versao}).status_code, 422)

    def test_post_recusa_site_em_conflito_que_nao_aceita_o_site_sem_mostrar_valores_e_aceita_sharepoint(self):
        self.gravar()
        antes = fin.caminho_conflitos(self.dir).read_bytes()
        resposta = self.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "site", "dddddddddddd": "site"}, "enviar": True})
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], "Esse conflito só pode manter o valor do SharePoint.")
        self.assertNotIn("valor do site", resposta.text)
        self.assertEqual(fin.caminho_conflitos(self.dir).read_bytes(), antes)
        self.assertEqual(self.runner.iniciadas, [])
        certo = self.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "site", "bbbbbbbbbbbb": "site", "dddddddddddd": "sharepoint"}, "versao_importacao": self.versao})
        self.assertEqual(certo.status_code, 200, certo.text)  # ``site`` vale no conflito comum e no antigo sem a chave
        self.assertEqual(fin.escolhas_dos_conflitos(self.dir), {"aaaaaaaaaaaa": "site", "bbbbbbbbbbbb": "site", "dddddddddddd": "sharepoint"})

    def test_post_com_enviar_inicia_a_rotina_enviar_depois_de_gravar(self):
        self.gravar()
        resposta = self.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "sharepoint"}, "enviar": True})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.json()["enviar"], {"iniciado": True, "motivo": ""})
        self.assertEqual(self.runner.iniciadas, ["enviar"])
        self.assertEqual(fin.escolhas_dos_conflitos(self.dir), {"aaaaaaaaaaaa": "sharepoint"})

    def test_post_com_enviar_e_rotina_ocupada_grava_a_escolha_e_explica_sem_iniciar(self):
        self.gravar()
        self.runner.estado = {"estado": "em_andamento", "rotina": "sebrae"}
        corpo = self.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "site"}, "enviar": True}).json()
        self.assertFalse(corpo["enviar"]["iniciado"])
        self.assertIn("rotina em execução", corpo["enviar"]["motivo"])
        self.assertEqual(self.runner.iniciadas, [])
        self.assertEqual(fin.escolhas_dos_conflitos(self.dir), {"aaaaaaaaaaaa": "site"})


class ConflitosSemRunnerTest(FinalizarBase):
    com_runner = False
    URL = ConflitosRotasTest.URL
    CONFLITOS = ConflitosRotasTest.CONFLITOS
    gravar = ConflitosRotasTest.gravar

    def setUp(self):
        super().setUp()
        self.importar()

    def test_post_com_enviar_sem_automacao_so_grava(self):
        self.gravar()
        corpo = self.post(self.URL, json={"escolhas": {"aaaaaaaaaaaa": "site"}, "enviar": True}).json()
        self.assertEqual(corpo["enviar"], {"iniciado": False, "motivo": "A automação não está disponível neste servidor."})
        self.assertEqual(fin.escolhas_dos_conflitos(self.dir), {"aaaaaaaaaaaa": "site"})



class ChamadoAbertoNoSoftExpertTest(AtualizarBase):
    """Decisão do usuário (03/12/2026): D=FINALIZADO de chamado ainda aberto na última leitura da fila do SoftExpert é recusado com
    409 (``chamado_aberto_softexpert``), salvo ``forcar_finalizacao: true`` (modal), que fica registrado; só a fechar grava D depois do ok."""

    LIDA_EM = "2026-12-03T09:15:00-03:00"

    def setUp(self):
        super().setUp()
        sebrae_novos.salvar_novos(self.caminhos.novos, [], [], 0, {}, fila_aberta=[A, B], fila_lida_em=self.LIDA_EM)

    def saida(self):
        return sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx")

    def assert_bloqueado(self, resposta, numeros):
        self.assertEqual(resposta.status_code, 409, resposta.text)
        detalhe = resposta.json()["detail"]
        self.assertEqual(detalhe["codigo"], "chamado_aberto_softexpert")
        self.assertEqual(detalhe["numeros"], numeros)
        self.assertEqual(detalhe["fila_lida_em"], self.LIDA_EM)
        self.assertEqual(detalhe["msg"], "Chamado ainda aberto no SoftExpert na última leitura (03/12/2026 09:15). "
                                          "Leia a fila de novo ou force a finalização no Dashboard.")

    def test_atualizar_sem_finalizar_com_d_finalizado_de_chamado_aberto_responde_409_sem_gravar(self):
        resposta = self.post(ATUALIZAR, json={"edicoes": [self.edicao(A)], "finalizar_softexpert": False})
        self.assert_bloqueado(resposta, [A])
        self.assertEqual(resposta.json()["detail"]["sem_dados"], [])  # sem finalizar, nada é triado para a fechar
        self.assertFalse(self.saida().exists())
        self.assertEqual(self.runner.iniciadas, [])
        self.assertNotIn("forcadas", fin.ler_estado(self.dir).get(A, {}))

    def test_forcar_grava_o_finalizado_e_registra_a_auditoria_e_o_proximo_envio_pergunta_de_novo(self):
        corpo = self.atualizar(self.edicao(A), finalizar_softexpert=False, forcar_finalizacao=True)
        self.assertTrue(corpo["conteudo_base64"])
        self.assertIn("FINALIZADO", linha_xml(self.saida().read_bytes(), 2))
        forcadas = fin.ler_estado(self.dir)[A]["forcadas"]
        self.assertEqual([f["fila_lida_em"] for f in forcadas], [self.LIDA_EM])
        self.assertEqual(set(forcadas[0]), {"em", "fila_lida_em"})  # só data/hora, nada de pessoa
        self.assertFalse(fin.ja_finalizado(self.dir, A))  # forçar não conta como finalizado no SoftExpert
        resposta = self.post(ATUALIZAR, json={"edicoes": [self.edicao(A)], "finalizar_softexpert": False})
        self.assertEqual(resposta.status_code, 409, resposta.text)  # mesma leitura: forçar não libera o próximo envio (04/12/2026)
        self.atualizar(self.edicao(A), finalizar_softexpert=False, forcar_finalizacao=True)
        self.assertEqual(len(fin.ler_estado(self.dir)[A]["forcadas"]), 2)  # cada envio forçado fica registrado

    def test_forcar_so_aceita_booleano_de_verdade(self):
        resposta = self.post(ATUALIZAR, json={"edicoes": [self.edicao(A)], "finalizar_softexpert": False, "forcar_finalizacao": "true"})
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertFalse(self.saida().exists())

    def test_fora_da_fila_ou_ja_finalizado_por_este_site_nao_bloqueia(self):
        sebrae_novos.salvar_novos(self.caminhos.novos, [], [], 0, {}, fila_aberta=[B], fila_lida_em=self.LIDA_EM)
        self.atualizar(self.edicao(A), finalizar_softexpert=False)  # A não está mais na fila
        fin.registrar_finalizacao(self.dir, B, fin.STATUS_OK, "30/10/2026 14:05")
        self.atualizar(self.edicao(B), finalizar_softexpert=False)  # a rotina fechar já finalizou B (ok do SoftExpert)
        fin.registrar_finalizacao(self.dir, B, fin.STATUS_OUTRO_TECNICO, "30/10/2026 14:05")
        self.atualizar(self.edicao(B), finalizar_softexpert=False)  # finalizado por outro técnico pela rotina
        self.assertEqual([n for n, item in fin.ler_estado(self.dir).items() if "forcadas" in item], [])

    def test_sem_leitura_da_fila_registrada_nao_bloqueia(self):
        self.caminhos.novos.unlink()
        self.atualizar(self.edicao(A), finalizar_softexpert=False)
        sebrae_novos.salvar_novos(self.caminhos.novos, [], [], 0, {})  # arquivo de antes do campo: sem fila
        self.assertIsNone(sebrae_novos.ler_fila_aberta(self.caminhos.novos))
        self.atualizar(self.edicao(B), finalizar_softexpert=False)

    def test_atualizar_com_finalizar_leva_os_marcados_a_fechar_sem_d_na_copia(self):
        self.descrever(A)
        corpo = self.atualizar(self.edicao(A))
        self.assertEqual(corpo["fechar"]["numeros"], [A])
        linha = linha_xml(self.saida().read_bytes(), 2)
        self.assertNotIn("FINALIZADO", linha)  # erro do portal: o Dashboard fica sem FINALIZADO
        self.assertNotRegex(linha, r'<c r="R2"')
        self.assertIn("REDE", linha)

    def test_atualizar_com_finalizar_bloqueia_o_marcado_que_nao_vai_a_fechar(self):
        resposta = self.post(ATUALIZAR, json={"edicoes": [self.edicao(A)], "finalizar_softexpert": True})  # sem descrição: pulado
        self.assert_bloqueado(resposta, [A])
        self.assertEqual(resposta.json()["detail"]["sem_dados"], [A])  # o modal avisa que forçar não finaliza no SoftExpert
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())
        self.assertFalse(self.saida().exists())

    def test_outro_tecnico_que_vai_a_fechar_nao_passa_pela_fila_no_atualizar(self):
        # A fechar decide: acha o chamado e finaliza (ok) ou, sem achar, o registra como outro técnico; a fila não bloqueia antes.
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"falhas": {A: "não está na lista"}, "nao_encontrados": [A]})
        self.descrever(A)
        corpo = self.atualizar(self.edicao(A), confirmar_outro_tecnico=[A])
        self.assertTrue(corpo["fechar"]["iniciado"])
        self.assertEqual(corpo["fechar"]["numeros"], [A])
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertNotIn("FINALIZADO", linha_xml(self.saida().read_bytes(), 2))
        self.assertNotIn("forcadas", fin.ler_estado(self.dir).get(A, {}))

    def test_outro_tecnico_que_vai_a_fechar_nao_passa_pela_fila_no_cartao(self):
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"falhas": {A: "não está na lista"}, "nao_encontrados": [A]})
        self.descrever(A)
        cartao = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [self.edicao(A)], "confirmar_outro_tecnico": True})
        self.assertEqual(cartao.status_code, 202, cartao.text)
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertNotIn("FINALIZADO", linha_xml(self.saida().read_bytes(), 2))
        self.assertNotIn("forcadas", fin.ler_estado(self.dir).get(A, {}))

    def test_cartao_outro_tecnico_sem_edicoes_tambem_vai_a_fechar_sem_checar_a_fila(self):
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"falhas": {A: "não está na lista"}, "nao_encontrados": [A]})
        self.descrever(A)
        with patch("domains.sebrae_dashboard_atualizacao.exigir_outro_tecnico"):  # isola o ramo sem cópia
            resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "confirmar_outro_tecnico": True})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertNotIn("forcadas", fin.ler_estado(self.dir).get(A, {}))

    def test_outro_tecnico_que_nao_vai_a_fechar_continua_passando_pela_fila(self):
        sebrae_novos.salvar_resultado_antigos(self.caminhos, {"falhas": {A: "não está na lista"}, "nao_encontrados": [A]})
        # sem descrição: A é pulado (não vai à fechar) e o confirmado como outro técnico iria FINALIZADO à cópia
        resposta = self.post(ATUALIZAR, json={"edicoes": [self.edicao(A)], "finalizar_softexpert": True, "confirmar_outro_tecnico": [A]})
        self.assert_bloqueado(resposta, [A])
        self.assertEqual(self.runner.iniciadas, [])
        self.assertFalse(self.saida().exists())

    def test_forcado_registra_a_auditoria_mesmo_quando_so_o_download_sai(self):
        with patch.object(sebrae_novos, "salvar_planilha", side_effect=OSError("disco cheio")):
            corpo = self.atualizar(self.edicao(A), finalizar_softexpert=False, forcar_finalizacao=True)
        self.assertTrue(corpo["conteudo_base64"])  # o download segue, já com a auditoria gravada
        self.assertFalse(self.saida().exists())
        self.assertEqual(len(fin.ler_estado(self.dir)[A]["forcadas"]), 1)

    def test_copia_nao_gravada_com_finalizar_devolve_os_adiados(self):
        self.descrever(A)
        with patch.object(sebrae_novos, "salvar_planilha", side_effect=OSError("disco cheio")):
            corpo = self.atualizar(self.edicao(A))
        self.assertFalse(corpo["fechar"]["iniciado"])
        self.assertEqual(corpo["fechar"]["adiados"], [A])  # o download saiu sem D e R de A
        self.assertEqual(self.runner.iniciadas, [])

    def test_falha_na_auditoria_do_forcado_recusa_antes_de_gravar(self):
        with patch.object(fin, "registrar_finalizacao_forcada", side_effect=OSError("disco")):
            resposta = self.post(ATUALIZAR, json={"edicoes": [self.edicao(A)], "finalizar_softexpert": False, "forcar_finalizacao": True})
        self.assertEqual(resposta.status_code, 503, resposta.text)
        self.assertFalse(self.saida().exists())  # nada gravado: nem cópia nem download
        self.assertNotIn("conteudo_base64", resposta.text)
        self.assertEqual(self.runner.iniciadas, [])

    def test_adiados_e_finalizados_comparados_pela_chave_canonica(self):
        from domains import sebrae_dashboard_atualizacao as atualizacao
        self.assertEqual(atualizacao._canon(A.lower()), A)
        self.assertEqual(atualizacao._canon(" " + A + " "), A)
        self.assertEqual(atualizacao._canon("linha:27"), "linha:27")
        self.descrever(A)
        # adiar devolve a chave em outro formato: mesmo assim A vai à cópia sem D e não passa pela fila
        with patch("domains.sebrae_dashboard_rotinas.triar_marcados", return_value=([A.lower()], [], {A: R_USUARIO})):
            resposta = self.post(ATUALIZAR, json={"edicoes": [self.edicao(A)], "finalizar_softexpert": True})
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertNotIn("FINALIZADO", linha_xml(self.saida().read_bytes(), 2))

    def test_cartao_finalizar_normal_nao_e_bloqueado_e_nao_grava_d_antes_da_rotina(self):
        self.descrever(A)
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [self.edicao(A)]})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        self.assertNotIn("FINALIZADO", linha_xml(self.saida().read_bytes(), 2))

    def test_cartao_bloqueia_outro_chamado_finalizado_a_mao_nas_edicoes(self):
        self.descrever(A)
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [self.edicao(A), self.edicao(B)]})
        self.assert_bloqueado(resposta, [B])
        self.assertEqual(self.runner.iniciadas, [])
        self.assertFalse(self.saida().exists())

    def test_linha_aberta_de_utic_repetido_com_chave_linha_n_tambem_e_bloqueada(self):
        # Linha 2 = A FINALIZADO antiga, linha 3 = A EM ABERTO nova: a aberta recebe a chave linha:3 e não pode escapar do 409.
        self.importar(montar((A, A, C), ultima=9, status=("FINALIZADO", "EM ABERTO", "FINALIZADO")))
        abertos = sebrae_novos.ler_existentes(self.caminhos.existentes)["abertos"]
        self.assertEqual([a["numero"] for a in abertos], ["linha:3"])
        resposta = self.post(ATUALIZAR, json={"edicoes": [self.edicao("linha:3")], "finalizar_softexpert": False})
        self.assert_bloqueado(resposta, [A])
        self.assertFalse(self.saida().exists())
        self.atualizar(self.edicao("linha:3"), finalizar_softexpert=False, forcar_finalizacao=True)
        self.assertEqual([f["fila_lida_em"] for f in fin.ler_estado(self.dir)[A]["forcadas"]], [self.LIDA_EM])
        self.assertIn("FINALIZADO", linha_xml(self.saida().read_bytes(), 3))

    def test_cartao_com_forcar_audita_so_o_outro_e_o_proprio_vai_a_copia_sem_d_e_r(self):
        self.descrever(A)
        resposta = self.post(FINALIZAR, json={"numero": A, "confirmado": True, "edicoes": [self.edicao(A), self.edicao(B)],
                                              "forcar_finalizacao": True})
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        estado = fin.ler_estado(self.dir)
        self.assertNotIn("forcadas", estado.get(A, {}))  # A vai à fechar: não é forçado
        self.assertEqual(len(estado[B]["forcadas"]), 1)
        copia = self.saida().read_bytes()
        self.assertNotIn("FINALIZADO", linha_xml(copia, 2))
        self.assertNotRegex(linha_xml(copia, 2), r'<c r="R2"')
        self.assertIn("FINALIZADO", linha_xml(copia, 3))


R_DASHBOARD = "02/12/2026 10:25"


def dashboard_com_c_finalizado(b="REDE", r=R_DASHBOARD, titulo="", r_so_data=False):
    """A e B EM ABERTO; C (linha 4) FINALIZADO no Dashboard, com B, título (G) e R gravados (R serial, como o Excel guarda).

    ``b=""``: sem B na linha. ``r_so_data``: R serial inteiro (só a data, ``dd/MM/aaaa`` sem hora)."""
    conteudo = montar((A, B, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO"))
    if b:
        conteudo = _trocar_na_folha(conteudo, '<c r="C4"', texto("B4", b) + '<c r="C4"')
    if r:
        serial = sebrae_dashboard_gravacao._serial(r)
        serial = str(int(float(serial))) if r_so_data else serial
        conteudo = _trocar_na_folha(conteudo, '<c r="T4"', f'<c r="R4" s="5"><v>{serial}</v></c><c r="T4"')
    if titulo:
        conteudo = _trocar_na_folha(conteudo, f"titulo {C}", titulo)
    return conteudo


class FinalizadoNoDashboardAbertoNaFilaTest(FinalizarBase):
    """Decisão do usuário (05/12/2026): chamado FINALIZADO no Dashboard e ainda aberto na fila do SoftExpert (aviso
    "Aberto no SoftExpert, finalizado no Dashboard") pode ser finalizado no SoftExpert só pela rota (a tela não tem botão); remoção de acesso ou
    desligamento só com o PDF anexado. O R gravado no Dashboard vale e não é trocado."""

    LIDA_EM = "2026-12-05T09:00:00-03:00"

    def setUp(self):
        super().setUp()
        self.importar(dashboard_com_c_finalizado())
        self.ausentes()

    def ausentes(self, *itens, fila=(C,)):
        itens = itens or ({"numero": C, "titulo": "Sem rede", "habilitada_em": ""},)
        sebrae_novos.salvar_novos(self.caminhos.novos, [], [], 0, {}, ausentes_dashboard=list(itens), fila_aberta=list(fila), fila_lida_em=self.LIDA_EM)

    def put(self, numero, texto_):
        return self.cliente.put(f"/api/sebrae/chamados/{numero}/finalizacao", json={"descricao_finalizacao": texto_})

    def anexo(self, numero=C, nome="laudo.pdf", dados=PDF):
        return self.post(f"/api/sebrae/chamados/{numero}/anexo", files={"file": (nome, dados, "application/pdf")})

    def pdf_salvo(self):
        return fin.ler_estado(self.dir)[C]["pdf"]

    def finalizar(self, **corpo):
        return self.post(FINALIZAR, json={"numero": C, "confirmado": True, "encerramento": "", **corpo})

    def assert_nada_disparado(self):
        self.assertEqual(self.runner.iniciadas, [])
        self.assertIsNone(self.job())

    def test_descricao_pela_rota_e_finalizar_disparam_a_fechar_com_o_r_gravado_no_dashboard(self):
        self.assertEqual(self.put(C, "Troquei o cabo").status_code, 200)
        resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(resposta.json(), {"iniciado": True, "numeros": [C]})
        self.assertEqual(self.runner.iniciadas, ["fechar"])
        job = self.job()
        self.assertEqual((job["numeros"], job["encerramentos"], job["encerramentos_manuais"]), ([C], {C: R_DASHBOARD}, {}))

    def test_desligamento_com_pdf_anexado_dispara(self):
        self.importar(dashboard_com_c_finalizado(b="DESLIGAMENTO"))
        self.ausentes()
        self.assertEqual(self.anexo().status_code, 200)
        self.descrever(C)
        resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.job()["numeros"], [C])

    def test_desligamento_sem_pdf_responde_422_sem_disparar(self):
        self.importar(dashboard_com_c_finalizado(b="DESLIGAMENTO"))
        self.ausentes()
        self.descrever(C)
        resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"{C} é de remoção de acesso ou desligamento: anexe o PDF no chamado antes de finalizar no SoftExpert.")
        self.assert_nada_disparado()

    def test_titulo_de_remocao_de_acesso_sem_pdf_responde_422(self):
        for titulo_linha, titulo_fila in (("Remoção de acesso do colaborador", "Sem rede"), ("Sem rede", "Remoção de acesso do colaborador")):
            with self.subTest(linha=titulo_linha, fila=titulo_fila):
                self.importar(dashboard_com_c_finalizado(titulo=titulo_linha))
                self.ausentes({"numero": C, "titulo": titulo_fila, "habilitada_em": ""})
                self.descrever(C)
                resposta = self.finalizar()
                self.assertEqual(resposta.status_code, 422, resposta.text)
                self.assertIn("remoção de acesso ou desligamento", resposta.json()["detail"])
                self.assert_nada_disparado()

    def test_finalizado_no_dashboard_fora_da_fila_continua_recusado(self):
        self.ausentes({"numero": "UTIC-2026-0077", "titulo": "Outro", "habilitada_em": ""}, fila=("UTIC-2026-0077",))
        self.descrever(C)
        resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"{C} não é um chamado antigo EM ABERTO nem um chamado novo da busca.")
        self.assertEqual(self.put(C, "x").status_code, 422)
        self.assertEqual(self.anexo().status_code, 422)
        self.assert_nada_disparado()

    def test_ausente_sem_status_finalizado_continua_recusado(self):
        outro = "UTIC-2026-0077"  # na fila e fora das linhas abertas, mas sem D=FINALIZADO no Dashboard
        self.ausentes({"numero": outro, "titulo": "Outro", "habilitada_em": ""}, fila=(outro,))
        self.descrever(outro)
        resposta = self.post(FINALIZAR, json={"numero": outro, "confirmado": True, "encerramento": R_USUARIO})
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(self.put(outro, "x").status_code, 422)
        self.assert_nada_disparado()

    def test_lapis_da_descricao_h_continua_recusado(self):
        resposta = self.cliente.put(f"/api/sebrae/chamados/{C}/descricao", json={"descricao": "x"})
        self.assertEqual(resposta.status_code, 422, resposta.text)

    def test_r_do_corpo_diferente_do_gravado_responde_422_e_o_mesmo_r_passa(self):
        self.descrever(C)
        resposta = self.finalizar(encerramento="03/12/2026 08:00")
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"{C} já tem DT ENCERRAMENTO {R_DASHBOARD} no Dashboard; finalize com essa data ou corrija a coluna R no Dashboard e importe de novo.")
        self.assert_nada_disparado()
        resposta = self.finalizar(encerramento=R_DASHBOARD)
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.job()["encerramentos"], {C: R_DASHBOARD})

    def test_linha_sem_r_ou_so_com_a_data_responde_422_e_o_r_do_corpo_nao_sobrescreve(self):
        # Revisão (05/12/2026): o R do corpo nunca substitui o R da linha FINALIZADO; corrige-se no Dashboard e importa de novo.
        esperado = (f"{C} está FINALIZADO no Dashboard sem DT ENCERRAMENTO (coluna R) com data e hora; "
                    "corrija a coluna R no Dashboard e importe de novo.")
        for nome, conteudo in (("sem R", dashboard_com_c_finalizado(r="")), ("só a data", dashboard_com_c_finalizado(r_so_data=True))):
            with self.subTest(nome):
                self.importar(conteudo)
                self.ausentes()
                self.descrever(C)
                for corpo in ("", R_USUARIO):
                    resposta = self.finalizar(encerramento=corpo)
                    self.assertEqual(resposta.status_code, 422, resposta.text)
                    self.assertEqual(resposta.json()["detail"], esperado)
                    self.assert_nada_disparado()

    def test_corpo_da_tela_com_edicoes_e_fila_nao_cai_no_409_e_nao_toca_a_linha_finalizada(self):
        self.ausentes(fila=(A, C))
        self.descrever(C)
        edicao = {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "EM ABERTO", "J": "INCIDENTE"}
        resposta = self.finalizar(edicoes=[edicao])
        self.assertEqual(resposta.status_code, 202, resposta.text)
        saida = sebrae_novos.caminho_saida(self.caminhos, "Dashboard Operacional_SEBRAE.xlsx").read_bytes()
        linhas = sebrae_dashboard_gravacao.valores_dos_chamados(saida)
        self.assertEqual((linhas[4][3], linhas[4][16]), ("FINALIZADO", R_DASHBOARD))
        self.assertEqual(self.job()["numeros"], [C])

    def test_fechar_ok_mantem_o_r_e_uma_so_linha_e_depois_responde_409(self):
        from tests.test_sebrae_fechar import Aba, Rotinas, modulo, ok
        self.descrever(C)
        self.assertEqual(self.finalizar().status_code, 202)
        rotinas = Rotinas()
        rotinas.state_dir = self.dir
        mod = modulo({C: ok()}, Aba())
        from scripts import sebrae_fechar
        with patch.object(sebrae_fechar, "_enviar_ao_sharepoint", return_value={}) as enviar:
            codigo = sebrae_fechar.executar(None, rotinas, state_dir=self.dir, modulo=mod, agora=lambda: datetime(2026, 12, 5, 12, tzinfo=timezone.utc))
        self.assertEqual(codigo, 0)
        self.assertEqual([c["numero"] for c in mod.chamadas], [C])
        resultado = {r["numero"]: r for r in fin.ler_resultado(self.dir)["resultados"]}
        self.assertEqual((resultado[C]["status"], resultado[C]["encerrado_em"]), (fin.STATUS_OK, R_DASHBOARD))
        # Revisão (05/12/2026): a linha já tinha D=FINALIZADO e o mesmo R: nada muda, então nada é gravado nem enviado ao SharePoint.
        enviar.assert_not_called()
        self.assertEqual(rotinas.enviadas, [])
        self.assertFalse(sebrae_novos.caminho_saida(self.caminhos, fin.NOME_DASHBOARD).exists())
        self.assertEqual(fin.ler_resultado(self.dir)["sharepoint"]["motivo"], "Nada novo para enviar ao SharePoint.")
        importada = sebrae_novos.ler_planilha(sebrae_novos.caminho_planilha(self.caminhos), sebrae_novos.ler_existentes(self.caminhos.existentes)["sha256"])
        com_c = [v for v in sebrae_dashboard_gravacao.valores_dos_chamados(importada).values() if C in v[2]]
        self.assertEqual(len(com_c), 1)  # não duplica a linha
        self.assertEqual((com_c[0][3], com_c[0][16]), ("FINALIZADO", R_DASHBOARD))  # R de 02/12/2026 10:25 intacto
        self.assertEqual(resultado[C]["planilha"], sebrae_dashboard_gravacao.ENCERRAMENTO_MANTIDO)
        self.assertTrue(fin.ja_finalizado(self.dir, C))
        resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"{C} já está entre os chamados finalizados.")

    def executar_fechar(self, mod):
        from tests.test_sebrae_fechar import Rotinas
        from scripts import sebrae_fechar
        rotinas = Rotinas()
        rotinas.state_dir = self.dir
        with patch.object(sebrae_fechar, "_enviar_ao_sharepoint", return_value={}) as enviar:
            codigo = sebrae_fechar.executar(None, rotinas, state_dir=self.dir, modulo=mod, agora=lambda: datetime(2026, 12, 5, 12, tzinfo=timezone.utc))
        return codigo, enviar

    def test_fechar_com_saida_ja_existente_e_linha_mantida_nao_envia_ao_sharepoint(self):
        # Revisão (05/12/2026): só não envia quando a saída tem os mesmos valores da importação (nada diferente a levar ao SharePoint).
        from tests.test_sebrae_fechar import Aba, modulo, ok
        self.descrever(C)
        self.assertEqual(self.finalizar().status_code, 202)
        saida = sebrae_novos.caminho_saida(self.caminhos, fin.NOME_DASHBOARD)
        importada = sebrae_novos.ler_planilha(sebrae_novos.caminho_planilha(self.caminhos), sebrae_novos.ler_existentes(self.caminhos.existentes)["sha256"])
        saida.parent.mkdir(parents=True, exist_ok=True)
        saida.write_bytes(importada)  # saída anterior igual à importação
        mod = modulo({C: ok()}, Aba())
        codigo, enviar = self.executar_fechar(mod)
        self.assertEqual(codigo, 0)
        enviar.assert_not_called()
        self.assertEqual(saida.read_bytes(), importada)  # a cópia não é regravada
        self.assertTrue(fin.ja_finalizado(self.dir, C))
        resultado = fin.ler_resultado(self.dir)
        self.assertEqual(resultado["sharepoint"]["motivo"], "Nada novo para enviar ao SharePoint.")
        self.assertNotIn("copia_local_sem_envio", resultado)

    def test_fechar_com_edicao_de_outro_chamado_na_saida_envia_ao_sharepoint(self):
        # Revisão (05/12/2026): a rota gravou a edição de A na saída antes do 202; a linha de C fica intacta, mas a saída difere da
        # importação e segue o fluxo antigo de envio (nunca "Nada novo para enviar").
        from tests.test_sebrae_fechar import Aba, modulo, ok
        self.ausentes(fila=(A, C))
        self.descrever(C)
        edicao = {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "EM ABERTO", "J": "INCIDENTE"}
        self.assertEqual(self.finalizar(edicoes=[edicao]).status_code, 202)
        saida = sebrae_novos.caminho_saida(self.caminhos, fin.NOME_DASHBOARD)
        antes = saida.read_bytes()
        mod = modulo({C: ok()}, Aba())
        codigo, enviar = self.executar_fechar(mod)
        self.assertEqual(codigo, 0)
        enviar.assert_called_once()
        self.assertEqual(enviar.call_args.args[3], saida)
        self.assertEqual(enviar.call_args.args[4], [C])
        self.assertEqual(saida.read_bytes(), antes)  # a linha de C não é regravada
        self.assertNotIn("Nada novo", repr(fin.ler_resultado(self.dir).get("sharepoint")))
        self.assertTrue(fin.ja_finalizado(self.dir, C))

    def test_job_marca_exige_pdf_so_no_desligamento(self):
        self.descrever(C)
        self.assertEqual(self.finalizar().status_code, 202)
        job = self.job()
        self.assertEqual((job["exige_pdf"], job["finalizado_no_dashboard"]), ([], [C]))
        self.importar(dashboard_com_c_finalizado(b="DESLIGAMENTO"))
        self.ausentes()
        self.assertEqual(self.anexo().status_code, 200)
        self.assertEqual(self.finalizar().status_code, 202)
        job = self.job()
        self.assertEqual((job["exige_pdf"], job["finalizado_no_dashboard"]), ([C], [C]))

    def test_desligamento_com_pdf_apagado_depois_do_202_e_pulado_sem_clique(self):
        from tests.test_sebrae_fechar import Aba, modulo, ok
        self.importar(dashboard_com_c_finalizado(b="DESLIGAMENTO"))
        self.ausentes()
        self.assertEqual(self.anexo().status_code, 200)
        self.descrever(C)
        self.assertEqual(self.finalizar().status_code, 202)
        fin.dados_para_finalizar(self.dir, C)[1].unlink()  # o PDF some do disco entre o 202 e a rotina
        mod = modulo({C: ok()}, Aba())
        codigo, enviar = self.executar_fechar(mod)
        self.assertEqual(mod.chamadas, [])  # finalizar_chamado nunca foi chamado: nenhum clique
        resultado = {r["numero"]: r for r in fin.ler_resultado(self.dir)["resultados"]}
        self.assertEqual(resultado[C]["status"], fin.STATUS_SEM_PDF)
        self.assertEqual(resultado[C]["mensagem"], fin.MENSAGEM_SEM_PDF)
        self.assertNotIn("laudo", repr(resultado))
        enviar.assert_not_called()
        self.assertFalse(fin.ja_finalizado(self.dir, C))
        self.assertEqual(codigo, 0)

    def definir_lista_b(self, *opcoes):
        caminho = self.caminhos.existentes
        dados = json.loads(caminho.read_text(encoding="utf-8"))
        dados["listas"] = {**dados.get("listas", {}), "B": list(opcoes)}
        caminho.write_text(json.dumps(dados), encoding="utf-8")

    def test_b_vazio_com_titulo_neutro_exige_pdf(self):
        self.importar(dashboard_com_c_finalizado(b=""))
        self.ausentes()
        self.descrever(C)
        resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertIn("remoção de acesso ou desligamento", resposta.json()["detail"])
        self.assert_nada_disparado()

    def test_b_fora_da_lista_exige_pdf(self):
        self.importar(dashboard_com_c_finalizado(b="CATEGORIA INVENTADA"))
        self.ausentes()
        self.definir_lista_b("ACESSO", "OUTRO")
        self.descrever(C)
        resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertIn("remoção de acesso ou desligamento", resposta.json()["detail"])
        self.assert_nada_disparado()

    def _b_reconhecido_nao_exige_pdf(self, b):
        self.importar(dashboard_com_c_finalizado(b=b))
        self.ausentes()
        self.definir_lista_b("ACESSO", "OUTRO")
        self.descrever(C)
        resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 202, resposta.text)
        self.assertEqual(self.job()["exige_pdf"], [])

    # Cada caso em teste próprio (setUp limpo): um 202 deixa pedido, rotina iniciada e cópia gravada para o caso seguinte.
    def test_b_acesso_da_lista_nao_exige_pdf(self):
        self._b_reconhecido_nao_exige_pdf("ACESSO")

    def test_b_acesso_em_minusculas_da_lista_nao_exige_pdf(self):
        self._b_reconhecido_nao_exige_pdf("acesso")  # a aba LISTAS não distingue maiúscula

    def test_b_rede_das_categorias_novas_nao_exige_pdf(self):
        self._b_reconhecido_nao_exige_pdf("REDE")

    def test_delete_do_anexo_no_caminho_novo_remove_sem_pedido_pendente(self):
        self.assertEqual(self.anexo().status_code, 200)
        resposta = self.cliente.delete(f"/api/sebrae/chamados/{C}/anexo")
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertIsNone(fin.dados_para_finalizar(self.dir, C)[1])

    def test_delete_do_anexo_no_caminho_novo_com_pedido_pendente_ou_fechar_rodando_responde_409(self):
        esperado = f"Aguarde a finalização ou o envio em andamento antes de remover o PDF de {C}. Nada foi removido."
        self.assertEqual(self.anexo().status_code, 200)
        self.descrever(C)
        self.assertEqual(self.finalizar().status_code, 202)  # pedido de finalização esperando a rotina
        resposta = self.cliente.delete(f"/api/sebrae/chamados/{C}/anexo")
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertEqual(resposta.json()["detail"], esperado)
        self.assertIsNotNone(fin.dados_para_finalizar(self.dir, C)[1])  # o PDF continua anexado
        fin.caminho_job(self.dir).unlink()  # a fechar consumiu o pedido e está rodando
        self.runner.estado = {"estado": "em_andamento", "rotina": "fechar"}
        resposta = self.cliente.delete(f"/api/sebrae/chamados/{C}/anexo")
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertEqual(resposta.json()["detail"], esperado)
        self.assertIsNotNone(fin.dados_para_finalizar(self.dir, C)[1])

    def test_post_do_anexo_no_caminho_novo_sem_pedido_pendente_troca_o_pdf(self):
        self.assertEqual(self.anexo().status_code, 200)
        anterior = self.pdf_salvo()
        resposta = self.anexo(nome="novo.pdf", dados=PDF + b"novo\n")
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(self.pdf_salvo()["nome"], "novo.pdf")
        self.assertNotEqual(self.pdf_salvo()["versao"], anterior["versao"])

    def test_post_do_anexo_no_caminho_novo_com_pedido_pendente_ou_fechar_rodando_responde_409(self):
        # Revisão (05/12/2026): trocar o PDF com a finalização esperando ou rodando mudaria o arquivo que a fechar vai enviar.
        esperado = f"Aguarde a finalização ou o envio em andamento antes de trocar o PDF de {C}. Nada foi alterado."
        self.assertEqual(self.anexo().status_code, 200)
        anterior = self.pdf_salvo()
        self.descrever(C)
        self.assertEqual(self.finalizar().status_code, 202)  # pedido de finalização esperando a rotina
        resposta = self.anexo(nome="novo.pdf", dados=PDF + b"novo\n")
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertEqual(resposta.json()["detail"], esperado)
        self.assertEqual(self.pdf_salvo(), anterior)  # o PDF antigo continua o mesmo
        fin.caminho_job(self.dir).unlink()  # a fechar consumiu o pedido e está rodando
        self.runner.estado = {"estado": "em_andamento", "rotina": "fechar"}
        resposta = self.anexo(nome="novo.pdf", dados=PDF + b"novo\n")
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertEqual(resposta.json()["detail"], esperado)
        self.assertEqual(self.pdf_salvo(), anterior)

    def test_post_e_delete_do_anexo_decidem_o_caminho_sob_a_trava_da_base(self):
        # Revisão (05/12/2026): uma reimportação entre decidir o caminho e conferir a finalização deixaria a decisão velha.
        guarda = self.caminhos.existentes.parent / "sebrae_dashboard_base.guard"
        original = sebrae_novos.chamados_em_aberto
        ocupada = []

        def conferindo_a_trava(caminhos):
            def tentar():
                try:
                    with lock_paths([guarda], timeout=0.05):
                        ocupada.append(False)
                except FileBusyError:
                    ocupada.append(True)

            outra = threading.Thread(target=tentar)
            outra.start()
            outra.join()
            return original(caminhos)

        for metodo in ("POST", "DELETE"):
            with self.subTest(metodo=metodo):
                ocupada.clear()
                with patch("domains.sebrae_novos.chamados_em_aberto", side_effect=conferindo_a_trava):
                    resposta = self.anexo() if metodo == "POST" else self.cliente.delete(f"/api/sebrae/chamados/{C}/anexo")
                self.assertEqual(resposta.status_code, 200, resposta.text)
                # 1ª leitura sem trava (fora dos abertos); a decisão que vale é refeita sob a trava da base.
                self.assertEqual(ocupada, [False, True])

    def test_post_e_delete_do_anexo_no_caminho_novo_com_enviar_rodando_responde_409(self):
        self.assertEqual(self.anexo().status_code, 200)
        anterior = self.pdf_salvo()
        self.runner.estado = {"estado": "em_andamento", "rotina": "enviar"}
        resposta = self.anexo(nome="novo.pdf", dados=PDF + b"novo\n")
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"Aguarde a finalização ou o envio em andamento antes de trocar o PDF de {C}. Nada foi alterado.")
        self.assertEqual(self.pdf_salvo(), anterior)
        resposta = self.cliente.delete(f"/api/sebrae/chamados/{C}/anexo")
        self.assertEqual(resposta.status_code, 409, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"Aguarde a finalização ou o envio em andamento antes de remover o PDF de {C}. Nada foi removido.")
        self.assertEqual(self.pdf_salvo(), anterior)

    def test_post_e_delete_do_anexo_de_antigo_em_aberto_nao_esperam_a_trava_da_base(self):
        # Revisão (05/12/2026): a ``enviar`` segura a trava da base durante o envio ao SharePoint (até 15 min); o caminho antigo
        # (EM ABERTO) volta a não pegar trava nenhuma, como antes do caminho novo.
        from routers import sebrae_dashboard as modulo_router
        guarda = self.caminhos.existentes.parent / "sebrae_dashboard_base.guard"
        pegou, soltar = threading.Event(), threading.Event()

        def segurar():
            with lock_paths([guarda]):
                pegou.set()
                soltar.wait(10)

        outra = threading.Thread(target=segurar)
        outra.start()
        self.assertTrue(pegou.wait(5))
        original = modulo_router.lock_paths
        try:
            # Se o caminho antigo pegasse a trava, desistiria em 0,2 s com 409 (em vez de esperar 15 s).
            with patch.object(modulo_router, "lock_paths", side_effect=lambda caminhos, timeout=15.0: original(caminhos, timeout=0.2)):
                anexado = self.anexo(numero=A)
                self.assertEqual(anexado.status_code, 200, anexado.text)
                self.assertEqual(fin.dados_para_finalizar(self.dir, A)[1].read_bytes(), PDF)
                removido = self.cliente.delete(f"/api/sebrae/chamados/{A}/anexo")
                self.assertEqual(removido.status_code, 200, removido.text)
                self.assertIsNone(fin.dados_para_finalizar(self.dir, A)[1])
                # O caminho novo continua decidido sob a trava: com ela ocupada, FileBusyError (409 no app, por
                # security/local_requests.py) e nada muda.
                with self.assertRaises(FileBusyError):
                    self.anexo()
                self.assertNotIn(C, fin.ler_estado(self.dir))
        finally:
            soltar.set()
            outra.join(5)

    def _d_com_pontuacao(self, d, rota, estado):
        # Revisão (05/12/2026): D vale como FINALIZADO só com ``.upper() == "FINALIZADO"``, como em registrar_encerramentos.
        self.descrever(C)
        original = sebrae_dashboard_gravacao.valores_dos_chamados

        def com_d(conteudo):
            return {n: (v[:3] + (d,) + v[4:]) if C in v[2] else v for n, v in original(conteudo).items()}

        with patch("domains.sebrae_dashboard_rotinas.valores_dos_chamados", side_effect=com_d):
            resposta = self.finalizar()
        self.assertEqual(resposta.status_code, rota, resposta.text)
        if rota == 422:
            self.assertEqual(resposta.json()["detail"], f"{C} não é um chamado antigo EM ABERTO nem um chamado novo da busca.")
            self.assert_nada_disparado()
        base = dashboard_com_c_finalizado()
        trocado = _trocar_na_folha(base, texto("D4", "FINALIZADO", 55), texto("D4", d, 55))
        self.assertNotEqual(trocado, base)
        _, estados = sebrae_dashboard_gravacao.registrar_encerramentos(trocado, {C: R_DASHBOARD}, manter_finalizados=True)
        self.assertEqual(estados[C], estado)

    def test_d_com_pontuacao_fica_fora_na_rota_e_na_gravacao(self):
        self._d_com_pontuacao("Finalizado.", 422, sebrae_dashboard_gravacao.ENCERRAMENTO_GRAVADO)

    def test_d_em_minusculas_vale_como_finalizado_na_rota_e_na_gravacao(self):
        self._d_com_pontuacao("finalizado", 202, sebrae_dashboard_gravacao.ENCERRAMENTO_MANTIDO)

    def test_confirmar_outro_tecnico_no_caminho_novo_responde_422(self):
        self.ausentes(fila=(A, C))
        self.descrever(C)
        edicao = {"numero": A, "A": "CLIENTE", "B": "REDE", "D": "EM ABERTO", "J": "INCIDENTE"}
        resposta = self.finalizar(confirmar_outro_tecnico=True, edicoes=[edicao])
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"{C} já está FINALIZADO no Dashboard; não use 'finalizado por outro técnico' aqui.")
        self.assert_nada_disparado()
        self.assertFalse(sebrae_novos.caminho_saida(self.caminhos, fin.NOME_DASHBOARD).exists())

    def test_linha_achada_sem_d_finalizado_continua_recusada(self):
        self.descrever(C)
        original = sebrae_dashboard_gravacao.valores_dos_chamados

        def com_d_em_aberto(conteudo):
            return {n: (v[:3] + ("EM ABERTO",) + v[4:]) if C in v[2] else v for n, v in original(conteudo).items()}

        with patch("domains.sebrae_dashboard_rotinas.valores_dos_chamados", side_effect=com_d_em_aberto):
            resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"{C} não é um chamado antigo EM ABERTO nem um chamado novo da busca.")
        self.assert_nada_disparado()

    def test_assistente_continua_sem_finalizar_esse_chamado(self):
        self.descrever(C)
        api = SimpressApi(asgi_transport(lambda: self.app, 8000))
        with self.assertRaisesRegex(ValueError, "não está entre os chamados antigos em aberto"):
            api.chamado_para_finalizar(C, "feito", R_DASHBOARD)

    def test_utic_em_duas_linhas_responde_422_sem_disparar(self):
        self.importar(montar((A, B, C, C), ultima=9, status=("EM ABERTO", "EM ABERTO", "FINALIZADO", "FINALIZADO")))
        self.ausentes()
        self.descrever(C)
        resposta = self.finalizar()
        self.assertEqual(resposta.status_code, 422, resposta.text)
        self.assertEqual(resposta.json()["detail"], f"{C} está em mais de uma linha do Dashboard; corrija a coluna C e importe de novo.")
        self.assert_nada_disparado()


if __name__ == "__main__":
    unittest.main()
