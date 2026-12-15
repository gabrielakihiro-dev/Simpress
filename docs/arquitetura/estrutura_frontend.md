# Estrutura do frontend

## Carregamento

Todo o código da interface fica em `frontend/src/` (TypeScript) e é empacotado pelo Vite em `static/dist/react-entry.js`, o único módulo que `static/index.html` carrega (a migração terminou na react-final-3; o plano de acabamento, `docs/planos/acabamento-migracao-react.md`, teve as Etapas 1 a 3 mescladas na `main` nos PRs a partir do #468 (até o #496); a Etapa 4 foi decidida como "não fazer" em 04/12/2026, PR #498). Fora do bundle só ficam `static/js/shared/theme-preference.js`, que aplica o tema antes da pintura, e os ícones Lucide em `static/vendor/`.

O bundle sai dividido em `static/dist/` (`vite.config.mts`, desde 18/11/2026); nenhum arquivo dali se edita à mão, e em conflito de merge se gera de novo com `npm run build:react`:

- `react-entry.js`: a entrada, único arquivo citado no HTML (com `?v=` de `versioned_html`). Importa os dois abaixo, que o navegador baixa em paralelo.
- `aplicacao-<hash>.js`: o resto de `frontend/src` fora de `paineis/` (arranque, aplicação, comum, ui, api) e os painéis montados na partida. `react-<hash>.js`: React e React DOM, que só mudam quando a versão sobe.
- `<painel>-<hash>.js`: os painéis sob demanda, listados em `frontend/src/paineis.ts`. A ponte (`waitForReactPanel` em `frontend/src/aplicacao/app.ts`) chama `window.SimpressReactSobDemanda[painel]()` na primeira ação; `main.tsx` baixa o arquivo, monta o painel e devolve as ações. Quem chama um painel sem passar por essa ponte precisa do mesmo recurso: o `ponteReact` próprio de `frontend/src/paineis/cartao-equipamento/montar.tsx` (abre `editar-equipamento` e `editar-apelido`) consulta `SimpressReactSobDemanda` quando o painel ainda não está em `window.SimpressReact`. `unidades` e `entra-users` entraram em 03/12/2026 (E3-B1): o arranque os chama pela ponte, que baixa e monta o painel logo após a partida; `appState.unidadesList` e as `<option>` de `#select-unidade-destino` vêm de `carregarUnidades`; o Transporte só usa a lista em ação do usuário, e o seletor fica sem opções até o carregamento (se o download do painel falhar, só o console registra). `chrome-automation`, `sebrae-historico`, `sebrae-conflitos` e `historico-comparacoes` entraram em 03/12/2026 (E3-B2): os containers continuam no HTML (os dois do Sebrae estão na lista imperativa); só o código carrega tarde, na primeira chamada do arranque, e o `flushSync` do `main.tsx` desenha o painel antes da ação. `relatorio-mensal` entrou em 03/12/2026 (E3-B3): o painel F8 passa o mês por argumento (`exportarRelatorioMensal(mes)`) em vez de gravar em `#relatorio-mensal-mes`: a montagem (`createRoot().render`) substitui a cópia estática do campo e o valor gravado antes se perderia. Só entra nessa lista painel com ponte toda assíncrona, container escondido na partida e nada que precise rodar antes de abrir.

Os demais ficam na partida (avaliação de 23/11/2026, quando `ux-ticket` entrou na lista): `sebrae-dashboard`, `ferramentas-cockpit`, `resultado-comparacao`, `transporte` e `contatos-regionais` têm pontes mistas desde 03/12/2026 (E3-B4: transporte 15 síncronas e 19 assíncronas; contatos-regionais 5 síncronas e 17 assíncronas; lista em `pontes.ts`); `pesquisa-equipamento`, `importacao-planilhas`, `cartao-equipamento`, `historico-apelidos` e `indicadores-home` têm ponte síncrona; `ux-chamados` é lido direto em `window.SimpressReact`; `regras-chamados` já não é painel (só `regras.ts`, importado por `app.ts`); `paineis-dados` e `backups-regionais` registram ouvintes no `document` ao montar; `historico-transferencias` libera ações no `SimpressActionDispatcher` ao montar; `cockpit-chamados` desenha na Home visível. A partida mede 885881 bytes (medição de 03/12/2026; limite 895031 desde 14/12/2026, com folga de 1% sobre a base 886170): esses painéis ficam nela porque as pontes mistas ou síncronas, a leitura direta de `window.SimpressReact` e os ouvintes no `document` ao montar impedem carregar sob demanda, e nenhum painel ficou com a ponte toda assíncrona. Desde 14/12/2026 a base da catraca de tamanho é 886170 bytes (aumento autorizado pelo usuário nessa data para a aba OS, sub-aba Pendente para Finalizar; ver `docs/cockpit-prompts/07-chamados-operacional.md`).

O hash no nome troca o endereço de cada pedaço a cada build (o `?v=` só existe na entrada). Nenhum pedaço importa `react-entry.js`: sem o `?v=` seria outro módulo e a partida rodaria duas vezes. `tests/test_frontend_assets.py` confere isso, a falta de arquivos órfãos e as regras do CSP em todos os arquivos.

`frontend/src/arranque/entrada.ts` declara, em ordem, os utilitários compartilhados, as fábricas das funcionalidades, o início da aplicação e os aprimoramentos de página; `frontend/src/main.tsx` importa essa lista primeiro e só depois monta os painéis React. Os testes de fonte leem a mesma lista para manter a ordem alinhada.

`frontend/src/aplicacao/` contém as funcionalidades com estado e ações da aplicação; as pontes para os painéis React ficam em `pontes.ts`. `frontend/src/comum/` reúne utilitários usados por mais de uma funcionalidade. `frontend/src/ui/` contém infraestrutura de interface e renderizadores sem estado de domínio, como os renderizadores de busca e comparação. `frontend/src/paineis/` tem um painel React por pasta.

`frontend/src/aplicacao/app.ts` monta o contexto comum, cria as funcionalidades na mesma ordem declarada no `FEATURE_ORDER` e publica as ações esperadas pelos atributos `data-on-*` e pelos diálogos acessíveis.

### Imperativo de propósito nos painéis declarativos

Nos painéis convertidos (`historico-apelidos`, `contatos-regionais`, `cartao-equipamento` e `transporte`), o React desenha só textos e estados de exibição, por loja sem DOM, portal nos nós do partial e `flushSync` nas pontes síncronas. Ficam imperativos, por desenho: nó com mais de um escritor (`#badge-apelido`; `#status-summary`, escrito por `transporte/estado.ts` e por `pesquisa-equipamento/estado.ts`), nó de outro painel (`#select-unidade-destino`, dono `unidades`), `<option>` dos selects de representante, input inline do cartão, travas e `aria-busy` de botões de escrita, spinners, downloads e toasts. A lista completa, com arquivo e linha de cada `innerHTML`/`createElement` restante, está em "Fica imperativo de propósito" em `docs/planos/migracao-react-vite.md`.

## Estilos e cascata

A ordem dos estilos em `static/index.html` é deliberada:

1. fontes e utilitários compilados do Tailwind;
2. tokens do tema;
3. estilos da aplicação em `static/app.css`;
4. motion, navegação lateral, tema e refinamentos de UX.

Os estilos de tela e componente ficam em `static/styles/`. Antes de mover regras ou mudar camadas, confira os seletores concorrentes, ambos os temas, os breakpoints e os estados de foco. Os `!important` que representam estados temporários devem ser avaliados no contexto antes de qualquer remoção.

## Verificação

Os testes de frontend usam a ordem de `frontend/src/arranque/entrada.ts` para avaliar as fábricas no harness Node. A verificação completa do projeto continua centralizada em `npm run verify`; as mudanças visuais também dependem da suíte Playwright de interface.

### Regra de tipagem (sem `any`)

- Código novo ou alterado em `frontend/src/` e `frontend/types/` não usa `any`, `Qualquer` nem `as unknown as`; entradas externas e respostas sem contrato estático devem usar `unknown` com validação/narrowing na fronteira, `Rotas[R]["resposta"]` (`frontend/src/api-tipos.gerado.d.ts`) ou tipos explícitos de domínio/DOM.
- Os globais em `frontend/types/globais.d.ts` devem referenciar diretamente os tipos dos módulos fornecedores (via `typeof import(...)` ou `ReturnType<typeof import(...)>`), sem recorrer a `any`.
- A catraca AST em `tests/frontend/test_any_ratchet.cjs` (base em `tests/frontend/any_ratchet_baseline.json`, atualizada apenas com `node tests/frontend/support/any_ratchet.cjs --update` ao reduzir ocorrências) bloqueia qualquer regressão de `any`, `Qualquer` ou `as unknown as`, em conjunto com `npx tsc --noEmit -p tsconfig.json` e `npx tsc --noEmit -p tsconfig.ui.json` (`static/js/shared/*.js`).
- A catraca de tamanho `tests/frontend/test_bundle_size_ratchet.cjs` (base em `tests/frontend/bundle_size_baseline.json`, baixada só com `node tests/frontend/support/bundle_size_ratchet.cjs --update`) soma o JS da partida em `static/dist/` (`react-entry.js`, `aplicacao-*.js`, `react-*.js`, sem os painéis sob demanda) e falha acima da base com 1% de folga.
