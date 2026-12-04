> Documento histórico de 13 a 27/11/2026; caminhos citados podem não existir mais.

# Auditoria do backend: 13/11/2026

Terceira rodada sobre o backend, depois de [auditoria_backend_2026-10-15.md](auditoria_backend_2026-10-15.md) e da [auditoria técnica de 17/10/2026](../auditoria_tecnica_2026-10-17.md). Esta rodada é só de leitura: nenhum arquivo de código, dependência ou dado foi alterado.

## 1. Escopo, método e limites

- **Linha de base:** commit `5fbc124` (`main`, 13/11/2026).
- **Áreas revisadas:** `main.py`, `core/`, `domains/`, `routers/`, `security/`, os scripts maiores de `scripts/`, `scripts/verify.cjs`, `.github/workflows/ci.yml`, `package.json` e os documentos de arquitetura.
- **Método:**
  - leitura dirigida dos módulos citados;
  - busca por padrões (`grep`) e métricas por AST (tamanho de funções, `except Exception` sem log nem `raise`, chamadas bloqueantes dentro de `async def`), com um script local que não foi versionado;
  - releitura, no código atual, de cada item pendente das auditorias de 15/10 e 17/10.
- **Não verificado nesta rodada:**
  - `npm run test:ui:e2e`;
  - `npm audit` e `pip-audit` (vulnerabilidades de dependências);
  - o comportamento com uma pasta do OneDrive real;
  - os testes próprios de `motor_ia/`;
  - o corpo completo de alguns helpers de `routers/sebrae_dashboard.py` e de `build_readiness_report`, lidos só por amostragem;
  - a comparação rota a rota com `docs/arquitetura/CONTRATOS_API_BACKEND.md` (item N9).

## 2. Resumo

O backend está mais saudável do que em 17/10:

- `main.py` caiu de 3.356 para 2.454 linhas.
- O código passou a remover os temporários órfãos do histórico.
- O normalizador de rótulos é único.
- A camada de domínio não usa mais `HTTPException`.
- Toda chamada a `/api/` passou a exigir o cookie da sessão local.

Há uma falha alta confirmada (achado 4): o repositório no GitHub é público, e o código e alguns documentos versionados trazem e-mails corporativos, um login pessoal e o endereço do OneDrive pessoal de outra pessoa. Não há falha crítica. Os demais pontos são estruturais:

- um módulo de domínio voltou a importar routers;
- três fábricas de router concentram de 549 a 998 linhas cada;
- 29 blocos `except Exception` não registram nada;
- os scripts maiores, que tocam sistemas externos, ficam fora do mypy;
- a CI não roda em PR que só mexe em documentação.

## 3. Situação dos itens anteriores

