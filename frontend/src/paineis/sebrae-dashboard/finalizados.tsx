import { Fragment, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Bloco, Estrela } from "./ilhas-destaque";
import type { CartaoFinalizado, Finalizados, IlhasDestaque } from "./lojas";

// Cartões da aba Finalizados (#sebrae-finalizados-lista): `li > details.sebrae-finalizado > summary + article`, só leitura. Os dados vêm prontos
// de estado.ts; cliques e escritas continuam lá (ponte `Finalizados`). Props na ordem em que o código imperativo punha os atributos, para o DOM
// sair igual. O React nunca controla `hidden` do li (aplicarVisao), `open` do details (definirAberta) nem `value`: o valor entra por ref, sem atributo.

const porRef = (valor: string) => (no: HTMLInputElement | HTMLTextAreaElement | null) => { if (no) no.value = valor; };

function SeloDestaque({ numero, destaque }: { numero: string; destaque: boolean }) {
  return <span className="ck-badge sebrae-selo-destaque" data-status="alerta" data-sebrae-destaque-selo={numero} hidden={!destaque}><Estrela /></span>;
}

// Só este componente assina a loja das ilhas: marcar/tirar destaque não redesenha o cartão.
function BlocoLigado({ numero, ilhas }: { numero: string; ilhas: IlhasDestaque }) {
  const ligado = useSyncExternalStore(ilhas.loja.assinar, () => Boolean(ilhas.loja.ler().ligados[numero]));
  return <Bloco numero={numero} ligado={ligado} ilhas={ilhas} />;
}

function Zona({ sufixo, titulo, selo, aviso = false, children }: { sufixo: string; titulo: string; selo: string; aviso?: boolean; children: ReactNode }) {
  return (
    <div className={`sebrae-zona sebrae-zona--${sufixo}`} role="group" aria-label={titulo}>
      <div className={`sebrae-zona__cab${aviso ? " sebrae-zona__cab--aviso" : ""}`}><h4 className="sebrae-zona__titulo">{titulo}</h4><span className="sebrae-zona__selo">{selo}</span></div>
      {children}
    </div>
  );
}

const Campo = ({ rotulo, children }: { rotulo: string; children: ReactNode }) => <label className="ck-campo"><span className="ck-campo__rotulo">{rotulo}</span>{children}</label>;

