# 17 — Termos de entrega e devolução (Ferramentas, 09/11/2026)

**Desde 12/11/2026 (Lembretes, Bloco 4):** a ferramenta `Termos` (botão `#btn-termos`, painel `termos`) foi removida. Os dois termos continuam iguais, agora como as sub-abas `Termo Entrega` e `Termo Devolução` do painel `Lembretes` (botão `#btn-lembretes`, `data-cockpit-tool-panel="lembretes"`); a ferramenta e o botão `Criar lembrete` de cada termo estão em `docs/cockpit-prompts/18-lembretes.md`. Onde este texto diz "painel `Termos`" ou cita `#btn-termos`, leia o painel `Lembretes` e `#btn-lembretes`.

**Desde 15/11/2026 (migração React, Grupo 6):** os formulários dos termos, a folha de impressão e o preenchimento pela Home são desenhados pelo painel React `lembretes`, em `frontend/src/paineis/lembretes/` (um painel só para Termos e Lembretes): `termos-forms.tsx` (formulários), `folha.tsx` (folha `#termos-impressao`, montada como JSX por `createPortal` no `<div id="termos-impressao" hidden>` que continua em `static/index.html`), `termos-acoes.ts` (abas, `Gerar PDF`, `Limpar`, preenchimento pelo equipamento e pelo lembrete), `termos-puro.ts` (regras puras: data, nome do arquivo, dados e seções do lembrete) e `estado.ts` (estado fora do componente, para a Home preencher o termo mesmo com o painel fechado). `static/js/features/termos.js` virou só uma ponte que mantém as ações publicadas em `app` (`termosSelecionarAba`, `termosTeclaAba`, `termosGerarPdf`, `termosLimpar`, `termosPreencherDoEquipamento`, `termosGerarPdfDoLembrete`, `termosPreencherDoLembrete`); quem chama (`cockpit-tool-panels.js`, `equipment-search.js`) não mudou. IDs, classes, ARIA, textos aprovados e `data-*` (`data-preenchido-home`, `data-serie-home`) são os mesmos de antes; onde este texto diz que o JS "monta por `textContent`", leia que o React escreve só texto (sem `innerHTML`). As funções puras deixaram de existir em `app` (agora são testadas direto pelo `require` dos `.ts`). O trecho da seção "Regras" sobre o painel `Termos` continua valendo. Os botões de rádio Sim, Não e Neutro ficam fora do controle do React (a marca vive no DOM, como antes) e as ações de Gerar PDF, Criar lembrete, Substituir e Home leem a marca do DOM na hora; só Limpar, Marcar todos como Sim, Preencher no Termo e o preenchimento pela Home reescrevem os rádios.

Migração React BF4 (17/11/2026): a ponte `cockpit-tool-panels.js` e o painel React `ferramentas-cockpit` (ferramentas do Cockpit) estão descritos no primeiro parágrafo de `14-cockpit-v2.md`. Para esta ferramenta, só a abertura e a troca de aba passam pelo painel `ferramentas-cockpit`; o conteúdo continua desenhado pelo painel React `lembretes`.

Os termos são dois formulários no painel Lembretes do menu Ferramentas do Cockpit, que o operador preenche (nome, modelo, série e Notebook vêm da busca de série da Home; o resto à mão) e salva em PDF para colher assinaturas: `Termo Entrega` e `Termo Devolução`. O termo em si não grava nada no computador, no servidor nem em sistema externo e não envia nada ao servidor (a única gravação é o lembrete que o usuário cria pelo botão `Criar lembrete`, descrito em `18-lembretes.md`). As únicas requisições de rede do termo são dois `GET` fixos, só no `Gerar PDF` (seção "Assinatura do técnico"): `GET /api/config/local/assinatura` (origem e fonte da assinatura) e `GET /api/assinatura-tecnico` (a imagem SVG).

Autorização: pedido do usuário de 09/11/2026 (painel novo, sem atalho de teclado). No mesmo dia o usuário trocou o botão `Imprimir` por `Gerar PDF` (só quer salvar o PDF numa pasta) e definiu o nome sugerido do arquivo. Em 10/11/2026 o usuário aprovou os textos novos `Sim/Não` (cabeçalho das listas de verificação) e `Limpar o termo?` (confirmação do `Limpar`).

