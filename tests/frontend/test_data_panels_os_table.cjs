const assert = require("node:assert/strict");
const test = require("node:test");
const panels = require("../../frontend/src/paineis/paineis-dados/paineis.ts");
const { createFakeDocument } = require("./support/fake-dom.cjs");

const report = {
  chamados: [
    { serie: "SN-CONF", relacao: "conferida", simpress: { ordens_servico: ["9001"] }, oracle: [{ solicitacao: "R1", ordem_servico: "9001", descricao: "Troca de bateria." }] },
    { serie: "SN-SOR", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: [{ solicitacao: "R2", ordem_servico: "9002", descricao: "Tela quebrada." }] },
    { serie: "SN-SEMOS", relacao: "sem_os", simpress: { ordens_servico: [] }, oracle: [] },
  ],
};

// install() é de módulo único (install.done): uma instalação serve a todos os testes deste arquivo.
const doc = createFakeDocument();
const requests = [];
// Ajustáveis por teste: vínculos devolvidos por /vinculos-os e falha de rede.
let vinculos = [];
let usuarios = {};
let falhar = false;
// Observações da aba OS: null faz o GET falhar (caixa só leitura); os PUTs ficam em putsObs.
let observacoes = null;
let espelharObs = []; // [serie, os] das OS do mesmo chamado: o stub replica o PUT nelas, como o servidor
const putsObs = [];
// Corpos do POST de usuários logados: a janela Chamado × OS pede só as séries dela.
const corposUsuarios = [];
// Marcas de OS finalizada: [] por padrão; null faz o GET falhar; o PUT guarda o corpo em putsMarcas e, com falhaMarca, responde esse erro.
let marcas = [];
let falhaMarca = null;
const putsMarcas = [];
// Confirmação: confirmarAcao devolve `confirmar` e registra o que foi mostrado.
let confirmar = true;
const confirmacoes = [];
const eventos = [];
// Avisos curtos (toast): texto longo de status e de falha vai para cá, não para a linha de status.
const toasts = [];
const win = {
  document: doc,
  MutationObserver: class { observe() {} },
  CustomEvent: class { constructor(type) { this.type = type; } },
  confirmarAcao: async opcoes => { confirmacoes.push(opcoes); return confirmar; },
  showToast: (mensagem, tipo) => { toasts.push([mensagem, tipo]); },
  getComputedStyle: () => ({ display: "" }),
  console: { warn() {} },
};
doc.dispatchEvent = evento => { eventos.push(evento.type); return true; };
// tabela-os.ts e paineis.ts pedem por apiFetch (api.ts), que usa o fetch global.
globalThis.fetch = async (url, options = {}) => {
  requests.push([options.method || "GET", url]);
  if (url === "/api/equipamentos/usuarios-logados") corposUsuarios.push(JSON.parse(options.body));
  if (falhar) throw new Error("Failed to fetch");
  if (url === "/api/operacoes/chamados/observacoes") {
    if (options.method === "PUT") {
      const body = JSON.parse(options.body);
      putsObs.push(body);
      const salvo = { ...body, observacao: body.observacao.trim(), atualizado_em: "2026-11-07T10:00:00-03:00" };
      // Como o servidor: o GET seguinte já traz o que foi salvo (e, com `espelharObs`, o mesmo texto nas OS do grupo).
      if (observacoes) observacoes = [...observacoes.filter(item => item.serie !== body.serie || item.os !== body.os), salvo,
        ...espelharObs.filter(([serie, os]) => serie !== body.serie || os !== body.os).map(([serie, os]) => ({ serie, os, observacao: salvo.observacao, atualizado_em: salvo.atualizado_em }))];
      return { ok: true, json: async () => salvo };
    }
    return { ok: observacoes !== null, json: async () => (observacoes ? { observacoes } : { detail: "Falha" }) };
  }
  if (url === "/api/operacoes/chamados/marcas-finalizacao") {
    if (options.method === "PUT") {
      const body = JSON.parse(options.body);
      putsMarcas.push(body);
      if (falhaMarca) return { ok: false, status: falhaMarca.status, json: async () => ({ detail: falhaMarca.detail }) };
      return { ok: true, json: async () => ({ marca: body }) };
    }
    return { ok: marcas !== null, json: async () => (marcas ? { marcas } : { detail: "Falha" }) };
  }
  const json = url === "/api/operacoes/chamados" ? report
    : url === "/api/operacoes/chamados/vinculos-os" ? { vinculos }
    : url === "/api/equipamentos/usuarios-logados" ? { usuarios }
    : null;
  return { ok: json !== null, json: async () => json || {} };
};
panels.install(win);

const settle = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(condition) {
  for (let attempt = 0; attempt < 50 && !condition(); attempt += 1) await settle();
  assert.ok(condition(), "condição não atendida a tempo");
}

function novoHost() {
  const host = doc.createElement("div");
  doc.body.append(host);
  return host;
}

async function montar(opcoes) {
  const host = novoHost();
  const carregados = [];
  const section = panels.montarTabelaOs(host, { aoCarregar: dados => carregados.push(dados), ...opcoes });
  const status = section.querySelector(".ticket-summary-status");
  await waitFor(() => /OS ·/.test(status.textContent));
  return { host, section, status, carregados };
}

// A tabela ordena por OS (mais nova primeiro); os testes comparam o conjunto de séries.
const visiveis = section => section.querySelectorAll("tbody tr[data-serial]").filter(row => !row.hidden).map(row => row.dataset.serial).sort();

test("antes do install a API pública é inerte", async () => {
  const fresh = panels.criarPaineisDados();
  assert.equal(fresh.montarTabelaOs({}, {}), null);
  assert.equal(fresh.filtrarTabelaOs({ busca: "x" }), undefined);
  assert.equal(await fresh.atualizarTabelaOs(true), undefined);
});

test("a tabela não duplica no mesmo host e entrega o relatório a aoCarregar", async () => {
  const { host, section, carregados } = await montar({ semBusca: true });
  assert.equal(panels.montarTabelaOs(host, {}), section, "segunda montagem no mesmo host devolve a existente");
  assert.equal(host.querySelectorAll(".ck-os").length, 1);
  assert.equal(carregados.length, 1, "aoCarregar recebe o relatório uma vez");
  assert.equal(carregados[0], report);
});

test("série sem OS (nem na Simpress nem no Oracle) nunca aparece, mesmo com incluirSemOs", async () => {
  const { section, status } = await montar({ semBusca: true, incluirSemOs: true });
  assert.equal(status.textContent, "2 OS · 2 séries");
  assert.equal(section.querySelectorAll("tbody tr[data-sem-os]").length, 0);
  assert.deepEqual(visiveis(section), ["SN-CONF", "SN-SOR"]);
  assert.equal(section.textContent.includes("SN-SEMOS"), false);
  assert.equal(section.textContent.includes("Sem OS"), false);
});

test("filtrarTabelaOs combina busca e relação e atualiza a contagem", async () => {
  const { section, status } = await montar({ semBusca: true });
  assert.deepEqual(visiveis(section), ["SN-CONF", "SN-SOR"]);

  panels.filtrarTabelaOs({ relacao: "somente_oracle" });
  assert.deepEqual(visiveis(section), ["SN-SOR"]);
  assert.equal(status.textContent, "1 de 2 OS · 1 série");

  panels.filtrarTabelaOs({ relacao: "sem_os" });
  assert.deepEqual(visiveis(section), []);
  assert.equal(status.textContent, "0 de 2 OS · 0 séries");

  panels.filtrarTabelaOs({ relacao: "todos", busca: "9001" });
  assert.deepEqual(visiveis(section), ["SN-CONF"]);
  panels.filtrarTabelaOs({ relacao: "todos", busca: "sn-conf" });
  assert.deepEqual(visiveis(section), ["SN-CONF"], "busca ignora caixa e vale sobre a linha inteira");

  panels.filtrarTabelaOs({ busca: "REL", relacao: "conferida" });
  assert.deepEqual(visiveis(section), [], "busca sem acerto esconde tudo");
  panels.filtrarTabelaOs({ busca: "SN-", relacao: "conferida" });
  assert.deepEqual(visiveis(section), ["SN-CONF"], "busca e relação se combinam");

  panels.filtrarTabelaOs({ busca: "", relacao: "" });
  assert.deepEqual(visiveis(section), ["SN-CONF", "SN-SOR"]);
  assert.equal(status.textContent, "2 OS · 2 séries");
});

test("com busca própria a tabela sincroniza o campo e filtra ao digitar", async () => {
  const { section } = await montar({});
  const campo = section.querySelector(".ck-os__busca input");
  assert.ok(campo, "sem semBusca a tabela cria a própria busca");
  panels.filtrarTabelaOs({ busca: "9002" });
  assert.equal(campo.value, "9002");
  assert.deepEqual(visiveis(section), ["SN-SOR"]);
  campo.value = "SN-CONF";
  campo.dispatchEvent({ type: "input" });
  assert.deepEqual(visiveis(section), ["SN-CONF"]);
});

test("Andamento expande uma linha por série, esconde com o filtro e recolhe", async () => {
  const chamadas = [];
  const { section } = await montar({ semBusca: true, aoExpandirSerie: (serie, celula) => chamadas.push([serie, celula]) });
  const botao = serie => section.querySelectorAll(".ck-os__andamento-btn").find(item => item.dataset.serie === serie);
  assert.equal(section.querySelectorAll(".ck-os__andamento-btn").length, 2, "um botão por série");
  assert.equal(section.querySelectorAll("tr[data-andamento]").length, 0);
  assert.equal(chamadas.length, 0, "nada é pedido antes de expandir");

  botao("SN-SOR").click();
  assert.equal(botao("SN-SOR").getAttribute("aria-expanded"), "true");
  const detalhe = section.querySelector('tr[data-andamento="SN-SOR"]');
  assert.ok(detalhe);
  assert.equal(botao("SN-SOR").getAttribute("aria-controls"), detalhe.id);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0][0], "SN-SOR");
  assert.equal(chamadas[0][1], detalhe.children[0], "o conteúdo é preenchido na célula da linha");
  assert.equal(detalhe.children[0].colSpan, 8);

  panels.filtrarTabelaOs({ relacao: "conferida" });
  assert.equal(detalhe.hidden, true, "a linha de Andamento acompanha o filtro da série");
  panels.filtrarTabelaOs({ relacao: "todos" });
  assert.equal(detalhe.hidden, false);

  botao("SN-SOR").click();
  assert.equal(botao("SN-SOR").getAttribute("aria-expanded"), "false");
  assert.equal(section.querySelectorAll("tr[data-andamento]").length, 0);
  assert.equal(botao("SN-SOR").hasAttribute("aria-controls"), false);
  assert.equal(chamadas.length, 1);
});

test("Andamento abre uma OS por vez e o número da OS não abre nada", async () => {
  const { section } = await montar({ semBusca: true, aoExpandirSerie: () => {} });
  const botao = serie => section.querySelectorAll(".ck-os__andamento-btn").find(item => item.dataset.serie === serie);
  const aberta = () => section.querySelectorAll("tr[data-andamento]").map(linha => linha.dataset.andamento);

  section.querySelector('tbody tr[data-serial="SN-SOR"] .ticket-summary-order-link').click();
  assert.deepEqual(aberta(), [], "clicar no número da OS não abre o Andamento");
  assert.equal(section.querySelectorAll("button.ticket-summary-order-link").length, 0, "o número da OS não é botão");

  botao("SN-SOR").click();
  assert.deepEqual(aberta(), ["SN-SOR"]);
  botao("SN-CONF").click();
  assert.deepEqual(aberta(), ["SN-CONF"], "abrir outra série fecha a anterior");
  assert.equal(botao("SN-CONF").getAttribute("aria-expanded"), "true");
  assert.equal(botao("SN-SOR").getAttribute("aria-expanded"), "false");
  botao("SN-CONF").click();
  assert.deepEqual(aberta(), []);
});

test("descrição longa ganha Ver tudo com aria-expanded; a curta não", async () => {
  const original = report.chamados;
  const oracle = (serie, os, descricao) => ({ serie, relacao: "somente_oracle", simpress: { ordens_servico: [] },
    oracle: [{ solicitacao: `R${os}`, ordem_servico: os, descricao }] });
  report.chamados = [oracle("SN-LONGA", "9401", "Texto longo da solicitação. ".repeat(10)), oracle("SN-CURTA", "9402", "Tela quebrada.")];
  try {
    const { section } = await montar({ semBusca: true });
    const verTudo = serie => section.querySelector(`tbody tr[data-serial="${serie}"] .ck-os__ver-tudo`);
    assert.equal(verTudo("SN-CURTA"), null);
    const botao = verTudo("SN-LONGA");
    assert.equal(botao.textContent, "Ver tudo");
    assert.equal(botao.getAttribute("aria-expanded"), "false");
    assert.ok(section.querySelector("#" + botao.getAttribute("aria-controls")), "aria-controls aponta para o texto");
    botao.click();
    assert.equal(botao.getAttribute("aria-expanded"), "true");
    assert.equal(botao.textContent, "Ver menos");
    botao.click();
    assert.equal(botao.getAttribute("aria-expanded"), "false");
  } finally { report.chamados = original; }
});

