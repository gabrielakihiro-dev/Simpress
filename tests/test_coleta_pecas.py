"""Coleta de peças (APOIO_013): motor no nível do pacote xlsx, padrões, histórico e rotas, só com modelo sintético."""

import io
import json
import logging
import re
import tempfile
import unittest
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Tuple
from unittest.mock import patch
from xml.parsers import expat

import openpyxl
from fastapi import FastAPI
from fastapi.testclient import TestClient

from core import config
from domains import coleta_pecas, pacote_local, saude_local
from domains.coleta_pecas import CAMPOS_PADRAO, ColetaPayload, ErroColeta
from routers.coleta_pecas import create_coleta_pecas_router

S = "http://schemas.openxmlformats.org/"
R = S + "officeDocument/2006/relationships/"
SENTINELA = "SENTINELA"  # texto que não pode sobrar em nenhuma parte do arquivo gerado
MODELO_ = "MODELOVALOR"  # valores padrão do modelo sintético: todos são reescritos na geração

# Célula -> texto no modelo; None = célula vazia (só estilo).
CELULAS_MODELO: Dict[str, str | None] = {
    "A7": "  Nome: ", "C7": "Matricula:", "A8": "  Depto:", "C8": "Centro de Custo:", "A9": "  Data:", "C9": "Telefone:",
    "A11": f"  Cliente: {MODELO_}Cliente", "C11": f"CNPJ: {MODELO_}Cnpj", "E11": f"Horário:  {MODELO_}Hora",
    "A13": f"  Endereço: {MODELO_}Rua", "C13": "Nº: 10", "D13": "UF: XX", "E13": "CEP: 00000-000",
    "A15": f"  Bairro: {MODELO_}Bairro", "C15": "Complemento: ", "E15": f"Cidade: {MODELO_}Cidade",
    "A17": f"  Contato 1: {MODELO_}Pessoa1", "C17": "Depto:", "D17": f"{MODELO_}Depto1", "E17": "Tel: (00) 0000-0000",
    "A18": f"  Contato 2: {MODELO_}Pessoa2", "C18": "Depto:", "D18": None, "E18": "Tel:",
    "A20": "RICO", "C20": " Notas Fiscais: ", "D20": "NUMERO",
    "A22": "  Quantidade:  ", "C22": "Peso: ", "A23": f"  Observação: {MODELO_}Obs",
    "B30": "Tel:",  # mesmo texto que E18 (índice compartilhado da tabela): continua na aba
}
# (coluna, linha) -> (forma, textos dos trechos do 1º parágrafo); a 1ª caixa tem dois trechos e um parágrafo a mais.
CAIXAS_MODELO: Dict[Tuple[int, int], List[str]] = {
    (0, 6): [f"{MODELO_}Nome ", f"{SENTINELA}_TRECHO2"], (3, 6): [f"{MODELO_}Matricula"], (0, 7): [f"{MODELO_}Depto"],
    (0, 8): ["01/01/2000"], (3, 7): [f"{MODELO_}Centro"], (3, 8): ["+55 00 0000-0000"],
}


def _sst_xml(textos: List[str]) -> Tuple[str, Dict[str, int]]:
    indices: Dict[str, int] = {}
    itens: List[str] = []
    for texto in textos:
        if texto in indices:
            continue
        indices[texto] = len(itens)
        if texto == "RICO":  # rótulo com formatação e fonética, como no modelo do Excel
            itens.append(
                '<si><r><rPr><b/><sz val="10"/></rPr><t xml:space="preserve">  Estado das </t></r>'
                '<r><t xml:space="preserve">peças: </t></r><rPh sb="0" eb="1"><t>FONETICA</t></rPh></si>'
            )
        else:
            itens.append(f'<si><t xml:space="preserve">{texto}</t></si>')
    itens.append(f"<si><t>{SENTINELA}_SST_SOLTA</t></si>")  # entrada que nenhuma célula usa
    total = len(itens)
    return (
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="{S}spreadsheetml/2006/main" '
        f'count="{total + 5}" uniqueCount="{total}">{"".join(itens)}</sst>'
    ), indices


def _aba_apoio(indices: Dict[str, int]) -> str:
    linhas: Dict[int, List[str]] = {}
    for ref, texto in CELULAS_MODELO.items():
        linha = int(re.sub(r"[A-Z]", "", ref))
        if texto is None:
            celula = f'<c r="{ref}" s="1"/>'
        elif texto == "NUMERO":
            celula = f'<c r="{ref}" s="2"><v>4321</v></c>'
        else:
            celula = f'<c r="{ref}" s="1" t="s"><v>{indices[texto]}</v></c>'
        linhas.setdefault(linha, []).append(celula)
    dados = "".join(f'<row r="{n}">{"".join(c)}</row>' for n, c in sorted(linhas.items()))
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        f'<worksheet xmlns="{S}spreadsheetml/2006/main" xmlns:r="{S}officeDocument/2006/relationships" '
        'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14ac" '
        'xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac">'
        '<dimension ref="A1:E30"/><sheetViews><sheetView workbookViewId="0"/></sheetViews>'
        f'<sheetFormatPr defaultRowHeight="15"/><sheetData>{dados}</sheetData>'
        '<sheetProtection sheet="1" objects="1" scenarios="1"/>'
        '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'
        '<pageSetup paperSize="9" orientation="portrait" r:id="rId1"/>'
        f'<headerFooter><oddHeader>&amp;L{SENTINELA}_CABECALHO</oddHeader><oddFooter>{SENTINELA}_RODAPE</oddFooter>'
        '</headerFooter>'
        '<drawing r:id="rId2"/><legacyDrawing r:id="rId3"/>'
        '<mc:AlternateContent><mc:Choice Requires="x14"><controls>'
        '<control shapeId="2167" r:id="rId4" name="Option Button 1">'
        f'<controlPr defaultSize="0" autoPict="0" altText="a &gt; {SENTINELA}_ALT_CONTROLE"/></control>'
        '<control shapeId="2168" r:id="rId5" name="Option Button 2"/>'
        "</controls></mc:Choice></mc:AlternateContent></worksheet>"
    )


def _aba_simples(texto_sst: int | None, inline: str) -> str:
    celulas = f'<c r="A1" t="s"><v>{texto_sst}</v></c>' if texto_sst is not None else ""
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        f'<worksheet xmlns="{S}spreadsheetml/2006/main" xmlns:r="{S}officeDocument/2006/relationships">'
        f'<sheetData><row r="1">{celulas}<c r="B1" t="inlineStr"><is><t>{inline}</t></is></c></row></sheetData>'
        "</worksheet>"
    )


