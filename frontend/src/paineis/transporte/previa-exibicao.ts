// Textos e estados de exibição do resumo da série, da pré-visualização e de dois botões do Transporte (F2): `#transfer-serial`,
// `#transfer-alias`, o banner e a descrição do equipamento, `#ck-passo-retirada-serie`, os nomes dos locais, as 13 linhas
// `#cockpit-preview-*`, a contagem de campos, o estado da prévia e o `disabled` de `#btn-alterar-endereco` e do botão de copiar
// o CNPJ da entrega. Sem React nem DOM: roda em Node. O desenho fica em painel-previa.tsx; estado.ts lê os campos e só chama
// as escritas daqui. As regras de composição (" · ", " — ", "[Rótulo]", "almoço ", "N/M campos", estado da prévia, descrição
// do equipamento) moram nesta loja, não em estado.ts. A loja nunca lê o DOM.

export const TEXTO_SEM_EQUIPAMENTO = "Nenhum equipamento selecionado.";
export const TEXTO_EQUIPAMENTO_PADRAO = "Equipamento pesquisado e selecionado.";
export const TEXTO_PREVIA_SEM_EQUIPAMENTO = "Aguardando equipamento";
export const TEXTO_PREVIA_SEM_ENTREGA = "Selecione a entrega";
export const TEXTO_PREVIA_ATUALIZADA = "Prévia atualizada";
export const TEXTO_VAZIO = "—";

export const CHAVES_LINHA = [
  "equipment", "alias", "pickup", "pickup-cnpj", "contact", "hours", "access",
  "delivery", "cep", "delivery-cnpj", "recipient", "delivery-hours", "notes",
] as const;
export type ChaveLinha = typeof CHAVES_LINHA[number];

// Campos do formulário que a prévia consulta (estado.ts lê cada um, já sem espaços nas pontas, a cada escrita).
export const CAMPOS_PREVIA = [
  "retirada-endereco", "retirada-cnpj", "retirada-contato", "retirada-telefone", "retirada-horario", "retirada-almoco",
  "retirada-tipo-acesso", "retirada-voltagem", "entrega-endereco", "entrega-cnpj", "entrega-contato", "entrega-telefone",
  "entrega-horario", "entrega-almoco", "entrega-pausa-duracao", "entrega-obs",
] as const;

/** Pedaço de uma linha com campo obrigatório vazio: `falta` vira o `[Rótulo]` destacado (`.ck-previa__falta`). */
export type Segmento = Readonly<{ texto: string; falta: boolean }>;
export type ValorLinha = string | readonly Segmento[];

export type StatusPrevia = "ok" | "alerta" | "neutro";

export interface ResumoSerie {
  /** Série em maiúsculas e sem espaços nas pontas; vazio sem equipamento. */
  serie: string;
  apelido: string;
  selecionado: boolean;
  descricao: string;
  /** Sobe a cada escrita: a descrição fica numa região viva e cada escrita recria o nó de texto. */
  versao: number;
}

export interface SituacaoPrevia {
  texto: string;
  /** `null` até a primeira escrita: o partial não traz `data-state` neste nó. */
  state: "empty" | "pending" | "ready" | null;
  estado: "pronto" | "vazio";
  status: StatusPrevia;
  /** Sobe a cada escrita (região viva). */
  versao: number;
}

export interface EstadoPrevia {
  resumo: ResumoSerie;
  locais: Readonly<{ retirada: string; entrega: string }>;
  linhas: Readonly<Record<ChaveLinha, ValorLinha>>;
  contagem: Readonly<{ texto: string; status: StatusPrevia }>;
  situacao: SituacaoPrevia;
  /** `disabled` de cada botão, em grupos separados: cada escrita alcança só o botão que o código antigo escrevia. */
  alterarEndereco: Readonly<{ desabilitado: boolean }>;
  copiarCnpjEntrega: Readonly<{ desabilitado: boolean }>;
}

export interface EntradaResumoSerie {
  serial?: string;
  apelido?: string;
  modelo?: string;
  tipo?: string;
  usuarios_logados?: string;
  nome_pessoa?: string;
}

