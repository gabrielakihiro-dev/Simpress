import { Fragment, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { LojaApelidos } from "./apelidos-loja";

// KPIs e lista por dia do Histórico de apelidos (F7): o esqueleto fica no partial; o React preenche os alvos por portal.
// O detalhe, as abas e os filtros seguem imperativos em estado.ts.
export interface AlvosApelidos { kpis: HTMLElement; lista: HTMLElement }

export function PainelApelidos({ alvos, loja }: { alvos: AlvosApelidos; loja: LojaApelidos }) {
  const { kpis, lista, versao } = useSyncExternalStore(loja.assinar, loja.ler);
  const papel = alvos.lista.getAttribute("role") === "list" ? "listitem" : undefined;
  return (
    <>
      {kpis && createPortal(kpis.map(([rotulo, valor]) => (
        <div className="ck-kpi" key={rotulo}><span className="ck-kpi__rotulo">{rotulo}</span><strong className="ck-kpi__valor">{valor}</strong></div>
      )), alvos.kpis)}
      {/* key nova a cada escrita: os nós são recriados, como o replaceChildren (o foco cai no body; a linha selecionada o recupera ao clicar) */}
      {lista && createPortal(
        <Fragment key={versao}>
          {lista.tipo === "vazio" && <p className="ck-lista__vazio" role={papel}>{lista.texto}</p>}
          {lista.tipo === "erro" && <p className="ck-nota ck-nota--erro" role={papel}>{lista.texto}</p>}
          {lista.tipo === "grupos" && lista.grupos.map((g, i) => (
            <section className="ck-alias-grupo" key={i}>
              <h3 className="ck-alias-grupo__cab">
                <span>{g.rotulo}</span>
                <span className="ck-alias-selo-n">{String(g.total)}<span className="sr-only">{` ${g.complemento}`}</span></span>
              </h3>
              <ul className="ck-alias-grupo__lista">
                {g.linhas.map((l, j) => (
                  <li className="ck-ferr-item" key={j}>
                    <button className="ck-alias-linha" type="button" aria-pressed={l.pressionado} onClick={l.aoClicar}>
                      <span className="ck-alias-linha__topo">
                        <span className="ck-alias-chip" data-alias-tipo={l.tipo}>{l.rotuloTipo}</span>
                        <strong className="ck-alias-linha__serie" title={l.serie}>{l.serie}</strong>
                        <span className="ck-alias-linha__hora">{l.hora}</span>
                      </span>
                      {"aviso" in l.mudanca
                        ? <span className="ck-alias-linha__mudanca">{l.mudanca.aviso}</span>
                        : (
                          <span className="ck-alias-linha__mudanca">
                            <span className="ck-alteracao__antes">{l.mudanca.antes}</span>
                            <span className="ck-alias-seta" aria-hidden="true">→</span>
                            <strong>{l.mudanca.depois}</strong>
                          </span>
                        )}
                      {l.acao && <span className="ck-alias-selo">Ação disponível</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {lista.tipo === "grupos" && lista.aoCarregarMais && (
            <div className="ck-alias-mais">
              <button className="ck-btn ck-btn--secundario ck-btn--sm" type="button" id="cockpit-alias-more" onClick={lista.aoCarregarMais}>Carregar mais</button>
            </div>
          )}
        </Fragment>,
        alvos.lista,
      )}
    </>
  );
}
