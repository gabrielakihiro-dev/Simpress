// Formas mínimas do que a API de Cobertura devolve e do que a aplicação publica em window.
// O servidor e ./modelo continuam sendo a fonte da verdade (regras de vaga, kit, ações).

import type {
  BloqueioCobertura,
  ContagensCobertura,
  EquipamentoCobertura,
  ManutencaoCobertura,
} from "../../api-tipos.gerado";

export type Equipamento = EquipamentoCobertura;
export type Bloqueio = BloqueioCobertura;
export type Manutencao = ManutencaoCobertura;
export type Contagens = ContagensCobertura;

export interface Vaga {
  id?: string;
  demanda_id: string;
  indice?: number;
  data?: string;
  cidade?: string;
  perfil?: string;
  monitor?: boolean;
  situacao?: string;
  serie?: string;
  reserva_id?: string | null;
  devolucao_id?: string | null;
  movimentacao_id?: string | null;
  selos?: string[];
  motivo?: string | null;
}

export interface Demanda {
  id: string;
  rev: number;
  cidade?: string;
  data?: string;
  quantidade?: number;
  estado?: string;
  observacao?: string;
}

export interface Disponibilidade {
  serie: string;
  rev: number;
  cidade?: string;
  estado: string;
  estado_efetivo?: string;
  valida_ate?: string;
}

export interface Reserva {
  id: string;
  rev: number;
  serie: string;
  demanda_id: string;
  estado: string;
  valida_ate?: string;
  kit_pronto?: boolean;
  vencida?: boolean;
  kit?: Record<string, boolean>;
}

export interface ReservaCriada {
  id?: string;
  rev?: number;
  serie?: string;
}

export interface CandidatoHistorico {
  id: string;
  criado_em?: string;
  retirada_cidade?: string;
  entrega_cidade?: string;
}

export interface DivergenciaMovimentacao {
  tipo: string;
  descricao?: string;
  serie_recebida?: string | null;
}

export interface Movimentacao {
  id: string;
  rev: number;
  serie: string;
  destino_cidade?: string;
  estado: string;
  tipo?: string;
  historico_id?: string | null;
  criada_em?: string;
  divergencia?: DivergenciaMovimentacao | null;
  candidatos_historico?: CandidatoHistorico[];
}

export interface Devolucao {
  id: string;
  rev: number;
  serie: string;
  cidade?: string;
  data_prevista?: string;
  estado: string;
  situacao?: string;
}

export interface Sinal {
  serie?: string;
  sinal?: string;
}

export interface Casos {
  disponibilidade?: Record<string, Disponibilidade>;
  demandas?: Record<string, Demanda>;
  devolucoes?: Record<string, Devolucao>;
  reservas?: Record<string, Reserva>;
  movimentacoes?: Record<string, Movimentacao>;
}

export interface Dados {
  hoje?: string;
  vagas?: Vaga[];
  contagens?: Partial<Contagens>;
  reservas_vencidas?: string[];
  casos?: Casos;
  bloqueios?: Bloqueio[];
  sinais?: Sinal[];
  manutencao?: Partial<Manutencao>;
  equipamentos?: Record<string, Equipamento>; // série -> modelo e tipo do cadastro oficial
}

export type AcaoVaga =
  | { tipo: "reservar"; rotulo: string; corpo: { demanda_id: string; serie: string } }
  | { tipo: "reservar_espera"; rotulo: string; corpo: { demanda_id: string; devolucao_id: string } };

export interface AlertaCobertura {
  tipo: string;
  texto: string;
  gravidade: string;
  detalhe?: string;
  movimentacaoId?: string;
  serie?: string;
}

export const ABAS = ["necessidades", "disponiveis", "reservas", "movimento", "devolucoes"] as const;
export type Aba = (typeof ABAS)[number];

interface OpcoesConfirmacao {
  titulo: string;
  mensagem: string;
  confirmar?: string;
  cancelar?: string;
  destrutiva?: boolean;
}

interface DadosTransporte {
  serial: string;
  cidade: string;
  obs: string;
  movimentacao: Record<string, unknown>;
}

// Funções que frontend/src/aplicacao/app.ts publica em window (diálogo de confirmação, Transporte, toast).
interface AppAntigo {
  confirmarAcao?: (opcoes: OpcoesConfirmacao) => Promise<boolean>;
  prepararTransporte?: (dados: DadosTransporte) => Promise<unknown>;
  showToast?: (texto: string, tipo?: string) => void;
}

// Lidos na hora do uso, nunca no topo do módulo: uma ação trocada em window (testes) vale em todo lugar (frontend/src/aplicacao/app.ts).
export const appAntigo = (): AppAntigo => window as Window & AppAntigo;

export function casos<K extends keyof Casos>(dados: Dados | null, secao: K): NonNullable<Casos[K]> {
  return (dados?.casos?.[secao] ?? {}) as NonNullable<Casos[K]>;
}
