const { test, expect } = require("@playwright/test");

// Termos de entrega e devolução (Ferramentas): tudo na tela, sem gravação; o PDF é a janela de impressão do navegador.
const AVISO_SEM_DADOS = "Preencha o número de série e o nome do colaborador.";

async function abrirTermos(page, { navegar = true } = {}) {
  if (navegar) await page.goto("/");
  const menu = page.locator("#cockpit-tools-dropdown");
  if (!(await menu.evaluate(node => node.open))) await page.locator("#cockpit-tools-trigger").click();
  await page.locator("#btn-lembretes").click();
  await expect(page.locator('[data-cockpit-tool-panel="lembretes"]')).toBeVisible();
  await page.locator("#termos-aba-entrega").click();
}

// Substitui window.print: registra o título e a folha no instante da impressão e não abre a janela do navegador.
// "imagens" lista as <img> da folha (só a assinatura do técnico) com o bloco de assinatura em que cada uma está.
async function interceptarImpressao(page) {
  await page.evaluate(() => {
    window.__impressoes = [];
    window.print = () => {
      window.__impressaoEm = performance.now();
      const folha = document.getElementById("termos-impressao");
      const blocos = [...folha.querySelectorAll(".tp__assinatura")];
      window.__impressoes.push({
        titulo: document.title,
        folhaFilhos: folha.childElementCount,
        classe: document.documentElement.classList.contains("termos-imprimindo"),
        blocos: blocos.length,
        marcas: [...folha.querySelectorAll("td.tp__marcas")].map(td => td.textContent),
        respostas: [...folha.querySelectorAll("td.tp__marcas")].map(td => td.getAttribute("data-resposta")),
        imagens: [...folha.querySelectorAll("img")].map(img => ({
          bloco: blocos.indexOf(img.closest(".tp__assinatura")),
          rotulo: img.closest(".tp__assinatura").textContent,
          carregada: img.complete && img.naturalWidth > 0,
          alt: img.getAttribute("alt"),
          classe: img.className,
        })),
        // Estado da assinatura em fonte no instante da impressão: a família pedida está de fato carregada (não a substituta).
        assinaturaTexto: [...folha.querySelectorAll(".assin-fonte__texto")].map(texto => {
          const css = getComputedStyle(texto);
          const familia = css.fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "");
          return { familia, tamanho: parseFloat(css.fontSize), carregada: document.fonts.check(`${css.fontSize} "${familia}"`, texto.textContent), tag: texto.closest(".assin-fonte").tagName };
        }),
      });
    };
  });
}

const impressoes = page => page.evaluate(() => window.__impressoes);

// A impressão é assíncrona (espera a assinatura do técnico): aguarda a n-ésima chamada a window.print.
const esperarImpressao = (page, n = 1) => page.waitForFunction(total => window.__impressoes.length >= total, n);

test("abre pelo menu Ferramentas e troca de sub-aba por clique e por ArrowRight", async ({ page }) => {
  await abrirTermos(page);
  await expect(page.locator("#cockpit-tool-title")).toHaveText("Lembretes");
  await expect(page.locator("#btn-lembretes kbd")).toHaveCount(0);

  const entrega = page.getByRole("tab", { name: "Termo Entrega" });
  const devolucao = page.getByRole("tab", { name: "Termo Devolução" });
  await expect(entrega).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#termos-painel-entrega")).toBeVisible();
  await expect(page.locator("#termos-painel-devolucao")).toBeHidden();

  await devolucao.click();
  await expect(devolucao).toHaveAttribute("aria-selected", "true");
  await expect(entrega).toHaveAttribute("aria-selected", "false");
  await expect(page.locator("#termos-painel-devolucao")).toBeVisible();
  await expect(page.locator("#termos-painel-entrega")).toBeHidden();

  await entrega.click();
  await expect(page.locator("#termos-painel-entrega")).toBeVisible();
  await entrega.focus();
  await page.keyboard.press("ArrowRight");
  await expect(devolucao).toHaveAttribute("aria-selected", "true");
  await expect(devolucao).toBeFocused();
  await expect(page.locator("#termos-painel-devolucao")).toBeVisible();
  await expect(page.locator("#termos-painel-entrega")).toBeHidden();
});

