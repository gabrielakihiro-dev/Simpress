"""Anexos do e-mail pelo Outlook (Home F1): nome seguro, tipo e conteúdo, limites, pasta temporária, log e rota.

Só dados sintéticos gerados em memória, pastas temporárias de teste e runner falso: o ``outlook_mail.ps1`` nunca é
executado aqui e nenhum e-mail é criado ou enviado.
"""

import io
import json
import os
import struct
import subprocess
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from core.limpeza_temporarios import limpar_pastas_anexos_outlook
from domains import outlook_anexos as oa
from domains import outlook_mail
from domains.outlook_anexos import ErroAnexo, LeitorFormulario
from domains.outlook_mail import MSG_ANEXO_FALHOU, timeout_para
from routers.outlook_mail import create_outlook_mail_router
from tests.test_outlook_mail import CONTAS_FICTICIAS, RunnerFalso

ENDERECO = "usuario@exemplo.invalid"
NOME_SIGILOSO = "relatorio-sigiloso-zeta"
MB = 1024 * 1024

PDF = b"%PDF-1.4\n%sintetico\n"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + b"\x00" * 20
JPG = b"\xff\xd8\xff\xe0" + b"\x00" * 20

TIPO_WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
TIPO_EXCEL = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"


def ooxml(tipo: str = "word", *, vba: bool = False, tipo_conteudo: str = "", extras: dict | None = None) -> bytes:
    """Pacote OOXML mínimo (zip com ``[Content_Types].xml`` e a parte principal)."""
    parte, principal = ("word/document.xml", TIPO_WORD) if tipo == "word" else ("xl/workbook.xml", TIPO_EXCEL)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as pacote:
        conteudo = tipo_conteudo or principal
        pacote.writestr("[Content_Types].xml", f'<Types><Override PartName="/{parte}" ContentType="{conteudo}"/></Types>')
        pacote.writestr(parte, "<x/>")
        if vba:
            pacote.writestr(("word/" if tipo == "word" else "xl/") + "vbaProject.bin", b"\x00" * 10)
        for nome, dados in (extras or {}).items():
            pacote.writestr(nome, dados)
    return buffer.getvalue()


def ole2(fluxos: tuple[str, ...]) -> bytes:
    """OLE2 sintético mínimo (setores de 512 bytes): cabeçalho, uma FAT, um setor de diretório com ``fluxos``.

    O primeiro item vira a raiz (tipo 5), os demais fluxos (tipo 2), exceto ``VBA`` e ``_VBA_PROJECT_CUR`` (pastas, tipo 1).
    """
    livre, fim, fat_setor = 0xFFFFFFFF, 0xFFFFFFFE, 0xFFFFFFFD
    cabecalho = bytearray(512)
    cabecalho[0:8] = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
    struct.pack_into("<H", cabecalho, 24, 0x3E)
    struct.pack_into("<H", cabecalho, 26, 3)
    struct.pack_into("<H", cabecalho, 28, 0xFFFE)
    struct.pack_into("<H", cabecalho, 30, 9)
    struct.pack_into("<H", cabecalho, 32, 6)
    struct.pack_into("<II", cabecalho, 44, 1, 1)  # uma FAT; diretório no setor 1
    struct.pack_into("<II", cabecalho, 68, fim, 0)  # sem DIFAT
    struct.pack_into("<109I", cabecalho, 76, 0, *([livre] * 108))
    fat = struct.pack("<128I", fat_setor, fim, *([livre] * 126))
    diretorio = bytearray(512)
    for posicao, nome in enumerate(fluxos[:4]):
        entrada = bytearray(128)
        codificado = nome.encode("utf-16-le") + b"\x00\x00"
        entrada[0:len(codificado)] = codificado
        struct.pack_into("<H", entrada, 64, len(codificado))
        entrada[66] = 5 if posicao == 0 else (1 if nome in ("VBA", "_VBA_PROJECT_CUR") else 2)
        diretorio[posicao * 128:(posicao + 1) * 128] = entrada
    return bytes(cabecalho) + fat + bytes(diretorio)


def corpo_multipart(campos: dict[str, str], arquivos: list[tuple[str, bytes]], fronteira: str = "XfronteiraX") -> bytes:
    partes: list[bytes] = []
    for nome, valor in campos.items():
        partes.append(
            f'--{fronteira}\r\nContent-Disposition: form-data; name="{nome}"\r\n\r\n{valor}\r\n'.encode("utf-8")
        )
    for nome_arquivo, dados in arquivos:
        partes.append(
            f'--{fronteira}\r\nContent-Disposition: form-data; name="anexos"; filename="{nome_arquivo}"\r\n'
            f"Content-Type: application/octet-stream\r\n\r\n".encode("utf-8") + dados + b"\r\n"
        )
    partes.append(f"--{fronteira}--\r\n".encode("utf-8"))
    return b"".join(partes)


CAMPOS = {
    "conta": "sebrae", "para": "", "cc": "", "assunto": "Assunto", "corpo": "Corpo", "nome": "Fulana",
    "setor": "TI", "modo": "abrir", "confirmado": "false",
}


