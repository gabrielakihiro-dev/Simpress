"""Anexos do e-mail pelo Outlook (Home F1): leitura do formulário em blocos, nome seguro, tipo conferido e pasta temporária.

Aprovado pelo usuário em 04/12/2026. Aceita PDF, Excel (xlsx, xls), Word (docx, doc), PNG e JPG; até ``MAX_ANEXOS``
arquivos e ``MAX_BYTES_ANEXOS`` no total, cobrados enquanto o arquivo chega (nada passa do limite no disco). O tipo vale
pela extensão e pelo conteúdo; macro é recusada. Cada envio grava numa pasta aleatória de ``core.config.OUTLOOK_ANEXOS_TMP_DIR``
(fora do projeto), apagada logo depois (``pasta_envio``); sobras de uma queda são limpas ao iniciar o servidor
(``core.limpeza_temporarios.limpar_pastas_anexos_outlook``). O caminho nunca vem do cliente: só o nome, sanitizado.
O único log do módulo é o aviso de pasta não apagada, só com o código (sem nome nem caminho): nome de arquivo e
conteúdo podem ser dado pessoal.
"""

from __future__ import annotations

import contextlib
import logging
import math
import secrets
import shutil
import struct
import unicodedata
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, BinaryIO, Iterator, Optional, Sequence

from python_multipart.exceptions import MultipartParseError
from python_multipart.multipart import MultipartParser, parse_options_header

from core.limpeza_temporarios import PASTA_ENVIO_OUTLOOK
from core.local_paths import is_link_or_junction

logger = logging.getLogger(__name__)

MAX_ANEXOS = 10
MAX_BYTES_ANEXOS = 20 * 1024 * 1024
# Campos de texto e fronteiras do multipart além dos arquivos.
MARGEM_FORMULARIO = 1024 * 1024
# Teto do corpo multipart inteiro, cobrado pelo router (413 ``anexos_grandes``); o middleware de segurança deixa passar
# até ``MAX_CORPO_FORMULARIO + MARGEM_FORMULARIO`` para esta resposta com ``codigo`` chegar primeiro (``main.py``).
MAX_CORPO_FORMULARIO = MAX_BYTES_ANEXOS + MARGEM_FORMULARIO
MAX_BYTES_CAMPO = 16 * 1024  # o maior campo (Mensagem) tem 4000 caracteres: até 16 000 bytes em UTF-8
MAX_NOME = 100
CAMPO_ARQUIVO = "anexos"
CAMPOS_TEXTO = ("conta", "para", "cc", "assunto", "corpo", "nome", "setor", "modo", "confirmado", "origem")
CAMPOS_OBRIGATORIOS = ("conta", "modo")

# Extensão (minúscula, sem ponto) -> tipo conferido pelo conteúdo.
EXTENSOES = {
    "pdf": "pdf", "png": "png", "jpg": "jpg", "jpeg": "jpg",
    "xlsx": "xlsx", "docx": "docx", "xls": "xls", "doc": "doc",
}
ASSINATURAS = {
    "pdf": b"%PDF-",
    "png": b"\x89PNG\r\n\x1a\n",
    "jpg": b"\xff\xd8\xff",
    "xlsx": b"PK\x03\x04",
    "docx": b"PK\x03\x04",
    "xls": b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",
    "doc": b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",
}
TAMANHO_CABECA = max(len(assinatura) for assinatura in ASSINATURAS.values())

# Pacote Office (xlsx, docx): limites contra zip bomb, conferidos pelo diretório central (nada é descompactado além do
# [Content_Types].xml, lido com teto).
MAX_ENTRADAS_ZIP = 10_000
MAX_DESCOMPACTADO_ZIP = 200 * 1024 * 1024
MAX_CONTENT_TYPES = 1024 * 1024
PARTE_PRINCIPAL = {
    "xlsx": ("xl/workbook.xml", b"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"),
    "docx": ("word/document.xml", b"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"),
}
# Office antigo (xls, doc): fluxo que prova o tipo e fluxos/pastas de macro VBA no arquivo OLE2.
FLUXO_PRINCIPAL_OLE = {"xls": frozenset({"workbook", "book"}), "doc": frozenset({"worddocument"})}
NOMES_MACRO_OLE = frozenset({"_vba_project_cur", "_vba_project", "vba", "macros"})

