# Plano: Solicitação de Coleta de Peças (APOIO_013) + anexos no Outlook

> **Correção do usuário (04/12/2026):** a conta padrão `@simpress.com.br` (domínio na configuração, aviso quando faltar) vale só para a Coleta de peças F2 (PR 2); a Home F1 fica como está e aceita também conta `@pr.sebrae.com.br`.

Desenho: https://claude.ai/artifact/WY2S1AXYTDGqg5vVwjGLpB
(8 quadros: coleta, dados padrão, e-mail com anexos e celular, cada um no tema claro e no escuro).
**Aprovado pelo usuário em 04/12/2026** (decisões 1 a 7 da seção 9, com os acréscimos abaixo).

> **Status (04/12/2026):** PR 1 (anexos na Home F1) implementado. PR 2 (Coleta de peças) implementado, aguardando revisão.
>
> **Status do PR 2 (05/12/2026, conferido no código):** fora deste PR, sem tela: `Coletas geradas` (a tela de histórico; o arquivo `data/state/coleta_pecas_historico.json` já é gravado a cada geração, mas não há tela para vê-lo), o seletor `Modelo de e-mail` e `Editar modelos de e-mail`. O modelo de e-mail "Coleta de peças" é criado de novo se for excluído e o localStorage for limpo (sinalizador `simpress_coleta_modelo_email_criado`). O assunto `Solicitação de Coleta - NF {nf}` aparece com `{nf}` literal se o modelo for aberto na Home F1, porque só a Coleta troca o `{nf}` pelo número da NF.
>
> **Layout (07/12/2026):** o desenho "Opção B" foi aprovado pelo usuário e substitui as etapas numeradas da tela; ver seção 2A.
>
> **Ajustes do PR 2 (05/12/2026):** Transporte (botão e tecla T) abre a Transferência; "Gerar planilha" fica desativado até os dados padrão carregarem (`Tentar ler os dados padrão de novo` libera); geração que falha invalida a planilha anterior; falha no modelo de e-mail abre o e-mail com o assunto padrão; "Voltar ao modelo da planilha" fica desativado sem modelo válido; Ctrl+Enter e campos da Coleta não tocam no rascunho da Transferência. Detalhes: `docs/cockpit-prompts/04-transporte-tres-colunas.md` e `docs/guias/manual_usuario.md` §6A.

## Registro da aprovação (04/12/2026)

- Decisões 1, 2, 3, 4: sim.
- Decisão 5: **o usuário autorizou em 04/12/2026** a mudança de regra do e-mail pelo Outlook, nas duas partes:
  (1) gravar arquivos temporários de anexo, apagados logo depois; (2) a Coleta de peças (F2) abrir o e-mail no Outlook
  (só abrir; enviar continua só por clique com `confirmado: true`). Registrar essa autorização, com a data, no
  `AGENTS.md` raiz e no `domains/AGENTS.md`.
- Decisão 6: textos aprovados como estão na seção 9.
- Decisão 7: Assistente só explica e abre a tela nesta versão. **Plano futuro:** o Assistente também anexar arquivos
  no e-mail (registrar em `docs/planos/` como item futuro; não implementar agora).
- Acréscimo do usuário: **a conta de envio padrão é sempre a conta do Outlook com endereço `@simpress.com.br`**
  (na Coleta de peças; a Home F1 fica como está). O domínio fica na configuração, não fixo na tela; se o Outlook não tiver
  conta desse domínio, o campo Conta avisa e pede para escolher. Nenhum endereço pessoal entra em código, teste ou doc.

## Resumo em português simples

Na aba Transporte (F2) entra um segundo processo, "Coleta de peças", ao lado da "Transferência de equipamento".
Os dados fixos já vêm preenchidos; você completa Data (botão Agora), Estado, NF, Quantidade, Peso e Observação
e clica em "Gerar planilha". Acontecem duas coisas:

1. a planilha APOIO_013 é baixada no seu computador (mesmo cabeçalho, logo, proteção e botões NOVAS/USADAS; só os valores mudam);
2. o Outlook abre um e-mail novo com a planilha já anexada, para você escrever e enviar por lá.