def _desenho() -> str:
    ancoras = []
    for numero, ((col, linha), trechos) in enumerate(CAIXAS_MODELO.items(), start=1):
        runs = "".join(f'<a:r><a:rPr lang="pt-BR" sz="1000"/><a:t>{t}</a:t></a:r>' for t in trechos)
        extra = '<a:p><a:endParaRPr lang="pt-BR" sz="1000"/></a:p>' if numero == 1 else ""
        # Texto alternativo da forma (pode ter nome de pessoa no modelo real): não pode sair no arquivo gerado.
        alt = f' descr="a > b {SENTINELA}_DESCR" title=\'{SENTINELA}_TITULO\'' if numero == 1 else ""
        # Link da forma (mailto com nome de pessoa): elemento e relação não podem sair.
        link = f'><a:hlinkHover r:id="rId2" tooltip="{SENTINELA}_DICA"></a:hlinkHover></xdr:cNvPr>' if numero == 2 else "/>"
        ancoras.append(
            f'<xdr:twoCellAnchor><xdr:from><xdr:col>{col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>{linha}</xdr:row>'
            f'<xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>{col + 1}</xdr:col><xdr:colOff>0</xdr:colOff>'
            f'<xdr:row>{linha + 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:sp macro="" textlink="">'
            f'<xdr:nvSpPr><xdr:cNvPr id="{numero + 1}" name="CaixaDeTexto {numero}"{alt}{link}<xdr:cNvSpPr txBox="1"/></xdr:nvSpPr>'
            '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/>'
            '</a:prstGeom></xdr:spPr><xdr:txBody><a:bodyPr vertOverflow="clip" wrap="square" rtlCol="0" anchor="t"/>'
            f'<a:lstStyle/><a:p><a:pPr algn="l"/>{runs}<a:endParaRPr lang="pt-BR" sz="1000"/></a:p>{extra}'
            "</xdr:txBody></xdr:sp><xdr:clientData/></xdr:twoCellAnchor>"
        )
    # Forma oculta do botão (o Excel mantém uma cópia no desenho, sem estado) e uma imagem.
    ancoras.append(
        '<xdr:twoCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>19</xdr:row><xdr:rowOff>0'
        '</xdr:rowOff></xdr:from><xdr:to><xdr:col>2</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>20</xdr:row><xdr:rowOff>0'
        '</xdr:rowOff></xdr:to><xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="20" name="Option Button 1" '
        'hidden="1"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr/><xdr:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>NOVAS'
        "</a:t></a:r></a:p></xdr:txBody></xdr:sp><xdr:clientData/></xdr:twoCellAnchor>"
        '<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0'
        '</xdr:rowOff></xdr:from><xdr:ext cx="10" cy="10"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="30" name="Imagem 1"><a:hlinkClick r:id="rId2"/></xdr:cNvPr>'
        '<xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch>'
        '</xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/>'
        "</xdr:oneCellAnchor>"
    )
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" '
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
        f'xmlns:r="{S}officeDocument/2006/relationships">{"".join(ancoras)}</xdr:wsDr>'
    )


def _vml() -> str:
    def forma(numero: int, rotulo: str, marcado: bool, primeiro: bool) -> str:
        return (
            f'<v:shape id="_x0000_s{numero}" type="#_x0000_t201" style="position:absolute" o:insetmode="auto"'
            f' alt="{SENTINELA}_ALT_VML {rotulo}" o:title=\'{SENTINELA}_TITULO_VML\'>'
            f'<v:textbox o:singleclick="f"><div style="text-align:left"><font face="Arial" size="160">{rotulo}</font>'
            '</div></v:textbox><x:ClientData ObjectType="Radio"><x:MoveWithCells/><x:Anchor>1, 0, 19, 0, 2, 0, 20, 0'
            f"</x:Anchor><x:AutoFill>False</x:AutoFill>{'<x:Checked>1</x:Checked>' if marcado else ''}<x:NoThreeD/>"
            f"{'<x:FirstButton/>' if primeiro else ''}</x:ClientData></v:shape>"
        )

    return (
        '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" '
        'xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="2"/>'
        '</o:shapelayout><v:shapetype id="_x0000_t201" coordsize="21600,21600" o:spt="201" path="m,l,21600r21600,l21600,'
        'xe"><v:path shadowok="f" o:extrusionok="f" strokeok="f" fillok="f" o:connecttype="rect"/></v:shapetype>'
        + forma(2167, "NOVAS", True, True) + forma(2168, "USADAS", False, False) + "</xml>"
    )


def _ctrl(marcado: bool, primeiro: bool) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<formControlPr xmlns="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" objectType="Radio"'
        f'{" checked=\"Checked\"" if marcado else ""}{" firstButton=\"1\"" if primeiro else ""} lockText="1"/>'
    )


def _rels(itens: List[Tuple[str, str, str]]) -> str:
    corpo = "".join(f'<Relationship Id="{i}" Type="{t}" Target="{alvo}"/>' for i, t, alvo in itens)
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{corpo}</Relationships>'
    )


