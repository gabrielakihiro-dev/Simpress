import { criarLoja } from "../sebrae-dashboard/lojas.ts";

// Topo do Relatório mensal (F8): pílulas dos meses, números das sub-abas OS e Chamados e o selo do período, escritos por
// estado.ts e lidos por relatorio-topo.tsx. Só sintaxe apagável: os testes carregam estado.ts direto no Node.
export interface PilulaMes { chave: string; texto: string; rotulo: string; pressionado: boolean; aoClicar: () => void }
/** texto null = contador oculto (a fonte não veio); status vai para data-status (null = sem o atributo). */
export interface ContagemRel { texto: string | null; status: string | null }
export interface EstadoRelatorio {
  /** null = renderMonthlyPeriods nunca rodou (o partial fica vazio). */
  pilulas: PilulaMes[] | null;
  /** Conta os desenhos das pílulas: cada um recria os nós, como o replaceChildren (renderMonthlyPeriods devolve o foco à pílula). */
  versao: number;
  /** null = renderMonthlyTabCounts nunca rodou (o hidden do partial não é tocado). */
  contagens: Record<string, ContagemRel> | null;
  /** status "" grava data-status vazio (mês encerrado), como a main; null = renderMonthly nunca rodou. */
  selo: { texto: string; status: string; oculto: boolean } | null;
}
export const criarLojaRelatorio = () => criarLoja<EstadoRelatorio>({ pilulas: null, versao: 0, contagens: null, selo: null });
export type LojaRelatorio = ReturnType<typeof criarLojaRelatorio>;
