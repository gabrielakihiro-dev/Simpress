# Revisão e progresso de correções — Simpress

> Documento histórico de 03/10/2026; caminhos citados podem não existir mais (a interface está em `frontend/src/` desde 17/11/2026).

Atualizado em 2026-10-03. Este documento registra a linha de base e o andamento das correções autorizadas.

## Escopo e entendimento inicial

- **Objetivo:** aplicação web local para pesquisar equipamentos, preparar transferências Simpress em Excel, atualizar e comparar inventários, manter apelidos e unidades, consultar históricos e exportar dados.
- **Tecnologias:** Python 3.12.14, FastAPI e openpyxl; interface em HTML, CSS e JavaScript; Tailwind, ícones e fontes locais; npm apenas para reconstruir os recursos da interface.
- **Áreas revisadas na auditoria anterior:** instruções e documentação, configuração, servidor e rotas, módulos de domínio, interface, planilhas e transações, testes e dependências.
- **Regras locais:** `docs/operacao/regras-cadastro-historico.md` (regra do Cursor em `.cursor/rules/cadastro-historico-comparacao.mdc`) estabelece cinco números de série de equipamentos do SEBRAE que devem ser excluídos das comparações e regras de classificação de hostnames de Curitiba. Os testes devem preservar essas regras.

## Estado inicial do repositório

Antes desta etapa, `git status --short --untracked-files=all` mostrou:

- Modificado: `planilhas_entrada/(MODELO) - TRANSFERENCIA SIMPRESS.xlsx`.
- Não rastreados: `planilhas_entrada/.InvAllComputersSummary_atual.xlsx.5u17gu6j.tmp` e `planilhas_entrada/.InvAllComputersSummary_atual.xlsx.r2nuxxg7.tmp`.

Essas alterações e arquivos já existiam antes da criação deste registro e devem ser preservados. Também existem planilhas operacionais, históricos, cópias de segurança e dados locais ignorados pelo Git. Eles não devem ser usados como destinos de testes nem regravados durante correções.

## Linha de base das verificações

O executor `tests/run_tests.py` foi inspecionado antes da execução. Ele bloqueia a leitura de valores de planilhas e a recuperação de transações durante a descoberta/importação dos testes e direciona os testes de gravação para diretórios temporários. Os testes de fluxo criam planilhas fictícias e as pastas temporárias de teste foram removidas ao final. O teste de prontidão verifica a estrutura dos arquivos locais durante o ciclo de vida da aplicação; não testa nem altera valores operacionais.

| Verificação | Resultado |
| --- | --- |
| `.venv/Scripts/python.exe -B tests/run_tests.py` | **Passou:** 34 testes em 4,653 s. |
| Reexecução após o Prompt 1 | **Passou:** 36 testes em 4,787 s, incluindo dois novos testes de entrada de transação. |
| `.venv/Scripts/python.exe -B -m pip check` | **Passou:** nenhuma dependência quebrada. |
| `node --check static/app.js` | **Passou.** |
| `node --check scripts/build/copy_ui_assets.cjs` | **Passou.** |
| `node --check config/tailwind.config.cjs` | **Passou.** |
| Python do ambiente | Python 3.12.14. |
| Estado Git depois dos testes | Permaneceu igual ao estado inicial listado acima. |
| Diretórios temporários do executor e `.transactions` | Nenhum resíduo de teste ou transação pendente encontrado. |

Não foi executado `npm run build:ui`, pois ele reconstrói arquivos estáticos versionados e não é necessário para a linha de base. Não foram executados testes com navegador real, leitores de tela, carga extrema ou exploração de segurança.

## Achados da revisão — falhas existentes

“Confirmado” significa que a auditoria anterior reproduziu o comportamento com fixtures ou sondas isoladas, ou que o comportamento é diretamente demonstrado pelo código. “Suspeita/limite” identifica impacto ou condição de exploração que ainda precisa de validação específica. A suíte inicial passou, mas não contém testes de regressão dedicados para a maior parte destes achados.