| Item | Situação em 13/11 | Evidência |
| --- | --- | --- |
| N1 Temporários órfãos do histórico | Corrigido no código | `core/integrity.py:428-441` e `scripts/cleanup_local_temps.py` removem os órfãos (commit `23136ee`); o `logger.warning` só aparece quando a remoção falha. Não observado em uso real. |
| N2 Normalizador de rótulos duplicado | Resolvido | `domains/history_export.py:10` importa `_comparison_source_text_for_display` de `domains/inventory_comparison.py`; não há segunda cópia. |
| N3 `HTTPException` em `domains/` | Resolvido | Nenhum uso; resta só uma menção em docstring (`domains/ticket_import.py:6`). Os erros de domínio ficam em `core/errors.py`. |
| N4 / B10 `main.py` monolítico | Parcial | 2.454 linhas (eram 3.356). Parte da lógica migrou para as fábricas de router, que cresceram (achado 3 abaixo). |
| N5 Exportação sem as variantes de rótulo | Resolvido | A exportação usa o mesmo normalizador da tela (ver N2). |
| N6 Listas fixas na CI | Resolvido | `scripts/verify.cjs` varre `tests/frontend/test_*.cjs` e faz `node --check` por varredura. |
| N7 / M3 Custo do parse perto do teto | Parcial | Limites recalibrados: `MAX_XLSX_UNCOMPRESSED_BYTES = 192 MB` (`core/config.py:62`) e `MAX_XLSX_WORKSHEETS = 128` (`:64`), com um parse por vez (`MAX_CONCURRENT_WORKBOOK_PARSERS = 1`, `:51`). Ler só a aba e as colunas usadas continua pendente. |
| N8 `[object Object]` nos erros do front | Resolvido | `static/js/shared/api-errors.js` centraliza a leitura do `detail`; o padrão `new Error(data.detail)` não aparece mais em `static/js`. |
| N9 Contrato da API desatualizado | Não reconferido | `main.py` e `routers/` têm 175 decoradores de rota; a comparação rota a rota com `docs/arquitetura/CONTRATOS_API_BACKEND.md` não foi refeita nesta rodada. |
| N10 Wiring por dicionários e imports entre camadas | Resolvido em parte | O wiring por `_exports` saiu, mas ainda há imports de funções privadas e um domínio que importa routers (achado 1). |
| N11 Restos no repositório | Resolvido | `persistence/` e `Backup_Banco/` não existem mais. Sobra nova: achado 9. |
| N12 Tipagem incompleta | Parcial | O mypy estrito cobre `core/`, `domains/` e `security/`; `routers/` e `main.py` ficam no modo gradual; os scripts maiores, fora (achado 5). |
| M1, M2, B1 a B4, B6, B8, B9 (15/10) | Seguem resolvidos | Situação da seção 7 de 15/10 reconferida no código atual. |
| B5 (15/10) | Aceito | Sem mudança. |
| B7 (15/10) Dados pessoais no código | Parcial | O contato da retirada saiu do código (`core/config.py:102-105`: variáveis `SIMPRESS_TRANSFER_ORIGIN_*` ou `config/contato_origem.json`, ignorado pelo Git). Os e-mails das contas de login e de envio, o login padrão do Endpoint Central e a URL da pasta do Dashboard continuam fixos (achado 4). |
| Passo 6 do roteiro (anotações) | Resolvido | `AnnotationReadError` separa "ilegível" de "inválido" (`domains/history_annotations.py:332`) e `_load_cache` guarda a listagem por tamanho e `mtime_ns` (`:339`). |
| Passo 7 do roteiro (prontidão sem lock global) | Resolvido | `domains/readiness.py:3` lê sem o lock `.atomic-transactions`, com cache por assinatura de arquivos. |
| 409 para `FileBusyError` | Confirmado | `security/local_requests.py:381` converte a exceção em 409 nas rotas sem mapeamento próprio. |

## 4. Métricas (código de produção)

Contagem feita em `main.py`, `core/`, `domains/`, `routers/` e `security/`.

| Medida | Valor |
| --- | --- |
| Funções e métodos | 2.374, dos quais 40 passam de 100 linhas |
| Maiores funções | `create_sebrae_dashboard_router` 998 linhas (`routers/sebrae_dashboard.py:176`), `create_inventory_history_router` 798, `create_operations_router` 549, `load_database_unlocked` 358 (`domains/inventory_state.py:229`), `build_history_export_workbook` 334, `comparison_history_for_display` 316, `LocalRequests.__call__` 250 |
| `except Exception` | 125 pela AST (126 por busca de texto); 29 sem log nem `raise` |
| Anotações no estilo antigo (`Dict[`, `List[`, `Optional[`) | 1.995 linhas, contra 48 com `X \| None` |
| `global` / `type: ignore` / `TODO` | 17 / 10 / 0 |
| `print(` / `except:` sem tipo / E/S bloqueante dentro de `async def` | 0 / 0 / 0 |

## 5. Achados

Gravidade: alta, média ou baixa, pelo impacto se o problema se manifestar. Certeza: confirmado (visto no código) ou provável.

### 5.1 Confirmados

