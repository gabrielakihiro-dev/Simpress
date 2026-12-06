// Regras de tela da Cobertura de Equipamentos, sem DOM nem rede: selos, contagens das abas, alertas e quais ações
// cada registro oferece. A decisão de verdade é sempre do servidor (rev e transições); aqui só se evita mostrar
// botões que o servidor recusaria.

import type {
  AcaoVaga,
  AlertaCobertura,
  Dados,
  Demanda,
  Devolucao,
  Disponibilidade,
  Movimentacao,
  Reserva,
  Vaga,
} from "./tipos";

interface PendenciaAlerta {
  movimentacao?: { id?: string; serie?: unknown };
}

export const SITUACAO: Readonly<Record<string, { texto: string; status: string }>> = Object.freeze({
  atendivel: { texto: "Atendível", status: "ok" },
  condicionada: { texto: "Condicionada", status: "alerta" },
  sem_cobertura: { texto: "Sem cobertura", status: "erro" },
  entregue: { texto: "Entregue", status: "ok" },
  excedente: { texto: "Excedente", status: "alerta" },
});

export const SELO_STATUS: Readonly<Record<string, string>> = Object.freeze({
  "Transferência": "info",
  "Prazo perdido": "erro",
  "Kit pronto": "ok",
  "Reserva vencida": "alerta",
  "Em movimento": "info",
  "Recebida com divergência": "erro",
});

export const ESTADO_MOVIMENTACAO: Readonly<Record<string, string>> = Object.freeze({
  preparada: "Preparada",
  gerada: "Planilha gerada",
  coletada: "Coletada",
  em_transito: "Em trânsito",
  recebida: "Recebida",
  recebida_com_divergencia: "Recebida com divergência",
  encerrada: "Encerrada",
  cancelada: "Cancelada",
});

export const ESTADO_RESERVA: Readonly<Record<string, string>> = Object.freeze({ ativa: "Ativa", em_espera: "Em espera", consumida: "Consumida", cancelada: "Cancelada" });
export const SITUACAO_DEVOLUCAO: Readonly<Record<string, string>> = Object.freeze({ prevista: "Prevista", atrasada: "Atrasada", recebida: "Recebida", cancelada: "Cancelada" });
export const DISPONIBILIDADE: Readonly<Record<string, string>> = Object.freeze({
  disponivel: "Disponível",
  em_manutencao: "Em manutenção",
  indisponivel: "Indisponível",
  a_confirmar: "A confirmar",
  entregue: "Entregue",
});
export const TIPOS_DIVERGENCIA = Object.freeze<[string, string][]>([
  ["serie_diferente", "Série diferente"],
  ["item_faltando", "Item faltando"],
  ["avaria", "Avaria"],
]);
const ITENS_KIT: Readonly<Record<string, string>> = Object.freeze({ notebook: "Notebook", carregador: "Carregador", monitor: "Monitor", preparacao: "Preparação" });
const BLOQUEIO: Readonly<Record<string, string>> = Object.freeze({
  reserva_ativa: "Reservada",
  reserva_vencida_em_revisao: "Reserva vencida em revisão",
  reserva_em_espera: "Reserva em espera",
  movimentacao_aberta: "Em movimento",
  devolucao_pendente: "Devolução pendente",
  manutencao: "Em manutenção",
  sem_disponibilidade: "Sem disponibilidade confirmada",
});

const MOV_ABERTAS = new Set<string>(["preparada", "gerada", "coletada", "em_transito", "recebida_com_divergencia"]);
const RESERVAS_ABERTAS = new Set<string>(["ativa", "em_espera"]);

const lista = <T = unknown>(valor: unknown): T[] => (Array.isArray(valor) ? (valor as T[]) : []);
const valores = <T>(valor: Record<string, T> | undefined): T[] => (valor && typeof valor === "object" ? Object.values(valor) : []);
const casos = (dados?: Dados | null) => (dados && typeof dados.casos === "object" && dados.casos) || {};

