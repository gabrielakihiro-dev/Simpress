# Regras gerais para agentes (detalhe)

Regras movidas do `AGENTS.md` da raiz em 10/11/2026, sem alteração de texto. O resumo continua no `AGENTS.md`; aqui fica o detalhe.


## Regras movidas do AGENTS.md (10/11/2026)

Texto integral das seções que ficavam no `AGENTS.md` da raiz até 10/11/2026. O resumo e o índice continuam no `AGENTS.md`.

### Introdução do AGENTS.md antigo

> Texto histórico. Hoje a fonte das regras gerais é o `AGENTS.md` da raiz; as de domínio ficam nos `AGENTS.md` de pasta e nos docs do Índice. Seções citadas abaixo como "acima" (ex.: "Rótulos do Histórico de Planilhas", "Ticket de Atualização Cadastral no UX", `Assistente (OpenRouter)`) estão agora em `docs/operacao/regras-cadastro-historico.md`, `docs/operacao/automacao-chrome.md` e `docs/cockpit-prompts/15-assistente.md`.

Este arquivo é a fonte única das regras para agentes (Claude Code, Codex e Cursor). `CLAUDE.md` e `.cursor/rules/*.mdc` apenas apontam para cá; altere as regras somente aqui.

Vocabulário do domínio: consulte o `GLOSSARY.md` (definições; as regras continuam neste arquivo).

### Textos aprovados da interface

- A confirmação de exportação bem-sucedida usa o texto exato `Planilha Exportada com Sucesso!`, sem contagens ou explicações adicionais.
- Os nomes visíveis das fontes são `No Endpoint` e `na Simpress`, respeitando as variações definidas em "Rótulos do Histórico de Planilhas".
- Ao mudar um termo aprovado, propague-o para interface, validação e testes.
- Transporte (F2, 07/11/2026): o modal se chama `Alterar Endereço no UX` (planilha, botão `Alterar Endereço`) ou `Gerar ticket no UX` (botão `Transporte`, planilha anexada desde 09/12/2026; troca de 23/11/2026) e os botões de envio são `Simular preenchimento` e `Revisar e finalizar` (detalhes em "Ticket de Atualização Cadastral no UX").
- Pesquisa da Home sem resultado: o autocompletar mostra `Você quis dizer <usuário mais próximo>?` (campo `sugestao`); `Enter` na barra (`#input-serial`) ou `Buscar Equipamento` leva sempre à Home (F1) antes de pesquisar (04/11/2026, pedido do usuário); só navegação, sem escrita.
- Home (02/11/2026): com um só caractere na busca, mantenha `Digite ao menos 2 caracteres para filtrar a lista.` mesmo se uma resposta antiga chegar depois; `aria-selected` acompanha só o equipamento carregado. As ações `Sem acesso`/`Divergente` ficam em `#home-equipment-actions`; tudo é consulta/navegação, sem escrita em dados locais ou sistemas externos. Detalhes em `docs/cockpit-prompts/03-home-split-view.md`.
- Outlook, Home F1 (04/12/2026): confirmação do envio com anexos `Enviar agora, sem abrir no Outlook?`; arquivo recusado `Arquivo não aceito: <nome>. Use PDF, Excel, Word, PNG ou JPG.`
- Coleta de peças, Transporte F2 (04/12/2026; decisão 6 de `docs/planos/coleta-pecas-e-anexos-outlook.md`): `Dados padrão salvos neste computador.`, `Falta preencher: <campos>.`, `Faltam <N> campos` / `Pronto para gerar`, `Alterações não salvas` / `Tudo salvo` / `não salvo`, `E-mail aberto no Outlook com a planilha anexada. Escreva e envie por lá.`, `Planilha baixada: <nome do arquivo>`, `Ao gerar, abrir o e-mail no Outlook com a planilha anexada` (computador), `Ao gerar, abrir o e-mail no Outlook do computador com a planilha anexada` (celular), `Planilha baixada no celular.`, `Planilha baixada no celular. E-mail aberto no Outlook do computador, com a planilha anexada.`, assunto padrão `Solicitação de Coleta - NF <número>`, `O arquivo gerado sai só com a aba APOIO_013.` (aviso na prévia). `Planilha Exportada com Sucesso!`, `Enviar agora, sem abrir no Outlook?` e `Arquivo não aceito: …` valem também na Coleta.
- Coleta de peças, Transporte F2 (04/12/2026, aprovados pelo usuário no mesmo dia): `Falta 1 campo` (singular de `Faltam <N> campos` quando N = 1), `Não foi possível ler os dados padrão.`, `Não foi possível salvar os dados padrão.`, `Não foi possível gerar a planilha.`, `O Outlook não abriu o e-mail.`, `A conta Simpress do Outlook não está configurada neste computador.` (aprovado, sem uso desde 06/12/2026; substituído por `Escolha a conta do Outlook para o e-mail da coleta.`), `O modelo da planilha não foi encontrado. Copie o arquivo para data/planilhas_entrada/_modelos/coleta_pecas.xlsx.`, `O modelo da planilha não é o esperado. Confira o arquivo em data/planilhas_entrada/_modelos/coleta_pecas.xlsx.`, `E-mail não aberto no Outlook: <motivo> A planilha continua baixada.`
- Coleta de peças, Transporte F2 (texto do usuário, 06/12/2026): rótulo `Mensagem` (textarea do corpo do e-mail) e o texto padrão `Olá,\n\nSolicito a coleta de peças no Sebrae conforme o Anexo.\n\nAtt.` (sem assinatura; a do Outlook entra depois). Erro do servidor: `O campo Mensagem ...`.
- Coleta de peças, Transporte F2 (layout Opção B; seção 2A de `docs/planos/coleta-pecas-e-anexos-outlook.md`): rótulos vindos do desenho Opção B aprovado pelo usuário: `Dados padrão`, `Editar`, `Dados da coleta`, `E-mail no Outlook`, `Solicitante`, `Local da coleta`, `Contatos`, `<N> contatos` (e os resumos `nome · depto`, `cidade/UF · horário`). Aprovados pelo usuário em 07/12/2026: o link do cartão Dados padrão usa `Dados padrão da coleta` e o singular `1 contato`.
- Coleta de peças, Transporte F2: **fora de uso desde 07/12/2026** (layout Opção B): os títulos numerados `1 · Informações do solicitante`, `2 · Informações do local da coleta`, `3 · Dados da coleta`, `1 · Solicitante`, `2 · Local da coleta`; as etapas de progresso `1 Solicitante`, `2 Local da coleta`, `3 Dados da coleta`; a dica `Igual ao modelo; tudo editável`; a etiqueta `você preenche` dos campos.
- Coleta de peças, Transporte F2 (05/12/2026, aprovados pelo usuário): títulos `1 · Informações do solicitante`, `2 · Informações do local da coleta`, `3 · Dados da coleta` (celular: `1 · Solicitante`, `2 · Local da coleta`); dicas `Vem dos dados padrão; tudo editável`, `Igual ao modelo; tudo editável`, `Você preenche a cada coleta`; etapas `1 Solicitante`, `2 Local da coleta`, `3 Dados da coleta`; `Pré-visualização`, `Ver pré-visualização da planilha` (celular), `Dados padrão da coleta`, `← Voltar para Coleta de peças`, `Fica salvo só neste computador, em data/state/coleta_pecas_padroes.json.`; placeholders `Nº da NF`, `Ex.: 6 caixas`, `Ex.: 8 kg`. Novos: `Configure o e-mail da conta Simpress na Configuração local.` (06/12/2026; substitui `Escolha a conta do Outlook para o e-mail da coleta.` e o seletor `Escolher conta`), `Tentar ler os dados padrão de novo`, `O modelo da coleta de peças (data/planilhas_entrada/_modelos/coleta_pecas.xlsx) não pôde ser lido. Feche-o se estiver aberto em outro programa e tente de novo.`