**1. Domínio importa routers (regressão de camadas).** Média, confirmado.
- Evidência: `domains/assistant_api.py:37-38` importa `routers.local_setup` e `routers.transfers`. Em 17/10 nenhum módulo de `domains/` dependia de `routers/`.
- `domains/` também carrega `scripts/` por `import_module` (`domains/endpoint_lookup.py:14-15`, `domains/ux_chamados_browser.py:13` e `domains/chrome_ocioso.py:75`), o que liga a camada de domínio às rotinas do Chrome de automação.
- Também: `routers/inventory_history.py:13` importa `_history_display_files` e `routers/operations.py:43` importa `_serial_key`, funções privadas de outros módulos.
- Impacto: mudar uma rota pode quebrar o Assistente (F9); cria risco de import circular.
- Solução: mover para `domains/` as funções que o Assistente usa desses routers e tornar públicas (sem `_`) as funções importadas de fora.
- Resolvido para o Assistente em 26/11/2026 (commit `5d374b4`; conferido em 27/11/2026): `domains/assistant_api.py` não importa mais `routers/` (importa `domains.local_setup`; `domains.transfers` hoje é importado por `domains/assistant_validacao.py`). Grep em `domains/` por `from routers`/`import routers` não achou nada. Os outros pontos do achado (`routers/inventory_history.py` e `routers/operations.py`) continuam abertos.

**2. Exceções engolidas sem registro.** Média, confirmado.
- Evidência:
  - `routers/sebrae_dashboard.py:259`, `:823`, `:1019` e `:1078` engolem a exceção sem log (valor padrão, `return`, valor alternativo e `pass`, respectivamente), todos com `noqa: BLE001`;
  - `domains/endpoint_lookup.py` tem nove fallbacks sem log (`:27`, `:36`, `:100`, `:212`, `:328`, `:346`, `:396`, `:404` e `:448`);
  - os módulos `domains/ux_*` repetem o padrão.
- Impacto: uma falha real na importação do Dashboard ou numa consulta ao Endpoint some sem rastro, e o diagnóstico depende de reproduzir o erro.
- Solução: `logger.debug` (ou `warning`, quando muda o resultado) com o tipo da exceção, sem mensagem nem dado pessoal, como `core/logging_setup.py` já faz. Nos fallbacks do Playwright, um `debug` basta.
- Resolvido em parte em 26/11/2026 (PARCIAL): logados, só com o tipo da exceção, os pontos de `domains/endpoint_lookup.py`, `domains/ux_chamados.py` e 3 de `routers/sebrae_dashboard.py`. Também em 26/11/2026: `domains/ux_ticket.py` (2 fechamentos de aba em `debug`; o envio que fica "incerto" em `warning`), `domains/ux_ticket_browser.py` (2 em `debug`) e `domains/ux_chamados_browser.py` (2 em `debug`). Continua silencioso só `routers/sebrae_dashboard.py:225` (era `:384` antes da 1ª etapa do achado 3), que fica para depois da extração desse router para `domains/`.

