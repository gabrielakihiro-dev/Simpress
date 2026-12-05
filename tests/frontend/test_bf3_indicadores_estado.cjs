// Estatísticas e disponibilidade da Home com apiFetch injetado: 409 mantém os números, resposta antiga é ignorada.
const assert = require("node:assert/strict");
const test = require("node:test");

const { criarIndicadoresHome } = require("../../frontend/src/paineis/indicadores-home/estado.ts");
const transferUtils = require("../../frontend/src/comum/transfer-utils.ts");
const { criarLojaIndicadores } = require("../../frontend/src/paineis/indicadores-home/lojas.ts");
const { createFakeDocument } = require("./support/fake-dom.cjs");

function montarPagina() {
  const doc = createFakeDocument();
  const nos = {};
  for (const [tag, id] of [
    ["details", "readiness-panel"], ["span", "readiness-summary"], ["span", "readiness-summary-short"],
    ["ul", "readiness-details-content"], ["span", "stat-equipamentos"], ["span", "stat-base-dot"],
    ["span", "stat-equipamentos-rotulo"], ["span", "stat-unidades"],
  ]) {
    nos[id] = doc.createElement(tag);
    nos[id].setAttribute("id", id);
    doc.body.appendChild(nos[id]);
  }
  return { doc, nos };
}

function comPagina(corpo) {
  return async () => {
    const { doc, nos } = montarPagina();
    const anterior = global.document;
    const avisos = [];
    const avisoOriginal = console.warn;
    global.document = doc;
    console.warn = (...argumentos) => avisos.push(argumentos);
    try {
      await corpo({ nos, avisos });
    } finally {
      global.document = anterior;
      console.warn = avisoOriginal;
    }
  };
}

const criar = (apiFetch, extra = {}) => criarIndicadoresHome({
  app: {}, transferUtils, motion: null, dom: { pluralize: n => `${n} equipamentos` }, apiFetch, ...extra,
});
const erroApi = status => Object.assign(new Error(`HTTP ${status}`), { status });

test("estatísticas: 409 de importação em andamento mantém os últimos números", comPagina(async ({ nos, avisos }) => {
  const respostas = [{ total_equipamentos: 20, total_unidades: 3, base_importada: true }, erroApi(409)];
  const chamadas = [];
  const acoes = criar(async (url, opcoes) => {
    chamadas.push({ url, signal: opcoes.signal });
    const resposta = respostas.shift();
    if (resposta instanceof Error) throw resposta;
    return resposta;
  });
  await acoes.carregarEstatisticas();
  assert.equal(nos["stat-equipamentos"].textContent, "20");
  assert.equal(nos["stat-base-dot"].dataset.state, "ready");
  await acoes.carregarEstatisticas();
  assert.equal(nos["stat-equipamentos"].textContent, "20");
  assert.equal(nos["stat-unidades"].textContent, "3");
  assert.equal(nos["stat-base-dot"].dataset.state, "ready");
  assert.deepEqual(avisos, []);
  assert.deepEqual(chamadas.map(chamada => chamada.url), ["/api/stats", "/api/stats"]);
  assert.ok(chamadas.every(chamada => chamada.signal instanceof AbortSignal));
}));

// Comportamento herdado de dashboard.js: o erro passa null, e Number(null) vale 0.
test("estatísticas: outro erro da API zera os indicadores e marca a base como vazia", comPagina(async ({ nos, avisos }) => {
  const respostas = [{ total_equipamentos: 20, total_unidades: 3 }, erroApi(500)];
  const acoes = criar(async () => {
    const resposta = respostas.shift();
    if (resposta instanceof Error) throw resposta;
    return resposta;
  });
  await acoes.carregarEstatisticas();
  await acoes.carregarEstatisticas();
  assert.equal(nos["stat-equipamentos"].textContent, "0");
  assert.equal(nos["stat-unidades"].textContent, "0");
  assert.equal(nos["stat-base-dot"].dataset.state, "empty");
  assert.equal(avisos.length, 1);
}));

const relatorio = disponivel => ({
  functions: {},
  files: Object.fromEntries([
    "inventario_equipamentos", "inventario_detalhes_atualizacao", "inventario_endpoint", "modelo_exportacao", "historico_chamados",
  ].map(chave => [chave, { available: disponivel }])),
});

test("disponibilidade: resposta antiga que chega depois da nova é ignorada", comPagina(async ({ nos }) => {
  const pendentes = [];
  const chamadas = [];
  const acoes = criar((url, opcoes) => {
    chamadas.push({ url, cache: opcoes.cache, signal: opcoes.signal });
    return new Promise(resolve => pendentes.push(resolve));
  });
  const antiga = acoes.carregarProntidao();
  const nova = acoes.carregarProntidao();
  pendentes[1](relatorio(true));
  await nova;
  assert.equal(nos["readiness-summary"].textContent, "Todos os 5 arquivos estão disponíveis.");
  assert.equal(nos["readiness-panel"].dataset.state, "ready");
  assert.equal(nos["readiness-panel"].getAttribute("aria-busy"), "false");
  pendentes[0](relatorio(false));
  await antiga;
  assert.equal(nos["readiness-summary"].textContent, "Todos os 5 arquivos estão disponíveis.");
  assert.equal(nos["readiness-panel"].dataset.state, "ready");
  assert.equal(nos["readiness-summary-short"].textContent, "Tudo disponível");
  assert.deepEqual(chamadas.map(chamada => [chamada.url, chamada.cache]), [["/api/prontidao", "no-store"], ["/api/prontidao", "no-store"]]);
  assert.ok(chamadas.every(chamada => chamada.signal instanceof AbortSignal));
}));