| # | Gravidade | Achado e evidência | Estado inicial e teste associado |
| ---: | --- | --- | --- |
| 1 | Alta | A busca da transferência pode enviar o texto digitado, em vez da série completa do equipamento escolhido; uma busca parcial pode selecionar a primeira correspondência. A interface também pode manter seleção antiga após alteração, falha ou limpeza. Evidência: `static/app.js` e rota de consulta em `main.py`. | **Corrigido no Prompt 6.** A busca exata não retorna mais correspondências parciais; a geração exige que o texto corresponda ao serial completo do equipamento carregado; alteração, erro e limpeza invalidam buscas e limpam os dados de origem derivados da seleção. Testes cobrem consulta parcial, serial completo, texto alterado, respostas fora de ordem e cancelamento ao limpar. |
| 2 | Alta | A gravação de equipamento pode alterar vários `EquipamentosDetalhes*.xlsx`, e a seleção do arquivo ativo depende da data de modificação. Evidência: leitura e salvamento em `main.py`. | **Corrigido no Prompt 4.** A consulta registra em cache o arquivo e a aba que forneceram o equipamento. A edição bloqueia as fontes candidatas, revalida a fonte ativa e grava somente nela; mudança concorrente da fonte resulta em 409 antes da gravação. Fixture confirma que uma edição e recarga mantêm os outros equipamentos da fonte ativa e não alteram a cópia mais antiga. |
| 3 | Alta | A gravação de apelido podia não reconhecer o cabeçalho `Hostname` e escrever em uma coluna alternativa. Evidência: rota de edição em `main.py`. | **Corrigido no Prompt 5.** A gravação reconhece as colunas suportadas de série e alias por seus cabeçalhos, sem presumir posições fixas; ausência de coluna reconhecida retorna 409 antes de salvar. Testes cobrem `Hostname` em posições diferentes, preservação de `Tipo` e rejeição de cabeçalho sem alias. |
| 4 | Alta | Se a entrada de `AtomicFileTransaction` falha depois de adquirir o bloqueio global, recursos anteriores do `ExitStack` podem não ser liberados. Evidência: `core/integrity.py`, `AtomicFileTransaction.__enter__`. | **Corrigido no Prompt 1.** A entrada agora fecha recursos adquiridos, remove diretório parcial criado e preserva a exceção original; falhas secundárias de limpeza são anexadas como nota. Testes cobrem entrada normal, falha no bloqueio posterior, erro do callback de limpeza e nova aquisição por outra thread. |
| 5 | Alta | A atualização/restauração podia capturar o cache antes do bloqueio e restaurar uma cópia obsoleta após uma falha. Evidência: `domains/inventory_update.py`, `routers/inventory_history.py` e publicação do cache em `main.py`. | **Corrigido no Prompt 2.** Testes determinísticos intercalam uma gravação válida de apelido com falha de upload e com uma prévia de restauração desatualizada; ambos confirmam que o cache acompanha os arquivos. |
| 6 | Alta | Com série duplicada, a consulta pode exibir uma linha e a edição salvar outra. Evidência: construção e salvamento do cache em `main.py`. | **Corrigido no Prompt 4.** A gravação confirma que a série aparece uma única vez na aba e na fonte vinculadas ao cache. Registros duplicados, removidos desde a carga ou já existentes durante um novo cadastro recebem erro 409 antes de gravar. |
| 7 | Alta | A leitura do inventário com inferência automática de tipos pode remover zeros iniciais de séries numéricas. Evidência: `pandas.read_excel` no carregamento em `main.py`. | **Corrigido no Prompt 3.** A coluna identificada como série é lida sem inferência numérica; testes confirmam que o texto `001234` permanece intacto. Células armazenadas como números continuam sem zeros inferidos, pois eles não podem ser recuperados sem informação adicional. |
| 8 | Média | Remover um alias manual após atualizar o inventário podia retornar 409 quando a planilha já continha o valor da fonte, em vez do valor manual. Evidência: `routers/inventory_history.py`, fluxo de remoção de override. | **Corrigido no Prompt 5.** A remoção confere o valor escrito pelo upload e restaura a fonte efetiva, respeitando a prioridade do hostname único da InvAll sobre EquipamentosDetalhes. Um teste cobre definir alias manual, atualizar ambas as fontes e remover o override com sucesso. |
| 9 | Média | O processamento de tabelas Excel estruturadas podia tratar o valor de `ws.tables.items()` como se tivesse o atributo `ref`. Evidência: validação/gravação em `core/integrity.py`. | **Corrigido no Prompt 5.** A captura das referências usa os objetos Table do openpyxl, e a edição de alias mantém a tabela estruturada e sua referência. O teste do ciclo de remoção do override também confirma a preservação da tabela antes e depois da atualização. |
| 10 | Média | A normalização de cabeçalhos do upload difere da seleção da planilha ativa; um cabeçalho acentuado pode ser aceito e depois não carregado. Evidência: validação e seleção de abas/cabeçalhos em `main.py`. | **Corrigido no Prompt 3.** Upload, seleção da aba ativa e extração de campos agora aplicam a mesma normalização de caixa, acentos e separadores. Testes cobrem variantes e a passagem da validação de upload para o carregamento normal. |
| 11 | Média | IDs de unidades podem ser derivados da posição ordenada, enquanto a gravação procura o ID persistido. Evidência: listagem e salvamento de unidades em `main.py`. | **Corrigido no Prompt 7.** IDs persistidos são preservados após a ordenação; unidades derivadas do inventário recebem IDs numéricos determinísticos, reservando os IDs salvos. Edições com ID que já não pertence ao catálogo recebem 409. Teste cobre IDs não sequenciais, ordenação, edição, inclusão, recarga e rejeição de ID obsoleto. |
| 12 | Média | Depois de restaurar inventários, a interface recarregava histórico e estatísticas, mas podia conservar unidades, equipamento e origem antigos. Evidência: fluxo de restauração em `static/app.js`. | **Corrigido no Prompt 9.** Após a restauração, buscas pendentes são invalidadas, série/equipamento/origem são limpos, unidades e indicadores são recarregados e uma unidade de destino removida deixa de permanecer preenchida. A lista e a contagem do histórico também são atualizadas. Teste automatizado verifica o contrato do fluxo; uma restauração real não foi executada em dados locais. |
| 13 | Média | A exportação podia ficar indisponível quando não havia mudanças de apelido, apesar de existirem mudanças de `IdCliente` que a exportação aplica. Evidência: disponibilidade e exportação em `static/app.js` e `main.py`. | **Corrigido no Prompt 8.** Disponibilidade e estatísticas contam as células alteráveis de apelido e `IdCliente`; a resposta e a interface mostram ambas as contagens. Testes cobrem nenhuma mudança, só apelido, só `IdCliente` e ambos, preservando os demais campos e o modelo original. |
| 14 | Média | O contrato de transferência permite campos essenciais vazios e a validação do servidor não os rejeita. Evidência: modelo e validação em `routers/transfers.py`. | **Corrigido no Prompt 6.** O servidor rejeita serial, CNPJ e endereço de origem/destino vazios ou compostos por espaços antes de abrir o modelo. Teste confirma as cinco rejeições e a geração normal fictícia continua coberta. |
| 15 | Média | A formatação de telefone assume celular com nove dígitos e pode deslocar DDD/dígitos em linhas fixas ou valores com +55. Evidência: `routers/transfers.py` e `static/app.js`. | **Corrigido no Prompt 6.** As máscaras do cliente e servidor diferenciam telefones fixos de celulares e removem prefixos `+55`, `0055` e `55` nos comprimentos nacionais correspondentes; ramais explícitos são preservados. Testes cobrem fixos e celulares com e sem prefixo. |
| 16 | Média | A atualização assíncrona executava validação, comparação, I/O e recarga síncronos dentro de função `async`, podendo bloquear outras requisições. Evidência: `domains/inventory_update.py`. | **Corrigido no Prompt 10.** Validação de XLSX e o fluxo síncrono de comparação/transação rodam em threads de trabalho. Testes pausam validação e recarga e confirmam que o loop assíncrono continua ativo. Cancelamento do pedido durante a transação aguarda conclusão ou rollback atômico antes de liberar os uploads; o cliente pode desconectar sem receber o resultado, embora a operação em andamento possa terminar. |
| 17 | Média | Limites do pacote XLSX não limitavam suficientemente linhas e colunas anunciadas; a leitura podia percorrer dimensões excessivas. Evidência: validação e percurso de planilha em `main.py`. | **Corrigido no Prompt 11.** A checagem XML em fluxo roda antes de openpyxl, verifica as referências reais das células além da dimensão declarada e limita abas a 128, linhas a 250.000 por aba e a área retangular acumulada a 5.000.000 posições. Arquivo sintético com `A1:XFD1048576` recebe 413 antes da abertura por openpyxl; também são recusadas dimensões subdeclaradas com células fora do limite e áreas excessivas somadas entre abas. Formatos largos dentro do limite de área continuam aceitos; o modelo de transferência local passou pela prontidão após calibrar o limite de colunas ao máximo do Excel. Não foi feito teste de carga no limite configurado. |
| 18 | Média | Middleware verificava `Origin` apenas quando presente e não restringia `Host`. Evidência: middleware em `main.py`. | **Corrigido no Prompt 12.** Toda solicitação HTTP agora exige exatamente um `Host` local permitido (`localhost`, `127.0.0.1` ou `::1`, porta 8000); Host ausente ou duplicado é rejeitado. Quando uma chamada `/api/` traz `Origin`, esquema, host e porta são analisados e precisam corresponder ao Host. Chamadas sem Origin continuam compatíveis com clientes diretos, mas só no Host local. Testes isolados confirmam bloqueio de host arbitrário sem Origin, sufixos maliciosos, origem incompatível/insegura e aceitação dos três endereços locais; não foi simulado navegador com DNS rebinding real. |
| 19 | Média | Cabeçalho da página podia ficar acima de diálogos modais pela ordem de `z-index`, deixando controles do fundo acessíveis. Evidência: `static/app.css` e diálogos em `static/index.html`. | **Corrigido no Prompt 9.** Os dez diálogos agora usam uma camada acima do cabeçalho. No navegador local, confirmei a cobertura do fundo, `z-index` calculado de 120 versus 60 do cabeçalho, captura do foco nos dois sentidos, fechamento por Escape e retorno do foco ao acionador. Não houve teste com leitor de tela. |