def modelo_sintetico(tres_abas: bool = True) -> bytes:
    """Modelo no formato da APOIO_013; com três abas, ela é a do meio (testa o índice dos nomes definidos)."""
    textos = [t for t in CELULAS_MODELO.values() if t not in (None, "NUMERO")]
    if tres_abas:
        textos.append(f"{SENTINELA}_ABA_OUTRA")
    sst, indices = _sst_xml(textos)
    apoio_idx = 1 if tres_abas else 0
    abas = (
        [("Planilha1", "sheet2.xml"), ("APOIO_013", "sheet1.xml"), ("Controle de Revisão", "sheet3.xml")]
        if tres_abas else [("APOIO_013", "sheet1.xml")]
    )
    sheets = "".join(f'<sheet name="{n}" sheetId="{i + 1}" r:id="rIdS{i}"/>' for i, (n, _) in enumerate(abas))
    nomes = f'<definedName name="_xlnm.Print_Area" localSheetId="{apoio_idx}">APOIO_013!$A$1:$E$37</definedName>'
    nomes += f'<definedName name="OLE_LINK5" localSheetId="{apoio_idx}" hidden="1">#REF!</definedName>'
    if tres_abas:
        nomes += f'<definedName name="{SENTINELA}_NOME" localSheetId="2">#REF!</definedName>'
        nomes += f'<definedName name="{SENTINELA}_GLOBAL">Planilha1!$A$1</definedName>'
    livro = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        f'<workbook xmlns="{S}spreadsheetml/2006/main" xmlns:r="{S}officeDocument/2006/relationships" '
        'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x15" '
        'xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main">'
        '<fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="27425"/>'
        f'<fileSharing userName="{SENTINELA}_RESERVA" readOnlyRecommended="1"/><workbookPr defaultThemeVersion="166925"/>'
        '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">'
        '<mc:Choice Requires="x15"><x15ac:absPath xmlns:x15ac="http://schemas.microsoft.com/office/spreadsheetml/2010/'
        f'11/ac" url="C:\\Users\\{SENTINELA}_PASTA\\Downloads\\"/></mc:Choice></mc:AlternateContent>'
        f'<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="100" windowHeight="100" activeTab="2"/></bookViews>'
        f"<sheets>{sheets}</sheets><definedNames>{nomes}</definedNames><calcPr calcId=\"191029\"/></workbook>"
    )
    livro_rels = [(f"rIdS{i}", R + "worksheet", f"worksheets/{arq}") for i, (_, arq) in enumerate(abas)]
    livro_rels += [("rIdT", R + "theme", "theme/theme1.xml"), ("rIdE", R + "styles", "styles.xml"),
                   ("rIdC", R + "sharedStrings", "sharedStrings.xml"), ("rIdX", R + "customXml", "../customXml/item1.xml")]
    partes: Dict[str, bytes | str] = {
        "_rels/.rels": _rels([
            ("rId1", R + "officeDocument", "xl/workbook.xml"),
            ("rId2", S + "package/2006/relationships/metadata/core-properties", "docProps/core.xml"),
            ("rId3", R + "extended-properties", "docProps/app.xml"),
            ("rId4", R + "custom-properties", "docProps/custom.xml"),
            ("rId5", S + "package/2006/relationships/metadata/thumbnail", "docProps/thumbnail.jpeg"),
        ]),
        "docProps/thumbnail.jpeg": f"JPEG{SENTINELA}_MINIATURA".encode("utf-8"),
        "xl/workbook.xml": livro,
        "xl/_rels/workbook.xml.rels": _rels(livro_rels),
        "xl/worksheets/sheet1.xml": _aba_apoio(indices),
        "xl/worksheets/_rels/sheet1.xml.rels": _rels([
            ("rId1", R + "printerSettings", "../printerSettings/printerSettings1.bin"),
            ("rId2", R + "drawing", "../drawings/drawing1.xml"),
            ("rId3", R + "vmlDrawing", "../drawings/vmlDrawing1.vml"),
            ("rId4", R + "ctrlProp", "../ctrlProps/ctrlProp1.xml"),
            ("rId5", R + "ctrlProp", "../ctrlProps/ctrlProp2.xml"),
        ]),
        "xl/printerSettings/printerSettings1.bin": f"\x00{SENTINELA}_IMPRESSORA\x00".encode("utf-16-le"),
        "xl/drawings/drawing1.xml": _desenho(),
        "xl/drawings/_rels/drawing1.xml.rels": _rels([
            ("rId1", R + "image", "../media/image1.png"), ("rId2", R + "hyperlink", f"mailto:{SENTINELA}_EMAIL@exemplo.invalid"),
        ]).replace('Target="mailto:', 'TargetMode="External" Target="mailto:'),
        "xl/media/image1.png": b"\x89PNG\r\n\x1a\nsintetico",
        "xl/drawings/vmlDrawing1.vml": _vml(),
        "xl/ctrlProps/ctrlProp1.xml": _ctrl(True, True),
        "xl/ctrlProps/ctrlProp2.xml": _ctrl(False, False),
        "xl/sharedStrings.xml": sst,
        "xl/styles.xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            f'<styleSheet xmlns="{S}spreadsheetml/2006/main"><fonts count="1"><font><sz val="10"/><name val="Arial"/>'
            '</font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill '
            'patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/>'
            '</border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>'
            '</cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
            '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="1" fontId="0" fillId="0" '
            'borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/>'
            "</cellStyles></styleSheet>"
        ),
        "xl/theme/theme1.xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Tema"/>'
        ),
        "customXml/item1.xml": f"<root>{SENTINELA}_CUSTOMXML</root>",
        "customXml/itemProps1.xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<ds:datastoreItem ds:itemID="{0}" '
            'xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"/>'
        ),
        "customXml/_rels/item1.xml.rels": _rels([("rId1", R + "customXmlProps", "itemProps1.xml")]),
        "docProps/core.xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="'
            f'{S}package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">'
            f"<dc:creator>{SENTINELA}_AUTOR</dc:creator><cp:lastModifiedBy>{SENTINELA}_EDITOR</cp:lastModifiedBy>"
            "</cp:coreProperties>"
        ),
        "docProps/app.xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="'
            f'{S}officeDocument/2006/extended-properties"><Company>{SENTINELA}_EMPRESA</Company></Properties>'
        ),
        "docProps/custom.xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="'
            f'{S}officeDocument/2006/custom-properties"><x>{SENTINELA}_CUSTOM</x></Properties>'
        ),
    }
    if tres_abas:
        partes["xl/worksheets/sheet2.xml"] = _aba_simples(indices[f"{SENTINELA}_ABA_OUTRA"], f"{SENTINELA}_ABA2")
        partes["xl/worksheets/sheet3.xml"] = _aba_simples(None, f"{SENTINELA}_ABA3")
        partes["xl/worksheets/_rels/sheet3.xml.rels"] = _rels(
            [("rId1", R + "printerSettings", "../printerSettings/printerSettings2.bin")]
        )
        partes["xl/printerSettings/printerSettings2.bin"] = f"{SENTINELA}_BIN2".encode("utf-16-le")
    overrides = "".join(
        f'<Override PartName="/{nome}" ContentType="{tipo}"/>' for nome, tipo in (
            ("xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"),
            *[(f"xl/worksheets/{arq}", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml")
              for _, arq in abas],
            ("xl/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml"),
            ("xl/styles.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"),
            ("xl/sharedStrings.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"),
            ("xl/drawings/drawing1.xml", "application/vnd.openxmlformats-officedocument.drawing+xml"),
            ("xl/ctrlProps/ctrlProp1.xml", "application/vnd.ms-excel.controlproperties+xml"),
            ("xl/ctrlProps/ctrlProp2.xml", "application/vnd.ms-excel.controlproperties+xml"),
            ("customXml/itemProps1.xml", "application/vnd.openxmlformats-officedocument.customXmlProperties+xml"),
            ("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml"),
            ("docProps/app.xml", "application/vnd.openxmlformats-officedocument.extended-properties+xml"),
            ("docProps/custom.xml", "application/vnd.openxmlformats-officedocument.custom-properties+xml"),
        )
    )
    partes["[Content_Types].xml"] = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.printerSettings"/>'
        '<Default Extension="png" ContentType="image/png"/>'
        '<Default Extension="jpeg" ContentType="image/jpeg"/>'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>'
        f"{overrides}</Types>"
    )
    saida = io.BytesIO()
    with zipfile.ZipFile(saida, "w", zipfile.ZIP_DEFLATED) as pacote:
        pacote.writestr("[Content_Types].xml", partes.pop("[Content_Types].xml"))
        for nome, conteudo in partes.items():
            pacote.writestr(nome, conteudo)
    return saida.getvalue()


def trocar_no_modelo(modelo: Path, parte: str, antes: str, depois: str) -> None:
    """Reescreve o modelo com ``antes`` trocado por ``depois`` em ``parte`` (que precisa conter ``antes``)."""
    partes = partes_de(modelo.read_bytes())
    texto = partes[parte].decode("utf-8")
    assert antes in texto, (parte, antes)
    partes[parte] = texto.replace(antes, depois).encode("utf-8")
    saida = io.BytesIO()
    with zipfile.ZipFile(saida, "w") as pacote:
        for nome, conteudo in partes.items():
            pacote.writestr(nome, conteudo)
    modelo.write_bytes(saida.getvalue())


def payload(**extra: str) -> ColetaPayload:
    base: Dict[str, Any] = {campo: f"Valor {campo}" for campo in CAMPOS_PADRAO}
    base.update(data="05/12/2026", estado="USADAS", nf="NF 77-A/1", quantidade="3", peso="2 kg", observacao="Caixa azul")
    base.update(extra)
    return ColetaPayload(**base)