test("Gerar PDF sem série ou sem nome bloqueia a impressão e mostra o aviso", async ({ page }) => {
  await abrirTermos(page);
  await interceptarImpressao(page);
  await page.locator("#termos-painel-entrega").getByRole("button", { name: "Gerar PDF" }).click();
  await expect(page.locator("#termos-status-entrega")).toHaveText(AVISO_SEM_DADOS);
  expect(await impressoes(page)).toEqual([]);

  await page.getByRole("tab", { name: "Termo Devolução" }).click();
  await page.locator("#termos-painel-devolucao").getByRole("button", { name: "Gerar PDF" }).click();
  await expect(page.locator("#termos-status-devolucao")).toHaveText(AVISO_SEM_DADOS);
  expect(await impressoes(page)).toEqual([]);

  // Só a série, ou só o nome (inclusive só com caracteres removidos na limpeza): também bloqueia.
  const gerar = page.locator("#termos-painel-devolucao").getByRole("button", { name: "Gerar PDF" });
  await page.locator("#termos-devolucao-serie").fill("BRJ54925DN");
  await gerar.click();
  await expect(page.locator("#termos-status-devolucao")).toHaveText(AVISO_SEM_DADOS);
  await page.locator("#termos-devolucao-serie").fill("");
  await page.locator("#termos-devolucao-nome").fill("Janaina do Rocio Santos Rocha");
  await gerar.click();
  await expect(page.locator("#termos-status-devolucao")).toHaveText(AVISO_SEM_DADOS);
  await page.locator("#termos-devolucao-serie").fill("///");
  await gerar.click();
  await expect(page.locator("#termos-status-devolucao")).toHaveText(AVISO_SEM_DADOS);
  expect(await impressoes(page)).toEqual([]);
});

test("Gerar PDF usa '<série> - <nome>' como título e restaura tudo no afterprint", async ({ page }) => {
  await abrirTermos(page);
  const tituloOriginal = await page.title();
  await interceptarImpressao(page);

  await page.getByRole("tab", { name: "Termo Devolução" }).click();
  await page.locator("#termos-devolucao-serie").fill("brj54925dn");
  await page.locator("#termos-devolucao-nome").fill("Janaina do Rocio Santos Rocha");
  await page.locator("#termos-painel-devolucao").getByRole("button", { name: "Gerar PDF" }).click();
  await esperarImpressao(page);

  const [impressao] = await impressoes(page);
  expect(impressao.titulo).toBe("BRJ54925DN - Janaina do Rocio Santos Rocha");
  expect(impressao.folhaFilhos).toBeGreaterThan(0);
  expect(impressao.classe).toBe(true);
  await expect(page.locator("#termos-status-devolucao")).toHaveText("");

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  expect(await page.title()).toBe(tituloOriginal);
  expect(await page.evaluate(() => document.documentElement.classList.contains("termos-imprimindo"))).toBe(false);
  expect(await page.evaluate(() => document.getElementById("termos-impressao").childElementCount)).toBe(0);
  expect(await page.evaluate(() => document.getElementById("termos-impressao").textContent)).toBe("");
});

test("Termo Entrega nomeia o arquivo com a série do equipamento entregue", async ({ page }) => {
  await abrirTermos(page);
  await interceptarImpressao(page);
  await page.locator("#termos-entrega-serie-anterior").fill("ANTIGA123");
  await page.locator("#termos-entrega-serie-entregue").fill("brj54925dn");
  await page.locator("#termos-entrega-nome").fill("Janaina do Rocio Santos Rocha");
  await page.locator("#termos-painel-entrega").getByRole("button", { name: "Gerar PDF" }).click();
  await esperarImpressao(page);
  const [impressao] = await impressoes(page);
  expect(impressao.titulo).toBe("BRJ54925DN - Janaina do Rocio Santos Rocha");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  expect(await page.evaluate(() => document.getElementById("termos-impressao").childElementCount)).toBe(0);
});

