# Acabamento da migração React — plano das 4 etapas

Escrito em 30/11/2026 a partir da `main` no commit `8a5134dd` (pós-Bloco 4c e pós-Dia 4, PR #458). **Execução começa na quarta-feira, 02/12/2026**, pelo bloco E1-B1.

Continua `docs/planos/migracao-react-vite.md`. Aquele plano levou a interface para React + Vite + TypeScript; este fecha o acabamento: tipos reais, painéis declarativos, bundle menor. A raiz React única, última etapa, o usuário decidiu em 04/12/2026 não fazê-la (D3), e o plano termina na Etapa 3.

## Resumo para leigo

- **Etapa 1 — Tipos reais.** O código usa um tipo coringa (`any`, apelidado `Qualquer`). Onde ele aparece, o TypeScript (a ferramenta que confere os tipos) para de conferir: se alguém passar um número onde deveria ir texto, nada avisa. A etapa troca o coringa pelo tipo verdadeiro. **Nada muda na tela**, e cada bloco prova isso comparando o código empacotado antes e depois.
- **Etapa 2 — Painéis declarativos.** Alguns painéis ainda montam a tela "à mão" (criam elementos um a um). A etapa os reescreve no jeito React (descrever a tela e deixar o React desenhar). Muda o código por dentro; IDs, textos e comportamento ficam iguais.
- **Etapa 3 — Partida mais leve.** No início da etapa, 23 de 35 painéis carregavam quando o site abre; hoje são 16 (19 sob demanda). A etapa passa para "sob demanda" (carrega só quando o usuário abre o painel) os que puderem, e mede o ganho.
- **Etapa 4 — Raiz React única (encerrada, não será feita).** Hoje o HTML da página é montado pelo Python a partir de 7 pedaços (`frontend/partials/`) e o React encaixa "ilhas" nele. A etapa faria o React desenhar a página inteira. Em 04/12/2026 o usuário decidiu não fazer, seguindo a recomendação do arquiteto. A página continua como hoje, montada pelo Python, e quem usa o app não vê diferença. Não há etapa pendente.

### Termos usados abaixo

- **Catraca:** teste que guarda, por arquivo, quantos coringas ainda existem. O número pode cair, nunca subir; quem limpa um arquivo atualiza a base para o número novo.
- **Ponte síncrona / assíncrona:** é como o código antigo chama uma função de um painel React. Na síncrona, a função tem que estar carregada e responde na hora; na assíncrona, quem chama espera o painel carregar.
- **Painel sob demanda:** painel cujo código só baixa quando o usuário o abre. Só dá para fazer com painéis de ponte assíncrona.
- **`flushSync`:** comando do React que desenha a tela na hora, em vez de deixar para o quadro seguinte. Serve quando o código antigo lê a tela logo depois de mandar desenhar.
- **Ilha:** trecho da página que o React controla dentro do HTML montado pelo Python.
- **Esqueleto:** HTML mínimo (fundo e moldura) que aparece enquanto o JavaScript carrega, para a página não ficar em branco.
- **Auto-fix:** recurso do app que vigia o PR e corrige falhas de CI e comentários de revisão sozinho.

## Ordem e calendário

- Um bloco por sessão, worktree, branch e PR. **Em sequência, nunca em paralelo**: o notebook é fraco e vários blocos editam o mesmo arquivo-base da catraca.
- O bloco seguinte começa depois que o anterior foi mesclado na `main`. Se a branch ficar para trás, `git merge origin/main` (rebase em branch já enviada exige force push, que `AGENTS.md` proíbe sem autorização).
- `static/dist` é commitado e nunca editado à mão. Com conflito nele, a exceção permitida é apagar a pasta e regerar com `npm run build:react` (`docs/arquitetura/estrutura_frontend.md:7`).
- Início: **quarta 02/12/2026 com E1-B1**. Sem datas fixas para os demais: o ritmo depende das revisões e dos merges.
- Ordem: Etapa 1 inteira → Etapa 2 → Etapa 3 → decisão E4-B0 (feita em 04/12/2026: não fazer a Etapa 4). O plano termina na Etapa 3 e no E4-B0.
- Etapa 3 depende da 2: painel convertido pode trocar ponte síncrona por assíncrona e então sair da partida.

## Decisões do usuário

| Id | Decisão | Recomendação | Bloqueia |
|---|---|---|---|
| D1 (decidida; executada no E2-B2 (ver Andamento); decisão tomada até o E2-B2 e registrada em 04/12/2026) | Três painéis da Etapa 2 estavam na lista "Fica imperativo de propósito" de `docs/planos/migracao-react-vite.md`: `resultado-comparacao`, detalhe de Apelidos com Restaurar/Excluir (o item do detalhe de Apelidos, que é o `historico-apelidos`) e `tabela-os.ts`/`paineis.ts` (é o `paineis-dados`). Partes de `contatos-regionais`, `transporte` e `cartao-equipamento` estão nos "miúdos". | Executada: `historico-apelidos` foi convertido em E2-B2 (pequeno, escrita só local), revendo o item do detalhe de Apelidos. O motivo daquele item era que os botões Restaurar/Excluir eram entregues às funções de desfazer e excluir, que os travavam com `disabled`; no React, a trava virou estado do componente (`pendente`) e as funções recebem um aviso de fim em vez do botão. Critério de entrada do E2-B2: spec provando que clique duplo não envia duas vezes, verde antes da conversão; **manter imperativos** `resultado-comparacao` (2287 linhas, escreve no Endpoint) e `paineis-dados` (1823 linhas, tabela compartilhada por F6 e outros); nos outros três, os "miúdos" ficam imperativos. | Etapa 2 |
| D2 | Proteção contra `any` voltar: catraca própria (teste) ou instalar ESLint. | Catraca: sem dependência nova, roda no `npm run verify`. | E1-B1 |
| D3 | Fazer ou não a Etapa 4. **Decidida:** Não fazer (decisão do usuário, 04/12/2026, seguindo a recomendação do arquiteto). | Recomendação do `arquiteto` (04/12/2026): não fazer. Detalhe no E4-B0. | Nada: a Etapa 4 está encerrada sem ser feita |

D1 foi respondida; executada no E2-B2 (ver Andamento); decisão tomada até o E2-B2 e registrada em 04/12/2026 (célula da D1 acima); `resultado-comparacao`, `paineis-dados` e os demais painéis pesados ficam imperativos de propósito.

## Regras que valem para todos os blocos

**Proibido em qualquer bloco:**
- Mudar IDs, ARIA, `data-*`, atalhos F1–F10 (`shortcutAction`, `toolKeys`, `kbd`, `title`, `aria-keyshortcuts`), textos aprovados, temas claro/escuro, visual bento ou a CSP (`script-src 'self'`, sem `data:`, sem `style=` inline).
- Tocar fluxo da lista "Fica imperativo de propósito" sem decisão D1, e qualquer escrita externa (SharePoint, SoftExpert, Endpoint PowerShell sem Enter, envio real do UX/Outlook) sem aval explícito registrado com data.
- Ler ou editar `static/dist/` à mão, `static/vendor/`, `data/`, `.transactions/`. Back-end Python: nenhum (a Etapa 4, única que permitiria mexer em `domains/frontend_assets.py`, não será feita).
- Afrouxar ou apagar teste sem substituto equivalente.
- `as unknown as` (conversão forçada que só esconde o coringa).

**Fluxo de cada bloco:**
1. `git branch --show-current` confere a branch do worktree.
2. Teste antes do código quando o bloco toca escrita, `confirmado` ou `enviar` (regra G1–G7 do plano anterior).
3. Implementação pelo especialista indicado (`front-react`, `refatorador`, `executor`).
4. `npm run verify` verde (não rodar `test_real_playwright_*` nem o e2e junto; um spec por vez).
5. `npm run test:ui:e2e` quando o JS empacotado mudar (spec por spec, `workers: 1`).
6. Revisão independente: `/ponytail-review` (ou `revisor` se o comando não estiver disponível); corrigir o que vier em "Corrigir antes".
7. Atualizar os `.md` pertinentes e marcar o bloco como feito neste arquivo (tabela "Andamento", no fim).
8. Commit, push, PR contra `main`, Auto-fix ligado (`set_monitor`, `auto_fix: true`), **sem merge**. Ler a CI e dizer se passou.
9. Teto de 3 ciclos de correção sobre a mesma falha; depois, parar e devolver o que tentou.

**Critérios de aceite comuns** (cada bloco acrescenta os seus):
- AC: verificação completa — PROVEN BY `npm run verify` verde (inclui `tsc --project tsconfig.json` estrito e `tsc --project tsconfig.ui.json`).
- AC: nenhum ID, ARIA ou atalho mudou — PROVEN BY `tests/frontend/test_dom_id_coverage.cjs` e specs existentes verdes.

---

## Etapa 1 — Tipos reais (remover `any` e `Qualquer`)

### Tamanho medido (30/11/2026)

| Área | Linhas com `Qualquer` | Outros `any` | Arquivos |
|---|---|---|---|
| `aplicacao/` | 72 | 0 | 13 |
| `comum/` | 115 | 0 | 5 |
| `ui/` | 161 | 0 | 11 |
| `paineis/paineis-dados/` | 192 | 1 | 5 |
| `paineis/ferramentas-cockpit/` | 188 | 4 | 2 |
| outros painéis (`cobertura`, `lembretes`, `backups-regionais`, `historico-transferencias`, `relatorio-mensal`, `sebrae-dashboard`) | 0 | 15 | 9 |
| `api.ts` | 0 | 1 | 1 |
| `frontend/types/globais.d.ts` | — | 22 `declare var` | 1 |

- `Qualquer` é definido em 20 arquivos (`type Qualquer = any`, um por arquivo); exportado em `aplicacao/tipos.ts:3`, `paineis/ferramentas-cockpit/tipos.ts:16` e `paineis/paineis-dados/tipos.ts:7`.
- Os 29 `eslint-disable ... no-explicit-any` (mais 3 `eslint-enable`) não têm efeito: o repositório não tem ESLint. Saem junto com cada arquivo limpo.
- Os números acima são linhas, não ocorrências; o E1-B1 gera a contagem exata.

### Como trocar o coringa

- Primeira escolha: o tipo exato, que some na build e não muda o JavaScript.
- Fronteira (dado que chega de fora e pode vir errado): `unknown` e checagem antes de usar. A checagem é código novo: conta como mudança de execução (ver abaixo).
- Resposta de API: `Rotas[R]["resposta"]` de `frontend/src/api-tipos.gerado.d.ts` (consultar só a rota usada).
- Tela: tipos do DOM (`HTMLElement`, `HTMLInputElement`, `Document`, `Window`).
- Import só de tipo: sempre `import type`, para não criar import em tempo de execução.

### Prova de que nada mudou (vale para os blocos E1)

- AC: comportamento idêntico — PROVEN BY `npm run build:react` na base e depois da mudança, comparando o SHA-256 de cada `.js`/`.css` de `static/dist/` (sourcemap está desligado em `vite.config.mts:17`). No E1-B1, antes de tudo, duas builds seguidas na base precisam sair idênticas; se não saírem, o bloco documenta o que varia e compara só o resto.
- Se algum `.js` mudar (por exemplo, uma checagem de `unknown` na fronteira), o bloco lista no PR cada mudança de execução com arquivo e motivo e roda `npm run test:ui:e2e` nos specs da área. Mudança de `.js` fora dessa lista reprova o bloco.
- AC de todo bloco E1 (além dos comuns): zero `Qualquer` e zero `any` nos arquivos do bloco, e a base da catraca cai exatamente nesses arquivos — PROVEN BY catraca verde com a base nova no diff; build idêntica ou diferenças listadas — PROVEN BY comparação de hashes colada no PR.

### Blocos

**E1-B1 — Catraca** (esforço high, `executor`)
- Objetivo: criar a **catraca** e medir o impacto de tipar um global. Nenhum `any` é removido neste bloco.
- Arquivos: teste novo em `tests/frontend/` (usa a AST do pacote `typescript`, já instalado, e conta por arquivo: nós `AnyKeyword`, referências a `Qualquer` e `as unknown as`); base gerada por script, não digitada; `tests/AGENTS.md` (como atualizar a base).
- Medição (não commitada no código): tipar `SimpressMotion` em `globais.d.ts` com o tipo do módulo, rodar os dois `tsc` e contar os erros. Número de erros e decisão colados na seção "Medição dos globais" abaixo: se der poucos erros, os globais ficam para o E1-B11; se der muitos, cada global é tipado no bloco do seu módulo fornecedor.
- AC: catraca falha se um arquivo ganha coringa ou se aparece arquivo novo com coringa — PROVEN BY teste da própria catraca com caso que sobe a contagem.
- AC: catraca roda no verify — PROVEN BY saída do `npm run verify` listando o teste (`scripts/verify.cjs:152` já roda todo `tests/frontend/test_*.cjs`).
- AC: duas builds seguidas na base saem idênticas — PROVEN BY hashes colados no PR.
- AC: build idêntica depois do bloco — PROVEN BY comparação de hashes.

**E1-B1b — `any` soltos** (medium, `refatorador`)
- Arquivos limpos (8): `api.ts:22`; `paineis/cobertura/modelo.ts`, `lembretes/tipos.ts`, `backups-regionais/painel.tsx`, `historico-transferencias/vinculo.ts`, `relatorio-mensal/{grafico-semanal,tendencias}.ts`, `sebrae-dashboard/montar.tsx`.
- Adiados (2): `paineis/cobertura/tipos.ts` (`Registro`) e `paineis/sebrae-dashboard/tipos.ts` (`Registro`, `ElementoSebrae`, `Funcao`). Motivo: exportam tipos coringa compartilhados com consumidores fora do escopo do E1-B1b (`cobertura/{acoes,estado,listas,painel}` geram ~40 erros `tsc` e `sebrae-dashboard/estado.ts` gera 400 erros `tsc`, além de depender de `sebrae-dashboard-model.ts` no E1-B3); ficam para serem tipados junto com seus consumidores.
- Proibidos: `ferramentas-cockpit/tipos.ts` e `paineis-dados/tipos.ts` (ficam para E1-B10 e E1-B8).

**Medição dos globais** (preenchida no E1-B1, 02/12/2026): tipando `SimpressMotion` em `frontend/types/globais.d.ts` como `ReturnType<typeof import("../src/ui/ui-motion.ts").createMotion>` (não commitado), `tsc --noEmit -p tsconfig.json` deu **0 erros** e `tsc --noEmit -p tsconfig.ui.json` deu **0 erros** (ambos resolveram o tipo real `Readonly<{ duration: ...; reveal: ...; ... }>`; os parâmetros internos de `createMotion` em `ui-motion.ts` ainda usam `Qualquer`, que sai no E1-B5). Decisão: **poucos erros → os globais ficam para o E1-B11**.

**E1-B2 — `comum/` menores** (medium, `refatorador`)
- Arquivos: `comum/history-format.ts`, `recent-equipment.ts`, `transfer-utils.ts`, `history-annotation-autosave.ts` (~40 linhas).
- AC: zero `Qualquer` nesses arquivos e base da catraca reduzida — PROVEN BY catraca. Build idêntica.

**E1-B3 — Modelo do painel Sebrae** (high, `refatorador`)
- Arquivos: `comum/sebrae-dashboard-model.ts` (75 linhas, quase tudo exportado; quem importa ajusta só tipos).
- AC: zero `Qualquer`; build idêntica — PROVEN BY catraca e hashes.

**E1-B4 — `ui/` parte 1** (medium, `refatorador`)
- Arquivos: `ui/accessible-dialogs.ts`, `action-dispatcher.ts`, `bento.ts`, `file-picker.ts`, `ui-notifications.ts`, `cromo-marca.ts`, `equipment-search-renderers.ts` (~66).

**E1-B5 — `ui/` parte 2** (medium, `refatorador`)
- Arquivos: `ui/ux-enhancements.ts`, `ck-cockpit-visual.ts`, `logged-user-markers.ts`, `ui-motion.ts` (~95).

**E1-B6 — `aplicacao/`** (medium, `refatorador`)
- Arquivos: os 13 de `aplicacao/` (72); por último, apagar `Qualquer` de `aplicacao/tipos.ts`.

**E1-B7 — `paineis-dados` parte 1** (medium, `refatorador`)
- Arquivos: `paineis-dados/utilitarios.ts`, `chamados-os.ts`, `paineis.ts` (~75).
- Proibido: converter para React (só tipos; o painel segue imperativo até D1).

**E1-B8 — `tabela-os.ts`** (high, `refatorador`)
- Arquivos: `paineis-dados/tabela-os.ts` (115) e remoção do apelido em `paineis-dados/tipos.ts`.
- Proibido: o mesmo do E1-B7. A tabela faz PUT de marcas de finalização, observações e vínculos: só tipos, nenhum corpo de requisição muda (garantido pela build idêntica).

**E1-B9 — `ferramentas-cockpit/estado.ts`, primeira metade** (high, `refatorador`)
- Arquivo: `paineis/ferramentas-cockpit/estado.ts` (2381 linhas, 187 com `Qualquer`); cortar pela metade das seções, ~95 linhas.

**E1-B10 — `estado.ts`, segunda metade** (high, `refatorador`)
- Arquivos: resto de `estado.ts`; em `ferramentas-cockpit/tipos.ts`, `apiFetch<T = any>` vira `unknown` e o apelido sai.

**E1-B11 — Globais e fechamento** (high, `refatorador`)
- Arquivos: `frontend/types/globais.d.ts` (22 globais tipados pelo módulo que os fornece, por exemplo `typeof import(...)`); conferir `tsconfig.ui.json`, que inclui esse arquivo e checa `static/js/shared/*.js`.
- Se a medição do E1-B1 mostrou impacto grande, cada global já terá sido tipado no bloco do seu módulo e este bloco só fecha.
- AC: base da catraca zerada; `Qualquer` não existe mais — PROVEN BY catraca e `git grep -n "Qualquer" frontend/` vazio.
- Docs: `docs/arquitetura/estrutura_frontend.md` (regra "sem `any`") e este arquivo.

---

## Etapa 2 — Painéis declarativos

### Os 7 painéis (medido em 30/11/2026)

| Painel | Linhas | Mexe no DOM | Escreve | Ponte | Na lista "Fica imperativo" | Risco |
|---|---|---|---|---|---|---|
| `regras-chamados` | removido como painel React (E2-B1) | 0 | nada | as 20 regras continuam síncronas e publicadas pelos aliases em `window` | não | concluído |
| `historico-apelidos` | 267 | 12 | `POST /api/equipamento/apelido/desfazer`, `DELETE /api/historico-alteracoes/{id}` (local) | síncrona e assíncrona em `aplicacao/alias-history.ts` | provável, linha 179 | médio |
| `contatos-regionais` | 797 | 52 | `PUT`/`POST` de configuração local | `pontes.ts:160-180` (5 síncronas, 17 assíncronas após o E3-B4) | miúdos, linha 187 | médio |
| `cartao-equipamento` | 912 | 87 | `POST` nome-pessoa, atualizar-usuario, atualizar-apelido; `PUT` modelos-chamado (local) | `pontes.ts:240-253` (5 síncronas) | miúdo, linha 187 | alto |
| `transporte` | 1328 | 61 | `POST /api/gerar-planilha` | `pontes.ts:181-208` (15 síncronas, 19 assíncronas após o E3-B4) | miúdo e spinners, linhas 184 e 187 | alto |
| `resultado-comparacao` | 2287 | 156 | anotações, pendências e **`POST /api/endpoint/hostnames-removidos/remover-no-endpoint`** | `aplicacao/comparison-result.ts:6` (síncrona) | **sim**, linha 181 | alto |
| `paineis-dados` | 1823 | 101 | `PUT` finalização, observações, vínculos de OS | importado direto por 6 painéis | **sim**, linha 178 | alto |

Nenhum dos 7 usa `createRoot` hoje. Containers em `frontend/partials/` (`modais.html:168-170`, `cockpit-tool-panels.html:14,32,130`, `card-equipamento.html:342`).

### Plano (supõe a recomendação de D1; se D1 mudar, reabrir esta seção)

Regras extras desta etapa:
- **Spec de característica antes do código:** `tests/e2e/react-<painel>.spec.cjs` escrito e verde na base, cobrindo o que a tela mostra e, para cada escrita, o **corpo exato da requisição** (interceptado com `page.route`, sem enviar de verdade). O mesmo spec tem que passar depois da conversão.
- Ponte síncrona continua síncrona (usar `flushSync` quando o chamador lê o resultado no mesmo turno, como em `mostrarChamadoSebrae`); trocar para assíncrona é trabalho da Etapa 3.
- O painel continua carregando na partida enquanto tiver ponte síncrona.
- Revisão pelo `revisor` obrigatória nos blocos de risco alto.

**E2-B1 — `regras-chamados` sai de "painel"** (concluído)
- Resultado: removido como painel React; `app.ts` importa as regras diretamente e publica as 20 funções síncronas pelos aliases em `window`, preservando os consumidores legados. Não há mais painel nem ponte `ticket-rules`.
- AC: regras de chamados iguais — PROVEN BY `tests/frontend/test_bf2_regras_bridge.cjs`, `test_cockpit_chamados.cjs`, `test_cockpit_chamados_puro.cjs`, `tests/e2e/react-bf2.spec.cjs`, `ux-ticket.spec.cjs` e `cockpit-tools.spec.cjs` verdes.

**E2-B2 — `historico-apelidos`** (high, `front-react`, revisor)
- Depende de D1 (linha 179). Spec de característica antes, com Restaurar e Excluir (corpo das requisições e confirmação) e com clique duplo enviando uma vez só. A trava `disabled` vira estado do componente; as funções de `aplicacao/alias-history.ts` deixam de receber o botão.
- AC: `tests/e2e/alias-history.spec.cjs` e o spec novo verdes antes e depois. Doc: `docs/cockpit-prompts/09-historico-apelidos.md`.

**E2-B3 — `contatos-regionais`** (high, `front-react`)
- Selects (miúdos da linha 187) ficam imperativos. Spec de característica cobrindo os PUT/POST de configuração.
- AC: `tests/e2e/regional-representative.spec.cjs` e `backups-regionais.spec.cjs` verdes. O `transporte` testa se `window.SimpressReact["contatos-regionais"]` existe (`transporte/estado.ts:137`): o painel tem que continuar publicando essa chave.

**E2-B4 — `cartao-equipamento`** (high, `front-react`, revisor)
- Input inline (linha 187) fica imperativo. Cuidado com as chamadas a `editar-equipamento` e `editar-apelido` (`estado.ts:86-89`), que são sob demanda.
- AC: `react-bf3.spec.cjs`, `cockpit-layout.spec.cjs` e o spec novo verdes. Docs: `03-home-split-view.md`.

Regras dos dois blocos do Transporte:
- `status-summary` e spinners "Gerando Planilha"/"Gerando Excel" ficam imperativos (linhas 184 e 187).
- `#select-unidade-destino` fica imperativo, com dono no painel `unidades`: `paineis/unidades/acoes.ts:30-34` reescreve as opções com `select.innerHTML`. O React desenha o `<select>` vazio uma vez e nunca renderiza as opções dele (escrever `innerHTML` em nó que o React controla quebra a tela). Registrar o select na lista "Fica imperativo" no E2-B7.
- Spec de característica (`tests/e2e/react-transporte.spec.cjs`) escrito no E2-B5, antes de qualquer código, com o corpo do `POST /api/gerar-planilha` e a lista de unidades no select.

**E2-B5 — `transporte`, parte 1 (`etapas.ts`)** (high, `front-react`, revisor)
- AC: `react-piloto.spec.cjs`, `cockpit-tools.spec.cjs`, `react-transporte.spec.cjs` (que também falha em `pageerror` ou `console.error` inesperado), `react-final-c.spec.cjs` (`-g "Duplicar destino"`) e `cockpit-layout.spec.cjs` verdes antes e depois — PROVEN BY saída dos specs colada no PR.

**E2-B6 — `transporte`, parte 2 (`estado.ts`)** (high, `front-react`, revisor)
- AC: `react-transporte.spec.cjs` (inclusive o corpo do `POST /api/gerar-planilha` e as opções de `#select-unidade-destino` depois de trocar de unidade), `ui.spec.cjs` e `cockpit-tools.spec.cjs` verdes — PROVEN BY saída dos specs colada no PR. Docs: `04-transporte-tres-colunas.md`, `03-home-split-view.md`.

**Fora da Etapa 2 (recomendação D1):** `resultado-comparacao` e `paineis-dados` ficam imperativos; o E1-B7/B8 já lhes dá tipos reais. Se o usuário decidir converter, abrir plano próprio com fatias por arquivo (`renderizador.ts`, `bento-resumo.ts`, `estado.ts`; `tabela-os.ts` sozinho) e teste do invariante do Endpoint antes de qualquer linha.

**E2-B7 — Fechamento** (medium, `documentador`)
- Atualizar a lista "Fica imperativo de propósito" em `migracao-react-vite.md` e `docs/arquitetura/estrutura_frontend.md`.
- AC: a lista bate com o código — PROVEN BY busca por `innerHTML`/`createElement` nos 5 painéis convertidos, com cada ocorrência restante citada na lista.

---

## Etapa 3 — Partida mais leve

### Situação (30/11/2026, antes do E3-B1)

- Na partida: 23 painéis; sob demanda: 12 (`frontend/src/paineis.ts:13-22`).
- `vite.config.mts` gera `react-entry.js`, `aplicacao-<hash>.js` (todo `frontend/src` fora de `paineis/`, ~742 KB), `react-<hash>.js` e um arquivo por painel sob demanda.
- Regra para ir para sob demanda (`docs/arquitetura/estrutura_frontend.md:11`): ponte toda assíncrona, container escondido na partida e nada que precise rodar antes de abrir.
- Nenhum teste trava o tamanho do bundle nem a lista da partida (`tests/test_frontend_assets.py:144` só exige que exista algum sob demanda).

| Grupo | Painéis | Por que ficam ou podem sair |
|---|---|---|
| Ponte assíncrona, mas chamados no arranque | `unidades`, `entra-users`, `chrome-automation`, `sebrae-historico`, `sebrae-conflitos`, `historico-comparacoes` | saíram da partida em E3-B1 e E3-B2 (a ponte já esperava o painel) |
| Ponte assíncrona com campo no DOM | `relatorio-mensal` | feito no E3-B3 (sob demanda) |
| Ponte síncrona | `sebrae-dashboard`, `transporte`, `pesquisa-equipamento`, `importacao-planilhas`, `cartao-equipamento`, `contatos-regionais`, `ferramentas-cockpit`, `resultado-comparacao`, `indicadores-home`, `historico-apelidos` | ficam; só saem se a ponte virar assíncrona |
| Ouvinte, dispatcher ou leitura direta | `paineis-dados`, `backups-regionais`, `historico-transferencias`, `ux-chamados`, `cockpit-chamados` | ficam (a Home precisa deles visíveis) |

Total: 6 + 1 + 10 + 6 = 23 painéis na partida.

### Blocos

**E3-B0 — Medir e travar** (high, `executor`)
- Medir o que pesa dentro de `aplicacao-*.js` e `react-entry.js` (ferramenta local, não commitada; a escolha fica no bloco).
- Criar a **catraca de tamanho**: teste que falha se o JS da partida (`react-entry.js` + `aplicacao-*.js` + `react-*.js`) passar da base medida.
- AC: tamanho registrado neste arquivo — PROVEN BY saída da medição colada no PR.

Medição feita em 03/12/2026 sobre o build commitado (`npm run build:react` não alterou `static/dist/`), bytes brutos / gzip:

| Arquivo | Bruto | gzip |
|---|---|---|
| `aplicacao-*.js` | 753730 | 224088 |
| `react-*.js` (React e dependências) | 218754 | 67532 |
| `react-entry.js` | 1113 | 574 |
| **Partida (soma dos três)** | **973597** | **292194** |
| `rolldown-runtime-*.js` (fora da catraca) | 237 | 196 |

Painéis sob demanda (bruto): `lembretes` 52626, `assistant-chat` 51024, `cobertura` 41722, `configuracao-local` 25525, `outlook-email` 19254, `saude-local` 16498, `ux-ticket` 15779, `pesquisa-completa` 9323, `dossie-equipamento` 9143, `editar-equipamento` 8111, `resumo-ativos` 5225, `editar-apelido` 3609 (total 257460).

O que pesa dentro de `aplicacao-*.js`: o bundle não traz mapa de módulos, então a medição local (não commitada) soma o código-fonte de `frontend/src` por pasta (bytes de `.ts`/`.tsx`/`.css`, sem testes; é só ordem de grandeza, o minificado é menor). Maiores entre os painéis da partida: `sebrae-dashboard` 258 mil, `ferramentas-cockpit` 168 mil, `resultado-comparacao` 144 mil, `paineis-dados` 117 mil, `pesquisa-equipamento` 99 mil, `transporte` 86 mil, `chrome-automation` 82 mil, `indicadores-home` 50 mil, `cartao-equipamento` 49 mil, `contatos-regionais` 46 mil. Fora dos painéis: `ui` 102 mil, `comum` 85 mil, `aplicacao` 72 mil.

Conferência por sourcemap (03/12/2026, `vite build --sourcemap` em pasta fora do repo, bytes minificados atribuídos por origem; estimativa relativa): os painéis somam cerca de 85% de `aplicacao-*.js` (753730). Maiores: `sebrae-dashboard` 109462, `ferramentas-cockpit` 68746, `resultado-comparacao` 63112, `chrome-automation` 45699, `pesquisa-equipamento` 44747, `paineis-dados` 43462, `transporte` 35700, `indicadores-home` 22113, `cartao-equipamento` 21635, `importacao-planilhas` 21607, `contatos-regionais` 18299, `historico-comparacoes` 17537, `backups-regionais` 16343, `comum/sebrae-dashboard-model.ts` 15936, `cockpit-chamados` 15193. `react-entry.js` é 87% `main.tsx`.

Catraca: `node --test tests/frontend/test_bundle_size_ratchet.cjs` (também no `npm run verify`, que roda todo `tests/frontend/test_*.cjs`) falha se a partida passar de 885811 bytes + 1% (894669). Para baixar a base depois de mover painel para sob demanda: `npm run build:react` e `node tests/frontend/support/bundle_size_ratchet.cjs --update` (recusa subir).

AC de todo bloco E3 que move painel (além dos comuns): o painel some do JS da partida e ganha arquivo próprio — PROVEN BY lista de arquivos de `static/dist/` depois da build e base da catraca de tamanho menor no diff; `tests/frontend/test_app_ponte_react.cjs` verde.

**E3-B1 — `unidades` e `entra-users` sob demanda** (high, `front-react`)
- Mudar quem chama no arranque para esperar a ponte (`waitForReactPanel`, `frontend/src/aplicacao/app.ts:103-111`). `appState.unidadesList` é lido pelo Transporte, e `unidades` preenche `#select-unidade-destino` (`unidades/acoes.ts:30-34`): garantir que a lista e as opções chegam antes do uso.
- AC: `react-transporte.spec.cjs` (opções do select) e specs da Home verdes — PROVEN BY saída dos specs.

**E3-B2 — `chrome-automation`, `sebrae-historico`, `sebrae-conflitos`, `historico-comparacoes`** (high, `front-react`)
- `#sebrae-historico-resumo` e `#sebrae-conflitos` estão na lista imperativa (linha 185): o container fica no HTML; só o código do painel passa a carregar tarde.
- AC: specs da Automação (F4), do Sebrae e do histórico de comparações verdes, abrindo cada painel pela primeira vez depois da partida — PROVEN BY saída dos specs.

**E3-B3 — `relatorio-mensal`** (medium, `front-react`)
- Tirar a dependência do campo do mês no DOM antes da abertura: `exportarRelatorioMensal(mes?)` recebe o mês do painel F8 por argumento.
- AC: o mês escolhido aparece certo na primeira abertura — PROVEN BY spec do relatório mensal verde.

**E3-B4 — Pontes síncronas que a Etapa 2 liberou** (high, `front-react`, revisor)
- Para cada painel convertido na Etapa 2, listar os chamadores de cada função síncrona e trocar por assíncrona onde ninguém lê o resultado no mesmo turno. `mostrarChamadoSebrae` continua síncrona.
- AC: tabela "função → chamadores → síncrona ou assíncrona" colada no PR; specs dos painéis tocados verdes — PROVEN BY a tabela e a saída dos specs.
- Resultado (03/12/2026): `pontes.ts` com contatos-regionais 5 síncronas e 17 assíncronas; transporte 15 síncronas e 19 assíncronas. `cartao-equipamento`, `resultado-comparacao` e `historico-apelidos` sem mudança (contrato "DOM já atualizado", leitura de retorno ou ponte fora da TABELA); `mostrarChamadoSebrae` segue síncrona. Nenhum painel ficou 100% assíncrono, então nenhum foi para sob demanda; a base da catraca fica em 885811 (partida medida 885881, dentro da folga).

**E3-B5 — Fechamento** (medium, `documentador`)
- Atualizar `docs/arquitetura/estrutura_frontend.md:11-13` (quem fica na partida e por quê) e a pendência "bundle de 740 KB" de `migracao-react-vite.md:222`.
- AC: tamanho final e lista da partida nos docs batem com a build — PROVEN BY base da catraca de tamanho citada no doc.
- Resultado (03/12/2026): `estrutura_frontend.md` ganhou o tamanho da partida (885881 bytes, base da catraca 885811, limite 894669) e o porquê de os painéis ficarem nela; a pendência "bundle de 740 KB" de `migracao-react-vite.md` ganhou a medição atual. Os 70 bytes acima da base vêm de dois passos medidos pelo `aplicacao-*.js` no git: E3-B3 (toast do F8, 665973, partida 885840 = base + 29) e E3-B4 (666014, +41, partida 885881). `estrutura_frontend.md` também deixou de listar `regras-chamados` como painel lido de `window.SimpressReact` (hoje só `regras.ts`). Só documentação; nenhum código mudou.

---

## Etapa 4 — Raiz React única (encerrada, não será feita)

**Estado: encerrada sem ser feita.** Em 04/12/2026 o usuário decidiu (D3) não fazer a Etapa 4, seguindo a recomendação do `arquiteto`. Nenhum bloco E4 será executado. O app segue montado pelo Python a partir dos partials. O que está abaixo é o registro do que foi analisado e da decisão.

### Situação (30/11/2026; números conferidos em 04/12/2026)

- `static/index.html` (291 linhas) inclui 5 partials no corpo; dois deles incluem outros dois (`frontend/partials/`: 7 arquivos, 1555 linhas, 33 containers `data-react-painel`, mais 2 no `static/index.html`).
- `domains/frontend_assets.py` (104 linhas) expande os `<!-- include: partials/... -->` (profundidade máxima 2) e põe `?v=<hash>` nos arquivos locais. A CSP é fixa (`frontend_assets.py:12-16`, enviada por `routers/frontend.py`), sem nonce.
- No `<head>` ficam só dois scripts clássicos: `static/js/shared/theme-preference.js` (59 linhas, aplica o tema antes da pintura) e `static/vendor/lucide-1.48.0-subset.js`. O bundle é `type="module"` (adiado), por isso o tema não pode ir para dentro dele sem causar "flash" de tema.
- 42 arquivos de teste (mais 3 de suporte) dependem do HTML montado, entre eles `tests/test_frontend_assets.py`; o suporte `tests/frontend/support/assembled-html.cjs` replica a regra de include e `tests/frontend/test_dom_id_coverage.cjs`.

### Riscos

- **Pintura inicial:** hoje o HTML chega pronto e aparece antes do JS. Com raiz única, a página fica vazia até o bundle carregar, a não ser que haja um esqueleto no `index.html`.
- **Testes:** os 42 testes que leem o HTML montado precisam de substituto equivalente (proibido apagar sem substituto).
- **CSP:** tem que continuar igual (`script-src 'self'`, sem inline).

### Blocos

**E4-B0 — Decisão (vale a pena?)** (high, `arquiteto`) — **concluído (04/12/2026)**
- Com os números da Etapa 3, o `arquiteto` compara: ganho real × custo de reescrever 1555 linhas de HTML e substituir os testes. Saída: "fazer", "fazer parcial" ou "não fazer", registrada aqui. O usuário decidiu (D3, 04/12/2026).

  **Saída registrada e decidida (04/12/2026): não fazer.** O `arquiteto` recomendou não fazer, e o usuário decidiu seguir a recomendação.
  - Ganho real: só organização interna (uma forma de escrever tela e fim da regra de include duplicada em `domains/frontend_assets.py` e `tests/frontend/support/assembled-html.cjs`); quem usa o app não vê diferença.
  - Custo e risco: as 1555 linhas de HTML viram JSX (HTML escrito dentro do JavaScript) dentro da partida, que tem folga de só 8788 bytes (885881 medidos, limite 894669) e o script da catraca só baixa a base (subir exige decisão do usuário e edição explícita do JSON no PR); a tela passa a aparecer só depois do bundle carregar, a não ser com esqueleto (E4-B7); cerca de 522 linhas com `getElementById`/`querySelector` em 84 arquivos de `frontend/src` supõem o HTML já pronto; `resultado-comparacao` e `paineis-dados` seguem imperativos (D1) e correm risco dentro de uma raiz React; 42 testes precisariam de substituto, em 7 blocos em sequência.
  - "Fazer parcial" não vale: o E4-B1 (50 linhas) não elimina o include nem os testes e cria um terceiro jeito de montar tela.
  - Em linguagem simples: ao não fazer, o app abre como hoje e nada que se vê muda; quem cria um painel novo continua mexendo em dois arquivos (o HTML e o componente), incômodo só de quem programa.
  - Registro histórico, sem efeito (D3 = não fazer): se a decisão fosse "fazer", a tabela abaixo valeria, com um bloco antes do E4-B1 para adaptar `assembled-html.cjs` e `test_dom_id_coverage.cjs` e renegociar a base da catraca; parar e devolver se a partida passar do limite, surgir flash de tema ou um spec e2e (teste que abre o app de verdade) precisar ser afrouxado.
  - Reabrir só com decisão nova do usuário, se `resultado-comparacao` e `paineis-dados` forem convertidos (plano próprio) ou se manter os partials causar erro recorrente.

Registro histórico, sem efeito (D3 = não fazer): a ordem que seria seguida, um partial por bloco, se a decisão fosse fazer. O partial de dentro viria antes do que o inclui: `home.html:50` inclui `card-equipamento.html`, e `cockpit-tool-panels.html:307` inclui `sebrae-conflitos.html`.

| Bloco | Partial | Linhas | Containers | Situação |
|---|---|---|---|---|
| E4-B1 | `sebrae-conflitos.html` e `automacao.html` | 1 + 49 | 1 + 4 | não será feito (D3, 04/12/2026) |
| E4-B2 | `card-equipamento.html` | 342 | 1 | não será feito (D3, 04/12/2026) |
| E4-B3 | `home.html` (depois do cartão, que ele inclui) | 54 | 0 | não será feito (D3, 04/12/2026) |
| E4-B4 | `transporte.html` (o `#select-unidade-destino` continua imperativo) | 351 | 0 | não será feito (D3, 04/12/2026) |
| E4-B5 | `cockpit-tool-panels.html` | 351 | 9 | não será feito (D3, 04/12/2026) |
| E4-B6 | `modais.html` | 407 | 18 | não será feito (D3, 04/12/2026) |
| E4-B7 | `index.html` vira casca com um container raiz e esqueleto; `assembled_html` perde a expansão de include (mantém o `?v=`) | — | — | não será feito (D3, 04/12/2026) |

Regras que valeriam em cada bloco E4 (registro; não se aplicam, porque a Etapa 4 não será feita):
- O partial vira componente JSX com os mesmos IDs, classes, ARIA e atalhos; o marcador de include sai.
- Testes que liam o partial passam a ler o componente renderizado (Playwright) ou o JSX; `tests/frontend/support/assembled-html.cjs` acompanha.
- AC: CSP inalterada — PROVEN BY `tests/test_frontend_assets.py` verde sem mudar a política.
- AC: sem flash de tema — PROVEN BY spec que carrega a página com `simpress:theme=light` e confere `data-theme` antes do primeiro quadro.
- AC: IDs iguais — PROVEN BY `test_dom_id_coverage.cjs` adaptado para a fonte nova, com a mesma lista de IDs.
- `theme-preference.js` e o Lucide continuam fora do bundle, no `<head>`.
- Docs: `docs/arquitetura/estrutura_frontend.md`, `frontend/AGENTS.md` (linha "painel se edita no partial") e `docs/cockpit-prompts/14-cockpit-v2.md`.

---

## Andamento

| Bloco | Estado | PR |
|---|---|---|
| E1-B1 | feito (02/12/2026) | — |
| E1-B1b | feito (02/12/2026): 8 arquivos iniciais + módulos adiados `cobertura/` e `sebrae-dashboard/` limpos | #479+ |
| E1-B2 | feito (02/12/2026) | — |
| E1-B3 | feito (02/12/2026) | — |
| E1-B4 | feito (02/12/2026) | — |
| E1-B5 | feito (02/12/2026) | — |
| E1-B6 | feito (02/12/2026) | — |
| E1-B7 | feito (02/12/2026) | — |
| E1-B8 | feito (02/12/2026) | — |
| E1-B9 | feito (02/12/2026) | — |
| E1-B10 | feito (02/12/2026) | — |
| E1-B11 | feito (02/12/2026) | — |
| E2-B1 | feito (02/12/2026) | — |
| E2-B2 | feito (03/12/2026): `historico-apelidos` declarativo, trava de clique duplo no estado do componente | [PR #483](https://github.com/gabrielakihiro-dev/Simpress/pull/483) |
| E2-B3 | feito (03/12/2026): mensagens de status e avisos dos 3 modais de contatos-regionais em React (portal); selects e travas de salvar ficam imperativos | [PR #484](https://github.com/gabrielakihiro-dev/Simpress/pull/484) |
| E2-B4 | feito (03/12/2026): textos e estados de exibição do cartão (cidade, usuário, nome da pessoa, botão "Editar nome", contador da edição cadastral) em React por portal; `#badge-apelido` fica imperativo (3 escritores em 3 painéis), assim como input inline, travas, foco, toasts, `ponteReact`, modelos de chamado e `layout-nl.ts` | [PR #485](https://github.com/gabrielakihiro-dev/Simpress/pull/485) |
| E2-B5 | feito (03/12/2026): selos, segmentos, estado e abertura das etapas, chips, checklist, passos, avatares e barra do Transporte (`etapas.ts`) em React por portal e atributos, com loja `etapas-exibicao.ts`; `#select-unidade-destino`, `status-summary`, spinners do botão de gerar, `#ux-pending-chip`, os ouvintes no `document` e `estado.ts` ficam imperativos | [PR #486](https://github.com/gabrielakihiro-dev/Simpress/pull/486) |
| E2-B6 | feito (03/12/2026): `#transfer-serial`, `#transfer-alias`, banner e descrição do equipamento, `#ck-passo-retirada-serie`, nomes dos locais, 13 linhas `#cockpit-preview-*`, contagem, estado da prévia e `disabled` de `#btn-alterar-endereco` e do botão de copiar o CNPJ da entrega em React por portal e atributos, com loja `previa-exibicao.ts`; `#select-unidade-destino`, `#status-summary`/`#status-indicator`, spinner do botão de gerar, `#ux-pending-chip`, as saídas `<output>`, campos, foco, toasts e eventos ficam imperativos | [PR #487](https://github.com/gabrielakihiro-dev/Simpress/pull/487) |
| E2-B7 | feito (03/12/2026): lista "Fica imperativo de propósito" conferida contra o código (busca de `innerHTML`/`createElement` nos painéis convertidos, cada ocorrência citada) e resumo em `estrutura_frontend.md` | [PR #488](https://github.com/gabrielakihiro-dev/Simpress/pull/488) |
| E3-B0 | feito (03/12/2026): medição abaixo e catraca de tamanho `tests/frontend/test_bundle_size_ratchet.cjs` (base 973597 bytes) | [PR #489](https://github.com/gabrielakihiro-dev/Simpress/pull/489) e [PR #490](https://github.com/gabrielakihiro-dev/Simpress/pull/490) |
| E3-B1 | feito (03/12/2026): `unidades` e `entra-users` em `frontend/src/paineis.ts` (arquivos `unidades-*.js` e `entra-users-*.js`); `aplicacao-*.js` 753730 → 738740 bytes e base da catraca 973597 → 958615; chamadas do arranque inalteradas (a ponte já esperava o painel) | [PR #491](https://github.com/gabrielakihiro-dev/Simpress/pull/491) |
| E3-B2 | feito (03/12/2026): `chrome-automation`, `sebrae-historico`, `sebrae-conflitos` e `historico-comparacoes` em `frontend/src/paineis.ts` (arquivos próprios em `static/dist/`); base da catraca 958615 → 889132; chamadas do arranque inalteradas (a ponte já esperava o painel) | [PR #492](https://github.com/gabrielakihiro-dev/Simpress/pull/492) |
| E3-B3 | feito (03/12/2026): `relatorio-mensal` em `frontend/src/paineis.ts` (arquivo `relatorio-mensal-*.js`, 3570 bytes); `exportMonthlyWorkbook` (F8) passa o mês como argumento; `aplicacao-*.js` 665973 bytes (partida 885840) e base da catraca 889132 → 885811 (o toast de falha do F8 somou 29 bytes depois da medição; dentro da folga de 1%) | [PR #493](https://github.com/gabrielakihiro-dev/Simpress/pull/493) |
| E3-B4 | feito (03/12/2026): `pontes.ts` com contatos-regionais 5 síncronas e 17 assíncronas, transporte 15 síncronas e 19 assíncronas; `cartao-equipamento`, `resultado-comparacao` e `historico-apelidos` sem mudança (contrato "DOM já atualizado", leitura de retorno ou ponte fora da TABELA); `mostrarChamadoSebrae` segue síncrona; nenhum painel ficou 100% assíncrono, então nenhum foi para sob demanda e a base da catraca fica em 885811 (partida 885881, dentro da folga) | [PR #494](https://github.com/gabrielakihiro-dev/Simpress/pull/494) |
| E3-B5 | feito (03/12/2026): estrutura_frontend.md e a pendência do bundle atualizados com a partida medida 885881 (base da catraca 885811); só documentação | [PR #496](https://github.com/gabrielakihiro-dev/Simpress/pull/496) |
| E4-B0 | feito (04/12/2026): D3 decidida, não fazer; só documentação | [PR #498](https://github.com/gabrielakihiro-dev/Simpress/pull/498) |
| E4-B1 | não será feito (D3, 04/12/2026) | — |
| E4-B2 | não será feito (D3, 04/12/2026) | — |
| E4-B3 | não será feito (D3, 04/12/2026) | — |
| E4-B4 | não será feito (D3, 04/12/2026) | — |
| E4-B5 | não será feito (D3, 04/12/2026) | — |
| E4-B6 | não será feito (D3, 04/12/2026) | — |
| E4-B7 | não será feito (D3, 04/12/2026) | — |
