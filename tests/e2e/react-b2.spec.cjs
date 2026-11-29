const { test, expect } = require("@playwright/test");

// Lista lateral da Home (#home-equipment-list), desenhada em React por portal (home-lista.tsx). Cobre o que os testes
// Node deixaram de ver no DOM falso: as opções não têm descendente interativo, a pílula é um span e "Carregar mais"
// só acrescenta linhas. Dados sintéticos.
const ITENS = [
  { serial: "BRJ0001", tipo: "Notebook", categoria: "notebook", modelo: "Modelo A", apelido: "PRTESTE001", retirada_cidade: "Curitiba", usuarios_logados: "" },
  { serial: "BRJ0002", tipo: "Desktop", categoria: "desktop", modelo: "Modelo B", apelido: "PRTESTE002", retirada_cidade: "Londrina", usuarios_logados: "usuario.teste" },
  { serial: "BRJ0003", tipo: "Notebook", categoria: "notebook", modelo: "Modelo C", apelido: "PRTESTE003", retirada_cidade: "Maringá", usuarios_logados: "usuario.teste" },
];

async function preparar(page) {
  await page.route("**/api/buscar-expandida*", route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("listar_todos") !== "true") return route.fallback();
    return route.fulfill({ json: {
      items: ITENS, total: ITENS.length, offset: 0, limit: 50, has_more: false,
      filters: { categories: [], cities: ["Curitiba"], users: { sem: 1, com: 2 } },
    } });
  });
  await page.goto("/");
  const lista = page.locator("#home-equipment-list");
  await expect(lista.locator("[role=option]")).toHaveCount(ITENS.length, { timeout: 10_000 });
  return lista;
}

test("lista da Home: opções sem descendente interativo, pílula em span e o mesmo DOM", async ({ page }) => {
  const lista = await preparar(page);
  const opcoes = lista.locator("[role=option]");
  await expect(opcoes.first()).toHaveAttribute("data-serial", "BRJ0001");
  await expect(opcoes.first()).toHaveAttribute("tabindex", "-1");
  await expect(opcoes.first()).toHaveAttribute("aria-selected", /^(true|false)$/);
  expect(await lista.locator("[role=option] :is(button, a, input, [tabindex]:not([tabindex='-1']))").count()).toBe(0);
  // Só a linha sem usuário (BRJ0001) tem "Sem usuário"; a pílula é span, nunca botão.
  const pilula = opcoes.first().locator(".ck-item__status .ck-status[data-status=info]");
  await expect(pilula).toHaveText("Sem usuário");
  expect(await pilula.evaluate(el => el.tagName)).toBe("SPAN");
  await expect(pilula.locator("svg.ck-ico use")).toHaveAttribute("href", "#i-user");
  await expect(opcoes.nth(1).locator(".ck-status")).toHaveText("Sincronizado");
  // Ordem dos filhos e nada de class vazia (React 19).
  expect(await opcoes.first().evaluate(li => [...li.children].map(el => el.className)))
    .toEqual(["ck-item__serie", "ck-item__local", "ck-item__sub", "ck-item__status"]);
  expect(await lista.locator("[class='']").count()).toBe(0);
});

test("lista da Home: clique e teclado marcam a linha e mostram as ações", async ({ page }) => {
  const lista = await preparar(page);
  const opcoes = lista.locator("[role=option]");
  const acoes = page.locator("#home-equipment-actions");

  await opcoes.first().click();
  const id0 = await opcoes.first().getAttribute("id");
  await expect(lista).toHaveAttribute("aria-activedescendant", id0);
  await expect(opcoes.first()).toHaveClass(/is-focused/);
  await expect(acoes).toBeVisible();
  await expect(acoes).toHaveAttribute("aria-label", "Ações de BRJ0001");
  await expect(acoes.locator("button.ck-status--link")).toHaveText("Sem usuário");

  await lista.focus();
  await page.keyboard.press("End");
  await expect(lista).toHaveAttribute("aria-activedescendant", await opcoes.nth(2).getAttribute("id"));
  await expect(opcoes.nth(2)).toHaveClass(/is-focused/);
  await expect(acoes).toBeHidden();
  await page.keyboard.press("ArrowUp");
  await expect(lista).toHaveAttribute("aria-activedescendant", await opcoes.nth(1).getAttribute("id"));
  await page.keyboard.press("Home");
  await expect(lista).toHaveAttribute("aria-activedescendant", id0);
  await expect(acoes).toBeVisible();
  await expect(lista).toBeFocused();
});

