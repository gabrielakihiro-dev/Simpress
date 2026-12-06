const path = require("node:path");
const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;

// Chave só para o teste: depois de enviada, nunca pode aparecer na tela.
const CHAVE_DIGITADA = "chave-ficticia-e2e-9876";

function prontidao(configuracaoLocal) {
  const status = { available: true, state: "ready" };
  const arquivo = { ...status, reason: "OK", file: "arquivo-sintetico.xlsx" };
  return {
    backend: "files",
    functions: Object.fromEntries(["consulta_equipamentos", "geracao_transferencia", "comparacao_atualizacao_inventarios",
      "exportacao_equipamentos", "acompanhamento_chamados"].map(chave => [chave, status])),
    files: Object.fromEntries(["inventario_equipamentos", "inventario_detalhes_atualizacao", "inventario_endpoint",
      "template_transferencia", "modelo_exportacao", "historico_chamados"].map(chave => [chave, arquivo])),
    configuracao_local: configuracaoLocal,
  };
}

// Servidor falso com estado: o mesmo contrato de routers/configuracao_local.py, só com dados fictícios.
function criarServidor() {
  const estado = {
    contas: { conta_simpress: "pessoa@exemplo.invalid", conta_sebrae: "", usuario_endpoint: "usuario.exemplo" },
    outlook: { conta_simpress: true, conta_sebrae: false },
    dashboard: "https://exemplo.invalid/pasta",
    chaves: { openrouter: "", deepseek: "" },
    cliente: { contrato: "10101", cnpj_faturamento: "11.222.333/0001-81", series_sebrae_fora: [] },
    assinatura: { origem: "imagem", nome: "", fonte: "herr-von-muellerhoff" },
    rejeitarAssinatura: "",
    requisicoes: [],
  };
  const rotulos = { conta_simpress: "Conta Simpress (e-mail)", conta_sebrae: "Conta Sebrae (e-mail)" };
  const usos = { conta_simpress: "Dashboard, UX Simpress, Oracle", conta_sebrae: "SoftExpert" };
  const final = chave => (chave ? `…${chave.slice(-4)}` : "");
  const assistente = () => Object.fromEntries(Object.entries(estado.chaves).map(([id, chave]) => [id,
    { configurada: Boolean(chave), final: final(chave), fonte: chave ? "arquivo" : "" }]));
  const status = () => {
    const faltando = [...Object.keys(rotulos).filter(id => !estado.contas[id]).map(id => rotulos[id]),
      ...(estado.dashboard ? [] : ["Link da pasta do Dashboard (SharePoint)"])];
    return {
      state: faltando.length ? "pending" : "ready", faltando, reason: faltando.length ? `Falta: ${faltando.join(", ")}` : "",
      assistente_ia: Object.values(estado.chaves).some(Boolean),
    };
  };
  const conta = (id, extra) => ({
    id, rotulo: rotulos[id], placeholder: "nome@exemplo.invalid", usado_para: usos[id], ajuda: `Usada para: ${usos[id]}`,
    tipo: "email", valor: estado.contas[id], fonte: estado.contas[id] ? "arquivo" : "", somente_leitura: false,
    usar_no_outlook: estado.outlook[id], valido: true, ...extra,
  });
  const leitura = () => ({
    status: status(),
    contas: [
      conta("conta_simpress"), conta("conta_sebrae"),
      {
        id: "usuario_endpoint", rotulo: "Usuário do Endpoint Central (login, sem domínio)", placeholder: "nome.usuario", usado_para: "Endpoint Central",
        ajuda: "Usada para: Endpoint Central", tipo: "usuario", valor: estado.contas.usuario_endpoint, fonte: "ambiente",
        somente_leitura: true, usar_no_outlook: null, valido: true,
      },
    ],
    links: [{
      chave: "dashboard_pasta_url", rotulo: "Link da pasta do Dashboard (SharePoint)", placeholder: "https://exemplo.invalid/sites/pasta-do-dashboard", usado_para: "Dashboard",
      ajuda: "Usado para: Dashboard", obrigatorio: true, valor: estado.dashboard, fonte: estado.dashboard ? "arquivo" : "",
      somente_leitura: false, valido: true,
    }],
    contas_arquivo_invalido: false,
    cliente: { configurado: true, arquivo_invalido: false, valido: true },
    assistente: assistente(),
  });
  return { estado, status, leitura, assistente };
}

