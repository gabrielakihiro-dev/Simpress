// Ações de escrita da Cobertura. Os diálogos são sempre os do app antigo (window.confirmarAcao, #modal-confirmar-acao):
// este painel não desenha diálogo próprio e nunca gera planilha (prepararTransporte só preenche o Transporte).
import { tentarVincularDeNovo } from "../historico-transferencias/vinculo";
import { carregarCobertura, escrever, ler } from "./estado";
import * as modelo from "./modelo";
import {
  appAntigo,
  type AcaoVaga,
  type Demanda,
  type Devolucao,
  type Movimentacao,
  type Reserva,
  type ReservaCriada,
  type Vaga,
} from "./tipos";
import type { Rotas } from "../../api-tipos.gerado";

type Corpo<R extends keyof Rotas> = Rotas[R]["corpo"];

// Devolve a reserva criada (o aviso "Desfazer" usa id e rev dela) ou null se o operador desistiu ou a gravação falhou.
// Sem pendência de manutenção a confirmação é "Reservar <série>?"; com pendência vale só a de "Manutenção não verificada".
export async function reservar(acao: AcaoVaga, vaga?: Vaga): Promise<ReservaCriada | null> {
  const corpo: Corpo<"POST /api/cobertura/reservas"> = { ...acao.corpo, manutencao_conferida: false };
  const { dados } = ler();
  if (modelo.exigeConferenciaManutencao(dados)) {
    const confirmado = await appAntigo().confirmarAcao?.({
      titulo: "Manutenção não verificada",
      mensagem: `${dados?.manutencao?.aviso || "A fonte de manutenção não pôde ser lida."} Confirme que a máquina não está em manutenção antes de reservar.`,
      confirmar: acao.rotulo,
      destrutiva: false,
    });
    if (!confirmado) return null;
    corpo.manutencao_conferida = true;
  } else if (acao.tipo === "reservar") {
    const confirmado = await appAntigo().confirmarAcao?.({
      titulo: `Reservar ${vaga?.serie || acao.corpo.serie}?`,
      mensagem: String(vaga?.cidade || "—"),
      confirmar: "Confirmar",
      cancelar: "Cancelar",
      destrutiva: false,
    });
    if (!confirmado) return null;
  }
  const res = await escrever("POST /api/cobertura/reservas", { corpo }, "Reserva registrada.");
  if (!res) return null;
  return {
    id: typeof res.id === "string" ? res.id : undefined,
    rev: typeof res.rev === "number" ? res.rev : undefined,
    serie: typeof res.serie === "string" ? res.serie : undefined,
  };
}

// Desfaz a reserva recém-criada sem nova confirmação: é o cancelamento direto da reserva, com o rev devolvido na criação.
export const desfazerReserva = (reserva: ReservaCriada) =>
  escrever(
    "POST /api/cobertura/reservas/{reserva_id}/cancelar",
    { caminho: { reserva_id: reserva.id || "" }, corpo: { rev: reserva.rev ?? 0 } },
    `${reserva.serie || ""} voltou para Disponíveis`,
  );

export async function cancelarNecessidade(demanda: Demanda) {
  const ok = await appAntigo().confirmarAcao?.({
    titulo: "Cancelar necessidade",
    mensagem: `A necessidade de ${demanda.cidade} (${modelo.formatarData(demanda.data)}) será cancelada.`,
    confirmar: "Cancelar necessidade",
    cancelar: "Voltar",
  });
  if (ok) await escrever("POST /api/cobertura/demandas/{demanda_id}/cancelar", { caminho: { demanda_id: demanda.id }, corpo: { rev: demanda.rev } }, "Necessidade cancelada.");
}

export function disponibilidade(serie: string, estado: Corpo<"POST /api/cobertura/disponibilidade">["estado"], rev?: number | null, cidade?: string) {
  const corpo: Corpo<"POST /api/cobertura/disponibilidade"> = { serie, estado };
  if (cidade) corpo.cidade = cidade;
  if (rev !== undefined && rev !== null) corpo.rev = rev;
  return escrever("POST /api/cobertura/disponibilidade", { corpo }, "Disponibilidade registrada.");
}

export const renovarReserva = (reserva: Reserva) =>
  escrever("POST /api/cobertura/reservas/{reserva_id}/renovar", { caminho: { reserva_id: reserva.id }, corpo: { rev: reserva.rev } }, "Reserva renovada.");

// item é a chave do kit lida do arquivo; chave desconhecida volta 422 do servidor, como antes.
export const alterarKit = (reserva: Reserva, item: string, marcado: boolean) =>
  escrever("POST /api/cobertura/reservas/{reserva_id}/kit",
    { caminho: { reserva_id: reserva.id }, corpo: { item: item as Corpo<"POST /api/cobertura/reservas/{reserva_id}/kit">["item"], marcado, rev: reserva.rev } });

export const entregarSemTransporte = (reserva: Reserva) =>
  escrever("POST /api/cobertura/movimentacoes", { corpo: { reserva_id: reserva.id, rev: reserva.rev, tipo: "local" } },
    "Entrega sem Transporte registrada; confirme o recebimento em Em movimento.");

export async function cancelarReserva(reserva: Reserva) {
  const ok = await appAntigo().confirmarAcao?.({
    titulo: "Cancelar reserva",
    mensagem: `A reserva da série ${reserva.serie} será cancelada e a vaga volta a ficar aberta.`,
    confirmar: "Cancelar reserva",
    cancelar: "Voltar",
  });
  if (ok) await escrever("POST /api/cobertura/reservas/{reserva_id}/cancelar", { caminho: { reserva_id: reserva.id }, corpo: { rev: reserva.rev } }, "Reserva cancelada.");
}