## Regras

- Dados pessoais (nome do colaborador, série do equipamento) existem só na memória da página enquanto ela estiver aberta. Não há `localStorage`, `sessionStorage`, IndexedDB, cookie, rota do servidor que receba o termo, log nem arquivo para o termo. Recarregar a página apaga tudo. As únicas rotas usadas são `GET /api/config/local/assinatura` e `GET /api/assinatura-tecnico` (sem corpo, sem query), que só leem a assinatura do técnico; nenhuma grava nada. Exceção única: o botão `Criar lembrete` (`18-lembretes.md`) grava em `data/state/lembretes.json` o texto que o usuário revisou e confirmou no diálogo e, desde 12/11/2026, uma cópia dos dados do termo (campos, itens e observações) tirada quando o diálogo abre. Pelo lembrete é possível gerar o mesmo PDF ou preencher o termo de novo para editar (`18-lembretes.md`, seção "Lembrete do termo").
- O painel não tem atalho de teclado: o botão `#btn-lembretes` não tem `<kbd>` nem `aria-keyshortcuts`, e `lembretes` fica em `toolInfo` mas não em `toolKeys` (`frontend/src/aplicacao/cockpit-tool-panels.ts`); `termos` saiu de `toolInfo` junto com o botão.
- O Assistente (F9) não tem ferramenta para os termos nem para os lembretes da ferramenta Lembretes; a regra 37 do `SYSTEM_PROMPT` só explica onde ficam (Ferramentas > Lembretes) e que tudo acontece na tela.
- Os rótulos abaixo são os textos aprovados e saem exatamente assim na tela e na folha impressa. As listas de itens são separadas por termo, porque diferem (Termo Entrega tem `Headset (modelo 8225 ou 3220)`; Termo Devolução tem `Headset` e `Case headset (modelo 8225)`).

## Tela

Menu Ferramentas, grupo `Painéis`, botão `Lembretes` (sem tecla). O painel `section[data-cockpit-tool-panel="lembretes"]` traz as sub-abas (`.ck-pilulas`, `role="tablist"`, setas, `Home` e `End` trocam de aba): `Termo Entrega`, `Termo Devolução` e `Lembretes` (a lista, em `18-lembretes.md`); o painel abre em `Lembretes`. Cada sub-aba é um formulário (campos com `<label>` associado, `autocomplete="off"`) e uma barra com os botões `Gerar PDF` e `Limpar` (não existe botão `Imprimir`), mais um ⓘ depois de `Gerar PDF` (`aria-label="Sobre o PDF"`, balões `#termos-pdf-dica-entrega` e `#termos-pdf-dica-devolucao`) com o texto `Na janela que abrir, escolha Salvar como PDF e a pasta.` (era um aviso visível; foi para o ⓘ em 14/11/2026, limpeza dos textos explicativos, Bloco 3), e uma linha de aviso de erro (`role="status"`) para o bloqueio descrito abaixo; desde o Novo layout (18/11/2026) ela fica só para leitor de tela e a mensagem aparece no toast.

### Termo Entrega

Título impresso `Termo de Entrega`, cabeçalho `SEBRAE/PR`, marca `Interno` no canto superior direito.

- `Dados do colaborador`: `Nome do colaborador`, `Unidade / Departamento`, `Data da entrega / troca`.
- `Identificação do equipamento`: tabela com colunas `Campo`, `Equipamento anterior`, `Equipamento entregue` e linhas `Modelo do computador` e `Número de série / Service Tag` (quatro campos). Abaixo de 768 px a tabela vira cartões com os mesmos dados.
- `Equipamentos e acessórios entregues`, com a dica `Assinale Sim ou Não para cada item apresentado no ato da entrega.` (na tela, num ⓘ dentro da `legend`, balão `#termos-entrega-itens-dica`; na folha impressa segue visível). Itens, cada um com `Sim` / `Não`: 01 Mochila; 02 Notebook; 03 Teclado; 04 Mouse; 05 Hub USB; 06 Suporte notebook; 07 Headset (modelo 8225 ou 3220); 08 Case headset; 09 Mousepad; 10 Monitor (HDMI / DisplayPort / Cabo de força / USB); 11 Cabo de Segurança.
- `Observações`, com a dica `Registre avarias no equipamento anterior ou itens pendentes.` (na tela, num ⓘ dentro da `legend`, balão `#termos-entrega-obs-dica`, que o campo continua citando em `aria-describedby`; só existe na tela, não na folha).
- `Validação do recebimento`: `Declaro que conferi as informações deste termo e recebi os equipamentos e acessórios assinalados acima.`
- Assinaturas: `Assinatura do colaborador` e `Assinatura do técnico responsável`.
- Sem rodapé (removido a pedido do usuário em 10/11/2026: ficava colado às assinaturas).

