const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;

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

test("Chamados novos mostra o Dashboard importado, os formulários e os avisos de pendência e erro", async ({ page, request }) => {
  const cartao = await abrirCartao(page, request, "", "", "", "finalizado");
  await expect(cartao.locator("#sebrae-dashboard-status")).toContainText("331 chamados já lançados");
  await expect(cartao.locator("#sebrae-novos-resumo")).toContainText("2 novo(s), 36 já no Dashboard, 1 pendente(s)");
  await expect(cartao.locator("#sebrae-novos-avisos")).toContainText("UTIC-2026-1387: pendente");
  await expect(cartao.locator("#sebrae-novos-avisos")).toContainText("UTIC-2026-1457: não foi lido");
  // Aberto no SoftExpert e fora das linhas abertas do Dashboard: só leitura (sem botão), com número, título e abertura.
  const ausentes = cartao.locator("#sebrae-ausentes-dashboard");
  await expect(ausentes).toHaveAttribute("role", "status");
  await expect(ausentes).toHaveAttribute("data-estado", "alerta");
  await expect(ausentes).toContainText("Aberto no SoftExpert, ausente no Dashboard");
  await expect(ausentes).toContainText("UTIC-2026-1099 · Impressora sem conexão · aberto em 26/10/2026, 09:15:00");
  await expect(ausentes).toContainText("Confira no SoftExpert.");
  await expect(ausentes.locator("button")).toHaveCount(0);
  // Chamado com D=FINALIZADO no Dashboard vai para o aviso próprio; o título "ausente" não o inclui.
  const finalizados = cartao.locator("#sebrae-finalizados-dashboard");
  await expect(finalizados).toHaveAttribute("role", "status");
  await expect(finalizados).toContainText("Aberto no SoftExpert, finalizado no Dashboard");
  await expect(finalizados).toContainText("UTIC-2026-1098 · Teclado trocado · aberto em 25/10/2026, 10:00:00");
  await expect(ausentes).not.toContainText("UTIC-2026-1098");
  await expect(finalizados).not.toContainText("UTIC-2026-1099");
  // O cartão não lista mais os chamados: só o botão que abre o painel. Ler chamados antigos (botão, status e falhas) também mora no painel F5.
  await expect(cartao.locator("#sebrae-novos-lista, #btn-sebrae-atualizar, #btn-sebrae-ler-antigos, #sebrae-antigos-leitura-status, #sebrae-antigos-leitura-falhas")).toHaveCount(0);
  await expect(cartao.locator("#btn-sebrae-abrir-chamados")).toHaveText("Chamados");
  await cartao.locator("#btn-sebrae-abrir-chamados").click();
  await expect(page.locator("#cockpit-tool-title")).toHaveText("Chamados");
  const painel = page.locator('[data-cockpit-tool-panel="sebrae-chamados"]');
  for (const id of ["btn-sebrae-ler-antigos", "sebrae-antigos-leitura-status", "sebrae-antigos-leitura-falhas"]) await expect(painel.locator(`#${id}`)).toHaveCount(1);
  await expect(page.locator("#btn-sebrae-ler-antigos, #sebrae-antigos-leitura-status, #sebrae-antigos-leitura-falhas")).toHaveCount(3); // e em nenhum outro lugar da página
  await expect(painel.locator("#sebrae-novos-lista .sebrae-chamado")).toHaveCount(2);
  await expect(painel.locator("#sebrae-novos-lista .sebrae-chamado").first()).toContainText("DEMO0001");
  await expect(painel.locator("#sebrae-novos-lista .sebrae-chamado").nth(1)).toContainText("mais de um equipamento");
  await expect(painel.locator("#btn-sebrae-exportar")).toHaveCount(0); // Exportar linhas foi removido
  await expect(painel.locator("#sebrae-atualizar-status")).toContainText("Gere o Dashboard atualizado antes de enviar");
  await expect(painel.locator("#sebrae-atualizar-status")).toHaveAttribute("data-estado", "alerta"); // o CSS pinta o aviso
});

test("Chamado novo e antigo mostram \"Aberto em dd/mm/aaaa hh:mm\" na linha e no cartão; sem data lida, traço", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request, "", "leitura");
  const resumoNovo = painel.locator('details.sebrae-novo:has(.sebrae-chamado[data-numero="UTIC-2026-1378"]) > summary.sebrae-antigo__resumo');
  await expect(resumoNovo.locator(".sebrae-antigo__abertura")).toHaveText("Aberto em 26/10/2026 12:42"); // habilitada_em "26/10/2026, 12:42:09"
  const novo = painel.locator('#sebrae-novos-lista .sebrae-chamado[data-numero="UTIC-2026-1378"]');
  await abrirItemNovo(novo);
  await expect(novo.locator(".sebrae-antigo__abertura")).toHaveText("Aberto em 26/10/2026 12:42");
  await expect(novo.locator(".sebrae-chamado__auto dt", { hasText: "Abertura" })).toHaveCount(0); // a data não se repete nos fatos
  await painel.locator("#sebrae-aba-antigos").click();
  const lista = painel.locator("#sebrae-antigos-lista");
  const antigo = lista.locator('.sebrae-chamado[data-numero="UTIC-2026-1210"]');
  await abrirItemAntigo(antigo);
  await expect(antigo.locator(".sebrae-antigo__abertura")).toHaveText("Aberto em 26/10/2026 12:42");
  const soComP = lista.locator('.sebrae-chamado[data-numero="UTIC-2026-1200"]'); // sem leitura, mas com abertura (coluna P) vinda do Dashboard
  await abrirItemAntigo(soComP);
  await expect(soComP.locator(".sebrae-antigo__abertura")).toHaveText("Aberto em 20/10/2026 09:15");
  const semLeitura = lista.locator('.sebrae-chamado[data-numero="UTIC-2026-1211"]');
  await abrirItemAntigo(semLeitura);
  await expect(semLeitura.locator(".sebrae-antigo__abertura")).toHaveText("Aberto em —");
});

test("Chamados novos: campos manuais com padrão, sem botão de exportar", async ({ page, request }) => {
  const { painel: cartao } = await abrirPainel(page, request);
  const primeiro = cartao.locator("#sebrae-novos-lista .sebrae-chamado").first();
  await abrirItemNovo(primeiro);
  await expect(primeiro.getByLabel("Descrição para Finalizar o Chamado")).toBeVisible(); // novos também finalizam, sozinhos ou em massa
  await expect(primeiro.getByRole("button", { name: "Finalizar no SoftExpert" })).toBeEnabled(); // clicável: sem campos, o clique avisa o que falta
  await primeiro.locator('[data-sebrae-campo="A"]').selectOption("CLIENTE"); // lista da aba LISTAS do Dashboard
  await expect(primeiro.locator('[data-sebrae-campo="D"]')).toHaveValue("EM ABERTO"); // padrão dos novos
  await primeiro.locator('[data-sebrae-campo="D"]').selectOption("EM ABERTO");
  await primeiro.locator('[data-sebrae-campo="J"]').selectOption("INCIDENTE");
  await primeiro.locator('[data-sebrae-campo="R"]').fill("2026-10-28T09:05");
  await expect(primeiro.locator('[data-sebrae-campo="S"]')).toHaveValue("DISPONIBILIDADE"); // padrão, sem preencher
  await expect(cartao.locator("#btn-sebrae-exportar, #sebrae-exportacao-status, #sebrae-exportacao-blocos")).toHaveCount(0);
});

// Senha do chamado (exceção de LGPD autorizada em 19/11/2026): fora do DOM até o clique; fixture com senha fictícia.
test("Senha do chamado: só o botão até o clique, mostra, copia e some ao ocultar", async ({ page, request, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  const { painel } = await abrirPainel(page, request);
  await abrirItemNovo(painel.locator("#sebrae-novos-lista .sebrae-chamado").first());
  const senha = painel.getByRole("group", { name: "Senha do chamado" });
  await expect(senha).toHaveCount(1); // só o chamado com senha guardada tem o botão
  await expect(page.locator("body")).not.toContainText("Ficticia#2026");
  await senha.getByRole("button", { name: "Mostrar senha" }).click();
  await expect(senha.locator("code")).toHaveText("Ficticia#2026");
  await senha.getByRole("button", { name: "Copiar" }).click();
  await expect(page.locator("body")).toContainText("Senha copiada.");
  await senha.getByRole("button", { name: "Ocultar senha" }).click();
  await expect(senha.locator("code")).toHaveCount(0);
  await expect(senha).not.toContainText("Ficticia#2026");
});

test("Chamados finalizados é a sub-aba Finalizados, escondida até ser escolhida e só com leitura", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request);
  const secao = painel.locator("#sebrae-finalizados");
  await expect(secao).toBeHidden(); // o F5 abre em Novos
  await expect(painel.locator("#sebrae-aba-finalizados")).toHaveAttribute("aria-label", "Finalizados: 1 chamado");
  await painel.locator("#sebrae-aba-finalizados").click();
  await expect(secao).toBeVisible();
  await expect(secao.locator("#sebrae-finalizados-resumo")).toContainText("1 chamado(s) finalizado(s)");
  const cartao = secao.locator('#sebrae-finalizados-lista details.sebrae-finalizado[data-numero="UTIC-2026-1100"]');
  // Novo layout: a linha da lista é o botão `[data-sebrae-mestre]` (o resumo do acordeão fica escondido); o horário vai à direita.
  const item = secao.locator('#sebrae-finalizados-mestre [data-sebrae-mestre="UTIC-2026-1100"]');
  await expect(item.locator(".sebrae-mestre__num")).toHaveText("UTIC-2026-1100");
  await expect(item.locator(".sebrae-mestre__quando")).toHaveText("27/10/2026 14:05");
  await expect(item).toContainText("Finalizado");
  await abrirItemAntigo(cartao); // desktop: o primeiro finalizado já abre sozinho; celular: escolhe na lista
  await expect(cartao.locator('[data-sebrae-campo="D"]')).toHaveValue("FINALIZADO");
  await expect(cartao.locator('[data-sebrae-campo="R"]')).toHaveValue("27/10/2026 14:05");
  await expect(cartao.getByLabel("Descrição para Finalizar o Chamado")).toHaveValue("Teclado trocado.");
  await expect(cartao.locator('input:not([disabled]), select, button:not([data-sebrae-destaque]):not(.sebrae-chamado__recolher), textarea:not([readonly])')).toHaveCount(0); // só leitura (Recolher chamado só fecha a linha)
});

test("Desfazer finalização: só no finalizado por outro técnico, pede confirmação, avisa e tira o chamado de Finalizados", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request, "", "", "&outro_tecnico=1");
  await painel.locator("#sebrae-aba-finalizados").click();
  const cartao = painel.locator('#sebrae-finalizados-lista details.sebrae-finalizado[data-numero="UTIC-2026-1100"]');
  await abrirItemAntigo(cartao);
  await expect(painel.locator('#sebrae-finalizados-mestre [data-sebrae-mestre="UTIC-2026-1100"]')).toContainText("Finalizado por outro técnico"); // selo da linha
  const botao = cartao.locator('[data-sebrae-desfazer-outro-tecnico="UTIC-2026-1100"]');
  await expect(botao).toHaveText("Desfazer finalização");
  await botao.click();
  const modal = page.locator("#modal-confirmar-acao");
  await expect(modal).toContainText("o SharePoint não é revertido");
  await modal.locator("#btn-confirmar-acao-cancelar").click(); // cancelar não envia nada
  await expect(cartao).toHaveCount(1);
  await botao.click();
  const [pedido] = await Promise.all([
    page.waitForRequest(req => req.url().endsWith("/api/sebrae/finalizacao/desfazer-outro-tecnico") && req.method() === "POST"),
    modal.locator("#btn-confirmar-acao-ok").click(),
  ]);
  expect(pedido.postDataJSON()).toEqual({ numero: "UTIC-2026-1100", confirmado: true });
  await expect(page.locator("#toast-container .ck-toast").filter({ hasText: "Finalização desfeita" })).toHaveText(/Finalização desfeita: o chamado voltou para os abertos\. Corrija D e R no cartão e use Atualizar\./);
  await expect(cartao).toHaveCount(0);
});

test("Atualizar Dashboard baixa a cópia com os novos e as alterações dos antigos, sem tocar no original", async ({ page, request }) => {
  const { painel: cartao } = await abrirPainel(page, request);
  const atualizar = cartao.locator("#btn-sebrae-atualizar");
  await expect(atualizar).toBeEnabled(); // os 2 chamados novos da fixture já bastam; antes de a lista carregar o botão nasce desabilitado
  await cartao.locator("#sebrae-aba-antigos").click();
  const antigo = cartao.locator("#sebrae-antigos-lista .sebrae-chamado");
  await expect(antigo).toHaveCount(1);
  await abrirItemAntigo(antigo);
  await expect(antigo.locator('[data-sebrae-campo="A"]')).toHaveValue("SIMPRESS");
  // O que o Atualizar Dashboard vai preencher aparece como prévia, sem virar campo editável.
  await expect(antigo.locator(".sebrae-chamado__auto")).toContainText("Camila Vitoria Lopes de Oliveira");
  await expect(antigo.locator(".sebrae-chamado__auto")).toContainText("DEMO0001 (será preenchido)");
  await expect(antigo.locator(".sebrae-chamado__auto")).toContainText("7303022 (será preenchido)");
  await antigo.locator('[data-sebrae-campo="D"]').selectOption("FINALIZADO");
  await antigo.locator('[data-sebrae-campo="R"]').fill("2026-10-28T09:05");
  await expect(cartao.locator("#sebrae-antigos-resumo")).toContainText("1 com alteração");
  await expect(atualizar).toBeEnabled();
  // Nenhum chamado vai ser finalizado e um FINALIZADO foi pulado: o diálogo pergunta antes de enviar ao SharePoint; este teste só atualiza.
  await atualizar.click();
  const confirmar = page.locator("#modal-confirmar-acao");
  await expect(confirmar.locator("#btn-confirmar-acao-cancelar")).toHaveText("Atualizar sem enviar");
  const [download] = await Promise.all([page.waitForEvent("download"), confirmar.locator("#btn-confirmar-acao-cancelar").click()]);
  expect(download.suggestedFilename()).toBe("Dashboard Operacional_SEBRAE.xlsx");
  await expect(cartao.locator("#sebrae-atualizar-status")).toContainText("2 novo(s) e 1 alterado(s)");
  // FINALIZADO sem descrição não vira finalização: a linha avisa o número e o motivo, em alerta, em vez de calar.
  await expect(cartao.locator("#sebrae-atualizar-status")).toContainText("Não serão finalizados no SoftExpert: UTIC-2026-1200 (sem descrição para finalizar).");
  await expect(cartao.locator("#sebrae-atualizar-status")).toHaveAttribute("data-estado", "alerta");
  await expect(cartao.locator("#sebrae-atualizar-status")).toContainText("importe a versão atual antes");
});

test("Título (G): o campo existe no novo e no antigo, vai só ao corpo do Atualizar Dashboard e o SoftExpert não é chamado", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request);
  const novo = painel.locator("#sebrae-novos-lista .sebrae-chamado").first();
  const campoNovo = novo.locator('[data-sebrae-campo="G"]');
  await abrirItemNovo(novo);
  await expect(campoNovo).toHaveAttribute("maxlength", "300");
  await expect(novo.getByLabel("Título (G)")).toBeVisible();
  await campoNovo.fill("Teclado sem resposta (título corrigido)");
  await expect(novo.locator(".sebrae-chamado__assunto")).toHaveText("Teclado sem resposta (título corrigido)"); // o assunto do cartão acompanha a digitação
  await painel.locator("#sebrae-aba-antigos").click();
  const antigo = painel.locator("#sebrae-antigos-lista .sebrae-chamado");
  await abrirItemAntigo(antigo);
  await antigo.locator('[data-sebrae-campo="G"]').fill("Título corrigido do antigo");
  await expect(painel.locator("#sebrae-antigos-resumo")).toContainText("1 com alteração"); // só o título editado já conta como alteração
  await antigo.locator('[data-sebrae-campo="D"]').selectOption("FINALIZADO"); // sem descrição: o diálogo pergunta antes do SharePoint e "Atualizar sem enviar" só baixa a cópia
  await antigo.locator('[data-sebrae-campo="R"]').fill("2026-10-28T09:05"); // D FINALIZADO sempre com a DT ENCERRAMENTO digitada (regra de 24/11/2026)
  const envio = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/sebrae/dashboard/atualizar"));
  const chamadasSoftExpert = [];
  page.on("request", r => { if (r.method() !== "GET" && /finalizar-softexpert|antigos\/ler/.test(r.url())) chamadasSoftExpert.push(r.url()); });
  await painel.locator("#btn-sebrae-atualizar").click();
  const confirmar = page.locator("#modal-confirmar-acao");
  const [download] = await Promise.all([page.waitForEvent("download"), confirmar.locator("#btn-confirmar-acao-cancelar").click()]);
  expect(download.suggestedFilename()).toBe("Dashboard Operacional_SEBRAE.xlsx");
  const corpo = (await envio).postDataJSON();
  expect(corpo.chamados.some(c => c.G === "Teclado sem resposta (título corrigido)")).toBe(true);
  expect(corpo.edicoes).toHaveLength(1);
  expect(corpo.edicoes[0].G).toBe("Título corrigido do antigo");
  expect(corpo.finalizar_softexpert).toBe(false); // "Atualizar sem finalizar": o título nunca aciona o SoftExpert
  expect(chamadasSoftExpert).toHaveLength(0);
  expect(JSON.stringify(corpo)).not.toContain('"H"'); // a descrição H nunca viaja nos corpos de chamados e edições
});

