# Regras de `domains/`

Valem junto com o `AGENTS.md` da raiz; texto integral no doc de cada tema (seção "Regras movidas do AGENTS.md (10/11/2026)", quando houver).

## Sebrae e Chamados (F5) — doc `docs/operacao/sincronizar-chamados-sebrae.md`

- Chamado novo = `UTIC-AAAA-N` ausente da coluna C do Dashboard; o Dashboard só é gravado no arquivo gerado, nunca no Excel Online nem no SharePoint (`sebrae_dashboard*.py`).
- `Tabela3`: Q, T, U e V são fórmulas (nunca grave valor); W não se toca; C nunca é reescrita; campo em branco nunca apaga o existente; a E só muda por chave forte, vínculo manual, junta (`Manter as duas`, 04/12/2026) ou `limpar_e` (Remover numa OS sem relação, 18/11/2026) (`sebrae_dashboard_gravacao.py`).
- Senha do chamado (exceção de LGPD autorizada em 19/11/2026): só os valores omitidos, em `data/state/sebrae_credenciais.json`; tela só no clique em `Mostrar senha`, apagada ao finalizar ou quando a importação traz o chamado encerrado; nunca em log, Dashboard, histórico ou Assistente (`sebrae_credenciais.py`).
- Observação e destaque só em `data/state/sebrae_observacoes.json`, nunca em planilha, SharePoint ou SoftExpert (`sebrae_observacoes.py`).
- Finalizar é irreversível, só a pedido do usuário, um a um; descrição vazia é recusada antes de qualquer clique (`sebrae_finalizacao.py`).
- D `FINALIZADO` de chamado na última leitura da fila do SoftExpert: 409 salvo `forcar_finalizacao: true` (registrado sem dado pessoal; o Assistente nunca força); só a `fechar` grava D/R após `ok` (03/12/2026, `sebrae_fila_aberta.py`). Só no Dashboard: R mantido, PDF só no desligamento (05/12/2026).
- Sugestão de A, B e J nunca é salva sozinha; IA opcional só com `SIMPRESS_SUGESTAO_IA=1` e texto mascarado (`sebrae_categoria*.py`).
- Chamado encerrado vai para `data/state/sebrae_chamados_encerrados.json` sem texto nem nome; falha ao gravar bloqueia a importação (`sebrae_arquivo.py`).

## OS (F6) — doc `docs/cockpit-prompts/07-chamados-operacional.md`

- Marca de OS finalizada é anotação em `data/state/os_marcas_finalizacao.json`; desfazer nunca reabre o chamado (`os_marcas_finalizacao.py`).
- Estado, KPIs, triagem, exportação e vínculo automático: `docs/cockpit-prompts/07-chamados-operacional.md`. Vínculo: prioridade manual > finalizacao > dashboard.
- Observação de OS só em `data/state/os_observacoes.json`, fora de busca, filtros e exportação (`os_observacoes.py`).
- Série sem OS vinculada some da aba OS (só a exibição); `envio_tecnico` e `dias_aberta` são calculados na leitura, nunca gravados (`ticket_reporting.py`).

## Assistente (F9) — doc `docs/cockpit-prompts/15-assistente.md`

- Cada ferramenta declara se consulta ou altera; toda alteração para no cartão de confirmação montado pelo programa, uma por turno (`assistant_tools.py`, `assistant_chat.py`).
- Máscara LGPD antes do envio ao modelo e no histórico (`assistant_lgpd.py`), salvo imagem e áudio, que só saem ao modelo e não são gravados (25/11/2026); `OPENROUTER_API_KEY` nunca vai ao front-end nem a logs.
- Mudança de funcionalidade mantém ferramentas, `SYSTEM_PROMPT` e testes do Assistente alinhados.

## Cadastro e Histórico — doc `docs/operacao/regras-cadastro-historico.md`

- Séries, contrato e CNPJ de faturamento vêm de `config/cliente.json` (`core/config.py`, `require_client_contract`); não os copie para o código. Rótulos do histórico só mudam na apresentação, sem regravar valores brutos (`history_*.py`).
- Anotações: id estável por evento, até 2.000 caracteres, reaplicadas só a linhas idênticas (`history_annotations.py`; doc `docs/operacao/ANOTACOES-HISTORICO.md`).

## Cobertura (F10) — doc `docs/cockpit-prompts/16-cobertura.md`

- Só lê o cadastro; grava em `data/state/operacao_cobertura*.json`; elegibilidade recalculada dentro de cada transação (`coverage.py`, `coverage_store.py`).

## Backups regionais (Resumo F3) — docs `docs/cockpit-prompts/05-resumo-kpis.md` e `docs/arquitetura/CONTRATOS_API_BACKEND.md`

- Cálculo, contagem e confirmações: `docs/cockpit-prompts/05-resumo-kpis.md` e `docs/arquitetura/CONTRATOS_API_BACKEND.md`; gravação só em `data/state/backups_regionais.json`, `usuario_ref` (hash) só nesse arquivo; `apelido` (pode ser nome de pessoa) só na tela local, nunca no Assistente, toast ou log.

## Transporte e representantes (F2) — doc `docs/arquitetura/CONTRATOS_API_BACKEND.md`

- Padrões e alterações: `docs/arquitetura/CONTRATOS_API_BACKEND.md`; o arquivo local com dados pessoais fica fora do Git, só mudanças por cidade vão ao config e PUT inválido não grava.

## E-mail por modelo (Outlook, Home F1) — doc `docs/cockpit-prompts/03-home-split-view.md`

- Modelo genérico e arquivo local são só leitura; valores não vão ao log. Escrita: `data/state/outlook_email_modelos.json` (`outlook_mail.py`) e, só durante o envio, anexos em pasta temporária (autorizado em 04/12/2026).
- Anexos (`outlook_anexos.py`, `routers/outlook_mail.py`): PDF, xlsx, xls, docx, doc, PNG e JPG; até 10 arquivos e 20 MB; valida extensão e conteúdo; recusa macro; pasta temporária apagada em `finally` e, na subida, as com mais de 1 h (`core/limpeza_temporarios.py`); log só `anexos=<n> bytes=<total>` e códigos. Falha de anexo (`anexo_falhou`) não abre nem envia. Anexos não persistem ao fechar a tela; o Assistente não anexa nem envia.
- Coleta de peças (F2) só abre o e-mail, nunca envia; Para/Cc/Mensagem digitados: validados no servidor (`origem: "coleta"`) e salvos só no modelo "Coleta de peças" (05/12/2026).
- Detalhes: `docs/cockpit-prompts/03-home-split-view.md`.

## UX (chamado e ticket) — doc `docs/operacao/automacao-chrome.md`

- Além do invariante da raiz: `BRM551RN1Y` responde 422 `SERIES_SEM_ENVIO_REAL`; descrição e solicitante nunca vão a log ou histórico (`ux_chamados.py`, `ux_ticket.py`); solicitante só de `data/state/ux_solicitante.json` (`SOLICITANTE_PADRAO` vazio) e, sem ele, o envio real é recusado antes do clique.
- Depois do clique em `Finalizar` ou `Enviar`, espere o número uma vez; timeout é `incerto` e nunca se repete.
