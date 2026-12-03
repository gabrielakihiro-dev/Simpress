import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { apiFetch } from "../../api";
import { criarFormularioTransferencia, type ContextoTransferencia } from "./estado";
import { criarLojaEtapas } from "./etapas-exibicao";
import { lerNosEtapas, nosDeTexto, PainelEtapas } from "./painel-etapas";

// Desenhados pelo React (portais e atributos nos nós do partial): selos, segmentos, estado e abertura das etapas, chips,
// checklist, passos, avatares e a barra de progresso. Ficam imperativos de propósito (plano, D1 e "miúdos"):
// - `#select-unidade-destino` e as <option> dele (dono: painel `unidades`, `innerHTML` em unidades/acoes.ts);
// - `#status-summary`, com dois escritores imperativos: `transporte/estado.ts` (innerHTML, ao limpar o formulário) e
//   `pesquisa-equipamento/estado.ts` (replaceChildren, ao limpar a seleção e ao carregar o equipamento); o
//   ux-enhancements.ts só observa o nó (MutationObserver) e lê `[data-ux-ready-status]`;
// - spinners/texto/disabled/aria-busy de `#btn-gerar-planilha` e `#ux-pending-chip` (ux-enhancements.ts, fora do painel);
// - os ouvintes no `document` de etapas.ts (gatilhos, `[data-nlt-ir]`, filial, contato, chip de pendências) e a máquina
//   de etapas (atual, abertas, gerado); o botão Voltar/Próximo e os cabeçalhos são HTML estático;
// - `estado.ts` (formulário, pré-visualização, geração: E2-B6), inclusive `#ck-passo-retirada-serie`, escrito lá.
export function montar(container: HTMLElement) {
  const raiz = createRoot(container);
  const etapas = criarLojaEtapas();
  const nos = lerNosEtapas();
  // O partial já traz texto nesses nós ("falta", "automático", "?"): o estado inicial da loja os reproduz e o React passa
  // a ser o dono do texto (os nós saem vazios do primeiro render).
  nosDeTexto(nos).forEach(no => no?.replaceChildren());
  // Síncrono: as pontes e os ouvintes devolvem o controle com o DOM já atualizado (o estado.ts foca o campo logo depois
  // de `abrirDoCampo`, que precisa ter tirado o `hidden` da etapa).
  const desenhar = () => {
    flushSync(() => {
      raiz.render(<PainelEtapas estado={etapas.obter()} nos={nos} />);
    });
  };
  etapas.assinar(desenhar);
  desenhar();

  const acoes = criarFormularioTransferencia({
    app: window as unknown as ContextoTransferencia["app"],
    appState: window.SimpressApp.state,
    motion: window.SimpressMotion,
    transferUtils: window.SimpressTransferUtils,
    apiFetch,
    draftTracker: window.SimpressFormDraftGuard.createDraftTracker(),
    exibicaoEtapas: etapas,
  });
  return acoes;
}