### Documentação de mudanças em qualquer aba

Vale para todas as abas do site (Home, Transporte, Resumo, Automação e as que vierem). Ao mudar uma aba (tela, comportamento, rotina, endpoint, texto aprovado, dado gravado ou regra de segurança), faça no mesmo trabalho:

- Atualizar o `.md` da aba: em `AGENTS.md` (regra) e no documento específico em `docs/` (ex.: `docs/operacao/*.md`; contratos de API em `docs/arquitetura/CONTRATOS_API_BACKEND.md`). Se a aba não tiver documento, criar um.
- Manter a integração coerente: backend, front-end (`frontend/src/`), testes (Python, `tests/frontend`, `tests/e2e`) e rótulos aprovados, que se propagam para interface, validação e testes.
- Regra permanente do usuário (03/11/2026): toda mudança de funcionalidade deve manter o assistente de IA alinhado (ferramentas, descrições, cartão de confirmação, máscara de dados e `Assistente (OpenRouter)` acima) e testado de verdade: além dos testes unitários com cliente falso, peça a mudança ao assistente real no servidor local e confira o resultado na tela.
- Registrar o que a mudança escreve ou apaga em sistemas externos ou em dados locais, e a autorização do usuário com a data. Escrita nova em SoftExpert, SharePoint ou outro sistema externo não entra sem autorização explícita.
- No relatório final, informar quais `.md` foram atualizados.

### Auditorias somente leitura

Não altere arquivos, dados operacionais, dependências nem o estado do Git. Passos e formato do relatório (falhas confirmadas × melhorias, evidências, impacto, gravidade, certeza, áreas revisadas, limitações): skill `.claude/skills/auditoria-somente-leitura`.

### Skills de revisão (20/11/2026)

Pedido do usuário em 20/11/2026: o projeto mantém estas skills de terceiros para revisar back-end e front-end. Ficam em `.claude/skills/` (Claude Code) e `.agents/skills/` (Codex), com cópia igual nos dois; os checklists que elas citam ficam em `.claude/references/` e `.agents/references/`.

| Skill | Quando usar | Origem (licença MIT) |
|---|---|---|
| `code-review-and-quality` | Revisar uma mudança ou PR antes do merge (correção, legibilidade, arquitetura, segurança, desempenho) | `addyosmani/agent-skills` |
| `security-and-hardening` | Entrada do usuário, sessão e cookie, integração externa, dados pessoais (LGPD) e dependências | `addyosmani/agent-skills` |
| `performance-optimization` | Lentidão, consultas repetidas, tamanho do bundle, tempo de carga | `addyosmani/agent-skills` |
| `vercel-react-best-practices` | Componentes em `frontend/src/` (React + Vite); as regras exclusivas de Next.js e de servidor não se aplicam | `vercel-labs/agent-skills` |