RESERVADOS_WINDOWS = frozenset(
    {"con", "prn", "aux", "nul", "conin$", "conout$"}
    | {f"{prefixo}{numero}" for prefixo in ("com", "lpt") for numero in (*"0123456789", "¹", "²", "³")}
)
PROIBIDOS_NOME = set('<>:"/\\|?*')

# Textos (sem aprovação literal, salvo MSG_NAO_ACEITO, aprovado em 04/12/2026).
MSG_NAO_ACEITO = "Arquivo não aceito: {nome}. Use PDF, Excel, Word, PNG ou JPG."
MSG_ANEXOS_DEMAIS = f"Anexe no máximo {MAX_ANEXOS} arquivos."
MSG_ANEXOS_GRANDES = (
    f"Os anexos passam de {MAX_BYTES_ANEXOS // (1024 * 1024)} MB no total. Remova algum arquivo e tente de novo."
)
MSG_FORMULARIO = "Não foi possível ler o pedido. Tente de novo."
MSG_CAMPO_DESCONHECIDO = "Campo desconhecido."
MSG_CAMPO_REPETIDO = "Campo repetido."
MSG_CAMPO_GRANDE = "Um campo do pedido passa do tamanho permitido."
MSG_CAMPO_AUSENTE = "Informe o campo {campo}."
MSG_CONFIRMADO = "O campo confirmado precisa ser true ou false."
MSG_PASTA = "Não foi possível preparar os anexos neste computador. Nada foi aberto nem enviado; tente de novo."


class ErroAnexo(Exception):
    """Recusa do formulário ou de um anexo; o router a devolve como ``{detail, codigo}``."""

    def __init__(self, status: int, mensagem: str, *, codigo: str) -> None:
        super().__init__(mensagem)
        self.status = status
        self.codigo = codigo


def _nao_aceito(nome: str) -> ErroAnexo:
    return ErroAnexo(422, MSG_NAO_ACEITO.format(nome=nome), codigo="anexo_nao_aceito")


def _formulario_invalido() -> ErroAnexo:
    return ErroAnexo(422, MSG_FORMULARIO, codigo="formulario_invalido")


def _campo_invalido(mensagem: str) -> ErroAnexo:
    return ErroAnexo(422, mensagem, codigo="campo_invalido")


@dataclass(frozen=True)
class AnexoGravado:
    nome: str  # nome final (sanitizado e único), que o Outlook mostra
    caminho: Path
    tamanho: int
    tipo: str


# ---------------------------------------------------------------- nome


def sanitizar_nome(bruto: str) -> str:
    """Só o nome final, seguro no Windows: sem pasta, ``..``, ``:``, barras, controle, reservado nem ponto/espaço no fim.

    Até ``MAX_NOME`` caracteres, preservando a extensão; vazio vira ``anexo``.
    """
    texto = unicodedata.normalize("NFC", bruto if isinstance(bruto, str) else "")
    # Só o último trecho: navegadores antigos mandam o caminho inteiro (C:\\pasta\\arquivo.pdf).
    texto = texto.replace("\\", "/").rsplit("/", 1)[-1]
    # Controle (Cc) e formatação invisível (Cf, ex.: U+202E, que inverte o texto e disfarça a extensão).
    texto = "".join(
        "_" if c in PROIBIDOS_NOME else c
        for c in texto
        if unicodedata.category(c) not in ("Cc", "Cf")
    )
    while ".." in texto:
        texto = texto.replace("..", ".")
    texto = " ".join(texto.split())  # tabulação, espaços repetidos e espaços nas pontas
    texto = texto.strip(". ")
    raiz, ponto, extensao = texto.rpartition(".")
    if not ponto:
        raiz, extensao = texto, ""
    if len(extensao) > 10:  # não é extensão
        raiz, extensao = texto, ""
    sufixo = f".{extensao}" if extensao else ""
    raiz = raiz[: max(1, MAX_NOME - len(sufixo))].rstrip(". ")
    if not raiz:
        raiz = "anexo"
    if raiz.split(".", 1)[0].strip().casefold() in RESERVADOS_WINDOWS:
        raiz = f"_{raiz}"[: max(1, MAX_NOME - len(sufixo))]
    return f"{raiz}{sufixo}"


def nome_unico(nome: str, usados: set[str]) -> str:
    """``nome`` ou ``nome (2).ext``, ``nome (3).ext``…, sem repetir (sem distinguir maiúsculas, como o Windows).

    Acrescenta o escolhido a ``usados`` (guardado em ``casefold``).
    """
    raiz, ponto, extensao = nome.rpartition(".")
    if not ponto:
        raiz, extensao = nome, ""
    sufixo = f".{extensao}" if extensao else ""
    candidato = nome
    numero = 1
    while candidato.casefold() in usados:
        numero += 1
        marca = f" ({numero})"
        candidato = f"{raiz[: MAX_NOME - len(sufixo) - len(marca)]}{marca}{sufixo}"
    usados.add(candidato.casefold())
    return candidato


