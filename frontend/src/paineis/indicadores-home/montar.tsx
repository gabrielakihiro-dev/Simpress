import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { apiFetch } from "../../api";
import { criarIndicadoresHome, type ContextoIndicadoresHome } from "./estado";
import { ListasIndicadores, type AlvosIndicadores } from "./listas";
import { criarLojaIndicadores } from "./lojas";

// Indicadores da Home: o HTML continua em static/index.html (ids, ARIA e data-* intactos); este painel só
// liga os comportamentos e devolve as ações que frontend/src/aplicacao/dashboard.ts encaminha pela ponte.
// Os <li> da Prontidão e das listas dos cartões do sino são React por portal (listas.tsx); o resto segue imperativo em estado.ts.
export function montar(_container: HTMLElement) {
  const loja = criarLojaIndicadores();
  // Síncrono: estado.ts anima (stagger) os itens e configuracao-local refoca #btn-configuracao-local logo depois de gravar.
  const gravar = loja.atualizar;
  loja.atualizar = parte => flushSync(() => gravar(parte));
  const acoes = criarIndicadoresHome({
    app: window as unknown as ContextoIndicadoresHome["app"],
    transferUtils: window.SimpressTransferUtils,
    motion: window.SimpressMotion,
    dom: window.SimpressDomUtils(document),
    apiFetch,
    lojas: loja,
  });
  // Raiz num div solto (o conteúdo vai por portal); erro ao montar não derruba as ações. Alvo ausente: pula o portal.
  try {
    const alvo = (id: string) => document.getElementById(id);
    const alvos: AlvosIndicadores = {
      prontidao: alvo("readiness-details-content"), hostnames: alvo("alerta-hostnames-atualizados-lista"),
      semAcesso: alvo("alerta-sem-acesso-60-lista"), backups: alvo("alerta-backups-regionais-lista"),
    };
    Object.values(alvos).forEach(el => el?.replaceChildren());
    flushSync(() => { createRoot(document.createElement("div")).render(<ListasIndicadores alvos={alvos} loja={loja} />); });
  } catch (erro) {
    console.error("Indicadores da Home: falha ao montar as listas.", erro);
  }
  return acoes;
}