- Em revisão, combine com `auditoria-somente-leitura` (formato do relatório) e com as regras do projeto. Se uma skill contradiz o `AGENTS.md` (por exemplo, sugere backend remoto ou envio automático), vale o `AGENTS.md`.
- Única edição local: em `security-and-hardening/references/hardening-patterns.md`, o exemplo `const API_KEY = process.env...` virou `const stripeKey = ...` (linhas 124 e 125). O nome antigo era um falso positivo da busca de credenciais (`scripts/check_secrets.py`). Repita essa troca ao atualizar.
- Para atualizar, copie a pasta da skill do repositório de origem sem editar o texto (exceto a troca acima). Mantenha o `LICENSE` e repita a cópia nas duas pastas. Antes de copiar, leia o conteúdo: só `.md` e `.json`, sem scripts, sem hooks e sem buscar instruções na internet. Por esse motivo, `web-design-guidelines` (Vercel) ficou de fora: ela baixa as regras da web a cada uso.

### Explicações para leigo

O usuário é leigo em back-end e front-end, mas conhece Git: em comandos Git, seja sucinto e mantenha o que o comando altera e o destino quando houver risco (push, force, reset). Em análises, auditorias, revisões e instruções sobre o código:

- Comece pelo resumo em português simples; deixe o detalhe técnico (arquivo, linha, código) para depois. Defina cada termo técnico na primeira vez que aparecer e dê um exemplo concreto, do dia a dia ou do projeto.
- Antes de implementar uma mudança autorizada, diga objetivo, motivo, áreas afetadas, comportamento esperado e como vai verificar; se o pedido já autoriza a mudança, prossiga sem pedir confirmação de novo.
- Para cada comando, diga o que faz, se altera algo (arquivos, dados, Git) e como saber se deu certo; para cada recomendação, o que acontece com e sem ela.
- Caminhos, comandos e mensagens de erro exatos ficam em blocos de código.
- Depois de uma alteração, relate o que mudou (arquivo e trecho), por quê, o efeito prático, as verificações executadas com resultados e o que não foi verificado ou segue incerto.

### Geração de prompts e economia de tokens

Quando o usuário pedir um prompt para analisar ou melhorar algo no sistema, siga a skill `.claude/skills/gerar-prompt` (seleção exata de arquivos e pastas, o que nunca enviar, fatiamento por camada).

### Verificação

- Antes de concluir uma mudança, rode `npm run verify` (ou `node scripts/verify.cjs`). Ele executa as mesmas checagens do CI: testes Python, `node --test`, `node --check`, `compileall`, `mypy` gradual e busca de credenciais. Usa o Python da `.venv` quando existir; para outro interpretador, defina `PYTHON`.
- Para mudanças de interface, rode também `npm run test:ui:e2e`.
- Ao incluir um módulo no escopo do `mypy` ou um alvo novo de `compileall`, altere a lista em `scripts/verify.cjs`; arquivos JavaScript e testes em `tests/frontend/test_*.cjs` são descobertos automaticamente.
- Tipos da API (17/11/2026): mudou rota ou modelo pydantic, rode `python scripts/gerar_tipos_api.py` e commite `frontend/src/api-tipos.gerado.d.ts`; o `npm run verify` falha se o arquivo estiver desatualizado. Só tipos: defaults e descrições ficam fora.
- Evidência por critério: ao dar algo como pronto, cada critério de aceite vem numa linha `AC: <critério> — PROVEN BY <evidência>` (saída de `npm run verify` ou de um teste focado, comando, verificação no navegador). Critério sem evidência conta como não verificado.
- Teto de correção: no máximo 3 ciclos de correção sobre a mesma falha (teste, revisão ou CI). Depois disso, pare e devolva ao usuário o que foi tentado e o que ainda falha.
- Verificação vaga: se o pedido disser só "verifique que funciona", antes de executar escreva no início da resposta as 4 definições: o que é observável, qual mecanismo prova (teste, `node scripts/verify.cjs`, navegador), qual o escopo e o que fazer se falhar.

### Delegação em subagentes

- Conduza trabalho grande com subagentes sucessivos, um papel por vez, na sequência análise → implementação → revisão independente quando fizer sentido. Aguarde cada etapa terminar antes de iniciar a próxima e não paralelize etapas que dependam umas das outras ou que toquem os mesmos arquivos.
- Escolha o subagente pelo papel, não pelo nome do modelo:

| Papel | Claude Code (agentes do projeto em `.claude/agents/`) | Codex | Antigravity |
|---|---|---|---|
| Análise: buscar, ler em volume e resumir logs | `batedor` (Haiku 5.5, sem Bash) ou `Explore` | GPT-6 Luna, esforço `medium` | Subagente `batedor` (Hydrogen Low, plugin `simpress-maestro`) |
| Implementação decidida e refatoração | `executor` (Sonnet 5.5) | GPT-6 Luna high; complexidade extra high: GPT-6.1 Terra medium | Subagente `executor` (Hydrogen Medium/High, plugin `simpress-maestro`) ou `self` |
| Revisão independente, segurança e segunda opinião | `revisor` (Opus 5.5) | GPT-6.2 Sol (medium/high) | Subagente `revisor` (Neon Medium/High, plugin `simpress-maestro`) |
| Arquitetura ou estratégia cara de errar (raramente) | `arquiteto` (Fable 5.2) | GPT-6.2 Astra (medium/high) | Subagente `arquiteto` (Neon High → Carbon xHigh só se Neon não resolver) |