async function simularApi(page) {
  const servidor = criarServidor();
  const { estado } = servidor;
  const registrar = route => {
    const requisicao = route.request();
    estado.requisicoes.push({ metodo: requisicao.method(), url: new URL(requisicao.url()).pathname, corpo: requisicao.postDataJSON?.() ?? null });
  };
  await page.route("**/api/prontidao", route => route.fulfill({ json: prontidao(servidor.status()) }));
  await page.route("**/api/config/local", route => route.fulfill({ json: servidor.leitura() }));
  await page.route("**/api/config/local/contas", route => {
    registrar(route);
    const corpo = route.request().postDataJSON();
    ["conta_simpress", "conta_sebrae"].forEach(id => {
      if (corpo[id]) estado.contas[id] = corpo[id];
      estado.outlook[id] = Boolean(corpo[id.replace("conta_", "usar_no_outlook_")]);
    });
    if (corpo.links?.dashboard_pasta_url) estado.dashboard = corpo.links.dashboard_pasta_url;
    return route.fulfill({ json: servidor.leitura() });
  });
  await page.route("**/api/config/local/assistente", route => {
    registrar(route);
    const corpo = route.request().postDataJSON();
    ["openrouter", "deepseek"].forEach(id => { if (corpo[`${id}_api_key`]) estado.chaves[id] = corpo[`${id}_api_key`]; });
    return route.fulfill({ json: servidor.assistente() });
  });
  await page.route("**/api/config/local/assistente/*", route => {
    registrar(route);
    estado.chaves[new URL(route.request().url()).pathname.split("/").pop()] = "";
    return route.fulfill({ json: servidor.assistente() });
  });
  await page.route("**/api/config/local/assinatura", route => {
    if (route.request().method() === "PUT") {
      registrar(route);
      if (estado.rejeitarAssinatura) return route.fulfill({ status: 422, json: { detail: estado.rejeitarAssinatura } });
      Object.assign(estado.assinatura, route.request().postDataJSON());
    }
    return route.fulfill({ json: estado.assinatura });
  });
  await page.route("**/api/config/cliente", route => {
    if (route.request().method() === "PUT") {
      registrar(route);
      Object.assign(estado.cliente, route.request().postDataJSON());
    }
    return route.fulfill({ json: { ...estado.cliente, cliente_fontes: {}, cliente_configurado: true } });
  });
  return servidor;
}

async function abrirPainelDeProntidao(page) {
  await expect(page.locator("#readiness-panel")).toHaveAttribute("aria-busy", "false");
  const alternar = page.locator("#cockpit-bar-status-toggle");
  if ((await alternar.isVisible()) && (await alternar.getAttribute("aria-expanded")) !== "true") await alternar.click();
  const painel = page.locator("#readiness-panel");
  if ((await painel.getAttribute("open")) === null) await painel.locator(":scope > summary").click();
  await expect(page.locator("#readiness-configuracao-local")).toBeVisible();
}

