const { test, expect } = require("@playwright/test");
const { abrirEtapaTransporte } = require("./support/etapas-transporte.cjs");

// Coleta de peças (F2 Transporte). Dados 100% sintéticos; toda rota usada é interceptada (padrões, geração e Outlook):
// nada chega ao Outlook real e nenhum e-mail é enviado (o teste confere modo "abrir" e confirmado "false").

const PADROES = {
  nome: "Pessoa Teste", matricula: "0000", depto: "Setor Teste", centro_custo: "CC-TESTE", telefone: "(00) 00000-0000",
  cliente: "Cliente Teste", cnpj: "00.000.000/0001-00", horario: "08:00 às 17:00", endereco: "Rua Teste", numero: "1", uf: "PR",
  cep: "00000-000", bairro: "Bairro Teste", complemento: "", cidade: "Cidade Teste", contato1: "Contato Um", contato1_depto: "Depto Um",
  contato1_tel: "(00) 00000-0001", contato2: "Contato Dois", contato2_depto: "Depto Dois", contato2_tel: "", estado: "NOVAS",
};
const DO_MODELO = { ...PADROES, cidade: "Cidade do Modelo", nome: "Nome do Modelo" };
const NOME_ARQUIVO = "Solicitacao_Coleta_NF123456_04-12-2026.xlsx";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const CONTAS = [{ id: "sebrae", rotulo: "Sebrae", email: "a@exemplo.test" }, { id: "simpress", rotulo: "Simpress", email: "b@exemplo.test" }, { id: "vazia", rotulo: "Sem e-mail", email: "" }];

// Fuso de Brasília: 23h50 de 04/12 aqui já é 05/12 em UTC; a tela tem de mostrar a data local.
test.use({ timezoneId: "America/Sao_Paulo" });

async function preparar(page, { contas = CONTAS, modelos = [], email = { json: { status: "aberto" } }, contaColeta = "simpress", padroesFalhas = 0, modeloSituacao = "ok", coleta = null, configFalha = false, configAtrasoMs = 0, modelosDepois = null, estadoPadrao = "NOVAS" } = {}) {
  const s = { gerar: [], email: [], padroesPut: [], modeloCriado: [], modeloPut: [], coletaPut: [], padroesGet: 0, leituras: 0 };
  await page.clock.setFixedTime(new Date("2026-12-04T23:50:00-03:00"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/coleta-pecas/padroes", route => {
    if (route.request().method() === "PUT") {
      const corpo = route.request().postDataJSON();
      s.padroesPut.push(corpo);
      return route.fulfill({ json: { padroes: corpo, origem: "arquivo", padroes_modelo: DO_MODELO, modelo: "ok", arquivo_invalido: false } });
    }
    if (s.padroesGet++ < padroesFalhas) return route.fulfill({ status: 500, json: { detail: "Falha ao ler os padrões." } });
    return route.fulfill({ json: { padroes: { ...PADROES, estado: estadoPadrao }, origem: "arquivo", padroes_modelo: DO_MODELO, modelo: modeloSituacao, arquivo_invalido: false } });
  });
  await page.route("**/api/gerar-planilha/coleta", route => {
    s.gerar.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      headers: { "Content-Type": XLSX, "Content-Disposition": `attachment; filename="${NOME_ARQUIVO}"; filename*=UTF-8''${NOME_ARQUIVO}` },
      body: Buffer.from("PK\u0003\u0004teste"),
    });
  });
  await page.route("**/api/outlook/**", async route => {
    const p = route.request();
    const caminho = new URL(p.url()).pathname.replace("/api/outlook", "");
    if (p.method() === "GET" && caminho === "/email/configuracao" && configFalha) return route.fulfill({ status: 500, json: { detail: "Falha." } });
    if (configAtrasoMs && caminho === "/email/configuracao") await new Promise(r => setTimeout(r, configAtrasoMs));
    if (p.method() === "GET" && caminho === "/email/configuracao") return route.fulfill({ json: { contas, modelos: modelosDepois && ++s.leituras > 1 ? modelosDepois : modelos, conta_coleta: contaColeta, diretorio: { disponivel: false } } });
    if (p.method() === "POST" && caminho === "/email/modelos") { s.modeloCriado.push(p.postDataJSON()); return route.fulfill({ json: { id: "coleta", nome: "Coleta de peças" } }); }
    if (p.method() === "PUT" && caminho === "/email/coleta") {
      s.coletaPut.push(p.postDataJSON());
      return route.fulfill(coleta || { json: { id: "coleta", nome: "Coleta de peças", ...p.postDataJSON() } });
    }
    if (p.method() === "PUT" && caminho.startsWith("/email/modelos/")) {
      s.modeloPut.push(p.postDataJSON());
      return route.fulfill({ json: { id: "coleta", nome: "Coleta de peças", ...p.postDataJSON() } });
    }
    if (p.method() === "POST" && caminho === "/email") { s.email.push(p.postDataBuffer().toString("latin1")); return route.fulfill(email); }
    return route.fulfill({ status: 404, json: { detail: "Rota não simulada." } });
  });
  await page.goto("/");
  await page.locator("#tab-retirada-entrega").click();
  await page.getByRole("button", { name: "Coleta de peças" }).click();
  await expect(page.locator("#coleta-titulo")).toBeVisible();
  if (!padroesFalhas) await expect(page.locator("#coleta-nome")).toHaveValue("Pessoa Teste");
  return s;
}

