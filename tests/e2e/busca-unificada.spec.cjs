const { test, expect } = require("@playwright/test");

// Campo de busca da Home: chamados (UTIC) e OS ao lado dos equipamentos. Todo /api/* usado aqui é simulado com
// dados sintéticos.
const EQUIPAMENTO = { serial: "BRJ0001", tipo: "Notebook", modelo: "Modelo de teste", apelido: "PRTESTE001", retirada_cidade: "Curitiba", usuarios_logados: "usuario.teste" };
const OS_SINTETICA = { fonte: "oracle", os: "7285001", serie: "BRJ0001", status: "Em atendimento", utic: "UTIC-2026-15", campo: "os" };

async function preparar(page, { chamadosOs = { chamados: [], os: [] }, equipamentos = [], falhaExtra = false } = {}) {
  const pedidosExtra = [];
  await page.route("**/api/buscar-expandida*", route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("listar_todos") === "true") return route.fallback();
    return route.fulfill({ json: { items: equipamentos, total: equipamentos.length, has_more: false } });
  });
  await page.route("**/api/buscar/chamados-os*", route => {
    pedidosExtra.push(new URL(route.request().url()).searchParams.get("q"));
    return falhaExtra ? route.fulfill({ status: 500, json: { detail: "erro" } }) : route.fulfill({ json: chamadosOs });
  });
  await page.route("**/api/equipamento/*", route => route.fulfill({ json: EQUIPAMENTO }));
  await page.route("**/api/equipamento/*/dossie", route => route.fulfill({
    json: { serie: "BRJ0001", modelo: "Modelo de teste", os: { estado: "ok", mensagem: "", total_importacoes: 1, ultima_importacao_em: null, presente_na_ultima: true, ultima_vez_observada_em: null, ordens: [], historico: { titulo: "Histórico", eventos: [], total: 0 } } },
  }));
  await page.goto("/");
  return pedidosExtra;
}

const CHAMADOS = { chamados: [{ numero: "UTIC-2026-1378", aba: "novos", campo: "numero" }, { numero: "UTIC-2026-1379", aba: "finalizados", campo: "numero" }], os: [] };

