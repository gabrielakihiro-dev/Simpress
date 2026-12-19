const { test, expect } = require("@playwright/test");
const { abrirEtapaTransporte } = require("./support/etapas-transporte.cjs");

// Transporte (F2), buttons swapped 23/11/2026: "Alterar Endereço" (#btn-gerar-planilha) downloads the file and then opens
// "Alterar Endereço no UX"; "Transporte" (#btn-alterar-endereco) lights up with the série and the addresses and, on click,
// validates the workbook fields and sends the whole workbook payload (no CEP) so the server attaches it (09/12/2026).
// Every /api/ux/gerar-ticket/* call is stubbed here: no suite reaches the real ticket backend, Chrome or the UX.

const SESSION = "b".repeat(32);
const UNIDADE = {
  id: 7, cidade: "Cidade Teste", cep: "80000-000", cnpj: "11.111.111/0001-11",
  endereco_completo: "Rua Fictícia, 100 - Centro - Cidade Teste/PR",
};
const SOLICITANTE = { nome: "Pessoa Teste", email: "pessoa@exemplo.com", telefone: "(41) 90000-0000" };
const PREPARADO = {
  status: "preparado", session_id: SESSION, serial: "LENTO", modelo: "Notebook de demonstração", endereco: "Rua Fictícia, 100",
  opcoes_endereco: [], cnpj_instalacao: UNIDADE.cnpj, cnpj_faturamento: "11.222.333/0001-81",
  arquivo: "Transferencia_LENTO.xlsx", solicitante: SOLICITANTE, ultimo_envio: null,
};
const TRANSPORTE_INICIO = /^Prezados,\n\nSolicito o transporte do equipamento da unidade do Sebrae de .+ para a unidade do Sebrae de Cidade Teste/;
const ALTERAR_TEXTO = /^Prezados,\n\nSolicito alteração do endereço do equipamento da Unidade de \S.*\/PR para \S.*\/PR\.$/;
const TRANSPORTE_ENDERECOS = /\nEndereço para Retirada: \S.*\nEndereço para Entrega: Rua Fictícia, 100/;
const REGISTRO_OK = "Prezados,\n\nSolicito o deslocamento de um técnico.\n\nContato no local: Maria Teste\nColaborador(a) Novo(a): Fulano\nData de Instalação: 10/11/2026\nHorário da Instalação: 09h";

async function prepararTela(page, ticket, { contatos = true } = {}) {
  const chamadas = [];
  await page.route("**/api/unidades", route => route.fulfill({ json: [UNIDADE] }));
  await page.route("**/api/gerar-planilha", route => route.fulfill({
    status: 200, body: "planilha-ficticia",
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="Transferencia_LENTO.xlsx"',
    },
  }));
  await page.route("**/api/ux/gerar-ticket/**", async route => {
    const etapa = new URL(route.request().url()).pathname.split("/").pop();
    if (etapa === "solicitante") return route.fulfill({ json: SOLICITANTE });
    const corpo = route.request().postDataJSON();
    chamadas.push({ etapa, corpo });
    const [status, json] = ticket(etapa, corpo, chamadas);
    await route.fulfill({ status, json });
  });
  await page.goto("/");
  await page.locator("#input-serial").fill("LENTO");
  await page.getByRole("button", { name: "Buscar Equipamento" }).click();
  await expect(page.locator("#card-serial")).toHaveText("LENTO");
  await page.locator("#input-serial").focus();
  await page.keyboard.press("F2");
  await expect(page.locator("#btn-gerar-planilha")).toBeVisible();
  await expect(page.locator("#btn-alterar-endereco")).toBeDisabled(); // no delivery address yet
  await page.evaluate(() => {
    const select = document.getElementById("select-unidade-destino");
    select.value = "7";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page.locator("#entrega-cnpj")).toHaveText(UNIDADE.cnpj);
  if (contatos) await preencherContatos(page);
  return chamadas;
}

const CONTATOS = {
  "retirada-contato": "Pessoa Retirada", "retirada-email": "retirada@exemplo.com", "retirada-telefone": "(41) 91111-1111",
  "retirada-obs": "Notebook + kit", "entrega-contato": "Maria Teste", "entrega-email": "entrega@exemplo.com",
  "entrega-telefone": "(41) 3333-0000", "entrega-obs": "Nova contratação",
};