test("Chamados novos não tem violações de acessibilidade nos temas claro e escuro",async ({ page, request }) => {
  const cartao = await abrirCartao(page, request);
  for (const tema of ["light", "dark"]) {
    await page.evaluate(valor => document.documentElement.setAttribute("data-theme", valor), tema);
    const resultado = await new AxeBuilder({ page }).include("#sebrae-novos-painel").analyze();
    expect(resultado.violations.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  }
  await expect(cartao).toBeVisible();
});

// Chamados fica na barra principal; abaixo de 1200px o menu Ferramentas o oferece (item so-compacto).
async function abrirChamadosPelaNavegacao(page) {
  const naBarra = await page.locator("#btn-sebrae-chamados-aba").isVisible();
  if (!naBarra) await page.locator("#cockpit-tools-trigger").click();
  await page.locator(naBarra ? "#btn-sebrae-chamados-aba" : "#btn-sebrae-chamados-menu").click();
}

test("Chamados abre pela barra ou pelo menu Ferramentas, sem recarregar a lista, e passa no axe nos dois temas", async ({ page, request }) => {
  await abrirCartao(page, request);
  await expect(page.locator("#sebrae-novos-resumo")).toContainText("novo(s)");
  await expect(page.locator("#btn-sebrae-chamados-aba span")).toHaveText("Chamados");
  await expect(page.locator("#btn-sebrae-chamados-menu")).toHaveText(/^Chamados\s*F5$/);
  await abrirChamadosPelaNavegacao(page);
  const painel = page.locator('[data-cockpit-tool-panel="sebrae-chamados"]');
  await expect(painel).toBeVisible();
  await expect(page.locator("#cockpit-tool-title")).toHaveText("Chamados");
  await expect(painel.locator("#sebrae-novos-lista .sebrae-chamado")).toHaveCount(2);
  // Abrir o painel de novo não pode zerar o que foi preenchido nos chamados antigos.
  await painel.locator("#sebrae-aba-antigos").click();
  const antigo = painel.locator("#sebrae-antigos-lista .sebrae-chamado");
  await abrirItemAntigo(antigo);
  await antigo.locator('[data-sebrae-campo="D"]').selectOption("FINALIZADO");
  await abrirChamadosPelaNavegacao(page);
  await expect(antigo.locator('[data-sebrae-campo="D"]')).toHaveValue("FINALIZADO");
  for (const tema of ["light", "dark"]) {
    await page.evaluate(valor => document.documentElement.setAttribute("data-theme", valor), tema);
    const resultado = await new AxeBuilder({ page }).include('[data-cockpit-tool-panel="sebrae-chamados"]').analyze();
    expect(resultado.violations.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  }
});

test("Chamados não tem rolagem horizontal de 320px a 2560px", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request);
  for (const largura of [320, 360, 768, 1280, 2560]) {
    await page.setViewportSize({ width: largura, height: 800 });
    const semRolagem = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    if (largura < 1024) {
      // Abaixo de 1024 px a lista vem primeiro; tocar num cartão abre o detalhe, e `Voltar à lista` devolve a lista.
      await expect(painel.locator("#sebrae-novos-mestre .sebrae-mestre__botao").first()).toBeVisible();
      expect(await semRolagem(), `${largura}px, lista`).toBe(true);
      await painel.locator("#sebrae-novos-mestre .sebrae-mestre__botao").first().click();
    }
    await expect(painel.locator("#sebrae-novos-lista .sebrae-chamado").first()).toBeVisible();
    expect(await semRolagem(), `${largura}px`).toBe(true);
    if (largura < 1024) await painel.locator("#sebrae-novos .sebrae-voltar").click();
  }
});

test("voltar à aba Novos reabre o chamado escolhido antes, não o primeiro", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request);
  const botoes = painel.locator("#sebrae-novos-mestre .sebrae-mestre__botao");
  await expect(botoes.nth(1)).toBeVisible();
  const numero = await botoes.nth(1).getAttribute("data-sebrae-mestre");
  await botoes.nth(1).click();
  await painel.locator("#sebrae-aba-antigos").click();
  await painel.locator("#sebrae-aba-novos").click();
  await expect(painel.locator(`#sebrae-novos-mestre [data-sebrae-mestre="${numero}"]`)).toHaveAttribute("aria-current", "true");
});

// 30 antigos sintéticos a mais: a aba Antigos passa de 25 (uma página) e ganha "Carregar mais".
async function comAntigosExtras(page) {
  await page.route("**/api/sebrae/novos", async r => {
    const resp = await r.fetch();
    const dados = await resp.json();
    const base = dados.importado.abertos[0];
    for (let i = 0; i < 30; i++) {
      const numero = `UTIC-2026-${3000 + i}`;
      dados.importado.abertos.push({ ...base, numero, chamado: numero, titulo: `Extra ${i}` });
    }
    await r.fulfill({ response: resp, json: dados });
  });
}

// Abaixo de 1024px o detalhe cobre a lista: Voltar a traz de volta.
async function mostrarMestre(page, painel, alvo) {
  if (!(await alvo.isVisible())) await painel.locator(".sebrae-voltar >> visible=true").click();
  await expect(alvo).toBeVisible();
}

test("Carregar mais dos antigos: o foco vai ao 26º item da lista, visível, rolando só o necessário", async ({ page, request }) => {
  await comAntigosExtras(page);
  const { painel } = await abrirPainel(page, request);
  await abrirSecaoAntigos(painel);
  const botoes = painel.locator("#sebrae-antigos-mestre [data-sebrae-mestre]");
  await mostrarMestre(page, painel, botoes.first());
  await expect(botoes).toHaveCount(25);
  await painel.locator("#sebrae-antigos .sebrae-mais__botao").click();
  await expect(painel.locator("#sebrae-antigos [data-sebrae-mais]")).toBeHidden(); // a lista acabou: o botão some
  const vigesimoSexto = botoes.nth(25);
  await expect(vigesimoSexto).toBeFocused();
  await expect(vigesimoSexto).toBeInViewport();
  // No celular a página rola só o mínimo para mostrar o item focado (na borda de baixo): o 27º não aparece inteiro. Se o
  // redesenho zerasse a rolagem no meio (focusout no meio da remoção dos itens), o foco o traria do topo e o 27º apareceria.
  // No desktop a lista rola dentro da coluna e o 27º aparece de qualquer jeito.
  if (page.viewportSize().width < 1024) await expect(botoes.nth(26)).not.toBeInViewport({ ratio: 1 });
});

// O React desenha os itens da lista mestre (mestre.tsx): o HTML, com a ordem dos atributos, é o do código imperativo antigo
// (capturado na main). A hora do destaque depende do fuso da máquina e fica fora da comparação.
test("lista mestre: o HTML dos itens é o mesmo do desenho antigo (selos, estrela, lado, aria-current e data-tom)", async ({ page, request }) => {
  await page.route("**/api/sebrae/observacoes", rota => rota.fulfill({ json: { observacoes: { "UTIC-2026-1100": { observacao: "", atualizado_em: null, destaque: true, destaque_em: "2026-11-05T09:00:00-03:00" } } } }));
  const { painel } = await abrirPainel(page, request);
  await abrirSecaoAntigos(painel);
  const html = numero => painel.locator(`.sebrae-mestre__item:has(> [data-sebrae-mestre="${numero}"])`).first()
    .evaluate(no => no.outerHTML.replace(/(<span class="sebrae-mestre__quando">)[^<]*/, "$1"));
  expect(await html("UTIC-2026-1200")).toBe('<li class="sebrae-mestre__item"><button type="button" class="sebrae-mestre__botao" data-sebrae-mestre="UTIC-2026-1200" aria-current="true"><span class="sebrae-mestre__num">UTIC-2026-1200</span><span class="sebrae-mestre__selos"><span class="ck-badge sebrae-selo sebrae-selo-os" data-status="ok" title="OS 7303022">OS</span><span class="ck-badge sebrae-selo">Não lido</span><span class="nl-selo-lado">SIMPRESS</span></span><span class="sebrae-mestre__titulo">Teclado sem resposta</span><span class="sebrae-mestre__quem">Camila Vitoria Lopes de Oliveira · DEMO0001</span></button></li>');
  expect(await html("UTIC-2026-1100")).toBe('<li class="sebrae-mestre__item"><button type="button" class="sebrae-mestre__botao" data-sebrae-mestre="UTIC-2026-1100" data-tom="alerta"><span class="sebrae-mestre__num">UTIC-2026-1100</span><span class="sebrae-mestre__selos"><span class="sebrae-mestre__estrela" role="img" aria-label="Destaque">★</span></span><span class="sebrae-mestre__titulo"></span><span class="sebrae-mestre__quem"></span><span class="sebrae-mestre__quando"></span></button></li>');
});

test("redesenhar a lista mestre devolve o foco ao botão novo do mesmo chamado", async ({ page, request }) => {
  await comAntigosExtras(page); // a fixture tem um antigo só: o foco fica num que não é o aberto
  const { painel } = await abrirPainel(page, request);
  await abrirSecaoAntigos(painel);
  const botao = painel.locator("#sebrae-antigos-mestre [data-sebrae-mestre]").nth(20); // no meio da lista, longe do topo
  await mostrarMestre(page, painel, botao);
  const numero = await botao.getAttribute("data-sebrae-mestre");
  await botao.focus();
  await botao.evaluate(no => { window.__mestreAntigo = no; });
  const rolagem = () => page.locator("#cockpit-tool-panels").evaluate(no => no.scrollTop);
  const antes = await rolagem();
  // change na lista chama atualizarMestre, que redesenha o mestre com nós novos
  await painel.locator("#sebrae-antigos-lista").evaluate(no => no.dispatchEvent(new Event("change")));
  const foco = await page.evaluate(() => ({ numero: document.activeElement?.dataset?.sebraeMestre, mesmoNo: document.activeElement === window.__mestreAntigo, conectadoAntigo: window.__mestreAntigo.isConnected }));
  expect(foco).toEqual({ numero, mesmoNo: false, conectadoAntigo: false });
  // o redesenho não mexe na rolagem
  expect(await rolagem()).toBe(antes);
  await expect(painel.locator(`#sebrae-antigos-mestre [data-sebrae-mestre="${numero}"]`)).toBeInViewport();
});

test("Histórico mostra os três últimos registros no cartão, sem botão nem painel completo", async ({ page, request }) => {
  const cartao = await abrirCartao(page, request);
  const mini = cartao.locator("#sebrae-historico-resumo li");
  await expect(mini).toHaveCount(3);
  await expect(mini.first()).toContainText("2 lidos, 36 já no Dashboard, 1 pendente, 1 com erro");
  await expect(mini.nth(1)).toContainText("Reimportado 2 vezes");
  await expect(cartao.getByRole("button", { name: "Histórico", exact: true })).toHaveCount(0);
  await expect(page.locator("#btn-sebrae-historico-menu, [data-cockpit-tool-panel=\"sebrae-historico\"]")).toHaveCount(0);
});

// ---- Finalizar no SoftExpert (fixture: nada chega ao SoftExpert nem ao SharePoint reais) ----

const ROTULO_DESCRICAO = "Descrição para Finalizar o Chamado";
const BOTAO_FINALIZAR = "Finalizar no SoftExpert";
const BOTAO_REENVIAR = "Tentar substituir de novo";

async function abrirAntigo(page, request, extra = "") {
  const { painel } = await abrirPainel(page, request, extra);
  await abrirSecaoAntigos(painel);
  const antigo = painel.locator("#sebrae-antigos-lista .sebrae-chamado");
  await expect(antigo).toHaveCount(1);
  await abrirItemAntigo(antigo);
  return { painel, antigo };
}

async function descreverChamado(antigo, texto = "Troquei o teclado e testei a digitação.") {
  const campo = antigo.getByLabel(ROTULO_DESCRICAO);
  await campo.fill(texto);
  await expect(antigo.locator(".sebrae-chamado__feedback").first()).toHaveText("Descrição salva.");
  return campo;
}

/** Deixa o chamado antigo da fixture pronto para finalizar: Status FINALIZADO e um Encerramento manual (A e J já vêm preenchidos). */
async function completarCampos(antigo, encerramento = "2026-10-27T09:00") {
  await antigo.locator('[data-sebrae-campo="D"]').selectOption("FINALIZADO");
  await antigo.locator('[data-sebrae-campo="R"]').fill(encerramento);
}

const TOAST = "#toast-container .ck-toast";

test("cada chamado em aberto tem o campo de descrição e o botão avisa na tela o que falta preencher", async ({ page, request }) => {
  test.setTimeout(60_000); // fluxo longo com reload: ~21 s no mobile, acima do limite padrão de 20 s
  const { antigo } = await abrirAntigo(page, request);
  const botao = antigo.getByRole("button", { name: BOTAO_FINALIZAR, exact: true });
  const campo = antigo.getByLabel(ROTULO_DESCRICAO);
  await expect(campo).toHaveAttribute("maxlength", "4000");
  await expect(botao).toBeEnabled();
  const posts = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/sebrae/finalizar-softexpert")) posts.push(r.url()); });
  await botao.click(); // Status em aberto, sem Encerramento e sem descrição
  const aviso = page.locator(TOAST).filter({ hasText: "antes de finalizar, preencha" }).last();
  await expect(aviso).toContainText("Status (D) em FINALIZADO (está EM ABERTO)");
  await expect(aviso).toContainText("Descrição para Finalizar o Chamado");
  await expect(aviso).toContainText("DT ENCERRAMENTO (R)"); // regra de 24/11/2026: R digitado é obrigatório
  await expect(aviso).not.toContainText("Responsável (A)"); // A e J já estão preenchidos
  await expect(page.locator("#modal-confirmar-acao")).toBeHidden();
  expect(posts).toHaveLength(0);
  await campo.fill("   ");
  await botao.click();
  await expect(page.locator(TOAST).filter({ hasText: "Descrição para Finalizar o Chamado" }).last()).toBeVisible();
  await campo.fill("Troquei o teclado.");
  await expect(antigo.locator(".sebrae-chamado__feedback").first()).toHaveText("Descrição salva.");
  await completarCampos(antigo);
  await botao.click();
  await expect(page.locator("#modal-confirmar-acao")).toBeVisible(); // nada falta: pede a confirmação
  await page.locator("#btn-confirmar-acao-cancelar").click();
  expect(posts).toHaveLength(0);
  await campo.fill("");
  await expect(antigo.locator(".sebrae-chamado__feedback").first()).toHaveText("Descrição salva.");
  // A descrição salva volta quando a lista é carregada de novo.
  await campo.fill("Texto que fica salvo");
  await expect(antigo.locator(".sebrae-chamado__feedback").first()).toHaveText("Descrição salva.");
  await page.reload();
  await page.locator("#tab-automacao").click();
  await page.locator("#btn-sebrae-abrir-chamados").click();
  await page.locator("#sebrae-aba-antigos").click();
  await expect(page.locator("#sebrae-antigos-lista").getByLabel(ROTULO_DESCRICAO)).toHaveValue("Texto que fica salvo");
});

test("o PDF opcional mostra nome e tamanho, pode ser trocado e removido", async ({ page, request }) => {
  const { antigo } = await abrirAntigo(page, request);
  const info = antigo.locator(".sebrae-chamado__pdf");
  await expect(info).toHaveText("Nenhum PDF anexado.");
  await expect(antigo.getByRole("button", { name: "Remover PDF" })).toBeHidden();
  const entrada = antigo.locator("[data-sebrae-pdf]");
  await entrada.setInputFiles({ name: "comprovante.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 teste") });
  await expect(info).toContainText("comprovante.pdf");
  await expect(info).toContainText(/\(\d+ B\)/);
  await expect(antigo.locator(".sebrae-chamado__feedback").nth(1)).toHaveText("PDF salvo.");
  await entrada.setInputFiles({ name: "novo.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 outro") });
  await expect(info).toContainText("novo.pdf");
  await expect(info).not.toContainText("comprovante.pdf");
  await antigo.getByRole("button", { name: "Remover PDF" }).click();
  await expect(info).toHaveText("Nenhum PDF anexado.");
  await expect(antigo.locator(".sebrae-chamado__feedback").nth(1)).toHaveText("PDF removido.");
});

test("Finalizar no SoftExpert pede confirmação explícita, mostra o andamento e o resultado", async ({ page, request }) => {
  const { antigo } = await abrirAntigo(page, request);
  const botao = antigo.getByRole("button", { name: BOTAO_FINALIZAR, exact: true });
  await descreverChamado(antigo);
  await completarCampos(antigo);
  await antigo.locator('[data-sebrae-campo="B"]').selectOption("REDE");
  await antigo.locator("[data-sebrae-pdf]").setInputFiles({ name: "comprovante.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 teste") });
  await expect(antigo.locator(".sebrae-chamado__pdf")).toContainText("comprovante.pdf");
  const posts = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/sebrae/finalizar-softexpert")) posts.push(r.postDataJSON()); });
  await botao.click();
  const modal = page.locator("#modal-confirmar-acao");
  await expect(modal).toBeVisible();
  await expect(modal.locator("#mensagem-confirmar-acao")).toContainText("não tem volta");
  await expect(modal.locator("#mensagem-confirmar-acao")).toContainText("PDF anexado será enviado");
  await expect(modal.locator("#mensagem-confirmar-acao")).toContainText("DT ENCERRAMENTO (R): 27/10/2026 09:00.");
  await modal.locator("#btn-confirmar-acao-cancelar").click();
  await expect(modal).toBeHidden();
  expect(posts).toHaveLength(0); // cancelar não finaliza nada
  await expect(botao).toBeEnabled();
  await botao.click();
  await modal.locator("#btn-confirmar-acao-ok").click();
  await expect(antigo.locator(".sebrae-chamado__resultado")).toHaveText("Finalizando no SoftExpert…");
  await expect(botao).toBeDisabled(); // rotina rodando
  const cartao = page.locator('#sebrae-finalizados-lista details.sebrae-finalizado[data-numero="UTIC-2026-1200"]');
  await expect(cartao).toHaveCount(1, { timeout: 10000 }); // o `ok` vai na hora para Chamados finalizados
  await page.locator("#sebrae-aba-finalizados").click(); // innerText de painel escondido vem vazio: abre a aba Finalizados
  const item = page.locator('#sebrae-finalizados-mestre [data-sebrae-mestre="UTIC-2026-1200"]'); // a linha da lista traz número, assunto, solicitante e horário
  await expect(item.locator(".sebrae-mestre__num")).toHaveText("UTIC-2026-1200");
  await expect(item.locator(".sebrae-mestre__titulo")).toHaveText("Teclado sem resposta");
  await expect(item.locator(".sebrae-mestre__quem")).toContainText("Camila Vitoria Lopes de Oliveira");
  await expect(item.locator(".sebrae-mestre__quando")).toHaveText("27/10/2026 09:00"); // a DT ENCERRAMENTO digitada, nunca a hora da rotina
  await expect(page.locator("#sebrae-antigos-lista .sebrae-chamado")).toHaveCount(0); // e sai dos antigos em aberto
  await expect(page.getByText("Finalização no SoftExpert terminada")).toHaveCount(0);
  expect(posts).toHaveLength(1);
  expect(posts[0].confirmado).toBe(true);
  expect(posts[0].encerramento).toBe("27/10/2026 09:00");
  // O finalizar individual leva só as edições mudadas (B é novo, D e R vêm da edição) e nenhum novo em branco (só com os padrões D/S).
  expect(posts[0].edicoes).toEqual([expect.objectContaining({ numero: "UTIC-2026-1200", B: "REDE", D: "FINALIZADO" })]);
  expect(posts[0].chamados).toEqual([]);
  await abrirItemAntigo(cartao);
  await expect(cartao.locator('[data-sebrae-campo="B"]')).toHaveValue("REDE");
  await expect(cartao.locator('[data-sebrae-campo="D"]')).toHaveValue("FINALIZADO");
  await expect(cartao.locator('[data-sebrae-campo="R"]')).toHaveValue("27/10/2026 09:00");
  await expect(page.locator("#sebrae-sharepoint-aviso")).toBeHidden();
});

