const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;
const { abrirPainel, abrirItemAntigo, abrirItemNovo, abrirChamadosPelaNavegacao, mostrarMestre, ROTULO_DESCRICAO, BOTAO_FINALIZAR, abrirAntigo, completarCampos, TOAST } = require("./support/sebrae-dashboard.cjs");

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
