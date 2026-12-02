# Regras do Simpress no Antigravity (`simpress-maestro`)

Espelho operacional do fluxo do Claude Code (`CLAUDE.md`) adaptado ao Antigravity para plano **AI Pro**, usando **exclusivamente** os modelos **Hydrogen**, **Neon** e **Carbon** (proibido usar Flash ou 3.1 Pro). Carregado automaticamente pelo plugin `.agents/plugins/simpress-maestro/`.

## 1. Pergunta inteligente de modelo e esforço no início da sessão

- Na primeira resposta de uma sessão nova no chat principal (nunca em subagente, em pedido direto/trivial de 1–3 passos, nem quando o usuário já informou no pedido), use `ask_question` **apenas quando a tarefa for média, grande ou ambígua** para escolher o par **Esforço — Modelo**, com a recomendação em primeiro `(Recommended)`:
  - Leitura, log, `.md` ou ajuste mínimo (se ambíguo) → `Low — Hydrogen (Recommended)`
  - Execução direta padrão (feature delimitada, teste, bug comum, tela React, refatoração) → `Medium — Hydrogen (Recommended)`
  - Execução direta complexa (multiarquivo, depuração de causa raiz) → `High — Hydrogen (Recommended)`
  - Código crítico / revisão / segurança (portal/SharePoint/OS/Endpoint, revisão pré-PR, `/swarm` complexo) → `High — Neon (Recommended)`
  - Impasse que o Neon não resolveu / arquitetura crítica → `xHigh — Carbon (Recommended)`
  - Opções apresentadas: `Low — Hydrogen`, `Medium — Hydrogen`, `High — Hydrogen`, `High — Neon`, `xHigh — Carbon` (reordenando para pôr a recomendada em primeiro).
- Se a escolha diferir do modelo/esforço ativo na sessão, informe em uma linha como trocar no seletor do Antigravity (ou prossiga na sessão atual).

## 2. Maestro obrigatório, Roteamento Híbrido (Opção A) e economia de tokens (AI Pro)

- **Sem cold-start em tarefa trivial:** tarefas de **1–3 passos** ficam na conversa principal (**proibido** abrir subagente ou worker).
- **Roteamento Híbrido (Opção A)** para os **10 subagentes consolidados** em `.agents/plugins/simpress-maestro/agents/` (`batedor`, `executor`, `front-react`, `depurador`, `testador`, `testador-e2e`, `documentador`, `implementador`, `revisor`, `arquiteto`):
  - **Mesmo modelo/esforço do chat principal** (ex.: Hydrogen Medium → `executor`, `testador`, `front-react`, `testador-e2e`, `documentador`): use `invoke_subagent(TypeName="<agente>", Model="inherit", ...)` (nunca Flash nem 3.1 Pro) e reutilize subagente ocioso do mesmo assunto via `send_message`.
  - **Modelo/esforço diferente do chat principal** (ex.: chat em Hydrogen Medium precisando de `revisor`/`implementador` em Neon High, `arquiteto` em Neon High/Carbon xHigh, ou `batedor` em Hydrogen Low quando o chat está em Neon): leia `swarm-simpress` e dispare **1 worker pontual** via `swarm(action="add", model="...", workspace="inherit"|"share")`, integrando e chamando `swarm(action="kill", ...)` ao concluir.
- Modelos por papel, revisão e escalonamento: `docs/desenvolvimento/regras-agentes.md`, seção "Regras de Monitoramento, Merge e CI (Antigravity)".
- Estilo enxuto: reaproveite código e helpers já existentes antes de criar código novo, sem cortar validações, tratamento de erro, segurança, acessibilidade ou testes.
- Graphify: siga `docs/desenvolvimento/regras-agentes.md`, seção "Graphify".

## 3. Revisão pré-PR (Ponytail `/review`), abertura automática de #PR, acompanhamento da #CI, merge e `git pull`

- **Ponytail `/review` obrigatório antes de abrir #PR:** em qualquer alteração de código ou entrega, rode uma revisão independente no formato Ponytail (`O que esta mudança faz`, `Corrigir antes`, `Deveria corrigir`, `Opcional`, `Veredito`, em português, com arquivo, linha e cenário de falha) usando `revisor` em **Neon Medium** (revisão padrão/enxuta) ou **Neon High** (revisão complexa, segurança/LGPD ou código crítico) — via worker pontual do `/swarm` se o chat estiver em Hydrogen, ou `invoke_subagent` se já estiver em Neon. Corrija tudo o que vier em **Corrigir antes** antes do commit/PR.
- **Ciclo completo automático no Antigravity (autorização do usuário em 25/11/2026):** em toda conversa no Antigravity que finalizar entrega em branch de worktree (nunca direto na `main`) com `npm run verify` verde (e `npm run test:ui:e2e` quando houver mudança de interface):
  1. Confira `git branch --show-current` e revise `git status` (nunca inclua `data/planilhas_entrada`, `data/state`, `.transactions` nem segredos).
  2–4. Commit, push, abertura/acompanhamento do PR, merge e `git pull`: siga `docs/desenvolvimento/regras-agentes.md`, seção "Regras de Monitoramento, Merge e CI (Antigravity)".

## 4. Integração com `/swarm` (worker pontual e trabalho paralelo)

- Use `invoke_subagent` para tarefas no mesmo modelo/esforço do chat e **1 worker pontual** via `swarm(action="add")` quando precisar de modelo/esforço diferente (Opção A híbrida). Para 3+ frentes independentes ou `/swarm` explícito, siga a skill `swarm-simpress` (`.agents/skills/swarm-simpress/SKILL.md`):
  - Consulte `swarm(action="models")` e selecione **exclusivamente** **Hydrogen**, **Neon** e **Carbon** (nunca Flash nem 3.1 Pro): Hydrogen (Low) para `batedor`/`documentador`, Hydrogen (Medium/High) para `executor`, `testador`, `testador-e2e`, `front-react`, `documentador` e `depurador`, Neon (Medium/High) para `revisor`, `implementador` e 1ª passagem de `arquiteto`, e Carbon (High/xHigh) só para escalonamento de `arquiteto` se Neon não resolver.
  - Use `workspace: "share"` para autores editando em paralelo e `workspace: "inherit"` para leitores/revisores.
  - Workers rodam apenas o teste focado da sua fatia; integre os commits dos workers antes de chamar `swarm(action="kill")` e execute um único `npm run verify` no coordenador antes de abrir o `#PR`.
