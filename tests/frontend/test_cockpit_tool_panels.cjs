const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { assembledHtml } = require("./support/assembled-html.cjs");
const { createFakeDocument } = require("./support/fake-dom.cjs");
const test = require("node:test");

const root = path.resolve(__dirname, "../..");
const html = assembledHtml();
const css = fs.readFileSync(path.join(root, "static/styles/ck-cockpit.css"), "utf8");
const source = fs.readFileSync(path.join(root, "frontend/src/paineis/ferramentas-cockpit/estado.ts"), "utf8");
// "Importação e versões" do painel Chamados é desenhada pelo React desde o G8: os IDs e o ARIA dela estão no JSX.
const painelChamados = fs.readFileSync(path.join(root, "frontend/src/paineis/cockpit-chamados/painel.tsx"), "utf8");
const { criarFerramentasCockpit } = require("../../frontend/src/paineis/ferramentas-cockpit/estado.ts");
const { criarLojaOs } = require("../../frontend/src/paineis/ferramentas-cockpit/os-loja.ts");
const { criarLojaRelatorio } = require("../../frontend/src/paineis/ferramentas-cockpit/relatorio-loja.ts");
const panels = criarFerramentasCockpit({ app: {}, appState: {} });

test("the four Cockpit tools open dedicated panels from the nine-dot menu", () => {
  const expected = [
    ["btn-acompanhamento-chamados", "chamados", "F6"],
    ["btn-historico-apelidos", "apelidos", "F7"],
    ["btn-relatorio-mensal", "relatorio", "F8"],
  ];
  for (const [id, panel, shortcut] of expected) {
    const button = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))?.[0] || "";
    assert.match(button, new RegExp(`data-on-click="abrirPainelCockpit"`));
    assert.match(button, new RegExp(`data-args='\\["${panel}"\\]'`));
    // OS fica na barra principal (title com o atalho); os demais seguem no menu com <kbd> (Histórico de apelidos F7, Relatório mensal F8).
    if (panel === "chamados") assert.match(button, new RegExp(`title="OS \\(${shortcut}\\)"`));
    else if (shortcut) assert.match(html, new RegExp(`<kbd aria-hidden="true">${shortcut}</kbd>`));
    else assert.doesNotMatch(html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>[\\s\\S]*?</button>`))[0], /<kbd/);
    assert.match(html, new RegExp(`data-cockpit-tool-panel="${panel}"`));
  }
  assert.match(html, /id="cockpit-tool-panels"[^>]*hidden/);
  assert.match(html, /id="cockpit-comparison-event"/);
  // Resumo (F3) é a aba da barra que abre o painel interno "comparacao"; o item de menu Comparação F7 saiu.
  assert.doesNotMatch(html, /btn-cockpit-comparacao/);
  const abaResumo = html.match(/<button[^>]*id="btn-resumo-aba"[^>]*>[\s\S]*?<\/button>/)?.[0] || "";
  assert.match(abaResumo, /role="tab"/);
  assert.match(abaResumo, /data-cockpit-tool="comparacao" data-on-click="abrirPainelCockpit" data-args='\["comparacao"\]'/);
  assert.match(abaResumo, /aria-label="Resumo" title="Resumo \(F3\)" aria-keyshortcuts="F3"/);
  // 26/11/2026: toda aba e todo item do menu com <kbd> anunciam o mesmo atalho em aria-keyshortcuts e no title.
  for (const [id, rotulo] of [["tab-home", "Home"], ["tab-retirada-entrega", "Transporte"], ["btn-resumo-aba", "Resumo"], ["tab-automacao", "Automação"],
    ["btn-sebrae-chamados-aba", "Chamados"], ["btn-acompanhamento-chamados", "OS"], ["btn-sebrae-chamados-menu", "Chamados"], ["btn-chamados-menu", "OS"],
    ["btn-historico-apelidos", "Histórico de apelidos"], ["btn-relatorio-mensal", "Relatório mensal"], ["btn-cobertura", "Cobertura"]]) {
    const botao = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>[\\s\\S]*?</button>`))?.[0] || "";
    const tecla = botao.match(/<kbd[^>]*>(F\d+)<\/kbd>/)?.[1];
    assert.ok(tecla, `${id} mostra o atalho em <kbd>`);
    assert.match(botao, new RegExp(`aria-keyshortcuts="${tecla}"`), `${id}: aria-keyshortcuts igual ao <kbd>`);
    assert.match(botao, new RegExp(`title="${rotulo} \\(${tecla}\\)"`), `${id}: title com o atalho`);
  }
  assert.match(abaResumo, /<span>Resumo<\/span><kbd class="ck-aba__kbd" aria-hidden="true">F3<\/kbd><\/button>$/);
  assert.match(html, /<h2 id="cockpit-comparison-heading" class="sr-only">Resumo<\/h2>/);
  // O resultado completo mora no Resumo (painel "comparacao"); lista/detalhe/KPIs/filtros/exportação antigos e o modal saíram.
  const comparacao = html.match(/<section[^>]*data-cockpit-tool-panel="comparacao"[\s\S]*?\n        <\/section>/)?.[0] || "";
  // O cartão "Ativos por regional" (resumo-regionais*) é desenhado pelo React dentro de #resumo-ativos-secao:
  // os IDs dele são conferidos no navegador (tests/e2e/react-piloto.spec.cjs).
  assert.doesNotMatch(comparacao.match(/<div id="comparacao-planilhas-conteudo"[^>]*>/)?.[0] || "aria-live", /aria-live/, "a tabela inteira do Resumo não é região viva (26/11/2026)");
  for (const id of ["comparacao-planilhas-conteudo", "comparacao-planilhas-fontes", "resumo-ativos-secao"]) {
    assert.equal(comparacao.split(`id="${id}"`).length - 1, 1, `${id} dentro do painel Resumo`);
  }
  // O botão "Exportar" do resultado saiu da barra (18/11/2026); sobra só o Exportar Excel.
  assert.doesNotMatch(html, /btn-exportar-resultado-comparacao|exportarResultadoComparacaoPlanilhas/);
  assert.doesNotMatch(html, /id="cockpit-comparison-(kpis|filters|list|detail|export)"/);
  assert.doesNotMatch(html, /id="modal-comparacao-/);
assert.match(html, /id="cockpit-alias-filters"/);
assert.match(html, /id="cockpit-monthly-periods"/);
});