async function preencherContatos(page) {
  await abrirEtapaTransporte(page, 2, 3);
  for (const [id, valor] of Object.entries(CONTATOS)) await page.locator(`#${id}`).fill(valor);
}

async function gerarPlanilha(page) {
  const download = page.waitForEvent("download");
  await page.locator("#btn-gerar-planilha").click();
  expect((await download).suggestedFilename()).toBe("Transferencia_LENTO.xlsx");
  const modal = page.getByRole("dialog", { name: "Alterar Endereço no UX" });
  await expect(modal).toBeVisible();
  return modal;
}

async function semRolagemHorizontal(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
}

test("Transporte opens the ticket; an ambiguous address needs a choice; Simular and Finalizar stay separate", async ({ page }) => {
  const opcoes = ["Rua Fictícia, 100 - Centro", "Rua Fictícia, 100 - Batel"];
  const chamadas = await prepararTela(page, (etapa, corpo) => {
    if (etapa === "preparar") return [200, { ...PREPARADO, status: "endereco_ambiguo", endereco: "", opcoes_endereco: opcoes }];
    if (etapa === "escolher-endereco") return [200, { status: "preparado", session_id: SESSION, serial: "LENTO", endereco: corpo.endereco }];
    return [200, corpo.enviar ? { status: "enviado", ticket: "445566" } : { status: "preenchido" }];
  });
  const modal = await gerarPlanilha(page);
  expect(chamadas[0]).toEqual({ etapa: "preparar", corpo: expect.objectContaining({ serial: "LENTO", entrega_cep: "80000-000", entrega_contato: "Maria Teste" }) });
  expect(chamadas[0].corpo).not.toHaveProperty("conferido");
  await expect(modal.getByRole("status")).toContainText("Escolha o endereço");
  const registro = modal.getByLabel("Registro");
  // Default Registro = the address-change text; Deslocamento stays in the Home (F1).
  await expect(registro).toHaveValue(ALTERAR_TEXTO);
  const textoTransporte = await registro.inputValue();
  await expect(modal.getByLabel("Nome", { exact: true })).toHaveValue(SOLICITANTE.nome);
  await semRolagemHorizontal(page);
  // Layout only (not a visual review): the open modal fits 320 to 2560 px in dark mode with reduced motion.
  const original = page.viewportSize();
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of [320, 2560]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(modal).toBeVisible();
    await semRolagemHorizontal(page);
  }
  await page.setViewportSize(original);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });

  const simular = modal.getByRole("button", { name: "Simular preenchimento" });
  const finalizar = modal.getByRole("button", { name: "Revisar e finalizar" });
  await expect(simular).toBeDisabled();
  await expect(modal.getByRole("button", { name: "Confirmar endereço" })).toBeDisabled();
  await modal.getByLabel(opcoes[1]).check();
  await modal.getByRole("button", { name: "Confirmar endereço" }).click();
  await expect(modal.getByRole("status")).toContainText("Pronto para simular ou finalizar");
  expect(chamadas[1]).toEqual({ etapa: "escolher-endereco", corpo: { session_id: SESSION, serial: "LENTO", endereco: opcoes[1] } });

  // The default text is valid; an empty Registro, or one with a line ending in ":", stays blocked with a visible reason.
  await expect(simular).toBeEnabled();
  await registro.fill("");
  await expect(simular).toBeDisabled();
  await expect(modal.locator("#ux-ticket-motivo")).toHaveText("Preencha o Registro.");
  await registro.fill("Prezados,\nColaborador(a) Novo(a):");
  await expect(simular).toBeDisabled();
  await expect(modal.locator("#ux-ticket-motivo")).toContainText("terminam com “:”");
  await registro.fill(REGISTRO_OK);
  await expect(simular).toBeEnabled();

  await simular.click();
  await expect(modal.getByRole("status")).toContainText("Nenhum ticket foi enviado");
  expect(chamadas.at(-1).corpo).toMatchObject({ enviar: false, confirmado: false, descricao: REGISTRO_OK, solicitante: SOLICITANTE });

  await finalizar.click();
  const confirmacao = page.getByRole("alertdialog", { name: "Finalizar ticket no UX" });
  await expect(confirmacao).toContainText(opcoes[1]);
  expect(chamadas.filter(({ corpo }) => corpo.enviar === true)).toHaveLength(0);
  await confirmacao.getByRole("button", { name: "Finalizar ticket" }).click();
  await expect(modal.getByRole("status")).toContainText("Ticket nº 445566");
  expect(chamadas.filter(({ corpo }) => corpo.enviar === true).map(({ corpo }) => corpo)).toEqual([{
    session_id: SESSION, serial: "LENTO", descricao: REGISTRO_OK, solicitante: SOLICITANTE, chamado_interno: "", enviar: true, confirmado: true,
  }]);
  await expect(finalizar).toBeDisabled();
  await modal.getByRole("button", { name: "Fechar" }).click();
  await expect(modal).toBeHidden();
  expect(chamadas.map(({ etapa }) => etapa)).not.toContain("cancelar");
});

