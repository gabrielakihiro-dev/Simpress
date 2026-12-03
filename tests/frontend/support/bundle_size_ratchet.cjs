// Catraca de tamanho do JS da partida (react-entry.js + aplicacao-*.js + react-*.js) em static/dist/, o build commitado.
// Os painéis sob demanda (frontend/src/paineis.ts) ficam de fora: mover painel para lá é o que faz a base cair.
// Para baixar a base depois de reduzir a partida: node tests/frontend/support/bundle_size_ratchet.cjs --update
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const DEFAULT_DIST = path.join(ROOT, "static", "dist");
const DEFAULT_BASELINE_PATH = path.join(ROOT, "tests", "frontend", "bundle_size_baseline.json");
const COMANDO_ATUALIZAR = "node tests/frontend/support/bundle_size_ratchet.cjs --update";
// O hash do nome muda a cada build; o nome sem hash é o que identifica o arquivo.
const PARTIDA = [/^react-entry\.js$/, /^aplicacao-[\w-]+\.js$/, /^react-(?!entry\.js$)[\w-]+\.js$/];

function listPartida(distDir = DEFAULT_DIST) {
  if (!fs.existsSync(distDir)) throw new Error(`Pasta ${distDir} não existe; rode npm run build:react.`);
  return fs
    .readdirSync(distDir)
    .filter((name) => PARTIDA.some((re) => re.test(name)))
    .sort()
    .map((name) => ({ name, bytes: fs.statSync(path.join(distDir, name)).size }));
}

function measurePartida(distDir = DEFAULT_DIST) {
  const files = listPartida(distDir);
  return { files, totalBytes: files.reduce((acc, f) => acc + f.bytes, 0) };
}

function validateBaseline(baseline) {
  if (!baseline || typeof baseline !== "object" || Array.isArray(baseline)) {
    throw new Error("Base da catraca de tamanho inválida: esperado objeto JSON.");
  }
  if (!Number.isInteger(baseline.partidaBytes) || baseline.partidaBytes <= 0) {
    throw new Error("Base da catraca de tamanho inválida: 'partidaBytes' ausente.");
  }
  if (typeof baseline.folgaPercentual !== "number" || baseline.folgaPercentual < 0 || baseline.folgaPercentual > 5) {
    throw new Error("Base da catraca de tamanho inválida: 'folgaPercentual' deve estar entre 0 e 5.");
  }
}

function checkBundleSize({ distDir = DEFAULT_DIST, baseline }) {
  validateBaseline(baseline);
  const { files, totalBytes } = measurePartida(distDir);
  const limitBytes = Math.floor((baseline.partidaBytes * (100 + baseline.folgaPercentual)) / 100);
  return { files, totalBytes, limitBytes, ok: totalBytes <= limitBytes };
}

function explain({ totalBytes, limitBytes }, baseline) {
  return (
    `JS da partida (react-entry + aplicacao + react) tem ${totalBytes} bytes; o limite é ${limitBytes} ` +
    `(base ${baseline.partidaBytes} + ${baseline.folgaPercentual}%). Mova painel para carregamento sob demanda ` +
    `(frontend/src/paineis.ts) ou reduza o código. Se você REDUZIU a partida, baixe a base com: ${COMANDO_ATUALIZAR}`
  );
}

// Só baixa a base: recusa subir (subir exige decisão do usuário e edição explícita do JSON no PR).
function updateBaseline({ distDir = DEFAULT_DIST, baselinePath = DEFAULT_BASELINE_PATH } = {}) {
  const { totalBytes } = measurePartida(distDir);
  const atual = fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, "utf8")) : null;
  if (atual) {
    validateBaseline(atual);
    if (totalBytes >= atual.partidaBytes) {
      return { updated: false, totalBytes, previous: atual.partidaBytes };
    }
  }
  const next = { partidaBytes: totalBytes, folgaPercentual: atual ? atual.folgaPercentual : 1 };
  fs.writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return { updated: true, totalBytes, previous: atual ? atual.partidaBytes : null };
}

if (require.main === module) {
  if (process.argv.slice(2).includes("--update")) {
    const r = updateBaseline();
    if (r.updated) {
      console.log(`Base de tamanho atualizada: ${r.previous ?? "nova"} -> ${r.totalBytes} bytes.`);
    } else {
      console.error(
        `Base não alterada: a partida tem ${r.totalBytes} bytes, não menor que a base ${r.previous}. Rode npm run build:react antes.`
      );
      process.exit(1);
    }
  } else {
    const baseline = JSON.parse(fs.readFileSync(DEFAULT_BASELINE_PATH, "utf8"));
    const r = checkBundleSize({ baseline });
    if (!r.ok) {
      console.error(explain(r, baseline));
      process.exit(1);
    }
    console.log(`Tamanho OK: ${r.totalBytes} bytes (limite ${r.limitBytes}).`);
  }
}

module.exports = {
  COMANDO_ATUALIZAR,
  DEFAULT_BASELINE_PATH,
  checkBundleSize,
  explain,
  listPartida,
  measurePartida,
  updateBaseline,
};
