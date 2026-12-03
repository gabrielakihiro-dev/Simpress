const { test, expect } = require("@playwright/test");
const { abrirEtapaTransporte } = require("./support/etapas-transporte.cjs");

// Característica do painel `contatos-regionais` (contato de origem, dados do cliente e representantes regionais).
// Todas as rotas /api/* abaixo são simuladas com page.route e usam só dados sintéticos; nada é enviado de verdade.

const CONTATO = { contato: "Contato Teste", email: "teste@exemplo.invalid", telefone: "(41) 99999-0000" };

const REPRESENTANTES = [
  {
    cidade: "Alfa Teste", nome: "Rep Alfa Teste", email: "alfa@exemplo.invalid", telefone: "41999990001",
    horario: "09:00:00 às 18:00:00", almoco: "12:00:00", pausaDuracao: "1h",
  },
  {
    cidade: "São Beta", nome: "Rep Beta Teste", email: "beta@exemplo.invalid", telefone: "41999990002",
    horario: "08:00:00 às 17:00:00", almoco: "Escritório não fecha", pausaDuracao: "",
  },
];

function createGate() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

function originConfig(contato = "", email = "", telefone = "", extra = {}) {
  return {
    retirada_contato: contato, retirada_email: email, retirada_telefone: telefone,
    contato_origem_configurado: Boolean(contato && email && telefone),
    contato_origem_fontes: {
      retirada_contato: contato ? "arquivo" : "", retirada_email: email ? "arquivo" : "",
      retirada_telefone: telefone ? "arquivo" : "",
    },
    contato_origem_arquivo_invalido: false,
    ...extra,
  };
}

async function openTransferTab(page) {
  const sidebarButton = page.locator("#btn-sidebar-open");
  const shell = page.locator("#simpress-app-shell");
  if (await sidebarButton.isVisible() && await shell.getAttribute("data-sidebar-open") !== "true") {
    await sidebarButton.click();
    await expect(shell).toHaveAttribute("data-sidebar-open", "true");
  }
  await page.locator("#tab-retirada-entrega").click();
}

test("contato de origem: aviso, validação, trava durante o PUT, corpo exato e preenchimento da retirada", async ({ page }) => {
  test.setTimeout(60_000);
  const puts = [];
  const gate = createGate();
  await page.route("**/api/config/transferencia", route => route.fulfill({ json: originConfig() }));
  await page.route("**/api/config/transferencia/contato-origem", async route => {
    puts.push({ method: route.request().method(), body: route.request().postDataJSON() });
    await gate.promise;
    await route.fulfill({ json: originConfig(CONTATO.contato, CONTATO.email, CONTATO.telefone) });
  });
  await page.goto("/");
  await openTransferTab(page);

  const aviso = page.locator("#aviso-contato-origem");
  await expect(aviso).toBeVisible();
  await expect(page.locator("#aviso-contato-origem-texto")).toHaveText(
    "Contato de origem não configurado nesta instalação. Preencha nome, e-mail e celular abaixo para esta transferência ou salve um contato padrão.",
  );

  await page.locator("#btn-configurar-contato-origem").click();
  const modal = page.locator("#modal-contato-origem");
  await expect(modal).toBeVisible();
  await expect(page.locator("#contato-origem-nome")).toBeFocused();

  // Validação: campo vazio recusa sem enviar, na ordem Nome, E-mail, Celular.
  const status = page.locator("#status-contato-origem");
  await page.locator("#btn-salvar-contato-origem").click();
  await expect(status).toHaveText('Preencha o campo "Nome".');
  await expect(status).toHaveAttribute("role", "alert");
  await page.locator("#contato-origem-nome").fill(CONTATO.contato);
  await page.locator("#btn-salvar-contato-origem").click();
  await expect(status).toHaveText('Preencha o campo "E-mail".');
  await page.locator("#contato-origem-email").fill(CONTATO.email);
  await page.locator("#btn-salvar-contato-origem").click();
  await expect(status).toHaveText('Preencha o campo "Celular".');
  expect(puts).toEqual([]);

  // Clique duplo no mesmo turno: uma única requisição; a trava vale enquanto o PUT está pendente.
  await page.locator("#contato-origem-telefone").fill(CONTATO.telefone);
  const salvar = page.locator("#btn-salvar-contato-origem");
  await salvar.evaluate(botao => { botao.click(); botao.click(); });
  await expect.poll(() => puts.length).toBe(1);
  await expect(salvar).toBeDisabled();
  await expect(modal).toHaveAttribute("aria-busy", "true");
  await expect(status).toHaveText("Salvando o contato de origem…");
  await expect(status).toHaveAttribute("role", "status");
  await salvar.evaluate(botao => botao.click());
  await page.waitForTimeout(300);
  expect(puts).toHaveLength(1);

  gate.release();
  await expect(modal).toBeHidden();
  await expect(salvar).toBeEnabled();
  await expect(modal).not.toHaveAttribute("aria-busy", /.*/);
  expect(puts).toEqual([{ method: "PUT", body: CONTATO }]);
  expect(Object.keys(puts[0].body)).toEqual(["contato", "email", "telefone"]);
  await expect(page.locator("#toast-container")).toContainText("Contato de origem salvo.");
  await expect(aviso).toBeHidden();
  await expect(page.locator("#retirada-contato")).toHaveValue(CONTATO.contato);
  await expect(page.locator("#retirada-email")).toHaveValue(CONTATO.email);
  await expect(page.locator("#retirada-telefone")).toHaveValue(CONTATO.telefone);
});