### Termo Devolução

Na tela, `Dados do colaborador`: `Nome do colaborador`, `Unidade`, `Data`, `Modelo do computador`, `Número de série`; lista `Equipamento / Acessório` com `Sim` / `Não`: 1 - Mochila; 2 - Notebook; 3 - Teclado; 4 - Mouse; 5 - Hub USB; 6 - Suporte notebook; 7 - Headset; 8 - Case headset (modelo 8225); 9 - Mousepad; 10 - Monitor (HDMI / DisplayPort / Cabo de força / USB); 11 - Cabo de Segurança (abaixo de 768 px a lista vira cartões); `Observações`.

Folha impressa no mesmo padrão do Termo Entrega (pedido do usuário de 10/11/2026), mudando só os textos e o destaque visual:

- Título `Termo de Devolução de Equipamentos`, cabeçalho `SEBRAE/PR`, marca `Interno`.
- `Dados do colaborador`: `Nome do colaborador`, `Unidade`, `Data`, `Modelo do computador`, `Número de série`.
- Sem a tabela `Identificação do equipamento` (só existe na entrega, a pedido do usuário em 10/11/2026).
- `Equipamentos e acessórios devolvidos` (também o nome acessível do grupo de itens desde 18/11/2026), dica `Assinale Sim ou Não para cada item apresentado no ato da devolução.`, cada item com `Sim` / `Não` (o cabeçalho `Equipamento / Acessório` / `Sim / Não` ficou só na folha do PDF).
- `Observações`.
- `Validação da devolução`: `Declaro que conferi as informações deste termo e devolvi os equipamentos e acessórios assinalados acima.`
- Assinaturas: `Assinatura do colaborador` e `Assinatura do Técnico`.
- Destaque em vinho (`#7a1f2b`, classe `tp--devolucao`); a entrega usa o mesmo esquema em azul (`#1f4e8c`). Desde 18/11/2026 os dois termos têm o mesmo visual (ver "Novo layout (18/11/2026)"): cabeçalho em faixa de fundo claro com barra à esquerda na cor do termo, títulos de seção em barra cheia na cor do termo (texto branco), bordas das tabelas em tom claro da cor e cabeçalho das tabelas com fundo claro.

Sim, Não e Neutro (sem seleção) são os botões de rádio por item (só um pode ficar marcado; item em `Neutro` / não respondido sai com as duas caixas vazias na folha).

Padrão `Neutro` (alterado de `Sim` para `Neutro`): em todo termo novo, Entrega e Devolução, os 11 itens abrem sem seleção (`Neutro`); o usuário pode marcar `Sim`, `Não` ou `Neutro` por item, ou usar o botão `Marcar todos como Sim` para marcar todos os equipamentos do termo como `Sim` quando desejado. `Limpar` volta todos os itens ao padrão neutro (`Neutro`). Quando o termo é preenchido a partir de dados salvos (por exemplo, um lembrete), os valores gravados prevalecem, inclusive `Não` ou `Neutro`.

### Preenchimento pela Home (pedido do usuário de 10/11/2026)

Cada equipamento exibido na Home (busca por `#input-serial` ou clique na lista) chama `app.termosPreencherDoEquipamento(eq)` dentro de `exibirEquipamento` (`frontend/src/paineis/pesquisa-equipamento/`). A função preenche os dois termos com os dados já carregados na página, sem rota nova nem gravação:

- Termo Entrega: `Nome do colaborador` (`eq.nome_pessoa`), `Modelo do computador` e `Número de série / Service Tag` da coluna `Equipamento entregue` (`eq.modelo`, `eq.serial`) e `02 Notebook` = `Sim`.
- Termo Devolução: `Nome do colaborador` (`eq.nome_pessoa`), `Modelo do computador` (`eq.modelo`), `Número de série` (`eq.serial`) e `2 - Notebook` = `Sim`.
- O resto (unidade, data, coluna `Equipamento anterior`, demais itens, observações) continua manual.
- Todos os campos preenchidos continuam editáveis (sem `readonly` nem `disabled`); o Notebook pode ser trocado para Não.
- Campo sem valor no equipamento só é apagado se tinha sido preenchido pela própria Home (`data-preenchido-home`); o que o usuário digitou à mão fica. Equipamento sem série não altera nada.
- Só preenche quando a série muda (`data-serie-home` no formulário): salvar a edição cadastral reexibe a mesma série e não desfaz o que o usuário alterou, inclusive um Notebook = Não. `Limpar` zera essa marca.

## PDF

O formulário da tela nunca é impresso. `Gerar PDF` monta, por `textContent`, a folha `#termos-impressao` (filho direto de `<body>`, vazio e oculto na tela) com o layout do termo:

- datas em `dd/mm/aaaa` (o valor `aaaa-mm-dd` do campo é fatiado, nunca passa por `new Date`, para não deslocar o dia por fuso);
- Sim/Não como caixas de marcação (`[X]` e `[ ]`);
- Observações completas, com quebras de linha preservadas (`white-space: pre-wrap`, sem altura fixa nem corte);
- linhas de assinatura (a do técnico leva a imagem da assinatura; ver "Assinatura do técnico" abaixo).

Em seguida a página recebe a classe `termos-imprimindo` no `<html>`, o título da página (`document.title`) muda para o nome do arquivo e o programa chama `window.print()`. O usuário escolhe `Salvar como PDF` e a pasta na janela do navegador. No `afterprint` a classe sai, a folha é esvaziada e o título original volta. O CSS de impressão (`@media print`, em `static/styles/ck-termos.css`) esconde tudo o que não for `#termos-impressao`, força fundo branco e texto preto mesmo no tema escuro (exceto a cor de destaque de cada termo) e usa `@page { margin: 0 }` com o respiro no `padding` da folha: assim o Chrome não imprime data/hora, título (nome do arquivo) nem endereço no topo e no pé da página. Não há dependência nova nem gravação: o PDF é gerado pelo próprio navegador. `Gerar PDF` é assíncrono: espera a assinatura do técnico antes de chamar `window.print()`, com um prazo único de 3 s contado do clique para a leitura da configuração mais a imagem ou a fonte (cada etapa usa só o que sobrou; o `GET` da configuração é cancelado ao vencer; a fonte espera no máximo 1,5 s, dentro do mesmo prazo); um segundo clique durante a espera é ignorado e `Limpar` cancela o PDF pendente.

### Assinatura do técnico (12/11/2026; origem Fonte em 06/12/2026)