**3. Fábricas de router gigantes.** Média, confirmado.
- Evidência: `create_sebrae_dashboard_router` com 998 linhas, `create_inventory_history_router` com 798 e `create_operations_router` com 549 (seção 4).
- Impacto: as funções internas não são testáveis isoladamente, e toda mudança no Sebrae (F5) mexe num bloco de quase mil linhas. É a continuação natural do passo 10, que tirou peso do `main.py` mas o levou para as rotas.
- Solução: extrair para `domains/` a lógica que não depende de HTTP, como já foi feito com `domains/history_restore.py`, e deixar na fábrica só a validação do payload e a conversão de erros.
- Resolvido em parte em 26/11/2026 (PARCIAL, 1ª etapa): o estado da tela F5 (`GET /api/sebrae/novos`), os leitores compartilhados (relatório, índice do Endpoint, leitura dos antigos) e `SebraeDashboardServices` foram para `domains/sebrae_dashboard_tela.py`. `create_sebrae_dashboard_router` caiu de 1.236 linhas (tinha 998 na medição de 13/11 e cresceu depois) para 983 (`routers/sebrae_dashboard.py:175`). Faltavam a importação, a gravação (`_gravar_atualizacao`, `_linhas_novas`, `_edicoes`) e a finalização (`_finalizar_marcados`, `_disparar`).
- Resolvido em parte em 27/11/2026 (PARCIAL, 2ª etapa): a importação do Dashboard (`POST /api/sebrae/dashboard`: classificação da saída pendente, arquivo de encerrados, marcas de OS, cópia importada, senhas encerradas, chaves de linha, histórico e índice de categoria) foi para `domains/sebrae_dashboard_importacao.py`. No router ficaram a validação do upload e a closure `_importar_bloqueado`, com a trava `sebrae_dashboard_base.guard` e a recusa com rotina `fechar`/`enviar` em andamento; ela chama `importacao.importar`. `create_sebrae_dashboard_router` caiu de 992 linhas (cresceu de 983 com os PRs de Sebrae entre as etapas) para 787 (`routers/sebrae_dashboard.py:168`). Falta a 3ª etapa: gravação (`_gravar_atualizacao`, `_linhas_novas`, `_edicoes`) e finalização/rotinas (`_finalizar_marcados`, `_disparar`, `_congelar_os_vinculada`).
- Resolvido em parte em 27/11/2026 (PARCIAL, 3ª etapa, gravação): a montagem e a gravação da cópia atualizada do Dashboard (`POST /api/sebrae/dashboard/atualizar` e a gravação dos campos manuais em `POST /api/sebrae/finalizar-softexpert`: linhas novas, edições dos antigos, descrições editadas, confirmação de "finalizado por outro técnico", reaplicação das datas de encerramento e a escrita em `sebrae_dashboard_saida`) foi para `domains/sebrae_dashboard_atualizacao.py` (`gravar_atualizacao`, `linhas_novas`, `edicoes_validadas`, `descricoes_editadas_dos_antigos`, `reaplicar_encerramentos`, `tem_encerramento`, `exigir_outro_tecnico`, `falta_encerramento`). O payload Pydantic ficou no router, que passa os chamados como dicts (`model_dump()`) por um wrapper fino `_gravar_atualizacao`. `create_sebrae_dashboard_router` caiu de 787 para 618 linhas (`routers/sebrae_dashboard.py:169`). Falta a finalização/rotinas (`_finalizar_marcados`, `_encerramentos_manuais`, `_disparar`, `_exigir_rotina_livre`, `_rotina_em_andamento`, `_exigir_sem_finalizacao`, `_congelar_os_vinculada`, `_iniciar_envio`, `_enviar_apos_atualizar`, `_encerramento_do_pedido`), separada para o próximo PR por tocar o disparo da rotina `fechar` (irreversível).
- Resolvido em parte em 27/11/2026 (PARCIAL, 3ª etapa, finalização/rotinas): a finalização e as rotinas `fechar`/`enviar` foram para `domains/sebrae_dashboard_rotinas.py` (`finalizar_marcados`, `encerramentos_manuais`, `disparar`, `exigir_rotina_livre`, `rotina_em_andamento`, `exigir_sem_finalizacao`, `congelar_os_vinculada`, `iniciar_envio`, `enviar_apos_atualizar`, `encerramento_do_pedido`, `fechar_inativo` e `base_guard`), sem mudar comportamento: a trava de `disparar` (guarda da base, envio e job, nessa ordem) e as mensagens são as mesmas. No router ficaram `_exigir_versao`, `_exigir_finalizavel`, `_descricao_original`, `_com_titulo_e_solicitante`, `_nomes_*`, `_pasta_estado`, `_base_guard` (agora só chama `rotinas.base_guard`), `_gravar_atualizacao`, a closure `_importar_bloqueado` e os corpos de `desfazer_outro_tecnico` e `recuperar_envio`. `create_sebrae_dashboard_router` caiu de 618 para 449 linhas (`routers/sebrae_dashboard.py:170`). Meta remanescente: fábrica só com HTTP (validação do payload, chamada ao domínio e resposta).
- Andamento (26/11/2026): `create_operations_router` caiu de 568 para 454 linhas. A leitura e a chave dos vínculos manuais de OS e a mescla dos vínculos derivados foram para `domains/sebrae_vinculos.py`, as versões exibidas com cache para `domains/ticket_reporting.py`, e a gravação da anotação da linha do tempo e a seleção da exportação para `domains/ticket_import.py`. O router traduz o `DomainError` delas para `HTTPException`. Os logs (inclusive o da falha ao enfileirar a anotação), o `build_ticket_workbook` e a resposta de arquivo ficaram no router.
- Andamento (26/11/2026): `create_inventory_history_router` caiu de 798 para 136 linhas; a lógica de anotações, listagem, apelido manual e exclusão foi para `domains/history_comparisons.py`, e a fábrica ficou com validação, chamada ao domínio, resposta HTTP e tradução de `HistoryComparisonError` em `HTTPException`.

