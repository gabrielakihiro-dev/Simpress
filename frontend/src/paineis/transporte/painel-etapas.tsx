import { memo, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import {
  ID_AVATAR, CHAVES_AVATAR, CHAVES_CHECKLIST, CHAVES_CHIP, ETAPAS,
  type ChaveAvatar, type ChaveChecklist, type ChaveChip, type EstadoEtapasExibicao, type NumeroEtapa,
} from "./etapas-exibicao";

type Alvo = HTMLElement | null;

export interface NosEtapas {
  secoes: Readonly<Record<NumeroEtapa, Alvo>>;
  gatilhos: Readonly<Record<NumeroEtapa, Alvo>>;
  corpos: Readonly<Record<NumeroEtapa, Alvo>>;
  selos: Readonly<Record<NumeroEtapa, Alvo>>;
  segmentos: Readonly<Record<NumeroEtapa, Alvo>>;
  chips: Readonly<Record<ChaveChip, Alvo>>;
  checklist: Readonly<Record<ChaveChecklist, { linha: Alvo; selo: Alvo }>>;
  passos: readonly [Alvo, Alvo, Alvo];
  avatares: Readonly<Record<ChaveAvatar, Alvo>>;
  barra: Alvo;
}

// A etapa 1 e a 4 têm o id da seção próprio; a 2 e a 3 reaproveitam os ids `ck-passo-*` do partial.
const SECAO: Readonly<Record<NumeroEtapa, string>> = { 1: "nlt-etapa-1", 2: "ck-passo-retirada", 3: "ck-passo-entrega", 4: "nlt-etapa-4" };

export function lerNosEtapas(): NosEtapas {
  const no = (id: string): Alvo => document.getElementById(id);
  const porEtapa = (id: (n: NumeroEtapa) => string) => Object.fromEntries(ETAPAS.map(n => [n, no(id(n))])) as Record<NumeroEtapa, Alvo>;
  return {
    secoes: porEtapa(n => SECAO[n]),
    gatilhos: porEtapa(n => `nlt-gatilho-${n}`),
    corpos: porEtapa(n => `nlt-corpo-${n}`),
    selos: porEtapa(n => `nlt-selo-${n}`),
    segmentos: porEtapa(n => `nlt-seg-${n}`),
    chips: Object.fromEntries(CHAVES_CHIP.map(chave => [chave, no(`nlt-chip-${chave}`)])) as Record<ChaveChip, Alvo>,
    // O selo de cada item do checklist não tem id: é o `.nlt-selo` dentro do `<li id="nlt-chk-...">`.
    checklist: Object.fromEntries(CHAVES_CHECKLIST.map(chave => {
      const linha = no(`nlt-chk-${chave}`);
      return [chave, { linha, selo: linha?.querySelector<HTMLElement>(".nlt-selo") ?? null }];
    })) as Record<ChaveChecklist, { linha: Alvo; selo: Alvo }>,
    passos: [no("nlt-p3-1"), no("nlt-p3-2"), no("nlt-p3-3")],
    avatares: Object.fromEntries(CHAVES_AVATAR.map(chave => [chave, no(ID_AVATAR[chave])])) as Record<ChaveAvatar, Alvo>,
    barra: no("nlt-barra"),
  };
}

/** Nós cujo texto é do React: o montar os esvazia antes do primeiro render, senão o portal acrescenta ao texto do partial. */
export function nosDeTexto(nos: NosEtapas): Alvo[] {
  return [
    ...Object.values(nos.selos), ...Object.values(nos.chips), ...Object.values(nos.avatares),
    ...Object.values(nos.checklist).map(item => item.selo),
  ];
}

// O React não controla atributos do nó que recebe um portal, nem dos nós que só recebem atributos (seções, gatilhos,
// corpos, segmentos, passos, linhas do checklist, barra). Os efeitos abaixo não têm lista de dependências de propósito:
// cada desenho reafirma todos os atributos, como o código imperativo anterior fazia. Os nós são do partial, que não muda.
function Etapa({ n, nos, estado }: { n: NumeroEtapa; nos: NosEtapas; estado: EstadoEtapasExibicao["etapas"][NumeroEtapa] }) {
  const secao = nos.secoes[n];
  const gatilho = nos.gatilhos[n];
  const corpo = nos.corpos[n];
  const selo = nos.selos[n];
  const segmento = nos.segmentos[n];
  useLayoutEffect(() => {
    if (secao) {
      secao.dataset.atual = String(estado.atual);
      secao.dataset.estado = estado.estado;
      secao.dataset.aberta = String(estado.aberta);
    }
    gatilho?.setAttribute("aria-expanded", String(estado.aberta));
    if (corpo) corpo.hidden = !estado.aberta;
    if (selo) selo.dataset.estado = estado.estado;
    if (segmento) {
      segmento.dataset.estado = estado.segmento;
      if (estado.segmento === "atual") segmento.setAttribute("aria-current", "step");
      else segmento.removeAttribute("aria-current");
    }
  });
  return selo ? createPortal(estado.selo, selo) : null;
}

function ItemChecklist({ nos, chave, item }: { nos: NosEtapas; chave: ChaveChecklist; item: EstadoEtapasExibicao["checklist"][ChaveChecklist] }) {
  const { linha, selo } = nos.checklist[chave];
  useLayoutEffect(() => {
    if (linha) linha.dataset.estado = item.estado;
    if (selo) selo.dataset.estado = item.estado;
  });
  return selo ? createPortal(item.selo, selo) : null;
}

function Avatar({ alvo, avatar }: { alvo: HTMLElement; avatar: EstadoEtapasExibicao["avatares"][ChaveAvatar] }) {
  useLayoutEffect(() => {
    alvo.setAttribute("aria-label", avatar.rotulo);
    alvo.setAttribute("title", avatar.rotulo);
  });
  return createPortal(avatar.texto, alvo);
}

function Atributos({ nos, estado }: { nos: NosEtapas; estado: EstadoEtapasExibicao }) {
  useLayoutEffect(() => {
    estado.passos.forEach((situacao, indice) => {
      const item = nos.passos[indice];
      if (!item) return;
      item.dataset.estado = situacao;
      if (situacao === "atual") item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    const { barra } = nos;
    if (barra) {
      barra.setAttribute("aria-valuenow", String(estado.barra.valor));
      barra.style.setProperty("--nlt-fracao", String(estado.barra.fracao));
    }
  });
  return null;
}

// `memo`: a mesma raiz desenha também o painel da prévia; sem ele os efeitos sem dependências daqui rodariam a cada escrita de lá.
export const PainelEtapas = memo(function PainelEtapas({ estado, nos }: { estado: EstadoEtapasExibicao; nos: NosEtapas }) {
  return (
    <>
      {ETAPAS.map(n => <Etapa key={n} n={n} nos={nos} estado={estado.etapas[n]} />)}
      {CHAVES_CHIP.map(chave => {
        const alvo = nos.chips[chave];
        return alvo ? createPortal(estado.chips[chave] || null, alvo, chave) : null;
      })}
      {CHAVES_CHECKLIST.map(chave => <ItemChecklist key={chave} nos={nos} chave={chave} item={estado.checklist[chave]} />)}
      {CHAVES_AVATAR.map(chave => {
        const alvo = nos.avatares[chave];
        return alvo ? <Avatar key={chave} alvo={alvo} avatar={estado.avatares[chave]} /> : null;
      })}
      <Atributos nos={nos} estado={estado} />
    </>
  );
});
