import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { apiFetch } from "../../api";
import { criarContatosRegionais, type ContextoContatosRegionais } from "./estado";
import { criarLojaMensagens } from "./mensagens";
import { lerNosMensagens, PainelMensagens } from "./painel-mensagens";

// As mensagens dos modais e os avisos de configuração são desenhados pelo React (portais nos nós do partial);
// ficam imperativos as <option> dos dois seletores e o preenchimento dos campos de formulário (plano, "miúdos").
export function montar(container: HTMLElement) {
  const raiz = createRoot(container);
  // O aviso do contato de origem já traz o texto no partial: vira o estado inicial e o React passa a ser o dono do nó.
  const textoAviso = document.getElementById("aviso-contato-origem-texto");
  const mensagens = criarLojaMensagens(textoAviso?.textContent ?? "");
  textoAviso?.replaceChildren();
  const desenhar = () => {
    flushSync(() => {
      raiz.render(<PainelMensagens estado={mensagens.obter()} nos={lerNosMensagens()} />);
    });
  };
  mensagens.assinar(desenhar);
  desenhar();

  const acoes = criarContatosRegionais({
    app: window as unknown as ContextoContatosRegionais["app"],
    transferUtils: window.SimpressTransferUtils,
    apiFetch,
    mensagens,
  });
  void acoes.carregarConfiguracaoTransferencia();
  acoes.popularSeletoresRepresentantesRegionais();
  void acoes.carregarRepresentantesRegionais();
  acoes.inicializarMascarasTelefone();
  const almocoEntrega = document.getElementById("entrega-almoco");
  almocoEntrega?.addEventListener("input", acoes.atualizarObrigatoriedadeDuracaoPausaEntrega);
  almocoEntrega?.addEventListener("change", acoes.atualizarObrigatoriedadeDuracaoPausaEntrega);
  acoes.atualizarObrigatoriedadeDuracaoPausaEntrega();
  return acoes;
}