**4. E-mails, login padrão e URL de OneDrive pessoal fixos no código.** Alta, confirmado (o repositório no GitHub é público).
- Evidência (os valores não são repetidos aqui):
  - padrões de `SIMPRESS_DASHBOARD_EMAIL` e `SIMPRESS_SOFTEXPERT_EMAIL` em `scripts/automacao_rotinas_chrome.py:82-83`;
  - padrão de `SIMPRESS_ENDPOINT_USUARIO` com um login pessoal em `scripts/automacao_rotinas_chrome.py:71`;
  - `DASHBOARD_PASTA_URL` em `scripts/automacao_rotinas_chrome.py:74-77` aponta para o OneDrive pessoal de outra pessoa, sem variável de ambiente;
  - `CONTAS_REMETENTE` em `domains/outlook_mail.py:38-39`;
  - os mesmos endereços aparecem em testes e em `docs/operacao/automacao-chrome.md`, `docs/operacao/prompt-sincronizacao-chamados-sebrae.md`, `docs/planos/email-outlook-modelos.md` e `docs/guias/manual_usuario.md:158`. O `README.md` deixou de citar um deles nesta rodada.
- Impacto: dado pessoal versionado num repositório público, contra a regra de LGPD do projeto. Tirar os valores do código não os tira do histórico do Git. Também prende a rotina a pessoas específicas: outro operador precisa definir as variáveis, e a lista de remetentes do Outlook e a pasta do Dashboard não têm variável.
- Solução: o mesmo caminho do contato da retirada (B7): variável de ambiente ou arquivo local em `config/` ignorado pelo Git, com exemplo versionado, e padrão vazio no código. Trocar nos testes e nos docs por endereços fictícios. É decisão do responsável, porque muda o comportamento de quem não definir nada. Tornar o repositório privado ou reescrever o histórico também é decisão do responsável.

**5. Scripts grandes fora do mypy.** Baixa, confirmado.
- Evidência (`scripts/verify.cjs:86-98`): o mypy gradual cobre `core/`, `domains/`, `routers/`, `security/`, `main.py` e três scripts; o estrito (`--disallow-untyped-defs`) só `core/`, `domains/` e `security/`. Ficam fora do mypy (só passam pelo `compileall`) `automacao_rotinas_chrome.py` (2.759 linhas), `sebrae_softexpert.py` (1.816), `sebrae_excel.py` (922) e `verificar_usuarios_endpoint.py` (760), que tocam sistemas externos.
- Impacto: erros de tipo nas rotinas do Chrome de automação só aparecem em execução, em geral diante do sistema externo.
- Solução: incluir esses scripts no modo gradual; depois levar `routers/` ao modo estrito.
- Resolvido em parte em 27/11/2026 (PARCIAL): `automacao_rotinas_chrome.py`, `sebrae_softexpert.py` e `verificar_usuarios_endpoint.py` entraram no mypy gradual (`MYPY_TARGETS` em `scripts/verify.cjs`), só com anotações, `cast` e `Sequence`, sem mudar comportamento; pelos imports, `sebrae_fechar.py`, `sebrae_leitura.py`, `staged_computers_endpoint.py` e `avisos_windows.py` também passam a ser conferidos. `sebrae_excel.py` não existe mais (removido no commit `5ad4dc4`). Ficam dois `# type: ignore[misc]` em `sebrae_softexpert.py` (`SoftExpertErro` e `EtapaInstavelSX`): a classe base vem de `_rotinas()` para usar a cópia do `__main__`, e torná-la estática mudaria a classe de erro. Falta levar `routers/` ao modo estrito.