test("disponibilidade: falha da API mostra o estado de erro e a orientação aprovada", comPagina(async ({ nos }) => {
  const loja = criarLojaIndicadores();
  const acoes = criar(async () => { throw new Error("falha"); }, { lojas: loja });
  await acoes.carregarProntidao();
  assert.equal(nos["readiness-panel"].dataset.state, "error");
  assert.equal(nos["readiness-summary"].textContent, "Não foi possível consultar a disponibilidade das funções.");
  assert.equal(nos["readiness-summary-short"].textContent, "Indisponível");
  assert.equal(loja.ler().prontidao.erro, true);
  assert.equal(loja.ler().prontidao.aviso, "Confira se o servidor está em execução e recarregue a página para tentar novamente.");
  assert.deepEqual(loja.ler().prontidao.itens, []);
  assert.equal(nos["readiness-panel"].getAttribute("aria-busy"), "false");
}));

test("alerta da base: o detalhe que chegou antes do painel montar aparece já na inicialização", comPagina(async () => {
  const card = global.document.createElement("section");
  card.setAttribute("id", "alerta-base-desatualizada");
  card.hidden = true;
  global.document.body.appendChild(card);
  const acoes = criar(async () => ({}));
  acoes.inicializarAlertaBaseDesatualizada(() => ({ base_desatualizada: { estado: "sem_base" } }));
  assert.equal(card.hidden, false);
  assert.equal(card.dataset.state, "sem_base");
}));

test("disponibilidade: itens da Prontidão na loja, na ordem, com selo, ação e a barra de progresso", comPagina(async ({ nos }) => {
  for (const id of ["ckp-progresso-cheio", "ckp-progresso-texto"]) {
    nos[id] = global.document.createElement("span");
    nos[id].setAttribute("id", id);
    nos[id].style = {};
    global.document.body.appendChild(nos[id]);
  }
  const relatorioMisto = {
    functions: {},
    files: { ...relatorio(true).files, modelo_exportacao: { available: false, state: "awaiting_import" } },
    gravacao_bloqueada: { available: false },
    configuracao_local: { state: "ready", assistente_ia: false },
  };
  const loja = criarLojaIndicadores();
  const acoes = criar(async url => (url === "/api/stats" ? { total_equipamentos: 1, total_unidades: 2 } : relatorioMisto), { lojas: loja });
  await acoes.carregarEstatisticas();
  await acoes.carregarProntidao();
  const { erro, itens, versao } = loja.ler().prontidao;
  assert.equal(erro, false);
  assert.ok(versao >= 1);
  assert.deepEqual(itens.map(item => item.id), [
    "readiness-gravacao-bloqueada", "readiness-inventario", "readiness-chamados", "readiness-modelo-exportacao",
    "readiness-regionais-item", "readiness-configuracao-local", "readiness-saude-local",
  ]);
  const [bloqueio, inventario, , modelo, regionais, config, saude] = itens;
  assert.deepEqual([bloqueio.status, bloqueio.pendencia, bloqueio.rotuloEstado, bloqueio.acao], ["invalido", undefined, "Inválido", undefined]);
  assert.deepEqual([inventario.status, inventario.pendencia, inventario.rotuloEstado, inventario.metaTexto], ["ok", "inventario", "Em dia", " · Planilha de equipamentos da Simpress"]);
  assert.deepEqual([inventario.acao.rotulo, inventario.acao.ariaLabel, inventario.acao.classe], [
    "Atualizar", "Importar/atualizar inventários Simpress e Endpoint", "ck-btn ck-btn--fantasma ck-btn--sm ck-pront__acao"]);
  assert.deepEqual([modelo.status, modelo.rotuloEstado, modelo.acao.rotulo, modelo.acao.classe, modelo.acao.icone], [
    "pendente", "Pendente", "Importar", "ck-btn ck-btn--secundario ck-btn--sm ck-pront__acao", "i-upload"]);
  assert.equal(regionais.metaTexto, " · 2 2 equipamentos", "o pluralize do teste já devolve o número");
  assert.equal(config.secundario, "Assistente sem IA");
  assert.equal(config.acao.id, "btn-configuracao-local");
  assert.deepEqual([saude.status, saude.pendencia, saude.rotuloEstado, saude.metaTexto, saude.acao.classe], [
    undefined, undefined, undefined, "Disco, arquivos de estado e temporários", "ck-btn ck-btn--fantasma ck-btn--sm ck-pront__acao"]);
  // Contam só os itens com pendência: inventário, OS, modelo, regionais e configuração; 4 em dia (modelo pendente).
  assert.equal(nos["ckp-progresso-texto"].textContent, "4 de 5");
  assert.equal(nos["ckp-progresso-cheio"].style.width, "80%");
}));