def partes_de(dados: bytes) -> Dict[str, bytes]:
    with zipfile.ZipFile(io.BytesIO(dados)) as pacote:
        return {nome: pacote.read(nome) for nome in pacote.namelist()}


def texto_das_caixas(desenho: str) -> Dict[Tuple[int, int], str]:
    caixas = {}
    for ancora in re.findall(r"<xdr:twoCellAnchor\b.*?</xdr:twoCellAnchor>", desenho, re.S):
        if 'txBox="1"' not in ancora:
            continue
        inicio = re.search(r"<xdr:from><xdr:col>(\d+)</xdr:col>.*?<xdr:row>(\d+)</xdr:row>", ancora, re.S)
        assert inicio is not None
        caixas[(int(inicio.group(1)), int(inicio.group(2)))] = "".join(re.findall(r"<a:t>(.*?)</a:t>", ancora, re.S))
    return caixas


def estado_radios(partes: Dict[str, bytes]) -> Dict[str, Tuple[bool, bool]]:
    """Rótulo -> (marcado no ctrlProp, marcado no VML)."""
    vml = partes["xl/drawings/vmlDrawing1.vml"].decode("utf-8")
    resultado = {}
    for numero, rotulo, ctrl in (("2167", "NOVAS", "ctrlProp1.xml"), ("2168", "USADAS", "ctrlProp2.xml")):
        forma = re.search(rf'<v:shape id="_x0000_s{numero}".*?</v:shape>', vml, re.S)
        assert forma is not None and rotulo in forma.group(0)
        resultado[rotulo] = (
            'checked="Checked"' in partes[f"xl/ctrlProps/{ctrl}"].decode("utf-8"),
            "<x:Checked>1</x:Checked>" in forma.group(0),
        )
    return resultado


class Base(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)
        self.modelo = self.dir / "coleta_pecas.xlsx"
        self.modelo.write_bytes(modelo_sintetico())
        self.padroes = self.dir / "coleta_pecas_padroes.json"
        self.historico = self.dir / "coleta_pecas_historico.json"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def gerar(self, **extra: str) -> Tuple[str, bytes]:
        return coleta_pecas.gerar_planilha(self.modelo, payload(**extra))