const CORPO_PADRAO = "Olá,\n\nSolicito a coleta de peças no Sebrae conforme o Anexo.\n\nAtt.";
const modeloCorpo = corpo => [{ id: "coleta", nome: "Coleta de peças", assunto: "", corpo, para: "", cc: "" }];
// Corpo multilinha: vai até o próximo delimitador do multipart; decodifica UTF-8.
const campoLongo = (multipart, nome) => {
  const m = multipart.match(new RegExp(`name="${nome}"\\r\\n\\r\\n([\\s\\S]*?)\\r\\n--`));
  return m ? Buffer.from(m[1], "latin1").toString("utf8").replace(/\r\n/g, "\n") : undefined;
};

const campo = (multipart, nome) => (multipart.match(new RegExp(`name="${nome}"\\r\\n\\r\\n([^\\r]*)\\r\\n`)) || [])[1];

async function preencher(page) {
  await page.locator("#coleta-nf").fill("123456");
  await page.locator("#coleta-quantidade").fill("2");
  await page.locator("#coleta-peso").fill("3,5");
}

test("transferência segue como estava e a coleta alterna pelo seletor", async ({ page }) => {
  await preparar(page);
  await expect(page.locator("#nlt-etapas")).toBeHidden();
  await page.getByRole("button", { name: "Transferência de equipamento" }).click();
  await expect(page.locator("#nlt-etapas")).toBeVisible();
  await expect(page.locator("#coleta-titulo")).toBeHidden();
});

test("preencher, Agora com a data local, NOVAS/USADAS e contador", async ({ page }) => {
  await preparar(page);
  // Layout B: os campos de Solicitante e Local começam recolhidos (resumo no cartão Dados padrão) e o Editar os expande ali mesmo.
  await expect(page.locator("#coleta-cidade")).toBeHidden();
  await expect(page.locator("#coleta-editar")).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".coleta__progresso")).toHaveCount(0);
  await page.locator("#coleta-editar").click();
  await expect(page.locator("#coleta-editar")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#coleta-cidade")).toBeVisible();
  await expect(page.locator(".coleta__contagem")).toHaveText("Faltam 4 campos");
  await expect(page.locator("#coleta-nf")).toHaveAttribute("inputmode", "numeric");
  await expect(page.locator("#coleta-quantidade")).not.toHaveAttribute("inputmode", /.+/);
  await expect(page.locator("#coleta-peso")).not.toHaveAttribute("inputmode", /.+/);
  await expect(page.locator("#coleta-estado-rotulo + .coleta__estados [aria-pressed=true]")).toHaveText("NOVAS");

  await page.locator("#coleta-agora").click();
  // 23h50 de 04/12 no relógio local continua 04/12 (UTC já seria 05/12 em fuso a oeste de Greenwich).
  await expect(page.locator("#coleta-data")).toHaveValue("04/12/2026");
  await page.locator("#coleta-gerar").click();
  await expect(page.locator("#coleta-status")).toHaveText("Falta preencher: Nota fiscal, Quantidade, Peso.");
  await page.locator("#coleta-nf").fill("1");
  await page.locator("#coleta-quantidade").fill("1");
  await expect(page.locator(".coleta__contagem")).toHaveText("Falta 1 campo");
  await page.locator("#coleta-nf").fill("");
  await page.locator("#coleta-quantidade").fill("");

  await page.locator("#coleta-cidade").fill("Outra Cidade");
  await expect(page.locator("label[for=coleta-cidade] .coleta__etiqueta")).toHaveText("editado");
  await expect(page.locator("label[for=coleta-nome] .coleta__etiqueta")).toHaveText("padrão");
  await expect(page.locator("label[for=coleta-nf] .coleta__etiqueta")).toHaveCount(0); // a etiqueta "você preenche" saiu: o subtítulo do cartão diz isso
  await expect(page.getByText("Você preenche a cada coleta")).toBeVisible();
  await expect(page.locator(".coleta__estado")).toHaveText("Alterações não salvas"); // Cidade editada difere do padrão

  await page.getByRole("button", { name: "USADAS" }).click();
  await expect(page.getByRole("button", { name: "USADAS" })).toHaveAttribute("aria-pressed", "true");
  await page.locator("#coleta-observacao").fill("abc");
  await expect(page.locator(".coleta__contador")).toHaveText("3/250");
  await preencher(page);
  await expect(page.locator(".coleta__contagem")).toHaveText("Pronto para gerar");
  await page.locator("#coleta-voltar-padrao").click();
  await expect(page.locator("#coleta-cidade")).toHaveValue("Cidade Teste");
  await expect(page.locator(".coleta__estado")).toHaveText("Tudo salvo");
  await expect(page.locator(".coleta__nota", { hasText: "APOIO_013" })).toHaveText("O arquivo gerado sai só com a aba APOIO_013.");
});

