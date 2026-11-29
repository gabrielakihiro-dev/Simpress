import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { apiFetch } from "../../api";
import { Autocomplete, type AlvosAutocomplete } from "./autocomplete";
import { criarLojaAutocomplete } from "./autocomplete-loja";
import { criarPesquisaEquipamento, type ContextoPesquisaEquipamento } from "./estado";

// O autocomplete (#autocomplete-box) é React por portal (autocomplete.tsx); o resto da busca segue em estado.ts.
const IDS_AUTOCOMPLETE: Record<keyof AlvosAutocomplete, string> = {
  lista: "autocomplete-list", vazio: "autocomplete-empty-state", contagem: "autocomplete-count",
};

export function montar(container: HTMLElement) {
  const loja = criarLojaAutocomplete();
  // flushSync: o teclado (updateAutocompleteHighlight) e ajustarAlturaAutocomplete leem as opções no mesmo turno.
  const atualizar = loja.atualizar;
  loja.atualizar = parte => { flushSync(() => atualizar(parte)); };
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
    apiFetch,
  });
  document.getElementById("input-serial")?.addEventListener("input", () => {
    appState.equipamentoSelectionRevision += 1;
  });
  // Falha no autocomplete não derruba a busca: as ações voltam sempre.
  try {
    const alvos = {} as AlvosAutocomplete;
    for (const [chave, id] of Object.entries(IDS_AUTOCOMPLETE) as [keyof AlvosAutocomplete, string][]) {
      const alvo = document.getElementById(id);
      if (!alvo) throw new Error(`Falta #${id} no HTML.`);
      alvos[chave] = alvo;
    }
    // Portais anexam: esvazia antes; o estado inicial da loja reproduz a contagem estática ("Equipamentos · 0").
    Object.values(alvos).forEach(alvo => alvo.replaceChildren());
    flushSync(() => { createRoot(container).render(<Autocomplete alvos={alvos} loja={loja} />); });
  } catch (erro) {
    console.error("Busca: o autocomplete não foi montado.", erro);
  }
  acoes.inicializarListaHome();
  return acoes;
}
