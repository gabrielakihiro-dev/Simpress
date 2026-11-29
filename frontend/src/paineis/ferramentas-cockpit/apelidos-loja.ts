import { criarLoja } from "../sebrae-dashboard/lojas.ts";

// Estado da lista de Apelidos (F7): KPIs e lista por dia, escrito por estado.ts e lido por apelidos.tsx.
// Só sintaxe apagável: os testes carregam estado.ts direto no Node.
export type MudancaApelido = { aviso: string } | { antes: string; depois: string };
export interface LinhaApelido {
  tipo: string; rotuloTipo: string; serie: string; hora: string; mudanca: MudancaApelido;
  pressionado: boolean; acao: boolean; aoClicar: () => void;
}
export interface GrupoApelido { rotulo: string; total: number; complemento: string; linhas: LinhaApelido[] }
export type ListaApelidos =
  | { tipo: "vazio" | "erro"; texto: string }
  | { tipo: "grupos"; grupos: GrupoApelido[]; aoCarregarMais: (() => void) | null };
export interface EstadoApelidos {
  /** [rótulo, valor já formatado]; null = nunca desenhou (alvo vazio, como o partial). */
  kpis: [string, string][] | null;
  lista: ListaApelidos | null;
  /** +1 a cada escrita de lista: cada uma recria os nós, como o replaceChildren (foco do botão clicado). */
  versao: number;
}
export const criarLojaApelidos = () => criarLoja<EstadoApelidos>({ kpis: null, lista: null, versao: 0 });
export type LojaApelidos = ReturnType<typeof criarLojaApelidos>;