test("gerar baixa a planilha, mostra a mensagem aprovada e só abre o e-mail", async ({ page, isMobile }) => {
  const s = await preparar(page);
  await page.locator("#coleta-agora").click();
  await page.getByRole("button", { name: "USADAS" }).click();
  await preencher(page);
  const caixa = page.locator("#coleta-abrir-email");
  if (isMobile) {
    await expect(caixa).not.toBeChecked();
    await expect(page.locator(".coleta__email")).toHaveText("Ao gerar, abrir o e-mail no Outlook do computador com a planilha anexada");
    const [baixado] = await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
    expect(baixado.suggestedFilename()).toBe(NOME_ARQUIVO);
    await expect(page.locator("#coleta-baixada")).toHaveText("Planilha baixada no celular.");
    expect(s.email).toHaveLength(0);
    await caixa.check();
  } else {
    await expect(caixa).toBeChecked();
    await expect(page.locator(".coleta__email")).toHaveText("Ao gerar, abrir o e-mail no Outlook com a planilha anexada");
  }
  const [baixado] = await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  expect(baixado.suggestedFilename()).toBe(NOME_ARQUIVO);
  await expect(page.locator("#coleta-status")).toHaveText("Planilha Exportada com Sucesso!");
  if (isMobile) {
    await expect(page.locator("#coleta-baixada")).toHaveText("Planilha baixada no celular. E-mail aberto no Outlook do computador, com a planilha anexada.");
  } else {
    await expect(page.locator("#coleta-baixada")).toContainText(`Planilha baixada: ${NOME_ARQUIVO}`);
    await expect(page.locator("#coleta-baixada")).toContainText("E-mail aberto no Outlook com a planilha anexada. Escreva e envie por lá.");
  }
  const corpo = s.gerar.at(-1);
  expect(corpo).toMatchObject({ data: "04/12/2026", estado: "USADAS", nf: "123456", quantidade: "2", peso: "3,5", nome: "Pessoa Teste" });
  expect(s.modeloCriado).toEqual([{ nome: "Coleta de peças" }]);
  expect(s.modeloPut[0]).toMatchObject({ conta: "simpress", assunto: "Solicitação de Coleta - NF {nf}" });
  expect(s.email).toHaveLength(1);
  const mail = s.email[0];
  expect(campo(mail, "modo")).toBe("abrir");
  expect(campo(mail, "confirmado")).toBe("false");
  expect(campo(mail, "conta")).toBe("simpress");
  expect(Buffer.from(campo(mail, "assunto"), "latin1").toString("utf8")).toBe("Solicitação de Coleta - NF 123456");
  expect(mail).toContain(`name="anexos"; filename="${NOME_ARQUIVO}"`);
});

test("falha do Outlook: a planilha continua baixada e a tela diz o motivo", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: [{ id: "coleta", nome: "Coleta de peças", assunto: "Coleta NF {nf}", corpo: "", para: "", cc: "" }], email: { status: 503, json: { detail: "Outlook indisponível." } } });
  await page.locator("#coleta-agora").click();
  await preencher(page);
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  const [baixado] = await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  expect(baixado.suggestedFilename()).toBe(NOME_ARQUIVO);
  await expect(page.locator("#coleta-falha-email")).toContainText("Outlook indisponível.");
  await expect(page.locator("#coleta-status")).toHaveText("Planilha Exportada com Sucesso!");
  expect(s.modeloCriado).toHaveLength(0);
});

test("estado das peças: abre no salvo e Salvar como padrão o grava", async ({ page }) => {
  const s = await preparar(page, { estadoPadrao: "USADAS" });
  const ativo = page.locator("#coleta-estado-rotulo + .coleta__estados [aria-pressed=true]");
  await expect(ativo).toHaveText("USADAS");
  await page.locator("#coleta-estado-rotulo + .coleta__estados button", { hasText: "NOVAS" }).click();
  await expect(ativo).toHaveText("NOVAS");
  await page.locator("#coleta-salvar-como-padrao").click();
  await expect.poll(() => s.padroesPut.length).toBe(1);
  expect(s.padroesPut[0].estado).toBe("NOVAS");
});

test("estado das peças: Salvar padrões mantém o salvo e Voltar aos dados padrão o restaura", async ({ page }) => {
  const s = await preparar(page, { estadoPadrao: "USADAS" });
  const ativo = page.locator("#coleta-estado-rotulo + .coleta__estados [aria-pressed=true]");
  await page.locator("#coleta-alternar").click();
  await page.locator("#padrao-cidade").fill("Nova Cidade");
  await page.locator("#coleta-salvar-padroes").click();
  await expect.poll(() => s.padroesPut.length).toBe(1);
  expect(s.padroesPut[0].estado).toBe("USADAS");
  await page.locator("#coleta-alternar").click();
  await page.locator("#coleta-estado-rotulo + .coleta__estados button", { hasText: "NOVAS" }).click();
  await expect(ativo).toHaveText("NOVAS");
  await page.locator("#coleta-voltar-padrao").click();
  await expect(ativo).toHaveText("USADAS");
});

