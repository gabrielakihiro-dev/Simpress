const { test, expect } = require("@playwright/test");

const REGRAS = [
  "formatarListaChamados", "compararOrdensServicoDecrescente", "obterOrdemServicoPrincipalChamado",
  "compararChamadosPorOrdemServicoDecrescente", "formatarOrdensServico", "etapasProcessoPedido", "formatarDataEtapa",
  "renderizarResumoProcessoPedido", "renderizarLinhaProcessoPedido", "resumirDescricaoChamado", "normalizarFiltroChamados",
  "chamadosClienteInformados", "valoresChamado", "dataAtualizacaoChamado", "classificarAtencaoChamado", "cidadesDoChamado",
  "atendimentosDoChamado", "idadeAtualizacaoChamado", "grupoTriagemChamado", "correspondeTriagemChamado",
];

test("regras publicam o contrato sem painel ou escritas", async ({ page }) => {
  const escritas = [];
  await page.route("**/*", route => {
    const pedido = route.request();
    if (!["POST", "PUT", "DELETE"].includes(pedido.method())) return route.continue();
    escritas.push(`${pedido.method()} ${new URL(pedido.url()).pathname}`);
    return route.abort();
  });

  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-react-pronto", "");
  const painel = page.locator('[data-react-painel="regras-chamados"]');
  await expect(painel).toHaveCount(0);
  expect(await page.evaluate(() => window.SimpressReact?.["regras-chamados"])).toBeUndefined();

  const contrato = await page.evaluate(nomes => {
    return {
      faltamAliases: nomes.filter(nome => typeof window[nome] !== "function"),
      alias: window.normalizarFiltroChamados?.("  Ação Útil  "),
    };
  }, REGRAS);
  expect(REGRAS).toHaveLength(20);
  expect(contrato).toEqual({ faltamAliases: [], alias: "acao util" });
  expect(escritas).toEqual([]);
});