## Sugestões de melhoria — não são falhas confirmadas

| Gravidade | Sugestão e evidência | Situação após os Prompts 1–15 |
| --- | --- | --- |
| Média | Exibir na interface a prontidão das funções e dos arquivos locais. A verificação já existe no início do servidor e tem testes em `main.py` e `tests/test_maintenance_contracts.py`; a sugestão é torná-la visível na interface. | Implementada no Prompt 14 com endpoint e painel de prontidão. |
| Média | Ampliar os testes de regressão para concorrência, restauração, casos de erro e estado da interface. | Ampliada nos Prompts 1–15: a suíte tem 69 testes Python e há 5 testes JavaScript; testes de carga e leitor de tela continuam fora do escopo validado. |
| Baixa | Consolidar normalizações repetidas de cabeçalhos, identificadores e telefones, somente quando as regras forem realmente equivalentes. | Atendida parcialmente no Prompt 15: os dois formatadores de telefone compartilham oito casos de teste; regras de busca, cabeçalho e identificador foram mantidas separadas por diferença de comportamento. |
| Baixa | Tornar portável o caminho do interpretador Python configurado no editor. Evidência: `.vscode/settings.json`. | Implementada no Prompt 14 com caminho relativo ao workspace e orientação no README. |

## Limitações da revisão

