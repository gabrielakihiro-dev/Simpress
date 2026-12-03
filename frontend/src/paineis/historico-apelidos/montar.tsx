import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { AcoesDetalheHistorico, type PropsAcoesDetalhe } from "./acoes-detalhe";
import { desfazerEventoHistoricoApelidos, excluirRegistroHistorico } from "./estado";
import { acoesEventoHistorico, ultimoRegistroPorCampo } from "./historico-apelidos-puro";

interface EstadoPortal {
  alvo: HTMLElement | null;
  props: PropsAcoesDetalhe | null;
}

// A interface F7 vive no painel ferramentas-cockpit (BF4); este ponto de montagem publica as regras, ações e o portal das ações do detalhe.
export function montar(container: HTMLElement) {
  const raiz = createRoot(container);
  let atual: EstadoPortal = { alvo: null, props: null };

  const desenhar = () => {
    flushSync(() => {
      raiz.render(
        atual.alvo && atual.props
          ? createPortal(<AcoesDetalheHistorico key={atual.props.evento.id} {...atual.props} />, atual.alvo)
          : null,
      );
    });
  };

  desenhar();

  return {
    acoesEventoHistorico,
    ultimoRegistroPorCampo,
    desfazerEventoHistoricoApelidos,
    excluirRegistroHistorico,
    montarAcoesDetalheHistorico(alvo: HTMLElement | null, props?: PropsAcoesDetalhe) {
      atual = alvo && props ? { alvo, props } : { alvo: null, props: null };
      desenhar();
    },
  };
}
