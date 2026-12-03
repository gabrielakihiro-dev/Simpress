import { useEffect, useState } from "react";
import { desfazerEventoHistoricoApelidos, excluirRegistroHistorico, type EventoCompleto } from "./estado";
import type { AcoesEventoHistorico } from "./historico-apelidos-puro";

export interface PropsAcoesDetalhe {
  evento: EventoCompleto;
  permitido: AcoesEventoHistorico;
  abrirNaHome?: () => void;
  aoConcluir?: (sucesso: boolean) => Promise<void> | void;
}

type Pendencia = "desfazer" | "excluir" | null;
type TipoPendencia = Exclude<Pendencia, null>;

const pendenciasPorEvento = new Map<string, TipoPendencia>();
const ouvintes = new Set<() => void>();

function notificarPendencias(): void {
  ouvintes.forEach(ouvinte => ouvinte());
}

function notaIndisponivel(evento: EventoCompleto): string {
  if (evento.acao === "hostname_backup") return "Automático: hostname de backup";
  if (evento.tipo === "endereco") {
    return "Endereços são atualizados pela planilha Simpress e não podem ser restaurados manualmente.";
  }
  return "Há uma alteração mais recente para este campo, ou nenhuma ação está disponível para este registro.";
}

export function AcoesDetalheHistorico({ evento, permitido, abrirNaHome, aoConcluir }: PropsAcoesDetalhe) {
  const [, setVersao] = useState(0);

  useEffect(() => {
    const atualizar = () => setVersao(v => v + 1);
    ouvintes.add(atualizar);
    return () => { ouvintes.delete(atualizar); };
  }, []);

  const pendente: Pendencia = pendenciasPorEvento.get(evento.id) ?? null;
  const bloqueado = pendente !== null;

  async function executar(tipo: TipoPendencia, acao: typeof desfazerEventoHistoricoApelidos) {
    if (pendenciasPorEvento.has(evento.id)) return;
    pendenciasPorEvento.set(evento.id, tipo);
    notificarPendencias();
    try {
      await acao(evento, aoConcluir);
    } finally {
      pendenciasPorEvento.delete(evento.id);
      notificarPendencias();
    }
  }

  return (
    <>
      {evento.serial && abrirNaHome ? (
        <button
          type="button"
          className="ck-btn ck-btn--secundario"
          disabled={bloqueado}
          onClick={abrirNaHome}
        >
          Abrir na Home
        </button>
      ) : null}
      {(permitido.desfazer || permitido.excluir) ? (
        <div className="ck-alias-det__par">
          {permitido.desfazer ? (
            <button
              type="button"
              className="ck-btn ck-btn--primario"
              disabled={bloqueado}
              onClick={() => { void executar("desfazer", desfazerEventoHistoricoApelidos); }}
            >
              {pendente === "desfazer" ? "Desfazendo..." : "Restaurar anterior"}
            </button>
          ) : null}
          {permitido.excluir ? (
            <button
              type="button"
              className="ck-btn ck-btn--perigo"
              disabled={bloqueado}
              onClick={() => { void executar("excluir", excluirRegistroHistorico); }}
            >
              {pendente === "excluir" ? "Excluindo..." : permitido.rotuloExcluir}
            </button>
          ) : null}
        </div>
      ) : (
        <p className="ck-nota">{notaIndisponivel(evento)}</p>
      )}
    </>
  );
}
