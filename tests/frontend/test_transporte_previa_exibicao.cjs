// Loja de exibição da prévia do Transporte (frontend/src/paineis/transporte/previa-exibicao.ts): resumo da série, linhas
// `#cockpit-preview-*`, contagem, estado da prévia e `disabled` de dois botões, sem DOM nem React. O desenho em
// painel-previa.tsx é coberto por tests/e2e/react-transporte.spec.cjs. Dados sintéticos.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  CAMPOS_PREVIA, CHAVES_LINHA, comporLinhas, criarLojaPrevia, descricaoDoEquipamento, estadoInicialPrevia,
} = require("../../frontend/src/paineis/transporte/previa-exibicao.ts");

const VAZIO = "—";
const CAMPOS_VAZIOS = Object.fromEntries(CAMPOS_PREVIA.map(id => [id, VAZIO]));
const falta = rotulo => ({ texto: `[${rotulo}]`, falta: true });
const texto = valor => ({ texto: valor, falta: false });
const SEP = texto(" · ");
const leitura = (extra = {}, campos = {}) => ({
  equipamento: null, modeloCartao: VAZIO, retiradaLocal: "", entregaLocal: "", unidadeEscolhida: false, cep: "",
  preenchidos: 0, total: 0, ...extra, campos: { ...CAMPOS_VAZIOS, ...campos },
});

test("linhas sem dados: traço nas simples e [Rótulo] destacado nas obrigatórias", () => {
  const linhas = comporLinhas(leitura(), "");
  assert.deepEqual(Object.keys(linhas), [...CHAVES_LINHA]);
  for (const chave of ["equipment", "alias", "pickup", "pickup-cnpj", "access", "delivery", "cep", "delivery-cnpj"]) assert.equal(linhas[chave], VAZIO, chave);
  assert.deepEqual(linhas.contact, [falta("Nome"), SEP, falta("Celular")]);
  assert.deepEqual(linhas.recipient, [falta("Destinatário"), SEP, falta("Celular")]);
  assert.deepEqual(linhas["delivery-hours"], [falta("Expediente"), SEP, falta("Almoço"), SEP, falta("Pausa")]);
  assert.deepEqual(linhas.notes, [falta("Observações")]);
  // O horário sempre leva "almoço —" quando só o almoço está vazio: o texto é montado antes do filtro (comportamento mantido).
  assert.equal(linhas.hours, "almoço —");
});

test("equipamento: série e modelo; o modelo do cartão só entra quando o equipamento não traz o seu", () => {
  const equipamento = { serial: "SN-1", modelo: "Modelo A", apelido: " Apelido " };
  assert.equal(comporLinhas(leitura({ equipamento }), "").equipment, "SN-1 · Modelo A");
  assert.equal(comporLinhas(leitura({ equipamento }), "").alias, "Apelido");
  assert.equal(comporLinhas(leitura({ equipamento: { serial: "SN-1" }, modeloCartao: "Do cartão" }), "").equipment, "SN-1 · Do cartão");
  assert.equal(comporLinhas(leitura({ equipamento: { serial: "SN-1" } }), "").equipment, "SN-1");
  // Sem equipamento atual, o modelo não aparece e a série vem do que a tela já mostra.
  assert.equal(comporLinhas(leitura({ modeloCartao: "Do cartão" }), "SN-9").equipment, "SN-9");
  assert.equal(comporLinhas(leitura({ equipamento: { serial: "" }, modeloCartao: "Do cartão" }), " SN-9 ").equipment, "SN-9 · Do cartão");
});

test("retirada, entrega, horário, acesso e CEP", () => {
  const linhas = comporLinhas(leitura({ retiradaLocal: "Cidade Origem", entregaLocal: "Cidade Beta", cep: " 80000-002 " }, {
    "retirada-endereco": "Rua Alfa, 10", "retirada-cnpj": "00.000.000/0001-00", "retirada-contato": "Contato", "retirada-telefone": "(41) 90000-0009",
    "retirada-horario": "09:00:00 às 18:00:00", "retirada-almoco": "12:00:00", "retirada-tipo-acesso": "Térreo", "retirada-voltagem": "Bivolt",
    "entrega-endereco": "Rua Beta, 20", "entrega-cnpj": "00.000.000/0001-01", "entrega-contato": "Destino", "entrega-telefone": "(41) 90000-0001",
    "entrega-horario": "08:00", "entrega-almoco": "12:00", "entrega-pausa-duracao": "1h", "entrega-obs": "Obs",
  }), "");
  assert.equal(linhas.pickup, "Cidade Origem — Rua Alfa, 10");
  assert.equal(linhas.delivery, "Cidade Beta — Rua Beta, 20");
  assert.equal(linhas.hours, "09:00:00 às 18:00:00 · almoço 12:00:00");
  assert.equal(linhas.access, "Térreo · Bivolt");
  assert.equal(linhas.cep, "80000-002");
  assert.equal(linhas["pickup-cnpj"], "00.000.000/0001-00");
  assert.deepEqual(linhas.contact, [texto("Contato"), SEP, texto("(41) 90000-0009")]);
  assert.deepEqual(linhas["delivery-hours"], [texto("08:00"), SEP, texto("12:00"), SEP, texto("1h")]);
  assert.deepEqual(linhas.notes, [texto("Obs")]);
  // Só o local ou só o endereço: sem separador sobrando.
  assert.equal(comporLinhas(leitura({ entregaLocal: "Cidade Beta" }), "").delivery, "Cidade Beta");
  assert.equal(comporLinhas(leitura({}, { "entrega-endereco": "Rua Beta, 20" }), "").delivery, "Rua Beta, 20");
});