- Origem configurada em **Prontidão da base > Configuração local > Assinatura do técnico** (`docs/cockpit-prompts/19-configuracao-local.md`), gravada em `data/state/assinatura_tecnico.json` (fora do Git). Ausente ou inválido = `Imagem`, o comportamento de antes.
- Origem `Imagem`: a folha usa o SVG descrito abaixo, sem mudança.
- Origem `Fonte`: a folha mostra o **nome digitado** (até 60 caracteres) na fonte escolhida (`Herr Von Muellerhoff`, padrão; `Mrs Saint Delafield`; `Great Vibes`; `Alex Brush`; `Homemade Apple`). A base das letras fica na linha do técnico; o tamanho diminui para caber na coluna (container query). Antes de imprimir, o termo espera `document.fonts.load` por até 1,5 s; se a fonte não carregar, usa a substituta `cursive`. Se a configuração não responder em 3 s, o PDF sai como `Imagem`.
- Fontes locais (Fontsource, WOFF2) em `static/vendor/fonts`, geradas por `scripts/build/copy_ui_assets.cjs`; licenças em `static/vendor/LICENSE-fontsource-<id>.txt` (OFL-1.1; Homemade Apple, Apache-2.0). Nenhuma chamada ao Google Fonts.
- LGPD: o nome nunca vai a log, storage do navegador, `static/**` nem testes (os testes usam nome sintético).
- Só o lado do técnico muda: no bloco `Assinatura do técnico responsável` (entrega) e `Assinatura do Técnico` (devolução) a folha mostra a imagem da assinatura sobre a linha, acima do rótulo: o corpo das letras apoia na linha e só o G de Gabriel e o traço final de Souza passam dela (CSS desce a imagem 39/122,3 da altura, fração medida no `viewBox` do SVG atual). O bloco do colaborador fica em branco.
- A imagem vem de `GET /api/assinatura-tecnico` (`routers/assinatura_tecnico.py`; contrato na rota 210 de `docs/arquitetura/CONTRATOS_API_BACKEND.md`), que lê `data/state/assinatura_tecnico.svg`. Esse arquivo é do operador, fica fora do Git e nunca é copiado para `static/**`, fixtures ou testes (os testes usam um SVG sintético).
- A requisição não leva nada do termo (sem corpo, sem query) e só ocorre ao clicar em `Gerar PDF`, com os dados já validados.
- Para trocar a assinatura, substitua o arquivo `data/state/assinatura_tecnico.svg`. Sem o arquivo, ou se ele for recusado (acima de 64 KB, sem `<svg`, com script, atributo `on…=`, `javascript:`, `<foreignObject`, `href=` ou `<!ENTITY`), o PDF sai com a linha em branco, como antes; a tela não mostra aviso. SVG exportado de editor que traga `href`/`xlink:href` precisa ser limpo antes. Recorte a `viewBox` rente ao traço (sem margem embaixo) e recalcule a fração 39/122,3 em `static/styles/ck-termos.css` (onde termina o corpo das letras ÷ altura da `viewBox`); sem isso, a assinatura sobe ou desce em relação à linha.
- A `<img>` (classe `tp__assinatura-img`, `alt` vazio, 14 mm de altura) é criada por `createElement` e posicionada sobre a margem, sem empurrar o layout. Desde 26/11/2026 a imagem vem por `apiFetch` como blob (`urlDeBlobDaApi` em `frontend/src/comum/baixar-api.ts`), porque um `<img src=/api/...>` não leva o cabeçalho `X-Simpress-Sessao`; o endereço `blob:` é revogado ao fechar a impressão. Se o pedido e a decodificação não terminarem em até 3 s, o PDF sai sem ela.
- Na impressão, a `<img>` tem fundo transparente (exceção à regra que pinta toda a folha de branco). Correção de 12/11/2026: com o fundo branco, a parte da imagem abaixo da linha cobria a linha do técnico (sobravam só as pontas) e o rótulo. A largura segue a proporção do SVG (altura fixa de 14 mm, `width: auto`, limitada à largura do bloco); teste e2e cobre uma assinatura larga (~4,9:1) nos dois termos.

### Nome sugerido do arquivo

O navegador usa o título da página como nome do arquivo em `Salvar como PDF`. O formato é `<Número de série> - <Nome completo>`, por exemplo `BRJ54925DN - Janaina do Rocio Santos Rocha`.

- Termo Devolução: campos `Número de série` e `Nome do colaborador`. Termo Entrega: o número de série da coluna `Equipamento entregue` e `Nome do colaborador`.
- Cada valor é limpo: espaços nas pontas cortados, acentos mantidos, só letras Unicode, dígitos, espaços e hífens (qualquer outro caractere sai, regex `/[^\p{L}\p{N} -]/gu`), espaços repetidos viram um, no máximo 100 caracteres por parte. O número de série vai em maiúsculas.
- Série ou nome vazio (inclusive depois da limpeza): `Gerar PDF` não abre a janela de impressão e mostra `Preencha o número de série e o nome do colaborador.`
- O título original da página volta no `afterprint`.

`Limpar` esvazia a sub-aba ativa e a folha, depois de `app.confirmarAcao` (título `Limpar o termo?`, mensagem `Todos os campos do termo serão apagados. Nada foi guardado em outro lugar.`, botões `Limpar` e `Cancelar`). Só segue com o clique em `Limpar`; `Cancelar`, Esc e fechar o diálogo não apagam nada.

