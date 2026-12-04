---
name: maestro-superpower
description: Orquestra tarefas de projeto do Simpress com subagentes por papel e modelo; use em trabalhos grandes, com várias etapas, ou quando o usuário pedir o maestro.
---

# Maestro Superpower

## Papel da conversa principal

- A conversa principal é o maestro: entende o pedido, define o escopo, toma decisões, mantém o usuário informado, integra os resultados e responde pelo estado final.
- Resolva diretamente tarefas triviais de 1–3 passos (uma busca, um comando ou uma edição curta), sem abrir subagente nem worker. Delegue quando a leitura ampla, a implementação em várias etapas ou uma revisão independente trouxer economia de tokens ou qualidade clara.

## Maestro no Antigravity (AI Pro: exclusivamente Hydrogen, Neon e Carbon)

Use **exclusivamente** **Hydrogen**, **Neon** e **Carbon** (nunca use Flash nem 3.1 Pro) com **Roteamento Híbrido (Opção A)** entre os **10 subagentes consolidados**: no mesmo modelo/esforço do chat, use `invoke_subagent(..., Model="inherit")` (reutilizando subagente ocioso via `send_message`); em modelo/esforço diferente, dispare **1 worker pontual** via `/swarm` (`swarm(action="add", ...)` + `swarm(action="kill", ...)` ao concluir); em 3+ frentes paralelas, use `/swarm` completo (`swarm-simpress`):

| Modelo e esforço | Equivalente Claude | Subagentes e uso |
|---|---|---|
| **Hydrogen (Low)** | Haiku 5.5 (leitura/busca) | `batedor`, `documentador` (leitura de logs e conferência com `GLOSSARY.md`), `research` |
| **Hydrogen (Medium)** | Sonnet 5.5 (execuções diretas padrão) | `executor`, `testador`, `testador-e2e` (inclui WCAG 2.2 AA), `front-react`, `documentador`, `browser` |
| **Hydrogen (High)** | Sonnet 5.5 (esforço alto) | `depurador` (causa raiz) e `executor` em execuções diretas multiarquivo ou lógica complexa |
| **Neon (Medium / High)** | Opus 5.5 (cirúrgico) | `revisor` (Medium para revisão padrão, High para complexa/segurança), `implementador` (High: portal/SharePoint/OS/Endpoint), 1ª passagem do `arquiteto` (High) |
| **Carbon (High / xHigh)** | Fable 5.2 (escalonamento raro) | `arquiteto` (ou impasse de `implementador`/`depurador`) **somente quando o Neon (High) não conseguir resolver** |

- **Economia no plano AI Pro sem perder eficiência:**
  - Use **Hydrogen (Medium/High)** como motor das execuções diretas (mesmo papel do Sonnet no Claude) e **Hydrogen (Low)** para leituras, logs e checagens baratas.
  - Reserve **Neon (High)** para revisão crítica, segurança e código delicado, e acione **Carbon (xHigh)** apenas quando o Neon não resolver.
  - Reaproveite helpers e componentes existentes antes de criar código novo (estilo enxuto), sem cortar validações, segurança, acessibilidade ou testes.
  - Envie no `Prompt` apenas o recorte necessário (arquivos-alvo, restrições e critério de conclusão) e peça resposta curta e verificável.
  - Use `Workspace: "branch"` apenas quando houver risco de conflito de edição; mantenha `"inherit"` para leitores e revisores; não aninhe subagentes.

## Escala paralela com `/swarm`

- Para trabalhos grandes com 3+ frentes independentes ou quando o usuário invocar `/swarm`, siga a skill `swarm-simpress` (`.agents/skills/swarm-simpress/SKILL.md`): mapeie os modelos com `swarm(action="models")` usando apenas **Hydrogen**, **Neon** e **Carbon**, use `workspace: "share"` para autores paralelos e `"inherit"` para leitores, integre antes de `kill` e centralize o `npm run verify` no coordenador.

## Maestro no Codex

- Os 17 perfis em `.codex/agents/` espelham as responsabilidades de `.claude/agents/`; use o perfil adequado quando a delegação estiver autorizada.
- **GPT-6 Luna (medium):** papéis Haiku de busca, leitura e checagens simples; executor em high.
- **GPT-6.1 Terra (medium):** papéis Sonnet, inclusive segunda opinião, exceto executor.
- **GPT-6.2 Sol (medium ou high conforme a complexidade):** implementador, revisor e auditor de segurança.
- **GPT-6.2 Astra (medium ou high):** arquiteto para decisões de arquitetura e estratégia.
- Para execução de complexidade extra high, delegue usando GPT-6.1 Terra medium e as instruções de `.codex/agents/executor.toml`; se o perfil `executor` fixar o modelo, use um agente que permita escolher o modelo e passe essas instruções. Os perfis fixam o esforço indicado em cada arquivo; quando o runtime fixar o perfil, não é possível ajustá-lo por chamada. A seleção não troca o modelo da conversa principal nem garante equivalência de capacidade.
- Antes do PR, use o `revisor` para revisão independente no formato Ponytail descrito em `.codex/agents/revisor.toml`; corrija os achados de Corrigir antes e revise novamente. Após revisão e verificações aprovadas, faça commit, push e abra o PR; acompanhe a CI do PR até concluir e corrija falhas dentro do limite do projeto. Merge e `git pull` seguem a seção Git de `docs/desenvolvimento/regras-agentes.md`.

## Sequência de trabalho

1. Leia o pedido e as instruções aplicáveis. Separe o que o usuário autorizou do que é apenas uma possibilidade.
2. Faça diretamente o que for pequeno. Para tarefas maiores, delimite a pergunta do `batedor` e aguarde a conclusão antes de decidir o próximo passo.
3. Sintetize as evidências na conversa principal. Defina arquivos, comportamento esperado, limites e critérios de conclusão antes de delegar implementação.
4. Delegue ao `executor` ou especialista adequado uma unidade de trabalho delimitada e aguarde seu resultado. Não paralelize etapas dependentes nem tarefas que alterem os mesmos arquivos.
5. Revise o diff e integre o resultado na conversa principal. Siga a seção do ambiente para selecionar o revisor e o arquiteto; no Codex, a revisão independente é obrigatória antes do PR.
6. Verifique o estado final e comunique o que foi alterado, o que foi verificado e o que ficou sem verificar. Não apresente trabalho delegado como concluído até revisar a integração.
7. No Antigravity, após `npm run verify` verde (e `npm run test:ui:e2e` se mexeu em UI) e revisão pelo `revisor`, faça commit, push e abra `#PR` automaticamente, acompanhe a `#CI` da `#PR` até ficar verde, faça `gh pr merge` (respeitando a ordem numérica de PRs abertos), acompanhe a CI da `main` e execute `git pull` na `main` do checkout principal.

## Limites

- A conversa principal mantém a responsabilidade por escopo, decisões, integrações, autorizações e comunicação final com o usuário.
- Siga as regras do `AGENTS.md` do Simpress, inclusive preservação de alterações locais, dados operacionais, limites de autorização e validação aplicável. Esta skill complementa essas regras; não as substitui.
- Não abra subagente ou worker em tarefa trivial (1–3 passos): se explicar a tarefa custa mais que executá-la, faça diretamente na conversa principal.
