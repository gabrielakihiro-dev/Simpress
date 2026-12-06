"""E-mails por modelo pelo Outlook (classic) na Home (F1): modelos locais, contatos do Entra e envio por COM.

Escrita externa (criar ou enviar e-mail no Outlook do usuário) só por clique explícito; escrita local só em
``data/state/outlook_email_modelos.json``; o texto padrão do Modelo 1 pode vir de
``data/state/outlook_modelo_cabo_padrao.json`` (só leitura, git-ignorado). Nenhum log leva corpo, destinatários, nomes, nome de modelo ou termo
buscado: só modo, id da conta, quantidade e tamanho total dos anexos (nunca o nome) e código ou classe do erro.
Anexos (04/12/2026): ``domains/outlook_anexos.py``.
"""

from __future__ import annotations

import json
import logging
import math
import os
import re
import secrets
import subprocess
import threading
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Optional, Sequence, TypeVar

from core.config import local_setting
from core.integrity import FileBusyError, FileTransactionError, atomic_write_json, lock_paths
from domains import entra_users
from domains.equipment_search import normalize_search_term
from domains.outlook_anexos import AnexoGravado, total_bytes
from domains.sebrae_observacoes import agora_iso

T = TypeVar("T")
logger = logging.getLogger(__name__)

SCRIPT_PS1 = Path(__file__).with_name("outlook_mail.ps1")
VAR_SEM_ENVIO = "SIMPRESS_OUTLOOK_SEM_ENVIO"
TIMEOUT_S = 60
# Com anexos o Outlook copia cada arquivo para o item: 5 s a mais por MB (arredondado para cima), até o teto.
TIMEOUT_POR_MB_S = 5
TIMEOUT_MAX_S = 180

CONTA_PADRAO = "sebrae"
# O front recebe as contas só pela API: o teste de privacidade proíbe estes domínios no HTML e no JS.
# Os e-mails são dados pessoais: variável de ambiente ou config/contas_automacao.json (git-ignorado). Sem eles a
# conta fica vazia e o envio é recusado (nunca cai em outra conta); os ids ficam fixos para os modelos salvos.
class _ContaRemetente(dict):
    """``{"email", "rotulo"}``; o e-mail é lido a cada uso, então salvar a conta pelo site vale sem reiniciar."""

    def __init__(self, variavel: str, chave: str, rotulo: str) -> None:
        super().__init__(rotulo=rotulo)
        self._variavel, self._chave = variavel, chave

    def __missing__(self, campo: str) -> str:
        if campo != "email":
            raise KeyError(campo)
        return local_setting(self._variavel, self._chave)


CONTAS_REMETENTE: dict[str, dict[str, str]] = {
    "sebrae": _ContaRemetente("SIMPRESS_OUTLOOK_EMAIL_SEBRAE", "outlook_email_sebrae", "Sebrae"),
    "simpress": _ContaRemetente("SIMPRESS_OUTLOOK_EMAIL_SIMPRESS", "outlook_email_simpress", "Simpress"),
}
MARCADOR_NOME = "[Nome da pessoa]"
MARCADOR_SETOR = "[Setor]"

MAX_MODELOS = 50
LIMITES = {"nome": 80, "para": 1000, "cc": 1000, "assunto": 200, "corpo": 4000}
LIMITE_PESSOA = 200  # Nome da pessoa e Setor do envio (não salvos)
MAX_CONTATOS = 8
MAX_TOKENS = 50
MAX_ENDERECOS = 20
_EMAIL = r"[^\s@,;<>\"()]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}"
# ``a@b.com`` ou ``Nome <a@b.com>`` (o formato que a Home F1 grava); nome solto, sem @, não vale.
PADRAO_ENDERECO = re.compile(rf"{_EMAIL}|[^<>@;,\"\u2028\u2029]+<{_EMAIL}>")
ASSUNTO_COLETA = "Solicitação de Coleta - NF {nf}"  # igual a ASSUNTO_PADRAO("{nf}") em coleta-pecas/regras-puro.ts
CORPO_COLETA = "Olá,\n\nSolicito a coleta de peças no Sebrae conforme o Anexo.\n\nAtt."  # igual a CORPO_PADRAO em frontend/src/paineis/coleta-pecas/regras-puro.ts
NOME_MODELO_COLETA = "Coleta de peças"  # igual a MODELO_EMAIL em frontend/src/paineis/coleta-pecas/acoes.ts
PADRAO_ID = re.compile(r"^[a-z0-9_-]{1,40}$")
ROTULOS = {
    "nome": "Nome do modelo", "para": "Para", "cc": "Cc", "assunto": "Assunto", "corpo": "Mensagem",
    "nome_pessoa": "Nome da pessoa", "setor": "Setor",
}

