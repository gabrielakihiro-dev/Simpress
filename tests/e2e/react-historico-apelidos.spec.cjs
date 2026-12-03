const { test, expect } = require("@playwright/test");

const PANEL = '[data-cockpit-tool-panel="apelidos"]';
const ITEMS = "#cockpit-alias-list .ck-ferr-item";

function fixtureEvents() {
  return [
    {
      id: "ev-apelido-1",
      horario: "2026-10-20T12:00:00-03:00",
      tipo: "apelido",
      serial: "SN-001",
      equipamento: "Notebook de demonstração",
      acao: "alteracao",
      apelido_anterior: "OLD-HOST-01",
      apelido_novo: "NEW-HOST-01",
    },
    {
      id: "ev-aviso-1",
      horario: "2026-10-19T12:00:00-03:00",
      tipo: "aviso_endpoint",
      serial: "SN-002",
      equipamento: "Notebook de demonstração",
      acao: "alteracao",
      motivo: "usuario_removido",
    },
    {
      id: "ev-endereco-1",
      horario: "2026-10-18T12:00:00-03:00",
      tipo: "endereco",
      serial: "SN-003",
      equipamento: "Notebook de demonstração",
      acao: "alteracao",
      endereco_anterior: { endereco: "Rua de teste, 10", cidade: "Curitiba", uf: "PR" },
      endereco_novo: { endereco: "Rua de teste, 20", cidade: "Maringá", uf: "PR" },
    },
  ];
}

function createGate() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

async function openHistory(page, eventos) {
  await page.route("**/api/historico-alteracoes", route => route.fulfill({ json: { eventos, total: eventos.length } }));
  await page.goto("/");
  const menu = page.locator("#cockpit-tools-dropdown");
  if (!(await menu.evaluate(el => el.open))) await page.locator("#cockpit-tools-trigger").click();
  await page.locator("#btn-historico-apelidos").click();
  await expect(page.locator(PANEL)).toBeVisible();
  await expect(page.locator(ITEMS)).toHaveCount(eventos.length);
}

test("renderiza ações do detalhe por tipo e envia corpo exato em Restaurar e Excluir", async ({ page }) => {
  test.setTimeout(60_000);
  let eventos = fixtureEvents();
  const undoBodies = [];
  const deleteIds = [];

  await page.route("**/api/historico-alteracoes", route => route.fulfill({ json: { eventos, total: eventos.length } }));
  await page.route("**/api/equipamento/apelido/desfazer", async route => {
    undoBodies.push(route.request().postDataJSON());
    eventos = eventos.filter(ev => ev.id !== "ev-apelido-1");
    await route.fulfill({
      json: {
        sucesso: true,
        mensagem: "Apelido restaurado.",
        equipamento: { serial: "SN-001", apelido: "OLD-HOST-01" },
      },
    });
  });
  await page.route("**/api/historico-alteracoes/*", async route => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop());
    deleteIds.push({ method: route.request().method(), id });
    eventos = eventos.filter(ev => ev.id !== id);
    await route.fulfill({ json: { sucesso: true, evento_id: id, tipo: "aviso_endpoint" } });
  });

  await page.goto("/");
  await page.locator("#cockpit-tools-trigger").click();
  await page.locator("#btn-historico-apelidos").click();
  await expect(page.locator(ITEMS)).toHaveCount(3);

  const detail = page.locator("#cockpit-alias-detail");

  // Endereço: sem botões de ação, mostra nota explicativa.
  await page.locator(ITEMS).filter({ hasText: "SN-003" }).getByRole("button").click();
  await expect(detail.getByRole("button", { name: "Abrir na Home" })).toBeVisible();
  await expect(detail.getByRole("button", { name: /Restaurar|Excluir/ })).toHaveCount(0);
  await expect(detail).toContainText("não podem ser restaurados manualmente");

  // Apelido: mostra Restaurar anterior + Restaurar e excluir; confirma e envia { evento_id }.
  await page.locator(ITEMS).filter({ hasText: "SN-001" }).getByRole("button").click();
  await expect(detail.getByRole("button", { name: "Restaurar anterior" })).toBeEnabled();
  await expect(detail.getByRole("button", { name: "Restaurar e excluir" })).toBeEnabled();
  await detail.getByRole("button", { name: "Restaurar anterior" }).click();
  await page.locator("#btn-confirmar-acao-ok").click();

  await expect.poll(() => undoBodies).toEqual([{ evento_id: "ev-apelido-1" }]);
  await expect(page.locator(ITEMS)).toHaveCount(2);

  // Aviso do Endpoint: mostra Excluir aviso; confirma e envia DELETE /api/historico-alteracoes/<id>.
  await page.locator(ITEMS).filter({ hasText: "SN-002" }).getByRole("button").click();
  await detail.getByRole("button", { name: "Excluir aviso" }).click();
  await page.locator("#btn-confirmar-acao-ok").click();

  await expect.poll(() => deleteIds).toEqual([{ method: "DELETE", id: "ev-aviso-1" }]);
  await expect(page.locator(ITEMS)).toHaveCount(1);
});

