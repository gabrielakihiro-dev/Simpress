# Manual do usuário — Simpress

Este manual é para quem **usa** o Simpress no dia a dia. Não é preciso saber programar. Cada tarefa traz os passos, o que você deve ver na tela e como confirmar que deu certo.

O Simpress é um site que roda **somente no seu computador** (Windows). Os dados ficam em arquivos na pasta do projeto; nada é enviado para a nuvem.

## Sumário

1. [Instalar](#1-instalar)
2. [Iniciar o sistema](#2-iniciar-o-sistema)
3. [Conhecer a tela](#3-conhecer-a-tela)
4. [Atualizar a base EquipamentosDetalhes](#4-atualizar-a-base-equipamentosdetalhes)
5. [Comparar os inventários](#5-comparar-os-inventários)
6. [Gerar uma transferência](#6-gerar-uma-transferência)
7. [Importar OS (tela ou pasta `entrada_chamados`)](#7-importar-os-tela-ou-pasta-entrada_chamados)
8. [Restaurar um backup](#8-restaurar-um-backup)
9. [Os 5 erros mais comuns](#9-os-5-erros-mais-comuns)

Fora da numeração: [Pedir a coleta de peças](#6a-pedir-a-coleta-de-peças), [Ver a saúde local e limpar temporários](#ver-a-saúde-local-e-limpar-temporários).

---

## 1. Instalar

**O que você precisa**

- Windows 10 ou superior.
- Python 3.12 ou superior instalado (baixe em python.org; na instalação, marque **Add Python to PATH**).
- Internet apenas na **primeira** execução, para baixar as dependências.
- Acesso ao repositório privado do projeto no GitHub.

**Passos**

1. Abra o PowerShell, vá à pasta onde quer guardar o projeto e rode:

   ```powershell
   git clone https://github.com/gabrielakihiro-dev/Simpress.git
   cd Simpress
   ```

2. Não é preciso instalar mais nada à mão: o `iniciar_servidor.bat` prepara tudo na primeira vez (veja a seção 2).

**Como confirmar:** existe uma pasta `Simpress` com o arquivo `iniciar_servidor.bat` dentro.

**Arquivos que você precisa fornecer** (não vêm no repositório, por conterem dados reais):

| Arquivo | Onde fica | Para quê |
| --- | --- | --- |
| Inventário Simpress (`EquipamentosDetalhes`) | enviado pela tela (seção 4) | Busca, transferência, exportação |
| Inventário do Endpoint (`InvAllComputersSummary`) | enviado pela tela (seção 4) | Hostname e comparação |
| `(MODELO) - TRANSFERENCIA SIMPRESS.xlsx` | enviado pela tela, no importador de modelo (a cópia local fica em `data/planilhas_entrada/_modelos`) | Gerar transferência |
| `EquipamentosDetalhes-exportacao.xlsx` (arquivo local, fora do Git) | pasta `modelos` | Botão **Exportar Excel** (barra do topo do **Resumo**, F3) |

Sem algum desses arquivos o sistema abre normalmente; só as funções que dependem dele ficam indisponíveis.

**Dados do cliente:** o contrato, o CNPJ de faturamento e as séries próprias do Sebrae também não vêm no repositório. No primeiro acesso o Simpress abre o modal **Dados do cliente**, pede esses três dados e os guarda só neste computador, em `config/cliente.json`. Sem contrato e CNPJ de faturamento, o ticket no UX e as rotinas que usam o contrato recusam com uma mensagem.

## 2. Iniciar o sistema

1. Na pasta do projeto, dê dois cliques em **`iniciar_servidor.bat`** (ou, no PowerShell, `.\iniciar_servidor.bat`). Para abrir mais rápido no dia a dia, use `.\iniciar_servidor.bat rapido`: pula a verificação de atualização e das dependências. Depois de atualizar o projeto, abra sem `rapido`.
2. Na **primeira vez**, aguarde: o programa cria o ambiente (`.venv`) e baixa as dependências. Pode levar alguns minutos.
3. Se aparecer **"Há uma versão nova (v1.1.0). Atualizar agora? (S/N)"** (com o número da versão nova), leia logo acima o resumo do que mudou e digite `S` e Enter para atualizar, ou `N` para continuar com a versão atual. Só aparecem versões publicadas e testadas; mudanças ainda em teste não são oferecidas. A atualização é opcional e não mexe nos seus dados (`data/`). Se o sistema não puder atualizar (sem internet, alterações locais, nenhuma versão publicada, etc.), ele mostra o motivo e abre normalmente com a versão atual; se avisar que as dependências mudaram, aguarde a reinstalação. O histórico de versões fica no arquivo `CHANGELOG.md`, na pasta do projeto.
4. Quando o servidor estiver pronto, o navegador abre o Simpress sozinho (o terminal mostra a linha **`Site: http://127.0.0.1:8000`**). Se a porta 8000 estiver ocupada, o iniciador usa outra (entre 8001 e 8099). Abra o Simpress sempre pelo `iniciar_servidor.bat`: digitar o endereço à mão em outro navegador mostra **"Sessão local ausente ou expirada"**, porque só o navegador aberto pelo iniciador recebe a sessão local (ela muda a cada início do servidor).
5. **Deixe a janela preta (terminal) aberta** enquanto usa o sistema. Para encerrar, volte a ela e pressione `Ctrl+C`.

**Sessão local (26/11/2026):**

- Ao abrir pelo `.bat`, a barra de endereço mostra por um instante `/#sessao=…` e logo volta a `http://127.0.0.1:<porta>/`. É normal: a página guarda esse valor e o apaga da barra.
- Se você limpar os "dados do site" (ou cookies e armazenamento) do Simpress no navegador, a tela passa a mostrar "Sessão local ausente ou expirada", mesmo com o navegador aberto. Abra de novo pelo `iniciar_servidor.bat`.
- Downloads como o relatório do Assistente, a cópia do Dashboard do Sebrae e os nomes do Entra (**Baixar XLSX compacto**) baixam sem sair da página; se falharem, aparece um aviso na tela, em vez de uma página de erro.
- Para quem desenvolve: com `SIMPRESS_ENABLE_DOCS=1`, o "Try it out" do `/docs` responde 401, porque ele não manda o cabeçalho da sessão.

**Como confirmar:** a página do Simpress carrega no navegador. Se o Simpress já estava aberto, o iniciador apenas abre a instância existente, sem iniciar uma segunda cópia.

**Primeiro acesso:** a base começa vazia, com o cartão **Base não encontrada** e o botão **Importar base**. Isso é esperado; siga a seção 4.

## 3. Conhecer a tela

Barra superior e menu Ferramentas:

- **Home** — pesquisa de equipamentos.
- **Transporte** — formulário de retirada e entrega (geração da planilha de transferência).
- **Nova transferência** — limpa o formulário para começar outra.
- **Resumo** (F3): a **Comparação** fica dentro dele; na barra do topo ficam o seletor **Comparação** e os botões **Nova comparação**, **Exportar Excel** e **Histórico e ações completas**.
- **Automação** (F4), **Chamados** (F5) e **OS** (F6): ficam sempre na barra superior, em qualquer largura de tela.
- **Ferramentas** (nove pontos): **Histórico de apelidos** (F7), **Relatório mensal** (F8), **Cobertura** (F10), **Lembretes**, **Catálogo de unidades**. **Atualizar planilhas** não está mais no menu: abra pelo botão **Nova comparação** do **Resumo** (F3), pelo botão **Importar** da Home ou pelo alerta **Atualizar base**. **Exportar Excel** fica na barra do topo do **Resumo** (F3). No Catálogo, **Nova unidade** abre o formulário no próprio painel; para corrigir um CNPJ, clique no lápis ao lado dele, altere o campo e salve (atualizado em 31/10/2026). O **Histórico de apelidos** (F7) é o histórico completo de alterações; veja o passo a passo logo abaixo. A janela antiga **Histórico de alterações** não existe mais.

Para pesquisar: na **Home**, digite série, apelido/hostname, modelo, cidade ou nome do usuário e pressione `Enter` (ou clique em **Buscar Equipamento**). De qualquer aba (F2–F6) ou painel (F7, F8, F10), a pesquisa leva direto à **Home (F1)**. A lista rápida mostra até 15 resultados; **Mostrar mais** abre a pesquisa completa, com filtros de categoria (**Notebooks**, **MacBooks**, **Monitores**, **Fones**) e cidade.

O mesmo campo acha **chamados** e **OS**: digite o número do chamado (por exemplo `UTIC-2026-15`), o número da OS (4 dígitos ou mais) ou também nome, série, hostname, apelido, título ou descrição. Quando o resultado não veio pelo número, a linha traz um rótulo pequeno, como **encontrado em: solicitante** ou **encontrado em: equipamento**, dizendo onde o termo apareceu. A lista ganha os grupos **Chamados** e **OS** abaixo dos equipamentos. Escolher um chamado abre a aba de chamados (F5) no cartão dele; escolher uma OS abre a aba de OS (F6) na sub-aba certa (Abertas ou Finalizadas), com o número da OS na busca e a linha destacada (se a OS não aparecer ali, um aviso curto explica).

**Controle remoto:** na Home, com um equipamento selecionado, clique em **Controle remoto** (ao lado de *Consultar no Endpoint*). O Simpress abre o controle remoto no Endpoint com o motivo `acesso` e deixa a conexão aberta para você continuar. Se o computador estiver offline, aparece uma caixa de mensagem avisando. Você também pode pedir ao Assistente ("abra o controle remoto da série X"); ele mostra um cartão e só conecta depois que você confirmar. Exige o Chrome de automação aberto (porta 9333) com o login do Endpoint feito.

**Dossiê do equipamento (Ver dossiê), 27/11/2026:** na Home, com um equipamento selecionado, clique em **Ver dossiê** (no painel **Ações**, em **Outros**). A janela só mostra informações, não altera nada. Ela tem duas partes:

- **OS e chamados:** as OS deste equipamento nas importações mais recentes, com status, fila, dias abertos e o chamado UTIC vinculado (ou **Ver OS**, para abrir a OS na aba **OS**).
- **Linha do tempo:** tudo o que aconteceu com o equipamento em uma lista só, do mais novo para o mais antigo: apelido e usuário alterados, transferências registradas, mudanças nas OS, chamados do Sebrae (vinculados, finalizados ou que saíram do Dashboard) e reservas e movimentações da Cobertura.

Para ler a linha do tempo, use os botões de filtro (**Tudo** ou um tipo, como **Transferências** ou **OS**; o número ao lado mostra quantos eventos tem). A lista mostra no máximo 200 eventos; se houver mais, a tela avisa `Mostrando os 200 eventos mais recentes de <N>.`. Se alguma parte não puder ser lida, a tela avisa `Fonte indisponível` com o nome dela, e as outras partes continuam aparecendo. Para guardar ou levar no papel, clique em **Imprimir**: sai só o filtro que estiver marcado, em fundo branco, sem botões. Na impressão, usuário e apelido não aparecem (só o título, como `Apelido alterado`); senhas, nomes de pessoas e observações nunca aparecem em nenhuma das duas partes.

**Histórico de apelidos (F7):** mostra tudo o que mudou nos equipamentos (apelido, usuário logado, endereço de instalação e avisos do Endpoint), do mais novo para o mais antigo. Atualizado em 11/11/2026.

1. Abra **Ferramentas › Histórico de apelidos** (ou tecle `F7`). A lista é recarregada sozinha toda vez que a tela abre.
2. No topo, veja **Alterações neste mês** e **Equipamentos afetados**. O botão **Exportar CSV** baixa, para abrir no Excel, só os registros que estão na lista no momento (os filtros valem).
3. Escolha o tipo nas abas **Todos**, **Apelido**, **Usuário**, **Endereço** ou **Avisos do Endpoint**. Cada aba mostra quantos registros tem, já considerando a busca, o **Somente com ação disponível** e o período. Com o teclado, use as setas `←` e `→` para trocar de aba (e `Home` ou `End` para ir à primeira ou à última). Cada tipo tem sua cor (Apelido azul, Usuário roxo, Endereço verde-água, Aviso laranja), sempre com o nome escrito.
4. Para estreitar, digite em **Buscar no histórico** (série, apelido, usuário ou origem), escolha **Todas** ou **Últimos 7 dias** e, se quiser, marque **Somente com ação disponível**. **Limpar filtros** apaga tudo isso e volta para a aba **Todos**.
5. A lista vem agrupada por dia (**Hoje**, **Ontem**, depois o dia da semana e a data). Registros sem data válida ficam no fim, em **Data indisponível**. Cada linha mostra o tipo, a série, a hora, o valor antigo riscado seguido do novo, a **Origem**, o **Autor** e, quando houver, o selo **Ação disponível**.
6. Clique em uma linha para ver o detalhe à direita: **O que mudou** (**Antes** e **Depois**), **Cadastro atual** (com **Copiar apelido atual**), **Detalhes do registro** e **Histórico deste equipamento**, com o registro escolhido destacado. Selecionar uma linha não altera nada.
7. No topo do detalhe ficam as ações: **Abrir na Home**, **Restaurar anterior**, **Restaurar e excluir** ou **Excluir aviso**. Só aparecem as que valem para aquele registro; quando nenhuma vale, o detalhe explica que não há ação. As que alteram dados podem pedir confirmação antes de executar.

**Como confirmar que deu certo:** depois de **Restaurar anterior**, o registro e o equipamento mostram o valor anterior. Séries que começam com `VMWARE` ou `GOOGLECLOUD` (máquinas virtuais do próprio Sebrae) não aparecem nesta tela.

**Relatório mensal (F8):** abra em **Ferramentas › Relatório mensal** (ou tecle `F8`). A aba **Tendências** mostra como estão os últimos 30 ou 90 dias, conforme o seletor **Período**, sem depender do mês escolhido na barra. Ela traz o tempo médio, em dias, para fechar as OS (só as que têm data de criação e de conclusão) e quantos computadores ficaram sem acesso há 7 dias ou mais em cada atualização do inventário. Essa aba só lê os dados: não grava nada e não muda a planilha do relatório.

**E-mail pelo Outlook com anexos (Home, 04/12/2026):** selecione o equipamento e clique em **Enviar e-mail**. No diálogo **E-mail pelo Outlook**, use a área **Anexos** para escolher arquivos PDF, Excel (xlsx ou xls), Word (docx ou doc), PNG ou JPG: até 10 arquivos e 20 MB no total. Arquivos com macro ou com extensão que não bate com o conteúdo não são aceitos; a mensagem mostra o nome do arquivo. Se algum anexo falhar, o e-mail nem abre nem envia. Depois, use **Abrir no Outlook** ou **Enviar pelo Outlook**; no envio com anexos, a confirmação pergunta **Enviar agora, sem abrir no Outlook?**. Os anexos não ficam salvos: ao fechar o diálogo, somem. O Assistente não anexa arquivos nem envia e-mails.

## 4. Atualizar a base EquipamentosDetalhes

A base oficial de equipamentos é o `EquipamentosDetalhes` mais recente que você receber. Ela fica salva em `data/planilhas_entrada/EquipamentosDetalhes_atual.xlsx`. Cada atualização **substitui** a base anterior (não soma linhas de versões antigas), e o sistema guarda um backup automático do que estava ativo.

**Por que o ZIP:** a exportação do UX Simpress costuma vir como um arquivo `.zip` com uma única planilha `.xlsx` dentro. Você pode enviar o ZIP direto; o sistema lê a planilha interna e a grava como `EquipamentosDetalhes_atual.xlsx`. Não é preciso extrair à mão.

**Passos pela tela (recomendado)**

1. Tenha em mãos os dois arquivos: o `.xlsx` do **Endpoint** (`InvAllComputersSummary`) e o `.xlsx` ou `.zip` da **Simpress** (`EquipamentosDetalhes`, exportação completa de 50 colunas).
2. Abra o **Resumo** (F3) e clique em **Nova comparação** (ou use **Importar** na Home) para abrir **Atualizar planilhas**.
3. Em **1. Endpoint**, clique em **Escolher arquivo** e selecione o `.xlsx` do Endpoint.
4. Em **2. Simpress**, clique em **Escolher arquivo** e selecione o ZIP (ou `.xlsx`) da Simpress.
5. Clique em **Pré-visualizar impacto**. Confira as contagens de séries novas, removidas e duplicadas. A prévia vale por 10 minutos; se passar disso ou os arquivos mudarem, refaça.
6. Se estiver certo, clique em **Confirmar substituição**.

Sempre envie **os dois** arquivos, mesmo na primeira vez. Cada arquivo pode ter até 60 MB.

**Como confirmar que deu certo**

- A tela de resultado da comparação abre (veja a seção 5).
- O contador de equipamentos no cabeçalho reflete o novo total.
- Na janela do histórico (**Resumo** › **Histórico e ações completas**) aparece uma nova atualização com a data de agora.
- Pesquise na **Home** uma série que só existe no arquivo novo e confirme que ela aparece.

**Se a base não bater com o esperado:** o total vem sempre do `EquipamentosDetalhes` enviado — o `InvAll` (Endpoint) não acrescenta equipamentos à base. Séries vazias ou duplicadas aparecem sinalizadas no resultado.

**Alternativa por pasta:** com o servidor ligado, é possível colocar o par de arquivos em `data/state/entrada_automatica/pendentes/<nome-do-lote>/` (subpastas `endpoint` e `simpress`, um `.xlsx` em cada). Em cerca de 20 segundos o sistema processa o lote e o move para `processadas` (ou para `falhas`, com o motivo em `_resultado.json`). Use um nome de lote novo a cada vez. Para a maioria dos casos, a tela é mais simples.

## 5. Comparar os inventários

A comparação acontece **automaticamente** a cada atualização (seção 4). Para rever uma comparação antiga, abra o **Resumo** (F3), clique, na barra do topo, em **Histórico e ações completas**.

O resultado traz, entre outras seções:

- **Linhas mantidas para conferência**;
- **Sem acesso há 7 dias ou mais** (notebooks do Endpoint sem verificação com êxito);
- **Passou de 60 dias sem acesso** (notebooks que chegaram a 60 dias sem acesso, inclusive os que o Endpoint já moveu para Ausentes; a rotina de inventários da Automação procura esses no *Staged Computers* do Endpoint e anota o resultado na linha);
- **Equipamentos sem correspondência por fonte**, separados em **Endpoint** e **Simpress**;
- **Localidade divergente**;
- **Duplicidades e correspondências ambíguas**;
- **Séries sem local definido**.

Equipamento com apelido `Backup <Cidade>` (por exemplo `Backup Curitiba 03`) usa essa cidade como local previsto e some dessas listas quando tem usuário ou aparece no Endpoint; equipamento em que o Endpoint mostra o usuário Administrador também some, exceto das listas de duplicados e ambíguos.

**Como ler**

- "No Endpoint" e "na Simpress" indicam em qual fonte a informação foi encontrada ou falta.
- Cada linha tem um campo de **anotação** (até 2.000 caracteres). Ele salva sozinho e é incluído nas exportações. Use-o para registrar o que já foi verificado.
- Notebooks próprios do Sebrae e hostnames de Curitiba já são tratados pelo sistema e não aparecem como erro; você não precisa fazer nada.

**Exportar o resultado:** na janela do histórico (**Resumo** › **Histórico e ações completas**), escolha a data no seletor *Selecionar a data do histórico para exportar* e clique no botão de exportação. A confirmação exata é **Planilha Exportada com Sucesso!**.

**Comparar duas atualizações:** a tela **Evolução das atualizações** foi removida em 31/10/2026. A comparação de cada atualização fica na **Comparação**, dentro do **Resumo** (F3); o aviso **Divergências novas** (Home e sino) traz o botão **Ver evolução**, que abre a **Comparação**.

**Exportar Excel** (barra do topo do **Resumo**, F3; só aparece quando há alteração para exportar) baixa o modelo com `Apelido` e `IdCliente` atualizados. Em seguida pergunta **Enviar ao UX Simpress?**: com **Enviar ao UX**, a mesma planilha é enviada ao UX Simpress (autorizado em 03/11/2026); com **Cancelar** ou Esc, só fica o download. Por exemplo: o arquivo que acabou de baixar é o mesmo escolhido em **Enviar planilha**, sem procurar outro em Downloads. A rotina confirma o contrato configurado em `config/cliente.json` (**<contrato> - <nome do contrato>**), abre **Editar apelido e id**, envia e clica **Salvar edições** uma vez. Login/senha/MFA ficam com você no Chrome de automação. Acompanhe em **Automação (F4)**; pode cancelar ali.

**Planilha Exportada com Sucesso!** confirma o download. A atualização no UX tem mensagem e resultado separados: se houver erro de contrato/editor/arquivo, ela para antes de salvar; se o clique em salvar já ocorreu e o aviso não for claro, confira manualmente no UX antes de tentar novamente. Se a resposta do início se perder, consulte Automação (F4) antes de tentar de novo. A rotina não repete o clique. Os controles e o aviso real do UX ainda precisam de validação supervisionada; os testes usam uma bancada local. Pedir uma exportação no **Assistente** continua fornecendo apenas o arquivo para baixar e não inicia essa escrita externa.

## 6. Gerar uma transferência

1. Na **Home**, pesquise o equipamento e selecione-o. Confira os dados do cartão (modelo, série, localidade).
2. Abra manualmente a aba **Transporte** no menu lateral. A aba tem quatro etapas (Equipamento, Retirada, Entrega e Agenda); a primeira incompleta abre sozinha e as outras ficam recolhidas, com um resumo e o selo ok, falta ou automático. Como nome e e-mail do contato de retirada vêm da configuração local, a etapa Retirada já costuma estar completa e a primeira incompleta a abrir é a Entrega.
3. Revise **origem** (retirada) e **destino** (entrega): CNPJ, endereço e contatos. O **Catálogo de unidades** ajuda a preencher.
4. Preencha todos os campos obrigatórios: série; CNPJ e endereço de retirada e entrega; nome e e-mail do contato de retirada; nome e e-mail do destinatário; horário e almoço da entrega (e a duração da pausa, se o escritório fechar para o almoço). Celular e observações da retirada e da entrega são opcionais (desde 09/12/2026); o celular, se preenchido, precisa ter DDD e número. Botões como **+ Substituição** inserem observações prontas.
5. Clique em **Transporte** (antigo **Gerar Planilha**), o botão principal da coluna **Pré-visualização**. O arquivo é baixado pelo navegador. Se faltar um campo obrigatório numa etapa recolhida, a etapa abre sozinha e o campo recebe o foco.
6. Abra a planilha baixada e confira os dados antes de encaminhá-la.

**Como confirmar:** o navegador baixa um `.xlsx` e aparece a confirmação **Planilha Exportada com Sucesso!**. As planilhas já geradas ficam listadas em **Transferências geradas** (botão na própria aba **Transporte**).

A planilha sai do botão **Alterar Endereço** (Ctrl+Enter; até 23/11/2026 ele se chamava **Transporte**). Depois de cada planilha gerada, abre-se o modal **Alterar Endereço no UX** (Atualização Cadastral no portal UX), com o Registro "Solicito alteração do endereço do equipamento da Unidade de (cidade de retirada) para (cidade de entrega).", editável. Confira o endereço e os campos; **Simular preenchimento** preenche o portal sem finalizar, e **Revisar e finalizar** pede confirmação antes de enviar. O ticket só é enviado com a sua confirmação. Se o UX estiver deslogado, a automação clica em **Acesso Time Simpress** e escolhe a conta Simpress configurada (`SIMPRESS_DASHBOARD_EMAIL`) (nunca digita senha nem MFA). O endereço da unidade de entrega é escolhido sozinho quando sobra um só: o mesmo endereço repetido (como a Cidade A), o complemento igual ao do cadastro (como "Sala 9") ou o bairro abreviado (como "JD" e "JARDIM") contam como um. Se ainda houver mais de um, o modal lista e você escolhe.

Se **Alterar Endereço** não gerar a planilha, confira se o modelo `(MODELO) - TRANSFERENCIA SIMPRESS.xlsx` foi importado pela tela e se a base foi atualizada (seção 4).

**Só pedir o transporte do equipamento:** o primeiro botão, **Transporte**, acende assim que a série e os endereços de retirada e entrega estão na tela. No clique, ele pede os mesmos campos da planilha que o **Alterar Endereço** (contatos, e-mails, celulares, observações, expediente e almoço); se faltar algum, avisa e põe o foco no campo. Com tudo preenchido, abre **Gerar ticket no UX** com o Incidente **Transporte** e o Motivo **Transferência Fisica de Equipamentos**, e o Registro vem com o **Texto para Transporte** (endereços de retirada e entrega), editável. Desde 09/12/2026 a planilha de transferência vai anexada ao ticket (o nome aparece em **Anexo**), mas não é baixada nem entra em **Transferências geradas**. Sem CNPJ, CEP nem Nº do chamado interno; **Revisar e finalizar** continua pedindo a sua confirmação.

**Textos prontos para chamados:** na **Home**, depois de pesquisar o equipamento, o botão de textos para chamados manuais mostra modelos editáveis. Use **Copiar** para levar o texto ao chamado.

## 6A. Pedir a coleta de peças

Use para gerar a planilha de solicitação de coleta de peças (APOIO_013) e abrir o e-mail no Outlook.

1. Na primeira vez, copie o seu modelo da planilha para `data/planilhas_entrada/_modelos/coleta_pecas.xlsx`. Sem esse arquivo, a tela avisa e não gera nada.
2. Abra a aba **Transporte** e escolha **Coleta de peças** no topo. (O botão **Transporte** da Home e a tecla **T** sempre abrem a Transferência, mesmo se a Coleta estava aberta.)
3. Confira o cartão **Dados padrão** (resumo de Solicitante, Local da coleta e Contatos). Para mudar só nesta coleta, clique em **Editar**: os campos de Solicitante e Local aparecem ali mesmo. Para salvar como padrão, clique em **Salvar como padrão** (barra de baixo); eles voltam iguais na próxima vez, junto com o **Estado das peças** (Novas ou Usadas) que estiver marcado. O link **Dados padrão da coleta** abre a tela dos padrões.
4. No cartão **Dados da coleta**, escolha **NOVAS** ou **USADAS** e preencha **Data** (ou clique em **Agora**), **Nota fiscal**, **Quantidade** e **Peso**. A observação é opcional (até 250 caracteres). O contador mostra o que falta.
5. Clique em **Gerar planilha**, na barra de baixo. A planilha é baixada no computador e abre um e-mail novo no Outlook, com a planilha anexada.
6. Revise o e-mail no Outlook e envie por lá. O sistema não envia nada sozinho.

No celular, a caixa **Ao gerar, abrir o e-mail no Outlook do computador com a planilha anexada** vem desmarcada: a planilha é baixada no celular, e o e-mail só abre no computador se você marcar a caixa.

**Se o Outlook não abrir:** a planilha continua baixada e a tela mostra o motivo.

**Conta do e-mail (06/12/2026):** o e-mail da coleta sai sempre pela conta Simpress; não há campo para escolher a conta. Se a conta Simpress não tiver e-mail configurado, a tela mostra `Configure o e-mail da conta Simpress na Configuração local.` (com a caixa **Ao gerar, abrir o e-mail no Outlook…** marcada; no celular ela vem desmarcada). Nesse caso, ao clicar em **Gerar planilha**, a planilha é baixada e a tela avisa que o e-mail não abriu.

**Para e Cc (05/12/2026):** com a caixa **Ao gerar, abrir o e-mail no Outlook…** marcada, aparecem os campos **Para** e **Cc**, já preenchidos com o modelo de e-mail "Coleta de peças". Digite endereços completos, separados por `;` (até 20 por campo); o formato `Nome <endereço>` salvo pela Home também vale, mas um nome solto, sem `@`, não. O e-mail abre com o que estiver digitado, mesmo sem salvar; o servidor confere o formato e, se algum endereço estiver errado, a planilha é baixada e a tela avisa que o e-mail não abriu. **Salvar modelo** grava Para, Cc e a **Mensagem** no modelo "Coleta de peças" (o mesmo da Home F1, que continua usando nomes do Outlook); o assunto não muda. A Coleta só abre o e-mail, nunca envia.

**Mensagem (06/12/2026):** o campo **Mensagem** traz o corpo do e-mail. Ele vem do modelo "Coleta de peças" e, se o modelo estiver sem texto, com o padrão `Olá, / Solicito a coleta de peças no Sebrae conforme o Anexo. / Att.`. A assinatura é a do próprio Outlook. Ao gerar, o e-mail usa o texto do campo se você mexeu nele e ele não está vazio (mesmo sem salvar); senão usa o corpo do modelo ou o padrão, sempre com o `{nf}` trocado pela NF. **Salvar modelo** grava a Mensagem só se você a alterou. A Mensagem tem até 4000 caracteres, aceita só quebras de linha; tabulação e outros caracteres de controle são recusados (422) com a mensagem "O campo Mensagem ...".

**Abrir o e-mail de novo:** depois de gerar, o botão aparece embaixo da tela. Ele abre o e-mail de novo com a mesma planilha, sem gerar outra nem registrar outra coleta. Vale enquanto a página estiver aberta. Se uma nova geração falhar, o botão some, porque a planilha anterior deixa de valer.

**Modelo do e-mail:** se o modelo de e-mail "Coleta de peças" não puder ser criado ou atualizado, o e-mail abre mesmo assim, com o assunto padrão `Solicitação de Coleta - NF <número>`.

**Dados padrão:** se os dados padrão não puderem ser lidos, a tela mostra o botão **Tentar ler os dados padrão de novo** e a mensagem do servidor; sem mensagem, mostra `Não foi possível ler os dados padrão.`. Ao salvar sem conseguir, a tela mostra a mensagem do servidor; sem ela, `Não foi possível salvar os dados padrão.`

**Modelo da planilha:** se o modelo `data/planilhas_entrada/_modelos/coleta_pecas.xlsx` estiver ausente, a tela pede para copiá-lo; se ele estiver em outro formato, pede para conferir o arquivo. Se estiver aberto em outro programa e não puder ser lido, a tela mostra `O modelo da coleta de peças (data/planilhas_entrada/_modelos/coleta_pecas.xlsx) não pôde ser lido. Feche-o se estiver aberto em outro programa e tente de novo.` O botão **Voltar ao modelo da planilha** fica desligado enquanto o modelo estiver ausente, inválido ou ilegível.

**Gerar planilha** fica desligado até os dados padrão carregarem. Se a leitura falhar, use **Tentar ler os dados padrão de novo**.

**Assistente (F9):** pode explicar a coleta de peças e abrir a tela para você. Não gera a planilha, não anexa arquivo, não envia e não lê os dados padrão.

## 7. Importar OS (tela ou pasta `entrada_chamados`)

Esta rotina relaciona o Excel **Acompanhamento de Pedidos** (Simpress) com o Excel **Gestão de Solicitações** (Oracle) pelo número de série. Há dois caminhos: o **formulário na tela** (mais simples para uso manual) e a **pasta local** (usada na rotina automatizada de OS). Os dois chegam ao mesmo histórico.

### Opção A — pela tela

1. Abra **OS** (aba superior, atalho `F6`), clique em **Importar e gerenciar** e, no bloco **Importação e versões** que se abre na própria tela, use os dois campos de arquivo.
2. Em **Simpress · Acompanhamento de Pedidos**, clique em **Escolher arquivo** e selecione o `.xlsx` (ou ZIP com uma única planilha `.xlsx`).
3. Em **Oracle · Gestão de Solicitações**, clique em **Escolher arquivo** e selecione o `.xlsx`.
4. Clique em **Importar planilhas** (até 60 MB por arquivo).

**Como confirmar:** aparecem a mensagem "Planilhas importadas. As OS foram relacionadas pela série." e o aviso "Acompanhamento de chamados atualizado."; o bloco se fecha, a tabela de OS passa a mostrar a nova versão e o seletor de versões, as fontes importadas e os botões **Exportar Excel** e **Excluir importações antigas** ficam no mesmo bloco. Se faltar um dos arquivos, a tela pede "Selecione as duas planilhas para importar."

**Abertas, Pendente para Finalizar e Finalizadas:** a tabela de OS tem três sub-abas logo acima dela. **Abertas** (a que abre primeiro) mostra as OS que não estão finalizadas nem pendentes de finalização. **Pendente para Finalizar** mostra as OS entregues (com o selo **Entregue**) que ainda aparecem abertas no Oracle: elas precisam ser finalizadas no Oracle à mão, mesmo depois da entrega. Desde 15/12/2026, isso inclui a OS antiga do Oracle de uma série divergente (número diferente do da Simpress) quando o pedido dessa série já foi entregue e a OS foi criada até o dia da entrega (uma OS aberta no Oracle depois da entrega fica em **Abertas**). O sistema não finaliza nada no Oracle. Quando a solicitação some da exportação do Oracle ou fecha lá, a OS passa para **Finalizadas**, que mostra as OS cujo chamado já foi finalizado (no Oracle ou marcado aqui). O número no selo de cada aba é a quantidade de OS que passam nos filtros daquela aba. Use as setas do teclado, **Home** e **End** para trocar de aba. Os números do topo (**OS abertas**, **Séries** e os demais) e a triagem contam só as OS de **Abertas** e não mudam quando você troca de aba; **Exportar Excel** leva só as séries da sub-aba que está na tela. Em **Finalizadas**, **Desfazer** tira a marca de finalizada: a OS volta para **Abertas** se não tiver o selo **Entregue**; se tiver o selo (já fechada ou fora do Oracle), continua em **Finalizadas**. Isso só muda a tela e não reabre o chamado no SoftExpert.

### Opção B — pela pasta local

1. Exporte as duas planilhas (UX Simpress, contrato configurado em `config/cliente.json`, e Oracle) e guarde-as em um lugar conhecido. Se uma exportação for bloqueada pelo site, não tente contornar: peça ao responsável.
2. Abra a pasta `data/state/entrada_chamados`.
3. **Copie** a pasta `modelo_lote` para dentro de `pendentes` e renomeie a cópia com um nome **único**, por exemplo `2026-10-10_os-simpress`.
4. Coloque **um** arquivo `.xlsx` em cada subpasta:
   - `simpress` → Acompanhamento de Pedidos;
   - `oracle` → Gestão de Solicitações.

   Resultado esperado:

   ```text
   data/state/entrada_chamados/pendentes/2026-10-10_os-simpress/
   ├── simpress/Acompanhamento_de_pedidos.xlsx
   └── oracle/Gestao_de_Solicitacoes.xlsx
   ```

5. Com o Simpress ligado, aguarde cerca de 20 segundos. O sistema confere os arquivos duas vezes, importa e move o lote inteiro para `processadas`.
6. Se o Simpress estiver desligado, rode uma vez na pasta do projeto:

   ```powershell
   .\.venv\Scripts\python.exe scripts\process_ticket_inbox.py
   ```

**Como confirmar**

- O lote sumiu de `pendentes` e apareceu em `data/state/entrada_chamados/processadas/<nome-do-lote>/`.
- O arquivo `_resultado.json` desse lote contém `"status": "concluido"`.
- Em **OS**, o bloco **Importação e versões** passa a listar uma nova versão. Séries com OS diferentes entre as duas fontes ficam marcadas para conferência.

**Se der errado:** o lote vai para `falhas`, com o motivo em `_resultado.json`. Nada é apagado. Corrija a causa e crie um lote com **outro nome**; um lote já registrado não é importado de novo.

Cada subpasta precisa ter exatamente um `.xlsx` (até 60 MB). Os arquivos de origem não são alterados.

## 8. Restaurar um backup

Antes de cada atualização (seção 4) o sistema guarda uma cópia dos dois inventários que estavam ativos, em `data/planilhas_entrada/_backups/`. Os backups são guardados por **60 dias**.

**Passos**

1. Abra o **Resumo** (F3) e clique em **Histórico e ações completas**.
2. Localize a atualização que você quer desfazer. Só aparece o botão **Restaurar versão anterior** quando existe backup completo e válido dos dois inventários.
3. Clique em **Restaurar versão anterior**. Abre a janela **Restaurar inventários?** com nomes, datas e contagens dos arquivos que serão trocados.
4. Leia e, se estiver certo, clique em **Restaurar**. (Em caso de dúvida, cancele; nada muda.)

**Como confirmar**

- O histórico ganha um novo registro da restauração.
- O total de equipamentos volta ao valor anterior.
- O botão da restauração passa a mostrar **Desfazer restauração**, que reverte o procedimento.

**Cuidados**

- A restauração também guarda o conjunto que estava ativo, por isso é possível desfazê-la.
- Não apague a pasta `.transactions`: ela guarda recuperações pendentes.
- Backups ficam só neste computador. Faça uma cópia externa de `data/` se precisar de proteção contra perda da máquina ou depois dos 60 dias.
- Se não houver botão de restaurar, o backup está ausente ou inválido. Não copie arquivos à mão por cima da base sem pedir ajuda.

## 8A. Pacote local (guardar ou levar as configurações para outra máquina)

**Para que serve:** junta num arquivo `.zip` as configurações, os históricos e as planilhas atuais do Simpress, para você guardar uma cópia ou levar tudo para outro computador. Não é o mesmo que o **Backups (F3)** nem que as cópias de cada importação (pasta `_backups`).

**O que o pacote guarda, em resumo:** links e contas das automações (sem senha), dados do cliente, apelidos, nomes de pessoas (apelidos, usuários manuais, usuários do Entra e nomes manuais), as planilhas atuais (cadastro, InvAll e modelo de transferência), o histórico de comparações (o que o **Resumo** usa), o histórico de transferências, lembretes, o relatório de chamados e OS, observações de OS e do Sebrae, e a cobertura.

**O que o pacote NÃO guarda:** chaves de IA e senhas; chamados do Sebrae em andamento; finalizações, envios ao Dashboard e ao SharePoint; chamados UX abertos; marcas de OS finalizada; e-mails já enviados pelo Outlook; cópias antigas de cada importação; caixas de entrada. Motivo: se o pacote voltasse a uma versão antiga desses registros, poderia repetir um envio ou uma finalização real. Conversas do Assistente também ficam de fora.

> **Aviso:** o pacote tem dados pessoais (nomes, e-mails, logins). Não envie por e-mail nem coloque em pasta sincronizada (OneDrive, Dropbox, Google Drive).

**Onde fica:** no painel **Prontidão da base**, cartão **Configuração local**, botão **Configurar**. A seção **Pacote local** fica no fim desse modal.

**Onde os arquivos ficam:** por padrão, na pasta `data/pacotes_locais/` dentro do Simpress. Você pode escolher outra pasta no campo **Pasta do pacote**, desde que ela seja **deste computador**. Não vale OneDrive, pasta de rede, pen drive, HD externo USB nem cartão de memória (decisão do usuário em 27/11/2026). Deixe o campo vazio para voltar ao padrão.

**Como exportar:**

1. Abra **Configuração local** e vá até **Pacote local**.
2. Clique em **Exportar pacote**. Aparece a mensagem `Pacote exportado: <nome do arquivo>` e o arquivo entra na lista.

**Como restaurar:**

1. Na lista, clique em **Restaurar…** no pacote que você quer usar.
2. Leia a **Prévia da restauração**: ela mostra o que será substituído, criado, mantido ou apagado. Se houver **Atenção: este pacote muda links e contas das automações**, confira a lista logo abaixo: cada link mostra só o endereço do site antes e depois (por exemplo, `antigo.exemplo.com → novo.exemplo.com`), e contas, dados do cliente, representantes e instruções do Assistente aparecem só como "alterado", sem o valor.
3. Clique em **Confirmar restauração**. Antes de gravar, o Simpress cria sozinho um pacote de desfazer do estado atual.
4. Quando aparecer `Restauração concluída. Pacote de desfazer: <nome>`, clique em **Recarregar página**.

Se aparecer **Restauração recusada** com "uma automação está em execução" ou "uma importação está em andamento", espere terminar e tente de novo. Nada foi gravado.

**Como desfazer:** cada restauração cria um pacote com o nome **desfazer-...**, que aparece na lista com o tipo **Desfazer**. Para voltar atrás, escolha esse pacote, faça a prévia e confirme a restauração, como no passo acima.

O Simpress nunca apaga esses pacotes sozinho. Para liberar espaço, apague os antigos pelo Explorer, na pasta de pacotes.

**Como levar para outra máquina:**

1. Na máquina antiga, exporte o pacote.
2. Copie o arquivo `pacote-local-....zip` à mão (pen drive, cabo ou outro meio) para a pasta de pacotes da máquina nova (`data/pacotes_locais/`, ou a pasta que você escolheu).
3. Na máquina nova, abra **Configuração local > Pacote local**. O arquivo aparece na lista (se não aparecer, clique em **Salvar pasta** ou recarregue a página).
4. Confira a prévia e confirme a restauração.

O Simpress não envia o pacote para lugar nenhum: a cópia é feita por você.

**Cuidados:**

- O Pacote local inteiro (lista, exportar, prévia e restaurar) só funciona neste computador. Pelo celular ou pela rede aparece "Disponível só neste computador.".
- Se ao exportar aparecer "Pacote recusado: conteúdo inválido em <arquivo>" (por exemplo, `cliente.json` com um CNPJ inválido), algum arquivo atual está com problema. Corrija esse dado na tela de origem e exporte de novo.
- Restaurar funciona mesmo com um arquivo atual inválido: o pacote de desfazer guarda esse arquivo exatamente como está. Na prévia desse desfazer aparece "Voltam exatamente como estavam, mesmo com conteúdo inválido: <arquivos>".
- O Assistente (F9) explica o Pacote local, mas não exporta, não lista e não restaura. Essas ações são só suas, por clique.
- Depois de restaurar, o que ficou de fora (envios, finalizações, marcas de OS) continua como está hoje. Confira o Sebrae e as OS antes de agir.
- Se a restauração falhar com "Falha ao restaurar. Os arquivos anteriores foram recuperados.", o Simpress voltou ao estado de antes. Se aparecer "confira a pasta .transactions antes de usar o app", não use o app e peça ajuda.

## Ver a saúde local e limpar temporários

Serve para ver quanto espaço o Simpress usa neste computador e apagar arquivos temporários que sobraram de atualizações. Não mexe nas suas planilhas nem no histórico.

**Passos**

1. Na tela principal, abra o painel **Prontidão da base** (o indicador de prontidão da barra superior).
2. No item **Saúde local**, clique em **Abrir**.
3. Leia o disco, as áreas e a situação dos arquivos de estado. Nada disso altera arquivos.
4. Para limpar: clique em **Ver prévia**. A lista mostra o que seria removido ou movido para a quarentena. Nada foi alterado ainda.
5. Se a lista estiver certa, clique em **Limpar temporários** e depois em **Limpar agora** na janela **Limpar temporários?**. Em dúvida, clique em **Cancelar**.

**Como confirmar**

- A tela mostra **Limpeza concluída.** com as quantidades reais, ou **Nenhum temporário para limpar.**.

**O que é seguro**

- A limpeza só mexe em cópias temporárias. Cópias iguais a um arquivo já gravado são removidas depois de 24 horas. Cópias diferentes e antigas (mais de 7 dias) vão para uma pasta de quarentena, e não são apagadas de imediato.
- Nunca toca nas planilhas, nos modelos, no histórico, nas anotações, nos logs nem nos backups. Não recupera transações pendentes.
- Se aparecer **Limpeza recusada**, há uma automação, importação ou migração em andamento. Espere terminar e tente de novo. Se a mensagem falar de transações pendentes, reinicie o servidor local.
- **Baixar pacote de diagnóstico** gera um arquivo JSON para enviar ao suporte. Ele não tem nomes, e-mails, CPF, dados das planilhas, caminhos de pasta nem senhas. Fica só no seu computador até você enviá-lo.

## 9. Os 5 erros mais comuns

### 1. O `iniciar_servidor.bat` diz que não encontrou Python 3.12 ou superior

- **Causa:** Python ausente ou antigo, ou sem **Add Python to PATH**.
- **Solução:** instale Python 3.12+ marcando **Add Python to PATH** e rode o `.bat` de novo.
- **Verificação:** a janela mostra `Site: http://127.0.0.1:...`.

### 2. A página não abre, ou abre outra porta

- **Causa:** a janela do terminal foi fechada, ou a porta 8000 já estava ocupada.
- **Solução:** rode o `.bat` novamente e use o endereço exato que aparece no terminal. Mantenha o terminal aberto.
- **Verificação:** o site responde no endereço do terminal.

### 3. Aparece "Base não encontrada", a busca não acha nada ou mostra dados antigos

- **Causa:** a base ainda não foi enviada, ou um arquivo foi trocado à mão na pasta.
- **Solução:** faça a seção 4 pela tela **Atualizar planilhas** (**Resumo** › botão **Nova comparação**). Se você substituiu arquivos manualmente em `data/planilhas_entrada`, **reinicie o servidor** (Ctrl+C e rode o `.bat`).
- **Verificação:** o contador do cabeçalho mostra o total esperado e a série buscada aparece.

### 4. A planilha é recusada ao atualizar ("arquivo inválido", cabeçalhos ausentes, aba ambígua)

- **Causa:** arquivo corrompido, acima de 60 MB, com cabeçalhos fora do padrão, com mais de uma aba compatível, ou ZIP com mais de uma planilha, com senha ou vazio.
- **Solução:** use a exportação completa original (Simpress com 50 colunas; Endpoint com nome do computador e número de série). Deixe só a aba correta no arquivo e o ZIP com exatamente um `.xlsx`.
- **Verificação:** **Pré-visualizar impacto** mostra as contagens em vez de erro.

### 5. "Arquivo em uso" / "ocupado", ou "Falha interna do servidor"

- **Causa (em uso):** a planilha está aberta no Excel ou sendo sincronizada pelo OneDrive.
- **Solução:** feche o arquivo no Excel, aguarde a sincronização e tente de novo. Nada foi alterado.
- **Causa (falha interna):** erro inesperado do sistema.
- **Solução:** abra `data/logs/simpress.log` e envie as últimas linhas a quem mantém o sistema. O log não guarda o conteúdo das planilhas.
- **Verificação:** a ação é concluída na segunda tentativa.

Outros problemas e detalhes técnicos: veja a tabela **Solução de problemas** no [README](../../README.md) e o [Primeiro acesso](PRIMEIRO_ACESSO.md).

---

## Regras para lembrar

- Os dados em `data/` e `modelos/` são **locais e confidenciais**. Não os envie por e-mail nem os coloque no Git.
- Sempre confirme as contagens na **pré-visualização** antes de **Confirmar substituição**.
- Para rotinas que dependem de outro site (UX Simpress, Oracle, Endpoint Central), faça login você mesmo; se algum bloqueio impedir a exportação, avise o responsável em vez de insistir.
