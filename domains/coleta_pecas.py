"""Coleta de peças (APOIO_013, Transporte F2): preenche o modelo local no nível do pacote xlsx.

openpyxl não serve aqui: ao salvar, perde as caixas de texto, o VML dos botões NOVAS/USADAS, os ctrlProps e a tabela de
textos. O motor copia as partes do modelo byte a byte e reescreve só workbook, rels, ``[Content_Types].xml``, a tabela de
textos, a aba, o desenho, o VML, os ctrlProps e ``docProps``; nenhuma parte passa por ElementTree (ele renomeia prefixos
citados em ``mc:Ignorable`` e o Excel pediria reparo). O arquivo gerado sai só com a aba APOIO_013, sem ``customXml``,
``docProps/custom.xml``, autor, caminho de pasta, cabeçalho/rodapé, ``printerSettings``, texto alternativo
(``descr``/``title`` das formas, ``alt``/``o:title`` do VML, ``altText`` dos controles) nem links das formas do modelo
(``hlinkClick``/``hlinkHover``/``hlinkMouseOver`` e a relação, ``href`` do VML), ``o:title`` de ``v:imagedata`` nem
``display``/``tooltip`` dos links da aba.

LGPD: nome, matrícula e telefone nunca vão a log nem ao histórico (que guarda só data, NF, quantidade, estado e horário).
Mensagens e log nunca repetem conteúdo do modelo: só códigos fixos. Plano: ``docs/planos/coleta-pecas-e-anexos-outlook.md``.
"""

from __future__ import annotations

import html
import io
import json
import logging
import posixpath
import re
import unicodedata
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Literal, Optional, Tuple
from xml.parsers import expat
from xml.sax.saxutils import escape

from pydantic import BaseModel, ConfigDict, Field

from core.integrity import FileBusyError, atomic_write_json, lock_paths, quarantine_corrupt_file
from core.xlsx_safety import XlsxPackageError, validate_xlsx_archive
from domains.sebrae_observacoes import agora_iso

logger = logging.getLogger(__name__)

ABA = "APOIO_013"
MAX_MODELO_BYTES = 10 * 1024 * 1024
MAX_HISTORICO = 500
MAX_OBSERVACAO = 250
MAX_PADRAO = 200  # limite de cada campo padrão; o que vem do modelo ou do arquivo é cortado nele (senão o GET daria 500)
ESTADOS = ("NOVAS", "USADAS")

CAMPOS_PADRAO: Tuple[str, ...] = (
    "nome", "matricula", "depto", "centro_custo", "telefone", "cliente", "cnpj", "horario", "endereco", "numero", "uf",
    "cep", "bairro", "complemento", "cidade", "contato1", "contato1_depto", "contato1_tel", "contato2", "contato2_depto",
    "contato2_tel",
)
# Caixas de texto do solicitante pela âncora (coluna, linha a partir de 0), nunca pela ordem no desenho.
CAIXAS: Dict[Tuple[int, int], str] = {
    (0, 6): "nome", (3, 6): "matricula", (0, 7): "depto", (0, 8): "data", (3, 7): "centro_custo", (3, 8): "telefone",
}
# Célula -> (campo, rótulo esperado antes de ":"); rótulo None = a célula guarda só o valor.
CELULAS: Dict[str, Tuple[str, Optional[str]]] = {
    "A11": ("cliente", "Cliente"), "C11": ("cnpj", "CNPJ"), "E11": ("horario", "Horário"),
    "A13": ("endereco", "Endereço"), "C13": ("numero", "Nº"), "D13": ("uf", "UF"), "E13": ("cep", "CEP"),
    "A15": ("bairro", "Bairro"), "C15": ("complemento", "Complemento"), "E15": ("cidade", "Cidade"),
    "A17": ("contato1", "Contato 1"), "D17": ("contato1_depto", None), "E17": ("contato1_tel", "Tel"),
    "A18": ("contato2", "Contato 2"), "D18": ("contato2_depto", None), "E18": ("contato2_tel", "Tel"),
    "D20": ("nf", None), "A22": ("quantidade", "Quantidade"), "C22": ("peso", "Peso"),
    "A23": ("observacao", "Observação"),
}
# Rótulos que só conferem o lugar das caixas, da NF e dos botões (não são reescritos).
ROTULOS_FIXOS: Dict[str, str] = {
    "A7": "Nome", "C7": "Matricula", "A8": "Depto", "C8": "Centro de Custo", "A9": "Data", "C9": "Telefone",
    "C17": "Depto", "C18": "Depto", "A20": "Estado das peças", "C20": "Notas Fiscais",
}

MSG_MODELO_AUSENTE = (
    "O modelo da planilha não foi encontrado. Copie o arquivo para data/planilhas_entrada/_modelos/coleta_pecas.xlsx."
)
MSG_MODELO_DIFERENTE = (
    "O modelo da planilha não é o esperado. Confira o arquivo em data/planilhas_entrada/_modelos/coleta_pecas.xlsx."
)
MSG_MODELO_ILEGIVEL = (
    "O modelo da coleta de peças (data/planilhas_entrada/_modelos/coleta_pecas.xlsx) não pôde ser lido. "
    "Feche-o se estiver aberto em outro programa e tente de novo."
)
MSG_OCUPADO = "O arquivo da coleta de peças está ocupado no momento. Tente novamente em instantes."
MSG_GRAVACAO = "Não foi possível salvar os dados padrão."

_TIPO = "http://schemas.openxmlformats.org/"
_ILEGAL_XML = re.compile("[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]")
_ATRIBUTO = re.compile(r"""([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')""")
_CELULA = re.compile(r"<c\b(?P<attrs>[^>]*?)(?:/>|>(?P<inner>.*?)</c>)", re.S)
_ANCORA = re.compile(r"<xdr:twoCellAnchor\b.*?</xdr:twoCellAnchor>", re.S)
_DATA = re.compile(r"[0-9]{2}/[0-9]{2}/[0-9]{4}")
_RESTO_TAG = r"""(?:[^>"']|"[^"]*"|'[^']*')*"""  # resto de uma tag; aceita ">" dentro de valor entre aspas