test("sem aoExpandirSerie não há botão de Andamento", async () => {
  const { section } = await montar({ semBusca: true });
  assert.equal(section.querySelectorAll(".ck-os__andamento-btn").length, 0);
});

test("atualizarTabelaOs(true) recarrega as tabelas montadas, uma requisição de relatório por carga", async () => {
  const { status } = await montar({ semBusca: true });
  const antes = requests.filter(([, url]) => url === "/api/operacoes/chamados").length;
  await panels.atualizarTabelaOs(true);
  await waitFor(() => requests.filter(([, url]) => url === "/api/operacoes/chamados").length > antes);
  await settle();
  const depois = requests.filter(([, url]) => url === "/api/operacoes/chamados").length;
  assert.ok(depois >= antes + 1);
  assert.match(status.textContent, /OS ·/);
});

test("triagem e atenção usam o grupo da série (grupoSerie) e combinam com a relação", async () => {
  const grupos = { "SN-CONF": "em_dia", "SN-SOR": "atrasados" };
  const { section } = await montar({ semBusca: true, grupoSerie: ticket => grupos[ticket.serie] });
  panels.filtrarTabelaOs({ relacao: "", busca: "", triagem: "ativos" });
  assert.deepEqual(visiveis(section), ["SN-CONF", "SN-SOR"], "ativos = qualquer série com chamado aberto");
  panels.filtrarTabelaOs({ triagem: "atrasados" });
  assert.deepEqual(visiveis(section), ["SN-SOR"]);
  panels.filtrarTabelaOs({ triagem: "em_dia" });
  assert.deepEqual(visiveis(section), ["SN-CONF"]);
  panels.filtrarTabelaOs({ triagem: "", atencao: true });
  assert.deepEqual(visiveis(section), ["SN-SOR"], "atenção = 3+ dias ou sem data");
  panels.filtrarTabelaOs({ triagem: "ativos", atencao: true, relacao: "conferida" });
  assert.deepEqual(visiveis(section), [], "triagem, atenção e relação se combinam");
  panels.filtrarTabelaOs({ triagem: "", atencao: false, relacao: "" });
  assert.deepEqual(visiveis(section), ["SN-CONF", "SN-SOR"]);
});

test("o cartão grava data-estado (carregando, pronto, vazio, erro) para o CSS da aba OS", async () => {
  const { section } = await montar({ semBusca: true });
  assert.equal(section.dataset.estado, "pronto");
  const chamados = report.chamados;
  try {
    const recarga = panels.atualizarTabelaOs(true);
    assert.equal(section.dataset.estado, "carregando");
    await recarga;
    await waitFor(() => section.dataset.estado === "pronto");
    report.chamados = [];
    await panels.atualizarTabelaOs(true);
    await waitFor(() => section.dataset.estado === "vazio");
    report.chamados = chamados;
    falhar = true;
    await panels.atualizarTabelaOs(true);
    await waitFor(() => section.dataset.estado === "erro");
  } finally { report.chamados = chamados; falhar = false; }
  await panels.atualizarTabelaOs(true);
  await waitFor(() => section.dataset.estado === "pronto");
});

test("Abertas: o vínculo do Dashboard vira link com o selo Do Dashboard, e aria-invalid marca o número inválido do campo UTIC", async () => {
  vinculos = [{ fonte: "oracle", serie: "SN-SOR", os: "9002", ano: 2026, numero: "3290", origem: "dashboard" }];
  try {
    const { section, status } = await montar({ semBusca: true });
    const linha = serie => section.querySelector(`tbody tr[data-serial="${serie}"]`);
    const bloco = linha("SN-SOR").querySelector(".os-chamado");
    assert.equal(bloco.dataset.origem, "dashboard");
    assert.equal(linha("SN-SOR").querySelector(".ticket-os-link-editor"), null, "o vínculo automático não tem o editor manual");
    assert.equal(linha("SN-SOR").querySelector(".ticket-os-link-input"), null);
    assert.equal(bloco.querySelector(".os-selo--dashboard").textContent, "Do Dashboard");
    assert.equal(bloco.querySelector(".os-selo--auto"), null);
    assert.equal(linha("SN-CONF").querySelector(".ticket-os-link-editor").dataset.origem, undefined, "sem vínculo, sem origem");
    assert.equal(linha("SN-CONF").querySelector(".os-chamado"), null, "sem vínculo, sem link");

    const janela = linha("SN-SOR").querySelector("button.os-chamado__link");
    assert.equal(janela.textContent, "UTIC-2026-3290");
    assert.equal(janela.getAttribute("data-on-click"), "abrirJanelaChamadoOs");
    assert.deepEqual(JSON.parse(janela.getAttribute("data-args")), [{ chamado: "UTIC-2026-3290", serie: "SN-SOR", os: "9002" }, "$this"]);
    assert.equal(janela.getAttribute("aria-haspopup"), "dialog");
    assert.equal(linha("SN-CONF").querySelector(".ticket-os-link-goto"), null, "sem vínculo, o prefixo não é link");

    const input = linha("SN-CONF").querySelector(".ticket-os-link-input");
    input.value = "";
    linha("SN-CONF").querySelector(".ticket-os-link-form").dispatchEvent({ type: "submit", preventDefault() {} });
    assert.equal(input.getAttribute("aria-invalid"), "true");
    assert.equal(status.textContent, "Digite os números depois do prefixo UTIC.", "a mensagem continua no status do cabeçalho");
    input.dispatchEvent({ type: "input" });
    assert.equal(input.hasAttribute("aria-invalid"), false, "digitar limpa a marca de erro");
  } finally { vinculos = []; }
});

test("a busca usa série, OS, modelo e UTIC salvo, sem casar rótulos de botões", async () => {
  vinculos = [{ fonte: "oracle", serie: "SN-SOR", os: "9002", ano: 2026, numero: "3290", origem: "dashboard" }];
  const modelo = report.chamados[0].simpress.modelos;
  report.chamados[0].simpress.modelos = ["Latitude 5440"];
  try {
    const { section } = await montar({ semBusca: true, aoExpandirSerie: () => {} });
    panels.filtrarTabelaOs({ busca: "latitude", relacao: "" });
    assert.deepEqual(visiveis(section), ["SN-CONF"], "modelo da Simpress");
    panels.filtrarTabelaOs({ busca: "UTIC-2026-3290" });
    assert.deepEqual(visiveis(section), ["SN-SOR"], "UTIC completo");
    panels.filtrarTabelaOs({ busca: "3290" });
    assert.deepEqual(visiveis(section), ["SN-SOR"], "só o número do UTIC");
    // "solicitacao" e "informado" vêm de rótulos da descrição ("Solicitação R1:", "Descrição não informada"): ficam fora.
    for (const termo of ["salvar", "andamento", "remover", "solicitacao", "informado", "ambiguo"]) {
      panels.filtrarTabelaOs({ busca: termo });
      assert.deepEqual(visiveis(section), [], `"${termo}" não casa`);
    }
    usuarios = { "SN-CONF": { usuario: "maria.souza", hostname: "PR-NB-0101" },
      "SN-SOR": { candidatos: ["joao.lima", "ana.reis"], hostname_ambiguo: true, hostname_candidatos: ["PR-NB-0202"] } };
    const { section: comUsuarios } = await montar({ semBusca: true, aoExpandirSerie: () => {} });
    for (const [termo, esperado] of [["souza", ["SN-CONF"]], ["pr-nb-0101", ["SN-CONF"]], ["ana.reis", ["SN-SOR"]], ["PR-NB-0202", ["SN-SOR"]], ["ambiguo", []]]) {
      panels.filtrarTabelaOs({ busca: termo });
      assert.deepEqual(visiveis(comUsuarios), esperado, `usuário/hostname: "${termo}"`);
    }
  } finally { vinculos = []; usuarios = {}; report.chamados[0].simpress.modelos = modelo; panels.filtrarTabelaOs({ busca: "" }); }
});

test("sem busca a lista mostra 25 OS por vez com Carregar mais; filtro novo volta à primeira página", async () => {
  const chamados = report.chamados;
  report.chamados = Array.from({ length: 60 }, (_, i) => ({
    serie: `SN-P${String(i).padStart(2, "0")}`, relacao: "somente_oracle", simpress: { ordens_servico: [] },
    oracle: [{ solicitacao: `R${i}`, ordem_servico: String(1000 + i), descricao: "" }],
  }));
  try {
    const { section, status } = await montar({ semBusca: true });
    const mais = section.querySelector("[data-os-mais]");
    const botao = mais.querySelector("button");
    assert.equal(botao.textContent, "Carregar mais");
    assert.equal(visiveis(section).length, 25);
    assert.equal(mais.hidden, false);
    assert.equal(mais.querySelector(".sebrae-mais__n").textContent, "Mostrando 25 de 60");
    assert.equal(status.textContent, "60 OS · 60 séries", "a contagem é do total, não da página");

    botao.click();
    assert.equal(visiveis(section).length, 50);
    assert.equal(mais.querySelector(".sebrae-mais__n").textContent, "Mostrando 50 de 60");
    botao.click();
    assert.equal(visiveis(section).length, 60);
    assert.equal(mais.hidden, true, "sem mais páginas o botão some");

    panels.filtrarTabelaOs({ busca: "SN-P" });
    assert.equal(visiveis(section).length, 60, "com busca mostra todas as que casam");
    assert.equal(mais.hidden, true);
    panels.filtrarTabelaOs({ busca: "" });
    assert.equal(visiveis(section).length, 25, "filtro novo volta à primeira página");

    const linha40 = section.querySelectorAll("tbody tr[data-serial]")[40];
    assert.equal(linha40.hidden, true);
    assert.equal(panels.revelarLinhaOs(linha40), true, "abrir uma OS escondida pela página amplia a página");
    assert.equal(linha40.hidden, false);
    assert.equal(visiveis(section).length, 50);
    panels.filtrarTabelaOs({ relacao: "conferida" });
    assert.equal(panels.revelarLinhaOs(linha40), false, "linha escondida pelo filtro não é revelada");
  } finally { report.chamados = chamados; panels.filtrarTabelaOs({ busca: "", relacao: "" }); }
});

test("contagens grandes usam separador de milhar", async () => {
  const chamados = report.chamados;
  report.chamados = Array.from({ length: 1000 }, (_, i) => ({
    serie: `SN-M${i}`, relacao: "somente_oracle", simpress: { ordens_servico: [] },
    oracle: [{ solicitacao: `R${i}`, ordem_servico: String(5000 + i), descricao: "" }],
  }));
  try {
    const { section, status } = await montar({ semBusca: true });
    assert.equal(status.textContent, "1.000 OS · 1.000 séries");
    assert.equal(section.querySelector("[data-os-mais] .sebrae-mais__n").textContent, "Mostrando 25 de 1.000");
  } finally { report.chamados = chamados; }
});

test("seriesFiltradasOs devolve as séries de todas as páginas que passam no filtro e null antes de carregar", async () => {
  [...doc.body.children].forEach(node => node.remove());
  assert.equal(panels.seriesFiltradasOs(), null, "sem tabela montada");
  const chamados = report.chamados;
  report.chamados = Array.from({ length: 60 }, (_, i) => ({
    serie: `SN-X${String(i).padStart(2, "0")}`, relacao: i % 2 ? "conferida" : "somente_oracle",
    simpress: { ordens_servico: i === 0 ? ["7000"] : [] },
    oracle: [{ solicitacao: `R${i}`, ordem_servico: String(2000 + i), descricao: "" }],
  }));
  try {
    const host = novoHost();
    const section = panels.montarTabelaOs(host, { semBusca: true, grupoSerie: ticket => (Number(ticket.serie.slice(-2)) < 10 ? "atrasados" : "em_dia") });
    assert.equal(panels.seriesFiltradasOs(), null, "tabela ainda carregando");
    await waitFor(() => /OS ·/.test(section.querySelector(".ticket-summary-status").textContent));
    panels.filtrarTabelaOs({ busca: "", relacao: "", triagem: "", atencao: false });
    assert.equal(visiveis(section).length, 25, "a tela mostra só a primeira página");
    const todas = panels.seriesFiltradasOs();
    assert.equal(todas.length, 60, "todas as páginas, uma vez por série (SN-X00 tem duas OS)");
    assert.equal(new Set(todas).size, 60);

    panels.filtrarTabelaOs({ busca: "sn-x1" });
    assert.deepEqual(panels.seriesFiltradasOs().sort(), Array.from({ length: 10 }, (_, i) => `SN-X1${i}`));
    panels.filtrarTabelaOs({ busca: "", relacao: "conferida" });
    assert.equal(panels.seriesFiltradasOs().length, 30);
    panels.filtrarTabelaOs({ relacao: "conferida", triagem: "atrasados" });
    assert.deepEqual(panels.seriesFiltradasOs().sort(), ["SN-X01", "SN-X03", "SN-X05", "SN-X07", "SN-X09"]);
    panels.filtrarTabelaOs({ relacao: "", triagem: "", busca: "nada-casa" });
    assert.deepEqual(panels.seriesFiltradasOs(), [], "filtro sem resultado devolve lista vazia, não null");
  } finally { report.chamados = chamados; panels.filtrarTabelaOs({ busca: "", relacao: "", triagem: "" }); }
});