test("Finalizar leva só os novos já trabalhados e o toast mostra o erro 422 do outro chamado", async ({ page, request }) => {
  const { painel, antigo } = await abrirAntigo(page, request);
  await descreverChamado(antigo);
  await completarCampos(antigo);
  await painel.locator("#sebrae-aba-novos").click();
  // um chamado aberto por vez: abrir o antigo fechou o 1378 (primeiro novo), e abrir o 1378 fecha o antigo
  const novo = painel.locator('#sebrae-novos-lista .sebrae-chamado[data-numero="UTIC-2026-1378"]');
  await abrirItemAntigo(novo);
  await expect(antigo).toBeHidden();
  await novo.locator('[data-sebrae-campo="A"]').selectOption("CLIENTE");
  const detalhe = "UTIC-2026-1378: A coluna A só aceita os valores da lista do Dashboard (aba LISTAS).";
  const posts = [];
  await page.route("**/api/sebrae/finalizar-softexpert", rota => {
    if (rota.request().method() !== "POST") return rota.fallback();
    posts.push(rota.request().postDataJSON());
    return rota.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: detalhe }) });
  });
  await painel.locator("#sebrae-aba-antigos").click();
  await abrirItemAntigo(antigo);
  await antigo.getByRole("button", { name: BOTAO_FINALIZAR, exact: true }).click();
  await page.locator("#btn-confirmar-acao-ok").click();
  await expect(page.locator(TOAST).filter({ hasText: detalhe })).toHaveCount(1);
  await expect(page.locator(TOAST).filter({ hasText: "este chamado" })).toHaveCount(0);
  expect(posts).toHaveLength(1);
  expect(posts[0].chamados.map(c => c.numero)).toEqual(["UTIC-2026-1378"]); // 1336 está em branco e não vai
});

test("Cancelar aparece ao lado de Finalizar só enquanto a rotina roda e interrompe a finalização", async ({ page, request }) => {
  const { antigo } = await abrirAntigo(page, request);
  const botao = antigo.getByRole("button", { name: BOTAO_FINALIZAR, exact: true });
  const cancelar = antigo.locator("[data-sebrae-cancelar-finalizar]");
  await expect(cancelar).toBeHidden();
  await descreverChamado(antigo);
  await completarCampos(antigo);
  await botao.click();
  await page.locator("#btn-confirmar-acao-ok").click();
  await expect(cancelar).toBeVisible();
  await expect(cancelar).toHaveText("Cancelar");
  const posicaoBotao = await botao.boundingBox();
  const posicaoCancelar = await cancelar.boundingBox();
  if (page.viewportSize().width >= 768) expect(posicaoCancelar.x).toBeGreaterThan(posicaoBotao.x); // à direita do Finalizar
  else { // abaixo de 768px os botões ocupam a largura toda, empilhados com o Finalizar por último (ao alcance do polegar)
    expect(posicaoCancelar.y).toBeLessThan(posicaoBotao.y);
    expect(Math.abs(posicaoCancelar.x - posicaoBotao.x)).toBeLessThan(1);
  }
  await cancelar.click();
  await expect(antigo.locator(".sebrae-chamado__resultado")).toContainText("Finalização cancelada.", { timeout: 10000 });
  await expect(cancelar).toBeHidden();
  await expect(botao).toBeEnabled(); // pode tentar de novo
});

test("Status FINALIZADO fica verde e volta ao normal em EM ABERTO", async ({ page, request }) => {
  const { antigo } = await abrirAntigo(page, request);
  const status = antigo.locator('[data-sebrae-campo="D"]');
  await expect(status).not.toHaveClass(/sebrae-status--finalizado/);
  await status.selectOption("FINALIZADO");
  await expect(status).toHaveClass(/sebrae-status--finalizado/);
  await status.selectOption("EM ABERTO");
  await expect(status).not.toHaveClass(/sebrae-status--finalizado/);
});

test("a DT ENCERRAMENTO (R) digitada vai ao finalizado (nunca a hora da rotina) e o resultado traz título e solicitante", async ({ page, request }) => {
  const { painel, antigo } = await abrirAntigo(page, request);
  await descreverChamado(antigo);
  await completarCampos(antigo); // R digitado 27/10/2026 09:00
  await expect(antigo.locator('[data-sebrae-campo="R"]')).toHaveValue("2026-10-27T09:00");
  await antigo.getByRole("button", { name: BOTAO_FINALIZAR, exact: true }).click();
  await page.locator("#btn-confirmar-acao-ok").click();
  const cartao = painel.locator('#sebrae-finalizados-lista details.sebrae-finalizado[data-numero="UTIC-2026-1200"]');
  await expect(cartao.locator("> summary")).toContainText("UTIC-2026-1200 · Teclado sem resposta · Camila Vitoria Lopes de Oliveira", { timeout: 10000 });
  await painel.locator("#sebrae-aba-finalizados").click();
  await abrirItemAntigo(cartao);
  await expect(cartao.locator('[data-sebrae-campo="R"]')).toHaveValue("27/10/2026 09:00"); // regra de 24/11/2026: o R do usuário
});

test("finalizar sem Encerramento (R) é bloqueado: o aviso pede a DT ENCERRAMENTO e nada é enviado", async ({ page, request }) => {
  const { painel, antigo } = await abrirAntigo(page, request);
  await descreverChamado(antigo);
  await antigo.locator('[data-sebrae-campo="D"]').selectOption("FINALIZADO"); // R continua vazio
  const posts = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/sebrae/finalizar-softexpert")) posts.push(r.url()); });
  await expect(painel.locator("#btn-sebrae-atualizar")).toBeDisabled();
  await expect(painel.locator("#sebrae-atualizar-status")).toHaveText("Informe a DT ENCERRAMENTO (coluna R) do chamado UTIC-2026-1200 antes de finalizar.");
  await antigo.getByRole("button", { name: BOTAO_FINALIZAR, exact: true }).click();
  await expect(page.locator(TOAST).filter({ hasText: "antes de finalizar, preencha" }).last()).toContainText("DT ENCERRAMENTO (R)");
  await expect(page.locator("#modal-confirmar-acao")).toBeHidden();
  expect(posts).toHaveLength(0);
});

test("Atualizar Dashboard confirma, finaliza em massa e mostra o resultado por chamado", async ({ page, request }) => {
  const { painel, antigo } = await abrirAntigo(page, request);
  await descreverChamado(antigo);
  await completarCampos(antigo);
  await painel.locator("#btn-sebrae-atualizar").click();
  const modal = page.locator("#modal-confirmar-acao");
  await expect(modal).toBeVisible();
  await expect(modal.locator("#mensagem-confirmar-acao")).toContainText("UTIC-2026-1200");
  await expect(modal.locator("#mensagem-confirmar-acao")).toContainText("não tem volta");
  await expect(modal.locator("#btn-confirmar-acao-ok")).toHaveText("Atualizar e finalizar");
  const envio = page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/api/sebrae/dashboard/atualizar"));
  const [download] = await Promise.all([page.waitForEvent("download"), modal.locator("#btn-confirmar-acao-ok").click()]);
  const corpoEnvio = (await envio).postDataJSON();
  expect(corpoEnvio.finalizar_softexpert).toBe(true);
  expect(corpoEnvio.enviar_sharepoint).toBe(true);
  expect(download.suggestedFilename()).toBe("Dashboard Operacional_SEBRAE.xlsx");
  await expect(painel.locator('#sebrae-fechar[aria-busy="true"] #sebrae-fechar-status')).toContainText("Finalizando no SoftExpert");
  // o arquivo baixado sai sem D e R do chamado que vai à fechar: o status do download diz isso
  await expect(painel.locator("#sebrae-atualizar-status")).toContainText("D e R de UTIC-2026-1200 entram no Dashboard só depois da confirmação do SoftExpert.");
  const cartao = painel.locator('#sebrae-finalizados-lista details.sebrae-finalizado[data-numero="UTIC-2026-1200"]');
  await expect(cartao.locator("> summary")).toContainText("UTIC-2026-1200 · Teclado sem resposta · Camila Vitoria Lopes de Oliveira", { timeout: 10000 });
  await expect(painel.getByText("Finalização no SoftExpert terminada")).toHaveCount(0); // o cartão finalizado substitui o texto e a linha de resultado
  await expect(painel.locator("#sebrae-fechar-lista li")).toHaveCount(0);
  await expect(painel.locator("#sebrae-fechar")).toBeHidden(); // só finalizados: status vazio esconde o bloco
  await expect(painel.locator("#sebrae-antigos-lista .sebrae-chamado")).toHaveCount(0);
  await expect(painel.locator("#sebrae-sharepoint-aviso")).toBeHidden();
});

test("Atualizar sem finalizar e Esc só atualizam e baixam: não finalizam nem enviam ao SharePoint", async ({ page, request }) => {
  const { painel, antigo } = await abrirAntigo(page, request);
  await descreverChamado(antigo);
  await completarCampos(antigo); // D FINALIZADO com a DT ENCERRAMENTO digitada: sem ela o Atualizar fica bloqueado
  const envios = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/sebrae/dashboard/atualizar")) envios.push(r.postDataJSON()); });
  const modal = page.locator("#modal-confirmar-acao");
  await painel.locator("#btn-sebrae-atualizar").click();
  await expect(modal.locator("#btn-confirmar-acao-ok")).toHaveText("Atualizar e finalizar");
  await expect(modal.locator("#btn-confirmar-acao-cancelar")).toHaveText("Atualizar sem finalizar");
  await expect(modal.locator("#mensagem-confirmar-acao")).toContainText("NÃO finaliza no SoftExpert nem envia ao SharePoint");
  const [download] = await Promise.all([page.waitForEvent("download"), modal.locator("#btn-confirmar-acao-cancelar").click()]);
  expect(download.suggestedFilename()).toBe("Dashboard Operacional_SEBRAE.xlsx");
  await expect(modal).toBeHidden();
  await expect(painel.locator("#sebrae-atualizar-status")).toContainText("nenhum chamado foi finalizado no SoftExpert");
  await expect(page.locator(TOAST).filter({ hasText: "Dashboard atualizado. Use Enviar ao SharePoint para sobrepor o arquivo." }).last()).toBeVisible();
  await expect(painel.locator("#sebrae-fechar-status")).toContainText("não confirmada");
  await expect(painel.locator("#btn-sebrae-atualizar")).toBeEnabled();
  expect(envios).toHaveLength(1);
  expect(envios[0].finalizar_softexpert).toBe(false);
  expect(envios[0].enviar_sharepoint).toBe(false); // D FINALIZADO sem SoftExpert nunca vai ao SharePoint por este clique
  await painel.locator("#btn-sebrae-atualizar").click(); // Esc também nunca finaliza nem envia
  await expect(modal).toBeVisible();
  const [segundo] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Escape")]);
  expect(segundo.suggestedFilename()).toBe("Dashboard Operacional_SEBRAE.xlsx");
  expect(envios).toHaveLength(2);
  expect(envios[1].finalizar_softexpert).toBe(false);
  expect(envios[1].enviar_sharepoint).toBe(false);
});

test("chamado FINALIZADO sem descrição é pulado; o envio ao SharePoint pede confirmação e Esc só atualiza", async ({ page, request }) => {
  const { painel, antigo } = await abrirAntigo(page, request);
  await completarCampos(antigo); // D FINALIZADO com a DT ENCERRAMENTO digitada: sem ela o Atualizar fica bloqueado
  const envios = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/sebrae/dashboard/atualizar")) envios.push(r.postDataJSON()); });
  const modal = page.locator("#modal-confirmar-acao");
  await painel.locator("#btn-sebrae-atualizar").click(); // Esc: atualiza sem finalizar nem enviar
  await expect(modal.locator("#btn-confirmar-acao-ok")).toHaveText("Atualizar e enviar");
  await expect(modal.locator("#btn-confirmar-acao-cancelar")).toHaveText("Atualizar sem enviar");
  await expect(modal.locator("#mensagem-confirmar-acao")).toContainText("sem serem finalizados no SoftExpert");
  const [primeiro] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Escape")]);
  expect(primeiro.suggestedFilename()).toBe("Dashboard Operacional_SEBRAE.xlsx");
  expect(envios).toHaveLength(1);
  expect(envios[0].finalizar_softexpert).toBe(false);
  expect(envios[0].enviar_sharepoint).toBe(false);
  await painel.locator("#btn-sebrae-atualizar").click(); // confirmar: atualiza e envia, sem finalizar
  await expect(modal).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), modal.locator("#btn-confirmar-acao-ok").click()]);
  expect(download.suggestedFilename()).toBe("Dashboard Operacional_SEBRAE.xlsx");
  expect(envios).toHaveLength(2);
  expect(envios[1].finalizar_softexpert).toBe(false);
  expect(envios[1].enviar_sharepoint).toBe(true);
  await expect(modal).toBeHidden();
  await expect(painel.locator("#sebrae-atualizar-status")).toContainText("Não serão finalizados no SoftExpert: UTIC-2026-1200 (sem descrição para finalizar).");
  await expect(painel.locator("#sebrae-fechar-status")).toContainText("Nenhum chamado foi finalizado no SoftExpert");
  await expect(painel.locator("#sebrae-fechar-status")).toContainText("1 pulado(s)");
  await expect(painel.locator("#sebrae-fechar-lista")).toContainText("UTIC-2026-1200: não será finalizado no SoftExpert (sem descrição para finalizar).");
  await expect(painel.locator('#sebrae-fechar-lista > li.sebrae-fechar__item[data-status="pulado"]')).toHaveCount(1);
  await expect(painel.locator("#sebrae-fechar")).toHaveAttribute("aria-busy", "false");
  await expect(painel.locator("#sebrae-atualizar-status")).toContainText("Baixado"); // a atualização não quebra
});

test("chamado ainda aberto no SoftExpert: o 409 pergunta se força; Cancelar não grava e Forçar finalização reenvia com forcar_finalizacao", async ({ page, request }) => {
  // Decisão do usuário (03/12/2026): a última leitura da fila (fictícia) ainda lista o chamado; sem descrição, ele não vai à rotina fechar.
  const { painel, antigo } = await abrirAntigo(page, request, "&aberto_softexpert=1");
  await completarCampos(antigo);
  const envios = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/sebrae/dashboard/atualizar")) envios.push(r.postDataJSON()); });
  const downloads = [];
  page.on("download", d => downloads.push(d));
  const modal = page.locator("#modal-confirmar-acao");
  await painel.locator("#btn-sebrae-atualizar").click();
  await expect(modal.locator("#btn-confirmar-acao-ok")).toHaveText("Atualizar e enviar");
  await page.keyboard.press("Escape"); // atualiza sem enviar: o servidor responde 409 antes de gravar
  await expect(modal.locator("#btn-confirmar-acao-ok")).toHaveText("Forçar finalização");
  await expect(modal.locator("#btn-confirmar-acao-cancelar")).toHaveText("Cancelar");
  await expect(modal.locator("#mensagem-confirmar-acao")).toHaveText(
    "Este chamado ainda estava aberto no SoftExpert na última leitura (28/10/2026 09:15). Forçar a finalização no Dashboard?");
  await expect(modal).toContainText("UTIC-2026-1200");
  await modal.locator("#btn-confirmar-acao-cancelar").click();
  await expect(modal).toBeHidden();
  await expect(painel.locator("#sebrae-atualizar-status")).toContainText("Nada foi gravado: o Dashboard não foi atualizado.");
  expect(envios).toHaveLength(1);
  expect(envios[0].forcar_finalizacao).toBeUndefined();
  expect(downloads).toHaveLength(0);
  await expect(painel.locator("#btn-sebrae-atualizar")).toBeEnabled();

  await painel.locator("#btn-sebrae-atualizar").click();
  await expect(modal.locator("#btn-confirmar-acao-ok")).toHaveText("Atualizar e enviar");
  await page.keyboard.press("Escape");
  await expect(modal.locator("#btn-confirmar-acao-ok")).toHaveText("Forçar finalização");
  const [download] = await Promise.all([page.waitForEvent("download"), modal.locator("#btn-confirmar-acao-ok").click()]);
  expect(download.suggestedFilename()).toBe("Dashboard Operacional_SEBRAE.xlsx");
  expect(envios).toHaveLength(3);
  expect(envios[1].forcar_finalizacao).toBeUndefined();
  expect(envios[2].forcar_finalizacao).toBe(true);
  expect({ ...envios[2], forcar_finalizacao: undefined }).toEqual({ ...envios[1], forcar_finalizacao: undefined }); // o mesmo corpo
  expect(envios[2].finalizar_softexpert).toBe(false);
  expect(envios[2].enviar_sharepoint).toBe(false);
});

