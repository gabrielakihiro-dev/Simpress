import { iniciais } from "../../componentes/nl-modelo.ts";

// Textos e estados de exibição das quatro etapas do Transporte (F2): selos, segmentos, checklist, passos, avatares, chips e
// barra. Sem React nem DOM: roda em Node. O desenho fica em painel-etapas.tsx; etapas.ts lê os campos e só chama `desenhar`
// aqui. As regras de composição (rótulo do selo, "almoço "/"pausa ", rótulo do avatar, situação do segmento e dos passos,
// fração da barra) moram nesta loja, não em etapas.ts. A loja nunca lê o DOM: o que os chips "esquecem" (por exemplo, os
// de entrega quando a unidade some) só muda quando etapas.ts chama `desenhar`, exatamente como antes.

export type EstadoEtapa = "ok" | "falta" | "auto" | "opcional";
export type NumeroEtapa = 1 | 2 | 3 | 4;
export type SituacaoPasso = "feito" | "atual" | "pendente";

export const ETAPAS: readonly NumeroEtapa[] = [1, 2, 3, 4];
export const ROTULO_ESTADO: Readonly<Record<EstadoEtapa, string>> = { ok: "ok", falta: "falta", auto: "automático", opcional: "opcional" };

export const CHAVES_CHECKLIST = ["equipamento", "retirada", "retirada-obs", "filial", "destinatario", "entrega-obs", "contrato", "horarios"] as const;
export type ChaveChecklist = typeof CHAVES_CHECKLIST[number];
export const CHAVES_CHIP = ["serie", "modelo", "apelido", "cidade", "ret-cidade", "ret-acesso", "ret-volt", "ent-filial", "ent-cnpj", "ag-exp", "ag-alm", "ag-pausa"] as const;
export type ChaveChip = typeof CHAVES_CHIP[number];
export const CHAVES_AVATAR = ["retirada", "destino", "destino-resumo"] as const;
export type ChaveAvatar = typeof CHAVES_AVATAR[number];

const PAPEL_AVATAR: Readonly<Record<ChaveAvatar, string>> = {
  retirada: "Responsável na retirada",
  destino: "Responsável no destino",
  "destino-resumo": "Responsável no destino",
};

export const ID_AVATAR: Readonly<Record<ChaveAvatar, string>> = {
  retirada: "nlt-av-retirada",
  destino: "nlt-av-destino",
  "destino-resumo": "nlt-av-destino-resumo",
};

// Campos do formulário que a composição consulta (etapas.ts lê cada um, já sem espaços nas pontas, a cada desenho).
export const CAMPOS_LIDOS = [
  "retirada-contato", "retirada-email", "retirada-telefone", "retirada-obs", "retirada-tipo-acesso", "retirada-voltagem",
  "select-unidade-destino", "entrega-contato", "entrega-email", "entrega-telefone", "entrega-obs", "entrega-cnpj",
  "entrega-horario", "entrega-almoco", "entrega-pausa-duracao",
] as const;

const OBRIGATORIOS_RETIRADA = ["retirada-contato", "retirada-email"];
const OBRIGATORIOS_ENTREGA = ["select-unidade-destino", "entrega-contato", "entrega-email"];

/** O mínimo para decidir o estado das etapas: a série e os valores (sem espaços nas pontas) dos campos de CAMPOS_LIDOS. */
export interface BaseEtapas {
  serie: string;
  campos: Readonly<Record<string, string>>;
}

export interface LeituraEtapas extends BaseEtapas {
  modelo: string;
  apelido: string;
  cidadeRetirada: string;
  cidadeEntrega: string;
  contrato: string;
}

export interface ControleEtapas {
  atual: number;
  abertas: ReadonlySet<number>;
  gerado: boolean;
  contagem: Readonly<{ preenchidos: number; total: number }>;
}

export interface ExibicaoEtapa {
  atual: boolean;
  estado: EstadoEtapa;
  aberta: boolean;
  /** Texto do selo (`nlt-selo-N`). */
  selo: string;
  segmento: SituacaoPasso;
}

export interface ExibicaoChecklist {
  estado: EstadoEtapa;
  selo: string;
}