test("contato de origem: arquivo inválido mostra o aviso próprio, com um único nó de texto", async ({ page }) => {
  await page.route("**/api/config/transferencia", route => route.fulfill({
    json: originConfig("", "", "", { contato_origem_configurado: false, contato_origem_arquivo_invalido: true }),
  }));
  await page.goto("/");
  await openTransferTab(page);
  await expect(page.locator("#aviso-contato-origem")).toBeVisible();
  const texto = page.locator("#aviso-contato-origem-texto");
  await expect(texto).toHaveText(
    "O arquivo config/contato_origem.json não pôde ser lido. Preencha o contato abaixo ou salve-o novamente.",
  );
  // O texto do partial não pode sobrar ao lado do texto desenhado pelo React.
  expect(await texto.evaluate(no => no.childNodes.length)).toBe(1);
});

test("contato de origem: a mesma validação repetida troca o nó de texto do status", async ({ page }) => {
  await page.route("**/api/config/transferencia", route => route.fulfill({ json: originConfig() }));
  await page.goto("/");
  await openTransferTab(page);
  await page.locator("#btn-configurar-contato-origem").click();
  const status = page.locator("#status-contato-origem");
  const salvar = page.locator("#btn-salvar-contato-origem");
  await salvar.click();
  await expect(status).toHaveText('Preencha o campo "Nome".');
  // Guarda o nó de texto numa propriedade do próprio nó: se o React o recriar, a propriedade some.
  await status.evaluate(no => { no.firstChild.marcaTesteNo = "primeiro"; });
  await salvar.click();
  await expect(status).toHaveText('Preencha o campo "Nome".');
  await expect.poll(() => status.evaluate(no => no.childNodes.length === 1 && no.firstChild.marcaTesteNo)).toBeUndefined();
});

test("contato de origem: erro do servidor mantém o modal aberto e destrava os botões", async ({ page }) => {
  await page.route("**/api/config/transferencia", route => route.fulfill({ json: originConfig() }));
  await page.route("**/api/config/transferencia/contato-origem", route => route.fulfill({
    status: 409, json: { detail: "Conflito simulado ao salvar o contato" },
  }));
  await page.goto("/");
  await openTransferTab(page);
  await page.locator("#btn-configurar-contato-origem").click();
  await page.locator("#contato-origem-nome").fill(CONTATO.contato);
  await page.locator("#contato-origem-email").fill(CONTATO.email);
  await page.locator("#contato-origem-telefone").fill(CONTATO.telefone);
  await page.locator("#btn-salvar-contato-origem").click();
  await expect(page.locator("#status-contato-origem")).toHaveText("Conflito simulado ao salvar o contato");
  await expect(page.locator("#status-contato-origem")).toHaveAttribute("role", "alert");
  await expect(page.locator("#modal-contato-origem")).toBeVisible();
  await expect(page.locator("#btn-salvar-contato-origem")).toBeEnabled();
  await expect(page.locator("#modal-contato-origem")).not.toHaveAttribute("aria-busy", /.*/);
});

