import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { criarAcoesCartaoEquipamento, type ContextoCartaoEquipamento } from "./estado";
import { criarLojaExibicao } from "./exibicao";
import { instalarLayoutNl } from "./layout-nl";
import { instalarModelosChamado } from "./modelos-chamado";
import { lerNosExibicao, PainelExibicao } from "./painel-exibicao";

// editar-equipamento e editar-apelido são painéis sob demanda (frontend/src/paineis.ts): não estão em window.SimpressReact
// até o primeiro uso, então a ponte baixa e monta pelo SimpressReactSobDemanda. Painel já publicado roda no mesmo turno.
function ponteReact(painel: string, nomes: string[]) {
  return Object.fromEntries(nomes.map(nome => [nome, async (...argumentos: string[]) => {
    const acoes = window.SimpressReact?.[painel] ?? await window.SimpressReactSobDemanda?.[painel]?.().catch(() => undefined);
    const acao = acoes?.[nome];
    if (typeof acao !== "function") throw new Error(`O painel React "${painel}" não carregou.`);
    return acao(...argumentos);
  }]));
}

// Desenhados pelo React (portais nos nós do partial): apelido NÃO (o `#badge-apelido` também é escrito por pesquisa-equipamento
// e historico-apelidos; ver o plano), `#card-cidade`, usuário, nome da pessoa, texto/aria-expanded do botão "Editar nome" e o
// contador da edição cadastral. Ficam imperativos de propósito: o input inline e o `#grid-apelido` (criados por createElement),
// travas disabled/aria-busy, o texto "Salvando..." do botão de salvar dados cadastrais, o aria-pressed de #btn-editar-equipamento, as classes ck-dados--editando e ck-dado--alterado, o atributo hidden de #form-editar-equipamento, a classe hidden de #card-usuario-manual-acoes, visibilidade dos formulários e do botão, foco, toasts, as chamadas sob demanda do `ponteReact`,
// os modelos de chamado (modelos-chamado.ts) e o restante de layout-nl.ts (contadores, PowerShell, editor).
export function montar(container: HTMLElement) {
  const raiz = createRoot(container);
  // O partial já traz texto nesses nós: vira o estado inicial e o React passa a ser o dono (os nós saem vazios do primeiro render).
  const lerTexto = (id: string) => document.getElementById(id)?.textContent ?? "";
  const exibicao = criarLojaExibicao({
    usuario: lerTexto("card-usuarios-logados"),
    nome: lerTexto("card-nome-pessoa"),
    botaoEditarNome: lerTexto("btn-editar-nome-pessoa"),
    contador: lerTexto("ck-dados-edicao-texto"),
  });
  const nos = lerNosExibicao();
  Object.values(nos).forEach((no) => no?.replaceChildren());
  // Sincrono: as pontes (atualizarUsuarioLogadoCard, editarNomePessoa...) devolvem o controle com o DOM já atualizado.
  const desenhar = () => {
    flushSync(() => {
      raiz.render(<PainelExibicao estado={exibicao.obter()} nos={nos} />);
    });
  };
  exibicao.assinar(desenhar);
  desenhar();

  const app = window as unknown as ContextoCartaoEquipamento["app"];
  const appState = window.SimpressApp.state as ContextoCartaoEquipamento["appState"];
  const contexto = { app, appState, dom: window.SimpressDomUtils(document) };
  instalarLayoutNl(appState, exibicao);
  instalarModelosChamado((mensagem, tipo) => app.showToast(mensagem, tipo));
  return criarAcoesCartaoEquipamento({
    app,
    appState,
    ponteReact,
    exibicao,
    loggedUserMarkers: window.SimpressLoggedUserMarkers(contexto),
  });
}
