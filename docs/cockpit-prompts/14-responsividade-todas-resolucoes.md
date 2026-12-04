# Prompt 14 — Responsividade do Cockpit de 320px a 2560px

Este documento é a especificação das Fases 2 a 6 da responsividade. Ele **substitui** a regra antiga de `min-width:1200px` com rolagem horizontal da página (prompts 03 e 12 e README).

## Regra universal: identidade com o artefato

O layout fica **exatamente idêntico** ao artefato do Cockpit (https://claude.ai/artifact/DGgv5VBXhu4NrZ9DbxFQhC) em composição, medidas, cores, tipografia, espaçamentos, rótulos e estados.

- **Amplo (1200px ou mais):** idêntico ao artefato, nas medidas CSS. A responsividade não altera nada nessa faixa.
- **Médio e compacto:** o artefato não mostra essas faixas. Use os mesmos componentes, cores, fontes, espaçamentos e rótulos; mude só a disposição (empilhar, recolher, virar card). Não invente estilo novo.
- Diferença no amplo sem justificativa é defeito e deve ser registrada no relato da fase.

> Observação da Fase 1: a referência é o artefato original acima. A leitura pela ferramenta devolve só uma tela de carregamento ("Unpacking..."), sem o layout; as medidas do amplo vêm do plano aprovado e do código atual, e a comparação visual fica para as fases seguintes.

## Faixas (iguais em todos os CSS)

| Faixa | Largura | Media query |
| --- | --- | --- |
| compacto | até 767px | `@media (max-width: 767.98px)` |
| médio | 768 a 1199px | `@media (min-width: 768px) and (max-width: 1199.98px)` |
| amplo | 1200px ou mais | `@media (min-width: 1200px)` |

`@media` não aceita variáveis CSS: repita os valores e documente as faixas num comentário no topo de cada CSS alterado. Cobertura: 320px a 2560px, inclusive celular em paisagem e telas baixas (altura de 390 a 500px). Nenhuma página tem rolagem horizontal: `scrollWidth <= clientWidth` em `html` e `body`.

## Medidas que não mudam no amplo (pixels CSS)

- barra superior: 48px
- lista da Home: 360px
- painel "Chamados abertos": 300px
- busca da barra: `flex: 0 1 240px; min-width: 120px` (valor do artefato original; antes constava `clamp(220px, 23vw, 340px)`, que difere do artefato; o 427px de um diagnóstico veio de zoom do Windows)
- Faixa 1200 a 1365,98 px (03/12/2026, `static/styles/nl-base.css`): o selo `Ctrl K` do campo fica oculto (o atalho segue funcionando); abas com padding 0 7px e gap 6px; barra com gap 8px e padding 0 16px; ícones das abas 15×15 px (`.ck-aba .ck-ico`, com `max-width:none`, para não serem achatados pelo `img, svg { max-width:100% }` de `ck-tokens.css`; abaixo de 1200 px seguem 18 px). Campo de busca medido: 129 px a 1200, 209 px a 1280, 132 px a 1366. Lista de sugestões (`.ck-ac`, 560 px): de 1200 a 1399,98 px ela abre alinhada à borda direita do campo (`left:auto; right:0`), porque o campo começa à direita demais; a 1366 px, com `left:0`, ela passaria 0,75 px da tela. A partir de 1400 px volta a abrir à esquerda.

## Composição por tela e faixa

### Barra superior
- **Amplo:** logo, abas (Home, Transporte, Resumo, Automação), busca, chips e status, notificações, ferramentas (nove pontos) e tema, numa linha de 48px.
- **Médio:** mesma linha; a busca encolhe (`flex: 0 1 240px; min-width: 120px` (como no artefato)) e chips/status ficam compactos, sem passar da borda.
- **Compacto:** abas e busca na linha; chips e status vão para um menu acessível (botão com `aria-expanded` e `aria-controls`, fecha com Esc). `#notification-center-panel` e `#cockpit-tools-trigger` continuam funcionando; nenhuma ação se perde.

### Home
- **Amplo:** lista de 360px, detalhe ao lado; modelos de chamado com o painel "Chamados abertos" (`.cockpit-home-open-tickets`, 300px) ao lado.
- **Médio:** lista com `clamp()` e detalhe; "Chamados abertos" desce para baixo dos modelos de chamado.
- **Compacto:** uma coluna; navegação lista → detalhe com botão "Voltar"; "Chamados abertos" abaixo dos modelos.
- Altura em `dvh` descontando a barra (no lugar de `calc(100vh - 48px)`/`calc(100dvh - 48px)`). Em telas baixas (844×390), rolagem interna, sem `overflow:hidden` escondendo conteúdo.

### Transporte
- **Amplo:** três colunas (hoje `minmax(310px, 26vw)` na lateral).
- **Médio:** a coluna lateral desce para baixo do formulário.
- **Compacto:** uma coluna.

### Resumo
- **Amplo:** KPIs e tabela como hoje.
- **Médio:** KPIs com `repeat(auto-fit, minmax(150px, 1fr))`.
- **Compacto:** KPIs em auto-fit; a tabela vira cards com os mesmos dados e ações (rótulo + valor via `data-label`).

### Automação
- **Amplo:** controles e console lado a lado (hoje `minmax(330px, 32vw)`).
- **Médio e compacto:** uma coluna, console depois dos controles. A sincronização Sebrae continua acessível, mesmo recolhida.

### Painéis Chamados, Comparação, Histórico de apelidos e Relatório mensal
- **Amplo:** faixa de KPIs, pílulas de filtro, tabela densa e detalhe lateral de 380–420px.
- **Médio:** detalhe desce para baixo da tabela; pílulas quebram linha.
- **Compacto:** cada linha da tabela vira card (rótulo + valor via `data-label`), com as mesmas ações. Anotações do histórico continuam editáveis e salvando. Textos com ellipsis mantêm o valor completo em `title` ou `aria-label`. O `@media` de 760px de `cockpit-tool-panels.css` passa a usar as faixas comuns; o Histórico de apelidos alinha o ponto de 1200px às faixas (ou justifica manter).

### Modais e overlays
`max-height: 100dvh` com rolagem interna, botões sempre alcançáveis, respeito a `env(safe-area-inset-*)`, em todas as faixas.

### Toque, telas largas e baixas
- `@media (pointer: coarse)`: alvos de 44px.
- Compacto: inputs com 16px (iOS não dá zoom).
- 1920px ou mais: largura útil limitada com `max-width` e centralizada; até 2560px nada estica.
- Telas baixas (844×390 e 1024×500): todo conteúdo e botão alcançáveis por rolagem (Home e Automação).

## Plano por fase (um commit por fase, sem push)

1. Especificação e prints "antes" (este documento).
2. Barra superior e Home; remover `min-width:1200px` do shell e da Home e `overflow-x:auto` do `html`; teste e2e parametrizado em 320, 390, 768, 1024, 1200, 1440 e 1920px.
3. Transporte, Resumo e Automação; trocar `calc(100vh - 48px)` em `cockpit-pages.css`.
4. Painéis de ferramenta e modais.
5. Toque, telas largas e baixas; incluir 2560px no teste parametrizado.
6. Prints "depois", tabela antes/depois e relato final.

Regras de toda fase: preservar IDs, ARIA, `data-*`, handlers, foco e os temas claro/escuro; só tokens de cor existentes; animações de 150 a 300ms com `prefers-reduced-motion`; sem `innerHTML` com dados de API, log ou planilha; textos aprovados inalterados; testes afetados atualizados na mesma fase.

## Diagnóstico "antes" (Fase 1)

Medido no commit `044fdcc` com o `ui-fixture`: elementos visíveis cuja borda direita passa da largura da janela. Prints em `.claude/prints/responsividade/antes-<tela>-<largura>-<light|dark>.png` (fora do Git). Valores: claro / escuro.

| Tela | 390×844 | 768×1024 | 1024×768 | 1200×800 | 1440×900 |
| --- | --- | --- | --- | --- | --- |
| Home | 138 / 142 | 127 / 131 | 47 / 51 | 0 / 0 | 0 / 0 |
| Transporte | 348 / 352 (página com 1046px) | 237 / 241 | 85 / 89 | 0 / 0 | 0 / 0 |
| Resumo | 235 / 239 | 206 / 210 | 87 / 91 | 0 / 0 | 0 / 0 |
| Automação | 297 / 301 | 238 / 242 | 77 / 81 | 0 / 0 | 0 / 0 |
| Painel Chamados | 179 / 183 | 159 / 163 | 0 / 0 | 0 / 0 | 0 / 0 |
| Painel Comparação | 164 / 168 | 144 / 148 | 0 / 0 | 0 / 0 | 0 / 0 |
| Painel Histórico de apelidos | 156 / 160 | 139 / 143 | 0 / 0 | 0 / 0 | 0 / 0 |
| Painel Relatório mensal | 181 / 185 | 141 / 145 | 0 / 0 | 0 / 0 | 0 / 0 |

Leitura: o diagnóstico anterior se confirma (138 a 352 em 390px; 127 a 242 em 768px; 47 a 91 em 1024px; zero a partir de 1200px). Nos painéis de ferramenta a 1024px a contagem é 0 porque o painel preenche a janela. Em 390px o Transporte estica a página para 1046px (`scrollWidth`). O 844×390 não foi capturado nesta fase (altura baixa é tratada na Fase 5).

Causas: `#simpress-app-shell.cockpit-shell { min-width: 1200px }` (`static/styles/cockpit-shell.css`, ~linha 16), `min-width: 1200px` no split da Home (`cockpit-home.css`, ~linha 617), `html:has(> .cockpit-shell-body) { overflow-x: auto }`, e só `cockpit-tool-panels.css` tem `@media` de largura (760px).

Método: Playwright/Chromium contra o `ui-fixture` (porta 8791); contagem por `getBoundingClientRect().right > clientWidth + 1` em todo elemento visível do `body`, fora de `[hidden]`.

## Fidelidade ao artefato (Fase 6)

Fonte: `artefato.html` (Nocturne, só escuro). Medido a 1440px (amplo, onde o app deve ser igual ao artefato) com `getComputedStyle` no `ui-fixture`; o claro mantém a mesma estrutura com os tokens claros. Prints em `.claude/prints/fase6/` (fora do Git).

| Área | Artefato | App antes | App agora | Situação |
| --- | --- | --- | --- | --- |
| Tokens (cores, raios, sombras, rampas) | Nocturne | `--cockpit-*` diferentes | alinhados em `nocturne.css` (escuro e claro) | idêntico |
| Barra superior | 48px, abas 32px/13px/500, busca h32, chips | abas 40px | idêntico às medidas do artefato | idêntico |
| Botões (`.btn`) | h30, 14px/500, raio md, primário contornado | h36, 12px/600, primário preenchido | h30, 14px/500, contornado em acento; `.btn-sm` h26; `.btn-icon` 36×36 | idêntico |
| Home: lista | itens, pílulas 24px, estado | diferentes | alinhados | idêntico |
| Home: detalhe | cabeçalho em uma linha, grade com bordas internas e sombra, copiar 24×24, valores com reticências | ícone 40px, título empilhado, copiar 16×40 | uma linha, grade com bordas internas, copiar 24×24, reticências | idêntico nas medidas; composição de "Modelos de chamado" e "Chamados abertos" aproximada |
| Transporte: campos | rótulo 11px, campo 30px/12.5px | campo 36–42px/14px | 30px/12.5px, rótulo 11px | **refutado na Fase 8**: o artefato publicado tem campo de 36px (30px era da fonte local antiga); corrigido para 36px |
| Resumo | KPIs 22px/500, rótulo 11.5px, cabeçalho 13px/500, tabela 12.5px, regionais 100px · 5px | idêntico em medidas e tipografia | idêntico (tokens) | sem sparkline nos KPIs (dado real não existe) |
| Automação | títulos 13px/500, botões 28px/12px, tabela 12.5px, console em surface | idêntico em medidas e tipografia | idêntico (tokens) | **refutado na Fase 8**: composição e medidas diferem do artefato publicado (ver tabela da Fase 8) |
| Painéis de ferramenta, modais, notificações | sem equivalente no artefato | — | estilo atual com os tokens novos | sem equivalente: mantidos |

Limites: comparação feita em tela cheia no navegador embutido (artefato em https://claude.ai/artifact/…, iframe de domínio cruzado, então só por imagem, sem `getComputedStyle`). O artefato é somente escuro: o claro é derivado dos tokens. Capturas do app em `.claude/prints/fase6/`: Home 1440 e 1200 claro/escuro; Resumo e Automação 1440 claro/escuro; Transporte 1440 escuro.

### Tipografia (Fase 6, `getComputedStyle` a 1440px, escuro e claro iguais)

Famílias: o artefato usa `"Inter", system-ui, sans-serif` e `'JetBrains Mono', ui-monospace, monospace`. O app agora usa as mesmas pilhas. Como o artefato só carrega `"Inter"` e `"JetBrains Mono Variable"`, o `'JetBrains Mono'` dele cai em `ui-monospace`; o app copia a pilha literal, então renderiza igual a ele. `document.fonts` confirma `Inter` (alias novo em `nocturne.css`, mesmos arquivos locais) e `Inter Variable` carregadas.

| Componente | Artefato | App agora (família · tamanho · peso · entrelinha · espaçamento) |
| --- | --- | --- |
| Aba da barra | 13px/500 | Inter · 13px · 500 · 18.85px · normal |
| Busca | 12.5px | Inter · 12.5px · 400 · 18.1px · normal |
| Série do detalhe | mono 18px/500 | mono · 18px · 500 · 27.9px · normal |
| Tags do detalhe | 11px, 0.02em | Inter · 11px · 400 · 15.95px · 0.22px |
| Modelo | 13px | Inter · 13px · 400 · 1.45 · normal |
| Rótulo da grade | 11px | Inter · 11px · 400 · 14.85px · normal |
| Valor / valor mono | 13px | 13px (Inter / mono) |
| Pílulas de modelo | 12px | Inter · 12px · 400 |
| Textarea de modelo | 12.5px | Inter · 12.5px · 400 · 20.6px |
| Títulos h1–h5 | 500, entrelinha 1.12, -0.015em | regra base no shell (`:where`, não vence regras de componente) |
| Cabeçalho de tabela (Resumo) | 11px, 0.08em, caixa alta | 11px · 0.08em · caixa alta |

Diferenças restantes: painéis, modais e notificações não existem no artefato; filtros da lista medem 11.5px/24px e botões 14px/500, iguais ao artefato.

Ajustes de fechamento da Fase 6:

- Campo de busca da barra: 12.5px (valor do artefato) no amplo; 16px no compacto (anti-zoom do iOS).
- Barra compacta (≤767px, toque): a marca fica visível a partir de 390px; abaixo de 390px ela sai da barra (4 abas de 44px não deixam largura), mudança deliberada e só de layout.
- Prova visual: o artefato foi aberto renderizado no navegador embutido e comparado com o app (porta 8803) a 1440px. Medidas base do artefato: corpo Inter, botão 13px/500, campo 12.5px, iguais ao app. Capturas do app em `.claude/prints/fase6/`.

### Painéis, sino, menu e modais (Fase 6, fechamento)

No artefato, Chamados, Comparação, Histórico de apelidos e Relatório mensal são telas inteiras (KPIs, pílulas de 24px, tabela de 12.5px, detalhe lateral de 380–420px em surface), a central de notificações é um popover de 340px, o menu Ferramentas tem 240px e o diálogo tem 440px.

| Área | Artefato | App agora | Situação |
| --- | --- | --- | --- |
| KPIs dos painéis | 22px/500, rótulo 11.5px, padding 12×16 | igual (`cockpit-tool-panels.css`) | idêntico |
| Pílulas de filtro | 24px, 11.5px, raio sm, sem borda | igual | idêntico |
| Tabela/lista e detalhe | 12.5px, detalhe em surface, linha do tempo com ponto de 9px | igual | idêntico nas medidas; o app usa lista/botões, não `<table>` |
| Cabeçalho "Ferramentas do Cockpit" e botão Voltar | não existe | mantido com os tokens novos | sem equivalente |
| Barra de busca/Relação/Atualizar dos painéis | não existe | mantida | sem equivalente |
| Sino (popover) | 340px, padding 6, raio sm, título 11px | igual; alertas viram itens de 12.5/11.5px | idêntico nas medidas |
| Menu Ferramentas | 240px, itens 34px, atalho 10.5px | já alinhado na barra | idêntico |
| Modais | fundo neutral-900 50%, raio lg, surface, sombra lg | igual (fundo, raio, surface, sombra); conteúdo interno de cada modal mantido | parcial: o app tem dezenas de modais com layouts próprios |

Limite desta comparação: o painel do navegador embutido só renderiza cerca de 800×500px do artefato (iframe de outro domínio, sem DOM), então não foi possível um print lado a lado a 1440px; a comparação é por medidas do `artefato.html` e capturas do app em `.claude/prints/fase6/` (Home, notificações, Ferramentas, Chamados e Comparação, 1440px, claro e escuro).

### Decisão sobre toque e telas muito largas (herdadas da Fase 5)

Ficam. As regras `@media (pointer: coarse)` (alvos de 44px) só valem em aparelhos de toque, e o `max-width: 1920px` só vale a partir de 1920px de largura; nenhuma das duas muda o desktop de mouse entre 1200 e 1919px, onde o app deve ser idêntico ao artefato. O artefato não mostra esses casos, então não há contradição; cobertas por `tests/e2e/cockpit-layout.spec.cjs`.

### Desvios deliberados do artefato por contraste e tema claro (Fase 6)

- Cabeçalho da tabela do Resumo no tema claro usa `--cockpit-text-subtle`: a mistura de 60% do artefato (que é só escuro) dá contraste 4,05:1 no claro e reprova AA.
- O total do Histórico de apelidos (`#total-historico-apelidos`) saiu dos tokens azuis antigos e usa o accent do Cockpit (4,21:1 no escuro reprovava AA).
- O fundo dos modais no tema claro usa o texto do Cockpit a 45% (o `neutral-900` do claro é quase branco e viraria um véu claro, não um escurecimento).
- Verificado com axe (claro e escuro, 1440px) em Resumo/Home, Chamados, Comparação, Histórico de apelidos, Relatório mensal e no modal do histórico: sem violações. A central de notificações e os demais modais ficaram fora do axe.

## Resultado da responsividade (Fase 7)

Medido no `ui-fixture` (porta 8811), Playwright/Chromium, mesmo método do diagnóstico "antes" (elementos visíveis com borda direita além de `clientWidth + 1`). Prints em `.claude/prints/responsividade/depois-<tela>-<largura>-<light|dark>.png` (80 arquivos, fora do Git). Valores: claro / escuro.

| Tela | 390×844 | 768×1024 | 1024×768 | 1200×800 | 1440×900 |
| --- | --- | --- | --- | --- | --- |
| Home | 138 / 142 → 0 / 0 | 127 / 131 → 0 / 0 | 47 / 51 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 |
| Transporte | 348 / 352 → 0 / 0 | 237 / 241 → 0 / 0 | 85 / 89 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 |
| Resumo | 235 / 239 → 0 / 0 | 206 / 210 → 0 / 0 | 87 / 91 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 |
| Automação | 297 / 301 → 2 / 2 (*) | 238 / 242 → 0 / 0 | 77 / 81 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 |
| Painel Chamados | 179 / 183 → 0 / 0 | 159 / 163 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 |
| Painel Comparação | 164 / 168 → 0 / 0 | 144 / 148 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 |
| Painel Histórico de apelidos | 156 / 160 → 0 / 0 | 139 / 143 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 |
| Painel Relatório mensal | 181 / 185 → 0 / 0 | 141 / 145 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 | 0 / 0 → 0 / 0 |

(*) Dois `<th>` do cabeçalho da tabela de execuções da Automação a 390px. Em `ux-refinements.css` (~linha 672) o `thead` fica oculto só visualmente (1px, `clip`) quando a tabela vira cards; os `<th>` continuam para leitores de tela e não aparecem. Falso positivo da contagem: `scrollWidth` do `html` e do `body` é igual a `clientWidth`.

### Verificações da Fase 7

- **Rolagem horizontal, 320 a 2560px:** 20 larguras (320, 360, 390, 414, 480, 600, 767, 768, 820, 1024, 1100, 1199, 1200, 1280, 1440, 1600, 1919, 1920, 2200, 2560) × 8 telas × 2 temas = 320 checagens; `scrollWidth <= clientWidth` em `html` e `body` em todas.
- **Console:** sem erros de JavaScript. Único aviso: `404` em `GET /api/usuarios-entra/estado`, a rota existe no app (`routers/entra_users.py`), mas o `ui-fixture` não registra esse router (limite do fixture, não do app).
- **Foco por teclado:** 40 `Tab` a partir do topo em 390px e 1440px, nos dois temas; os 38 elementos focados em cada caso têm anel de foco visível (outline ou sombra).
- **Contraste:** `tests/e2e/color-contrast.spec.cjs` passou (claro e escuro). Suíte e2e completa (`npm run test:ui:e2e`, porta 8812): 238 passed, 1 skipped, 0 failed. `npm run verify`: tudo OK.
- **Movimento reduzido:** com `prefers-reduced-motion: reduce`, nenhum elemento de Home, Resumo, Automação, Chamados e Comparação tem transição ou animação acima de 1ms.
- **Comparação com o artefato:** o link https://claude.ai/artifact/DGgv5VBXhu4NrZ9DbxFQhC foi aberto no navegador embutido (renderiza, mas o painel mostra só ~800×600px, iframe de outro domínio: só captura de tela, sem `getComputedStyle`; o artefato é só escuro). Comparado por imagem com `depois-home-1440-dark` e `depois-home-1200-dark`: mesma composição (barra de 48px com marca, 4 abas, busca com Ctrl+K, status e chips, ícones; lista de 360px com filtros em pílulas; detalhe à direita), mesmas cores e tipografia. Diferenças esperadas: o artefato usa dados de exemplo (o fixture tem 1 equipamento) e exibe controles do host ("Entrar", "Compartilhar", selo "Made with Claude Design"). Resumo e Automação foram conferidos nas medidas do `artefato.html` na Fase 6; esta fase não alterou CSS nem HTML, então as medidas são as mesmas. Sem diferença nova no amplo. Pelo link também foi comparada a aba Resumo (captura a ~800×600px) com `depois-resumo-1200-dark`: mesma faixa de 5 KPIs com o quarto selecionado e sublinhado em acento, título "Divergência de localidade" com Regional/Exportar, cabeçalho da tabela em caixa alta e coluna "Ativos por regional" com barras. Diferenças: o artefato tem sparklines nos KPIs e dados de exemplo (já registrado na Fase 6: sem dado real para sparkline); o app mantém blocos que o artefato não tem ("Resumo do parque", "OS por equipamento"). Automação e os painéis de ferramenta não foram reabertos pelo link nesta fase.
- **Não verificado:** aparelho físico de toque, dados operacionais reais, rotinas Oracle/UX/SoftExpert/Endpoint e CDP 9333 (fora do escopo).

### Comparação com o artefato real via Windows UI Automation (Fase 7, complemento)

- Janela comparada: "Design form project – Claude artifact" (Chrome, 1920x988 físicos, escala 125% = 1536 px CSS). Foram lidas, pela árvore de acessibilidade, as telas Home, Transporte, Resumo e Automação; cada mapa só foi salvo depois de confirmar um texto próprio da tela (Home "Todos", Transporte "Retirada", Resumo "Total de ativos", Automação "Rotina de OS"). A árvore do Chrome atualiza com atraso de alguns segundos depois do clique, então a primeira leitura mostrava a tela anterior. Mapas e capturas ficam em `.claude/prints/responsividade/artefato-uia/`, fora do Git.
- Medidas do app a 1536x746 contra o artefato (dividindo o artefato por 1,25): barra 48 px nos dois; abas 32 px de altura nos dois; busca 240x32 no app. Largura Home 74 contra 60 px, Transporte 105 contra 91, Resumo 87 contra 73, Automação 108 contra 94 (cerca de 14 px a mais por aba). **Correção da Fase 8:** a causa não é o app ter ícone a mais; o artefato publicado também tem ícone na aba, mas a fonte de ícones Phosphor é bloqueada no artefato, então o ícone não ocupa espaço lá. O app está certo.
- Não comparadas por esse método: menu Ferramentas aberto, popover do sino e modais.

## Auditoria de fidelidade a 100% (Fase 8)

Fonte de verdade: o artefato publicado (cópia https://claude.ai/artifact/J7JctdkdGsBx8TdmpqYyFe), lido pela árvore de acessibilidade do Windows (UI Automation) e por recortes de tela; depois, `Simpress Cockpit.dc.html` (fonte local). Todos os valores estão em px CSS (físico ÷ 1,25; o retângulo do UIA sai cerca de 1 px físico maior que o elemento). App medido com Playwright/Chromium no `ui-fixture` (porta 8821), 1534×746 e 1200×746, escuro.

**Escala 125%:** nenhum valor do app foi calibrado na escala 125%. O erro real da Fase 6 foi medir a fonte local `Simpress Cockpit.dc.html`, que é mais antiga que o artefato publicado. Por isso as linhas "idêntico" da Fase 6 foram conferidas de novo contra o publicado.

**Fonte local × artefato publicado (divergências):**

- Busca da barra: 340 px na fonte, 241 no publicado.
- Sino: sem o contador na fonte; com o contador "3" no publicado.
- Campos do Transporte: 30 px na fonte, 36 no publicado.

**Limites do artefato:** a fonte de ícones Phosphor é bloqueada no artefato, então nenhum ícone aparece nele, nem o do sino. O artefato só tem tema escuro, então o tema claro não tem referência.

| Tela | Componente | Artefato 100% | App | Diferença | Ação | Motivo |
| --- | --- | --- | --- | --- | --- | --- |
| Barra | Altura / altura das abas | 48 / 32 | 48 / 32 | — | — | idêntico |
| Barra | Cor da aba inativa | `neutral-300` | `neutral-400` | mais escura no app | corrigir (feito) | agora rgb(207,211,229), conferido a 1534 e 1200 |
| Barra | Largura das abas | sem ícone (60–94) | com ícone (74–108) | ~14 px | aceitar | ícone Phosphor bloqueado no artefato; o app está certo |
| Barra | Busca | 241×32 | 240×32 | 1 px | aceitar | arredondamento do UIA |
| Barra | Sino: botão | 32×32, `btn-icon btn-ghost`, mesmo estilo do botão Ferramentas | mesma classe do botão Ferramentas (`cockpit-action-button`) | — | aceitar | glifo invisível no artefato; estilo igual ao do vizinho nos dois |
| Barra | Sino: ícone | invisível (Phosphor bloqueado) | SVG embutido (ca119eb) | não comparável | impossível | não há glifo para comparar; desenho do SVG não confirmado no navegador do usuário |
| Home | Lista e detalhe | Fase 6 | Fase 6 | — | aceitar | comparado só por imagem (captura `home3`), sem nova medição contra o publicado; ícones aceitos |
| Transporte | Altura dos campos | 36 (borda 45 px físicos) | 30 | 6 px | corrigir (feito) | agora 36 de 1534 a 320 px, sem rolagem horizontal |
| Transporte | Fonte do campo / do rótulo | ≈13 / ≈11 | 12.5 / 11 | dentro do erro da medida | aceitar | medido por pixel; o erro é de cerca de 1 px físico |
| Transporte | Composição | colunas planas, prévia de 400 | cartões com margens e controles a mais; prévia de 400 | estrutura | corrigir — pendente | recomposição: fase própria |
| Resumo | Faixa de KPIs / coluna da direita | 70 / 340 | 70 / 340 | — | — | idêntico |
| Resumo | Sparklines | presentes | ausentes | — | aceitar | o app não tem esse dado real |
| Automação | Botões de rotina | 28 | 34 | 6 px | corrigir — pendente | recomposição: fase própria |
| Automação | Filtros de data e status | 36 | 34 | 2 px | corrigir — pendente | vêm da regra genérica de formulário; entram na recomposição |
| Automação | Console | 560 de largura | outra composição | estrutura | corrigir — pendente | recomposição: fase própria |
| F5 Chamados | Largura do detalhe | 420 | outra largura antes; 420 agora | corrigida | corrigir (feito) | 1534: 1114+420; 1200: 780+420 |
| F6 Comparação / F7 Apelidos | Largura do detalhe | 380 | outra largura antes; 380 agora | corrigida | corrigir (feito) | 1534: 1154+380; 1200: 820+380 |
| F8 Relatório | Largura do detalhe | 400 | outra largura antes; 400 agora | corrigida | corrigir (feito) | 1534: 1134+400; 1200: 800+400 |
| F5–F8 | Cabeçalho "Ferramentas do Cockpit"/Voltar e barra de busca/Relação | não existe | existe | a mais no app | aceitar | mantém o fluxo Voltar (decisão da Fase 6) |
| F5–F8 | Lista | `<table>` | lista de botões | estrutura | aceitar | contrato de interface existente |
| F5–F8 | Altura do detalhe | ocupa a altura toda | começa abaixo dos filtros | posição | corrigir — pendente | registrar; mexe na estrutura do painel |
| F8 | Ordem | KPIs acima das pílulas de mês | KPIs abaixo | ordem | corrigir — pendente | ajuste por CSS `order`, sem mexer no HTML |
| F8 | Gráficos | presentes | ausentes | — | aceitar | o app não tem esse dado real |
| Todas | Ícones | invisíveis | visíveis | — | aceitar | Phosphor bloqueado no artefato |
| Todas | Tema claro | não existe | existe | — | aceitar — sem referência | artefato só escuro |
| Home | Editar | não aparece | existe | — | aceitar — sem referência | fluxo do app sem equivalente no artefato |
| Barra | Menu Ferramentas | itens 228×34 (UIA 286×43–44 físicos) | 228×34 | — | — | idêntico |
| Barra | Popover do sino | 340 de largura; itens 329×47 | 340 de largura | itens não comparáveis | aceitar | o fixture não tem alertas, então o app não mostra itens |
| Modais e estados vazios | Diálogo (440 na fonte local) | não aberto no publicado | existem | — | não comparado | o diálogo e os estados vazios não foram abertos no artefato publicado |

**Conclusão:** a 1200 px ou mais, a barra, a Home, o Resumo e as larguras F5–F8 seguem o artefato publicado. **Transporte e Automação não estão idênticos** na composição; ficam para uma fase própria de recomposição.

**Proposta para o prompt 09 (`09-historico-apelidos.md`, linha 24):** trocar "o detalhe ocupa 380–420px à direita" por "o detalhe ocupa 380px à direita". Essa é a largura medida no artefato publicado para o Histórico de apelidos. Proposta apenas; o prompt 09 não foi alterado.

## Revisão funcional contra 044fdcc (Fase 8, Etapa B)

Base: `git archive 044fdcc` servido pelo `ui-fixture` na porta 8822; atual: `feat/cockpit-responsivo` na porta 8821. Somente fixtures. Playwright/Chromium, larguras 320, 768 e 1440, temas escuro e claro (36 combinações por versão).

| Função | Base 044fdcc | Atual | Resultado |
| --- | --- | --- | --- |
| Busca (`Ctrl+K` foca `#input-serial`, digitar e limpar) | foco ok | foco ok | foco igual; o filtro em si não foi confirmado pelo roteiro (coberto no e2e por "search displays an announced skeleton, then the fictional result") |
| F1–F4 (abas Home, Transporte, Resumo, Automação) | ok | ok | igual |
| F5–F8 (Chamados, Comparação, Histórico de apelidos, Relatório mensal) | ok | ok | igual |
| Notificações (abre o painel, `aria-expanded=true`, fecha com Esc) | ok, ícone SVG 24×24 | ok, ícone SVG 20×20 | função igual; o tamanho do ícone mudou em ca119eb (o glifo do artefato usa `font-size:17px`) |
| Tema (alternar e voltar) | ok | ok | igual |
| Rolagem horizontal a 320px | 56px | 0 | corrigido pela responsividade |
| Erros de console | 0 | 0 | igual |
| Modal Editar (`e`) e exportação pelo botão | o roteiro não conseguiu acionar | o roteiro não conseguiu acionar | não comparado a 320/768/1440: falhar nas duas versões não prova que funcionam; no e2e, ver "modal traps keyboard focus, restores it on Escape, and passes axe" |
| Exportações e anotações | — | só na suíte e2e (largura padrão) | cobertas por "the Cockpit report loads the selected month and keeps the existing XLSX download", "ticket export stays bound to the selected snapshot while it loads", "a failed comparison switch cannot export the previously displayed event", "fixture annotation autosaves to the isolated in-memory endpoint" e "comparison history filters rows and autosaves their original annotations"; não comparadas com a base |
Suíte e2e completa (`npm run test:ui:e2e`, porta 8824): 238 passed, 1 skipped, 0 failed. `npm run verify`: tudo OK (273 testes JavaScript, mypy, compileall, busca de credenciais).

## Regras movidas do AGENTS.md (10/11/2026)

Texto integral das seções que ficavam no `AGENTS.md` da raiz até 10/11/2026. O resumo e o índice continuam no `AGENTS.md`.

### Interface

- Para novas telas, atualize ou escreva a especificação antes de implementar e use as referências visuais fornecidas. Se o usuário disser "Exclua o JavaScript por enquanto", mantenha a tela em HTML/CSS.
- Preserve IDs, atributos ARIA e `data-*`, manipuladores, regras de negócio, acessibilidade, responsividade e os temas claro e escuro. Faça ajustes visuais pontuais e revisáveis em vez de substituir o design.
- Em um redesign Cockpit aprovado pelo usuário, a composição e a posição dos componentes existentes podem mudar para seguir as referências. Essa autorização visual não remove rotinas, dados, integrações, regras de negócio ou controles existentes. Mantenha os contratos de interface e adapte o mesmo layout aos temas claro/escuro e a telas menores; use somente dados reais já fornecidos pela aplicação e deixe acessível, mesmo que recolhido, qualquer fluxo sem equivalente visível na referência.
- O Cockpit se adapta de 320px a 2560px sem rolagem horizontal da página e não usa `min-width:1200px` (faixas e composição em `docs/cockpit-prompts/14-responsividade-todas-resolucoes.md`).
- O layout fica exatamente idêntico ao artefato do Cockpit (https://claude.ai/artifact/DGgv5VBXhu4NrZ9DbxFQhC); nas faixas que o artefato não mostra (abaixo de 1200px), muda só a disposição, sem estilo novo.
- Não remova `!important` mecanicamente; corrija a causa e preserve os usos justificados.
- Capturas do `ui-fixture` e instalação do Chromium do Playwright: skill `.claude/skills/ajuste-visual-ui`.
