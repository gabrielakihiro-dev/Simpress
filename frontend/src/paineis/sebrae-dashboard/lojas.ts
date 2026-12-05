// Lojas dos pedaços do F5 que já são React (chips da leitura, avisos dos novos, rascunho): estado.ts escreve, os
// componentes leem por useSyncExternalStore. Só sintaxe apagável: os testes carregam estado.ts direto no Node.
export function criarLoja<T>(inicial: T) {
  let estado = inicial;
  const ouvintes = new Set<() => void>();
  return {
    assinar(ouvinte: () => void) { ouvintes.add(ouvinte); return () => { ouvintes.delete(ouvinte); }; },
    ler: () => estado,
    atualizar(parte: Partial<T>) { estado = { ...estado, ...parte }; ouvintes.forEach(ouvinte => ouvinte()); },
  };
}

/** Avisos de #sebrae-novos-avisos (pendentes e não lidos); vazio = o bloco fica vazio. */
export interface AusenteDashboard { numero: string; titulo: string; habilitada_em: string; status_dashboard?: string }
export interface EstadoAvisos { itens: string[]; ausentes: AusenteDashboard[] }
export const criarLojaAvisos = () => criarLoja<EstadoAvisos>({ itens: [], ausentes: [] });
export type LojaAvisos = ReturnType<typeof criarLojaAvisos>;

/** Linha do detalhe do rascunho: texto solto ou um chamado com as seleções [letra, valor]. */
export type ItemRascunho = string | { numero: string; campos: [string, string][] };
export interface EstadoRascunho {
  texto: string;
  /** Vai para data-estado do bloco: "ok", "alerta", "erro" ou vazio. */
  situacao: string;
  detalhes: ItemRascunho[];
  /** Quantas vezes mostrarRascunho rodou: 0 = nunca (o partial fica como veio); cada vez recolhe a lista de novo. */
  versao: number;
}
export const criarLojaRascunho = () => criarLoja<EstadoRascunho>({ texto: "", situacao: "", detalhes: [], versao: 0 });
export type LojaRascunho = ReturnType<typeof criarLojaRascunho>;

/** Número e aria-label de cada sub-aba do F5 (novos, antigos, destaques, finalizados) e o texto do resultado do filtro.
 *  `abas` null = aplicarVisao ainda não rodou: o partial fica como veio ("0", "Novos: 0 chamados", sem data-zero). */
export interface EstadoAbas {
  abas: Record<string, { n: number; rotulo: string }> | null;
  resultado: string;
  /** Conta as chamadas de aplicarVisao: cada uma reescreve o texto do resultado (role=status), como o textContent fazia. */
  versao: number;
}
export const criarLojaAbas = () => criarLoja<EstadoAbas>({ abas: null, resultado: "", versao: 0 });
export type LojaAbas = ReturnType<typeof criarLojaAbas>;

/** Resultado do Atualizar/Fechar (#sebrae-fechar): status, rotina em andamento e a lista de avisos, erros e pulados. */
export interface EstadoFechar {
  status: string;
  ocupado: boolean;
  itens: { status: string; texto: string }[];
  /** Conta as chamadas de renderizarFechar: 0 = nunca (o partial fica como veio); cada uma reescreve o status (role=status). */
  versao: number;
}
export const criarLojaFechar = () => criarLoja<EstadoFechar>({ status: "", ocupado: false, itens: [], versao: 0 });
export type LojaFechar = ReturnType<typeof criarLojaFechar>;

/** Avisos dos destaques: o anúncio de marcar/tirar (#sebrae-destaque-anuncio) e o resumo da aba (#sebrae-destaques-resumo), regiões role=status. */
export interface EstadoDestaques {
  anuncio: string;
  resumo: string;
  /** Contam as chamadas: 0 = nunca (o partial fica como veio); cada uma põe um nó de texto novo, como o replaceChildren/textContent faziam. */
  versaoAnuncio: number;
  versaoResumo: number;
}
export const criarLojaDestaques = () => criarLoja<EstadoDestaques>({ anuncio: "", resumo: "", versaoAnuncio: 0, versaoResumo: 0 });
export type LojaDestaques = ReturnType<typeof criarLojaDestaques>;

/** Selo de um item da lista mestre: a estrela de destaque ou um selo de texto. `tom` vira data-nl-tom (selo CLIENTE/SIMPRESS).
 *  A estrela leva status/title quando copia o selo `Destaque` do resumo (que tem data-status). */
export type SeloMestre =
  | { estrela: true; status?: string; title?: string }
  | { estrela?: undefined; classe: string; texto: string; status?: string; title?: string; tom?: string };
/** Item da lista compacta (#sebrae-<aba>-mestre): número, selos, título, `quem`, data e trecho achado pelo filtro. */
export interface ItemMestre { numero: string; titulo: string; quem: string; selos: SeloMestre[]; selecionado: boolean; tom?: string; quando?: string; achado?: string; osDecidir?: string }
export interface EstadoMestre {
  listas: Record<string, ItemMestre[]>;
  /** Conta as chamadas de atualizarMestre: 0 = nunca (o partial fica como veio); cada uma recria os nós, como o replaceChildren. */
  versao: number;
}
export const criarLojaMestre = () => criarLoja<EstadoMestre>({ listas: {}, versao: 0 });
export type LojaMestre = ReturnType<typeof criarLojaMestre>;