class ErroColeta(Exception):
    """Erro com status HTTP e código fixo; o router o devolve como ``{detail, codigo}``."""

    def __init__(self, status: int, mensagem: str, *, codigo: str) -> None:
        super().__init__(mensagem)
        self.status = status
        self.codigo = codigo


class _ModeloDiferente(Exception):
    """Modelo fora do formato; ``codigo`` diz só a etapa (nunca conteúdo do modelo)."""


class _CamposPadrao(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nome: str = Field(default="", max_length=MAX_PADRAO)
    matricula: str = Field(default="", max_length=MAX_PADRAO)
    depto: str = Field(default="", max_length=MAX_PADRAO)
    centro_custo: str = Field(default="", max_length=MAX_PADRAO)
    telefone: str = Field(default="", max_length=MAX_PADRAO)
    cliente: str = Field(default="", max_length=MAX_PADRAO)
    cnpj: str = Field(default="", max_length=MAX_PADRAO)
    horario: str = Field(default="", max_length=MAX_PADRAO)
    endereco: str = Field(default="", max_length=MAX_PADRAO)
    numero: str = Field(default="", max_length=MAX_PADRAO)
    uf: str = Field(default="", max_length=MAX_PADRAO)
    cep: str = Field(default="", max_length=MAX_PADRAO)
    bairro: str = Field(default="", max_length=MAX_PADRAO)
    complemento: str = Field(default="", max_length=MAX_PADRAO)
    cidade: str = Field(default="", max_length=MAX_PADRAO)
    contato1: str = Field(default="", max_length=MAX_PADRAO)
    contato1_depto: str = Field(default="", max_length=MAX_PADRAO)
    contato1_tel: str = Field(default="", max_length=MAX_PADRAO)
    contato2: str = Field(default="", max_length=MAX_PADRAO)
    contato2_depto: str = Field(default="", max_length=MAX_PADRAO)
    contato2_tel: str = Field(default="", max_length=MAX_PADRAO)


class ColetaPadroes(_CamposPadrao):
    # Estado das peças que a tela abre selecionado; arquivo sem o campo (ou com valor fora de ESTADOS) vale NOVAS.
    estado: Literal["NOVAS", "USADAS"] = "NOVAS"


class ColetaPadroesEntrada(_CamposPadrao):
    """Corpo do PUT de padrões: sem ``estado`` mantém o já salvo no arquivo."""

    estado: Optional[Literal["NOVAS", "USADAS"]] = None


class ColetaPayload(ColetaPadroes):
    """Padrões + dados da coleta. Data em dd/mm/aaaa; Data, NF, Quantidade e Peso obrigatórios."""

    data: str = Field(default="", max_length=10)
    nf: str = Field(default="", max_length=60)
    quantidade: str = Field(default="", max_length=60)
    peso: str = Field(default="", max_length=60)
    observacao: str = Field(default="", max_length=MAX_OBSERVACAO)


# ---------------------------------------------------------------- texto


def limpar(valor: str, *, linhas: bool = False) -> str:
    """Sem caractere ilegal em XML 1.0 (controle, surrogate isolado, U+FFFE/U+FFFF); uma linha salvo ``linhas``."""
    texto = _ILEGAL_XML.sub("", valor)
    if linhas:
        partes = texto.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        return "\n".join(" ".join(parte.split()) for parte in partes).strip()
    return " ".join(texto.split())


def _seguro(valor: str) -> str:
    """Apóstrofo inicial em texto que começa com =, +, - ou @; só nas células que recebem apenas o valor (D17, D18, D20)."""
    return "'" + valor if valor.lstrip().startswith(("=", "+", "-", "@")) else valor


def _chave(texto: str) -> str:
    sem_acento = unicodedata.normalize("NFKD", texto)
    return " ".join("".join(c for c in sem_acento if not unicodedata.combining(c)).casefold().split())


def _attrs(trecho: str) -> Dict[str, str]:
    return {nome: html.unescape(dupla if dupla is not None else simples) for nome, dupla, simples in _ATRIBUTO.findall(trecho)}


def _sem_atributos(texto: str, tag: str, nomes: str) -> str:
    """Tira os atributos ``nomes`` (regex) de cada tag ``tag`` (regex do nome); o resto da tag fica igual."""
    atributo = re.compile(rf"""\s(?:{nomes})\s*=\s*(?:"[^"]*"|'[^']*')""")
    return re.sub(rf"<{tag}\b{_RESTO_TAG}>", lambda achado: atributo.sub("", achado.group(0)), texto)


def _attr_id(attrs: Dict[str, str]) -> Optional[str]:
    """``r:id`` com qualquer prefixo."""
    return next((valor for nome, valor in attrs.items() if nome.endswith(":id")), None)


# ---------------------------------------------------------------- pacote


def _rels_de(parte: str) -> str:
    pasta, nome = posixpath.split(parte)
    return posixpath.join(pasta, "_rels", nome + ".rels")


@dataclass
class _Rel:
    trecho: str
    id: str
    tipo: str
    alvo: Optional[str]  # caminho no zip; None quando externo


def _ler_rels(partes: Dict[str, bytes], parte: str) -> List[_Rel]:
    nome = "_rels/.rels" if parte == "" else _rels_de(parte)
    if nome not in partes:
        return []
    texto = partes[nome].decode("utf-8")
    base = posixpath.dirname(parte)
    rels = []
    for trecho in re.findall(r"<Relationship\b[^>]*?/>", texto):
        attrs = _attrs(trecho)
        alvo: Optional[str] = attrs.get("Target", "")
        if attrs.get("TargetMode") == "External":
            alvo = None
        elif alvo is not None:
            alvo = alvo.lstrip("/") if alvo.startswith("/") else posixpath.normpath(posixpath.join(base, alvo))
        rels.append(_Rel(trecho, attrs.get("Id", ""), attrs.get("Type", ""), alvo))
    return rels


def _reescrever_rels(partes: Dict[str, bytes], parte: str, manter: List[_Rel]) -> bytes:
    nome = "_rels/.rels" if parte == "" else _rels_de(parte)
    texto = partes[nome].decode("utf-8")
    abertura = re.search(r"<Relationships\b[^>]*>", texto)
    if abertura is None:
        raise _ModeloDiferente("rels")
    return (texto[: abertura.end()] + "".join(rel.trecho for rel in manter) + "</Relationships>").encode("utf-8")


def _texto_celula(attrs: Dict[str, str], inner: str, sst: List[str]) -> str:
    tipo = attrs.get("t", "")
    if tipo == "s":
        valor = re.search(r"<v>\s*([0-9]+)\s*</v>", inner or "")
        if valor is None or int(valor.group(1)) >= len(sst):
            raise _ModeloDiferente("sst")
        return _texto_si(sst[int(valor.group(1))])
    if tipo == "inlineStr":
        return _texto_si(inner or "")
    valor = re.search(r"<v>(.*?)</v>", inner or "", re.S)
    return html.unescape(valor.group(1)) if valor else ""


def _texto_si(si: str) -> str:
    sem_fonetica = re.sub(r"<rPh\b.*?</rPh>", "", si, flags=re.S)
    return html.unescape("".join(re.findall(r"<t\b[^>]*>(.*?)</t>", sem_fonetica, re.S)))


def _prefixo(texto: str) -> Optional[str]:
    achado = re.match(r"\s*[^:]*:\s*", texto)
    return achado.group(0) if achado else None


@dataclass
class _Modelo:
    partes: Dict[str, bytes]
    infos: List[zipfile.ZipInfo]
    aba: str  # caminho da APOIO_013 no zip
    indice_aba: int
    rid_aba: str
    desenho: str
    vml: str
    sst_parte: Optional[str]
    sst: List[str]
    prefixos: Dict[str, str] = field(default_factory=dict)  # célula com rótulo -> prefixo do modelo
    radios: Dict[str, Tuple[str, str]] = field(default_factory=dict)  # NOVAS/USADAS -> (shapeId, ctrlProp)


def _analisar(dados: bytes) -> _Modelo:
    """Confere o modelo sem gerar nada; ``_ModeloDiferente`` quando algo não bate."""
    if len(dados) > MAX_MODELO_BYTES:
        raise _ModeloDiferente("tamanho")
    try:
        with zipfile.ZipFile(io.BytesIO(dados)) as pacote:
            validate_xlsx_archive(pacote)
            infos = pacote.infolist()
            partes = {info.filename: pacote.read(info) for info in infos}
    except (XlsxPackageError, zipfile.BadZipFile, ValueError, OSError):
        raise _ModeloDiferente("pacote") from None
    if any("vbaproject" in nome.lower() for nome in partes):
        raise _ModeloDiferente("macro")
    try:
        return _analisar_partes(partes, infos)
    except (UnicodeDecodeError, KeyError, ValueError, AttributeError, IndexError):
        raise _ModeloDiferente("estrutura") from None


def _analisar_partes(partes: Dict[str, bytes], infos: List[zipfile.ZipInfo]) -> _Modelo:
    raiz = [rel for rel in _ler_rels(partes, "") if rel.tipo.endswith("/officeDocument")]
    if len(raiz) != 1 or raiz[0].alvo not in partes:
        raise _ModeloDiferente("workbook")
    livro = raiz[0].alvo
    texto_livro = partes[livro].decode("utf-8")
    abas = re.findall(r"<sheet\b[^>]*?/>", texto_livro)
    indices = [i for i, trecho in enumerate(abas) if _chave(_attrs(trecho).get("name", "")) == _chave(ABA)]
    if len(indices) != 1:
        raise _ModeloDiferente("aba")
    attrs_aba = _attrs(abas[indices[0]])
    if attrs_aba.get("state", "visible") != "visible":
        raise _ModeloDiferente("aba_oculta")
    # As ligações do livro que ficam são só aba, estilos, tema e textos, que o workbook.xml não cita por r:id: qualquer
    # r:id fora de <sheets> (externalReference, pivotCache, slicer...) ficaria sem ligação e o Excel pediria reparo.
    if re.search(r"\s[\w.-]+:id\s*=", re.sub(r"<sheets>.*?</sheets>", "", texto_livro, flags=re.S)):
        raise _ModeloDiferente("ligacoes_livro")
    rid = _attr_id(attrs_aba) or ""
    rels_livro = {rel.id: rel for rel in _ler_rels(partes, livro)}
    aba = rels_livro.get(rid)
    if aba is None or not aba.tipo.endswith("/worksheet") or aba.alvo not in partes:
        raise _ModeloDiferente("aba")

    rels_aba = _ler_rels(partes, aba.alvo)
    permitidos = ("/drawing", "/vmlDrawing", "/ctrlProp", "/printerSettings")
    if any(rel.alvo is None or not rel.tipo.endswith(permitidos) or rel.alvo not in partes for rel in rels_aba):
        raise _ModeloDiferente("ligacoes_aba")  # comentário, tabela ou link externo: não é o modelo esperado
    desenhos = [rel.alvo for rel in rels_aba if rel.tipo.endswith("/drawing")]
    vmls = [rel.alvo for rel in rels_aba if rel.tipo.endswith("/vmlDrawing")]
    if len(desenhos) != 1 or len(vmls) != 1:
        raise _ModeloDiferente("desenho")

    sst_rels = [rel.alvo for rel in rels_livro.values() if rel.tipo.endswith("/sharedStrings")]
    sst_parte = sst_rels[0] if sst_rels and sst_rels[0] in partes else None
    sst = re.findall(r"<si>.*?</si>|<si/>", partes[sst_parte].decode("utf-8"), re.S) if sst_parte else []

    modelo = _Modelo(partes, infos, aba.alvo, indices[0], rid, str(desenhos[0]), str(vmls[0]), sst_parte, sst)
    texto_aba = partes[aba.alvo].decode("utf-8")
    celulas = {}
    for achado in _CELULA.finditer(texto_aba):
        attrs = _attrs(achado.group("attrs"))
        celulas[attrs.get("r", "")] = (attrs, achado.group("inner") or "")
    for ref, (campo, rotulo) in CELULAS.items():
        if ref not in celulas:
            raise _ModeloDiferente("celula")
        if rotulo is not None:
            prefixo = _prefixo(_texto_celula(*celulas[ref], sst))
            if prefixo is None or _chave(prefixo.split(":")[0]) != _chave(rotulo):
                raise _ModeloDiferente("rotulo")
            modelo.prefixos[ref] = prefixo
    for ref, rotulo in ROTULOS_FIXOS.items():
        prefixo = _prefixo(_texto_celula(*celulas[ref], sst)) if ref in celulas else None
        if prefixo is None or _chave(prefixo.split(":")[0]) != _chave(rotulo):
            raise _ModeloDiferente("rotulo")

    posicoes = [pos for pos, _ in _caixas(partes[modelo.desenho].decode("utf-8"))]
    if len(posicoes) != len(CAIXAS) or set(posicoes) != set(CAIXAS):
        raise _ModeloDiferente("caixas")
    modelo.radios = _radios(partes, texto_aba, rels_aba, modelo.vml)
    return modelo


def _caixas(desenho: str) -> List[Tuple[Tuple[int, int], re.Match[str]]]:
    """Caixas de texto (``txBox="1"``) com a âncora (coluna, linha) de início."""
    achados = []
    for ancora in _ANCORA.finditer(desenho):
        trecho = ancora.group(0)
        if not re.search(r"<xdr:cNvSpPr\b[^>]*\btxBox=\"1\"", trecho):
            continue
        inicio = re.search(r"<xdr:from>\s*<xdr:col>\s*([0-9]+)\s*</xdr:col>.*?<xdr:row>\s*([0-9]+)\s*</xdr:row>", trecho, re.S)
        if inicio is None:
            raise _ModeloDiferente("caixas")
        achados.append(((int(inicio.group(1)), int(inicio.group(2))), ancora))
    return achados


def _formas_vml(vml: str) -> Dict[str, re.Match[str]]:
    """Número da forma (``o:spid`` ou, sem ele, ``id`` no formato ``_x0000_sN``) -> forma do VML."""
    formas: Dict[str, re.Match[str]] = {}
    for achado in re.finditer(r"<v:shape\b([^>]*)>.*?</v:shape>", vml, re.S):
        attrs = _attrs(achado.group(1))
        for nome in ("o:spid", "id"):
            numero = re.fullmatch(r"_x0000_s([0-9]+)", attrs.get(nome, ""))
            if numero:
                formas.setdefault(numero.group(1), achado)
    return formas


def _radios(partes: Dict[str, bytes], texto_aba: str, rels_aba: List[_Rel], vml_parte: str) -> Dict[str, Tuple[str, str]]:
    """NOVAS/USADAS -> (shapeId, ctrlProp), ligados pelo ``<control shapeId r:id>`` da aba, nunca pela ordem."""
    por_id = {rel.id: rel.alvo for rel in rels_aba}
    formas = _formas_vml(partes[vml_parte].decode("utf-8"))
    radios: Dict[str, Tuple[str, str]] = {}
    for trecho in re.findall(r"<control\b[^>]*>", texto_aba):
        attrs = _attrs(trecho)
        ctrl = por_id.get(_attr_id(attrs) or "")
        forma = formas.get(attrs.get("shapeId", ""))
        if ctrl is None or forma is None or 'objectType="Radio"' not in partes[ctrl].decode("utf-8"):
            continue
        caixa = re.search(r"<v:textbox\b.*?</v:textbox>", forma.group(0), re.S)
        rotulo = _chave(html.unescape(re.sub(r"<[^>]+>", " ", caixa.group(0)))).upper() if caixa else ""
        if rotulo in ESTADOS and rotulo not in radios:
            radios[rotulo] = (attrs["shapeId"], ctrl)
        else:
            raise _ModeloDiferente("botoes")
    if set(radios) != set(ESTADOS):
        raise _ModeloDiferente("botoes")
    return radios


def ler_modelo(caminho: Path) -> _Modelo:
    """Lê e confere o modelo; ``ErroColeta`` 503 (ausente) ou 409 (diferente), sem conteúdo na mensagem nem no log."""
    try:
        dados = caminho.read_bytes()
    except FileNotFoundError:
        raise ErroColeta(503, MSG_MODELO_AUSENTE, codigo="modelo_ausente") from None
    except OSError:
        raise ErroColeta(503, MSG_MODELO_ILEGIVEL, codigo="modelo_ilegivel") from None
    try:
        return _analisar(dados)
    except _ModeloDiferente as erro:
        logger.warning("Coleta de peças: modelo diferente do esperado (etapa=%s)", erro)
        raise ErroColeta(409, MSG_MODELO_DIFERENTE, codigo="modelo_diferente") from None


# ---------------------------------------------------------------- leitura dos padrões do modelo


def padroes_do_modelo(modelo: _Modelo) -> Dict[str, str]:
    """Os 21 campos padrão como estão no modelo; nunca data, NF, quantidade, peso nem observação."""
    padroes = dict.fromkeys(CAMPOS_PADRAO, "")
    for posicao, ancora in _caixas(modelo.partes[modelo.desenho].decode("utf-8")):
        campo = CAIXAS[posicao]
        if campo in padroes:
            textos = re.findall(r"<a:t(?:\s[^>]*)?>(.*?)</a:t>", ancora.group(0), re.S)
            padroes[campo] = limpar(html.unescape("".join(textos)))[:MAX_PADRAO]
    texto_aba = modelo.partes[modelo.aba].decode("utf-8")
    for achado in _CELULA.finditer(texto_aba):
        attrs = _attrs(achado.group("attrs"))
        ref = attrs.get("r", "")
        campo = CELULAS.get(ref, ("", None))[0]
        if campo not in padroes:
            continue
        texto = _texto_celula(attrs, achado.group("inner") or "", modelo.sst)
        prefixo = modelo.prefixos.get(ref, "")
        padroes[campo] = limpar(texto[len(prefixo):] if prefixo else texto)[:MAX_PADRAO]
    return padroes


# ---------------------------------------------------------------- geração


def validar_payload(payload: ColetaPayload) -> Tuple[str, str]:
    """(NF só com letras, números e hífen; data dd-mm-aaaa) para o nome do arquivo; 422 em campo obrigatório."""
    faltando = [
        rotulo for campo, rotulo in (("data", "Data"), ("nf", "Nota fiscal"), ("quantidade", "Quantidade"), ("peso", "Peso"))
        if not limpar(getattr(payload, campo))
    ]
    if faltando:
        raise ErroColeta(422, f"Falta preencher: {', '.join(faltando)}.", codigo="campo_obrigatorio")
    data = limpar(payload.data)
    try:
        if not _DATA.fullmatch(data):
            raise ValueError
        dia = datetime.strptime(data, "%d/%m/%Y")
    except ValueError:
        raise ErroColeta(422, "A data precisa estar no formato dd/mm/aaaa e existir no calendário.", codigo="data_invalida") from None
    ascii_nf = unicodedata.normalize("NFKD", limpar(payload.nf)).encode("ascii", "ignore").decode("ascii")
    nf = re.sub(r"[^A-Za-z0-9-]", "", ascii_nf)[:40]
    if not re.search(r"[A-Za-z0-9]", nf):
        raise ErroColeta(422, "A nota fiscal precisa conter letras ou números.", codigo="nf_invalida")
    return nf, dia.strftime("%d-%m-%Y")


def gerar_planilha(caminho_modelo: Path, payload: ColetaPayload) -> Tuple[str, bytes]:
    """(nome do arquivo, bytes do xlsx). Reescreve todos os campos variáveis: campo vazio sai só com o rótulo."""
    nf, data_arquivo = validar_payload(payload)
    modelo = ler_modelo(caminho_modelo)
    valores = {
        campo: limpar(getattr(payload, campo), linhas=campo == "observacao")
        for campo in (*CAMPOS_PADRAO, "data", "nf", "quantidade", "peso", "observacao")
    }
    try:
        dados = _montar(modelo, valores, payload.estado)
    except (_ModeloDiferente, UnicodeDecodeError, KeyError, ValueError, AttributeError, IndexError, StopIteration) as erro:
        logger.warning("Coleta de peças: modelo diferente do esperado (etapa=%s)",
                       erro if isinstance(erro, _ModeloDiferente) else type(erro).__name__)
        raise ErroColeta(409, MSG_MODELO_DIFERENTE, codigo="modelo_diferente") from None
    return f"Solicitacao_Coleta_NF{nf}_{data_arquivo}.xlsx", dados


def _celula_texto(attrs: Dict[str, str], texto: str) -> str:
    estilo = f' s="{attrs["s"]}"' if "s" in attrs else ""
    if not texto:
        return f'<c r="{attrs["r"]}"{estilo}/>'
    return f'<c r="{attrs["r"]}"{estilo} t="inlineStr"><is><t xml:space="preserve">{escape(texto)}</t></is></c>'


def _montar_aba(modelo: _Modelo, valores: Dict[str, str]) -> Tuple[str, Optional[str]]:
    """(aba reescrita, tabela de textos só com o que a aba ainda usa) — nada das abas removidas nem do caso real."""
    texto = modelo.partes[modelo.aba].decode("utf-8")
    usados: Dict[int, int] = {}
    contagem = 0

    def trocar(achado: re.Match[str]) -> str:
        nonlocal contagem
        attrs = _attrs(achado.group("attrs"))
        ref = attrs.get("r", "")
        if ref in CELULAS:
            valor = valores[CELULAS[ref][0]]
            if CELULAS[ref][1] is None:  # célula com rótulo começa pelo rótulo e não vira fórmula
                valor = _seguro(valor)
            prefixo = modelo.prefixos.get(ref)
            if prefixo is not None:
                valor = prefixo + (" " if valor and not prefixo.endswith(" ") else "") + valor
            return _celula_texto(attrs, valor)
        if attrs.get("t") != "s":
            return achado.group(0)
        contagem += 1
        antigo = int(re.search(r"<v>\s*([0-9]+)\s*</v>", achado.group("inner") or "").group(1))  # type: ignore[union-attr]
        novo = usados.setdefault(antigo, len(usados))
        return re.sub(r"<v>\s*[0-9]+\s*</v>", f"<v>{novo}</v>", achado.group(0), count=1)

    texto = _CELULA.sub(trocar, texto)
    # LGPD: cabeçalho/rodapé e texto alternativo dos controles podem ter nome de pessoa; printerSettings sai do pacote,
    # então o r:id dele também.
    texto = re.sub(r"<headerFooter\b[^>]*/>|<headerFooter\b.*?</headerFooter>", "", texto, flags=re.S)
    texto = _sem_atributos(texto, "pageSetup", r"[\w.-]+:id")
    texto = _sem_atributos(texto, r"(?:[\w.-]+:)?controlPr", "altText")
    texto = _sem_atributos(texto, "hyperlink", "display|tooltip")  # texto exibido/dica do link podem ter nome
    if modelo.sst_parte is None:
        return texto, None
    original = modelo.partes[modelo.sst_parte].decode("utf-8")
    abertura = re.search(r"<sst\b[^>]*>", original)
    if abertura is None:
        raise _ModeloDiferente("sst")
    cabeca = original[: abertura.start()]
    tag = re.sub(r'\s(?:count|uniqueCount)="[^"]*"', "", abertura.group(0)[:-1]).rstrip("/")
    itens = [modelo.sst[antigo] for antigo, _ in sorted(usados.items(), key=lambda par: par[1])]
    sst = f'{cabeca}{tag} count="{contagem}" uniqueCount="{len(itens)}">{"".join(itens)}</sst>'
    return texto, sst


def _montar_desenho(modelo: _Modelo, valores: Dict[str, str]) -> str:
    texto = modelo.partes[modelo.desenho].decode("utf-8")
    trocas = []
    for posicao, ancora in _caixas(texto):
        trecho = ancora.group(0)
        corpo = re.search(r"(<xdr:txBody>)(.*?)(</xdr:txBody>)", trecho, re.S)
        if corpo is None:
            raise _ModeloDiferente("caixas")
        interno = corpo.group(2)
        primeiro_p = re.search(r"<a:p[\s>/]", interno)
        antes = interno[: primeiro_p.start()] if primeiro_p else interno
        paragrafo = interno[primeiro_p.start():] if primeiro_p else ""
        primeiro = re.match(r"<a:p/>|<a:p\b[^>]*>.*?</a:p>", paragrafo, re.S)
        bloco = primeiro.group(0) if primeiro else ""
        ppr = re.search(r"<a:pPr\b[^>]*?/>|<a:pPr\b.*?</a:pPr>", bloco, re.S)
        rpr = re.search(r"<a:rPr\b[^>]*?/>|<a:rPr\b.*?</a:rPr>", interno, re.S)
        fim = re.search(r"<a:endParaRPr\b[^>]*?/>|<a:endParaRPr\b.*?</a:endParaRPr>", bloco, re.S)
        valor = valores[CAIXAS[posicao]]
        execucao = f"<a:r>{rpr.group(0) if rpr else ''}<a:t>{escape(valor)}</a:t></a:r>" if valor else ""
        novo_p = f"<a:p>{ppr.group(0) if ppr else ''}{execucao}{fim.group(0) if fim else ''}</a:p>"
        novo = trecho[: corpo.start()] + corpo.group(1) + antes + novo_p + corpo.group(3) + trecho[corpo.end():]
        trocas.append((ancora.start(), ancora.end(), novo))
    for inicio, fim_trecho, novo in sorted(trocas, reverse=True):
        texto = texto[:inicio] + novo + texto[fim_trecho:]
    # LGPD: texto alternativo (descr/title) e links (hlinkClick/hlinkHover/hlinkMouseOver, ex.: mailto) das formas
    # podem trazer dado pessoal; a forma fica. A relação do link sai em _montar.
    texto = re.sub(rf"<((?:[\w.-]+:)?hlink(?:Click|Hover|MouseOver))\b{_RESTO_TAG}?(?:/>|>.*?</\1>)", "", texto, flags=re.S)
    return _sem_atributos(texto, r"(?:[\w.-]+:)?cNvPr", "descr|title")


def _montar_radios(modelo: _Modelo, estado: str) -> Dict[str, str]:
    """ctrlProp e VML com exatamente um botão marcado: o do ``estado``."""
    saida: Dict[str, str] = {}
    vml = modelo.partes[modelo.vml].decode("utf-8")
    for rotulo, (forma_id, ctrl) in modelo.radios.items():
        marcado = rotulo == estado
        props = re.sub(r'\schecked="[^"]*"', "", modelo.partes[ctrl].decode("utf-8"))
        if marcado:
            props = props.replace('objectType="Radio"', 'objectType="Radio" checked="Checked"', 1)
        saida[ctrl] = props
        forma = _formas_vml(vml)[forma_id]
        trecho = re.sub(r"\s*<x:Checked>[^<]*</x:Checked>", "", forma.group(0))
        if marcado:
            alvo = re.search(r"<x:NoThreeD\b|<x:FirstButton\b|</x:ClientData>", trecho)
            if alvo is None:
                raise _ModeloDiferente("botoes")
            trecho = trecho[: alvo.start()] + "<x:Checked>1</x:Checked>\n   " + trecho[alvo.start():]
        vml = vml[: forma.start()] + trecho + vml[forma.end():]
    # LGPD: texto alternativo e link (href) das formas e título das imagens; NOVAS/USADAS ficam.
    vml = _sem_atributos(vml, "v:shape", "alt|o:title|href")
    saida[modelo.vml] = _sem_atributos(vml, "v:imagedata", "o:title")
    return saida


def _montar_livro(modelo: _Modelo, livro: str) -> str:
    texto = modelo.partes[livro].decode("utf-8")
    abas = re.search(r"<sheets>.*?</sheets>", texto, re.S)
    if abas is None:
        raise _ModeloDiferente("workbook")
    manter = re.findall(r"<sheet\b[^>]*?/>", abas.group(0))[modelo.indice_aba]
    texto = texto[: abas.start()] + f"<sheets>{manter}</sheets>" + texto[abas.end():]

    def nome_definido(achado: re.Match[str]) -> str:
        local = _attrs(achado.group(1)).get("localSheetId")
        if local != str(modelo.indice_aba):
            return ""
        return achado.group(0).replace(f'localSheetId="{local}"', 'localSheetId="0"', 1)

    texto = re.sub(r"<definedName\b([^>]*?)(?:/>|>.*?</definedName>)", nome_definido, texto, flags=re.S)
    texto = re.sub(r"<definedNames>\s*</definedNames>|<definedNames/>", "", texto)
    texto = re.sub(r'\s(?:activeTab|firstSheet)="[^"]*"', "", texto)
    # Caminho da pasta de quem salvou o modelo (C:\Users\<pessoa>\...) e nome de quem reservou o arquivo.
    texto = re.sub(
        r"<mc:AlternateContent\b[^>]*>(?:(?!</mc:AlternateContent>).)*?absPath(?:(?!</mc:AlternateContent>).)*</mc:AlternateContent>",
        "", texto, flags=re.S,
    )
    return re.sub(r'(<fileSharing\b[^>]*?)\suserName="[^"]*"', r"\1", texto)


_CORE = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
    'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    '<dcterms:created xsi:type="dcterms:W3CDTF">{agora}</dcterms:created>'
    '<dcterms:modified xsi:type="dcterms:W3CDTF">{agora}</dcterms:modified></cp:coreProperties>'
)
_APP = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" '
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Microsoft Excel'
    "</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop><LinksUpToDate>false</LinksUpToDate>"
    "<SharedDoc>false</SharedDoc><HyperlinksChanged>false</HyperlinksChanged><AppVersion>16.0300</AppVersion></Properties>"
)


