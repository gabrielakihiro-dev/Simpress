import { Fragment, useLayoutEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { LojaOs } from "./os-loja";

// KPIs, triagem e números das sub-abas da F6 (OS): o esqueleto fica no partial; o React preenche os alvos por portal e põe
// hidden (triagem), aria-label e data-zero (abas) por efeito. O clique da triagem segue por delegação em estado.ts.
export interface AlvosOs {
  kpis: HTMLElement; triagem: HTMLElement;
  abas: Record<string, { botao: HTMLElement; contagem: HTMLElement }>;
}

export function PainelOsResumo({ alvos, loja }: { alvos: AlvosOs; loja: LojaOs }) {
  const { kpis, triagem, oculta, versao, abas } = useSyncExternalStore(loja.assinar, loja.ler);
  useLayoutEffect(() => {
    if (oculta !== null) alvos.triagem.hidden = oculta; // null: o partial nasce sem hidden
  }, [alvos, oculta, versao]);
  useLayoutEffect(() => {
    if (!abas) return;
    for (const [aba, { botao }] of Object.entries(alvos.abas)) {
      if (!abas[aba]) continue; // aba sem número na loja: o botão fica como estava
      const { n, rotulo } = abas[aba];
      botao.setAttribute("aria-label", rotulo);
      if (n) botao.removeAttribute("data-zero");
      else botao.setAttribute("data-zero", "");
    }
  }, [alvos, abas]);
  return (
    <>
      {kpis && createPortal(kpis.map(([rotulo, valor]) => (
        <div className="ck-kpi" key={rotulo}><span className="ck-kpi__rotulo">{rotulo}</span><strong className="ck-kpi__valor">{valor}</strong></div>
      )), alvos.kpis)}
      {/* key nova a cada desenho: os nós são recriados, como o replaceChildren (selectTicketTriage devolve o foco ao botão clicado) */}
      {triagem && createPortal(
        <Fragment key={versao}>
          <div className="ckp-triagem__cab">
            <h3 className="ckp-triagem__titulo" id="cockpit-tickets-triage-title">Triagem por atualização no Oracle</h3>
            <span className="ck-chamados-triagem__resumo">
              {triagem.resumo}
              <span className="info-tip info-tip--end">
                <button className="info-tip-trigger" type="button" aria-label="Sobre a contagem" aria-describedby="cockpit-tickets-kpis-nota">
                  <svg className="ck-ico ck-ico--sm" aria-hidden="true" focusable="false"><use href="#i-info" /></svg>
                </button>
                <span className="info-tip-text" id="cockpit-tickets-kpis-nota" role="tooltip">KPIs e triagem contam só as OS da sub-aba Abertas.</span>
              </span>
            </span>
          </div>
          <div className="ckp-triagem__nums">
            {triagem.botoes.map(b => (
              <button
                key={b.chave}
                className="ckp-triagem__num ck-chamados-triagem__botao"
                type="button"
                data-triagem={b.chave}
                data-status={b.status || undefined}
                aria-pressed={b.pressionado}
              >
                <span className="ck-chamados-triagem__rotulo">{b.rotulo}</span><span className="ck-chamados-triagem__valor">{b.valor}</span>
              </button>
            ))}
          </div>
        </Fragment>,
        alvos.triagem,
      )}
      {Object.entries(alvos.abas).map(([aba, { contagem }]) => createPortal(String(abas?.[aba]?.n ?? 0), contagem, aba))}
    </>
  );
}