test("falha no SharePoint mostra o aviso com motivo, cópia local e sugestões, e Tentar substituir de novo reenvia", async ({ page, request }) => {
  // Duas esperas pelo polling e dois axe: no runner Windows (com o shader da marca) passa de 20 s.
  test.slow();
  const { painel, antigo } = await abrirAntigo(page, request, "&sharepoint_falha=1");
  const aviso = painel.locator("#sebrae-sharepoint-aviso");
  await expect(aviso).toBeHidden();
  await descreverChamado(antigo);
  await completarCampos(antigo);
  await antigo.getByRole("button", { name: BOTAO_FINALIZAR, exact: true }).click();
  await page.locator("#btn-confirmar-acao-ok").click();
  await expect(aviso).toBeVisible({ timeout: 10000 });
  await expect(aviso).toContainText("O Dashboard não foi substituído no SharePoint.");
  await expect(aviso).toContainText("Motivo: o SharePoint pediu login de novo");
  await expect(aviso).toContainText("Cópia local pendente:");
  await expect(aviso.locator("code")).toContainText("Dashboard Operacional_SEBRAE (pendente 2026-10-28 1030).xlsx");
  await expect(aviso).toContainText("só neste computador");
  await expect(aviso.locator("ol li")).toHaveCount(2);
  await expect(aviso).toContainText("porta 9333");
  for (const tema of ["light", "dark"]) {
    await page.evaluate(valor => document.documentElement.setAttribute("data-theme", valor), tema);
    const resultado = await new AxeBuilder({ page }).include("#sebrae-sharepoint-aviso").analyze();
    expect(resultado.violations.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  }
  const reenviar = aviso.getByRole("button", { name: BOTAO_REENVIAR, exact: true });
  await expect(reenviar).toBeEnabled();
  await reenviar.click();
  await expect(aviso).toBeHidden({ timeout: 10000 });
});

test("Já atualizei manualmente descarta o aviso do SharePoint sem reenviar e guarda qual cópia foi descartada", async ({ page, request }) => {
  const { painel, antigo } = await abrirAntigo(page, request, "&sharepoint_falha=1");
  await descreverChamado(antigo);
  await completarCampos(antigo);
  await antigo.getByRole("button", { name: BOTAO_FINALIZAR, exact: true }).click();
  await page.locator("#btn-confirmar-acao-ok").click();
  const aviso = painel.locator("#sebrae-sharepoint-aviso");
  await expect(aviso).toBeVisible({ timeout: 10000 });
  const posts = [];
  page.on("request", r => { if (r.method() === "POST") posts.push(r.url()); });
  await aviso.getByRole("button", { name: "Já atualizei manualmente, descartar aviso", exact: true }).click();
  await expect(aviso).toBeHidden();
  expect(posts).toEqual([]); // descartar não reenvia nada ao SharePoint
  expect(await page.evaluate(() => localStorage.getItem("sebrae_sharepoint_aviso_descartado"))).toContain("pendente 2026-10-28 1030");
});

test("aviso do SharePoint sem cópia local não oferece Tentar substituir de novo nem Cópia local pendente, só descartar", async ({ page }) => {
  await page.route("**/api/sebrae/finalizar-softexpert", route => route.request().method() === "GET"
    ? route.fulfill({ json: { em_andamento: false, resultado: null, conflitos: 0, sharepoint: { falhou: true, motivo: "o SharePoint pediu login de novo", copia_local: "", copia_sharepoint: false, sugestoes: ["Confira o login do SharePoint."] } } })
    : route.continue());
  await page.goto("/");
  await page.locator("#tab-automacao").click();
  await page.locator("#btn-sebrae-abrir-chamados").click();
  const aviso = page.locator('[data-cockpit-tool-panel="sebrae-chamados"] #sebrae-sharepoint-aviso');
  await expect(aviso).toBeVisible();
  await expect(aviso).toContainText("O Dashboard não foi substituído no SharePoint.");
  await expect(aviso).toContainText("Motivo: o SharePoint pediu login de novo");
  await expect(aviso).not.toContainText("Cópia local pendente");
  await expect(aviso.locator("#btn-sebrae-reenviar")).toHaveCount(0);
  await expect(aviso.getByRole("button", { name: BOTAO_REENVIAR })).toHaveCount(0);
  await expect(aviso.locator("#btn-sebrae-descartar-aviso")).toBeVisible();
});

test("o aviso do SharePoint e o resultado respeitam movimento reduzido e não criam rolagem horizontal no celular", async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 800 });
  const { painel, antigo } = await abrirAntigo(page, request, "&sharepoint_falha=1");
  await descreverChamado(antigo);
  await completarCampos(antigo);
  await antigo.getByRole("button", { name: BOTAO_FINALIZAR, exact: true }).click();
  await page.locator("#btn-confirmar-acao-ok").click();
  const aviso = painel.locator("#sebrae-sharepoint-aviso");
  await expect(aviso).toBeVisible({ timeout: 10000 });
  expect(await aviso.evaluate(elemento => getComputedStyle(elemento).animationName)).toBe("none");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("Rascunho: o que foi selecionado sobrevive a recarregar a página, sem Atualizar Dashboard, e pode ser descartado", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request);
  const primeiro = painel.locator("#sebrae-novos-lista .sebrae-chamado").first();
  await expect(painel.locator("#sebrae-rascunho")).toBeHidden();
  await abrirItemNovo(primeiro);
  await primeiro.locator('[data-sebrae-campo="A"]').selectOption("CLIENTE");
  await primeiro.locator('[data-sebrae-campo="J"]').selectOption("INCIDENTE");
  await expect(painel.locator("#sebrae-rascunho-status")).toContainText("Rascunho salvo automaticamente neste navegador");
  await painel.locator("#sebrae-aba-antigos").click();
  await abrirItemAntigo(painel.locator("#sebrae-antigos-lista .sebrae-chamado"));
  await painel.locator("#sebrae-antigos-lista .sebrae-chamado").locator('[data-sebrae-campo="D"]').selectOption("FINALIZADO");
  const posts = [];
  page.on("request", r => { if (r.method() === "POST") posts.push(r.url()); });
  await page.reload(); // a "internet caiu": nada passou por Atualizar Dashboard
  const { painel: depois } = await abrirPainel(page, request);
  const novo = depois.locator("#sebrae-novos-lista .sebrae-chamado").first();
  await expect(novo.locator('[data-sebrae-campo="A"]')).toHaveValue("CLIENTE");
  await expect(novo.locator('[data-sebrae-campo="J"]')).toHaveValue("INCIDENTE");
  await expect(depois.locator("#sebrae-rascunho-status")).toContainText("Rascunho restaurado");
  await depois.locator("#sebrae-aba-antigos").click();
  await expect(depois.locator("#sebrae-antigos-lista details.sebrae-antigo")).toHaveJSProperty("open", true); // Novo layout: ao abrir a aba, o primeiro chamado vai ao detalhe (não é o rascunho que o abre)
  await expect(depois.locator("#sebrae-antigos-lista .sebrae-chamado").locator('[data-sebrae-campo="D"]')).toHaveValue("FINALIZADO");
  expect(posts.filter(url => url.includes("/api/sebrae/dashboard/atualizar") || url.includes("/finalizar-softexpert"))).toHaveLength(0); // restaurar nunca atualiza nem finaliza sozinho
  await depois.locator("#btn-sebrae-descartar-rascunho").click();
  const modal = page.locator("#modal-confirmar-acao");
  await expect(modal).toBeVisible();
  await modal.locator("#btn-confirmar-acao-cancelar").click();
  await expect(novo.locator('[data-sebrae-campo="A"]')).toHaveValue("CLIENTE"); // cancelar mantém
  await depois.locator("#btn-sebrae-descartar-rascunho").click();
  await modal.locator("#btn-confirmar-acao-ok").click();
  await expect(depois.locator("#sebrae-rascunho-status")).toHaveText("Rascunho descartado.");
  await expect(depois.locator("#sebrae-novos-lista .sebrae-chamado").first().locator('[data-sebrae-campo="A"]')).toHaveValue("");
  await expect(depois.locator("#sebrae-antigos-lista .sebrae-chamado").locator('[data-sebrae-campo="D"]')).toHaveValue("EM ABERTO");
});

// Avisos e rascunho em React (frontend/src/paineis/sebrae-dashboard/avisos-rascunho.tsx). Rascunho sintético com um chamado que
// a fixture não tem, gravado antes de a página abrir.
test("rascunho sem correspondência: Ver detalhes lista o chamado; mudança em outra aba troca o aviso e recolhe a lista", async ({ page, request }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem("simpress:sebrae-rascunho", JSON.stringify({ importado_em: "outra", valores: { "UTIC-2026-9999": { A: "CLIENTE" } }, edicoes: {} })); } catch (_erro) { /* sem armazenamento */ }
  });
  const { cartao, painel } = await abrirPainel(page, request);
  await expect(cartao.locator("#sebrae-novos-avisos > p.ck-campo__ajuda")).toHaveText("Sem formulário (veja os motivos):");
  await expect(cartao.locator("#sebrae-novos-avisos > ul.sebrae-avisos > li.ck-cartao__meta").first()).toContainText(": pendente. ");
  const bloco = painel.locator("#sebrae-rascunho");
  const caixa = painel.locator("#sebrae-rascunho-detalhes");
  await expect(bloco).toBeVisible();
  await expect(bloco).toHaveAttribute("data-estado", "alerta");
  await expect(painel.locator("#sebrae-rascunho-status")).toHaveText("Rascunhos preservados sem correspondência nesta importação (1).");
  await expect(painel.locator("#sebrae-rascunho-resumo")).toHaveText("Ver detalhes (1)");
  await expect(caixa).toHaveJSProperty("open", false);
  await painel.locator("#sebrae-rascunho-resumo").click();
  await expect(caixa).toHaveJSProperty("open", true);
  await expect(painel.locator("#sebrae-rascunho-itens > li")).toHaveText("UTIC-2026-9999A CLIENTE");
  await expect(painel.locator("#sebrae-rascunho-itens > li > b")).toHaveText("UTIC-2026-9999");
  await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "simpress:sebrae-rascunho" })));
  await expect(painel.locator("#sebrae-rascunho-status")).toContainText("O rascunho mudou em outra aba");
  await expect(caixa).toBeHidden();
  await expect(caixa).toHaveJSProperty("open", false);
  await expect(painel.locator("#sebrae-rascunho-resumo")).toHaveText("Ver detalhes (0)");
});

// Ler chamados antigos: botão próprio (rotina `antigos`); a fixture simula POST/GET /api/sebrae/antigos/ler (1.º GET andando, 2.º concluído).
test("Ler chamados antigos dispara o POST, mostra andamento e resultado e o antigo passa a ter a leitura do SoftExpert", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request, "", "leitura"); // o botão mora no topo do painel Chamados (F5), não no cartão da Automação (F4)
  const botao = painel.locator("#btn-sebrae-ler-antigos");
  const status = painel.locator("#sebrae-antigos-leitura-status");
  await expect(botao).toHaveText("Ler chamados antigos");
  await expect(botao).toBeEnabled();
  const posts = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/sebrae/antigos/ler")) posts.push(r.url()); });
  await botao.click();
  await expect(status).toContainText("Lendo chamados antigos no SoftExpert");
  await expect(page.locator("#btn-automacao-cancelar")).toBeEnabled(); // o Cancelar execução da Automação vale para esta rotina
  await expect(status).toContainText("1 lido(s), 0 com falha, 1 já lido(s) antes, 1 sem UTIC (não dá para ler).", { timeout: 10000 });
  expect(posts).toHaveLength(1);
  await expect(page.locator(TOAST).filter({ hasText: "Leitura dos antigos: 1 lido(s)" })).toHaveAttribute("data-status", "ok");
  await abrirSecaoAntigos(painel); // a lista recarregou com a leitura e os antigos voltam recolhidos
  const lido = painel.locator('#sebrae-antigos-lista .sebrae-chamado[data-numero="UTIC-2026-1211"]');
  await expect(lido.locator(".sebrae-chamado__assunto")).toHaveText("Notebook não liga");
  await expect(painel.locator('#sebrae-antigos-lista details.sebrae-antigo:has(.sebrae-chamado[data-numero="UTIC-2026-1211"]) > summary .sebrae-selo:not(.sebrae-selo--auto):not(.sebrae-selo-obs)')).toHaveText("Lido"); // agora lido: o selo do resumo muda
  await expect(lido.locator("[data-leitura='pendente']")).toHaveCount(0);
  await expect(lido.locator(".sebrae-chamado__auto")).toContainText("Diego Martins Costa");
});

test("antigo lido mostra título, solicitante, abertura, descrição e atendimento do SoftExpert; sem leitura, só a dica", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request, "", "leitura");
  await painel.locator("#sebrae-aba-antigos").click();
  const lista = painel.locator("#sebrae-antigos-lista");
  const lido = lista.locator('.sebrae-chamado[data-numero="UTIC-2026-1210"]');
  const resumoDe = numero => lista.locator(`details.sebrae-antigo:has(.sebrae-chamado[data-numero="${numero}"]) > summary.sebrae-antigo__resumo`);
  const seloLeitura = numero => resumoDe(numero).locator(".sebrae-selo:not(.sebrae-selo--auto):not(.sebrae-selo-obs)");
  await expect(resumoDe("UTIC-2026-1210")).toContainText("UTIC-2026-1210");
  await expect(resumoDe("UTIC-2026-1210")).toContainText("Monitor sem imagem");
  await expect(resumoDe("UTIC-2026-1210")).toContainText("Bruna Alves Teixeira");
  await expect(seloLeitura("UTIC-2026-1210")).toHaveText("Lido");
  await abrirItemAntigo(lido);
  await expect(lido.locator(".sebrae-chamado__assunto")).toHaveText("Monitor sem imagem"); // o Dashboard não trouxe título
  await expect(lido.locator(".sebrae-chamado__auto")).toContainText("Bruna Alves Teixeira");
  await expect(lido.locator(".sebrae-antigo__abertura")).toHaveText("Aberto em 26/10/2026 12:42"); // "Habilitada em" da leitura, sem segundos
  await expect(resumoDe("UTIC-2026-1210").locator(".sebrae-antigo__abertura")).toHaveText("Aberto em 26/10/2026 12:42");
  await expect(lido.locator(".sebrae-chamado__auto")).toContainText("Londrina (será preenchido)");
  const descricao = lido.locator("details.sebrae-chamado__texto").filter({ hasText: "Descrição" }).first();
  await descricao.locator("summary").click();
  await expect(descricao.locator("p")).toHaveText("O monitor da sala 3 ficou sem imagem.");
  const atendimento = lido.locator("details.sebrae-chamado__texto").filter({ hasText: "Atendimento realizado" });
  await atendimento.locator("summary").click();
  await expect(atendimento.locator("p")).toHaveText("Cabo HDMI trocado <b>hoje</b>."); // texto escapado, nunca HTML
  await expect(atendimento.locator("b")).toHaveCount(0);
  const naoLido = lista.locator('.sebrae-chamado[data-numero="UTIC-2026-1211"]');
  await expect(seloLeitura("UTIC-2026-1211")).toHaveText("Não lido");
  await expect(naoLido.locator(".sebrae-chamado__assunto")).toHaveText("Sem título");
  await expect(naoLido.locator("[data-leitura='pendente']")).toContainText("Ler chamados antigos");
  await expect(naoLido.locator("details.sebrae-chamado__texto")).toHaveCount(1); // só a Descrição (H do Dashboard, com lápis desde 11/11/2026); sem Atendimento sem leitura
  await expect(naoLido.locator("details.sebrae-chamado__texto").filter({ hasText: "Atendimento realizado" })).toHaveCount(0);
  await abrirItemAntigo(naoLido); // o botão só entra na árvore de acessibilidade com o item aberto
  await expect(naoLido.getByRole("button", { name: "Editar descrição de UTIC-2026-1211" })).toBeVisible();
  const semUtic = lista.locator('.sebrae-chamado[data-numero="linha:27"]'); // sem UTIC não há leitura: nada é prometido
  await expect(semUtic.locator("[data-sebrae-editar-descricao]")).toHaveCount(0); // sem UTIC não há lápis
  await expect(seloLeitura("linha:27")).toHaveCount(0);
  await expect(semUtic.locator(".sebrae-chamado__assunto")).toHaveText("Impressora offline");
  await expect(semUtic.locator("[data-leitura='pendente']")).toHaveCount(0);
});

// Chips da última leitura dos antigos (React, frontend/src/paineis/sebrae-dashboard/leitura.tsx). A fixture nunca traz
// falhas: só aqui GET /api/sebrae/antigos/ler é simulado com um resultado sintético com duas falhas.
const LEITURA_COM_FALHAS = {
  em_andamento: false,
  resultado: { em: "2026-10-28T10:40:00-03:00", concluido: false, total: 4, lidos: ["UTIC-2026-1210"], falhas: { "UTIC-2026-1211": "Página não abriu.", "UTIC-2026-1212": "Sem acesso." }, sem_utic: 1, ja_lidos: 0 },
};

