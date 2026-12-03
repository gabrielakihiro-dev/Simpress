import { Fragment, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import type { EstadoExibicao } from "./exibicao";

export interface NosExibicao {
  cidade: HTMLElement | null;
  usuario: HTMLElement | null;
  nomePessoa: HTMLElement | null;
  botaoEditarNome: HTMLElement | null;
  contadorEdicao: HTMLElement | null;
}

export function lerNosExibicao(): NosExibicao {
  const no = (id: string) => document.getElementById(id);
  return {
    cidade: no("card-cidade"),
    usuario: no("card-usuarios-logados"),
    nomePessoa: no("card-nome-pessoa"),
    botaoEditarNome: no("btn-editar-nome-pessoa"),
    contadorEdicao: no("ck-dados-edicao-texto"),
  };
}

// O React não controla atributos do nó que recebe um portal: `title`, as classes `equipment-user-ambiguous` e `hidden` e
// `aria-expanded` (nós do partial, que não mudam) são aplicados aqui, no mesmo commit do texto. A classe `hidden` do botão
// de editar nome e dos formulários continua com o estado.ts (imperativa): este componente não toca nelas.
function Usuario({ alvo, usuario }: { alvo: HTMLElement; usuario: EstadoExibicao["usuario"] }) {
  const { titulo, ambiguo, oculto } = usuario;
  useLayoutEffect(() => {
    if (titulo) alvo.title = titulo;
    else alvo.removeAttribute("title");
  }, [alvo, titulo]);
  useLayoutEffect(() => { alvo.classList.toggle("equipment-user-ambiguous", ambiguo); }, [alvo, ambiguo]);
  useLayoutEffect(() => { alvo.classList.toggle("hidden", oculto); }, [alvo, oculto]);
  return createPortal(usuario.texto || null, alvo);
}

function NomePessoa({ alvo, nomePessoa }: { alvo: HTMLElement; nomePessoa: EstadoExibicao["nomePessoa"] }) {
  const { oculto } = nomePessoa;
  useLayoutEffect(() => { alvo.classList.toggle("hidden", oculto); }, [alvo, oculto]);
  return createPortal(nomePessoa.texto || null, alvo);
}

function BotaoEditarNome({ alvo, botao }: { alvo: HTMLElement; botao: EstadoExibicao["botaoEditarNome"] }) {
  const { expandido } = botao;
  useLayoutEffect(() => { alvo.setAttribute("aria-expanded", String(expandido)); }, [alvo, expandido]);
  return createPortal(botao.texto, alvo);
}

export function PainelExibicao({ estado, nos }: { estado: EstadoExibicao; nos: NosExibicao }) {
  return (
    <>
      {nos.cidade ? createPortal(estado.cidade || null, nos.cidade) : null}
      {nos.usuario ? <Usuario alvo={nos.usuario} usuario={estado.usuario} /> : null}
      {nos.nomePessoa ? <NomePessoa alvo={nos.nomePessoa} nomePessoa={estado.nomePessoa} /> : null}
      {nos.botaoEditarNome ? <BotaoEditarNome alvo={nos.botaoEditarNome} botao={estado.botaoEditarNome} /> : null}
      {nos.contadorEdicao ? createPortal(<Fragment key={estado.contadorEdicao.versao}>{estado.contadorEdicao.texto}</Fragment>, nos.contadorEdicao) : null}
    </>
  );
}