test("descrição do equipamento por variante", () => {
  assert.equal(descricaoDoEquipamento(null), "Nenhum equipamento selecionado.");
  assert.equal(descricaoDoEquipamento({ serial: "  " }), "Nenhum equipamento selecionado.");
  assert.equal(descricaoDoEquipamento({ serial: "A" }), "Equipamento pesquisado e selecionado.");
  assert.equal(descricaoDoEquipamento({ serial: "A", modelo: "M", tipo: "T" }), "M · T");
  assert.equal(descricaoDoEquipamento({ serial: "A", usuarios_logados: " u " }), "Usuários logados: u");
  assert.equal(descricaoDoEquipamento({ serial: "A", modelo: "M", nome_pessoa: "N" }), "M · Nome: N");
});

test("loja: o resumo da série em maiúsculas, apelido só com equipamento e versão a cada escrita", () => {
  const loja = criarLojaPrevia();
  assert.deepEqual(loja.obter(), estadoInicialPrevia());
  let chamadas = 0;
  const parar = loja.assinar(() => { chamadas += 1; });
  loja.definirResumoSerie({ serial: " ab-1 ", apelido: " Apelido ", modelo: "M", tipo: "T" });
  assert.deepEqual(loja.obter().resumo, { serie: "AB-1", apelido: "Apelido", selecionado: true, descricao: "M · T", versao: 1 });
  loja.definirResumoSerie({ serial: "AB-1", apelido: "Apelido", modelo: "M", tipo: "T" });
  assert.equal(loja.obter().resumo.versao, 2, "mesma entrada, nova escrita: a região viva é recriada");
  loja.definirResumoSerie({ serial: "", apelido: "Ignorado" });
  assert.deepEqual(loja.obter().resumo, { serie: "", apelido: "", selecionado: false, descricao: "Nenhum equipamento selecionado.", versao: 3 });
  loja.definirResumoSerie(null);
  assert.equal(loja.obter().resumo.versao, 4);
  assert.equal(chamadas, 4);
  parar();
  loja.definirResumoSerie(null);
  assert.equal(chamadas, 4);
});

test("loja: a prévia troca linhas, locais, contagem e estado; a série das linhas vem do resumo", () => {
  const loja = criarLojaPrevia();
  let chamadas = 0;
  loja.assinar(() => { chamadas += 1; });
  loja.definirResumoSerie({ serial: "sn-1" });
  loja.definirPrevia(leitura({ retiradaLocal: "Origem", entregaLocal: "Destino", preenchidos: 3, total: 11 }));
  let estado = loja.obter();
  assert.equal(estado.linhas.equipment, "SN-1");
  assert.deepEqual(estado.locais, { retirada: "Origem", entrega: "Destino" });
  assert.equal(loja.cidadeEntrega(), "Destino");
  assert.deepEqual(estado.contagem, { texto: "3/11 campos", status: "alerta" });
  assert.deepEqual(estado.situacao, { texto: "Aguardando equipamento", state: "empty", estado: "vazio", status: "neutro", versao: 1 });

  loja.definirPrevia(leitura({ equipamento: { serial: "SN-1" }, preenchidos: 11, total: 11 }));
  estado = loja.obter();
  assert.deepEqual(estado.contagem, { texto: "11/11 campos", status: "ok" });
  assert.deepEqual(estado.situacao, { texto: "Selecione a entrega", state: "pending", estado: "vazio", status: "alerta", versao: 2 });

  loja.definirPrevia(leitura({ equipamento: { serial: "SN-1" }, unidadeEscolhida: true, preenchidos: 0, total: 0 }));
  estado = loja.obter();
  assert.deepEqual(estado.contagem, { texto: "0/0 campos", status: "alerta" }, "sem obrigatórios a contagem não é ok");
  assert.deepEqual(estado.situacao, { texto: "Prévia atualizada", state: "ready", estado: "pronto", status: "ok", versao: 3 });
  assert.equal(chamadas, 4);
});