test("a failed /preparar keeps the download and shows the detail with only Preparar novamente", async ({ page }) => {
  const aviso = "Não foi possível abrir ou conectar o Chrome de automação. Feche as janelas desse Chrome e tente de novo.";
  const chamadas = await prepararTela(page, () => [503, { detail: aviso, codigo: "chrome_indisponivel" }]);
  const modal = await gerarPlanilha(page);
  await expect(modal.getByRole("alert")).toHaveText(aviso);
  await expect(page.locator("#toast-container")).toContainText("Planilha Exportada com Sucesso!");
  await expect(modal.getByRole("button", { name: "Simular preenchimento" })).toBeDisabled();
  await expect(modal.getByRole("button", { name: "Revisar e finalizar" })).toBeDisabled();
  await expect(modal.getByRole("button", { name: "Preparar novamente" })).toBeVisible();
  await page.waitForTimeout(300);
  expect(chamadas).toHaveLength(1); // no automatic retry
  await modal.getByRole("button", { name: "Preparar novamente" }).click();
  await expect.poll(() => chamadas.length).toBe(2);
  await semRolagemHorizontal(page);
});

test("ux_tentativas_esgotadas on Simular shows its detail; Cancelar calls /cancelar", async ({ page }) => {
  const aviso = "O UX não respondeu depois de 3 tentativas. Use Preparar novamente.";
  const chamadas = await prepararTela(page, etapa => {
    if (etapa === "enviar") return [503, { detail: aviso, codigo: "ux_tentativas_esgotadas" }];
    if (etapa === "cancelar") return [200, { status: "cancelado" }];
    return [200, PREPARADO];
  });
  const modal = await gerarPlanilha(page);
  await modal.getByLabel("Registro").fill(REGISTRO_OK);
  await modal.getByRole("button", { name: "Simular preenchimento" }).click();
  await expect(modal.getByRole("alert")).toHaveText(aviso);
  await expect(modal.getByRole("button", { name: "Preparar novamente" })).toBeVisible();
  await modal.getByRole("button", { name: "Cancelar" }).click();
  await expect(modal).toBeHidden();
  await expect.poll(() => chamadas.at(-1)).toEqual({ etapa: "cancelar", corpo: { session_id: SESSION } });
});

test("the unedited default Registro is the descricao sent to the UX ticket", async ({ page }) => {
  const chamadas = await prepararTela(page, (etapa, corpo) => [200, etapa === "preparar" ? PREPARADO : (corpo.enviar ? { status: "enviado", ticket: "1" } : { status: "preenchido" })]);
  const modal = await gerarPlanilha(page);
  await expect(modal.getByRole("status")).toContainText("Pronto para simular ou finalizar");
  await expect(modal.getByRole("status")).not.toContainText("anexo");
  await expect(modal.locator("#ux-ticket-anexo")).toBeHidden();
  await expect(modal.locator("dt").filter({ hasText: "Anexo" })).toBeHidden();
  const registro = modal.getByLabel("Registro");
  await expect(registro).toHaveValue(ALTERAR_TEXTO);
  const textoTransporte = await registro.inputValue();
  expect(await page.evaluate(() => window.montarTextoAlterarEndereco().texto)).toBe(textoTransporte);
  await modal.getByRole("button", { name: "Simular preenchimento" }).click();
  await expect(modal.getByRole("status")).toContainText("Nenhum ticket foi enviado");
  expect(chamadas.at(-1)).toEqual({ etapa: "enviar", corpo: expect.objectContaining({ enviar: false, descricao: textoTransporte }) });
});