test("chips da última leitura: horário, lidos, falhas e sem UTIC; o popover abre no clique e fecha com clique fora, novo clique e Esc", async ({ page, request }) => {
  await page.route("**/api/sebrae/antigos/ler", rota => (rota.request().method() === "GET" ? rota.fulfill({ json: LEITURA_COM_FALHAS }) : rota.fallback()));
  const erros = [];
  page.on("pageerror", erro => erros.push(erro.message));
  const { painel } = await abrirPainel(page, request);
  const grupo = painel.locator("#sebrae-leitura");
  await expect(grupo).toBeVisible();
  await expect(painel.locator("#sebrae-leitura-hora")).toHaveText(/^\d\d\/\d\d \d\d:\d\d · interrompida$/);
  await expect(painel.locator("#sebrae-leitura-lidos")).toHaveText("1 lido");
  await expect(painel.locator("#sebrae-leitura-sem-utic")).toHaveText("1 sem UTIC");
  const botao = painel.locator("#btn-sebrae-falhas");
  const popover = painel.locator("#sebrae-falhas-popover");
  await expect(botao).toHaveText("2 falhas");
  await expect(botao).toHaveAttribute("aria-expanded", "false");
  await expect(popover).toBeHidden();
  await botao.click();
  await expect(botao).toHaveAttribute("aria-expanded", "true");
  await expect(popover).toBeVisible();
  await expect(popover.locator("#sebrae-antigos-leitura-falhas > li")).toHaveText(["UTIC-2026-1211: Página não abriu.", "UTIC-2026-1212: Sem acesso."]);
  await expect(popover.locator("li").first().locator("span")).toHaveClass(["sebrae-falha__utic", "sebrae-falha__motivo"]);
  await painel.locator("#sebrae-aba-novos").click(); // clique fora fecha (a aba Novos já está ativa)
  await expect(popover).toBeHidden();
  await botao.click();
  await expect(popover).toBeVisible();
  await botao.click(); // novo clique no chip fecha
  await expect(popover).toBeHidden();
  await expect(botao).toHaveAttribute("aria-expanded", "false");
  await botao.click();
  await expect(popover).toBeVisible();
  // O Esc com o popover aberto fecha só o popover (o foco e o painel têm teste próprio, abaixo).
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(botao).toHaveAttribute("aria-expanded", "false");
  expect(erros).toEqual([]);
});

test("chips da última leitura: sem resultado o grupo fica oculto; durante a leitura somem e voltam com o resultado novo", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request, "", "leitura");
  const grupo = painel.locator("#sebrae-leitura");
  await expect(grupo).toBeHidden(); // a fixture começa sem leitura
  await painel.locator("#btn-sebrae-ler-antigos").click();
  await expect(painel.locator("#sebrae-antigos-leitura-status")).toContainText("Lendo chamados antigos no SoftExpert");
  await expect(grupo).toBeHidden();
  await expect(painel.locator("#sebrae-antigos-leitura-status")).toContainText("1 lido(s), 0 com falha", { timeout: 10000 });
  await expect(grupo).toBeVisible();
  await expect(painel.locator("#sebrae-leitura-lidos")).toHaveText("1 lido");
  await expect(painel.locator("#sebrae-leitura-falhas")).toBeHidden();
  await expect(painel.locator("#sebrae-leitura-sem-utic")).toHaveText("1 sem UTIC");
});

test("antigo não encontrado no SoftExpert na última leitura fica laranja, com selo e aviso para conferir depois", async ({ page, request }) => {
  await page.route("**/api/sebrae/novos", async rota => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    corpo.importado.abertos.forEach(a => { if (a.numero === "UTIC-2026-1211") a.nao_encontrado_softexpert = true; });
    await rota.fulfill({ response: resposta, json: corpo });
  });
  const { painel } = await abrirPainel(page, request, "", "leitura");
  await painel.locator("#sebrae-aba-antigos").click();
  const lista = painel.locator("#sebrae-antigos-lista");
  // No Novo layout o realce vive no item da lista compacta (o resumo da linha fica escondido)
  const linha = numero => painel.locator(`#sebrae-antigos-mestre [data-sebrae-mestre="${numero}"]`);
  const faixa = await linha("UTIC-2026-1211").evaluate(no => getComputedStyle(no).borderLeftWidth);
  expect(faixa).toBe("4px");
  const seloLeitura = linha("UTIC-2026-1211").locator(".sebrae-selo:not(.sebrae-selo--auto):not(.sebrae-selo-obs):not(.sebrae-selo-os-nova)");
  await expect(seloLeitura).toHaveText("Não encontrado");
  await expect(seloLeitura).toHaveAttribute("data-status", "laranja");
  const cartao = lista.locator('.sebrae-chamado[data-numero="UTIC-2026-1211"]');
  await abrirItemAntigo(cartao);
  await expect(cartao.locator("[data-leitura='nao_encontrado']")).toContainText("pode ter sido finalizado por outro técnico");
  await expect(cartao.locator("[data-leitura='pendente']")).toHaveCount(0);
  expect(await linha("UTIC-2026-1210").evaluate(no => getComputedStyle(no).borderLeftWidth)).toBe("1px"); // o lido segue normal
});

test("Finalizar de antigo com nao_encontrado: orientação fora do resultado e Conferir este chamado relê só ele", async ({ page, request }) => {
  await page.route("**/api/sebrae/novos", async rota => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    corpo.importado.abertos.forEach(a => {
      if (a.numero === "UTIC-2026-1211") a.softexpert = { ...a.softexpert, finalizacao: { status: "nao_encontrado", em: "2026-11-27T10:00:00" } };
    });
    await rota.fulfill({ response: resposta, json: corpo });
  });
  const { painel } = await abrirPainel(page, request, "", "leitura");
  await painel.locator("#sebrae-aba-antigos").click();
  const cartao = painel.locator('#sebrae-antigos-lista .sebrae-chamado[data-numero="UTIC-2026-1211"]');
  await abrirItemAntigo(cartao);
  const orientacao = cartao.locator(".sebrae-final__orientacao");
  await expect(orientacao).toBeVisible();
  await expect(orientacao).toContainText("Se você já finalizou este chamado no SoftExpert, clique em Conferir este chamado. Se ele não for encontrado, em Finalizar no SoftExpert marque “registrar como finalizado por outro técnico” (precisa de A, B, D = FINALIZADO e R).");
  await expect(cartao.locator(".sebrae-chamado__resultado .sebrae-final__orientacao")).toHaveCount(0); // fora do role=status
  await expect(painel.locator('#sebrae-antigos-lista .sebrae-chamado[data-numero="UTIC-2026-1210"] .sebrae-final__orientacao')).toBeHidden();
  const corpos = [];
  page.on("request", r => { if (r.method() === "POST" && r.url().endsWith("/api/sebrae/antigos/ler")) corpos.push(r.postDataJSON()); });
  await orientacao.getByRole("button", { name: "Conferir este chamado" }).click();
  await expect(page.locator(TOAST).filter({ hasText: "Conferindo UTIC-2026-1211 no SoftExpert." })).toBeVisible();
  await expect.poll(() => corpos).toEqual([{ numero: "UTIC-2026-1211" }]);
});

test("Finalizar de antigo não encontrado: bloco laranja com A, B, D e R, caixa sempre desmarcada e confirmar_outro_tecnico só se marcada", async ({ page, request }) => {
  await page.route("**/api/sebrae/novos", async rota => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    corpo.importado.abertos.forEach(a => { if (a.numero === "UTIC-2026-1211") a.nao_encontrado_softexpert = true; });
    await rota.fulfill({ response: resposta, json: corpo });
  });
  const { painel } = await abrirPainel(page, request, "", "leitura");
  await painel.locator("#sebrae-aba-antigos").click();
  const cartao = painel.locator('#sebrae-antigos-lista .sebrae-chamado[data-numero="UTIC-2026-1211"]');
  await abrirItemAntigo(cartao);
  await cartao.locator('[data-sebrae-campo="A"]').selectOption("CLIENTE");
  await cartao.locator('[data-sebrae-campo="B"]').selectOption({ index: 1 });
  await cartao.locator('[data-sebrae-campo="J"]').selectOption("INCIDENTE");
  await completarCampos(cartao);
  // a fixture só guarda a descrição e a ficha do chamado da finalização (UTIC-2026-1200): o 1211 responde só nestas rotas
  await page.route("**/api/sebrae/chamados/UTIC-2026-1211/**", rota => rota.request().method() === "GET" ? rota.fallback()
    : rota.fulfill({ contentType: "application/json", body: JSON.stringify({ numero: "UTIC-2026-1211", descricao_finalizacao: "Teclado trocado.", pdf: null, finalizacao: null, ficha: null }) }));
  const detalhe = "Para registrar UTIC-2026-1211 como finalizado por outro técnico, preencha B (Categoria).";
  const posts = [];
  await page.route("**/api/sebrae/finalizar-softexpert", rota => {
    if (rota.request().method() !== "POST") return rota.fallback();
    posts.push(rota.request().postDataJSON());
    return rota.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ detail: detalhe }) });
  });
  await cartao.getByLabel(ROTULO_DESCRICAO).fill("Teclado trocado.");
  const botao = cartao.getByRole("button", { name: BOTAO_FINALIZAR, exact: true });
  const modal = page.locator("#modal-confirmar-acao");
  const caixa = modal.getByRole("checkbox", { name: "Se o SoftExpert não encontrar o chamado, registrar como finalizado por outro técnico" });
  await botao.click();
  const bloco = modal.locator(".ck-confirmar__bloco");
  await expect(bloco).toContainText("Este chamado não foi encontrado na última leitura do SoftExpert");
  await expect(bloco).toContainText("Confira os campos que vão ao Dashboard e ao SharePoint se ele também não for encontrado agora:");
  for (const rotulo of ["A · Cliente/Simpress", "B · Categoria", "D · Situação", "R · DT ENCERRAMENTO"]) await expect(bloco.locator("dt", { hasText: rotulo })).toBeVisible();
  await expect(bloco.locator("dd").nth(3)).toHaveText("27/10/2026 09:00");
  await expect(caixa).not.toBeChecked();
  expect((await caixa.boundingBox()).height).toBeGreaterThanOrEqual(20); // alvo do rótulo (44px) abaixo
  expect((await modal.locator(".ck-confirmar__caixa").boundingBox()).height).toBeGreaterThanOrEqual(44);
  const ajuda = bloco.locator(".ck-confirmar__ajuda");
  await expect(ajuda).toHaveText("Sem marcar: se achar, finaliza normalmente. Se não achar, fica “não encontrado”, D e R não vão ao SharePoint, e você pode tentar de novo.");
  await caixa.check();
  await expect(ajuda).toHaveText("Marcado: se não achar, fica “finalizado por outro técnico” e A, B, D e R vão ao Dashboard e ao SharePoint.");
  await modal.locator("#btn-confirmar-acao-cancelar").click(); // cancelar não vaza a caixa marcada
  await expect(modal).toBeHidden();
  await botao.click();
  await expect(caixa).not.toBeChecked();
  await caixa.check();
  await modal.locator("#btn-confirmar-acao-ok").click();
  await expect(page.locator(TOAST).filter({ hasText: detalhe })).toHaveCount(1); // o 422 mostra o detail do servidor
  expect(posts).toHaveLength(1); // o Cancelar de antes não enviou nada
  expect(posts[0].confirmar_outro_tecnico).toBe(true);
});

test("o lápis da Descrição do antigo lido edita o texto (vai à coluna H em Atualizar Dashboard) e Restaurar original volta ao lido",async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request, "", "leitura");
  await painel.locator("#sebrae-aba-antigos").click();
  const lido = painel.locator('#sebrae-antigos-lista .sebrae-chamado[data-numero="UTIC-2026-1210"]');
  await abrirItemAntigo(lido);
  const descricao = lido.locator("details.sebrae-chamado__texto").filter({ hasText: "Descrição" }).first();
  const lapis = lido.getByRole("button", { name: "Editar descrição de UTIC-2026-1210" });
  await lapis.click();
  await expect(descricao).toHaveJSProperty("open", true); // o lápis abre o bloco, não fecha
  await expect(lapis).toHaveAttribute("aria-expanded", "true");
  const campo = descricao.locator("textarea[data-sebrae-descricao-editada]");
  await expect(campo).toHaveValue("O monitor da sala 3 ficou sem imagem.");
  await campo.fill("O monitor da sala 3 ficou sem imagem. Cliente pediu troca do cabo.");
  await descricao.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(descricao.getByRole("status")).toHaveText("Descrição salva. Vai à coluna H do Dashboard em Atualizar Dashboard; o SoftExpert não recebe esse texto.");
  await expect(descricao.locator("p").first()).toHaveText("O monitor da sala 3 ficou sem imagem. Cliente pediu troca do cabo.");
  await expect(descricao.locator(".sebrae-descricao__selo")).toBeVisible();
  await lapis.click();
  await descricao.getByRole("button", { name: "Restaurar original" }).click();
  await expect(descricao.getByRole("status")).toHaveText("Descrição original restaurada neste site. Um H já enviado ao Dashboard não é desfeito.");
  await expect(descricao.locator("p").first()).toHaveText("O monitor da sala 3 ficou sem imagem.");
  await expect(descricao.locator(".sebrae-descricao__selo")).toBeHidden();
  await expect(lido.getByLabel("Descrição para Finalizar o Chamado")).toHaveValue(""); // a descrição de finalização é outro campo e não mudou
});

test("Ler chamados antigos com outra rotina em andamento (409) vira aviso e não acompanha nada", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request, "", "conflito");
  await painel.locator("#btn-sebrae-ler-antigos").click();
  await expect(page.locator(TOAST).filter({ hasText: "Já há uma rotina em andamento" })).toHaveAttribute("data-status", "alerta");
  await expect(painel.locator("#sebrae-antigos-leitura-status")).toContainText("Já há uma rotina em andamento");
  await expect(painel.locator("#btn-sebrae-ler-antigos")).not.toHaveAttribute("aria-busy", "true");
});

// ---- Redesenho visual do painel Chamados (01/11/2026): zonas, pendências, selos e lista vazia; só apresentação ----

test("o cartão tem três zonas e as pendências acendem ao escolher A, D FINALIZADO, J e digitar a descrição", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request);
  const novo = painel.locator("#sebrae-novos-lista .sebrae-chamado").first();
  await abrirItemNovo(novo);
  await expect(novo.locator(".sebrae-zona__titulo")).toHaveText(["Solicitação", "Classificação operacional", "Finalização no SoftExpert"]);
  await expect(novo.locator(".sebrae-zona__selo")).toHaveText(["Somente leitura", "Preenchimento manual", "Irreversível"]);
  await expect(novo.locator(".sebrae-zona--finalizacao .sebrae-zona__aviso")).toHaveText("Finalizar não tem volta: o chamado será encerrado no SoftExpert com a descrição informada.");
  await expect(novo.locator(".sebrae-pendencias__rotulo")).toHaveText("Para finalizar:");
  await expect(novo.locator("li.sebrae-pend[data-req]")).toHaveCount(4);
  await expect(novo.locator(".sebrae-pend--encerramento")).toHaveText("Encerramento (R): obrigatório");
  // Quem decide pendente/ok é o CSS (:has nos campos); o ícone visível de cada requisito troca de "falta" para "ok".
  const ok = req => novo.locator(`li.sebrae-pend[data-req="${req}"] svg.sebrae-pend__ok`);
  const falta = req => novo.locator(`li.sebrae-pend[data-req="${req}"] svg.sebrae-pend__falta`);
  const situacao = async (req, cumprido) => {
    await (cumprido ? expect(ok(req)).toBeVisible() : expect(ok(req)).toBeHidden());
    await (cumprido ? expect(falta(req)).toBeHidden() : expect(falta(req)).toBeVisible());
  };
  await situacao("A", false); await situacao("D", false); await situacao("J", false); await situacao("DESC", false); // D vem EM ABERTO nos novos
  await novo.locator('[data-sebrae-campo="A"]').selectOption("CLIENTE");
  await situacao("A", true); await situacao("D", false); await situacao("J", false); await situacao("DESC", false);
  await novo.locator('[data-sebrae-campo="J"]').selectOption("INCIDENTE");
  await situacao("J", true); await situacao("D", false); await situacao("DESC", false);
  await novo.locator('[data-sebrae-campo="D"]').selectOption("FINALIZADO");
  await situacao("D", true); await situacao("DESC", false);
  const descricao = novo.getByLabel(ROTULO_DESCRICAO);
  const feedback = novo.locator(".sebrae-chamado__feedback").first();
  // "Alteração ainda não salva…" dura só os 800 ms do salvamento automático; em máquina lenta ele já virou
  // "Salvando…"/erro quando o expect olha. Um MutationObserver anota cada estado do aviso no instante em que muda.
  await feedback.evaluate(no => {
    no.__estados = [];
    new MutationObserver(() => no.__estados.push(`${no.textContent}|${no.dataset.estado}`))
      .observe(no, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["data-estado"] });
  });
  await descricao.fill("Troquei o teclado.");
  await situacao("DESC", true);
  await expect.poll(() => feedback.evaluate(no => no.__estados)).toContain("Alteração ainda não salva…|pendente");
  // (a fixture só grava a descrição dos antigos; o "ok" do feedback é conferido nos testes dos antigos.)
  // Desfazer volta a pendência (nenhum estado fica guardado no JS).
  await novo.locator('[data-sebrae-campo="D"]').selectOption("EM ABERTO");
  await situacao("D", false);
  await descricao.fill("");
  await situacao("DESC", false);
  await novo.locator('[data-sebrae-campo="A"]').selectOption("");
  await situacao("A", false);
  await situacao("J", true); // J continua escolhido
});

