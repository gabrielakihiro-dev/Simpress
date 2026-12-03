const assert = require("node:assert/strict");
const test = require("node:test");

const { criarAcoesCartaoEquipamento } = require("../../frontend/src/paineis/cartao-equipamento/estado.ts");
const { criarLojaExibicao } = require("../../frontend/src/paineis/cartao-equipamento/exibicao.ts");

test("atualizarUsuarioLogadoCard usa os elementos reais da página sem recursão", () => {
  const elementos = new Map();
  const classeList = { toggle() {} };
  const criarElemento = () => ({
    textContent: "", title: "", value: "", classList: classeList,
    setAttribute() {}, removeAttribute() {},
  });
  const documentoAnterior = global.document;
  global.document = {
    getElementById(id) {
      if (!elementos.has(id)) elementos.set(id, criarElemento());
      return elementos.get(id);
    },
  };

  try {
    const app = {
      apiFetch: async () => ({}), showToast() {}, definirEquipamentoAtual() {}, exibirEquipamento() {},
      atualizarIndicadoresPosSalvamento() {}, atualizarObrigatoriedadeDuracaoPausaEntrega() {},
      fecharModalEditarEquipamento() {}, fecharModalEditarApelido() {},
    };
    const exibicao = criarLojaExibicao();
    const acoes = criarAcoesCartaoEquipamento({
      app, appState: { currentEquipamento: null }, ponteReact: () => ({}), exibicao,
    });

    acoes.atualizarUsuarioLogadoCard({ serial: "SINT-001", usuarios_logados: "operador-sintetico" });

    assert.deepEqual(exibicao.obter().usuario, { texto: "operador-sintetico", titulo: "", ambiguo: false, oculto: false });
  } finally {
    global.document = documentoAnterior;
  }
});

// Regras de composição dos textos do cartão, agora na loja (exibicao.ts): o React só desenha o que a loja guarda.
test("loja de exibição: usuário manual, ambíguo, os dois juntos e vazio", () => {
  const loja = criarLojaExibicao();
  const AMBIGUO = "A série aparece em mais de uma linha do Endpoint; nenhum usuário foi escolhido automaticamente.";
  const entrada = (extra) => ({ usuario: "", manual: false, textoAmbiguo: "", tituloManual: "", tituloAmbiguo: AMBIGUO, ...extra });

  loja.definirUsuarioLogado(entrada({ usuario: "ana.lima", manual: true, tituloManual: "Informado manualmente em 03/12/2026" }));
  assert.deepEqual(loja.obter().usuario, { texto: "ana.lima (M)", titulo: "Informado manualmente em 03/12/2026", ambiguo: false, oculto: false });

  loja.definirUsuarioLogado(entrada({ textoAmbiguo: "Endpoint ambíguo: a / b" }));
  assert.deepEqual(loja.obter().usuario, { texto: "Endpoint ambíguo: a / b", titulo: AMBIGUO, ambiguo: true, oculto: false });

  // com usuário, o ambíguo não ganha a classe; manual e ambíguo juntam os títulos por ". "
  loja.definirUsuarioLogado(entrada({ usuario: "ana.lima", manual: true, tituloManual: "Informado manualmente (data não registrada)", textoAmbiguo: "Endpoint ambíguo: a / b" }));
  assert.deepEqual(loja.obter().usuario, {
    texto: "ana.lima (M) · Endpoint ambíguo: a / b",
    titulo: `Informado manualmente (data não registrada). ${AMBIGUO}`,
    ambiguo: false,
    oculto: false,
  });

  loja.definirUsuarioLogado(entrada());
  assert.deepEqual(loja.obter().usuario, { texto: "", titulo: "", ambiguo: false, oculto: true });
});

test("loja de exibição: nome da pessoa, botão de editar nome, cidade e contador de alterações", () => {
  const loja = criarLojaExibicao({ contador: "Editando dados cadastrais · nenhuma alteração" });
  loja.definirNomePessoa("Ana Lima", true);
  assert.deepEqual(loja.obter().nomePessoa, { texto: "Ana Lima (manual)", oculto: false });
  loja.definirNomePessoa("Ana Lima", false);
  assert.deepEqual(loja.obter().nomePessoa, { texto: "Ana Lima", oculto: false });
  loja.definirNomePessoa("", false);
  assert.deepEqual(loja.obter().nomePessoa, { texto: "", oculto: true });

  assert.deepEqual(loja.obter().botaoEditarNome, { texto: "Editar nome", expandido: false });
  loja.definirBotaoEditarNome(true);
  assert.deepEqual(loja.obter().botaoEditarNome, { texto: "Cancelar edição", expandido: true });

  loja.definirCidade("Curitiba");
  assert.equal(loja.obter().cidade, "Curitiba");

  assert.deepEqual(loja.obter().contadorEdicao, { texto: "Editando dados cadastrais · nenhuma alteração", versao: 0 });
  loja.definirContadorEdicao(1);
  assert.deepEqual(loja.obter().contadorEdicao, { texto: "Editando dados cadastrais · 1 alteração", versao: 1 });
  loja.definirContadorEdicao(2);
  assert.deepEqual(loja.obter().contadorEdicao, { texto: "Editando dados cadastrais · 2 alterações", versao: 2 });
  loja.definirContadorEdicao(0);
  assert.deepEqual(loja.obter().contadorEdicao, { texto: "Editando dados cadastrais · nenhuma alteração", versao: 3 });
});

test("a ponte atualizarUsuarioLogadoCard passa à loja os textos dos marcadores (manual e ambíguo)", () => {
  const criarElemento = () => ({ textContent: "", value: "", classList: { toggle() {} }, setAttribute() {}, removeAttribute() {} });
  const elementos = new Map();
  const documentoAnterior = global.document;
  global.document = { getElementById: id => { if (!elementos.has(id)) elementos.set(id, criarElemento()); return elementos.get(id); } };
  try {
    const exibicao = criarLojaExibicao();
    const acoes = criarAcoesCartaoEquipamento({
      app: {}, appState: { currentEquipamento: null }, ponteReact: () => ({}), exibicao,
      loggedUserMarkers: {
        TITULO_AMBIGUO: "titulo ambiguo",
        textoAmbiguo: candidatos => Array.isArray(candidatos) && candidatos.length ? `Endpoint ambíguo: ${candidatos.join(" / ")}` : "",
        tituloManual: data => data ? `Informado manualmente em ${data}` : "Informado manualmente (data não registrada)",
      },
    });
    acoes.atualizarUsuarioLogadoCard({ serial: "S1", usuarios_logados_candidatos: ["a", "b"] });
    assert.deepEqual(exibicao.obter().usuario, { texto: "Endpoint ambíguo: a / b", titulo: "titulo ambiguo", ambiguo: true, oculto: false });
    acoes.atualizarUsuarioLogadoCard({ serial: "S1", usuarios_logados: "x", usuarios_logados_origem: "manual" });
    assert.deepEqual(exibicao.obter().usuario, { texto: "x (M)", titulo: "Informado manualmente (data não registrada)", ambiguo: false, oculto: false });
    acoes.atualizarUsuarioLogadoCard(null);
    assert.deepEqual(exibicao.obter().usuario, { texto: "", titulo: "", ambiguo: false, oculto: true });
  } finally {
    global.document = documentoAnterior;
  }
});