**6. CI não roda em PR só de documentação.** Baixa, confirmado.
- Evidência: `.github/workflows/ci.yml` tem `paths-ignore: ["docs/**", "**/*.md"]`, mas `tests/test_project_layout.py:67-78` confere os links relativos do `README.md` e de `docs/**/*.md`.
- Impacto: um link quebrado num PR só de docs passa sem aviso e quebra a CI do PR seguinte.
- Solução: tirar o `paths-ignore` ou criar um job leve que rode só `test_project_layout` quando mudarem `.md`.
- Resolvido em 26/11/2026: `.github/workflows/docs.yml` roda o teste de links (e o de tamanho das regras) quando mudam docs ou `.md`.

**7. `motor_ia/` fora da verificação.** Baixa, confirmado.
- Evidência: o pipeline tem testes em `motor_ia/tests/`, mas nem `npm run verify` nem a CI os executam, e nenhum módulo do servidor importa `motor_ia`.
- Impacto: o código pode deixar de funcionar sem que ninguém perceba.
- Solução: incluir os testes no verify ou criar um `README.md` na pasta dizendo que é experimental e não mantido.
- Destino decidido em 26/11/2026: `motor_ia/` fica como experimental isolado, fora do `npm run verify` e da CI; remoção só a pedido do usuário.
- Atualização em 27/11/2026: pasta `motor_ia/` removida a pedido do usuário.

**8. Documento de locks cita módulo que não existe.** Baixa, confirmado.
- Evidência: `docs/arquitetura/auditoria_backend/hierarquia_de_locks.md:13` cita `_equipment_search_index_lock` em `persistence/postgres.py`, removido com o piloto de banco.
- Solução: atualizar a linha para o lock atual ou removê-la.
- Resolvido em 26/11/2026: referência a `persistence/postgres.py` removida do doc de locks.

**9. Script sem uso.** Baixa, confirmado.
- Evidência: `scripts/_replace_sidebar.py` vem de um único commit (`baf17f0`) e nada o referencia.
- Solução: remover, depois de confirmar que não é usado à mão.
- Resolvido em 26/11/2026: removido.

**10. Dependência sem versão exata.** Baixa, confirmado.
- Evidência: `package.json` declara `typescript` como `^6.0.3`; as demais dependências têm versão exata.
- Solução: fixar `6.0.3`.
- Resolvido em 26/11/2026: `typescript` fixado em `6.0.3` no `package.json` e no lock.

**11. Link de documentação que dá 404.** Baixa, confirmado.
- Evidência: `iniciar_servidor.bat:95` mostra o endereço `/docs`, que responde 404 sem `SIMPRESS_ENABLE_DOCS=1`.
- Solução: mostrar o link só quando a variável estiver ligada.
- Resolvido em 26/11/2026: `iniciar_servidor.bat` só mostra `/docs` com `SIMPRESS_ENABLE_DOCS=1`.

