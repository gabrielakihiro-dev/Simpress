import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FormularioRelatorio } from "./formulario";
import { abrirRelatorioMensal, exportarRelatorioMensal, fecharRelatorioMensal } from "./estado";

// Chamado por frontend/src/main.tsx com o <form id="form-relatorio-mensal"> (data-react-painel="relatorio-mensal") do
// modal Relatório mensal. As ações são chamadas pela aplicação pela ponte (frontend/src/aplicacao/pontes.ts).
export function montar(container: HTMLElement) {
  // flushSync: o campo do mês já existe quando a ponte devolve as ações (abrir e exportar o leem do DOM).
  flushSync(() => { createRoot(container).render(<FormularioRelatorio />); });
  return { abrirRelatorioMensal, fecharRelatorioMensal, exportarRelatorioMensal };
}
