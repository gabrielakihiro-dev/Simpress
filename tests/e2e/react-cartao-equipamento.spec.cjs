const { test, expect } = require("@playwright/test");

// Característica do painel `cartao-equipamento` (E2-B4): exibição do cartão do equipamento, nome da pessoa, usuário manual,
// edição cadastral em linha, modelos de chamado e ponte síncrona window.SimpressReact["cartao-equipamento"].
// Todo /api/* é simulado com page.route e só usa dados sintéticos: nada vai ao backend nem a sistema externo.
// Vale só o que o usuário vê e o corpo exato de cada requisição; nada de detalhe interno do código, para o mesmo arquivo
// passar depois da conversão do painel. O que já está em react-bf1.spec.cjs (toasts de validação, troca de seleção durante
// o salvamento, contadores do PowerShell) não é repetido aqui.

const TITULO_AMBIGUO = "A série aparece em mais de uma linha do Endpoint; nenhum usuário foi escolhido automaticamente.";

const base = extra => ({
  tipo: "Notebook", modelo: "Modelo de teste", idCliente: "", retirada_cidade: "Curitiba", retirada_cnpj: "00.000.000/0001-00",
  retirada_cep: "80000-000", retirada_endereco: "Rua Exemplo, 100 - Centro, Curitiba/PR", descricao_sugerida: "Equipamento de teste",
  usuarios_logados: "", usuarios_logados_origem: "", nome_pessoa: "", nome_pessoa_origem: "", nome_pessoa_editavel: false,
  ...extra,
});
const equipamentosBase = () => ({
  // um usuário do Endpoint, nome vindo da base (editável)
  "SN-TESTE-001": base({ serial: "SN-TESTE-001", apelido: "PRTESTE001", usuarios_logados: "usuario.teste", usuarios_logados_origem: "endpoint", nome_pessoa: "Pessoa Teste", nome_pessoa_origem: "base", nome_pessoa_editavel: true }),
  // Endpoint ambíguo: vários candidatos, nenhum escolhido; sem nome, mas editável
  "SN-TESTE-002": base({ serial: "SN-TESTE-002", apelido: "PRTESTE002", usuarios_logados_candidatos: ["usuario.teste", "outro.teste"], nome_pessoa_editavel: true }),
  // sem usuário, sem apelido, sem nome e sem cidade; nome não editável
  "SN-TESTE-003": base({ serial: "SN-TESTE-003", apelido: "", retirada_cidade: "", retirada_endereco: "" }),
  // usuário manual com data e nome manual
  "SN-TESTE-004": base({ serial: "SN-TESTE-004", apelido: "PRTESTE004", usuarios_logados: "usuario.teste", usuarios_logados_origem: "manual", usuarios_logados_informado_em: "2026-10-20T09:15:00-03:00", nome_pessoa: "Pessoa Teste", nome_pessoa_origem: "manual", nome_pessoa_editavel: true }),
  // usuário do Endpoint e candidatos ao mesmo tempo: o usuário vence, sem marca de ambíguo
  "SN-TESTE-005": base({ serial: "SN-TESTE-005", apelido: "PRTESTE005", usuarios_logados: "usuario.teste", usuarios_logados_origem: "endpoint", usuarios_logados_candidatos: ["outro.teste"] }),
});
const itemDaLista = eq => ({ serial: eq.serial, tipo: eq.tipo, modelo: eq.modelo, apelido: eq.apelido, retirada_cidade: eq.retirada_cidade });

const criarPortao = () => { let liberar; const promessa = new Promise(resolve => { liberar = resolve; }); return { promessa, liberar }; };
// A resposta pode chegar a uma requisição que a página já abortou: isso não é falha do teste.
const responder = async (route, opcoes) => { try { await route.fulfill(opcoes); } catch (erro) { /* requisição abortada pela página */ } };