def _montar(modelo: _Modelo, valores: Dict[str, str], estado: str) -> bytes:
    partes = modelo.partes
    novas: Dict[str, bytes] = {}

    # Raiz: sem docProps/custom.xml (metadados do SharePoint) nem a miniatura (imagem da 1ª aba do modelo); core e app
    # reescritos do zero.
    raiz = [
        rel for rel in _ler_rels(partes, "")
        if rel.alvo is not None and not rel.tipo.endswith(("/custom-properties", "/thumbnail"))
    ]
    novas["_rels/.rels"] = _reescrever_rels(partes, "", raiz)
    livro = str(next(rel.alvo for rel in raiz if rel.tipo.endswith("/officeDocument")))
    agora = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for rel in raiz:
        if rel.tipo.endswith("/core-properties"):
            novas[str(rel.alvo)] = _CORE.format(agora=agora).encode("utf-8")
        elif rel.tipo.endswith("/extended-properties"):
            novas[str(rel.alvo)] = _APP.encode("utf-8")

    # Livro: só a APOIO_013, estilos, tema e textos (sem customXml, calcChain, pessoas nem outras abas).
    rels_livro = [
        rel for rel in _ler_rels(partes, livro)
        if rel.alvo is not None and (
            rel.id == modelo.rid_aba or rel.tipo.endswith(("/styles", "/theme", "/sharedStrings"))
        )
    ]
    novas[_rels_de(livro)] = _reescrever_rels(partes, livro, rels_livro)
    novas[livro] = _montar_livro(modelo, livro).encode("utf-8")

    aba, sst = _montar_aba(modelo, valores)
    novas[modelo.aba] = aba.encode("utf-8")
    # printerSettings (pode ter nome da impressora ou de quem imprimiu) não vai para o arquivo gerado.
    rels_aba = [rel for rel in _ler_rels(partes, modelo.aba) if not rel.tipo.endswith("/printerSettings")]
    novas[_rels_de(modelo.aba)] = _reescrever_rels(partes, modelo.aba, rels_aba)
    filtradas = {livro: rels_livro, modelo.aba: rels_aba}
    if _rels_de(modelo.desenho) in partes:  # links das formas (removidos em _montar_desenho) levam junto a relação
        filtradas[modelo.desenho] = [r for r in _ler_rels(partes, modelo.desenho) if not r.tipo.endswith("/hyperlink")]
        novas[_rels_de(modelo.desenho)] = _reescrever_rels(partes, modelo.desenho, filtradas[modelo.desenho])
    if sst is not None and modelo.sst_parte is not None:
        novas[modelo.sst_parte] = sst.encode("utf-8")
    novas[modelo.desenho] = _montar_desenho(modelo, valores).encode("utf-8")
    novas.update({nome: texto.encode("utf-8") for nome, texto in _montar_radios(modelo, estado).items()})

    # Só entra o que se alcança pelas ligações já filtradas (mais as ligações dessas partes).
    mantidas = {"[Content_Types].xml", "_rels/.rels"}
    pendentes = [str(rel.alvo) for rel in raiz]
    while pendentes:
        parte = pendentes.pop()
        if parte in mantidas or parte not in partes:
            continue
        mantidas.add(parte)
        if _rels_de(parte) in partes:
            mantidas.add(_rels_de(parte))
            ligadas = filtradas[parte] if parte in filtradas else _ler_rels(partes, parte)
            pendentes += [str(rel.alvo) for rel in ligadas if rel.alvo is not None]

    tipos = partes["[Content_Types].xml"].decode("utf-8")
    minusculas = {nome.lower() for nome in mantidas}  # PartName não diferencia maiúsculas (OPC)
    tipos = re.sub(
        r"<Override\b[^>]*?/>",
        lambda achado: achado.group(0) if _attrs(achado.group(0)).get("PartName", "").lstrip("/").lower() in minusculas else "",
        tipos,
    )
    tipos = re.sub(r"<Default\b[^>]*?printerSettings[^>]*?/>", "", tipos)
    novas["[Content_Types].xml"] = tipos.encode("utf-8")

    for nome, conteudo in novas.items():
        if nome in mantidas and nome.endswith((".xml", ".rels", ".vml")):
            _conferir_xml(conteudo)

    saida = io.BytesIO()
    with zipfile.ZipFile(saida, "w", zipfile.ZIP_DEFLATED) as destino:
        for info in sorted(modelo.infos, key=lambda item: item.filename != "[Content_Types].xml"):
            if info.filename not in mantidas:
                continue
            if info.filename in novas:
                nova = zipfile.ZipInfo(info.filename, date_time=info.date_time)
                nova.compress_type = zipfile.ZIP_DEFLATED
                destino.writestr(nova, novas[info.filename])
            else:
                destino.writestr(info, partes[info.filename])  # cópia byte a byte
    return saida.getvalue()