for (const viewport of [{ width: 1366, height: 800 }, { width: 320, height: 700 }]) {
  test(`UTIC mostra o grupo Chamados, sem o aviso de nenhum equipamento, e abre o F5 (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await preparar(page, { chamadosOs: CHAMADOS });
    const entrada = page.locator("#input-serial");
    await entrada.fill("UTIC-2026-1");
    const opcoes = page.locator("#autocomplete-list [role=option]");
    await expect(opcoes).toHaveCount(2);
    await expect(page.getByRole("group", { name: "Chamados" })).toBeVisible();
    await expect(opcoes.first()).toContainText("UTIC-2026-1378");
    await expect(opcoes.first()).toContainText("Novos");
    await expect(page.locator("#autocomplete-empty-state")).not.toContainText("Nenhum equipamento localizado");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.keyboard.press("ArrowDown");
    await expect(entrada).toHaveAttribute("aria-activedescendant", "autocomplete-option-0");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(page.locator("#autocomplete-box")).toBeHidden();
    const painel = page.locator('[data-cockpit-tool-panel="sebrae-chamados"]');
    await expect(painel).toBeVisible();
    // O UTIC-2026-1378 existe no fixture do F5: o cartão é achado (sem aviso) e destacado.
    await expect(painel.locator('article[data-numero="UTIC-2026-1378"]').first()).toBeVisible();
    await expect(page.locator("#toast-container")).not.toContainText("não está na lista do F5");
  });
}

// Relatório da F6 (mesmo formato de os-subabas.spec.cjs): a OS 5001 está Finalizada (marca ativa), a 5002 Aberta.
const EM = "2026-11-08T10:30:00-03:00";
async function simularF6(page) {
  await page.route("**/api/operacoes/chamados", route => route.request().method() === "GET" ? route.fulfill({ json: {
    snapshot_id: "snap-busca", historico: [{ id: "snap-busca", atualizado_em: "2026-11-08T12:00:00Z" }],
    chamados: [{
      serie: "SUB-A", relacao: "conferida", simpress: { ordens_servico: ["5001", "5002"] },
      oracle: [{ solicitacao: "R-1", ordem_servico: "5001", descricao: "Troca de bateria." }, { solicitacao: "R-2", ordem_servico: "5002", descricao: "Tela trincada." }],
    }],
  } }) : route.fallback());
  await page.route("**/api/operacoes/chamados/vinculos-os", route => route.fulfill({ json: { vinculos: [] } }));
  await page.route("**/api/operacoes/chamados/marcas-finalizacao", route => route.fulfill({ json: { marcas: [{
    serie: "SUB-A", os: "5001", chamado: "UTIC-2026-2001", origem: "site", motivo: "", finalizado_em: EM, ativa: true, conferido_em: "",
    historico: [{ acao: "marcada", origem: "auto", em: EM }],
  }] } }));
}

test("OS mostra o grupo OS e abre a F6 na sub-aba da OS, filtrada e destacada", async ({ page }) => {
  await simularF6(page);
  await preparar(page, { chamadosOs: { chamados: [], os: [{ fonte: "oracle", os: "5001", serie: "SUB-A", status: "Finalizada", utic: "UTIC-2026-2001", campo: "os" }] } });
  await page.locator("#input-serial").fill("5001");
  const opcao = page.locator("#autocomplete-list [role=option]");
  await expect(page.getByRole("group", { name: "OS", exact: true })).toBeVisible();
  await expect(opcao).toHaveCount(1);
  await expect(opcao).toContainText("5001");
  await expect(opcao).toContainText("Oracle");
  await expect(opcao).toContainText("SUB-A");
  await expect(opcao).toContainText("UTIC-2026-2001");
  await opcao.click();
  await expect(page.locator("#autocomplete-box")).toBeHidden();
  await expect(page.locator('[data-cockpit-tool-panel="chamados"]')).toBeVisible();
  await expect(page.locator("#os-aba-finalizadas")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#cockpit-tickets-search")).toHaveValue("5001");
  await expect(page.locator('#cockpit-tickets-os tbody tr[data-os="5001"]:visible')).toHaveCount(1);
  await expect(page.locator('#cockpit-tickets-os tbody tr[data-os="5002"]:visible')).toHaveCount(0);
});

test("OS que não está na F6 mostra aviso curto", async ({ page }) => {
  await simularF6(page);
  await preparar(page, { chamadosOs: { chamados: [], os: [{ fonte: "simpress", os: "7285999", serie: "SUB-X", status: "Aberta", utic: null, campo: "os" }] } });
  await page.locator("#input-serial").fill("7285");
  await page.locator("#autocomplete-list [role=option]").click();
  await expect(page.locator("#toast-container")).toContainText("OS 7285999 não apareceu na aba OS (F6).", { timeout: 8000 });
});

test("só equipamentos: nenhum cabeçalho de grupo", async ({ page }) => {
  await preparar(page, { equipamentos: [EQUIPAMENTO] });
  await page.locator("#input-serial").fill("BRJ");
  await expect(page.locator("#autocomplete-list [role=option]")).toHaveCount(1);
  await expect(page.locator("#autocomplete-list [role=group]")).toHaveCount(0);
  await expect(page.locator("#autocomplete-list .ck-ac__grupo-cab")).toHaveCount(0);
});

test("falha da rota de chamados e OS é silenciosa: equipamentos aparecem", async ({ page }) => {
  await preparar(page, { equipamentos: [EQUIPAMENTO], falhaExtra: true });
  await page.locator("#input-serial").fill("BRJ");
  await expect(page.locator("#autocomplete-list [role=option]")).toHaveCount(1);
  await expect(page.locator("#toast-container [role=alert], #toast-container .toast")).toHaveCount(0);
});

test("setas pulam cabeçalhos entre grupos", async ({ page }) => {
  await preparar(page, { equipamentos: [EQUIPAMENTO], chamadosOs: { chamados: CHAMADOS.chamados.slice(0, 1), os: [OS_SINTETICA] } });
  const entrada = page.locator("#input-serial");
  await entrada.fill("UTIC-2026-1");
  await expect(page.locator("#autocomplete-list [role=option]")).toHaveCount(3);
  await expect(page.locator("#autocomplete-list [role=group]")).toHaveCount(3);
  for (const indice of [0, 1, 2, 0]) {
    await page.keyboard.press("ArrowDown");
    await expect(entrada).toHaveAttribute("aria-activedescendant", `autocomplete-option-${indice}`);
    await expect(page.locator(`#autocomplete-option-${indice}`)).toHaveAttribute("aria-selected", "true");
  }
});