class RunnerAnexos(RunnerFalso):
    """Runner falso que também anota se os arquivos existiam no momento da chamada."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.existiam: list[list[bool]] = []

    def __call__(self, comando, **opcoes):
        pedido = json.loads(opcoes["input"].decode("utf-8"))
        self.existiam.append([Path(p).is_file() for p in pedido.get("anexos", [])])
        return super().__call__(comando, **opcoes)


class SemRede(unittest.TestCase):
    """Base: contas fictícias, envio real liberado pelo ambiente e uma pasta temporária de teste."""

    def setUp(self):
        contas = mock.patch.dict(outlook_mail.CONTAS_REMETENTE, {k: dict(v) for k, v in CONTAS_FICTICIAS.items()})
        contas.start()
        self.addCleanup(contas.stop)
        ambiente = mock.patch.dict(os.environ)
        ambiente.start()
        self.addCleanup(ambiente.stop)
        os.environ.pop(outlook_mail.VAR_SEM_ENVIO, None)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.tmp = Path(temp.name)
        self.base = self.tmp / "anexos"
        self.entra = self.tmp / "entra_users.json"
        self.entra.write_text(json.dumps({"version": 1, "users": {}}), encoding="utf-8")

    def client(self, runner) -> TestClient:
        app = FastAPI()
        app.include_router(create_outlook_mail_router(
            self.tmp / "modelos.json", self.entra, executar_processo=runner, pasta_anexos=self.base,
        ))
        return TestClient(app)

    def sobras(self) -> list[str]:
        return sorted(p.name for p in self.base.iterdir()) if self.base.exists() else []

    def enviar(self, c: TestClient, arquivos, **campos):
        return c.post("/api/outlook/email", data={**CAMPOS, **campos}, files=[
            ("anexos", (nome, conteudo, "application/octet-stream")) for nome, conteudo in arquivos
        ])


# ---------------------------------------------------------------- nome


class NomeTests(unittest.TestCase):
    def test_sanitizar_tira_pastas_e_pontos_duplos(self):
        self.assertEqual(oa.sanitizar_nome("..\\..\\x/foto.png"), "foto.png")
        self.assertEqual(oa.sanitizar_nome("../../escape.pdf"), "escape.pdf")
        self.assertEqual(oa.sanitizar_nome("C:\\pasta\\arq.pdf"), "arq.pdf")
        self.assertEqual(oa.sanitizar_nome("arq..pdf"), "arq.pdf")
        self.assertEqual(oa.sanitizar_nome(".."), "anexo")

    def test_sanitizar_reservados_do_windows(self):
        self.assertEqual(oa.sanitizar_nome("CON"), "_CON")
        self.assertEqual(oa.sanitizar_nome("con.txt"), "_con.txt")
        self.assertEqual(oa.sanitizar_nome("NUL.pdf"), "_NUL.pdf")
        self.assertEqual(oa.sanitizar_nome("COM1.png"), "_COM1.png")
        self.assertEqual(oa.sanitizar_nome("COM0.pdf"), "_COM0.pdf")
        self.assertEqual(oa.sanitizar_nome("lpt0.pdf"), "_lpt0.pdf")
        self.assertEqual(oa.sanitizar_nome("COM¹.pdf"), "_COM¹.pdf")
        self.assertEqual(oa.sanitizar_nome("LPT³.png"), "_LPT³.png")
        self.assertEqual(oa.sanitizar_nome("conta.pdf"), "conta.pdf")

    def test_sanitizar_dois_pontos_barras_e_ponto_final(self):
        self.assertEqual(oa.sanitizar_nome("a:b*c.pdf"), "a_b_c.pdf")
        self.assertEqual(oa.sanitizar_nome("a/b\\c:d.pdf"), "c_d.pdf")
        self.assertEqual(oa.sanitizar_nome("foto.png."), "foto.png")
        self.assertEqual(oa.sanitizar_nome("foto.png. . "), "foto.png")
        self.assertEqual(oa.sanitizar_nome("a?b|c\"d.pdf"), "a_b_c_d.pdf")

    def test_sanitizar_controle_e_invisivel(self):
        self.assertEqual(oa.sanitizar_nome("a\x00b\x1f.pdf"), "ab.pdf")
        self.assertEqual(oa.sanitizar_nome("gpj\u202e.pdf"), "gpj.pdf")  # U+202E não disfarça a extensão

    def test_sanitizar_limita_tamanho_preservando_extensao(self):
        nome = oa.sanitizar_nome("a" * 300 + ".pdf")
        self.assertLessEqual(len(nome), oa.MAX_NOME)
        self.assertTrue(nome.endswith(".pdf"))

    def test_nome_unico_acrescenta_sufixo_sem_distinguir_maiusculas(self):
        usados: set[str] = set()
        self.assertEqual(oa.nome_unico("rel.pdf", usados), "rel.pdf")
        self.assertEqual(oa.nome_unico("rel.pdf", usados), "rel (2).pdf")
        self.assertEqual(oa.nome_unico("rel.pdf", usados), "rel (3).pdf")
        self.assertEqual(oa.nome_unico("REL.PDF", usados), "REL (4).PDF")

    def test_tipo_pela_extensao_so_aceita_a_lista(self):
        for nome, tipo in (("a.pdf", "pdf"), ("a.PNG", "png"), ("a.jpg", "jpg"), ("a.jpeg", "jpg"),
                           ("a.xlsx", "xlsx"), ("a.docx", "docx"), ("a.xls", "xls"), ("a.doc", "doc")):
            self.assertEqual(oa.tipo_pela_extensao(nome), tipo)
        for nome in ("a.exe", "a.docm", "a.xlsm", "a.xlsb", "a.pdf.exe", "semextensao", "a."):
            self.assertIsNone(oa.tipo_pela_extensao(nome), nome)


# ---------------------------------------------------------------- conteúdo


class ConteudoTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.pasta = Path(temp.name)

    def gravar(self, nome: str, dados: bytes) -> Path:
        caminho = self.pasta / nome
        caminho.write_bytes(dados)
        return caminho

    def aceito(self, nome: str, dados: bytes) -> bool:
        try:
            oa.validar_anexo(self.gravar(nome, dados), nome)
        except ErroAnexo as erro:
            self.assertEqual((erro.status, erro.codigo), (422, "anexo_nao_aceito"))
            self.assertEqual(str(erro), oa.MSG_NAO_ACEITO.format(nome=nome))
            return False
        return True

    def test_assinatura_confere(self):
        self.assertTrue(oa.assinatura_confere("pdf", b"%PDF-1.7"))
        self.assertFalse(oa.assinatura_confere("pdf", b"MZ\x90\x00"))
        self.assertTrue(oa.assinatura_confere("jpg", b"\xff\xd8\xff"))

    def test_aceita_tipos_validos(self):
        self.assertTrue(self.aceito("a.pdf", PDF))
        self.assertTrue(self.aceito("a.png", PNG))
        self.assertTrue(self.aceito("a.jpg", JPG))
        self.assertTrue(self.aceito("a.jpeg", JPG))
        self.assertTrue(self.aceito("a.docx", ooxml("word")))
        self.assertTrue(self.aceito("a.xlsx", ooxml("excel")))
        self.assertTrue(self.aceito("a.xls", ole2(("Root Entry", "Workbook"))))
        self.assertTrue(self.aceito("a.xls", ole2(("Root Entry", "Book"))))
        self.assertTrue(self.aceito("a.doc", ole2(("Root Entry", "WordDocument"))))

    def test_recusa_tipo_fora_da_lista(self):
        self.assertFalse(self.aceito("a.exe", b"MZ\x90\x00"))

    def test_recusa_conteudo_que_nao_bate_com_a_extensao(self):
        self.assertFalse(self.aceito("a.pdf", b"isto nao e pdf"))
        self.assertFalse(self.aceito("a.png", JPG))
        self.assertFalse(self.aceito("a.jpg", PNG))
        self.assertFalse(self.aceito("a.xlsx", ooxml("word")))  # xlsx que é docx
        self.assertFalse(self.aceito("a.docx", ooxml("excel")))
        self.assertFalse(self.aceito("a.docx", b"PK\x03\x04sem zip de verdade"))
        self.assertFalse(self.aceito("a.xls", ole2(("Root Entry", "WordDocument"))))  # doc renomeado
        self.assertFalse(self.aceito("a.doc", PDF))

    def test_recusa_macro(self):
        self.assertFalse(self.aceito("a.docm", ooxml("word")))
        self.assertFalse(self.aceito("a.xlsm", ooxml("excel")))
        self.assertFalse(self.aceito("a.docx", ooxml("word", vba=True)))
        self.assertFalse(self.aceito("a.xlsx", ooxml("excel", vba=True)))
        self.assertFalse(self.aceito(
            "a.docx", ooxml("word", tipo_conteudo=TIPO_WORD.replace("document.main", "document.macroEnabled.main")),
        ))
        self.assertFalse(self.aceito("a.xls", ole2(("Root Entry", "Workbook", "VBA"))))
        self.assertFalse(self.aceito("a.doc", ole2(("Root Entry", "WordDocument", "_VBA_PROJECT_CUR"))))

    def test_nomes_ole_le_pastas_e_fluxos(self):
        self.assertEqual(oa.nomes_ole(ole2(("Root Entry", "Workbook", "VBA"))), ["Root Entry", "Workbook", "VBA"])
        self.assertIsNone(oa.nomes_ole(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 600))
        self.assertIsNone(oa.nomes_ole(PDF))

    def test_nomes_ole_recusa_fat_maior_que_o_arquivo_precisa(self):
        # 3 setores de 512 bytes cabem numa FAT; um cabeçalho que pede 3 setores de FAT (todos o mesmo setor 0) é forjado.
        forjado = bytearray(ole2(("Root Entry", "Workbook")))
        struct.pack_into("<I", forjado, 44, 3)
        struct.pack_into("<3I", forjado, 76, 0, 0, 0)
        self.assertEqual(len(forjado) // 512, 3)
        self.assertIsNone(oa.nomes_ole(bytes(forjado)))
        self.assertEqual(oa.nomes_ole(ole2(("Root Entry", "Workbook"))), ["Root Entry", "Workbook"])

    def test_png_sem_ihdr_e_recusado(self):
        self.assertFalse(self.aceito("a.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 30))


# ---------------------------------------------------------------- limites e leitor (sem rota)


class LeitorTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.pasta = Path(temp.name)

    def ler(self, corpo: bytes, *, bloco: int = 4096, **limites):
        leitor = LeitorFormulario("multipart/form-data; boundary=XfronteiraX", self.pasta, **limites)
        try:
            for inicio in range(0, len(corpo), bloco):
                leitor.alimentar(corpo[inicio:inicio + bloco])
            return leitor.finalizar()
        finally:
            leitor.fechar()

    def bytes_em_disco(self) -> int:
        return sum(p.stat().st_size for p in self.pasta.iterdir())

    def test_le_campos_e_anexos_e_confirmado_vira_bool(self):
        dados, anexos = self.ler(corpo_multipart({**CAMPOS, "confirmado": "true"}, [("a.pdf", PDF), ("b.png", PNG)]))
        self.assertIs(dados["confirmado"], True)
        self.assertEqual(dados["conta"], "sebrae")
        self.assertEqual([a.nome for a in anexos], ["a.pdf", "b.png"])
        self.assertEqual(oa.total_bytes(anexos), len(PDF) + len(PNG))
        self.assertTrue(all(a.caminho.parent == self.pasta and a.caminho.is_file() for a in anexos))

    def test_corpo_dividido_em_blocos_minusculos(self):
        _, anexos = self.ler(corpo_multipart(CAMPOS, [("a.pdf", PDF)]), bloco=7)
        self.assertEqual(anexos[0].caminho.read_bytes(), PDF)

    def test_mais_de_dez_arquivos_recusa(self):
        arquivos = [(f"a{i}.pdf", PDF) for i in range(oa.MAX_ANEXOS + 1)]
        with self.assertRaises(ErroAnexo) as ctx:
            self.ler(corpo_multipart(CAMPOS, arquivos))
        self.assertEqual((ctx.exception.status, ctx.exception.codigo), (422, "anexos_demais"))

    def test_dez_arquivos_passam(self):
        _, anexos = self.ler(corpo_multipart(CAMPOS, [(f"a{i}.pdf", PDF) for i in range(oa.MAX_ANEXOS)]))
        self.assertEqual(len(anexos), oa.MAX_ANEXOS)

    def test_limite_de_bytes_e_cobrado_durante_o_recebimento_e_nada_passa_do_limite_no_disco(self):
        limite = 64 * 1024
        grande = PDF + b"\x00" * (200 * 1024)
        with self.assertRaises(ErroAnexo) as ctx:
            self.ler(corpo_multipart(CAMPOS, [("g.pdf", grande)]), max_bytes=limite)
        self.assertEqual((ctx.exception.status, ctx.exception.codigo), (413, "anexos_grandes"))
        self.assertLessEqual(self.bytes_em_disco(), limite)
        self.assertLess(self.bytes_em_disco(), len(grande))

    def test_limite_vale_para_o_total_de_varios_arquivos(self):
        limite = 64 * 1024
        arquivo = PDF + b"\x00" * (40 * 1024)
        with self.assertRaises(ErroAnexo) as ctx:
            self.ler(corpo_multipart(CAMPOS, [("a.pdf", arquivo), ("b.pdf", arquivo)]), max_bytes=limite)
        self.assertEqual(ctx.exception.codigo, "anexos_grandes")
        self.assertLessEqual(self.bytes_em_disco(), limite)

    def test_assinatura_errada_nao_grava_o_resto(self):
        falso = b"MZ" + b"\x00" * (500 * 1024)
        with self.assertRaises(ErroAnexo) as ctx:
            self.ler(corpo_multipart(CAMPOS, [("a.pdf", falso)]))
        self.assertEqual(ctx.exception.codigo, "anexo_nao_aceito")
        self.assertEqual(self.bytes_em_disco(), 0)

    def test_extensao_recusada_antes_de_criar_arquivo(self):
        with self.assertRaises(ErroAnexo) as ctx:
            self.ler(corpo_multipart(CAMPOS, [("virus.exe", b"MZ")]))
        self.assertEqual(ctx.exception.codigo, "anexo_nao_aceito")
        self.assertEqual(list(self.pasta.iterdir()), [])

    def test_formulario_invalido(self):
        for tipo in ("", "application/json", "multipart/form-data"):
            with self.assertRaises(ErroAnexo) as ctx:
                LeitorFormulario(tipo, self.pasta)
            self.assertEqual(ctx.exception.codigo, "formulario_invalido")

    def test_campos_invalidos(self):
        casos = {
            "campo desconhecido": corpo_multipart({**CAMPOS, "extra": "x"}, []),
            "confirmado invalido": corpo_multipart({**CAMPOS, "confirmado": "sim"}, []),
            "campo obrigatorio ausente": corpo_multipart({"conta": "sebrae"}, []),
        }
        for rotulo, corpo in casos.items():
            with self.subTest(rotulo), self.assertRaises(ErroAnexo) as ctx:
                self.ler(corpo)
            self.assertEqual((ctx.exception.status, ctx.exception.codigo), (422, "campo_invalido"))

    def test_campo_repetido_e_campo_grande(self):
        repetido = corpo_multipart(CAMPOS, []).replace(
            b"--XfronteiraX--", b'--XfronteiraX\r\nContent-Disposition: form-data; name="conta"\r\n\r\nsebrae\r\n--XfronteiraX--',
        )
        with self.assertRaises(ErroAnexo) as ctx:
            self.ler(repetido)
        self.assertEqual(ctx.exception.codigo, "campo_invalido")
        with self.assertRaises(ErroAnexo) as ctx:
            self.ler(corpo_multipart({**CAMPOS, "corpo": "x" * (oa.MAX_BYTES_CAMPO + 1)}, []))
        self.assertEqual(ctx.exception.codigo, "campo_invalido")

    def test_corpo_truncado_e_formulario_invalido(self):
        corpo = corpo_multipart(CAMPOS, [("a.pdf", PDF)])
        with self.assertRaises(ErroAnexo) as ctx:
            self.ler(corpo[: len(corpo) - 40])
        self.assertEqual(ctx.exception.codigo, "formulario_invalido")


# ---------------------------------------------------------------- pasta temporária


class PastaTests(SemRede):
    def test_criar_pasta_tem_nome_aleatorio_e_fica_dentro_da_base(self):
        pasta = oa.criar_pasta_envio(self.base)
        self.assertEqual(pasta.parent, self.base)
        self.assertRegex(pasta.name, r"^envio-[0-9a-f]{16}$")
        self.assertNotEqual(pasta, oa.criar_pasta_envio(self.base))

    def test_pasta_envio_apaga_na_saida_mesmo_com_excecao(self):
        with self.assertRaises(RuntimeError):
            with oa.pasta_envio(self.base) as pasta:
                (pasta / "a.pdf").write_bytes(PDF)
                raise RuntimeError("queda no meio")
        self.assertEqual(self.sobras(), [])

    def test_apagar_pasta_recusa_fora_do_padrao_ou_fora_da_base(self):
        self.base.mkdir()
        intruso = self.base / "importante"
        intruso.mkdir()
        self.assertFalse(oa.apagar_pasta_envio(intruso, self.base))
        self.assertTrue(intruso.exists())
        fora = self.tmp / ("envio-" + "a" * 16)
        fora.mkdir()
        self.assertFalse(oa.apagar_pasta_envio(fora, self.base))
        self.assertTrue(fora.exists())

    def test_pasta_presa_vira_aviso_so_com_o_codigo(self):
        pasta = oa.criar_pasta_envio(self.base)
        (pasta / f"{NOME_SIGILOSO}.pdf").write_bytes(PDF)
        with (
            mock.patch.object(oa.shutil, "rmtree", side_effect=PermissionError(13, "em uso", str(pasta))),
            self.assertLogs(oa.logger, "WARNING") as logs,
        ):
            self.assertFalse(oa.apagar_pasta_envio(pasta, self.base))
        texto = "\n".join(logs.output)
        self.assertIn("codigo=anexos_pasta_restante", texto)
        for proibido in ("envio-", NOME_SIGILOSO, str(self.base), "em uso"):
            self.assertNotIn(proibido, texto)

    def test_base_que_e_um_arquivo_vira_anexos_pasta(self):
        self.base.write_bytes(b"x")
        with self.assertRaises(ErroAnexo) as ctx:
            oa.criar_pasta_envio(self.base)
        self.assertEqual((ctx.exception.status, ctx.exception.codigo), (503, "anexos_pasta"))


# ---------------------------------------------------------------- timeout


class TimeoutTests(unittest.TestCase):
    def test_timeout_para(self):
        self.assertEqual(timeout_para(0), 60)
        self.assertEqual(timeout_para(-5), 60)
        self.assertEqual(timeout_para(1), 65)
        self.assertEqual(timeout_para(MB), 65)
        self.assertEqual(timeout_para(MB + 1), 70)
        self.assertEqual(timeout_para(10 * MB), 110)
        self.assertEqual(timeout_para(20 * MB), 160)
        self.assertEqual(timeout_para(24 * MB), 180)
        self.assertEqual(timeout_para(500 * MB), 180)


# ---------------------------------------------------------------- limpeza de sobras


def criar_link_de_pasta(link: Path, alvo: Path) -> bool:
    try:
        os.symlink(alvo, link, target_is_directory=True)
        return True
    except (OSError, NotImplementedError):
        pass
    if os.name == "nt":
        feito = subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(alvo)], capture_output=True)
        return feito.returncode == 0
    return False


class LimpezaTests(SemRede):
    def pasta(self, nome: str, *, idade_s: float = 0) -> Path:
        pasta = self.base / nome
        pasta.mkdir(parents=True, exist_ok=True)
        (pasta / "a.pdf").write_bytes(PDF)
        momento = time.time() - idade_s
        os.utime(pasta, (momento, momento))
        return pasta

    def test_apaga_so_pasta_de_envio_com_mais_de_uma_hora(self):
        velha = self.pasta("envio-" + "a" * 16, idade_s=2 * 3600)
        recente = self.pasta("envio-" + "1" * 16, idade_s=60)
        fora_do_padrao = self.pasta("envio-curto", idade_s=2 * 3600)
        maiuscula = self.pasta("envio-" + "C" * 16, idade_s=2 * 3600)
        outra = self.pasta("nao-mexer", idade_s=2 * 3600)
        arquivo_solto = self.base / ("envio-" + "2" * 16)
        arquivo_solto.write_bytes(b"x")
        os.utime(arquivo_solto, (0, 0))
        self.assertEqual(limpar_pastas_anexos_outlook(self.base), 1)
        self.assertFalse(velha.exists())
        for preservada in (recente, fora_do_padrao, maiuscula, outra, arquivo_solto):
            self.assertTrue(preservada.exists(), preservada.name)

    def test_idade_minima_e_agora_sao_parametros(self):
        pasta = self.pasta("envio-" + "d" * 16, idade_s=10)
        self.assertEqual(limpar_pastas_anexos_outlook(self.base, idade_minima_s=3600), 0)
        self.assertTrue(pasta.exists())
        self.assertEqual(limpar_pastas_anexos_outlook(self.base, agora=time.time() + 2 * 3600), 1)
        self.assertFalse(pasta.exists())

    def test_nao_segue_link_nem_apaga_o_alvo(self):
        alvo = self.tmp / "alvo-importante"
        alvo.mkdir()
        (alvo / "dado.txt").write_text("fica", encoding="utf-8")
        self.base.mkdir()
        link = self.base / ("envio-" + "e" * 16)
        if not criar_link_de_pasta(link, alvo):
            self.skipTest("este ambiente não cria link nem junção")
        os.utime(alvo, (0, 0))
        self.assertEqual(limpar_pastas_anexos_outlook(self.base), 0)
        self.assertTrue((alvo / "dado.txt").is_file())

    def test_base_ausente_ou_link_nao_apaga_nada(self):
        self.assertEqual(limpar_pastas_anexos_outlook(self.base), 0)  # ausente
        real = self.tmp / "real"
        velha = real / ("envio-" + "f" * 16)
        velha.mkdir(parents=True)
        os.utime(velha, (0, 0))
        if not criar_link_de_pasta(self.base, real):
            self.skipTest("este ambiente não cria link nem junção")
        self.assertEqual(limpar_pastas_anexos_outlook(self.base), 0)
        self.assertTrue(velha.exists())


# ---------------------------------------------------------------- rota


class RotaAnexosTests(SemRede):
    def test_multipart_envia_caminhos_so_no_stdin_e_apaga_a_pasta(self):
        runner = RunnerAnexos()
        c = self.client(runner)
        r = self.enviar(c, [
            ("rel.pdf", PDF), ("..\\..\\x/foto.png", PNG), ("rel.pdf", PDF), ("CON.jpg", JPG),
            ("con.txt.pdf", PDF), ("doc.docx", ooxml("word")), ("plan.xlsx", ooxml("excel")),
        ])
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(len(runner.chamadas), 1)
        comando, opcoes = runner.chamadas[0]
        pedido = runner.pedido()
        nomes = [Path(p).name for p in pedido["anexos"]]
        self.assertEqual(nomes, ["rel.pdf", "foto.png", "rel (2).pdf", "_CON.jpg", "_con.txt.pdf", "doc.docx", "plan.xlsx"])
        self.assertTrue(all(runner.existiam[0]))
        self.assertTrue(all(Path(p).parent == Path(pedido["pasta_anexos"]) for p in pedido["anexos"]))
        self.assertEqual(Path(pedido["pasta_anexos"]).parent, self.base)
        # caminhos e nomes só no stdin, nunca nos argumentos
        linha = " ".join(comando)
        self.assertNotIn(pedido["pasta_anexos"], linha)
        self.assertNotIn("rel.pdf", linha)
        self.assertNotIn("envio-", linha)
        self.assertNotIn("input", " ".join(map(str, comando)))
        self.assertGreater(opcoes["timeout"], 60)
        self.assertEqual(self.sobras(), [])  # pasta apagada depois

    def test_multipart_corpo_com_crlf_chega_ao_outlook_so_com_lf(self):
        runner = RunnerAnexos()
        c = self.client(runner)
        r = self.enviar(c, [("rel.pdf", PDF)], corpo="Olá\r\n\r\nSegunda linha\rTerceira")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(runner.pedido()["corpo"], "Olá\n\nSegunda linha\nTerceira")
        # perto do limite: 4000 caracteres depois da normalização, acentuados e com CRLF em cada linha
        linha = "é" * 39
        corpo = "\r\n".join([linha] * 100)  # 100 * 39 + 99 quebras = 3999 caracteres
        corpo += "é"
        runner = RunnerAnexos()
        r = self.enviar(self.client(runner), [("rel.pdf", PDF)], corpo=corpo)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(len(runner.pedido()["corpo"]), 4000)
        self.assertNotIn("\r", runner.pedido()["corpo"])

    def test_multipart_assunto_com_cr_continua_recusado(self):
        r = self.enviar(self.client(RunnerAnexos()), [("rel.pdf", PDF)], assunto="a\rb")
        self.assertEqual(r.status_code, 422, r.text)

    def test_nome_com_dois_pontos_e_ponto_final_na_rota(self):
        runner = RunnerAnexos()
        r = self.enviar(self.client(runner), [("a:b.pdf.", PDF)])
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual([Path(p).name for p in runner.pedido()["anexos"]], ["a_b.pdf"])

    def test_json_legado_sem_anexos_continua_200(self):
        runner = RunnerAnexos()
        c = self.client(runner)
        r = c.post("/api/outlook/email", json={**CAMPOS, "confirmado": False})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertNotIn("anexos", runner.pedido())
        self.assertNotIn("pasta_anexos", runner.pedido())
        self.assertEqual(runner.chamadas[0][1]["timeout"], 60)
        self.assertEqual(self.sobras(), [])
        r = c.post("/api/outlook/email", json={**CAMPOS, "confirmado": "false"})
        self.assertEqual(r.status_code, 422)  # confirmado continua estrito no JSON

    def test_multipart_sem_arquivos_tambem_funciona(self):
        runner = RunnerAnexos()
        # httpx sem arquivos mandaria urlencoded: o corpo multipart é montado à mão.
        r = self.client(runner).post(
            "/api/outlook/email", content=corpo_multipart(CAMPOS, []),
            headers={"content-type": "multipart/form-data; boundary=XfronteiraX"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        self.assertNotIn("anexos", runner.pedido())

    def test_recusas_de_tipo_e_conteudo(self):
        runner = RunnerAnexos()
        c = self.client(runner)
        casos = [
            ("a.exe", b"MZ\x90\x00"),
            ("a.pdf", b"isto nao e pdf"),
            ("a.xlsx", ooxml("word")),
            ("a.docm", ooxml("word")),
            ("a.docx", ooxml("word", vba=True)),
            ("a.xlsm", ooxml("excel")),
            ("a.xls", ole2(("Root Entry", "Workbook", "VBA"))),
        ]
        for nome, conteudo in casos:
            with self.subTest(nome):
                r = self.enviar(c, [(nome, conteudo)])
                self.assertEqual(r.status_code, 422, r.text)
                self.assertEqual(r.json()["codigo"], "anexo_nao_aceito")
                self.assertEqual(r.json()["detail"], oa.MSG_NAO_ACEITO.format(nome=nome))
                self.assertEqual(self.sobras(), [])
        self.assertEqual(runner.chamadas, [])  # nada chegou ao PowerShell

    def test_mais_de_dez_arquivos(self):
        runner = RunnerAnexos()
        r = self.enviar(self.client(runner), [(f"a{i}.pdf", PDF) for i in range(11)])
        self.assertEqual((r.status_code, r.json()["codigo"]), (422, "anexos_demais"))
        self.assertEqual(runner.chamadas, [])
        self.assertEqual(self.sobras(), [])

    def test_mais_de_20_mb(self):
        runner = RunnerAnexos()
        grande = PDF + b"\x00" * (oa.MAX_BYTES_ANEXOS + 10)
        r = self.enviar(self.client(runner), [("g.pdf", grande)])
        self.assertEqual((r.status_code, r.json()["codigo"]), (413, "anexos_grandes"))
        self.assertEqual(r.json()["detail"], oa.MSG_ANEXOS_GRANDES)
        self.assertEqual(runner.chamadas, [])
        self.assertEqual(self.sobras(), [])

    def test_campos_invalidos_na_rota(self):
        runner = RunnerAnexos()
        c = self.client(runner)
        for rotulo, campos in (("confirmado", {"confirmado": "sim"}), ("campo extra", {"extra": "x"})):
            with self.subTest(rotulo):
                r = self.enviar(c, [("a.pdf", PDF)], **campos)
                self.assertEqual((r.status_code, r.json()["codigo"]), (422, "campo_invalido"))
        self.assertEqual(runner.chamadas, [])
        self.assertEqual(self.sobras(), [])

    def test_content_type_estranho_e_formulario_invalido(self):
        runner = RunnerAnexos()
        c = self.client(runner)
        r = c.post("/api/outlook/email", content=b"{}", headers={"content-type": "text/plain"})
        self.assertEqual((r.status_code, r.json()["codigo"]), (422, "formulario_invalido"))
        r = c.post("/api/outlook/email", content=b"--x\r\nlixo", headers={"content-type": "multipart/form-data; boundary=x"})
        self.assertEqual((r.status_code, r.json()["codigo"]), (422, "formulario_invalido"))
        self.assertEqual(runner.chamadas, [])
        self.assertEqual(self.sobras(), [])

    def test_falha_no_meio_da_gravacao_apaga_a_pasta(self):
        runner = RunnerAnexos()
        # o primeiro arquivo já foi gravado quando o segundo é recusado
        r = self.enviar(self.client(runner), [("ok.pdf", PDF), ("falso.pdf", b"nao e pdf")])
        self.assertEqual(r.json()["codigo"], "anexo_nao_aceito")
        self.assertEqual(self.sobras(), [])
        self.assertEqual(runner.chamadas, [])

    def test_oserror_ao_gravar_vira_anexos_pasta_e_apaga_a_pasta(self):
        class ArquivoQuebrado:
            def write(self, _):
                raise OSError("disco cheio")

            def close(self):
                pass

        runner = RunnerAnexos()
        with mock.patch.object(oa, "open", lambda *a, **k: ArquivoQuebrado(), create=True):
            r = self.enviar(self.client(runner), [("a.pdf", PDF)])
        self.assertEqual((r.status_code, r.json()["codigo"]), (503, "anexos_pasta"))
        self.assertEqual(self.sobras(), [])
        self.assertEqual(runner.chamadas, [])

    def test_pasta_base_inutilizavel_devolve_503_sem_chamar_o_powershell(self):
        self.base.write_bytes(b"x")  # a base é um arquivo
        runner = RunnerAnexos()
        r = self.enviar(self.client(runner), [("a.pdf", PDF)])
        self.assertEqual((r.status_code, r.json()["codigo"]), (503, "anexos_pasta"))
        self.assertEqual(runner.chamadas, [])

    def test_anexo_falhou_no_powershell_nao_abre_nem_envia_e_apaga_a_pasta(self):
        for modo, confirmado in (("abrir", "false"), ("enviar", "true")):
            with self.subTest(modo):
                runner = RunnerAnexos("ERRO:anexo_falhou\n")
                r = self.enviar(
                    self.client(runner), [("a.pdf", PDF)], modo=modo, confirmado=confirmado, para="Pessoa Exemplo A;",
                )
                self.assertEqual((r.status_code, r.json()["codigo"]), (503, "anexo_falhou"))
                self.assertEqual(r.json()["detail"], MSG_ANEXO_FALHOU)
                self.assertEqual(len(runner.chamadas), 1)  # nenhuma chamada extra nem nova tentativa
                self.assertEqual(self.sobras(), [])

    def test_pasta_apagada_com_timeout_e_oserror_do_processo(self):
        timeout = RunnerAnexos(expira=True)
        r = self.enviar(self.client(timeout), [("a.pdf", PDF)])
        self.assertEqual(r.status_code, 200, r.text)  # abrir que demora: aviso, sem erro
        self.assertEqual(len(timeout.chamadas), 1)
        self.assertEqual(self.sobras(), [])

        sem_resposta = RunnerAnexos(expira=True)
        r = self.enviar(
            self.client(sem_resposta), [("a.pdf", PDF)], modo="enviar", confirmado="true", para="Pessoa Exemplo A;",
        )
        self.assertEqual((r.status_code, r.json()["codigo"]), (504, "outlook_sem_resposta"))
        self.assertEqual(self.sobras(), [])

        quebrado = RunnerAnexos(excecao=OSError("sem powershell"))
        r = self.enviar(self.client(quebrado), [("a.pdf", PDF)])
        self.assertEqual((r.status_code, r.json()["codigo"]), (503, "outlook_indisponivel"))
        self.assertEqual(self.sobras(), [])

    def test_pasta_apagada_com_excecao_inesperada(self):
        runner = RunnerAnexos(excecao=ValueError("inesperado"))
        r = self.enviar(self.client(runner), [("a.pdf", PDF)])
        self.assertEqual((r.status_code, r.json()["codigo"]), (500, "erro_inesperado"))
        self.assertEqual(self.sobras(), [])

    def test_enviar_sem_confirmado_continua_recusado_com_anexos(self):
        runner = RunnerAnexos()
        r = self.enviar(self.client(runner), [("a.pdf", PDF)], modo="enviar", para="Pessoa Exemplo A;")
        self.assertEqual((r.status_code, r.json()["codigo"]), (422, "confirmacao_necessaria"))
        self.assertEqual(runner.chamadas, [])
        self.assertEqual(self.sobras(), [])

    def test_sem_envio_continua_recusando_com_anexos(self):
        os.environ[outlook_mail.VAR_SEM_ENVIO] = "1"
        runner = RunnerAnexos()
        c = self.client(runner)
        r = self.enviar(c, [("a.pdf", PDF)], modo="enviar", confirmado="true", para="Pessoa Exemplo A;")
        self.assertEqual((r.status_code, r.json()["codigo"]), (422, "envio_desativado"))
        self.assertEqual(runner.chamadas, [])
        self.assertEqual(self.sobras(), [])
        # abrir continua permitido
        r = self.enviar(c, [("a.pdf", PDF)])
        self.assertEqual(r.status_code, 200, r.text)

    def test_log_so_tem_quantidade_e_tamanho(self):
        runner = RunnerAnexos()
        c = self.client(runner)
        with self.assertLogs(level="DEBUG") as capturado:
            r = self.enviar(
                c, [(f"{NOME_SIGILOSO}.pdf", PDF), (f"{NOME_SIGILOSO}-2.png", PNG)],
                para=ENDERECO, cc=ENDERECO, corpo="corpo-secreto-xyz",
            )
        self.assertEqual(r.status_code, 200, r.text)
        texto = "\n".join(capturado.output)
        self.assertIn(f"anexos=2 bytes={len(PDF) + len(PNG)}", texto)
        for segredo in (NOME_SIGILOSO, ENDERECO, "exemplo.invalid", "corpo-secreto-xyz", "envio-"):
            self.assertNotIn(segredo, texto)

    def test_log_das_recusas_nao_tem_nome_de_arquivo(self):
        runner = RunnerAnexos("ERRO:anexo_falhou\n")
        c = self.client(runner)
        with self.assertLogs(level="DEBUG") as capturado:
            self.enviar(c, [(f"{NOME_SIGILOSO}.exe", b"MZ")], para=ENDERECO)
            self.enviar(c, [(f"{NOME_SIGILOSO}.pdf", PDF)], para=ENDERECO)  # anexo_falhou
        texto = "\n".join(capturado.output)
        self.assertIn("codigo=anexo_nao_aceito", texto)
        self.assertIn("codigo=anexo_falhou", texto)
        for segredo in (NOME_SIGILOSO, ENDERECO):
            self.assertNotIn(segredo, texto)


# ---------------------------------------------------------------- app real (middleware de segurança + router)


class AppRealLimitesTests(unittest.TestCase):
    """``main.app`` inteiro: o teto do middleware deixa o 413 com ``codigo`` do router chegar primeiro.

    O ``processar`` (que chamaria o PowerShell/Outlook) é trocado na classe por um dublê, e a pasta do envio vai para
    uma pasta de teste: nenhum e-mail é aberto nem enviado e nada vai ao %TEMP% de verdade.
    """

    def setUp(self):
        import contextlib

        from routers import outlook_mail as rota
        from security import sessao_local

        with (
            mock.patch("core.integrity.recover_pending_transactions", return_value=None),
            mock.patch("openpyxl.load_workbook", side_effect=RuntimeError("dados operacionais bloqueados")),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            import main
        self.main = main
        ambiente = mock.patch.dict(os.environ, {outlook_mail.VAR_SEM_ENVIO: "1"})
        ambiente.start()
        self.addCleanup(ambiente.stop)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name) / "anexos"
        pasta = mock.patch.object(rota, "pasta_envio", lambda _base: oa.pasta_envio(self.base))
        pasta.start()
        self.addCleanup(pasta.stop)
        processar = mock.patch.object(
            outlook_mail.EmailOutlook, "processar", autospec=True, return_value={"status": "aberto"},
        )
        self.processar = processar.start()
        self.addCleanup(processar.stop)
        # Sem ``with``: o lifespan (limpeza da subida) não roda.
        self.c = TestClient(
            main.app, base_url=f"http://127.0.0.1:{main.SERVER_PORT}", client=("127.0.0.1", 50000),
            headers=sessao_local.cabecalhos_sessao(main.SERVER_PORT),
        )
        self.addCleanup(self.c.close)

    def teto_middleware(self) -> int:
        return self.main._local_request_safety_services.body_limits().outlook_email_request_bytes

    def test_teto_do_middleware_fica_acima_do_teto_do_router(self):
        self.assertEqual(self.teto_middleware(), oa.MAX_CORPO_FORMULARIO + oa.MARGEM_FORMULARIO)
        self.assertGreater(self.teto_middleware(), oa.MAX_CORPO_FORMULARIO)
        self.assertGreater(oa.MAX_CORPO_FORMULARIO, self.main.MAX_API_REQUEST_BYTES)

    def test_anexo_de_3_mb_passa_do_middleware_e_chega_ao_router(self):
        conteudo = PDF + b"\x00" * (3 * MB)
        r = self.c.post("/api/outlook/email", data=CAMPOS, files=[("anexos", ("rel.pdf", conteudo, "application/pdf"))])
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.processar.call_count, 1)
        anexos = self.processar.call_args.kwargs["anexos"]
        self.assertEqual([(a.nome, a.tamanho, a.tipo) for a in anexos], [("rel.pdf", len(conteudo), "pdf")])
        self.assertEqual(sorted(self.base.iterdir()) if self.base.exists() else [], [])  # pasta apagada

    def test_acima_do_teto_do_router_responde_o_413_com_codigo(self):
        r = self.c.post(
            "/api/outlook/email", content=corpo_multipart(CAMPOS, [("g.pdf", PDF + b"\x00" * oa.MAX_CORPO_FORMULARIO)]),
            headers={"content-type": "multipart/form-data; boundary=XfronteiraX"},
        )
        self.assertEqual((r.status_code, r.json().get("codigo")), (413, "anexos_grandes"))
        self.assertEqual(r.json()["detail"], oa.MSG_ANEXOS_GRANDES)
        self.processar.assert_not_called()

    def test_acima_do_teto_do_middleware_responde_413_sem_codigo(self):
        r = self.c.post(
            "/api/outlook/email", content=bytes(self.teto_middleware() + 1),
            headers={"content-type": "multipart/form-data; boundary=XfronteiraX"},
        )
        self.assertEqual(r.status_code, 413)
        self.assertNotIn("codigo", r.json())
        self.processar.assert_not_called()

    def test_json_sem_anexos_continua_com_256_kb(self):
        from routers.outlook_mail import MAX_BYTES_JSON

        r = self.c.post(
            "/api/outlook/email", content=b" " * (MAX_BYTES_JSON + 1), headers={"content-type": "application/json"},
        )
        self.assertEqual((r.status_code, r.json().get("codigo")), (413, "pedido_grande"))
        self.processar.assert_not_called()

    def test_outras_rotas_da_api_continuam_com_1_mib(self):
        corpo = b" " * (self.main.MAX_API_REQUEST_BYTES + 1)
        for metodo, caminho in (("POST", "/api/outlook/email/modelos"), ("PUT", "/api/outlook/email")):
            with self.subTest(caminho=caminho, metodo=metodo):
                r = self.c.request(metodo, caminho, content=corpo, headers={"content-type": "application/json"})
                self.assertEqual(r.status_code, 413)
                self.assertNotIn("codigo", r.json())


if __name__ == "__main__":
    unittest.main()