test("dados padrão: salvar, voltar ao modelo e estado das alterações", async ({ page }) => {
  const s = await preparar(page);
  await page.locator("#coleta-alternar").click();
  await expect(page.locator("#coleta-titulo")).toHaveText("Dados padrão da coleta");
  await expect(page.locator(".coleta__estado")).toHaveText("Tudo salvo");
  await page.locator("#padrao-cidade").fill("Nova Cidade");
  await expect(page.locator(".coleta__estado")).toHaveText("Alterações não salvas");
  await expect(page.locator("label[for=padrao-cidade] .coleta__etiqueta")).toHaveText("não salvo");
  await page.locator("#coleta-salvar-padroes").click();
  await expect(page.locator("#coleta-status")).toHaveText("Dados padrão salvos neste computador.");
  await expect(page.locator(".coleta__estado")).toHaveText("Tudo salvo");
  expect(s.padroesPut[0].cidade).toBe("Nova Cidade");
  await page.locator("#coleta-voltar-modelo").click();
  await expect(page.locator("#padrao-cidade")).toHaveValue("Cidade do Modelo");
  await expect(page.locator(".coleta__estado")).toHaveText("Alterações não salvas");
});

test("tema escuro: a prévia continua branca e o foco fica visível", async ({ page }) => {
  await preparar(page);
  await page.locator("html").evaluate(r => { r.dataset.theme = "dark"; });
  await expect(page.locator("[data-testid=coleta-papel]")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.locator("#coleta-nf").focus();
  await expect(page.locator("#coleta-nf")).toBeFocused();
  const contorno = await page.locator("#coleta-nf").evaluate(e => getComputedStyle(e).outlineStyle);
  expect(contorno).not.toBe("none");
  // Sem rolagem horizontal.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("falha ao ler os padrões: salvar fica desligado e dá para tentar de novo", async ({ page }) => {
  const s = await preparar(page, { padroesFalhas: 1 });
  await expect(page.locator("#coleta-status")).toHaveText("Falha ao ler os padrões.");
  await expect(page.locator("#coleta-salvar-como-padrao")).toBeDisabled();
  await expect(page.locator("#coleta-gerar")).toBeDisabled();
  await page.locator("#coleta-alternar").click();
  await expect(page.locator("#coleta-salvar-padroes")).toBeDisabled();
  await page.locator("#coleta-reler").click();
  await expect(page.locator("#padrao-nome")).toHaveValue("Pessoa Teste");
  expect(s.padroesGet).toBe(2);
  await page.locator("#coleta-alternar").click();
  await expect(page.locator("#coleta-gerar")).toBeEnabled();
  expect(s.gerar).toHaveLength(0);
  expect(s.padroesPut).toHaveLength(0);
});

test("conta do e-mail é sempre a Simpress: sem seletor; reabrir não gera de novo", async ({ page, isMobile }) => {
  const s = await preparar(page, { contaColeta: null });
  await page.locator("#coleta-agora").click();
  await preencher(page);
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await expect(page.locator("#coleta-para")).toBeVisible();
  await expect(page.locator("#coleta-conta")).toHaveCount(0);
  await expect(page.locator("#coleta-sem-email-conta")).toHaveCount(0);
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect(page.locator("#coleta-baixada")).toContainText("Planilha baixada");
  expect(campo(s.email[0], "conta")).toBe("simpress");
  await page.locator("#coleta-reabrir-email").click();
  await expect.poll(() => s.email.length).toBe(2);
  expect(campo(s.email[1], "conta")).toBe("simpress");
  expect(s.gerar).toHaveLength(1);
  expect(campo(s.email[1], "modo")).toBe("abrir");
  expect(campo(s.email[1], "confirmado")).toBe("false");
});

test("Simpress sem e-mail configurado: avisa na tela e o e-mail não abre, mas a planilha baixa", async ({ page, isMobile }) => {
  const contas = CONTAS.map(c => (c.id === "simpress" ? { ...c, email: "" } : c));
  const s = await preparar(page, { contas });
  await page.locator("#coleta-agora").click();
  await preencher(page);
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await expect(page.locator("#coleta-conta")).toHaveCount(0);
  await expect(page.locator("#coleta-sem-email-conta")).toHaveText("Configure o e-mail da conta Simpress na Configuração local.");
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect(page.locator("#coleta-baixada")).toContainText("Planilha baixada");
  expect(s.email).toHaveLength(0);
});

test("modelo ilegível: a tela explica e continua usando os padrões", async ({ page }) => {
  await preparar(page, { modeloSituacao: "ilegivel" });
  await expect(page.locator(".coleta__aviso[role=alert]").first()).toHaveText(
    "O modelo da coleta de peças (data/planilhas_entrada/_modelos/coleta_pecas.xlsx) não pôde ser lido. Feche-o se estiver aberto em outro programa e tente de novo.");
});

test("telefone digitado vai igual para a planilha e para os dados padrão (sem máscara da Transferência)", async ({ page }) => {
  const s = await preparar(page);
  await page.locator("#coleta-editar").click();
  await page.locator("#coleta-agora").click();
  await preencher(page);
  await page.locator("#coleta-fone").fill("");
  await page.locator("#coleta-fone").pressSequentially("41999998888");
  await expect(page.locator("#coleta-fone")).toHaveValue("41999998888");
  await page.locator("#coleta-abrir-email").uncheck();
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  expect(s.gerar.at(-1).telefone).toBe("41999998888");
  await page.locator("#coleta-alternar").click();
  await page.locator("#padrao-fone").fill("");
  await page.locator("#padrao-fone").pressSequentially("41999998888");
  await expect(page.locator("#padrao-fone")).toHaveValue("41999998888");
  await page.locator("#coleta-salvar-padroes").click();
  await expect(page.locator("#coleta-status")).toHaveText("Dados padrão salvos neste computador.");
  expect(s.padroesPut[0].telefone).toBe("41999998888");
});

test("Ctrl+Enter na Coleta não aciona o Gerar planilha da Transferência escondida", async ({ page }) => {
  await preparar(page);
  const chamadas = [];
  await page.route("**/api/gerar-planilha", route => { chamadas.push(1); return route.fulfill({ status: 500, json: { detail: "teste" } }); });
  // Sem equipamento o botão da Transferência nasce desligado: libera e conta cliques para provar só o atalho.
  const liberar = () => page.evaluate(() => {
    const b = document.getElementById("btn-gerar-planilha");
    b.disabled = false;
    document.getElementById("main-content").hidden = false;
    if (!b.dataset.conta) { b.dataset.conta = "0"; b.addEventListener("click", () => { b.dataset.conta = String(Number(b.dataset.conta) + 1); }); }
  });
  const cliques = () => page.evaluate(() => Number(document.getElementById("btn-gerar-planilha").dataset.conta));
  await liberar();
  await page.locator("#coleta-nf").focus();
  await page.keyboard.press("Control+Enter");
  await page.waitForTimeout(300);
  expect(await cliques()).toBe(0);
  expect(chamadas).toHaveLength(0);
  // Controle positivo: na Transferência o mesmo atalho continua clicando o botão.
  await page.getByRole("button", { name: "Transferência de equipamento" }).click();
  await liberar();
  await page.keyboard.press("Control+Enter");
  await expect.poll(cliques).toBe(1);
});

test("digitar na Coleta não suja o rascunho da Transferência", async ({ page }) => {
  await preparar(page);
  await page.locator("#coleta-nf").fill("999");
  await page.locator("#coleta-observacao").fill("abc");
  await page.getByRole("button", { name: "Transferência de equipamento" }).click();
  await page.locator("#btn-nova-transferencia").click();
  await expect(page.locator("#modal-confirmar-acao")).toBeHidden();
  // Controle positivo: um campo da própria Transferência marca o rascunho (o reset acima leva à Home; volta ao Transporte).
  await page.locator("#tab-retirada-entrega").click();
  await abrirEtapaTransporte(page, 3);
  await page.locator("#entrega-obs").fill("abc");
  await page.locator("#btn-nova-transferencia").click();
  await expect(page.locator("#modal-confirmar-acao")).toBeVisible();
});

test("abrirAbaTransporteDoEquipamento (Home) volta ao modo Transferência", async ({ page }) => {
  await preparar(page);
  await page.evaluate(() => window.abrirAbaTransporteDoEquipamento());
  await expect(page.locator("#nlt-etapas")).toBeVisible();
  await expect(page.locator("#coleta-titulo")).toBeHidden();
});

test("geração que falha limpa a planilha anterior", async ({ page, isMobile }) => {
  const s = await preparar(page);
  await page.locator("#coleta-agora").click();
  await preencher(page);
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect(page.locator("#coleta-reabrir-email")).toBeVisible();
  await page.route("**/api/gerar-planilha/coleta", route => route.fulfill({ status: 500, json: { detail: "Falhou." } }));
  await page.locator("#coleta-gerar").click();
  await expect(page.locator("#coleta-status")).toHaveText("Falhou.");
  await expect(page.locator("#coleta-reabrir-email")).toHaveCount(0);
  await expect(page.locator("#coleta-baixada")).toBeEmpty();
  expect(s.email).toHaveLength(1);
});

test("sem modelo da planilha: Voltar ao modelo fica desligado", async ({ page }) => {
  await preparar(page, { modeloSituacao: "ausente" });
  await page.locator("#coleta-alternar").click();
  await expect(page.locator("#coleta-voltar-modelo")).toBeDisabled();
});

test("falha ao criar o modelo de e-mail: abre o e-mail com o assunto padrão", async ({ page }) => {
  const s = await preparar(page);
  await page.route("**/api/outlook/email/modelos", route => route.fulfill({ status: 500, json: { detail: "x" } }));
  await page.locator("#coleta-agora").click();
  await preencher(page);
  if (await page.locator("#coleta-abrir-email").isChecked() === false) await page.locator("#coleta-abrir-email").check();
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(1);
  expect(Buffer.from(campo(s.email[0], "assunto"), "latin1").toString("utf8")).toBe("Solicitação de Coleta - NF 123456");
  await expect(page.locator("#coleta-falha-email")).toHaveCount(0);
});

test("trocar de vista leva o foco ao título da nova vista", async ({ page }) => {
  await preparar(page);
  await page.locator("#coleta-alternar").click();
  await expect(page.locator("#coleta-titulo")).toBeFocused();
  await page.locator("#coleta-alternar").click();
  await expect(page.locator("#coleta-titulo")).toBeFocused();
});

test("reabrir o e-mail com falha mostra o texto aprovado inteiro", async ({ page, isMobile }) => {
  await preparar(page);
  await page.locator("#coleta-agora").click();
  await preencher(page);
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect(page.locator("#coleta-reabrir-email")).toBeVisible();
  await page.route("**/api/outlook/email", route => route.fulfill({ status: 503, json: { detail: "Outlook indisponível." } }));
  await page.locator("#coleta-reabrir-email").click();
  await expect(page.locator("#coleta-falha-email")).toHaveText("E-mail não aberto no Outlook: Outlook indisponível. A planilha continua baixada.");
});

test("Para e Cc: aparecem só com a caixa marcada, vêm do modelo, salvam e vão no e-mail (origem coleta)", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: [{ id: "coleta", nome: "Coleta de peças", assunto: "Coleta NF {nf}", corpo: "", para: "x@exemplo.test", cc: "y@exemplo.test" }] });
  const caixa = page.locator("#coleta-abrir-email");
  if (isMobile) {
    await expect(page.locator("#coleta-para")).toHaveCount(0);
    await caixa.check();
  }
  await expect(page.getByLabel("Para", { exact: true })).toHaveValue("x@exemplo.test");
  await expect(page.getByLabel("Cc", { exact: true })).toHaveValue("y@exemplo.test");
  await expect(page.locator("#coleta-para")).toHaveAttribute("aria-describedby", "coleta-dica-enderecos");
  await expect(page.locator("#coleta-dica-enderecos")).toBeVisible(); // também no celular
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.locator("#coleta-para").fill("a@exemplo.test; b@exemplo.test");
  await page.locator("#coleta-cc").fill("c@exemplo.test");
  await page.locator("#coleta-salvar-email").click();
  await expect(page.locator("#coleta-status")).toHaveText("Modelo do e-mail salvo.");
  expect(s.coletaPut).toEqual([{ para: "a@exemplo.test; b@exemplo.test", cc: "c@exemplo.test" }]); // Mensagem não mexida: sem a chave corpo
  await page.locator("#coleta-agora").click();
  await preencher(page);
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(1);
  const mail = s.email[0];
  expect(campo(mail, "para")).toBe("a@exemplo.test; b@exemplo.test");
  expect(campo(mail, "cc")).toBe("c@exemplo.test");
  expect(campo(mail, "origem")).toBe("coleta");
  expect(campo(mail, "modo")).toBe("abrir");
  expect(campo(mail, "confirmado")).toBe("false");
  await caixa.uncheck();
  await expect(page.locator("#coleta-para")).toHaveCount(0);
  await expect(page.locator("#coleta-cc")).toHaveCount(0);
});

