// Cartões, itens e folhas da Cobertura (necessidades, disponíveis, reservas, em movimento, devoluções).
// Regra de vaga, kit e ações vem de ./modelo; aqui só desenho.
import { useRef, useState, type ReactNode } from "react";
import { CartaoBento } from "../../componentes/cartao-bento";
import { TabelaNl } from "../../componentes/tabela-nl";
import {
  acaoDevolucao, alterarKit, cancelarDevolucao, cancelarEReabrirVaga, cancelarMovimentacao, cancelarNecessidade, cancelarReserva,
  disponibilidade, entregarSemTransporte, mudarEstado, prepararTransporte, renovarReserva, resolverDivergencia, vincularHistorico,
} from "./acoes";
import { Botao, Campo, Grupo, Selo } from "./componentes";
import { ler } from "./estado";
import * as modelo from "./modelo";
import { casos, type Aba, type AcaoVaga, type CandidatoHistorico, type Dados, type Demanda, type Devolucao, type Disponibilidade, type Equipamento, type Movimentacao, type Reserva, type Vaga } from "./tipos";

/* ---------- Tipo e modelo de cada série: vêm do cadastro oficial (campo "equipamentos" da API) ---------- */
// Série fora do cadastro não tem tipo: só aparece em "Todos". A necessidade (vaga) usa o perfil pedido nela.
export type Tipo = "todos" | "notebook" | "desktop";
export const OPCOES_TIPO: readonly { valor: Tipo; rotulo: string }[] = [
  { valor: "todos", rotulo: "Todos" }, { valor: "notebook", rotulo: "Notebook" }, { valor: "desktop", rotulo: "Desktop" },
];

const tipoDoTexto = (texto: unknown): Tipo | null => {
  const dobrado = modelo.dobrar(texto);
  return dobrado.includes("notebook") ? "notebook" : dobrado.includes("desktop") ? "desktop" : null;
};
const tipoPassa = (tipo: Tipo, texto: unknown) => tipo === "todos" || tipoDoTexto(texto) === tipo;

function equipamentosPorSerie(dados: Dados | null): (serie: unknown) => Equipamento | undefined {
  const mapa = new Map(Object.entries(dados?.equipamentos || {}).map(([serie, eq]) => [modelo.chaveSerie(serie), eq]));
  return serie => mapa.get(modelo.chaveSerie(serie));
}

export interface Ligacao { acao: AcaoVaga; vaga: Vaga }
/* ---------- fim do filtro por tipo ---------- */

export type Folha = { tipo: "necessidade" } | { tipo: "reservas" | "movimento" | "devolucoes"; id: string };

export interface Contexto {
  escrita: boolean; // false com o servidor bloqueado (503): nenhum botão que grava
  abrir: (folha: Folha) => void;
  aoReservar: (acao: AcaoVaga, vaga: Vaga) => Promise<unknown>;
}

export interface Visao {
  vagas: Vaga[];
  disponiveis: Disponibilidade[];
  lista: Disponibilidade[]; // tabela "Lista de disponíveis": só a busca filtra
  reservas: Reserva[];
  movimentos: Movimentacao[];
  devolucoes: Devolucao[];
  reservaExcedente: (vaga: Vaga) => Reserva | undefined;
  movimentacaoExcedente: (vaga: Vaga) => Movimentacao | undefined;
  demandas: Record<string, Demanda>;
  comExcedente: ReadonlySet<string>; // necessidades com excedente, sem o filtro de busca/tipo
  disponibilidades: Record<string, Disponibilidade>;
  porSerie: Map<string, Ligacao>;
  equipamento: (serie: unknown) => Equipamento | undefined;
  nota: (reg: Disponibilidade) => string;
}