- Agentes especializados (**10 papéis** no Antigravity, em `.agents/plugins/simpress-maestro/agents/`; `.claude/agents/` mantém **17**: os 10 mais 7 especialistas com modelo próprio, `leitor-logs`, `refatorador`, `testador-acessibilidade`, `conferente-glossario`, `auditor-seguranca`, `segunda-opiniao` e `auditor-dependencias`; nenhum tem ferramenta de delegação, para não aninhar subagentes):
  - `batedor` (Haiku 5.5 / Hydrogen Low): busca em volume e resumo de log ou saída longa de teste em erro exato com `arquivo:linha` (no Antigravity absorveu `leitor-logs`).
  - `executor` (Sonnet 5.5 / Hydrogen Medium–High): execução direta e refatoração em passos pequenos sem mudar comportamento quando pedido (no Antigravity absorveu `refatorador`).
  - `front-react` (Sonnet 5.5 / Hydrogen Medium): telas e componentes da migração React/Vite em `frontend/src/`.
  - `depurador` (Sonnet 5.5 / Hydrogen High): achar a causa raiz de bug ou teste que falha e corrigir só ela (teto de 3 ciclos).
  - `testador` (Sonnet 5.5 / Hydrogen Medium): escrever e rodar testes Python (`pytest`/`unittest`) com TDD, um arquivo ou shard por vez.
  - `testador-e2e` (Sonnet 5.5 / Hydrogen Medium): specs Playwright em `tests/e2e/` pela fixture `ui-fixture` e checagem WCAG 2.2 AA (no Antigravity absorveu `testador-acessibilidade`).
  - `documentador` (Haiku 5.5 / Hydrogen Low–Medium): alinhar os `.md` de aba/doc e conferir termos contra `GLOSSARY.md` (no Antigravity absorveu `conferente-glossario`).
  - `implementador` (Opus 5.5 / Neon High): código delicado (portal, SharePoint, OS, Endpoint) que o `executor` não deve fazer.
  - `revisor` (Opus 5.5 / Neon Medium–High): revisão Ponytail `/review`, auditoria de segurança/LGPD com severidade e `arquivo:linha`, e segunda opinião crítica (no Antigravity absorveu `auditor-seguranca` e `segunda-opiniao`).
  - `arquiteto` (Fable 5.2 / Neon High → Carbon xHigh): arquitetura ou estratégia crítica (Carbon só se Neon não resolver).
  - No Antigravity (plano AI Pro): o plugin de workspace `.agents/plugins/simpress-maestro/` entrega os **10 subagentes consolidados** usando **exclusivamente** **Hydrogen**, **Neon** e **Carbon** (sem Flash nem 3.1 Pro). Traz `rules/AGENTS.md` com **Roteamento Híbrido (Opção A)**: tarefas triviais (1–3 passos) ficam na conversa principal (proibido abrir subagente); tarefas no mesmo modelo/esforço do chat usam `invoke_subagent(..., Model="inherit")` (reaproveitando subagente ocioso via `send_message`); tarefas que exigem modelo/esforço diferente do chat disparam 1 worker pontual via `swarm(action="add", model="...", workspace="inherit"|"share")` com `kill` ao concluir. Traz `hooks.json` (`SessionStart` para perguntar o par esforço/modelo via `ask_question` apenas em tarefas médias/grandes ou ambíguas — pulando pedidos diretos/triviais —, revisar antes do PR e seguir o ciclo automático autorizado pelo usuário em 25/11/2026: abrir `#PR`, acompanhar a `#CI` da `#PR`, fazer `gh pr merge` após verde respeitando a ordem numérica e executar `git pull` na `main` após a CI da `main`; e `PreToolUse` para bloquear edição direta de dados operacionais). As skills em `.agents/skills/` acompanham `.claude/skills/`, e `swarm-simpress` orquestra tanto workers pontuais quanto execuções paralelas (3+ frentes) via `/swarm`.
  - Depois de criar ou alterar skill ou agente, rode `python scripts/conferir_ferramentas_ia.py` (sem `--instalado` confere só o repositório).