function Cartao({ c, ilhas, ponte }: { c: CartaoFinalizado; ilhas: IlhasDestaque; ponte: Finalizados }) {
  const { numero } = c;
  return (
    <li data-numero={numero}>
      <details className="sebrae-finalizado" data-numero={numero} onToggle={evento => evento.target === evento.currentTarget && ponte.aoAlternar(evento.currentTarget, numero)}>
        <summary className="sebrae-finalizado__resumo" onClick={evento => ponte.aoClicarResumo(evento.currentTarget.parentElement as HTMLElement)}>
          {c.outroTecnico ? <span>{c.resumo}{" "}<span className="ck-badge sebrae-selo" data-status="info">Finalizado por outro técnico</span></span> : c.resumo}
          <SeloDestaque numero={numero} destaque={c.destaque} />
        </summary>
        <article className={`sebrae-chamado sebrae-chamado--finalizado${c.destaque ? " sebrae-chamado--destaque" : ""}`} data-numero={numero}>
          <header className="sebrae-chamado__cab">
            <button type="button" className="sebrae-chamado__recolher" aria-expanded="true" aria-label="Recolher chamado" onClick={evento => ponte.aoRecolher(evento.currentTarget)}>
              <svg className="ck-ico ck-ico--xs " aria-hidden="true" focusable="false"><use href="#i-chevron-up" /></svg>
            </button>
            <h3 className="sebrae-chamado__titulo">{numero}{" · "}<span className="sebrae-chamado__assunto">{c.titulo}</span></h3>
            <span className="ck-badge sebrae-chamado__selo" data-status="ok">Finalizado</span>
            <SeloDestaque numero={numero} destaque={c.destaque} />
          </header>
          <Zona sufixo="solicitacao" titulo="Solicitação" selo="Somente leitura">
            {c.fatos.length ? (
              <dl className="ck-fatos sebrae-chamado__auto">
                {c.fatos.map(([rotulo, valor], i) => (
                  <div key={i}>
                    <dt>{rotulo}</dt>
                    {rotulo === "OS" && valor && valor !== "—"
                      ? <dd><button className="sebrae-chamado__os" type="button" aria-label={`Abrir a OS ${valor} na janela Chamado × OS`} onClick={evento => ponte.aoAbrirOs(numero, c.serie, valor, evento.currentTarget)}>{valor}</button></dd>
                      : <dd>{valor}</dd>}
                  </div>
                ))}
              </dl>
            ) : null}
            {c.detalhes.length ? (
              <div className="sebrae-chamado__detalhes">
                {c.detalhes.map(([rotulo, texto], i) => rotulo === "Descrição" ? (
                  <details key={i} className="sebrae-chamado__texto sebrae-chamado__texto--direto" open>
                    <summary tabIndex={-1} onClick={evento => evento.preventDefault()}>{rotulo}</summary><p>{texto || "Vazio"}</p>
                  </details>
                ) : (
                  <details key={i} className="sebrae-chamado__texto"><summary>{rotulo}</summary><p>{texto || "Vazio"}</p></details>
                ))}
              </div>
            ) : null}
          </Zona>
          <Zona sufixo="classificacao" titulo="Classificação operacional" selo="Preenchimento manual">
            <div className="sebrae-chamado__manuais">
              {c.manuais.map(([letra, rotulo, valor]) => (
                <Campo key={letra} rotulo={rotulo}>
                  <input type="text" className={`ck-entrada ck-entrada--sm${letra === "D" && valor === "FINALIZADO" ? " sebrae-status--finalizado" : ""}`} disabled data-sebrae-campo={letra} ref={porRef(valor)} />
                </Campo>
              ))}
            </div>
            <div className="sebrae-chamado__observacao">
              <Campo rotulo="Observação do andamento">
                <textarea className="ck-entrada" rows={2} maxLength={4000} placeholder=" " data-sebrae-observacao={numero} readOnly ref={porRef(c.observacao)} />
              </Campo>
            </div>
            <div className="sebrae-destaque__acao"><BlocoLigado numero={numero} ilhas={ilhas} /></div>
          </Zona>
          <Zona sufixo="finalizacao" titulo="Finalização no SoftExpert" selo="Concluída" aviso>
            <div className="sebrae-final__corpo">
              <div className="sebrae-final__texto">
                <Campo rotulo="Descrição para Finalizar o Chamado">
                  <textarea className="ck-entrada" rows={3} readOnly placeholder=" " data-sebrae-descricao={numero} ref={porRef(c.descricao)} />
                </Campo>
              </div>
              <div className="sebrae-final__anexo">
                <p className="ck-campo__ajuda sebrae-chamado__pdf" data-anexado={c.pdf ? "" : undefined}>{c.pdf ? `PDF anexado: ${c.pdf}` : "Nenhum PDF anexado."}</p>
                {c.pdfRemocaoPendente ? (
                  <>
                    <button type="button" className="ck-btn ck-btn--fantasma ck-btn--sm" data-sebrae-pdf-remocao={numero} onClick={evento => ponte.aoRemoverPdf(numero, evento.currentTarget)}>Tentar remover novamente o PDF antigo</button>
                    <p className="ck-campo__ajuda" role="status">Remoção de PDF pendente.</p>
                  </>
                ) : null}
              </div>
              <div className="sebrae-final__rodape">
                <p className="ck-cartao__meta sebrae-chamado__resultado" data-estado="ok">{c.resultado}</p>
                {c.outroTecnico ? <button type="button" className="ck-btn ck-btn--fantasma ck-btn--sm" data-sebrae-desfazer-outro-tecnico={numero} onClick={evento => ponte.aoDesfazer(numero, evento.currentTarget)}>Desfazer finalização</button> : null}
              </div>
            </div>
          </Zona>
        </article>
      </details>
    </li>
  );
}

export function ListaFinalizados({ ponte, ilhas, lista }: { ponte: Finalizados; ilhas: IlhasDestaque; lista: HTMLElement }) {
  const { cartoes, versao } = useSyncExternalStore(ponte.loja.assinar, ponte.loja.ler);
  return createPortal(<Fragment key={versao}>{cartoes.map((c, i) => <Cartao key={i} c={c} ilhas={ilhas} ponte={ponte} />)}</Fragment>, lista, "lista");
}