test("o antigo nasce aberto no detalhe e o item da lista acende D: FINALIZADO e Pronto para finalizar sozinho", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request);
  await painel.locator("#sebrae-aba-antigos").click();
  const item = painel.locator("#sebrae-antigos-lista details.sebrae-antigo");
  await expect(item).toHaveCount(1);
  await expect(item).toHaveJSProperty("open", true); // Novo layout: o primeiro chamado já aparece no detalhe
  const botao = painel.locator('#sebrae-antigos-mestre [data-sebrae-mestre="UTIC-2026-1200"]');
  await expect(botao).toContainText("UTIC-2026-1200");
  await expect(botao).toHaveAttribute("aria-current", "true");
  const selo = sufixo => botao.locator(`.sebrae-selo--${sufixo}`);
  for (const sufixo of ["d", "pronto", "andamento", "atencao", "erro"]) await expect(selo(sufixo)).toHaveCount(0); // a lista só leva os selos acesos
  const antigo = item.locator(".sebrae-chamado");
  await abrirItemAntigo(antigo); // abaixo de 1024px o detalhe só aparece depois de tocar no item da lista, e então a lista some
  await antigo.locator('[data-sebrae-campo="D"]').selectOption("FINALIZADO");
  await expect(selo("d")).toHaveCount(1); // no celular a lista fica atrás do detalhe: conta o selo aceso, sem exigir que esteja à vista
  await expect(selo("d")).toHaveText("D: FINALIZADO");
  await expect(selo("pronto")).toHaveCount(0); // falta a descrição (A e J já vêm preenchidos)
  const descricao = antigo.getByLabel(ROTULO_DESCRICAO);
  await descricao.fill("Troquei o teclado.");
  await descricao.blur(); // a lista se atualiza no `change` (ao sair do campo)
  await expect(selo("pronto")).toHaveCount(0); // falta a DT ENCERRAMENTO (R), obrigatória desde 24/11/2026
  await antigo.locator('[data-sebrae-campo="R"]').fill("2026-10-27T09:00");
  await expect(selo("pronto")).toHaveCount(1);
  await expect(selo("pronto")).toHaveText("Pronto para finalizar");
  await expect(selo("d")).toHaveCount(0); // as quatro condições valem: o selo "pronto" ocupa o lugar
  await antigo.locator('[data-sebrae-campo="D"]').selectOption("EM ABERTO");
  await expect(selo("pronto")).toHaveCount(0);
  await expect(selo("d")).toHaveCount(0);
});

test("Chamados novos mostra o carregamento (aria-busy) e, vazio, o texto gerado por CSS", async ({ page, request }) => {
  await request.get("/__fixture_automacao?quantidade=0&sebrae=padrao&run=&antigos=");
  let liberar;
  const portao = new Promise(resolver => { liberar = resolver; });
  await page.route("**/api/sebrae/novos", async rota => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    await portao;
    await rota.fulfill({ response: resposta, json: { ...corpo, novos: { ...corpo.novos, formulario: [] } } });
  });
  await page.goto("/");
  await page.locator("#tab-automacao").click();
  await abrirChamadosPelaNavegacao(page);
  const lista = page.locator('[data-cockpit-tool-panel="sebrae-chamados"] #sebrae-novos-lista');
  await expect(lista).toBeVisible();
  await expect(lista).toHaveAttribute("aria-busy", "true");
  const pseudo = (nome) => lista.evaluate((no, alvo) => getComputedStyle(no, alvo).content, nome);
  expect(await pseudo("::before")).not.toContain("Nenhum chamado novo"); // ocupado: esqueleto, sem o texto de vazio
  liberar();
  await expect(lista).not.toHaveAttribute("aria-busy", /.*/);
  await expect(lista).toBeEmpty();
  expect(await pseudo("::before")).toBe('"Nenhum chamado novo na lista."');
  expect(await pseudo("::after")).toBe('"A importação do Dashboard e a busca ficam na aba Automação (F4)."');
});

// Destaque manual (nov/2026): a fixture não guarda observações; as rotas são simuladas aqui, com estado em memória.
async function simularDestaques(page, inicial = {}) {
  const observacoes = { ...inicial };
  await page.route("**/api/sebrae/observacoes", rota => rota.fulfill({ json: { observacoes } }));
  await page.route("**/api/sebrae/chamados/*/destaque", async rota => {
    const numero = decodeURIComponent(new URL(rota.request().url()).pathname.split("/")[4]);
    const ligado = rota.request().postDataJSON().destaque;
    if (ligado) observacoes[numero] = { observacao: "", atualizado_em: null, destaque: true, destaque_em: "2026-11-05T09:00:00-03:00" };
    else delete observacoes[numero];
    await rota.fulfill({ json: { numero, destaque: ligado, destaque_em: ligado ? "2026-11-05T09:00:00-03:00" : null } });
  });
  return observacoes;
}
// Destaques (F5, Novo layout) também é lista + detalhe: abaixo de 1024px o cartão só aparece depois de escolher a linha em `[data-sebrae-mestre]`.
async function abrirDestaque(painel, numero) {
  const botao = painel.locator(`#sebrae-destaques-lista [data-sebrae-destaque="${numero}"]`);
  if (!(await botao.isVisible())) await painel.locator(`#sebrae-destaques-mestre [data-sebrae-mestre="${numero}"]`).click();
  await expect(botao).toBeVisible();
  return botao;
}

const focoAtual = page => page.evaluate(() => { const no = document.activeElement; return { tag: no.tagName, id: no.id, texto: (no.textContent || "").trim().slice(0, 60) }; });

test("destaque: marcar e tirar anuncia o resultado, acende e apaga a aba Destaques e devolve o foco à aba (original em outra aba)", async ({ page, request }) => {
  await simularDestaques(page);
  const { painel } = await abrirPainel(page, request);
  const abaDestaques = painel.locator("#sebrae-aba-destaques");
  const contagem = painel.locator("#sebrae-destaques-contagem");
  await expect(abaDestaques).toHaveAttribute("data-zero", "");
  await painel.locator("#sebrae-aba-finalizados").click();
  const original = painel.locator('#sebrae-finalizados-lista .sebrae-chamado[data-numero="UTIC-2026-1100"]');
  const itemFinalizado = original.locator("xpath=ancestor::details[1]");
  await abrirItemAntigo(original); // o mesmo helper serve ao details interno do finalizado
  await original.locator("[data-sebrae-destaque]").click();
  await expect(painel.locator("#sebrae-destaque-anuncio")).toHaveText("Destaque marcado.");
  await painel.locator("#sebrae-destaque-anuncio").evaluate(no => { window.__noAnuncio = no.firstChild; });
  await expect(contagem).toHaveText("1");
  await expect(contagem).toHaveAttribute("data-status", "alerta");
  await expect(abaDestaques).not.toHaveAttribute("data-zero", /.*/);
  for (const aba of ["novos", "antigos", "finalizados"]) await expect(painel.locator(`#sebrae-${aba}-contagem`)).not.toHaveAttribute("data-status", /.*/); // o selo âmbar é só de Destaques
  // Novo layout: o botão "Recolher chamado" não aparece mais (a lista é o mestre). Em Destaques, fecha o item original (o `details` fica escondido) para o cartão morar só ali.
  await abaDestaques.click();
  await itemFinalizado.evaluate(no => { no.open = false; });
  await expect(itemFinalizado).not.toHaveJSProperty("open", true);
  const daSecao = await abrirDestaque(painel, "UTIC-2026-1100");
  await daSecao.focus();
  await daSecao.click();
  await expect(painel.locator("#sebrae-destaque-anuncio")).toHaveText("Destaque removido.");
  // um nó de texto novo a cada anúncio, para o leitor de tela repetir (destaques.tsx)
  expect(await painel.locator("#sebrae-destaque-anuncio").evaluate(no => no.childNodes.length === 1 && no.firstChild.nodeType === 3 && no.firstChild !== window.__noAnuncio)).toBe(true);
  await expect(abaDestaques).toHaveAttribute("data-zero", "");
  await expect(contagem).not.toHaveAttribute("data-status", /.*/);
  const foco = await focoAtual(page);
  expect(foco.tag).not.toBe("BODY");
  const naoPerdeu = await page.evaluate(() => { const no = document.activeElement; return no !== document.body && no.getClientRects().length > 0; });
  expect(naoPerdeu).toBe(true); // o foco está num elemento visível
  await expect(abaDestaques).toBeFocused(); // o original está num painel escondido: o foco vai à aba
});

test("destaques: falha do GET aparece no resumo da aba Destaques; a lista não cai", async ({ page, request }) => {
  await page.route("**/api/sebrae/observacoes", rota => rota.fulfill({ status: 500, json: { detail: "Sem resposta do servidor de observações." } }));
  const { painel } = await abrirPainel(page, request);
  await painel.locator("#sebrae-aba-destaques").click();
  const resumo = painel.locator("#sebrae-destaques-resumo");
  await expect(resumo).toHaveText("Sem resposta do servidor de observações.");
  await expect(resumo).toBeVisible(); // role=status com texto (o :empty esconde quando vazio)
  await expect(painel.locator("#sebrae-novos-contagem")).not.toHaveText("0"); // as listas seguem de pé
});

test("destaque: último destaque só no servidor (sem cartão original) leva o foco à aba Destaques", async ({ page, request }) => {
  await simularDestaques(page, { "UTIC-2026-0999": { observacao: "Antiga.", atualizado_em: "2026-10-01T08:00:00-03:00", destaque: true, destaque_em: "2026-11-01T10:00:00-03:00" } });
  const { painel } = await abrirPainel(page, request);
  await painel.locator("#sebrae-aba-destaques").click();
  const botao = await abrirDestaque(painel, "UTIC-2026-0999");
  await botao.focus();
  await botao.click();
  await expect(painel.locator("#sebrae-destaque-anuncio")).toHaveText("Destaque removido.");
  await expect(painel.locator("#sebrae-aba-destaques")).toHaveAttribute("data-zero", "");
  await expect(painel.locator("#sebrae-aba-destaques")).toBeFocused();
});

// Asserções que o teste de Node não vê (o botão, o selo e os cartões são React, L2): botão, selo e cartão da aba, feedback de falha, clique duplo e foco.
const NOVO_1378 = "UTIC-2026-1378";
const cartaoNovo = (painel, numero = NOVO_1378) => painel.locator(`#sebrae-novos-lista .sebrae-chamado[data-numero="${numero}"]`);

test("destaque: botão e selo do cartão original alternam (texto e aria-pressed), o cartão da aba espelha e o dele desfaz", async ({ page, request }) => {
  await simularDestaques(page);
  const { painel } = await abrirPainel(page, request);
  const original = cartaoNovo(painel);
  await abrirItemNovo(original);
  const botao = original.locator("[data-sebrae-destaque]");
  const selo = original.locator("[data-sebrae-destaque-selo]");
  await expect(botao).toHaveText("Marcar destaque");
  await expect(botao).toHaveAttribute("aria-pressed", "false");
  await expect(selo).toBeHidden();
  await botao.click();
  await expect(botao).toHaveText("Tirar destaque");
  await expect(botao).toHaveAttribute("aria-pressed", "true");
  await expect(selo).toBeVisible();
  await expect(selo).toHaveText("★Destaque");
  await painel.locator("#sebrae-aba-destaques").click();
  const lista = painel.locator("#sebrae-destaques-lista");
  const daAba = await abrirDestaque(painel, NOVO_1378);
  const cartao = lista.locator(`[data-sebrae-destaque-cartao="${NOVO_1378}"]`);
  await expect(cartao.locator(".sebrae-chamado__titulo")).toContainText(NOVO_1378);
  await expect(cartao.locator("[data-sebrae-destaque-selo]")).toHaveText("★Destaque");
  await expect(daAba).toHaveAttribute("aria-pressed", "true");
  await expect(lista.locator("article, [id]")).toHaveCount(0); // a seção não repete ids nem o article original
  await daAba.click();
  await expect(painel.locator("#sebrae-aba-destaques")).toHaveAttribute("data-zero", "");
  await painel.locator("#sebrae-aba-novos").click();
  await abrirItemNovo(original);
  await expect(botao).toHaveText("Marcar destaque");
  await expect(botao).toHaveAttribute("aria-pressed", "false");
  await expect(selo).toBeHidden();
});

test("destaque: a cópia do chamado na janela Chamado × OS mostra o selo ★Destaque", async ({ page, request }) => {
  await simularDestaques(page);
  const { painel } = await abrirPainel(page, request);
  const original = cartaoNovo(painel);
  await abrirItemNovo(original);
  await original.locator("[data-sebrae-destaque]").click(); // marca pela tela: com o destaque já gravado o mestre aparece em duas abas
  await expect(original.locator("[data-sebrae-destaque-selo]")).toBeVisible();
  await original.locator("button.sebrae-chamado__os").first().click();
  const selo = page.locator("#chamado-os-janela-chamado [data-sebrae-destaque-selo]");
  await expect(selo).toBeVisible();
  await expect(selo).toHaveText("★Destaque");
});

test("destaque: falha do PUT mostra o erro no feedback do cartão, mantém o botão e uma nova tentativa limpa o feedback; clique duplo manda 1 PUT só", async ({ page, request }) => {
  await simularDestaques(page);
  let falhar = true;
  let puts = 0;
  await page.route("**/api/sebrae/chamados/*/destaque", async rota => {
    puts += 1;
    if (falhar) await rota.fulfill({ status: 500, json: { detail: "Servidor fora do ar" } });
    else { await new Promise(resolver => setTimeout(resolver, 300)); await rota.fallback(); }
  });
  const { painel } = await abrirPainel(page, request);
  const original = cartaoNovo(painel);
  await abrirItemNovo(original);
  const botao = original.locator("[data-sebrae-destaque]");
  const feedback = original.locator(".sebrae-destaque__feedback");
  await botao.click();
  await expect(feedback).toHaveText(/^Não foi possível salvar o destaque: /);
  await expect(feedback).toHaveAttribute("data-estado", "erro");
  await expect(botao).toHaveText("Marcar destaque");
  await expect(botao).toHaveAttribute("aria-pressed", "false");
  falhar = false;
  puts = 0;
  await botao.dblclick(); // o 2º clique cai com o 1º PUT ainda em andamento
  await expect(botao).toHaveAttribute("aria-pressed", "true");
  await expect(feedback).toHaveAttribute("data-estado", "");
  await expect(feedback).toHaveText("");
  expect(puts).toBe(1);
});

test("destaque: quem saiu do botão durante o PUT não ganha foco ao tirar o destaque", async ({ page, request }) => {
  await simularDestaques(page, { "UTIC-2026-0999": { observacao: "Antiga.", atualizado_em: "2026-10-01T08:00:00-03:00", destaque: true, destaque_em: "2026-11-01T10:00:00-03:00" } });
  let liberar;
  const segurar = new Promise(resolver => { liberar = resolver; });
  await page.route("**/api/sebrae/chamados/*/destaque", async rota => { await segurar; await rota.fallback(); });
  const { painel } = await abrirPainel(page, request);
  await painel.locator("#sebrae-aba-destaques").click();
  const botao = await abrirDestaque(painel, "UTIC-2026-0999");
  await botao.focus();
  await botao.click();
  const outro = painel.locator("#sebrae-aba-novos");
  await outro.focus(); // o foco sai do botão antes da resposta do PUT
  liberar();
  await expect(painel.locator("#sebrae-destaque-anuncio")).toHaveText("Destaque removido.");
  await expect(outro).toBeFocused();
});

test("destaque: recarga da seção por autosave refaz o cartão da aba Destaques e o foco acompanha o botão novo", async ({ page, request }) => {
  const destaque = { observacao: "", atualizado_em: null, destaque: true, destaque_em: "2026-11-05T09:00:00-03:00" };
  await simularDestaques(page, { [NOVO_1378]: destaque, "UTIC-2026-1100": destaque });
  await page.route("**/api/sebrae/chamados/*/observacao", rota => rota.fulfill({ json: { numero: NOVO_1378, observacao: rota.request().postDataJSON().observacao, atualizado_em: "2026-11-06T09:00:00-03:00" } }));
  const { painel } = await abrirPainel(page, request);
  await painel.locator("#sebrae-aba-destaques").click();
  const botao = await abrirDestaque(painel, "UTIC-2026-1100");
  await botao.focus();
  await botao.evaluate(no => { window.__botaoAntes = no; });
  // salva a observação de OUTRO chamado em destaque sem mexer no foco; isso chama desenharDestaques
  const salvo = page.waitForResponse("**/api/sebrae/chamados/*/observacao");
  await cartaoNovo(painel).locator("textarea[data-sebrae-observacao]").evaluate(no => { no.value = "Nova observação."; no.dispatchEvent(new Event("change", { bubbles: true })); });
  await salvo;
  await expect(painel.locator(`#sebrae-destaques-lista [data-sebrae-destaque="${NOVO_1378}"]`)).toHaveCount(1);
  expect(await page.evaluate(() => document.activeElement === window.__botaoAntes)).toBe(false); // o cartão foi refeito
  await expect(painel.locator('#sebrae-destaques-lista [data-sebrae-destaque="UTIC-2026-1100"]')).toBeFocused();
});

test("destaque: o foco fica no botão do cartão finalizado ao marcar e ao tirar o destaque, nunca na aba Destaques", async ({ page, request }) => {
  await simularDestaques(page);
  const { painel } = await abrirPainel(page, request);
  await painel.locator("#sebrae-aba-finalizados").click();
  const cartao = painel.locator('#sebrae-finalizados-lista details.sebrae-finalizado[data-numero="UTIC-2026-1100"]');
  await abrirItemAntigo(cartao);
  const botao = cartao.locator('button[data-sebrae-destaque="UTIC-2026-1100"]');
  const foco = () => page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-sebrae-destaque"));
  for (const pressionado of ["true", "false"]) {
    await botao.focus();
    const put = page.waitForResponse(r => r.url().includes("/destaque") && r.request().method() === "PUT");
    await botao.click();
    await put;
    await expect(botao).toHaveAttribute("aria-pressed", pressionado);
    await expect(painel.locator("#sebrae-aba-destaques")).not.toBeFocused();
    await expect.poll(foco).toBe("UTIC-2026-1100");
  }
});