class MotorTest(Base):
    def test_seis_caixas_recebem_os_valores_sem_o_segundo_trecho(self) -> None:
        _, dados = self.gerar()
        caixas = texto_das_caixas(partes_de(dados)["xl/drawings/drawing1.xml"].decode("utf-8"))
        self.assertEqual(caixas, {
            (0, 6): "Valor nome", (3, 6): "Valor matricula", (0, 7): "Valor depto", (0, 8): "05/12/2026",
            (3, 7): "Valor centro_custo", (3, 8): "Valor telefone",
        })

    def test_campo_vazio_deixa_so_o_rotulo(self) -> None:
        _, dados = self.gerar(nome="", complemento="", contato2_tel="", observacao="")
        partes = partes_de(dados)
        self.assertEqual(texto_das_caixas(partes["xl/drawings/drawing1.xml"].decode("utf-8"))[(0, 6)], "")
        aba = openpyxl.load_workbook(io.BytesIO(dados))["APOIO_013"]
        self.assertEqual(aba["C15"].value, "Complemento: ")
        self.assertEqual(aba["E18"].value, "Tel:")
        self.assertEqual(aba["A23"].value, "  Observação: ")

    def test_radios_um_so_marcado_nos_dois_lugares(self) -> None:
        for estado, esperado in (("USADAS", {"NOVAS": (False, False), "USADAS": (True, True)}),
                                 ("NOVAS", {"NOVAS": (True, True), "USADAS": (False, False)})):
            with self.subTest(estado=estado):
                _, dados = self.gerar(estado=estado)
                partes = partes_de(dados)
                self.assertEqual(estado_radios(partes), esperado)
                self.assertIn('firstButton="1"', partes["xl/ctrlProps/ctrlProp1.xml"].decode("utf-8"))
                self.assertEqual(partes["xl/drawings/vmlDrawing1.vml"].decode("utf-8").count("<x:FirstButton/>"), 1)

    def test_celulas_lidas_pelo_openpyxl(self) -> None:
        _, dados = self.gerar(contato2_tel="(11) 2222-3333", contato2_depto="")
        livro = openpyxl.load_workbook(io.BytesIO(dados))
        self.assertEqual(livro.sheetnames, ["APOIO_013"])
        aba = livro["APOIO_013"]
        esperado = {
            "A7": "  Nome: ", "C8": "Centro de Custo:", "A11": "  Cliente: Valor cliente", "C11": "CNPJ: Valor cnpj",
            "E11": "Horário:  Valor horario", "C13": "Nº: Valor numero", "D17": "Valor contato1_depto", "D18": None,
            "E17": "Tel: Valor contato1_tel", "E18": "Tel: (11) 2222-3333", "A20": "  Estado das peças: ",
            "D20": "NF 77-A/1", "A22": "  Quantidade:  3", "C22": "Peso: 2 kg", "A23": "  Observação: Caixa azul",
            "B30": "Tel:", "C17": "Depto:", "C18": "Depto:",
        }
        self.assertEqual({ref: aba[ref].value for ref in esperado}, esperado)

    def test_uma_aba_sem_texto_das_removidas_nem_sentinelas(self) -> None:
        nome, dados = self.gerar()
        partes = partes_de(dados)
        for parte, conteudo in partes.items():
            for codificacao in ("utf-8", "utf-16-le"):
                self.assertNotIn(SENTINELA.encode(codificacao), conteudo, parte)
                self.assertNotIn(MODELO_.encode(codificacao), conteudo, parte)
        self.assertNotIn("xl/worksheets/sheet2.xml", partes)
        self.assertNotIn("xl/worksheets/sheet3.xml", partes)
        self.assertFalse([p for p in partes if p.startswith(("customXml/", "docProps/custom"))])
        livro = partes["xl/workbook.xml"].decode("utf-8")
        self.assertEqual(len(re.findall(r"<sheet\b", livro)), 1)
        self.assertIn('localSheetId="0">APOIO_013!$A$1:$E$37', livro)
        self.assertNotIn("activeTab", livro)
        self.assertNotIn("absPath", livro)
        tipos = partes["[Content_Types].xml"].decode("utf-8")
        for override in re.findall(r'PartName="/([^"]+)"', tipos):
            self.assertIn(override, partes)
        self.assertEqual(nome, "Solicitacao_Coleta_NFNF77-A1_05-12-2026.xlsx")
        self.assertIn("xl/media/image1.png", partes)
        self.assertNotIn("xl/printerSettings/printerSettings1.bin", partes)

    def test_sem_cabecalho_rodape_impressora_nem_texto_alternativo(self) -> None:
        modelo = partes_de(self.modelo.read_bytes())
        self.assertIn(b"<headerFooter>", modelo["xl/worksheets/sheet1.xml"])
        self.assertIn(b"descr=", modelo["xl/drawings/drawing1.xml"])
        _, dados = self.gerar()
        partes = partes_de(dados)
        aba = partes["xl/worksheets/sheet1.xml"].decode("utf-8")
        desenho = partes["xl/drawings/drawing1.xml"].decode("utf-8")
        self.assertNotIn("headerFooter", aba)
        self.assertIn('<pageSetup paperSize="9" orientation="portrait"/>', aba)  # só o r:id da impressora sai
        self.assertNotIn("descr=", desenho)
        self.assertNotIn("title=", desenho)
        # Layout igual: mesmas formas, com id e nome.
        self.assertEqual(re.findall(r'<xdr:cNvPr id="(\d+)" name="([^"]*)"', desenho),
                         re.findall(r'<xdr:cNvPr id="(\d+)" name="([^"]*)"', modelo["xl/drawings/drawing1.xml"].decode("utf-8")))
        self.assertFalse([p for p in partes if "printersettings" in p.lower()])
        rels_aba = partes["xl/worksheets/_rels/sheet1.xml.rels"].decode("utf-8")
        self.assertNotIn("printerSettings", rels_aba + partes["[Content_Types].xml"].decode("utf-8"))
        # Todo r:id da aba gerada tem ligação (senão o Excel pede reparo).
        ids = set(re.findall(r'Id="([^"]+)"', rels_aba))
        self.assertTrue(set(re.findall(r'\sr:id="([^"]+)"', aba)) <= ids)
        self.assertEqual(ids, {"rId2", "rId3", "rId4", "rId5"})

    def test_sem_texto_alternativo_dos_botoes_nem_links_das_formas(self) -> None:
        modelo = partes_de(self.modelo.read_bytes())
        self.assertIn(b"altText=", modelo["xl/worksheets/sheet1.xml"])
        self.assertIn(b"o:title=", modelo["xl/drawings/vmlDrawing1.vml"])
        self.assertIn(b"hlinkClick", modelo["xl/drawings/drawing1.xml"])
        _, dados = self.gerar(estado="NOVAS")
        partes = partes_de(dados)
        aba = partes["xl/worksheets/sheet1.xml"].decode("utf-8")
        vml = partes["xl/drawings/vmlDrawing1.vml"].decode("utf-8")
        desenho = partes["xl/drawings/drawing1.xml"].decode("utf-8")
        rels_desenho = partes["xl/drawings/_rels/drawing1.xml.rels"].decode("utf-8")
        self.assertNotIn("altText", aba)
        self.assertEqual(len(re.findall(r"<controlPr\b", aba)), 1)  # o controle fica, só sem o texto alternativo
        self.assertEqual(len(re.findall(r"<control\b", aba)), 2)
        self.assertNotIn(" alt=", vml)
        self.assertNotIn("o:title", vml)
        self.assertEqual(len(re.findall(r"<v:shape\b", vml)), 2)
        self.assertEqual(estado_radios(partes), {"NOVAS": (True, True), "USADAS": (False, False)})  # rótulos visíveis
        self.assertNotIn("hlink", desenho)
        self.assertNotIn("hyperlink", rels_desenho)
        self.assertNotIn("mailto", rels_desenho)
        self.assertIn('Id="rId1"', rels_desenho)  # a imagem continua ligada
        self.assertIn('<xdr:cNvPr id="30" name="Imagem 1"></xdr:cNvPr>', desenho)

    def test_link_do_texto_da_forma_sai_sem_deixar_r_id_orfao(self) -> None:
        # hlinkMouseOver no rPr/endParaRPr (copiados para o texto gerado), auto-fechado e com filhos.
        trocar_no_modelo(self.modelo, "xl/drawings/drawing1.xml", '<a:rPr lang="pt-BR" sz="1000"/>',
                         '<a:rPr lang="pt-BR" sz="1000"><a:hlinkMouseOver r:id="rId2"/></a:rPr>')
        trocar_no_modelo(self.modelo, "xl/drawings/drawing1.xml", '<a:endParaRPr lang="pt-BR" sz="1000"/>',
                         f'<a:endParaRPr lang="pt-BR" sz="1000"><a:hlinkMouseOver r:id="rId2" tooltip="{SENTINELA}_DICA">'
                         '<a:extLst/></a:hlinkMouseOver></a:endParaRPr>')
        _, dados = self.gerar()
        partes = partes_de(dados)
        desenho = partes["xl/drawings/drawing1.xml"].decode("utf-8")
        ids = set(re.findall(r'Id="([^"]+)"', partes["xl/drawings/_rels/drawing1.xml.rels"].decode("utf-8")))
        self.assertNotIn("hlinkMouseOver", desenho)
        self.assertTrue(set(re.findall(r'\sr:(?:id|embed|link|pict)="([^"]+)"', desenho)) <= ids)
        self.assertIn("<a:rPr", desenho)  # a formatação do texto fica

    def test_sem_link_do_vml_nem_texto_do_link_interno_da_aba(self) -> None:
        trocar_no_modelo(self.modelo, "xl/drawings/vmlDrawing1.vml", 'o:insetmode="auto"',
                         f'o:insetmode="auto" href="mailto:{SENTINELA}_HREF@exemplo.invalid"')
        trocar_no_modelo(self.modelo, "xl/drawings/vmlDrawing1.vml", '<v:textbox ',
                         f'<v:imagedata o:title="{SENTINELA}_IMAGEM"/><v:textbox ')
        trocar_no_modelo(self.modelo, "xl/worksheets/sheet1.xml", "<pageMargins ",
                         f'<hyperlinks><hyperlink ref="A1" location="\'APOIO_013\'!A2" display="{SENTINELA}_EXIBIDO" '
                         f'tooltip="{SENTINELA}_DICA_ABA"/></hyperlinks><pageMargins ')
        _, dados = self.gerar()
        partes = partes_de(dados)
        vml = partes["xl/drawings/vmlDrawing1.vml"].decode("utf-8")
        aba = partes["xl/worksheets/sheet1.xml"].decode("utf-8")
        self.assertNotIn(SENTINELA, vml + aba)
        self.assertEqual(len(re.findall(r"<v:imagedata\b", vml)), 2)  # a imagem fica, só sem o título
        self.assertIn('<hyperlink ref="A1" location="\'APOIO_013\'!A2"/>', aba)  # o link interno fica
        self.assertEqual(estado_radios(partes), {"NOVAS": (False, False), "USADAS": (True, True)})

    def test_part_name_do_content_types_sem_diferenciar_maiusculas(self) -> None:
        trocar_no_modelo(self.modelo, "[Content_Types].xml", 'PartName="/xl/styles.xml"', 'PartName="/XL/Styles.xml"')
        _, dados = self.gerar()
        self.assertIn('PartName="/XL/Styles.xml"', partes_de(dados)["[Content_Types].xml"].decode("utf-8"))

    def test_tabela_de_textos_renumerada_e_contagens_certas(self) -> None:
        _, dados = self.gerar()
        partes = partes_de(dados)
        sst = partes["xl/sharedStrings.xml"].decode("utf-8")
        itens = re.findall(r"<si>.*?</si>", sst, re.S)
        aba = partes["xl/worksheets/sheet1.xml"].decode("utf-8")
        usados = [int(v) for v in re.findall(r't="s"><v>(\d+)</v>', aba)]
        self.assertEqual(sorted(set(usados)), list(range(len(itens))))
        self.assertIn(f'count="{len(usados)}"', sst)
        self.assertIn(f'uniqueCount="{len(itens)}"', sst)

    def test_modelo_de_uma_aba_tambem_gera(self) -> None:
        self.modelo.write_bytes(modelo_sintetico(tres_abas=False))
        _, dados = self.gerar()
        livro = openpyxl.load_workbook(io.BytesIO(dados))
        self.assertEqual(livro.sheetnames, ["APOIO_013"])
        self.assertEqual(livro["APOIO_013"]["A11"].value, "  Cliente: Valor cliente")
        self.assertIn('localSheetId="0"', partes_de(dados)["xl/workbook.xml"].decode("utf-8"))

    def test_todas_as_partes_xml_sao_validas(self) -> None:
        _, dados = self.gerar(observacao="linha 1\nlinha 2 & <b> \"x\"", nome="Ana \x01\ufffe&<>")
        for parte, conteudo in partes_de(dados).items():
            if parte.endswith((".xml", ".rels", ".vml")):
                with self.subTest(parte=parte):
                    expat.ParserCreate().Parse(conteudo, True)

    def test_escape_e_apostrofo_so_nas_celulas_so_de_valor(self) -> None:
        _, dados = self.gerar(
            nf="=1+1", contato1_depto="=x", observacao="@soma(A1)", telefone="+55 11 90000-0000",
            contato1_tel="+55 41 3000-0000", nome="Ana & <Bia>\x07", cliente="-x",
        )
        aba = openpyxl.load_workbook(io.BytesIO(dados))["APOIO_013"]
        self.assertEqual(aba["D20"].value, "'=1+1")
        self.assertEqual(aba["D17"].value, "'=x")
        # Célula com rótulo começa pelo rótulo e não vira fórmula: sem apóstrofo.
        self.assertEqual(aba["E17"].value, "Tel: +55 41 3000-0000")
        self.assertEqual(aba["A23"].value, "  Observação: @soma(A1)")
        self.assertEqual(aba["A11"].value, "  Cliente: -x")
        caixas = texto_das_caixas(partes_de(dados)["xl/drawings/drawing1.xml"].decode("utf-8"))
        self.assertEqual(caixas[(3, 8)], "+55 11 90000-0000")
        self.assertEqual(caixas[(0, 6)], "Ana &amp; &lt;Bia&gt;")

    def test_nome_do_arquivo_so_com_letras_numeros_e_hifen(self) -> None:
        nome, _ = self.gerar(nf="Nº 12/34 ção-9", data="01/02/2027")
        self.assertEqual(nome, "Solicitacao_Coleta_NFNo1234cao-9_01-02-2027.xlsx")

    def test_obrigatorios_e_data_invalida_dao_422(self) -> None:
        casos = ({"data": ""}, {"nf": "  "}, {"quantidade": ""}, {"peso": ""}, {"data": "31/02/2026"},
                 {"data": "2026-12-01"}, {"nf": "///"})
        for extra in casos:
            with self.subTest(extra=extra), self.assertRaises(ErroColeta) as erro:
                self.gerar(**extra)
            self.assertEqual(erro.exception.status, 422)


