// Loja de exibição das etapas do Transporte (frontend/src/paineis/transporte/etapas-exibicao.ts): regras de composição
// (selos, segmentos, passos, chips, avatares, barra) sem DOM nem React. O desenho em painel-etapas.tsx é coberto por
// tests/e2e/react-transporte.spec.cjs. Dados sintéticos.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  comporExibicao, criarLojaEtapas, estadoDaEtapa, estadoInicialEtapas, primeiraEtapaIncompleta,
  CAMPOS_LIDOS, CHAVES_CHECKLIST, CHAVES_CHIP, ID_AVATAR,
} = require("../../frontend/src/paineis/transporte/etapas-exibicao.ts");

const CAMPOS_VAZIOS = Object.fromEntries(CAMPOS_LIDOS.map(id => [id, ""]));
const RETIRADA = { "retirada-contato": "Contato Teste", "retirada-email": "a@exemplo.invalid", "retirada-telefone": "(41) 90000-0000", "retirada-obs": "Obs" };
const ENTREGA = { "select-unidade-destino": "102", "entrega-contato": "Destino Teste", "entrega-email": "b@exemplo.invalid", "entrega-telefone": "(41) 90000-0001", "entrega-obs": "Obs" };
const AGENDA = { "entrega-horario": "09:00:00 às 18:00:00", "entrega-almoco": "12:00:00", "entrega-pausa-duracao": "1h" };
const leitura = (campos = {}, extra = {}) => ({
  serie: "", modelo: "", apelido: "", cidadeRetirada: "", cidadeEntrega: "", contrato: "",
  ...extra, campos: { ...CAMPOS_VAZIOS, ...campos },
});
const controle = (extra = {}) => ({ atual: 1, abertas: new Set([1]), gerado: false, contagem: { preenchidos: 0, total: 0 }, ...extra });

test("estado das etapas e primeira etapa incompleta", () => {
  const vazia = leitura();
  assert.deepEqual([1, 2, 3, 4].map(n => estadoDaEtapa(vazia, n)), ["falta", "falta", "falta", "falta"]);
  assert.equal(primeiraEtapaIncompleta(vazia), 1);
  const comSerie = leitura(RETIRADA, { serie: "SN-1" });
  assert.equal(primeiraEtapaIncompleta(comSerie), 3);
  const tudo = leitura({ ...RETIRADA, ...ENTREGA, ...AGENDA }, { serie: "SN-1" });
  assert.deepEqual([1, 2, 3, 4].map(n => estadoDaEtapa(tudo, n)), ["ok", "ok", "ok", "auto"]);
  assert.equal(primeiraEtapaIncompleta(tudo), 4);
});

test("selos, segmentos, abertura e etapa atual", () => {
  const base = leitura({ ...RETIRADA, ...AGENDA }, { serie: "SN-1" });
  const { etapas } = comporExibicao(base, controle({ atual: 3, abertas: new Set([3]) }));
  assert.deepEqual(etapas[1], { atual: false, estado: "ok", aberta: false, selo: "ok", segmento: "feito" });
  assert.deepEqual(etapas[2], { atual: false, estado: "ok", aberta: false, selo: "ok", segmento: "feito" });
  assert.deepEqual(etapas[3], { atual: true, estado: "falta", aberta: true, selo: "falta", segmento: "atual" });
  // Agenda "automático", mas só vira "feito" com as etapas anteriores prontas.
  assert.deepEqual(etapas[4], { atual: false, estado: "auto", aberta: false, selo: "automático", segmento: "pendente" });
});

test("checklist, passos e chips seguem as regras de texto", () => {
  const base = leitura({ ...RETIRADA, ...AGENDA, "retirada-tipo-acesso": "Térreo", "retirada-voltagem": "Bivolt", "entrega-cnpj": "00.000.000/0001-00" },
    { serie: "SN-1", modelo: "Modelo", apelido: "APEL", cidadeRetirada: "Origem", cidadeEntrega: "Destino", contrato: "123/2026" });
  const exibicao = comporExibicao(base, controle());
  assert.deepEqual(Object.fromEntries(CHAVES_CHECKLIST.map(c => [c, exibicao.checklist[c].selo])), {
    equipamento: "ok", retirada: "ok", "retirada-obs": "ok", filial: "falta", destinatario: "falta", "entrega-obs": "falta", contrato: "ok", horarios: "automático",
  });
  assert.deepEqual(exibicao.passos, ["feito", "atual", "pendente"]);
  assert.deepEqual(exibicao.chips, {
    serie: "SN-1", modelo: "Modelo", apelido: "APEL", cidade: "Origem", "ret-cidade": "Origem", "ret-acesso": "Térreo", "ret-volt": "Bivolt",
    "ent-filial": "Destino", "ent-cnpj": "00.000.000/0001-00", "ag-exp": "09:00:00 às 18:00:00", "ag-alm": "almoço 12:00:00", "ag-pausa": "pausa 1h",
  });
  assert.deepEqual(comporExibicao(base, controle({ gerado: true })).passos, ["feito", "feito", "feito"]);
  assert.deepEqual(comporExibicao(leitura(), controle()).passos, ["atual", "pendente", "pendente"]);
  const semAgenda = comporExibicao(leitura(), controle());
  assert.equal(semAgenda.chips["ag-alm"], "");
  assert.equal(semAgenda.chips["ag-pausa"], "");
  assert.equal(semAgenda.checklist.horarios.estado, "falta");
});