// Só preenche o Transporte; quem gera a planilha é sempre o operador. Devolve a movimentação criada, ou null se a gravação falhou (a folha só fecha no sucesso).
export async function prepararTransporte(reserva: Reserva, demanda?: Partial<Demanda>) {
  const mov = await escrever("POST /api/cobertura/movimentacoes", { corpo: { reserva_id: reserva.id, rev: reserva.rev, tipo: "transporte" } },
    "Transporte preparado: confira os dados e gere a planilha no Transporte.");
  if (!mov) return null;
  await appAntigo().prepararTransporte?.({
    serial: typeof mov.serie === "string" ? mov.serie : "",
    cidade: typeof mov.destino_cidade === "string" ? mov.destino_cidade : "",
    obs: demanda?.observacao || "",
    movimentacao: mov,
  });
  return mov;
}

export function mudarEstado(
  mov: Movimentacao,
  estado: Corpo<"POST /api/cobertura/movimentacoes/{movimentacao_id}/estado">["estado"],
  extra: Omit<Corpo<"POST /api/cobertura/movimentacoes/{movimentacao_id}/estado">, "estado" | "rev">,
  sucesso: string,
) {
  return escrever("POST /api/cobertura/movimentacoes/{movimentacao_id}/estado",
    { caminho: { movimentacao_id: mov.id }, corpo: { estado, rev: mov.rev, ...extra } }, sucesso);
}

export async function cancelarMovimentacao(mov: Movimentacao) {
  const ok = await appAntigo().confirmarAcao?.({
    titulo: "Cancelar movimentação",
    mensagem: `A movimentação da série ${mov.serie} será cancelada e a reserva volta a ficar ativa.`
      + (mov.estado === "preparada" ? "" : " A planilha de Transporte já foi gerada e continua no histórico de transferências.")
      + (mov.estado === "coletada" ? " O Transporte já coletou a máquina: confirme que ela voltou antes de cancelar, porque a série fica livre para outra demanda." : ""),
    confirmar: "Cancelar movimentação",
    cancelar: "Voltar",
  });
  if (ok) await mudarEstado(mov, "cancelada", {}, "Movimentação cancelada; reserva devolvida.");
}

export const vincularHistorico = (mov: Movimentacao, historicoId: string) =>
  escrever("POST /api/cobertura/movimentacoes/{movimentacao_id}/vincular-historico",
    { caminho: { movimentacao_id: mov.id }, corpo: { historico_id: historicoId, rev: mov.rev } }, "Transferência vinculada.");

export const resolverDivergencia = (mov: Movimentacao, corpo: Omit<Corpo<"POST /api/cobertura/movimentacoes/{movimentacao_id}/resolver-divergencia">, "rev">, sucesso: string) =>
  escrever("POST /api/cobertura/movimentacoes/{movimentacao_id}/resolver-divergencia",
    { caminho: { movimentacao_id: mov.id }, corpo: { ...corpo, rev: mov.rev } }, sucesso);

export async function cancelarEReabrirVaga(mov: Movimentacao) {
  const ok = await appAntigo().confirmarAcao?.({
    titulo: "Cancelar e reabrir vaga",
    mensagem: `A movimentação da série ${mov.serie} será cancelada e a vaga volta a ficar aberta.`,
    confirmar: "Cancelar e reabrir vaga",
    cancelar: "Voltar",
  });
  if (ok) await resolverDivergencia(mov, { resolucao: "cancelar" }, "Movimentação cancelada; vaga reaberta.");
}

export function acaoDevolucao(dev: Devolucao, sufixo: "reprogramar", corpo: { data_prevista: string }, sucesso: string): Promise<Record<string, unknown> | null>;
export function acaoDevolucao(dev: Devolucao, sufixo: "receber" | "cancelar", corpo: Record<string, never>, sucesso: string): Promise<Record<string, unknown> | null>;
export function acaoDevolucao(
  dev: Devolucao,
  sufixo: "reprogramar" | "receber" | "cancelar",
  corpo: { data_prevista: string } | Record<string, never>,
  sucesso: string,
) {
  if (sufixo === "reprogramar") {
    const dataPrevista = "data_prevista" in corpo ? corpo.data_prevista : "";
    return escrever("POST /api/cobertura/devolucoes/{devolucao_id}/reprogramar", { caminho: { devolucao_id: dev.id }, corpo: { rev: dev.rev, data_prevista: dataPrevista } }, sucesso);
  }
  const rota = sufixo === "receber"
    ? "POST /api/cobertura/devolucoes/{devolucao_id}/receber"
    : "POST /api/cobertura/devolucoes/{devolucao_id}/cancelar";
  return escrever(rota, { caminho: { devolucao_id: dev.id }, corpo: { rev: dev.rev } }, sucesso);
}

export async function cancelarDevolucao(dev: Devolucao) {
  const ok = await appAntigo().confirmarAcao?.({
    titulo: "Cancelar devolução",
    mensagem: `A devolução prevista da série ${dev.serie} será cancelada.`,
    confirmar: "Cancelar devolução",
    cancelar: "Voltar",
  });
  if (ok) await acaoDevolucao(dev, "cancelar", {}, "Devolução cancelada.");
}

// Reavalia o vínculo da planilha de Transporte (../historico-transferencias/vinculo.ts) e relê a cobertura.
export async function tentarDeNovo(movimentacaoId: unknown) {
  await tentarVincularDeNovo(movimentacaoId);
  await carregarCobertura();
}