class ModeloTest(Base):
    def test_modelo_ausente_503(self) -> None:
        self.modelo.unlink()
        with self.assertRaises(ErroColeta) as erro:
            self.gerar()
        self.assertEqual((erro.exception.status, erro.exception.codigo), (503, "modelo_ausente"))
        self.assertEqual(
            str(erro.exception),
            "O modelo da planilha não foi encontrado. Copie o arquivo para data/planilhas_entrada/_modelos/coleta_pecas.xlsx.",
        )

    def _trocar(self, parte: str, antes: str, depois: str) -> None:
        trocar_no_modelo(self.modelo, parte, antes, depois)

    def test_modelo_diferente_409_sem_vazar_conteudo(self) -> None:
        casos = (
            ("xl/workbook.xml", 'name="APOIO_013"', 'name="OUTRA"'),
            ("xl/sharedStrings.xml", "Bairro: ", f"{SENTINELA}_ROTULO: "),
            ("xl/drawings/drawing1.xml", 'name="CaixaDeTexto 6"/><xdr:cNvSpPr txBox="1"/>',
             'name="CaixaDeTexto 6"/><xdr:cNvSpPr/>'),
            ("xl/drawings/vmlDrawing1.vml", "USADAS", f"{SENTINELA}_BOTAO"),
            ("xl/ctrlProps/ctrlProp2.xml", 'objectType="Radio"', 'objectType="CheckBox"'),
            ("xl/workbook.xml", 'name="APOIO_013" sheetId="2"', 'name="APOIO_013" sheetId="2" state="hidden"'),
            ("xl/workbook.xml", 'name="APOIO_013" sheetId="2"', 'name="APOIO_013" sheetId="2" state="veryHidden"'),
            # r:id fora de <sheets> perde a ligação no arquivo gerado (o Excel pediria reparo).
            ("xl/workbook.xml", "<definedNames>",
             '<externalReferences><externalReference r:id="rIdZ"/></externalReferences><definedNames>'),
        )
        original = self.modelo.read_bytes()
        for parte, antes, depois in casos:
            with self.subTest(parte=parte):
                self.modelo.write_bytes(original)
                self._trocar(parte, antes, depois)
                with self.assertLogs("domains.coleta_pecas", logging.WARNING) as logs, \
                        self.assertRaises(ErroColeta) as erro:
                    self.gerar()
                self.assertEqual((erro.exception.status, erro.exception.codigo), (409, "modelo_diferente"))
                self.assertEqual(
                    str(erro.exception),
                    "O modelo da planilha não é o esperado. Confira o arquivo em data/planilhas_entrada/_modelos/coleta_pecas.xlsx.",
                )
                self.assertNotIn(SENTINELA, str(erro.exception) + "".join(logs.output))
                self.assertNotIn("Valor nome", "".join(logs.output))
                self.assertRegex("".join(logs.output), r"etapa=[a-z_]+\)$")

    def test_modelo_ilegivel_503_com_mensagem_propria(self) -> None:
        with patch.object(Path, "read_bytes", side_effect=PermissionError("bloqueado")), \
                self.assertRaises(ErroColeta) as erro:
            self.gerar()
        self.assertEqual((erro.exception.status, erro.exception.codigo), (503, "modelo_ilegivel"))
        self.assertEqual(
            str(erro.exception),
            "O modelo da coleta de peças (data/planilhas_entrada/_modelos/coleta_pecas.xlsx) não pôde ser lido. "
            "Feche-o se estiver aberto em outro programa e tente de novo.",
        )

    def test_vml_com_o_spid_e_id_de_outro_formato(self) -> None:
        for numero, nome in (("2167", "Option Button 1"), ("2168", "Option Button 2")):
            self._trocar("xl/drawings/vmlDrawing1.vml", f'<v:shape id="_x0000_s{numero}"',
                         f'<v:shape id="{nome}" o:spid="_x0000_s{numero}"')
        _, dados = self.gerar(estado="USADAS")
        vml = partes_de(dados)["xl/drawings/vmlDrawing1.vml"].decode("utf-8")
        usadas = re.search(r'o:spid="_x0000_s2168".*?</v:shape>', vml, re.S)
        novas = re.search(r'o:spid="_x0000_s2167".*?</v:shape>', vml, re.S)
        assert usadas is not None and novas is not None
        self.assertIn("<x:Checked>1</x:Checked>", usadas.group(0))
        self.assertNotIn("<x:Checked>", novas.group(0))

    def test_miniatura_do_modelo_nao_vai_para_o_arquivo(self) -> None:
        self.assertIn("docProps/thumbnail.jpeg", partes_de(self.modelo.read_bytes()))
        _, dados = self.gerar()
        partes = partes_de(dados)
        self.assertFalse([p for p in partes if "thumbnail" in p])
        self.assertNotIn("thumbnail", partes["_rels/.rels"].decode("utf-8"))
        self.assertNotIn("thumbnail", partes["[Content_Types].xml"].decode("utf-8"))

    def test_arquivo_que_nao_e_xlsx_409(self) -> None:
        self.modelo.write_bytes(b"isto nao e zip")
        with self.assertRaises(ErroColeta) as erro:
            self.gerar()
        self.assertEqual(erro.exception.status, 409)