- No navegador local, validei foco e interação dos diálogos e atualização do painel de prontidão. Não fiz revisão visual completa em diferentes tamanhos de tela nem teste com leitor de tela.
- Não foram feitos testes de carga, varredura integral de exploração de segurança nem auditoria completa de vulnerabilidades das dependências. `pip check` verifica consistência instalada, não vulnerabilidades.
- Dimensões XLSX extremas foram bloqueadas antes da leitura por openpyxl. Não foi feito teste de carga com arquivos no limite dos 5.000.000 de posições permitido.
- Parte dos comportamentos de segurança tem condições de exploração que permanecem por validar em ambiente representativo.
- Recomendações de novas regras de negócio devem continuar limitadas ao comportamento e às regras documentadas, incluindo as exceções do SEBRAE.

## Acompanhamento

### Prompt 1 — liberação de bloqueios durante a entrada

- **Arquivos alterados:** `core/integrity.py` e `tests/test_integrity_transactions.py`.
- **Correção:** `AtomicFileTransaction.__enter__` agora trata exceções em toda a sequência de aquisição e inicialização. Fecha o `ExitStack` em falhas, registra eventuais erros de limpeza sem substituir a exceção original e remove a pasta parcial da transação se ela já tiver sido criada.
- **Testes adicionados:** entrada/saída normal e falha simulada ao adquirir o bloqueio do destino depois do bloqueio global. O teste injeta também uma falha secundária de limpeza, verifica que o erro original continua sendo lançado e confirma que outra thread consegue abrir uma nova transação.
- **Verificações:** suíte completa passou (36 testes); `git diff --check` passou. O executor removeu suas pastas temporárias e não deixou transações pendentes.
- **Dados operacionais e mudanças preexistentes:** os arquivos de modelo e temporários listados no estado inicial foram preservados; nenhum arquivo de aplicação além dos dois arquivos de código acima foi alterado.

### Prompt 2 — consistência de cache e transações de inventário

- **Arquivos alterados:** `main.py`, `domains/inventory_update.py`, `routers/inventory_history.py`, `tests/test_integrity_workflows.py` e este registro.
- **Correção:** o cache anterior agora é capturado somente depois que a transação adquire os bloqueios dos arquivos. Em caso de falha, a reversão do cache ocorre ainda sob esses bloqueios. A gravação de equipamento e a edição de apelido também publicam o cache antes de liberar o bloqueio da transação.
- **Testes adicionados:** uma gravação manual de apelido concluída enquanto um upload aguarda o bloqueio, seguida de falha no histórico do upload; e uma restauração cuja prévia fica desatualizada enquanto ela aguarda o bloqueio. Os testes usam apenas arquivos fictícios dentro de diretórios temporários.
- **Verificações:** compilação Python passou; suíte completa passou com 38 testes; `git diff --check` passou. O servidor local foi reiniciado em `127.0.0.1:8000`; `GET /`, `GET /api/stats` e `GET /openapi.json` responderam corretamente. As chamadas da verificação foram somente de leitura.
- **Dados operacionais e mudanças preexistentes:** upload e restauração não foram executados contra as planilhas locais. As verificações no servidor foram somente de leitura; o modelo de transferência alterado e os arquivos temporários preexistentes foram preservados.

### Prompt 3 — preservar séries e unificar cabeçalhos