test("gerarPdfDoLembrete define título para Entrega e Devolução e preserva o original quando série e nome estão vazios", async ({ page }) => {
  const lembretesFalsos = [
    {
      id: "e2e-entrega",
      descricao: "Entrega teste",
      criado_em: "2026-11-12T10:00:00",
      origem: "entrega",
      termo: { campos: { nome: "Maria Teste", serie_entregue: "nova456" }, itens: [], obs: "" },
    },
    {
      id: "e2e-devolucao",
      descricao: "Devolução teste",
      criado_em: "2026-11-12T10:01:00",
      origem: "devolucao",
      termo: { campos: { nome: "Carlos Teste", serie: "brj123" }, itens: [], obs: "" },
    },
    {
      id: "e2e-vazio",
      descricao: "Lembrete sem série e nome",
      criado_em: "2026-11-12T10:02:00",
      origem: "entrega",
      termo: { campos: { nome: "", serie_entregue: "" }, itens: [], obs: "" },
    },
  ];
  await page.route("**/api/lembretes", route => route.fulfill({ json: { lembretes: lembretesFalsos } }));
  await page.goto("/");
  await page.locator("#cockpit-tools-trigger").click();
  await page.locator("#btn-lembretes").click();
  await expect(page.locator("#termos-painel-lembretes")).toBeVisible();

  const tituloOriginal = await page.title();
  await interceptarImpressao(page);

  const cenarios = [
    ["Entrega teste", "NOVA456 - Maria Teste"],
    ["Devolução teste", "BRJ123 - Carlos Teste"],
    ["Lembrete sem série e nome", tituloOriginal],
  ];

  for (let i = 0; i < cenarios.length; i += 1) {
    const [descricao, tituloEsperado] = cenarios[i];
    const item = page.locator("#lembretes-lista li", { hasText: descricao });
    const bloco = item.locator("details.lembretes__termo");
    await bloco.locator("summary").click();
    await bloco.getByRole("button", { name: "Gerar PDF" }).click();
    await esperarImpressao(page, i + 1);
    const lista = await impressoes(page);
    expect(lista[i].titulo, descricao).toBe(tituloEsperado);
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    expect(await page.title(), `${descricao} após afterprint`).toBe(tituloOriginal);
  }
});

// Assinatura do técnico: a folha mostra a imagem só no bloco do técnico; sem ela, sai como antes (linha em branco).
const SVG_FALSO = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><path d="M10 60 L190 20" stroke="#000"/></svg>';

async function gerarPdf(page, termo) {
  await interceptarImpressao(page);
  if (termo === "devolucao") {
    await page.getByRole("tab", { name: "Termo Devolução" }).click();
    await page.locator("#termos-devolucao-serie").fill("brj54925dn");
    await page.locator("#termos-devolucao-nome").fill("Janaina do Rocio Santos Rocha");
  } else {
    await page.locator("#termos-entrega-serie-entregue").fill("brj54925dn");
    await page.locator("#termos-entrega-nome").fill("Janaina do Rocio Santos Rocha");
  }
  await page.locator(`#termos-painel-${termo}`).getByRole("button", { name: "Gerar PDF" }).click();
  await esperarImpressao(page);
  return (await impressoes(page))[0];
}

// Origem da assinatura (Configuração local): o PDF lê este GET antes de decidir entre imagem e fonte.
const rotaConfigAssinatura = (page, config) =>
  page.route("**/api/config/local/assinatura", route => route.fulfill({ json: { origem: "imagem", nome: "", fonte: "herr-von-muellerhoff", ...config } }));