test("Observação do andamento: carrega por série+OS, salva, sobrevive à recriação e não entra na busca", async () => {
  observacoes = [{ serie: "sn conf", os: " 9001 ", observacao: "Peça pedida", atualizado_em: "" }];
  try {
    const { section } = await montar({ semBusca: true });
    const caixa = serie => section.querySelector(`tbody tr[data-serial="${serie}"]`).children.at(-1).querySelector("textarea");
    assert.equal(section.querySelectorAll("thead th").at(-1).textContent, "Observação do andamento");
    assert.equal(caixa("SN-CONF").value, "Peça pedida", "a chave normaliza série e OS como o servidor");
    assert.equal(caixa("SN-CONF").getAttribute("aria-label"), "Observação do andamento");
    assert.equal(caixa("SN-CONF").parentNode.getAttribute("data-label"), "Observação do andamento");
    assert.equal(caixa("SN-CONF").readOnly, undefined);
    assert.equal(caixa("SN-SOR").value, "");

    // Busca e contagem não mudam com a observação.
    panels.filtrarTabelaOs({ busca: "peca", relacao: "" });
    assert.deepEqual(visiveis(section), []);
    panels.filtrarTabelaOs({ busca: "" });

    // Digitar e recriar a tabela antes de salvar preserva o texto e o aviso de pendência.
    caixa("SN-SOR").value = "Ligar amanhã ";
    caixa("SN-SOR").dispatchEvent({ type: "input" });
    await panels.atualizarTabelaOs(true);
    await waitFor(() => section.dataset.estado === "pronto");
    assert.equal(caixa("SN-SOR").value, "Ligar amanhã ");
    const feedback = () => section.querySelector('tbody tr[data-serial="SN-SOR"] .sebrae-obs__feedback');
    assert.equal(feedback().textContent, "Alteração ainda não salva…");
    assert.equal(putsObs.length, 0);

    caixa("SN-SOR").dispatchEvent({ type: "blur" });
    await waitFor(() => feedback().textContent === "Salva.");
    assert.deepEqual(putsObs, [{ serie: "SN-SOR", os: "9002", observacao: "Ligar amanhã " }]);
    assert.equal(caixa("SN-SOR").value, "Ligar amanhã", "a caixa mostra o texto devolvido pelo servidor");
    await new Promise(resolve => setTimeout(resolve, 850));
    assert.equal(putsObs.length, 1, "o envio adiado não repete o que já foi salvo");
  } finally { observacoes = null; putsObs.length = 0; }
});

test("Observação do andamento: salvar uma OS troca as outras caixas sem rascunho (chamado e OS vinculados, 08/12/2026)", async () => {
  observacoes = [{ serie: "SN-CONF", os: "9001", observacao: "Antiga", atualizado_em: "" }];
  espelharObs = [["SN-CONF", "9001"], ["SN-SOR", "9002"]];
  eventos.length = 0;
  try {
    const { section } = await montar({ semBusca: true });
    const caixa = serie => section.querySelector(`tbody tr[data-serial="${serie}"]`).children.at(-1).querySelector("textarea");
    caixa("SN-SOR").value = "Mesmo texto";
    caixa("SN-SOR").dispatchEvent({ type: "input" });
    caixa("SN-SOR").dispatchEvent({ type: "blur" });
    await waitFor(() => caixa("SN-CONF").value === "Mesmo texto");
    assert.ok(eventos.includes("simpress:os"), "o F5 fica sabendo para reler");

    // Rascunho em outra caixa nunca é sobrescrito pela releitura.
    caixa("SN-CONF").value = "Rascunho";
    caixa("SN-CONF").dispatchEvent({ type: "input" });
    caixa("SN-SOR").value = "Outro texto";
    caixa("SN-SOR").dispatchEvent({ type: "input" });
    caixa("SN-SOR").dispatchEvent({ type: "blur" });
    await waitFor(() => putsObs.length === 2);
    for (let i = 0; i < 10; i += 1) await settle();
    assert.equal(caixa("SN-CONF").value, "Rascunho");
    // O rascunho segue para o servidor no tempo dele (e não vaza para o próximo teste).
    await new Promise(resolve => setTimeout(resolve, 850));
    await waitFor(() => putsObs.length === 3);
    assert.equal(putsObs[2].observacao, "Rascunho");
  } finally { observacoes = null; espelharObs = []; putsObs.length = 0; }
});

test("Observação do andamento fica só leitura quando a leitura falha, sem derrubar a tabela", async () => {
  const { section, status } = await montar({ semBusca: true });
  assert.equal(status.textContent, "2 OS · 2 séries");
  const caixa = section.querySelector('tbody tr[data-serial="SN-SOR"]').children.at(-1).querySelector("textarea");
  assert.equal(caixa.readOnly, true);
  assert.equal(section.querySelector(".sebrae-obs__feedback"), null);
});

test("soOs mostra só a OS pedida, fora dos filtros da F6, e pede o usuário só dessa série", async () => {
  corposUsuarios.length = 0;
  const { section, status } = await montar({ semBusca: true, soOs: { serie: "sn conf", os: "9001" } });
  assert.deepEqual(visiveis(section), ["SN-CONF"]);
  assert.equal(section.querySelectorAll("tbody tr[data-serial]").length, 1);
  assert.equal(status.textContent, "1 OS · 1 série");
  assert.equal(section.querySelector("[data-os-mais]"), null, "sem Carregar mais");
  assert.equal(status.id || "", "", "não toma o id da contagem da F6");
  assert.deepEqual(corposUsuarios, [{ series: ["SN-CONF"] }]);

  panels.filtrarTabelaOs({ busca: "9002", relacao: "" });
  assert.deepEqual(visiveis(section), ["SN-CONF"], "filtrarTabelaOs ignora a janela");
  assert.equal(panels.seriesFiltradasOs().includes("SN-CONF"), false, "seriesFiltradasOs ignora a janela");
  panels.filtrarTabelaOs({ busca: "" });
});

test("soOs sem a OS no relatório avisa que a série não foi encontrada", async () => {
  const host = novoHost();
  const section = panels.montarTabelaOs(host, { semBusca: true, soOs: { serie: "SN-CONF", os: "9002" } });
  const status = section.querySelector(".ticket-summary-status");
  await waitFor(() => status.textContent === "Série não encontrada na importação atual.");
  assert.equal(section.querySelectorAll("tbody tr[data-serial]").length, 0);
});

test("soOs do lembrete sem série e sem a OS no relatório avisa que a OS não foi encontrada", async () => {
  const host = novoHost();
  const section = panels.montarTabelaOs(host, { semBusca: true, soOs: { serie: "", os: "9999999", lembrete: true } });
  const status = section.querySelector(".ticket-summary-status");
  await waitFor(() => status.textContent === "OS não encontrada na importação atual.");
  assert.equal(section.querySelectorAll("tbody tr[data-serial]").length, 0);
});

test("soOs fora do lembrete (F5) sem série mantém o aviso de série não encontrada", async () => {
  const host = novoHost();
  const section = panels.montarTabelaOs(host, { semBusca: true, soOs: { serie: "", os: "9999999" } });
  const status = section.querySelector(".ticket-summary-status");
  await waitFor(() => status.textContent === "Série não encontrada na importação atual.");
});

test("somenteLeitura: OS em texto, observação só leitura e nada é gravado", async () => {
  observacoes = [{ serie: "SN-SOR", os: "9002", observacao: "Peça pedida" }];
  const putsAntes = requests.filter(([method]) => method === "PUT").length;
  try {
    const { section } = await montar({ semBusca: true, soOs: { serie: "", os: "9002" }, somenteLeitura: true });
    const linha = section.querySelector('tbody tr[data-serial="SN-SOR"]');
    assert.ok(linha, "sem série, liga pela OS única");
    assert.equal(linha.querySelector("button.ticket-summary-order-link"), null);
    assert.equal(linha.querySelector("span.ticket-summary-order-link").textContent, "9002");
    assert.equal(section.querySelectorAll("button").length, 0, "nenhum botão de edição");
    const caixa = linha.children.at(-1).querySelector("textarea");
    assert.equal(caixa.readOnly, true);
    assert.equal(caixa.value, "Peça pedida");
    assert.equal(section.querySelector(".sebrae-obs__feedback"), null);
    caixa.value = "Outro texto";
    caixa.dispatchEvent({ type: "input" });
    caixa.dispatchEvent({ type: "blur" });
    await new Promise(resolve => setTimeout(resolve, 850));
    assert.equal(putsObs.length, 0, "a janela não salva observação");
    assert.equal(requests.filter(([method]) => method === "PUT").length, putsAntes);
  } finally { observacoes = null; putsObs.length = 0; }
});

// ----- marca de OS finalizada -----
const novaMarca = (extra = {}) => ({
  serie: "SN-CONF", os: "9001", chamado: "UTIC-2026-1", origem: "site", motivo: "", finalizado_em: "2026-11-08T10:30:00-03:00",
  ativa: true, conferido_em: "", historico: [{ acao: "marcada", origem: "auto", em: "2026-11-08T10:30:00-03:00" }], ...extra,
});
const blocosMarca = (section, serie) => section.querySelectorAll(`tbody tr[data-serial="${serie}"] .ck-os-marca`);
const botoesMarca = bloco => bloco.querySelectorAll("button").map(botao => botao.textContent);
const restaurarMarcas = () => {
  marcas = []; falhaMarca = null; confirmar = true;
  putsMarcas.length = 0; confirmacoes.length = 0; eventos.length = 0;
};

test("Marca de OS finalizada: selo, botões e histórico por chamado; a chave normaliza série e OS", async () => {
  marcas = [
    novaMarca({ serie: "sn conf", os: " 9001 " }),
    novaMarca({ chamado: "UTIC-2026-7", origem: "outro_tecnico", motivo: "nao_encontrado_softexpert", historico: [] }),
    novaMarca({ serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-2", origem: "outro_tecnico", motivo: "saiu_do_dashboard",
      conferido_em: "2026-11-08T11:00:00-03:00", historico: [{ acao: "marcada", origem: "auto", em: "2026-11-08T10:30:00-03:00" },
        { acao: "conferida", origem: "manual", em: "2026-11-08T11:00:00-03:00" }] }),
  ];
  try {
    const { section } = await montar({ semBusca: true });
    const [site, outro] = blocosMarca(section, "SN-CONF");
    assert.equal(blocosMarca(section, "SN-CONF").length, 2, "uma marca por chamado na mesma OS");
    assert.equal(site.querySelector(".ck-badge").textContent, "Chamado finalizado");
    assert.equal(site.querySelector(".ck-badge").dataset.status, "ok");
    assert.equal(site.querySelector(".ck-os-marca__chamado").textContent, "UTIC-2026-1");
    assert.deepEqual(botoesMarca(site), ["Desfazer"]);
    assert.equal(site.querySelector(".ck-os-marca__dica"), null);
    assert.equal(site.querySelector("summary").textContent, "Histórico da marca");
    assert.deepEqual(site.querySelectorAll("li").map(item => item.textContent), ["08/11/2026 às 10:30 · Marcada (automática)"]);

    assert.equal(outro.querySelector(".ck-badge").textContent, "Finalizado por outro técnico");
    assert.equal(outro.querySelector(".ck-badge").dataset.status, "alerta");
    assert.equal(outro.querySelector(".ck-os-marca__dica").textContent, "Conferir no SoftExpert");
    assert.equal(outro.querySelector(".ck-os-marca__motivo").textContent, "Não encontrado no SoftExpert na última leitura.");
    assert.deepEqual(botoesMarca(outro), ["Conferido", "Desfazer"]);
    assert.equal(outro.querySelector("details"), null, "sem histórico não há bloco de histórico");

    const [conferida] = blocosMarca(section, "SN-SOR");
    assert.equal(conferida.querySelector(".ck-badge").textContent, "Finalizado por outro técnico");
    assert.equal(conferida.querySelector(".ck-os-marca__dica"), null, "conferida: sem dica");
    assert.equal(conferida.querySelector(".ck-os-marca__motivo").textContent, "Saiu da lista de abertos do Dashboard sem finalização pelo site.");
    assert.deepEqual(botoesMarca(conferida), ["Desfazer"]);
    assert.deepEqual(conferida.querySelectorAll("li").map(item => item.textContent),
      ["08/11/2026 às 10:30 · Marcada (automática)", "08/11/2026 às 11:00 · Conferida (manual)"]);
  } finally { restaurarMarcas(); }
});

