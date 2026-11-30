import { Fragment, useLayoutEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { LojaRelatorio } from "./relatorio-loja";

// Topo do Relatório mensal (F8): o esqueleto fica no partial; o React preenche por portal as pílulas dos meses, os números
// das sub-abas e o texto do selo, e põe hidden e data-status por efeito. #cockpit-monthly-status segue imperativo em estado.ts.
export interface AlvosRelatorio { pilulas: HTMLElement; selo: HTMLElement; contagens: Record<string, HTMLElement> }

export function PainelRelatorioTopo({ alvos, loja }: { alvos: AlvosRelatorio; loja: LojaRelatorio }) {
  const { pilulas, versao, contagens, selo } = useSyncExternalStore(loja.assinar, loja.ler);
  // Mesma ordem da main: hidden, depois data-status.
  useLayoutEffect(() => {
    if (!contagens) return;
    for (const [nome, alvo] of Object.entries(alvos.contagens)) {
      const c = contagens[nome];
      if (!c) continue;
      alvo.hidden = c.texto === null;
      if (c.status) alvo.dataset.status = c.status;
      else delete alvo.dataset.status;
    }
  }, [alvos, contagens]);
  // Mesma ordem da main: data-status (vazio no mês encerrado), depois hidden.
  useLayoutEffect(() => {
    if (!selo) return;
    alvos.selo.dataset.status = selo.status;
    alvos.selo.hidden = selo.oculto;
  }, [alvos, selo]);
  return (
    <>
      {/* key nova a cada desenho: os nós são recriados, como o replaceChildren (renderMonthlyPeriods devolve o foco à pílula) */}
      {pilulas && createPortal(
        <Fragment key={versao}>
          {pilulas.map(p => (
            <button className="ck-pilula" type="button" aria-pressed={p.pressionado} aria-label={p.rotulo} title={p.rotulo} key={p.chave} onClick={p.aoClicar}>{p.texto}</button>
          ))}
        </Fragment>,
        alvos.pilulas,
      )}
      {selo && createPortal(selo.texto, alvos.selo)}
      {Object.entries(alvos.contagens).map(([nome, alvo]) => createPortal(contagens?.[nome]?.texto ?? null, alvo, nome))}
    </>
  );
}