test("Salvar modelo com erro do servidor mostra a mensagem", async ({ page, isMobile }) => {
  await preparar(page, { coleta: { status: 422, json: { detail: "O campo Para tem endereço inválido.", codigo: "campo_invalido" } } });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-para").fill("sem-arroba");
  await page.locator("#coleta-salvar-email").click();
  await expect(page.locator("#coleta-status")).toHaveText("O campo Para tem endereço inválido.");
  await expect(page.locator("#coleta-para")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#coleta-para")).toBeFocused();
  await page.locator("#coleta-para").fill("a@exemplo.test");
  await expect(page.locator("#coleta-para")).not.toHaveAttribute("aria-invalid", "true");
});

test("falha ao ler o modelo do e-mail: Salvar modelo fica desligado e os campos seguem editáveis", async ({ page, isMobile }) => {
  await preparar(page, { configFalha: true });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await expect(page.locator("#coleta-sem-modelo")).toBeVisible();
  await expect(page.locator("#coleta-salvar-email")).toBeDisabled();
  await page.locator("#coleta-para").fill("a@exemplo.test");
  await expect(page.locator("#coleta-para")).toHaveValue("a@exemplo.test");
});

test("a leitura do modelo que chega tarde não sobrescreve o que foi digitado", async ({ page, isMobile }) => {
  const modelos = [{ id: "coleta", nome: "coleta de peças", assunto: "", corpo: "", para: "x@exemplo.test", cc: "" }];
  await preparar(page, { modelos, configAtrasoMs: 1500 });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await expect(page.locator("#coleta-salvar-email")).toBeDisabled(); // sem a leitura, Salvar gravaria vazio por cima
  await page.locator("#coleta-para").fill("digitado@exemplo.test");
  await expect(page.locator("#coleta-salvar-email")).toBeDisabled();
  await page.waitForTimeout(2200);
  await expect(page.locator("#coleta-salvar-email")).toBeEnabled();
  await expect(page.locator("#coleta-para")).toHaveValue("digitado@exemplo.test");
});

test("Gerar sem mexer em Para/Cc abre o e-mail com o Para/Cc do modelo lido no clique; o digitado vale se mexeu", async ({ page, isMobile }) => {
  const mod = (para, cc) => [{ id: "coleta", nome: "Coleta de peças", assunto: "", corpo: "", para, cc }];
  const s = await preparar(page, { modelos: mod("velho@exemplo.test", "velhocc@exemplo.test"), modelosDepois: mod("modelo@exemplo.test", "copia@exemplo.test") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-agora").click();
  await preencher(page);
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(1);
  expect([campo(s.email[0], "para"), campo(s.email[0], "cc")]).toEqual(["modelo@exemplo.test", "copia@exemplo.test"]);
  await page.locator("#coleta-para").fill("digitado@exemplo.test");
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(2);
  expect([campo(s.email[1], "para"), campo(s.email[1], "cc")]).toEqual(["digitado@exemplo.test", "copia@exemplo.test"]);
  await page.locator("#coleta-cc").fill("");
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(3);
  expect(campo(s.email[2], "cc")).toBe(""); // campo mexido e esvaziado vale vazio
});

test("422 do Cc marca e foca só o Cc; outro 422 mostra só a mensagem", async ({ page, isMobile }) => {
  const s = await preparar(page, { coleta: { status: 422, json: { detail: "No campo Cc, digite e-mails completos separados por ;.", codigo: "campo_invalido" } } });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-salvar-email").click();
  await expect(page.locator("#coleta-cc")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#coleta-cc")).toBeFocused();
  await expect(page.locator("#coleta-para")).not.toHaveAttribute("aria-invalid", "true");
  expect(s.coletaPut).toHaveLength(1);
});

test("422 que não é de endereço (limite de modelos) mostra só a mensagem", async ({ page, isMobile }) => {
  await preparar(page, { coleta: { status: 422, json: { detail: "Limite de modelos atingido.", codigo: "limite_modelos" } } });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-salvar-email").click();
  await expect(page.locator("#coleta-status")).toHaveText("Limite de modelos atingido.");
  await expect(page.locator("#coleta-para")).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#coleta-cc")).not.toHaveAttribute("aria-invalid", "true");
});

test("celular 320x568: o foco em Cc, na dica e em Salvar modelo não fica sob o rodapé fixo", async ({ page, isMobile }) => {
  test.skip(!isMobile, "rodapé fixo só no celular");
  await page.setViewportSize({ width: 320, height: 568 });
  await preparar(page);
  await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-para").focus();
  for (const id of ["coleta-cc", "coleta-corpo", "coleta-salvar-email"]) {
    await page.keyboard.press("Tab");
    await expect(page.locator(`#${id}`)).toBeFocused();
    const coberto = await page.evaluate(alvo => {
      const el = document.getElementById(alvo);
      const r = el.getBoundingClientRect();
      const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !(topo === el || el.contains(topo));
    }, id);
    expect(coberto, `${id} coberto pelo rodapé`).toBe(false);
  }
});

test("celular: com a barra alta, --coleta-barra-h acompanha a altura e o Tab até a Mensagem termina acima dela", async ({ page, isMobile }) => {
  test.skip(!isMobile, "barra fixa sobre o conteúdo só no celular");
  await preparar(page, { email: { status: 503, json: { detail: "Outlook indisponível." } } });
  await page.locator("#coleta-agora").click();
  await preencher(page);
  await page.locator("#coleta-abrir-email").check();
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect(page.locator("#coleta-falha-email")).toBeVisible();
  await expect(page.locator("#coleta-reabrir-email")).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const v = parseFloat(document.documentElement.style.getPropertyValue("--coleta-barra-h"));
    return Math.abs(v - document.querySelector(".coleta__barra").offsetHeight) <= 1;
  })).toBe(true);
  await page.locator("#coleta-para").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.locator("#coleta-corpo")).toBeFocused();
  const { fim, topoBarra } = await page.evaluate(() => ({
    fim: document.getElementById("coleta-corpo").getBoundingClientRect().bottom,
    topoBarra: document.querySelector(".coleta__barra").getBoundingClientRect().top,
  }));
  expect(fim).toBeLessThanOrEqual(topoBarra);
});