for (const [termo, rotulo] of [["entrega", "Assinatura do técnico responsável"], ["devolucao", "Assinatura do Técnico"]]) {
  test(`PDF do termo de ${termo} traz a assinatura do técnico só no bloco do técnico`, async ({ page }) => {
    const pedidos = [];
    await rotaConfigAssinatura(page, {});
    page.on("request", req => { if (/\/api\/(assinatura-tecnico|config\/local\/assinatura)$/.test(req.url())) pedidos.push({ metodo: req.method(), url: req.url(), corpo: req.postData() }); });
    await abrirTermos(page);
    const impressao = await gerarPdf(page, termo);
    expect(impressao.blocos).toBe(2);
    expect(impressao.imagens).toEqual([{ bloco: 1, rotulo, carregada: true, alt: "", classe: "tp__assinatura-img" }]);
    // Só dois GET, sem query nem corpo (a origem e, no modo imagem, o SVG): nada do termo sai da página nem é gravado.
    expect(pedidos).toEqual([
      { metodo: "GET", url: new URL("/api/config/local/assinatura", page.url()).href, corpo: null },
      { metodo: "GET", url: new URL("/api/assinatura-tecnico", page.url()).href, corpo: null },
    ]);
  });

  test(`folha impressa do termo de ${termo}: imagem de 14 mm sobre a linha do técnico, sem empurrar o layout`, async ({ page }) => {
    await abrirTermos(page);
    await gerarPdf(page, termo); // afterprint não é disparado: a folha continua montada
    await page.emulateMedia({ media: "print" });
    const medir = () => page.evaluate(() => {
      const folha = document.getElementById("termos-impressao");
      const img = folha.querySelector("img.tp__assinatura-img");
      const linhaAssinaturas = folha.querySelector(".tp__assinaturas");
      const img1 = img.getBoundingClientRect();
      return {
        imagem: { altura: img1.height, largura: img1.width, topo: img1.top, base: img1.bottom, estilo: getComputedStyle(img).position },
        blocoTecnico: linhaAssinaturas.children[1].getBoundingClientRect().top,
        fimDoAnterior: linhaAssinaturas.previousElementSibling.getBoundingClientRect().bottom,
        topoDasAssinaturas: linhaAssinaturas.getBoundingClientRect().top,
        alturaDaFolha: folha.scrollHeight,
      };
    });
    const com = await medir();
    expect(com.imagem.estilo).toBe("absolute");
    expect(Math.abs(com.imagem.altura - 52.9)).toBeLessThanOrEqual(2); // 14 mm a 96 dpi
    expect(com.imagem.largura).toBeGreaterThan(0);
    // Desce 39/122,3 da própria altura abaixo da linha: o corpo apoia nela e só as caudas passam.
    expect(Math.abs(com.imagem.base - com.blocoTecnico - com.imagem.altura * 39 / 122.3)).toBeLessThanOrEqual(1.5);
    expect(com.imagem.topo).toBeGreaterThanOrEqual(com.fimDoAnterior); // não cobre o texto anterior
    // Sem a imagem (display:none), as posições e a altura da folha não mudam: ela não empurra nada.
    await page.evaluate(() => { document.querySelector("#termos-impressao img.tp__assinatura-img").style.display = "none"; });
    const sem = await medir();
    expect(sem.topoDasAssinaturas).toBe(com.topoDasAssinaturas);
    expect(sem.blocoTecnico).toBe(com.blocoTecnico);
    expect(sem.alturaDaFolha).toBe(com.alturaDaFolha);
  });

  // Bug de 12/11/2026: na impressão, o fundo branco da folha pintava a <img>, que cobria a linha e o rótulo do técnico.
  test(`folha impressa do termo de ${termo}: assinatura larga sai inteira, transparente e sem esconder o rótulo`, async ({ page }) => {
    // Sintética, ~4,9:1 como a real (viewBox sem width/height), traço de ponta a ponta.
    const svgLargo = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 122.3"><path d="M5 80 L595 40 L590 120" stroke="#000" stroke-width="4" fill="none"/></svg>';
    await page.route("**/api/assinatura-tecnico", route => route.fulfill({ status: 200, contentType: "image/svg+xml", body: svgLargo }));
    await page.setViewportSize({ width: 794, height: 1123 }); // largura de A4 a 96 dpi, como na impressão
    await abrirTermos(page);
    await gerarPdf(page, termo);
    await page.emulateMedia({ media: "print" });
    const m = await page.evaluate(() => {
      const img = document.querySelector("#termos-impressao img.tp__assinatura-img");
      const bloco = img.closest(".tp__assinatura");
      const i = img.getBoundingClientRect();
      const b = bloco.getBoundingClientRect();
      return { fundo: getComputedStyle(img).backgroundColor, proporcao: i.width / i.height, esquerda: i.left - b.left, direita: b.right - i.right, rotulo: bloco.textContent };
    });
    expect(m.fundo).toBe("rgba(0, 0, 0, 0)");
    expect(Math.abs(m.proporcao - 600 / 122.3)).toBeLessThanOrEqual(0.1);
    expect(m.esquerda).toBeGreaterThanOrEqual(0);
    expect(m.direita).toBeGreaterThanOrEqual(0);
    expect(m.rotulo).toBe(rotulo);
  });
}

// Assinatura em fonte cursiva: o nome (sintético) vai num span sobre a linha do técnico; o SVG não é pedido.
const FONTES = ["herr-von-muellerhoff", "mrs-saint-delafield", "great-vibes", "alex-brush", "homemade-apple"];
const FAMILIAS = { "herr-von-muellerhoff": "Herr Von Muellerhoff", "mrs-saint-delafield": "Mrs Saint Delafield", "great-vibes": "Great Vibes", "alex-brush": "Alex Brush", "homemade-apple": "Homemade Apple" };
const NOME_SINTETICO = "Lucas Almeida dos Santos";
const NOME_LONGO = "Anastacio Bartolomeu Cavalcanti Fernandes de Albuquerque Xvi"; // 60 caracteres