test("dados do cliente: abre sozinho no primeiro acesso, valida, trava e envia corpo exato", async ({ page }) => {
  test.setTimeout(60_000);
  const puts = [];
  const gate = createGate();
  const cliente = { contrato: "", cnpj_faturamento: "", series_sebrae_fora: [], cliente_fontes: {} };
  let clienteConfigurado = false;
  // Depois do PUT o código recarrega GET /api/config/transferencia: a simulação precisa refletir o novo estado.
  await page.route("**/api/config/transferencia", route => route.fulfill({
    json: originConfig(CONTATO.contato, CONTATO.email, CONTATO.telefone, {
      cliente_configurado: clienteConfigurado, modelo_transferencia_disponivel: true,
    }),
  }));
  await page.route("**/api/config/cliente", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: cliente });
    puts.push({ method: route.request().method(), body: route.request().postDataJSON() });
    await gate.promise;
    const body = route.request().postDataJSON();
    clienteConfigurado = true;
    return route.fulfill({
      json: { contrato: body.contrato, cnpj_faturamento: body.cnpj_faturamento, series_sebrae_fora: body.series_sebrae_fora, cliente_configurado: true, cliente_fontes: {} },
    });
  });
  await page.goto("/");

  // Primeiro acesso (cliente_configurado=false): o formulário abre sozinho, uma vez.
  const modal = page.locator("#modal-cliente-config");
  await expect(modal).toBeVisible();
  await expect(page.locator("#cliente-config-contrato")).toBeFocused();
  await expect(page.locator("#cliente-config-modelo-ausente")).toBeHidden();

  // Fechar e reabrir pelo botão do aviso (o auto-abrir não se repete).
  await page.getByRole("button", { name: "Fechar configuração dos dados do cliente" }).click();
  await expect(modal).toBeHidden();
  await openTransferTab(page);
  const aviso = page.locator("#aviso-cliente-config");
  await expect(aviso).toBeVisible();
  await expect(page.locator("#aviso-cliente-config-texto")).toHaveText(
    "Dados do cliente (contrato e CNPJ de faturamento) não configurados nesta instalação. Sem eles, transferências, chamados e rotinas do Chrome ficam bloqueados.",
  );
  await page.locator("#btn-configurar-cliente").click();
  await expect(modal).toBeVisible();

  // Validação sem PUT.
  const status = page.locator("#status-cliente-config");
  const salvar = page.locator("#btn-salvar-cliente-config");
  await salvar.click();
  await expect(status).toHaveText('Informe o "Contrato" só com números (até 12 dígitos).');
  await expect(status).toHaveAttribute("role", "alert");
  await page.locator("#cliente-config-contrato").fill("12AB");
  await salvar.click();
  await expect(status).toHaveText('Informe o "Contrato" só com números (até 12 dígitos).');
  await page.locator("#cliente-config-contrato").fill("123456");
  await page.locator("#cliente-config-cnpj").fill("11222333000181");
  await salvar.click();
  await expect(status).toHaveText('Informe o "CNPJ de faturamento" no formato 00.000.000/0000-00.');
  expect(puts).toEqual([]);

  // Série: separadores de espaço, vírgula, ponto e vírgula e quebra de linha; vazios descartados.
  await page.locator("#cliente-config-cnpj").fill("11.222.333/0001-81");
  await page.locator("#cliente-config-series").fill("SERIE001, SERIE002\nSERIE003;;");
  await salvar.evaluate(botao => { botao.click(); botao.click(); });
  await expect.poll(() => puts.length).toBe(1);
  await expect(salvar).toBeDisabled();
  await expect(modal).toHaveAttribute("aria-busy", "true");
  await expect(status).toHaveText("Salvando os dados do cliente…");
  await salvar.evaluate(botao => botao.click());
  await page.waitForTimeout(300);
  expect(puts).toHaveLength(1);

  gate.release();
  await expect(modal).toBeHidden();
  await expect(salvar).toBeEnabled();
  await expect(modal).not.toHaveAttribute("aria-busy", /.*/);
  expect(puts).toEqual([{
    method: "PUT",
    body: { contrato: "123456", cnpj_faturamento: "11.222.333/0001-81", series_sebrae_fora: ["SERIE001", "SERIE002", "SERIE003"] },
  }]);
  expect(Object.keys(puts[0].body)).toEqual(["contrato", "cnpj_faturamento", "series_sebrae_fora"]);
  await expect(page.locator("#toast-container")).toContainText("Dados do cliente salvos.");
  await expect(aviso).toBeHidden();
});