export function montarVisao(dados: Dados | null, textoBusca: string, tipo: Tipo): Visao {
  const busca = modelo.dobrar(textoBusca);
  const demandas = casos(dados, "demandas");
  const disponibilidades = casos(dados, "disponibilidade");
  const porSerie = new Map<string, Ligacao>();
  for (const vaga of dados?.vagas || []) {
    const acao = modelo.acaoDaVaga(vaga);
    const chave = modelo.chaveSerie(vaga.serie);
    if (acao?.tipo === "reservar" && !porSerie.has(chave)) porSerie.set(chave, { acao, vaga });
  }
  const equipamento = equipamentosPorSerie(dados);
  const tipoDaSerie = (reg: { serie?: string }) => tipoPassa(tipo, equipamento(reg.serie)?.tipo);
  const achaBusca = (...textos: unknown[]) => !busca || textos.some(t => modelo.dobrar(t).includes(busca));
  const bloqueios = new Map<string, string>((dados?.bloqueios || []).map(b => [modelo.chaveSerie(b.serie), b.motivo]));
  const sinais = new Map<string, string>((dados?.sinais || []).map(s => [modelo.chaveSerie(s.serie), s.sinal || ""]));
  const porSerieAlfa = (a: { serie: string }, b: { serie: string }) => String(a.serie).localeCompare(String(b.serie));
  // A cidade da vaga também conta: quem busca pela cidade da vaga não pode perder o botão Reservar.
  const lista = Object.values(disponibilidades)
    .filter(reg => achaBusca(reg.serie, reg.cidade, porSerie.get(modelo.chaveSerie(reg.serie))?.vaga.cidade))
    .sort(porSerieAlfa);
  return {
    vagas: (dados?.vagas || []).filter(vaga => tipoPassa(tipo, vaga.perfil) && achaBusca(vaga.serie, vaga.cidade)),
    // Quem já tem vaga para reservar vem primeiro.
    disponiveis: lista.filter(tipoDaSerie)
      .sort((a, b) => Number(porSerie.has(modelo.chaveSerie(b.serie))) - Number(porSerie.has(modelo.chaveSerie(a.serie))) || porSerieAlfa(a, b)),
    lista,
    reservas: modelo.reservasAbertas(dados).filter(r => tipoDaSerie(r) && achaBusca(r.serie, demandas[r.demanda_id]?.cidade)),
    movimentos: modelo.movimentacoesAbertas(dados)
      .filter(m => tipoDaSerie(m) && achaBusca(m.serie, m.destino_cidade))
      .sort((a, b) => String(a.criada_em).localeCompare(String(b.criada_em))),
    devolucoes: modelo.devolucoesAbertas(dados).filter(d => tipoDaSerie(d) && achaBusca(d.serie, d.cidade)),
    reservaExcedente: vaga => modelo.reservaDaVagaExcedente(dados, vaga),
    movimentacaoExcedente: vaga => modelo.movimentacaoDaVagaExcedente(dados, vaga),
    demandas,
    comExcedente: new Set((dados?.vagas || []).filter(v => v.situacao === "excedente").map(v => v.demanda_id)),
    disponibilidades,
    porSerie,
    equipamento,
    nota: reg => {
      const chave = modelo.chaveSerie(reg.serie);
      return [bloqueios.has(chave) ? modelo.textoBloqueio(bloqueios.get(chave)) : "", sinais.get(chave) || ""].filter(Boolean).join(" · ");
    },
  };
}

/* ---------- Cartões ---------- */

const EM_BRANCO = (texto: unknown) => (texto === undefined || texto === null || texto === "" ? "—" : String(texto));

export function Cab({ titulo, icone, n, aba }: { titulo: string; icone: ReactNode; n?: number; aba?: Aba }) {
  return (
    <div className="ck-bento-cab">
      <span className="ck-bento-icone" aria-hidden="true">{icone}</span>
      <h3 className="ck-bento-titulo">{titulo}</h3>
      {n === undefined ? null : <span className="cob__n" data-cobertura-n={aba}>{String(n)}</span>}
    </div>
  );
}

// Mostra só os primeiros itens; "Ver todos" abre o resto no próprio cartão.
function Lista({ id, itens, limite, ocupado, vazio }: { id: string; itens: ReactNode[]; limite: number; ocupado: boolean; vazio: string }) {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <ul id={id} className="cob__lista" aria-busy={ocupado ? "true" : undefined}>
        {itens.length ? (aberta ? itens : itens.slice(0, limite)) : vazio ? <li className="cob__vazio">{vazio}</li> : null}
      </ul>
      {itens.length > limite ? (
        <button type="button" className="cob__mais" aria-expanded={aberta} aria-controls={id} onClick={() => setAberta(valor => !valor)}>
          {aberta ? "Mostrar menos" : `Ver todos os ${itens.length} →`}
        </button>
      ) : null}
    </>
  );
}

const Abrir = ({ rotulo, serie, ctx, folha }: { rotulo: string; serie: string; ctx: Contexto; folha: Folha }) => (
  ctx.escrita
    ? <button type="button" className="ck-btn ck-btn--secundario ck-btn--sm" aria-label={`${rotulo} — ${serie}`} onClick={() => ctx.abrir(folha)}>{rotulo}</button>
    : null
);

