import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { apiFetch } from "../../api";
import { criarFerramentasCockpit } from "./estado";
import { PainelApelidos, type AlvosApelidos } from "./apelidos";
import { criarLojaApelidos } from "./apelidos-loja";
import { PainelOsResumo, type AlvosOs } from "./os-resumo";
import { criarLojaOs } from "./os-loja";
import { PainelPlanilhas, type AlvosPlanilhas } from "./planilhas";
import { criarLojaPlanilhas } from "./planilhas-loja";
import { PainelRelatorioTopo, type AlvosRelatorio } from "./relatorio-topo";
import { criarLojaRelatorio } from "./relatorio-loja";
import type { ContextoFerramentasCockpit } from "./tipos";

// Ferramentas do Cockpit (OS, Resumo, Histórico de apelidos, Relatório mensal, Planilhas e janela Chamado × OS):
// o HTML continua em frontend/partials; este painel liga os painéis, os filtros e os eventos simpress:*, e devolve as
// ações que frontend/src/aplicacao/cockpit-tool-panels.ts encaminha pela ponte. A sub-aba Planilhas é React
// declarativo (planilhas.tsx): preenche por portal os pontos dinâmicos do esqueleto estático do partial.
// O contexto é lido de window na hora de montar, como frontend/src/aplicacao/app.ts monta o contexto das features.
const IDS_PLANILHAS: Record<keyof AlvosPlanilhas, string> = {
  status: "cockpit-sheets-status", kpis: "cockpit-sheets-kpis", corpo: "cockpit-sheets-list-body",
  titulo: "cockpit-sheets-detail-title", sub: "cockpit-sheets-detail-sub", selo: "cockpit-sheets-detail-badge",
};

const OS_ABAS = ["abertas", "pendentes", "finalizadas"];

export function montar(container: HTMLElement) {
  const loja = criarLojaPlanilhas();
  const lojaOs = criarLojaOs();
  const lojaApelidos = criarLojaApelidos();
  // Síncrono: loadMoreAliases conta as linhas e foca a nova logo depois de gravar.
  const gravarApelidos = lojaApelidos.atualizar;
  lojaApelidos.atualizar = parte => flushSync(() => gravarApelidos(parte));
  // Síncrono: selectTicketTriage foca o botão novo da triagem logo depois de gravar (nunca grave de dentro de render ou efeito).
  const gravarOs = lojaOs.atualizar;
  lojaOs.atualizar = parte => flushSync(() => gravarOs(parte));
  const lojaRelatorio = criarLojaRelatorio();
  // Síncrono: o DOM fica igual ao da main logo depois de cada gravação (mesma ordem de atributos; as pílulas são recriadas e renderMonthlyPeriods devolve o foco pela posição logo depois).
  const gravarRelatorio = lojaRelatorio.atualizar;
  lojaRelatorio.atualizar = parte => flushSync(() => gravarRelatorio(parte));
  const app = window as unknown as ContextoFerramentasCockpit["app"];
  const acoes = criarFerramentasCockpit({
    app,
    appState: window.SimpressApp?.state,
    apiFetch,
    historyFormat: window.SimpressHistoryFormat,
    lojaPlanilhas: loja,
    lojaOs,
    lojaApelidos,
    lojaRelatorio,
  });
  // Falha na Planilhas não derruba as outras ferramentas: as ações voltam sempre.
  try {
    const alvos = {} as AlvosPlanilhas;
    for (const [chave, id] of Object.entries(IDS_PLANILHAS) as [keyof AlvosPlanilhas, string][]) {
      const alvo = document.getElementById(id);
      if (!alvo) throw new Error(`Falta #${id} no HTML.`);
      alvos[chave] = alvo;
    }
    // Só limpa depois de achar os 6 alvos; portais anexam, e o estado inicial da loja reproduz o texto estático.
    Object.values(alvos).forEach(alvo => alvo.replaceChildren());
    flushSync(() => { createRoot(container).render(<PainelPlanilhas alvos={alvos} loja={loja} />); });
  } catch (erro) {
    console.error("Ferramentas do Cockpit: a sub-aba Planilhas não foi montada.", erro);
  }
  // KPIs, triagem e números das abas da F6 (os-resumo.tsx): outro root, para uma falha aqui não derrubar a Planilhas nem as ações.
  try {
    const achar = (id: string) => {
      const alvo = document.getElementById(id);
      if (!alvo) throw new Error(`Falta #${id} no HTML.`);
      return alvo;
    };
    const alvosOs: AlvosOs = {
      kpis: achar("cockpit-tickets-kpis"), triagem: achar("cockpit-tickets-triage"),
      abas: Object.fromEntries(OS_ABAS.map(nome => [nome, { botao: achar(`os-aba-${nome}`), contagem: achar(`os-${nome}-contagem`) }])),
    };
    // Só limpa depois de achar todos; o estado inicial da loja reproduz o "0" do partial.
    alvosOs.kpis.replaceChildren();
    alvosOs.triagem.replaceChildren();
    Object.values(alvosOs.abas).forEach(({ contagem }) => contagem.replaceChildren());
    flushSync(() => { createRoot(document.createElement("div")).render(<PainelOsResumo alvos={alvosOs} loja={lojaOs} />); });
  } catch (erro) {
    console.error("Ferramentas do Cockpit: KPIs, triagem e abas da OS não foram montados.", erro);
  }
  // KPIs e lista da F7 (apelidos.tsx): terceiro root, para uma falha aqui não derrubar Planilhas, OS nem as ações.
  try {
    const achar = (id: string) => {
      const alvo = document.getElementById(id);
      if (!alvo) throw new Error(`Falta #${id} no HTML.`);
      return alvo;
    };
    const alvosApelidos: AlvosApelidos = { kpis: achar("cockpit-alias-kpis"), lista: achar("cockpit-alias-list") };
    alvosApelidos.kpis.replaceChildren();
    alvosApelidos.lista.replaceChildren();
    flushSync(() => { createRoot(document.createElement("div")).render(<PainelApelidos alvos={alvosApelidos} loja={lojaApelidos} />); });
  } catch (erro) {
    console.error("Ferramentas do Cockpit: KPIs e lista de apelidos não foram montados.", erro);
  }
  // Pílulas, selo do período e números das sub-abas da F8 (relatorio-topo.tsx): quarto root, isolado como os outros.
  try {
    const achar = (id: string) => {
      const alvo = document.getElementById(id);
      if (!alvo) throw new Error(`Falta #${id} no HTML.`);
      return alvo;
    };
    const alvosRelatorio: AlvosRelatorio = {
      pilulas: achar("cockpit-monthly-periods"), selo: achar("cockpit-monthly-period"),
      contagens: { os: achar("rel-os-contagem"), sebrae: achar("rel-sebrae-contagem") },
    };
    alvosRelatorio.pilulas.replaceChildren();
    alvosRelatorio.selo.replaceChildren();
    Object.values(alvosRelatorio.contagens).forEach(alvo => alvo.replaceChildren());
    flushSync(() => { createRoot(document.createElement("div")).render(<PainelRelatorioTopo alvos={alvosRelatorio} loja={lojaRelatorio} />); });
  } catch (erro) {
    console.error("Ferramentas do Cockpit: pílulas, selo e contagens do Relatório mensal não foram montados.", erro);
  }
  return acoes;
}