# Textos aprovados (docs/planos/email-outlook-modelos.md); os códigos viajam junto no JSON.
MSG_ULTIMO_MODELO = "Mantenha ao menos um modelo."
MSG_NOME_DUPLICADO = "Já existe um modelo com esse nome."
MSG_CONTA_AUSENTE = "A conta {conta} não está configurada no Outlook. Escolha outra conta ou adicione-a no Outlook."
MSG_CONTA_NAO_CONFIGURADA = (
    "A conta remetente {rotulo} não está configurada neste computador. Defina o e-mail em "
    "Prontidão da base > Configuração local (config/contas_automacao.json) ou na variável de ambiente."
)
MSG_DESTINATARIO = "Alguns destinatários não foram reconhecidos no Outlook. Confira os nomes antes de enviar."
MSG_INDISPONIVEL = "Outlook (classic) indisponível. Abra o Outlook clássico e tente de novo."
MSG_FECHADO = "O Outlook (classic) não está aberto. Abra o Outlook e tente enviar de novo."
MSG_SEM_RESPOSTA = "O Outlook não respondeu e nada foi enviado. Tente de novo."
MSG_INCERTO = "Não foi possível confirmar o envio. Confira os Itens Enviados no Outlook antes de tentar de novo."
MSG_ABRIR_DEMORA = (
    "O Outlook demorou a responder. A janela do e-mail pode aparecer em instantes; confira antes de tentar de novo."
)
MSG_MARCADOR = "Preencha o nome da pessoa e o setor antes de enviar."
MSG_OCUPADO = "Já há um e-mail sendo preparado. Aguarde."
MSG_SEM_ENVIO = "O envio real está desativado neste computador."
MSG_ANEXO_FALHOU = "O Outlook não conseguiu anexar os arquivos. Nada foi aberto nem enviado; tente de novo."
# Sem texto aprovado: mensagens técnicas, escolhidas aqui.
MSG_COLETA_NAO_ENVIA = "A Coleta de peças só abre o e-mail no Outlook; ela não envia."
MSG_CONFIRMAR = "O envio exige confirmação."
MSG_MODELOS_ILEGIVEIS = (
    "O arquivo de modelos de e-mail está ilegível e foi preservado. Restaure uma cópia válida antes de alterar os modelos."
)
MSG_MODELOS_OCUPADOS = "O arquivo de modelos de e-mail está ocupado no momento. Tente novamente em instantes."
MSG_MODELOS_GRAVACAO = "Não foi possível gravar o modelo de e-mail. Nada foi alterado; tente de novo."
MSG_LIMITE = f"Limite de {MAX_MODELOS} modelos atingido. Exclua um modelo antes de criar outro."
MSG_SEM_PADRAO = "Só o Modelo 1 - Cabo tem texto padrão para restaurar."
MSG_MODELO_INEXISTENTE = "Modelo de e-mail não encontrado."
MSG_CONSULTA_CURTA = "Digite ao menos 2 caracteres para buscar."


class ErroOutlook(Exception):
    """Erro com status HTTP e código; o router o devolve como ``{detail, codigo}``."""

    def __init__(self, status: int, mensagem: str, *, codigo: str) -> None:
        super().__init__(mensagem)
        self.status = status
        self.codigo = codigo


# ---------------------------------------------------------------- validação


def _invalido(mensagem: str) -> ErroOutlook:
    return ErroOutlook(422, mensagem, codigo="campo_invalido")


def _texto(valor: Any, chave: str, maximo: int, *, permitidos: str = "") -> str:
    """Texto sem caractere de controle (exceto os de ``permitidos``) e dentro do limite."""
    rotulo = ROTULOS[chave]
    if not isinstance(valor, str):
        raise _invalido(f"O campo {rotulo} precisa ser um texto.")
    if "\n" in permitidos:  # o multipart do navegador manda CRLF nas quebras de linha
        valor = valor.replace("\r\n", "\n").replace("\r", "\n")
    if any(unicodedata.category(c) == "Cc" and c not in permitidos for c in valor):
        raise _invalido(f"O campo {rotulo} não pode ter caracteres de controle.")
    if len(valor) > maximo:
        raise _invalido(f"O campo {rotulo} passa de {maximo} caracteres.")
    return valor


def validar_enderecos(valor: Any, chave: str) -> str:
    """Para/Cc digitados à mão na Coleta de peças: endereços ``local@dominio.tld`` separados por ``;`` (vazio vale).

    Só a Coleta usa isto: o F1 grava nomes do Entra em para/cc. A mensagem cita o rótulo, nunca o endereço digitado.
    """
    texto = _texto(valor, chave, LIMITES[chave])
    rotulo = ROTULOS[chave]
    enderecos = [parte.strip() for parte in texto.split(";") if parte.strip()]
    if len(enderecos) > MAX_ENDERECOS:
        raise _invalido(f"O campo {rotulo} aceita até {MAX_ENDERECOS} endereços.")
    if any(unicodedata.category(c) == "Cf" for c in texto) or not all(PADRAO_ENDERECO.fullmatch(e) for e in enderecos):
        raise _invalido(f"No campo {rotulo}, digite e-mails completos separados por ;.")
    junto = "; ".join(enderecos)
    if len(junto) > LIMITES[chave]:  # o "; " acrescenta caracteres depois do limite já conferido
        raise _invalido(f"O campo {rotulo} passa de {LIMITES[chave]} caracteres.")
    return junto