// Sub-abas e filtro do F5 (07/11/2026): só apresentação e navegação.
test("F5 abre em Novos, lembra a aba ao voltar do F4, volta a Novos ao recarregar e a lupa filtra", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request);
  const aba = nome => painel.locator(`#sebrae-aba-${nome}`);
  await expect(aba("novos")).toHaveAttribute("aria-selected", "true");
  await expect(painel.locator("#sebrae-novos")).toBeVisible();
  await aba("antigos").click();
  await expect(aba("antigos")).toHaveAttribute("aria-selected", "true");
  await page.locator("#tab-automacao").click(); // F4
  await expect(page.locator("#sebrae-novos-painel")).toBeVisible();
  await abrirChamadosPelaNavegacao(page); // de volta ao F5
  await expect(painel).toBeVisible();
  await expect(aba("antigos")).toHaveAttribute("aria-selected", "true");
  await expect(painel.locator("#sebrae-antigos")).toBeVisible();
  await painel.locator("#btn-sebrae-filtro").click();
  await expect(painel.locator("#sebrae-filtro-termo")).toBeFocused();
  await painel.locator("#sebrae-filtro-termo").fill("UTIC-2026-1200");
  await expect(painel.locator("#sebrae-filtro-resultado")).toContainText("chamado(s) encontrado(s)");
  await expect(painel.locator("#sebrae-filtro-resultado")).toBeVisible();
  await page.reload();
  await page.locator("#tab-automacao").click();
  await abrirChamadosPelaNavegacao(page);
  await expect(aba("novos")).toHaveAttribute("aria-selected", "true"); // recarregar a página volta a Novos
});