test("representantes regionais: opções, preenchimento, edição com PUT exato, trava e Restaurar com DELETE", async ({ page }) => {
  test.setTimeout(60_000);
  let alteracoes = {};
  const writes = [];
  const putGate = createGate();
  const deleteGate = createGate();
  await page.route("**/api/config/representantes-regionais", route => route.fulfill({
    json: { padroes: REPRESENTANTES, alteracoes, padroes_arquivo_invalido: false },
  }));
  await page.route("**/api/config/representantes-regionais/*", async route => {
    const request = route.request();
    const metodo = request.method();
    writes.push({ method: metodo, path: new URL(request.url()).pathname, body: request.postData() });
    if (metodo === "PUT") {
      await putGate.promise;
      alteracoes = { ...alteracoes, [decodeURIComponent(new URL(request.url()).pathname.split("/").pop())]: request.postDataJSON() };
    } else {
      await deleteGate.promise;
      alteracoes = {};
    }
    await route.fulfill({ json: { padroes: REPRESENTANTES, alteracoes, padroes_arquivo_invalido: false } });
  });
  await page.goto("/");
  await openTransferTab(page);
  await abrirEtapaTransporte(page, 2, 3);

  // Opções (texto e valor) idênticas nos dois seletores.
  const esperadas = [
    { value: "", text: "-- Sem representante correspondente --" },
    { value: "Alfa Teste", text: "Rep Alfa Teste — Alfa Teste" },
    { value: "São Beta", text: "Rep Beta Teste — São Beta" },
  ];
  for (const id of ["#retirada-representante", "#entrega-representante"]) {
    await expect.poll(() => page.locator(`${id} option`).evaluateAll(opcoes => opcoes.map(o => ({ value: o.value, text: o.textContent })))).toEqual(esperadas);
  }

  // Escolher a cidade preenche o formulário; o botão Editar só habilita com cidade escolhida.
  const editar = page.locator("#btn-editar-representante-retirada");
  await expect(editar).toBeDisabled();
  await page.locator("#retirada-representante").selectOption("Alfa Teste");
  await expect(editar).toBeEnabled();
  await expect(page.locator("#retirada-contato")).toHaveValue("Rep Alfa Teste");
  await expect(page.locator("#retirada-email")).toHaveValue("alfa@exemplo.invalid");
  await expect(page.locator("#retirada-telefone")).toHaveValue("(41) 99999-0001");
  await expect(page.locator("#retirada-horario")).toHaveValue("09:00:00 às 18:00:00");
  await expect(page.locator("#retirada-almoco")).toHaveValue("12:00:00");
  await expect(page.locator("#retirada-pausa-duracao")).toHaveValue("1h");

  await page.locator("#entrega-representante").selectOption("São Beta");
  await expect(page.locator("#entrega-contato")).toHaveValue("Rep Beta Teste");
  await expect(page.locator("#entrega-email")).toHaveValue("beta@exemplo.invalid");
  await expect(page.locator("#entrega-telefone")).toHaveValue("(41) 99999-0002");
  await expect(page.locator("#entrega-horario")).toHaveValue("08:00:00 às 17:00:00");
  await expect(page.locator("#entrega-almoco")).toHaveValue("Escritório não fecha");
  await expect(page.locator("#entrega-pausa-duracao")).toHaveValue("");
  await expect(page.locator("#btn-editar-representante-entrega")).toBeEnabled();

  // Edição: o modal abre com os valores do representante.
  await editar.click();
  const modal = page.locator("#modal-representante-regional");
  await expect(modal).toBeVisible();
  await expect(page.locator("#representante-regional-cidade")).toHaveText("Alfa Teste");
  await expect(page.locator("#representante-regional-nome")).toBeFocused();
  await expect(page.locator("#representante-regional-nome")).toHaveValue("Rep Alfa Teste");
  await expect(page.locator("#representante-regional-telefone")).toHaveValue("(41) 99999-0001");
  await expect(page.locator("#representante-regional-inicio")).toHaveValue("09:00:00");
  await expect(page.locator("#representante-regional-fim")).toHaveValue("18:00:00");
  await expect(page.locator("#representante-regional-almoco")).toHaveValue("12:00:00");
  await expect(page.locator("#representante-regional-pausa")).toHaveValue("1h");
  await expect(page.locator("#btn-restaurar-representante-regional")).toBeDisabled();

  // Validação do expediente sem PUT.
  const status = page.locator("#status-representante-regional");
  await page.locator("#representante-regional-inicio").fill("");
  await page.locator("#btn-salvar-representante-regional").click();
  await expect(status).toHaveText("Preencha o início e o fim do expediente.");
  await expect(status).toHaveAttribute("role", "alert");
  expect(writes).toEqual([]);
  await page.locator("#representante-regional-inicio").fill("09:00:00");

  // Salvar: clique duplo => um PUT; botões e modal travados enquanto pendente.
  await page.locator("#representante-regional-nome").fill("Rep Alfa Editado");
  const salvar = page.locator("#btn-salvar-representante-regional");
  await salvar.evaluate(botao => { botao.click(); botao.click(); });
  await expect.poll(() => writes.length).toBe(1);
  await expect(salvar).toBeDisabled();
  await expect(page.locator("#btn-cancelar-representante-regional")).toBeDisabled();
  await expect(page.locator("#btn-restaurar-representante-regional")).toBeDisabled();
  await expect(modal).toHaveAttribute("aria-busy", "true");
  await expect(status).toHaveText("Salvando o representante…");
  await expect(status).toHaveAttribute("role", "status");
  await salvar.evaluate(botao => botao.click());
  await page.waitForTimeout(300);
  expect(writes).toHaveLength(1);

  putGate.release();
  await expect(modal).toBeHidden();
  await expect(modal).not.toHaveAttribute("aria-busy", /.*/);
  expect(writes[0].method).toBe("PUT");
  expect(writes[0].path).toBe("/api/config/representantes-regionais/Alfa%20Teste");
  const corpoPut = JSON.parse(writes[0].body);
  expect(corpoPut).toEqual({
    nome: "Rep Alfa Editado", email: "alfa@exemplo.invalid", telefone: "(41) 99999-0001",
    horario: "09:00:00 às 18:00:00", almoco: "12:00:00", pausaDuracao: "1h",
  });
  expect(Object.keys(corpoPut)).toEqual(["nome", "email", "telefone", "horario", "almoco", "pausaDuracao"]);
  await expect(page.locator("#toast-container")).toContainText("Representante salvo.");
  await expect(page.locator("#retirada-representante")).toHaveValue("Alfa Teste");
  await expect(page.locator("#retirada-representante option[value='Alfa Teste']")).toHaveText("Rep Alfa Editado — Alfa Teste");
  await expect(page.locator("#retirada-contato")).toHaveValue("Rep Alfa Editado");
  await expect(page.locator("#entrega-contato")).toHaveValue("Rep Beta Teste");

  // Restaurar: confirmação aceita => DELETE sem corpo na mesma URL; trava durante a pendência.
  await editar.click();
  await expect(modal).toBeVisible();
  const restaurar = page.locator("#btn-restaurar-representante-regional");
  await expect(restaurar).toBeEnabled();
  await restaurar.click();
  await page.locator("#btn-confirmar-acao-ok").click();
  await expect.poll(() => writes.length).toBe(2);
  await expect(restaurar).toBeDisabled();
  await expect(salvar).toBeDisabled();
  await expect(modal).toHaveAttribute("aria-busy", "true");
  await expect(status).toHaveText("Restaurando o padrão…");
  await page.waitForTimeout(300);
  expect(writes).toHaveLength(2);

  deleteGate.release();
  await expect(modal).toBeHidden();
  expect(writes[1].method).toBe("DELETE");
  expect(writes[1].path).toBe("/api/config/representantes-regionais/Alfa%20Teste");
  expect(writes[1].body).toBeNull();
  await expect(page.locator("#toast-container")).toContainText("Padrão restaurado.");
  await expect(page.locator("#retirada-representante option[value='Alfa Teste']")).toHaveText("Rep Alfa Teste — Alfa Teste");
  await expect(page.locator("#retirada-contato")).toHaveValue("Rep Alfa Teste");
});