test("desktop: a folga de rolagem da Coleta não vaza para a Home", async ({ page, isMobile }) => {
  test.skip(isMobile, "só desktop");
  await preparar(page);
  await page.locator("#tab-home").click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingBottom)).toMatch(/^(auto|0px)$/);
});

test("Mensagem: modelo sem corpo mostra o texto padrão exato", async ({ page, isMobile }) => {
  await preparar(page, { modelos: modeloCorpo("") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await expect(page.getByLabel("Mensagem", { exact: true })).toHaveValue(CORPO_PADRAO);
  await expect(page.locator("#coleta-corpo")).toHaveAttribute("maxlength", "4000");
});

test("Mensagem: o corpo salvo no modelo aparece no campo", async ({ page, isMobile }) => {
  await preparar(page, { modelos: modeloCorpo("Corpo do modelo\nsegunda linha") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await expect(page.locator("#coleta-corpo")).toHaveValue("Corpo do modelo\nsegunda linha");
});

test("Mensagem: editar e Salvar modelo envia o corpo no PUT e repõe o campo com a resposta", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: modeloCorpo("") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-corpo").fill("Texto novo\nNF {nf}");
  await page.locator("#coleta-salvar-email").click();
  await expect(page.locator("#coleta-status")).toHaveText("Modelo do e-mail salvo.");
  expect(s.coletaPut).toHaveLength(1);
  expect(s.coletaPut[0]).toMatchObject({ corpo: "Texto novo\nNF {nf}" });
  expect(Object.keys(s.coletaPut[0]).sort()).toEqual(["cc", "corpo", "para"]);
  await expect(page.locator("#coleta-corpo")).toHaveValue("Texto novo\nNF {nf}");
});

test("Mensagem: editada, vai no e-mail (com {nf} trocado), em modo abrir, sem confirmar, origem coleta", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: modeloCorpo("Corpo do modelo") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-corpo").fill("Coleta da NF {nf}.\nObrigado.");
  await page.locator("#coleta-agora").click();
  await preencher(page);
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(1);
  const mail = s.email[0];
  expect(campoLongo(mail, "corpo")).toBe("Coleta da NF 123456.\nObrigado.");
  expect(campo(mail, "modo")).toBe("abrir");
  expect(campo(mail, "confirmado")).toBe("false");
  expect(campo(mail, "origem")).toBe("coleta");
});

test("Mensagem: sem editar, o e-mail usa o corpo do modelo lido no clique", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: modeloCorpo("Corpo antigo"), modelosDepois: modeloCorpo("Corpo lido no clique") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-agora").click();
  await preencher(page);
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(1);
  expect(campoLongo(s.email[0], "corpo")).toBe("Corpo lido no clique");
  expect(campo(s.email[0], "origem")).toBe("coleta");
});

test("Mensagem: sem editar e com modelo sem corpo, o e-mail usa o texto padrão", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: modeloCorpo("") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-agora").click();
  await preencher(page);
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(1);
  expect(campoLongo(s.email[0], "corpo")).toBe(CORPO_PADRAO);
});