Os dados padrão ficam guardados neste computador e voltam iguais na próxima coleta.
O e-mail pelo Outlook da Home (F1) também passa a aceitar anexos: PDF, Excel, Word, PNG e JPG.

## 1. Onde fica

- Dentro da aba Transporte (F2), com um seletor no topo: "Transferência de equipamento" | "Coleta de peças".
- Motivo: é o mesmo tipo de trabalho (gerar planilha de transporte) e todas as teclas F livres já estão ocupadas.
- Alternativa: uma aba própria; exigiria um atalho novo.

## 2. Campos

| Grupo | Campo | Origem |
|---|---|---|
| Solicitante | Nome, Matrícula, Depto, Centro de custo | padrão, editável |
| Solicitante | Telefone | padrão, editável |
| Solicitante | Data | você preenche; botão "Agora" põe a data de hoje (sem horário) |
| Local | Cliente (SEBRAE), CNPJ, Horário, Endereço, Nº, UF, CEP, Bairro, Complemento, Cidade | padrão, editável |
| Local | Contato 1 + Depto + Tel; Contato 2 + Depto | padrão, editável |
| Local | Tel do Contato 2 | padrão vazio, editável |
| Dados | Estado das peças (NOVAS ou USADAS) | você escolhe; abre no estado salvo em "Salvar como padrão" (padrão NOVAS) |
| Dados | Nota fiscal, Quantidade, Peso, Observação | você preenche |

Obrigatórios para gerar: Data, Nota fiscal, Quantidade, Peso. Observação é opcional (até 250 caracteres, com contador).
Os campos de Solicitante e Local mostram uma etiqueta: "padrão" ou "editado" (mudou só nesta coleta). A etiqueta "você preenche" saiu de uso em 07/12/2026 (seção 2A).
Na tela também ficam a prévia da planilha e o contador "Faltam N campos" / "Pronto para gerar" (seção 2A).

## 2A. Layout Opção B (desenho aprovado pelo usuário; implementado em 07/12/2026)

Substitui o layout de 04/12/2026 com etapas numeradas ("1 Solicitante", "2 Local da coleta", "3 Dados da coleta"), títulos numerados e etiquetas "você preenche", que saem de uso.

- Cabeçalho: título (`Coleta de peças`; na vista de padrões, `Dados padrão da coleta`) e o selo `Tudo salvo` / `Alterações não salvas`. Na vista da coleta, o selo compara os valores atuais com os dados padrão salvos, ou seja, com o que "Salvar como padrão" gravaria (inclui o Estado das peças). Na vista de padrões, compara o rascunho.
- Coluna esquerda, três cartões:
  1. `Dados padrão`: resumo de `Solicitante` (nome · depto), `Local da coleta` (cidade/UF · horário) e `Contatos` (`<N> contatos`, singular `1 contato`). O botão `Editar` expande ali mesmo os campos de Solicitante e Local desta coleta (mudam só esta coleta, não o padrão). O link `Dados padrão da coleta` abre a vista `Dados padrão da coleta`.
  2. `Dados da coleta`: Estado das peças (NOVAS/USADAS), Nota fiscal, Quantidade, Peso, Observação (com contador), Data com o botão `Agora`, e o contador `Faltam N campos` / `Pronto para gerar`.
  3. `E-mail no Outlook`: só aparece com a caixa "Ao gerar, abrir o e-mail no Outlook" marcada. Traz Para, Cc, a dica de separação, a Mensagem e `Salvar modelo`.
- Coluna direita: a prévia fixa da planilha.
- Barra fixa embaixo: a caixa "Ao gerar, abrir o e-mail no Outlook com a planilha anexada", `Salvar como padrão` e `Gerar planilha`; as mensagens e `Abrir o e-mail de novo` ficam acima dela.
- Celular: uma coluna só; a prévia vira um `<details>` fechado por padrão, "Ver pré-visualização da planilha"; a barra fica fixa no rodapé.
- O comportamento não muda: o e-mail só abre no Outlook e nunca é enviado; a Mensagem segue a regra de 06/12/2026.
- Textos: os rótulos dos cartões vêm do desenho Opção B aprovado pelo usuário; o link `Dados padrão da coleta` e o singular `1 contato` foram aprovados pelo usuário em 07/12/2026. Registro em `docs/desenvolvimento/regras-agentes.md` (textos aprovados da Coleta).

