"""Assinatura do técnico por fonte cursiva: GET/PUT /api/config/local/assinatura (nomes sintéticos)."""

import json

from tests.test_configuracao_local import ConfiguracaoBase

URL = "/api/config/local/assinatura"
PADRAO = {"origem": "imagem", "nome": "", "fonte": "herr-von-muellerhoff"}
NOME = "Lucas Almeida dos Santos"


class AssinaturaFonteTests(ConfiguracaoBase):
    def put(self, **campos):
        return self.client.put(URL, json={"origem": "fonte", "nome": NOME, "fonte": "great-vibes", **campos})

    def test_ausente_ou_corrompido_devolve_o_padrao(self):
        self.assertEqual(self.client.get(URL).json(), PADRAO)
        self.assertNotIn("assinatura", json.dumps(self.client.get("/api/config/local").json()))
        self.assinatura.parent.mkdir(parents=True, exist_ok=True)
        self.assinatura.write_text("{quebrado", encoding="utf-8")
        with self.assertLogs("domains.configuracao_local", "WARNING") as log:
            self.assertEqual(self.client.get(URL).json(), PADRAO)
        self.assertNotIn("quebrado", "\n".join(log.output))

    def test_put_valido_grava_e_get_le(self):
        resposta = self.put(nome=f"  {NOME}  ")
        self.assertEqual(resposta.status_code, 200)
        esperado = {"origem": "fonte", "nome": NOME, "fonte": "great-vibes"}
        self.assertEqual(resposta.json(), esperado)
        self.assertEqual(self.client.get(URL).json(), esperado)
        self.assertEqual(json.loads(self.assinatura.read_text(encoding="utf-8")), esperado)
        self.put(nome="Outro Nome Sintético")  # segunda gravação cria o backup da primeira
        self.assertEqual(len(list(self.backups.glob("assinatura_tecnico.json.*.bak"))), 1)

    def test_entradas_invalidas_dao_422_sem_repetir_o_nome(self):
        casos = [
            self.put(fonte="comic-sans"), self.put(origem="outra"), self.put(nome=NOME * 3),
            self.put(nome="Lucas\x00Almeida"), self.put(nome="Lucas‮Almeida"), self.put(nome=""),
            self.put(nome="   "), self.put(extra="x"),
        ]
        for resposta in casos:
            self.assertEqual(resposta.status_code, 422)
            for trecho in ("Lucas", "Almeida", "Santos"):
                self.assertNotIn(trecho, resposta.text)
        self.assertFalse(self.assinatura.exists())

    def test_origem_imagem_aceita_nome_vazio(self):
        resposta = self.put(origem="imagem", nome="")
        self.assertEqual(resposta.status_code, 200)
        self.assertEqual(resposta.json()["origem"], "imagem")

    def test_log_nao_contem_o_nome(self):
        with self.assertLogs("domains.configuracao_local", "INFO") as log:
            self.assertEqual(self.put().status_code, 200)
        self.assertIn("assinatura gravada", "\n".join(log.output))
        self.assertNotIn("Lucas", "\n".join(log.output))