const POR_NOME = {
  chamados: [{ numero: "UTIC-2026-30", aba: "novos", campo: "solicitante" }],
  os: [{ fonte: "simpress", os: "7290001", serie: "BRJ0001", status: "Aberta", utic: null, campo: "equipamento" }],
};

for (const viewport of [{ width: 1366, height: 800 }, { width: 320, height: 700 }]) {
  test(`termo de nome mostra os três grupos e "encontrado em" (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await preparar(page, { equipamentos: [EQUIPAMENTO], chamadosOs: POR_NOME });
    await page.locator("#input-serial").fill("Ana Exemplo");
    await expect(page.locator("#autocomplete-list [role=group]")).toHaveCount(3);
    const chamado = page.locator("#autocomplete-list [role=option]", { hasText: "UTIC-2026-30" });
    const os = page.locator("#autocomplete-list [role=option]", { hasText: "7290001" });
    await expect(chamado.getByText("encontrado em: solicitante", { exact: true })).toBeVisible();
    await expect(os.getByText("encontrado em: equipamento", { exact: true })).toBeVisible();
    await expect(chamado).toHaveAttribute("aria-label", /encontrado em: solicitante/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("linha achada pelo número não mostra o rótulo", async ({ page }) => {
  await preparar(page, { chamadosOs: CHAMADOS });
  await page.locator("#input-serial").fill("UTIC-2026-1");
  await expect(page.locator("#autocomplete-list [role=option]")).toHaveCount(2);
  await expect(page.locator("#autocomplete-list .ck-ac__campo")).toHaveCount(0);
});

test("Enter com um equipamento e uma OS ao lado abre o equipamento", async ({ page }) => {
  await preparar(page, { equipamentos: [EQUIPAMENTO], chamadosOs: { chamados: [], os: [{ ...OS_SINTETICA, campo: "serie" }] } });
  await page.locator("#input-serial").fill("BRJ0001");
  await expect(page.locator("#autocomplete-list [role=option]")).toHaveCount(2);
  await page.keyboard.press("Enter");
  await expect(page.locator("#card-serial")).toHaveText("BRJ0001");
});

test("série fora do cadastro com OS mostra o grupo OS e o botão de cadastro", async ({ page }) => {
  await preparar(page, { chamadosOs: { chamados: [], os: [{ ...OS_SINTETICA, serie: "FORA0001", campo: "serie" }] } });
  await page.locator("#input-serial").fill("FORA0001");
  await expect(page.getByRole("group", { name: "OS", exact: true })).toBeVisible();
  await expect(page.locator("#autocomplete-empty-state").getByRole("button", { name: /Cadastrar "FORA0001"/ })).toBeVisible();
  await expect(page.locator("#autocomplete-empty-state")).not.toContainText("Nenhum equipamento localizado");
});

// Opções e estado vazio são React (paineis/pesquisa-equipamento/autocomplete.tsx). Estas asserções vieram de
// tests/frontend/test_renderers_xss.cjs e test_equipment_search_suggestion.cjs (fábricas criarLinha* removidas).
const carga = campo => `"><img src=x onerror=alert(1)>&#${campo}`;
const SEM_HTML = page => page.locator("#autocomplete-box img, #autocomplete-box script");

test("opções de equipamento, chamado e OS mostram cada campo como texto, com e sem destaque", async ({ page }) => {
  const equipamento = { serial: carga("serial"), modelo: carga("modelo"), usuarios_logados: carga("usuario"), usuarios_logados_origem: "manual", retirada_cidade: carga("cidade") };
  const chamado = { numero: carga("numero"), aba: carga("aba"), campo: "solicitante" };
  const os = { fonte: "oracle", os: carga("os"), serie: carga("serie"), status: carga("status"), utic: carga("utic"), campo: "chamado_vinculado" };
  const extras = { chamados: [chamado, { numero: "UTIC-1", aba: "finalizados", campo: "numero" }, { numero: "UTIC-2", aba: "novos", campo: carga("campo") }], os: [os, { ...os, fonte: "simpress", os: "7285", campo: "os_vinculada" }] };
  await preparar(page, { equipamentos: [equipamento, { serial: "BRJ2" }, { serial: "BRJ3" }], chamadosOs: extras });
  const entrada = page.locator("#input-serial");
  const opcao = indice => page.locator(`#autocomplete-option-${indice}`);
  // "zzz9" não casa com nada: a linha sai sem destaque (o "" do teste antigo); as outras partem o texto em volta do trecho.
  for (const consulta of ["zzz9", "img", "<img", "#serial", '">']) {
    await entrada.fill(consulta);
    await expect(page.locator("#autocomplete-list [role=option]")).toHaveCount(8);
    await expect(SEM_HTML(page)).toHaveCount(0);
    await expect(opcao(0).locator(".ck-ac__serie")).toHaveText(carga("serial"));
    await expect(opcao(0).locator(".ck-ac__local")).toHaveText(carga("cidade"));
    await expect(opcao(0).locator(".ck-ac__modelo")).toHaveText(`${carga("modelo")} · ${carga("usuario")} (M)`);
    await expect(opcao(0).locator(".ck-ac__modelo")).toHaveAttribute("title", `${carga("modelo")} · ${carga("usuario")} (M)`);
    await expect(opcao(3).locator(".ck-ac__serie")).toHaveText(carga("numero"));
    await expect(opcao(3).locator(".ck-ac__local")).toHaveText(carga("aba"));
    await expect(opcao(3).locator(".ck-ac__campo")).toHaveText("encontrado em: solicitante");
    await expect(opcao(3)).toHaveAttribute("aria-label", [carga("numero"), carga("aba"), "Chamado Sebrae", "encontrado em: solicitante"].join(", "));
    await expect(opcao(4).locator(".ck-ac__local")).toHaveText("Finalizados");
    await expect(opcao(4).locator(".ck-ac__campo")).toHaveCount(0);
    await expect(opcao(5).locator(".ck-ac__campo")).toHaveCount(0);
    await expect(opcao(6).locator(".ck-ac__serie")).toHaveText(carga("os"));
    await expect(opcao(6).locator(".ck-ac__modelo")).toHaveText([carga("serie"), carga("status"), carga("utic")].join(" · "));
    await expect(opcao(6).locator(".ck-ac__campo")).toHaveText("encontrado em: chamado vinculado");
    await expect(opcao(7).locator(".ck-ac__local")).toHaveText("Simpress");
    await expect(opcao(7).locator(".ck-ac__campo")).toHaveText("encontrado em: OS vinculada");
  }
  await expect(opcao(0).locator(".ck-ac__prefixo")).toHaveText(['">']);
});

test("estado vazio: a consulta e a sugestão aparecem como texto e o botão da sugestão busca de novo", async ({ page }) => {
  const consultas = [];
  await preparar(page);
  await page.route("**/api/buscar-expandida*", route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("listar_todos") === "true") return route.fallback();
    consultas.push(url.searchParams.get("q"));
    return route.fulfill({ json: { items: [], total: 0, has_more: false, sugestao: url.searchParams.get("q") === "bpin<x>" ? carga("sugestao") : "" } });
  });
  const entrada = page.locator("#input-serial");
  await entrada.fill("bpin<x>");
  const vazio = page.locator("#autocomplete-empty-state");
  const botao = vazio.locator(".ck-ac__vazio-sugestao-botao");
  await expect(botao).toHaveText(carga("sugestao"));
  await expect(botao).toHaveAttribute("data-on-click", "aplicarSugestaoBusca");
  await expect(botao).toHaveAttribute("data-sugestao", carga("sugestao"));
  await expect(vazio.locator(".ck-ac__vazio-termo")).toHaveText('"bpin<x>"');
  await expect(vazio.getByRole("button", { name: 'Cadastrar "bpin<x>" como Novo Equipamento' })).toBeVisible();
  await expect(vazio.locator(".ck-ac__vazio-sugestao")).toHaveText(`Você quis dizer ${carga("sugestao")}?`);
  await expect(SEM_HTML(page)).toHaveCount(0);
  await botao.click();
  await expect(entrada).toHaveValue(carga("sugestao"));
  await expect(entrada).toBeFocused();
  await expect.poll(() => consultas.at(-1)).toBe(carga("sugestao"));
  await expect(vazio.locator(".ck-ac__vazio-sugestao")).toHaveCount(0);
  await expect(SEM_HTML(page)).toHaveCount(0);
});

