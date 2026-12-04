const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;

// Anexos do e-mail pelo Outlook (Home F1). Every /api/outlook/** call is stubbed: nothing reaches the real
// backend or Outlook, and no mail is ever sent. Files are synthetic buffers created here; people are fictional.

const EQUIPAMENTO = { serial: "LENTO", modelo: "Notebook de teste", tipo: "Notebook", apelido: "TESTE-001", nome_pessoa: "Pessoa Teste" };
const CONTAS = [{ id: "sebrae", rotulo: "Sebrae", email: "conta1@exemplo.test", padrao: true }];
const CABO = {
  id: "cabo", nome: "Modelo 1 - Cabo", conta: "sebrae", para: "Ana Exemplo <ana@exemplo.test>", cc: "",
  assunto: "Cabo de segurança para {nome}", corpo: "Olá, {nome} do setor {setor}. Segue o cabo de segurança.",
};
const PDF_MINIMO = Buffer.from("%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const arquivo = (name, buffer = PDF_MINIMO, mimeType = "application/octet-stream") => ({ name, mimeType, buffer });

async function prepararServidor(page) {
  const servidor = {
    chamadas: [], respostaEmail: null, segurar: null,
    envios() { return this.chamadas.filter(c => c.metodo === "POST" && c.caminho === "/email"); },
  };
  await page.route("**/api/outlook/**", async route => {
    const pedido = route.request();
    const caminho = new URL(pedido.url()).pathname.replace("/api/outlook", "");
    const metodo = pedido.method();
    const tipo = pedido.headers()["content-type"] || "";
    const buffer = pedido.postDataBuffer();
    servidor.chamadas.push({
      metodo, caminho, tipo,
      json: buffer && tipo.includes("application/json") ? JSON.parse(buffer.toString("utf8")) : null,
      multipart: buffer && tipo.includes("multipart/form-data") ? buffer.toString("latin1") : null,
    });
    if (metodo === "GET" && caminho === "/email/configuracao") {
      return route.fulfill({ json: { contas: CONTAS, modelos: [{ ...CABO }], diretorio: { disponivel: false } } });
    }
    if (metodo === "POST" && caminho === "/email") {
      if (servidor.segurar) await servidor.segurar;
      return route.fulfill(servidor.respostaEmail || { json: { status: "aberto" } });
    }
    return route.fulfill({ status: 404, json: { detail: "Rota não simulada." } });
  });
  return servidor;
}

async function abrirModal(page) {
  const servidor = await prepararServidor(page);
  await page.route("**/api/equipamento/*", route => route.fulfill({ json: EQUIPAMENTO }));
  await page.goto("/");
  await page.locator("#input-serial").fill("LENTO");
  await page.getByRole("button", { name: "Buscar Equipamento" }).click();
  await expect(page.locator("#card-serial")).toHaveText("LENTO");
  await reabrir(page);
  return servidor;
}

async function reabrir(page) {
  await page.locator("#btn-enviar-email").click();
  await expect(page.locator("#modal-email-outlook")).toBeVisible();
  await expect(page.locator("#email-modelo")).toBeEnabled();
}

const anexar = (page, arquivos) => page.locator("#email-anexos-input").setInputFiles(arquivos);
const itens = page => page.locator("#email-anexos-lista > li");
const erro = page => page.locator("#email-anexos-erro");
const status = page => page.locator("#email-status");
const confirmar = page => ({ titulo: page.locator("#titulo-confirmar-acao"), mensagem: page.locator("#mensagem-confirmar-acao") });
const nomesNoMultipart = texto => [...texto.matchAll(/name="anexos"; filename="([^"]+)"/g)].map(m => m[1]);
const campoMultipart = (texto, campo) => {
  const achado = texto.match(new RegExp(`name="${campo}"\\r\\n\\r\\n([^\\r]*)\\r\\n`));
  return achado ? achado[1] : null;
};

test("anexar dois arquivos lista nome, tipo, tamanho e a contagem", async ({ page }) => {
  await abrirModal(page);
  await expect(page.locator("#email-anexos-lista")).toHaveCount(0);
  await expect(page.locator("#email-anexos")).toContainText("Nenhum arquivo anexado.");
  await expect(erro(page)).toBeHidden();

  await anexar(page, [arquivo("relatorio.pdf"), arquivo("foto.PNG", Buffer.alloc(3 * 1024))]);
  await expect(itens(page)).toHaveCount(2);
  await expect(itens(page).nth(0)).toContainText("relatorio.pdf");
  await expect(itens(page).nth(0).locator(".email-outlook__selo")).toHaveText("PDF");
  await expect(itens(page).nth(0).locator(".email-outlook__anexo-tamanho")).toHaveText("1 KB");
  await expect(itens(page).nth(1).locator(".email-outlook__selo")).toHaveText("PNG");
  await expect(itens(page).nth(1).locator(".email-outlook__anexo-tamanho")).toHaveText("3 KB");
  await expect(page.locator("#email-anexos-titulo")).toContainText("(2 arquivos · 0,0 de 20 MB)");
  await expect(erro(page)).toBeHidden();
  await expect(page.locator("#email-anexos-nota")).toBeVisible();
});

test("remover tira só o item escolhido", async ({ page }) => {
  await abrirModal(page);
  await anexar(page, [arquivo("a.pdf"), arquivo("b.pdf")]);
  await expect(itens(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Remover anexo a.pdf" }).click();
  await expect(itens(page)).toHaveCount(1);
  await expect(itens(page).first()).toContainText("b.pdf");
  await expect(page.locator("#email-anexos-titulo")).toContainText("(1 arquivo ·");
  await page.getByRole("button", { name: "Remover anexo b.pdf" }).click();
  await expect(page.locator("#email-anexos-lista")).toHaveCount(0);
  await expect(page.locator("#email-anexos")).toContainText("Nenhum arquivo anexado.");
});

test("um .exe é recusado com o erro exato e os aceitos do mesmo lote entram", async ({ page }) => {
  await abrirModal(page);
  await anexar(page, [arquivo("programa.exe"), arquivo("planilha.xlsx"), arquivo("sem-extensao")]);
  await expect(erro(page)).toHaveText("Arquivo não aceito: programa.exe. Use PDF, Excel, Word, PNG ou JPG.");
  await expect(page.locator("#email-anexos")).toHaveAttribute("data-erro", "true");
  await expect(itens(page)).toHaveCount(1);
  await expect(itens(page).first()).toContainText("planilha.xlsx");
  await expect(page.locator("#email-anexos-lista")).not.toContainText("programa.exe");
  // Removing an item clears the stale error.
  await page.getByRole("button", { name: "Remover anexo planilha.xlsx" }).click();
  await expect(erro(page)).toBeHidden();
  await expect(page.locator("#email-anexos")).not.toHaveAttribute("data-erro", "true");
});

test("mais de 10 arquivos e mais de 20 MB são recusados com aviso", async ({ page }) => {
  await abrirModal(page);
  await anexar(page, Array.from({ length: 11 }, (_, i) => arquivo(`doc-${i + 1}.pdf`)));
  await expect(erro(page)).toHaveText("Anexe no máximo 10 arquivos.");
  await expect(itens(page)).toHaveCount(10);
  await expect(page.locator("#email-anexos-lista")).not.toContainText("doc-11.pdf");

  // Fresh dialog for the size rule (one 21 MB buffer, allocated once).
  await page.locator("#email-cancelar").click();
  await expect(page.locator("#modal-email-outlook")).toBeHidden();
  await reabrir(page);
  await anexar(page, [arquivo("enorme.pdf", Buffer.alloc(21 * 1024 * 1024)), arquivo("pequeno.pdf")]);
  await expect(erro(page)).toHaveText("Os anexos passam de 20 MB no total. Remova algum arquivo e tente de novo.");
  await expect(itens(page)).toHaveCount(1);
  await expect(itens(page).first()).toContainText("pequeno.pdf");
  await expect(page.locator("#email-anexos-lista")).not.toContainText("enorme.pdf");
});

test("Abrir no Outlook com anexos vai como multipart e mostra o texto aprovado", async ({ page }) => {
  const servidor = await abrirModal(page);
  await page.locator("#email-setor").fill("Setor Teste");
  await anexar(page, [arquivo("um.pdf"), arquivo("dois.docx")]);
  await expect(itens(page)).toHaveCount(2);
  await page.locator("#email-abrir").click();
  await expect(status(page)).toHaveText("E-mail aberto no Outlook. Revise e envie por lá.");
  const envios = servidor.envios();
  expect(envios).toHaveLength(1);
  expect(envios[0].tipo).toContain("multipart/form-data");
  expect(envios[0].json).toBeNull();
  expect(nomesNoMultipart(envios[0].multipart)).toEqual(["um.pdf", "dois.docx"]);
  expect(campoMultipart(envios[0].multipart, "conta")).toBe("sebrae");
  expect(campoMultipart(envios[0].multipart, "modo")).toBe("abrir");
  expect(campoMultipart(envios[0].multipart, "confirmado")).toBe("false");
  expect(campoMultipart(envios[0].multipart, "setor")).toBe("Setor Teste");
});

test("soltar arquivo com a área travada (envio em andamento) não navega e não adiciona", async ({ page }) => {
  const servidor = await abrirModal(page);
  await page.locator("#email-setor").fill("Setor Teste");
  await anexar(page, [arquivo("um.pdf")]);
  await expect(itens(page)).toHaveCount(1);
  let liberar;
  servidor.segurar = new Promise(resolve => { liberar = resolve; });
  const url = page.url();
  await page.locator("#email-abrir").click();
  await expect(page.locator("#email-anexos-adicionar")).toBeDisabled();
  const resultado = await page.locator("#email-anexos").evaluate(secao => {
    const dados = new DataTransfer();
    dados.items.add(new File(["x"], "solto.pdf", { type: "application/pdf" }));
    const disparar = tipo => {
      const evento = new DragEvent(tipo, { bubbles: true, cancelable: true, dataTransfer: dados });
      secao.dispatchEvent(evento);
      return evento.defaultPrevented;
    };
    return { dragover: disparar("dragover"), drop: disparar("drop"), efeito: dados.dropEffect };
  });
  expect(resultado).toEqual({ dragover: true, drop: true, efeito: "none" });
  expect(page.url()).toBe(url);
  await expect(itens(page)).toHaveCount(1);
  await expect(page.locator("#email-anexos-lista")).not.toContainText("solto.pdf");
  liberar();
  await expect(status(page)).toHaveText("E-mail aberto no Outlook. Revise e envie por lá.");
});

test("sem anexos o envio segue como JSON", async ({ page }) => {
  const servidor = await abrirModal(page);
  await page.locator("#email-setor").fill("Setor Teste");
  await page.locator("#email-abrir").click();
  await expect(status(page)).toHaveText("E-mail aberto no Outlook. Revise e envie por lá.");
  const envios = servidor.envios();
  expect(envios).toHaveLength(1);
  expect(envios[0].tipo).toContain("application/json");
  expect(envios[0].json).toMatchObject({ conta: "sebrae", modo: "abrir", confirmado: false });
  expect(envios[0].multipart).toBeNull();
});

test("Enviar com anexos pede a confirmação exata; cancelar não envia e confirmar envia com confirmado true", async ({ page }) => {
  const servidor = await abrirModal(page);
  await page.locator("#email-setor").fill("Setor Teste");
  await anexar(page, [arquivo("um.pdf"), arquivo("dois.jpg")]);
  await expect(itens(page)).toHaveCount(2);

  await page.locator("#email-enviar").click();
  await expect(confirmar(page).titulo).toHaveText("Enviar agora, sem abrir no Outlook?");
  await expect(confirmar(page).mensagem).toHaveText(
    "O e-mail será enviado de conta1@exemplo.test para Ana Exemplo <ana@exemplo.test>. Depois de enviado, não há como desfazer.",
  );
  await page.locator("#btn-confirmar-acao-cancelar").click();
  await expect(page.locator("#modal-confirmar-acao")).toBeHidden();
  expect(servidor.envios()).toHaveLength(0);
  await expect(itens(page)).toHaveCount(2); // cancelling keeps the attachments

  servidor.respostaEmail = { json: { status: "enviado" } };
  await page.locator("#email-enviar").click();
  await expect(confirmar(page).titulo).toHaveText("Enviar agora, sem abrir no Outlook?");
  expect(servidor.envios()).toHaveLength(0); // nothing is sent before the confirm click
  await page.locator("#btn-confirmar-acao-ok").click();
  await expect(status(page)).toHaveText("E-mail enviado pelo Outlook.");
  const envios = servidor.envios();
  expect(envios).toHaveLength(1);
  expect(envios[0].tipo).toContain("multipart/form-data");
  expect(nomesNoMultipart(envios[0].multipart)).toEqual(["um.pdf", "dois.jpg"]);
  expect(campoMultipart(envios[0].multipart, "modo")).toBe("enviar");
  expect(campoMultipart(envios[0].multipart, "confirmado")).toBe("true");
  await expect(page.locator("#email-anexos-lista")).toHaveCount(0); // sent: list is cleared
});

test("os anexos somem ao fechar e reabrir o diálogo", async ({ page }) => {
  await abrirModal(page);
  await anexar(page, [arquivo("um.pdf"), arquivo("virus.exe")]);
  await expect(itens(page)).toHaveCount(1);
  await expect(erro(page)).toBeVisible();
  await page.locator("#email-cancelar").click();
  await expect(page.locator("#modal-email-outlook")).toBeHidden();
  await reabrir(page);
  await expect(page.locator("#email-anexos-lista")).toHaveCount(0);
  await expect(page.locator("#email-anexos")).toContainText("Nenhum arquivo anexado.");
  await expect(erro(page)).toBeHidden();
  await expect(page.locator("#email-anexos-titulo")).toContainText("(0 arquivos ·");
});

test("a seção Anexos cabe sem rolagem horizontal e fica legível nos temas claro e escuro", async ({ page }) => {
  await abrirModal(page);
  await anexar(page, [arquivo("nome-de-arquivo-muito-longo-para-testar-quebra-de-linha-no-celular-2026.pdf"), arquivo("erro.exe")]);
  await expect(itens(page)).toHaveCount(1);
  await expect(erro(page)).toBeVisible();
  const modal = page.locator("#modal-email-outlook");
  for (const tema of ["dark", "light"]) {
    await page.locator("html").evaluate((raiz, valor) => { raiz.dataset.theme = valor; }, tema);
    await modal.evaluate(async el => { await Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.catch(() => undefined))); });
    const medidas = await page.evaluate(() => {
      const dialogo = document.querySelector("#modal-email-outlook > .ck-dialogo");
      const secao = document.querySelector("#email-anexos");
      return {
        dialogo: dialogo.scrollWidth - dialogo.clientWidth,
        pagina: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        secaoFora: secao.getBoundingClientRect().right - dialogo.getBoundingClientRect().right,
      };
    });
    expect(medidas.dialogo).toBeLessThanOrEqual(0);
    expect(medidas.pagina).toBeLessThanOrEqual(0);
    expect(medidas.secaoFora).toBeLessThanOrEqual(0);
    const cores = await page.evaluate(() => {
      const css = seletor => getComputedStyle(document.querySelector(seletor));
      return {
        tema: document.documentElement.dataset.theme,
        fundoDialogo: css("#modal-email-outlook > .ck-dialogo").backgroundColor,
        erro: css("#email-anexos-erro").color,
        nome: css(".email-outlook__anexo-nome").color,
        fundoSecao: css("#email-anexos").backgroundColor,
      };
    });
    expect(cores.tema).toBe(tema);
    expect(cores.erro).not.toBe(cores.fundoDialogo);
    expect(cores.nome).not.toBe(cores.fundoDialogo);
    const resultado = await new AxeBuilder({ page }).include("#email-anexos").withRules(["color-contrast"]).analyze();
    expect(resultado.violations.flatMap(({ nodes }) => nodes.map(({ target, failureSummary }) => ({ target, failureSummary })))).toEqual([]);
  }
});