// Mesma dobra de cidade do servidor (sem acento, sem caixa, espaços únicos).
export function dobrar(valor?: unknown): string {
  return String(valor || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/\s+/).filter(Boolean).join(" ");
}

// Mesma chave de série do servidor (chave_serie): só letras e números, maiúsculas.
export function chaveSerie(valor?: unknown): string {
  return String(valor || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function formatarData(iso?: unknown): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

export function selosDaVaga(vaga?: Vaga | null): { texto: string; status: string }[] {
  const situacao = vaga?.situacao ? SITUACAO[vaga.situacao] : undefined;
  const selos = situacao ? [{ texto: situacao.texto, status: situacao.status }] : [];
  for (const selo of lista<string>(vaga?.selos)) selos.push({ texto: String(selo), status: SELO_STATUS[selo] || "info" });
  return selos;
}

export function reservasAbertas(dados?: Dados | null): Reserva[] {
  return valores(casos(dados).reservas).filter(r => Boolean(r?.estado && RESERVAS_ABERTAS.has(r.estado)));
}

export function movimentacoesAbertas(dados?: Dados | null): Movimentacao[] {
  return valores(casos(dados).movimentacoes).filter(m => Boolean(m?.estado && MOV_ABERTAS.has(m.estado)));
}

// Vaga excedente: reserva/movimentação dela, achadas SEM o filtro de tipo (a série pode estar fora de `equipamentos`).
export function reservaDaVagaExcedente(dados: Dados | null | undefined, vaga: Vaga): Reserva | undefined {
  return vaga.situacao === "excedente" && vaga.reserva_id ? reservasAbertas(dados).find(r => r.id === vaga.reserva_id) : undefined;
}

export function movimentacaoDaVagaExcedente(dados: Dados | null | undefined, vaga: Vaga): Movimentacao | undefined {
  return vaga.situacao === "excedente" && vaga.movimentacao_id
    ? movimentacoesAbertas(dados).find(m => m.id === vaga.movimentacao_id && acoesDaMovimentacao(m).includes("cancelar")) : undefined;
}

export function devolucoesAbertas(dados?: Dados | null): Devolucao[] {
  return valores(casos(dados).devolucoes).filter(d => d?.estado === "prevista");
}

export const AVISO_EXCEDENTE = "Mais reservas do que vagas: desfaça uma reserva.";

export function contagensAbas(dados?: Dados | null): Record<string, number> {
  return {
    necessidades: lista<Vaga>(dados?.vagas).filter(v => v?.situacao !== "excedente").length,
    disponiveis: valores(casos(dados).disponibilidade).length,
    reservas: reservasAbertas(dados).length,
    movimento: movimentacoesAbertas(dados).length,
    devolucoes: devolucoesAbertas(dados).length,
  };
}

// pendencias: itens de pendenciaSemVinculo() (frontend/src/paineis/historico-transferencias/vinculo.ts).
export function alertas(dados?: Dados | null, pendencias?: PendenciaAlerta[] | null): AlertaCobertura[] {
  const saida: AlertaCobertura[] = [];
  const semCobertura = Number(dados?.contagens?.sem_cobertura) || 0;
  if (semCobertura > 0) saida.push({ tipo: "sem_cobertura", texto: `Vagas sem cobertura: ${semCobertura}`, gravidade: "urgente" });
  if (lista<Vaga>(dados?.vagas).some(v => v?.situacao === "excedente")) saida.push({ tipo: "excedente", texto: AVISO_EXCEDENTE, gravidade: "atencao" });
  if (lista(dados?.reservas_vencidas).length) saida.push({ tipo: "reservas_vencidas", texto: "Reservas vencidas — revisar", gravidade: "atencao" });
  if (dados?.manutencao && dados.manutencao.verificada === false) {
    saida.push({ tipo: "manutencao", texto: "Manutenção não verificada", detalhe: String(dados.manutencao.aviso || ""), gravidade: "atencao" });
  }
  for (const item of lista<PendenciaAlerta>(pendencias)) {
    const id = item?.movimentacao?.id;
    if (id) saida.push({ tipo: "sem_vinculo", texto: "Planilha baixada sem vínculo", movimentacaoId: String(id), serie: String(item.movimentacao?.serie || ""), gravidade: "atencao" });
  }
  return saida;
}

export function acaoDaVaga(vaga?: Vaga | null): AcaoVaga | null {
  if (!vaga || vaga.reserva_id) return null;
  if (vaga.situacao === "atendivel" && vaga.serie) return { tipo: "reservar", rotulo: "Reservar", corpo: { demanda_id: vaga.demanda_id, serie: vaga.serie } };
  if (vaga.situacao === "condicionada" && vaga.devolucao_id) {
    return { tipo: "reservar_espera", rotulo: "Reservar em espera", corpo: { demanda_id: vaga.demanda_id, devolucao_id: vaga.devolucao_id } };
  }
  return null;
}

// Ações de uma reserva aberta. "local" só quando a máquina já está na cidade da necessidade.
export function acoesDaReserva(reserva?: Reserva | null, demanda?: Partial<Demanda> | null, disponibilidade?: Disponibilidade | null, bloqueada = false): string[] {
  if (!reserva) return [];
  if (reserva.estado === "em_espera") return ["cancelar"];
  if (reserva.estado !== "ativa") return [];
  const acoes = ["renovar", "cancelar"];
  if (reserva.kit_pronto && !reserva.vencida && !bloqueada) {
    acoes.push("preparar");
    if (dobrar(demanda?.cidade) && dobrar(disponibilidade?.cidade) === dobrar(demanda?.cidade)) acoes.push("local");
  }
  return acoes;
}

export function itensKit(reserva?: Reserva | null): { item: string; rotulo: string; marcado: boolean }[] {
  const kit = reserva?.kit && typeof reserva.kit === "object" ? reserva.kit : {};
  return Object.keys(kit).map(item => ({ item, rotulo: ITENS_KIT[item] || item, marcado: Boolean(kit[item]) }));
}

export function acoesDaMovimentacao(mov?: Movimentacao | null): string[] {
  if (!mov) return [];
  const estado = mov.estado;
  // "cancelar" em preparada, gerada e coletada (transporte): o servidor devolve a reserva com a validade original.
  // Em trânsito não: a máquina pode estar na estrada; a saída é receber com divergência e cancelar e reabrir a vaga.
  if (estado === "preparada" && mov.tipo === "transporte") return mov.historico_id ? ["cancelar"] : ["vincular", "cancelar"];
  if (estado === "preparada" && mov.tipo === "local") return ["receber", "cancelar"];
  if (estado === "gerada") return ["coletada", "cancelar"];
  if (estado === "coletada") return ["em_transito", "cancelar"];
  if (estado === "em_transito") return ["receber"];
  if (estado === "recebida_com_divergencia") return ["resolver"];
  return [];
}

export function textoBloqueio(motivo?: unknown): string {
  return BLOQUEIO[motivo as string] || String(motivo || "");
}

// Erros do servidor chegam como {detail: {codigo, mensagem}}; 422 do Pydantic chega como lista.
export function mensagemErro(corpo?: Record<string, unknown> | null, status?: number): string {
  const detail = corpo?.detail;
  if (detail && typeof detail === "object" && !Array.isArray(detail) && "mensagem" in detail && typeof detail.mensagem === "string" && detail.mensagem) return detail.mensagem;
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail) && detail.length) return "Dados inválidos: confira os campos e tente de novo.";
  if (status === 0) return "Sem resposta do servidor local. Tente de novo.";
  return "Não foi possível concluir a ação da cobertura.";
}

export function exigeConferenciaManutencao(dados?: Dados | null): boolean {
  return Boolean(dados?.manutencao) && dados!.manutencao!.verificada === false;
}