- **Arquivos alterados:** `main.py`, `tests/test_integrity_workflows.py` e este registro.
- **Correção:** reconhecimento de cabeçalhos agora remove diferenças de caixa, acentos e separadores de forma consistente no upload, na escolha da aba ativa e na extração dos campos. A leitura normal aplica tipo `object` somente às colunas reconhecidas como número de série, preservando séries que já estão armazenadas como texto e mantendo a inferência de tipos das demais colunas.
- **Limitação documentada:** quando a célula da série já está armazenada como número e não contém informação sobre zeros à esquerda, o carregamento não tenta inventá-los. Por exemplo, o número `1234` continua `1234`; não é convertido em `001234`.
- **Testes adicionados:** variantes de cabeçalho com diferenças de caixa, acentos e separadores; planilha aceita pelo upload e carregada pelo fluxo normal; série textual `001234`, série vazia, série numérica `1234` e tipo numérico mantido em `IdCliente`.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 40 testes. Os testes criaram planilhas fictícias em diretórios temporários; não leram nem alteraram planilhas operacionais.
- **Dados operacionais e mudanças preexistentes:** o arquivo de modelo de transferência já modificado e os dois arquivos temporários listados no estado inicial foram preservados; nenhum upload ou gravação operacional foi executado.

### Prompt 4 — selecionar e gravar a fonte correta de equipamentos

- **Entendimento das fontes:** `README.md` define como fonte ativa o inventário válido mais recente em `planilhas_entrada`; backups das atualizações ficam em `_backups`, fora da busca das fontes. O carregador consulta somente essa fonte ativa.
- **Arquivos alterados:** `main.py`, `static/app.js`, `tests/test_integrity_workflows.py` e este registro.
- **Correção:** o cache agora guarda o caminho e a aba da fonte que carregou cada equipamento. A edição bloqueia as fontes candidatas, confirma que a origem armazenada ainda corresponde à fonte ativa e altera somente essa planilha e essa aba. A seleção por data continua coerente porque uma gravação só atualiza a data da fonte que já era ativa. A gravação exige que séries editadas existam uma única vez; cadastros novos precisam ser identificados explicitamente e só são incluídos se a série não existir. Mudança da fonte, ausência do registro ou ambiguidade retorna erro 409 antes de gravar.
- **Testes adicionados:** duas planilhas fictícias com registros diferentes; edição seguida de recarga sem troca da fonte ativa nem desaparecimento dos demais registros; preservação byte a byte da cópia antiga; recusa de série duplicada, registro removido após a carga e fonte ativa mudada; cadastro novo explícito; falha simulada de gravação preservando arquivo e cache.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 46 testes; `node --check static/app.js` e `git diff --check` passaram. Os testes usaram arquivos temporários e dados fictícios, sem ler ou alterar planilhas operacionais.
- **Dados operacionais e mudanças preexistentes:** o modelo de transferência alterado e os dois temporários preexistentes foram preservados; nenhuma gravação foi feita em inventário operacional.

### Prompt 5 — corrigir edição e remoção de apelidos e preservar tabelas Excel

- **Arquivos alterados:** `main.py`, `routers/inventory_history.py`, `core/integrity.py`, `tests/test_integrity_workflows.py` e este registro.
- **Achado 3:** a gravação de apelidos agora usa os cabeçalhos suportados para número de série e alias, incluindo `Hostname`, sem presumir números de coluna. Se faltar um cabeçalho válido, a operação retorna erro 409 antes de salvar.
- **Achado 8:** ao remover um override depois de atualizar o inventário, a conferência compara a célula com o alias de EquipamentosDetalhes registrado na atualização, em vez de compará-la com o override manual antigo. A remoção aplica o alias efetivo da fonte respeitando a prioridade do hostname único da InvAll sobre EquipamentosDetalhes.
- **Achado 9:** a captura das referências de tabelas estruturadas agora consulta objetos Table da API do openpyxl; edições não falham ao inspecionar `ws.tables.items()` e mantêm a referência da tabela.
- **Testes adicionados:** gravação de `Hostname` em diferentes posições sem alterar `Tipo` ou outros campos; rejeição clara de planilha sem coluna de alias reconhecida; fluxo completo de definir alias manual, atualizar as fontes e remover o override com prioridade da InvAll, preservando a tabela estruturada e sua referência.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 49 testes. Os testes usaram apenas planilhas fictícias temporárias; não alteraram inventários, históricos ou backups operacionais.
- **Dados operacionais e mudanças preexistentes:** o modelo de transferência modificado e os dois temporários listados no início foram preservados.

Os achados 1 a 19 estão concluídos. Antes de cada etapa, confirme o estado do repositório e preserve as alterações preexistentes listadas acima.

### Prompt 6 — corrigir seleção e validação das transferências

