# Análise do front-end do Simpress (somente leitura)

Base: clone raso de `gabrielakihiro-dev/Simpress` (commit `4975cfa`, merge do PR #525). Data: 08/12/2026.
Escopo: `frontend/src`, `frontend/partials`, `static/` (exceto `static/vendor`, só versões), `tests/frontend`, `tests/e2e` (só leitura).
Nenhum arquivo do repositório foi alterado (`git status` limpo ao final). As checagens com `node_modules` rodaram numa cópia em `/tmp/simpress-check`.

## 1. Resumo executivo

O front-end está em bom estado: TypeScript estrito sem erros nas duas configurações, `npm audit` sem vulnerabilidades, `static/dist` idêntico ao build das fontes, quase nenhum `any`. Os pontos de `innerHTML` escapam os dados. Os fluxos irreversíveis (SoftExpert, UX, SharePoint, Endpoint, Outlook) têm trava síncrona, chave de idempotência ou `rev`.
Não encontrei nenhum problema que se encaixe em CRÍTICO ou em ALTO. Os achados reais são de robustez e de consistência.
Os mais relevantes:
- a exportação do Histórico de Planilhas não espera as anotações pendentes;
- o estado da Automação aceita respostas fora de ordem;
- o download da planilha de Transferência revoga a URL na hora;
- "Copiar tabela" não neutraliza fórmulas;
- o preenchimento automático dos Termos pela Home pode misturar dados.

**Contagem: CRÍTICO 0 · ALTO 0 · MÉDIO 8 · BAIXO 11.**

---

## 2. Achados

### CRÍTICO

Nenhum achado confirmado. Busquei:
- XSS em todos os `innerHTML`/`insertAdjacentHTML` de `frontend/src`;
- `href`/`window.open` montados com dados;
- duplo envio de lote, exportação e envio externo;
- perda de dados em anotações.

### ALTO

Nenhum achado confirmado.

### MÉDIO

#### M1. Exportação do Histórico de Planilhas não espera anotações pendentes ou com falha
- **Local:**
  - `frontend/src/paineis/historico-comparacoes/estado.ts:151-168` (`exportarHistoricoComparacoesExcel`);
  - `frontend/src/comum/history-annotation-autosave.ts:76,140-148`: `pendingAnnotationKeys` só é consultado no `beforeunload`;
  - debounce de 500 ms e salvamento no `blur`: `history-annotation-autosave.ts:442-453`.
- **O que está errado:** o autosave sabe quais anotações estão pendentes, salvando ou em erro ("Falha de conexão após três tentativas"). A exportação não consulta esse estado: pede o Excel ao servidor e mostra `Planilha Exportada com Sucesso!` mesmo assim.
- **Cenário:**
  1. O usuário escreve uma anotação no Resumo (F3) e o PUT falha (servidor ocupado, 503 ou rede).
  2. O aviso de falha aparece só ao lado da caixa, no Resumo.
  3. Ele abre o Histórico de Planilhas e exporta a data.
  4. O Excel sai sem a anotação, com a mensagem de sucesso.

  Isso fere a regra "anotações consistentes entre comparações, históricos e exportações".
- **Correção pontual:** publicar no `window.HistoryAnnotationAutosave` uma função `haPendentes()` que devolve `pendingAnnotationKeys.size > 0`. Em `exportarHistoricoComparacoesExcel`, antes de `baixarHistoricoComparacoesExcel`, se houver pendência, mostrar `confirmarAcao` ("Há anotações ainda não salvas; exportar mesmo assim?") ou aguardar até 2 s e reconferir.

#### M2. Estado da Automação (F4) aceita resposta antiga sobre resposta nova
- **Local:** `frontend/src/paineis/chrome-automation/acoes.ts`:
  - `89-104`: `atualizarEstadoAutomacao` não tem número de pedido, ao contrário de `carregarHistoricoAutomacao:265-272` e `selecionarLogAutomacao:190-205`;
  - `46-71`: efeitos colaterais de `aplicarEstado`;
  - `119-160`: início da rotina, com diálogo para `enviar`.
- **O que está errado:** o polling a cada 1,5 s ou 5 s, o `finally` de `iniciarRotinaAutomacao`, o `MutationObserver` da aba e o `visibilitychange` podem ter GETs de `/api/automacao/estado` em paralelo. A última resposta a chegar vence, mesmo sendo a mais velha. Quando a resposta velha diz "livre" depois de uma nova "em_andamento", `aplicarEstado` conclui que a rotina terminou (`estavaAtivo && !emAndamento`). Então ele:
  - dispara `avisarResultado(dados.ultima)` com o resultado da execução anterior;
  - zera `interno.acompanharFim`;
  - chama `carregarNovosSebrae` e `simpress:chamados-atualizados`.
- **Cenário:**
  1. Em "Enviar ao SharePoint", o diálogo fica aberto e o polling continua.
  2. Um GET iniciado antes do POST `/api/automacao/executar` responde depois dele.
  3. Aparece o toast "concluído" da execução de ontem, e o fim real da nova execução não é anunciado.

  O servidor recusa uma segunda execução ("Outra execução da automação já estava em andamento"), então não há duplo processamento. O dano é informação errada na tela. A confirmar: reproduzir exige atraso de rede; não foi reproduzido.
- **Correção pontual:**
  - em `atualizarEstadoAutomacao`, guardar `const pedido = ++interno.consultaEstado` e ignorar a resposta se `pedido !== interno.consultaEstado`;
  - em `iniciarRotinaAutomacao`/`acompanharExecucaoAutomacao`, incrementar o mesmo contador antes de aplicar a resposta do POST.

#### M3. Download da planilha de Transferência revoga o `blob:` imediatamente
- **Local:** `frontend/src/paineis/transporte/estado.ts:876-889`. As outras exportações usam `setTimeout(..., 1000)`: `comparison-history.ts:43`, `importacao-planilhas/estado.ts:458`, `sebrae-dashboard/estado.ts:2850`, `coleta-pecas/acoes.ts:33`, `relatorio-mensal/estado.ts:66`, `cockpit-chamados/estado.ts:209`, `comum/baixar-api.ts:22`.
- **O que está errado:** `window.URL.revokeObjectURL(url)` vem logo depois de `a.click()`. Em navegadores que começam o download de forma assíncrona (Safari/iOS, Firefox em alguns casos), isso pode cancelar o arquivo. Mesmo assim o código mostra `Planilha Exportada com Sucesso!` e emite `simpress:transfer-generated`, que registra no histórico de transferências ou na movimentação da Cobertura e abre o ticket do UX.
- **Cenário:** no modo celular (`iniciar_servidor_celular*.bat`), num iPhone, o operador gera a planilha: nenhum arquivo é baixado, mas a transferência fica registrada como gerada. A confirmar no aparelho; no Chrome de desktop funciona.
- **Correção pontual:** trocar a linha 883 por `window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);`, como no resto do código.

#### M4. "Copiar tabela" não neutraliza fórmulas (`=`, `+`, `-`, `@`)
- **Local:**
  - `frontend/src/paineis/paineis-dados/utilitarios.ts:81-84` (`toTsv`);
  - uso em `paineis-dados/paineis.ts:176-188`;
  - contraste com `ferramentas-cockpit/estado.ts:1355-1359` (`csvCell`, que põe o apóstrofo).
- **O que está errado:** o AGENTS.md exige "apóstrofo inicial em texto que começa com `=`, `+`, `-` ou `@`". O CSV de apelidos cumpre; o TSV copiado para a área de transferência não. Hoje a ferramenta só aparece na tabela "Transferências geradas" (`historico-transferencias/dialogo.tsx:31`), onde as colunas Observações e Destinatário são texto livre.
- **Cenário:** uma observação "- entregar na recepção" ou "=ver com TI" colada no Excel vira fórmula (`#NOME?`) ou executa uma fórmula. Isso corrompe a planilha de quem colou e abre caminho para injeção de fórmula.
- **Correção pontual:** em `toTsv`, dentro de `clean`, aplicar a mesma regra de `csvCell`: `if (/^\s*[=+\-@]/.test(texto)) texto = "'" + texto;`. Atualizar o teste `tests/frontend/test_data_panels.cjs:31`.

#### M5. Termos: busca de outra série na Home sobrescreve nome, modelo e série já digitados ou vindos de lembrete (a confirmar com o dono)
- **Local:**
  - `frontend/src/paineis/lembretes/termos-acoes.ts:264-291` (`preencherDoEquipamento`);
  - `:228`: `preencherDoLembrete` mantém o `serieHome` antigo.
- **O que está errado:** quando a série da Home muda, os campos com valor no equipamento são sobrescritos (`campos[campo] = valor`), inclusive os que o usuário digitou à mão. O resto do termo (unidade, data, equipamento anterior, itens, observação) fica. O comportamento segue a letra de `docs/cockpit-prompts/17-termos.md:55-64`, mas não há aviso.
- **Cenário:**
  1. O operador preenche um Termo de Devolução, ou o carrega de um lembrete com "Preencher no termo".
  2. Antes de gerar o PDF, consulta outra série na Home por outro motivo.
  3. O termo passa a ter nome, modelo e série do novo equipamento, com data, unidade e itens do anterior.
  4. Um PDF misto pode ser assinado.
- **Correção pontual:** em `preencherDoEquipamento`, só sobrescrever um campo com valor se ele estiver vazio ou em `preenchidoHome`. Se o formulário já tem conteúdo digitado (`temConteudo`), apenas pular o termo e deixar um status "Termo não atualizado: já há dados digitados". Em `preencherDoLembrete`, gravar `serieHome` com a série do lembrete.

#### M6. Falhas de consulta engolidas sem aviso na tela
- **Local:**
  - `frontend/src/paineis/resultado-comparacao/estado.ts:271-279`: GET `/api/endpoint/hostnames-removidos` só faz `console.error`;
  - `:407-416`: GET `/api/usuarios/pendencias`;
  - `frontend/src/ui/logged-user-markers.ts:175-185`: usuários logados;
  - `frontend/src/paineis/historico-transferencias/vinculo.ts:102-112`: `appendGenericHistory` só faz `console.warn`.
- **O que está errado:** quando essas leituras falham, a tela fica como se não houvesse nada a marcar, sem toast nem status:
  - linhas já removidas no Endpoint voltam a mostrar "Remover mais antigo";
  - pendências já decididas voltam a mostrar os botões;
  - o usuário logado some das linhas;
  - a transferência gerada não entra no histórico.
- **Cenário:** o servidor está ocupado ao abrir o Resumo e o operador clica de novo em "Remover mais antigo". O servidor recusa com 409 ("não está mais duplicado"), então não há dano no Endpoint, mas a tela ofereceu uma ação já feita. No caso do histórico de transferências, a planilha baixada fica sem registro local e ninguém é avisado.
- **Correção pontual:** no `catch` de cada uma, além do `console`:
  - mostrar `app.showToast("Não foi possível conferir … ; recarregue antes de agir.", "warning")`;
  - em `atualizarMarcas`, desabilitar os botões `[data-hostname-remove]` até uma leitura bem-sucedida;
  - em `appendGenericHistory`, com falha de rede, chamar `notify("Planilha baixada, mas não registrada no histórico de transferências.", "warning")`.

#### M7. Rótulo do botão de busca da Home preso em "Localizando..." com Enter repetido
- **Local:** `frontend/src/paineis/pesquisa-equipamento/estado.ts`:
  - `1043`: `originalText = btn.innerHTML` capturado a cada chamada;
  - `1108-1116`: só o pedido vigente restaura o rótulo;
  - `819-821`: Enter chama `app.buscarSerial()` direto, sem `invalidarBuscasEquipamento`. O caminho por item da lista (`:879-885`) invalida e não tem o problema.
- **O que está errado:** um segundo Enter durante a busca (o campo não fica desabilitado) captura o HTML do spinner como "original". O primeiro pedido deixa de ser vigente e não restaura. O segundo restaura para o spinner.
- **Cenário:** com o servidor lento lendo a planilha, o usuário aperta Enter duas vezes. O botão fica com "Localizando..." girando para sempre, mesmo habilitado, até recarregar a página. O `stopLoading` do primeiro pedido também pode apagar o indicador do segundo.
- **Correção pontual:** usar `searchButtonInitialHtml` (já existe em `:187` e é usado em `:662`) em vez de `originalText` na linha 1114, ou ignorar o Enter quando `btn.getAttribute("aria-busy") === "true"`.

#### M8. Resumo (F3): lista inteira renderizada duas vezes e refiltrada a cada tecla
- **Local:**
  - `frontend/src/paineis/resultado-comparacao/renderizador.ts:213-272`: cada linha vira `<tr>` e cartão, sem paginação;
  - `resultado-comparacao/estado.ts:178-179`: "Sem usuário" até 2.000 itens;
  - `:700-728` e `:781-792`: `updateFilters` percorre todas as linhas e cartões, com `textContent` e `normalize("NFKD")`, a cada `input` em qualquer anotação e a cada mudança de `data-annotation-version` (`MutationObserver` no conteúdo todo).
- **O que está errado:** o custo é O(linhas × 2) por tecla digitada numa anotação, mais a reescrita de `hidden` e de classes em todo o DOM. A tabela de OS pagina (`paineis-dados/tabela-os.ts:205`); o Resumo não.
- **Cenário:** um resultado com centenas de "Sem acesso" mais 2.000 "Sem usuário" gera digitação travada nas anotações, principalmente no celular. A confirmar: não medi, porque não rodei o navegador.
- **Correção pontual:**
  - nos ouvintes de `input` das textareas (`:781-784`), atualizar só a classe `history-row-annotated` da linha e do cartão afetados e adiar `updateFilters` com `setTimeout` de 150 ms, como já se faz em `ferramentas-cockpit/estado.ts:689-694`;
  - opcionalmente, limitar "Sem usuário" a 100 linhas com um botão "Mostrar mais".

### BAIXO

#### B1. `confirmarAcao` devolve a mesma promessa para um segundo pedido diferente
- **Local:** `frontend/src/aplicacao/app-shell.ts:153`.
- **O que está errado:** com um diálogo aberto, outra chamada recebe a resposta do primeiro diálogo, mesmo com título e ação diferentes.
- **Cenário:** hoje o véu cobre a página assim que o diálogo abre, então não encontrei um caminho real. Fica como risco latente: uma ação disparada por evento ou timer durante o diálogo seria "confirmada" pela resposta de outra pergunta.
- **Correção:** devolver `Promise.resolve(null)` (ou `{confirmado:null,…}`) quando já houver diálogo aberto, em vez da promessa pendente.

#### B2. Rolagem suave ignora `prefers-reduced-motion`
- **Local:** `transporte/estado.ts:815,829` e `pesquisa-equipamento/estado.ts:1137` usam `behavior: "smooth"` fixo. O CSS global (`ck-tokens.css:161-163`) não alcança `scrollIntoView`/`scrollTo` chamados por JS.
- **Correção:** usar o mesmo teste de `ferramentas-cockpit/estado.ts:748`: `matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"`.

#### B3. Dados pessoais e credenciais em `localStorage`
- **Local:**
  - payload da Transferência (nome, e-mail, celular) por 7 dias: `historico-transferencias/vinculo.ts:26-27,58-61`, decisão registrada de 26/11/2026;
  - "Observações recentes" sem prazo: `ui/ux-enhancements.ts:215,585-589`;
  - rascunhos de anotação sem prazo quando o salvamento nunca termina: `comum/history-annotation-autosave.ts:298-310`;
  - token da sessão sem expiração no cliente: `api.ts:33,63`.
- **O que está errado:** no celular de uso compartilhado, esses dados ficam no aparelho. O CSP `'self'` e o escape consistente reduzem o risco de leitura por XSS.
- **Correção:** dar prazo (por exemplo 7 dias, como em `vinculo.ts`) às "Observações recentes" e aos rascunhos órfãos. Documentar a política do token no guia do acesso pelo celular.

#### B4. Termo divergente: "CEP Copiado" × "CNPJ copiado"
- **Local:** `frontend/src/paineis/unidades/acoes.ts:99`.
- **Correção:** padronizar a caixa ("CEP copiado"), salvo se "CEP Copiado" for texto aprovado. Não o encontrei em `docs/desenvolvimento/regras-agentes.md:18-32`.

#### B5. "no endpoint" minúsculo × "No Endpoint" aprovado (a confirmar)
- **Local:** `comum/history-format.ts:22,27` e o título `"Apelidos/hostnames atualizados — no endpoint"` em `resultado-comparacao/renderizador.ts:598`.
- **O que está errado:** `docs/operacao/regras-cadastro-historico.md:48` manda `no endpoint`, enquanto `AGENTS.md`/`GLOSSARY.md` listam `No Endpoint`.
- **Correção:** o dono decide qual vale; depois propagar para interface e testes.

#### B6. Número sem formatação pt-BR
- **Local:** `resultado-comparacao/renderizador.ts:510` (`${Number(item.quantidade || 0)}`). As outras contagens usam `toLocaleString("pt-BR")`.
- **Correção:** `Number(item.quantidade || 0).toLocaleString("pt-BR")`.

#### B7. Exportação CSV do Histórico de apelidos sem confirmação e com data crua
- **Local:** `ferramentas-cockpit/estado.ts:1361-1374`.
- **O que está errado:** não mostra `Planilha Exportada com Sucesso!`, ao contrário das outras exportações. A coluna Data sai como `event.horario` bruto (ISO), não em pt-BR (`:1363`).
- **Correção:** chamar `app.showToast("Planilha Exportada com Sucesso!", "success")` depois do `click`, se o dono considerar o CSV uma "planilha". Formatar a data com `formatarHorarioHistorico`.

#### B8. Paridade de ordenação: "Transferências geradas" ordena só a tabela
- **Local:** `paineis-dados/paineis.ts:96-110` (reordena só o `<tbody>`) e `historico-transferencias/dialogo.tsx:61-74` (cartões).
- **O que está errado:** no celular (cartões) não há ordenação. Os dados e as ações são os mesmos nas duas visões; só falta a ordem.
- **Correção:** aceitar como limitação ou reaplicar a mesma ordem aos cartões.

#### B9. Controles de formulário dentro de `<h5>` nos cartões do Resumo
- **Local:**
  - `resultado-comparacao/renderizador.ts:229-230,260`: o título do cartão copia `cells[0].innerHTML`, que contém o marcador de usuário;
  - `ui/logged-user-markers.ts:89-98,116-120`: o marcador vira botão "Editar" e `<form>` com campo.
- **O que está errado:** no celular, o título navegável do cartão inclui campo e botões, o que confunde a navegação por títulos no leitor de tela. Também é HTML inválido (form dentro de heading).
- **Correção:** no cartão, mover o `[data-logged-user]` do título para um campo `<dt>Usuário</dt><dd>…</dd>`.

#### B10. Tipos de ponte via `window as unknown as` divergem do real
- **Local:** 27 ocorrências. Por exemplo, `historico-comparacoes/estado.ts:31,38` declara `confirmarAcao(): Promise<boolean>`, mas o real devolve `boolean | null` (`app-shell.ts:15,148-169`).
- **O que está errado:** sem dano hoje, porque `null` é tratado como falso. Uma comparação `=== false` futura erraria.
- **Correção:** exportar o tipo de `createShell` (já usado para `showToast`) e reutilizá-lo nas interfaces locais.

#### B11. Bundle principal grande
- **Local:** `static/dist/aplicacao-1Grw7Xd2.js` com 674 KB (aviso do Vite "> 500 kB"), mais `react-*.js` com 219 KB.
- **O que está errado:** aceitável para servidor local. No celular via Tailscale, pesa no primeiro carregamento.
- **Correção:** mover para `paineis/` (sob demanda) os módulos grandes que ainda estão em `aplicacao`, como `comum/sebrae-dashboard-model.ts` e `paineis-dados/tabela-os.ts`, se não forem usados na partida. Já existe o teste `tests/frontend/test_bundle_size_ratchet.cjs`.

---

## 3. O que foi e o que não foi verificado

### Executado (na cópia `/tmp/simpress-check`, sem `.git`, `.claude` e `.agents`)

| Checagem | Resultado |
|---|---|
| `npm ci --ignore-scripts` | OK |
| `npx tsc --noEmit -p tsconfig.json` (`frontend/src`, strict) | 0 erros |
| `npx tsc -p tsconfig.ui.json` (`static/js/shared`, checkJs) | 0 erros |
| `npm audit --omit=dev` e `npm audit` | 0 vulnerabilidades |
| `vite build` para pasta temporária + `diff -rq` com `static/dist` | idêntico (dist em dia com as fontes) |
| `node --test tests/frontend/test_*.cjs` | 1.259 testes: 1.255 passaram, 4 falharam |

As 4 falhas (`test_antigravity_hooks`, `test_protect_operational_data_hook` e dois casos de `test_verification_coverage`) vêm da minha cópia sem `.claude/` e `.agents/` (`ENOENT .claude/hooks`). Para esses 4 testes o resultado é **inconclusivo**; não são falhas do repositório.

### Revisado por leitura de código
- Todos os pontos de `innerHTML`/`insertAdjacentHTML`/`href`/`window.open` de `frontend/src`.
- `escapeHtml` (escapa `& < > " '`).
- `api.ts` (sessão, encoding de rota com `encodeURIComponent`).
- Autosave de anotações e cópias tabela × cartão.
- Fluxos de exportação (Histórico, Equipamentos, Transferência, Sebrae, Relatório, OS, Coleta).
- Upload e restauração de planilhas (prévia, `Idempotency-Key`).
- Finalização no SoftExpert e Atualizar Dashboard.
- Ticket do UX, Automação, Cobertura (`rev`), Unidades.
- Diálogo de confirmação, modais acessíveis e folha inferior.
- Movimento reduzido (CSS global e JS).
- Tema claro (remapeamento das cores `*-300`).
- Paridade das tabelas `ck-tabela--cards` (todas as `<td>` com `data-label`).

### Não executado
- Playwright e2e (`npm run test:ui:e2e`), inclusive `color-contrast.spec.cjs` (axe).
- Testes Python e `npm run verify` completo.
- **Nenhuma verificação visual foi feita** (capturas, contraste real nos temas claro e escuro, layout de 320 a 2560 px, foco visível).
- M3 não foi testado em iPhone/Safari; M2 e M8 não foram reproduzidos nem medidos (marcados "a confirmar").

### Outras observações
- `static/` não duplica código de `frontend/src`: só sobra `static/js/shared/theme-preference.js`.
- `static/vendor` tem versões fixas: lucide 1.48.0 (subset), tailwind 4.3.3, paper-shaders 0.0.81 (pré-1.0, só visual).