test("keeps closed tool panels hidden and starts a new comparison through the existing import flow", () => {
  assert.match(css, /#cockpit-tool-panels\[hidden\][\s\S]*?display:\s*none/);
  const action = source.match(/function openNewComparison\(\) \{([\s\S]*?)\n  \}/)?.[1] || "";
  assert.doesNotMatch(action, /closePanel/);
  assert.match(action, /app\.abrirModalAtualizarPlanilhas\(\)/);
});

test("ticket search filters only existing records and leaves unknown relations visible", () => {
  const rows = [
    { serie: "SN-001", relacao: "conferida", oracle: [{ ordem_servico: "OS-10" }] },
    { serie: "SN-002", relacao: "somente_oracle", oracle: [{ ordem_servico: "OS-20" }] },
  ];
  assert.deepEqual(panels.filterTicketRecords(rows, "os-20", "todos"), [rows[1]]);
  assert.deepEqual(panels.filterTicketRecords(rows, "", "somente_oracle"), [rows[1]]);
  assert.deepEqual(panels.filterTicketRecords([{ serie: "SN-003", relacao: "legado" }], "", "todos").length, 1);
});

test("comparison metrics are built from existing result categories and unsupported counts stay unavailable", () => {
  const event = { comparacao: {
    total_detalhes: 8,
    total_endpoint: 7,
    equipamentos_sincronizados: 5,
    ausentes_no_endpoint: [{ serie: "SN-001", computador: "HOST-1" }],
    ausentes_em_detalhes: [],
    divergencias_local: [{ serie: "SN-002", computador: "HOST-2" }],
  } };
  assert.deepEqual(panels.comparisonMetrics(event), {
    simpress: 8, endpoint: 7, iguais: 5, divergenciaLocal: 1, divergenciaUsuario: null,
    soSimpress: 1, soEndpoint: 0,
  });
  assert.equal(panels.comparisonRows, undefined, "a lista antiga de linhas saiu; o resultado completo vem de renderizarResultadoComparacao");
});

test("alias metrics count monthly events and distinct equipment without inventing classifications", () => {
  const events = [
    { tipo: "apelido", serial: "SN-1", horario: "2026-10-20T09:00:00-03:00" },
    { tipo: "usuario", serial: "SN-1", horario: "2026-10-23T09:00:00-03:00" },
    { tipo: "endereco", serial: "SN-2", horario: "2026-09-20T09:00:00-03:00" },
  ];
  assert.deepEqual(panels.aliasMetrics(events, new Date("2026-10-25T12:00:00-03:00")), {
    changesThisMonth: 2, equipmentAffected: 1,
  });
});

test("alias day label says Hoje, Ontem or the weekday in local time, and flags invalid dates", () => {
  const now = new Date(2026, 10, 11, 15, 0);
  assert.equal(panels.aliasDayLabel(new Date(2026, 10, 11, 9, 30).toISOString(), now), "Hoje · quarta, 11/11");
  assert.equal(panels.aliasDayLabel(new Date(2026, 10, 10, 23, 59).toISOString(), now), "Ontem · terça, 10/11");
  assert.equal(panels.aliasDayLabel(new Date(2026, 10, 9, 8, 0).toISOString(), now), "Segunda, 09/11");
  assert.equal(panels.aliasDayLabel("nao-e-data", now), "Data indisponível");
});

test("monthly preview uses the report values, the period and drops metrics the report does not provide", () => {
  const report = {
    mes: { label: "outubro de 2026", parcial: false, data_corte: "2026-10-31" },
    inventario: { total: 12, unidades: 3, arquivo_origem: "EquipamentosDetalhes_atual.xlsx", por_unidade: [["Curitiba", "Sede", 8], ["Londrina", "Centro", 4]] },
    comparacao: { horario: "2026-10-15T09:00:00", atualizacoes_no_mes: 1, contagens: { "Sem correspondência — no endpoint": 2, "Sem correspondência — na Simpress": 1, "Localidade divergente": 0 } },
    os: { oracle: { abertas: 2, concluidas: 1, pendentes: 3 }, simpress: { abertas: 1, concluidas: 0, pendentes: 1 }, dados_insuficientes: [{ fonte: "Simpress" }] },
  };
  const text = panels.monthlyPreviewText(report);
  assert.match(text, /^Relatório mensal Simpress · outubro de 2026 · Mês encerrado/);
  assert.match(text, /OS Oracle abertas no mês: 2/);
  assert.match(text, /OS Oracle pendentes no fim do período: 3/);
  assert.match(text, /Fora das contagens: 1 registro com dados insuficientes/);
  assert.match(text, /Comparação usada: 15\/10\/2026 às 09:00 · 1 atualização de inventário no mês/);
  assert.match(text, /Base atual \(não muda com o mês\): 12 equipamentos em 3 unidades/);
  assert.match(text, /Unidades com mais equipamentos \(base atual\):[\s\S]*Curitiba · Sede: 8/);
  assert.doesNotMatch(text, /indisponível|Tempo médio|Transportes|Alterações de apelido/);
  assert.doesNotMatch(text, /Chamados \(F5\)/, "sem a resposta do Sebrae a linha de chamados não aparece");

  const withSebrae = panels.monthlyPreviewText({ ...report, mes: { label: "novembro de 2026", parcial: true, data_corte: "2026-11-07" } }, {
    importado: { abertos: [{ numero: "UTIC-2026-1" }, { numero: "linha:9" }] }, novos: { formulario: [{ numero: "UTIC-2026-5" }] },
  });
  assert.match(withSebrae, /novembro de 2026 · Parcial até 07\/11\/2026/);
  assert.match(withSebrae, /Chamados \(F5\), situação atual: 1 novo · 2 antigos em aberto/);
});

test("monthly preview adds the server month count for Chamados (F5) and omits it on error or without Dashboard", () => {
  const sebrae = { abertos: 1234, finalizados: 2, sem_data: 3, linhas: [] };
  const line = /Chamados \(F5\), com data em outubro de 2026: Abertos no mês 1\.234 · Finalizados no mês 2 · Sem data de abertura ou de encerramento: 3 \(fora da contagem\)/;
  const base = { mes: { label: "outubro de 2026" } };
  // Sem a resposta do F5 (falhou), a linha do mês aparece sozinha, depois de uma linha em branco.
  assert.match(panels.monthlyPreviewText({ ...base, sebrae }), new RegExp(`\\n\\n${line.source}`));
  assert.doesNotMatch(panels.monthlyPreviewText({ ...base, sebrae }), /situação atual/);
  const both = panels.monthlyPreviewText({ ...base, sebrae }, { novos: { formulario: [{ numero: "UTIC-2026-5" }] } });
  assert.match(both, new RegExp(`Chamados \\(F5\\), situação atual: 1 novo · 0 antigos em aberto\\n${line.source}`));
  for (const value of [null, undefined, { erro: "Dashboard ilegível." }]) {
    assert.doesNotMatch(panels.monthlyPreviewText({ ...base, sebrae: value }), /com data em/);
  }
});

test("Sebrae lists follow the F5 rule: a ticket the site finalized leaves Novos and Antigos", () => {
  const data = {
    importado: {
      abertos: [{ numero: "UTIC-2026-1", titulo: "A" }, { numero: "UTIC-2026-2", titulo: "B" }],
      finalizados: [{ numero: "UTIC-2026-1", encerrado_em: "20/10/2026 15:00" }],
    },
    novos: { formulario: [{ numero: "UTIC-2026-3", linha: { G: "C", K: "SN-3" } }] },
  };
  const lists = panels.sebraeOpenLists(data);
  assert.deepEqual(lists.antigos.map(item => item.numero), ["UTIC-2026-2"]);
  assert.deepEqual(lists.novos.map(item => item.numero), ["UTIC-2026-3"]);
  assert.match(panels.monthlyPreviewText({ mes: { label: "outubro de 2026" } }, data), /Chamados \(F5\), situação atual: 1 novo · 1 antigo em aberto/);
});

test("a month row links to the F5 only with the F5 key and fills the series of new tickets", () => {
  const data = {
    importado: {
      abertos: [
        { numero: "UTIC-2026-1" },
        { numero: "linha:40", chamado: " 27206 " },
        { numero: "linha:41", chamado: "Sem chamado" },
        { numero: "linha:42", chamado: "Sem chamado" },
        { numero: "linha:43", chamado: "Chamado por e-mail" },
        { numero: "linha:44", chamado: "" },
      ],
      finalizados: [{ numero: "UTIC-2026-9" }],
    },
    novos: { formulario: [{ numero: "UTIC-2026-5", linha: { K: "SN-5" } }] },
  };
  const match = row => panels.sebraeMonthMatch(row, data);
  assert.deepEqual(match({ chave: "UTIC-2026-1", chamado: "UTIC-2026-1", serie: "SN-1" }), { chaveF5: "UTIC-2026-1", serie: "SN-1" });
  assert.deepEqual(match({ chave: "UTIC-2026-9", chamado: "UTIC-2026-9", serie: "" }), { chaveF5: "UTIC-2026-9", serie: "" });
  // Chamado novo da busca: série vazia no F8 vem de novos.formulario[].linha.K.
  assert.deepEqual(match({ chave: "UTIC-2026-5", chamado: "UTIC-2026-5", serie: "" }), { chaveF5: "UTIC-2026-5", serie: "SN-5" });
  // Número antigo: casa com o `linha:N` do F5 pelo número na coluna C.
  assert.equal(match({ chave: "27206", chamado: "27206" }).chaveF5, "linha:40");
  // linha:N do F8: nunca pela própria chave; só pelo texto de C, e só com resultado único e não vazio.
  assert.equal(match({ chave: "linha:43", chamado: "Chamado por e-mail" }).chaveF5, "linha:43");
  assert.equal(match({ chave: "linha:41", chamado: "Sem chamado" }).chaveF5, "", "ambíguo não liga");
  assert.equal(match({ chave: "linha:44", chamado: "" }).chaveF5, "", "chamado vazio não liga");
  assert.equal(match({ chave: "UTIC-2026-77", chamado: "UTIC-2026-77" }).chaveF5, "", "fora do F5: sem link");
  assert.equal(match({ chave: "99999", chamado: "99999" }).chaveF5, "");
  assert.deepEqual(panels.sebraeMonthMatch({ chave: "UTIC-2026-1", chamado: "UTIC-2026-1", serie: "" }, null), { chaveF5: "", serie: "" });
});

// Painéis de dados falsos de cada teste; o contexto os lê na hora do uso (context.dataPanels), sem global. Sem falso, vale o real (inerte antes do install).
let paineisDadosFalso;

// DOM falso permissivo: qualquer propriedade desconhecida vira função/objeto inerte; só o que o roteamento lê é real.
function criarAmbientePaineis({ apiFetch = async () => ({}), appExtra = {}, contextExtra = {} } = {}) {
  const elementos = new Map();
  const ouvintes = [];
  const ouvintesElemento = [];
  const novo = id => new Proxy({ id, hidden: true, open: false, dataset: {}, textContent: "", value: "", children: [], attrs: {} }, {
    get(alvo, chave) {
      if (chave in alvo) return alvo[chave];
      if (chave === "isConnected") return true;
      if (chave === "classList") return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (chave === "setAttribute") return (n, v) => { alvo.attrs[n] = v; };
      if (chave === "getAttribute") return n => alvo.attrs[n] ?? null;
      if (chave === "removeAttribute") return n => { delete alvo.attrs[n]; };
      if (chave === "addEventListener") return (tipo, fn) => ouvintesElemento.push([id, tipo, fn]);
      if (chave === "focus") return () => { global.document.activeElement = elementos.get(id); };
      if (chave === "querySelector" || chave === "closest") return () => null;
      if (chave === "querySelectorAll") return () => [];
      return () => {};
    },
    set(alvo, chave, valor) { alvo[chave] = valor; return true; },
  });
  global.document = {
    activeElement: null,
    getElementById: id => { if (!elementos.has(id)) elementos.set(id, novo(id)); return elementos.get(id); },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (tipo, fn) => ouvintes.push([tipo, fn]),
    createElement: () => novo("novo"),
  };
  // recarregarUnidadesCockpit vem da ponte React (units-catalog.js), sempre publicada no app real.
  const app = { apiFetch, showToast() {}, async recarregarUnidadesCockpit() {}, ...appExtra };
  // KPIs, triagem e abas da OS vão para a loja (o React as desenha no app); os testes leem a loja.
  const lojaOs = criarLojaOs();
  const api = criarFerramentasCockpit({ app, appState: {}, apiFetch, lojaOs, get dataPanels() { return paineisDadosFalso; }, ...contextExtra });
  const el = id => document.getElementById(id);
  const esc = () => { let prevenido = false; ouvintes.filter(([t]) => t === "keydown").forEach(([, fn]) => fn({ key: "Escape", defaultPrevented: false, preventDefault() { prevenido = true; } })); return prevenido; };
  // dispara(id, tipo, evento): chama os ouvintes que o painel registrou naquele elemento (cliques e teclas das sub-abas da F6).
  const dispara = (id, tipo, evento = {}) => ouvintesElemento.filter(([alvo, t]) => alvo === id && t === tipo).forEach(([, , fn]) => fn(evento));
  // emite(tipo, detail): chama os ouvintes que o painel registrou no documento (ex.: simpress:resumo-desatualizado).
  const emite = (tipo, detail) => ouvintes.filter(([t]) => t === tipo).forEach(([, fn]) => fn({ detail }));
  return { api, el, esc, dispara, emite, lojaOs };
}

test("Voltar retorna ao painel anterior e, sem anterior, fecha para a tela principal", async () => {
  const { api, el } = criarAmbientePaineis();
  try {
    await api.abrirPainelCockpit("planilhas");
    await api.abrirPainelCockpit("unidades");
    assert.equal(el("cockpit-tools-dropdown").dataset.activeTool, "unidades");
    await api.fecharPainelCockpit();
    assert.equal(el("cockpit-tools-dropdown").dataset.activeTool, "planilhas");
    assert.equal(el("cockpit-tool-panels").hidden, false);
    await api.fecharPainelCockpit();
    assert.equal(el("cockpit-tool-panels").hidden, true);
    assert.equal(el("main-content").hidden, false);
    assert.equal(el("cockpit-tools-dropdown").dataset.activeTool, undefined);
  } finally { delete global.document; }
});

test("Esc fecha o painel aberto e é ignorado com o painel fechado", async () => {
  const { api, el, esc } = criarAmbientePaineis();
  try {
    await api.abrirPainelCockpit("unidades");
    assert.equal(esc(), true);
    assert.equal(el("cockpit-tool-panels").hidden, true);
    assert.equal(el("main-content").hidden, false);
    assert.equal(esc(), false);
  } finally { delete global.document; }
});

test("abrir uma ferramenta desconhecida não mostra o painel", async () => {
  const { api, el } = criarAmbientePaineis();
  try {
    await api.abrirPainelCockpit("inexistente");
    assert.equal(el("cockpit-tool-panels").hidden, true);
  } finally { delete global.document; }
});

test("Chamados (painel sebrae-chamados) tem aba na barra, item de menu, botão no cartão de Automação e painel com os IDs movidos", () => {
  const aba = html.match(/<button[^>]*id="btn-sebrae-chamados-aba"[^>]*>[\s\S]*?<\/button>/)?.[0] || "";
  assert.match(aba, /class="ck-aba ck-aba--painel"/);
  assert.match(aba, /data-args='\["sebrae-chamados"\]'/);
  assert.match(aba, /aria-label="Chamados" title="Chamados \(F5\)" aria-keyshortcuts="F5"/);
  assert.match(aba, /<span>Chamados<\/span>/);
  // Ordem final da barra: Home, Transporte, Resumo (F3, abre o painel "comparacao"), Automação, Chamados (F5), OS (F6).
  assert.ok(html.indexOf('id="tab-retirada-entrega"') < html.indexOf('id="btn-resumo-aba"'));
  assert.ok(html.indexOf('id="btn-resumo-aba"') < html.indexOf('id="tab-automacao"'));
  assert.doesNotMatch(html, /id="tab-resumo"|id="tab-panel-resumo"|id="resumo-cards"|cockpit-summary/, "Resumo antigo removido");
  assert.ok(html.indexOf('id="tab-automacao"') < html.indexOf('id="btn-sebrae-chamados-aba"'));
  assert.ok(html.indexOf('id="btn-sebrae-chamados-aba"') < html.indexOf('id="btn-acompanhamento-chamados"'));
  // Atalho F1-F6 pequeno em cada aba principal, escondido dos leitores de tela (o aria-label já traz o nome).
  for (const [id, atalho] of [["tab-home", "F1"], ["tab-retirada-entrega", "F2"], ["btn-resumo-aba", "F3"], ["tab-automacao", "F4"], ["btn-sebrae-chamados-aba", "F5"], ["btn-acompanhamento-chamados", "F6"]]) {
    const botao = html.match(new RegExp(`<button[^>]*id="${id}"[^>]*>[^]*?</button>`))?.[0] || "";
    assert.match(botao, new RegExp(`</span><kbd class="ck-aba__kbd" aria-hidden="true">${atalho}</kbd></button>$`), id);
  }
  const abaOs = html.match(/<button[^>]*id="btn-acompanhamento-chamados"[^>]*>[\s\S]*?<\/button>/)?.[0] || "";
  assert.match(abaOs, /aria-label="OS" title="OS \(F6\)" aria-keyshortcuts="F6"/);
  assert.match(abaOs, /<span>OS<\/span>/);
  const menuOs = html.match(/<button[^>]*id="btn-chamados-menu"[^>]*>[\s\S]*?<\/button>/)?.[0] || "";
  assert.match(menuOs, /ck-menu__item--so-compacto/);
  assert.match(menuOs, /<span class="ck-menu__rotulo">OS<\/span><kbd aria-hidden="true">F6<\/kbd>/);
  const menu = html.match(/<button[^>]*id="btn-sebrae-chamados-menu"[^>]*>[\s\S]*?<\/button>/)?.[0] || "";
  assert.match(menu, /data-on-click="abrirPainelCockpit"/);
  assert.match(menu, /data-args='\["sebrae-chamados"\]'/);
  assert.match(menu, /ck-menu__item--so-compacto/);
  assert.match(menu, /<span class="ck-menu__rotulo">Chamados<\/span><kbd aria-hidden="true">F5<\/kbd>/);
  assert.ok(html.indexOf('id="ck-menu-g-paineis"') < html.indexOf('id="btn-sebrae-chamados-menu"'));
  assert.doesNotMatch(html, /btn-historico-comparacoes|data-cockpit-tool-panel="historico-planilhas"|cockpit-sheets-history/);
  assert.ok(html.indexOf('id="btn-sebrae-chamados-menu"') < html.indexOf('id="btn-chamados-menu"'));
  // Desde 31/10/2026 o menu não tem o grupo "Planilhas": Atualizar planilhas saiu; Exportar Excel (modelo) mora no Resumo.
  assert.doesNotMatch(html, /ck-menu-g-planilhas|btn-atualizar-planilhas/);
  const menuFerramentas = html.match(/id="cockpit-tools-menu"[\s\S]*?<\/details>/)[0];
  assert.doesNotMatch(menuFerramentas, /btn-exportar-equipamentos/);
  const barraComparacao = html.match(/data-cockpit-tool-panel="comparacao"[\s\S]*?<div class="ck-barra-ferr">([\s\S]*?)<\/div>/)[1];
  const exportar = barraComparacao.match(/<button[^>]*id="btn-exportar-equipamentos"[^>]*>[\s\S]*?<\/button>/)?.[0] || "";
  assert.match(exportar, /class="ck-btn ck-btn--secundario hidden"/);
  assert.match(exportar, /data-on-click="exportarEquipamentosAtualizados"/);
  assert.match(exportar, /<span>Exportar Excel<\/span>/);
  assert.match(exportar, /aria-label="Exportar Excel com apelidos e IdCliente atualizados"/);
  assert.match(exportar, /title="Baixar a planilha com apelidos e IdCliente atualizados"/);
  assert.doesNotMatch(exportar, /UX/);
  const botao = html.match(/<button[^>]*id="btn-sebrae-abrir-chamados"[^>]*>[\s\S]*?<\/button>/)?.[0] || "";
  assert.match(botao, /data-args='\["sebrae-chamados"\]'/);
  assert.match(botao, /<span>Chamados<\/span>/);
  const painel = html.match(/<section[^>]*data-cockpit-tool-panel="sebrae-chamados"[\s\S]*?\n        <\/section>/)?.[0] || "";
  const cartao = html.match(/<section[^>]*id="sebrae-novos-painel"[\s\S]*?\n      <\/section>/)?.[0] || "";
  for (const id of ["sebrae-novos-lista", "sebrae-antigos", "sebrae-antigos-lista", "sebrae-antigos-resumo", "sebrae-finalizados", "sebrae-finalizados-lista", "sebrae-finalizados-resumo", "sebrae-sugestoes-a", "sebrae-sugestoes-b", "sebrae-sugestoes-s", "btn-sebrae-atualizar", "sebrae-atualizar-status", "btn-sebrae-ler-antigos", "sebrae-antigos-leitura-status", "sebrae-antigos-leitura-falhas",
    "sebrae-leitura", "sebrae-leitura-hora", "sebrae-leitura-lidos", "sebrae-leitura-falhas", "btn-sebrae-falhas", "sebrae-falhas-popover", "sebrae-leitura-sem-utic",
    "sebrae-rascunho", "sebrae-rascunho-status", "sebrae-rascunho-detalhes", "sebrae-rascunho-resumo", "sebrae-rascunho-itens",
    ...["novos", "antigos", "destaques", "finalizados"].flatMap(aba => [`sebrae-aba-${aba}`, `sebrae-${aba}-contagem`]), "sebrae-filtro-resultado",
    "sebrae-fechar", "sebrae-fechar-status", "sebrae-fechar-lista", "sebrae-destaque-anuncio", "sebrae-destaques-resumo"]) { // chips, rascunho, sub-abas, Fechar e avisos dos destaques (montar.tsx do sebrae-dashboard) só montam com todos
    assert.equal(painel.split(`id="${id}"`).length - 1, 1, `${id} no painel`);
    assert.doesNotMatch(cartao, new RegExp(`id="${id}"`), `${id} fora do cartão`);
  }
  for (const id of ["sebrae-dashboard-file", "btn-sebrae-importar", "btn-sebrae-buscar", "sebrae-dashboard-status", "sebrae-novos-resumo", "sebrae-novos-avisos", "sebrae-historico-resumo"]) {
    assert.match(cartao, new RegExp(`id="${id}"`), `${id} no cartão`);
  }
  // Redesenho de 01/11/2026: o topo do painel (ações, status) vem antes das listas, Atualizar Dashboard antes de Enviar ao SharePoint e a seção de novos antes dos antigos.
  const ordem = ['class="sebrae-topo"', 'id="btn-sebrae-atualizar"', 'id="btn-sebrae-enviar"', 'id="btn-sebrae-ler-antigos"', 'id="sebrae-atualizar-status"', 'id="sebrae-antigos-leitura-status"',
    'id="sebrae-sharepoint-aviso"', 'id="sebrae-novos-secao"', 'id="sebrae-novos-lista"', 'id="sebrae-antigos"', 'id="sebrae-finalizados"'].map(marca => painel.indexOf(marca));
  assert.ok(ordem.every(posicao => posicao >= 0), `marcas do painel presentes: ${ordem}`);
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem, "topo, ações, status, lista de novos, antigos e finalizados nesta ordem");
  assert.match(painel, /<button[^>]*class="ck-btn ck-btn--primario[^"]*"[^>]*id="btn-sebrae-enviar"/, "Enviar ao SharePoint é o botão primário (Atualizar Dashboard é o passo anterior, secundário)");
  assert.doesNotMatch(painel, /<button[^>]*class="ck-btn ck-btn--primario[^"]*"[^>]*id="btn-sebrae-atualizar"/);
  assert.doesNotMatch(painel, /<details id="sebrae-(antigos|finalizados)"[^>]*\bopen\b/, "antigos e finalizados nascem recolhidos");
  assert.match(css, /#sebrae-novos-lista:empty:not\(\[aria-busy="true"\]\)::before \{ content: "Nenhum chamado novo na lista\."/);
  assert.match(css, /#sebrae-novos-lista:empty:not\(\[aria-busy="true"\]\)::after \{ content: "A importação do Dashboard e a busca ficam na aba Automação \(F4\)\."/);
  assert.doesNotMatch(html, /btn-sebrae-historico|data-cockpit-tool-panel="sebrae-historico"|sebrae-historico-(kpis|lista|detalhe|filtro|status)/);
  assert.match(html, /\.sebrae-chamado\b/.source ? /id="sebrae-novos-lista"/ : /x/);
  assert.match(css, /^\.sebrae-chamado \{/m);
});

test("painel Planilhas: Atualizar planilhas é o único botão primário e Fluxo completo é secundário", () => {
  const painel = html.match(/<section[^>]*data-cockpit-tool-panel="planilhas"[\s\S]*?\n        <\/section>/)?.[0] || "";
  assert.ok(painel, "painel planilhas montado");
  const primarios = painel.match(/class="[^"]*\bck-btn--primario\b[^"]*"/g) || [];
  assert.equal(primarios.length, 1, "exatamente 1 ck-btn--primario no painel Planilhas");
  assert.match(painel, /<button[^>]*id="cockpit-sheets-submit"[^>]*class="[^"]*\bck-btn--primario\b|<button[^>]*class="[^"]*\bck-btn--primario\b[^"]*"[^>]*id="cockpit-sheets-submit"/, "o primário é Atualizar planilhas");
  assert.match(painel, /<button[^>]*class="[^"]*\bck-btn--secundario\b[^"]*"[^>]*id="cockpit-sheets-legacy"|<button[^>]*id="cockpit-sheets-legacy"[^>]*class="[^"]*\bck-btn--secundario\b/, "Fluxo completo é secundário");
});

test("abrir Chamados (sebrae-chamados) mostra o painel sem recarregar a lista", async () => {
  const { api, el } = criarAmbientePaineis();
  try {
    await api.abrirPainelCockpit("sebrae-chamados");
    assert.equal(el("cockpit-tools-dropdown").dataset.activeTool, "sebrae-chamados");
    assert.equal(el("cockpit-tool-panels").hidden, false);
    assert.equal(el("cockpit-tool-title").textContent, "Chamados");
    assert.equal(el("cockpit-tool-kbd").textContent, "F5");
    assert.equal(el("cockpit-tool-kbd").hidden, false);
  } finally { delete global.document; }
  const openPanel = source.match(/async function openPanel\([^)]*\) \{[\s\S]*?\n  \}/)?.[0] || "";
  assert.ok(openPanel, "openPanel encontrado em estado.ts");
  assert.doesNotMatch(openPanel, /sebrae-chamados|carregarNovosSebrae/);
});

