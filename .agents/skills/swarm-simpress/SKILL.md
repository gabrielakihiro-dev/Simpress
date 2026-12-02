---
name: swarm-simpress
description: Orquestra trabalhos paralelos grandes no Simpress com `/swarm`, distribuindo papéis do `simpress-maestro` exclusivamente entre Hydrogen, Neon e Carbon com isolamento `workspace: share` para economizar cota no AI Pro.
---

# Swarm Simpress (`/swarm`)

## Roteamento Híbrido (Opção A): conversa principal vs `invoke_subagent` vs `/swarm`

- **Tarefas triviais (1–3 passos):** resolva direto na conversa principal (**proibido** abrir subagente ou worker para evitar cold-start).
- **Mesmo modelo/esforço do chat principal:** use `invoke_subagent(TypeName="<agente>", Model="inherit", ...)` (ex.: chat em Hydrogen Medium → `executor`, `testador`, `front-react`, `testador-e2e`, `documentador`). Reutilize subagente ocioso do mesmo assunto via `send_message` em vez de abrir outro.
- **Modelo/esforço diferente do chat principal (worker pontual):** quando precisar de outra faixa (ex.: chat em Hydrogen Medium precisando de `revisor`/`implementador` em Neon High, `arquiteto` em Neon High/Carbon xHigh, ou `batedor` em Hydrogen Low quando o chat está em Neon), dispare **1 worker pontual** via `swarm(action="add", name="<papel>", model="...", workspace="inherit"|"share", brief="...")`, integre o resultado e chame `swarm(action="kill", name="...")` ao concluir.
- **Paralelismo completo (`/swarm`):** quando o usuário invocar `/swarm`, pedir equipe paralela ou houver **3+ frentes independentes** (ex.: back-end + front-end + testes + docs, ou auditoria fatiada).

## Setup do coordenador (AI Pro — zero Flash, zero 3.1 Pro)

1. Em `/swarm` multi-frente, carregue `swarm_pane` para preencher o Overview e nomeie o swarm com `swarm(action="title", title="<objetivo curto>")` (dispensável para 1 worker pontual se o foco for só o resultado).
2. Liste os modelos reais disponíveis com `swarm(action="models")` e escolha **exclusivamente** **Hydrogen**, **Neon** e **Carbon** entre os **10 agentes consolidados**:

| Modelo e esforço | Papel no `simpress-maestro` | `workspace` | Uso no `/swarm` |
|---|---|---|---|
| **Hydrogen (Low)** | `batedor`, `documentador` (leitura/glossário) | `"inherit"` (ou `"share"` se editar `.md`) | Busca em volume, resumo de logs/erros (`arquivo:linha`) e conferência com `GLOSSARY.md` |
| **Hydrogen (Medium)** | `executor`, `testador`, `testador-e2e`, `front-react`, `documentador` | `"share"` (autores em paralelo); `"inherit"` (leitura) | Execuções diretas e refatorações, testes Python/TDD, Playwright + WCAG 2.2 AA, React e `.md` |
| **Hydrogen (High)** | `depurador`, `executor` (multiarquivo complexo) | `"share"` | Depuração de causa raiz (teto 3 ciclos) e execuções diretas complexas |
| **Neon (Medium / High)** | `revisor` (Medium/High), `implementador` (High), `arquiteto` (High, 1ª tentativa) | `"inherit"` (`revisor`, `arquiteto`); `"share"` (`implementador`) | Ponytail `/review`, auditoria de segurança/LGPD, segunda opinião, automações críticas e arquitetura |
| **Carbon (High / xHigh)** | `arquiteto` (ou impasse de `implementador`/`depurador`) | `"inherit"` (`"share"` se editar) | **Somente escalonamento** quando o Neon (High) não conseguir resolver |

4. Para varrer ou migrar N arquivos/telas independentes com o mesmo papel, use sharding com `tasks`:
   `swarm(action="add", name="<papel>", tasks=["<alvo-1>", "<alvo-2>", ...], model="<Hydrogen|Neon|Carbon>", workspace="...", brief="...")`.
5. Dê no `brief` apenas os arquivos de propriedade do worker, as restrições do `AGENTS.md` e o critério de pronto.

## Proteção do notebook, integração e verificação única

- **Sem concorrência pesada:** cada worker roda apenas o teste focado da sua fatia (1 arquivo ou 1 spec por vez). **Nunca** rode `npm run verify` nem `npm run test:ui:e2e` em paralelo dentro de vários workers.
- **Integre antes de matar (`kill`):** `swarm(action="kill", name="...")` apaga o workspace `"share"`/`"branch"` do worker. Sempre integre (merge/cherry-pick) os commits do worker na branch principal do worktree **antes** de encerrar o worker.
- **Escalonamento ou troca sem perder histórico:** se um worker em `Neon` travar num problema muito difícil ou ficar sem cota, use `swarm(action="model", name="...", model="<Carbon|...>")` em vez de `kill` + `add`.
- **Fechamento no coordenador:** após integrar tudo, passe o diff pelo `revisor` (`Neon`), rode **um único** `npm run verify` (e `npm run test:ui:e2e` se mexeu em UI), faça commit/push, abra o `#PR` automaticamente, acompanhe a `#CI` da `#PR` até ficar verde, faça `gh pr merge` (respeitando a ordem numérica de PRs abertos), acompanhe a CI na `main` e execute `git pull` na `main` do checkout principal.