test("avatares: iniciais e rótulo com ou sem nome", () => {
  const { avatares } = comporExibicao(leitura({ "retirada-contato": "Ana Lima" }), controle());
  assert.deepEqual(avatares.retirada, { texto: "AL", rotulo: "Ana Lima, Responsável na retirada" });
  assert.deepEqual(avatares.destino, { texto: "?", rotulo: "Responsável no destino" });
  assert.deepEqual(avatares["destino-resumo"], { texto: "?", rotulo: "Responsável no destino" });
});

test("barra: valor arredondado, fração limitada a 1 e zero sem total", () => {
  const barra = contagem => comporExibicao(leitura(), controle({ contagem })).barra;
  assert.deepEqual(barra({ preenchidos: 6, total: 11 }), { valor: 55, fracao: 6 / 11 });
  assert.equal(String(barra({ preenchidos: 6, total: 11 }).fracao), "0.5454545454545454");
  assert.deepEqual(barra({ preenchidos: 11, total: 11 }), { valor: 100, fracao: 1 });
  assert.deepEqual(barra({ preenchidos: 12, total: 11 }), { valor: 100, fracao: 1 });
  assert.deepEqual(barra({ preenchidos: 0, total: 0 }), { valor: 0, fracao: 0 });
});

test("loja: notifica a cada desenho (mesmo igual) e não lê o DOM", () => {
  const loja = criarLojaEtapas();
  assert.deepEqual(loja.obter(), estadoInicialEtapas());
  let chamadas = 0;
  const parar = loja.assinar(() => { chamadas += 1; });
  loja.desenhar(leitura({ ...RETIRADA }, { serie: "SN-1" }), controle({ atual: 3, abertas: new Set([3]) }));
  loja.desenhar(leitura({ ...RETIRADA }, { serie: "SN-1" }), controle({ atual: 3, abertas: new Set([3]) }));
  assert.equal(chamadas, 2);
  assert.equal(loja.obter().etapas[3].atual, true);
  parar();
  loja.desenhar(leitura(), controle());
  assert.equal(chamadas, 2);
});

test("estado inicial reproduz o que o partial do Transporte já traz", () => {
  const html = fs.readFileSync(path.join(__dirname, "../../frontend/partials/transporte.html"), "utf8");
  const inicial = estadoInicialEtapas();
  const tag = id => {
    const achado = html.match(new RegExp(`<[a-z]+ [^>]*id="${id}"[^>]*>(?:([^<]*)<)?`));
    assert.ok(achado, `partial sem #${id}`);
    return { atributos: achado[0], texto: achado[1] ?? "" };
  };
  const atributo = (id, nome) => tag(id).atributos.match(new RegExp(`${nome}="([^"]*)"`))?.[1] ?? null;
  for (const n of [1, 2, 3, 4]) {
    const secao = { 1: "nlt-etapa-1", 2: "ck-passo-retirada", 3: "ck-passo-entrega", 4: "nlt-etapa-4" }[n];
    const esperada = inicial.etapas[n];
    assert.equal(atributo(secao, "data-estado"), esperada.estado, `etapa ${n}`);
    assert.equal(atributo(secao, "data-atual"), String(esperada.atual), `etapa ${n}`);
    assert.equal(atributo(`nlt-gatilho-${n}`, "aria-expanded"), String(esperada.aberta), `gatilho ${n}`);
    assert.equal(atributo(`nlt-selo-${n}`, "data-estado"), esperada.estado, `selo ${n}`);
    assert.equal(tag(`nlt-selo-${n}`).texto, esperada.selo, `selo ${n}`);
    assert.equal(atributo(`nlt-seg-${n}`, "data-estado"), esperada.segmento, `segmento ${n}`);
    assert.equal(/id="nlt-corpo-\d"/.test(html) && new RegExp(`id="nlt-corpo-${n}"[^>]*hidden`).test(html), !esperada.aberta, `corpo ${n}`);
  }
  for (const chave of CHAVES_CHIP) assert.equal(tag(`nlt-chip-${chave}`).texto, inicial.chips[chave], `chip ${chave}`);
  for (const chave of CHAVES_CHECKLIST) {
    assert.equal(atributo(`nlt-chk-${chave}`, "data-estado"), inicial.checklist[chave].estado, `checklist ${chave}`);
    const selo = html.match(new RegExp(`id="nlt-chk-${chave}"[^>]*>.*?<span class="nlt-selo" data-estado="([^"]*)">([^<]*)</span>`));
    assert.deepEqual([selo[1], selo[2]], [inicial.checklist[chave].estado, inicial.checklist[chave].selo], `selo do checklist ${chave}`);
  }
  [0, 1, 2].forEach(i => assert.equal(atributo(`nlt-p3-${i + 1}`, "data-estado"), inicial.passos[i], `passo ${i + 1}`));
  for (const [chave, id] of Object.entries(ID_AVATAR)) {
    assert.equal(tag(id).texto, inicial.avatares[chave].texto, `avatar ${chave}`);
    assert.equal(atributo(id, "aria-label"), inicial.avatares[chave].rotulo, `avatar ${chave}`);
    assert.equal(atributo(id, "title"), inicial.avatares[chave].rotulo, `avatar ${chave}`);
  }
  assert.equal(atributo("nlt-barra", "aria-valuenow"), String(inicial.barra.valor));
});