- Os agentes do Claude Code são adaptados do [model-super-power](https://github.com/johnnyhelder/claude-model-super-power) (MIT), versionados em `.claude/agents/` sem instalar o plugin; numa máquina nova, o `git clone` já os traz e o `instalar_primeira_vez.bat` roda `scripts/conferir_ferramentas_ia.py --instalado`, que confere skills, agentes, plugins, MCP, hooks e instruções, e o próprio `.bat` (não o script) avisa se o plugin externo `model-super-power` estiver instalado (ele duplicaria os agentes com outros modelos). Em sessão de worktree, o app desktop lê `.claude/agents/` da pasta principal do repositório, não a do worktree: agente novo ou alterado só aparece depois do merge e do `git pull` na pasta principal (testado em 20/11/2026); a segunda opinião usa Sonnet 5.5 e o arquiteto, Fable 5.2 (escolha do usuário, 20/11/2026). Se um modelo não estiver no plano, troque o `model` do arquivo.
- Delegação obrigatória (regra do usuário, 23/11/2026): o hook `UserPromptSubmit` de `.claude/settings.json` lembra, em todo prompt e qualquer assunto, que leitura vai ao `batedor`, execução e testes ao `executor`, revisão final ao `revisor` e decisão difícil ao `arquiteto` (ou ao especialista de `.claude/agents/` que casar com a tarefa, regra do usuário de 24/11/2026), antes de executar qualquer coisa; a sessão principal coordena. É lembrete no contexto, não bloqueio.
- Plugins do Claude Code (pedido do usuário, 23/11/2026): o `instalar_primeira_vez.bat` instala, no escopo do usuário e só se faltarem, `ponytail` (marketplace `DietrichGebert/ponytail`), `context7` (`claude-plugins-official`) e `custo-modelos`, mod deste repositório em `.claude/plugins/custo-modelos/` (marketplace local `simpress`, copiado para `%USERPROFILE%\.claude\simpress-plugins`). O `custo-modelos` mostra abaixo da faixa do Ponytail o custo da sessão por modelo (Opus, Sonnet, Fable, Haiku), somando os subagentes; é estimativa pelos preços da API em `hooks/precos.ts` (atualize ao mudar preço). Plugins carregam só em sessão nova. Testes: `claude plugin test .claude/plugins/custo-modelos`. Na nuvem: "Sessões na nuvem (claude.ai/code)", abaixo.
- Nível de esforço (regra do usuário, 23/11/2026; substitui a de 20/11): em toda sessão nova do Claude Code nesta pasta, a primeira resposta classifica a dificuldade e pergunta o nível (Low, Medium, High, xHigh) com `AskUserQuestion`, o recomendado em primeiro marcado (Recommended). O hook `SessionStart` (matcher `startup|clear`) em `.claude/settings.json` injeta essa instrução; vem no clone e o `instalar_primeira_vez.bat` confere se ele está lá. Exceção: sessão aberta por outra sessão com brief (`start_session`) não pergunta, já nasce no nível passado e segue o brief. Limite: a sessão não consegue mudar o próprio esforço (`set_session_effort` recusa a própria sessão); se a escolha diferir do esforço atual, o agente pede ao usuário para trocar no seletor do app ou oferece abrir sessão nova nesse nível. Sessão nova aberta pelo agente (`start_session`) recebe `effort` pela dificuldade, mas só até o nível da sessão atual; para nível maior, inicia a sessão e chama `set_session_effort` com o id dela (o app pede aprovação do usuário, é esperado).
- Sessão nova para execução (regra do usuário, 24/11/2026; substitui a de 20/11): depois do planejamento, a execução sempre vai para uma sessão nova (`start_session`) na pasta Simpress, com brief completo (plano, arquivos, critérios de pronto) e `effort` pela dificuldade, em vez de executar na mesma conversa.
- Chat lotado com pendências (regra do usuário, 24/11/2026): se numa sessão (inclusive uma aberta pelo Claude) sobrar algo a alterar, como opcionais da revisão, ou algo a revisar, e o chat já estiver lotado ou gastando muitos tokens, abra uma sessão nova (`start_session`, `fresh`) com brief completo (pendências, branch e PR, estado atual) para fazer isso. Não peça `/clear` ao usuário nem use `hand_off_to_session`.
- Blocos em sessões (regra do usuário, 20/11/2026): trabalho dividido em blocos que mexem em código diferente vai, cada bloco, para uma sessão nova no seu worktree. Bloco que depende de outro roda em sequência: espere um terminar e comece o próximo sozinho, sem perguntar ao usuário.
- O agente principal define o escopo, integra os resultados e verifica o estado final; faz na própria conversa o que for trivial (1–3 passos, sem abrir subagente). No Antigravity (Roteamento Híbrido Opção A), o maestro usa `invoke_subagent(..., Model="inherit")` para papéis no mesmo modelo/esforço do chat (reaproveitando subagente ocioso via `send_message`) e `swarm(action="add", model="...", workspace="inherit"|"share")` para 1 worker pontual em modelo/esforço diferente, chamando `kill` ao concluir. Cada subagente recebe só o seu bloco e entrega só a conclusão. Evite `fork`, que herda o contexto todo.
- Trabalho independente que termina em algo próprio (branch, PR) vai para uma sessão separada, em seu próprio worktree.
- Compactação que atrapalha o fluxo (regra do usuário, 09/11/2026): se a conversa compactar e perder o fio (resumo incompleto, passo repetido ou esquecido, contexto trocado), não insista nela. Abra uma sessão nova com brief completo (tarefa, restrições, estado atual, worktree e branch, commits feitos, próximo passo) e continue o trabalho lá; a conversa antiga só acompanha e confere o resultado.
- Plano enxuto: cada passo traz Objetivo, Arquivos, Critérios de aceite e Verificar (o comando ou a checagem que prova o critério, por exemplo `npm run verify`). Sem código pronto no plano, exceto assinaturas e contratos entre arquivos. Quando houver risco de sair do escopo, o passo traz também Proibidos: os arquivos que ele não pode tocar. Plano acima de ~150 linhas é dividido em blocos. O pedido do agente principal ao executor segue o mesmo formato.
- Dúvida de design: a sessão que executa um plano, ao encontrar dúvida de design que muda o plano, pergunta à sessão que escreveu o plano (no Claude Code, por `SendMessage`), em vez de decidir sozinha ou alterar o plano.
- Arquivo do plano: quando salvo, fica dentro do worktree e da branch da própria sessão, nunca numa pasta compartilhada entre sessões.

#### Maestro no Codex

- Esta seção adapta para Codex o maestro do [Claude Code Super Power](https://github.com/johnnyhelder/claude-code-super-power). O plugin e os comandos `/super-power:*` do repositório são exclusivos do Claude Code e não são carregados pelo Codex.
- Use a skill local `$maestro-superpower` para aplicar o fluxo de orquestração e as preferências de modelo no Codex. Os 17 perfis ficam em `.codex/agents/`; a skill não troca o modelo da conversa principal.
- A conversa principal atua como maestro: define o escopo, toma as decisões, coordena subagentes, integra o trabalho e faz a verificação final. Antes do PR, use o `revisor` para revisão independente no formato Ponytail descrito em `.codex/agents/revisor.toml` e corrija os achados obrigatórios.
- Para trabalho grande, use subagentes sucessivos com os papéis e modelos Codex da tabela acima, na sequência análise → implementação → revisão independente quando fizer sentido. Aguarde uma etapa terminar antes de iniciar a próxima.
- Faça diretamente tarefas pequenas (um arquivo, uma busca, um comando ou uma edição curta). Ao delegar, forneça apenas o contexto necessário e peça uma conclusão objetiva; não delegue decisões nem a comunicação final com o usuário.

#### Graphify

- Em pergunta de arquitetura ou relação entre arquivos, leia `graphify-out/GRAPH_REPORT.md` e use `graphify query "<pergunta>" --budget 1500`, `graphify path "A" "B"` ou `graphify explain "X"`; abra só os arquivos do `source_location`.
- Depois de mudar código, `graphify update .`; depois de mudar `.md`, `/graphify --update`. `graphify-out/` é local e fora do Git (exclusões em `.graphifyignore`).

#### Regras de Monitoramento, Merge e CI (Antigravity)

##### Modelos e agentes (10 papéis consolidados)

- **Hydrogen (Low):** `batedor` (busca/leitura em volume e resumo de logs/erros com `arquivo:linha`), `documentador` (leitura/glossário ou ajuste simples de `.md`).
- **Hydrogen (Medium):** `executor` (execução e refatoração), `testador` (TDD Python), `testador-e2e` (Playwright e WCAG 2.2 AA), `front-react`, `documentador`.
- **Hydrogen (High):** `depurador` (causa raiz, teto de 3 ciclos) e `executor` em tarefa multiarquivo/complexa.
- **Neon (Medium / High):** `revisor` (Medium em revisão padrão; High em revisão complexa, segurança/LGPD e segunda opinião), `implementador` (High) e primeira passagem do `arquiteto` (High).
- **Carbon (High / xHigh):** `arquiteto` e escalonamentos de `implementador`/`depurador`, só se Neon (High) não resolver.
- **Roteamento Híbrido (Opção A):** tarefas de 1–3 passos ficam no chat principal (proibido subagente); mesmo modelo/esforço usa `invoke_subagent(..., Model="inherit")` + reuso via `send_message`; modelo/esforço diferente usa 1 worker pontual via `swarm(action="add", ...)` + `kill` ao concluir.

##### Branch, PR e CI do PR no Antigravity (autorização de 25/11/2026)

- Antes do envio, confira o branch e o estado do Git; não inclua `data/planilhas_entrada`, `data/state`, `.transactions` nem segredos.
- Depois da revisão e de `npm run verify` verde (e `npm run test:ui:e2e` para interface), faça commit, `git push -u origin <branch>` e abra o PR com `gh pr create`.
- Acompanhe `gh pr checks <numero> --watch` até concluir; reexecute falha de infraestrutura conhecida com `gh run rerun <id> --failed` e corrija falhas reais em até três ciclos.
- As regras abaixo cobrem a ordem de merge, CI da `main` e `git pull` após cada PR.

- **Ordem Numérica Rigorosa de #PR (NUNCA fure a ordem):** Siga sempre e rigorosamente a ordem crescente de numeração das #PRs (ex.: #166 antes de #167, #168, etc.). **NUNCA faça o merge de uma #PR sem antes ter feito o das anteriores de numeração menor**, mesmo que a PR de numeração maior já esteja com checks verdes ou não possua checks. PRs de numeração maior devem aguardar na fila até que todas as PRs anteriores tenham sido aprovadas e mescladas.
- **Merge estritamente sequencial (NUNCA ao mesmo tempo):** Nunca efetue o merge de mais de um PR simultaneamente ou em sequência imediata. Havendo múltiplos PRs aprovados, mescle rigorosamente **um por vez**, sempre respeitando a ordem numérica.
- **Aguarde o ciclo completo na `main` antes do próximo merge:** Após mesclar um PR (`gh pr merge <numero> --merge`), capture o commit gerado (`mergeCommit`) e aguarde **100% da CI disparada na `main`** (`verify` e `ui-browser`) concluir verde com sucesso antes de efetuar o merge de qualquer outro PR. Isso impede cancelamento de jobs, divergência de commits e erros na `origin/main`.
- **`git pull` obrigatório a cada #PR:** Assim que a CI na `main` do commit de merge for concluída com sucesso, execute imediatamente `git checkout main && git pull` no repositório local. Sincronize a `main` após **cada #PR**, e não apenas ao final de tudo.

### Git

- Regra do usuário (04/12/2026): PR revisado e verde é mesclado na `main` com `gh pr merge <n> --merge`. Vale para qualquer PR, de qualquer tamanho ou complexidade, inclusive só de documentação: o merge é automático (sem pedir ao usuário) quando a revisão está feita e os checks `verify` e `ui-browser` estão verdes; `docs.yml` é complemento e não substitui esses dois. Esses checks são obrigatórios pela regra do processo: a `main` não tem proteção de branch no GitHub, então nada impede o merge se eles estiverem vermelhos ou pendentes. Em sessão de nuvem, se `gh pr merge` for recusado (usa GraphQL), use `gh api -X PUT repos/{owner}/{repo}/pulls/<n>/merge -f merge_method=merge` e troque `<n>` pelo número da PR. Um PR por vez, na ordem numérica, e os detalhes de espera da CI da `main` estão em "Regras de Monitoramento, Merge e CI".
- Depois do merge, atualize a `main` local só quando a CI da `main` ficar verde: no checkout principal, `git checkout main && git pull`; num worktree, não troque de branch, use `git fetch origin main`.
- Autorização para commit não autoriza push. Confirme destino e autorização e informe claramente se houve commit, push e sincronização com o remoto.
- Depois de abrir ou atualizar um PR, verifique sempre a CI e informe o resultado (aprovada, falhou ou pendente). Se não for possível ler a CI (por exemplo, `gh` sem login), diga isso explicitamente em vez de supor que passou.
- O Codex acompanha a CI do PR até terminar e corrige falhas dentro do limite de três ciclos. O merge e o `git pull` seguem a regra acima; o Antigravity já fazia isso desde o pedido de 30/11/2026.
- Revise o que vai para o commit; não reescreva histórico nem inclua dados operacionais ou confidenciais.
- Identifique branches e worktrees reais antes de integrar trabalho. Não use `reset --hard`, `git clean` ou force push sem autorização.
- Cada agente (Claude Code, Codex e Cursor) trabalha no próprio git worktree e não troca o branch do checkout principal. Antes de cada commit, confira o branch atual com `git branch --show-current`.
- Ao remover um worktree com junction de `node_modules`, apague o junction com `cmd /c rmdir node_modules` antes de `git worktree remove`, para não apagar o `node_modules` do checkout principal.

## Playwright MCP

- O Playwright MCP é um servidor MCP que deixa o Claude Code controlar um navegador e devolver o código Playwright de cada ação, para virar teste depois.
- Config em `.mcp.json` (servidor `playwright`, `@playwright/mcp@0.0.85`): Chrome instalado, perfil em memória (`--isolated`), headless, `--allowed-origins` só na porta 8765 (`127.0.0.1` e `localhost`) e saídas sem nome explícito em `.claude/prints/mcp` (um `filename` informado é resolvido a partir da raiz do worktree). Em `.claude/settings.json`, `enabledMcpjsonServers` habilita o servidor e `permissions.deny` bloqueia `mcp__playwright__browser_run_code_unsafe` (executa JS arbitrário) e `mcp__playwright__browser_file_upload` (enviaria arquivos de `data/` à página).
- O servidor só carrega em sessão nova do Claude Code (reiniciar a sessão depois de mudar `.mcp.json` ou `settings.json`).
- Como usar: suba o `ui-fixture` e peça "use a skill playwright-teste" (fluxo em `.claude/skills/playwright-teste`).
- LGPD: aponte só para a fixture em `127.0.0.1:8765`, nunca para o app real; os snapshots do navegador vão ao modelo e poderiam levar dado pessoal.

## Capturas de referência win32 (Playwright)

- Quando: PR que muda uma tela de propósito e a CI ui-browser falha só em `*-win32.png`. A sessão na nuvem roda em Linux e não gera win32: peça ao usuário o nome do spec e a lista de capturas esperadas. Nunca pule, apague nem afrouxe o teste.
- Passos no PowerShell, na pasta do Simpress, com `git status` limpo antes:

```
git fetch origin
git checkout <branch-do-PR>
git pull
npm.cmd ci
$env:PYTHON = "$PWD\.venv\Scripts\python.exe"
npx.cmd playwright test <spec>.spec.cjs --update-snapshots
git status
git add tests/e2e/<spec>.spec.cjs-snapshots/<padrão>-win32.png
git commit -m "Atualiza capturas de <tela>"
git push
git checkout main
```

- Se o PR só mexe nas capturas de "baseline", acrescente `--grep "baseline"` ao comando do Playwright.
- Armadilhas já vistas:
  - `npm` ou `npx` dão "execução de scripts foi desabilitada": use `npm.cmd` e `npx.cmd`. Não mude a política do Windows.
  - "No module named 'openpyxl'" no WebServer: o Playwright usou o Python do sistema. Defina `$env:PYTHON` para o `.venv` (vale só naquela janela). Se a `.venv` não existir, rode `iniciar_servidor.bat` uma vez.
  - "Executable doesn't exist": navegador ausente. Rode `npx.cmd playwright install chromium`.
- Conferência:
  - `git status` deve listar só os `*-win32.png` esperados como modified.
  - Abra uma imagem e veja a mudança visual pretendida antes do commit.
  - Nunca use `git add .` ou `git add -A`: arquivos locais como `config/modelos_chamado.json` e `data/state/...` aparecem como untracked e não entram.
- Não toca `data/`: o teste usa a fixture com dados sintéticos na porta 8765.
- Exemplo real: PRs #407 (Prontidão, `react-bf3`, 4 capturas `prontidao-aberta-*`) e #409 (Dossiê, `react-g3`, 6 capturas `dossie-*`), em 27/11/2026.

## Sessões na nuvem (claude.ai/code)

Pedido do usuário (25/11/2026): a nuvem tem os mesmos plugins e skills que o `instalar_primeira_vez.bat` instala no notebook.

- O que vem do repositório sozinho: `.claude/skills/`, `.claude/agents/`, hooks e `advisorModel` de `.claude/settings.json`.
- O que não vem: plugins. A nuvem ignora `extraKnownMarketplaces` do `settings.json` do projeto ("What carries over from your setup" em <https://code.claude.com/docs/en/cloud-environments.md>), por isso eles não estão declarados lá; no notebook isso ainda substituiria a entrada `simpress` do escopo do usuário (que aponta para `%USERPROFILE%\.claude\simpress-plugins`).
- Como a nuvem recebe: ambiente de nuvem pessoal `simpress` (criado em 25/11/2026, ligado a este repositório), com script de setup que instala, no escopo do usuário do contêiner, `ponytail@ponytail`, `context7@claude-plugins-official`, `custo-modelos@simpress` (marketplace em `.claude/plugins/` da própria cópia do repositório), o `graphify` com a skill (`graphify install`) e o Playwright MCP para Linux. Rede: libera `mcp.context7.com` (o MCP do context7); em 26/11/2026 o `curl` a esse host respondia 200, mas o MCP do plugin falhava com `ERR_PROXY_TUNNEL` dentro do Claude Code (pendente; sem ele, o context7 não traz ferramentas). O script só vive no ambiente; para mudar, edite em Settings do ambiente ou peça ao agente (`update_environment`, que pede aprovação). Sessão na nuvem do Simpress deve escolher esse ambiente, não o `Default`.
- Plano B para `ponytail` e `context7` (não testado): adicionar em <https://claude.ai/customize/plugins>, que, pela doc ("Cloud session" em <https://code.claude.com/docs/en/plugins/install.md>), sincroniza com as sessões na nuvem.
- Playwright MCP: o `.mcp.json` usa `cmd /c npx ...` (só Windows) e falha na nuvem com `ENOENT: cmd`. O script de setup registra no contêiner um servidor `playwright` no escopo `local` (`claude mcp add --scope local`), com `npx` direto, `--executable-path /opt/pw-browsers/chromium` no lugar de `--browser chrome` e `--no-sandbox` (o contêiner roda como root, e o Chromium sem essa opção não abre; o navegador só acessa a fixture na 8765; testado em 26/11/2026, mas pendente no script do ambiente até o usuário acrescentar a opção em Settings); o escopo `local` ganha do `.mcp.json` e o Windows não muda. Os demais argumentos (`--allowed-origins` só na 8765, `--isolated`, `--headless`, `--output-dir`) e o `permissions.deny` continuam iguais; ao mudar o `.mcp.json`, mude também o script do ambiente.
- graphify na nuvem: a skill e o CLI ficam instalados, mas `graphify-out/` é local e não vem no clone; sem ele, use busca (`Grep`), pule o `graphify update .` depois de mudar código e só rode `/graphify .` se valer o custo em tokens.
- Equivalentes de ferramentas (app desktop → nuvem); os hooks de `.claude/settings.json` citam as do desktop, traduza por esta tabela:

| Regra | App desktop | Nuvem |
|---|---|---|
| Abrir sessão nova com esforço | `start_session` + `set_session_effort` | `create_session` com `effort` (e `environment_id` do ambiente `simpress`) |
| Acompanhar PR com Auto-fix | `ccd_pr` `set_monitor` (`auto_fix: true`) | `subscribe_pr_activity`; ele só entrega os eventos: ao chegar falha de CI ou revisão, o próprio agente corrige e faz push; o merge segue a seção Git |
| Notas compartilhadas em `C:\Users\...` | pasta local do notebook | não existe; use o branch, o PR ou a mensagem entre sessões |
| Playwright MCP | `.mcp.json` (`cmd /c`) | servidor `local` do script de setup |

## Tamanho das regras

Arquivos de regras entram no contexto de toda conversa (a raiz) ou ao abrir arquivos da pasta (as pastas). Cada 1 KB custa de 250 a 300 tokens por mensagem. `tests/test_rules_size.py` falha acima do teto.

| Arquivo | Meta | Teto |
|---|---|---|
| `AGENTS.md` da raiz | 6 KB | 8 KB |
| `CLAUDE.md` + `AGENTS.md` da raiz (o que o Claude Code carrega) | 8 KB | 10 KB |
| `AGENTS.md` de pasta | 4 KB | 6 KB |
| `CLAUDE.md` de pasta (só `@AGENTS.md`) | — | 512 B |
| Cada `.cursor/rules/*.mdc` e `.claude/rules/*.md` | — | 1 KB |

- Passou da meta: avise o usuário com o tamanho e o arquivo.
- Passou do teto: mova o detalhe para o `AGENTS.md` da pasta ou para o doc do tema e deixe no lugar só o gatilho e o caminho ("Ao fazer X, leia Y"). Não mova para fora da raiz regra que precisa valer em toda conversa sem gatilho (invariantes críticos, LGPD).
- Pasta nova com regras: crie `AGENTS.md` e um `CLAUDE.md` só com `@AGENTS.md` (o Claude Code lê `CLAUDE.md`; Codex, Cursor e Antigravity leem `AGENTS.md`). Cite a pasta no Índice e na linha "Antes de editar arquivo em..." do `AGENTS.md` da raiz, porque o Codex só carrega os `AGENTS.md` da raiz até a pasta onde a sessão começou.
- Regra que vale só para alguns arquivos fora de uma pasta com `AGENTS.md` (ex.: `static/`, que é pública e não aceita `.md`): ponha o texto num `AGENTS.md` de pasta ou num doc e aponte para ele com `.claude/rules/<tema>.md` (frontmatter `paths:`, carregado só quando o Claude Code toca um arquivo que casa) e `.cursor/rules/<tema>.mdc` (`globs:`). Exemplo: `.claude/rules/interface.md` aponta `static/**` para `frontend/AGENTS.md`.
- Comentário HTML de bloco (`<!-- ... -->`) em `CLAUDE.md` não entra no contexto do Claude Code: use para nota de mantenedor. `@import` organiza, mas não economiza (o arquivo importado carrega junto).
- Regras globais (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`) ficam fora do Git e do teste; o limite delas está escrito nos próprios arquivos.
