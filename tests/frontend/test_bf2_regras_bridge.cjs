// Regras síncronas usadas diretamente pela aplicação.
// Dados sintéticos; a lógica das regras é testada em test_cockpit_andamento, test_cockpit_chamados e test_renderers_xss.
const assert = require("node:assert/strict");
const test = require("node:test");
const { createFakeDocument } = require("./support/fake-dom.cjs");
const { createDomUtils } = require("../../frontend/src/comum/dom-utils.ts");
const historyFormat = require("../../frontend/src/comum/history-format.ts");
const { criarRegrasChamados } = require("../../frontend/src/paineis/regras-chamados/regras.ts");
const { criarFerramentasCockpit } = require("../../frontend/src/paineis/ferramentas-cockpit/estado.ts");

const NOMES = [
  "formatarListaChamados", "compararOrdensServicoDecrescente", "obterOrdemServicoPrincipalChamado",
  "compararChamadosPorOrdemServicoDecrescente", "formatarOrdensServico", "etapasProcessoPedido", "formatarDataEtapa",
  "renderizarResumoProcessoPedido", "renderizarLinhaProcessoPedido", "resumirDescricaoChamado", "normalizarFiltroChamados",
  "chamadosClienteInformados", "valoresChamado", "dataAtualizacaoChamado", "classificarAtencaoChamado", "cidadesDoChamado",
  "atendimentosDoChamado", "idadeAtualizacaoChamado", "grupoTriagemChamado", "correspondeTriagemChamado",
];
const dom = createDomUtils(createFakeDocument());

test("as 20 regras são síncronas e disponíveis sem painel", () => {
  const regras = criarRegrasChamados(dom);
  assert.deepEqual(Object.keys(regras).sort(), [...NOMES].sort());
  NOMES.forEach(nome => assert.equal(typeof regras[nome], "function", nome));
  assert.equal(regras.normalizarFiltroChamados("Atenção"), "atencao");
  assert.equal(regras.compararOrdensServicoDecrescente("7134662", "7124895"), -1);
  assert.deepEqual(regras.idadeAtualizacaoChamado({ status: "Concluído" }), { encerrado: true, dias: null, rotulo: "Chamado encerrado" });
  assert.equal(regras.formatarListaChamados(["<b>x</b>"]), "&lt;b&gt;x&lt;/b&gt;");
  assert.equal(regras.formatarListaChamados([]), "Não informado");
});

async function abrirAndamentoSemBundle(chamado) {
  const doc = createFakeDocument();
  const antigoDocumento = global.document;
  doc.getElementById = id => {
    let no = doc.root.querySelectorAll(`[id="${id}"]`)[0];
    if (!no) { no = doc.createElement("div"); no.setAttribute("id", id); doc.body.append(no); }
    return no;
  };
  doc.activeElement = null;
  global.document = doc;
  try {
    const app = { showToast() {}, ...criarRegrasChamados(dom) };
    let opcoes;
    const dataPanels = {
      montarTabelaOs: (_host, opts) => { opcoes = opts; return {}; },
      filtrarTabelaOs() {}, atualizarTabelaOs: async () => {},
    };
    const api = criarFerramentasCockpit({ app, appState: {}, apiFetch: async () => ({ eventos: [] }), historyFormat, dataPanels });
    await api.abrirPainelCockpit("chamados");
    opcoes.aoCarregar({ snapshot_id: "s1", resumo: { series_total: 1 }, chamados: [chamado] });
    const celula = doc.createElement("td");
    doc.body.append(celula);
    opcoes.aoExpandirSerie(chamado.serie, celula);
    await new Promise(resolve => setImmediate(resolve));
    return celula;
  } finally { global.document = antigoDocumento; }
}

test("Andamento usa as regras sem o registro de painel", async () => {
  const chamado = {
    serie: "SN-SEM-BUNDLE", relacao: "conferida", alertas_relacao: [],
    oracle: [{
      solicitacao: "REQ-1", ordem_servico: "7134662", status: "Em execução", fila: "Fila A", cidade: "Curitiba",
      ultima_atualizacao: "09/10/2026 14:15", descricao: "Descrição fictícia",
    }],
    simpress: { pedidos: ["48076976"], status: ["Verificação de estoque"], pedido_em_andamento: true },
  };
  const original = console.error;
  const erros = [];
  console.error = erro => erros.push(erro);
  let texto;
  try { texto = (await comJanelaAsync(undefined, () => abrirAndamentoSemBundle(chamado))).textContent; } finally { console.error = original; }
  assert.match(texto, /Fila.*Fila A/);
  assert.match(texto, /Pedido Simpress.*48076976/);
  assert.match(texto, /Descrição do chamado.*Descrição fictícia/);
  assert.match(texto, /Sem atualização há/);
  assert.deepEqual(erros, []);
});

async function comJanelaAsync(janela, executar) {
  const antiga = Object.getOwnPropertyDescriptor(globalThis, "window");
  if (janela === undefined) delete globalThis.window; else globalThis.window = janela;
  try { return await executar(); } finally {
    if (antiga) Object.defineProperty(globalThis, "window", antiga); else delete globalThis.window;
  }
}