test("lista da Home: Carregar mais só acrescenta linhas e mantém o destaque das que já estavam", async ({ page }) => {
  const MAIS = [4, 5].map(n => ({ ...ITENS[1], serial: `BRJ000${n}`, apelido: `PRTESTE00${n}` }));
  await page.route("**/api/buscar-expandida*", route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("listar_todos") !== "true") return route.fallback();
    const primeira = url.searchParams.get("offset") === "0";
    return route.fulfill({ json: {
      items: primeira ? ITENS : MAIS, total: ITENS.length + MAIS.length, offset: Number(url.searchParams.get("offset")),
      limit: 50, has_more: primeira, filters: { categories: [], cities: ["Curitiba"], users: { sem: 1, com: 4 } },
    } });
  });
  await page.goto("/");
  const lista = page.locator("#home-equipment-list");
  const opcoes = lista.locator("[role=option]");
  await expect(opcoes).toHaveCount(ITENS.length, { timeout: 10_000 });
  await opcoes.first().click();
  await expect(opcoes.first()).toHaveClass(/is-focused/);
  await opcoes.first().evaluate(li => { li.dataset.testeMesmoNo = "1"; });

  await page.locator("#btn-home-list-more").click();
  await expect(opcoes).toHaveCount(ITENS.length + MAIS.length);
  // O mesmo nó (não recriado), com o destaque imperativo intacto; as novas vêm no fim.
  await expect(opcoes.first()).toHaveAttribute("data-teste-mesmo-no", "1");
  await expect(opcoes.first()).toHaveClass(/is-focused/);
  await expect(lista).toHaveAttribute("aria-activedescendant", await opcoes.first().getAttribute("id"));
  await expect(opcoes.nth(3)).toHaveAttribute("data-serial", "BRJ0004");
  await expect(page.locator("#home-list-count")).toHaveText("5 equipamentos");
});

test("lista da Home: depois de Carregar mais com página menor os ids das opções são únicos e aria-activedescendant aponta para um só nó", async ({ page }) => {
  const MAIS = [4, 5].map(n => ({ ...ITENS[1], serial: `BRJ000${n}`, apelido: `PRTESTE00${n}` }));
  await page.route("**/api/buscar-expandida*", route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("listar_todos") !== "true") return route.fallback();
    const primeira = url.searchParams.get("offset") === "0";
    return route.fulfill({ json: {
      items: primeira ? ITENS : MAIS, total: ITENS.length + MAIS.length, offset: Number(url.searchParams.get("offset")),
      limit: 50, has_more: primeira, filters: { categories: [], cities: ["Curitiba"], users: { sem: 1, com: 4 } },
    } });
  });
  await page.goto("/");
  const lista = page.locator("#home-equipment-list");
  const opcoes = lista.locator("[role=option]");
  await expect(opcoes).toHaveCount(ITENS.length, { timeout: 10_000 });
  await page.locator("#btn-home-list-more").click();
  await expect(opcoes).toHaveCount(ITENS.length + MAIS.length);
  const ids = await opcoes.evaluateAll(nos => nos.map(no => no.id));
  expect(new Set(ids).size).toBe(ids.length);
  const ultima = opcoes.last();
  await ultima.click();
  const ativo = await lista.getAttribute("aria-activedescendant");
  expect(ativo).toBe(await ultima.getAttribute("id"));
  expect(await page.locator(`[id="${ativo}"]`).count()).toBe(1);
  await expect(ultima).toHaveClass(/is-focused/);
});