function ItemNecessidade({ vaga, visao, ctx }: { vaga: Vaga; visao: Visao; ctx: Contexto }) {
  const demanda = visao.demandas[vaga.demanda_id];
  const acao = modelo.acaoDaVaga(vaga);
  const espera = acao?.tipo === "reservar_espera" ? acao : null;
  const cancelavel = Boolean(demanda) && vaga.indice === 1 && demanda?.estado === "aberta";
  const excedente = visao.reservaExcedente(vaga);
  const movExcedente = visao.movimentacaoExcedente(vaga);
  return (
    <li className="cob__item">
      <div className="cob__lin"><strong className="cob__tit">{vaga.cidade}</strong><span className="cob__k" aria-label={vaga.situacao === "excedente" ? "Reserva extra, acima das vagas da necessidade" : undefined}>{vaga.situacao === "excedente" ? "extra" : `${vaga.indice}/${demanda?.quantidade || vaga.indice}`}</span></div>
      <span className="cob__k">{`${modelo.formatarData(vaga.data)} · ${vaga.perfil || "—"}${vaga.monitor ? " + monitor" : ""}`}</span>
      <Grupo classe="cob__selos">
        {modelo.selosDaVaga(vaga).map((selo: { texto: string; status: string }, n: number) => <Selo key={n} {...selo} />)}
        {vaga.motivo ? <span className="cob__nota">{vaga.motivo}</span> : null}
      </Grupo>
      {vaga.serie ? <span className="cob__k">Série <span className="cob__serie">{vaga.serie}</span></span> : null}
      {ctx.escrita && (espera || cancelavel || excedente || movExcedente) ? (
        <Grupo classe="cob__acoes">
          {excedente ? <Botao rotulo="Desfazer reserva" variante="perigo" aoClicar={() => cancelarReserva(excedente)} rotuloAcessivel={`Desfazer reserva — ${excedente.serie} em ${vaga.cidade}`} /> : null}
          {movExcedente ? <Botao rotulo="Cancelar movimentação" variante="perigo" aoClicar={() => cancelarMovimentacao(movExcedente)} rotuloAcessivel={`Cancelar movimentação — ${movExcedente.serie} em ${vaga.cidade}`} /> : null}
          {espera ? <Botao rotulo={espera.rotulo} variante="secundario" aoClicar={() => ctx.aoReservar(espera, vaga)} rotuloAcessivel={`${espera.rotulo} — ${vaga.serie || ""} para ${vaga.cidade}`} /> : null}
          {demanda && cancelavel ? <Botao rotulo="Cancelar necessidade" variante="perigo" aoClicar={() => cancelarNecessidade(demanda)} rotuloAcessivel={`Cancelar necessidade de ${demanda.cidade}`} /> : null}
        </Grupo>
      ) : null}
    </li>
  );
}

export function ListaNecessidades({ visao, ctx, ocupado, carregado }: { visao: Visao; ctx: Contexto; ocupado: boolean; carregado: boolean }) {
  const itens = visao.vagas.map(vaga => <ItemNecessidade key={`${vaga.demanda_id}-${vaga.indice}`} vaga={vaga} visao={visao} ctx={ctx} />);
  return <Lista id="cobertura-lista-necessidades" itens={itens} limite={6} ocupado={ocupado} vazio={carregado ? "Nenhuma necessidade" : ""} />;
}

// Exibição B do desenho: selo do tipo ao lado da série e o modelo logo abaixo; série fora do cadastro fica só com a série.
function Serie({ serie, visao }: { serie: string; visao: Visao }) {
  const tipo = visao.equipamento(serie)?.tipo;
  return (
    <span className="cob__serie-eq">
      <span className="cob__serie">{serie}</span>
      {tipo ? <span className="ck-badge cob__tipo" data-tipo={tipoDoTexto(tipo) || "outro"}>{tipo}</span> : null}
    </span>
  );
}
const Modelo = ({ serie, visao }: { serie: string; visao: Visao }) => {
  const nome = visao.equipamento(serie)?.modelo;
  return nome ? <span className="cob__modelo">{nome}</span> : null;
};

function ItemDisponivel({ reg, visao, ctx }: { reg: Disponibilidade; visao: Visao; ctx: Contexto }) {
  const estado = reg.estado_efetivo || reg.estado;
  const ligacao = visao.porSerie.get(modelo.chaveSerie(reg.serie));
  const nota = visao.nota(reg);
  return (
    <li className="cob__item">
      <div className="cob__lin">
        <Serie serie={reg.serie} visao={visao} />
        <Selo texto={modelo.DISPONIBILIDADE[estado] || estado} status={estado === "disponivel" ? "ok" : estado === "a_confirmar" ? "alerta" : "erro"} />
      </div>
      <Modelo serie={reg.serie} visao={visao} />
      <span className="cob__k">{reg.cidade || "—"}</span>
      {nota ? <span className="cob__nota">{nota}</span> : null}
      {ctx.escrita && ligacao ? (
        <Grupo classe="cob__acoes">
          <Botao rotulo="Reservar" variante="primario" aoClicar={() => ctx.aoReservar(ligacao.acao, ligacao.vaga)} rotuloAcessivel={`Reservar — ${reg.serie} para ${ligacao.vaga.cidade}`} />
        </Grupo>
      ) : null}
    </li>
  );
}