## 3. Botão "Agora"

Igual ao do F5 (Chamados), mas põe só a data, pelo relógio deste computador, no formato dd/mm/aaaa.
Exemplo: clicou às 23h50 do dia 04/12, sai 04/12/2026 (não 05/12, que seria o erro de usar o horário de Londres).
O teste disso fica no Playwright, porque depende do relógio do navegador.

## 4. Dados padrão ("salvo em lembretes")

Entendi "salvo em lembretes" como: o que você salvar como padrão fica guardado e volta igual na próxima coleta.
Não é o painel de Lembretes da Home. Se você quis dizer esse painel, me avise.

- Tela "Dados padrão" (botão no topo da coleta) com os campos fixos, editáveis, e os botões "Salvar padrões" e
  "Voltar ao modelo da planilha".
- Na coleta, "Salvar como padrão" grava o que está na tela; "Voltar aos dados padrão" desfaz as edições da hora.
- Gravação só neste computador, em `data/state/coleta_pecas_padroes.json` (fora do Git).
- A tela não traz nenhum dado fixo no código. Quem entrega os padrões é o servidor local: primeiro o arquivo salvo;
  se ainda não existir, os valores lidos do seu modelo da planilha; se o modelo também não existir, os campos vêm vazios
  com o aviso para copiar o modelo (seção 5).
- O arquivo entra no pacote de backup (lista de arquivos do backup em `domains/pacote_local.py`), como os outros dados locais.
- Nome, matrícula e telefone são dados pessoais: nunca vão para log, histórico ou para o Assistente.

## 5. Como a planilha é gerada (o motor)

- O modelo fica só no seu computador, fora do Git: você copia o arquivo para
  `data/planilhas_entrada/_modelos/coleta_pecas.xlsx`. Mesmo lugar que a transferência já usa.
  Motivo: o arquivo MODELO tem nomes, telefone e um caso real.
- O motor abre o xlsx como pacote e troca só os textos de valor. Não usa a biblioteca comum (openpyxl), porque ela apagaria
  as caixas de texto do solicitante e os botões NOVAS/USADAS.
- Em toda geração, todos os campos variáveis são reescritos (campo vazio sai vazio), para não sobrar nada do caso real.
  Cuidados que a revisão apontou e entram no motor e nos testes:
  - textos que sobram em lugares escondidos: tabela de textos compartilhados (inclusive textos usados também por rótulos),
    autor e demais propriedades do arquivo (inclusive os metadados do SharePoint, que podem ter campos de pessoa),
    e caixas de texto quebradas em vários pedaços;
  - os testes colocam valores-sentinela no modelo sintético e procuram por eles em todas as partes do arquivo gerado;
  - NOVAS/USADAS fica gravado em dois lugares (propriedade do botão e desenho do botão; conferido no modelo: não há
    célula ligada); o teste confere os dois, com exatamente um marcado;
  - caracteres especiais (`&`, `<`, `>`, caracteres de controle) são escapados com a função que o projeto já tem;
  - texto que começa com `=`, `+`, `-` ou `@` recebe o apóstrofo inicial (regra do projeto), com teste para NF,
    Observação e telefones (`+55...`).
- Antes de gerar, o motor confere se o modelo é o esperado: acha a aba APOIO_013 pelo nome (não pela quantidade de abas)
  e confere 6 caixas de texto, 2 botões e rótulos no lugar. Um modelo que já tenha só a APOIO_013 também serve.
  Modelo ausente: erro 503 (recurso indisponível) com o aviso para copiar o arquivo. Modelo diferente do esperado: erro 409.
  Nos dois casos, sem gerar arquivo e sem repetir conteúdo do modelo na mensagem nem no log.
