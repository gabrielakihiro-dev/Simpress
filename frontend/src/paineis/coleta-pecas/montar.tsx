import { createRoot } from "react-dom/client";
import { ColetaPecas } from "./painel";

// Submodo "Coleta de peças" do F2 (Transporte): seletor e formulário. A transferência segue no partial e no painel
// `transporte`; o seletor só põe data-modo em #ck-transp, e o CSS (nl-f1-f2.css) esconde o painel de transferência.
export function montar(container: HTMLElement) {
  createRoot(container).render(<ColetaPecas />);
  return {};
}