## Novo layout (18/11/2026)

Visual C do canvas "Novo layout" (NL-Lembretes, NL-Lembretes-TermoDevolucao e NL-Lembretes-PDF, com as versões de celular), só na apresentação: ids, `name` e textos aprovados não mudaram; mudaram a linha de status (só leitor de tela, mensagem no toast) e o nome acessível do grupo de itens da devolução (`Equipamentos e acessórios devolvidos`). Decisões do usuário: o rótulo fica sempre acima do campo, nunca sobre ele; o PDF mantém `Interno` e `Validação do recebimento` / `Validação da devolução`; nenhum parágrafo explicativo (o ⓘ pode ficar); erro e sucesso curtos vão para o toast.

- Tela: a partir de 1200 px o formulário fica em cartões à esquerda e a prévia do PDF (`.termos__previa`) fixa à direita; abaixo de 1200 px a prévia desce para depois do formulário. Cada cartão é um `fieldset` com a `legend` (ícone, título, ⓘ e contador marcados/total nos itens) dentro dele: `Dados do colaborador`, `Identificação do equipamento` (só na entrega), itens e `Observações`.
- Itens: uma linha por item, com o nome à esquerda e `Sim` / `Não` / `Neutro` em controle segmentado à direita (verde = Sim, vermelho = Não), além do botão `Marcar todos como Sim`. Os rádios continuam nativos e não controlados, sem aparência, cobrindo o rótulo; ids e `name` iguais aos de antes.
- Prévia: título `Prévia do PDF` com contador de campos e itens preenchidos, trilho de progresso, folha em miniatura igual à do `Gerar PDF` (o mesmo `FolhaTermo`, com o texto digitado, reduzido por `zoom` à largura da coluna; sem a assinatura do técnico; fora do leitor de tela). Pedido do usuário de 19/11/2026: antes eram só barras e marcas, sem texto; o dado pessoal continua só na tela, nunca em log nem storage e os botões `Gerar PDF` (com o ⓘ), `Criar lembrete` e `Limpar`.
- Mensagens: o texto de `#termos-status-<termo>` continua no DOM (`role="status"`, só para leitor de tela) e também vai para o toast (`error` quando é erro). Na tela só sobra o botão `Ver em Lembretes`, quando há lembrete criado. Efeito aceito: o leitor de tela pode anunciar a mesma frase duas vezes. A mesma frase repetida em menos de 3,5 s (enquanto o toast anterior, de 4 s, ainda está na tela; desde 26/11/2026 o toast pausa com o mouse em cima ou o foco dentro e conta 4 s de novo ao sair, sem mudar essa regra) não gera outro toast, para não empilhar avisos iguais; depois disso avisa de novo. No celular o toast fica fixo embaixo e cobriria `Criar lembrete` e `Limpar`; por isso o formulário tem 112 px de folga no fim (seção "Termos" de `static/styles/nl-lemb-cat.css`).
- Folha impressa: mesmo DOM; só o CSS muda (cabeçalho em faixa tingida com barra lateral, `Interno` em pílula, títulos de seção em barra cheia, borda esquerda verde ou vermelha na coluna Sim / Não por `td.tp__marcas[data-resposta]`; a resposta continua escrita em `[X]` / `[ ]`). Na impressão, exceções com `!important` mantêm essas cores (`print-color-adjust: exact`).
- Fora desta entrega: a janela de impressão própria (cartão Cancelar / Imprimir), o aviso "Deslize para o lado" com rolagem da folha, a barra fixa de ações do celular, o rótulo flutuante, o estado "gerando / pronto" do `Gerar PDF`, a data no cabeçalho da folha e a caixa de ícone somente leitura dos itens da entrega (trocada pelo `Sim` / `Não` real).
- CSS: layout em `static/styles/ck-termos.css`; cor, borda e raio na seção "Termos" de `static/styles/nl-lemb-cat.css`, escopada em `[data-cockpit-tool-panel="lembretes"] .termos__form`. Entrada dos cartões em 250 ms, transições em 200 ms e trilho em 300 ms, só em `prefers-reduced-motion: no-preference`.