test("nova busca recria as opções sem o destaque da anterior", async ({ page }) => {
  await preparar(page, { equipamentos: [EQUIPAMENTO, { ...EQUIPAMENTO, serial: "BRJ0002" }] });
  const entrada = page.locator("#input-serial");
  await entrada.fill("BRJ");
  await expect(page.locator("#autocomplete-list [role=option]")).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#autocomplete-option-0")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#autocomplete-option-0")).toHaveClass(/\bactive\b/);
  await entrada.fill("BRJ0");
  await expect(entrada).not.toHaveAttribute("aria-activedescendant");
  await expect(page.locator("#autocomplete-list [aria-selected=true], #autocomplete-list .active")).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await expect(entrada).toHaveAttribute("aria-activedescendant", "autocomplete-option-0");
});

// DOM exato de antes da migração (innerHTML lido na main, 29/11/2026): espaços entre as tags, ordem dos atributos,
// title="" vazio e escape. Se o JSX de autocomplete.tsx for reformatado e mudar o DOM, este teste falha.
const LISTA_ESPERADA = "<div class=\"ck-ac__grupo\" role=\"group\" aria-labelledby=\"autocomplete-grupo-equipamentos\"><div class=\"ck-ac__grupo-cab\"><span id=\"autocomplete-grupo-equipamentos\">Equipamentos</span><span class=\"ck-ac__grupo-n\">1</span></div><div id=\"autocomplete-option-0\" role=\"option\" aria-selected=\"false\" class=\"ck-ac__item autocomplete-row\">\n        <span class=\"ck-ac__serie\"><span class=\"ck-ac__prefixo\">BRJ</span>&lt;1&gt;</span>\n        <span class=\"ck-ac__local\">PR</span>\n        <span class=\"ck-ac__modelo\" title=\"\"></span>\n        <span class=\"ck-status\" data-status=\"info\"><svg class=\"ck-ico ck-ico--xs\" aria-hidden=\"true\" focusable=\"false\"><use href=\"#i-user\"></use></svg>Sem usuário</span>\n      </div></div><div class=\"ck-ac__grupo\" role=\"group\" aria-labelledby=\"autocomplete-grupo-chamados\"><div class=\"ck-ac__grupo-cab\"><span id=\"autocomplete-grupo-chamados\">Chamados</span><span class=\"ck-ac__grupo-n\">1</span></div><div id=\"autocomplete-option-1\" role=\"option\" aria-selected=\"false\" class=\"ck-ac__item autocomplete-row\" aria-label=\"UTIC-&amp;1, Novos, Chamado Sebrae, encontrado em: título\">\n        <span class=\"ck-ac__serie\">UTIC-&amp;1</span>\n        <span class=\"ck-ac__local\">Novos</span>\n        <span class=\"ck-ac__modelo\">Chamado Sebrae</span>\n        <span class=\"ck-ac__campo\">encontrado em: título</span>\n      </div></div><div class=\"ck-ac__grupo\" role=\"group\" aria-labelledby=\"autocomplete-grupo-os\"><div class=\"ck-ac__grupo-cab\"><span id=\"autocomplete-grupo-os\">OS</span><span class=\"ck-ac__grupo-n\">1</span></div><div id=\"autocomplete-option-2\" role=\"option\" aria-selected=\"false\" class=\"ck-ac__item autocomplete-row\" aria-label=\"72&quot;85, Oracle, S'1 · Aberta\">\n        <span class=\"ck-ac__serie\">72\"85</span>\n        <span class=\"ck-ac__local\">Oracle</span>\n        <span class=\"ck-ac__modelo\" title=\"S'1 · Aberta\">S'1 · Aberta</span>\n        \n      </div></div>";
const VAZIO_ESPERADO = "\n          <div class=\"ck-ac__vazio\">\n            <svg class=\"ck-ico ck-ico--lg\" aria-hidden=\"true\" focusable=\"false\"><use href=\"#i-search\"></use></svg>\n            <p class=\"ck-ac__vazio-titulo\" role=\"status\" aria-live=\"polite\">Nenhum equipamento localizado</p>\n            <p class=\"ck-ac__vazio-texto\">Nenhum registro com o termo <strong class=\"ck-ac__vazio-termo\">\"a&lt;b\"</strong> foi encontrado no inventário do SEBRAE/PR.</p>\n            <p class=\"ck-ac__vazio-sugestao\">Você quis dizer <button type=\"button\" class=\"ck-ac__vazio-sugestao-botao\" data-on-click=\"aplicarSugestaoBusca\" data-args=\"[&quot;$this&quot;]\" data-sugestao=\"a&lt;b&gt;&amp;&quot;c'\">a&lt;b&gt;&amp;\"c'</button>?</p>\n            <button type=\"button\" data-on-click=\"cadastrarNovoSerialPesquisado\" class=\"ck-btn ck-btn--primario ck-btn--sm\">\n              <svg class=\"ck-ico ck-ico--sm\" aria-hidden=\"true\" focusable=\"false\"><use href=\"#i-plus\"></use></svg>\n              <span>Cadastrar \"a&lt;b\" como Novo Equipamento</span>\n            </button>\n          </div>\n        ";