export interface ExibicaoAvatar {
  /** Iniciais, ou `?` sem nome. */
  texto: string;
  /** Vale para `aria-label` e `title`. */
  rotulo: string;
}

export interface EstadoEtapasExibicao {
  etapas: Readonly<Record<NumeroEtapa, ExibicaoEtapa>>;
  chips: Readonly<Record<ChaveChip, string>>;
  checklist: Readonly<Record<ChaveChecklist, ExibicaoChecklist>>;
  passos: readonly [SituacaoPasso, SituacaoPasso, SituacaoPasso];
  avatares: Readonly<Record<ChaveAvatar, ExibicaoAvatar>>;
  /** `valor` vai para `aria-valuenow`; `fracao` para `--nlt-fracao` (texto exato do número). */
  barra: Readonly<{ valor: number; fracao: number }>;
}

const campo = (base: BaseEtapas, id: string) => base.campos[id] ?? "";
const todosPreenchidos = (base: BaseEtapas, ids: readonly string[]) => ids.every(id => Boolean(campo(base, id)));
const selo = (estado: EstadoEtapa): ExibicaoChecklist => ({ estado, selo: ROTULO_ESTADO[estado] });
const marca = (preenchido: boolean): EstadoEtapa => (preenchido ? "ok" : "falta");
// Campo opcional (Observações): preenchido é "ok"; vazio não é pendência.
const marcaOpcional = (preenchido: boolean): EstadoEtapa => (preenchido ? "ok" : "opcional");

export function estadoDaEtapa(base: BaseEtapas, etapa: number): EstadoEtapa {
  if (etapa === 1) return marca(Boolean(base.serie));
  if (etapa === 2) return marca(todosPreenchidos(base, OBRIGATORIOS_RETIRADA));
  if (etapa === 3) return marca(todosPreenchidos(base, OBRIGATORIOS_ENTREGA));
  return todosPreenchidos(base, ["entrega-horario", "entrega-almoco"]) ? "auto" : "falta";
}

/** A etapa inicial é a primeira incompleta; com tudo pronto, a Agenda (automática). */
export function primeiraEtapaIncompleta(base: BaseEtapas): number {
  return [1, 2, 3].find(etapa => estadoDaEtapa(base, etapa) === "falta") ?? 4;
}

function situacaoDoSegmento(base: BaseEtapas, atual: number, etapa: number): SituacaoPasso {
  if (etapa === atual) return "atual";
  const estado = estadoDaEtapa(base, etapa);
  const anterioresProntas = [1, 2, 3].every(n => n >= etapa || estadoDaEtapa(base, n) === "ok");
  return estado !== "falta" && anterioresProntas ? "feito" : "pendente";
}

function avatar(chave: ChaveAvatar, nome: string): ExibicaoAvatar {
  const papel = PAPEL_AVATAR[chave];
  return { texto: iniciais(nome), rotulo: nome ? `${nome}, ${papel}` : papel };
}