## Interface

- Temas claro e escuro, de 320 px a 2560 px sem rolagem horizontal da página.
- Animação de entrada dos cartões de 250 ms (dentro de 150 a 300 ms), desligada em `prefers-reduced-motion`.
- Reaproveita as classes do kit do Cockpit (`.ck-pilulas`, `.ck-campo`, `.ck-entrada`, `.ck-btn--*`); `static/styles/ck-termos.css` traz o layout e a folha impressa, e a seção "Termos" de `static/styles/nl-lemb-cat.css` traz as cores.

## Assistente

Regra 37 do `SYSTEM_PROMPT` (`domains/assistant_chat.py`): os termos ficam no menu Ferramentas, no botão `Lembretes` (sub-abas `Termo Entrega`, `Termo Devolução` e `Lembretes`); a busca de série na Home já preenche nome, modelo, série e Notebook = Sim; o resto do preenchimento e o `Gerar PDF` (nome sugerido `<série> - <nome>`) acontecem só na tela; o botão `Criar lembrete` de cada termo só cria o lembrete depois da confirmação do usuário na tela; não há ferramenta para os termos nem para os lembretes dessa ferramenta (o Assistente não lê nem cria os lembretes dela e não acessa `data/state/lembretes.json`; as notas `criar_lembrete` e `listar_lembretes` da regra 23 são outro armazenamento, `assistente_notas.json`) e nada do termo é guardado. `tests/test_assistant_termos.py` confere o texto da regra e que nenhum `domains/assistant*.py` nem `routers/assistant*.py` cita `lembretes.json`.

## Testes

- `tests/frontend/test_termos.cjs`: formato de data, nome do arquivo (`<série> - <nome>`, limpeza, maiúsculas, limite de 100, partes vazias), dados e seções do lembrete do termo (`termosDadosDoLembrete`, `termosSecoesLembrete`), a ponte `termos.js` (registro, repasse de argumentos, falha sem o React), a privacidade do código do painel (sem storage, cookie, `fetch`, `innerHTML`; única rota `/api/assinatura-tecnico`) e a seção vazia em `static/index.html`. Montagem da folha, preenchimento pela Home e abas passaram a ser conferidos no navegador (`tests/e2e/termos.spec.cjs`, `tests/e2e/react-g6.spec.cjs`).
- `tests/e2e/termos.spec.cjs`: abre pelo menu (`#btn-lembretes` e a pílula `Termo Entrega`), troca de sub-aba, preenche, marca itens, simula `window.print`, confere em mídia `print` que só a folha aparece com a Observação longa completa, que não há `<kbd>` nem botão `Imprimir`, que `Gerar PDF` existe, que `document.title` vale `BRJ54925DN - Janaina do Rocio Santos Rocha` durante a impressão (Devolução) e volta no `afterprint`, que sem série ou sem nome o PDF é bloqueado com o aviso, e que buscar uma série na Home (API simulada) preenche nome, modelo, série e Notebook = Sim nos dois termos, e que esses campos continuam editáveis. Assinatura do técnico (a fixture da porta 8765 responde `/api/assinatura-tecnico` com um SVG sintético): a folha tem a `<img>` carregada só no bloco do técnico, em entrega e devolução, e a única requisição é um `GET` sem corpo; com 404, 422 ou demora acima de 3 s o PDF sai sem imagem; o segundo clique durante a espera não imprime duas vezes. `tests/test_assinatura_tecnico.py`: 404, 200 com os três cabeçalhos, 422 (script, `on…=`, `javascript:`, `<foreignObject`, `href`, `<!ENTITY`, acima de 64 KB, não UTF-8) e 401 sem cookie.
- Assinatura em fonte (06/12/2026): `tests/test_assinatura_fonte.py` (arquivo ausente ou corrompido devolve o padrão; PUT válido grava e GET lê; entradas inválidas dão 422 sem repetir o nome; origem imagem aceita nome vazio; log sem o nome). `tests/e2e/termos.spec.cjs`: PDF com a assinatura em cada fonte só no bloco do técnico, sem pedir o SVG, com a base na linha; nome de 60 caracteres dentro da coluna; fonte que não carrega a tempo imprime com a substituta; configuração que responde 500 sai em modo imagem, e configuração que não responde imprime em até cerca de 3 s sem assinatura em texto; em cada fonte, `document.fonts.check` confirma a família carregada no instante do `window.print`; o nome de 60 caracteres, nas 5 fontes e nos dois termos, mantém a caixa e a tinta (canvas) dentro da coluna do técnico; as requisições do termo são só `GET`. `tests/frontend/test_termos.cjs` confere que os termos só leem `/api/config/local/assinatura` (`lerConfigAssinatura`) e nunca gravam.
- `tests/e2e/configuracao-local.spec.cjs`: a seção Assinatura do técnico mostra as 5 prévias, escolhe a fonte por setas e salva; 422 mostra a mensagem.
- Snapshots `*-win32.png` de `configuracao-local` no `react-g2` ficam desatualizados até o usuário regravar no Windows (`docs/desenvolvimento/regras-agentes.md`, "Capturas de referência win32").
- `tests/e2e/cockpit-layout.spec.cjs`: `#btn-lembretes` na lista de botões de ferramenta (sem atalho); `#btn-termos` saiu da lista.
- `tests/e2e/lembretes.spec.cjs`: o menu Ferramentas não tem mais o botão `Termos`; os termos abrem pela pílula de `Lembretes`.