test("422 da Mensagem (passa de 4000) marca e foca só o textarea", async ({ page, isMobile }) => {
  await preparar(page, { coleta: { status: 422, json: { detail: "O campo Mensagem passa de 4000 caracteres.", codigo: "campo_invalido" } } });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-salvar-email").click();
  await expect(page.locator("#coleta-status")).toHaveText("O campo Mensagem passa de 4000 caracteres.");
  await expect(page.locator("#coleta-corpo")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#coleta-corpo")).toBeFocused();
  await expect(page.locator("#coleta-para")).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#coleta-cc")).not.toHaveAttribute("aria-invalid", "true");
});

test("Mensagem: modelo da F1 com tabulação, mexendo só no Para, salva sem corpo e sem erro", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: modeloCorpo("Linha	com tab") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-para").fill("so@exemplo.test");
  await page.locator("#coleta-salvar-email").click();
  await expect(page.locator("#coleta-status")).toHaveText("Modelo do e-mail salvo.");
  expect(s.coletaPut).toHaveLength(1);
  expect(Object.keys(s.coletaPut[0]).sort()).toEqual(["cc", "para"]);
});

test("Mensagem: digitar antes da configuração chegar não é sobrescrito", async ({ page, isMobile }) => {
  await preparar(page, { modelos: modeloCorpo("Corpo do modelo"), configAtrasoMs: 1500 });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-corpo").fill("Digitado cedo");
  await page.waitForTimeout(2200);
  await expect(page.locator("#coleta-salvar-email")).toBeEnabled();
  await expect(page.locator("#coleta-corpo")).toHaveValue("Digitado cedo");
});

