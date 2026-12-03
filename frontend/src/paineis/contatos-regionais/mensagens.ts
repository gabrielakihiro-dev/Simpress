// Estado das mensagens dos três modais e dos avisos de configuração (sem React nem DOM: roda em Node).
// O desenho fica em painel-mensagens.tsx; estado.ts só escreve aqui.
export type ChaveStatus = "contato-origem" | "cliente-config" | "representante-regional";
export type PapelStatus = "status" | "alert";

export interface StatusModal {
  texto: string;
  papel: PapelStatus;
  /** Sobe a cada escrita: mesmo texto repetido troca o nó de texto e a região viva anuncia de novo. */
  versao: number;
}

export interface EstadoMensagens {
  status: Readonly<Record<ChaveStatus, StatusModal>>;
  /** `versao` sobe a cada escrita, como nos `status`: repetir a mesma mensagem recria o nó de texto. */
  avisoContatoOrigem: Readonly<{ texto: string; visivel: boolean; versao: number }>;
  avisoCliente: Readonly<{ visivel: boolean }>;
}

/** O que estado.ts enxerga: só escrita. */
export interface SaidaMensagens {
  definirStatus(chave: ChaveStatus, texto: string, papel: PapelStatus): void;
  definirAvisoContatoOrigem(texto: string, visivel: boolean): void;
  definirAvisoCliente(visivel: boolean): void;
}

export interface LojaMensagens extends SaidaMensagens {
  obter(): EstadoMensagens;
  assinar(ouvinte: () => void): () => void;
}

/** `textoAvisoInicial`: o texto que o partial já traz no aviso do contato de origem. */
export function criarLojaMensagens(textoAvisoInicial = ""): LojaMensagens {
  const statusVazio = (): StatusModal => ({ texto: "", papel: "status", versao: 0 });
  let estado: EstadoMensagens = {
    status: { "contato-origem": statusVazio(), "cliente-config": statusVazio(), "representante-regional": statusVazio() },
    avisoContatoOrigem: { texto: textoAvisoInicial, visivel: false, versao: 0 },
    avisoCliente: { visivel: false },
  };
  const ouvintes = new Set<() => void>();
  const trocar = (novo: EstadoMensagens) => {
    estado = novo;
    ouvintes.forEach((ouvinte) => ouvinte());
  };
  return {
    obter: () => estado,
    assinar(ouvinte) {
      ouvintes.add(ouvinte);
      return () => { ouvintes.delete(ouvinte); };
    },
    definirStatus(chave, texto, papel) {
      trocar({ ...estado, status: { ...estado.status, [chave]: { texto, papel, versao: estado.status[chave].versao + 1 } } });
    },
    definirAvisoContatoOrigem(texto, visivel) {
      trocar({ ...estado, avisoContatoOrigem: { texto, visivel, versao: estado.avisoContatoOrigem.versao + 1 } });
    },
    definirAvisoCliente(visivel) {
      trocar({ ...estado, avisoCliente: { visivel } });
    },
  };
}