def tipo_pela_extensao(nome: str) -> Optional[str]:
    """Tipo aceito pela extensão (``xlsm``, ``docm`` e qualquer outra ficam de fora: ``None``)."""
    _, ponto, extensao = nome.rpartition(".")
    return EXTENSOES.get(extensao.casefold()) if ponto else None


# ---------------------------------------------------------------- conteúdo


def assinatura_confere(tipo: str, cabeca: bytes) -> bool:
    return cabeca.startswith(ASSINATURAS[tipo])


def _zip_confere(tipo: str, caminho: Path) -> bool:
    """xlsx/docx: pacote OOXML com [Content_Types].xml e a parte do tipo certo; sem macro; limites de zip bomb."""
    parte, tipo_conteudo = PARTE_PRINCIPAL[tipo]
    try:
        with zipfile.ZipFile(caminho) as pacote:
            entradas = pacote.infolist()
            if len(entradas) > MAX_ENTRADAS_ZIP:
                return False
            if sum(entrada.file_size for entrada in entradas) > MAX_DESCOMPACTADO_ZIP:
                return False
            nomes = {entrada.filename.casefold(): entrada for entrada in entradas}
            if any(nome.rsplit("/", 1)[-1] == "vbaproject.bin" for nome in nomes):
                return False
            tipos = nomes.get("[content_types].xml")
            if tipos is None or parte not in nomes or tipos.file_size > MAX_CONTENT_TYPES:
                return False
            with pacote.open(tipos) as fluxo:
                conteudo = fluxo.read(MAX_CONTENT_TYPES + 1)
    except (OSError, ValueError, EOFError, RuntimeError, NotImplementedError, zipfile.BadZipFile):
        # RuntimeError: entrada criptografada; NotImplementedError: compressão desconhecida.
        return False
    if len(conteudo) > MAX_CONTENT_TYPES:
        return False
    minusculo = conteudo.lower()
    return b"macroenabled" not in minusculo and tipo_conteudo.lower() in minusculo


_FIM_CADEIA = 0xFFFFFFFE
_SETOR_ESPECIAL = 0xFFFFFFFA  # daqui para cima: livre, fim de cadeia, FAT, DIFAT


def nomes_ole(dados: bytes) -> Optional[list[str]]:
    """Nomes das pastas e fluxos de um arquivo OLE2 (Office antigo); ``None`` se a estrutura não fecha.

    Segue a FAT inteira, inclusive a cadeia DIFAT (arquivo acima de ~7 MB), com guarda contra laço e índice fora.
    """
    if len(dados) < 512 or not dados.startswith(ASSINATURAS["xls"]):
        return None
    try:
        expoente = struct.unpack_from("<H", dados, 30)[0]
        if expoente not in (9, 12):
            return None
        tamanho_setor = 1 << expoente
        por_setor = tamanho_setor // 4
        total_setores = len(dados) // tamanho_setor  # o cabeçalho conta como o setor "-1"
        num_fat, inicio_diretorio = struct.unpack_from("<II", dados, 44)
        inicio_difat, num_difat = struct.unpack_from("<II", dados, 68)

        def setor(indice: int) -> bytes:
            inicio = (indice + 1) * tamanho_setor
            if indice < 0 or inicio + tamanho_setor > len(dados):
                raise ValueError("setor fora do arquivo")
            return dados[inicio: inicio + tamanho_setor]

        setores_fat = [s for s in struct.unpack_from("<109I", dados, 76) if s < _SETOR_ESPECIAL]
        vistos: set[int] = set()
        atual = inicio_difat
        while atual < _SETOR_ESPECIAL and len(vistos) < num_difat:
            if atual in vistos or len(vistos) > total_setores:
                return None
            vistos.add(atual)
            entradas = struct.unpack(f"<{por_setor}I", setor(atual))
            setores_fat.extend(s for s in entradas[:-1] if s < _SETOR_ESPECIAL)
            atual = entradas[-1]
        # A FAT cobre o arquivo inteiro com no máximo ceil(total/por_setor) setores (+1 de folga): mais que isso é
        # cabeçalho forjado para reler os mesmos setores.
        max_fat = min(total_setores, math.ceil(total_setores / por_setor) + 1)
        if num_fat == 0 or len(setores_fat) < num_fat or num_fat > max_fat:
            return None
        fat: list[int] = []
        for indice in setores_fat[:num_fat]:
            fat.extend(struct.unpack(f"<{por_setor}I", setor(indice)))

        nomes: list[str] = []
        vistos = set()
        atual = inicio_diretorio
        while atual != _FIM_CADEIA:
            if atual >= len(fat) or atual in vistos:
                return None
            vistos.add(atual)
            bloco = setor(atual)
            for posicao in range(0, tamanho_setor, 128):
                entrada = bloco[posicao: posicao + 128]
                tamanho_nome = struct.unpack_from("<H", entrada, 64)[0]
                if entrada[66] in (1, 2, 5) and 2 <= tamanho_nome <= 64 and tamanho_nome % 2 == 0:
                    nomes.append(entrada[: tamanho_nome - 2].decode("utf-16-le", errors="replace"))
            atual = fat[atual]
    except (struct.error, ValueError, IndexError):
        return None
    return nomes


