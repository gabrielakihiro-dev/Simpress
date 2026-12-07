// Coleta de peças: o resumo do cartão "Dados padrão" fala "1 contato" no singular e "<N> contatos" nos demais
// (textos aprovados em 07/12/2026). regras-puro.ts é carregado direto pelo Node.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { contatos } = require(path.resolve(__dirname, "../../frontend/src/paineis/coleta-pecas/regras-puro.ts"));

test("contatos(n): singular só para 1, plural nos demais", () => {
  assert.equal(contatos(1), "1 contato");
  assert.equal(contatos(2), "2 contatos");
  assert.equal(contatos(0), "0 contatos");
});

test("o link do cartão Dados padrão usa o rótulo aprovado, sem o texto antigo", () => {
  const tela = fs.readFileSync(path.resolve(__dirname, "../../frontend/src/paineis/coleta-pecas/tela.tsx"), "utf8");
  assert.ok(!tela.includes("Ver dados padrão salvos"));
  assert.ok(tela.includes("Dados padrão da coleta"));
});