- **Arquivos alterados:** `main.py`, `routers/transfers.py`, `static/app.js`, `static/index.html`, novo `static/js/shared/transfer-utils.js`, `tests/test_integrity_workflows.py`, `tests/test_maintenance_contracts.py`, novo `tests/frontend/test_transfer_workflows.cjs` e este registro.
- **Correção:** a rota de equipamento agora aceita apenas série exata; a busca textual continua retornando opções para seleção explícita. O navegador invalida requisições e seleção anterior ao editar ou limpar a pesquisa, ignora respostas fora de ordem e só monta a transferência se o serial completo corresponder ao equipamento selecionado. O servidor valida serial, CNPJ e endereço de origem e destino antes de abrir o modelo. A formatação diferencia telefones fixos e móveis, aceita códigos de país brasileiros e preserva ramais explícitos.
- **Regras de negócio:** não foram alteradas as exceções de pausa do SEBRAE, nem as regras dos seriais pertencentes ao SEBRAE ou classificações de hostname.
- **Testes:** adicionados testes para busca parcial/exata, seleção somente do serial completo, texto de pesquisa alterado, respostas fora de ordem, limpeza durante uma busca, cinco campos essenciais vazios, telefones nacionais/internacionais e a montagem normal do documento com dados fictícios.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 52 testes; `node --test tests/frontend/test_transfer_workflows.cjs` passou com 5 testes; `node --check static/app.js`, `node --check static/js/shared/transfer-utils.js` e `git diff --check` passaram. Não foi feita validação visual em navegador nesta etapa.
- **Dados preexistentes:** o modelo Excel modificado e os dois temporários existentes foram preservados e ficaram fora das alterações desta etapa.

### Prompt 7 — manter a identidade das unidades

- **Arquivos alterados:** `main.py`, `tests/test_integrity_workflows.py` e este registro.
- **Correção:** IDs persistidos no catálogo personalizado não são mais sobrescritos pela ordenação. Unidades que vêm do inventário recebem IDs inteiros determinísticos baseados em sua identidade de localização, sem depender da posição da lista e sem colidir com IDs persistidos. Inclusões continuam usando o formato numérico já existente. A API recusa com erro 409 uma edição cujo ID já não pertença ao catálogo atual, em vez de inserir uma duplicata.
- **Testes adicionados:** ID não sequencial preservado ao carregar e ordenar; IDs de catálogo preservados ao inserir uma nova unidade; edição da unidade selecionada sem duplicar o JSON; recarregamento estável; rejeição de ID obsoleto sem alterar o arquivo local de teste.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 53 testes; `git diff --check` passou. A chamada separada de `python -m py_compile` não foi executada porque `python` não está no PATH; a suíte importou e executou o código Python alterado sem erro.
- **Dados locais:** os testes usaram catálogo e planilhas fictícias em diretório temporário; não modificaram as unidades reais.

### Prompt 8 — habilitar exportação por mudanças de apelido ou IdCliente

- **Arquivos alterados:** `main.py`, `static/app.js`, `static/index.html`, `tests/test_integrity_workflows.py` e este registro.
- **Correção:** a métrica que controla o botão compara as células que a exportação realmente pode alterar, incluindo alias vindo da InvAll/override e `IdCliente` vindo da base atual. A exportação informa separadamente as contagens de alias e `IdCliente`, mantendo `X-Total-Alterados` compatível com o total de apelidos. A interface exibe as duas contagens; a contagem do histórico continua identificada como histórico.
- **Testes adicionados:** nenhuma mudança, apenas alias, apenas `IdCliente` e ambos; confirmação das contagens da API e dos cabeçalhos da exportação; preservação de coluna não relacionada e do modelo de exportação.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 54 testes; `node --check static/app.js` e `git diff --check` passaram.
- **Dados preexistentes:** o modelo de transferência modificado e os dois arquivos temporários foram preservados e ficaram fora desta etapa.

### Prompt 9 — atualizar o estado após restauração e corrigir diálogos

- **Arquivos alterados:** `static/app.js`, `static/app.css`, `static/index.html`, `tests/test_maintenance_contracts.py` e este registro.
- **Correção da restauração:** busca e equipamento selecionado são invalidados; a série e os dados de origem são limpos; estatísticas, catálogo de unidades, lista de histórico e contagem do histórico são recarregados. Ao recarregar unidades, um destino ainda disponível é atualizado; se tiver sido removido, a seleção e os campos derivados são apagados. O foco termina no controle estável de fechar histórico após a atualização do conteúdo.
- **Correção dos diálogos:** todas as dez camadas modais recebem `z-index: 120`, acima do cabeçalho (`60`), preservando o escurecimento de fundo existente. O código já tinha rótulo de diálogo, foco inicial, foco preso, fechamento por Escape e retorno ao acionador; não foi necessário reescrever esses mecanismos.
- **Verificações:** suíte completa passou com 56 testes; `node --check static/app.js` e `git diff --check` passaram. No navegador local, abri o catálogo sem alterar dados e confirmei camada/cobertura, `aria-modal`, foco inicial, ciclo por Tab e Shift+Tab, Escape e retorno do foco. Não executei uma restauração contra os inventários reais nem teste com leitor de tela.
- **Dados preexistentes:** o modelo de transferência modificado e os dois temporários foram preservados. A inspeção no navegador usou somente leituras; nenhuma planilha ou unidade foi alterada.