export function comporExibicao(leitura: LeituraEtapas, controle: ControleEtapas): EstadoEtapasExibicao {
  const { atual, abertas, gerado, contagem } = controle;
  const etapa = (n: NumeroEtapa): ExibicaoEtapa => {
    const estado = estadoDaEtapa(leitura, n);
    return { atual: n === atual, estado, aberta: abertas.has(n), selo: ROTULO_ESTADO[estado], segmento: situacaoDoSegmento(leitura, atual, n) };
  };
  const temSerie = Boolean(leitura.serie);
  const almoco = campo(leitura, "entrega-almoco");
  const pausa = campo(leitura, "entrega-pausa-duracao");
  const fracao = contagem.total ? Math.min(1, contagem.preenchidos / contagem.total) : 0;
  return {
    etapas: { 1: etapa(1), 2: etapa(2), 3: etapa(3), 4: etapa(4) },
    chips: {
      serie: leitura.serie,
      modelo: leitura.modelo,
      apelido: leitura.apelido,
      cidade: leitura.cidadeRetirada,
      "ret-cidade": leitura.cidadeRetirada,
      "ret-acesso": campo(leitura, "retirada-tipo-acesso"),
      "ret-volt": campo(leitura, "retirada-voltagem"),
      "ent-filial": leitura.cidadeEntrega,
      "ent-cnpj": campo(leitura, "entrega-cnpj"),
      "ag-exp": campo(leitura, "entrega-horario"),
      "ag-alm": almoco ? `almoço ${almoco}` : "",
      "ag-pausa": pausa ? `pausa ${pausa}` : "",
    },
    checklist: {
      equipamento: selo(marca(temSerie)),
      retirada: selo(marca(todosPreenchidos(leitura, ["retirada-contato", "retirada-email"]))),
      "retirada-obs": selo(marcaOpcional(Boolean(campo(leitura, "retirada-obs")))),
      filial: selo(marca(Boolean(campo(leitura, "select-unidade-destino")))),
      destinatario: selo(marca(todosPreenchidos(leitura, ["entrega-contato", "entrega-email"]))),
      "entrega-obs": selo(marcaOpcional(Boolean(campo(leitura, "entrega-obs")))),
      contrato: selo(marca(Boolean(leitura.contrato))),
      horarios: selo(todosPreenchidos(leitura, ["entrega-horario", "entrega-almoco"]) ? "auto" : "falta"),
    },
    passos: [
      temSerie ? "feito" : "atual",
      gerado ? "feito" : temSerie ? "atual" : "pendente",
      gerado ? "feito" : "pendente",
    ],
    avatares: {
      retirada: avatar("retirada", campo(leitura, "retirada-contato")),
      destino: avatar("destino", campo(leitura, "entrega-contato")),
      "destino-resumo": avatar("destino-resumo", campo(leitura, "entrega-contato")),
    },
    barra: { valor: Math.round(fracao * 100), fracao },
  };
}

/**
 * O que o partial já traz antes de qualquer desenho (etapa 1 atual e aberta, três etapas e cinco itens "falta", Agenda
 * "automático", chips vazios, avatares "?", barra em 0); o primeiro render do React não muda nada na tela.
 */
export function estadoInicialEtapas(): EstadoEtapasExibicao {
  const etapa = (n: NumeroEtapa, estado: EstadoEtapa): ExibicaoEtapa => ({
    atual: n === 1, estado, aberta: n === 1, selo: ROTULO_ESTADO[estado], segmento: n === 1 ? "atual" : "pendente",
  });
  const chips = Object.fromEntries(CHAVES_CHIP.map(chave => [chave, ""])) as Record<ChaveChip, string>;
  const checklist = Object.fromEntries(CHAVES_CHECKLIST.map(chave => [chave, selo(chave === "horarios" ? "auto" : chave === "retirada-obs" || chave === "entrega-obs" ? "opcional" : "falta")])) as Record<ChaveChecklist, ExibicaoChecklist>;
  return {
    etapas: { 1: etapa(1, "falta"), 2: etapa(2, "falta"), 3: etapa(3, "falta"), 4: etapa(4, "auto") },
    chips,
    checklist,
    passos: ["atual", "pendente", "pendente"],
    avatares: { retirada: avatar("retirada", ""), destino: avatar("destino", ""), "destino-resumo": avatar("destino-resumo", "") },
    barra: { valor: 0, fracao: 0 },
  };
}

/** O que etapas.ts enxerga: só escrita. */
export interface SaidaEtapas {
  desenhar(leitura: LeituraEtapas, controle: ControleEtapas): void;
}

export interface LojaEtapas extends SaidaEtapas {
  obter(): EstadoEtapasExibicao;
  assinar(ouvinte: () => void): () => void;
}

export function criarLojaEtapas(): LojaEtapas {
  let estado = estadoInicialEtapas();
  const ouvintes = new Set<() => void>();
  return {
    obter: () => estado,
    assinar(ouvinte) {
      ouvintes.add(ouvinte);
      return () => { ouvintes.delete(ouvinte); };
    },
    // Sempre notifica, mesmo com o resultado igual ao anterior: cada desenho reafirma atributos e textos, como o código
    // imperativo antigo fazia.
    desenhar(leitura, controle) {
      estado = comporExibicao(leitura, controle);
      ouvintes.forEach(ouvinte => ouvinte());
    },
  };
}
