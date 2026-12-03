import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { apiFetch } from "../../api";
import { criarFormularioTransferencia, type ContextoTransferencia } from "./estado";
import { criarLojaEtapas } from "./etapas-exibicao";
import { lerNosEtapas, nosDeTexto, PainelEtapas } from "./painel-etapas";
import { lerNosPrevia, nosDeTextoPrevia, PainelPrevia } from "./painel-previa";
import { criarLojaPrevia } from "./previa-exibicao";

// Desenhados pelo React (portais e atributos nos nós do partial):
// - etapas: selos, segmentos, estado e abertura das etapas, chips, checklist, passos, avatares e a barra de progresso;
// - prévia (E2-B6): `#transfer-serial`, `#transfer-alias`, o banner e a descrição do equipamento, `#ck-passo-retirada-serie`,
//   `#retirada-local-nome`, `#entrega-local-nome`, as 13 linhas `#cockpit-preview-*`, a contagem de campos, o estado da
//   prévia e o `disabled` de `#btn-alterar-endereco` e de `#btn-copiar-cnpj-instalacao-entrega`.
// Ficam imperativos de propósito (plano, D1 e "miúdos"):
// - `#select-unidade-destino` e as <option> dele (dono: painel `unidades`, `innerHTML` em unidades/acoes.ts);
// - `#status-summary`, com dois escritores imperativos: `transporte/estado.ts` (innerHTML, ao limpar o formulário) e
//   `pesquisa-equipamento/estado.ts` (replaceChildren, ao limpar a seleção e ao carregar o equipamento); o
//   ux-enhancements.ts só observa o nó (MutationObserver) e lê `[data-ux-ready-status]`; `#status-indicator` idem;
// - spinners/texto/disabled/aria-busy de `#btn-gerar-planilha` e `#ux-pending-chip` (ux-enhancements.ts, fora do painel);
// - os ouvintes no `document` de etapas.ts (gatilhos, `[data-nlt-ir]`, filial, contato, chip de pendências) e a máquina
//   de etapas (atual, abertas, gerado); o botão Voltar/Próximo e os cabeçalhos são HTML estático;
// - o `.value` e o foco dos campos, `aria-invalid`, os toasts, o `aria-pressed` dos `.ck-unidade`, as abas e o título da
//   página, os botões do modelo de chamado (`#ticket-templates-content` também é escrito por cartao-equipamento) e as
//   saídas `<output>` `#retirada-endereco`, `#retirada-cnpj`, `#entrega-endereco`, `#entrega-cnpj` (escritas por
//   unidades/contatos-regionais e pelo estado.ts), que a prévia só lê.
export function montar(container: HTMLElement) {
  const raiz = createRoot(container);
  const etapas = criarLojaEtapas();
  const previa = criarLojaPrevia();
  const nosEtapas = lerNosEtapas();
  const nosPrevia = lerNosPrevia();
  // O partial já traz texto nesses nós ("falta", "automático", "?", "—", "0/0 campos"): o estado inicial das lojas os
  // reproduz e o React passa a ser o dono do texto (os nós saem vazios do primeiro render).
  nosDeTexto(nosEtapas).forEach(no => no?.replaceChildren());
  nosDeTextoPrevia(nosPrevia).forEach(no => no?.replaceChildren());
  // Síncrono: as pontes e os ouvintes devolvem o controle com o DOM já atualizado (o estado.ts foca o campo logo depois
  // de `abrirDoCampo`, que precisa ter tirado o `hidden` da etapa, e lê `#transfer-serial` em outros painéis).
  const desenhar = () => {
    flushSync(() => {
      raiz.render(
        <>
          <PainelEtapas estado={etapas.obter()} nos={nosEtapas} />
          <PainelPrevia estado={previa.obter()} nos={nosPrevia} />
        </>,
      );
    });
  };
  etapas.assinar(desenhar);
  previa.assinar(desenhar);
  desenhar();

  const acoes = criarFormularioTransferencia({
    app: window as unknown as ContextoTransferencia["app"],
    appState: window.SimpressApp.state,
    motion: window.SimpressMotion,
    transferUtils: window.SimpressTransferUtils,
    apiFetch,
    draftTracker: window.SimpressFormDraftGuard.createDraftTracker(),
    exibicaoEtapas: etapas,
    exibicaoPrevia: previa,
  });
  return acoes;
}