export interface LeituraPrevia {
  /** `appState.currentEquipamento`: `null` sem equipamento selecionado. */
  equipamento: Readonly<{ serial?: string; modelo?: string; apelido?: string }> | null;
  /** Texto de `#card-modelo`: só vale quando o equipamento não traz modelo. */
  modeloCartao: string;
  retiradaLocal: string;
  entregaLocal: string;
  /** O select de destino tem uma unidade escolhida. */
  unidadeEscolhida: boolean;
  cep: string;
  /** Valores (sem espaços nas pontas) dos campos de CAMPOS_PREVIA. */
  campos: Readonly<Record<string, string>>;
  preenchidos: number;
  total: number;
}

/** O que estado.ts enxerga: escrita e duas leituras do que a própria loja já mostra. */
export interface SaidaPrevia {
  definirResumoSerie(equipamento: EntradaResumoSerie | null | undefined): void;
  definirPrevia(leitura: LeituraPrevia): void;
  definirAlterarEnderecoDesabilitado(desabilitado: boolean): void;
  definirCopiarCnpjEntregaDesabilitado(desabilitado: boolean): void;
  /** Cidade da entrega mostrada na prévia (a fonte do chip "cidade" das etapas). */
  cidadeEntrega(): string;
}

export interface LojaPrevia extends SaidaPrevia {
  obter(): EstadoPrevia;
  assinar(ouvinte: () => void): () => void;
}

const campo = (campos: Readonly<Record<string, string>>, id: string): string => String(campos[id] ?? "").trim() || TEXTO_VAZIO;
const unirSemVazios = (itens: readonly string[], separador: string): string => itens.filter(item => item && item !== TEXTO_VAZIO).join(separador) || TEXTO_VAZIO;

// Campo obrigatório vazio aparece como [Rótulo] destacado, em vez de sumir da prévia; o opcional (Celular) só aparece quando preenchido.
function comFaltas(campos: Readonly<Record<string, string>>, partes: readonly (readonly [string, string])[], opcionais: readonly string[] = []): readonly Segmento[] {
  const segmentos: Segmento[] = [];
  partes.forEach(([id, rotulo]) => {
    const texto = campo(campos, id);
    if (segmentos.length) segmentos.push({ texto: " · ", falta: false });
    segmentos.push(texto !== TEXTO_VAZIO ? { texto, falta: false } : { texto: `[${rotulo}]`, falta: true });
  });
  opcionais.forEach(id => {
    const texto = campo(campos, id);
    if (texto === TEXTO_VAZIO) return;
    if (segmentos.length) segmentos.push({ texto: " · ", falta: false });
    segmentos.push({ texto, falta: false });
  });
  return segmentos;
}

export function descricaoDoEquipamento(equipamento: EntradaResumoSerie | null | undefined): string {
  const selecionado = Boolean(String(equipamento?.serial || "").trim());
  if (!selecionado) return TEXTO_SEM_EQUIPAMENTO;
  const logados = String(equipamento?.usuarios_logados || "").trim();
  const nome = String(equipamento?.nome_pessoa || "").trim();
  return [equipamento?.modelo, equipamento?.tipo, logados ? `Usuários logados: ${logados}` : "", nome ? `Nome: ${nome}` : ""]
    .filter(Boolean).join(" · ") || TEXTO_EQUIPAMENTO_PADRAO;
}

export function comporLinhas(leitura: LeituraPrevia, serieExibida: string): Readonly<Record<ChaveLinha, ValorLinha>> {
  const { equipamento, campos } = leitura;
  const serial = equipamento?.serial || (serieExibida.trim() || TEXTO_VAZIO);
  const modelo = equipamento ? (equipamento.modelo || (leitura.modeloCartao.trim() || TEXTO_VAZIO)) : TEXTO_VAZIO;
  return {
    equipment: unirSemVazios([serial, modelo], " · "),
    alias: String(equipamento?.apelido || "").trim() || TEXTO_VAZIO,
    pickup: unirSemVazios([leitura.retiradaLocal, campo(campos, "retirada-endereco")], " — "),
    "pickup-cnpj": campo(campos, "retirada-cnpj"),
    contact: comFaltas(campos, [["retirada-contato", "Nome"]], ["retirada-telefone"]),
    // `almoço —` nunca é descartado: o texto é montado antes do filtro, como sempre foi.
    hours: [campo(campos, "retirada-horario"), `almoço ${campo(campos, "retirada-almoco")}`].filter(item => item !== TEXTO_VAZIO).join(" · ") || TEXTO_VAZIO,
    access: [campo(campos, "retirada-tipo-acesso"), campo(campos, "retirada-voltagem")].filter(item => item !== TEXTO_VAZIO).join(" · ") || TEXTO_VAZIO,
    delivery: unirSemVazios([leitura.entregaLocal, campo(campos, "entrega-endereco")], " — "),
    cep: leitura.cep.trim() || TEXTO_VAZIO,
    "delivery-cnpj": campo(campos, "entrega-cnpj"),
    recipient: comFaltas(campos, [["entrega-contato", "Destinatário"]], ["entrega-telefone"]),
    "delivery-hours": comFaltas(campos, [["entrega-horario", "Expediente"], ["entrega-almoco", "Almoço"], ["entrega-pausa-duracao", "Pausa"]]),
    notes: campo(campos, "entrega-obs"),
  };
}

