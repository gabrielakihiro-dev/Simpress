// Chips da última leitura dos chamados antigos (#sebrae-leitura, topo do F5): estado lido por leitura.tsx
// (useSyncExternalStore) e escrito por renderizarAntigos e abrirFalhas em estado.ts.
// Só sintaxe apagável: os testes carregam estado.ts direto no Node.
import type { ResultadoLeituraAntigos } from "../../comum/sebrae-dashboard-model";
import { criarLoja } from "./lojas.ts";

export interface EstadoLeitura {
  /** Resultado mostrado nos chips; null = sem leitura ou leitura em andamento (o grupo some). */
  resultado: ResultadoLeituraAntigos | null;
  /** Popover do chip "N falhas" aberto. */
  falhasAbertas: boolean;
}
// O estado inicial repete o partial (frontend/partials/cockpit-tool-panels.html): grupo oculto e popover fechado.
export const criarLojaLeitura = () => criarLoja<EstadoLeitura>({ resultado: null, falhasAbertas: false });
export type LojaLeitura = ReturnType<typeof criarLojaLeitura>;

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Textos dos chips (vazio = chip oculto) e a lista de falhas [UTIC, motivo], como renderizarChipsLeitura os escrevia. */
export function chipsLeitura(r: ResultadoLeituraAntigos | null) {
  const horario = r?.em ? new Date(r.em) : null;
  const hora = horario && !Number.isNaN(horario.getTime())
    ? horario.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "") : "";
  const falhas = Object.entries(r?.falhas || {}).map(([numero, motivo]) => [numero, String(motivo)] as [string, string]);
  return {
    hora: r ? `${hora}${r.concluido ? "" : `${hora ? " · " : ""}interrompida`}` : "",
    lidos: r ? plural((r.lidos || []).length, "lido", "lidos") : "",
    falhas,
    textoFalhas: falhas.length ? plural(falhas.length, "falha", "falhas") : "",
    semUtic: r && (r.sem_utic as number) > 0 ? `${r.sem_utic} sem UTIC` : "",
  };
}