test("o DOM das opções e do estado vazio fica igual ao de antes do React", async ({ page }) => {
  const extras = { chamados: [{ numero: "UTIC-&1", aba: "novos", campo: "titulo" }], os: [{ fonte: "oracle", os: '72"85', serie: "S'1", status: "Aberta", utic: null, campo: "os" }] };
  await preparar(page, { equipamentos: [{ serial: "BRJ<1>", modelo: "", retirada_cidade: "" }], chamadosOs: extras });
  await page.locator("#input-serial").fill("brj");
  await expect(page.locator("#autocomplete-list [role=option]")).toHaveCount(3);
  expect(await page.locator("#autocomplete-list").evaluate(no => no.innerHTML)).toBe(LISTA_ESPERADA);
  // Mouse: passar sobre a opção destaca como as setas (evento do React dentro do portal).
  await page.locator("#autocomplete-option-1").hover();
  await expect(page.locator("#autocomplete-option-1")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#autocomplete-option-1")).toHaveClass(/\bactive\b/);
  await expect(page.locator("#input-serial")).toHaveAttribute("aria-activedescendant", "autocomplete-option-1");
  await expect(page.locator("#autocomplete-option-0")).toHaveAttribute("aria-selected", "false");

  await page.route("**/api/buscar-expandida*", route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("listar_todos") === "true") return route.fallback();
    return route.fulfill({ json: { items: [], total: 0, has_more: false, sugestao: "a<b>&\"c'" } });
  });
  await page.route("**/api/buscar/chamados-os*", route => route.fulfill({ json: { chamados: [], os: [] } }));
  await page.locator("#input-serial").fill("a<b");
  await expect(page.locator(".ck-ac__vazio-sugestao-botao")).toBeVisible();
  expect(await page.locator("#autocomplete-empty-state").evaluate(no => no.innerHTML)).toBe(VAZIO_ESPERADO);
  expect(await page.locator("#autocomplete-count").evaluate(no => no.innerHTML)).toBe("<strong>Equipamentos</strong> · 0");
});
