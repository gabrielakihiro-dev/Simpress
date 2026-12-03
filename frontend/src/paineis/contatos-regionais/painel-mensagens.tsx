import { Fragment, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import type { ChaveStatus, EstadoMensagens } from "./mensagens";

export const ID_STATUS: Readonly<Record<ChaveStatus, string>> = {
  "contato-origem": "status-contato-origem",
  "cliente-config": "status-cliente-config",
  "representante-regional": "status-representante-regional",
};

export interface NosMensagens {
  status: Readonly<Record<ChaveStatus, HTMLElement | null>>;
  avisoContatoOrigem: HTMLElement | null;
  avisoContatoOrigemTexto: HTMLElement | null;
  avisoCliente: HTMLElement | null;
}

export function lerNosMensagens(): NosMensagens {
  const no = (id: string) => document.getElementById(id);
  return {
    status: {
      "contato-origem": no(ID_STATUS["contato-origem"]),
      "cliente-config": no(ID_STATUS["cliente-config"]),
      "representante-regional": no(ID_STATUS["representante-regional"]),
    },
    avisoContatoOrigem: no("aviso-contato-origem"),
    avisoContatoOrigemTexto: no("aviso-contato-origem-texto"),
    avisoCliente: no("aviso-cliente-config"),
  };
}

// O React não controla atributos do nó que recebe um portal: o `role` do <p> de status e a classe `hidden` da faixa de aviso
// (nós do partial, que não mudam) são aplicados aqui, no mesmo commit do texto.
function StatusModal({ alvo, texto, papel, versao }: { alvo: HTMLElement } & EstadoMensagens["status"][ChaveStatus]) {
  useLayoutEffect(() => { alvo.setAttribute("role", papel); }, [alvo, papel]);
  return createPortal(texto ? <Fragment key={versao}>{texto}</Fragment> : null, alvo);
}

function Faixa({ alvo, visivel }: { alvo: HTMLElement; visivel: boolean }) {
  useLayoutEffect(() => { alvo.classList.toggle("hidden", !visivel); }, [alvo, visivel]);
  return null;
}

export function PainelMensagens({ estado, nos }: { estado: EstadoMensagens; nos: NosMensagens }) {
  const chaves = Object.keys(ID_STATUS) as ChaveStatus[];
  return (
    <>
      {chaves.map((chave) => {
        const alvo = nos.status[chave];
        return alvo ? <StatusModal key={chave} alvo={alvo} {...estado.status[chave]} /> : null;
      })}
      {nos.avisoContatoOrigem ? <Faixa alvo={nos.avisoContatoOrigem} visivel={estado.avisoContatoOrigem.visivel} /> : null}
      {nos.avisoContatoOrigemTexto ? createPortal(<Fragment key={estado.avisoContatoOrigem.versao}>{estado.avisoContatoOrigem.texto}</Fragment>, nos.avisoContatoOrigemTexto) : null}
      {nos.avisoCliente ? <Faixa alvo={nos.avisoCliente} visivel={estado.avisoCliente.visivel} /> : null}
    </>
  );
}
