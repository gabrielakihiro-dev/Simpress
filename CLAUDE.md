Regras do Simpress para o Claude Code; a fonte única é o `AGENTS.md` (Codex, Cursor e Antigravity leem o mesmo).

@AGENTS.md

## Somente Claude Code

- Maestro: agentes em `.claude/agents/`; siga "Delegação em subagentes" em `docs/desenvolvimento/regras-agentes.md`.
- Nuvem: leia "Sessões na nuvem" em `docs/desenvolvimento/regras-agentes.md`.
- Antes de abrir PR: rode `/ponytail-review` na mudança e corrija o que vier em "Corrigir antes" (regra do usuário, 24/11/2026).
- Antes de abrir PR (regra do usuário, 03/12/2026): passe pelo maestro (`revisor` na mudança; `advisor` antes de concluir) e diga na resposta quais agentes rodou; não faça tudo direto.
- PR aberto (regra do usuário, 24/11/2026): ligue o Auto-fix na hora (`ccd_pr` `set_monitor`, `auto_fix: true`), sem perguntar. Regra do usuário (04/12/2026): depois de revisada e verde, mescle na `main` (`--merge`), na ordem numérica e um PR por vez, e faça `git pull` após a CI da `main`.
- Advisor: mantenha `/advisor opus` ativo em todo chat e consulte-o antes de concluir síntese, arquitetura ou verificação de segurança.
- Graphify: ao analisar arquitetura ou relações entre arquivos, siga `docs/desenvolvimento/regras-agentes.md`, seção "Graphify".
- Ponytail (`/ponytail` e skills `ponytail-*`): resposta inteira em português, inclusive títulos e rótulos ("O que esta mudança faz", "Corrigir antes", "Deveria corrigir", "Opcional", "Veredito"); só código, comandos, caminhos e erros em inglês.
