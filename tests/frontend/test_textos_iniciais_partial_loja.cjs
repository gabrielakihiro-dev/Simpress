// Texto inicial duplicado: o fallback sem bundle (cockpit-tool-panels.ts) e a pintura antes do React mostram o texto do
// partial; a loja repete o mesmo valor depois que o `montar` esvazia o alvo. Se um mudar sem o outro, a tela pisca ou
// muda de texto ao ligar o React. Só dados estáticos: o partial lido como texto e as lojas criadas sem DOM.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { criarLojaPlanilhas } = require("../../frontend/src/paineis/ferramentas-cockpit/planilhas-loja.ts");
const { criarLojaOs } = require("../../frontend/src/paineis/ferramentas-cockpit/os-loja.ts");
const { criarLojaRelatorio } = require("../../frontend/src/paineis/ferramentas-cockpit/relatorio-loja.ts");
const { criarLojaAbas } = require("../../frontend/src/paineis/sebrae-dashboard/lojas.ts");

const raiz = path.join(__dirname, "..", "..", "frontend");
const partials = fs.readdirSync(path.join(raiz, "partials")).filter(n => n.endsWith(".html"))
  .map(n => fs.readFileSync(path.join(raiz, "partials", n), "utf8")).join("\n");
const fonte = arquivo => fs.readFileSync(path.join(raiz, "src", "paineis", arquivo), "utf8");

// Texto direto do elemento com o id no partial (até o primeiro `<`); falha se o id sumir ou repetir.
function textoDoPartial(id) {
  const achados = [...partials.matchAll(new RegExp(`id="${id}"[^>]*>([^<]*)<`, "g"))];
  assert.equal(achados.length, 1, `#${id} deve aparecer uma vez no partial`);
  return achados[0][1];
}

test("planilhas: o status inicial da loja é o texto do partial", () => {
  assert.equal(criarLojaPlanilhas().ler().status, textoDoPartial("cockpit-sheets-status"));
});

test("planilhas: título e subtítulo sem seleção (literais de planilhas.tsx) são os do partial", () => {
  assert.equal(criarLojaPlanilhas().ler().selecionada, "");
  const codigo = fonte("ferramentas-cockpit/planilhas.tsx");
  assert.ok(codigo.includes(`atual.label : "${textoDoPartial("cockpit-sheets-detail-title")}"`));
  assert.ok(codigo.includes(`: "${textoDoPartial("cockpit-sheets-detail-sub")}"`));
});

test("Chamados: o texto da importação no estado inicial é o do partial", () => {
  // estado.ts importa a API (não carrega no Node): lê o literal do estado inicial no código.
  const inicial = /let estado: Estado = \{[\s\S]*?textoGestao: "([^"]*)"/.exec(fonte("cockpit-chamados/estado.ts"));
  assert.ok(inicial, "estado inicial de cockpit-chamados/estado.ts não encontrado");
  assert.equal(inicial[1], textoDoPartial("cockpit-tickets-manage-version"));
});

test("contagens das abas (OS e Chamados do F5): loja sem número mostra o 0 do partial", () => {
  assert.equal(criarLojaOs().ler().abas, null);
  assert.equal(criarLojaAbas().ler().abas, null);
  for (const id of ["os-abertas-contagem", "os-finalizadas-contagem", "sebrae-novos-contagem", "sebrae-antigos-contagem", "sebrae-destaques-contagem", "sebrae-finalizados-contagem"]) {
    assert.equal(textoDoPartial(id), "0", id);
  }
  assert.ok(fonte("ferramentas-cockpit/os-resumo.tsx").includes("?? 0"));
  assert.ok(fonte("sebrae-dashboard/abas.tsx").includes("?? 0"));
});

test("alvos cuja loja começa vazia (null ou texto vazio) saem vazios no partial", () => {
  assert.equal(criarLojaOs().ler().kpis, null);
  assert.equal(criarLojaRelatorio().ler().pilulas, null);
  assert.equal(criarLojaRelatorio().ler().contagens, null);
  assert.equal(criarLojaRelatorio().ler().selo, null);
  assert.equal(criarLojaPlanilhas().ler().kpis.length, 0);
  for (const id of ["cockpit-tickets-kpis", "cockpit-tickets-triage", "cockpit-sheets-kpis", "cockpit-sheets-list-body", "cockpit-alias-kpis", "cockpit-alias-list",
    "cockpit-monthly-periods", "cockpit-monthly-period", "rel-os-contagem", "rel-sebrae-contagem", "sebrae-filtro-resultado", "sebrae-destaque-anuncio", "sebrae-destaques-resumo",
    "sebrae-rascunho-status", "sebrae-fechar-status"]) assert.equal(textoDoPartial(id).trim(), "", id);
});
