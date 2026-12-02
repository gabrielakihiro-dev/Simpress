# Regras de `tests/`

Testes do Python, do front-end (`tests/frontend`) e e2e (`tests/e2e`). Valem junto com o `AGENTS.md` da raiz; texto integral em `docs/desenvolvimento/regras-agentes.md`, sob "Regras movidas do AGENTS.md (10/11/2026)".

- `npm run verify` (ou `node scripts/verify.cjs`) roda as checagens do CI: testes Python, `node --test`, `node --check`, `compileall`, `mypy` gradual e busca de credenciais.
- Catraca de coringas (`tests/frontend/test_any_ratchet.cjs`): confere pela AST do TypeScript `AnyKeyword`, `Qualquer` e `as unknown as` em `frontend/src/` e `frontend/types/` contra `tests/frontend/any_ratchet_baseline.json`. Ao limpar arquivos, atualize a base com `node tests/frontend/support/any_ratchet.cjs --update` (nunca edite o JSON à mão).
- Mudança de interface também roda `npm run test:ui:e2e` (Playwright).
- Testes de privacidade não podem ser enfraquecidos: `tests/test_maintenance_contracts.py` e `tests/frontend/test_transporte_ux_ticket.cjs` proíbem `@simpress.com.br` e outros dados pessoais no HTML e no JS. Doc: `docs/operacao/automacao-chrome.md`, seção do ticket UX.
- Assistente: teste com cliente falso (`tests/test_assistant*.py`) e, além dele, peça a mudança ao assistente real no servidor local e confira na tela. Doc: `docs/cockpit-prompts/15-assistente.md`.
- Termo aprovado que muda se propaga para os testes junto com interface e validação.
- Dados reais ou operacionais (`data/state`, planilhas) nunca entram em fixtures versionadas; use dados sintéticos. Doc: `docs/operacao/regras-cadastro-historico.md`.
- Cada critério de aceite dado como pronto traz `AC: <critério> — PROVEN BY <evidência>`; no máximo 3 ciclos de correção sobre a mesma falha.
- Captura `*-win32.png` desatualizada por mudança de tela intencional: só o usuário regrava no Windows; passos em `docs/desenvolvimento/regras-agentes.md`, "Capturas de referência win32 (Playwright)".
