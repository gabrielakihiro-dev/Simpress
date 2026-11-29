import { criarLoja } from "../sebrae-dashboard/lojas.ts";

// Estado dos KPIs, da triagem e dos números das sub-abas da F6 (OS), escrito por estado.ts e lido por os-resumo.tsx.
// Só sintaxe apagável: os testes carregam estado.ts direto no Node.
export interface BotaoTriagem { chave: string; rotulo: string; status: string; pressionado: boolean; valor: string }
export interface EstadoOs {
  /** [rótulo, valor já formatado]; null = renderTicketKpis nunca rodou (alvo vazio). */
  kpis: [string, string][] | null;
  /** Último conteúdo desenhado da triagem (resumo já com o espaço final); null = nunca desenhada. */
  triagem: { resumo: string; botoes: BotaoTriagem[] } | null;
  /** null = renderTicketTriage nunca rodou (o hidden do partial não é tocado); true oculta sem limpar os botões antigos. */
  oculta: boolean | null;
  /** Conta os desenhos reais da triagem (não o ocultar): cada um recria os nós, como o replaceChildren (foco do botão clicado). */
  versao: number;
  /** n e aria-label de cada sub-aba; null = renderAbasOs nunca rodou (o partial fica como veio). */
  abas: Record<string, { n: number; rotulo: string }> | null;
}
export const criarLojaOs = () => criarLoja<EstadoOs>({ kpis: null, triagem: null, oculta: null, versao: 0, abas: null });
export type LojaOs = ReturnType<typeof criarLojaOs>;