async function medirFonte(page) {
  await page.emulateMedia({ media: "print" });
  return page.evaluate(() => {
    const bloco = document.querySelectorAll("#termos-impressao .tp__assinatura")[1];
    const texto = bloco.querySelector(".assin-fonte__texto");
    const r = texto.getBoundingClientRect();
    const b = bloco.getBoundingClientRect();
    return {
      marcador: bloco.querySelector("[data-baseline]").getBoundingClientRect().top,
      linha: b.top,
      esquerda: r.left - b.left,
      direita: b.right - r.right,
      fundo: getComputedStyle(texto).backgroundColor,
      fonte: getComputedStyle(texto).fontFamily,
      tamanho: parseFloat(getComputedStyle(texto).fontSize),
      imagens: document.querySelectorAll("#termos-impressao img").length,
      colaborador: document.querySelectorAll("#termos-impressao .tp__assinatura")[0].querySelectorAll(".assin-fonte").length,
      // Tinta no tamanho final (canvas), somada à posição do span: os floreios passam do avanço.
      tinta: (() => {
        const css = getComputedStyle(texto);
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.font = `${css.fontSize} ${css.fontFamily}`;
        const med = ctx.measureText(texto.textContent);
        const col = document.querySelectorAll("#termos-impressao .tp__assinatura")[0].getBoundingClientRect();
        return { esquerda: r.left - med.actualBoundingBoxLeft - b.left, direita: b.right - (r.left + med.actualBoundingBoxRight), colaboradorDireita: col.right, blocoEsquerda: b.left };
      })(),
    };
  });
}

for (const fonte of FONTES) {
  test(`PDF com assinatura em fonte ${fonte}: base das letras na linha do técnico e sem pedir o SVG`, async ({ page }) => {
    const pedidos = [];
    page.on("request", req => { if (/\/api\/assinatura-tecnico/.test(req.url()) || (req.url().includes("/api/config/local/assinatura") && req.method() !== "GET")) pedidos.push(req.method() + " " + req.url()); });
    await rotaConfigAssinatura(page, { origem: "fonte", nome: NOME_SINTETICO, fonte });
    await page.setViewportSize({ width: 794, height: 1123 });
    await abrirTermos(page);
    const impressao = await gerarPdf(page, "entrega");
    expect(impressao.imagens).toEqual([]);
    expect(impressao.assinaturaTexto).toEqual([{ familia: FAMILIAS[fonte], tamanho: expect.any(Number), carregada: true, tag: "SPAN" }]);
    const m = await medirFonte(page);
    expect(m.fonte).toContain(FAMILIAS[fonte]);
    expect(Math.abs(m.marcador - m.linha)).toBeLessThanOrEqual(1);
    expect(m.fundo).toBe("rgba(0, 0, 0, 0)");
    expect(m.colaborador).toBe(0);
    expect(pedidos).toEqual([]);
  });
}

for (const fonte of FONTES) {
  test(`PDF com nome longo (60 caracteres) em ${fonte}: caixa e tinta ficam na coluna do técnico, nos dois termos`, async ({ page }) => {
    expect(NOME_LONGO).toHaveLength(60);
    await rotaConfigAssinatura(page, { origem: "fonte", nome: NOME_LONGO, fonte });
    await page.setViewportSize({ width: 794, height: 1123 });
    await abrirTermos(page);
    for (const termo of ["entrega", "devolucao"]) {
      await page.emulateMedia({ media: "screen" });
      const impressao = await gerarPdf(page, termo);
      expect(impressao.assinaturaTexto[0].carregada, termo).toBe(true);
      const m = await medirFonte(page);
      expect(m.esquerda, termo).toBeGreaterThanOrEqual(0);
      expect(m.direita, termo).toBeGreaterThanOrEqual(0);
      expect(m.tinta.esquerda, termo).toBeGreaterThanOrEqual(-0.5); // tinta dentro da coluna do técnico
      expect(m.tinta.direita, termo).toBeGreaterThanOrEqual(-0.5);
      expect(m.tinta.blocoEsquerda, termo).toBeGreaterThanOrEqual(m.tinta.colaboradorDireita - 0.5); // sem invadir o colaborador
      expect(Math.abs(m.marcador - m.linha), termo).toBeLessThanOrEqual(1.5); // tamanho reduzido fica fracionário
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
      await page.evaluate(() => { window.__impressoes = []; });
    }
  });
}

test("PDF com fonte que não carrega a tempo imprime assim mesmo com a fonte substituta", async ({ page }) => {
  await rotaConfigAssinatura(page, { origem: "fonte", nome: NOME_SINTETICO, fonte: "alex-brush" });
  await page.route("**/static/vendor/fonts/alex-brush-*", async route => {
    await new Promise(resolve => setTimeout(resolve, 6000)); // bem acima do prazo de 3 s: esperar a fonte estoura o limite abaixo
    await route.abort().catch(() => {});
  });
  await page.setViewportSize({ width: 794, height: 1123 });
  await abrirTermos(page);
  // Tempo do clique em "Gerar PDF" até window.print, medido na página (o preenchimento dos campos e o CI lento ficam de fora).
  await page.evaluate(() => {
    document.addEventListener("click", evento => { if (evento.target.closest("button")?.textContent.includes("Gerar PDF")) window.__cliqueEm = performance.now(); }, true);
  });
  const impressao = await gerarPdf(page, "devolucao");
  const espera = await page.evaluate(() => window.__impressaoEm - window.__cliqueEm);
  expect(espera).toBeLessThan(2800); // ~1,5 s de espera máxima pela fonte; o prazo único é 3 s
  expect(impressao.blocos).toBe(2);
  const m = await medirFonte(page);
  expect(m.direita).toBeGreaterThanOrEqual(0);
  expect(Math.abs(m.marcador - m.linha)).toBeLessThanOrEqual(1);
});