test("Marca desfeita: sem selo, com Refazer e histórico; texto do servidor entra como texto", async () => {
  marcas = [novaMarca({ chamado: "<img src=x onerror=1>", ativa: false, historico: [
    { acao: "marcada", origem: "auto", em: "2026-11-08T10:30:00-03:00" }, { acao: "desfeita", origem: "manual", em: "2026-11-08T12:00:00-03:00" }] })];
  try {
    const { section } = await montar({ semBusca: true });
    const [bloco] = blocosMarca(section, "SN-CONF");
    assert.equal(bloco.querySelector(".ck-badge"), null, "desfeita não mostra selo");
    assert.deepEqual(botoesMarca(bloco), ["Refazer"]);
    assert.equal(bloco.querySelectorAll("li").length, 2);
    assert.equal(bloco.querySelector(".ck-os-marca__chamado").textContent, "<img src=x onerror=1>");
    assert.equal(section.querySelectorAll("img").length, 0);
  } finally { restaurarMarcas(); }
});

test("Marca fora da busca, dos filtros, da contagem e da lista exportada da F6", async () => {
  marcas = [novaMarca(), novaMarca({ serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-2", origem: "outro_tecnico", motivo: "saiu_do_dashboard" })];
  try {
    const { section, status } = await montar({ semBusca: true });
    // Marca ativa tira a OS de Abertas: a sub-aba padrão fica vazia e as duas OS estão em Finalizadas.
    assert.equal(status.textContent, "0 OS · 0 séries");
    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.equal(status.textContent, "2 OS · 2 séries");
    for (const termo of ["finalizado", "UTIC-2026-1", "outro técnico", "SoftExpert", "Histórico"]) {
      panels.filtrarTabelaOs({ busca: termo, relacao: "" });
      assert.deepEqual(visiveis(section), [], `a busca "${termo}" não casa com a marca`);
    }
    panels.filtrarTabelaOs({ busca: "", relacao: "" });
    assert.deepEqual(visiveis(section), ["SN-CONF", "SN-SOR"]);
    assert.deepEqual(panels.seriesFiltradasOs().sort(), ["SN-CONF", "SN-SOR"]);
    assert.equal(status.textContent, "2 OS · 2 séries");
  } finally { restaurarMarcas(); panels.filtrarTabelaOs({ situacao: "abertas" }); }
});

test("Desfazer pede confirmação, envia a marca ao PUT, recria a tabela e avisa o sino", async () => {
  marcas = [novaMarca()];
  try {
    const { section } = await montar({ semBusca: true });
    const pedidosAntes = requests.filter(([method]) => method === "PUT").length;

    confirmar = false;
    blocosMarca(section, "SN-CONF")[0].querySelector("button").dispatchEvent({ type: "click" });
    await waitFor(() => confirmacoes.length === 1);
    assert.equal(confirmacoes[0].titulo, "Desfazer a marca de finalização?");
    assert.match(confirmacoes[0].mensagem, /não é reaberto no SoftExpert/);
    await settle();
    assert.equal(putsMarcas.length, 0, "cancelar a confirmação não grava");
    assert.equal(blocosMarca(section, "SN-CONF")[0].querySelector("button").disabled, undefined);

    confirmar = true;
    marcas = [novaMarca({ ativa: false, historico: [{ acao: "marcada", origem: "auto", em: "2026-11-08T10:30:00-03:00" },
      { acao: "desfeita", origem: "manual", em: "2026-11-08T12:00:00-03:00" }] })];
    blocosMarca(section, "SN-CONF")[0].querySelector("button").dispatchEvent({ type: "click" });
    await waitFor(() => eventos.includes("simpress:atualizar-notificacoes"));
    assert.deepEqual(putsMarcas, [{ serie: "SN-CONF", os: "9001", chamado: "UTIC-2026-1", acao: "desfazer" }]);
    assert.equal(requests.filter(([method]) => method === "PUT").length, pedidosAntes + 1, "só o PUT da marca; nada em outro endpoint");
    const [depois] = blocosMarca(section, "SN-CONF");
    assert.equal(depois.querySelector(".ck-badge"), null, "a tabela mostra o estado devolvido pelo servidor");
    assert.deepEqual(botoesMarca(depois), ["Refazer"]);
    assert.equal(doc.activeElement.textContent, "Refazer", "o foco volta ao botão da mesma marca");
  } finally { restaurarMarcas(); }
});

test("Refazer confirma; Conferido grava sem confirmação", async () => {
  marcas = [novaMarca({ ativa: false }), novaMarca({ serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-2", origem: "outro_tecnico", motivo: "saiu_do_dashboard" })];
  try {
    const { section } = await montar({ semBusca: true });
    blocosMarca(section, "SN-CONF")[0].querySelector("button").dispatchEvent({ type: "click" });
    await waitFor(() => putsMarcas.length === 1);
    assert.equal(confirmacoes[0].titulo, "Refazer a marca de finalização?");
    assert.equal(putsMarcas[0].acao, "refazer");

    confirmacoes.length = 0;
    const conferido = blocosMarca(section, "SN-SOR")[0].querySelectorAll("button").find(botao => botao.textContent === "Conferido");
    conferido.dispatchEvent({ type: "click" });
    await waitFor(() => putsMarcas.length === 2);
    assert.deepEqual(putsMarcas[1], { serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-2", acao: "conferir" });
    assert.equal(confirmacoes.length, 0, "Conferido não pede confirmação");
    // O aviso ao sino sai depois do refresh; espera para não vazar para o próximo teste.
    await waitFor(() => eventos.length === 2);
  } finally { restaurarMarcas(); }
});

test("Erro 422 ou 503 no PUT da marca vira toast, o status fica curto e a tabela segue de pé", async () => {
  marcas = [novaMarca()];
  try {
    const { section, status } = await montar({ semBusca: true });
    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    for (const falha of [{ status: 422, detail: "Marca inexistente ou ação inválida." }, { status: 503, detail: "Arquivo de marcas indisponível." }]) {
      falhaMarca = falha;
      toasts.length = 0;
      const botao = blocosMarca(section, "SN-CONF")[0].querySelector("button");
      botao.dispatchEvent({ type: "click" });
      await waitFor(() => toasts.length === 1);
      assert.deepEqual(toasts[0], [falha.detail, "error"]);
      assert.equal(status.textContent, "Não foi possível atualizar a marca.");
      assert.equal(botao.disabled, false, "o botão volta a valer");
      assert.equal(botao.getAttribute("aria-busy"), null);
      assert.deepEqual(visiveis(section), ["SN-CONF"], "a tabela não é recriada nem quebra, e a OS segue em Finalizadas");
      assert.equal(blocosMarca(section, "SN-CONF")[0].querySelector("button"), botao, "o mesmo botão segue na tela");
      assert.equal(eventos.length, 0, "falha não avisa o sino");
    }
    assert.equal(putsMarcas.length, 2);
  } finally { restaurarMarcas(); panels.filtrarTabelaOs({ situacao: "abertas" }); }
});

test("Falha ao ler as marcas não derruba a tabela e um toast avisa uma vez", async () => {
  marcas = null;
  toasts.length = 0;
  try {
    const { section, status } = await montar({ semBusca: true });
    assert.equal(status.textContent, "2 OS · 2 séries");
    assert.deepEqual(toasts, [["Marcas de OS finalizada indisponíveis.", "warning"]]);
    assert.equal(section.querySelectorAll(".ck-os-marca").length, 0);
    assert.deepEqual(visiveis(section), ["SN-CONF", "SN-SOR"]);
  } finally { restaurarMarcas(); }
});

test("Janela somente leitura: só o selo das marcas ativas do chamado pedido, sem botões nem histórico", async () => {
  marcas = [
    novaMarca({ serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-2", origem: "outro_tecnico", motivo: "saiu_do_dashboard" }),
    novaMarca({ serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-3" }),
    novaMarca({ serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-4", ativa: false }),
  ];
  try {
    const { section } = await montar({ semBusca: true, soOs: { serie: "", os: "9002", chamado: " utic-2026-2 " }, somenteLeitura: true });
    const blocos = blocosMarca(section, "SN-SOR");
    assert.equal(blocos.length, 1, "só a marca ativa do chamado pedido");
    assert.equal(blocos[0].querySelector(".ck-badge").textContent, "Finalizado por outro técnico");
    assert.equal(section.querySelectorAll("button").length, 0, "nenhum botão");
    assert.equal(section.querySelectorAll("details").length, 0, "sem histórico");

    const outra = await montar({ semBusca: true, soOs: { serie: "", os: "9002" }, somenteLeitura: true });
    assert.equal(blocosMarca(outra.section, "SN-SOR").length, 2, "sem chamado pedido, todas as ativas");
  } finally { restaurarMarcas(); }
});

test("Selos Técnico e Aberta há N dias: só no Oracle, só com os campos do servidor, sempre por textContent", async () => {
  const original = report.chamados;
  const oracle = (os, extra) => [{ solicitacao: `R${os}`, ordem_servico: os, descricao: "Texto livre.", ...extra }];
  report.chamados = [
    { serie: "SN-TEC", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: oracle("9101", { envio_tecnico: true, dias_aberta: 6 }) },
    { serie: "SN-HOJE", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: oracle("9102", { envio_tecnico: false, dias_aberta: 0 }) },
    { serie: "SN-UM", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: oracle("9103", { dias_aberta: 1 }) },
    { serie: "SN-NULO", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: oracle("9104", { envio_tecnico: false, dias_aberta: null }) },
    { serie: "SN-MIL", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: oracle("9105", { dias_aberta: 1200 }) },
    { serie: "SN-XSS", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: oracle("9106", { envio_tecnico: "true", dias_aberta: "<img src=x onerror=alert(1)>" }) },
    { serie: "SN-SIMP", relacao: "somente_simpress", simpress: { ordens_servico: ["9107"] }, oracle: [] },
    {
      serie: "SN-DUAS", relacao: "somente_oracle", simpress: { ordens_servico: [] },
      oracle: [
        { solicitacao: "R1", ordem_servico: "9108", descricao: "a", envio_tecnico: false, dias_aberta: 2 },
        { solicitacao: "R2", ordem_servico: "9108", descricao: "b", envio_tecnico: true, dias_aberta: 9 },
      ],
    },
  ];
  try {
    const { section } = await montar({ semBusca: true });
    const selos = (serie, classe) => section.querySelectorAll(`tbody tr[data-serial="${serie}"] .${classe}`).map(selo => selo.textContent);

    assert.deepEqual(selos("SN-TEC", "ck-os__selo--tecnico"), ["Técnico"]);
    assert.deepEqual(selos("SN-TEC", "ck-os__selo--dias"), ["Aberta há 6 dias"]);

    assert.deepEqual(selos("SN-HOJE", "ck-os__selo--dias"), ["Aberta hoje"]);
    assert.deepEqual(selos("SN-HOJE", "ck-os__selo--tecnico"), [], "sem envio_tecnico verdadeiro, sem selo");
    assert.deepEqual(selos("SN-UM", "ck-os__selo--dias"), ["Aberta há 1 dia"]);
    assert.deepEqual(selos("SN-MIL", "ck-os__selo--dias"), [`Aberta há ${(1200).toLocaleString("pt-BR")} dias`]);

    assert.deepEqual(selos("SN-NULO", "ck-os__selo"), [], "dias_aberta nulo: nenhum selo");
    assert.deepEqual(selos("SN-SIMP", "ck-os__selo"), [], "OS só da Simpress não ganha selos");

    assert.deepEqual(selos("SN-DUAS", "ck-os__selo--dias"), ["Aberta há 9 dias"], "várias solicitações: vale o maior número de dias");
    assert.deepEqual(selos("SN-DUAS", "ck-os__selo--tecnico"), ["Técnico"], "basta uma solicitação pedir técnico");

    assert.deepEqual(selos("SN-XSS", "ck-os__selo"), [], "só boolean true e número finito viram selo");
    assert.equal(section.querySelectorAll("img").length, 0);

    panels.filtrarTabelaOs({ busca: "Técnico", relacao: "todos" });
    assert.deepEqual(visiveis(section), ["SN-DUAS", "SN-TEC"], "buscar \"técnico\" mostra só as OS com o selo");
    panels.filtrarTabelaOs({ busca: "tecnico" });
    assert.deepEqual(visiveis(section), ["SN-DUAS", "SN-TEC"], "sem acento também casa");
  } finally { panels.filtrarTabelaOs({ busca: "", relacao: "" }); report.chamados = original; }
});

// Nomes fictícios (LGPD): nenhuma pessoa real nos testes.
test("busca por nome na descrição (primeiro nome ou completo) e termos de equipamento com limite de palavra", async () => {
  const original = report.chamados;
  const modelo = report.chamados[0].simpress.modelos;
  const oracle = (serie, os, descricao) => ({ serie, relacao: "somente_oracle", simpress: { ordens_servico: [] },
    oracle: [{ solicitacao: `R${os}`, ordem_servico: os, descricao }] });
  report.chamados = [
    oracle("SN-N1", "9201", "Usuário João Fictício Teste sem acesso ao teclado."),
    oracle("SN-N2", "9202", "Atender João Outro na recepção; trocar mouse."),
    oracle("SN-N3", "9203", "Mariana Exemplo pediu monitores novos."),
    oracle("SN-N4", "9204", "Mac da diretoria não liga."),
    oracle("SN-N5", "9205", "Entregar MacBook Air para Ana Exemplo."),
    oracle("SN-N6", "9206", "Macaco hidráulico e iMac antigo no depósito."),
    oracle("SN-N7", "9207", "ZBook com tela piscando."),
    { serie: "SN-N8", relacao: "somente_simpress", simpress: { ordens_servico: ["9208"], modelos: ["HP ZBook Firefly"] }, oracle: [] },
  ];
  try {
    const { section } = await montar({ semBusca: true });
    const busca = (termo, esperado, msg) => {
      panels.filtrarTabelaOs({ busca: termo, relacao: "todos" });
      assert.deepEqual(visiveis(section), esperado, msg || `"${termo}"`);
    };
    busca("joão", ["SN-N1", "SN-N2"], "primeiro nome acha as duas OS");
    busca("JOAO", ["SN-N1", "SN-N2"], "maiúscula e sem acento");
    busca("João Fictício Teste", ["SN-N1"], "nome completo exclui o homônimo");
    busca("joao outro", ["SN-N2"]);
    busca("joao inexistente", [], "nome completo com sobrenome que não existe");
    busca("ana", ["SN-N5"], "início de palavra: \"ana\" não acha \"Mariana\"");
    busca("mariana", ["SN-N3"]);

    busca("teclado", ["SN-N1"]);
    busca("mouse", ["SN-N2"]);
    busca("monitor", ["SN-N3"], "plural \"monitores\" casa");
    busca("zbook", ["SN-N7", "SN-N8"], "descrição e modelo");
    busca("mac", ["SN-N4", "SN-N5"], "mac casa Mac e MacBook, não macaco nem iMac");
    busca("MacBook", ["SN-N4", "SN-N5"], "macbook é sinônimo de mac");

    busca("9204", ["SN-N4"], "número da OS segue como antes");
    busca("n8", ["SN-N8"], "trecho de série segue como antes");
  } finally { panels.filtrarTabelaOs({ busca: "", relacao: "" }); report.chamados = original; report.chamados[0].simpress.modelos = modelo; }
});

test("Selo Entregue: só com etapa atual Pedido entregue e data DD/MM/AAAA, por textContent", async () => {
  const original = report.chamados;
  const simp = (serie, os, etapa) => ({ serie, relacao: "somente_simpress", simpress: { ordens_servico: [os], etapa_atual: etapa }, oracle: [] });
  report.chamados = [
    simp("BRJ551265R", "7303022", { chave: "entregue", rotulo: "Pedido entregue", data: "27/10/2026" }),
    simp("SN-SEMDATA", "7303023", { chave: "entregue", rotulo: "Pedido entregue", data: "" }),
    simp("SN-PARCIAL", "7303024", { chave: "entregue", rotulo: "Pedido entregue", data: "10/2026" }),
    simp("SN-CAMINHO", "7303025", { chave: "a_caminho", rotulo: "A caminho", data: "26/10/2026" }),
    simp("SN-XSS", "7303026", { chave: "entregue", rotulo: "Pedido entregue", data: "<img src=x onerror=alert(1)>" }),
    simp("SN-NULO", "7303027", null),
  ];
  try {
    const { section } = await montar({ semBusca: true });
    const selos = serie => section.querySelectorAll(`tbody tr[data-serial="${serie}"] .ck-os__selo--entregue`).map(selo => selo.textContent);
    assert.deepEqual(selos("BRJ551265R"), ["Entregue · 27/10/2026"]);
    ["SN-SEMDATA", "SN-PARCIAL", "SN-CAMINHO", "SN-XSS", "SN-NULO"].forEach(serie => assert.deepEqual(selos(serie), [], serie));
    assert.equal(section.querySelectorAll("img").length, 0);
  } finally { report.chamados = original; }
});

test("Peça entregue: Aberta há N dias sai do selo cinza e vira sufixo do selo Entregue", async () => {
  const original = report.chamados;
  const entregue = { chave: "entregue", rotulo: "Pedido entregue", data: "15/10/2026" };
  const conf = (serie, os, dias, etapa) => ({
    serie, relacao: "conferida", simpress: { ordens_servico: [os], etapa_atual: etapa },
    oracle: [{ solicitacao: `R${os}`, ordem_servico: os, descricao: "Texto livre.", dias_aberta: dias }],
  });
  report.chamados = [
    conf("SN-ENT54", "7231981", 54, entregue),
    conf("SN-ENT1", "7231982", 1, entregue),
    conf("SN-ENTNULO", "7231983", null, entregue),
    conf("SN-ABERTA", "7231984", 54, { chave: "a_caminho", rotulo: "A caminho", data: "14/10/2026" }),
  ];
  try {
    const { section } = await montar({ semBusca: true });
    const selos = (serie, classe) => section.querySelectorAll(`tbody tr[data-serial="${serie}"] .${classe}`).map(selo => selo.textContent);
    assert.deepEqual(selos("SN-ENT54", "ck-os__selo--dias"), []);
    assert.deepEqual(selos("SN-ENT54", "ck-os__selo--entregue"), ["Entregue · 15/10/2026 · 54 dias"]);
    assert.deepEqual(selos("SN-ENT1", "ck-os__selo--entregue"), ["Entregue · 15/10/2026 · 1 dia"]);
    assert.deepEqual(selos("SN-ENTNULO", "ck-os__selo--entregue"), ["Entregue · 15/10/2026"]);
    assert.deepEqual(selos("SN-ABERTA", "ck-os__selo--dias"), ["Aberta há 54 dias"], "sem entrega, o selo cinza continua");
    assert.deepEqual(selos("SN-ABERTA", "ck-os__selo--entregue"), []);
  } finally { report.chamados = original; }
});

// ----- sub-abas Abertas e Finalizadas da F6 -----
const chamadosOracle = series => series.map((serie, i) => ({
  serie, relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: [{ solicitacao: `R${i}`, ordem_servico: String(1000 + i), descricao: "" }],
}));
const reiniciarFiltros = () => panels.filtrarTabelaOs({ situacao: "abertas", busca: "", relacao: "", triagem: "", atencao: false });
const linhaOs = (section, serie) => section.querySelector(`tbody tr[data-serial="${serie}"]`);
const vinculoFinalizacao = (extra = {}) => ({
  fonte: "oracle", serie: "SN-CONF", os: "9001", ano: 2026, numero: "1", origem: "finalizacao", finalizado_em: "2026-11-08T10:30:00-03:00", ...extra,
});

test("Sub-abas: marca ativa leva a OS para Finalizadas; situacao escolhe a sub-aba e busca, relação, triagem e atenção valem nas duas", async () => {
  marcas = [novaMarca(), novaMarca({ serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-2", ativa: false })];
  const grupos = { "SN-CONF": "em_dia", "SN-SOR": "atrasados" };
  try {
    const { section, status } = await montar({ semBusca: true, grupoSerie: ticket => grupos[ticket.serie] });
    assert.equal(linhaOs(section, "SN-CONF").dataset.finalizada, "true", "marca ativa");
    assert.equal(linhaOs(section, "SN-SOR").dataset.finalizada, "false", "marca desfeita não finaliza a OS");
    assert.deepEqual(visiveis(section), ["SN-SOR"], "Abertas é a sub-aba padrão");
    assert.equal(status.textContent, "1 OS · 1 série");

    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.deepEqual(visiveis(section), ["SN-CONF"]);
    assert.equal(status.textContent, "1 OS · 1 série");
    panels.filtrarTabelaOs({ situacao: "qualquer" });
    assert.deepEqual(visiveis(section), ["SN-SOR"], "valor desconhecido cai em Abertas");

    // O total do status é o da sub-aba; os filtros da barra valem nas duas.
    for (const [situacao, serie, outra] of [["abertas", "SN-SOR", "SN-CONF"], ["finalizadas", "SN-CONF", "SN-SOR"]]) {
      const atrasada = serie === "SN-SOR";
      reiniciarFiltros();
      panels.filtrarTabelaOs({ situacao, busca: serie.toLowerCase() });
      assert.deepEqual(visiveis(section), [serie], `${situacao}: busca`);
      panels.filtrarTabelaOs({ busca: outra });
      assert.deepEqual(visiveis(section), [], `${situacao}: a série da outra sub-aba não aparece`);
      assert.equal(status.textContent, "0 de 1 OS · 0 séries");
      panels.filtrarTabelaOs({ busca: "", relacao: "conferida" });
      assert.deepEqual(visiveis(section), atrasada ? [] : [serie], `${situacao}: relação`);
      panels.filtrarTabelaOs({ relacao: "", triagem: "atrasados" });
      assert.deepEqual(visiveis(section), atrasada ? [serie] : [], `${situacao}: triagem`);
      panels.filtrarTabelaOs({ triagem: "", atencao: true });
      assert.deepEqual(visiveis(section), atrasada ? [serie] : [], `${situacao}: atenção`);
    }
  } finally { restaurarMarcas(); reiniciarFiltros(); }
});

test("Sub-abas: OS com selo Entregue vai para Finalizadas sem marca nem vínculo UTIC, e sai da contagem de Abertas", async () => {
  const original = report.chamados;
  const simp = (serie, os, etapa) => ({ serie, relacao: "somente_simpress", simpress: { ordens_servico: [os], etapa_atual: etapa }, oracle: [] });
  report.chamados = [
    simp("BRJ5512G5R", "7303022", { chave: "entregue", rotulo: "Pedido entregue", data: "27/10/2026" }),
    simp("SN-SEMDATA", "7303023", { chave: "entregue", rotulo: "Pedido entregue", data: "" }),
    simp("SN-CAMINHO", "7303025", { chave: "a_caminho", rotulo: "A caminho", data: "26/10/2026" }),
  ];
  marcas = [];
  const abas = [];
  const contagens = [];
  try {
    const { section } = await montar({ semBusca: true, aoContarAbas: n => abas.push(n), aoContarSituacao: d => contagens.push(d) });
    assert.equal(linhaOs(section, "BRJ5512G5R").dataset.finalizada, "true", "entregue sem marca finaliza");
    assert.equal(linhaOs(section, "SN-SEMDATA").dataset.finalizada, "false", "sem data, sem selo, segue aberta");
    assert.deepEqual(visiveis(section), ["SN-CAMINHO", "SN-SEMDATA"]);
    assert.deepEqual(abas.at(-1), { abertas: 2, pendentes: 0, finalizadas: 1 });
    assert.equal(contagens.at(-1).os, 2, "KPIs contam só as abertas");
    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.deepEqual(visiveis(section), ["BRJ5512G5R"]);
    assert.equal(linhaOs(section, "BRJ5512G5R").querySelector(".os-selo--auto"), null, "sem marca, nada de Vinculado automaticamente");
  } finally { restaurarMarcas(); reiniciarFiltros(); report.chamados = original; }
});

test("Sub-abas: Pendente para Finalizar = entregue e aberta no Oracle (mesmo com marca); fechada ou ausente do Oracle vai para Finalizadas", async () => {
  const original = report.chamados;
  const entregue = { chave: "entregue", rotulo: "Pedido entregue", data: "27/10/2026" };
  const chamado = (serie, os, { etapa = null, oracle } = {}) => ({
    serie, relacao: oracle ? "conferida" : "somente_simpress", simpress: { ordens_servico: [os], etapa_atual: etapa },
    oracle: oracle === undefined ? [] : [{ solicitacao: `R-${serie}`, ordem_servico: os, descricao: "", aberta_no_oracle: oracle }],
  });
  report.chamados = [
    chamado("SN-ENT-ABERTA", "8001", { etapa: entregue, oracle: true }),
    chamado("SN-ENT-FECHADA", "8002", { etapa: entregue, oracle: false }),
    chamado("SN-ENT-AUSENTE", "8003", { etapa: entregue }),
    chamado("SN-MARCA-ENT", "8004", { etapa: entregue, oracle: true }),
    chamado("SN-MARCA-SO", "8005", { oracle: true }),
    chamado("SN-NADA", "8006", { oracle: true }),
  ];
  marcas = [novaMarca({ serie: "SN-MARCA-ENT", os: "8004" }), novaMarca({ serie: "SN-MARCA-SO", os: "8005" })];
  const abas = [];
  const contagens = [];
  try {
    const { section } = await montar({ semBusca: true, aoContarAbas: n => abas.push(n), aoContarSituacao: d => contagens.push(d) });
    const situacao = serie => linhaOs(section, serie).dataset.situacao;
    assert.equal(situacao("SN-ENT-ABERTA"), "pendentes");
    assert.equal(situacao("SN-ENT-FECHADA"), "finalizadas");
    assert.equal(situacao("SN-ENT-AUSENTE"), "finalizadas");
    assert.equal(situacao("SN-MARCA-ENT"), "pendentes", "marca ativa não tira a OS de Pendente enquanto aberta no Oracle");
    assert.equal(situacao("SN-MARCA-SO"), "finalizadas", "marca ativa sem entregue");
    assert.equal(situacao("SN-NADA"), "abertas");
    assert.deepEqual(abas.at(-1), { abertas: 1, pendentes: 2, finalizadas: 3 });
    assert.equal(contagens.at(-1).os, 1, "KPIs contam só as abertas");
    panels.filtrarTabelaOs({ situacao: "pendentes" });
    assert.deepEqual(visiveis(section), ["SN-ENT-ABERTA", "SN-MARCA-ENT"]);
    assert.equal(linhaOs(section, "SN-ENT-ABERTA").querySelector(".ck-os__selo--pendente").textContent, "Pendente para Finalizar");
    assert.ok(linhaOs(section, "SN-ENT-ABERTA").querySelector(".ck-os__selo--entregue"), "o selo Entregue continua");
    assert.equal(linhaOs(section, "SN-NADA").querySelector(".ck-os__selo--pendente"), null);
    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.deepEqual(visiveis(section), ["SN-ENT-AUSENTE", "SN-ENT-FECHADA", "SN-MARCA-SO"]);
  } finally { restaurarMarcas(); reiniciarFiltros(); report.chamados = original; }
});

test("Sub-abas: série divergente entregue dá o selo Entregue à OS do Oracle criada até a entrega: aberta vai para Pendente, fechada para Finalizadas; a OS da Simpress segue em Finalizadas", async () => {
  const original = report.chamados;
  const entregue = { chave: "entregue", rotulo: "Pedido entregue", data: "27/10/2026" };
  const divergente = (serie, osSimpress, osOracle, aberta, etapa = entregue, criacao = "20/10/2026 09:00", relacao = "divergente") => ({
    serie, relacao, simpress: { ordens_servico: [osSimpress], etapa_atual: etapa },
    oracle: [{ solicitacao: `R-${serie}`, ordem_servico: osOracle, descricao: "", aberta_no_oracle: aberta, ...(criacao === null ? {} : { data_criacao: criacao }) }],
  });
  report.chamados = [
    divergente("SN-DIV-ABERTA", "8201", "8202", true),
    divergente("SN-DIV-FECHADA", "8211", "8212", false),
    divergente("SN-DIV-SEM", "8221", "8222", true, null),
    divergente("SN-DIV-MESMO-DIA", "8231", "8232", true, entregue, "27/10/2026 18:00"),
    divergente("SN-DIV-DEPOIS", "8241", "8242", true, entregue, "10/11/2026 09:00"),
    divergente("SN-DIV-SEM-DATA", "8251", "8252", true, entregue, null),
    divergente("SN-CONFERIDA", "8261", "8262", true, entregue, "20/10/2026 09:00", "conferida"),
    divergente("SN-ETAPA-VAZIA", "8271", "8272", true, { chave: "entregue", rotulo: "Pedido entregue", data: "" }),
    divergente("SN-DIV-MARCA", "8281", "8282", true),
    divergente("SN-DIV-ISO", "8291", "8292", true, entregue, "2026-10-10T09:00:00"),
    divergente("SN-DIV-DIA1", "8301", "8302", true, entregue, "1/10/2026 09:00"),
  ];
  marcas = [novaMarca({ serie: "SN-DIV-MARCA", os: "8282" })];
  try {
    const { section } = await montar({ semBusca: true });
    const linha = os => section.querySelector(`tbody tr[data-os="${os}"]`);
    assert.equal(linha("8201").dataset.situacao, "finalizadas");
    assert.equal(linha("8202").dataset.situacao, "pendentes");
    assert.match(linha("8202").querySelector(".ck-os__selo--entregue").textContent, /Entregue · 27\/10\/2026/);
    assert.equal(linha("8211").dataset.situacao, "finalizadas");
    assert.equal(linha("8212").dataset.situacao, "finalizadas");
    assert.equal(linha("8222").dataset.situacao, "abertas", "sem pedido entregue, nada muda");
    assert.equal(linha("8232").dataset.situacao, "pendentes", "criada no dia da entrega ainda herda");
    assert.equal(linha("8242").dataset.situacao, "abertas", "criada depois da entrega não herda");
    assert.equal(linha("8252").dataset.situacao, "abertas", "sem data_criacao não herda");
    assert.equal(linha("8262").dataset.situacao, "abertas", "relação conferida com OS Oracle de outro número não herda");
    assert.equal(linha("8272").dataset.situacao, "abertas", "etapa entregue sem data não herda");
    assert.equal(linha("8282").dataset.situacao, "pendentes", "aberta no Oracle com marca ativa continua Pendente");
    assert.equal(linha("8292").dataset.situacao, "abertas", "data ISO não herda");
    assert.equal(linha("8302").dataset.situacao, "abertas", "dia sem zero à esquerda não herda");
  } finally { restaurarMarcas(); reiniciarFiltros(); report.chamados = original; }
});

test("Sub-abas: duas solicitações Oracle na mesma OS entregue: uma aberta basta para Pendente; ambas fechadas vão para Finalizadas", async () => {
  const original = report.chamados;
  const entregue = { chave: "entregue", rotulo: "Pedido entregue", data: "27/10/2026" };
  const duas = (serie, os, abertas) => ({
    serie, relacao: "conferida", simpress: { ordens_servico: [os], etapa_atual: entregue },
    oracle: abertas.map((aberta, i) => ({ solicitacao: `R-${serie}-${i}`, ordem_servico: os, descricao: "", aberta_no_oracle: aberta })),
  });
  report.chamados = [
    duas("SN-DUAS-MISTA", "8101", [true, false]),
    duas("SN-DUAS-MISTA-INV", "8102", [false, true]),
    duas("SN-DUAS-FECHADAS", "8103", [false, false]),
  ];
  marcas = [];
  const abas = [];
  try {
    const { section } = await montar({ semBusca: true, aoContarAbas: n => abas.push(n) });
    const situacao = serie => linhaOs(section, serie).dataset.situacao;
    assert.equal(situacao("SN-DUAS-MISTA"), "pendentes", "uma aberta e uma fechada: pendente");
    assert.equal(situacao("SN-DUAS-MISTA-INV"), "pendentes", "a ordem das solicitações não importa");
    assert.equal(situacao("SN-DUAS-FECHADAS"), "finalizadas", "ambas fechadas: finalizada");
    assert.deepEqual(abas.at(-1), { abertas: 0, pendentes: 2, finalizadas: 1 });
    panels.filtrarTabelaOs({ situacao: "pendentes" });
    assert.deepEqual(visiveis(section), ["SN-DUAS-MISTA", "SN-DUAS-MISTA-INV"]);
    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.deepEqual(visiveis(section), ["SN-DUAS-FECHADAS"]);
  } finally { restaurarMarcas(); reiniciarFiltros(); report.chamados = original; }
});

test("Sub-abas: Desfazer e Refazer a marca de uma OS pendente mantêm a linha em Pendente para Finalizar e as contagens das abas", async () => {
  const original = report.chamados;
  const entregue = { chave: "entregue", rotulo: "Pedido entregue", data: "27/10/2026" };
  report.chamados = [
    { serie: "SN-CONF", relacao: "conferida", simpress: { ordens_servico: ["9001"], etapa_atual: entregue },
      oracle: [{ solicitacao: "R1", ordem_servico: "9001", descricao: "", aberta_no_oracle: true }] },
    { serie: "SN-SOR", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: [{ solicitacao: "R2", ordem_servico: "9002", descricao: "" }] },
  ];
  const historicoDesfeita = [{ acao: "marcada", origem: "auto", em: "2026-11-08T10:30:00-03:00" }, { acao: "desfeita", origem: "manual", em: "2026-11-08T12:00:00-03:00" }];
  marcas = [novaMarca()];
  const abas = [];
  const contagens = [];
  try {
    const { section } = await montar({ semBusca: true, aoContarAbas: n => abas.push(n), aoContarSituacao: d => contagens.push(d) });
    const esperado = { abertas: 1, pendentes: 1, finalizadas: 0 };
    panels.filtrarTabelaOs({ situacao: "pendentes" });
    assert.equal(linhaOs(section, "SN-CONF").dataset.situacao, "pendentes", "marca ativa não tira a OS de Pendente");
    assert.deepEqual(visiveis(section), ["SN-CONF"]);
    assert.deepEqual(abas.at(-1), esperado);
    assert.deepEqual(botoesMarca(blocosMarca(section, "SN-CONF")[0]), ["Desfazer"]);

    // Desfazer: o servidor devolve a marca desfeita; a OS segue em Pendente (a entrega e o Oracle aberto mandam, não a marca).
    marcas = [novaMarca({ ativa: false, historico: historicoDesfeita })];
    blocosMarca(section, "SN-CONF")[0].querySelector("button").dispatchEvent({ type: "click" });
    await waitFor(() => eventos.includes("simpress:atualizar-notificacoes"));
    assert.deepEqual(putsMarcas.map(corpo => corpo.acao), ["desfazer"]);
    assert.equal(linhaOs(section, "SN-CONF").dataset.situacao, "pendentes", "depois de Desfazer");
    assert.deepEqual(visiveis(section), ["SN-CONF"]);
    assert.deepEqual(botoesMarca(blocosMarca(section, "SN-CONF")[0]), ["Refazer"]);
    assert.deepEqual(abas.at(-1), esperado, "Desfazer não move a OS de aba");
    assert.equal(contagens.at(-1).os, 1, "KPIs inalterados");

    // Refazer: confirma, grava e a OS continua em Pendente.
    eventos.length = 0;
    marcas = [novaMarca({ historico: [...historicoDesfeita, { acao: "refeita", origem: "manual", em: "2026-11-08T13:00:00-03:00" }] })];
    blocosMarca(section, "SN-CONF")[0].querySelector("button").dispatchEvent({ type: "click" });
    await waitFor(() => eventos.includes("simpress:atualizar-notificacoes"));
    assert.deepEqual(putsMarcas.map(corpo => corpo.acao), ["desfazer", "refazer"]);
    assert.equal(confirmacoes.at(-1).titulo, "Refazer a marca de finalização?");
    assert.equal(linhaOs(section, "SN-CONF").dataset.situacao, "pendentes", "depois de Refazer");
    assert.deepEqual(visiveis(section), ["SN-CONF"]);
    assert.deepEqual(botoesMarca(blocosMarca(section, "SN-CONF")[0]), ["Desfazer"]);
    assert.deepEqual(abas.at(-1), esperado, "Refazer não move a OS de aba");
    assert.equal(contagens.at(-1).os, 1);
  } finally { restaurarMarcas(); reiniciarFiltros(); report.chamados = original; }
});

test("revelarLinhaOs numa OS pendente leva à sub-aba Pendente para Finalizar e avisa o host com 'pendentes'", async () => {
  const original = report.chamados;
  const entregue = { chave: "entregue", rotulo: "Pedido entregue", data: "27/10/2026" };
  report.chamados = [
    { serie: "SN-PEND", relacao: "conferida", simpress: { ordens_servico: ["8201"], etapa_atual: entregue },
      oracle: [{ solicitacao: "R-P", ordem_servico: "8201", descricao: "", aberta_no_oracle: true }] },
    { serie: "SN-FIN", relacao: "conferida", simpress: { ordens_servico: ["8202"], etapa_atual: entregue },
      oracle: [{ solicitacao: "R-F", ordem_servico: "8202", descricao: "", aberta_no_oracle: false }] },
    { serie: "SN-ABE", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: [{ solicitacao: "R-A", ordem_servico: "8203", descricao: "" }] },
  ];
  marcas = [];
  const trocas = [];
  try {
    const { section } = await montar({ semBusca: true, aoMudarSituacao: situacao => trocas.push(situacao) });
    const pendente = linhaOs(section, "SN-PEND");
    assert.equal(pendente.dataset.situacao, "pendentes");
    assert.equal(pendente.hidden, true, "a sub-aba ativa é Abertas");
    assert.equal(panels.revelarLinhaOs(pendente), true);
    assert.equal(pendente.hidden, false);
    assert.deepEqual(trocas, ["pendentes"], "o host é avisado para marcar a aba Pendente para Finalizar");
    assert.deepEqual(visiveis(section), ["SN-PEND"], "a lista agora é só de Pendentes");

    assert.equal(panels.revelarLinhaOs(linhaOs(section, "SN-FIN")), true);
    assert.equal(panels.revelarLinhaOs(pendente), true, "de volta a Pendente a partir de Finalizadas");
    assert.deepEqual(trocas, ["pendentes", "finalizadas", "pendentes"]);
  } finally { restaurarMarcas(); reiniciarFiltros(); report.chamados = original; }
});

test("Sub-abas: os números das abas seguem os filtros e ignoram a página; Carregar mais vale só na sub-aba ativa e volta ao trocar", async () => {
  const original = report.chamados;
  report.chamados = chamadosOracle(Array.from({ length: 60 }, (_, i) => `SN-P${String(i).padStart(2, "0")}`));
  // Índices pares finalizados (30 em cada sub-aba).
  marcas = report.chamados.filter((_, i) => i % 2 === 0).map(item => novaMarca({ serie: item.serie, os: item.oracle[0].ordem_servico }));
  const abas = [];
  try {
    const { section, status } = await montar({ semBusca: true, aoContarAbas: numeros => abas.push(numeros) });
    assert.deepEqual(abas, [{ abertas: 30, pendentes: 0, finalizadas: 30 }], "os números são do total, não da página");
    const mais = section.querySelector("[data-os-mais]");
    assert.equal(visiveis(section).length, 25);
    assert.equal(mais.querySelector(".sebrae-mais__n").textContent, "Mostrando 25 de 30");
    assert.equal(status.textContent, "30 OS · 30 séries");

    mais.querySelector("button").click();
    assert.equal(visiveis(section).length, 30, "Carregar mais mostra o resto da sub-aba");
    assert.equal(mais.hidden, true);
    assert.equal(abas.length, 1, "Carregar mais não muda os números das abas");

    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.equal(visiveis(section).length, 25, "outra sub-aba volta à primeira página");
    assert.equal(mais.hidden, false);
    assert.equal(mais.querySelector(".sebrae-mais__n").textContent, "Mostrando 25 de 30");
    assert.ok(visiveis(section).every(serie => Number(serie.slice(-2)) % 2 === 0), "só as finalizadas");
    assert.equal(abas.length, 1, "trocar de sub-aba não muda os números");

    panels.filtrarTabelaOs({ busca: "SN-P0" });
    assert.deepEqual(abas.at(-1), { abertas: 5, pendentes: 0, finalizadas: 5 }, "as abas contam as linhas que passam nos filtros, nas duas sub-abas");
    assert.equal(visiveis(section).length, 5);
    panels.filtrarTabelaOs({ relacao: "conferida" });
    assert.deepEqual(abas.at(-1), { abertas: 0, pendentes: 0, finalizadas: 0 });
    panels.filtrarTabelaOs({ busca: "", relacao: "" });
    assert.deepEqual(abas.at(-1), { abertas: 30, pendentes: 0, finalizadas: 30 });
  } finally { report.chamados = original; restaurarMarcas(); reiniciarFiltros(); }
});

test("Sub-abas: aoContarSituacao recebe só as OS abertas e as séries delas, e não muda ao trocar de sub-aba nem ao filtrar", async () => {
  marcas = [novaMarca()];
  const contagens = [];
  try {
    const { section } = await montar({ semBusca: true, aoContarSituacao: dados => contagens.push(dados) });
    assert.equal(contagens.length, 1);
    assert.equal(contagens[0].os, 1, "só as OS de Abertas");
    assert.deepEqual(contagens[0].chamados.map(ticket => ticket.serie), ["SN-SOR"], "só as séries com OS aberta");

    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    panels.filtrarTabelaOs({ busca: "nada-casa", relacao: "conferida" });
    reiniciarFiltros();
    assert.equal(contagens.length, 1, "trocar de sub-aba e filtrar não recontam");

    // Marca desfeita: a OS volta a Abertas e a tabela recarregada avisa o host.
    marcas = [novaMarca({ ativa: false })];
    await panels.atualizarTabelaOs(true);
    await waitFor(() => contagens.length === 2 && section.dataset.estado === "pronto");
    assert.equal(contagens[1].os, 2);
    assert.deepEqual(contagens[1].chamados.map(ticket => ticket.serie).sort(), ["SN-CONF", "SN-SOR"]);

    // Leitura das marcas falhou: nenhuma OS é finalizada, então todas contam em Abertas.
    marcas = null;
    await panels.atualizarTabelaOs(true);
    await waitFor(() => contagens.length === 3 && section.dataset.estado === "pronto");
    assert.equal(contagens[2].os, 2);
    assert.deepEqual(visiveis(section), ["SN-CONF", "SN-SOR"]);
  } finally { restaurarMarcas(); reiniciarFiltros(); }
});

test("Sub-abas: seriesFiltradasOs (o Exportar Excel) devolve só a sub-aba visível; sub-aba vazia devolve lista vazia", async () => {
  const original = report.chamados;
  report.chamados = [...original, { serie: "SN-DUAS", relacao: "somente_oracle", simpress: { ordens_servico: [] }, oracle: [
    { solicitacao: "R3", ordem_servico: "9301", descricao: "" }, { solicitacao: "R4", ordem_servico: "9302", descricao: "" }] }];
  marcas = [novaMarca(), novaMarca({ serie: "SN-DUAS", os: "9301", chamado: "UTIC-2026-3" })];
  try {
    [...doc.body.children].forEach(node => node.remove());
    const { section } = await montar({ semBusca: true });
    assert.deepEqual(panels.seriesFiltradasOs().sort(), ["SN-DUAS", "SN-SOR"], "Abertas");
    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.deepEqual(panels.seriesFiltradasOs().sort(), ["SN-CONF", "SN-DUAS"], "Finalizadas; a exportação é por série, então SN-DUAS (OS nas duas) sai nas duas");
    panels.filtrarTabelaOs({ busca: "9301" });
    assert.deepEqual(panels.seriesFiltradasOs(), ["SN-DUAS"]);
    panels.filtrarTabelaOs({ busca: "9302" });
    assert.deepEqual(panels.seriesFiltradasOs(), [], "a OS 9302 está em Abertas");
    panels.filtrarTabelaOs({ busca: "", relacao: "somente_oracle" });
    assert.deepEqual(panels.seriesFiltradasOs(), ["SN-DUAS"], "relação combina com a sub-aba");

    reiniciarFiltros();
    marcas = [];
    await panels.atualizarTabelaOs(true);
    await waitFor(() => section.dataset.estado === "pronto");
    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.deepEqual(panels.seriesFiltradasOs(), [], "sub-aba vazia exporta zero séries, não o caminho antigo (null)");
  } finally { report.chamados = original; restaurarMarcas(); reiniciarFiltros(); }
});

test("statusEm leva o status N OS · N séries para o elemento do host; a janela Chamado × OS mantém o dela", async () => {
  const host = novoHost();
  const slot = doc.createElement("div");
  doc.body.append(slot);
  const section = panels.montarTabelaOs(host, { semBusca: true, statusEm: slot });
  const status = slot.querySelector(".ticket-summary-status");
  assert.ok(status, "o status foi para o elemento do host");
  assert.equal(section.querySelector(".ticket-summary-status"), null, "e saiu do cabeçalho do cartão");
  assert.equal(status.getAttribute("role"), "status");
  await waitFor(() => /OS ·/.test(status.textContent));
  assert.equal(status.textContent, "2 OS · 2 séries");

  const slotJanela = doc.createElement("div");
  doc.body.append(slotJanela);
  const janela = panels.montarTabelaOs(novoHost(), { semBusca: true, soOs: { serie: "SN-CONF", os: "9001" }, somenteLeitura: true, statusEm: slotJanela });
  assert.ok(janela.querySelector(".ticket-summary-status"), "janela com soOs ignora statusEm");
  assert.equal(slotJanela.children.length, 0);
});

test("Células do Chamado: Abertas ignora o vínculo da finalização; Finalizadas mostra link, selo Vinculado automaticamente e a data", async () => {
  // SN-CONF: marca ativa e vínculo da finalização. SN-SOR: só o vínculo da finalização (marca desfeita), então a OS está em Abertas.
  vinculos = [vinculoFinalizacao(), vinculoFinalizacao({ serie: "SN-SOR", os: "9002", numero: "3290" })];
  marcas = [novaMarca(), novaMarca({ serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-3290", ativa: false })];
  try {
    const { section } = await montar({ semBusca: true });
    const aberta = linhaOs(section, "SN-SOR");
    assert.equal(aberta.dataset.finalizada, "false");
    assert.equal(aberta.querySelector(".os-chamado"), null, "o vínculo da finalização não vira link em Abertas");
    assert.equal(aberta.querySelector(".ticket-os-link-input").value, "", "e nunca preenche o campo manual");
    assert.equal(aberta.querySelector(".ticket-os-link-remove"), null, "sem vínculo manual, sem Remover vínculo");
    assert.equal(aberta.querySelector(".ticket-os-link-editor").dataset.origem, undefined);

    const finalizada = linhaOs(section, "SN-CONF");
    assert.equal(finalizada.dataset.finalizada, "true");
    const bloco = finalizada.querySelector(".os-chamado");
    assert.equal(bloco.dataset.origem, "finalizacao");
    const link = bloco.querySelector("button.os-chamado__link");
    assert.equal(link.textContent, "UTIC-2026-1");
    assert.equal(link.getAttribute("data-on-click"), "abrirJanelaChamadoOs");
    assert.deepEqual(JSON.parse(link.getAttribute("data-args")), [{ chamado: "UTIC-2026-1", serie: "SN-CONF", os: "9001" }, "$this"]);
    const selo = bloco.querySelector(".os-selo--auto");
    assert.equal(selo.textContent, "Vinculado automaticamente");
    assert.ok(selo.querySelector("svg"), "o selo tem o ícone de corrente");
    assert.equal(selo.querySelector("svg").getAttribute("aria-hidden"), "true");
    assert.equal(bloco.querySelector(".os-selo--dashboard"), null);
    assert.equal(finalizada.querySelector(".ticket-os-link-editor"), null, "o link automático substitui o editor");

    const [marca] = blocosMarca(section, "SN-CONF");
    assert.equal(marca.querySelector(".ck-badge").textContent, "Chamado finalizado", "o selo da marca continua");
    assert.equal(marca.querySelector(".os-finalizado-em").textContent, "Finalizado em 08/11/2026");
    assert.equal(marca.querySelector(".ck-os-marca__chamado"), null, "o chamado já aparece no link");
    assert.deepEqual(botoesMarca(marca), ["Desfazer"]);
    assert.equal(aberta.querySelector(".os-finalizado-em"), null, "só a marca ativa mostra a data");

    // Vínculo manual tem prioridade sobre o da finalização: a OS fica com o editor e o número digitado.
    vinculos = [vinculoFinalizacao(), vinculoFinalizacao({ fonte: "simpress", numero: "77", origem: undefined, finalizado_em: undefined })];
    await panels.atualizarTabelaOs(true);
    await waitFor(() => section.dataset.estado === "pronto" && linhaOs(section, "SN-CONF").querySelector(".ticket-os-link-input")?.value === "77");
    assert.equal(linhaOs(section, "SN-CONF").querySelector(".os-chamado"), null, "o manual vence o automático");
    assert.equal(linhaOs(section, "SN-CONF").querySelector(".os-selo"), null);

    // Vínculo do Dashboard aparece com o selo cinza também numa OS finalizada.
    vinculos = [vinculoFinalizacao({ origem: "dashboard", numero: "3290", finalizado_em: undefined })];
    await panels.atualizarTabelaOs(true);
    await waitFor(() => section.dataset.estado === "pronto" && linhaOs(section, "SN-CONF").querySelector(".os-selo--dashboard"));
    assert.equal(linhaOs(section, "SN-CONF").querySelector(".os-selo--dashboard").textContent, "Do Dashboard");
    assert.equal(linhaOs(section, "SN-CONF").querySelector(".os-selo--auto"), null);
  } finally { vinculos = []; restaurarMarcas(); reiniciarFiltros(); }
});

test("Desfazer em Finalizadas devolve a OS a Abertas com o campo manual vazio, recalcula abas e KPIs e leva o foco para a aba ativa", async () => {
  vinculos = [vinculoFinalizacao()];
  marcas = [novaMarca()];
  const abas = [];
  const contagens = [];
  let focos = 0;
  try {
    const { section } = await montar({ semBusca: true, aoContarAbas: n => abas.push(n), aoContarSituacao: d => contagens.push(d), aoFocarAba: () => { focos += 1; } });
    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.deepEqual(visiveis(section), ["SN-CONF"]);
    assert.deepEqual(abas.at(-1), { abertas: 1, pendentes: 0, finalizadas: 1 });
    assert.equal(contagens.at(-1).os, 1);

    // O servidor devolve a marca desfeita e já sem o vínculo da finalização (ele só deriva de marca ativa).
    marcas = [novaMarca({ ativa: false, historico: [{ acao: "marcada", origem: "auto", em: "2026-11-08T10:30:00-03:00" },
      { acao: "desfeita", origem: "manual", em: "2026-11-08T12:00:00-03:00" }] })];
    vinculos = [];
    blocosMarca(section, "SN-CONF")[0].querySelector("button").dispatchEvent({ type: "click" });
    await waitFor(() => eventos.includes("simpress:atualizar-notificacoes"));
    assert.deepEqual(putsMarcas, [{ serie: "SN-CONF", os: "9001", chamado: "UTIC-2026-1", acao: "desfazer" }]);
    assert.deepEqual(visiveis(section), [], "a OS saiu de Finalizadas");
    assert.equal(focos, 1, "a linha mudou de sub-aba: o foco vai para a aba ativa");
    assert.deepEqual(abas.at(-1), { abertas: 2, pendentes: 0, finalizadas: 0 });
    assert.equal(contagens.at(-1).os, 2, "KPIs e triagem contam a OS de volta");

    panels.filtrarTabelaOs({ situacao: "abertas" });
    assert.deepEqual(visiveis(section), ["SN-CONF", "SN-SOR"]);
    const linha = linhaOs(section, "SN-CONF");
    assert.equal(linha.dataset.finalizada, "false");
    assert.equal(linha.querySelector(".os-chamado"), null);
    assert.equal(linha.querySelector(".ticket-os-link-input").value, "", "o campo manual abre vazio");
    assert.deepEqual(botoesMarca(blocosMarca(section, "SN-CONF")[0]), ["Refazer"], "a marca desfeita fica na linha de Abertas");
  } finally { vinculos = []; restaurarMarcas(); reiniciarFiltros(); }
});

test("Conferido em Finalizadas mantém a OS na sub-aba e devolve o foco ao botão da própria marca", async () => {
  const outroTecnico = extra => novaMarca({ serie: "SN-SOR", os: "9002", chamado: "UTIC-2026-2", origem: "outro_tecnico", motivo: "saiu_do_dashboard", ...extra });
  marcas = [outroTecnico()];
  let focos = 0;
  try {
    const { section } = await montar({ semBusca: true, aoFocarAba: () => { focos += 1; } });
    panels.filtrarTabelaOs({ situacao: "finalizadas" });
    assert.deepEqual(visiveis(section), ["SN-SOR"]);
    const conferido = blocosMarca(section, "SN-SOR")[0].querySelectorAll("button").find(botao => botao.textContent === "Conferido");
    marcas = [outroTecnico({ conferido_em: "2026-11-08T11:00:00-03:00" })];
    conferido.dispatchEvent({ type: "click" });
    await waitFor(() => eventos.includes("simpress:atualizar-notificacoes"));
    assert.equal(putsMarcas[0].acao, "conferir");
    assert.equal(confirmacoes.length, 0, "Conferido não pede confirmação");
    assert.deepEqual(visiveis(section), ["SN-SOR"], "a OS segue em Finalizadas");
    assert.deepEqual(botoesMarca(blocosMarca(section, "SN-SOR")[0]), ["Desfazer"]);
    assert.equal(doc.activeElement.textContent, "Desfazer", "o foco volta ao botão da mesma marca");
    assert.equal(focos, 0, "a linha não mudou de sub-aba");
  } finally { restaurarMarcas(); reiniciarFiltros(); }
});

test("Janela Chamado × OS (soOs) não usa sub-abas: mostra a OS pedida mesmo finalizada, com o editor de sempre e sem avisar o host", async () => {
  vinculos = [vinculoFinalizacao({ origem: "dashboard", numero: "3290", finalizado_em: undefined })];
  marcas = [novaMarca()];
  const avisos = [];
  try {
    const { section, status } = await montar({
      semBusca: true, soOs: { serie: "SN-CONF", os: "9001" }, somenteLeitura: true,
      aoContarAbas: () => avisos.push("abas"), aoContarSituacao: () => avisos.push("situacao"), aoMudarSituacao: () => avisos.push("troca"),
    });
    assert.deepEqual(visiveis(section), ["SN-CONF"], "a OS finalizada aparece, sem filtro de sub-aba");
    assert.equal(linhaOs(section, "SN-CONF").dataset.finalizada, "true");
    assert.equal(status.textContent, "1 OS · 1 série");
    panels.filtrarTabelaOs({ situacao: "abertas" });
    assert.deepEqual(visiveis(section), ["SN-CONF"], "filtrarTabelaOs({ situacao }) ignora a janela");
    const editor = linhaOs(section, "SN-CONF").querySelector(".ticket-os-link-editor");
    assert.equal(editor.dataset.origem, "dashboard", "mantém o editor com data-origem, não o link com selo");
    assert.equal(linhaOs(section, "SN-CONF").querySelector(".os-chamado"), null);
    assert.equal(linhaOs(section, "SN-CONF").querySelector(".os-finalizado-em"), null, "a janela não mostra a data de finalização");
    assert.deepEqual(avisos, [], "a janela não avisa o host de abas, KPIs nem troca de sub-aba");
  } finally { vinculos = []; restaurarMarcas(); reiniciarFiltros(); }
});

test("revelarLinhaOs leva à sub-aba da OS, volta à primeira página e avisa o host; fora dos filtros a linha não abre", async () => {
  const original = report.chamados;
  report.chamados = chamadosOracle(Array.from({ length: 60 }, (_, i) => `SN-P${String(i).padStart(2, "0")}`));
  marcas = report.chamados.filter((_, i) => i % 2 === 0).map(item => novaMarca({ serie: item.serie, os: item.oracle[0].ordem_servico }));
  const trocas = [];
  try {
    const { section } = await montar({ semBusca: true, aoMudarSituacao: situacao => trocas.push(situacao) });
    const finalizada = linhaOs(section, "SN-P58");
    const aberta = linhaOs(section, "SN-P59");
    assert.equal(finalizada.hidden, true, "está em Finalizadas, e a sub-aba ativa é Abertas");
    assert.equal(panels.revelarLinhaOs(finalizada), true);
    assert.equal(finalizada.hidden, false);
    assert.deepEqual(trocas, ["finalizadas"], "o host é avisado para marcar a aba");
    assert.ok(visiveis(section).every(serie => Number(serie.slice(-2)) % 2 === 0), "a lista agora é só de Finalizadas");

    assert.equal(panels.revelarLinhaOs(aberta), true);
    assert.equal(aberta.hidden, false);
    assert.deepEqual(trocas, ["finalizadas", "abertas"]);

    panels.filtrarTabelaOs({ busca: "SN-P5", situacao: "abertas" });
    assert.equal(panels.revelarLinhaOs(finalizada), true, "passa na busca: troca de sub-aba");
    panels.filtrarTabelaOs({ busca: "nada-casa", situacao: "abertas" });
    assert.equal(panels.revelarLinhaOs(finalizada), false, "fora da busca a linha não abre");
    assert.deepEqual(trocas, ["finalizadas", "abertas", "finalizadas"], "e a sub-aba não muda");
  } finally { report.chamados = original; restaurarMarcas(); reiniciarFiltros(); }
});

test("lateral abaixo de 1024 px: um cartão por OS, segue o filtro e só marca a linha (nada abre sozinho)", async () => {
  const { section } = await montar({ semBusca: true, lateral: true, aoExpandirSerie: () => {} });
  const lista = section.querySelector(".ck-os-lateral");
  assert.ok(lista, "a lista de identificação existe com opcoes.lateral");
  assert.equal(lista.getAttribute("aria-label"), "Identificação das OS");
  const cartoes = () => section.querySelectorAll(".ck-os-lateral__item");
  assert.equal(cartoes().length, section.querySelectorAll("tbody tr[data-serial]").length, "um cartão por linha de OS");
  const cartao = os => cartoes().find(item => item.querySelector(".ck-os-lateral__num").textContent === os);
  const linha = os => section.querySelector(`tbody tr[data-os="${os}"]`);

  cartao("9002").click();
  assert.equal(cartao("9002").getAttribute("aria-current"), "true");
  assert.equal(cartao("9001").getAttribute("aria-current"), "false");
  assert.equal(linha("9002").dataset.selecionada, "true", "a linha da tabela fica marcada");
  assert.equal(section.querySelectorAll("tr[data-andamento]").length, 0, "o cartão não abre o Andamento");

  section.querySelectorAll(".ck-os__andamento-btn").find(item => item.dataset.serie === "SN-CONF").click();
  assert.equal(cartao("9001").getAttribute("aria-current"), "true", "abrir o Andamento marca o cartão da série");
  assert.equal(linha("9002").dataset.selecionada, undefined);

  panels.filtrarTabelaOs({ relacao: "conferida" });
  assert.equal(cartao("9002").parentNode.hidden, true, "o cartão some com a linha filtrada");
  assert.equal(cartao("9001").parentNode.hidden, false);
  panels.filtrarTabelaOs({ relacao: "todos" });
  assert.equal(cartao("9002").parentNode.hidden, false);
});

test("sem opcoes.lateral (e na janela Chamado × OS) não há lista de identificação", async () => {
  const { section } = await montar({ semBusca: true });
  assert.equal(section.querySelector(".ck-os-lateral"), null);
  const { section: janela } = await montar({ semBusca: true, lateral: true, soOs: { serie: "SN-CONF", os: "9001" }, somenteLeitura: true });
  assert.equal(janela.querySelector(".ck-os-lateral"), null, "a janela não ganha lista");
});

test("lateral a partir de 1024 px: mostra uma OS por vez com o Andamento aberto, refaz a escolha com filtro e com revelarLinhaOs", async () => {
  const antes = win.matchMedia;
  win.matchMedia = consulta => ({ matches: consulta === "(min-width: 1024px)", addEventListener() {} });
  try {
    const expandidas = [];
    const { section } = await montar({ semBusca: true, lateral: true, aoExpandirSerie: serie => expandidas.push(serie) });
    const mostradas = () => section.querySelectorAll('tbody tr[data-selecionada="true"]').map(row => row.dataset.os);
    const aberta = () => section.querySelectorAll("tr[data-andamento]").map(row => row.dataset.andamento);
    const cartao = os => section.querySelectorAll(".ck-os-lateral__item").find(item => item.querySelector(".ck-os-lateral__num").textContent === os);
    const primeira = section.querySelectorAll("tbody tr[data-serial]").find(row => !row.hidden);

    assert.deepEqual(mostradas(), [primeira.dataset.os], "a primeira OS visível já aparece no detalhe");
    assert.deepEqual(aberta(), [primeira.dataset.serial], "com o Andamento dela aberto");

    cartao("9002").click();
    assert.deepEqual(mostradas(), ["9002"], "só uma OS no detalhe");
    assert.deepEqual(aberta(), ["SN-SOR"], "o Andamento acompanha a OS escolhida (um por vez)");
    assert.equal(cartao("9002").getAttribute("aria-current"), "true");

    panels.filtrarTabelaOs({ relacao: "conferida" });
    assert.deepEqual(mostradas(), ["9001"], "a OS escolhida saiu do filtro: mostra a primeira que sobrou");
    assert.deepEqual(aberta(), ["SN-CONF"]);
    panels.filtrarTabelaOs({ relacao: "todos" });
    assert.deepEqual(mostradas(), ["9001"], "voltar o filtro mantém a OS mostrada");

    assert.equal(panels.revelarLinhaOs(section.querySelector('tbody tr[data-os="9002"]')), true);
    assert.deepEqual(mostradas(), ["9002"], "revelarLinhaOs mostra a OS pedida no detalhe");
    assert.ok(expandidas.includes("SN-SOR"));
  } finally {
    win.matchMedia = antes;
  }
});