test("loja: os dois botões mudam sozinhos, sem mexer no resto, e cada escrita notifica", () => {
  const loja = criarLojaPrevia();
  const desabilitados = () => [loja.obter().alterarEndereco.desabilitado, loja.obter().copiarCnpjEntrega.desabilitado];
  assert.deepEqual(desabilitados(), [true, true]);
  let chamadas = 0;
  loja.assinar(() => { chamadas += 1; });
  const antes = loja.obter();
  loja.definirAlterarEnderecoDesabilitado(false);
  assert.deepEqual(desabilitados(), [false, true]);
  const grupoAlterar = loja.obter().alterarEndereco;
  loja.definirCopiarCnpjEntregaDesabilitado(false);
  assert.deepEqual(desabilitados(), [false, false]);
  assert.equal(loja.obter().alterarEndereco, grupoAlterar, "escrever um botão não troca o grupo do outro: o efeito do outro não roda");
  const grupo = loja.obter().copiarCnpjEntrega;
  loja.definirCopiarCnpjEntregaDesabilitado(false);
  assert.notEqual(loja.obter().copiarCnpjEntrega, grupo, "o grupo é novo a cada escrita: o efeito do React reafirma o atributo");
  assert.equal(chamadas, 3);
  assert.equal(loja.obter().resumo, antes.resumo);
  assert.equal(loja.obter().linhas, antes.linhas);
});

test("estado inicial reproduz o que o partial do Transporte já traz", () => {
  const html = fs.readFileSync(path.join(__dirname, "../../frontend/partials/transporte.html"), "utf8");
  const inicial = estadoInicialPrevia();
  const tag = id => {
    const achado = html.match(new RegExp(`<[a-z]+\\s[^>]*id="${id}"[^>]*>(?:([^<]*)<)?`));
    assert.ok(achado, `partial sem #${id}`);
    return { atributos: achado[0], texto: achado[1] ?? "" };
  };
  const atributo = (id, nome) => tag(id).atributos.match(new RegExp(`${nome}="([^"]*)"`))?.[1] ?? null;
  const booleano = (id, nome) => new RegExp(`\\s${nome}[\\s>=]`).test(tag(id).atributos);

  assert.equal(atributo("transfer-equipment-banner", "data-state"), inicial.resumo.selecionado ? "selected" : "empty");
  assert.equal(atributo("transfer-equipment-banner", "data-estado"), inicial.resumo.selecionado ? "pronto" : "vazio");
  assert.equal(tag("transfer-serial").texto, inicial.resumo.serie);
  assert.equal(tag("transfer-alias").texto, inicial.resumo.apelido);
  assert.equal(booleano("transfer-alias", "hidden"), !inicial.resumo.apelido);
  assert.equal(tag("transfer-equipment-description").texto, inicial.resumo.descricao);
  assert.equal(tag("ck-passo-retirada-serie").texto, inicial.resumo.serie);
  assert.equal(tag("retirada-local-nome").texto, inicial.locais.retirada);
  assert.equal(tag("entrega-local-nome").texto, inicial.locais.entrega);
  for (const chave of CHAVES_LINHA) assert.equal(tag(`cockpit-preview-${chave}`).texto, inicial.linhas[chave], `linha ${chave}`);
  assert.equal(atributo("ck-previa-contagem", "data-status"), inicial.contagem.status);
  assert.equal(tag("ck-previa-contagem-texto").texto, inicial.contagem.texto);
  assert.equal(tag("cockpit-transport-preview-state").texto, inicial.situacao.texto);
  assert.equal(atributo("cockpit-transport-preview-state", "data-estado"), inicial.situacao.estado);
  assert.equal(atributo("cockpit-transport-preview-state", "data-status"), inicial.situacao.status);
  // O partial não traz `data-state` neste nó: o estado inicial é `null` e o efeito não o escreve.
  assert.equal(atributo("cockpit-transport-preview-state", "data-state"), null);
  assert.equal(inicial.situacao.state, null);
  assert.equal(booleano("btn-alterar-endereco", "disabled"), inicial.alterarEndereco.desabilitado);
  assert.equal(booleano("btn-copiar-cnpj-instalacao-entrega", "disabled"), inicial.copiarCnpjEntrega.desabilitado);
});
