import { Fragment, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { LinhaHome, LojaHome, RecenteHome, StatusLinhaHome } from "./home-loja";

// Recentes e lista lateral da Home: a section, o ul e o resto do painel ficam no static/index.html e seguem
// imperativos em estado.ts (hidden, aria-busy, aria-activedescendant, destaque e teclado). O React só preenche os dois
// ul por portal, com o mesmo DOM que o createElement antigo criava (sem nós de espaço entre as tags).
export interface AlvosHome { recentes: HTMLElement; lista: HTMLElement }

function Recente({ item }: { item: RecenteHome }) {
  return (
    <li>
      <button type="button" className="ck-recente" data-serial={item.serial} aria-label={item.rotulo} onClick={() => item.aoClicar()}>
        <span className="ck-recente__serie">{item.serial}</span>
        <span className="ck-recente__extra">{item.apelido}</span>
        <span className="ck-recente__extra">{item.cidade}</span>
      </button>
    </li>
  );
}

function Status({ status }: { status: StatusLinhaHome }) {
  return (
    <span className="ck-status" data-status={status.tone}>
      <svg className="ck-ico ck-ico--xs" aria-hidden="true" focusable="false"><use href={`#${status.icon}`}></use></svg>
      {status.label}
    </span>
  );
}

function Linha({ linha }: { linha: LinhaHome }) {
  return (
    <li
      className="ck-item"
      id={linha.id}
      data-serial={linha.serial}
      role="option"
      aria-selected={linha.selecionado ? "true" : "false"}
      tabIndex={-1}
      title={linha.titulo}
      onClick={event => linha.aoClicar(event.currentTarget)}
    >
      <span className="ck-item__serie">{linha.serie}</span>
      <span className="ck-item__local">{linha.cidade}</span>
      <span className="ck-item__sub">{linha.detalhe}</span>
      <span className="ck-item__status">{linha.statuses.map((status, i) => <Status key={i} status={status} />)}</span>
    </li>
  );
}

export function HomeLista({ alvos, loja }: { alvos: AlvosHome; loja: LojaHome }) {
  const { recentes, lista } = useSyncExternalStore(loja.assinar, loja.ler);
  return (
    <>
      {createPortal(<Fragment key={recentes.versao}>{recentes.itens.map((item, i) => <Recente key={i} item={item} />)}</Fragment>, alvos.recentes)}
      {/* key por posição: na mesma versão as linhas só são acrescentadas no fim, nunca reordenadas. */}
      {createPortal(<Fragment key={lista.versao}>{lista.linhas.map((linha, i) => <Linha key={i} linha={linha} />)}</Fragment>, alvos.lista)}
    </>
  );
}
