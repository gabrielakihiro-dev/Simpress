const assert = require("node:assert/strict");
const test = require("node:test");

const { criarPesquisaEquipamento: createEquipmentSearch } = require("../../frontend/src/paineis/pesquisa-equipamento/estado.ts");
const transferUtils = require("../../frontend/src/comum/transfer-utils.ts");
const { criarLojaAutocomplete } = require("../../frontend/src/paineis/pesquisa-equipamento/autocomplete-loja.ts");

function fakeElement(id) {
  const classes = new Set();
  return {
    id, value: "", innerHTML: "", textContent: "",
    classList: {
      add: name => classes.add(name), remove: name => classes.delete(name),
      contains: name => classes.has(name), toggle() {},
    },
    setAttribute() {}, removeAttribute() {}, replaceChildren() {}, appendChild() {}, append() {}, style: { setProperty() {} }, focus() {}, querySelector: () => fakeElement("child"),
    getBoundingClientRect: () => ({ top: 0 }),
  };
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test("a search without results offers the closest user name and clicking it searches again", async () => {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, fakeElement(id));
    return elements.get(id);
  };
  // The home list is not rendered here, so carregarListaHome returns right away.
  globalThis.document = { addEventListener() {}, getElementById: id => (id === "home-equipment-list" ? null : element(id)) };
  globalThis.window = { innerHeight: 800, localStorage: {}, matchMedia: () => ({ matches: false }), addEventListener() {}, visualViewport: null };
  globalThis.lucide = { createIcons() {} };
  const requests = [];
  const apiFetch = async url => {
    requests.push(url);
    const typo = url.includes("q=bpinheirp");
    return { items: [], total: 0, has_more: false, sugestao: typo ? "bpinheiro" : "" };
  };
  const app = new Proxy({
    invalidarBuscasEquipamento() {}, limparSelecaoEquipamento() {}, fecharAutocomplete() {}, showToast() {},
  }, { get: (target, name) => target[name] ?? (() => {}) });
  const lojaAutocomplete = criarLojaAutocomplete();
  const feature = createEquipmentSearch({
    app, appState: {}, motion: null, transferUtils, recentEquipment: null,
    dom: {
      createTextElement: () => fakeElement("text"),
      escapeHtml: value => String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"),
    },
    lojaAutocomplete,
    apiFetch,
  });

  element("input-serial").value = "bpinheirp";
  feature.handleSerialInput("bpinheirp");
  await wait(300);
  // O estado vazio é React (autocomplete.tsx): o botão com data-on-click e data-sugestao é conferido no e2e busca-unificada.
  assert.deepEqual(lojaAutocomplete.ler().vazio, { consulta: "bpinheirp", sugestao: "bpinheiro", comExtras: false, versao: lojaAutocomplete.ler().versao });

  feature.aplicarSugestaoBusca({ dataset: { sugestao: "bpinheiro" } });
  await wait(300);
  assert.equal(element("input-serial").value, "bpinheiro");
  assert.ok(requests.some(url => url.includes("q=bpinheiro&")));
  assert.equal(lojaAutocomplete.ler().vazio.sugestao, "", "a nova busca não acha sugestão: sem \"Você quis dizer\"");
});

test("Enter na barra de pesquisa e o botão Buscar levam ao Home (F1) antes de pesquisar", async () => {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, fakeElement(id));
    return elements.get(id);
  };
  globalThis.document = { addEventListener() {}, getElementById: id => (id === "home-equipment-list" ? null : element(id)) };
  globalThis.window = { innerHeight: 800, localStorage: {}, matchMedia: () => ({ matches: false }), addEventListener() {}, visualViewport: null };
  globalThis.lucide = { createIcons() {} };
  const abas = [];
  const app = new Proxy({
    invalidarBuscasEquipamento() {}, limparSelecaoEquipamento() {}, fecharAutocomplete() {}, showToast() {},
    ativarAbaTransferencia: aba => abas.push(aba),
    apiFetch: async () => { throw Object.assign(new Error("x"), { status: 500 }); },
  }, { get: (target, name) => target[name] ?? (() => {}) });
  const feature = createEquipmentSearch({
    app, appState: {}, motion: null, transferUtils, recentEquipment: null,
    dom: {
      createTextElement: () => fakeElement("text"),
      escapeHtml: value => String(value),
    },
    apiFetch: async () => { throw Object.assign(new Error("x"), { status: 500 }); },
  });

  element("input-serial").value = "PRNOTE1";
  feature.handleSerialKeydown({ key: "Enter", preventDefault() {} });
  assert.deepEqual(abas, ["home"]);

  abas.length = 0;
  const erroOriginal = console.error;
  console.error = () => {};
  try {
    await feature.buscarSerial();
  } finally {
    console.error = erroOriginal;
  }
  assert.equal(abas[0], "home");
});
