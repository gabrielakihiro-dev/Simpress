/** Tipos compartilhados pelas pontes e pelo bootstrap (código dinâmico do cockpit: tudo vem de `context`). */
import type { createMotion } from "../ui/ui-motion.ts";

export type Acao = { bivariant(...argumentos: unknown[]): unknown }["bivariant"];

export type PonteAssincrona = Record<string, (...argumentos: unknown[]) => Promise<unknown>>;
export type PonteSincrona = Record<string, (...argumentos: unknown[]) => unknown>;

// Ações publicadas por uma feature: nome da função -> função, no formato que o app.ts repassa ao `window`.
export type Acoes = Record<string, Acao>;

// O que o bootstrap entrega a cada feature (app.ts monta; os testes montam versões falsas).
export type ContextoApp = {
  app: Record<string, Acao>;
  dom: { createIcon: (name: string, className?: string) => HTMLElement; [chave: string]: unknown };
  motion?: ReturnType<typeof createMotion> | null;
  equipmentSearchRenderer: (context: ContextoApp) => { criarLinhaPesquisaCompleta: Acao; [chave: string]: unknown };
  ponteReact: (painel: string, nomes: string[]) => PonteAssincrona;
  ponteReactSincrona: (painel: string, nomes: string[]) => PonteSincrona;
  [chave: string]: unknown;
};