**12. `domains/assistant_api.py` concentrado numa classe.** Média, confirmado.
- Evidência: `domains/assistant_api.py` tinha 3.022 linhas, ~2.140 delas na classe `SimpressApi`.
- Andamento (27/11/2026, PARCIAL, 1ª etapa): transporte e validadores saíram para `domains/assistant_transporte.py` e `domains/assistant_validacao.py`; o arquivo caiu para 2.729 linhas e segue reexportando esses nomes (fachada). O teste `tests/test_assistant_contrato_modelo.py` fixa a lista de ferramentas (hash), os schemas, o `SYSTEM_PROMPT`, `montar_prompt` e as assinaturas públicas de `SimpressApi`.
- Andamento (27/11/2026, PARCIAL, 2ª etapa): 16 métodos do Sebrae/F5 (11 ferramentas de `chamados_novos_sebrae` a `editar_descricao_chamado_sebrae`, mais `resumo_sebrae` e `historico_sebrae`; os 3 `chamado_para_*` que montam o cartão; e 2 privados) saíram para o mixin `SebraeMixin` em `domains/assistant_api_sebrae.py`, e os auxiliares usados pelo mixin e pela classe para `domains/assistant_api_comum.py` (módulo folha, reexportado). `SimpressApi(SebraeMixin)` em `domains/assistant_api.py` caiu para ~1.700 linhas (arquivo com 2.117); nenhum nome se repete entre o mixin e a classe, e os hashes de `tests/test_assistant_contrato_modelo.py` não mudaram.
- Andamento (27/11/2026, PARCIAL, 3ª etapa): 22 métodos de leitura de histórico e comparação (`consultar_ultima_comparacao`, `consultar_historico_comparacao`, `_linhas_anotaveis`, `listar_anotacoes_historico`, `linha_historico`, `evento_linha_do_tempo`, `listar_divergencias_localidade`, `consultar_divergencia_localidade`, `listar_secao_comparacao`, `explicar_divergencia`, `listar_transferencias`, `listar_historico_alteracoes`, `listar_apelidos_modificados`, `evolucao_atualizacoes`, `comparar_periodos`, `listar_eventos_comparacao`, `evento_comparacao`, `evento_alteracao`, `_removidos_endpoint`, `listar_hostnames_removidos`, `hostname_removido`, `divergencia_apelido_manual`) saíram para o mixin `HistoricoMixin` em `domains/assistant_api_historico.py` (módulo folha), junto com as constantes e funções de módulo usadas só por eles; `_rotular_item` e `_exemplo_comparacao` seguem reexportadas pela fachada. `sanitizar_equipamento` e `e_macbook` foram para `domains/assistant_api_comum.py` (reexportadas). `SimpressApi(SebraeMixin, HistoricoMixin)` em `domains/assistant_api.py` caiu para 1.444 linhas (eram ~1.700 após a 2ª etapa); `domains/assistant_api_historico.py` tem 683. Nenhum nome se repete entre a classe e os mixins, os corpos são idênticos (comparação AST) e os hashes de `tests/test_assistant_contrato_modelo.py` não mudaram. Ficaram na classe: `previa_restauracao` (par de `restaurar_comparacao`, compartilha `_tokens_restauracao`), todas as escritas, e `historico_chamados`, `snapshot_chamados` e `evolucao_chamados` (histórico de chamados/OS, outro tema); e representantes, cobertura e backups (próxima etapa, não coube no limite de ~1000 linhas desta).
- Andamento (27/11/2026, PARCIAL, 4ª etapa): 6 métodos de leitura regional (`_representantes_salvos`, `representante_regional_atual`, `ver_representantes_regionais`, `listar_cobertura`, `listar_backups_regionais` e `montar_alteracao_representante`, que só monta o cartão) saíram para o mixin `RegionaisMixin` em `domains/assistant_api_regionais.py` (módulo folha, 202 linhas). `SimpressApi(SebraeMixin, HistoricoMixin, RegionaisMixin)` em `domains/assistant_api.py` caiu para 1.269 linhas. Corpos idênticos (comparação AST), `dir(SimpressApi)` igual ao da main e hashes de `tests/test_assistant_contrato_modelo.py` inalterados. Novo `tests/test_assistant_api_mixins.py` garante que nenhum mixin importa a fachada nem outro mixin e que nenhum nome se repete entre a classe e os mixins. Ficaram na classe: `alterar_`/`restaurar_representante_regional` (escritas) e `listar_nomes_representantes` (alimenta a máscara, junto com os outros `listar_nomes_*`).
- Andamento (27/11/2026, 5ª e última etapa): 19 métodos de automação saíram para o mixin `AutomacaoMixin` em `domains/assistant_api_automacao.py` (módulo folha, 487 linhas): chamado UX (`preparar_`, `cancelar_` e `enviar_chamado_ux`), agendamento do Dashboard (`consultar_`/`definir_agendamento_dashboard`), rotinas do Chrome (`consultar_status_automacao`, `listar_historico_automacao`, `resultado_ultima_automacao`, `log_execucao_automacao`, `executar_automacao`, `cancelar_automacao`), SoftExpert (`ler_chamados_antigos_softexpert`, `finalizar_chamado_softexpert`), restauração (`previa_restauracao`, `restaurar_comparacao`) e histórico de importações de chamados (`historico_chamados`, `snapshot_chamados`, `evolucao_chamados`, `excluir_chamados_antigos`), junto com as 13 constantes e funções de módulo usadas só por eles (`ROTINAS_VALIDAS` e `MOTIVOS_AUTOMACAO` seguem reexportadas pela fachada). `SimpressApi(SebraeMixin, HistoricoMixin, RegionaisMixin, AutomacaoMixin)` em `domains/assistant_api.py` caiu para 828 linhas (eram 1.269). Corpos idênticos (comparação AST), `dir(SimpressApi)` igual ao da main e hashes de `tests/test_assistant_contrato_modelo.py` inalterados; `tests/test_assistant_api_mixins.py` passa a exigir 4 mixins.
- Situação: divisão concluída. Ficam na classe o encanamento (`__init__`, `_chamar`, `_erro_http`, `_leitura`, `_acao`, `_evento_simples`, `gravar_`/`recolher_leituras`, `ler_rota`, `ultimo_evento`), o Endpoint (`consultar_endpoint`, `abrir_controle_remoto`, `abrir_powershell_endpoint`), as consultas gerais (equipamento, catálogo, `listar_nomes_*`, totais, chamados abertos, painel, `obter_prontidao`, `obter_saude_local`, pendências, `linha_do_tempo_chamados`, `obter_relatorio_mensal`, vínculos e observações de OS, unidades, usuários, `total_importacoes_chamados`) e as escritas do cadastro e do histórico (apelido, usuário, unidade, vínculo de OS, contato de origem, representante regional, decisão de pendência, anotações, desfazer apelido, `excluir_evento_alteracao`, `excluir_comparacao`, hostnames removidos, transferência, apelido manual, nome da pessoa, `recarregar_base`).