test("OS (painel chamados) troca lista e detalhe pelo host da tabela de OS e mantém KPIs, busca e Relação", () => {
  // A tabela de OS é o único painel das sub-abas: role=tabpanel, rotulado pela aba ativa (o JS troca o aria-labelledby).
  assert.match(html, /<div id="cockpit-tickets-os" class="ck-ferr-os" role="tabpanel" aria-labelledby="os-aba-abertas"><\/div>/);
  assert.doesNotMatch(html, /id="cockpit-tickets-(list|detail)"/);
  const idsChamados = [
    "cockpit-tickets-kpis", "cockpit-tickets-triage", "cockpit-tickets-contagem", "os-aba-abertas", "os-aba-pendentes", "os-aba-finalizadas", "os-abertas-contagem", "os-pendentes-contagem", "os-finalizadas-contagem",
    "cockpit-tickets-search", "cockpit-tickets-relation", "cockpit-tickets-attention",
    "cockpit-tickets-export", "cockpit-tickets-clear", "cockpit-tickets-manage", "cockpit-tickets-manage-panel",
  ];
  for (const id of idsChamados) assert.equal(html.split(`id="${id}"`).length - 1, 1, id);
  // O bloco "Importação e versões" é do React: o HTML só traz o contêiner e os IDs dele ficam no JSX, uma vez cada.
  assert.match(html, /<div class="ckp-recolher__corpo" data-react-painel="cockpit-chamados"><\/div>/);
  const idsReact = [
    "cockpit-tickets-form", "cockpit-tickets-file-simpress", "cockpit-tickets-file-oracle", "cockpit-tickets-import", "cockpit-tickets-import-status",
    "cockpit-tickets-sources", "cockpit-tickets-version", "cockpit-tickets-delete-old",
  ];
  for (const id of idsReact) {
    assert.ok(!html.includes(`id="${id}"`), `${id} não fica mais no HTML estático`);
    // Os dois campos de arquivo recebem o ID pela propriedade idEntrada (o CampoArquivo escreve o id no input).
    const marca = id.startsWith("cockpit-tickets-file-") ? `idEntrada="${id}"` : `id="${id}"`;
    assert.equal(painelChamados.split(marca).length - 1, 1, id);
  }
  // Textos explicativos no ⓘ: o seletor de versão segue descrito pelo balão, sem texto visível fora dele.
  assert.match(painelChamados, /<InfoTip rotulo="Sobre a versão" idDica="cockpit-tickets-version-hint">A versão escolhida vale para Exportar Excel\. A tabela mostra sempre a importação mais recente\.<\/InfoTip>/);
  assert.match(painelChamados, /<span id=\{idDica\} role="tooltip" className="info-tip-text">/);
  assert.match(painelChamados, /<select id="cockpit-tickets-version"[^>]*aria-describedby="cockpit-tickets-version-hint"/);
  assert.doesNotMatch(painelChamados, /ckp-secao__desc"[^>]*>A versão escolhida/);
  // Subtítulo do cabeçalho: balão do ⓘ ao lado do título (fora do h1, que tem textContent trocado), sem aria-live.
  assert.match(html, /<\/h1>\s*<span class="info-tip"><button type="button" class="info-tip-trigger" aria-label="Sobre a ferramenta" aria-describedby="cockpit-tool-subtitle">/);
  assert.match(html, /<span id="cockpit-tool-subtitle" role="tooltip" class="info-tip-text">[^<]+<\/span>/);
  assert.doesNotMatch(html.match(/<span id="cockpit-tool-subtitle"[^>]*>/)[0], /aria-live/);
  // Importar e gerenciar rola até o bloco do painel e o abre.
  assert.match(html.match(/<button[^>]*id="cockpit-tickets-manage"[^>]*>/)[0], /data-on-click="abrirGestaoChamadosCockpit"/);
  assert.doesNotMatch(source, /cockpit-tickets-manage"\)\.addEventListener/);
  assert.doesNotMatch(source, /abrirAcompanhamentoChamados/);
  assert.doesNotMatch(html, /resumo-os-equipamento/, "a seção de OS saiu do Transporte");
});

test("#ck-link-os é um botão que abre OS filtrada pela série do equipamento", () => {
  const link = html.match(/<(\w+)[^>]*id="ck-link-os"[^>]*>/);
  assert.equal(link?.[1], "button");
  assert.match(link[0], /type="button"/);
  assert.match(link[0], /data-on-click="abrirChamadosDoEquipamento"/);
  assert.equal(typeof panels.abrirChamadosDoEquipamento, "function");
});

test("abrir OS monta a tabela uma vez, com as opções de OS, e depois só atualiza", async () => {
  const { api, el, lojaOs: ambienteLoja } = criarAmbientePaineis();
  let kpiAnterior = ambienteLoja.ler().kpis;
  const calls = { montar: [], filtrar: [], atualizar: [] };
  paineisDadosFalso = {
    montarTabelaOs: (host, opcoes) => { calls.montar.push([host, opcoes]); return {}; },
    filtrarTabelaOs: filtro => calls.filtrar.push(filtro),
    atualizarTabelaOs: async force => { calls.atualizar.push(force); },
  };
  try {
    el("cockpit-tickets-relation").value = "todos";
    el("cockpit-tickets-attention").checked = false;
    await api.abrirPainelCockpit("chamados");
    assert.equal(calls.montar.length, 1);
    const [host, opcoes] = calls.montar[0];
    assert.equal(host, el("cockpit-tickets-os"));
    assert.equal(opcoes.semBusca, true);
    assert.equal(opcoes.incluirSemOs, undefined, "série sem OS nunca é listada");
    assert.equal(typeof opcoes.aoExpandirSerie, "function");
    assert.equal(typeof opcoes.aoCarregar, "function");
    for (const nome of ["aoContarSituacao", "aoContarAbas", "aoMudarSituacao", "aoFocarAba"]) assert.equal(typeof opcoes[nome], "function", nome);
    assert.equal(opcoes.statusEm, el("cockpit-tickets-contagem"), "o contador 'N OS · N séries' vai para a barra das sub-abas");
    assert.deepEqual(calls.filtrar, [{ busca: "", relacao: "", triagem: "", atencao: false, situacao: "abertas" }], "Relação 'todos' vira filtro vazio e a sub-aba nasce em Abertas");
    assert.deepEqual(calls.atualizar, [], "a tabela recém-montada já carrega sozinha");

    // aoCarregar guarda o relatório (snapshot); os KPIs vêm de aoContarSituacao (só Abertas). aoExpandirSerie preenche a linha de Andamento.
    let kpiRenders = 0;
    ambienteLoja.assinar(() => { if (ambienteLoja.ler().kpis !== kpiAnterior) { kpiAnterior = ambienteLoja.ler().kpis; kpiRenders += 1; } });
    opcoes.aoCarregar({ resumo: { series_total: 2 }, chamados: [{ serie: "SN-1", relacao: "conferida", oracle: [], simpress: {} }] });
    assert.equal(kpiRenders, 0, "o relatório todo não redesenha os KPIs");
    opcoes.aoContarSituacao({ os: 1, chamados: [{ serie: "SN-1", relacao: "conferida", oracle: [], simpress: {} }] });
    assert.equal(kpiRenders, 1);
    const celula = el("celula-andamento");
    let preenchida = 0;
    celula.replaceChildren = () => { preenchida += 1; };
    opcoes.aoExpandirSerie("SN-1", celula);
    assert.ok(preenchida >= 1);
    const antes = preenchida;
    opcoes.aoExpandirSerie("SN-X", celula);
    assert.ok(preenchida > antes, "série ausente da importação mostra aviso em vez de quebrar");

    // Já montada: reabrir só pede atualização.
    host.querySelector = () => ({});
    await api.abrirPainelCockpit("chamados");
    assert.equal(calls.montar.length, 1);
    assert.deepEqual(calls.atualizar, [true]);
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

// Abre o painel OS com a tabela falsa e devolve o que o painel ligou nela (opções) e o que ele filtrou.
async function abrirOsComTabelaFalsa(ambiente) {
  const filtros = [];
  const dados = { opcoes: null };
  paineisDadosFalso = {
    montarTabelaOs: (_host, opcoes) => { dados.opcoes = opcoes; return {}; },
    filtrarTabelaOs: filtro => filtros.push(filtro),
    atualizarTabelaOs: async () => {},
  };
  ambiente.el("cockpit-tickets-attention").checked = false; // o DOM permissivo devolveria uma função (verdadeira)
  // Registra o que estado.ts grava na loja: KPIs a cada troca e triagem a cada desenho real (versao), não ao ocultar.
  const kpis = [];
  const triagem = [];
  let anterior = ambiente.lojaOs.ler();
  ambiente.lojaOs.assinar(() => {
    const atual = ambiente.lojaOs.ler();
    if (atual.kpis !== anterior.kpis) kpis.push(atual.kpis);
    if (atual.versao !== anterior.versao) triagem.push({ resumo: atual.triagem.resumo.trim(), numeros: atual.triagem.botoes.map(botao => [botao.chave, botao.valor]) });
    anterior = atual;
  });
  await ambiente.api.abrirPainelCockpit("chamados");
  return { ...dados, filtros, kpis, triagem };
}

test("KPIs e triagem contam só as OS abertas e não mudam ao trocar de sub-aba", async () => {
  const ambiente = criarAmbientePaineis({ appExtra: { grupoTriagemChamado: registro => registro.grupo } });
  const { el, dispara } = ambiente;
  try {
    const { opcoes, filtros, kpis, triagem } = await abrirOsComTabelaFalsa(ambiente);
    opcoes.aoCarregar({ snapshot_id: "s1", resumo: { series_total: 9 }, chamados: new Array(9).fill({ serie: "X", relacao: "conferida" }) });
    assert.equal(kpis.length, 0, "o relatório inteiro (Abertas e Finalizadas) não gera KPIs");
    opcoes.aoContarSituacao({ os: 4, chamados: [
      { serie: "A", relacao: "conferida", grupo: "atrasados" },
      { serie: "B", relacao: "divergente", grupo: "em_dia" },
      { serie: "C", relacao: "somente_oracle", grupo: "" },
    ] });
    assert.deepEqual(kpis.at(-1), [
      ["OS abertas", "4"], ["Séries", "3"], ["Conferidas", "1"], ["Divergentes", "1"], ["Só Simpress", "0"], ["Só Oracle", "1"],
    ], "'OS abertas' vem primeiro e as séries são só as com OS aberta");
    assert.deepEqual(triagem.at(-1), {
      resumo: "2 de 3 séries com chamado aberto no Oracle · 1 sem chamado aberto",
      numeros: [["ativos", "2"], ["atrasados", "1"], ["sem_data", "0"], ["em_dia", "1"]],
    });
    const antesKpis = kpis.length;
    const antesTriagem = triagem.length;

    // Trocar de sub-aba só filtra a tabela: KPIs e triagem não são redesenhados nem mudam.
    dispara("os-aba-finalizadas", "click");
    assert.deepEqual(filtros.at(-1), { busca: "", relacao: "", triagem: "", atencao: false, situacao: "finalizadas" });
    dispara("os-aba-abertas", "click");
    assert.deepEqual(filtros.at(-1).situacao, "abertas");
    assert.equal(kpis.length, antesKpis);
    assert.equal(triagem.length, antesTriagem);

    // Recarregar (Desfazer/Conferido) recalcula: a OS que voltou para Abertas entra na contagem.
    opcoes.aoContarSituacao({ os: 5, chamados: [{ serie: "A", relacao: "conferida", grupo: "atrasados" }, { serie: "B", relacao: "divergente", grupo: "em_dia" }, { serie: "C", relacao: "somente_oracle", grupo: "" }, { serie: "D", relacao: "somente_simpress", grupo: "sem_data" }] });
    assert.deepEqual(kpis.at(-1).slice(0, 2), [["OS abertas", "5"], ["Séries", "4"]]);
    assert.equal(triagem.at(-1).numeros[0][1], "3");
    assert.doesNotMatch(html, /id="cockpit-tickets-kpis-nota"/, "a nota dos KPIs saiu da tela e vive no ⓘ da triagem");
    assert.equal(ambiente.lojaOs.ler().oculta, false);
    assert.equal(ambiente.lojaOs.ler().triagem.botoes.find(b => b.chave === "atrasados").status, "alerta");
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

test("sem OS aberta a triagem some e os KPIs zeram", async () => {
  const ambiente = criarAmbientePaineis({ appExtra: { grupoTriagemChamado: () => "ativos" } });
  try {
    const { opcoes, kpis, triagem } = await abrirOsComTabelaFalsa(ambiente);
    opcoes.aoContarSituacao({ os: 0, chamados: [] });
    assert.deepEqual(kpis.at(-1).slice(0, 2), [["OS abertas", "0"], ["Séries", "0"]]);
    assert.equal(triagem.length, 0);
    assert.equal(ambiente.lojaOs.ler().oculta, true);
    assert.equal(ambiente.lojaOs.ler().triagem, null, "nunca desenhada: nada a manter na tela");
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

test("sub-abas da OS: números, aria-label, selecionada e painel único rotulado pela aba ativa", async () => {
  const ambiente = criarAmbientePaineis();
  const { el, dispara } = ambiente;
  try {
    const { opcoes, filtros } = await abrirOsComTabelaFalsa(ambiente);
    opcoes.aoContarAbas({ abertas: 3, pendentes: 1, finalizadas: 0 });
    // Número, aria-label e (pelo n === 0) data-zero vão para a loja; o React os aplica (e2e os-subabas.spec.cjs).
    assert.deepEqual(ambiente.lojaOs.ler().abas, { abertas: { n: 3, rotulo: "Abertas: 3 OS" }, pendentes: { n: 1, rotulo: "Pendente para Finalizar: 1 OS" }, finalizadas: { n: 0, rotulo: "Finalizadas: 0 OS" } });
    opcoes.aoContarAbas({ abertas: 3, pendentes: 1, finalizadas: 2 });
    assert.deepEqual(ambiente.lojaOs.ler().abas.finalizadas, { n: 2, rotulo: "Finalizadas: 2 OS" });

    dispara("os-aba-finalizadas", "click");
    assert.equal(el("os-aba-finalizadas").getAttribute("aria-selected"), "true");
    assert.equal(el("os-aba-abertas").getAttribute("aria-selected"), "false");
    assert.equal(el("os-aba-finalizadas").tabIndex, 0);
    assert.equal(el("os-aba-abertas").tabIndex, -1);
    assert.equal(el("cockpit-tickets-os").getAttribute("aria-labelledby"), "os-aba-finalizadas");
    assert.equal(filtros.at(-1).situacao, "finalizadas");
    // A tabela troca de sub-aba sozinha (abrir a OS de um chamado): o painel só espelha o ARIA, sem filtrar de novo.
    const filtrosAntes = filtros.length;
    opcoes.aoMudarSituacao("abertas");
    assert.equal(el("os-aba-abertas").getAttribute("aria-selected"), "true");
    assert.equal(el("cockpit-tickets-os").getAttribute("aria-labelledby"), "os-aba-abertas");
    assert.equal(filtros.length, filtrosAntes);
    // Depois de Desfazer/Conferido a linha some da vista: o foco volta para a aba ativa.
    opcoes.aoFocarAba();
    assert.equal(global.document.activeElement, el("os-aba-abertas"));
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

test("sub-abas da OS: setas, Home e End movem seleção e foco (tabindex rolante)", async () => {
  const ambiente = criarAmbientePaineis();
  const { el, dispara } = ambiente;
  try {
    const { filtros } = await abrirOsComTabelaFalsa(ambiente);
    const tecla = (id, key) => { let prevenido = false; dispara(id, "keydown", { key, preventDefault() { prevenido = true; } }); return prevenido; };
    assert.equal(tecla("os-aba-abertas", "ArrowRight"), true);
    assert.equal(el("os-aba-pendentes").getAttribute("aria-selected"), "true");
    assert.equal(global.document.activeElement, el("os-aba-pendentes"));
    assert.equal(filtros.at(-1).situacao, "pendentes");
    assert.equal(tecla("os-aba-pendentes", "ArrowRight"), true);
    assert.equal(el("os-aba-finalizadas").getAttribute("aria-selected"), "true");
    assert.equal(global.document.activeElement, el("os-aba-finalizadas"), "a segunda seta leva o foco para Finalizadas (Abertas, Pendente para Finalizar, Finalizadas)");
    assert.equal(filtros.at(-1).situacao, "finalizadas");
    assert.equal(tecla("os-aba-finalizadas", "ArrowRight"), true, "circula do fim para o começo");
    assert.equal(el("os-aba-abertas").getAttribute("aria-selected"), "true");
    assert.equal(tecla("os-aba-abertas", "ArrowLeft"), true, "circula do começo para o fim");
    assert.equal(el("os-aba-finalizadas").getAttribute("aria-selected"), "true");
    assert.equal(tecla("os-aba-finalizadas", "Home"), true);
    assert.equal(global.document.activeElement, el("os-aba-abertas"));
    assert.equal(tecla("os-aba-abertas", "End"), true);
    assert.equal(global.document.activeElement, el("os-aba-finalizadas"));
    assert.equal(filtros.at(-1).situacao, "finalizadas");
    assert.equal(tecla("os-aba-finalizadas", "Tab"), false, "outras teclas seguem o comportamento normal");
    assert.equal(tecla("os-aba-finalizadas", "a"), false);
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

test("busca, Relação, Atenção e Triagem seguem valendo na sub-aba ativa; Limpar filtros não muda de sub-aba", async () => {
  const ambiente = criarAmbientePaineis({ appExtra: { grupoTriagemChamado: () => "atrasados" } });
  const { el, dispara } = ambiente;
  try {
    const { opcoes, filtros } = await abrirOsComTabelaFalsa(ambiente);
    opcoes.aoContarSituacao({ os: 1, chamados: [{ serie: "A", relacao: "conferida" }] });
    dispara("os-aba-finalizadas", "click");
    el("cockpit-tickets-relation").value = "divergente";
    el("cockpit-tickets-attention").checked = true;
    dispara("cockpit-tickets-relation", "change");
    assert.deepEqual(filtros.at(-1), { busca: "", relacao: "divergente", triagem: "", atencao: true, situacao: "finalizadas" });
    dispara("cockpit-tickets-clear", "click");
    assert.deepEqual(filtros.at(-1), { busca: "", relacao: "", triagem: "", atencao: false, situacao: "finalizadas" });
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

test("sub-abas da OS no HTML: tablist rotulado, abas ligadas ao painel único e contador na barra", () => {
  const barra = html.match(/<div class="os-abas-barra">[\s\S]*?<div id="cockpit-tickets-os"/)?.[0] || "";
  assert.ok(barra, "barra das sub-abas antes da tabela de OS");
  assert.match(barra, /<div class="os-abas" role="tablist" aria-label="OS por situação">/);
  for (const [id, rotulo] of [["abertas", "Abertas"], ["finalizadas", "Finalizadas"]]) {
    const aba = barra.match(new RegExp(`<button[^>]*id="os-aba-${id}"[^>]*>[\\s\\S]*?</button>`))?.[0] || "";
    assert.match(aba, /class="os-aba"/);
    assert.match(aba, new RegExp(`data-os-aba="${id}"`));
    assert.match(aba, /role="tab"/);
    assert.match(aba, /aria-controls="cockpit-tickets-os"/);
    assert.match(aba, new RegExp(`aria-label="${rotulo}: 0 OS"`));
    assert.match(aba, new RegExp(`<span class="os-aba__rotulo">${rotulo}</span>`));
    assert.match(aba, /^<button[^>]*\sdata-zero>/, "aba vazia nasce esmaecida (data-zero no botão, como no CSS)");
    assert.match(aba, new RegExp(`<span id="os-${id}-contagem" class="ck-badge os-aba__n">0</span>`));
  }
  assert.match(barra, /id="os-aba-abertas"[^>]*aria-selected="true"[^>]*tabindex="0"/);
  assert.match(barra, /id="os-aba-finalizadas"[^>]*aria-selected="false"[^>]*tabindex="-1"/);
  assert.match(barra, /id="os-aba-pendentes"[^>]*aria-selected="false"[^>]*tabindex="-1"[\s\S]*Pendente para Finalizar/);
  assert.ok(barra.indexOf('id="os-aba-abertas"') < barra.indexOf('id="os-aba-pendentes"') && barra.indexOf('id="os-aba-pendentes"') < barra.indexOf('id="os-aba-finalizadas"'), "Abertas, Pendente para Finalizar, Finalizadas");
  assert.match(barra, /<div id="cockpit-tickets-contagem" class="os-contagem"><\/div>/);
  // Um só tabpanel na tela de OS: a tabela, rotulada pela aba ativa; sem segundo painel nem segunda tabela.
  const painelOs = html.match(/data-cockpit-tool-panel="chamados"[\s\S]*?\n        <\/section>/)?.[0] || "";
  assert.equal((painelOs.match(/role="tabpanel"/g) || []).length, 1);
  assert.equal((html.match(/id="cockpit-tickets-os"/g) || []).length, 1);
});

test("abrirChamadosDoEquipamento preenche a busca com a série e filtra a tabela", async () => {
  const { api, el } = criarAmbientePaineis();
  const filtros = [];
  paineisDadosFalso = { montarTabelaOs: () => ({}), filtrarTabelaOs: filtro => filtros.push(filtro), atualizarTabelaOs: async () => {} };
  try {
    el("transfer-serial").textContent = "  sn-9 ";
    el("cockpit-tickets-relation").value = "somente_oracle";
    el("cockpit-tickets-attention").checked = false;
    const busca = el("cockpit-tickets-search");
    const eventos = [];
    busca.dispatchEvent = evento => { eventos.push(evento.type); return true; };
    await api.abrirChamadosDoEquipamento();
    assert.equal(busca.value, "SN-9");
    assert.equal(el("cockpit-tool-panels").hidden, false);
    assert.equal(el("cockpit-tools-dropdown").dataset.activeTool, "chamados");
    assert.deepEqual(eventos, ["input"]);
    assert.deepEqual(filtros.at(0), { busca: "SN-9", relacao: "somente_oracle", triagem: "", atencao: false, situacao: "abertas" });
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

test("resultado novo aparece na aba Comparação na hora e é trocado pelo evento salvo (com evento_id)", async () => {
  const renders = [];
  const evento = { id: "7", tipo: "atualizacao", horario: "2026-10-09T14:30:00-03:00", comparacao: { total_detalhes: 3 } };
  const urls = [];
  const apiFetch = async url => {
    urls.push(url);
    return url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento };
  };
  const { api, el } = criarAmbientePaineis({ apiFetch, appExtra: { renderizarResultadoComparacao: (comparacao, alvo) => renders.push([comparacao, alvo]) } });
  try {
    await api.mostrarResultadoNaAbaComparacao({ resumo: "recém-gerado" });
    assert.equal(el("cockpit-tool-panels").hidden, false);
    assert.equal(el("cockpit-tools-dropdown").dataset.activeTool, "comparacao");
    assert.deepEqual(urls, ["/api/historico-comparacoes", "/api/historico-comparacoes/7"]);
    assert.equal(renders.length, 2);
    assert.deepEqual(renders[0][0], { resumo: "recém-gerado" });
    assert.equal(renders[1][0].evento_id, "7");
    assert.equal(renders[1][0].historico_salvo, true);
    assert.equal(renders[1][0].horario_comparacao, evento.horario);
  } finally { delete global.document; }
});

test("abrir Comparação com evento_id e destino leva o destino ao resultado salvo, sem exportar sem data", async () => {
  const renders = [];
  const evento = { id: "9", tipo: "atualizacao", horario: "2026-10-09T10:00:00-03:00", comparacao: {} };
  const apiFetch = async url => url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento };
  const { api, el } = criarAmbientePaineis({ apiFetch, appExtra: { renderizarResultadoComparacao: (comparacao, alvo) => renders.push([comparacao, alvo]) } });
  try {
    await api.mostrarResultadoNaAbaComparacao({ evento_id: "9" }, { serial: "SN-1" });
    assert.equal(renders.length, 1);
    assert.equal(renders[0][0].evento_id, "9");
    assert.deepEqual(renders[0][1], { serial: "SN-1" });
  } finally { delete global.document; }
});

test("abrirComparacaoDaSerie leva a categoria ao alvo e repassa o Sem usuário ao resultado", async () => {
  const renders = [];
  let invalidacoes = 0;
  const evento = { id: "4", tipo: "atualizacao", horario: "2026-10-09T10:00:00-03:00", comparacao: {} };
  const semUsuario = { estado: "ok", items: [{ serial: "SN-1" }] };
  const apiFetch = async url => url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento };
  const { api } = criarAmbientePaineis({
    apiFetch,
    appExtra: { carregarSemUsuarioResumo: async () => semUsuario, invalidarSemUsuarioResumo: () => { invalidacoes += 1; }, renderizarResultadoComparacao: (...args) => renders.push(args) },
  });
  try {
    await api.abrirComparacaoDaSerie("SN-1", "sem_usuario");
    assert.equal(renders.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(renders[0][1])), { serial: "SN-1", category: "sem_usuario" });
    assert.equal(renders[0][2], semUsuario);
    assert.equal(invalidacoes, 1, "abrir o painel Comparação invalida o cache do Sem usuário");
    await api.abrirComparacaoDaSerie("SN-2");
    assert.deepEqual(JSON.parse(JSON.stringify(renders[1][1])), { serial: "SN-2" }, "sem categoria o alvo é só a série");
  } finally { delete global.document; }
});

test("abrirPainelCockpit('comparacao', aba) abre a sub-aba pedida direto e a reaplica depois do render (que volta à Visão Geral)", async () => {
  const ordem = [];
  const evento = { id: "4", tipo: "atualizacao", horario: "2026-10-09T10:00:00-03:00", comparacao: {} };
  const apiFetch = async url => url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento };
  const { api, emite } = criarAmbientePaineis({
    apiFetch,
    appExtra: { renderizarResultadoComparacao: () => ordem.push("render"), selecionarAbaResumo: aba => ordem.push(`aba:${aba}`) },
  });
  // O render real cria os painéis [data-resumo-painel]; o documento falso os simula.
  global.document.querySelector = seletor => (String(seletor).includes("data-resumo-painel") ? {} : null);
  try {
    await api.abrirPainelCockpit("comparacao", "sem-acesso");
    assert.deepEqual(ordem, ["aba:sem-acesso", "render", "aba:sem-acesso"]);
    ordem.length = 0;
    emite("simpress:resumo-desatualizado");
    await api.abrirPainelCockpit("comparacao");
    assert.deepEqual(ordem, ["render"], "reabrir o painel já aberto, sem aba pedida, não troca a aba");
  } finally { delete global.document; }
});

test("resultado novo com o Resumo já aberto em Backups volta à Visão Geral antes do render", async () => {
  const ordem = [];
  const evento = { id: "4", tipo: "atualizacao", horario: "2026-10-09T10:00:00-03:00", comparacao: {} };
  const apiFetch = async url => url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento };
  const { api } = criarAmbientePaineis({
    apiFetch,
    appExtra: { renderizarResultadoComparacao: () => ordem.push("render"), selecionarAbaResumo: aba => ordem.push(`aba:${aba}`) },
  });
  try {
    await api.abrirPainelCockpit("comparacao", "backups");
    ordem.length = 0;
    await api.mostrarResultadoNaAbaComparacao({ evento_id: "4" });
    assert.equal(ordem[0], "aba:visao-geral", "sai de Backups antes de mostrar a comparação");
    assert.ok(!ordem.includes("aba:backups"));
  } finally { delete global.document; }
});

test("abrirPainelCockpit('comparacao') sem painel aberto volta à Visão Geral antes do render", async () => {
  const ordem = [];
  const evento = { id: "4", tipo: "atualizacao", horario: "2026-10-09T10:00:00-03:00", comparacao: {} };
  const apiFetch = async url => url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento };
  const { api } = criarAmbientePaineis({
    apiFetch,
    appExtra: { renderizarResultadoComparacao: () => ordem.push("render"), selecionarAbaResumo: aba => ordem.push(`aba:${aba}`) },
  });
  try {
    await api.abrirPainelCockpit("comparacao");
    assert.deepEqual(ordem, ["aba:visao-geral", "render"]);
  } finally { delete global.document; }
});

test("Resumo (F3) carrega uma vez: voltar de outra aba não busca de novo; inventário, painel ou série novos recarregam", async () => {
  const pedidos = [];
  const ordem = [];
  const evento = { id: "4", tipo: "atualizacao", horario: "2026-10-09T10:00:00-03:00", comparacao: {} };
  const apiFetch = async url => { pedidos.push(url); return url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento }; };
  const { api, emite } = criarAmbientePaineis({
    apiFetch,
    appExtra: { renderizarResultadoComparacao: () => ordem.push("render"), selecionarAbaResumo: aba => ordem.push(`aba:${aba}`) },
  });
  global.document.querySelector = seletor => (String(seletor).includes("data-resumo-painel") ? {} : null);
  const reabrir = async aba => { pedidos.length = 0; ordem.length = 0; await api.fecharPainelCockpit(); await api.abrirPainelCockpit("comparacao", aba); };
  try {
    await api.abrirPainelCockpit("comparacao");
    assert.deepEqual(pedidos, ["/api/historico-comparacoes", "/api/historico-comparacoes/4"]);
    await reabrir();
    assert.deepEqual(pedidos, [], "voltar sem mudança não busca nada");
    assert.deepEqual(ordem, ["aba:visao-geral"], "vindo de outra aba volta à Visão Geral (padrão desde 23/11/2026), sem render");
    await reabrir("sem-acesso");
    assert.deepEqual(ordem, ["aba:sem-acesso", "aba:sem-acesso"], "a aba pedida (sino) vale sem recarregar");
    assert.deepEqual(pedidos, []);
    // O painel de 5 em 5 min: a primeira chave vista e uma chave nova marcam mudança; a mesma chave, não.
    emite("simpress:painel-atualizado", { ultima_comparacao: { id: "4" } });
    await reabrir();
    assert.equal(pedidos[0], "/api/historico-comparacoes", "primeira chave do painel recarrega");
    emite("simpress:painel-atualizado", { ultima_comparacao: { id: "4" } });
    await reabrir();
    assert.deepEqual(pedidos, [], "mesma chave do painel não recarrega");
    emite("simpress:painel-atualizado", { ultima_comparacao: { id: "5" } });
    await reabrir();
    assert.equal(pedidos[0], "/api/historico-comparacoes", "comparação nova no painel recarrega");
    emite("simpress:resumo-desatualizado");
    await reabrir();
    assert.equal(pedidos[0], "/api/historico-comparacoes", "inventário trocado ou restaurado recarrega");
    for (const nome of ["simpress:usuarios-equipamento-atualizados", "simpress:chamados-atualizados"]) {
      emite(nome);
      await reabrir();
      assert.equal(pedidos[0], "/api/historico-comparacoes", `${nome} recarrega`);
    }
    pedidos.length = 0;
    await api.fecharPainelCockpit();
    await api.abrirComparacaoDaSerie("SN-1");
    assert.equal(pedidos[0], "/api/historico-comparacoes", "série pedida pela Home recarrega para achar a linha");
  } finally { delete global.document; }
});

test("Resumo (F3) com falha na carga tenta de novo ao voltar", async () => {
  let falhar = true;
  const pedidos = [];
  const evento = { id: "4", tipo: "atualizacao", horario: "2026-10-09T10:00:00-03:00", comparacao: {} };
  const apiFetch = async url => {
    pedidos.push(url);
    if (falhar) throw new Error("fora do ar");
    return url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento };
  };
  const { api } = criarAmbientePaineis({ apiFetch, appExtra: { renderizarResultadoComparacao() {}, selecionarAbaResumo() {} } });
  try {
    await api.abrirPainelCockpit("comparacao");
    falhar = false;
    pedidos.length = 0;
    await api.fecharPainelCockpit();
    await api.abrirPainelCockpit("comparacao");
    assert.deepEqual(pedidos, ["/api/historico-comparacoes", "/api/historico-comparacoes/4"]);
  } finally { delete global.document; }
});

test("abrirPainelCockpit('comparacao', 'backups') escolhe Backups antes e depois do render, mesmo sem painéis da comparação", async () => {
  const ordem = [];
  const evento = { id: "4", tipo: "atualizacao", horario: "2026-10-09T10:00:00-03:00", comparacao: {} };
  const apiFetch = async url => url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento };
  const { api } = criarAmbientePaineis({
    apiFetch,
    appExtra: { renderizarResultadoComparacao: () => ordem.push("render"), selecionarAbaResumo: aba => ordem.push(`aba:${aba}`) },
  });
  try {
    await api.abrirPainelCockpit("comparacao", "backups");
    assert.deepEqual(ordem, ["aba:backups", "render", "aba:backups"]);
  } finally { delete global.document; }
});

test("abrirPainelCockpit('comparacao', 'backups') funciona sem nenhum evento no histórico", async () => {
  const ordem = [];
  const { api } = criarAmbientePaineis({
    apiFetch: async () => ({ eventos: [] }),
    appExtra: { renderizarResultadoComparacao: () => ordem.push("render"), selecionarAbaResumo: aba => ordem.push(`aba:${aba}`) },
  });
  try {
    await api.abrirPainelCockpit("comparacao", "backups");
    assert.deepEqual(ordem, ["aba:backups", "aba:backups"]);
  } finally { delete global.document; }
});

test("abrirPainelCockpit('comparacao', aba) não escolhe sub-aba quando não há painéis nem quando outra abertura começou", async () => {
  const ordem = [];
  const evento = { id: "4", tipo: "atualizacao", horario: "2026-10-09T10:00:00-03:00", comparacao: {} };
  let segurar = null;
  const apiFetch = async url => {
    if (url === "/api/historico-comparacoes" && segurar) await segurar;
    return url === "/api/historico-comparacoes" ? { eventos: [evento] } : { evento };
  };
  const { api, emite } = criarAmbientePaineis({
    apiFetch,
    appExtra: { renderizarResultadoComparacao: () => ordem.push("render"), selecionarAbaResumo: aba => ordem.push(`aba:${aba}`) },
  });
  try {
    // Sem painéis (sem comparação ou com erro): a aba pedida é só tentada antes do render (desabilitada, não abre), sem repetir depois.
    await api.abrirPainelCockpit("comparacao", "sem-acesso");
    assert.deepEqual(ordem, ["aba:sem-acesso", "render"]);
    // Com painéis, uma abertura mais nova vence: a antiga não troca a aba depois.
    global.document.querySelector = seletor => (String(seletor).includes("data-resumo-painel") ? {} : null);
    ordem.length = 0;
    emite("simpress:resumo-desatualizado"); // sem mudança, as aberturas reaproveitariam a tela sem rede
    let soltar;
    segurar = new Promise(resolve => { soltar = resolve; });
    const antiga = api.abrirPainelCockpit("comparacao", "sem-acesso");
    segurar = null;
    const nova = api.abrirPainelCockpit("comparacao", "divergencias");
    soltar();
    await Promise.all([antiga, nova]);
    assert.equal(ordem.filter(item => item === "aba:sem-acesso").length, 1, `a antiga só tenta a aba antes do render; depois vale a nova. ordem: ${ordem.join(", ")}`);
    assert.equal(ordem.at(-1), "aba:divergencias", `ordem: ${ordem.join(", ")}`);
    assert.ok(ordem.includes("aba:divergencias"), `ordem: ${ordem.join(", ")}`);
  } finally { delete global.document; }
});

test("histórico de comparações vazio limpa a aba", async () => {
  const renders = [];
  const { api, el } = criarAmbientePaineis({
    apiFetch: async () => ({ eventos: [] }),
    appExtra: { renderizarResultadoComparacao: (...args) => renders.push(args) },
  });
  try {
    await api.abrirPainelCockpit("comparacao");
    assert.equal(renders.length, 0);
    assert.equal(el("cockpit-comparison-event").disabled, true);
    assert.equal(el("comparacao-planilhas-fontes").textContent, "");
  } finally { delete global.document; }
});

test("histórico vazio ainda mostra a seção Sem usuário abaixo da mensagem vazia e leva o alvo da Home até ela", async () => {
  const secoes = [];
  const semUsuario = { estado: "ok", items: [{ serial: "SN-1" }] };
  const { api, el } = criarAmbientePaineis({
    apiFetch: async () => ({ eventos: [] }),
    appExtra: { carregarSemUsuarioResumo: async () => semUsuario, renderizarSemUsuarioSemComparacao: (...args) => secoes.push(args) },
  });
  const mensagens = [];
  el("comparacao-planilhas-conteudo").replaceChildren = (...nos) => mensagens.push(...nos);
  try {
    await api.abrirComparacaoDaSerie("SN-1", "sem_usuario");
    assert.equal(secoes.length, 1);
    assert.equal(secoes[0][0], semUsuario);
    assert.deepEqual(JSON.parse(JSON.stringify(secoes[0][1])), { serial: "SN-1", category: "sem_usuario" });
    assert.equal(el("comparacao-planilhas-conteudo").dataset.estado, "vazio");
    // 26/11/2026: o contêiner do resultado não é região viva; só a mensagem de vazio/carregando é role="status".
    assert.equal(mensagens.at(-1)?.getAttribute("role"), "status");
    // Erro e limite do inventário também chegam à seção (o renderer escolhe a mensagem).
    for (const estado of ["erro", "limite"]) {
      const { api: outro } = criarAmbientePaineis({
        apiFetch: async () => ({ eventos: [] }),
        appExtra: { carregarSemUsuarioResumo: async () => ({ estado, items: [] }), renderizarSemUsuarioSemComparacao: semUsuarioLido => secoes.push(semUsuarioLido) },
      });
      await outro.abrirPainelCockpit("comparacao");
      assert.equal(secoes.at(-1).estado, estado);
    }
  } finally { delete global.document; }
});

test("Catálogo de unidades absorve o formulário do modal antigo (31/10/2026); conteúdo em React (15/11/2026)", () => {
  const painel = html.match(/<section[^>]*data-cockpit-tool-panel="unidades"[^>]*>/)?.[0] || "";
  assert.match(painel, /data-react-painel="unidades"/);
  assert.match(html, /data-react-painel="unidades"[^>]*hidden><\/section>/, "a seção fica vazia: o React desenha o conteúdo");
  const corpo = fs.readFileSync(path.join(root, "frontend/src/paineis/unidades/corpo.tsx"), "utf8");
  for (const id of ["form-nova-unidade", "form-unidade-titulo", "form-unidade-id", "form-unidade-cidade", "form-unidade-cep", "form-unidade-cnpj", "form-unidade-endereco", "btn-salvar-unidade", "cockpit-units-search", "cockpit-units-status", "cockpit-units-list-body", "cockpit-units-new"]) {
    assert.equal(corpo.split(`id="${id}"`).length - 1, 1, `${id} uma vez no corpo`);
    assert.equal(html.split(`id="${id}"`).length - 1, 0, `${id} fora do HTML estático`);
  }
  assert.match(corpo, /id="cockpit-units-new"[^>]*data-on-click="toggleFormNovaUnidade" data-args="\[true\]"/);
  assert.match(corpo, /id="btn-salvar-unidade" data-on-click="salvarUnidadeForm"/);
  assert.doesNotMatch(html, /modal-gerenciar-unidades|cockpit-units-legacy|cockpit-units-edit|lista-unidades-container/);
  assert.doesNotMatch(corpo, /Fluxo completo/);
  // Novo layout (18/11/2026): grade de cartões sem tela de detalhe.
  assert.doesNotMatch(corpo, /cockpit-units-detail|cockpit-units-copy/);
});

test("digitar na busca da aba OS filtra só depois de 150 ms (contagem anunciada uma vez)", async () => {
  const { api, el } = criarAmbientePaineis();
  const filtros = [];
  const ouvintesBusca = {};
  paineisDadosFalso = { montarTabelaOs: () => ({}), filtrarTabelaOs: filtro => filtros.push(filtro), atualizarTabelaOs: async () => {} };
  try {
    el("cockpit-tickets-search").addEventListener = (tipo, fn) => { ouvintesBusca[tipo] = fn; };
    await api.abrirPainelCockpit("chamados");
    assert.equal(typeof ouvintesBusca.input, "function");
    filtros.length = 0;
    el("cockpit-tickets-search").value = "sn";
    ouvintesBusca.input();
    el("cockpit-tickets-search").value = "sn-1";
    ouvintesBusca.input();
    assert.equal(filtros.length, 0, "nada filtra antes da pausa");
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(filtros.length, 1, "várias teclas viram um só filtro");
    assert.equal(filtros[0].busca, "sn-1");
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

// ---------- Chamados × OS: só a janela (o painel e os botões do topo foram removidos) ----------

test("Chamados × OS: sem botões no topo do F5/F6 nem painel antigo; a janela #modal-chamado-os continua", () => {
  assert.doesNotMatch(html, /id="btn-chamados-os-f5"|id="btn-chamados-os-f6"/);
  assert.doesNotMatch(html, /data-cockpit-tool-panel="chamados-os"|cockpit-chamados-os-/);
  assert.doesNotMatch(source, /"chamados-os"|loadChamadosOs|cockpit-chamados-os-/);
  assert.doesNotMatch(css, /\.ck-chos|#cockpit-chamados-os-/);
  const janela = html.match(/<div[^>]*id="modal-chamado-os"[\s\S]*?id="chamado-os-janela-f6"[\s\S]*?<\/button>/)?.[0] || "";
  // Como os outros .modal-overlay, role="dialog" e aria-modal vêm de accessible-dialogs.ts ao abrir.
  assert.match(janela, /<div id="modal-chamado-os" class="modal-overlay ck-veu hidden" aria-labelledby="titulo-chamado-os">/);
  assert.match(janela, /<h3 id="titulo-chamado-os"[^>]*>Chamado × OS<\/h3>/);
  assert.match(janela, /Abrir na aba OS \(F6\)/);
});

test("janela Chamado × OS: abre o modal com o cartão só leitura e só a OS do chamado; fechar limpa", async () => {
  const modal = { abrir: [], fechar: [] };
  const pedidosCartao = [];
  const cartao = { dataset: { serie: "SN-1", os: "77" } };
  const { api, el } = criarAmbientePaineis({ appExtra: {
    abrirModalAcessivel: (...args) => modal.abrir.push(args),
    fecharModalAcessivel: id => modal.fechar.push(id),
    cartaoChamadoSebraeLeitura: async chave => { pedidosCartao.push(chave); return chave === "UTIC-2026-1" ? cartao : null; },
  } });
  const montadas = [];
  const linhaJanela = { dataset: { serial: "SN-1-REL", os: "77" } };
  paineisDadosFalso = {
    montarTabelaOs: (host, opcoes) => { montadas.push([host, opcoes]); return { querySelector: () => linhaJanela }; },
    filtrarTabelaOs() {}, atualizarTabelaOs: async () => {},
  };
  const conteudo = id => { const lista = []; el(id).replaceChildren = (...nos) => lista.push(nos); return lista; };
  try {
    const noChamado = conteudo("chamado-os-janela-chamado");
    const noOs = conteudo("chamado-os-janela-os");
    const gatilho = { isConnected: true };
    await api.abrirJanelaChamadoOs({ chamado: "UTIC-2026-1" }, gatilho);
    assert.deepEqual(modal.abrir, [["modal-chamado-os", "#chamado-os-janela-fechar", "fecharJanelaChamadoOs"]]);
    assert.deepEqual(pedidosCartao, ["UTIC-2026-1"]);
    assert.equal(noChamado.at(-1)[0], cartao, "o cartão só leitura do F5 vai para a esquerda");
    assert.equal(montadas.length, 1);
    const [host, opcoes] = montadas[0];
    assert.equal(host, el("chamado-os-janela-os"));
    assert.deepEqual(opcoes.soOs, { serie: "SN-1", os: "77", chamado: "UTIC-2026-1" }, "série e OS vêm do cartão; o chamado filtra as marcas de finalização");
    assert.equal(opcoes.somenteLeitura, true);
    assert.equal(opcoes.semBusca, true);
    assert.equal(el("chamado-os-janela-f6").hidden, false);

    // Abrir na aba OS (F6): fecha a janela e procura a linha com a grafia do relatório.
    const buscas = [];
    el("cockpit-tickets-os").querySelectorAll = seletor => { buscas.push(seletor); return seletor === "tbody tr[data-serial]" ? [{ dataset: { serial: "SN-1-REL", os: "77" } }] : []; };
    await el("chamado-os-janela-f6").onclick();
    assert.deepEqual(modal.fechar, ["modal-chamado-os"]);
    assert.ok(noChamado.at(-1).length === 0 && noOs.at(-1).length === 0, "fechar limpa os dois lados");
    assert.equal(el("cockpit-tools-dropdown").dataset.activeTool, "chamados");
    assert.ok(buscas.includes(".ck-os__andamento-btn"), "a linha SN-1-REL/77 foi achada na aba OS");

    // Chamado que não está no F5: avisa à esquerda e ainda mostra a OS pedida.
    await api.abrirJanelaChamadoOs({ chamado: "UTIC-X", serie: "SN-2", os: "88" });
    assert.equal(noChamado.at(-1)[0].textContent, "Chamado não encontrado na aba Chamados (F5).");
    assert.deepEqual(montadas.at(-1)[1].soOs, { serie: "SN-2", os: "88", chamado: "UTIC-X" });
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

// ---- Relatório mensal (F8): quatro sub-abas ----
const REL_ABAS = [["visao", "Visão geral"], ["os", "OS e pedidos do mês"], ["sebrae", "Chamados (F5)"], ["base", "Base atual"], ["tendencias", "Tendências"]];
const REL_COM_CONTAGEM = ["os", "sebrae"];

test("Relatório mensal (F8): cinco abas ligadas por ARIA e os painéis moram dentro de #cockpit-monthly-details", () => {
  const painel = html.match(/<section[^>]*data-cockpit-tool-panel="relatorio"[\s\S]*?\n        <\/section>/)?.[0] || "";
  assert.match(painel, /<div class="rel-abas" role="tablist" aria-label="Assuntos do relatório">/);
  assert.deepEqual([...painel.matchAll(/<button[^>]*role="tab"[^>]*id="rel-aba-(\w+)"/g)].map(m => m[1]), REL_ABAS.map(([nome]) => nome));
  REL_ABAS.forEach(([nome, rotulo], indice) => {
    const botao = painel.match(new RegExp(`<button[^>]*id="rel-aba-${nome}"[^>]*>[\\s\\S]*?</button>`))?.[0] || "";
    assert.match(botao, new RegExp(`aria-controls="rel-painel-${nome}"`));
    assert.match(botao, new RegExp(`aria-selected="${indice === 0}"`));
    assert.match(botao, new RegExp(`tabindex="${indice === 0 ? 0 : -1}"`));
    assert.ok(botao.includes(`<span class="rel-aba__rotulo">${rotulo}</span>`), `rótulo exato de ${nome}`);
    // Contador só nas abas OS e Chamados; nasce oculto e é preenchido a cada render.
    assert.equal(botao.includes(`<span id="rel-${nome}-contagem" class="ck-badge rel-aba__n" hidden></span>`), REL_COM_CONTAGEM.includes(nome), `contador de ${nome}`);
    const caixa = painel.match(new RegExp(`<div id="rel-painel-${nome}"[^>]*>`))?.[0] || "";
    assert.match(caixa, /role="tabpanel"/);
    assert.match(caixa, new RegExp(`aria-labelledby="rel-aba-${nome}"`));
    assert.equal(/\shidden/.test(caixa), indice !== 0, `só a Visão geral nasce visível (${nome})`);
  });
  const ids = [...painel.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, "ids únicos no painel");
  // O invólucro guarda os quatro painéis; o estado (carregando/erro) fica fora dele.
  const posicao = id => painel.indexOf(`id="${id}"`);
  assert.ok(posicao("cockpit-monthly-estado") < posicao("cockpit-monthly-details"));
  for (const [nome] of REL_ABAS) assert.ok(posicao(`rel-painel-${nome}`) > posicao("cockpit-monthly-details"), `painel ${nome} dentro do invólucro`);
  assert.match(painel, /<div id="cockpit-monthly-details" class="ck-rel__detalhe" aria-label="Detalhamento do mês">/);
  // Ordem da Visão geral: "Precisa de atenção" (grade com o cartão Chamados (F5) dentro), movimento, prévia fechada.
  const visao = painel.slice(posicao("rel-painel-visao"), posicao("rel-painel-os"));
  const ordem = ["cockpit-monthly-attention", "cockpit-monthly-kpis", "id=\"cockpit-monthly-chamados\"", "cockpit-monthly-movimento", "ck-rel__previa"].map(trecho => visao.indexOf(trecho));
  assert.ok(ordem.every((valor, i) => valor >= 0 && (i === 0 || valor > ordem[i - 1])), "ordem da Visão geral");
  assert.doesNotMatch(visao.match(/<details[^>]*>/)?.[0] || "", /\sopen/);
  assert.match(visao, /<section id="cockpit-monthly-chamados"[^>]*hidden>/);
  // O status não ocupa linha na tela: só leitor de tela (a falha e o sucesso aparecem como toast).
  assert.match(painel, /<p id="cockpit-monthly-status" class="sr-only" role="status" aria-live="polite">/);
  assert.doesNotMatch(painel, /rel-comp-|cockpit-monthly-comp/, "a comparação saiu do F8");
  assert.match(visao, /<button type="button" id="cockpit-monthly-chamados-ver" class="ck-rel__link">Ver chamados →<\/button>/);
  for (const id of ["periods", "month", "period", "copy", "export", "status", "estado", "details", "attention", "attention-title", "kpis", "movimento", "chamados", "chamados-title", "chamados-dados", "chamados-ver", "preview"]) {
    assert.equal(ids.filter(valor => valor === `cockpit-monthly-${id}`).length, 1, `#cockpit-monthly-${id}`);
  }
});

test("Relatório mensal (F8): CSS das abas rola a barra sozinha, respeita hidden e movimento reduzido", () => {
  const bloco = seletor => css.match(new RegExp(`(?:^|\\n)${seletor.replace(/[.[\]()]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] || "";
  assert.match(bloco(".rel-abas"), /overflow-x:\s*auto/);
  assert.match(bloco(".rel-abas"), /min-width:\s*0/);
  assert.match(bloco(".rel-abas-barra"), /min-width:\s*0/);
  assert.match(css, /\.rel-aba__n\[hidden\], \.ck-rel__painel\[hidden\], \.ck-rel__faixa\[hidden\] \{ display: none; \}/);
  assert.match(bloco(".rel-aba"), /transition:[^;]*var\(--duracao\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.rel-aba, \.rel-aba__n \{ transition: none; \} \}/);
  assert.doesNotMatch((css.match(/\.rel-aba[^{]*\{[^}]*\}/g) || []).join("\n"), /#[0-9a-f]{3,8}\b|rgba?\(/i, "sem cor nova: só tokens");
});

// DOM híbrido do F8: a estrutura do relatório é uma árvore real (fake-dom: foco, hidden e filhos); o resto do app é permissivo.
function completarFakeDom(fake) {
  const proto = Object.getPrototypeOf(fake.createElement("x"));
  if (proto.replaceWith) return;
  proto.replaceWith = function replaceWith(outro) {
    const irmaos = this.parentNode.children;
    irmaos.splice(irmaos.indexOf(this), 1, outro);
    outro.parentNode = this.parentNode;
    this.parentNode = null;
  };
  Object.defineProperties(proto, {
    lastChild: { get() { return this.children.at(-1) || null; } },
    style: { get() { return (this.estilo ||= { setProperty(nome, valor) { this[nome] = valor; } }); } },
    classList: {
      get() {
        const no = this;
        const lista = () => no.className.split(/\s+/).filter(Boolean);
        return { add: (...nomes) => { no.className = [...new Set([...lista(), ...nomes])].join(" "); }, contains: nome => lista().includes(nome) };
      },
    },
  });
}

function relatorioExemplo(mes = "2026-11", { os = 3, comp = 2, sebrae = 2 } = {}) {
  const linhas = (total, fazer) => Array.from({ length: total }, (_vazio, i) => fazer(i + 1));
  return {
    mes: { key: mes, label: `mês ${mes}`, parcial: false, data_corte: `${mes}-28` },
    gerado_em: `${mes}-28T10:00:00`,
    os: {
      oracle: { abertas: 3, concluidas: 1, pendentes: 2, encerradas_sem_data: 0 },
      simpress: { abertas: 1, concluidas: 0, pendentes: 1, encerradas_sem_data: 0 },
      linhas: linhas(os, i => ({ fonte: "OS Oracle", identificador: `OS-${i}`, serie: `SN-${i}`, status: "Aberta", criacao: `${mes}-02`, conclusao: "", situacao: [i % 2 ? "Pendente no fim do mês" : "Concluída no mês"] })),
      dados_insuficientes: [],
    },
    comparacao: {
      evento_id: "", atualizacoes_no_mes: 1, horario: `${mes}-05T10:00:00`, contagens: { "Sem correspondência — no endpoint": comp },
      linhas: linhas(comp, i => ({ secao: "Sem correspondência — no endpoint", hostname: `H${i}`, serie: `SC-${i}`, local_previsto: "A", local_simpress: "B" })),
    },
    inventario: { total: 10, unidades: 2, linhas_sem_serie: 0, series_duplicadas: [], por_tipo: [["Notebook", 6]], por_unidade: [["Curitiba", "Sede", 6]], arquivo_origem: "base.xlsx" },
    sebrae: {
      abertos: sebrae, finalizados: 1, sem_data: 0,
      linhas: linhas(sebrae, i => ({ chave: `UTIC-2026-${i}`, chamado: `UTIC-2026-${i}`, titulo: `T${i}`, serie: `SN-${i}`, abertura: `${mes}-03`, finalizacao: "", situacoes: ["Aberto no mês"] })),
    },
  };
}

function criarAmbienteRelatorio() {
  const fake = createFakeDocument();
  completarFakeDom(fake);
  const reais = new Map();
  const permissivos = new Map();
  const ouvintesDocumento = [];
  const ouvintesElemento = [];
  const no = (tag, id, pai = fake.body, atributos = {}) => {
    const novo = fake.createElement(tag);
    novo.id = id;
    Object.entries(atributos).forEach(([nome, valor]) => novo.setAttribute(nome, valor));
    pai.append(novo);
    reais.set(id, novo);
    return novo;
  };
  no("div", "rel-tablist", fake.body, { role: "tablist" });
  REL_ABAS.forEach(([nome], indice) => {
    const aba = no("button", `rel-aba-${nome}`, reais.get("rel-tablist"), { role: "tab", "aria-selected": String(indice === 0), "aria-controls": `rel-painel-${nome}`, tabindex: indice === 0 ? "0" : "-1" });
    if (REL_COM_CONTAGEM.includes(nome)) no("span", `rel-${nome}-contagem`, aba).hidden = true;
  });
  no("div", "cockpit-monthly-estado");
  const detalhes = no("div", "cockpit-monthly-details");
  REL_ABAS.forEach(([nome], indice) => { no("div", `rel-painel-${nome}`, detalhes, { role: "tabpanel" }).hidden = indice !== 0; });
  const visao = reais.get("rel-painel-visao");
  const atencao = no("section", "cockpit-monthly-attention", visao);
  atencao.hidden = true;
  no("h3", "cockpit-monthly-attention-title", atencao);
  const kpis = no("div", "cockpit-monthly-kpis", atencao);
  no("div", "cockpit-monthly-movimento", visao);
  // Como no partial: o cartão Chamados (F5) é estático e mora dentro da grade de "Precisa de atenção".
  const faixa = no("section", "cockpit-monthly-chamados", kpis);
  faixa.hidden = true;
  no("span", "cockpit-monthly-chamados-dados", faixa);
  no("button", "cockpit-monthly-chamados-ver", faixa);

  const permissivo = id => new Proxy({ id, hidden: true, open: false, dataset: {}, textContent: "", value: "", disabled: false }, {
    get(alvo, chave) {
      if (chave in alvo) return alvo[chave];
      if (chave === "isConnected") return true;
      if (chave === "classList") return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (chave === "getAttribute") return () => null;
      if (chave === "addEventListener") return (tipo, fn) => ouvintesElemento.push([id, tipo, fn]);
      if (chave === "querySelector" || chave === "closest") return () => null;
      if (chave === "querySelectorAll") return () => [];
      return () => {};
    },
    set(alvo, chave, valor) { alvo[chave] = valor; return true; },
  });
  global.document = {
    get activeElement() { return fake.activeElement; },
    getElementById: id => fake.getElementById(id) || (permissivos.has(id) ? permissivos.get(id) : permissivos.set(id, permissivo(id)).get(id)),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (tipo, fn) => ouvintesDocumento.push([tipo, fn]),
    createElement: tag => fake.createElement(tag),
    createElementNS: (ns, tag) => fake.createElementNS(ns, tag),
    createTextNode: texto => fake.createTextNode(texto),
    createDocumentFragment: () => fake.createElement("#fragment"),
  };
  const servidor = { relatorio: mes => relatorioExemplo(mes), tendencias: dias => ({ dias, inicio: "2026-10-28", data_corte: "2026-11-25", tempo_medio_os: { media_dias: 12.4, encerradas: 38, encerradas_sem_data: 0, media_dias_anterior: null, encerradas_anterior: 0 }, sem_acesso_7_dias: { pontos: [], historico_desde: null } }), sebrae: { importado: null, novos: null }, sebraeErro: null, pedidos: [], toasts: [] };
  const apiFetch = async url => {
    servidor.pedidos.push(url);
    if (url.startsWith("/api/sebrae/novos")) {
      if (servidor.sebraeErro) throw servidor.sebraeErro;
      return servidor.sebrae;
    }
    if (url.startsWith("/api/relatorio-mensal/tendencias")) return servidor.tendencias(Number(new URL(url, "http://local").searchParams.get("dias")));
    return servidor.relatorio(new URL(url, "http://local").searchParams.get("mes"));
  };
  const lojaRelatorio = criarLojaRelatorio();
  const api = criarFerramentasCockpit({ app: { apiFetch, showToast: (texto, tipo) => servidor.toasts.push([texto, tipo]) }, appState: {}, apiFetch, lojaRelatorio });
  const el = id => global.document.getElementById(id);
  // Números das sub-abas vêm da loja (relatorio-topo.tsx desenha): oculto = sem fonte; status ausente = neutro.
  const cont = nome => {
    const c = lojaRelatorio.ler().contagens?.[nome] ?? { texto: null, status: null };
    return { texto: c.texto, oculto: c.texto === null, status: c.status ?? undefined };
  };
  const aba = nome => reais.get(`rel-aba-${nome}`);
  const painel = nome => reais.get(`rel-painel-${nome}`);
  const esperar = () => new Promise(resolver => setImmediate(resolver));
  const dispara = (id, tipo, evento = {}) => ouvintesElemento.filter(([alvo, t]) => alvo === id && t === tipo).forEach(([, , fn]) => fn(evento));
  return {
    api, el, aba, painel, servidor, esperar, dispara, cont, lojaRelatorio,
    abrir: () => api.abrirPainelCockpit("relatorio"),
    mudarMes: async mes => {
      const entrada = global.document.getElementById("cockpit-monthly-month");
      entrada.value = mes;
      dispara("cockpit-monthly-month", "change", { currentTarget: entrada });
      await esperar();
    },
    emite: tipo => ouvintesDocumento.filter(([t]) => t === tipo).forEach(([, fn]) => fn({})),
    tecla: (nome, key) => {
      const evento = { type: "keydown", key, prevenido: false, preventDefault() { this.prevenido = true; } };
      aba(nome).dispatchEvent(evento);
      return evento;
    },
    visiveis: () => REL_ABAS.map(([nome]) => nome).filter(nome => !painel(nome).hidden),
    selecionada: () => REL_ABAS.map(([nome]) => nome).filter(nome => aba(nome).getAttribute("aria-selected") === "true"),
    tabindices: () => REL_ABAS.map(([nome]) => aba(nome).tabIndex),
  };
}

async function comRelatorio(corpo) {
  const ambiente = criarAmbienteRelatorio();
  try {
    await ambiente.abrir();
    await corpo(ambiente);
  } finally { delete global.document; }
}

const textoDe = no => (no.ownText || "") + no.children.map(textoDe).join("");

test("Relatório mensal (F8) carrega uma vez: voltar no mesmo mês não busca; OS ou painel novos recarregam sem limpar a tela", async () => {
  await comRelatorio(async ({ api, servidor, abrir, emite, el }) => {
    assert.ok(servidor.pedidos.some(url => url.startsWith("/api/relatorio-mensal/dados")));
    const voltar = async () => { servidor.pedidos.length = 0; await api.fecharPainelCockpit(); await abrir(); };
    await voltar();
    assert.deepEqual(servidor.pedidos, [], "mesmo mês, sem mudança: nada a buscar");
    await api.fecharPainelCockpit();
    emite("simpress:chamados-atualizados"); // OS importadas com o F8 fechado
    servidor.pedidos.length = 0;
    await abrir();
    assert.ok(servidor.pedidos.some(url => url.startsWith("/api/relatorio-mensal/dados")), "OS novas recarregam ao voltar");
    assert.equal(el("cockpit-monthly-attention").hidden, false, "recarga discreta: a tela não é limpa");
    await voltar();
    assert.deepEqual(servidor.pedidos, [], "depois da recarga, voltar de novo não busca");
    await api.fecharPainelCockpit();
    emite("simpress:painel-atualizado");
    servidor.pedidos.length = 0;
    await abrir();
    assert.ok(servidor.pedidos.some(url => url.startsWith("/api/relatorio-mensal/dados")), "painel com chave nova recarrega");
  });
});

test("Relatório mensal (F8): abre na Visão geral e preenche painéis, seções e contadores", async () => {
  await comRelatorio(async ({ el, aba, painel, visiveis, selecionada, tabindices, cont }) => {
    assert.deepEqual(visiveis(), ["visao"]);
    assert.deepEqual(selecionada(), ["visao"]);
    assert.deepEqual(tabindices(), [0, -1, -1, -1, -1]);
    assert.equal(el("cockpit-monthly-attention").hidden, false);
    // Cada seção continua descendente de #cockpit-monthly-details, com o id do título que os links usam.
    const secoes = el("cockpit-monthly-details").querySelectorAll("[data-rel-secao]");
    assert.deepEqual(secoes.map(secao => secao.dataset.relSecao).sort(), ["base", "movimento", "os", "sebrae"]);
    for (const nome of ["os", "sebrae", "base"]) {
      assert.equal(painel(nome).querySelectorAll(`[data-rel-secao="${nome}"]`).length, 1, `seção ${nome} no painel ${nome}`);
      assert.equal(painel(nome).querySelector(`[id="cockpit-monthly-${nome}-title"]`)?.tagName, "H3");
    }
    assert.equal(el("cockpit-monthly-movimento").querySelector('[data-rel-secao="movimento"]')?.tagName, "SECTION");
    // Contadores: o número da aba é o total da lista; OS com alerta, Chamados neutro.
    assert.deepEqual(["os", "sebrae"].map(nome => cont(nome).texto), ["3", "2"]);
    assert.deepEqual(["os", "sebrae"].map(nome => cont(nome).oculto), [false, false]);
    assert.deepEqual(["os", "sebrae"].map(nome => cont(nome).status), ["alerta", undefined]);
    assert.equal(aba("visao").tabIndex, 0);
  });
});

test("Relatório mensal (F8): as notas explicativas dos cartões ficam num ⓘ ligado por aria-describedby, não num parágrafo", async () => {
  await comRelatorio(async ({ el, painel }) => {
    const kpis = el("cockpit-monthly-kpis");
    const sebrae = painel("sebrae");
    const notas = [
      ["cockpit-monthly-pendentes-nota", "Criados até o corte e ainda sem conclusão ou entrega.", kpis],
      ["cockpit-monthly-sebrae-nota", "Contagem pelo Dashboard importado (abertura em P, encerramento em R), pelos chamados novos da busca e pelos finalizados pelo site.", sebrae],
    ];
    for (const [id, texto, area] of notas) {
      const balao = area.querySelector(`[id="${id}"]`);
      assert.ok(balao, `balão ${id}`);
      assert.equal(balao.getAttribute("role"), "tooltip");
      assert.equal(balao.textContent, texto);
      const gatilho = area.querySelector(`[aria-describedby="${id}"]`);
      assert.equal(gatilho?.tagName, "BUTTON", `gatilho de ${id}`);
    }
    // O parágrafo antigo não volta: só "Comparação usada" e "Mostrando X de Y" ficam como ck-rel__nota.
    const paragrafos = [...kpis.querySelectorAll("p.ck-rel__nota"), ...sebrae.querySelectorAll("p.ck-rel__nota")].map(textoDe);
    assert.ok(paragrafos.every(texto => !/Criados até o corte|Contagem pelo Dashboard|Datas ou vínculo/.test(texto)), paragrafos.join(" | "));
  });
});

test("Relatório mensal (F8): \"Fora das contagens\" leva a nota ao ⓘ e mantém o total e o botão na tela", async () => {
  const ambiente = criarAmbienteRelatorio();
  try {
    ambiente.servidor.relatorio = mes => {
      const base = relatorioExemplo(mes);
      return { ...base, os: { ...base.os, dados_insuficientes: [{ fonte: "OS Oracle", serie: "SN-9", identificadores: ["OS-9"], motivo: "Sem data" }] } };
    };
    await ambiente.abrir();
    const kpis = ambiente.el("cockpit-monthly-kpis");
    const balao = kpis.querySelector('[id="cockpit-monthly-fora-nota"]');
    assert.ok(balao, "balão cockpit-monthly-fora-nota");
    assert.equal(balao.getAttribute("role"), "tooltip");
    assert.equal(balao.textContent, "Datas ou vínculo insuficientes: não entram nos números do mês.");
    assert.equal(kpis.querySelector('[aria-describedby="cockpit-monthly-fora-nota"]')?.tagName, "BUTTON");
    const texto = textoDe(kpis);
    assert.match(texto, /1 registro/, "o total segue visível");
    assert.match(texto, /Mostrar registros/, "o botão de listar segue visível");
    assert.ok(kpis.querySelectorAll("p.ck-rel__nota").map(textoDe).every(nota => !/Datas ou vínculo/.test(nota)), "a nota não volta como parágrafo");
  } finally { delete global.document; }
});

test("Relatório mensal (F8): contador some sem a fonte e fica neutro com zero linhas", async () => {
  const ambiente = criarAmbienteRelatorio();
  try {
    ambiente.servidor.relatorio = mes => ({ ...relatorioExemplo(mes), os: {}, comparacao: { linhas: [] }, sebrae: { erro: "Dashboard ilegível." } });
    await ambiente.abrir();
    const { el } = ambiente;
    assert.equal(ambiente.cont("os").oculto, true, "OS sem linhas na resposta: oculto");
    assert.equal(ambiente.cont("os").texto, null);
    assert.equal(ambiente.cont("sebrae").oculto, true, "contagem do Sebrae com erro: oculto");
    // Sem números do Sebrae nem Dashboard, a faixa não inventa zeros.
    const faixa = textoDe(el("cockpit-monthly-chamados-dados"));
    assert.match(faixa, /Nenhum Dashboard importado\./);
    assert.doesNotMatch(faixa, /Abertos no mês|Finalizados|novos|antigos/);
    assert.equal(el("cockpit-monthly-chamados").hidden, false);
    // Fonte presente com zero linhas mostra 0, sem tom de alerta.
    ambiente.servidor.relatorio = mes => ({ ...relatorioExemplo(mes), os: { ...relatorioExemplo(mes).os, linhas: [] } });
    await ambiente.mudarMes("2026-10");
    assert.equal(ambiente.cont("os").oculto, false);
    assert.equal(ambiente.cont("os").texto, "0");
    assert.equal(ambiente.cont("os").status, undefined);
  } finally { delete global.document; }
});

test("Relatório mensal (F8): faixa Chamados (F5) da Visão geral mostra só os números que existem", async () => {
  const ambiente = criarAmbienteRelatorio();
  try {
    ambiente.servidor.sebrae = { importado: { abertos: [{ numero: "UTIC-2026-1" }, { numero: "linha:9" }], finalizados: [] }, novos: { formulario: [{ numero: "UTIC-2026-5" }] } };
    await ambiente.abrir();
    const faixa = textoDe(ambiente.el("cockpit-monthly-chamados-dados"));
    assert.match(faixa, /Abertos no mês2/);
    assert.match(faixa, /Finalizados1/);
    assert.match(faixa, /1 novos/);
    assert.match(faixa, /2 antigos/);
    assert.equal(ambiente.el("cockpit-monthly-chamados").hidden, false);
    // Falha só na situação atual: mantém a contagem do mês e omite os chips de novos e antigos.
    ambiente.servidor.sebraeErro = new Error("Falha no Sebrae.");
    await ambiente.mudarMes("2026-10");
    const semAtual = textoDe(ambiente.el("cockpit-monthly-chamados-dados"));
    assert.match(semAtual, /Abertos no mês2/);
    assert.doesNotMatch(semAtual, /novos|antigos/);
    // A prévia para a gestão segue montada com os mesmos números.
    assert.match(ambiente.el("cockpit-monthly-preview").textContent, /^Relatório mensal Simpress · mês 2026-10/);
  } finally { delete global.document; }
});

test("Relatório mensal (F8): clique, setas, Home e End trocam de aba com tabindex rotativo e painel visível", async () => {
  await comRelatorio(async ({ aba, tecla, visiveis, selecionada, tabindices }) => {
    aba("os").click();
    assert.deepEqual(visiveis(), ["os"]);
    assert.deepEqual(selecionada(), ["os"]);
    assert.deepEqual(tabindices(), [-1, 0, -1, -1, -1]);
    const direita = tecla("os", "ArrowRight");
    assert.equal(direita.prevenido, true);
    assert.deepEqual(selecionada(), ["sebrae"]);
    assert.deepEqual(visiveis(), ["sebrae"]);
    assert.deepEqual(tabindices(), [-1, -1, 0, -1, -1]);
    assert.equal(global.document.activeElement, aba("sebrae"), "a seta leva o foco para a aba nova");
    tecla("sebrae", "ArrowLeft");
    assert.deepEqual(selecionada(), ["os"]);
    tecla("os", "End");
    assert.deepEqual(selecionada(), ["tendencias"]);
    assert.equal(global.document.activeElement, aba("tendencias"));
    tecla("tendencias", "ArrowRight");
    assert.deepEqual(selecionada(), ["visao"], "ArrowRight na última volta para a primeira");
    tecla("visao", "ArrowLeft");
    assert.deepEqual(selecionada(), ["tendencias"], "ArrowLeft na primeira vai para a última");
    tecla("tendencias", "Home");
    assert.deepEqual(selecionada(), ["visao"]);
    assert.deepEqual(visiveis(), ["visao"]);
    const outra = tecla("visao", "a");
    assert.equal(outra.prevenido, false, "tecla fora do conjunto não é consumida");
    assert.deepEqual(selecionada(), ["visao"]);
  });
});

test("Relatório mensal (F8): Tendências carrega na primeira abertura, troca de período recarrega e trocar o mês não busca de novo", async () => {
  await comRelatorio(async ({ aba, el, painel, servidor, esperar, mudarMes }) => {
    const buscas = () => servidor.pedidos.filter(url => url.startsWith("/api/relatorio-mensal/tendencias"));
    assert.deepEqual(buscas(), [], "nada é buscado antes de abrir a aba");
    aba("tendencias").click();
    await esperar();
    assert.deepEqual(buscas(), ["/api/relatorio-mensal/tendencias?dias=30"]);
    assert.match(textoDe(painel("tendencias")), /Tempo médio das OS.*12,4 dias.*Sem dados suficientes nos últimos 30 dias\.Menos de 2 atualizações/);
    aba("visao").click();
    aba("tendencias").click();
    await mudarMes("2026-10");
    assert.equal(buscas().length, 1, "voltar à aba e trocar o mês não recarrega");
    painel("tendencias").querySelector('[data-rel-periodo="90"]').click();
    await esperar();
    assert.equal(buscas().at(-1), "/api/relatorio-mensal/tendencias?dias=90");
    assert.equal(painel("tendencias").querySelector('[data-rel-periodo="90"]').getAttribute("aria-pressed"), "true");
    assert.ok(el("rel-tend-tempo"));
  });
});

test("Relatório mensal (F8): Tendências tenta de novo depois de erro (reabrir a aba e clicar no período ativo)", async () => {
  await comRelatorio(async ({ aba, painel, servidor, esperar }) => {
    const buscas = () => servidor.pedidos.filter(url => url.startsWith("/api/relatorio-mensal/tendencias"));
    const normal = servidor.tendencias;
    servidor.tendencias = () => { throw new Error("503 momentâneo"); };
    aba("tendencias").click();
    await esperar();
    assert.match(textoDe(painel("tendencias")), /503 momentâneo/);
    aba("visao").click();
    servidor.tendencias = normal;
    aba("tendencias").click(); // reabrir sem dado bom busca de novo
    await esperar();
    assert.equal(buscas().length, 2);
    assert.match(textoDe(painel("tendencias")), /Tempo médio das OS.*12,4 dias/);
    servidor.tendencias = () => { throw new Error("503 de novo"); };
    painel("tendencias").querySelector('[data-rel-periodo="90"]').click();
    await esperar();
    assert.match(textoDe(painel("tendencias")), /503 de novo/);
    servidor.tendencias = normal;
    painel("tendencias").querySelector('[data-rel-periodo="90"]').click(); // período ativo, último estado erro: recarrega
    await esperar();
    assert.equal(buscas().length, 4);
    assert.equal(buscas().at(-1), "/api/relatorio-mensal/tendencias?dias=90");
    assert.match(textoDe(painel("tendencias")), /Tempo médio das OS.*12,4 dias/);
    painel("tendencias").querySelector('[data-rel-periodo="90"]').click(); // com dado bom, o clique repetido não busca
    await esperar();
    assert.equal(buscas().length, 4);
  });
});

test("Relatório mensal (F8): Tendências descarta resposta antiga (30 chegando depois de 90)", async () => {
  await comRelatorio(async ({ aba, painel, servidor, esperar }) => {
    const normal = servidor.tendencias;
    const pendentes = {};
    servidor.tendencias = dias => new Promise(resolver => { pendentes[dias] = () => resolver(normal(dias)); });
    aba("tendencias").click();
    await esperar();
    painel("tendencias").querySelector('[data-rel-periodo="90"]').click();
    await esperar();
    pendentes[90]();
    await esperar();
    pendentes[30](); // a resposta de 30 chega por último
    await esperar();
    const texto = textoDe(painel("tendencias"));
    assert.match(texto, /Tempo médio das OS/);
    assert.doesNotMatch(texto, /últimos 30 dias/);
    assert.match(texto, /últimos 90 dias/);
  });
});

test("Relatório mensal (F8): recarga com a aba à vista mantém os cartões (sem Carregando…) e troca de período mostra Carregando…", async () => {
  await comRelatorio(async ({ aba, painel, servidor, esperar, emite }) => {
    const normal = servidor.tendencias;
    aba("tendencias").click();
    await esperar();
    assert.match(textoDe(painel("tendencias")), /12,4 dias/);
    let liberar;
    servidor.tendencias = dias => new Promise(resolver => { liberar = () => resolver({ ...normal(dias), tempo_medio_os: { ...normal(dias).tempo_medio_os, media_dias: 7.5 } }); });
    emite("simpress:chamados-atualizados");
    await esperar();
    assert.doesNotMatch(textoDe(painel("tendencias")), /Carregando tendências/);
    assert.match(textoDe(painel("tendencias")), /12,4 dias/, "cartões antigos ficam enquanto a resposta está pendente");
    liberar();
    await esperar();
    assert.match(textoDe(painel("tendencias")), /7,5 dias/);
    painel("tendencias").querySelector('[data-rel-periodo="90"]').click();
    await esperar();
    assert.match(textoDe(painel("tendencias")), /Carregando tendências/, "troca de período mostra Carregando…");
    liberar();
    await esperar();
    assert.doesNotMatch(textoDe(painel("tendencias")), /Carregando tendências/);
  });
});

test("Relatório mensal (F8): OS importadas marcam as Tendências como velhas; recarregam na próxima abertura ou já, se a aba está à vista", async () => {
  await comRelatorio(async ({ aba, servidor, esperar, emite }) => {
    const buscas = () => servidor.pedidos.filter(url => url.startsWith("/api/relatorio-mensal/tendencias"));
    aba("tendencias").click();
    await esperar();
    assert.equal(buscas().length, 1);
    aba("visao").click();
    emite("simpress:chamados-atualizados");
    await esperar();
    assert.equal(buscas().length, 1, "com a aba fora de vista, só marca");
    aba("tendencias").click();
    await esperar();
    assert.equal(buscas().length, 2, "a próxima abertura recarrega");
    emite("simpress:chamados-atualizados");
    await esperar();
    assert.equal(buscas().length, 3, "com a aba à vista, recarrega já");
    aba("visao").click();
    aba("tendencias").click();
    await esperar();
    assert.equal(buscas().length, 3, "sem nova mudança, reabrir não busca");
  });
});

test("Relatório mensal (F8): Ver lista e Ver chamados trocam a aba antes de focar o título", async () => {
  await comRelatorio(async ({ el, painel, visiveis, selecionada }) => {
    const botoes = el("cockpit-monthly-kpis").querySelectorAll("button");
    const botao = rotulo => botoes.find(item => item.getAttribute("aria-label") === rotulo);
    // Foco em painel hidden não pega (activeElement volta ao body): se a aba trocasse depois, o foco falharia.
    botao("Ver lista de OS e pedidos pendentes").click();
    assert.deepEqual(visiveis(), ["os"]);
    assert.deepEqual(selecionada(), ["os"]);
    assert.equal(painel("os").querySelector('[data-rel-filtro="pendentes"]').getAttribute("aria-pressed"), "true", "a lista de OS já vem filtrada por pendentes");
    assert.equal(global.document.activeElement, el("cockpit-monthly-os-title"));
    el("rel-aba-visao").click();
    el("cockpit-monthly-chamados-ver").click();
    assert.deepEqual(visiveis(), ["sebrae"]);
    assert.deepEqual(selecionada(), ["sebrae"]);
    assert.equal(global.document.activeElement, el("cockpit-monthly-sebrae-title"));
  });
});

test("Relatório mensal (F8): a aba escolhida sobrevive à recarga quieta e à troca de mês, e os contadores acompanham", async () => {
  await comRelatorio(async ({ aba, el, servidor, visiveis, selecionada, tabindices, emite, esperar, mudarMes, cont }) => {
    aba("sebrae").click();
    servidor.relatorio = mes => relatorioExemplo(mes, { os: 5, sebrae: 1 });
    emite("simpress:chamados-atualizados");
    await esperar();
    assert.deepEqual(visiveis(), ["sebrae"], "recarga quieta mantém a aba");
    assert.deepEqual(selecionada(), ["sebrae"]);
    assert.deepEqual(tabindices(), [-1, -1, 0, -1, -1]);
    assert.deepEqual(["os", "sebrae"].map(nome => cont(nome).texto), ["5", "1"], "o contador é atualizado também na recarga quieta");
    servidor.relatorio = mes => relatorioExemplo(mes, { os: 0, sebrae: 7 });
    await mudarMes("2026-10");
    assert.ok(servidor.pedidos.some(url => url.includes("mes=2026-10")));
    assert.deepEqual(visiveis(), ["sebrae"], "troca de mês mantém a aba");
    assert.deepEqual(selecionada(), ["sebrae"]);
    assert.deepEqual(["os", "sebrae"].map(nome => cont(nome).texto), ["0", "7"]);
    assert.deepEqual(["os", "sebrae"].map(nome => cont(nome).status), [undefined, undefined], "zero linhas perde o tom de alerta");
    assert.equal(el("cockpit-monthly-sebrae-title").tagName, "H3");
  });
});

test("Relatório mensal (F8): carregando e erro vão para #cockpit-monthly-estado e o invólucro nunca é esvaziado", async () => {
  await comRelatorio(async ({ aba, el, painel, servidor, visiveis, esperar, mudarMes, cont }) => {
    const detalhes = el("cockpit-monthly-details");
    const filhos = [...detalhes.children];
    const trocas = [];
    detalhes.replaceChildren = (...nos) => trocas.push(nos);
    const mesmosFilhos = () => {
      assert.equal(detalhes.children.length, filhos.length);
      detalhes.children.forEach((filho, i) => assert.equal(filho, filhos[i], `painel ${i} é o mesmo nó`));
    };
    aba("os").click();

    let liberar;
    servidor.relatorio = () => new Promise(resolver => { liberar = resolver; });
    await mudarMes("2026-10");
    assert.match(el("cockpit-monthly-estado").textContent, /Carregando/);
    mesmosFilhos();
    assert.equal(painel("os").children.length, 0, "os painéis são esvaziados, não o invólucro");
    assert.equal(cont("os").oculto, true, "contadores somem enquanto carrega");
    assert.equal(el("cockpit-monthly-chamados").hidden, true);
    assert.equal(el("cockpit-monthly-attention").hidden, true);
    liberar(relatorioExemplo("2026-10"));
    await esperar();
    assert.equal(el("cockpit-monthly-estado").children.length, 0, "o carregando sai quando o relatório chega");
    mesmosFilhos();
    assert.equal(painel("os").querySelectorAll("[data-rel-secao]").length, 1);
    assert.deepEqual(visiveis(), ["os"]);

    servidor.relatorio = () => { throw new Error("Falha de teste."); };
    await mudarMes("2026-09");
    assert.equal(el("cockpit-monthly-estado").textContent, "Falha de teste.");
    assert.equal(el("cockpit-monthly-status").textContent, "Falha de teste.", "o status segue só para leitor de tela");
    assert.deepEqual(servidor.toasts.at(-1), ["Falha de teste.", "error"], "a falha também vira toast");
    mesmosFilhos();
    assert.deepEqual(visiveis(), ["os"], "o erro não muda a aba");
    assert.equal(cont("os").oculto, true);
    assert.equal(trocas.length, 0, "replaceChildren nunca foi chamado no invólucro");
  });
});

// ---------- Links de lembrete: abrirReferenciaLembrete abre a mesma janela, só com GETs existentes ----------

// Ambiente da janela com respostas falsas: cartoes = { "UTIC-...": { os, serie } } (o que o F5 devolve); vinculos/sebrae = respostas dos GETs.
function ambienteReferencia({ cartoes = {}, vinculos = [], sebrae = {}, falhaVinculos = false, falhaSebrae = false } = {}) {
  const chamadasApi = [];
  const pedidosCartao = [];
  const apiFetch = async url => {
    chamadasApi.push(url);
    if (url === "/api/operacoes/chamados/vinculos-os") { if (falhaVinculos) throw new Error("falhou"); return { vinculos }; }
    if (url === "/api/sebrae/novos") { if (falhaSebrae) throw new Error("falhou"); return sebrae; }
    throw new Error(`GET inesperado: ${url}`);
  };
  const cartaoDe = chave => (cartoes[chave] ? { dataset: { os: cartoes[chave].os || "", serie: cartoes[chave].serie || "" } } : null);
  const ambiente = criarAmbientePaineis({
    apiFetch,
    appExtra: {
      abrirModalAcessivel() {},
      fecharModalAcessivel() {},
      cartaoChamadoSebraeLeitura: async chave => { pedidosCartao.push(chave); return cartaoDe(chave); },
    },
  });
  const montadas = [];
  paineisDadosFalso = {
    montarTabelaOs: (host, opcoes) => { montadas.push(opcoes); return { querySelector: () => null }; },
    filtrarTabelaOs() {}, atualizarTabelaOs: async () => {},
  };
  const conteudo = id => { const lista = []; ambiente.el(id).replaceChildren = (...nos) => lista.push(nos); return lista; };
  const noChamado = conteudo("chamado-os-janela-chamado");
  const noOs = conteudo("chamado-os-janela-os");
  const textos = lista => lista.at(-1).map(no => no.textContent);
  const limpar = () => { delete global.document; paineisDadosFalso = undefined; };
  return { ...ambiente, chamadasApi, pedidosCartao, montadas, noChamado, noOs, textos, limpar };
}

const vinculo = (os, chamado, extra = {}) => ({ fonte: "simpress", serie: "SN-1", os, chamado, ...extra });

test("lembrete, chamado com OS no cartão: abre cartão e a OS do cartão, sem consultar os vínculos", async () => {
  const a = ambienteReferencia({ cartoes: { "UTIC-2026-0833": { os: "1234567", serie: "SN-9" } } });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "chamado", numero: "UTIC-2026-0833" }, { isConnected: true });
    assert.deepEqual(a.pedidosCartao, ["UTIC-2026-0833"]);
    assert.deepEqual(a.chamadasApi, [], "a OS do cartão vence: nenhum GET");
    assert.deepEqual(a.montadas.at(-1).soOs, { serie: "SN-9", os: "1234567", chamado: "UTIC-2026-0833", lembrete: true });
    assert.equal(a.el("chamado-os-janela-f6").hidden, false);
  } finally { a.limpar(); }
});

test("lembrete, chamado sem OS no cartão: usa o vínculo salvo pelo chamado exato e respeita a prioridade", async () => {
  const a = ambienteReferencia({
    cartoes: { "UTIC-2026-0833": {} },
    vinculos: [
      vinculo("1111111", "UTIC-2026-0833", { origem: "dashboard" }),
      vinculo("2222222", "UTIC-2026-0833", { origem: "finalizacao" }),
      vinculo("3333333", "UTIC-2026-083"),
    ],
  });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "chamado", numero: "UTIC-2026-0833" });
    assert.deepEqual(a.chamadasApi, ["/api/operacoes/chamados/vinculos-os"]);
    assert.deepEqual(a.montadas.at(-1).soOs, { serie: "SN-1", os: "2222222", chamado: "UTIC-2026-0833", lembrete: true }, "finalizacao vence dashboard; UTIC-2026-083 não casa");
  } finally { a.limpar(); }
});

test("lembrete, cartão do F5 com OS \"—\": trata como sem OS, usa o vínculo e não leva a série do cartão", async () => {
  const a = ambienteReferencia({
    cartoes: { "UTIC-2026-0833": { os: "—", serie: "SN-CARTAO" } },
    vinculos: [vinculo("2222222", "UTIC-2026-0833", { serie: "" })],
  });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "chamado", numero: "UTIC-2026-0833" });
    assert.deepEqual(a.textos(a.noOs.slice(0, 1)), ["Carregando…"], "lado da OS começa com Carregando…");
    assert.deepEqual(a.chamadasApi, ["/api/operacoes/chamados/vinculos-os"]);
    assert.deepEqual(a.montadas.at(-1).soOs, { serie: "", os: "2222222", chamado: "UTIC-2026-0833", lembrete: true });
    assert.deepEqual(a.noOs.at(-1), [], "o Carregando… sai antes de a tabela da OS ser montada");
  } finally { a.limpar(); }
});

test("lembrete, chamado com duas OS na mesma prioridade: não escolhe e avisa à direita", async () => {
  const a = ambienteReferencia({ cartoes: { "UTIC-2026-1": {} }, vinculos: [vinculo("2222222", "UTIC-2026-1"), vinculo("1111111", "UTIC-2026-1")] });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "chamado", numero: "UTIC-2026-1" });
    assert.deepEqual(a.textos(a.noOs), ["Mais de uma OS ligada a este chamado (1111111, 2222222). Abra pela aba OS (F6)."]);
    assert.equal(a.montadas.length, 0);
    assert.equal(a.el("chamado-os-janela-f6").hidden, true);
  } finally { a.limpar(); }
});

test("lembrete, chamado sem OS em lugar nenhum: frase de sempre; chamado inexistente: só o aviso à esquerda", async () => {
  const a = ambienteReferencia({ cartoes: { "UTIC-2026-1": {} }, vinculos: [vinculo("1111111", "UTIC-2026-2")] });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "chamado", numero: "UTIC-2026-1" });
    assert.deepEqual(a.textos(a.noOs), ["Nenhuma OS vinculada por série na importação atual."]);
    assert.equal(a.montadas.length, 0);

    await a.api.abrirReferenciaLembrete({ tipo: "chamado", numero: "UTIC-2026-9999" });
    assert.deepEqual(a.textos(a.noChamado), ["Chamado não encontrado na aba Chamados (F5)."]);
    assert.deepEqual(a.noOs.at(-1), [], "lado da OS fica vazio (o CSS o esconde)");
    assert.equal(a.montadas.length, 0);
  } finally { a.limpar(); }
});

test("lembrete, chamado ausente do F5 mas com vínculo: mostra o aviso do chamado e a OS ligada", async () => {
  const a = ambienteReferencia({ vinculos: [vinculo("2222222", "UTIC-2026-7")] });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "chamado", numero: "UTIC-2026-7" });
    assert.deepEqual(a.textos(a.noChamado), ["Chamado não encontrado na aba Chamados (F5)."]);
    assert.equal(a.montadas.at(-1).soOs.os, "2222222");
  } finally { a.limpar(); }
});

test("lembrete, chamado com a leitura de vínculos falhando: não quebra e cai na frase de sempre", async () => {
  const a = ambienteReferencia({ cartoes: { "UTIC-2026-1": {} }, falhaVinculos: true });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "chamado", numero: "UTIC-2026-1" });
    assert.deepEqual(a.textos(a.noOs), ["Nenhuma OS vinculada por série na importação atual."]);
  } finally { a.limpar(); }
});

test("lembrete, OS ligada a um chamado: abre o cartão desse chamado e só essa OS", async () => {
  const a = ambienteReferencia({ cartoes: { "UTIC-2026-0833": { os: "1234567", serie: "SN-1" } }, vinculos: [vinculo("1234567", "utic-2026-0833")] });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "os", numero: "1234567" }, { isConnected: true });
    assert.deepEqual([...a.chamadasApi].sort(), ["/api/operacoes/chamados/vinculos-os", "/api/sebrae/novos"]);
    assert.deepEqual(a.pedidosCartao, ["UTIC-2026-0833"]);
    assert.deepEqual(a.montadas.at(-1).soOs, { serie: "SN-1", os: "1234567", chamado: "UTIC-2026-0833", lembrete: true });
  } finally { a.limpar(); }
});

test("lembrete, OS que só o F5 liga a um chamado: usa o F5 em aberto", async () => {
  const sebrae = { novos: { formulario: [{ numero: "UTIC-2026-5", linha: { E: "5555555", K: "SN-5" } }] } };
  const a = ambienteReferencia({ cartoes: { "UTIC-2026-5": { os: "5555555", serie: "SN-5" } }, sebrae });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "os", numero: "5555555" });
    assert.deepEqual(a.pedidosCartao, ["UTIC-2026-5"]);
    assert.deepEqual(a.montadas.at(-1).soOs, { serie: "SN-5", os: "5555555", chamado: "UTIC-2026-5", lembrete: true });
  } finally { a.limpar(); }
});

test("lembrete, OS sem chamado (inclusive com as duas leituras falhando): só a OS, sem série e sem cartão", async () => {
  for (const falhas of [{}, { falhaVinculos: true, falhaSebrae: true }]) {
    const a = ambienteReferencia(falhas);
    try {
      await a.api.abrirReferenciaLembrete({ tipo: "os", numero: "7654321" });
      assert.deepEqual(a.pedidosCartao, []);
      assert.deepEqual(a.noChamado.at(-1), [], "lado do chamado fica vazio (o CSS o esconde)");
      assert.deepEqual(a.montadas.at(-1).soOs, { serie: "", os: "7654321", chamado: "", lembrete: true });
      assert.equal(a.el("chamado-os-janela-f6").hidden, false);
    } finally { a.limpar(); }
  }
});

test("lembrete, OS ligada a mais de um chamado: abre só a OS e avisa à esquerda", async () => {
  const a = ambienteReferencia({ vinculos: [vinculo("1234567", "UTIC-2026-9"), vinculo("1234567", "UTIC-2026-2")] });
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "os", numero: "1234567" });
    assert.deepEqual(a.pedidosCartao, []);
    assert.deepEqual(a.textos(a.noChamado), ["OS ligada a mais de um chamado (UTIC-2026-2, UTIC-2026-9)."]);
    assert.equal(a.montadas.at(-1).soOs.os, "1234567");
  } finally { a.limpar(); }
});

test("lembrete: tipo desconhecido ou número vazio não abre nada", async () => {
  const a = ambienteReferencia();
  try {
    await a.api.abrirReferenciaLembrete({ tipo: "x", numero: "1" });
    await a.api.abrirReferenciaLembrete({ tipo: "os", numero: "" });
    await a.api.abrirReferenciaLembrete();
    assert.deepEqual([a.chamadasApi, a.pedidosCartao, a.montadas], [[], [], []]);
  } finally { a.limpar(); }
});

test("lembrete: pedido antigo que termina depois de um novo não sobrescreve a janela", async () => {
  let liberar;
  const a = ambienteReferencia({ cartoes: { "UTIC-2026-2": { os: "2222222", serie: "SN-2" } } });
  try {
    // O primeiro pedido espera no resolver; o segundo (chamado com OS no cartão) termina antes.
    const lento = a.api.abrirJanelaChamadoOs({ os: "1111111", resolver: () => new Promise(resolve => { liberar = resolve; }) });
    await a.api.abrirJanelaChamadoOs({ chamado: "UTIC-2026-2" });
    liberar({ chamado: "UTIC-2026-1" });
    await lento;
    assert.deepEqual(a.pedidosCartao, ["UTIC-2026-2"], "o pedido antigo parou antes de pedir o cartão");
    assert.equal(a.montadas.length, 1);
    assert.equal(a.montadas[0].soOs.os, "2222222");
  } finally { a.limpar(); }
});

test("lembrete: ao fechar, o foco volta ao link equivalente quando a lista se redesenhou", async () => {
  const a = ambienteReferencia();
  try {
    const args = JSON.stringify([{ tipo: "os", numero: "7654321" }, "$this"]);
    const antigo = { isConnected: false, matches: seletor => seletor === ".lembretes__ref", getAttribute: nome => (nome === "data-args" ? args : null) };
    const focados = [];
    const novo = { getAttribute: nome => (nome === "data-args" ? args : null), focus: () => focados.push("novo") };
    const outro = { getAttribute: () => "[]", focus: () => focados.push("outro") };
    const consultas = [];
    global.document.querySelectorAll = seletor => { consultas.push(seletor); return [outro, novo]; };
    await a.api.abrirReferenciaLembrete({ tipo: "os", numero: "7654321" }, antigo);
    a.api.fecharJanelaChamadoOs();
    assert.deepEqual(consultas, ["button.lembretes__ref"]);
    assert.deepEqual(focados, ["novo"]);
  } finally { a.limpar(); }
});

test("loja da triagem: ocultar mantém o último conteúdo, desenho real recria (versao) e o clique marca o grupo", async () => {
  const ambiente = criarAmbientePaineis({ appExtra: { grupoTriagemChamado: registro => registro.grupo } });
  const { dispara, lojaOs } = ambiente;
  try {
    assert.deepEqual([lojaOs.ler().oculta, lojaOs.ler().triagem, lojaOs.ler().versao, lojaOs.ler().kpis, lojaOs.ler().abas], [null, null, 0, null, null], "nada tocado antes da primeira carga");
    const { opcoes } = await abrirOsComTabelaFalsa(ambiente);
    opcoes.aoContarSituacao({ os: 2, chamados: [{ serie: "A", relacao: "conferida", grupo: "atrasados" }] });
    const desenhada = lojaOs.ler();
    assert.equal([desenhada.oculta, desenhada.versao].join(), "false,1");
    assert.deepEqual(desenhada.triagem.botoes.map(b => [b.chave, b.status, b.pressionado, b.valor]), [["ativos", "", false, "1"], ["atrasados", "alerta", false, "1"], ["sem_data", "alerta", false, "0"], ["em_dia", "ok", false, "0"]]);
    assert.equal(desenhada.triagem.resumo, "1 de 1 séries com chamado aberto no Oracle · 0 sem chamado aberto ", "o espaço final antes do ⓘ é preservado");

    dispara("cockpit-tickets-triage", "click", { target: { closest: () => ({ dataset: { triagem: "atrasados" } }) } });
    assert.equal(lojaOs.ler().versao, 2, "clicar redesenha (nós novos, como o replaceChildren)");
    assert.equal(lojaOs.ler().triagem.botoes.find(b => b.chave === "atrasados").pressionado, true);

    opcoes.aoContarSituacao({ os: 0, chamados: [] });
    assert.equal(lojaOs.ler().oculta, true);
    assert.equal(lojaOs.ler().versao, 2, "ocultar não conta como desenho");
    assert.equal(lojaOs.ler().triagem.botoes.length, 4, "os botões antigos ficam, só escondidos");
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

test("loja dos apelidos: KPIs, vazio, filtro sem achado, grupos, carregar mais, versao e erro do GET", async () => {
  const evento = (i, extra = {}) => ({ id: `e${i}`, tipo: "apelido", serial: `S${i}`, horario: new Date(2026, 10, 11, 9, 30).toISOString(), valor_anterior: "a", valor_novo: "b", ...extra });
  let eventos = [];
  let falha = null;
  const apiFetch = async url => { if (falha) throw falha; return url.includes("historico-alteracoes") ? { eventos } : {}; };
  const lojaApelidos = require("../../frontend/src/paineis/ferramentas-cockpit/apelidos-loja.ts").criarLojaApelidos();
  const abrir = async (tipo = "todos") => {
    const ambiente = criarAmbientePaineis({ apiFetch, appExtra: { ultimoRegistroPorCampo: () => new Map(), acoesEventoHistorico: evento => ({ desfazer: evento.tipo === "aviso_endpoint", excluir: false }) }, contextExtra: { lojaApelidos } });
    // O DOM permissivo devolveria funções (verdadeiras): fixa os filtros como o partial os entrega.
    ambiente.el("cockpit-alias-search").value = "";
    ambiente.el("cockpit-alias-type").value = tipo;
    ambiente.el("cockpit-alias-actions-only").checked = false;
    await ambiente.api.abrirPainelCockpit("apelidos");
    return ambiente;
  };
  try {
    assert.deepEqual([lojaApelidos.ler().kpis, lojaApelidos.ler().lista, lojaApelidos.ler().versao], [null, null, 0]);
    await abrir();
    assert.deepEqual(lojaApelidos.ler().lista, { tipo: "vazio", texto: "O histórico não contém alterações." });
    assert.equal(lojaApelidos.ler().versao, 2, "carregando + vazio");
    assert.equal(lojaApelidos.ler().kpis.length, 2);

    eventos = Array.from({ length: 51 }, (_, i) => evento(i));
    await abrir();
    const lista = lojaApelidos.ler().lista;
    assert.equal(lista.tipo, "grupos");
    assert.equal(typeof lista.aoCarregarMais, "function", "mais de 50: tem Carregar mais");
    assert.equal(lista.grupos[0].total, 51);
    assert.equal(lista.grupos[0].linhas.length, 50);
    assert.deepEqual(lista.grupos[0].linhas.map(l => l.pressionado).slice(0, 2), [true, false]);
    assert.deepEqual(lista.grupos[0].linhas[0].mudanca, { antes: "a", depois: "b" });
    const antes = lojaApelidos.ler().versao;
    lista.grupos[0].linhas[1].aoClicar();
    assert.equal(lojaApelidos.ler().versao, antes + 1, "clicar redesenha");
    assert.equal(lojaApelidos.ler().lista.grupos[0].linhas[1].pressionado, true);

    eventos = [evento(1), evento(2, { tipo: "aviso_endpoint", motivo: "m" })];
    await abrir();
    const poucos = lojaApelidos.ler().lista;
    assert.equal(poucos.aoCarregarMais, null, "até 50: sem Carregar mais");
    assert.equal(poucos.grupos[0].complemento, "alterações");
    assert.equal(poucos.grupos[0].linhas.find(l => l.tipo === "aviso_endpoint").mudanca.aviso, "m · a");

    await abrir("usuario");
    assert.deepEqual(lojaApelidos.ler().lista, { tipo: "vazio", texto: "Nenhuma alteração corresponde aos filtros." });
    assert.equal(poucos.grupos[0].linhas.find(l => l.tipo === "aviso_endpoint").acao, true);

    falha = new Error("GET caiu");
    await abrir();
    assert.deepEqual(lojaApelidos.ler().lista, { tipo: "erro", texto: "GET caiu" });
  } finally { delete global.document; paineisDadosFalso = undefined; }
});

test("Relatório mensal (F8): pílulas dos meses e selo do período vão para a loja (relatorio-topo.tsx desenha)", async () => {
  await comRelatorio(async ({ el, lojaRelatorio, servidor, esperar }) => {
    const { pilulas, selo, versao } = lojaRelatorio.ler();
    assert.equal(pilulas.length, 3, "três meses recentes");
    assert.ok(versao >= 1);
    const hoje = new Intl.DateTimeFormat("pt-BR").format(new Date());
    assert.match(pilulas[0].rotulo, new RegExp(` · Parcial até ${hoje.replace(/\//g, "\\/")}$`), "o mês atual é parcial até hoje");
    pilulas.slice(1).forEach(p => assert.match(p.rotulo, / · Mês encerrado$/));
    assert.deepEqual(pilulas.map(p => p.pressionado), pilulas.map(p => p.chave === el("cockpit-monthly-month").value), "só o mês escolhido fica pressionado");
    assert.ok(pilulas.every(p => /^\p{Lu}/u.test(p.texto) && !/\d/.test(p.texto)), "visível só o nome do mês, com maiúscula");
    assert.deepEqual([selo.oculto, selo.status], [false, ""], "mês encerrado: selo visível e data-status vazio");

    // Clicar numa pílula: troca o mês, redesenha as pílulas (versão nova) e esconde o selo enquanto carrega.
    let liberar;
    const original = servidor.relatorio;
    servidor.relatorio = mes => new Promise(resolver => { liberar = () => resolver({ ...relatorioExemplo(mes), mes: { ...relatorioExemplo(mes).mes, parcial: true } }); });
    const alvo = pilulas[1];
    alvo.aoClicar();
    const durante = lojaRelatorio.ler();
    assert.equal(el("cockpit-monthly-month").value, alvo.chave);
    assert.equal(durante.versao, versao + 2, "clicar redesenha as pílulas (no clique e ao carregar, como na main)");
    assert.deepEqual(durante.pilulas.map(p => p.pressionado), durante.pilulas.map(p => p.chave === alvo.chave));
    assert.deepEqual(durante.selo, { ...selo, oculto: true }, "carregando: só esconde; texto e status do mês anterior ficam");
    liberar();
    await esperar(); await esperar();
    assert.deepEqual([lojaRelatorio.ler().selo.oculto, lojaRelatorio.ler().selo.status], [false, "info"], "mês parcial: selo com data-status info");
    servidor.relatorio = original;
  });
});
