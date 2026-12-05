const { expect } = require("@playwright/test");

// Helpers e constantes compartilhados pelos specs do painel Chamados (F5): sebrae-dashboard.spec.cjs e
// sebrae-dashboard-destaques-finalizados.spec.cjs (um só arquivo levava ~14 min e dominava o shard da CI).
// The fixture answers /api/sebrae/* with fictional tickets; no Chrome, SoftExpert or Dashboard file is touched.
async function abrirCartao(page, request, extra = "", antigos = "", consulta = "", sebrae = "padrao") {
  await request.get(`/__fixture_automacao?quantidade=0&sebrae=${sebrae}&run=${extra}&antigos=${antigos}${consulta}`);
  await page.goto("/");
  await page.locator("#tab-automacao").click();
  const cartao = page.locator("#sebrae-novos-painel");
  await expect(cartao).toBeVisible();
  return cartao;
}

// A lista, os antigos, a exportação e Atualizar Dashboard moram no painel Chamados (F5; barra principal, menu Ferramentas ou botão do cartão).
async function abrirPainel(page, request, extra = "", antigos = "", consulta = "") {
  const cartao = await abrirCartao(page, request, extra, antigos, consulta);
  await expect(cartao.locator("#sebrae-novos-resumo")).toContainText("novo(s)"); // a lista já foi carregada
  await cartao.locator("#btn-sebrae-abrir-chamados").click();
  const painel = page.locator('[data-cockpit-tool-panel="sebrae-chamados"]');
  await expect(painel).toBeVisible();
  return { cartao, painel };
}

// Novos e Antigos (F5, Novo layout) são lista compacta + detalhe: o cartão `antigo` aparece ao escolher o chamado na lista (`[data-sebrae-mestre]`).
// Finalizados e Destaques seguem como `details` com resumo: abre o do cartão se ainda estiver fechado.
async function abrirItemAntigo(antigo) {
  if (!(await antigo.isVisible())) {
    const item = antigo.locator("xpath=..");
    const pagina = antigo.page();
    const mestre = pagina.locator(`[data-sebrae-mestre="${await antigo.getAttribute("data-numero")}"]`);
    if (await mestre.count()) {
      // Abaixo de 1024px o detalhe de outro chamado cobre a lista: o botão Voltar a traz de volta.
      if (!(await mestre.isVisible())) await pagina.locator(".sebrae-voltar >> visible=true").click();
      await mestre.click();
    } else if (!(await item.evaluate(no => no.open))) await item.locator("> summary").click();
  }
  await expect(antigo).toBeVisible();
}

const abrirItemNovo = abrirItemAntigo; // o mesmo gesto vale para a sub-aba Novos

// "Chamados antigos em aberto" é a sub-aba Antigos do F5 (07/11/2026): seleciona a aba e espera o painel.
async function abrirSecaoAntigos(painel) {
  await painel.locator("#sebrae-aba-antigos").click();
  // Abaixo de 1024px a lista compacta vem antes do detalhe: o painel mostra o mestre ou a lista com o chamado aberto.
  await expect(painel.locator("#sebrae-antigos-mestre, #sebrae-antigos-lista >> visible=true").first()).toBeVisible();
}

// Chamados fica na barra principal; abaixo de 1200px o menu Ferramentas o oferece (item so-compacto).
async function abrirChamadosPelaNavegacao(page) {
  const naBarra = await page.locator("#btn-sebrae-chamados-aba").isVisible();
  if (!naBarra) await page.locator("#cockpit-tools-trigger").click();
  await page.locator(naBarra ? "#btn-sebrae-chamados-aba" : "#btn-sebrae-chamados-menu").click();
}

// Abaixo de 1024px o detalhe cobre a lista: Voltar a traz de volta.
async function mostrarMestre(page, painel, alvo) {
  if (!(await alvo.isVisible())) await painel.locator(".sebrae-voltar >> visible=true").click();
  await expect(alvo).toBeVisible();
}

// ---- Finalizar no SoftExpert (fixture: nada chega ao SoftExpert nem ao SharePoint reais) ----

const ROTULO_DESCRICAO = "Descrição para Finalizar o Chamado";

const BOTAO_FINALIZAR = "Finalizar no SoftExpert";

async function abrirAntigo(page, request, extra = "") {
  const { painel } = await abrirPainel(page, request, extra);
  await abrirSecaoAntigos(painel);
  const antigo = painel.locator("#sebrae-antigos-lista .sebrae-chamado");
  await expect(antigo).toHaveCount(1);
  await abrirItemAntigo(antigo);
  return { painel, antigo };
}

/** Deixa o chamado antigo da fixture pronto para finalizar: Status FINALIZADO e um Encerramento manual (A e J já vêm preenchidos). */
async function completarCampos(antigo, encerramento = "2026-10-27T09:00") {
  await antigo.locator('[data-sebrae-campo="D"]').selectOption("FINALIZADO");
  await antigo.locator('[data-sebrae-campo="R"]').fill(encerramento);
}

const TOAST = "#toast-container .ck-toast";

module.exports = {
  abrirCartao,
  abrirPainel,
  abrirItemAntigo,
  abrirItemNovo,
  abrirSecaoAntigos,
  abrirChamadosPelaNavegacao,
  mostrarMestre,
  ROTULO_DESCRICAO,
  BOTAO_FINALIZAR,
  abrirAntigo,
  completarCampos,
  TOAST,
};