def _ole_confere(tipo: str, caminho: Path) -> bool:
    """xls/doc: OLE2 legível, com o fluxo principal do tipo e sem pasta ou fluxo de macro VBA.

    Limite conhecido: macro antiga do Excel 4.0 (folha de macro XLM dentro do fluxo Workbook) não é detectada.
    """
    try:
        dados = caminho.read_bytes()
    except OSError:
        return False
    nomes = nomes_ole(dados)
    if nomes is None:
        return False
    dobrados = {nome.casefold() for nome in nomes}
    return bool(dobrados & FLUXO_PRINCIPAL_OLE[tipo]) and not dobrados & NOMES_MACRO_OLE


def conteudo_confere(tipo: str, caminho: Path) -> bool:
    """O arquivo gravado é mesmo do ``tipo`` (assinatura e estrutura) e não traz macro."""
    try:
        with open(caminho, "rb") as arquivo:
            cabeca = arquivo.read(16)
    except OSError:
        return False
    if not assinatura_confere(tipo, cabeca):
        return False
    if tipo == "png":
        return cabeca[12:16] == b"IHDR"
    if tipo in PARTE_PRINCIPAL:
        return _zip_confere(tipo, caminho)
    if tipo in FLUXO_PRINCIPAL_OLE:
        return _ole_confere(tipo, caminho)
    return True


def validar_anexo(caminho: Path, nome: str) -> str:
    """Tipo do anexo já gravado em ``caminho`` com o nome final ``nome``; ``ErroAnexo`` se não for aceito."""
    tipo = tipo_pela_extensao(nome)
    if tipo is None or not conteudo_confere(tipo, caminho):
        raise _nao_aceito(nome)
    return tipo


# ---------------------------------------------------------------- pasta temporária


def criar_pasta_envio(base: Path) -> Path:
    """Pasta aleatória ``envio-<16 hex>`` dentro de ``base`` (que não pode ser link nem junção)."""
    raiz = Path(base)
    try:
        raiz.mkdir(parents=True, exist_ok=True)
        if is_link_or_junction(raiz) or not raiz.is_dir():
            raise ErroAnexo(503, MSG_PASTA, codigo="anexos_pasta")
        for _ in range(5):
            pasta = raiz / f"envio-{secrets.token_hex(8)}"
            try:
                pasta.mkdir(mode=0o700)
            except FileExistsError:
                continue
            return pasta
    except OSError as erro:
        raise ErroAnexo(503, MSG_PASTA, codigo="anexos_pasta") from erro
    raise ErroAnexo(503, MSG_PASTA, codigo="anexos_pasta")


def apagar_pasta_envio(pasta: Path, base: Path) -> bool:
    """Apaga só uma pasta de envio filha direta de ``base``; falha (arquivo preso) fica para a limpeza ao iniciar."""
    alvo = Path(pasta)
    if alvo.parent != Path(base) or not PASTA_ENVIO_OUTLOOK.fullmatch(alvo.name) or is_link_or_junction(alvo):
        return False
    try:
        shutil.rmtree(alvo)
    except FileNotFoundError:
        return True
    except OSError:
        # Só o código: a mensagem do OSError traz o caminho. A sobra sai na limpeza ao iniciar o servidor.
        logger.warning("Outlook e-mail: pasta de anexos não apagada codigo=anexos_pasta_restante")
        return False
    return True