/** O estado que o partial já traz (a série e os apelidos vazios, "—" nas linhas, "0/0 campos", botões desabilitados). */
export function estadoInicialPrevia(): EstadoPrevia {
  return {
    resumo: { serie: "", apelido: "", selecionado: false, descricao: TEXTO_SEM_EQUIPAMENTO, versao: 0 },
    locais: { retirada: "", entrega: "" },
    linhas: Object.fromEntries(CHAVES_LINHA.map(chave => [chave, TEXTO_VAZIO])) as Record<ChaveLinha, ValorLinha>,
    contagem: { texto: "0/0 campos", status: "neutro" },
    situacao: { texto: TEXTO_PREVIA_SEM_EQUIPAMENTO, state: null, estado: "vazio", status: "neutro", versao: 0 },
    alterarEndereco: { desabilitado: true },
    copiarCnpjEntrega: { desabilitado: true },
  };
}

export function criarLojaPrevia(): LojaPrevia {
  let estado = estadoInicialPrevia();
  const ouvintes = new Set<() => void>();
  // Sempre notifica, mesmo com o resultado igual ao anterior: cada escrita reafirma atributos e textos, como o código
  // imperativo antigo fazia (e recria o texto das duas regiões vivas).
  const trocar = (parcial: Partial<EstadoPrevia>) => {
    estado = { ...estado, ...parcial };
    ouvintes.forEach(ouvinte => ouvinte());
  };
  return {
    obter: () => estado,
    assinar(ouvinte) {
      ouvintes.add(ouvinte);
      return () => { ouvintes.delete(ouvinte); };
    },
    cidadeEntrega: () => estado.locais.entrega,
    definirResumoSerie(equipamento) {
      const serie = String(equipamento?.serial || "").trim().toUpperCase();
      const selecionado = Boolean(serie);
      trocar({
        resumo: {
          serie,
          apelido: selecionado ? String(equipamento?.apelido || "").trim() : "",
          selecionado,
          descricao: descricaoDoEquipamento(equipamento),
          versao: estado.resumo.versao + 1,
        },
      });
    },
    definirPrevia(leitura) {
      const { equipamento, unidadeEscolhida, preenchidos, total } = leitura;
      trocar({
        locais: { retirada: leitura.retiradaLocal, entrega: leitura.entregaLocal },
        linhas: comporLinhas(leitura, estado.resumo.serie),
        contagem: { texto: `${preenchidos}/${total} campos`, status: total && preenchidos === total ? "ok" : "alerta" },
        situacao: {
          texto: equipamento ? (unidadeEscolhida ? TEXTO_PREVIA_ATUALIZADA : TEXTO_PREVIA_SEM_ENTREGA) : TEXTO_PREVIA_SEM_EQUIPAMENTO,
          state: equipamento ? (unidadeEscolhida ? "ready" : "pending") : "empty",
          estado: equipamento && unidadeEscolhida ? "pronto" : "vazio",
          status: equipamento ? (unidadeEscolhida ? "ok" : "alerta") : "neutro",
          versao: estado.situacao.versao + 1,
        },
      });
    },
    definirAlterarEnderecoDesabilitado(desabilitado) {
      trocar({ alterarEndereco: { desabilitado } });
    },
    definirCopiarCnpjEntregaDesabilitado(desabilitado) {
      trocar({ copiarCnpjEntrega: { desabilitado } });
    },
  };
}