### 5.2 Melhorias (sem falha)

- **Tipagem moderna:** trocar `Dict`, `List` e `Optional` por `dict`, `list` e `X | None` aos poucos, junto com mudanças no mesmo arquivo; ferramentas como `ruff --select UP` fazem isso de forma mecânica.
- **Estado global:** os 17 `global` e os 10 `type: ignore` merecem revisão no passo de tipagem (não foram analisados um a um nesta rodada).
- **Funções longas de domínio:** `load_database_unlocked` (358 linhas) e `comparison_history_for_display` (316) são as próximas candidatas a divisão, com testes de caracterização antes.

### 5.3 Pontos positivos de segurança (conferidos)

- Segredo da sessão local gerado com `secrets.token_urlsafe(32)` a cada início e comparado com `hmac.compare_digest` (`security/sessao_local.py`).
- Cookie `HttpOnly` e `SameSite=Strict`; sem cookie, 401; `Sec-Fetch-Site` de outro site, 403.
- Assistente: chave guardada com `repr=False`, máscara LGPD aplicada antes do envio, timeout de 60 s, três tentativas para 408, 429, 500, 502, 503 e 504 (`domains/assistant_openrouter.py:54`), e logs sem prompt nem resposta.
- Limite por minuto nas rotas que gastam créditos ou abrem o Chrome (`security/limite_taxa.py`).

## 6. Roteiro sugerido

Ordem por custo e risco. Cada passo é uma mudança pequena, com teste.

1. Achado 4 (alta): e-mails, login padrão e URL da pasta do Dashboard para configuração local, depois da decisão do responsável sobre o padrão e sobre o histórico do repositório público.
2. Achados 8, 9, 10 e 11 (limpeza; minutos cada).
3. Achado 2: log nos `except Exception` silenciosos de `routers/sebrae_dashboard.py` e `domains/endpoint_lookup.py`.
4. Achado 1: tirar de `domains/assistant_api.py` a dependência de `routers/` e tornar públicas as funções importadas.
5. Achado 6: CI também para PR só de documentação.
6. Achado 3: extrair a lógica de `create_sebrae_dashboard_router` para `domains/`, uma área por vez.
7. Achados 5 e 7: ampliar o mypy e decidir o destino de `motor_ia/`.
8. Pendência antiga N7/M3: ler só a aba e as colunas usadas, quando o inventário passar de uns 20 mil equipamentos.