class PadroesHistoricoTest(Base):
    def test_get_le_do_modelo_sem_gravar_e_sem_dados_da_coleta(self) -> None:
        resposta = coleta_pecas.ler_padroes(self.padroes, self.modelo)
        self.assertFalse(self.padroes.exists())
        self.assertEqual((resposta["origem"], resposta["modelo"], resposta["arquivo_invalido"]), ("modelo", "ok", False))
        self.assertEqual(set(resposta["padroes"]), set(CAMPOS_PADRAO) | {"estado"})
        self.assertEqual(resposta["padroes"]["estado"], "NOVAS")
        self.assertEqual(resposta["padroes"]["nome"], f"{MODELO_}Nome {SENTINELA}_TRECHO2")
        self.assertEqual(resposta["padroes"]["cliente"], f"{MODELO_}Cliente")
        self.assertEqual(resposta["padroes"]["contato1_depto"], f"{MODELO_}Depto1")
        self.assertEqual(resposta["padroes"]["contato2_tel"], "")
        self.assertEqual(resposta["padroes"]["telefone"], "+55 00 0000-0000")
        self.assertEqual(resposta["padroes_modelo"], resposta["padroes"])

    def test_get_sem_modelo_devolve_vazio_com_aviso(self) -> None:
        self.modelo.unlink()
        resposta = coleta_pecas.ler_padroes(self.padroes, self.modelo)
        self.assertEqual((resposta["origem"], resposta["modelo"]), ("vazio", "ausente"))
        self.assertEqual(set(resposta["padroes"].values()), {"", "NOVAS"})

    def test_put_grava_e_volta_e_arquivo_corrompido_vai_para_quarentena(self) -> None:
        self.padroes.write_text("{quebrado", encoding="utf-8")
        self.assertTrue(coleta_pecas.ler_padroes(self.padroes, self.modelo)["arquivo_invalido"])
        novos = coleta_pecas.ColetaPadroes(nome="Nome Novo", cidade="Cidade Nova")
        resposta = coleta_pecas.salvar_padroes(self.padroes, self.modelo, novos)
        self.assertEqual((resposta["origem"], resposta["padroes"]["nome"]), ("arquivo", "Nome Novo"))
        self.assertEqual(json.loads(self.padroes.read_text(encoding="utf-8"))["cidade"], "Cidade Nova")
        self.assertTrue([p for p in self.dir.iterdir() if "corromp" in p.name.lower() or "corrupt" in p.name.lower()])

    def test_falha_ao_salvar_padroes_500_com_texto_aprovado(self) -> None:
        with patch.object(coleta_pecas, "atomic_write_json", side_effect=OSError("disco")), \
                self.assertRaises(ErroColeta) as erro:
            coleta_pecas.salvar_padroes(self.padroes, self.modelo, coleta_pecas.ColetaPadroes(nome="Nome Novo"))
        self.assertEqual((erro.exception.status, erro.exception.codigo), (500, "gravacao"))
        self.assertEqual(str(erro.exception), "Não foi possível salvar os dados padrão.")
        self.assertFalse(self.padroes.exists())

    def test_caixa_com_atributos_no_texto_e_lida(self) -> None:
        trocar_no_modelo(self.modelo, "xl/drawings/drawing1.xml", f"<a:t>{MODELO_}Matricula</a:t>",
                         '<a:t xml:space="preserve">Matricula Sintetica</a:t>')
        self.assertEqual(coleta_pecas.ler_padroes(self.padroes, self.modelo)["padroes"]["matricula"], "Matricula Sintetica")

    def test_json_valido_fora_do_formato_vai_para_quarentena(self) -> None:
        for arquivo, gravar in (
            (self.padroes, lambda: coleta_pecas.salvar_padroes(self.padroes, self.modelo, coleta_pecas.ColetaPadroes())),
            (self.historico, lambda: coleta_pecas.registrar_historico(self.historico, payload())),
        ):
            with self.subTest(arquivo=arquivo.name):
                arquivo.write_text('["fora do formato"]', encoding="utf-8")
                gravar()
                copias = [p for p in self.dir.iterdir() if p.name.startswith(arquivo.stem) and p != arquivo]
                self.assertEqual(len(copias), 1)
                self.assertEqual(copias[0].read_text(encoding="utf-8"), '["fora do formato"]')

    def test_historico_sem_dado_pessoal(self) -> None:
        for numero in range(3):
            self.assertTrue(coleta_pecas.registrar_historico(self.historico, payload(nf=f"NF{numero}")))
        itens = json.loads(self.historico.read_text(encoding="utf-8"))["itens"]
        self.assertEqual([item["nf"] for item in itens], ["NF2", "NF1", "NF0"])
        for item in itens:
            self.assertEqual(set(item), {"data", "nf", "quantidade", "estado", "gerado_em"})
        self.assertNotIn("Valor", self.historico.read_text(encoding="utf-8"))

    def test_arquivos_no_pacote_local_e_no_painel_de_saude(self) -> None:
        relativos = {
            arquivo.relative_to(config.BASE_DIR).as_posix() for arquivo in
            (config.COLETA_PECAS_MODEL_FILE, config.COLETA_PECAS_PADROES_FILE, config.COLETA_PECAS_HISTORICO_FILE)
        }
        self.assertLessEqual(relativos, set(pacote_local.ALLOWLIST))
        self.assertIn("coleta_pecas_padroes.json", saude_local.NOMES_JSON)
        self.assertIn("coleta_pecas_historico.json", saude_local.NOMES_JSON)
        self.assertEqual(config.COLETA_PECAS_MODEL_FILE.relative_to(config.INPUT_DIR).as_posix(),
                         "_modelos/coleta_pecas.xlsx")


