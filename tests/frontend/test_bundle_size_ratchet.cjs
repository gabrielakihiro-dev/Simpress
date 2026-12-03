// Catraca de tamanho: o JS da partida em static/dist/ (react-entry.js + aplicacao-*.js + react-*.js) não passa da base.
// Para baixar a base depois de reduzir: node tests/frontend/support/bundle_size_ratchet.cjs --update
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  COMANDO_ATUALIZAR,
  DEFAULT_BASELINE_PATH,
  checkBundleSize,
  explain,
  measurePartida,
  updateBaseline,
} = require("./support/bundle_size_ratchet.cjs");

function withDist(files, run) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "simpress-bundle-ratchet-"));
  try {
    for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(tmp, name), "x".repeat(bytes));
    return run(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test("o JS da partida de static/dist não passa da base de tamanho", () => {
  const baseline = JSON.parse(fs.readFileSync(DEFAULT_BASELINE_PATH, "utf8"));
  const result = checkBundleSize({ baseline });
  assert.ok(result.files.length >= 3, "a partida precisa ter react-entry, aplicacao e react");
  assert.ok(result.ok, explain(result, baseline));
});

test("autoteste: soma só a partida, ignora hash e painéis sob demanda", () => {
  withDist({ "react-entry.js": 10, "aplicacao-AAA.js": 100, "react-BBB.js": 50, "cobertura-CCC.js": 999 }, (dist) => {
    assert.equal(measurePartida(dist).totalBytes, 160);
  });
  withDist({ "react-entry.js": 10, "aplicacao-ZZZ.js": 100, "react-QQQ.js": 50, "lembretes-XXX.js": 5 }, (dist) => {
    assert.equal(measurePartida(dist).totalBytes, 160);
  });
});

test("autoteste: falha acima da folga, passa dentro dela e explica como atualizar", () => {
  const baseline = { partidaBytes: 1000, folgaPercentual: 1 };
  withDist({ "react-entry.js": 10, "aplicacao-A.js": 1000 }, (dist) => {
    const r = checkBundleSize({ distDir: dist, baseline });
    assert.equal(r.limitBytes, 1010);
    assert.ok(r.ok);
  });
  withDist({ "react-entry.js": 11, "aplicacao-A.js": 1000 }, (dist) => {
    const r = checkBundleSize({ distDir: dist, baseline });
    assert.equal(r.ok, false);
    assert.ok(explain(r, baseline).includes(COMANDO_ATUALIZAR));
  });
});

test("autoteste: --update só baixa a base e nunca sobe", () => {
  withDist({ "aplicacao-A.js": 900 }, (dist) => {
    const baselinePath = path.join(dist, "base.json");
    fs.writeFileSync(baselinePath, JSON.stringify({ partidaBytes: 1000, folgaPercentual: 1 }), "utf8");
    assert.equal(updateBaseline({ distDir: dist, baselinePath }).updated, true);
    assert.equal(JSON.parse(fs.readFileSync(baselinePath, "utf8")).partidaBytes, 900);
    fs.writeFileSync(path.join(dist, "aplicacao-A.js"), "x".repeat(950));
    assert.equal(updateBaseline({ distDir: dist, baselinePath }).updated, false);
    assert.equal(JSON.parse(fs.readFileSync(baselinePath, "utf8")).partidaBytes, 900);
  });
});