const semRolagemHorizontal = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("Configuração local: pendente lista o que falta, salvar deixa Em dia e a chave some do campo", async ({ page }) => {
  test.setTimeout(45_000);
  const erros = [];
  page.on("pageerror", erro => erros.push(erro.message));
  const servidor = await simularApi(page);
  await page.goto("/");
  await abrirPainelDeProntidao(page);

  const cartao = page.locator("#readiness-configuracao-local");
  await expect(cartao).toContainText("Pendente · Falta: Conta Sebrae (e-mail)");
  await expect(cartao).toContainText("Assistente sem IA");
  const itens = await page.locator("#readiness-details-content [data-pendencia]").count();
  const prontos = () => page.locator('#readiness-details-content [data-pendencia][data-status="ok"]').count();
  const prontosAntes = await prontos();
  await expect(page.locator("#ckp-progresso-texto")).toHaveText(`${prontosAntes} de ${itens}`);

  await cartao.getByRole("button", { name: "Configurar contas, links e dados do cliente" }).click();
  const modal = page.getByRole("dialog", { name: "Configuração local" });
  await expect(modal).toBeVisible();
  await expect(page.locator("#cfg-local-conta-conta_sebrae")).toHaveAttribute("placeholder", "nome@exemplo.invalid");
  await expect(page.locator("#cfg-local-conta-conta_simpress-ajuda")).toHaveText("Usada para: Dashboard, UX Simpress, Oracle");
  await expect(page.locator("#cfg-local-outlook-conta_simpress")).toBeChecked();
  await expect(page.locator("#cfg-local-outlook-conta_sebrae")).not.toBeChecked();
  await expect(page.locator("#cfg-local-conta-usuario_endpoint")).toHaveJSProperty("readOnly", true);
  await expect(page.locator("#cfg-local-conta-usuario_endpoint-ambiente")).toHaveText("Definido por variável de ambiente");
  await expect(modal).toContainText("Senha e MFA você digita no Chrome de automação.");
  await expect(page.locator("#cfg-local-link-dashboard_pasta_url")).toHaveValue("https://exemplo.invalid/pasta");
  await expect(page.locator("#cfg-local-contrato")).toHaveValue("10101");
  await expect(page.locator("#cfg-local-chave-openrouter")).toHaveValue("");
  await expect(page.locator("#cfg-local-chaves").getByRole("button", { name: "Remover chave do OpenRouter" })).toHaveCount(0);
  const auditoria = await new AxeBuilder({ page }).include("#modal-configuracao-local")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(auditoria.violations.map(violacao => violacao.id)).toEqual([]);
  expect(await semRolagemHorizontal(page)).toBe(true);

  await page.locator("#cfg-local-conta-conta_sebrae").fill("equipe@exemplo.invalid");
  await page.locator("#cfg-local-outlook-conta_sebrae").check();
  await page.locator("#cfg-local-salvar-contas").click();
  await expect(page.locator("#cfg-local-status-contas")).toHaveText("Contas salvas.");
  await expect(cartao).toContainText("Em dia");
  await expect(cartao).toContainText("Assistente sem IA");
  expect(await prontos()).toBe(prontosAntes + 1);
  await expect(page.locator("#ckp-progresso-texto")).toHaveText(`${prontosAntes + 1} de ${itens}`);
  const gravacaoContas = servidor.estado.requisicoes.find(requisicao => requisicao.url === "/api/config/local/contas");
  expect(gravacaoContas.corpo).toMatchObject({
    conta_simpress: "pessoa@exemplo.invalid", conta_sebrae: "equipe@exemplo.invalid", usuario_endpoint: "",
    usar_no_outlook_simpress: true, usar_no_outlook_sebrae: true, links: {},
  });

  await page.locator("#cfg-local-chave-openrouter").fill(CHAVE_DIGITADA);
  await page.locator("#cfg-local-salvar-assistente").click();
  await expect(page.locator("#cfg-local-status-assistente")).toHaveText("Chave salva.");
  expect(servidor.estado.requisicoes.find(requisicao => requisicao.url === "/api/config/local/assistente").corpo)
    .toEqual({ openrouter_api_key: CHAVE_DIGITADA });
  await expect(page.locator("#cfg-local-chave-openrouter")).toHaveValue("");
  await expect(page.locator("#cfg-local-chave-openrouter")).toHaveAttribute("placeholder", "…9876");
  await expect(page.locator("body")).not.toContainText(CHAVE_DIGITADA);
  await expect(cartao).not.toContainText("Assistente sem IA");
  await expect(page.locator("#cfg-local-chaves").getByRole("button", { name: "Remover chave do OpenRouter" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await expect(page.locator("#btn-configuracao-local")).toBeFocused();
  expect(await semRolagemHorizontal(page)).toBe(true);
  expect(erros).toEqual([]);
});

test("Configuração local: dados do cliente validam antes de enviar e Remover chave pede confirmação", async ({ page }) => {
  test.setTimeout(45_000);
  const servidor = await simularApi(page);
  servidor.estado.chaves.deepseek = CHAVE_DIGITADA;
  await page.goto("/");
  await abrirPainelDeProntidao(page);
  await page.locator("#btn-configuracao-local").click();
  await expect(page.getByRole("dialog", { name: "Configuração local" })).toBeVisible();

  await page.locator("#cfg-local-cnpj").fill("11222333000181");
  await page.locator("#cfg-local-salvar-cliente").click();
  await expect(page.locator("#cfg-local-status-cliente")).toHaveText('Informe o "CNPJ de faturamento" no formato 00.000.000/0000-00.');
  await expect(page.locator("#cfg-local-cnpj")).toBeFocused();
  expect(servidor.estado.requisicoes).toEqual([]);

  await page.locator("#cfg-local-cnpj").fill("11.222.333/0001-81");
  await page.locator("#cfg-local-series").fill("SERIE001\nSERIE002");
  await page.locator("#cfg-local-salvar-cliente").click();
  await expect(page.locator("#cfg-local-status-cliente")).toHaveText("Dados do cliente salvos.");
  await expect(page.locator("#cfg-local-salvar-cliente")).toBeFocused();
  expect(servidor.estado.requisicoes.at(-1)).toMatchObject({
    metodo: "PUT", url: "/api/config/cliente",
    corpo: { contrato: "10101", cnpj_faturamento: "11.222.333/0001-81", series_sebrae_fora: ["SERIE001", "SERIE002"] },
  });

  const remover = page.locator("#cfg-local-chaves").getByRole("button", { name: "Remover chave do DeepSeek" });
  await remover.click();
  const confirmacao = page.getByRole("alertdialog", { name: "Remover chave?" });
  await expect(confirmacao).toBeVisible();
  await confirmacao.getByRole("button", { name: "Cancelar" }).click();
  await expect(confirmacao).toBeHidden();
  expect(servidor.estado.requisicoes.some(requisicao => requisicao.metodo === "DELETE")).toBe(false);

  await remover.click();
  await confirmacao.getByRole("button", { name: "Remover chave" }).click();
  await expect(page.locator("#cfg-local-status-assistente")).toHaveText("Chave do DeepSeek removida.");
  await expect(page.locator("#cfg-local-chave-deepseek")).toHaveAttribute("placeholder", "Não configurada");
  expect(servidor.estado.requisicoes.at(-1)).toMatchObject({ metodo: "DELETE", url: "/api/config/local/assistente/deepseek" });
});

const FONTES_ASSINATURA = [
  ["herr-von-muellerhoff", "Herr Von Muellerhoff"], ["mrs-saint-delafield", "Mrs Saint Delafield"], ["great-vibes", "Great Vibes"],
  ["alex-brush", "Alex Brush"], ["homemade-apple", "Homemade Apple"],
];

test("Configuração local: assinatura do técnico mostra 5 prévias, escolhe a fonte por setas e salva; 422 mostra a mensagem", async ({ page }) => {
  test.setTimeout(45_000);
  const servidor = await simularApi(page);
  await page.goto("/");
  await abrirPainelDeProntidao(page);
  await page.locator("#btn-configuracao-local").click();
  await expect(page.getByRole("dialog", { name: "Configuração local" })).toBeVisible();

  const secao = page.locator("#cfg-local-secao-assinatura");
  await expect(secao.getByRole("heading", { name: "Assinatura do técnico" })).toBeVisible();
  const nome = page.getByLabel("Nome completo do técnico");
  await expect(nome).toHaveAttribute("maxlength", "60");
  await expect(secao.getByRole("radio", { name: "Imagem" })).toBeChecked();
  const cartoes = secao.getByRole("radio", { name: /^(Herr|Mrs|Great|Alex|Homemade)/ });
  await expect(cartoes).toHaveCount(5);
  // Sem nome digitado, a prévia é um texto genérico, nunca um nome real.
  await expect(secao.locator(".assin-fonte__texto")).toHaveText(Array(5).fill("Seu nome"));

  await nome.fill("Lucas Almeida dos Santos");
  await expect(secao.locator(".assin-fonte__texto")).toHaveText(Array(5).fill("Lucas Almeida dos Santos"));
  for (const [id, familia] of FONTES_ASSINATURA) {
    const cartao = secao.locator(`[data-fonte="${id}"]`);
    await expect(cartao).toHaveAttribute("aria-label", familia);
    expect(await cartao.evaluate(no => no.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    expect(await cartao.locator(".assin-fonte").evaluate(no => getComputedStyle(no).fontFamily)).toContain(familia);
  }
  // Base das letras apoiada na linha azul (±1 px), em cada cartão.
  for (const [id] of FONTES_ASSINATURA) {
    const dif = await secao.locator(`[data-fonte="${id}"]`).evaluate(no => no.querySelector("[data-baseline]").getBoundingClientRect().top
      - no.querySelector(".ckp-assin__linha").getBoundingClientRect().top);
    expect(Math.abs(dif), id).toBeLessThanOrEqual(1);
  }

  // Escolher uma fonte (clique ou teclado) troca a origem para Fonte; o rádio Imagem continua permitindo voltar.
  const origemFonte = secao.getByRole("radio", { name: "Fonte", exact: true });
  const origemImagem = secao.getByRole("radio", { name: "Imagem" });
  const primeiro = secao.locator('[data-fonte="herr-von-muellerhoff"]');
  await expect(origemImagem).toBeChecked();
  await primeiro.click();
  await expect(origemFonte).toBeChecked();
  await origemImagem.check();
  await expect(origemImagem).toBeChecked();
  await primeiro.focus();
  await page.keyboard.press("ArrowRight");
  await expect(origemFonte).toBeChecked();
  await page.keyboard.press("ArrowLeft");
  await expect(primeiro).toHaveAttribute("aria-checked", "true");
  await primeiro.focus();
  await expect(primeiro).toHaveAttribute("aria-checked", "true");
  await expect(primeiro).toContainText("Selecionada como padrão");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const terceiro = secao.locator('[data-fonte="great-vibes"]');
  await expect(terceiro).toBeFocused();
  await expect(terceiro).toHaveAttribute("aria-checked", "true");
  await expect(primeiro).toHaveAttribute("aria-checked", "false");
  await expect(primeiro).toContainText("Clique para escolher");
  await page.keyboard.press("ArrowLeft");
  await expect(secao.locator('[data-fonte="mrs-saint-delafield"]')).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(secao.locator('[data-fonte="homemade-apple"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("End");
  await expect(secao.locator('[data-fonte="homemade-apple"]')).toBeFocused();
  await expect(secao.locator('[data-fonte="homemade-apple"]')).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Home");
  await expect(primeiro).toBeFocused();
  await expect(primeiro).toHaveAttribute("aria-checked", "true");
  await secao.locator('[data-fonte="alex-brush"]').click();

  await page.locator("#cfg-local-salvar-assinatura").click();
  await expect(page.locator("#cfg-local-status-assinatura")).toHaveText("Assinatura do técnico salva.");
  const puts = () => servidor.estado.requisicoes.filter(r => r.url === "/api/config/local/assinatura" && r.metodo === "PUT");
  expect(puts().map(r => r.corpo)).toEqual([{ origem: "fonte", nome: "Lucas Almeida dos Santos", fonte: "alex-brush" }]);

  servidor.estado.rejeitarAssinatura = "O nome da assinatura não pode ter caracteres de controle.";
  await page.locator("#cfg-local-salvar-assinatura").click();
  await expect(page.locator("#cfg-local-status-assinatura")).toHaveText(servidor.estado.rejeitarAssinatura);
  await expect(page.locator("#cfg-local-status-assinatura")).toHaveAttribute("data-status", "erro");
  expect(puts()).toHaveLength(2);

  // Origem fonte sem nome: a tela avisa antes de enviar.
  await nome.fill("");
  await page.locator("#cfg-local-salvar-assinatura").click();
  await expect(page.locator("#cfg-local-status-assinatura")).toHaveText("Informe o nome completo do técnico.");
  expect(puts()).toHaveLength(2);

  const auditoria = await new AxeBuilder({ page }).include("#cfg-local-secao-assinatura")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(auditoria.violations.map(violacao => violacao.id)).toEqual([]);
});

test("Configuração local: o modal não gera rolagem horizontal de 320 a 2560 px nos dois temas", async ({ page }) => {
  test.setTimeout(60_000);
  await simularApi(page);
  await page.goto("/");
  await abrirPainelDeProntidao(page);
  for (const tema of ["light", "dark"]) {
    await page.locator("html").evaluate((raiz, valor) => { raiz.dataset.theme = valor; }, tema);
    for (const largura of [320, 390, 768, 1366, 2560]) {
      await page.setViewportSize({ width: largura, height: 900 });
      await page.locator("#btn-configuracao-local").click();
      const modal = page.getByRole("dialog", { name: "Configuração local" });
      await expect(modal).toBeVisible();
      expect(await semRolagemHorizontal(page), `${tema} ${largura}px: página`).toBe(true);
      expect(await page.locator("#cfg-local-corpo").evaluate(corpo => corpo.scrollWidth <= corpo.clientWidth), `${tema} ${largura}px: corpo do modal`).toBe(true);
      await page.keyboard.press("Escape");
      await expect(modal).toBeHidden();
      await expect(page.locator("#btn-configuracao-local")).toBeFocused();
    }
  }
});

// Capturas sob demanda: SIMPRESS_CAPTURAS_DIR=<pasta fora de static/> npx playwright test tests/e2e/configuracao-local.spec.cjs
test("Configuração local: capturas do painel e do modal nos temas claro e escuro", async ({ page }, testInfo) => {
  test.skip(!process.env.SIMPRESS_CAPTURAS_DIR, "Defina SIMPRESS_CAPTURAS_DIR para salvar as capturas.");
  test.setTimeout(60_000);
  const pasta = process.env.SIMPRESS_CAPTURAS_DIR;
  const perfil = testInfo.project.name;
  await simularApi(page);
  await page.goto("/");
  await abrirPainelDeProntidao(page);
  for (const tema of ["light", "dark"]) {
    await page.locator("html").evaluate((raiz, valor) => { raiz.dataset.theme = valor; }, tema);
    await page.locator("#readiness-content").screenshot({ path: path.join(pasta, `depois-painel-${perfil}-${tema}.png`) });
    await page.locator("#btn-configuracao-local").click();
    await expect(page.getByRole("dialog", { name: "Configuração local" })).toBeVisible();
    await page.locator("#cfg-local-corpo").evaluate(corpo => { corpo.scrollTop = 0; });
    await page.waitForTimeout(500); // deixa a animação de entrada terminar
    await page.screenshot({ path: path.join(pasta, `depois-modal-topo-${perfil}-${tema}.png`) });
    await page.locator("#cfg-local-corpo").evaluate(corpo => { corpo.scrollTop = corpo.scrollHeight; });
    await page.screenshot({ path: path.join(pasta, `depois-modal-fim-${perfil}-${tema}.png`) });
    await page.keyboard.press("Escape");
    await expect(page.locator("#modal-configuracao-local")).toBeHidden();
  }
});