def _campo_modelo(chave: str, valor: Any) -> str:
    if chave == "conta":
        if not isinstance(valor, str) or valor not in CONTAS_REMETENTE:
            raise _invalido("Escolha uma conta remetente válida.")
        return valor
    if chave == "nome":
        nome = _texto(valor, "nome", LIMITES["nome"]).strip()
        if not nome:
            raise _invalido("Informe o nome do modelo.")
        return nome
    if chave in LIMITES:
        return _texto(valor, chave, LIMITES[chave], permitidos="\n\t" if chave == "corpo" else "")
    raise _invalido("Campo desconhecido.")


def _id_valido(modelo_id: Any) -> str:
    if not isinstance(modelo_id, str) or not PADRAO_ID.fullmatch(modelo_id):
        raise ErroOutlook(404, MSG_MODELO_INEXISTENTE, codigo="modelo_inexistente")
    return modelo_id


# ---------------------------------------------------------------- modelos

CORPO_CABO = "\n".join([
    "Olá,",
    "Solicito a instalação de um cabo de segurança para o(a) {nome} - {setor}",
    "O cabo já está com o(a) colaborador(a).",
    "Qualquer dúvida estarei à disposição. ",
    "Att.",
])
ID_CABO = "cabo"
# Padrão genérico e público: destinatários e assinatura reais vêm do arquivo local (ver `padrao_cabo`).
CAMPOS_PADRAO_CABO = {
    "conta": "sebrae",
    "para": "Pessoa Exemplo A;",
    "cc": "Pessoa Exemplo B; Pessoa Exemplo C;",
    "assunto": "Instalação do Cabo de Segurança",
    "corpo": CORPO_CABO,
}


def conta_coleta() -> Optional[str]:
    """Id da conta cujo e-mail termina em ``@<domínio>`` da Coleta de peças (F2); None sem domínio ou sem essa conta.

    O domínio vem de ``SIMPRESS_OUTLOOK_DOMINIO_COLETA`` ou ``outlook_dominio_coleta`` em config/contas_automacao.json
    (git-ignorado); sem ele não há padrão, e o domínio nunca fica no código nem na tela (teste de privacidade).
    """
    dominio = local_setting("SIMPRESS_OUTLOOK_DOMINIO_COLETA", "outlook_dominio_coleta").lstrip("@").casefold()
    if not dominio:
        return None
    sufixo = "@" + dominio
    return next((chave for chave, dados in CONTAS_REMETENTE.items() if dados["email"].casefold().endswith(sufixo)), None)


def contas_publicas() -> list[dict[str, Any]]:
    return [
        {"id": chave, "email": dados["email"], "rotulo": dados["rotulo"], "padrao": chave == CONTA_PADRAO}
        for chave, dados in CONTAS_REMETENTE.items()
    ]


CAMPOS_MODELO = ("id", "nome", "conta", "para", "cc", "assunto", "corpo", "atualizado_em")


