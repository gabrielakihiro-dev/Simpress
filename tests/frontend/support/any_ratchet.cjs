// Catraca de coringas TypeScript (nós AnyKeyword, referências a Qualquer e `as unknown as`) usando a AST do pacote `typescript`.
// Uso para atualizar a base depois de limpar um arquivo: node tests/frontend/support/any_ratchet.cjs --update
"use strict";

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const DEFAULT_SCOPES = ["frontend/src", "frontend/types"];
const DEFAULT_BASELINE_PATH = path.join(ROOT, "tests", "frontend", "any_ratchet_baseline.json");
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);
const METRICS = ["anyKeyword", "qualquer", "asUnknownAs"];
const ZERO_COUNTS = Object.freeze({ anyKeyword: 0, qualquer: 0, asUnknownAs: 0 });

function loadTypescript() {
  try {
    return require("typescript");
  } catch {
    // Em worktree sem node_modules, reutiliza o pacote do checkout principal (mesma regra de scripts/verify.cjs).
    const res = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    if (!res.error && res.status === 0) {
      const commonDir = res.stdout.trim();
      if (commonDir && path.basename(commonDir) === ".git") {
        const candidate = path.join(path.resolve(commonDir, ".."), "node_modules", "typescript");
        if (fs.existsSync(candidate)) return require(candidate);
      }
    }
    throw new Error("Pacote typescript não encontrado em node_modules.");
  }
}

const ts = loadTypescript();

function listTypescriptFiles(rootDir, scopes) {
  const files = [];
  const walk = (absDir) => {
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const absPath = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(absPath);
      } else if (TS_EXTENSIONS.has(path.extname(entry.name))) {
        files.push(path.relative(rootDir, absPath).split(path.sep).join("/"));
      }
    }
  };
  for (const scope of scopes) {
    const absScope = path.join(rootDir, scope);
    if (fs.existsSync(absScope)) walk(absScope);
  }
  return files.sort();
}

function unwrapParens(expr) {
  let current = expr;
  while (current && ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isQualquerReference(node) {
  if (!ts.isIdentifier(node) || node.text !== "Qualquer" || !node.parent) return false;
  const parent = node.parent;
  return (
    ts.isTypeReferenceNode(parent) ||
    ts.isQualifiedName(parent) ||
    ts.isTypeAliasDeclaration(parent) ||
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isExpressionWithTypeArguments(parent) ||
    ts.isImportTypeNode(parent)
  );
}

function isAsUnknownAs(node) {
  if (!ts.isAsExpression(node) && !ts.isTypeAssertionExpression(node)) return false;
  const inner = unwrapParens(node.expression);
  return Boolean(
    inner &&
      (ts.isAsExpression(inner) || ts.isTypeAssertionExpression(inner)) &&
      inner.type.kind === ts.SyntaxKind.UnknownKeyword
  );
}

function countSourceWildcards(filePath, content) {
  const scriptKind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
  let anyKeyword = 0;
  let qualquer = 0;
  let asUnknownAs = 0;

  function visit(node) {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      anyKeyword += 1;
    } else if (isQualquerReference(node)) {
      qualquer += 1;
    } else if (isAsUnknownAs(node)) {
      asUnknownAs += 1;
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return { anyKeyword, qualquer, asUnknownAs };
}

function scanWildcards(rootDir = ROOT, scopes = DEFAULT_SCOPES) {
  const files = listTypescriptFiles(rootDir, scopes);
  const counts = {};
  for (const relPath of files) {
    const content = fs.readFileSync(path.join(rootDir, relPath), "utf8");
    counts[relPath] = countSourceWildcards(relPath, content);
  }
  return counts;
}

function buildBaseline(rootDir = ROOT, scopes = DEFAULT_SCOPES) {
  const scanned = scanWildcards(rootDir, scopes);
  const arquivos = {};
  for (const relPath of Object.keys(scanned).sort()) {
    const c = scanned[relPath];
    if (c.anyKeyword > 0 || c.qualquer > 0 || c.asUnknownAs > 0) {
      arquivos[relPath] = c;
    }
  }
  return {
    escopo: [...scopes],
    arquivos,
  };
}

function validateBaseline(baseline) {
  if (!baseline || typeof baseline !== "object" || Array.isArray(baseline)) {
    throw new Error("Arquivo base da catraca inválido: esperado objeto JSON.");
  }
  if (!baseline.arquivos || typeof baseline.arquivos !== "object" || Array.isArray(baseline.arquivos)) {
    throw new Error("Arquivo base da catraca inválido: campo 'arquivos' ausente.");
  }
  for (const [file, counts] of Object.entries(baseline.arquivos)) {
    if (!counts || typeof counts !== "object" || Array.isArray(counts)) {
      throw new Error(`Entrada inválida na base da catraca para ${file}.`);
    }
    for (const metric of METRICS) {
      const value = counts[metric];
      if (!Number.isInteger(value) || value < 0) {
        throw new Error(`Contagem inválida para ${file}.${metric}: ${value}.`);
      }
    }
  }
}

function checkRatchet({ rootDir = ROOT, baseline, scopes = baseline?.escopo || DEFAULT_SCOPES }) {
  validateBaseline(baseline);
  const scanned = scanWildcards(rootDir, scopes);
  const violations = [];
  for (const [file, actual] of Object.entries(scanned)) {
    const limit = baseline.arquivos[file] || ZERO_COUNTS;
    for (const metric of METRICS) {
      if (actual[metric] > limit[metric]) {
        violations.push({
          file,
          metric,
          limit: limit[metric],
          actual: actual[metric],
        });
      }
    }
  }
  return {
    checkedFiles: Object.keys(scanned).length,
    violations,
  };
}

function writeBaseline(baselinePath = DEFAULT_BASELINE_PATH, rootDir = ROOT, scopes = DEFAULT_SCOPES) {
  const baseline = buildBaseline(rootDir, scopes);
  fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, "utf8");
  return baseline;
}

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  if (args.has("--update")) {
    const baseline = writeBaseline();
    const filesCount = Object.keys(baseline.arquivos).length;
    const totals = Object.values(baseline.arquivos).reduce(
      (acc, c) => ({
        anyKeyword: acc.anyKeyword + c.anyKeyword,
        qualquer: acc.qualquer + c.qualquer,
        asUnknownAs: acc.asUnknownAs + c.asUnknownAs,
      }),
      { anyKeyword: 0, qualquer: 0, asUnknownAs: 0 }
    );
    console.log(
      `Base da catraca atualizada em ${path.relative(ROOT, DEFAULT_BASELINE_PATH)} (${filesCount} arquivos; anyKeyword=${totals.anyKeyword}, qualquer=${totals.qualquer}, asUnknownAs=${totals.asUnknownAs}).`
    );
  } else {
    const baseline = JSON.parse(fs.readFileSync(DEFAULT_BASELINE_PATH, "utf8"));
    const result = checkRatchet({ baseline });
    if (result.violations.length > 0) {
      console.error("Violações da catraca:", result.violations);
      process.exit(1);
    }
    console.log(`Catraca OK (${result.checkedFiles} arquivos verificados).`);
  }
}

module.exports = {
  DEFAULT_BASELINE_PATH,
  DEFAULT_SCOPES,
  METRICS,
  buildBaseline,
  checkRatchet,
  countSourceWildcards,
  scanWildcards,
  writeBaseline,
};