class RotasTest(Base):
    def setUp(self) -> None:
        super().setUp()
        app = FastAPI()
        app.include_router(create_coleta_pecas_router(self.modelo, self.padroes, self.historico))
        self.client = TestClient(app)

    def corpo(self, **extra: str) -> Dict[str, str]:
        return {**payload().model_dump(), **extra}

    def test_post_baixa_xlsx_e_grava_historico(self) -> None:
        resposta = self.client.post("/api/gerar-planilha/coleta", json=self.corpo())
        self.assertEqual(resposta.status_code, 200, resposta.text)
        self.assertEqual(resposta.headers["content-type"],
                         "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        disposicao = resposta.headers["content-disposition"]
        self.assertIn('filename="Solicitacao_Coleta_NFNF77-A1_05-12-2026.xlsx"', disposicao)
        self.assertIn("filename*=UTF-8''Solicitacao_Coleta_NFNF77-A1_05-12-2026.xlsx", disposicao)
        self.assertEqual(openpyxl.load_workbook(io.BytesIO(resposta.content)).sheetnames, ["APOIO_013"])
        self.assertEqual(json.loads(self.historico.read_text(encoding="utf-8"))["itens"][0]["estado"], "USADAS")

    def test_falha_no_historico_nao_impede_o_download(self) -> None:
        with patch.object(coleta_pecas, "atomic_write_json", side_effect=OSError("disco")):
            resposta = self.client.post("/api/gerar-planilha/coleta", json=self.corpo())
        self.assertEqual(resposta.status_code, 200)
        self.assertFalse(self.historico.exists())

    def test_post_erros(self) -> None:
        self.assertEqual(self.client.post("/api/gerar-planilha/coleta", json=self.corpo(peso="")).json()["codigo"],
                         "campo_obrigatorio")
        for extra in ({"estado": "OUTRO"}, {"observacao": "x" * 251}, {"extra": "x"}):
            with self.subTest(extra=extra):
                self.assertEqual(self.client.post("/api/gerar-planilha/coleta", json=self.corpo(**extra)).status_code, 422)
        self.modelo.unlink()
        resposta = self.client.post("/api/gerar-planilha/coleta", json=self.corpo())
        self.assertEqual((resposta.status_code, resposta.json()["codigo"]), (503, "modelo_ausente"))
        self.assertFalse(self.historico.exists())

    def test_get_corta_em_200_o_que_vem_do_modelo_e_do_arquivo(self) -> None:
        longo = "R" * 250
        trocar_no_modelo(self.modelo, "xl/sharedStrings.xml", f"Endereço: {MODELO_}Rua", f"Endereço: {longo}")
        resposta = self.client.get("/api/coleta-pecas/padroes")
        self.assertEqual(resposta.status_code, 200, resposta.text[:200])
        self.assertEqual(resposta.json()["padroes"]["endereco"], "R" * 200)
        self.padroes.write_text(json.dumps({"cidade": "C" * 250}), encoding="utf-8")
        resposta = self.client.get("/api/coleta-pecas/padroes")
        self.assertEqual(resposta.status_code, 200, resposta.text[:200])
        self.assertEqual(resposta.json()["padroes"]["cidade"], "C" * 200)
        self.assertEqual(resposta.json()["padroes_modelo"]["endereco"], "R" * 200)

    def test_get_modelo_ilegivel_diz_ilegivel_e_nao_ausente(self) -> None:
        original = Path.read_bytes
        modelo = self.modelo

        def ler(caminho: Path) -> bytes:
            if caminho == modelo:
                raise PermissionError("aberto em outro programa")
            return original(caminho)

        with patch.object(Path, "read_bytes", ler):
            resposta = self.client.get("/api/coleta-pecas/padroes")
        self.assertEqual(resposta.status_code, 200, resposta.text[:200])
        self.assertEqual((resposta.json()["modelo"], resposta.json()["origem"]), ("ilegivel", "vazio"))
        self.modelo.unlink()
        self.assertEqual(self.client.get("/api/coleta-pecas/padroes").json()["modelo"], "ausente")

    def test_get_e_put_padroes(self) -> None:
        self.assertEqual(self.client.get("/api/coleta-pecas/padroes").json()["origem"], "modelo")
        corpo = dict.fromkeys(CAMPOS_PADRAO, "") | {"nome": "Pessoa Sintética"}
        resposta = self.client.put("/api/coleta-pecas/padroes", json=corpo)
        self.assertEqual(resposta.status_code, 200, resposta.text)
        lido = self.client.get("/api/coleta-pecas/padroes").json()
        self.assertEqual((lido["origem"], lido["padroes"]["nome"]), ("arquivo", "Pessoa Sintética"))
        self.assertEqual(self.client.put("/api/coleta-pecas/padroes", json={"nf": "1"}).status_code, 422)

    def test_put_sem_estado_mantem_o_estado_ja_salvo(self) -> None:
        corpo = dict.fromkeys(CAMPOS_PADRAO, "")
        self.assertEqual(self.client.put("/api/coleta-pecas/padroes", json=corpo).json()["padroes"]["estado"], "NOVAS")
        self.client.put("/api/coleta-pecas/padroes", json=corpo | {"estado": "USADAS"})
        resposta = self.client.put("/api/coleta-pecas/padroes", json=corpo | {"cidade": "Outra"})
        self.assertEqual((resposta.status_code, resposta.json()["padroes"]["estado"]), (200, "USADAS"))
        self.assertEqual(resposta.json()["padroes"]["cidade"], "Outra")
        self.assertEqual(self.client.put("/api/coleta-pecas/padroes", json=corpo | {"estado": None}).json()["padroes"]["estado"], "USADAS")

    def test_padroes_guardam_o_estado_das_pecas(self) -> None:
        corpo = dict.fromkeys(CAMPOS_PADRAO, "") | {"estado": "USADAS"}
        resposta = self.client.put("/api/coleta-pecas/padroes", json=corpo)
        self.assertEqual((resposta.status_code, resposta.json()["padroes"]["estado"]), (200, "USADAS"))
        self.assertEqual(json.loads(self.padroes.read_text(encoding="utf-8"))["estado"], "USADAS")
        lido = self.client.get("/api/coleta-pecas/padroes").json()
        self.assertEqual((lido["padroes"]["estado"], lido["padroes_modelo"]["estado"]), ("USADAS", "NOVAS"))
        self.assertEqual(self.client.put("/api/coleta-pecas/padroes", json=corpo | {"estado": "OUTRO"}).status_code, 422)
        # arquivo antigo (sem o campo) ou com valor inválido volta a NOVAS
        for antigo in ({"cidade": "Cidade Antiga"}, {"cidade": "Cidade Antiga", "estado": "OUTRO"}):
            with self.subTest(antigo=antigo):
                self.padroes.write_text(json.dumps(antigo), encoding="utf-8")
                padroes = self.client.get("/api/coleta-pecas/padroes").json()["padroes"]
                self.assertEqual((padroes["cidade"], padroes["estado"]), ("Cidade Antiga", "NOVAS"))


if __name__ == "__main__":
    unittest.main()