- Só a aba APOIO_013 (pedido seu, 04/12/2026): o modelo tem também as abas "Planilha1" e "Controle de Revisão";
  a planilha gerada sai só com a APOIO_013. Conferi que ela não depende das outras: nenhuma parte do arquivo cita
  as outras abas (sem fórmula, lista de validação ou link entre abas); área de impressão e botões NOVAS/USADAS são da
  própria APOIO_013. Se o modelo já vier sem as outras abas, essa etapa não faz nada. A remoção é completa, para o Excel abrir sem pedir reparo:
  - tira as duas abas da lista de abas e das ligações internas do arquivo, junto com os arquivos delas
    (inclusive a configuração de impressão da "Controle de Revisão");
  - atualiza a lista de partes do pacote e as propriedades do arquivo (que hoje listam as três abas);
  - refaz a tabela de textos compartilhados só com os textos da APOIO_013, para nada das abas removidas
    (como nomes na "Controle de Revisão") ficar escondido no arquivo;
  - o teste reabre o arquivo e confere: uma aba só, chamada APOIO_013, sem nenhum texto das outras em nenhuma parte.
  O seu arquivo modelo continua intacto com as três abas; só o arquivo gerado sai com uma.
- O caminho do modelo usa a mesma função da transferência (`model_path`), e o `coleta_pecas.xlsx` entra no backup junto
  com o `transferencia.xlsx`.
- Nome do arquivo: só NF e data, sem acento nem nome de pessoa. Ex.: `Solicitacao_Coleta_NF123456_04-12-2026.xlsx`.
  Como a NF é texto livre (o modelo fala em "Notas Fiscais"), o nome guarda só letras, números e hífen.
- Sucesso: a mensagem é exatamente `Planilha Exportada com Sucesso!`.

## 6. Gerar = baixar + abrir o e-mail no Outlook

- "Gerar planilha" baixa o arquivo e, em seguida, abre no Outlook um e-mail novo com o modelo de e-mail "Coleta de peças"
  e a planilha anexada. Só abre (você revisa e envia no Outlook); nunca envia sozinho.
- De onde vem o anexo: o servidor não sabe onde o navegador salvou o download. Por isso a tela guarda a planilha gerada
  na memória da aba e a manda ao Outlook pelo mesmo caminho dos anexos da seção 7 (um caminho só de código).
  "Abrir o e-mail de novo / anexar mais arquivos" reaproveita essa cópia enquanto a tela estiver aberta.
  O servidor não guarda a planilha em pasta fixa (ela tem nome e telefone).
- Uma caixa abaixo do botão: "Ao gerar, abrir o e-mail no Outlook com a planilha anexada". Marcada por padrão no computador;
  desmarcada por padrão no celular, para o e-mail com dados pessoais não abrir sozinho na tela do PC sem ninguém.
- Depois de gerar, a tela mostra o nome do arquivo baixado (não a pasta, que o navegador decide).
- Se o Outlook não abrir, a planilha continua baixada e a tela diz o motivo; nada se perde.
- Modelo de e-mail "Coleta de peças": o sistema cria na primeira vez, se não existir; se você excluir, o e-mail abre só
  com o assunto padrão (`Solicitação de Coleta - NF <número>`); o corpo é o do campo Mensagem (06/12/2026), que vem do texto padrão se o modelo não tiver corpo.
  Como `outlook_email_modelos.json` está fora do backup hoje, isso não muda. O botão "Salvar modelo" (05/12/2026) recria o
  modelo excluído, sempre com a conta fixa `CONTA_COLETA` ("simpress"), esse assunto e o corpo padrão; ele grava Para, Cc e a Mensagem
  (06/12/2026; sem `corpo` no envio, mantém o gravado).
- Mensagem (06/12/2026): o campo "Mensagem" vem do corpo salvo no modelo "Coleta de peças" ou, se vazio, do texto padrão.
  Ao gerar, o e-mail usa o texto do campo, mesmo sem salvar (`{nf}` trocado pela NF). Continua só abrindo o e-mail; log sem corpo.

## 7. Anexos no e-mail pelo Outlook (Home F1 e Coleta)

- O mesmo diálogo de e-mail da Home ganha a área "Anexos": "+ Adicionar arquivo", lista com tipo, tamanho e botão de remover.
- Tipos aceitos: PDF, Excel (xlsx, xls), Word (docx, doc), PNG e JPG. O servidor confere a extensão e o conteúdo do arquivo.
  Outro tipo: `Arquivo não aceito: <nome>. Use PDF, Excel, Word, PNG ou JPG.`
