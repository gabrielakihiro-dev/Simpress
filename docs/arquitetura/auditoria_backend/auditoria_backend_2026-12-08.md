# Análise do back-end do Simpress (somente leitura)

Data: 08/12/2026. Base: clone raso de `gabrielakihiro-dev/Simpress` (commit `4975cfa`, merge do PR #525). Nenhum arquivo do repositório foi alterado. `git status` continua limpo. Os testes rodaram numa cópia em `/tmp`.

## 1. Resumo executivo

O back-end está maduro e bem protegido. As gravações de vários arquivos passam por transações com diário e conferência de hash. Todo `/api/*` exige cookie e cabeçalho de sessão, e os downloads e o ZIP do Pacote local recusam caminhos fora da pasta. O XLSX é validado antes da leitura, e as filas de lote usam trava entre processos e idempotência pelo histórico. Não achei nenhum problema CRÍTICO comprovado: perda de dados, execução remota, dados expostos sem autenticação ou lote processado duas vezes. Os riscos que sobram estão em casos de borda: o modo celular/rede, corridas entre o fluxo manual e o automático, valores de erro do Excel e a ordem entre recibo e pasta nas filas.

**Contagem:** CRÍTICO 0 · ALTO 1 · MÉDIO 7 · BAIXO 10.

A suíte Python teve 4.336 testes: 4.312 passaram, 12 falharam e 12 foram pulados. As 12 falhas vêm do ambiente: a cópia não tinha `.git`, e esses testes chamam `git check-ignore` ou `git tag`. Os pulados precisam de Chromium ou de recurso só do Windows. O `pip-audit` não achou vulnerabilidade conhecida nas versões fixadas.

---

## 2. Achados

### CRÍTICO

Nenhum achado confirmado.

---

### ALTO

#### A1. Modo celular/rede: HTTP sem TLS, token de abertura reutilizável e qualquer IP privado aceito

- **Local:**
  - `security/network.py:75` (`peer.is_private`)
  - `main.py:2708-2725` (`/bootstrap`) e `main.py:2773-2781` (bind `0.0.0.0` e impressão do link)
  - `security/sessao_local.py:17-19` e `:83-86` (`valido`)
- **O que está errado:**
  - Com `iniciar_servidor_celular.bat` (`SIMPRESS_ACESSO_REDE=1`), o servidor escuta em `0.0.0.0` e aceita qualquer IP RFC1918: 10/8, 172.16/12 e 192.168/16. Numa rede corporativa isso é a rede inteira, não só o Wi-Fi do celular.
  - O tráfego é HTTP puro. O token `t=` do `/bootstrap` vale para quantos usos forem feitos até o servidor reiniciar, e o cookie e o cabeçalho derivados são fixos durante todo esse tempo.
  - O próprio código registra isso como pendência ("Still open", `sessao_local.py:17`), e `docs/guias/acesso-celular.md` avisa "quem tem o link tem acesso total". Só `pacote_local` limita ações ao computador (`routers/pacote_local.py:94`, `estrito=True`).
- **Cenário concreto:** o usuário abre o modo celular no Wi-Fi do escritório ou num Wi-Fi com senha compartilhada. Alguém na mesma rede captura uma requisição. Com o cookie, o `X-Simpress-Sessao` ou o próprio link `/bootstrap?t=...`, essa pessoa passa a ter acesso total até o próximo reinício:
  - lê CPFs e usuários;
  - finaliza chamados no SoftExpert;
  - remove computadores do Endpoint Central;
  - envia e-mail pelo Outlook.
- **Correção pontual:**
  1. No modo rede, tornar o token de uso único: depois do primeiro `/bootstrap` válido vindo de um IP que não é loopback, gerar um novo `SEGREDO` ou marcar o token como usado.
  2. Aceitar só a sub-rede da interface usada (`ip_da_rede()` com a máscara dela), em vez de `is_private`.
  3. Aplicar `is_direct_loopback_request(scope, estrito=True)`, como já se faz em `pacote_local`, às rotas irreversíveis: `finalizar-softexpert`, remoção no Endpoint, envio do Outlook e envio real ao UX.

---

### MÉDIO

#### M1. Trava da automação: corrida ao assumir uma trava órfã deixa duas rotinas no mesmo Chrome

- **Local:** `scripts/automacao_rotinas_chrome.py:1884-1902` (`adquirir_trava`)
- **O que está errado:** quando o `O_EXCL` falha e a trava é órfã (PID morto), o processo apaga o arquivo e tenta de novo, sem garantir que o arquivo apagado é o mesmo que ele leu. Sequência:
  1. B lê a trava órfã.
  2. A apaga a trava, cria a sua e grava o próprio PID.
  3. B apaga a trava viva de A e cria a dele.
  4. As duas rotinas seguem achando que têm a trava.
- **Verificação:** reproduzi a ordem com uma simulação em `/tmp`. O resultado foi `owners: {'A': 1111, 'B': 2222}`.
- **Cenário concreto:** o Chrome de automação caiu e deixou a trava órfã. Logo depois, o agendamento do Sebrae ou um clique no site dispara uma rotina ao mesmo tempo que o `executar_automacao.bat`. As duas controlam o mesmo Chrome pela porta 9333. O próprio código já avisa que outra conexão pode trocar o destino dos downloads (`:943`, `:989`), e duas rotinas podem se atrapalhar em telas com clique irreversível.
- **Correção pontual:** em vez de `unlink()` direto:
  - renomear a trava órfã para um nome único (`os.replace(TRAVA_PATH, TRAVA_PATH.with_suffix(f".orfa-{uuid}"))`);
  - reler o arquivo renomeado e só descartá-lo se ainda tiver o PID morto que foi lido;
  - se não tiver, devolvê-lo ou tratar a trava como ocupada.

  Outra opção é segurar um `msvcrt.locking`/`flock` sobre a trava durante toda a execução, como a fila já faz em `domains/inventory_inbox.py:37-85`.

#### M2. Comparação do inventário calculada fora da trava; o lote automático não confere se a base mudou

- **Local:** `domains/inventory_update.py:1397-1402` (comparação antes da `inventory_state_transaction`), `:1412-1413` (só o upload pela tela tem `preview_token`), `main.py:1775-1797` (lote automático sem token)
- **O que está errado:** `_compare_staged_inventories` lê o InvAll anterior do disco antes de pegar a trava. Isso vale para "hostnames que sumiram", `previous_endpoint_hostnames`. Pela tela, o `preview_token` obrigatório (`routers/inventory_update.py:37`) detecta uma base que mudou e responde 409. O lote da fila automática não traz token e não refaz a conferência. A fila não passa pelo `UPLOAD_ADMISSION` do middleware, então pode correr em paralelo com um upload pela tela.
- **Cenário concreto:**
  1. Um lote da pasta automática começa a ser comparado.
  2. No mesmo instante, o usuário confirma uma atualização pela tela, que grava primeiro.
  3. O lote grava depois, com o "antes" calculado sobre a base que já foi substituída.
  4. O evento do histórico fica inconsistente: divergências e "sumiram do Endpoint" erradas, e anotações herdadas para linhas erradas.
- **Correção pontual:** dentro da transação, antes de `_capture_previous_inventory_state`, conferir se o hash dos arquivos ativos ainda é o lido antes da comparação, como `_verify_inventory_preview` faz. Se não for, refazer a comparação ali dentro ou devolver 409. O lote volta para `pendentes`, porque `inventory_inbox.py:271-274` já trata 409.

#### M3. Valores de erro do Excel (`#N/A`, `#REF!`, `#VALUE!`) entram como dado válido

- **Local:**
  - `domains/regras_negocio.py:16-29` (`is_missing_cell_value` só trata `None` e NaN)
  - `domains/inventory_state.py:101-104` e `:287-293`
  - `domains/ticket_reconciliation.py:95-107` (trata "n/a", mas não "#n/a")
  - `domains/uploaded_workbooks.py:221-260`
- **O que está errado:** o openpyxl em `data_only=True` devolve a célula de erro como a string `"#N/A"`. Conferi com uma planilha de teste. `normalize_reference_value("#N/A")` vira `"NA"`. Não existe nenhuma menção a `#N/A` em código nem em testes.
- **Cenário concreto:** uma planilha com PROCV que falhou em Série, Apelido ou CNPJ produz:
  - uma série fictícia `NA`, com várias linhas viradas "duplicidade";
  - apelido `#N/A` comparado com o hostname do Endpoint (falsa divergência), que pode ir para a exportação e para o F7 (escrita no UX);
  - CNPJ `#N/A` criando uma "unidade" falsa;
  - nos chamados, OS de séries diferentes agrupadas sob a série `NA`.
- **Correção pontual:** em `is_missing_cell_value`, tratar como vazio a string cujo `strip().upper()` está em `{"#N/A","#REF!","#VALUE!","#DIV/0!","#NAME?","#NULL!","#NUM!","#GETTING_DATA"}`. Em `ticket_reconciliation._text`, incluir `"#n/a"` no conjunto de vazios. Melhor ainda: recusar a importação quando a coluna de série tiver célula de erro, contando as linhas.

#### M4. CNPJ numérico perde o zero à esquerda (a confirmar com a exportação real)

- **Local:** `domains/inventory_state.py:101-104` (`str(val)`) e `:296-308` (`get_installation_cnpj`); validação em `domains/transfers.py:61-67` e `domains/ux_ticket.py:251`
- **O que está errado:** se a coluna "CNPJ de instalação" vier como número, `str(1234567000189)` dá 13 dígitos, sem `zfill(14)` nem formatação.
- **Cenário concreto:** uma unidade com CNPJ que começa em 0 aparece com 13 dígitos. A planilha de transferência e o ticket UX recusam "CNPJ deve conter exatamente 14 dígitos". A mesma unidade também pode virar duas, uma com o CNPJ em texto e outra com número, porque a chave da unidade inclui o CNPJ (`:394`).
- **A confirmar:** se a exportação do UX grava o CNPJ como texto formatado, o problema não acontece hoje.
- **Correção pontual:** em `get_installation_cnpj`, se o valor bruto for `int` ou `float` inteiro, usar `f"{int(v):014d}"` e formatar como `00.000.000/0000-00`.

#### M5. O `_resultado.json` é gravado só depois de mover a pasta, sem nova tentativa

- **Local:** `domains/inventory_inbox.py:385-413` (`_archive`) e `domains/ticket_inbox.py:298-314`
- **O que está errado:** a pasta do lote é renomeada para `processadas`/`falhas` e só depois o recibo é gravado. Se essa gravação falhar (OneDrive ou antivírus segurando a pasta recém-movida, disco cheio), a exceção sobe. O lote fica em `processadas` sem recibo, e nenhuma passada posterior corrige isso, porque as filas só recuperam o que está em `processando`.
- **Cenário concreto:**
  1. A importação foi confirmada no histórico, mas o recibo não existe.
  2. `confirmar_lote` (`scripts/automacao_rotinas_chrome.py:1751-1772`) espera 180 s e marca a rotina como falha. O aviso "rotina de inventários não concluída" aparece e as etapas seguintes (`staged_computers`) não rodam.
  3. O nome do lote fica "já usado" (`inventory_inbox.py:215-220`). O estado das pastas diz uma coisa e o histórico diz outra.
- **Correção pontual:** fazer como a fila do Entra já faz (`domains/entra_inbox.py:101-111` e `:85-95`):
  - gravar o `_resultado.json` dentro da pasta, ainda em `processando`, e só depois renomear;
  - na recuperação, um lote em `processando` que já tem recibo vai direto ao destino.

#### M6. Inventário: erro transitório de leitura vira falha definitiva do lote

- **Local:** `domains/inventory_inbox.py:256-258`; o comportamento dos chamados está em `domains/ticket_inbox.py:203-206`
- **O que está errado:** depois que o lote já foi reservado, um `OSError` ao abrir ou ler a planilha (compartilhamento do OneDrive, antivírus, arquivo ainda sendo baixado) manda o lote para `falhas` com "Não foi possível ler os arquivos do lote". A fila de chamados devolve o mesmo caso para `pendentes`. Não há teste para esse caminho (`tests/test_inventory_inbox.py` cobre só o `rename`).
- **Cenário concreto:** no fluxo manual (copiar `modelo_lote` e colar as planilhas), o OneDrive segura o arquivo por um instante e um lote válido vai para `falhas`. O usuário precisa criar outra pasta com outro nome, e a automação reporta falha.
- **Correção pontual:** tratar `PermissionError` como `InventoryInboxChanged`, isto é, chamar `_return_to_pending`. Manter `_fail_batch` só para os outros `OSError`, ou depois de N tentativas.

#### M7. Retenção de 60 dias apaga a trilha de auditoria e os backups brutos sem arquivar

- **Local:** `main.py:1377-1454` (`prune_expired_histories`), `core/config.py:66` (`HISTORY_RETENTION_DAYS = 60`); roda no início e após cada atualização (`main.py:1107`, `:1801`, `:1826`)
- **O que está errado:** é uma política documentada (`README.md:474`). Mesmo assim, ela apaga sem cópia:
  - `historico_alteracoes.json` (quem mudou apelido ou usuário e quando);
  - os eventos de comparação;
  - as pastas `_backups` com as planilhas originais.

  Depois disso, a restauração de uma atualização antiga deixa de existir. As anotações na pasta compartilhada ficam órfãs, ligadas a eventos que não existem mais.
- **Cenário concreto:** uma auditoria ou contestação pergunta quem alterou o apelido de um equipamento há 3 meses. A resposta sumiu, e também a planilha bruta que permitiria refazer a comparação.
- **Correção pontual:** antes de remover, anexar os eventos vencidos a um arquivo de arquivo morto, só de leitura. Por exemplo, `data/state/arquivo/historico_alteracoes_AAAA-MM.json`, gravado na mesma transação, ou um ZIP dos `_backups` vencidos. Outra opção é tornar o prazo configurável e manter `historico_alteracoes` sem prazo, porque ele é pequeno.

---

### BAIXO

#### B1. Fila de chamados renomeia pastas sem tolerar bloqueio do OneDrive

- **Local:** `domains/ticket_inbox.py:187`, `:279`, `:289` e `:303`; a fila de inventário usa `_rename_batch` (`domains/inventory_inbox.py:91-104`)
- **O que está errado:** a fila de chamados usa `rename` simples. Um `PermissionError` no `_archive` depois de uma importação concluída interrompe a passada inteira, e os outros lotes daquela passada ficam para depois.
- **Efeito:** o sistema volta a ficar consistente sozinho, porque a idempotência por `importacoes_automaticas` segura. Fica o atraso e o ruído no log.
- **Correção pontual:** reutilizar `_rename_batch`.

#### B2. `confirmar_lote` tem prazo fixo de 180 s

- **Local:** `scripts/automacao_rotinas_chrome.py:1751-1772`
- **O que está errado:** o lote pode terminar depois desse prazo, por exemplo com o servidor ocupado ou depois de duas checagens de estabilidade de 10 s.
- **Efeito:** a rotina é marcada como falha mesmo assim. É pouco provável no volume atual (cerca de 1 s de parse, conforme `docs/arquitetura/medicao_parse_2026-10.md:9`).
- **Correção pontual:** tornar o prazo configurável, ou continuar esperando enquanto o lote estiver em `pendentes`/`processando`.

#### B3. Scripts de processamento devolvem 0 mesmo sem processar

- **Local:**
  - `scripts/process_ticket_inbox.py:33-37`: devolve sempre 0, mesmo com lote em `falhas`.
  - `scripts/process_inventory_inbox.py:28-40`: devolve 0 quando o servidor segura a trava e nada foi processado.
- **Efeito:** quem roda o script à mão não consegue detectar a falha pelo código de saída.
- **Correção pontual:** devolver 2 quando houver nova falha e 3 quando a trava estiver ocupada.

#### B4. Fila do Entra: caminho completo no log e aviso repetido sem fim

- **Local:** `domains/entra_inbox.py:68-70`, `:91-95` e `:101-104`
- **O que está errado:**
  - `str(error)` de um `OSError` vai para o log e para o `_resultado.json`. A mensagem traz o caminho completo, com o login do Windows. O projeto evita isso em outros pontos, por exemplo `core/integrity.py:437`.
  - Se o destino já existir, o lote fica em `processando` e gera um aviso no log a cada 10 s, para sempre.
- **Correção pontual:** registrar só `type(error).__name__`. Quando o destino existir, usar um sufixo `--uuid`, como as outras filas fazem.

#### B5. Rota assíncrona que bloqueia o servidor

- **Local:** `routers/automation.py:184-196`, que chama `start_ux_alias` (`domains/chrome_automation.py:476-532`)
- **O que está errado:** a rota é `async def`, mas a validação do ZIP com `testzip()` (até 20 MB, até 192 MB descompactado), a gravação do arquivo e o `Popen` rodam direto no event loop.
- **Efeito:** durante esse tempo, o servidor inteiro, as filas incluídas, fica parado.
- **Correção pontual:** usar `await asyncio.to_thread(services.runner().start_ux_alias, ...)`.

#### B6. Hosts autorizados calculados uma vez só

- **Local:** `main.py:1307` (`_ALLOWED_LOCAL_AUTHORITIES`)
- **O que está errado:** a lista é montada na inicialização. No modo rede, se o IP do PC mudar (outra rede ou DHCP), o celular recebe 403 até reiniciar.
- **Correção pontual:** recalcular com cache curto, ou documentar.

#### B7. Datas numéricas e no formato americano não são reconhecidas (a confirmar)

- **Local:** `domains/ticket_reconciliation.py:125-144` e `domains/inventory_comparison.py:152-190`
- **O que está errado:**
  - Uma data gravada como número serial do Excel (célula sem formato de data) vira texto, como `"45231"`, ou `None`.
  - Uma data em `MM/DD/AAAA` é lida como `DD/MM`. `03/04/2026` vira 3 de abril, sem nenhum aviso.
- **A confirmar:** depende do formato real das exportações do Oracle e do Endpoint.
- **Correção pontual:** converter o serial do Excel com `openpyxl.utils.datetime.from_excel` quando a coluna for de data. Recusar ou registrar datas ambíguas.

#### B8. Histórico de transferências cortado em 500 registros

- **Local:** `routers/transfer_history.py:16` e `:123`
- **O que está errado:** o histórico guarda só os 500 registros mais novos, e isso não aparece no README nem no manual. O registro também depende de o front-end chamar um `POST` separado depois de gerar a planilha, então o back-end confia no cliente para a auditoria.
- **Correção pontual:** documentar o limite ou arquivar os excedentes. Opcionalmente, gravar o histórico na mesma rota que gera a planilha.

#### B9. Revisões de anotação nunca são removidas

- **Local:** `domains/history_annotations.py:116-147` e `:365-417`
- **O que está errado:** cada edição cria um arquivo novo e imutável na pasta compartilhada (OneDrive), e cada listagem faz `glob` e `stat` de todos eles.
- **Efeito:** crescimento sem limite. Pequeno hoje, mas aumenta com o tempo.
- **Correção pontual:** compactar as revisões de eventos já removidos pela retenção.

#### B10. Dependências de desenvolvimento e documentação desatualizada

- **Local:** `requirements-dev.txt:1-4`
- **Dependências:** as dependências transitivas de `httpx` e `mypy` (`httpcore`, `certifi`, `mypy_extensions`, `pathspec`) não estão fixadas, e não há hashes. O runtime em `requirements.txt` está todo fixado, e o `pip-audit` não achou vulnerabilidade.
- **Documentação desatualizada:**
  - `docs/desenvolvimento/correcao_ci_ui_browser.md:34-56` ainda descreve o piloto Supabase/PostgreSQL e `scripts/check_hosted_security.py`, que não existe mais.
  - `data/state/entrada_chamados/README.md` cita o "backend PostgreSQL".
- **Supabase:** não existe código Supabase/PostgreSQL no back-end atual. Busquei `supabase`, `postgres`, `psycopg` e `asyncpg` em `*.py`. Por isso não há chave, RLS ou divergência entre modos a avaliar.
- **Correção pontual:** fixar as dependências transitivas de desenvolvimento e marcar os documentos como históricos.

---

## 3. O que foi e o que não foi verificado

### Verificado

- **Leitura dirigida de:**
  - `main.py`: rotas raiz, `/bootstrap`, lifespan, filas, retenção e wiring da atualização;
  - `security/`: os quatro módulos;
  - `core/integrity.py`: locks, transação, recuperação e serialização de XLSX;
  - `core/config.py` e `core/logging_setup.py`;
  - `domains/inventory_inbox.py`, `ticket_inbox.py`, `entra_inbox.py`, `inventory_update.py` (fluxo de commit), `ticket_import.py`, `history_annotations.py`, `uploaded_workbooks.py`, `inventory_state.py` (leitura e CNPJ), `regras_negocio.py`, `ticket_reconciliation.py` (datas), `inventory_comparison.py` (datas), `pacote_local.py` (validação do ZIP e restauração), `chrome_automation.py` (início, capturas e logs), `outlook_mail.py` com o `.ps1` (entrada só por stdin), `sebrae_finalizacao.anexar_pdf` e `equipment_export.py` (escrita de apelido);
  - os scripts `prepare_*`, `process_*` e a trava e a importação de `automacao_rotinas_chrome.py`;
  - as rotas de download e upload.
- **Testes executados**, numa cópia do repositório em `/tmp/simpress-run`, com venv própria e `requirements-dev.txt`, Python 3.13:
  - `tests/run_tests.py`: 4.336 testes em 156 s, 12 falhas e 12 pulados;
  - as 12 falhas são de ambiente: a cópia sem `.git` faz `git check-ignore` e `git tag` falharem em `test_check_update_e2e`, `test_regional_representatives`, `test_json_corrompido`, `test_automation_accounts`, `test_origin_contact` e `test_cliente_config`;
  - os pulados precisam de Chromium do Playwright ou de junções NTFS.
- **Experimentos próprios** (scripts em `/tmp`, fora do repositório):
  - leitura de célula `#N/A` pelo openpyxl e pelo normalizador (M3);
  - corrida da trava órfã (M1).
- **`pip-audit`** em `requirements-dev.txt`, com consulta ao PyPI: nenhuma vulnerabilidade conhecida.
- **Varredura de segredos:** nenhuma chave real no repositório. Os e-mails encontrados são fictícios ou exemplos. O achado 4 da auditoria de 13/11 (contas fixas no código) está corrigido: `core/config.py:116-130` lê `config/contas_automacao.json` ou variáveis de ambiente.
- **Pontos que conferi e estão bons:**
  - não há `CORSMiddleware`, e Origin, Host e `Sec-Fetch-Site` são conferidos;
  - `/docs` vem desligado por padrão;
  - `subprocess` sempre recebe lista de argumentos, sem `shell=True`;
  - capturas e logs só são servidos de dentro da pasta deles;
  - o ZIP do Pacote local recusa caminho inseguro, link, criptografia e nome duplicado;
  - limite de corpo por rota e tempo máximo de inatividade no envio;
  - escrita atômica com diário;
  - fórmulas exportadas ficam como texto;
  - logs sem mensagem de exceção e com rotação.

### Não verificado ou não coberto

- Os testes de interface (`npm run verify` e `npm run test:ui:e2e`) e os testes com Chrome real: faltam Chromium e Windows aqui.
- Comportamento específico do Windows (`msvcrt.locking`, junções, OneDrive real e bloqueio de arquivo), lido no código mas não executado.
- `scripts/sebrae_softexpert.py`, `sebrae_fechar.py` e o fluxo SharePoint: lidos por amostragem. A lógica de "incerto, nunca clicar de novo" parece correta, mas não testei todas as transições.
- `domains/assistant_*` (Assistente e OpenRouter), `coverage`, `backups_regionais`, `lembretes`, `coleta_pecas`, `ux_*_browser` e `monthly_report`: só vistos por busca de padrões.
- O formato real das exportações (Oracle, UX e Endpoint), que decide se M4 e B7 acontecem na prática.
- O front-end, exceto onde o back-end depende dele (`preview_token` e o registro do histórico de transferências).

### Lacunas de teste nas áreas de maior risco

- Nenhum teste com célula de erro do Excel (`#N/A`) em séries, apelidos, CNPJ ou chamados (M3).
- Nenhum teste da corrida na trava órfã da automação (M1). Os testes de trava cobrem só o caso sequencial.
- Nenhum teste de `OSError` na leitura do lote de inventário depois da reserva (M6), nem de falha ao gravar o `_resultado.json` (M5).
- Nenhum teste de lote automático concorrendo com o upload pela tela (M2).
- `test_acesso_rede.py` cobre o filtro de IP e de Host, mas não o reuso do token nem a amplitude de `is_private` (A1).