test("Mensagem: Abrir o e-mail de novo usa o corpo editado", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: modeloCorpo("Corpo do modelo") });
  await page.locator("#coleta-agora").click();
  await preencher(page);
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(1);
  await page.locator("#coleta-corpo").fill("Editado depois da NF {nf}");
  await page.locator("#coleta-reabrir-email").click();
  await expect.poll(() => s.email.length).toBe(2);
  expect(campoLongo(s.email[1], "corpo")).toBe("Editado depois da NF 123456");
});

test("Mensagem: campo mexido e esvaziado usa o corpo do modelo", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: modeloCorpo("Corpo do modelo") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-corpo").fill("algo");
  await page.locator("#coleta-corpo").fill("");
  await page.locator("#coleta-agora").click();
  await preencher(page);
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(1);
  expect(campoLongo(s.email[0], "corpo")).toBe("Corpo do modelo");
});

test("Mensagem: campo mexido e esvaziado, com modelo sem corpo, usa o padrão", async ({ page, isMobile }) => {
  const s = await preparar(page, { modelos: modeloCorpo("") });
  if (isMobile) await page.locator("#coleta-abrir-email").check();
  await page.locator("#coleta-corpo").fill("");
  await page.locator("#coleta-agora").click();
  await preencher(page);
  await Promise.all([page.waitForEvent("download"), page.locator("#coleta-gerar").click()]);
  await expect.poll(() => s.email.length).toBe(1);
  expect(campoLongo(s.email[0], "corpo")).toBe(CORPO_PADRAO);
});
