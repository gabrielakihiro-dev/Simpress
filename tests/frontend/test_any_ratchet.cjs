// Catraca de coringas TypeScript (AnyKeyword, Qualquer e `as unknown as`) em frontend/src/ e frontend/types/.
// Para atualizar a base depois de limpar um arquivo: node tests/frontend/support/any_ratchet.cjs --update
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  DEFAULT_BASELINE_PATH,
  buildBaseline,
  checkRatchet,
  countSourceWildcards,
  writeBaseline,
} = require("./support/any_ratchet.cjs");

function withTempWorkspace(files, run) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "simpress-any-ratchet-"));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const absPath = path.join(tmpDir, relPath);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, content, "utf8");
    }
    return run(tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test("nenhum arquivo de frontend/src ou frontend/types sobe os coringas acima da base", () => {
  const baseline = JSON.parse(fs.readFileSync(DEFAULT_BASELINE_PATH, "utf8"));
  const { checkedFiles, violations } = checkRatchet({ baseline });
  assert.ok(checkedFiles > 100, "a catraca precisa varrer os arquivos TypeScript de frontend/src e frontend/types");
  assert.deepEqual(
    violations,
    [],
    "catraca falhou: arquivo ganhou any/Qualquer/`as unknown as` (se você limpou arquivos, atualize com `node tests/frontend/support/any_ratchet.cjs --update`)"
  );
});

test("autoteste: falha se um arquivo existente ganhar coringa (any, Qualquer ou as unknown as)", () => {
  withTempWorkspace(
    {
      "frontend/src/exemplo.ts": "type Qualquer = any;\nexport const a: Qualquer = 1;\n",
      "frontend/types/globais.d.ts": "declare var ok: string;\n",
    },
    (tmpDir) => {
      const baseline = buildBaseline(tmpDir);
      assert.deepEqual(checkRatchet({ rootDir: tmpDir, baseline }).violations, []);

      // Ganha um `any` a mais
      fs.writeFileSync(
        path.join(tmpDir, "frontend/src/exemplo.ts"),
        "type Qualquer = any;\nexport const a: Qualquer = 1;\nexport const b: any = 2;\n",
        "utf8"
      );
      const anyUp = checkRatchet({ rootDir: tmpDir, baseline });
      assert.equal(anyUp.violations.length, 1);
      assert.deepEqual(anyUp.violations[0], {
        file: "frontend/src/exemplo.ts",
        metric: "anyKeyword",
        limit: 1,
        actual: 2,
      });

      // Ganha uma referência a `Qualquer`
      fs.writeFileSync(
        path.join(tmpDir, "frontend/src/exemplo.ts"),
        "type Qualquer = any;\nexport const a: Qualquer = 1;\nexport const b: Qualquer = 2;\n",
        "utf8"
      );
      const qualquerUp = checkRatchet({ rootDir: tmpDir, baseline });
      assert.equal(qualquerUp.violations.length, 1);
      assert.deepEqual(qualquerUp.violations[0], {
        file: "frontend/src/exemplo.ts",
        metric: "qualquer",
        limit: 2,
        actual: 3,
      });

      // Trocar `Qualquer` por `as unknown as` também falha (sem compensação entre métricas)
      fs.writeFileSync(
        path.join(tmpDir, "frontend/src/exemplo.ts"),
        "type Qualquer = any;\nexport const a = 1 as unknown as string;\n",
        "utf8"
      );
      const castUp = checkRatchet({ rootDir: tmpDir, baseline });
      assert.equal(castUp.violations.length, 1);
      assert.deepEqual(castUp.violations[0], {
        file: "frontend/src/exemplo.ts",
        metric: "asUnknownAs",
        limit: 0,
        actual: 1,
      });

      // Limpar o arquivo (contagem cai) continua passando
      fs.writeFileSync(path.join(tmpDir, "frontend/src/exemplo.ts"), "export const a = 1;\n", "utf8");
      assert.deepEqual(checkRatchet({ rootDir: tmpDir, baseline }).violations, []);
    }
  );
});

test("autoteste: falha se surgir arquivo novo com coringa e aceita arquivo novo limpo", () => {
  withTempWorkspace(
    {
      "frontend/src/limpo.ts": "export const valor: number = 1;\n",
    },
    (tmpDir) => {
      const baseline = buildBaseline(tmpDir);
      assert.deepEqual(baseline.arquivos, {});

      // Arquivo novo limpo passa
      fs.writeFileSync(path.join(tmpDir, "frontend/src/novo_limpo.ts"), "export const x: string = 'ok';\n", "utf8");
      assert.deepEqual(checkRatchet({ rootDir: tmpDir, baseline }).violations, []);

      // Arquivo novo com `any` falha
      fs.writeFileSync(path.join(tmpDir, "frontend/src/novo_com_any.ts"), "export const x: any = 1;\n", "utf8");
      const withAny = checkRatchet({ rootDir: tmpDir, baseline });
      assert.deepEqual(withAny.violations, [
        { file: "frontend/src/novo_com_any.ts", metric: "anyKeyword", limit: 0, actual: 1 },
      ]);

      // Arquivo novo com `Qualquer` ou `as unknown as` falha
      fs.unlinkSync(path.join(tmpDir, "frontend/src/novo_com_any.ts"));
      fs.writeFileSync(
        path.join(tmpDir, "frontend/src/novo_componente.tsx"),
        "import type { Qualquer } from './tipos';\nexport const C = ({ v }: { v: Qualquer }) => <span>{v as unknown as string}</span>;\n",
        "utf8"
      );
      const withBoth = checkRatchet({ rootDir: tmpDir, baseline });
      assert.deepEqual(withBoth.violations, [
        { file: "frontend/src/novo_componente.tsx", metric: "qualquer", limit: 0, actual: 2 },
        { file: "frontend/src/novo_componente.tsx", metric: "asUnknownAs", limit: 0, actual: 1 },
      ]);
    }
  );
});

test("AST ignora comentários e strings e conta writeBaseline de forma determinística", () => {
  const counts = countSourceWildcards(
    "frontend/src/comentarios.ts",
    [
      "// any Qualquer as unknown as",
      "/* type Qualquer = any; const x = y as unknown as string; */",
      "export const texto = 'any Qualquer as unknown as';",
      "export const obj = { Qualquer: 'any' };",
      "export const limpo: (number | string) = 1;",
    ].join("\n")
  );
  assert.deepEqual(counts, { anyKeyword: 0, qualquer: 0, asUnknownAs: 0 });

  withTempWorkspace(
    {
      "frontend/src/b.ts": "export const b = (x as unknown) as number;\n",
      "frontend/src/a.ts": "export const a: any = 1;\n",
      "frontend/types/ok.d.ts": "declare const ok: boolean;\n",
    },
    (tmpDir) => {
      const outPath = path.join(tmpDir, "baseline.json");
      const generated = writeBaseline(outPath, tmpDir);
      assert.deepEqual(Object.keys(generated.arquivos), ["frontend/src/a.ts", "frontend/src/b.ts"]);
      assert.deepEqual(generated.arquivos["frontend/src/b.ts"], { anyKeyword: 0, qualquer: 0, asUnknownAs: 1 });
      const loaded = JSON.parse(fs.readFileSync(outPath, "utf8"));
      assert.deepEqual(checkRatchet({ rootDir: tmpDir, baseline: loaded }).violations, []);
    }
  );
});