test("representantes regionais: cidade com acento é codificada na URL do PUT e Cancelar na confirmação não envia DELETE", async ({ page }) => {
  test.setTimeout(60_000);
  let alteracoes = {};
  const writes = [];
  await page.route("**/api/config/representantes-regionais", route => route.fulfill({
    json: { padroes: REPRESENTANTES, alteracoes, padroes_arquivo_invalido: false },
  }));
  await page.route("**/api/config/representantes-regionais/*", async route => {
    const request = route.request();
    writes.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postData() });
    if (request.method() === "PUT") alteracoes = { "São Beta": request.postDataJSON() };
    await route.fulfill({ json: { padroes: REPRESENTANTES, alteracoes, padroes_arquivo_invalido: false } });
  });
  await page.goto("/");
  await openTransferTab(page);
  await abrirEtapaTransporte(page, 2, 3);
  await expect(page.locator("#entrega-representante option")).toHaveCount(3);

  await page.locator("#entrega-representante").selectOption("São Beta");
  await page.locator("#btn-editar-representante-entrega").click();
  const modal = page.locator("#modal-representante-regional");
  await expect(modal).toBeVisible();
  await expect(page.locator("#representante-regional-almoco-nao-fecha")).toBeChecked();
  await expect(page.locator("#representante-regional-almoco")).toBeDisabled();
  await page.locator("#representante-regional-nome").fill("Rep Beta Editado");
  await page.locator("#btn-salvar-representante-regional").click();
  await expect(modal).toBeHidden();
  expect(writes).toHaveLength(1);
  expect(writes[0].path).toBe("/api/config/representantes-regionais/S%C3%A3o%20Beta");
  expect(JSON.parse(writes[0].body)).toEqual({
    nome: "Rep Beta Editado", email: "beta@exemplo.invalid", telefone: "(41) 99999-0002",
    horario: "08:00:00 às 17:00:00", almoco: "Escritório não fecha", pausaDuracao: "",
  });

  await page.locator("#btn-editar-representante-entrega").click();
  await page.locator("#btn-restaurar-representante-regional").click();
  await page.locator("#btn-confirmar-acao-cancelar").click();
  await page.waitForTimeout(300);
  await expect(modal).toBeVisible();
  expect(writes).toHaveLength(1);
});