// Prazo único de 3 s (do clique) para a configuração mais a imagem ou a fonte; falha ou demora cai no modo imagem.
test("configuração da assinatura que responde 500 imprime em modo imagem, sem assinatura em texto", async ({ page }) => {
  await page.route("**/api/config/local/assinatura", route => route.fulfill({ status: 500, json: { detail: "falhou", codigo: "teste" } }));
  await page.route("**/api/assinatura-tecnico", route => route.fulfill({ status: 200, contentType: "image/svg+xml", body: SVG_FALSO }));
  await abrirTermos(page);
  const impressao = await gerarPdf(page, "entrega");
  expect(impressao.imagens).toEqual([{ bloco: 1, rotulo: "Assinatura do técnico responsável", carregada: true, alt: "", classe: "tp__assinatura-img" }]);
  expect(impressao.assinaturaTexto).toEqual([]);
});

test("configuração da assinatura que não responde imprime dentro do prazo, sem assinatura em texto", async ({ page }) => {
  const pedidos = [];
  await page.route("**/api/config/local/assinatura", async route => {
    pedidos.push(Date.now());
    await new Promise(resolve => setTimeout(resolve, 5000));
    await route.abort().catch(() => {});
  });
  await page.route("**/api/assinatura-tecnico", route => route.fulfill({ status: 200, contentType: "image/svg+xml", body: SVG_FALSO }));
  await abrirTermos(page);
  await interceptarImpressao(page);
  await page.locator("#termos-entrega-serie-entregue").fill("brj54925dn");
  await page.locator("#termos-entrega-nome").fill("Janaina do Rocio Santos Rocha");
  await page.evaluate(() => {
    const original = window.print;
    window.print = () => { window.__tPrint = performance.now(); original(); };
    document.addEventListener("click", () => { window.__tClique = performance.now(); }, { capture: true, once: true });
  });
  await page.locator("#termos-painel-entrega").getByRole("button", { name: "Gerar PDF" }).click();
  await esperarImpressao(page);
  const tempo = await page.evaluate(() => window.__tPrint - window.__tClique);
  expect(tempo).toBeLessThan(3500);
  expect(tempo).toBeGreaterThanOrEqual(2800); // esgotou o prazo de 3 s: não imprimiu antes da hora
  const [impressao] = await impressoes(page);
  expect(impressao.assinaturaTexto).toEqual([]);
  expect(impressao.blocos).toBe(2);
  expect(pedidos).toHaveLength(1);
});

for (const status of [404, 422]) {
  test(`PDF sai sem imagem quando a assinatura responde ${status}`, async ({ page }) => {
    await page.route("**/api/assinatura-tecnico", route => route.fulfill({ status, json: { detail: "sem assinatura", codigo: "teste" } }));
    await abrirTermos(page);
    for (const termo of ["entrega", "devolucao"]) {
      const impressao = await gerarPdf(page, termo);
      expect(impressao.folhaFilhos, termo).toBeGreaterThan(0);
      expect(impressao.blocos, termo).toBe(2);
      expect(impressao.imagens, termo).toEqual([]);
      await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    }
  });
}

test("PDF sai sem imagem quando a assinatura demora mais de 3 s", async ({ page }) => {
  await page.route("**/api/assinatura-tecnico", async route => {
    await new Promise(resolve => setTimeout(resolve, 4500));
    await route.abort().catch(() => {});
  });
  await abrirTermos(page);
  const inicio = Date.now();
  const impressao = await gerarPdf(page, "entrega");
  expect(Date.now() - inicio).toBeGreaterThanOrEqual(2800);
  expect(impressao.imagens).toEqual([]);
});