const SelosReserva = ({ reserva }: { reserva: Reserva }) => (
  <Grupo classe="cob__selos">
    <Selo texto={modelo.ESTADO_RESERVA[reserva.estado] || reserva.estado} status={reserva.estado === "ativa" ? "ok" : "alerta"} />
    {reserva.kit_pronto ? <Selo texto="Kit pronto" status="ok" /> : null}
    {reserva.vencida ? <Selo texto="Reserva vencida" status="alerta" /> : null}
  </Grupo>
);

const tipoDivergencia = (mov: Movimentacao): string =>
  mov.divergencia ? (modelo.TIPOS_DIVERGENCIA.find(([v]) => v === mov.divergencia?.tipo) || [])[1] || mov.divergencia.tipo : "";

const SelosMovimento = ({ mov }: { mov: Movimentacao }) => (
  <Grupo classe="cob__selos">
    <Selo texto={modelo.ESTADO_MOVIMENTACAO[mov.estado] || mov.estado} status={mov.estado === "recebida_com_divergencia" ? "erro" : "info"} />
    {mov.tipo === "local" ? <Selo texto="Sem Transporte" status="info" /> : null}
    {mov.divergencia ? <span className="cob__nota">{[tipoDivergencia(mov), mov.divergencia.descricao, mov.divergencia.serie_recebida].filter(Boolean).join(" · ")}</span> : null}
  </Grupo>
);

const situacaoDaDevolucao = (dev: Devolucao): string => dev.situacao || dev.estado;
const SeloDevolucao = ({ dev }: { dev: Devolucao }) => (
  <Selo texto={modelo.SITUACAO_DEVOLUCAO[situacaoDaDevolucao(dev)] || situacaoDaDevolucao(dev)} status={situacaoDaDevolucao(dev) === "atrasada" ? "erro" : "info"} />
);

function ItemReserva({ reserva, visao, ctx }: { reserva: Reserva; visao: Visao; ctx: Contexto }) {
  const demanda: Partial<Demanda> = visao.demandas[reserva.demanda_id] || {};
  return (
    <li className="cob__item">
      <div className="cob__lin"><Serie serie={reserva.serie} visao={visao} /><span className="cob__k">{`até ${modelo.formatarData(reserva.valida_ate) || "—"}`}</span></div>
      <Modelo serie={reserva.serie} visao={visao} />
      <span className="cob__k">{`${demanda.cidade || "—"} · ${modelo.formatarData(demanda.data) || "—"}`}</span>
      <SelosReserva reserva={reserva} />
      <Abrir rotulo="Abrir" serie={reserva.serie} ctx={ctx} folha={{ tipo: "reservas", id: reserva.id }} />
    </li>
  );
}

function ItemMovimento({ mov, visao, ctx }: { mov: Movimentacao; visao: Visao; ctx: Contexto }) {
  return (
    <li className="cob__item">
      <div className="cob__lin"><Serie serie={mov.serie} visao={visao} /></div>
      <Modelo serie={mov.serie} visao={visao} />
      <span className="cob__k">{mov.destino_cidade || "—"}</span>
      <SelosMovimento mov={mov} />
      <Abrir rotulo="Acompanhar" serie={mov.serie} ctx={ctx} folha={{ tipo: "movimento", id: mov.id }} />
    </li>
  );
}

function ItemDevolucao({ dev, visao, ctx }: { dev: Devolucao; visao: Visao; ctx: Contexto }) {
  return (
    <li className="cob__item">
      <div className="cob__lin"><Serie serie={dev.serie} visao={visao} /><SeloDevolucao dev={dev} /></div>
      <Modelo serie={dev.serie} visao={visao} />
      <span className="cob__k">{`${dev.cidade || "—"} · ${modelo.formatarData(dev.data_prevista) || "—"}`}</span>
      <Abrir rotulo="Receber" serie={dev.serie} ctx={ctx} folha={{ tipo: "devolucoes", id: dev.id }} />
    </li>
  );
}