test("no celular (390px) as quatro abas cabem na tela, sem rolagem horizontal", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { painel } = await abrirPainel(page, request);
  for (const nome of ["novos", "antigos", "destaques", "finalizados"]) {
    const caixa = await painel.locator(`#sebrae-aba-${nome}`).boundingBox();
    expect(caixa, nome).not.toBeNull();
    expect(caixa.x, nome).toBeGreaterThanOrEqual(0);
    expect(caixa.x + caixa.width, nome).toBeLessThanOrEqual(390);
  }
  expect(await painel.locator(".sebrae-abas").evaluate(no => no.scrollWidth <= no.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

// Conflitos de edição do Dashboard (F5): a rotina enviar parou porque a mesma célula mudou no SharePoint e no site; a tela deixa escolher e reenviar.
test("sem conflito de edição a seção de conflitos fica escondida", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request);
  await expect(painel.locator("#sebrae-conflitos")).toBeHidden();
});

test("Conflitos de edição: lista cada célula, só libera o reenvio com todas escolhidas e manda as escolhas", async ({ page, request }) => {
  await page.route("**/api/automacao/estado*", route => route.fulfill({ json: { estado: "livre", rotina: "", ultima: { status: "concluido" } } }));
  const { painel } = await abrirPainel(page, request, "&conflitos=1");
  const secao = painel.locator("#sebrae-conflitos");
  await expect(secao).toBeVisible();
  await expect(secao.getByRole("group")).toHaveCount(3);
  await expect(secao.getByRole("group").first().locator("legend")).toHaveText("UTIC-2026-9001 · coluna G");
  await expect(secao.getByRole("group").first().getByRole("radio", { name: "Manter o do SharePoint", exact: true })).toHaveAccessibleDescription("Título no SharePoint");
  await expect(secao.getByRole("group").first().getByRole("radio", { name: "Usar o do site", exact: true })).toHaveAccessibleDescription("Título no site");
  await expect(secao.getByRole("group").first().locator(".sebrae-conflito__dados")).toContainText("Impressora do 2º andar sem toner");
  await expect(secao.getByRole("group").first().locator(".sebrae-conflito__dados")).toContainText("Pessoa Fictícia Um");
  await expect(secao.getByRole("group").nth(1).locator("legend")).toHaveText("UTIC-2026-9002 · linha apagada no SharePoint, editada no site");
  await expect(secao.getByRole("group").nth(2).locator(".sebrae-conflito__dados dd")).toHaveText(["—", "—"]); // linha sem UTIC: sem título nem solicitante
  const enviar = secao.getByRole("button", { name: "Salvar escolhas e reenviar", exact: true });
  await expect(enviar).toBeDisabled();
  await expect(secao.locator("#sebrae-conflitos-status")).toHaveText("Escolha uma opção em cada célula (faltam 3).");
  const restrito = secao.getByRole("group").nth(2); // linha sem UTIC único: o servidor só aceita manter o do SharePoint
  await expect(restrito.getByRole("radio")).toHaveCount(1);
  await expect(restrito.getByRole("radio", { name: "Usar o do site" })).toHaveCount(0);
  await expect(restrito).toContainText("só dá para manter o valor do SharePoint");
  await secao.getByRole("group").first().getByRole("radio", { name: "Usar o do site" }).check();
  await expect(enviar).toBeDisabled();
  await secao.getByRole("group").nth(1).getByRole("radio", { name: "Manter o do SharePoint" }).check();
  await expect(enviar).toBeDisabled();
  await restrito.getByRole("radio", { name: "Manter o do SharePoint" }).check();
  await expect(enviar).toBeEnabled();
  await enviar.click();
  await expect(secao.locator("#sebrae-conflitos-status")).toHaveText("Escolhas salvas. Reenviando ao SharePoint…");
  await expect(secao).toBeHidden({ timeout: 10000 }); // a lista esvazia quando o envio termina
  await expect(page.locator(TOAST).filter({ hasText: "Conflitos resolvidos e Dashboard enviado ao SharePoint." })).toBeVisible();
  const { post } = await (await request.get("/__fixture_conflitos")).json();
  expect(post).toEqual({ escolhas: { c1: "site", c2: "sharepoint", c3: "sharepoint" }, enviar: true, versao_importacao: "versao-fixture-conflitos" });
});

const ESTADO_ENVIAR = { estado: "em_andamento", rotina: "enviar", inicio: "2026-10-28T10:40:00-03:00", log: { arquivo: "", offset: 0, linhas: [] }, ultima: null };
const ESTADO_LIVRE = { estado: "livre", rotina: "", ultima: { id: "enviar-fixture", status: "concluido", rotina: "enviar" } };

// Conta só as consultas à rota de conflitos (a lista da tela), sem mexer na resposta da fixture.
function contarConflitos(page) {
  const contagem = { n: 0 };
  page.on("request", r => { if (r.method() === "GET" && new URL(r.url()).pathname === "/api/sebrae/dashboard/conflitos") contagem.n += 1; });
  return contagem;
}

test("fim do enviar iniciado pelo Atualizar Dashboard, com a aba Automação oculta, recarrega os conflitos", async ({ page, request }) => {
  test.setTimeout(60_000);
  let fase = "livre";
  let consultasEnviar = 0;
  await page.route("**/api/automacao/estado*", route => {
    if (fase === "andando") consultasEnviar += 1;
    return route.fulfill({ json: fase === "andando" ? ESTADO_ENVIAR : ESTADO_LIVRE });
  });
  await page.route("**/api/sebrae/dashboard/atualizar", route => { fase = "andando"; return route.continue(); });
  const conflitos = contarConflitos(page);
  const { painel, antigo } = await abrirAntigo(page, request);
  await completarCampos(antigo);
  await expect(page.locator("#tab-panel-automacao")).toBeHidden(); // sem a aba Automação o polling dela não roda sozinho
  await painel.locator("#btn-sebrae-atualizar").click();
  const modal = page.locator("#modal-confirmar-acao");
  await expect(modal).toBeVisible();
  await Promise.all([page.waitForEvent("download"), modal.locator("#btn-confirmar-acao-ok").click()]); // atualiza e envia: a fixture devolve enviar.iniciado
  await expect.poll(() => consultasEnviar, { timeout: 15000 }).toBeGreaterThan(1); // a Automação acompanha sozinha
  const antes = conflitos.n;
  fase = "livre"; // a rotina enviar terminou
  await expect.poll(() => conflitos.n, { timeout: 15000 }).toBeGreaterThan(antes);
  // Só o acompanhamento entregue à Automação (acompanharExecucaoAutomacao) avisa o fim; o polling comum não avisa.
  await expect(page.locator(TOAST).filter({ hasText: "Enviar Dashboard atualizado ao SharePoint:" })).toBeVisible();
});

test("enviar que terminou entre o Atualizar Dashboard e a consulta da Automação recarrega os conflitos", async ({ page, request }) => {
  await page.route("**/api/automacao/estado*", route => route.fulfill({ json: ESTADO_LIVRE }));
  const conflitos = contarConflitos(page);
  const { painel, antigo } = await abrirAntigo(page, request);
  await completarCampos(antigo);
  await painel.locator("#btn-sebrae-atualizar").click();
  const modal = page.locator("#modal-confirmar-acao");
  await expect(modal).toBeVisible();
  const antes = conflitos.n;
  await Promise.all([page.waitForEvent("download"), modal.locator("#btn-confirmar-acao-ok").click()]);
  await expect.poll(() => conflitos.n, { timeout: 10000 }).toBeGreaterThan(antes);
});

test("fim do reenviar (sem itens em resultados, com conflitos) recarrega a lista de conflitos", async ({ page }) => {
  let fase = "antes";
  let consultasAndando = 0;
  const resultado = { acao: "reenviar_pendente", iniciado_em: "2026-10-28T10:20:00-03:00", em_andamento: false, resultados: [], pulados: [] };
  const copia = "data/state/sebrae_dashboard_pendente/Dashboard Operacional_SEBRAE (pendente 2026-10-28 1030).xlsx";
  await page.route("**/api/sebrae/finalizar-softexpert", route => {
    if (fase === "antes") return route.fulfill({ json: { em_andamento: false, resultado: null, conflitos: 0, sharepoint: { falhou: true, motivo: "o SharePoint pediu login de novo", copia_local: copia, sugestoes: [] } } });
    if (++consultasAndando === 1) return route.fulfill({ json: { em_andamento: true, resultado: { ...resultado, em_andamento: true }, conflitos: 0, sharepoint: null } });
    return route.fulfill({ json: { em_andamento: false, resultado, conflitos: 1, sharepoint: null } });
  });
  await page.route("**/api/sebrae/dashboard/pendente/reenviar", route => { fase = "andando"; return route.fulfill({ status: 202, json: { iniciado: true } }); });
  const conflitos = contarConflitos(page);
  await page.goto("/");
  await page.locator("#tab-automacao").click();
  await page.locator("#btn-sebrae-abrir-chamados").click();
  const aviso = page.locator('[data-cockpit-tool-panel="sebrae-chamados"] #sebrae-sharepoint-aviso');
  await expect(aviso.locator("#btn-sebrae-reenviar")).toBeEnabled();
  const antes = conflitos.n;
  await aviso.locator("#btn-sebrae-reenviar").click();
  await expect.poll(() => consultasAndando, { timeout: 10000 }).toBeGreaterThan(1); // andando e depois concluído
  await expect.poll(() => conflitos.n, { timeout: 10000 }).toBeGreaterThan(antes);
});

test("sessão vencida (401) na consulta da automação durante o reenvio dos conflitos para na 1ª consulta e mostra o texto aprovado", async ({ page, request }) => {
  let expirou = false;
  let consultas = 0;
  await page.route("**/api/automacao/estado*", route => expirou
    ? route.fulfill({ status: 401, json: { detail: "Sessão ausente." } })
    : route.fulfill({ json: ESTADO_LIVRE }));
  page.on("request", r => { const u = new URL(r.url()); if (expirou && u.pathname === "/api/automacao/estado" && u.search === "") consultas += 1; }); // só a do acompanharEnvio (sem ?offset)
  const { painel } = await abrirPainel(page, request, "&conflitos=1");
  const secao = painel.locator("#sebrae-conflitos");
  await expect(secao.getByRole("group")).toHaveCount(3);
  await secao.getByRole("group").first().getByRole("radio", { name: "Usar o do site" }).check();
  await secao.getByRole("group").nth(1).getByRole("radio", { name: "Manter o do SharePoint" }).check();
  await secao.getByRole("group").nth(2).getByRole("radio", { name: "Manter o do SharePoint" }).check();
  expirou = true;
  await secao.getByRole("button", { name: "Salvar escolhas e reenviar", exact: true }).click();
  await expect(secao.locator("#sebrae-conflitos-status")).toHaveText("A sessão do Simpress expirou. Abra o site de novo pelo iniciar_servidor.bat para continuar.");
  await page.waitForTimeout(4500); // mais que o intervalo de 3 s: nenhuma segunda consulta
  expect(consultas).toBe(1);
});

test("Conflitos de edição: sem rolagem horizontal de 320px a 2560px e sem falha de acessibilidade nos dois temas", async ({ page, request }) => {
  const { painel } = await abrirPainel(page, request, "&conflitos=1");
  const secao = painel.locator("#sebrae-conflitos");
  await expect(secao).toBeVisible();
  for (const largura of [320, 360, 768, 1280, 2560]) {
    await page.setViewportSize({ width: largura, height: 800 });
    await expect(secao.getByRole("group").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${largura}px`).toBe(true);
    expect(await secao.evaluate(no => no.scrollWidth <= no.clientWidth), `seção a ${largura}px`).toBe(true);
  }
  for (const tema of ["light", "dark"]) {
    await page.evaluate(valor => document.documentElement.setAttribute("data-theme", valor), tema);
    const resultado = await new AxeBuilder({ page }).include("#sebrae-conflitos").analyze();
    expect(resultado.violations.map(v => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  }
});

test("Enviar ao SharePoint pede confirmação: Cancelar e Esc não enviam; Confirmar envia com confirmado: true", async ({ page, request }) => {
  const { painel, antigo } = await abrirAntigo(page, request);
  await completarCampos(antigo);
  const modal = page.locator("#modal-confirmar-acao");
  await painel.locator("#btn-sebrae-atualizar").click();
  await Promise.all([page.waitForEvent("download"), page.keyboard.press("Escape")]); // gera a cópia atualizada: libera o botão Enviar
  const enviar = painel.locator("#btn-sebrae-enviar");
  await expect(enviar).toBeEnabled();
  const posts = [];
  await page.route("**/api/automacao/executar", route => {
    posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ detail: "Rotina sintética recusada no teste." }) });
  });

  await enviar.click();
  await expect(modal).toBeVisible();
  await expect(modal).toContainText("Enviar ao SharePoint?");
  await expect(modal.locator("#btn-confirmar-acao-ok")).toHaveText("Enviar ao SharePoint");
  await modal.locator("#btn-confirmar-acao-cancelar").click();
  await expect(modal).toBeHidden();
  await expect(enviar).toBeEnabled();
  expect(posts).toHaveLength(0);

  await enviar.click();
  await expect(modal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  await expect(enviar).toBeEnabled();
  expect(posts).toHaveLength(0);

  await enviar.click();
  await expect(modal).toBeVisible();
  await modal.locator("#btn-confirmar-acao-ok").click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toEqual({ rotina: "enviar", confirmado: true });
});

// Cartões de Finalizados (F5): o React desenha a lista; o servidor da fixture ganha aqui finalizados sintéticos por `page.route` em /api/sebrae/novos.
const FIN = "UTIC-2026-1100";
const FINALIZADO_BASE = {
  numero: FIN, encerrado_em: "27/10/2026 14:05", em: "2026-10-27T14:06:00-03:00", descricao: "Teclado trocado.", pdf: null,
  ficha: { titulo: "Teclado", solicitante: "Ana", fatos: [["Solicitante", "Ana"]], detalhes: [], manuais: { A: "CLIENTE" } },
};
async function abrirFinalizados(page, request, finalizados = [{}]) {
  await page.route("**/api/sebrae/novos", async rota => {
    const resposta = await rota.fetch();
    const json = await resposta.json();
    json.importado.finalizados = finalizados.map(f => ({ ...FINALIZADO_BASE, ...f })); // lido a cada pedido: o teste pode mudar `finalizados` antes de recarregar
    await rota.fulfill({ response: resposta, json });
  });
  const { painel } = await abrirPainel(page, request);
  await painel.locator("#sebrae-aba-finalizados").click();
  return painel;
}
const linhaFinalizada = (painel, numero = FIN) => painel.locator(`#sebrae-finalizados-lista details.sebrae-finalizado[data-numero="${numero}"]`);
// O resumo do acordeão fica escondido pelo layout lista + detalhe; o clique real do DOM (o mesmo que o React escuta) vai direto no nó.
const clicarResumo = linha => linha.locator("> summary").evaluate(no => no.click());

test("o finalizado é só leitura, com a zona Concluída e sem pendências", async ({ page, request }) => {
  const painel = await abrirFinalizados(page, request, [{ observacao: "Observação sintética do andamento." }]);
  const linha = linhaFinalizada(painel);
  await abrirItemAntigo(linha);
  const cartao = linha.locator("article.sebrae-chamado--finalizado");
  await expect(cartao.locator(".sebrae-chamado__selo")).toHaveText("Finalizado");
  await expect(cartao.locator(".sebrae-zona--finalizacao .sebrae-zona__selo")).toHaveText("Concluída");
  await expect(cartao.locator("li.sebrae-pend")).toHaveCount(0);
  await expect(cartao.locator("textarea").first()).toHaveJSProperty("readOnly", true);
  await expect(cartao.locator("textarea").first()).toHaveAttribute("placeholder", " ");
  const campos = cartao.locator("input[data-sebrae-campo]");
  await expect(campos).toHaveCount(6);
  expect(await campos.evaluateAll(nos => nos.map(no => no.dataset.sebraeCampo + (no.disabled ? ":off" : ":on")))).toEqual(["A:off", "B:off", "D:off", "J:off", "R:off", "S:off"]);
  await expect(cartao.locator('[data-sebrae-campo="D"]')).toHaveValue("FINALIZADO");
  await expect(cartao.locator('[data-sebrae-campo="D"]')).toHaveClass(/sebrae-status--finalizado/);
  await expect(cartao.locator('[data-sebrae-campo="R"]')).toHaveValue("27/10/2026 14:05");
  await expect(cartao.locator('[data-sebrae-campo="A"]')).toHaveValue("CLIENTE");
  await expect(cartao.locator("textarea[data-sebrae-descricao]")).toHaveValue("Teclado trocado.");
  const observacao = cartao.locator("textarea[data-sebrae-observacao]");
  await expect(observacao).toHaveValue("Observação sintética do andamento.");
  await expect(observacao).toHaveJSProperty("readOnly", true);
  await expect(observacao).toHaveAttribute("maxlength", "4000");
});

test("o finalizado por outro técnico leva o selo exato no resumo da lista Finalizados; o finalizado pelo SoftExpert não", async ({ page, request }) => {
  const lista = [{ status: "ok" }];
  const painel = await abrirFinalizados(page, request, lista);
  await expect(painel.locator("summary.sebrae-finalizado__resumo")).toContainText(FIN);
  await expect(painel.locator("summary.sebrae-finalizado__resumo .sebrae-selo")).toHaveCount(0);
  lista[0].status = "finalizado_outro_tecnico";
  await page.evaluate(() => document.dispatchEvent(new Event("simpress:chamados-atualizados")));
  const selo = painel.locator("summary.sebrae-finalizado__resumo .sebrae-selo");
  await expect(selo).toHaveCount(1);
  await expect(selo).toHaveText("Finalizado por outro técnico");
  await expect(painel.locator("summary.sebrae-finalizado__resumo")).toContainText(FIN);
  await expect(linhaFinalizada(painel).locator(".sebrae-chamado__resultado")).toHaveText(/^Finalizado por outro técnico \(confirmado por você\): Dashboard atualizado com a DT ENCERRAMENTO informada/);
});

test("a OS do cartão finalizado é um botão que abre a janela Chamado × OS, sem pedido além de GET", async ({ page, request }) => {
  const painel = await abrirFinalizados(page, request, [{ ficha: { ...FINALIZADO_BASE.ficha, fatos: [["Série", "BRJ9"], ["OS", "999"]] } }]);
  const linha = linhaFinalizada(painel);
  await abrirItemAntigo(linha);
  const botao = linha.locator("dd button.sebrae-chamado__os");
  await expect(botao).toHaveText("999");
  await expect(botao).toHaveAttribute("aria-label", "Abrir a OS 999 na janela Chamado × OS");
  const escritas = [];
  page.on("request", req => { if (req.method() !== "GET") escritas.push(`${req.method()} ${req.url()}`); });
  await page.evaluate(() => { // espia a ponte: guarda os argumentos e chama a original
    const original = window.abrirJanelaChamadoOs;
    window.abrirJanelaChamadoOs = (...args) => { window.__chamadaOs = args; return original(...args); };
  });
  await botao.click();
  const janela = page.locator("#chamado-os-janela-chamado");
  await expect(janela).toBeVisible();
  await expect(janela).toContainText(FIN);
  expect(await page.evaluate(() => window.__chamadaOs[0])).toEqual({ chamado: FIN, serie: "BRJ9", os: "999" });
  expect(await botao.evaluate(no => window.__chamadaOs[1] === no)).toBe(true);
  expect(escritas).toEqual([]);
});

test("ficha legada malformada preserva as partes válidas do cartão finalizado", async ({ page, request }) => {
  const painel = await abrirFinalizados(page, request, [{ ficha: { titulo: "Teclado", solicitante: "Ana", fatos: [null, "inválido", ["incompleto"], ["Solicitante", "Ana"]], detalhes: [null, ["incompleto"], ["Descrição", "Válida"]], manuais: {} } }]);
  const linha = linhaFinalizada(painel);
  await abrirItemAntigo(linha);
  await expect(linha).toContainText("Teclado");
  await expect(linha).toContainText("Ana");
  const descricao = linha.locator("details.sebrae-chamado__texto--direto");
  await expect(descricao).toContainText("Válida");
  await expect(descricao).toHaveJSProperty("open", true);
  await descricao.locator("summary").click({ force: true });
  await expect(descricao).toHaveJSProperty("open", true); // o resumo da Descrição não a fecha
});

test("PDF pendente de chamado finalizado também tem retry acessível após reload", async ({ page, request }) => {
  const painel = await abrirFinalizados(page, request, [{ pdf_remocao_pendente: true }]);
  const linha = linhaFinalizada(painel);
  await abrirItemAntigo(linha);
  const botao = linha.locator(`button[data-sebrae-pdf-remocao="${FIN}"]`);
  await expect(botao).toBeVisible();
  await expect(botao).toHaveText("Tentar remover novamente o PDF antigo");
  const aviso = botao.locator("xpath=following-sibling::p[1]");
  await expect(aviso).toHaveAttribute("role", "status");
  await expect(aviso).toHaveText("Remoção de PDF pendente.");
  await page.route(`**/api/sebrae/chamados/${FIN}/anexo?somente_pendentes=true`, rota => rota.fulfill({ json: { numero: FIN, pdf: null, pdf_remocao_pendente: false } }));
  const [pedido] = await Promise.all([page.waitForRequest(req => req.method() === "DELETE"), botao.click()]);
  expect(new URL(pedido.url()).pathname + new URL(pedido.url()).search).toBe(`/api/sebrae/chamados/${FIN}/anexo?somente_pendentes=true`);
  await expect(botao).toBeHidden();
  await expect(aviso).toHaveText("PDF antigo removido.");
});

test("finalizado sem PDF pendente não tem o botão de retry nem o aviso", async ({ page, request }) => {
  const painel = await abrirFinalizados(page, request, [{}]);
  const linha = linhaFinalizada(painel);
  await abrirItemAntigo(linha);
  await expect(linha.locator("[data-sebrae-pdf-remocao]")).toHaveCount(0);
  await expect(linha.locator(".sebrae-final__anexo p[role=status]")).toHaveCount(0);
});

test("Desfazer finalização aparece só no finalizado por outro técnico; o clique pede confirmação e cancelar não envia nada", async ({ page, request }) => {
  const lista = [{ status: "ok" }];
  const painel = await abrirFinalizados(page, request, lista);
  await expect(painel.locator("[data-sebrae-desfazer-outro-tecnico]")).toHaveCount(0);
  lista[0].status = "finalizado_outro_tecnico";
  await page.evaluate(() => document.dispatchEvent(new Event("simpress:chamados-atualizados")));
  const linha = linhaFinalizada(painel);
  const botao = linha.locator(`[data-sebrae-desfazer-outro-tecnico="${FIN}"]`);
  await expect(botao).toHaveCount(1);
  await expect(botao).toHaveText("Desfazer finalização");
  await expect(botao).toHaveAttribute("type", "button");
  await abrirItemAntigo(linha);
  const posts = [];
  page.on("request", req => { if (req.method() === "POST") posts.push(req.url()); });
  await botao.click();
  const modal = page.locator("#modal-confirmar-acao");
  await expect(modal).toContainText("o SharePoint não é revertido");
  await modal.locator("#btn-confirmar-acao-cancelar").click();
  await expect(modal).toBeHidden();
  expect(posts).toEqual([]);
});

test("campo de observação é renderizado no finalizado: só leitura, com o valor do servidor e sem feedback de salvamento", async ({ page, request }) => {
  const painel = await abrirFinalizados(page, request, [{ observacao: "Observação sintética." }]);
  const linha = painel.locator(`#sebrae-finalizados-lista li details.sebrae-finalizado`);
  await abrirItemAntigo(linhaFinalizada(painel));
  const campo = linha.locator(`textarea[data-sebrae-observacao="${FIN}"]`);
  await expect(campo).toHaveValue("Observação sintética.");
  await expect(campo).toHaveJSProperty("readOnly", true);
  await expect(linha.locator(".sebrae-obs__feedback")).toHaveCount(0);
});

const FIN2 = "UTIC-2026-1090";
test("um chamado aberto por vez: abrir um finalizado fecha o outro", async ({ page, request }) => {
  const painel = await abrirFinalizados(page, request, [{ numero: FIN2 }, {}]);
  const [a, b] = [linhaFinalizada(painel, FIN2), linhaFinalizada(painel, FIN)];
  await abrirItemAntigo(a); // desktop: o primeiro já abre sozinho; celular: escolhe na lista
  await expect(a).toHaveJSProperty("open", true);
  await clicarResumo(b); // o toggle real do details; o resumo é escondido pelo layout lista + detalhe, então o foco no Recolher fica fora do alcance de um usuário
  await expect(b).toHaveJSProperty("open", true);
  await expect(a).toHaveJSProperty("open", false);
});

test("um chamado aberto por vez: abrir um novo fecha o finalizado aberto", async ({ page, request }) => {
  const painel = await abrirFinalizados(page, request);
  const fin = linhaFinalizada(painel);
  await abrirItemAntigo(fin);
  await expect(fin).toHaveJSProperty("open", true);
  await painel.locator("#sebrae-aba-novos").click();
  const novo = cartaoNovo(painel);
  await abrirItemNovo(novo);
  await expect(novo.locator("xpath=ancestor::details[1]")).toHaveJSProperty("open", true);
  await expect(fin).toHaveJSProperty("open", false);
});

test("finalizado em destaque: selos e classe só no cartão marcado; o botão alterna, grava 1 PUT e não redesenha nem perde o foco", async ({ page, request }) => {
  await simularDestaques(page, { [FIN]: { observacao: "", atualizado_em: null, destaque: true, destaque_em: "2026-11-05T09:00:00-03:00" } });
  const painel = await abrirFinalizados(page, request, [{ numero: FIN2 }, {}]);
  const [a, b] = [linhaFinalizada(painel, FIN2), linhaFinalizada(painel, FIN)];
  await expect(b.locator("article")).toHaveClass(/sebrae-chamado--destaque/);
  await expect(a.locator("article")).not.toHaveClass(/sebrae-chamado--destaque/);
  await expect(b.locator("[data-sebrae-destaque-selo]")).toHaveCount(2);
  expect(await b.locator("[data-sebrae-destaque-selo]").evaluateAll(nos => nos.map(no => no.hidden))).toEqual([false, false]);
  expect(await a.locator("[data-sebrae-destaque-selo]").evaluateAll(nos => nos.map(no => no.hidden))).toEqual([true, true]);
  await expect(a.locator(`[data-sebrae-destaque="${FIN2}"]`)).toHaveCount(1);
  await abrirItemAntigo(a);
  const botao = a.locator(`button[data-sebrae-destaque="${FIN2}"]`);
  await botao.evaluate(no => { window.__botaoAntes = no; });
  await botao.focus();
  let puts = 0;
  page.on("request", req => { if (req.method() === "PUT" && req.url().includes("/destaque")) puts += 1; });
  await botao.click();
  await expect(botao).toHaveAttribute("aria-pressed", "true");
  await expect(a.locator("article")).toHaveClass(/sebrae-chamado--destaque/);
  expect(await a.locator("[data-sebrae-destaque-selo]").evaluateAll(nos => nos.map(no => no.hidden))).toEqual([false, false]);
  await expect(a.locator("header [data-sebrae-destaque-selo]")).toBeVisible();
  await expect(botao).toBeFocused();
  expect(await botao.evaluate(no => no === window.__botaoAntes)).toBe(true); // o cartão não foi refeito
  await expect(a).toHaveJSProperty("open", true);
  expect(puts).toBe(1);
});

test("recarga da lista preserva o foco no botão de destaque do finalizado", async ({ page, request }) => {
  await simularDestaques(page);
  const painel = await abrirFinalizados(page, request);
  const linha = linhaFinalizada(painel);
  await abrirItemAntigo(linha);
  const botao = linha.locator(`button[data-sebrae-destaque="${FIN}"]`);
  await botao.focus();
  await botao.evaluate(no => { window.__botaoAntes = no; });
  const recarga = page.waitForResponse(r => r.url().endsWith("/api/sebrae/novos"));
  await page.evaluate(() => document.dispatchEvent(new Event("simpress:chamados-atualizados")));
  await recarga;
  await expect.poll(() => botao.evaluate(no => document.activeElement === no && no !== window.__botaoAntes)).toBe(true); // cartão novo, mesmo foco
  await expect(page.locator("#sebrae-finalizados-lista").locator(":focus")).toHaveCount(1);
});

test("finalizados com mais de 25: 5 linhas começam hidden e o hidden sobrevive ao redesenho do destaque", async ({ page, request }) => {
  await simularDestaques(page);
  const muitos = Array.from({ length: 30 }, (_, i) => ({ numero: `UTIC-2026-${2000 + i}` }));
  const painel = await abrirFinalizados(page, request, muitos);
  const itens = painel.locator("#sebrae-finalizados-lista > li");
  await expect(itens).toHaveCount(30);
  const escondidos = await itens.evaluateAll(nos => nos.filter(no => no.hidden).length);
  expect(escondidos).toBe(5); // a página mostra 25; o resto espera o Carregar mais
  await painel.locator('[data-sebrae-destaque="UTIC-2026-2000"]').first().evaluate(no => no.click());
  await expect(painel.locator("#sebrae-destaque-anuncio")).toHaveText("Destaque marcado.");
  expect(await itens.evaluateAll(nos => nos.filter(no => no.hidden).length)).toBe(5); // o redesenho do destaque não devolve nem tira o hidden do li
});

test("filtro da F5: a Série de um finalizado acha só ele (contagem exata) e esconde o outro", async ({ page, request }) => {
  const serie = valor => ({ ficha: { ...FINALIZADO_BASE.ficha, fatos: [["Série", valor]] } });
  const painel = await abrirFinalizados(page, request, [{ numero: "UTIC-2026-4001", ...serie("ZQSERIE1") }, { numero: "UTIC-2026-4002", ...serie("ZQSERIE2") }]);
  await painel.locator("#btn-sebrae-filtro").click();
  await painel.locator("#sebrae-filtro-termo").fill("ZQSERIE1");
  await expect(painel.locator("#sebrae-filtro-resultado")).toHaveText("1 chamado(s) encontrado(s)");
  await expect(painel.locator("#sebrae-aba-finalizados")).toHaveAttribute("aria-label", "Finalizados: 1 chamado encontrado");
  const item = n => painel.locator(`#sebrae-finalizados-lista > li[data-numero="UTIC-2026-${n}"]`);
  await expect(item(4001)).not.toHaveAttribute("hidden", ""); // a lista de cartões fica atrás da lista mestre: confere o atributo, não a visibilidade
  await expect(item(4002)).toHaveAttribute("hidden", "");
});

test("Carregar mais dos finalizados: o clique mostra o li 25 e põe o foco no 26º item da lista mestre", async ({ page, request }) => {
  const muitos = Array.from({ length: 30 }, (_, i) => ({ numero: `UTIC-2026-${2000 + i}` }));
  const painel = await abrirFinalizados(page, request, muitos);
  const itens = painel.locator("#sebrae-finalizados-lista > li");
  await expect(itens.nth(25)).toBeHidden();
  const botoes = painel.locator("#sebrae-finalizados-mestre [data-sebrae-mestre]");
  await mostrarMestre(page, painel, botoes.first());
  await painel.locator("#sebrae-finalizados .sebrae-mais__botao").click();
  await expect(painel.locator("#sebrae-finalizados [data-sebrae-mais]")).toBeHidden();
  await expect(itens.nth(25)).not.toHaveAttribute("hidden", "");
  await expect(botoes.nth(25)).toBeFocused();
});

test("chips da última leitura: Esc com o popover aberto fecha só o popover e devolve o foco ao chip; o segundo Esc fecha o F5", async ({ page, request }) => {
  await page.route("**/api/sebrae/antigos/ler", rota => (rota.request().method() === "GET" ? rota.fulfill({ json: LEITURA_COM_FALHAS }) : rota.fallback()));
  const { painel } = await abrirPainel(page, request);
  const botao = painel.locator("#btn-sebrae-falhas");
  const popover = painel.locator("#sebrae-falhas-popover");
  await botao.click();
  await expect(popover).toBeVisible();
  await painel.locator("#sebrae-aba-novos").focus(); // o foco não está no chip: o Esc precisa devolvê-lo
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(botao).toBeFocused();
  await expect(painel).toBeVisible(); // o F5 continua aberto
  await page.keyboard.press("Escape");
  await expect(painel).toBeHidden();
});

test("chips da última leitura: popover aberto no F5, F6 troca de painel e o Esc fecha o F6 (não é engolido)", async ({ page, request }) => {
  await page.route("**/api/sebrae/antigos/ler", rota => (rota.request().method() === "GET" ? rota.fulfill({ json: LEITURA_COM_FALHAS }) : rota.fallback()));
  const { painel } = await abrirPainel(page, request);
  await painel.locator("#btn-sebrae-falhas").click();
  await expect(painel.locator("#sebrae-falhas-popover")).toBeVisible();
  await page.keyboard.press("F6");
  const os = page.locator('[data-cockpit-tool-panel="chamados"]');
  await expect(os).toBeVisible();
  await expect(painel).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(os).toBeHidden();
});

test("chips da última leitura: popover aberto, F5 fechado sem clique e F6 aberto sem clique: o Esc fecha o F6 (não é engolido)", async ({ page, request }) => {
  await page.route("**/api/sebrae/antigos/ler", rota => (rota.request().method() === "GET" ? rota.fulfill({ json: LEITURA_COM_FALHAS }) : rota.fallback()));
  const { painel } = await abrirPainel(page, request);
  await painel.locator("#btn-sebrae-falhas").click();
  await expect(painel.locator("#sebrae-falhas-popover")).toBeVisible();
  await page.evaluate(() => window.fecharPainelCockpit(false)); // o mesmo que Ctrl+K/F1 fazem: fecha o F5 sem clique
  await expect(painel).toBeHidden();
  await page.evaluate(() => window.abrirChamadoDaOs([], "SERIE-X", "OS-X")); // abre o F6 sem clique
  const os = page.locator('[data-cockpit-tool-panel="chamados"]');
  await expect(os).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(os).toBeHidden();
});
