import { Fragment, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { ItemProntidaoDesenho, LojaIndicadores } from "./lojas";

// Itens da Prontidão e listas dos cartões do sino da Home: os <ul> ficam em static/index.html e o React põe os <li> por portal,
// a partir dos dados que estado.ts grava na loja. As props seguem a ordem em que o código antigo punha os atributos, para o DOM
// sair igual; a key com a versão recria os nós a cada gravação, como o replaceChildren fazia (o stagger escreve nos nós).
// O clique em hostnames segue delegado em estado.ts (inicializarAlertasOsDivergencias).

function Icone({ nome }: { nome: string }) {
  return <svg className="ck-ico ck-ico--sm" aria-hidden="true" focusable="false"><use href={`#${nome}`} /></svg>;
}

function Item({ item }: { item: ItemProntidaoDesenho }) {
  const { acao, rotuloEstado } = item;
  return (
    <li className="ck-pront__item" data-status={item.status} id={item.id} data-pendencia={item.pendencia}>
      <span className="ck-pront__ico"><Icone nome={item.icone} /></span>
      <span className="ck-pront__textos">
        <span className="ck-pront__titulo">{item.titulo}</span>
        <span className="ck-pront__meta" title={item.metaTitle}>
          {rotuloEstado ? <><span className="ck-pront__estado">{rotuloEstado}</span>{item.metaTexto}</> : item.metaTexto}
        </span>
        {item.secundario ? <span className="ck-pront__secundario">{item.secundario}</span> : null}
      </span>
      {acao ? (
        <button type="button" id={acao.id} className={acao.classe} aria-label={acao.ariaLabel} onClick={evento => acao.onClick?.(evento.nativeEvent)}>
          <Icone nome={acao.icone} />{acao.rotulo}
        </button>
      ) : null}
    </li>
  );
}

export interface AlvosIndicadores {
  prontidao: HTMLElement | null;
  hostnames: HTMLElement | null;
  semAcesso: HTMLElement | null;
  backups: HTMLElement | null;
}

export function ListasIndicadores({ alvos, loja }: { alvos: AlvosIndicadores; loja: LojaIndicadores }) {
  const prontidao = useSyncExternalStore(loja.assinar, () => loja.ler().prontidao);
  const hostnames = useSyncExternalStore(loja.assinar, () => loja.ler().hostnames);
  const semAcesso = useSyncExternalStore(loja.assinar, () => loja.ler().semAcesso);
  const backups = useSyncExternalStore(loja.assinar, () => loja.ler().backups);
  return (
    <>
      {alvos.prontidao && createPortal(
        <Fragment key={prontidao.versao}>
          {prontidao.erro ? <li className="ck-pront__vazio">{prontidao.aviso}</li> : prontidao.itens.map((item, i) => <Item key={i} item={item} />)}
        </Fragment>,
        alvos.prontidao,
      )}
      {alvos.hostnames && createPortal(
        <Fragment key={hostnames.versao}>
          {hostnames.itens.map(({ serie, texto }, i) => (
            <li key={i}><button type="button" className="ck-btn ck-btn--secundario ck-btn--sm ck-aviso__item-acao" data-serie={serie}>{texto}</button></li>
          ))}
        </Fragment>,
        alvos.hostnames,
      )}
      {alvos.semAcesso && createPortal(
        <Fragment key={semAcesso.versao}>{semAcesso.linhas.map((linha, i) => <li key={i}>{linha}</li>)}</Fragment>,
        alvos.semAcesso,
      )}
      {alvos.backups && createPortal(
        <Fragment key={backups.versao}>{backups.linhas.map((linha, i) => <li key={i}>{linha}</li>)}</Fragment>,
        alvos.backups,
      )}
    </>
  );
}
