import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { apiFetch } from "../../api";
import { Autocomplete, type AlvosAutocomplete } from "./autocomplete";
import { criarLojaAutocomplete } from "./autocomplete-loja";
import { HomeLista, type AlvosHome } from "./home-lista";
import { criarLojaHome } from "./home-loja";
import { criarPesquisaEquipamento, type ContextoPesquisaEquipamento } from "./estado";

// O autocomplete (#autocomplete-box), os recentes e a lista lateral da Home são React por portal (autocomplete.tsx,
// home-lista.tsx); o resto da busca segue em estado.ts.
const IDS_AUTOCOMPLETE: Record<keyof AlvosAutocomplete, string> = {
  lista: "autocomplete-list", vazio: "autocomplete-empty-state", contagem: "autocomplete-count",
};
const IDS_HOME: Record<keyof AlvosHome, string> = { recentes: "home-recentes-lista", lista: "home-equipment-list" };

function buscarAlvos<T extends object>(ids: Record<keyof T, string>, nome: string): T | null {
  try {
    const alvos = {} as Record<keyof T, HTMLElement>;
    for (const [chave, id] of Object.entries(ids) as [keyof T, string][]) {
      const alvo = document.getElementById(id);
      if (!alvo) throw new Error(`Falta #${id} no HTML.`);
      alvos[chave] = alvo;
    }
    // Portais anexam: esvazia antes.
    Object.values<HTMLElement>(alvos).forEach(alvo => alvo.replaceChildren());
    return alvos as T;
  } catch (erro) {
    console.error(`Busca: ${nome} não foi montado.`, erro);
    return null;
  }
}

export function montar(container: HTMLElement) {
  const loja = criarLojaAutocomplete();
  // flushSync: o teclado (updateAutocompleteHighlight) e ajustarAlturaAutocomplete leem as opções no mesmo turno.
  const atualizar = loja.atualizar;
  loja.atualizar = parte => { flushSync(() => atualizar(parte)); };
  const lojaHome = criarLojaHome();
  // Idem: renderHomeList destaca a linha selecionada (highlightHomeListItem) logo depois de gravar.
  const atualizarHome = lojaHome.atualizar;
  lojaHome.atualizar = parte => { flushSync(() => atualizarHome(parte)); };
  const app = window as unknown as ContextoPesquisaEquipamento["app"];
  const appState = window.SimpressApp.state as ContextoPesquisaEquipamento["appState"];
  const acoes = criarPesquisaEquipamento({
    app,
    appState,
    motion: window.SimpressMotion,
    transferUtils: window.SimpressTransferUtils,
    recentEquipment: window.SimpressRecentEquipment,
    dom: window.SimpressDomUtils(document),
    lojaAutocomplete: loja,
    lojaHome,
    apiFetch,
  });
  document.getElementById("input-serial")?.addEventListener("input", () => {
    appState.equipamentoSelectionRevision += 1;
  });
  // Alvo ausente num bloco não derruba o outro nem a busca: as ações voltam sempre (um erro de render derruba a raiz
  // inteira, os dois blocos, como em qualquer raiz React sem error boundary). O estado inicial da loja do autocomplete
  // reproduz a contagem estática ("Equipamentos · 0").
  const alvosAuto = buscarAlvos<AlvosAutocomplete>(IDS_AUTOCOMPLETE, "o autocomplete");
  const alvosHome = buscarAlvos<AlvosHome>(IDS_HOME, "a lista da Home");
  try {
    // Uma raiz só: não pode haver duas no mesmo container.
    flushSync(() => {
      createRoot(container).render(<>
        {alvosAuto && <Autocomplete alvos={alvosAuto} loja={loja} />}
        {alvosHome && <HomeLista alvos={alvosHome} loja={lojaHome} />}
      </>);
    });
  } catch (erro) {
    console.error("Busca: o React não foi montado.", erro);
  }
  acoes.inicializarListaHome();
  return acoes;
}