- Limite: até 10 arquivos e 20 MB no total.
- Como funciona: o arquivo vai do navegador para o servidor local, fica numa pasta temporária, o Outlook o anexa e a pasta é apagada.
  Cuidados (da revisão):
  - uma pasta aleatória por pedido, fora de `static/` e fora do backup; apagada pelo Python num bloco que roda mesmo se o
    Outlook travar ou der tempo esgotado; sobras são limpas quando o servidor inicia (`core/limpeza_temporarios`);
  - o limite de 20 MB é cobrado enquanto o arquivo chega, antes de ir para o disco;
  - o caminho no disco nunca vem do navegador; do nome original fica só o nome final, sem `..`, `:` ou barras, sem nomes
    reservados do Windows (CON, NUL...), sem ponto ou espaço no fim e com tamanho limitado (o Outlook mostra esse nome);
  - nomes repetidos ganham sufixo (`image.jpg`, `image (2).jpg`): o iPhone chama toda foto de `image.jpg`;
  - no PowerShell, os anexos entram antes de abrir ou enviar; se um falhar, para com erro próprio, sem abrir nem enviar
    e-mail sem anexo;
  - Office novo (xlsx/docx) e antigo (xls/doc) não se distinguem pelo conteúdo; o servidor confere que é um pacote do tipo
    certo e recusa arquivo com macro;
  - o tempo limite do Outlook sobe quando há anexos grandes.
- Formato do pedido: o envio de e-mail passa a aceitar arquivos (FormData, que o `apiFetch` já sabe mandar); contrato
  documentado e tipos regenerados.
- "Abrir no Outlook" continua o botão principal. "Enviar pelo Outlook" pede confirmação ("Enviar agora, sem abrir no Outlook?")
  e segue as regras de hoje: só por clique, com `confirmado: true`, recusado com `SIMPRESS_OUTLOOK_SEM_ENVIO=1`.
- O log registra só a quantidade e o tamanho dos anexos; nunca nome, conteúdo, corpo ou destinatários.
- O Assistente (F9) não anexa nem envia.
- Mudança de regra que precisa do seu ok (com data), em duas partes:
  1. hoje o e-mail pelo Outlook só grava `data/state/outlook_email_modelos.json`; com anexos, passa a gravar arquivos
     temporários, apagados logo depois;
  2. hoje a regra diz "Outlook (Home F1)"; a Coleta (F2) passa a abrir o e-mail também (só abrir, nunca enviar).
  A regra no `AGENTS.md` e no `domains/AGENTS.md` muda junto, registrando a sua autorização.

## 8. Celular e tema escuro

- Celular (acesso opt-in que já existe), layout Opção B (07/12/2026, seção 2A): uma coluna só; a prévia fica num
  `<details>` "Ver pré-visualização da planilha" (fechado por padrão); botões NOVAS/USADAS grandes, teclado numérico na NF e
  "Gerar planilha" fixo no rodapé. Anexos: "Tirar foto" ou "Escolher arquivo".
- Atenção: o Outlook roda no computador. Pelo celular, "Gerar planilha" baixa no celular; só se você marcar a caixa
  "Ao gerar, abrir o e-mail no Outlook do computador com a planilha anexada" (desmarcada por padrão) o e-mail abre no
  Outlook do computador.
- Tema escuro: as cores seguem os tokens que o projeto já usa. A prévia da planilha fica sempre branca, como papel.

## 9. Decisões (aprovadas em 04/12/2026; ver "Registro da aprovação")

1. Lugar: submodo dentro do F2. Recomendo sim.
2. Histórico "Coletas geradas" (data, NF, quantidade, estado; sem nome nem telefone), gravado em
   `data/state/coleta_pecas_historico.json`, no backup e no painel de saúde local junto com o arquivo de padrões. Recomendo sim.