test("segundo clique em Gerar PDF durante o carregamento da assinatura é ignorado", async ({ page }) => {
  let pedidos = 0;
  await page.route("**/api/assinatura-tecnico", async route => {
    pedidos += 1;
    await new Promise(resolve => setTimeout(resolve, 600));
    await route.fulfill({ status: 200, contentType: "image/svg+xml", body: SVG_FALSO });
  });
  await abrirTermos(page);
  await interceptarImpressao(page);
  await page.locator("#termos-entrega-serie-entregue").fill("brj54925dn");
  await page.locator("#termos-entrega-nome").fill("Janaina do Rocio Santos Rocha");
  await page.locator("#termos-painel-entrega").getByRole("button", { name: "Gerar PDF" }).dblclick();
  await esperarImpressao(page);
  await page.waitForTimeout(400);
  expect(await impressoes(page)).toHaveLength(1);
  expect(pedidos).toBe(1);
});

test("Limpar pede confirmação e só apaga o termo ao confirmar, voltando itens para Neutro", async ({ page }) => {
  await abrirTermos(page);
  const nome = page.locator("#termos-entrega-nome");
  const serie = page.locator("#termos-entrega-serie-entregue");
  const obs = page.locator("#termos-entrega-obs");
  await nome.fill("Maria Silva");
  await serie.fill("ABC123");
  await obs.fill("Sem avarias.");
  await page.locator("#termos-entrega-item-01-nao").check();
  await page.locator("#termos-entrega-item-02-sim").check();

  const limpar = page.locator("#termos-painel-entrega").getByRole("button", { name: "Limpar" });
  await limpar.click();
  await expect(page.locator("#titulo-confirmar-acao")).toHaveText("Limpar o termo?");
  await page.locator("#btn-confirmar-acao-cancelar").click();
  await expect(nome).toHaveValue("Maria Silva");
  await expect(page.locator("#termos-entrega-item-01-nao")).toBeChecked();
  await expect(page.locator("#termos-entrega-item-02-sim")).toBeChecked();

  await limpar.click();
  await expect(page.locator("#titulo-confirmar-acao")).toHaveText("Limpar o termo?");
  await page.locator("#btn-confirmar-acao-ok").click();
  await expect(nome).toHaveValue("");
  await expect(serie).toHaveValue("");
  await expect(obs).toHaveValue("");
  // Limpar volta ao padrão do termo novo: os 11 itens em Neutro (sem seleção Sim/Não).
  await expect(page.locator('#termos-form-entrega input[value=""]:checked')).toHaveCount(11);
  await expect(page.locator('#termos-form-entrega input[value="sim"]:checked')).toHaveCount(0);
  await expect(page.locator('#termos-form-entrega input[value="nao"]:checked')).toHaveCount(0);
});

test("termo novo abre com os 11 itens em Neutro nos dois termos e sai neutro no PDF", async ({ page }) => {
  await abrirTermos(page);
  for (const termo of ["entrega", "devolucao"]) {
    await expect(page.locator(`#termos-form-${termo} input[value=""]:checked`)).toHaveCount(11);
    await expect(page.locator(`#termos-form-${termo} input[value="sim"]:checked`)).toHaveCount(0);
    await expect(page.locator(`#termos-form-${termo} input[value="nao"]:checked`)).toHaveCount(0);
  }
  const impressao = await gerarPdf(page, "entrega");
  expect(impressao.marcas).toHaveLength(11);
  impressao.marcas.forEach(m => expect(m).toBe("[ ] Sim   [ ] Não"));
  expect(impressao.respostas).toEqual(Array(11).fill(null));
});

test("Marcar todos como Sim marca os 11 itens nos dois termos e reflete no PDF", async ({ page }) => {
  await abrirTermos(page);
  for (const termo of ["entrega", "devolucao"]) {
    if (termo === "devolucao") await page.getByRole("tab", { name: "Termo Devolução" }).click();
    await page.locator(`#termos-${termo}-item-03-nao`).check();
    await page.locator(`#termos-${termo}-todos-sim`).click();
    await expect(page.locator(`#termos-form-${termo} input[value="sim"]:checked`)).toHaveCount(11);
    await expect(page.locator(`#termos-form-${termo} input[value="nao"]:checked`)).toHaveCount(0);
    await expect(page.locator(`#termos-form-${termo} input[value=""]:checked`)).toHaveCount(0);
  }
  const impressao = await gerarPdf(page, "devolucao");
  expect(impressao.marcas).toHaveLength(11);
  impressao.marcas.forEach(m => expect(m).toBe("[X] Sim   [ ] Não"));
  expect(impressao.respostas).toEqual(Array(11).fill("sim"));
});