### Prompt 10 — mover o processamento síncrono da atualização para threads

- **Arquivos alterados:** `domains/inventory_update.py`, `tests/test_integrity_workflows.py` e este registro.
- **Correção:** leitura dos uploads segue assíncrona; a validação de cada pacote XLSX roda com `asyncio.to_thread`. Comparação, cópias de segurança, gravação transacional, recarga do cache e atualização do histórico rodam juntos em uma thread. A operação protegida por transação é `shield` contra cancelamento do pedido; se a conexão/request for cancelada durante esse trabalho, o servidor aguarda o resultado ou rollback e então propaga o cancelamento, sem encerrar os uploads antes do fim.
- **Testes adicionados:** barreiras controladas pausam validação e recarga transacional enquanto corrotinas de heartbeat continuam; outro teste cancela o request durante a transação e confirma que os dois arquivos e o cache terminam alinhados e que os arquivos de upload só fecham depois. Os testes existentes seguem verificando rollback em falha e preservação de gravação concorrente.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 58 testes; `py_compile` e `git diff --check` passaram.
- **Limitação de cancelamento:** depois que a transação começa, o cliente desconectado pode não receber resposta, mesmo que o servidor conclua a atualização. Isso evita interromper gravações multiarquivo no meio; a interface pode exigir atualização/reconsulta para descobrir o estado final.
- **Dados preexistentes:** somente fixtures temporárias foram atualizadas. O modelo de transferência e os dois arquivos temporários locais foram preservados.

### Prompt 11 — limitar as dimensões processadas das planilhas XLSX

- **Arquivos alterados:** `core/config.py`, novo `core/xlsx_safety.py`, `main.py`, `core/integrity.py`, `tests/test_maintenance_contracts.py`, `README.md` e este registro.
- **Correção:** antes da leitura do upload, um parser XML em fluxo percorre dimensões declaradas, linhas e referências de células sem materializar valores. Limites atuais: 128 abas, 250.000 linhas por aba e 5.000.000 de posições retangulares somadas entre abas; usa-se o máximo de 16.384 colunas do Excel, com o orçamento de área limitando combinações largas e longas. A leitura de arquivos locais reutiliza a validação enquanto tamanho e datas do arquivo não mudarem. Os limites de quantidade de entradas e tamanho descompactado foram centralizados entre a configuração e a validação de integridade.
- **Testes adicionados:** dimensões extremas são recusadas antes de chamar openpyxl; células fora de uma dimensão declarada pequena também são detectadas; a área acumulada entre abas é limitada; arquivos sem tag `dimension` ainda podem ser validados; uma dimensão larga, mas de área limitada, é aceita.
- **Compatibilidade:** o modelo local de transferência declara largura superior a 256 colunas. O limite foi ajustado para o máximo permitido pelo Excel; a área ainda é limitada a 5.000.000 e a prontidão do modelo voltou a passar.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 63 testes; `node --check static/app.js` e `git diff --check` passaram. A verificação da dimensão extrema confirmou HTTP 413 sem abrir o workbook. Não foi medido desempenho com arquivos no limite configurado.
- **Dados preexistentes:** a validação do modelo local foi somente estrutural; o modelo de transferência modificado e os dois arquivos temporários preexistentes permaneceram fora das alterações desta etapa.

### Prompt 12 — restringir Host e conferir Origin

- **Arquivos alterados:** `main.py`, `tests/test_maintenance_contracts.py`, `README.md` e este registro.
- **Correção:** todas as solicitações HTTP precisam de um único `Host` autorizado (`localhost`, `127.0.0.1` ou `[::1]`, na porta 8000). Hosts ausentes, repetidos ou inesperados são recusados antes de acessar rotas. Para caminhos `/api/`, um `Origin` informado é interpretado como URL HTTP e precisa corresponder ao mesmo host/porta; `Origin` ausente continua aceito para clientes locais diretos.
- **Testes adicionados:** rejeição de Host arbitrário sem Origin, sufixo parecido com `localhost`, IP de rede, cabeçalho ausente ou duplicado; aceitação dos três loopbacks com e sem Origin; rejeição de esquema HTTPS e de Origin apontando para outro host local.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 67 testes; os 18 testes de `test_maintenance_contracts.py`, `node --check static/app.js` e `git diff --check` também passaram. Não foi feita uma tentativa de DNS rebinding com navegador real.
- **Dados preexistentes:** nenhuma planilha ou arquivo operacional foi alterado.

### Prompt 13 — conferir os achados e as regressões em conjunto