// `ambiente.segurar(nome)` cria um portão; só a primeira requisição seguinte daquela rota espera por ele.
// Nomes: nome, usuario, apelido, modelo.
async function preparar(page, { modelos = {} } = {}) {
  const ambiente = { chamadas: [], portoes: {}, equipamentos: equipamentosBase(), modelos, modelosSalvos: [] };
  ambiente.segurar = nome => { ambiente.portoes[nome] = criarPortao(); return ambiente.portoes[nome]; };
  const passar = async nome => {
    const portao = ambiente.portoes[nome];
    if (!portao) return;
    ambiente.portoes[nome] = null;
    await portao.promessa;
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  page.on("request", requisicao => {
    const url = new URL(requisicao.url());
    if (url.pathname.startsWith("/api/")) ambiente.chamadas.push({ metodo: requisicao.method(), caminho: url.pathname, corpo: requisicao.postData() });
  });
  const modelo = serial => ambiente.equipamentos[String(serial).toUpperCase()];

  await page.route("**/api/unidades", route => responder(route, { json: [] }));
  await page.route("**/api/config/transferencia", route => responder(route, { json: {
    retirada_contato: "Contato de Origem Teste", retirada_email: "origem.teste@exemplo.invalid", retirada_telefone: "(41) 90000-0009",
    contato_origem_configurado: true, contato_origem_fontes: { retirada_contato: "arquivo", retirada_email: "arquivo", retirada_telefone: "arquivo" },
    contato_origem_arquivo_invalido: false, contrato: "000000/2026", cnpj_faturamento: "00.000.000/0001-00",
    cliente_configurado: true, modelo_transferencia_disponivel: true,
  } }));
  await page.route("**/api/config/cliente", route => responder(route, { json: {
    contrato: "000000/2026", cnpj_faturamento: "00.000.000/0001-00", series_sebrae_fora: [], cliente_configurado: true,
    cliente_fontes: { contrato: "arquivo", cnpj_faturamento: "arquivo", series_sebrae_fora: "arquivo" }, cliente_arquivo_invalido: false,
  } }));
  await page.route("**/api/config/representantes-regionais", route => responder(route, { json: { alteracoes: {}, arquivo_invalido: false, padroes: [], padroes_arquivo_invalido: false } }));
  await page.route("**/api/buscar-expandida*", route => {
    const itens = Object.values(ambiente.equipamentos).map(itemDaLista);
    return responder(route, { json: { items: itens, total: itens.length, offset: 0, limit: 50, has_more: false, filters: { categories: [], cities: [], users: { sem: 0, com: 0 } } } });
  });
  await page.route("**/api/endpoint/powershell/codigos", route => responder(route, { json: { codigos: [] } }));
  await page.route("**/api/historico-alteracoes", route => responder(route, { json: { eventos: [], total: 0 } }));
  await page.route("**/api/equipamento/*", async route => {
    const requisicao = route.request();
    const ultimo = decodeURIComponent(new URL(requisicao.url()).pathname.split("/").pop());
    if (requisicao.method() === "GET") {
      const eq = modelo(ultimo);
      return responder(route, eq ? { json: { ...eq } } : { status: 404, json: { detail: "Equipamento não encontrado" } });
    }
    const corpo = requisicao.postDataJSON();
    const eq = modelo(corpo.serial);
    if (ultimo === "atualizar-apelido") {
      await passar("apelido");
      eq.apelido = corpo.apelido;
      return responder(route, { json: { equipamento: { ...eq } } });
    }
    if (ultimo === "atualizar-usuario") {
      await passar("usuario");
      Object.assign(eq, {
        usuarios_logados: corpo.usuario, usuarios_logados_origem: corpo.usuario ? "manual" : "",
        usuarios_logados_informado_em: corpo.usuario ? "2026-12-03T10:00:00-03:00" : "",
      });
      return responder(route, { json: { equipamento: { ...eq } } });
    }
    if (ultimo === "nome-pessoa") {
      await passar("nome");
      Object.assign(eq, { nome_pessoa: corpo.nome, nome_pessoa_origem: corpo.nome ? "manual" : "" });
      return responder(route, { json: { equipamento: { ...eq }, base_atualizada: true } });
    }
    return responder(route, { status: 404, json: { detail: "Rota fora do previsto no teste" } });
  });
  await page.route("**/api/modelos-chamado", route => responder(route, { json: { modelos: ambiente.modelos } }));
  await page.route("**/api/modelos-chamado/*", async route => {
    const requisicao = route.request();
    ambiente.modelosSalvos.push({ metodo: requisicao.method(), caminho: new URL(requisicao.url()).pathname, corpo: requisicao.postData() });
    await passar("modelo");
    return responder(route, { json: { modelos: {} } });
  });

  await page.goto("/");
  return ambiente;
}

async function buscar(page, serial) {
  await page.locator("#input-serial").fill(serial);
  await page.locator("#btn-buscar-serial").click();
  await expect(page.locator("#card-serial")).toHaveText(serial);
}

const esperarToast = (page, texto) => expect(page.locator("#toast-container .ck-toast", { hasText: texto })).toBeVisible();
const escritas = ambiente => ambiente.chamadas.filter(chamada => chamada.metodo !== "GET");
const chamadasDe = (ambiente, metodo, caminho) => ambiente.chamadas.filter(chamada => chamada.metodo === metodo && chamada.caminho === caminho);
const corpoDe = chamada => JSON.parse(chamada.corpo);
const OCULTO = /(^|\s)hidden(\s|$)/;
// Clique duplo no mesmo turno: o segundo clique chega antes de qualquer resposta.
const cliqueDuplo = locator => locator.evaluate(botao => { botao.click(); botao.click(); });
// Enter duas vezes no campo (envio implícito do formulário). Usado onde o botão Salvar fica coberto por outro botão do
// cartão ("Cancelar edição" do nome) e onde as ações passam pela ponte assíncrona do painel: um clique duplo no mesmo turno
// chega antes da trava e mandaria duas requisições; já o segundo Enter, um turno depois, tem de encontrar a trava.
const enviarDuasVezes = async campo => { await campo.press("Enter"); await campo.press("Enter"); };

test.describe.configure({ timeout: 60_000 });

test("exibição: um usuário do Endpoint, apelido, cidade e nome da pessoa da base", async ({ page }) => {
  await preparar(page);
  await buscar(page, "SN-TESTE-001");
  await expect(page.locator("#badge-apelido")).toHaveText("PRTESTE001");
  await expect(page.locator("#card-cidade")).toHaveText("Curitiba");
  await expect(page.locator("#card-localizacao")).toHaveText("Curitiba - Rua Exemplo, 100");

  const usuario = page.locator("#card-usuarios-logados");
  await expect(usuario).toHaveText("usuario.teste");
  await expect(usuario).not.toHaveClass(OCULTO);
  await expect(usuario).not.toHaveClass(/equipment-user-ambiguous/);
  await expect(usuario).not.toHaveAttribute("title", /.*/);
  await expect(page.locator("#form-usuario-manual")).toHaveClass(OCULTO);
  await expect(page.locator("#card-usuario-manual-acoes")).toHaveClass(OCULTO);

  const nome = page.locator("#card-nome-pessoa");
  await expect(nome).toHaveText("Pessoa Teste");
  await expect(nome).not.toHaveClass(OCULTO);
  await expect(page.locator("#form-nome-pessoa")).toHaveClass(OCULTO);
  const editar = page.locator("#btn-editar-nome-pessoa");
  await expect(editar).toBeVisible();
  await expect(editar).toHaveText("Editar nome");
  await expect(editar).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#ck-dados-edicao-texto")).toHaveText("Editando dados cadastrais · nenhuma alteração");
});

test("exibição: Endpoint ambíguo, sem usuário, usuário manual e usuário com candidatos", async ({ page }) => {
  await preparar(page);

  // Ambíguo: lista os candidatos, não escolhe nenhum, marca a classe e mantém o campo manual aberto.
  await buscar(page, "SN-TESTE-002");
  const usuario = page.locator("#card-usuarios-logados");
  await expect(usuario).toHaveText("Endpoint ambíguo: usuario.teste / outro.teste");
  await expect(usuario).toHaveAttribute("title", TITULO_AMBIGUO);
  await expect(usuario).toHaveClass(/equipment-user-ambiguous/);
  await expect(usuario).not.toHaveClass(OCULTO);
  await expect(usuario).toBeVisible();
  await expect(page.locator("#form-usuario-manual")).toBeVisible();
  await expect(page.locator("#card-usuario-manual-acoes")).toHaveClass(OCULTO);
  // Sem nome, mas editável: o formulário do nome já vem aberto e o botão Editar nome fica escondido.
  await expect(page.locator("#card-nome-pessoa")).toHaveText("");
  await expect(page.locator("#card-nome-pessoa")).toHaveClass(OCULTO);
  await expect(page.locator("#form-nome-pessoa")).toBeVisible();
  await expect(page.locator("#btn-editar-nome-pessoa")).toBeHidden();
  await expect(page.locator("#btn-editar-nome-pessoa")).toHaveAttribute("aria-expanded", "false");

  // Sem usuário logado: texto escondido, sem título, sem classe de ambíguo; campo para digitar visível. Sem apelido e sem cidade.
  await buscar(page, "SN-TESTE-003");
  await expect(usuario).toHaveClass(OCULTO);
  await expect(usuario).toBeHidden();
  await expect(usuario).not.toHaveClass(/equipment-user-ambiguous/);
  await expect(usuario).not.toHaveAttribute("title", /.*/);
  await expect(usuario).toHaveText("");
  await expect(page.locator("#form-usuario-manual")).toBeVisible();
  await expect(page.locator("#input-usuario-manual")).toHaveValue("");
  await expect(page.locator("#badge-apelido")).toHaveText("Sem Apelido");
  await expect(page.locator("#card-cidade")).toHaveText("");
  await expect(page.locator("#card-localizacao")).toHaveText("Não especificado");
  // Nome não editável e vazio: nada de nome, formulário nem botão.
  await expect(page.locator("#card-nome-pessoa")).toHaveClass(OCULTO);
  await expect(page.locator("#form-nome-pessoa")).toHaveClass(OCULTO);
  await expect(page.locator("#btn-editar-nome-pessoa")).toBeHidden();

  // Usuário manual: "(M)", título com a data lida como escrita, ações de editar/limpar visíveis e campo escondido.
  await buscar(page, "SN-TESTE-004");
  await expect(usuario).toHaveText("usuario.teste (M)");
  await expect(usuario).toHaveAttribute("title", "Informado manualmente em 20/10/2026");
  await expect(usuario).not.toHaveClass(OCULTO);
  await expect(usuario).not.toHaveClass(/equipment-user-ambiguous/);
  await expect(page.locator("#form-usuario-manual")).toHaveClass(OCULTO);
  await expect(page.locator("#card-usuario-manual-acoes")).toBeVisible();
  await expect(page.locator("#card-nome-pessoa")).toHaveText("Pessoa Teste (manual)");
  await expect(page.locator("#btn-editar-nome-pessoa")).toBeVisible();

  // Usuário do Endpoint com candidatos: o usuário vence e junta o aviso; sem a classe de ambíguo; título do aviso presente.
  await buscar(page, "SN-TESTE-005");
  await expect(usuario).toHaveText("usuario.teste · Endpoint ambíguo: outro.teste");
  await expect(usuario).toHaveAttribute("title", TITULO_AMBIGUO);
  await expect(usuario).not.toHaveClass(/equipment-user-ambiguous/);
  await expect(page.locator("#form-usuario-manual")).toHaveClass(OCULTO);
});

test("nome da pessoa: abrir e cancelar a edição, salvar com corpo exato, trava, clique duplo e remover", async ({ page }) => {
  const ambiente = await preparar(page);
  await buscar(page, "SN-TESTE-001");
  const editar = page.locator("#btn-editar-nome-pessoa");
  const formulario = page.locator("#form-nome-pessoa");
  const campo = page.locator("#input-nome-pessoa");
  const salvar = page.locator("#btn-salvar-nome-pessoa");

  // Nome da base: o campo abre vazio (só o nome manual é pré-preenchido); o botão vira Cancelar edição.
  await editar.click();
  await expect(formulario).toBeVisible();
  await expect(editar).toHaveText("Cancelar edição");
  await expect(editar).toHaveAttribute("aria-expanded", "true");
  await expect(campo).toBeFocused();
  await expect(campo).toHaveValue("");
  await campo.fill("Texto descartado");
  await editar.click();
  await expect(formulario).toBeHidden();
  await expect(editar).toHaveText("Editar nome");
  await expect(editar).toHaveAttribute("aria-expanded", "false");
  await expect(campo).toHaveValue("");
  expect(escritas(ambiente)).toEqual([]);

  // Salvar: um POST mesmo com clique duplo; trava enquanto pendente.
  const portao = ambiente.segurar("nome");
  await editar.click();
  await campo.fill("  Pessoa Nova  ");
  await enviarDuasVezes(campo);
  await expect.poll(() => chamadasDe(ambiente, "POST", "/api/equipamento/nome-pessoa").length).toBe(1);
  await expect(salvar).toBeDisabled();
  await expect(salvar).toHaveAttribute("aria-busy", "true");
  await cliqueDuplo(salvar);
  await page.waitForTimeout(300);
  expect(chamadasDe(ambiente, "POST", "/api/equipamento/nome-pessoa")).toHaveLength(1);

  portao.liberar();
  await expect(salvar).toBeEnabled();
  await expect(salvar).not.toHaveAttribute("aria-busy", /.*/);
  const [chamada] = chamadasDe(ambiente, "POST", "/api/equipamento/nome-pessoa");
  expect(corpoDe(chamada)).toEqual({ serial: "SN-TESTE-001", login_atual: "usuario.teste", nome: "Pessoa Nova" });
  expect(Object.keys(corpoDe(chamada))).toEqual(["serial", "login_atual", "nome"]);
  await esperarToast(page, "Nome da pessoa salvo.");
  await expect(page.locator("#card-nome-pessoa")).toHaveText("Pessoa Nova (manual)");
  await expect(formulario).toBeHidden();
  await expect(editar).toHaveText("Editar nome");
  await expect(editar).toHaveAttribute("aria-expanded", "false");
  expect(escritas(ambiente)).toHaveLength(1);

  // Nome manual: o campo abre com o nome atual; apagar e salvar envia nome vazio e remove o nome manual.
  await editar.click();
  await expect(campo).toHaveValue("Pessoa Nova");
  await campo.fill("");
  await campo.press("Enter");
  await esperarToast(page, "Nome manual removido.");
  expect(chamadasDe(ambiente, "POST", "/api/equipamento/nome-pessoa")).toHaveLength(2);
  expect(corpoDe(chamadasDe(ambiente, "POST", "/api/equipamento/nome-pessoa")[1])).toEqual({ serial: "SN-TESTE-001", login_atual: "usuario.teste", nome: "" });
  await expect(page.locator("#card-nome-pessoa")).toHaveText("");
  await expect(page.locator("#card-nome-pessoa")).toHaveClass(OCULTO);
  await expect(formulario).toBeVisible();
  await expect(editar).toBeHidden();
  expect(escritas(ambiente)).toHaveLength(2);
});

test("usuário manual: nunca envia sem clique, corpo exato, trava, clique duplo, editar e limpar", async ({ page }) => {
  const ambiente = await preparar(page);
  await buscar(page, "SN-TESTE-003");
  const campo = page.locator("#input-usuario-manual");
  const salvar = page.locator("#btn-salvar-usuario-manual");
  const usuario = page.locator("#card-usuarios-logados");

  // Digitar não envia nada.
  await campo.fill("  usuario.teste  ");
  await page.waitForTimeout(300);
  expect(escritas(ambiente)).toEqual([]);

  const portao = ambiente.segurar("usuario");
  await enviarDuasVezes(campo);
  await expect.poll(() => chamadasDe(ambiente, "POST", "/api/equipamento/atualizar-usuario").length).toBe(1);
  await expect(salvar).toBeDisabled();
  await expect(salvar).toHaveAttribute("aria-busy", "true");
  await cliqueDuplo(salvar);
  await page.waitForTimeout(300);
  expect(chamadasDe(ambiente, "POST", "/api/equipamento/atualizar-usuario")).toHaveLength(1);

  portao.liberar();
  await expect(salvar).toBeEnabled();
  await expect(salvar).not.toHaveAttribute("aria-busy", /.*/);
  const [salvo] = chamadasDe(ambiente, "POST", "/api/equipamento/atualizar-usuario");
  expect(corpoDe(salvo)).toEqual({ serial: "SN-TESTE-003", usuario: "usuario.teste" });
  expect(Object.keys(corpoDe(salvo))).toEqual(["serial", "usuario"]);
  await esperarToast(page, "Usuário salvo e registrado no histórico de alterações.");
  await expect(usuario).toHaveText("usuario.teste (M)");
  await expect(usuario).toHaveAttribute("title", "Informado manualmente em 03/12/2026");
  await expect(usuario).not.toHaveClass(OCULTO);
  await expect(page.locator("#form-usuario-manual")).toBeHidden();
  await expect(page.locator("#card-usuario-manual-acoes")).toBeVisible();
  expect(escritas(ambiente)).toHaveLength(1);

  // Editar: reabre o campo com o usuário atual, selecionado e com foco; nada é enviado até o clique em Salvar.
  await page.getByRole("button", { name: "Editar usuário" }).click();
  await expect(page.locator("#form-usuario-manual")).toBeVisible();
  await expect(campo).toHaveValue("usuario.teste");
  await expect(campo).toBeFocused();
  await campo.fill("usuario.novo");
  await page.waitForTimeout(300);
  expect(escritas(ambiente)).toHaveLength(1);
  await campo.press("Enter"); // com as ações de editar/limpar visíveis, o botão Salvar fica coberto por elas
  await expect.poll(() => chamadasDe(ambiente, "POST", "/api/equipamento/atualizar-usuario").length).toBe(2);
  expect(corpoDe(chamadasDe(ambiente, "POST", "/api/equipamento/atualizar-usuario")[1])).toEqual({ serial: "SN-TESTE-003", usuario: "usuario.novo" });
  await expect(usuario).toHaveText("usuario.novo (M)");

  // Limpar: envia usuário vazio; o card volta ao estado sem usuário, com o campo vazio para digitar.
  const limpeza = ambiente.segurar("usuario");
  await page.getByRole("button", { name: "Limpar usuário" }).click();
  await expect.poll(() => chamadasDe(ambiente, "POST", "/api/equipamento/atualizar-usuario").length).toBe(3);
  await expect(salvar).toBeDisabled();
  await expect(salvar).toHaveAttribute("aria-busy", "true");
  limpeza.liberar();
  await esperarToast(page, "Usuário manual removido e registrado no histórico de alterações.");
  const limpar = chamadasDe(ambiente, "POST", "/api/equipamento/atualizar-usuario")[2];
  expect(corpoDe(limpar)).toEqual({ serial: "SN-TESTE-003", usuario: "" });
  expect(Object.keys(corpoDe(limpar))).toEqual(["serial", "usuario"]);
  await expect(usuario).toHaveClass(OCULTO);
  await expect(usuario).toHaveText("");
  await expect(page.locator("#form-usuario-manual")).toBeVisible();
  await expect(campo).toHaveValue("");
  await expect(page.locator("#card-usuario-manual-acoes")).toBeHidden();
  await expect(salvar).toBeEnabled();
  expect(escritas(ambiente)).toHaveLength(3);
});

test("edição cadastral em linha: campos, contador, cancelar sem POST, salvar apelido+usuário+nome em ordem e clique duplo", async ({ page }) => {
  const ambiente = await preparar(page);
  await buscar(page, "SN-TESTE-004");
  const editar = page.locator("#btn-editar-equipamento");
  const formulario = page.locator("#form-editar-equipamento");
  const texto = page.locator("#ck-dados-edicao-texto");
  const salvar = page.locator("#btn-salvar-dados-cadastrais");
  const campoApelido = page.locator('[data-campo-edicao="apelido"]');
  const campoUsuario = page.locator('[data-campo-edicao="usuario"]');
  const campoLogin = page.locator('[data-campo-edicao="login"]');

  await expect(formulario).toBeHidden();
  await expect(editar).toHaveAttribute("aria-pressed", "false");
  await editar.click();
  await expect(formulario).toBeVisible();
  await expect(editar).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#ck-dados-equipamento")).toHaveClass(/ck-dados--editando/);
  await expect(texto).toHaveText("Editando dados cadastrais · nenhuma alteração");
  await expect(campoApelido).toHaveValue("PRTESTE004");
  await expect(campoUsuario).toHaveValue("usuario.teste");
  await expect(campoLogin).toHaveValue("Pessoa Teste");
  await expect(campoApelido).toHaveAttribute("aria-label", "Apelido");
  await expect(campoUsuario).toHaveAttribute("aria-label", "Usuário AD");
  await expect(campoLogin).toHaveAttribute("aria-label", "Nome completo");
  await expect(campoApelido).toBeFocused();
  await expect(page.locator("#grid-apelido")).not.toHaveText("PRTESTE004");

  // Cancelar restaura a exibição sem POST.
  await campoApelido.fill("PRDESCARTADO");
  await expect(texto).toHaveText("Editando dados cadastrais · 1 alteração");
  await page.locator("[data-cancelar-dados]").click();
  await expect(formulario).toBeHidden();
  await expect(editar).toHaveAttribute("aria-pressed", "false");
  await expect(editar).toBeFocused();
  await expect(page.locator('[data-campo-edicao]')).toHaveCount(0);
  await expect(page.locator("#grid-apelido")).toHaveText("PRTESTE004");
  await expect(page.locator("#badge-apelido")).toHaveText("PRTESTE004");
  expect(escritas(ambiente)).toEqual([]);

  // Clicar de novo em Editar também alterna: abre, e o segundo clique cancela.
  await editar.click();
  await expect(formulario).toBeVisible();
  await editar.click();
  await expect(formulario).toBeHidden();
  expect(escritas(ambiente)).toEqual([]);

  // Alterar os três campos; o contador acompanha; clique duplo em Salvar gera um único conjunto de requisições.
  await editar.click();
  await campoApelido.fill("PRNOVO004");
  await campoUsuario.fill("usuario.novo");
  await expect(texto).toHaveText("Editando dados cadastrais · 2 alterações");
  await campoLogin.fill("Pessoa Nova");
  await expect(texto).toHaveText("Editando dados cadastrais · 3 alterações");
  const portao = ambiente.segurar("apelido");
  await cliqueDuplo(salvar);
  await expect.poll(() => chamadasDe(ambiente, "POST", "/api/equipamento/atualizar-apelido").length).toBe(1);
  await expect(salvar).toBeDisabled();
  await expect(salvar).toHaveAttribute("aria-busy", "true");
  await expect(salvar).toHaveText("Salvando...");
  await cliqueDuplo(salvar);
  await page.waitForTimeout(300);
  expect(escritas(ambiente)).toHaveLength(1);

  portao.liberar();
  await expect.poll(() => escritas(ambiente).length).toBe(3);
  await esperarToast(page, "Dados cadastrais salvos.");
  // Ordem e corpos exatos: apelido, usuário, nome (o login atual já é o usuário recém-salvo).
  expect(escritas(ambiente).map(chamada => chamada.caminho)).toEqual([
    "/api/equipamento/atualizar-apelido", "/api/equipamento/atualizar-usuario", "/api/equipamento/nome-pessoa",
  ]);
  const corpos = escritas(ambiente).map(corpoDe);
  expect(corpos).toEqual([
    { serial: "SN-TESTE-004", apelido: "PRNOVO004" },
    { serial: "SN-TESTE-004", usuario: "usuario.novo" },
    { serial: "SN-TESTE-004", login_atual: "usuario.novo", nome: "Pessoa Nova" },
  ]);
  expect(corpos.map(corpo => Object.keys(corpo))).toEqual([["serial", "apelido"], ["serial", "usuario"], ["serial", "login_atual", "nome"]]);

  // Depois: edição fechada, botão restaurado e o cartão reflete os três valores.
  await expect(formulario).toBeHidden();
  await expect(editar).toHaveAttribute("aria-pressed", "false");
  await expect(salvar).toBeEnabled();
  await expect(salvar).not.toHaveAttribute("aria-busy", /.*/);
  await expect(salvar).toHaveText("Salvar alterações");
  await expect(page.locator('[data-campo-edicao]')).toHaveCount(0);
  await expect(page.locator("#badge-apelido")).toHaveText("PRNOVO004");
  await expect(page.locator("#grid-apelido")).toHaveText("PRNOVO004");
  await expect(page.locator("#card-usuarios-logados")).toHaveText("usuario.novo (M)");
  await expect(page.locator("#card-nome-pessoa")).toHaveText("Pessoa Nova (manual)");
  expect(escritas(ambiente)).toHaveLength(3);
});

test("edição cadastral em linha: só os campos editáveis aparecem e só o alterado é enviado", async ({ page }) => {
  const ambiente = await preparar(page);
  // Usuário do Endpoint não é editável; o nome da base é. Só apelido e nome ganham campo.
  await buscar(page, "SN-TESTE-001");
  await page.locator("#btn-editar-equipamento").click();
  await expect(page.locator("[data-campo-edicao]")).toHaveCount(2);
  await expect(page.locator('[data-campo-edicao="usuario"]')).toHaveCount(0);
  await expect(page.locator('[data-campo-edicao="login"]')).toHaveValue("Pessoa Teste");
  await page.locator('[data-campo-edicao="login"]').fill("Pessoa Outra");
  await expect(page.locator("#ck-dados-edicao-texto")).toHaveText("Editando dados cadastrais · 1 alteração");
  await page.locator("#btn-salvar-dados-cadastrais").click();
  await esperarToast(page, "Dados cadastrais salvos.");
  expect(escritas(ambiente).map(chamada => chamada.caminho)).toEqual(["/api/equipamento/nome-pessoa"]);
  expect(corpoDe(escritas(ambiente)[0])).toEqual({ serial: "SN-TESTE-001", login_atual: "usuario.teste", nome: "Pessoa Outra" });
  await expect(page.locator("#card-nome-pessoa")).toHaveText("Pessoa Outra (manual)");
});

test("modelos de chamado: Salvar como padrão só habilita com mudança e envia PUT com corpo exato, sem clique duplo", async ({ page }) => {
  const ambiente = await preparar(page, { modelos: { "teclado-mouse": { rotulo: "Kit sintético", texto: "Texto sintético salvo" } } });
  await buscar(page, "SN-TESTE-001");
  const salvar = page.locator("#btn-salvar-padrao-chamado");

  // O padrão salvo (GET) troca o nome da aba e o texto; sem mudança do usuário, o botão fica desabilitado.
  await expect(page.getByRole("tab", { name: "Kit sintético" })).toBeVisible();
  await expect(page.locator("#texto-chamado-teclado-mouse")).toHaveValue("Texto sintético salvo");
  await expect(salvar).toBeDisabled();
  await page.getByRole("tab", { name: "Kit sintético" }).click();
  await expect(salvar).toBeDisabled();
  await page.getByRole("tab", { name: "Deslocamento" }).click();
  await expect(salvar).toBeDisabled();
  expect(escritas(ambiente)).toEqual([]);

  // Editar o texto habilita; voltar ao texto original desabilita de novo.
  const area = page.locator("#texto-chamado-deslocamento");
  const original = await area.inputValue();
  await area.fill("Texto sintético alterado");
  await expect(salvar).toBeEnabled();
  await area.fill(original);
  await expect(salvar).toBeDisabled();
  await area.fill("Texto sintético alterado");
  await expect(salvar).toBeEnabled();

  // Clique duplo: um PUT; botão travado enquanto pendente.
  const portao = ambiente.segurar("modelo");
  await cliqueDuplo(salvar);
  await expect.poll(() => ambiente.modelosSalvos.length).toBe(1);
  await expect(salvar).toBeDisabled();
  await page.waitForTimeout(300);
  expect(ambiente.modelosSalvos).toHaveLength(1);
  portao.liberar();
  await esperarToast(page, "Modelo salvo como padrão.");
  await expect(salvar).toBeDisabled();
  expect(ambiente.modelosSalvos).toHaveLength(1);
  const [put] = ambiente.modelosSalvos;
  expect(put.metodo).toBe("PUT");
  expect(put.caminho).toBe("/api/modelos-chamado/deslocamento");
  expect(JSON.parse(put.corpo)).toEqual({ rotulo: "Deslocamento", texto: "Texto sintético alterado" });
  expect(Object.keys(JSON.parse(put.corpo))).toEqual(["rotulo", "texto"]);

  // Outro modelo, com o nome já vindo do padrão salvo: o PUT usa o slug da aba ativa e o nome atual.
  await page.getByRole("tab", { name: "Kit sintético" }).click();
  await page.locator("#texto-chamado-teclado-mouse").fill("Texto do kit alterado");
  await expect(salvar).toBeEnabled();
  await salvar.click();
  await expect.poll(() => ambiente.modelosSalvos.length).toBe(2);
  expect(ambiente.modelosSalvos[1].caminho).toBe("/api/modelos-chamado/teclado-mouse");
  expect(JSON.parse(ambiente.modelosSalvos[1].corpo)).toEqual({ rotulo: "Kit sintético", texto: "Texto do kit alterado" });
  // Nenhuma rota de equipamento nem de chamado real foi escrita.
  expect(escritas(ambiente).filter(chamada => !chamada.caminho.startsWith("/api/modelos-chamado"))).toEqual([]);
});

test("ponte síncrona window.SimpressReact['cartao-equipamento'] expõe as cinco funções", async ({ page }) => {
  await preparar(page);
  await expect.poll(() => page.evaluate(() => Boolean(window.SimpressReact?.["cartao-equipamento"]))).toBe(true);
  const nomes = ["atualizarUsuarioLogadoCard", "editarNomePessoa", "editarUsuarioLogado", "editarDadosCadastrais", "cancelarDadosCadastrais"];
  const tipos = await page.evaluate(lista => Object.fromEntries(
    lista.map(nome => [nome, typeof window.SimpressReact["cartao-equipamento"][nome]]),
  ), nomes);
  expect(tipos).toEqual(Object.fromEntries(nomes.map(nome => [nome, "function"])));

  // atualizarUsuarioLogadoCard pela ponte desenha o usuário no cartão, sem nenhuma requisição.
  await page.evaluate(() => window.SimpressReact["cartao-equipamento"].atualizarUsuarioLogadoCard({
    serial: "SN-TESTE-009", usuarios_logados: "usuario.teste", usuarios_logados_origem: "endpoint",
  }));
  await expect(page.locator("#card-usuarios-logados")).toHaveText("usuario.teste");
  await expect(page.locator("#card-usuarios-logados")).not.toHaveClass(OCULTO);
});