def _conferir_xml(conteudo: bytes) -> None:
    parser = expat.ParserCreate()
    try:
        parser.Parse(conteudo, True)
    except expat.ExpatError:
        raise _ModeloDiferente("xml_gerado") from None


# ---------------------------------------------------------------- padrões e histórico (data/state)


def _ler_json(arquivo: Path) -> Any:
    """None quando não existe; ``ValueError`` quando ilegível."""
    try:
        return json.loads(arquivo.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as erro:
        raise ValueError(type(erro).__name__) from None


def _padroes_validos(valor: Any) -> Dict[str, str]:
    if not isinstance(valor, dict):
        raise ValueError("formato")
    padroes = {
        campo: limpar(valor[campo])[:MAX_PADRAO] if isinstance(valor.get(campo), str) else "" for campo in CAMPOS_PADRAO
    }
    padroes["estado"] = valor["estado"] if valor.get("estado") in ESTADOS else "NOVAS"
    return padroes


def ler_padroes(arquivo: Path, caminho_modelo: Path) -> Dict[str, Any]:
    """Arquivo salvo; sem ele, os valores do modelo; sem modelo, campos vazios. GET nunca grava."""
    vazios = dict.fromkeys(CAMPOS_PADRAO, "")
    try:
        modelo_padroes, situacao_modelo = padroes_do_modelo(ler_modelo(caminho_modelo)), "ok"
    except ErroColeta as erro:
        situacao_modelo = {"modelo_ausente": "ausente", "modelo_ilegivel": "ilegivel"}.get(erro.codigo, "invalido")
        modelo_padroes = dict(vazios)
    modelo_padroes["estado"] = "NOVAS"  # o modelo não guarda padrão de estado
    arquivo_invalido = False
    try:
        salvo = _ler_json(arquivo)
        padroes = _padroes_validos(salvo) if salvo is not None else None
    except ValueError:
        padroes, arquivo_invalido = None, True
        logger.warning("Coleta de peças: arquivo de dados padrão ilegível")
    if padroes is not None:
        origem = "arquivo"
    else:
        padroes, origem = dict(modelo_padroes), "modelo" if situacao_modelo == "ok" else "vazio"
    return {
        "padroes": padroes,
        "origem": origem,
        "padroes_modelo": modelo_padroes,
        "modelo": situacao_modelo,
        "arquivo_invalido": arquivo_invalido,
    }


def _gravar(arquivo: Path, valor: Any, formato_ok: Callable[[Any], bool]) -> None:
    """Gravação atômica; arquivo ilegível ou fora do formato ganha cópia ``.corrompido-*`` antes de ser sobrescrito."""
    try:
        atual = _ler_json(arquivo)
        corrompido = atual is not None and not formato_ok(atual)
    except ValueError:
        corrompido = True
    if corrompido:
        quarantine_corrupt_file(arquivo)  # OSError aqui impede sobrescrever sem a cópia
    atomic_write_json(arquivo, valor)


def _historico_ok(valor: Any) -> bool:
    return isinstance(valor, dict) and isinstance(valor.get("itens"), list)


def salvar_padroes(arquivo: Path, caminho_modelo: Path, padroes: ColetaPadroes | ColetaPadroesEntrada) -> Dict[str, Any]:
    valores = {campo: limpar(getattr(padroes, campo)) for campo in CAMPOS_PADRAO}
    try:
        with lock_paths([arquivo]):
            estado = padroes.estado
            if estado is None:  # PUT sem o campo: preserva o estado já salvo (arquivo ausente/ilegível/inválido: NOVAS)
                try:
                    atual = _ler_json(arquivo)
                except ValueError:
                    atual = None
                guardado = atual.get("estado") if isinstance(atual, dict) else None
                estado = guardado if guardado in ESTADOS else "NOVAS"
            valores["estado"] = estado
            _gravar(arquivo, valores, lambda atual: isinstance(atual, dict))
    except FileBusyError:
        raise ErroColeta(409, MSG_OCUPADO, codigo="ocupado") from None
    except Exception as erro:
        logger.warning("Coleta de peças: falha ao gravar dados padrão (%s)", type(erro).__name__)
        raise ErroColeta(500, MSG_GRAVACAO, codigo="gravacao") from None
    return ler_padroes(arquivo, caminho_modelo)


def registrar_historico(arquivo: Path, payload: ColetaPayload) -> bool:
    """Acrescenta {data, nf, quantidade, estado, gerado_em} (sem nome nem telefone); False se não gravou."""
    item = {
        "data": limpar(payload.data), "nf": limpar(payload.nf), "quantidade": limpar(payload.quantidade),
        "estado": payload.estado, "gerado_em": agora_iso(),
    }
    try:
        with lock_paths([arquivo]):
            try:
                atual = _ler_json(arquivo)
            except ValueError:
                atual = None
            itens: List[Any] = atual["itens"] if _historico_ok(atual) else []
            _gravar(arquivo, {"itens": [item, *itens][:MAX_HISTORICO]}, _historico_ok)
        return True
    except Exception as erro:
        logger.warning("Coleta de peças: histórico não gravado (%s)", type(erro).__name__)
        return False