test("Texto para Transporte (F2) fills the request text with the pickup and delivery addresses", async ({ page }) => {
  const chamadas = await prepararTela(page, () => [200, PREPARADO]);
  await page.getByRole("button", { name: "Texto para Transporte" }).click();
  const texto = page.locator("#textarea-texto-transporte");
  await expect(page.locator("#modal-texto-transporte")).toBeVisible();
  await expect(texto).toBeFocused();
  await expect(texto).toHaveValue(/^Prezados,\n\nSolicito o transporte do equipamento da unidade do Sebrae de .+ para a unidade do Sebrae de Cidade Teste/);
  await expect(texto).toHaveValue(/\nEndereço para Retirada: \S.*\nEndereço para Entrega: Rua Fictícia, 100/);
  expect(chamadas).toEqual([]); // the text is local: no UX ticket call
  await page.getByRole("button", { name: "Fechar texto de solicitação" }).click();
  await expect(page.locator("#modal-texto-transporte")).toBeHidden();
});

test("Transporte lights up with the série and both addresses, validates the workbook fields and sends the whole payload", async ({ page }) => {
  const chamadas = await prepararTela(page, (etapa, corpo) => {
    if (etapa === "preparar-alterar-endereco") {
      return [200, { status: "preparado", tipo: "endereco", session_id: SESSION, serial: "LENTO", modelo: PREPARADO.modelo, arquivo: "Transferencia_LENTO.xlsx", solicitante: SOLICITANTE, ultimo_envio: null }];
    }
    return [200, corpo.enviar ? { status: "enviado", ticket: "445566" } : { status: "preenchido" }];
  }, { contatos: false });
  const planilhas = [];
  page.on("request", req => { if (req.url().includes("/api/gerar-planilha")) planilhas.push(req.url()); });
  const downloads = [];
  page.on("download", download => downloads.push(download.suggestedFilename()));
  await page.evaluate(() => {
    window.__transferGerada = 0;
    window.addEventListener("simpress:transfer-generated", () => { window.__transferGerada += 1; });
  });
  const botoes = page.locator(".ck-acoes-barra button span");
  await expect(botoes.filter({ hasText: /^(Transporte|Alterar Endereço)$/ })).toHaveText(["Transporte", "Alterar Endereço"]);
  const alterar = page.locator("#btn-alterar-endereco");
  await expect(alterar).toBeEnabled(); // lights up before the contacts are filled
  const modal = page.getByRole("dialog", { name: "Gerar ticket no UX" });
  // Incomplete workbook fields: the same toast and focus as the download, and nothing reaches the UX backend.
  await alterar.click();
  await expect(page.locator("#toast-container")).toContainText("Preencha o campo obrigatório “Nome do destinatário”.");
  await expect(page.locator("#entrega-contato")).toBeFocused();
  await expect(modal).toBeHidden();
  await page.locator("#entrega-contato").fill(CONTATOS["entrega-contato"]);
  await alterar.click();
  // The pickup contact comes prefilled from the fixture; Observações is optional on Alterar Endereço (ea50bc7), so the next required field is the delivery e-mail.
  await expect(page.locator("#toast-container")).toContainText("Preencha o campo obrigatório “E-mail do Destinatário” para gerar a planilha oficial.");
  await expect(page.locator("#entrega-email")).toBeFocused();
  await expect(modal).toBeHidden();
  expect(chamadas).toEqual([]);

  await preencherContatos(page);
  await alterar.click();
  await expect(modal).toBeVisible();
  expect(chamadas).toHaveLength(1);
  const { etapa, corpo } = chamadas[0];
  expect(etapa).toBe("preparar-alterar-endereco");
  expect(corpo).toMatchObject({
    serial: "LENTO", entrega_cnpj: UNIDADE.cnpj, entrega_endereco: UNIDADE.endereco_completo, entrega_cidade: UNIDADE.cidade,
    retirada_contato: CONTATOS["retirada-contato"], retirada_email: CONTATOS["retirada-email"], retirada_obs: CONTATOS["retirada-obs"],
    entrega_contato: CONTATOS["entrega-contato"], entrega_email: CONTATOS["entrega-email"], entrega_obs: CONTATOS["entrega-obs"],
  });
  expect(corpo).not.toHaveProperty("entrega_cep");
  expect(corpo).not.toHaveProperty("conferido");
  await expect(modal.locator("#ux-ticket-anexo")).toHaveText("Transferencia_LENTO.xlsx");
  await expect(modal.getByRole("status")).toContainText("Transferência Fisica de Equipamentos");
  const registro = modal.getByLabel("Registro");
  // Default Registro = the F2 "Texto para Transporte" (same function as the button).
  await expect(registro).toHaveValue(TRANSPORTE_INICIO);
  await expect(registro).toHaveValue(TRANSPORTE_ENDERECOS);
  expect(await page.evaluate(() => window.montarTextoSolicitacaoTransporte().texto)).toBe(await registro.inputValue());
  for (const id of ["#ux-ticket-cnpj-instalacao", "#ux-ticket-cnpj-faturamento", "#ux-ticket-chamado-interno"]) {
    await expect(modal.locator(id)).toBeHidden();
  }
  await semRolagemHorizontal(page);

  await modal.getByRole("button", { name: "Simular preenchimento" }).click();
  await expect(modal.getByRole("status")).toContainText("Nenhum ticket foi enviado");
  expect(chamadas.at(-1)).toMatchObject({ etapa: "enviar", corpo: { enviar: false, confirmado: false, chamado_interno: "", solicitante: SOLICITANTE } });
  expect(planilhas).toEqual([]);
  expect(downloads).toEqual([]); // the workbook only goes to the ticket: no download
  expect(await page.evaluate(() => window.__transferGerada)).toBe(0); // and no transfer-history event
  expect(chamadas.filter(({ corpo }) => corpo.enviar === true)).toHaveLength(0);
});