def padrao_cabo(arquivo: Optional[Path] = None) -> dict[str, str]:
    """Texto padrão do Modelo 1: o do código, com os campos do arquivo local por cima.

    Só leitura. Arquivo ausente, ilegível ou fora do formato vale o código; um campo inválido é ignorado. Nada é logado.
    """
    padrao = dict(CAMPOS_PADRAO_CABO)
    if arquivo is None:
        return padrao
    try:
        local = json.loads(Path(arquivo).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return padrao
    if not isinstance(local, dict):
        return padrao
    for chave in CAMPOS_PADRAO_CABO:
        if chave in local:
            try:
                padrao[chave] = _campo_modelo(chave, local[chave])
            except ErroOutlook:
                pass
    return padrao


def semente_cabo(arquivo_padrao: Optional[Path] = None) -> dict[str, str]:
    return {"id": ID_CABO, "nome": "Modelo 1 - Cabo", **padrao_cabo(arquivo_padrao), "atualizado_em": ""}


def _modelo_valido(item: Any) -> bool:
    return (
        isinstance(item, dict)
        and all(isinstance(item.get(campo), str) for campo in CAMPOS_MODELO)
        and bool(PADRAO_ID.fullmatch(item["id"]))
        and item["conta"] in CONTAS_REMETENTE
    )


class ModelosEmail:
    """Modelos em um JSON local: leitura sem trava, escrita atômica sob trava de arquivo."""

    def __init__(
        self, arquivo: Path, agora: Callable[[], str] = agora_iso, arquivo_padrao_cabo: Optional[Path] = None,
    ) -> None:
        self.arquivo = Path(arquivo)
        self._agora = agora
        self._arquivo_padrao_cabo = arquivo_padrao_cabo

    def _carregar(self) -> list[dict[str, str]]:
        try:
            bruto = self.arquivo.read_text(encoding="utf-8")
        except FileNotFoundError:
            return [semente_cabo(self._arquivo_padrao_cabo)]
        except (OSError, UnicodeDecodeError) as erro:
            raise ErroOutlook(503, MSG_MODELOS_ILEGIVEIS, codigo="modelos_ilegiveis") from erro
        try:
            dados = json.loads(bruto)
        except ValueError as erro:
            raise ErroOutlook(503, MSG_MODELOS_ILEGIVEIS, codigo="modelos_ilegiveis") from erro
        modelos = dados.get("modelos") if isinstance(dados, dict) else None
        if (
            not isinstance(dados, dict)
            or dados.get("version") != 1
            or not isinstance(modelos, list)
            or not modelos
            or not all(_modelo_valido(item) for item in modelos)
            or len({item["id"] for item in modelos}) != len(modelos)
        ):
            raise ErroOutlook(503, MSG_MODELOS_ILEGIVEIS, codigo="modelos_ilegiveis")
        return [{campo: item[campo] for campo in CAMPOS_MODELO} for item in modelos]

    def listar(self) -> list[dict[str, str]]:
        return self._carregar()

    def _transacao(self, acao: Callable[[list[dict[str, str]]], T]) -> T:
        """Lê, aplica ``acao`` e grava; qualquer falha deixa o arquivo como estava."""
        try:
            with lock_paths([self.arquivo]):
                modelos = self._carregar()
                resultado = acao(modelos)
                self.arquivo.parent.mkdir(parents=True, exist_ok=True)
                atomic_write_json(self.arquivo, {"version": 1, "modelos": modelos})
                return resultado
        except FileBusyError as erro:
            raise ErroOutlook(503, MSG_MODELOS_OCUPADOS, codigo="modelos_ocupados") from erro
        except (OSError, FileTransactionError) as erro:
            raise ErroOutlook(503, MSG_MODELOS_GRAVACAO, codigo="modelos_gravacao") from erro

    @staticmethod
    def _achar(modelos: list[dict[str, str]], modelo_id: Any) -> dict[str, str]:
        for modelo in modelos:
            if modelo["id"] == _id_valido(modelo_id):
                return modelo
        raise ErroOutlook(404, MSG_MODELO_INEXISTENTE, codigo="modelo_inexistente")

    @staticmethod
    def _nome_em_uso(modelos: list[dict[str, str]], nome: str, ignorar: Optional[str] = None) -> bool:
        return any(m["nome"].casefold() == nome.casefold() for m in modelos if m["id"] != ignorar)

    def _nome_livre(self, modelos: list[dict[str, str]], base: str, sufixo: str = "") -> str:
        for numero in range(1, MAX_MODELOS + 2):
            fim = f"{sufixo}{'' if numero == 1 else f' {numero}'}"
            candidato = f"{base[: LIMITES['nome'] - len(fim)]}{fim}"
            if not self._nome_em_uso(modelos, candidato):
                return candidato
        raise ErroOutlook(422, MSG_LIMITE, codigo="limite_modelos")  # inalcançável com o limite de 50 modelos

    def criar(self, nome: Any = None, copiar_de: Any = None) -> dict[str, str]:
        nome_pedido = None if nome is None or (isinstance(nome, str) and not nome.strip()) else _campo_modelo("nome", nome)

        def acao(modelos: list[dict[str, str]]) -> dict[str, str]:
            if len(modelos) >= MAX_MODELOS:
                raise ErroOutlook(422, MSG_LIMITE, codigo="limite_modelos")
            if copiar_de is not None:
                origem = self._achar(modelos, copiar_de)
                base = {campo: origem[campo] for campo in ("conta", "para", "cc", "assunto", "corpo")}
                padrao = self._nome_livre(modelos, origem["nome"], " (cópia)")
            else:
                base = {"conta": CONTA_PADRAO, "para": "", "cc": "", "assunto": "", "corpo": ""}
                padrao = self._nome_livre(modelos, "Novo modelo")
            if nome_pedido is not None and self._nome_em_uso(modelos, nome_pedido):
                raise ErroOutlook(422, MSG_NOME_DUPLICADO, codigo="nome_duplicado")
            ids = {m["id"] for m in modelos}
            novo_id = secrets.token_hex(6)
            while novo_id in ids:
                novo_id = secrets.token_hex(6)
            modelo = {"id": novo_id, "nome": nome_pedido or padrao, **base, "atualizado_em": self._agora()}
            modelos.append(modelo)
            return dict(modelo)

        return self._transacao(acao)

    def atualizar(self, modelo_id: Any, campos: dict[str, Any]) -> dict[str, str]:
        novos = {chave: _campo_modelo(chave, valor) for chave, valor in campos.items()}
        if not novos:
            return dict(self._achar(self._carregar(), modelo_id))

        def acao(modelos: list[dict[str, str]]) -> dict[str, str]:
            modelo = self._achar(modelos, modelo_id)
            if "nome" in novos and self._nome_em_uso(modelos, novos["nome"], ignorar=modelo["id"]):
                raise ErroOutlook(422, MSG_NOME_DUPLICADO, codigo="nome_duplicado")
            modelo.update(novos)
            modelo["atualizado_em"] = self._agora()
            return dict(modelo)

        return self._transacao(acao)

    def salvar_coleta(self, para: Any, cc: Any, corpo: Any = None) -> dict[str, str]:
        """Grava Para/Cc (e o corpo, se enviado) no modelo da Coleta (criado se faltar, mesmo apagado no F1); assunto e conta ficam.

        ``corpo`` None mantém o gravado; só quebra de linha é aceita (CRLF vira ``\n``). O corpo nunca vai ao log.
        """
        novos = {"para": validar_enderecos(para, "para"), "cc": validar_enderecos(cc, "cc")}
        if corpo is not None:
            novos["corpo"] = _texto(corpo, "corpo", LIMITES["corpo"], permitidos="\n")

        def acao(modelos: list[dict[str, str]]) -> dict[str, str]:
            modelo = next((m for m in modelos if m["nome"].casefold() == NOME_MODELO_COLETA.casefold()), None)
            if modelo is None:
                if len(modelos) >= MAX_MODELOS:
                    raise ErroOutlook(422, MSG_LIMITE, codigo="limite_modelos")
                ids = {m["id"] for m in modelos}
                novo_id = secrets.token_hex(6)
                while novo_id in ids:
                    novo_id = secrets.token_hex(6)
                # Igual ao que a tela cria (acoes.ts): conta da Coleta, ou a padrão, e o assunto padrão com {nf}.
                modelo = {"id": novo_id, "nome": NOME_MODELO_COLETA, "conta": conta_coleta() or CONTA_PADRAO,
                          "para": "", "cc": "", "assunto": ASSUNTO_COLETA, "corpo": CORPO_COLETA, "atualizado_em": ""}
                modelos.append(modelo)
            modelo.update(novos)
            modelo["atualizado_em"] = self._agora()
            return dict(modelo)

        return self._transacao(acao)

    def excluir(self, modelo_id: Any) -> None:
        def acao(modelos: list[dict[str, str]]) -> None:
            modelo = self._achar(modelos, modelo_id)
            if len(modelos) <= 1:
                raise ErroOutlook(422, MSG_ULTIMO_MODELO, codigo="ultimo_modelo")
            modelos.remove(modelo)

        self._transacao(acao)

    def restaurar(self, modelo_id: Any) -> dict[str, str]:
        def acao(modelos: list[dict[str, str]]) -> dict[str, str]:
            modelo = self._achar(modelos, modelo_id)
            if modelo["id"] != ID_CABO:
                raise ErroOutlook(422, MSG_SEM_PADRAO, codigo="sem_padrao")
            modelo.update(padrao_cabo(self._arquivo_padrao_cabo))  # o nome fica
            modelo["atualizado_em"] = self._agora()
            return dict(modelo)

        return self._transacao(acao)


# ---------------------------------------------------------------- contatos (base do Entra)


def _normalizar(valor: str) -> str:
    return " ".join(normalize_search_term(valor).split())


def _palavras(valor: str) -> frozenset[str]:
    return frozenset(p for p in re.split(r"\W+", valor) if p)


@dataclass(frozen=True)
class Pessoa:
    nome: str
    email: str
    nome_n: str
    chave_n: str
    palavras: frozenset[str]

    def como_dict(self) -> dict[str, str]:
        return {"nome": self.nome, "email": self.email}


class Diretorio:
    """Pessoas da base do Entra já importada (só leitura de ``entra_users``)."""

    def __init__(self, arquivo: Path) -> None:
        self.arquivo = Path(arquivo)

    def pessoas(self) -> list[Pessoa]:
        try:
            usuarios = entra_users.read_directory(self.arquivo)["users"]
        except (OSError, ValueError) as erro:
            logger.warning("Base do Entra ilegível no autocompletar: %s", type(erro).__name__)
            return []
        pessoas = []
        for chave, nome in usuarios.items():
            if not isinstance(chave, str) or not isinstance(nome, str) or not chave or not nome.strip():
                continue
            # Máquinas ($) e convidados (#EXT#) nunca são destinatários.
            if chave.endswith("$") or "#ext#" in chave.casefold() or "#ext#" in nome.casefold():
                continue
            nome_n = _normalizar(nome)
            pessoas.append(Pessoa(
                nome.strip(), f"{chave}@{entra_users.DOMAIN}", nome_n, chave.upper(), _palavras(nome_n),
            ))
        return pessoas

    def resumo(self) -> dict[str, Any]:
        total = len(self.pessoas())
        return {"disponivel": total > 0, "total": total}

    def buscar(self, termo: Any) -> list[dict[str, str]]:
        consulta = _normalizar(termo) if isinstance(termo, str) else ""
        if len(consulta) < 2:
            raise ErroOutlook(422, MSG_CONSULTA_CURTA, codigo="consulta_curta")
        consulta = consulta[:100]
        inicio_de_palavra = re.compile(r"(?<!\w)" + re.escape(consulta))
        achados: list[tuple[int, str, str, Pessoa]] = []
        for pessoa in self.pessoas():
            if inicio_de_palavra.search(pessoa.nome_n) or pessoa.chave_n.startswith(consulta):
                achados.append((0, pessoa.nome_n, pessoa.email, pessoa))
            elif consulta in pessoa.nome_n or consulta in pessoa.chave_n:
                achados.append((1, pessoa.nome_n, pessoa.email, pessoa))
        achados.sort(key=lambda item: item[:3])
        return [item[3].como_dict() for item in achados[:MAX_CONTATOS]]

    def resolver(self, tokens: Any) -> list[dict[str, Any]]:
        if not isinstance(tokens, list) or len(tokens) > MAX_TOKENS or not all(
            isinstance(t, str) and len(t) <= LIMITE_PESSOA for t in tokens
        ):
            raise _invalido(f"Envie até {MAX_TOKENS} nomes de até {LIMITE_PESSOA} caracteres.")
        pessoas = self.pessoas() if any("@" not in t for t in tokens) else []
        return [self._resolver_um(token, pessoas) for token in tokens]

    @staticmethod
    def _resolver_um(token: str, pessoas: list[Pessoa]) -> dict[str, Any]:
        texto = token.strip()
        if "@" in texto:
            return {"token": token, "status": "unico", "email": texto}
        alvo = _normalizar(texto)
        # Nome igual ao digitado vale mais que nomes que só contêm as palavras:
        # "Pessoa Exemplo B" é uma pessoa, mesmo havendo "Pessoa Exemplo B Silva". Dois nomes idênticos continuam ambíguos.
        exatos = [p for p in pessoas if alvo and p.nome_n == alvo]
        candidatos = exatos
        if not exatos and len(alvo) >= 2:
            palavras = _palavras(alvo)
            candidatos = sorted((p for p in pessoas if palavras <= p.palavras), key=lambda p: (p.nome_n, p.email))
        if not candidatos:
            return {"token": token, "status": "nenhum"}
        if len(candidatos) == 1:
            return {"token": token, "status": "unico", **candidatos[0].como_dict()}
        return {"token": token, "status": "ambiguo", "opcoes": [p.como_dict() for p in candidatos[:MAX_CONTATOS]]}


# ---------------------------------------------------------------- envio pelo Outlook (PowerShell 5.1 + COM)

Executor = Callable[..., "subprocess.CompletedProcess[bytes]"]


@dataclass(frozen=True)
class SaidaPowerShell:
    linhas: tuple[str, ...]
    expirou: bool

    @property
    def antes_send(self) -> bool:
        return "PASSO:antes_send" in self.linhas

    def valor(self, prefixo: str) -> Optional[str]:
        return next((linha[len(prefixo):] for linha in reversed(self.linhas) if linha.startswith(prefixo)), None)


def _decodificar(valor: Any) -> str:
    if isinstance(valor, bytes):
        return valor.decode("utf-8-sig", errors="replace")
    return valor if isinstance(valor, str) else ""


def _linhas(saida: str) -> tuple[str, ...]:
    return tuple(linha.strip() for linha in saida.splitlines() if linha.strip())


def _substituir(texto: str, valores: dict[str, str]) -> str:
    """Uma só passada: um nome que contenha ``{setor}`` não é substituído de novo."""
    return re.sub(r"\{(nome|setor)\}", lambda achado: valores[achado.group(1)], texto)


def timeout_para(bytes_anexos: int) -> int:
    """Prazo do PowerShell: ``TIMEOUT_S`` sem anexos; com eles, 5 s a mais por MB, até ``TIMEOUT_MAX_S``."""
    if bytes_anexos <= 0:
        return TIMEOUT_S
    return min(TIMEOUT_S + TIMEOUT_POR_MB_S * math.ceil(bytes_anexos / (1024 * 1024)), TIMEOUT_MAX_S)


def envio_desativado() -> bool:
    """Lido a cada pedido: com SIMPRESS_OUTLOOK_SEM_ENVIO=1 o envio real é recusado; o ``abrir`` continua."""
    return os.environ.get(VAR_SEM_ENVIO, "").strip().lower() in ("1", "true", "sim", "yes")


class EmailOutlook:
    """Valida o pedido e o entrega ao script fixo ``outlook_mail.ps1``; uma preparação por vez."""

    def __init__(self, *, executar: Executor = subprocess.run, script: Path = SCRIPT_PS1) -> None:
        self._executar = executar
        self._script = Path(script)
        self._trava = threading.Lock()

    def _validar(self, dados: dict[str, Any]) -> dict[str, str]:
        modo = dados.get("modo")
        if modo not in ("abrir", "enviar"):
            raise _invalido("Informe o modo: abrir ou enviar.")
        conta = dados.get("conta")
        if not isinstance(conta, str) or conta not in CONTAS_REMETENTE:
            raise ErroOutlook(
                422, MSG_CONTA_AUSENTE.format(conta=str(conta)[:80]), codigo="conta_ausente",
            )
        if not CONTAS_REMETENTE[conta]["email"]:
            rotulo = CONTAS_REMETENTE[conta]["rotulo"]
            raise ErroOutlook(422, MSG_CONTA_NAO_CONFIGURADA.format(rotulo=rotulo), codigo="conta_nao_configurada")
        origem = dados.get("origem")
        coleta = origem == "coleta"
        if origem not in (None, "", "coleta"):
            raise _invalido("Origem do pedido inválida.")
        if coleta and modo != "abrir":
            raise ErroOutlook(422, MSG_COLETA_NAO_ENVIA, codigo="coleta_nao_envia")
        endereco = validar_enderecos if coleta else lambda v, c: _texto(v, c, LIMITES[c])
        campos = {
            "para": endereco(dados.get("para") or "", "para"),
            "cc": endereco(dados.get("cc") or "", "cc"),
            "assunto": _texto(dados.get("assunto") or "", "assunto", LIMITES["assunto"]),
            "corpo": _texto(dados.get("corpo") or "", "corpo", LIMITES["corpo"], permitidos="\n\t"),
            "nome_pessoa": _texto(dados.get("nome") or "", "nome_pessoa", LIMITE_PESSOA).strip(),
            "setor": _texto(dados.get("setor") or "", "setor", LIMITE_PESSOA).strip(),
        }
        if modo == "enviar" and not campos["para"].replace(";", "").strip():
            raise _invalido("Informe o destinatário no campo Para.")
        return {"modo": modo, "conta": conta, **campos}

    def _chamar(self, pedido: dict[str, Any], timeout: int = TIMEOUT_S) -> SaidaPowerShell:
        comando = [
            "powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
            "-File", str(self._script.resolve()),
        ]  # Bypass vale só para este processo (política Restricted ou arquivo baixado); o sistema não muda.
        # Dados só por stdin, em UTF-8 de verdade (ensure_ascii=False); nada vai nos argumentos nem no texto do script.
        opcoes: dict[str, Any] = {
            "input": json.dumps(pedido, ensure_ascii=False).encode("utf-8"),
            "capture_output": True,
            "timeout": timeout,
        }
        if os.name == "nt":
            opcoes["creationflags"] = subprocess.CREATE_NO_WINDOW
        try:
            processo = self._executar(comando, **opcoes)
        except subprocess.TimeoutExpired as expirou:
            return SaidaPowerShell(_linhas(_decodificar(expirou.stdout)), expirou=True)
        except OSError as erro:  # sem powershell.exe (sistema não Windows) ou falha ao iniciar
            raise ErroOutlook(503, MSG_INDISPONIVEL, codigo="outlook_indisponivel") from erro
        return SaidaPowerShell(_linhas(_decodificar(processo.stdout)), expirou=False)

    def _interpretar(self, modo: str, conta: str, saida: SaidaPowerShell) -> dict[str, Any]:
        erro = saida.valor("ERRO:")
        ok = saida.valor("OK:")
        if ok == ("aberto" if modo == "abrir" else "enviado") and erro is None:
            resposta: dict[str, Any] = {"status": ok, "conta": conta}
            if saida.valor("AVISO:") == "destinatario_nao_resolvido":
                resposta["aviso"] = MSG_DESTINATARIO
            return resposta
        if erro is not None:
            return self._mapear_erro(erro, conta, saida)
        # Sem OK nem ERRO: o script expirou, caiu ou não respondeu direito.
        if modo == "abrir":
            if saida.expirou:
                return {"status": "aberto", "conta": conta, "aviso": MSG_ABRIR_DEMORA}
            raise ErroOutlook(503, MSG_INDISPONIVEL, codigo="outlook_indisponivel")
        if saida.antes_send:
            return {"status": "incerto", "conta": conta, "aviso": MSG_INCERTO}
        if saida.expirou:
            raise ErroOutlook(504, MSG_SEM_RESPOSTA, codigo="outlook_sem_resposta")
        raise ErroOutlook(503, MSG_INDISPONIVEL, codigo="outlook_indisponivel")

    @staticmethod
    def _mapear_erro(codigo: str, conta: str, saida: SaidaPowerShell) -> dict[str, Any]:
        if saida.antes_send:
            # Depois do marcador nada prova que não foi enviado, nem exceção no Send() (decisão do usuário, 10/11/2026).
            return {"status": "incerto", "conta": conta, "aviso": MSG_INCERTO}
        if codigo == "conta_ausente":
            email = CONTAS_REMETENTE[conta]["email"]
            raise ErroOutlook(422, MSG_CONTA_AUSENTE.format(conta=email), codigo="conta_ausente")
        if codigo == "destinatario_nao_resolvido":
            raise ErroOutlook(422, MSG_DESTINATARIO, codigo="destinatario_nao_resolvido")
        if codigo == "outlook_fechado":
            raise ErroOutlook(503, MSG_FECHADO, codigo="outlook_fechado")
        if codigo == "anexo_falhou":
            # O script anexa antes de abrir a janela e antes do marcador: o rascunho foi descartado.
            raise ErroOutlook(503, MSG_ANEXO_FALHOU, codigo="anexo_falhou")
        raise ErroOutlook(503, MSG_INDISPONIVEL, codigo="outlook_indisponivel")

    def processar(
        self, dados: dict[str, Any], *, anexos: Sequence[AnexoGravado] = (), pasta_anexos: Optional[Path] = None,
    ) -> dict[str, Any]:
        """``anexos`` já gravados e conferidos em ``pasta_anexos`` (``domains.outlook_anexos``); quem criou a pasta a apaga."""
        # O log só leva ids conhecidos, a quantidade e o tamanho dos anexos: valor livre do pedido (corpo, destinatários,
        # nome de arquivo) nunca entra nele.
        modo = dados.get("modo") if dados.get("modo") in ("abrir", "enviar") else "invalido"
        conta = dados.get("conta") if isinstance(dados.get("conta"), str) and dados["conta"] in CONTAS_REMETENTE else "desconhecida"
        quantidade, tamanho = len(anexos), total_bytes(anexos)
        try:
            resposta = self._processar(dados, anexos, pasta_anexos)
        except ErroOutlook as erro:
            logger.warning(
                "Outlook e-mail: modo=%s conta=%s anexos=%d bytes=%d codigo=%s", modo, conta, quantidade, tamanho, erro.codigo,
            )
            raise
        logger.info(
            "Outlook e-mail: modo=%s conta=%s anexos=%d bytes=%d status=%s", modo, conta, quantidade, tamanho, resposta["status"],
        )
        return resposta

    def _processar(
        self, dados: dict[str, Any], anexos: Sequence[AnexoGravado], pasta_anexos: Optional[Path],
    ) -> dict[str, Any]:
        pedido = self._validar(dados)
        modo, conta = pedido["modo"], pedido["conta"]
        valores = {"nome": pedido.pop("nome_pessoa") or MARCADOR_NOME, "setor": pedido.pop("setor") or MARCADOR_SETOR}
        pedido["assunto"] = _substituir(pedido["assunto"], valores)
        pedido["corpo"] = _substituir(pedido["corpo"], valores)
        if modo == "enviar":
            if dados.get("confirmado") is not True:
                raise ErroOutlook(422, MSG_CONFIRMAR, codigo="confirmacao_necessaria")
            if envio_desativado():
                raise ErroOutlook(422, MSG_SEM_ENVIO, codigo="envio_desativado")
            # No abrir o marcador é aceito (o usuário edita no Outlook); no enviar ele bloqueia.
            if any(m in pedido[campo] for m in (MARCADOR_NOME, MARCADOR_SETOR) for campo in ("assunto", "corpo")):
                raise ErroOutlook(422, MSG_MARCADOR, codigo="marcador_pendente")
        entrada: dict[str, Any] = {
            "modo": modo, "conta_email": CONTAS_REMETENTE[conta]["email"],
            "para": pedido["para"], "cc": pedido["cc"], "assunto": pedido["assunto"], "corpo": pedido["corpo"],
        }
        if anexos:
            # Caminhos só pelo stdin (nunca na linha de comando), absolutos e dentro da pasta do envio; o script confere.
            if pasta_anexos is None or any(anexo.caminho.parent != Path(pasta_anexos) for anexo in anexos):
                raise ErroOutlook(503, MSG_ANEXO_FALHOU, codigo="anexo_falhou")
            entrada["pasta_anexos"] = str(pasta_anexos)
            entrada["anexos"] = [str(anexo.caminho) for anexo in anexos]
        if not self._trava.acquire(blocking=False):
            raise ErroOutlook(409, MSG_OCUPADO, codigo="ocupado")
        try:
            saida = self._chamar(entrada, timeout_para(total_bytes(anexos)))
        finally:
            self._trava.release()
        return self._interpretar(modo, conta, saida)