test("marcar item como Sim ou Não e depois clicar em Neutro volta para neutro e reflete na folha/PDF", async ({ page }) => {
  await abrirTermos(page);
  await page.locator("#termos-entrega-item-01-sim").check();
  await page.locator("#termos-entrega-item-04-nao").check();
  await expect(page.locator("#termos-entrega-item-01-sim")).toBeChecked();
  await expect(page.locator("#termos-entrega-item-04-nao")).toBeChecked();

  // Volta o item 01 (que estava Sim) para Neutro; o item 04 permanece Não.
  await page.locator("#termos-entrega-item-01-neutro").check();
  await expect(page.locator("#termos-entrega-item-01-neutro")).toBeChecked();

  let impressao = await gerarPdf(page, "entrega");
  expect(impressao.marcas[0]).toBe("[ ] Sim   [ ] Não");
  expect(impressao.respostas[0]).toBeNull();
  expect(impressao.marcas[3]).toBe("[ ] Sim   [X] Não");
  expect(impressao.respostas[3]).toBe("nao");

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));

  // Volta o item 04 (que estava Não) para Neutro e confirma na folha/PDF.
  await page.locator("#termos-entrega-item-04-neutro").check();
  await expect(page.locator("#termos-entrega-item-04-neutro")).toBeChecked();

  impressao = await gerarPdf(page, "entrega");
  expect(impressao.marcas).toHaveLength(11);
  impressao.marcas.forEach(m => expect(m).toBe("[ ] Sim   [ ] Não"));
  expect(impressao.respostas).toEqual(Array(11).fill(null));
});

test("os dois termos cabem em 320px sem rolagem horizontal", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await abrirTermos(page);
  for (const aba of ["Termo Entrega", "Termo Devolução"]) {
    await page.getByRole("tab", { name: aba }).click();
    const medidas = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      documento: document.documentElement.scrollWidth,
      corpo: document.body.scrollWidth,
      painel: document.getElementById("cockpit-tool-panels").scrollWidth,
      painelVisivel: document.getElementById("cockpit-tool-panels").clientWidth,
    }));
    expect(medidas.documento, aba).toBeLessThanOrEqual(medidas.viewport);
    expect(medidas.corpo, aba).toBeLessThanOrEqual(medidas.viewport);
    expect(medidas.painel, aba).toBeLessThanOrEqual(medidas.painelVisivel);
  }
});

test("buscar a série na Home preenche nome, modelo, série e Notebook = Sim nos dois termos", async ({ page }) => {
  // Equipamento fictício: a resposta da API é simulada, nenhum dado real entra no teste.
  await page.route("**/api/equipamento/TERMO123", route => route.fulfill({
    json: { serial: "TERMO123", modelo: "HP 640 G11", nome_pessoa: "Maria Teste", tipo: "Notebook" },
  }));
  await page.goto("/");
  await page.locator("#input-serial").fill("TERMO123");
  await page.locator("#input-serial").press("Enter");
  await expect(page.locator("#card-serial")).toHaveText("TERMO123");

  await abrirTermos(page, { navegar: false });
  const entrega = page.locator("#termos-form-entrega");
  await expect(entrega.locator('[name="nome"]')).toHaveValue("Maria Teste");
  await expect(entrega.locator('[name="modelo_entregue"]')).toHaveValue("HP 640 G11");
  await expect(entrega.locator('[name="serie_entregue"]')).toHaveValue("TERMO123");
  await expect(entrega.locator('[name="modelo_anterior"]')).toHaveValue("");
  await expect(entrega.locator('input[name="item-02"][value="sim"]')).toBeChecked();
  await expect(entrega.locator('input[name="item-01"][value=""]')).toBeChecked();

  const devolucao = page.locator("#termos-form-devolucao");
  await expect(devolucao.locator('[name="nome"]')).toHaveValue("Maria Teste");
  await expect(devolucao.locator('[name="modelo"]')).toHaveValue("HP 640 G11");
  await expect(devolucao.locator('[name="serie"]')).toHaveValue("TERMO123");
  await expect(devolucao.locator('input[name="item-02"][value="sim"]')).toBeChecked();
  await expect(devolucao.locator('input[name="item-01"][value=""]')).toBeChecked();
  // Os campos preenchidos pela Home continuam editáveis (pedido do usuário de 10/11/2026).
  await page.getByRole("tab", { name: "Termo Devolução" }).click();
  await devolucao.locator('[name="modelo"]').fill("Modelo Editado");
  await expect(devolucao.locator('[name="modelo"]')).toHaveValue("Modelo Editado");
  await devolucao.locator('input[name="item-02"][value="nao"]').check();
  await expect(devolucao.locator('input[name="item-02"][value="nao"]')).toBeChecked();
});