test("Transporte: a field 422 hides Preparar novamente; closing, fixing the tab and Transporte again sends the corrected body", async ({ page }) => {
  // Field refusal in the real format (main.py: list of {campo, msg}); the modal veil covers the tab, so the way out is Fechar.
  const recusa = [{ campo: "entrega_telefone", msg: "Value error, Telefone deve conter DDD e 8 ou 9 dígitos, com ramal opcional." }];
  const naoConfigurado = "Dados do cliente não configurados nesta instalação (config/cliente.json). Preencha contrato e CNPJ de faturamento no primeiro acesso.";
  const contrato = [{ campo: "contrato", msg: "Value error, Este sistema só gera transferências do contrato 000." }];
  const incerto = "Não foi possível confirmar se o ticket anterior foi criado no UX.";
  const obrigatorio = 'Preencha o campo obrigatório "Celular" para gerar a planilha oficial.'; // routers/transfers.py
  const dica = "Feche, corrija na aba Transporte e clique em Transporte de novo.";
  const PREPARO = "preparar-alterar-endereco";
  const preparos = todas => todas.filter(({ etapa }) => etapa === PREPARO);
  const pronto = [200, { status: "preparado", tipo: "endereco", session_id: SESSION, serial: "LENTO", modelo: PREPARADO.modelo, arquivo: "Transferencia_LENTO.xlsx", solicitante: SOLICITANTE, ultimo_envio: null }];
  const respostas = [[422, { detail: recusa }], [409, { detail: incerto, codigo: "envio_incerto" }], pronto, [422, { detail: naoConfigurado }], [422, { detail: contrato }], [422, { detail: obrigatorio }]];
  const chamadas = await prepararTela(page, (etapa, _corpo, todas) => (etapa === PREPARO ? respostas[preparos(todas).length - 1] || pronto : [200, { status: "cancelado" }]));
  const modal = page.getByRole("dialog", { name: "Gerar ticket no UX" });
  const prepararNovamente = modal.getByRole("button", { name: "Preparar novamente" });

  // 1. Field 422: server message, the hint, and no Preparar novamente (it would only repeat the same refusal).
  await page.locator("#entrega-telefone").fill("(41) 9999-999");
  await page.locator("#btn-alterar-endereco").click();
  await expect(modal.getByRole("alert")).toContainText("Telefone deve conter DDD");
  await expect(modal.getByRole("status")).toContainText(dica);
  await expect(prepararNovamente).toBeHidden();
  expect(preparos(chamadas)).toHaveLength(1);

  // 2. Fechar, fix the field with the modal closed, Transporte again: the new body carries the corrected phone.
  await modal.locator("#ux-ticket-cancelar").click();
  await expect(modal).toBeHidden();
  await page.locator("#entrega-telefone").fill(CONTATOS["entrega-telefone"]);
  await page.locator("#btn-alterar-endereco").click();
  await expect.poll(() => preparos(chamadas).length).toBe(2);
  const [primeiro, segundo] = preparos(chamadas);
  expect(segundo.corpo).toMatchObject({ serial: "LENTO", entrega_telefone: CONTATOS["entrega-telefone"], entrega_contato: CONTATOS["entrega-contato"] });
  expect(primeiro.corpo.entrega_telefone).not.toBe(segundo.corpo.entrega_telefone);
  expect(segundo.corpo).not.toHaveProperty("entrega_cep");
  expect(segundo.corpo).not.toHaveProperty("conferido");

  // 3. That preparo is blocked by an earlier uncertain send: "Conferi no UX" sends conferido: true with the corrected body.
  const conferi = modal.getByRole("button", { name: "Conferi no UX; preparar de novo" });
  await expect(conferi).toBeVisible();
  await expect(modal.getByRole("status")).not.toContainText(dica);
  await conferi.click();
  await expect.poll(() => preparos(chamadas).length).toBe(3);
  const conferido = preparos(chamadas)[2].corpo;
  expect(conferido).toMatchObject({ serial: "LENTO", conferido: true, entrega_telefone: CONTATOS["entrega-telefone"] });
  expect(conferido).not.toHaveProperty("entrega_cep");
  await expect(modal.locator("#ux-ticket-anexo")).toHaveText("Transferencia_LENTO.xlsx");
  expect(chamadas.filter(({ corpo }) => corpo.enviar === true)).toHaveLength(0);

  // 4. A 422 that the tab cannot fix (client not configured, then a divergent contract): server message only, no hint,
  // and Preparar novamente stays, rebuilding the body from the tab.
  await modal.locator("#ux-ticket-cancelar").click();
  await expect(modal).toBeHidden();
  await page.locator("#btn-alterar-endereco").click();
  await expect(modal.getByRole("alert")).toHaveText(naoConfigurado);
  await expect(modal.getByRole("status")).toContainText("Corrija o que o aviso indica e use Preparar novamente.");
  await expect(modal.getByRole("status")).not.toContainText(dica);
  await prepararNovamente.click();
  await expect.poll(() => preparos(chamadas).length).toBe(5);
  expect(preparos(chamadas)[4].corpo).toMatchObject({ serial: "LENTO", entrega_telefone: CONTATOS["entrega-telefone"] });
  expect(preparos(chamadas)[4].corpo).not.toHaveProperty("conferido");
  await expect(modal.getByRole("alert")).toContainText("Este sistema só gera transferências do contrato 000.");
  await expect(modal.getByRole("status")).not.toContainText(dica);
  await expect(prepararNovamente).toBeVisible();

  // Defensive: if a required field is empty when Preparar novamente rebuilds the body, nothing is sent, the modal closes
  // and the field gets focus (fill() reaches the field behind the veil; a person cannot).
  const antes = chamadas.length;
  await page.locator("#entrega-contato").fill("");
  await prepararNovamente.click();
  await expect(page.locator("#toast-container")).toContainText("Preencha o campo obrigatório “Nome do destinatário”.");
  await expect(modal).toBeHidden();
  await expect(page.locator("#entrega-contato")).toBeFocused();
  await page.waitForTimeout(300);
  expect(chamadas).toHaveLength(antes);

  // 5. The other field format ("Preencha o campo obrigatório", routers/transfers.py) also gets the hint and no Preparar novamente.
  await page.locator("#entrega-contato").fill(CONTATOS["entrega-contato"]);
  await page.locator("#btn-alterar-endereco").click();
  await expect(modal.getByRole("alert")).toHaveText(obrigatorio);
  await expect(modal.getByRole("status")).toContainText(dica);
  await expect(prepararNovamente).toBeHidden();
  expect(preparos(chamadas)).toHaveLength(6);
});