3. Observação com limite de 250 caracteres (a linha da planilha tem altura fixa). Recomendo sim.
4. Gerar já abre o e-mail no Outlook, com a caixa marcada por padrão. Recomendo sim.
5. Autorizar a mudança de regra do e-mail pelo Outlook (arquivos temporários de anexo). Necessário para os anexos.
6. Textos novos da tela (viram textos aprovados, exatos, depois do seu ok):
   - `Dados padrão salvos neste computador.`
   - `Falta preencher: <campos>.`
   - `Faltam <N> campos` / `Pronto para gerar`
   - `Alterações não salvas` / `Tudo salvo` / `não salvo`
   - `E-mail aberto no Outlook com a planilha anexada. Escreva e envie por lá.`
   - `Arquivo não aceito: <nome>. Use PDF, Excel, Word, PNG ou JPG.`
   - `Enviar agora, sem abrir no Outlook?`
   - `Planilha baixada: <nome do arquivo>`
   - `Ao gerar, abrir o e-mail no Outlook com a planilha anexada` (computador) e
     `Ao gerar, abrir o e-mail no Outlook do computador com a planilha anexada` (celular)
   - `Planilha baixada no celular.` / `Planilha baixada no celular. E-mail aberto no Outlook do computador, com a planilha anexada.`
   - Assunto padrão do e-mail: `Solicitação de Coleta - NF <número>`
   - `O arquivo gerado sai só com a aba APOIO_013.` (aviso na prévia)
   - `Salvar modelo` (botão), `Modelo do e-mail salvo.` e a dica `Separe os endereços com ;` (campos Para e Cc, 05/12/2026)
   - `Mensagem` (rótulo do textarea do corpo do e-mail) e o texto padrão, sem assinatura (a do Outlook): `Olá,` / `Solicito a coleta de peças no Sebrae conforme o Anexo.` / `Att.` (texto do usuário, 06/12/2026)
   - `Não foi possível ler o modelo do e-mail; o botão Salvar modelo fica desligado.` (leitura do modelo falhou)
   - `Planilha Exportada com Sucesso!` (já aprovado)
7. Assistente (F9): nesta primeira versão só explica e abre a tela de coleta; não gera planilha, não anexa e não envia.

## 10. Testes e verificação

- Testes automáticos com modelo sintético (sem dados reais):
  - gera, reabre e confere as 6 caixas, NOVAS/USADAS nos dois lugares com exatamente um marcado, e os valores;
  - uma aba só (APOIO_013), sem texto das abas removidas; modelo com uma aba só também gera;
  - valores-sentinela não sobram em nenhuma parte do arquivo; caracteres especiais saem escapados;
  - modelo alterado dá 409 e ausente dá 503, sem vazar conteúdo; apóstrofo em texto que começa com `=`, `+`, `-` ou `@`;
  - padrões salvam, voltam e entram no backup;
  - anexos: tipo recusado, conteúdo que não bate com a extensão, mais de 10 arquivos, mais de 20 MB, pasta temporária apagada,
    log sem nomes, nome com `..`/CON/repetido, arquivo com macro, falha de anexo sem abrir nem enviar e-mail;
    `SIMPRESS_OUTLOOK_SEM_ENVIO=1` continua recusando o envio.
- Playwright: preencher, Agora (data local), NOVAS/USADAS, gerar, mensagem aprovada; anexar e remover no diálogo da Home;
  celular e tema escuro.
- `npm run verify` e `npm run test:ui:e2e`.
- Conferência manual com o seu modelo real: abrir o arquivo gerado no Excel e comparar com o original;
  abrir um e-mail com anexo no Outlook (só abrir, sem enviar).

## 11. Documentação que muda junto

- Docs da aba Transporte (nova seção Coleta de peças) e da Home (anexos no e-mail), `docs/arquitetura/CONTRATOS_API_BACKEND.md`,
  `docs/guias/manual_usuario.md`, textos aprovados em `docs/desenvolvimento/regras-agentes.md`, `AGENTS.md`,
  `domains/AGENTS.md` (regra do Outlook) e `frontend/AGENTS.md` se precisar.

## 12. Como será feito (depois do ok)

Maestro com subagentes: executor/implementador (motor, rotas e anexos do Outlook), front-react (telas), testador e
testador-e2e (testes), documentador (docs), revisor e advisor antes do PR, `/ponytail-review`, PR contra `main` com
Auto-fix ligado, merge quando verde. Sugiro dois PRs, um de cada vez: primeiro os anexos no Outlook (Home),
depois a Coleta de peças, que usa os anexos.
Nenhum envio real acontece durante o trabalho; tudo é local.

## 13. Itens futuros

- O Assistente (F9) também anexar arquivos no e-mail. Até lá, o Assistente continua sem anexar e sem enviar (decisão 7).