test("ponte window.SimpressReact['contatos-regionais'] (lida direto, sem a ponte assíncrona do app) expõe as funções e formata o telefone", async ({ page }) => {
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => Boolean(window.SimpressReact?.["contatos-regionais"]))).toBe(true);
  const nomes = [
    "formatarTelefoneBrasileiro", "entregaAlmocoNaoFecha", "abrirConfiguracaoContatoOrigem",
    "fecharConfiguracaoContatoOrigem", "obterDadosCliente", "fecharConfiguracaoCliente",
    "abrirImportacaoModeloTransferencia", "atualizarObrigatoriedadeDuracaoPausaEntrega",
    "popularSeletoresRepresentantesRegionais", "preencherRepresentanteRegional", "handleRepresentanteRegionalChange",
    "inicializarMascarasTelefone", "abrirEdicaoRepresentanteRegional", "fecharEdicaoRepresentanteRegional",
    "alternarAlmocoRepresentanteRegional",
  ];
  const tipos = await page.evaluate(lista => Object.fromEntries(
    lista.map(nome => [nome, typeof window.SimpressReact["contatos-regionais"][nome]]),
  ), nomes);
  expect(tipos).toEqual(Object.fromEntries(nomes.map(nome => [nome, "function"])));
  const formatado = await page.evaluate(() => window.SimpressReact["contatos-regionais"].formatarTelefoneBrasileiro("41999990000"));
  expect(formatado).toBe("(41) 99999-0000");
});