- **Revisão cruzada:** comparei cada um dos 19 achados com o código, a cobertura de regressão existente e os registros dos Prompts 1 a 12. Encontrei três linhas desatualizadas na tabela: os achados 3, 8 e 9 ainda estavam marcados como reproduzido/confirmado, embora o Prompt 5 e os testes já registrassem suas correções. Atualizei os estados e a evidência de teste dessas linhas.
- **Situação consolidada:** os 19 achados originais têm correção registrada e cobertura de regressão correspondente. Isso não significa que nenhuma falha adicional possa existir; carga, exploração completa de segurança, leitor de tela e reprodução de DNS rebinding em navegador continuam fora das verificações feitas.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 67 testes; `node --test tests/frontend/test_transfer_workflows.cjs` passou com 5; `node --check` passou para `static/app.js`, `static/js/shared/transfer-utils.js`, `scripts/build/copy_ui_assets.cjs` e `config/tailwind.config.cjs`; `pip check` não encontrou dependências quebradas; `git diff --check` passou. O executor deixou `.transactions` vazio e o estado das planilhas/temporários preexistentes permaneceu fora das alterações preparadas.
- **Fora desta etapa:** não executei `npm run build:ui`, que reconstrói arquivos estáticos versionados, nem testes de carga, leitor de tela ou DNS rebinding em navegador. Essas limitações continuam explícitas no relatório.
- **Dados preexistentes:** a auditoria e as verificações usam código e fixtures; planilhas e temporários locais seguem fora do commit.

### Prompt 14 — mostrar prontidão e remover o caminho absoluto do editor

- **Arquivos alterados:** `main.py`, `static/index.html`, `static/app.js`, `static/app.css`, `.vscode/settings.json`, `README.md`, `tests/test_maintenance_contracts.py` e este registro.
- **Prontidão na interface:** novo endpoint somente de leitura `/api/prontidao` reutiliza o relatório existente. Um painel acessível mostra o total de funções disponíveis, permite abrir detalhes por função e arquivo local e atualizar o estado depois de trocar uma planilha. Os nomes e mensagens são renderizados com `textContent`.
- **Portabilidade do editor:** `python.defaultInterpreterPath` agora usa `${workspaceFolder}/.venv/Scripts/python.exe`; o README orienta escolher esse interpretador se o VS Code não o selecionar automaticamente. O README também explica o painel e os limites atuais das planilhas.
- **Testes:** adicionei contratos do endpoint, dos controles acessíveis do painel e do caminho relativo do interpretador. A suíte cobre os estados de prontidão ausente/corrompida do backend; não removi arquivos locais para simular indisponibilidade no navegador.
- **Verificações:** suíte completa passou com 69 testes; `node --check static/app.js` e `node --check static/js/shared/transfer-utils.js` passaram; `git diff --check` passou. Reiniciei o servidor local e confirmei no navegador HTTP 200 em `/api/prontidao`, resumo de 4/4 funções disponíveis, cinco arquivos listados e atualização manual do painel. Não alterei dados de inventário.
- **Limitações:** não foi feito teste mobile em múltiplos tamanhos, leitor de tela ou com dependências ausentes no navegador; o painel usa marcação nativa de divulgação e o backend de prontidão já tem testes com dependências ausentes e XLSX corrompido.

### Prompt 15 — consolidar o contrato de formatação de telefone

- **Revisão das normalizações:** `normalize_workbook_header` já delega à normalização comum de referências, então não mantém uma segunda implementação. A normalização de termos de busca preserva pontuação e espaços para filtros e busca parcial; a de referências remove esses caracteres para comparar identificadores. A identidade estável de unidades usa NFKC e `casefold` com os campos de localização. Essas regras têm comportamentos distintos e foram mantidas.
- **Conferência do registro:** os 19 achados iniciais estão marcados como corrigidos; atualizei o estado das quatro sugestões para refletir os Prompts 14 e 15, e ajustei a limitação de navegador para reconhecer os fluxos já conferidos sem afirmar uma auditoria visual ou de acessibilidade completa.
- **Melhoria aplicada:** os testes do formatador de telefone do navegador e do servidor agora consomem `tests/fixtures/phone_format_cases.json`. Os mesmos oito casos verificam números fixos, celulares, prefixos brasileiros e ramal nas duas implementações, ajudando a detectar divergências sem alterar a regra executada em produção.
- **Arquivos alterados:** `tests/fixtures/phone_format_cases.json`, `tests/frontend/test_transfer_workflows.cjs`, `tests/test_integrity_workflows.py` e este registro.
- **Verificações:** `.venv/Scripts/python.exe -B tests/run_tests.py` passou com 69 testes; `node --test tests/frontend/test_transfer_workflows.cjs` passou com 5; `node --check` passou para `static/app.js`, `static/js/shared/transfer-utils.js`, `scripts/build/copy_ui_assets.cjs` e `config/tailwind.config.cjs`; `pip check` não encontrou dependências quebradas; `git diff --check` passou. O Git avisou apenas que normalizará finais de linha LF para CRLF em dois arquivos de texto.
- **Dados preexistentes:** esta alteração só compartilha dados fictícios de teste; planilha de modelo e arquivos temporários locais permanecem fora da etapa.
