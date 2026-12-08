import re
import unittest
from pathlib import Path

from domains.assistant_chat import SYSTEM_PROMPT


def regra(inicio: str) -> str:
    # Each numbered rule is a single line of the prompt.
    return SYSTEM_PROMPT[SYSTEM_PROMPT.index(inicio):].split("\n", 1)[0]


class AssistenteTermosTests(unittest.TestCase):
    def test_regra_37_explica_termos_sem_ferramenta(self):
        texto = regra("37. Termos de entrega e devolução")
        for trecho in (
            "Ferramentas",
            'botão "Lembretes"',
            "sem atalho",
            "Termo Entrega",
            "Termo Devolução",
            '"Lembretes"',
            "Gerar PDF",
            "série na Home",
            "11 itens de equipamento",
            "padrão neutro",
            '"Neutro"',
            '"Marcar todos como Sim"',
            '"Hoje"',
            '"Em breve"',
            "data agendada",
            "o sino do cabeçalho mostra só a contagem de atrasados e de hoje",
            "<série> - <nome completo>",
            '"Criar lembrete"',
            "só depois da confirmação do usuário",
            "Não existe ferramenta",
            "não lê nem cria os lembretes dela",
        ):
            self.assertIn(trecho, texto)
        self.assertNotIn('botão "Termos"', texto)

    def test_assistente_nao_acessa_o_arquivo_da_ferramenta_lembretes(self):
        # lembretes.json guarda o nome do colaborador: nenhum módulo do Assistente o lê, e o prompt não o cita.
        self.assertNotIn("lembretes.json", SYSTEM_PROMPT)
        raiz = Path(__file__).resolve().parents[1]
        arquivos = [*raiz.glob("domains/assistant*.py"), *raiz.glob("routers/assistant*.py")]
        self.assertIn("assistant_chat.py", {arquivo.name for arquivo in arquivos})
        for arquivo in arquivos:
            fonte = arquivo.read_text(encoding="utf-8")
            self.assertNotIn("lembretes.json", fonte, arquivo.name)
            self.assertIsNone(re.search(r"(domains|routers)\.lembretes|from \.lembretes", fonte), arquivo.name)

    def test_regra_38_aponta_a_home_e_nunca_diz_que_enviou(self):
        texto = regra("38. E-mails por modelo pelo Outlook")
        for trecho in (
            "Home (F1)",
            '"Enviar e-mail"',
            '"E-mail pelo Outlook"',
            '"Modelo 1 - Cabo"',
            '"Abrir no Outlook"',
            '"Enviar pelo Outlook"',
            '"Copiar Texto"',
            "Não existe ferramenta de e-mail pelo Outlook",
            "nunca diz que enviou",
            "que criou, alterou ou excluiu um modelo",
        ):
            self.assertIn(trecho, texto)
        self.assertNotIn("@", texto)

    def test_prompt_nao_leva_contas_nem_nomes_da_semente_do_cabo(self):
        # The prompt goes to OpenRouter: no sender account or name from the Cabo seed.
        from domains.outlook_mail import CAMPOS_PADRAO_CABO, CONTAS_REMETENTE
        semente = " ".join([CAMPOS_PADRAO_CABO["para"], CAMPOS_PADRAO_CABO["cc"], CAMPOS_PADRAO_CABO["corpo"]])
        nomes = {palavra.strip(",;") for palavra in semente.split() if palavra[:1].isupper() and len(palavra.strip(",;")) > 3}
        nomes -= {"Solicito", "Qualquer", "Att."}
        self.assertTrue(nomes)
        for nome in nomes:
            self.assertNotIn(nome, SYSTEM_PROMPT)
        # Rule 38 must not name any sender account (configured or not, no e-mail address at all).
        texto_38 = regra("38. E-mails por modelo pelo Outlook")
        self.assertNotIn("@", texto_38)
        for conta in CONTAS_REMETENTE.values():
            if conta["email"]:
                self.assertNotIn(conta["email"], texto_38)


class AssistenteDossieTests(unittest.TestCase):
    def test_regra_39_aponta_o_dossie_na_home_sem_concluir_encerramento(self):
        texto = regra("39. Dossiê do equipamento")
        for trecho in (
            "Home (F1)",
            '"Ver dossiê"',
            '"Dossiê do equipamento"',
            '"OS e chamados"',
            '"Mudanças da série nas importações de OS"',
            "não de cada OS",
            "nunca diz que foi",
            '"Ver OS"',
            "Não existe ferramenta do dossiê",
        ):
            self.assertIn(trecho, texto)

if __name__ == "__main__":
    unittest.main()