@contextlib.contextmanager
def pasta_envio(base: Path) -> Iterator[Path]:
    """Cria a pasta do envio e a apaga na saída, com erro, timeout, cliente desconectado ou gravação pela metade."""
    pasta = criar_pasta_envio(base)
    try:
        yield pasta
    finally:
        apagar_pasta_envio(pasta, base)


def total_bytes(anexos: Sequence[AnexoGravado]) -> int:
    return sum(anexo.tamanho for anexo in anexos)


# ---------------------------------------------------------------- formulário (multipart/form-data em blocos)


@dataclass
class _Parte:
    nome_campo: str = ""
    disposicao: bytes = b""
    dados: Optional[bytearray] = None  # campo de texto
    arquivo: Optional[BinaryIO] = None
    caminho: Optional[Path] = None
    nome_arquivo: str = ""
    tipo: str = ""
    tamanho: int = 0
    cabeca: bytes = b""


class LeitorFormulario:
    """Lê o ``multipart/form-data`` do POST em blocos, gravando cada anexo direto na ``pasta`` do envio.

    Uso: ``alimentar(bloco)`` para cada bloco do corpo, ``finalizar()`` no fim e ``fechar()`` sempre (``finally``).
    Os limites valem enquanto o corpo chega: o arquivo que passaria do total é recusado antes de o excedente ir ao disco.
    """

    def __init__(
        self, content_type: str, pasta: Path, *, max_anexos: int = MAX_ANEXOS, max_bytes: int = MAX_BYTES_ANEXOS,
    ) -> None:
        midia, parametros = parse_options_header(content_type or "")
        fronteira = parametros.get(b"boundary")
        if midia.lower() != b"multipart/form-data" or not fronteira:
            raise _formulario_invalido()
        self.pasta = Path(pasta)
        self.max_anexos = max_anexos
        self.max_bytes = max_bytes
        self.max_corpo = max_bytes + MARGEM_FORMULARIO  # com o padrão, MAX_CORPO_FORMULARIO
        self._corpo = 0
        self._bytes_anexos = 0
        self._campos: dict[str, str] = {}
        self._anexos: list[AnexoGravado] = []
        self._usados: set[str] = set()
        self._parte = _Parte()
        self._cabecalho_nome = b""
        self._cabecalho_valor = b""
        self._fim = False
        try:
            self._parser = MultipartParser(fronteira, {
                "on_part_begin": self._inicio_parte,
                "on_part_data": self._dados_parte,
                "on_part_end": self._fim_parte,
                "on_header_field": self._cabecalho_campo,
                "on_header_value": self._cabecalho_conteudo,
                "on_header_end": self._fim_cabecalho,
                "on_headers_finished": self._fim_cabecalhos,
                "on_end": self._fim_corpo,
            })
        except (ValueError, MultipartParseError) as erro:
            raise _formulario_invalido() from erro

    # -- entrada

    def alimentar(self, bloco: bytes) -> None:
        if not bloco:
            return
        self._corpo += len(bloco)
        if self._corpo > self.max_corpo:
            raise ErroAnexo(413, MSG_ANEXOS_GRANDES, codigo="anexos_grandes")
        try:
            self._parser.write(bloco)
        except MultipartParseError as erro:
            raise _formulario_invalido() from erro

    def finalizar(self) -> tuple[dict[str, Any], list[AnexoGravado]]:
        """Campos (``confirmado`` já como bool estrito) e anexos gravados e conferidos."""
        try:
            self._parser.finalize()
        except MultipartParseError as erro:
            raise _formulario_invalido() from erro
        if not self._fim or self._parte.arquivo is not None:
            raise _formulario_invalido()
        for campo in CAMPOS_OBRIGATORIOS:
            if campo not in self._campos:
                raise _campo_invalido(MSG_CAMPO_AUSENTE.format(campo=campo))
        dados: dict[str, Any] = dict(self._campos)
        confirmado = dados.get("confirmado", "false")
        if confirmado not in ("true", "false"):
            raise _campo_invalido(MSG_CONFIRMADO)
        dados["confirmado"] = confirmado == "true"
        return dados, list(self._anexos)

    def fechar(self) -> None:
        """Fecha o arquivo que estiver aberto (a pasta inteira é apagada por quem a criou)."""
        arquivo = self._parte.arquivo
        self._parte.arquivo = None
        if arquivo is not None:
            with contextlib.suppress(OSError):
                arquivo.close()

    # -- callbacks do python-multipart

    def _inicio_parte(self) -> None:
        self._parte = _Parte()

    def _cabecalho_campo(self, dados: bytes, inicio: int, fim: int) -> None:
        self._cabecalho_nome += dados[inicio:fim]

    def _cabecalho_conteudo(self, dados: bytes, inicio: int, fim: int) -> None:
        self._cabecalho_valor += dados[inicio:fim]

    def _fim_cabecalho(self) -> None:
        if self._cabecalho_nome.strip().lower() == b"content-disposition":
            self._parte.disposicao = self._cabecalho_valor
        self._cabecalho_nome = b""
        self._cabecalho_valor = b""

    def _fim_cabecalhos(self) -> None:
        tipo_disposicao, opcoes = parse_options_header(self._parte.disposicao)
        nome_bruto = opcoes.get(b"name")
        if tipo_disposicao.lower() != b"form-data" or nome_bruto is None:
            raise _formulario_invalido()
        nome_campo = nome_bruto.decode("utf-8", errors="replace")
        self._parte.nome_campo = nome_campo
        if b"filename" not in opcoes:
            if nome_campo not in CAMPOS_TEXTO:
                raise _campo_invalido(MSG_CAMPO_DESCONHECIDO)
            if nome_campo in self._campos:
                raise _campo_invalido(MSG_CAMPO_REPETIDO)
            self._parte.dados = bytearray()
            return
        if nome_campo != CAMPO_ARQUIVO:
            raise _campo_invalido(MSG_CAMPO_DESCONHECIDO)
        if len(self._anexos) + 1 > self.max_anexos:
            raise ErroAnexo(422, MSG_ANEXOS_DEMAIS, codigo="anexos_demais")
        nome = sanitizar_nome(opcoes[b"filename"].decode("utf-8", errors="replace"))
        tipo = tipo_pela_extensao(nome)
        if tipo is None:
            raise _nao_aceito(nome)
        nome = nome_unico(nome, self._usados)
        caminho = self.pasta / nome
        try:
            self._parte.arquivo = open(caminho, "xb")
        except OSError as erro:
            raise ErroAnexo(503, MSG_PASTA, codigo="anexos_pasta") from erro
        self._parte.caminho, self._parte.nome_arquivo, self._parte.tipo = caminho, nome, tipo

    def _dados_parte(self, dados: bytes, inicio: int, fim: int) -> None:
        pedaco = dados[inicio:fim]
        parte = self._parte
        if parte.dados is not None:
            if len(parte.dados) + len(pedaco) > MAX_BYTES_CAMPO:
                raise _campo_invalido(MSG_CAMPO_GRANDE)
            parte.dados.extend(pedaco)
            return
        if parte.arquivo is None:
            raise _formulario_invalido()
        self._bytes_anexos += len(pedaco)
        if self._bytes_anexos > self.max_bytes:
            raise ErroAnexo(413, MSG_ANEXOS_GRANDES, codigo="anexos_grandes")
        if len(parte.cabeca) < TAMANHO_CABECA:
            parte.cabeca += pedaco[: TAMANHO_CABECA - len(parte.cabeca)]
            # Assinatura errada já no começo: recusa sem gravar o resto.
            esperado = ASSINATURAS[parte.tipo]
            comparar = min(len(parte.cabeca), len(esperado))
            if parte.cabeca[:comparar] != esperado[:comparar]:
                raise _nao_aceito(parte.nome_arquivo)
        try:
            parte.arquivo.write(pedaco)
        except OSError as erro:
            raise ErroAnexo(503, MSG_PASTA, codigo="anexos_pasta") from erro
        parte.tamanho += len(pedaco)

    def _fim_parte(self) -> None:
        parte = self._parte
        if parte.dados is not None:
            try:
                self._campos[parte.nome_campo] = bytes(parte.dados).decode("utf-8")
            except UnicodeDecodeError as erro:
                raise _formulario_invalido() from erro
            return
        if parte.arquivo is None or parte.caminho is None:
            raise _formulario_invalido()
        try:
            parte.arquivo.close()
        except OSError as erro:
            raise ErroAnexo(503, MSG_PASTA, codigo="anexos_pasta") from erro
        finally:
            parte.arquivo = None
        tipo = validar_anexo(parte.caminho, parte.nome_arquivo)
        self._anexos.append(AnexoGravado(parte.nome_arquivo, parte.caminho, parte.tamanho, tipo))

    def _fim_corpo(self) -> None:
        self._fim = True

