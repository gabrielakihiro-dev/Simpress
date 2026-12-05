const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;
const { abrirCartao, abrirPainel, abrirItemAntigo, abrirItemNovo, abrirSecaoAntigos, abrirChamadosPelaNavegacao, mostrarMestre, ROTULO_DESCRICAO, BOTAO_FINALIZAR, abrirAntigo, completarCampos, TOAST } = require("./support/sebrae-dashboard.cjs");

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

const BOTAO_REENVIAR = "Tentar substituir de novo";

async function descreverChamado(antigo, texto = "Troquei o teclado e testei a digitação.") {
  const campo = antigo.getByLabel(ROTULO_DESCRICAO);
  await campo.fill(texto);
  await expect(antigo.locator(".sebrae-chamado__feedback").first()).toHaveText("Descrição salva.");
  return campo;
}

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