## Regras movidas do AGENTS.md (10/11/2026)

Texto integral das seções que ficavam no `AGENTS.md` da raiz até 10/11/2026. O resumo e o índice continuam no `AGENTS.md`.

### Termos de entrega e devolução (Ferramentas, 09/11/2026)

Painel `Termos` (`data-cockpit-tool-panel="termos"`, botão `#btn-termos`; removido em 12/11/2026 e substituído pelas sub-abas do painel `Lembretes`, botão `#btn-lembretes`) criado a pedido do usuário em 09/11/2026: preenche e salva em PDF os termos de entrega e de devolução de equipamentos.

- Fica no menu Ferramentas, sem atalho de teclado (não ocupa F-tecla; `#btn-lembretes` não tem `aria-keyshortcuts` nem `<kbd>`).
- Sub-abas com os rótulos exatos `Termo Entrega` e `Termo Devolução` (`role="tablist"`; clique e setas trocam de aba).
- Preenchimento manual, com os campos e as listas de verificação dos PDFs originais. Nada é preenchido a partir de planilhas, do cadastro, do Endpoint ou de outro sistema.
- `Gerar PDF` usa o `Salvar como PDF` do navegador (`window.print()`). O nome sugerido do arquivo é `<SÉRIE> - <Nome completo>`, por exemplo `BRJ54925DN - Janaina do Rocio Santos Rocha`: série em maiúsculas, caracteres proibidos em nome de arquivo removidos e no máximo 100 caracteres por parte. Sem série ou sem nome, o botão é bloqueado e a tela mostra `Preencha o número de série e o nome do colaborador.`. O título da página volta ao normal e a folha de impressão (`#termos-impressao`) é esvaziada no `afterprint`. Não existe botão `Imprimir`.
- `Limpar` pede confirmação (`Limpar o termo?`) e só então apaga os campos da aba.
- Textos aprovados pelo usuário em 10/11/2026: `Sim/Não` (cabeçalho das listas de verificação) e `Limpar o termo?`.
- LGPD: nada é guardado. Os dados do colaborador ficam só na memória da página (sem `localStorage`, `sessionStorage`, IndexedDB, cookie, log nem arquivo no servidor, e sem rota de API que receba o termo) e somem ao recarregar. Única requisição: `GET /api/assinatura-tecnico`, que só lê a assinatura do técnico e não envia nada do termo (12/11/2026). A folha é montada por `textContent`.
- Nada é lido nem escrito em SoftExpert, SharePoint, UX, Endpoint, Excel ou outro sistema externo, e nenhum dado local em `data/` é criado ou alterado.
- Assistente: não há ferramenta para os Termos nem para os lembretes; ele só explica onde ficam (Ferramentas > Lembretes) e como gerar o PDF na tela (regra 37 do `SYSTEM_PROMPT`).

Detalhes (campos, listas, impressão e testes): `docs/cockpit-prompts/17-termos.md`.