const Desenho = ({ children }: { children: ReactNode }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
// Ícones do desenho: check, calendário, caminhão e seta de volta.
export const ICONES = {
  disponiveis: <Desenho><path d="M20 6 9 17l-5-5" /></Desenho>,
  reservas: <Desenho><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></Desenho>,
  movimento: <Desenho><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="18" r="2" /><circle cx="17" cy="18" r="2" /></Desenho>,
  devolucoes: <Desenho><path d="M19 12H5M11 6l-6 6 6 6" /></Desenho>,
} as const;

interface CartoesProps { visao: Visao; ctx: Contexto; ocupado: boolean; carregado: boolean; chip: Aba }

// Os quatro cartões do bento. No celular só o do chip ativo aparece (CSS: .cob__oculto-cel).
export function Cartoes({ visao, ctx, ocupado, carregado, chip }: CartoesProps) {
  const oculto = (aba: Aba) => (chip === aba ? "" : " cob__oculto-cel");
  const vazio = (texto: string) => (carregado ? texto : "");
  return (
    <>
      <CartaoBento tom="esmeralda" atraso={0} className={`cob__cartao${oculto("disponiveis")}`}>
        <Cab titulo="Disponíveis" icone={ICONES.disponiveis} n={visao.disponiveis.length} aba="disponiveis" />
        <Lista id="cobertura-lista-disponiveis" limite={4} ocupado={ocupado} vazio={vazio("Nenhum disponível")}
          itens={visao.disponiveis.map(reg => <ItemDisponivel key={reg.serie} reg={reg} visao={visao} ctx={ctx} />)} />
      </CartaoBento>
      <CartaoBento tom="ciano" atraso={1} className={`cob__cartao cob__cartao--indigo${oculto("reservas")}`}>
        <Cab titulo="Reservas" icone={ICONES.reservas} n={visao.reservas.length} aba="reservas" />
        <Lista id="cobertura-lista-reservas" limite={4} ocupado={ocupado} vazio={vazio("Nenhuma reserva")}
          itens={visao.reservas.map(reserva => <ItemReserva key={reserva.id} reserva={reserva} visao={visao} ctx={ctx} />)} />
      </CartaoBento>
      <CartaoBento tom="ciano" atraso={2} className={`cob__cartao${oculto("movimento")}`}>
        <Cab titulo="Em movimento" icone={ICONES.movimento} n={visao.movimentos.length} aba="movimento" />
        <Lista id="cobertura-lista-movimento" limite={4} ocupado={ocupado} vazio={vazio("Nada em movimento")}
          itens={visao.movimentos.map(mov => <ItemMovimento key={mov.id} mov={mov} visao={visao} ctx={ctx} />)} />
      </CartaoBento>
      <CartaoBento tom="ambar" atraso={3} className={`cob__cartao${oculto("devolucoes")}`}>
        <Cab titulo="Devoluções" icone={ICONES.devolucoes} n={visao.devolucoes.length} aba="devolucoes" />
        <Lista id="cobertura-lista-devolucoes" limite={4} ocupado={ocupado} vazio={vazio("Nenhuma devolução")}
          itens={visao.devolucoes.map(dev => <ItemDevolucao key={dev.id} dev={dev} visao={visao} ctx={ctx} />)} />
      </CartaoBento>
    </>
  );
}

// Tabela no desktop, cartões no celular (TabelaNl).
export function ListaDisponiveis({ visao, ctx, carregado }: { visao: Visao; ctx: Contexto; carregado: boolean }) {
  return (
    <TabelaNl<Disponibilidade>
      legenda="Lista de disponíveis"
      linhas={visao.lista}
      chaveLinha={reg => String(reg.serie)}
      vazio={carregado ? "Nenhuma máquina registrada." : ""}
      colunas={[
        { chave: "serie", rotulo: "Série", render: reg => <span className="cob__serie">{reg.serie}</span> },
        { chave: "cidade", rotulo: "Cidade", render: reg => EM_BRANCO(reg.cidade) },
        {
          chave: "situacao",
          rotulo: "Situação",
          render: reg => {
            const estado = reg.estado_efetivo || reg.estado;
            return <Selo texto={modelo.DISPONIBILIDADE[estado] || estado} status={estado === "disponivel" ? "ok" : estado === "a_confirmar" ? "alerta" : "erro"} />;
          },
        },
        { chave: "valida", rotulo: "Válida até", render: reg => EM_BRANCO(modelo.formatarData(reg.valida_ate)) },
        { chave: "obs", rotulo: "Observação", render: reg => EM_BRANCO(visao.nota(reg)) },
        {
          chave: "acoes",
          rotulo: "Ações",
          render: reg => (ctx.escrita ? (
            <Grupo classe="cob__acoes">
              <Botao rotulo="Confirmar disponível" variante="secundario" aoClicar={() => disponibilidade(reg.serie, "disponivel", reg.rev)} rotuloAcessivel={`Confirmar disponível — ${reg.serie}`} />
              <Botao rotulo="Marcar manutenção" variante="fantasma" aoClicar={() => disponibilidade(reg.serie, "em_manutencao", reg.rev)} rotuloAcessivel={`Marcar manutenção — ${reg.serie}`} />
              <Botao rotulo="Marcar indisponível" variante="fantasma" aoClicar={() => disponibilidade(reg.serie, "indisponivel", reg.rev)} rotuloAcessivel={`Marcar indisponível — ${reg.serie}`} />
            </Grupo>
          ) : null),
        },
      ]}
    />
  );
}

/* ---------- Folhas (reserva, movimentação e devolução) ---------- */

// O kit inteiro espera a releitura: outro clique antes dela iria com o rev velho e voltaria 409.
// Não controlado: a caixa marca na hora e a gravação que falha desfaz a marca. A folha continua montada depois da releitura, então a trava sai em qualquer resultado.
// A trava é um ref (não `disabled`): desabilitar a caixa focada derrubaria o foco para o body; clique durante a gravação é ignorado e a marca volta.
// O aria-busy só informa (leitor de tela e testes) que o kit está gravando; quem trava é o ref, que vale já no primeiro clique.
function Kit({ reserva }: { reserva: Reserva }) {
  const travado = useRef(false);
  const [gravando, setGravando] = useState(false);
  return (
    <fieldset className="cob__kit" aria-busy={gravando || undefined}>
      <legend className="sr-only">{`Kit da série ${reserva.serie}`}</legend>
      {modelo.itensKit(reserva).map(({ item, rotulo, marcado }: { item: string; rotulo: string; marcado: boolean }) => (
        <label key={item} className="cob__check">
          <input
            className="ck-entrada"
            type="checkbox"
            defaultChecked={marcado}
            onChange={async event => {
              const caixa = event.currentTarget;
              const novo = caixa.checked;
              if (travado.current) { caixa.checked = !novo; return; }
              travado.current = true;
              setGravando(true);
              try {
                const ok = await alterarKit(reserva, item, novo);
                // Falha (409, rede): a marca segue o que a releitura trouxe, não o inverso do clique.
                const atual = modelo.reservasAbertas(ler().dados).find(r => r.id === reserva.id);
                if (!ok && caixa.isConnected) caixa.checked = atual ? Boolean(atual.kit?.[item]) : !novo;
              } finally {
                travado.current = false;
                setGravando(false);
              }
            }}
          />
          <span>{rotulo}</span>
        </label>
      ))}
    </fieldset>
  );
}

function ConteudoReserva({ reserva, visao, fechar }: { reserva: Reserva; visao: Visao; fechar: () => void }) {
  const demanda: Partial<Demanda> = visao.demandas[reserva.demanda_id] || {};
  const acoes: string[] = modelo.acoesDaReserva(
    reserva, demanda, visao.disponibilidades[modelo.chaveSerie(reserva.serie)],
    visao.comExcedente.has(reserva.demanda_id) || (Boolean(demanda.estado) && demanda.estado !== "aberta"),
  );
  return (
    <>
      <p className="cob__id"><span className="cob__serie">{reserva.serie}</span>{` · ${demanda.cidade || "—"} · ${modelo.formatarData(demanda.data) || "—"}`}</p>
      <SelosReserva reserva={reserva} />
      <span className="cob__k">{`Válida até ${modelo.formatarData(reserva.valida_ate) || "—"}`}</span>
      <Kit reserva={reserva} />
      <Grupo classe="cob__acoes">
        {acoes.map(acao => {
          if (acao === "renovar") return <Botao key={acao} rotulo="Renovar reserva" variante="secundario" aoClicar={() => renovarReserva(reserva)} rotuloAcessivel={`Renovar reserva — ${reserva.serie}`} />;
          if (acao === "cancelar") return <Botao key={acao} rotulo="Cancelar reserva" variante="perigo" aoClicar={() => cancelarReserva(reserva)} rotuloAcessivel={`Cancelar reserva — ${reserva.serie}`} />;
          // Fecha a folha só quando o Transporte abriu (prepararTransporte devolve a movimentação); se falhou, a folha fica com o aviso.
          if (acao === "preparar") return <Botao key={acao} rotulo="Preparar Transporte" variante="primario" aoClicar={async () => { if (await prepararTransporte(reserva, demanda)) fechar(); }} rotuloAcessivel={`Preparar Transporte — ${reserva.serie}`} />;
          if (acao === "local") return <Botao key={acao} rotulo="Entregar sem Transporte" variante="secundario" aoClicar={() => entregarSemTransporte(reserva)} rotuloAcessivel={`Entregar sem Transporte — ${reserva.serie}`} />;
          return null;
        })}
      </Grupo>
    </>
  );
}

function Vincular({ mov }: { mov: Movimentacao }) {
  const [aberto, setAberto] = useState(false);
  const candidatos: CandidatoHistorico[] = Array.isArray(mov.candidatos_historico) ? mov.candidatos_historico : [];
  return (
    <>
      <Botao rotulo="Vincular transferência já gerada" variante="secundario" aoClicar={() => setAberto(true)} rotuloAcessivel={`Vincular transferência já gerada — ${mov.serie}`} />
      <div className="cob__sub">
        {!aberto ? null : !candidatos.length
          ? <p className="cob__nota">Nenhuma planilha gerada para esta série e destino depois da preparação. Gere a planilha de novo no Transporte.</p>
          : candidatos.map(c => {
            const quando = new Date(String(c.criado_em));
            const texto = `${Number.isNaN(quando.getTime()) ? c.criado_em : quando.toLocaleString("pt-BR")} · ${c.retirada_cidade || "—"} → ${c.entrega_cidade || "—"}`;
            return (
              <Grupo key={c.id} classe="cob__candidato">
                <span>{texto}</span>
                <Botao rotulo="Vincular esta planilha" variante="primario" aoClicar={() => vincularHistorico(mov, c.id)} rotuloAcessivel={`Vincular esta planilha — ${texto}`} />
              </Grupo>
            );
          })}
      </div>
    </>
  );
}

const tipoDivergenciaValido = (valor: string): "serie_diferente" | "item_faltando" | "avaria" =>
  valor === "item_faltando" || valor === "avaria" ? valor : "serie_diferente";

function Recebimento({ mov, hoje }: { mov: Movimentacao; hoje?: string }) {
  const caixa = useRef<HTMLDivElement>(null);
  const campo = (nome: string) => caixa.current?.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${nome}"]`)?.value ?? "";
  const recebimento = () => ({ recebido_por: campo("recebido_por").trim(), data: campo("data"), comprovante: campo("comprovante").trim() || null });
  return (
    <div ref={caixa} className="cob__sub cob__receber">
      <Campo rotulo="Recebido por"><input className="ck-entrada" type="text" name="recebido_por" maxLength={120} autoComplete="off" required /></Campo>
      <Campo rotulo="Data do recebimento"><input className="ck-entrada" type="date" name="data" defaultValue={hoje || ""} required /></Campo>
      <Campo rotulo="Comprovante (opcional)"><input className="ck-entrada" type="text" name="comprovante" maxLength={500} autoComplete="off" /></Campo>
      <Botao rotulo="Confirmar recebimento" variante="primario" aoClicar={() => mudarEstado(mov, "recebida", recebimento(), "Recebimento registrado.")} rotuloAcessivel={`Confirmar recebimento — ${mov.serie}`} />
      <Campo rotulo="Tipo da divergência">
        <select className="ck-entrada" name="tipo">
          {modelo.TIPOS_DIVERGENCIA.map(([valor, rotulo]: [string, string]) => <option key={valor} value={valor}>{rotulo}</option>)}
        </select>
      </Campo>
      <Campo rotulo="Descrição"><input className="ck-entrada" type="text" name="descricao" maxLength={500} autoComplete="off" /></Campo>
      <Campo rotulo="Série recebida"><input className="ck-entrada" type="text" name="serie_recebida" maxLength={60} autoComplete="off" /></Campo>
      <Botao
        rotulo="Registrar divergência"
        variante="secundario"
        aoClicar={() => mudarEstado(mov, "recebida_com_divergencia", {
          ...recebimento(),
          divergencia: { tipo: tipoDivergenciaValido(campo("tipo")), descricao: campo("descricao").trim(), serie_recebida: campo("serie_recebida").trim() || null },
        }, "Divergência registrada.")}
        rotuloAcessivel={`Registrar divergência — ${mov.serie}`}
      />
    </div>
  );
}

function Resolver({ mov }: { mov: Movimentacao }) {
  const serie = useRef<HTMLInputElement>(null);
  return (
    <>
      <Campo rotulo="Série recebida">
        <input ref={serie} className="ck-entrada" type="text" name="serie_recebida" maxLength={60} autoComplete="off" defaultValue={mov.divergencia?.serie_recebida || ""} />
      </Campo>
      <Botao rotulo="Aceitar e encerrar" variante="primario" aoClicar={() => resolverDivergencia(mov, { resolucao: "aceitar" }, "Divergência aceita.")} rotuloAcessivel={`Aceitar e encerrar — ${mov.serie}`} />
      <Botao
        rotulo="Corrigir série recebida"
        variante="secundario"
        aoClicar={() => resolverDivergencia(mov, { resolucao: "corrigir", serie_recebida: (serie.current?.value ?? "").trim() }, "Série recebida corrigida.")}
        rotuloAcessivel={`Corrigir série recebida — ${mov.serie}`}
      />
      <Botao rotulo="Cancelar e reabrir vaga" variante="perigo" aoClicar={() => cancelarEReabrirVaga(mov)} rotuloAcessivel={`Cancelar e reabrir vaga — ${mov.serie}`} />
    </>
  );
}

function ConteudoMovimento({ mov, hoje }: { mov: Movimentacao; hoje?: string }) {
  const acoes: string[] = modelo.acoesDaMovimentacao(mov);
  return (
    <>
      <p className="cob__id"><span className="cob__serie">{mov.serie}</span>{` · ${mov.destino_cidade || "—"}`}</p>
      <SelosMovimento mov={mov} />
      <Grupo classe="cob__acoes">
        {acoes.map(acao => {
          if (acao === "vincular") return <Vincular key={acao} mov={mov} />;
          if (acao === "coletada") return <Botao key={acao} rotulo="Marcar coletada" variante="secundario" aoClicar={() => mudarEstado(mov, "coletada", {}, "Movimentação coletada.")} rotuloAcessivel={`Marcar coletada — ${mov.serie}`} />;
          if (acao === "em_transito") return <Botao key={acao} rotulo="Marcar em trânsito" variante="secundario" aoClicar={() => mudarEstado(mov, "em_transito", {}, "Movimentação em trânsito.")} rotuloAcessivel={`Marcar em trânsito — ${mov.serie}`} />;
          if (acao === "receber") return <Recebimento key={acao} mov={mov} hoje={hoje} />;
          if (acao === "cancelar") return <Botao key={acao} rotulo="Cancelar movimentação" variante="perigo" aoClicar={() => cancelarMovimentacao(mov)} rotuloAcessivel={`Cancelar movimentação — ${mov.serie}`} />;
          if (acao === "resolver") return <Resolver key={acao} mov={mov} />;
          return null;
        })}
      </Grupo>
    </>
  );
}

function ConteudoDevolucao({ dev }: { dev: Devolucao }) {
  const novaData = useRef<HTMLInputElement>(null);
  return (
    <>
      <p className="cob__id"><span className="cob__serie">{dev.serie}</span>{` · ${dev.cidade || "—"} · ${modelo.formatarData(dev.data_prevista) || "—"}`}</p>
      <SeloDevolucao dev={dev} />
      <Grupo classe="cob__acoes">
        <Botao rotulo="Receber devolução" variante="primario" aoClicar={() => acaoDevolucao(dev, "receber", {}, "Devolução recebida.")} rotuloAcessivel={`Receber devolução — ${dev.serie}`} />
        <Botao rotulo="Cancelar devolução" variante="perigo" aoClicar={() => cancelarDevolucao(dev)} rotuloAcessivel={`Cancelar devolução — ${dev.serie}`} />
        <Campo rotulo="Nova data prevista">
          <input ref={novaData} className="ck-entrada" type="date" name="data_prevista" defaultValue={dev.data_prevista || ""} />
        </Campo>
        <Botao rotulo="Reprogramar devolução" variante="secundario" aoClicar={() => acaoDevolucao(dev, "reprogramar", { data_prevista: novaData.current?.value ?? "" }, "Devolução reprogramada.")} rotuloAcessivel={`Reprogramar devolução — ${dev.serie}`} />
      </Grupo>
    </>
  );
}

const TITULO_FOLHA = { necessidade: "Registrar necessidade", reservas: "Reservas", movimento: "Em movimento", devolucoes: "Devoluções" } as const;
export const tituloDaFolha = (folha: Folha) => TITULO_FOLHA[folha.tipo];

// Conteúdo da folha lido dos dados atuais; null quando o item saiu da lista (a folha então fecha).
export function conteudoDaFolha(folha: Folha, dados: Dados | null, visao: Visao, fechar: () => void): ReactNode | null {
  if (folha.tipo === "reservas") {
    const reserva = modelo.reservasAbertas(dados).find(r => r.id === folha.id);
    return reserva ? <ConteudoReserva reserva={reserva} visao={visao} fechar={fechar} /> : null;
  }
  if (folha.tipo === "movimento") {
    const mov = modelo.movimentacoesAbertas(dados).find(m => m.id === folha.id);
    return mov ? <ConteudoMovimento mov={mov} hoje={dados?.hoje} /> : null;
  }
  if (folha.tipo === "devolucoes") {
    const dev = modelo.devolucoesAbertas(dados).find(d => d.id === folha.id);
    return dev ? <ConteudoDevolucao dev={dev} /> : null;
  }
  return null;
}
