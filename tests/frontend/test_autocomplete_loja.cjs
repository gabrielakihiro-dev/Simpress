// Loja do autocomplete da busca (frontend/src/paineis/pesquisa-equipamento/autocomplete-loja.ts): dados das opções e
// corte do destaque. O DOM (escape, ids, atributos) é conferido em tests/e2e/busca-unificada.spec.cjs.
const assert = require("node:assert/strict");
const test = require("node:test");

const {
  criarLojaAutocomplete, trechosDestaque, linhaEquipamento, linhaChamado, linhaOs,
} = require("../../frontend/src/paineis/pesquisa-equipamento/autocomplete-loja.ts");
const { createDomUtils } = require("../../frontend/src/comum/dom-utils.ts");

const carga = campo => `"><img src=x onerror=alert(1)>&#${campo}`;
const semAmbiguo = () => "";

test("o destaque corta o texto como o highlightMatch, sem interpretar HTML", () => {
  const { highlightMatch, escapeHtml } = createDomUtils({});
  // Mesmo resultado do highlightMatch antigo, montando o HTML a partir dos trechos.
  const comoHtml = trechos => trechos.map(([parte, casou]) => casou ? `<span class="serial-match">${escapeHtml(parte)}</span>` : escapeHtml(parte)).join("");
  for (const texto of [carga("serial"), "BRJ0001", "abcABCabc", "a.b*c(d)", ""]) {
    for (const consulta of ["", "  ", "img", "<img", '">', "#serial", "abc", "B", ".", "*c(", "&"]) {
      assert.equal(comoHtml(trechosDestaque(texto, consulta)), highlightMatch(texto, consulta), `${JSON.stringify(texto)} / ${JSON.stringify(consulta)}`);
    }
  }
  assert.deepEqual(trechosDestaque("", "a"), []);
  assert.deepEqual(trechosDestaque("BRJ0001", ""), [["BRJ0001", false]]);
  assert.deepEqual(trechosDestaque("xBRjb", "brj"), [["x", false], ["BRj", true], ["b", false]]);
  assert.deepEqual(trechosDestaque("<img>", "<IMG"), [["<img", true], [">", false]]);
});

test("linha de equipamento: série sem espaços, local padrão PR, detalhe e Sem usuário", () => {
  const cheia = linhaEquipamento({ serial: ` ${carga("serial")} `, modelo: carga("modelo"), usuarios_logados: ` ${carga("usuario")} `, usuarios_logados_origem: "manual", retirada_cidade: carga("cidade") }, 2, semAmbiguo);
  assert.deepEqual(cheia, {
    indice: 2, numero: carga("serial"), local: carga("cidade"),
    modelo: `${carga("modelo")} · ${carga("usuario")} (M)`, tituloModelo: `${carga("modelo")} · ${carga("usuario")} (M)`,
    semUsuario: false, campo: "", rotulo: "",
  });
  const vazia = linhaEquipamento({ serial: "BRJ1" }, 0, semAmbiguo);
  assert.equal(vazia.local, "PR");
  assert.equal(vazia.modelo, "");
  assert.equal(vazia.tituloModelo, "", "title vazio continua presente (title=\"\")");
  assert.equal(vazia.semUsuario, true);
  // Sem usuário logado, o texto dos candidatos (loggedUserMarkers) entra no detalhe e tira o "Sem usuário".
  const ambigua = linhaEquipamento({ serial: "BRJ1", modelo: "M", usuarios_logados_candidatos: ["ana", "bia"] }, 0, candidatos => candidatos.join(" ou "));
  assert.equal(ambigua.modelo, "M · ana ou bia");
  assert.equal(ambigua.semUsuario, false);
});

test("linha de chamado: aba com rótulo, pílula \"encontrado em\" só para campos conhecidos e aria-label", () => {
  const chamado = linhaChamado({ numero: carga("numero"), aba: carga("aba"), campo: "solicitante" }, 3);
  assert.deepEqual(chamado, {
    indice: 3, numero: carga("numero"), local: carga("aba"), modelo: "Chamado Sebrae", tituloModelo: null, semUsuario: false,
    campo: "encontrado em: solicitante", rotulo: [carga("numero"), carga("aba"), "Chamado Sebrae", "encontrado em: solicitante"].join(", "),
  });
  const rotulo = campo => linhaChamado({ numero: "UTIC-1", aba: "novos", campo }, 0).campo;
  assert.equal(linhaChamado({ numero: "UTIC-1", aba: "finalizados", campo: "numero" }, 0).local, "Finalizados");
  assert.equal(linhaChamado({ numero: "UTIC-1", aba: "novos" }, 0).local, "Novos");
  assert.equal(linhaChamado({ numero: "UTIC-1", aba: "antigos" }, 0).local, "Antigos");
  assert.equal(rotulo("titulo"), "encontrado em: título");
  assert.equal(rotulo("descricao"), "encontrado em: descrição");
  assert.equal(rotulo("os_vinculada"), "encontrado em: OS vinculada");
  assert.equal(rotulo("numero"), "", "achado pelo próprio número: sem pílula");
  assert.equal(rotulo(carga("campo")), "", "campo desconhecido: sem pílula");
  for (const chave of ["__proto__", "constructor", "toString"]) {
    assert.equal(rotulo(chave), "", `campo ${chave}: sem pílula`);
    assert.equal(linhaChamado({ numero: "UTIC-1", aba: chave }, 0).local, chave, `aba ${chave} sai como texto`);
  }
  assert.equal(linhaChamado({ numero: "UTIC-1", aba: "novos", campo: "numero" }, 0).rotulo, "UTIC-1, Novos, Chamado Sebrae");
});

test("linha de OS: fonte Oracle ou Simpress, detalhe com série, status e UTIC", () => {
  const os = linhaOs({ fonte: "oracle", os: carga("os"), serie: carga("serie"), status: carga("status"), utic: carga("utic"), campo: "chamado_vinculado" }, 4);
  const detalhe = [carga("serie"), carga("status"), carga("utic")].join(" · ");
  assert.deepEqual(os, {
    indice: 4, numero: carga("os"), local: "Oracle", modelo: detalhe, tituloModelo: detalhe, semUsuario: false,
    campo: "encontrado em: chamado vinculado", rotulo: [carga("os"), "Oracle", detalhe, "encontrado em: chamado vinculado"].join(", "),
  });
  const simpress = linhaOs({ fonte: "simpress", os: "7285", serie: "S", status: "x", utic: null, campo: "os" }, 0);
  assert.equal(simpress.local, "Simpress");
  assert.equal(simpress.modelo, "S · x");
  assert.equal(simpress.campo, "");
});

test("a loja começa com a contagem estática e avisa quem assina", () => {
  const loja = criarLojaAutocomplete();
  assert.equal(loja.ler().contagem, "0");
  assert.equal(loja.ler().vazio, null);
  assert.equal(loja.ler().versao, 0);
  let avisos = 0;
  const sair = loja.assinar(() => { avisos += 1; });
  loja.atualizar({ contagem: "3", versao: 1 });
  sair();
  loja.atualizar({ contagem: "4" });
  assert.equal(avisos, 1);
  assert.equal(loja.ler().contagem, "4");
  assert.equal(loja.ler().versao, 1);
});