/** Destaques desenhados por React dentro de hosts que estado.ts cria: o selo (`<span>` do resumo) e o bloco do botão (`<div>`). */
export interface HostDestaque { host: HTMLElement; tipo: "selo" | "bloco"; numero: string }
export interface EstadoIlhas {
  hosts: HostDestaque[];
  /** Retrato de estado.destaques: número -> ligado. */
  ligados: Record<string, boolean>;
}
export const criarLojaIlhas = () => criarLoja<EstadoIlhas>({ hosts: [], ligados: {} });
export type LojaIlhas = ReturnType<typeof criarLojaIlhas>;

/** Ponte entre estado.ts e as ilhas: `registrar` só guarda (e agenda um desenho de reserva); `desenhar` grava na loja os hosts ainda
 *  conectados + o retrato dos destaques. `aoAlternar` é preenchido por estado.ts (clique do botão). */
export function criarIlhasDestaque(loja: LojaIlhas = criarLojaIlhas()) {
  let guardados: HostDestaque[] = [];
  let ligados: Record<string, boolean> = {};
  let agendado = false;
  const entregues = new WeakSet<HTMLElement>();
  const ponte = {
    loja,
    aoAlternar: (_numero: string, _botao: HTMLElement, _definir: (texto: string, situacao: string) => void) => {},
    registrar(host: HTMLElement, tipo: "selo" | "bloco", numero: string) {
      guardados.push({ host, tipo, numero });
      if (agendado) return;
      agendado = true;
      queueMicrotask(() => { agendado = false; ponte.desenhar(); });
    },
    /** Sem argumento mantém o retrato anterior. Nunca chame de dentro de render/efeito (flushSync da loja do montar). */
    desenhar(retrato?: Record<string, boolean>) {
      if (retrato) ligados = retrato;
      // A cópia da janela Chamado × OS só entra na página depois do await: host solto vale uma vez, para o React desenhar nele.
      guardados = guardados.filter(({ host }) => host.isConnected || !entregues.has(host));
      for (const { host } of guardados) entregues.add(host);
      loja.atualizar({ hosts: [...guardados], ligados });
    },
  };
  return ponte;
}
export type IlhasDestaque = ReturnType<typeof criarIlhasDestaque>;

/** Dados de um cartão da aba Destaques; `fatos` só traz Solicitante e "Em destaque desde" quando existem. */
export interface CartaoDestaque { numero: string; titulo: string; fatos: [string, string][]; observacao: string }
export interface EstadoCartoesDestaque {
  cartoes: CartaoDestaque[];
  /** Cada desenharDestaques recria os cartões, como o replaceChildren. */
  versao: number;
}
export const criarLojaCartoesDestaque = () => criarLoja<EstadoCartoesDestaque>({ cartoes: [], versao: 0 });
export type LojaCartoesDestaque = ReturnType<typeof criarLojaCartoesDestaque>;

/** Cartão de um chamado finalizado (aba Finalizados) com tudo já calculado por estado.ts; o React só desenha. `destaque` é o retrato de
 *  estado.destaques na hora do renderizar (classe do article e `hidden` dos selos); depois disso sincronizarDestaque mexe neles. */
export interface CartaoFinalizado {
  numero: string; resumo: string; outroTecnico: boolean; destaque: boolean; titulo: string;
  fatos: [string, string][]; serie: string; detalhes: [string, string][];
  /** [letra, rótulo, valor] de A, B, D, J, R, S. */
  manuais: [string, string, string][];
  observacao: string; descricao: string; pdf: string; pdfRemocaoPendente: boolean;
  /** Texto do resultado já com a data (` · dd/mm/aaaa hh:mm`). */
  resultado: string;
}
export interface EstadoFinalizados {
  cartoes: CartaoFinalizado[];
  /** Cada renderizar recria os cartões, como o replaceChildren. */
  versao: number;
}
export const criarLojaFinalizados = () => criarLoja<EstadoFinalizados>({ cartoes: [], versao: 0 });
export type LojaFinalizados = ReturnType<typeof criarLojaFinalizados>;

/** Ponte entre estado.ts e os cartões de Finalizados: os `ao...` são preenchidos por estado.ts e chamados pelos eventos do React
 *  (a mesma função serve os cartões imperativos de Novos e Antigos). */
export function criarFinalizados(loja: LojaFinalizados = criarLojaFinalizados()) {
  return {
    loja,
    aoClicarResumo: (_detalhe: HTMLElement) => {},
    aoAlternar: (_detalhe: HTMLElement, _numero: string) => {},
    aoRecolher: (_botao: HTMLElement) => {},
    aoAbrirOs: (_chamado: string, _serie: string, _os: string, _botao: HTMLElement) => {},
    /** O parágrafo de status é o irmão seguinte do botão. */
    aoRemoverPdf: (_numero: string, _botao: HTMLElement) => {},
    aoDesfazer: (_numero: string, _botao: HTMLElement) => {},
  };
}
export type Finalizados = ReturnType<typeof criarFinalizados>;