test("clique duplo ou repetido durante pendência em Restaurar e Excluir envia apenas uma requisição e restaura em erro", async ({ page }) => {
  test.setTimeout(60_000);
  const eventos = fixtureEvents();
  const undoCalls = [];
  const deleteCalls = [];
  let undoGate = createGate();
  let deleteGate = createGate();

  await page.route("**/api/equipamento/apelido/desfazer", async route => {
    undoCalls.push(route.request().postDataJSON());
    await undoGate.promise;
    await route.fulfill({ status: 409, json: { detail: "Conflito simulado ao desfazer" } });
  });
  await page.route("**/api/historico-alteracoes/*", async route => {
    deleteCalls.push(route.request().method());
    await deleteGate.promise;
    await route.fulfill({ status: 409, json: { detail: "Conflito simulado ao excluir" } });
  });

  await openHistory(page, eventos);
  const detail = page.locator("#cockpit-alias-detail");
  await page.locator(ITEMS).filter({ hasText: "SN-001" }).getByRole("button").click();

  const undoBtn = detail.getByRole("button", { name: "Restaurar anterior" });
  const removeBtn = detail.getByRole("button", { name: "Restaurar e excluir" });

  // 1. Restaurar anterior: dois cliques no mesmo turno (antes de o React aplicar o
  // `disabled`) abrem um único diálogo e enviam uma única requisição.
  await undoBtn.evaluate(botao => { botao.click(); botao.click(); });
  await expect(page.locator("#btn-confirmar-acao-ok")).toHaveCount(1);
  await page.locator("#btn-confirmar-acao-ok").click();

  await expect.poll(() => undoCalls.length).toBe(1);
  await expect(detail.getByRole("button", { name: "Desfazendo..." })).toBeDisabled();
  await expect(removeBtn).toBeDisabled();

  undoGate.release();
  await expect(detail.getByRole("button", { name: "Restaurar anterior" })).toBeEnabled();
  await expect(removeBtn).toBeEnabled();
  await page.waitForTimeout(300);
  expect(undoCalls).toHaveLength(1);

  // 2. Excluir: dois cliques no mesmo turno enviam uma única requisição.
  await removeBtn.evaluate(botao => { botao.click(); botao.click(); });
  await expect(page.locator("#btn-confirmar-acao-ok")).toHaveCount(1);
  await page.locator("#btn-confirmar-acao-ok").click();

  await expect.poll(() => deleteCalls.length).toBe(1);
  await expect(detail.getByRole("button", { name: "Excluindo..." })).toBeDisabled();
  await expect(detail.getByRole("button", { name: "Restaurar anterior" })).toBeDisabled();

  deleteGate.release();
  await expect(detail.getByRole("button", { name: "Restaurar e excluir" })).toBeEnabled();
  await expect(detail.getByRole("button", { name: "Restaurar anterior" })).toBeEnabled();
  await page.waitForTimeout(300);
  expect(deleteCalls).toHaveLength(1);
});
