// Tipos do painel "Chamados novos do SoftExpert" (Automação): contratos de estado, visão, contexto, DOM, modelo e respostas da API.
import type { ApiFetchOptions } from "../../api";
import type * as modeloSebrae from "../../comum/sebrae-dashboard-model";
import type { CamposChamado, LeituraSoftExpert, ResultadoLeituraAntigos } from "../../comum/sebrae-dashboard-model";
import type { LojaLeitura } from "./leitura-loja";
import type { Finalizados, IlhasDestaque, LojaAbas, LojaAvisos, LojaCartoesDestaque, LojaDestaques, LojaFechar, LojaMestre, LojaRascunho } from "./lojas";

/** Elemento do DOM com as propriedades de controle (value, disabled, required, open, type, accept, files, maxLength, rows, placeholder, readOnly, autocomplete, href, download, selectionStart, selectionEnd, setSelectionRange). */
export interface ElementoSebrae extends HTMLElement {
  value?: string;
  disabled?: boolean;
  required?: boolean;
  open?: boolean;
  type?: string;
  accept?: string;
  files?: FileList | null;
  maxLength?: number;
  rows?: number;
  placeholder?: string;
  readOnly?: boolean;
  autocomplete?: string;
  href?: string;
  download?: string;
  selectionStart?: number | null;
  selectionEnd?: number | null;
  setSelectionRange?: (start: number | null, end: number | null, direction?: "forward" | "backward" | "none") => void;
}

/** Modelo puro de frontend/src/comum/sebrae-dashboard-model.ts consumido via window.SimpressSebraeDashboardModel. */
export type ModeloSebrae = Pick<
  typeof modeloSebrae,
  | "CAMPOS_AUTOMATICOS"
  | "CAMPOS_PREENCHIDOS"
  | "STATUS_CHAMADO"
  | "STATUS_FINALIZADO"
  | "TIPOS_CHAMADO"
  | "DESCRICAO_API_SEBRAE"
  | "AVISO_CRUZAMENTO"
  | "ROTULOS_FALTA"
  | "MAX_TITULO"
  | "MAX_DESCRICAO"
  | "NUMERO_UTIC"
  | "INTERVALO_FECHAR_MS"
  | "STATUS_DESFEITOS"
  | "STATUS_OUTRO_TECNICO"
  | "CHAVE_RASCUNHO"
  | "NUMERO_RASCUNHO"
  | "PREFIXO_CAMPO"
  | "AJUDA_ENCERRAMENTO"
  | "formatarAbertura"
  | "ehApiSebrae"
  | "padroesManuais"
  | "avisoOutraPessoa"
  | "avisoNomeDaDescricao"
  | "formatarEncerramento"
  | "encerramentoParaCampo"
  | "encerramentoAgora"
  | "payloadEdicoes"
  | "descricaoJaNoDashboard"
  | "tituloAntigo"
  | "dadosAntigo"
  | "encerramentoInformado"
  | "ajudaEncerramentoSemHora"
  | "encerramentoObrigatorio"
  | "pendenciasEncerramento"
  | "avisoEncerramento"
  | "resumoLeituraAntigos"
  | "totalPreenchimentos"
  | "payloadAtualizacao"
  | "formatarTamanho"
  | "textoResultado"
  | "textoPulado"
  | "camposFaltando"
  | "blocoOutroTecnico"
  | "candidatosFinalizar"
  | "excluidosFinalizar"
  | "avisoExcluidosFinalizar"
  | "resultadoEnvioAtualizacao"
  | "resumoResultado"
  | "resumoInicio"
  | "lerRascunho"
  | "gravarCampoRascunho"
  | "apagarRascunho"
  | "aplicarRascunho"
>;

export interface PdfAnexo {
  nome: string;
  tamanho: number;
}

export interface FinalizacaoRegistro {
  status?: string;
  em?: string;
  encerrado_em?: string;
  mensagem?: string;
  pdf_nao_reenviado?: boolean;
  [chave: string]: unknown;
}

export interface SoftExpertChamadoLocal {
  descricao: string;
  enviado: string;
  pdf: PdfAnexo | null;
  finalizacao: FinalizacaoRegistro | null;
  processando: boolean;
  novo: boolean;
  pdfRemocaoPendente: boolean;
  cancelado?: boolean;
  [chave: string]: unknown;
}

export interface SoftExpertItemServidor {
  descricao_editada?: string;
  descricao_definida?: boolean;
  descricao_finalizacao?: string;
  pdf?: PdfAnexo | null;
  finalizacao?: FinalizacaoRegistro | null;
  pdf_remocao_pendente?: boolean;
  [chave: string]: unknown;
}

export interface LinhaNovoChamado {
  C?: string;
  E?: string;
  F?: string;
  G?: string;
  H?: string;
  I?: string;
  K?: string;
  L?: string;
  N?: string;
  P?: string;
  [campo: string]: string | undefined;
}

export interface ItemNovoChamado {
  numero: string;
  linha: LinhaNovoChamado;
  /** "Habilitada em" bruto do SoftExpert (o cartão mostra "Aberto em dd/mm/aaaa hh:mm"). */
  habilitada_em?: string;
  apelido?: string;
  observacao?: string;
  destaque?: boolean;
  tem_credencial?: boolean;
  outra_pessoa?: string;
  nome_da_descricao?: string;
  cruzamento?: { status?: string; candidatos?: number } | null;
  sugestao_responsavel?: string;
  sugestao_categoria?: string;
  sugestao_tipo?: string;
  softexpert?: SoftExpertItemServidor | null;
  [chave: string]: unknown;
}

export interface ItemAntigoAberto {
  numero: string;
  chamado?: string;
  titulo?: string;
  usuario?: string;
  descricao?: string;
  apelido?: string;
  observacao?: string;
  destaque?: boolean;
  tem_credencial?: boolean;
  outra_pessoa?: string;
  nome_da_descricao?: string;
  nao_encontrado_softexpert?: boolean;
  leitura_softexpert?: LeituraSoftExpert | null;
  softexpert?: SoftExpertItemServidor | null;
  valores?: Record<string, string | undefined> | null;
  automaticos?: Record<string, string | undefined> | null;
  automaticos_sugeridos?: Record<string, string | undefined> | null;
  sugestao_responsavel?: string;
  sugestao_categoria?: string;
  sugestao_tipo?: string;
  os_nova?: OsNova | null;
  /** Os antigos em aberto (`abertos[]`) trazem `os_nova` e, no lugar dele, `os_sem_relacao` (nunca os dois com valor). */
  os_sem_relacao?: OsSemRelacao | null;
  /** OS juntas ativas do chamado, sem a da coluna E (`[]` ou ausente = nenhuma). */
  os_juntas?: string[];
  [chave: string]: unknown;
}

export interface FichaChamado {
  titulo?: string;
  solicitante?: string;
  fatos?: unknown;
  detalhes?: unknown;
  manuais?: Record<string, string | undefined>;
}

export interface ItemFinalizado {
  numero: string;
  status?: string;
  encerrado_em?: string;
  em?: string;
  descricao?: string;
  observacao?: string;
  pdf?: string | null;
  pdf_remocao_pendente?: boolean;
  destaque?: boolean;
  ficha?: FichaChamado | null;
}

export interface ImportadoSebrae {
  arquivo?: string;
  importado_em?: string;
  versao?: string;
  total?: number;
  atualizavel?: boolean;
  saida_pronta?: boolean;
  listas?: Record<string, string[]>;
  abertos?: ItemAntigoAberto[];
  finalizados?: ItemFinalizado[];
}

export interface NovosSebrae {
  lidos_em?: string;
  ignorados?: number;
  pendentes?: Array<{ numero: string; motivo: string }>;
  erros?: Record<string, string>;
  /** Aberto no SoftExpert, na coluna C do Dashboard, mas sem linha aberta nele (só número, título, abertura e `status_dashboard`: `FINALIZADO` quando o D do Dashboard já é FINALIZADO). */
  ausentes_dashboard?: Array<{ numero: string; titulo: string; habilitada_em: string; status_dashboard?: string }>;
  formulario?: ItemNovoChamado[];
}

export interface RespostaCargaSebrae {
  importado?: ImportadoSebrae | null;
  novos?: NovosSebrae | null;
  aviso?: string;
  saida_anterior_preservada?: boolean;
}

export interface RespostaDescricaoEditada {
  descricao?: string;
  descricao_editada?: string;
}

export interface SharepointAviso {
  envio_id?: string;
  snapshot_disponivel?: boolean;
  legado?: boolean;
  status?: string;
  incerto?: boolean;
  pasta_pendente?: string;
  limpeza_pendente?: boolean;
  reenvio_confirmado?: boolean;
  sha256?: string;
  falhou?: boolean;
  copia_local?: string;
  copia_sharepoint?: boolean;
  motivo?: string;
  sugestoes?: string[];
  recuperacao?: { acao?: string } | null;
}

export interface ResultadoFecharItem {
  numero: string;
  status: string;
  em?: string;
  encerrado_em?: string;
  mensagem?: string;
  pdf_nao_reenviado?: boolean;
  [chave: string]: unknown;
}

export interface PuladoFechar {
  numero?: string;
  motivo?: string;
  [chave: string]: unknown;
}

export interface ResultadoFechar {
  em_andamento?: boolean;
  iniciado_em?: string;
  terminado_em?: string;
  cancelado?: boolean;
  resultados?: ResultadoFecharItem[];
  pulados?: PuladoFechar[];
  [chave: string]: unknown;
}

export interface RespostaFecharApi {
  em_andamento?: boolean;
  resultado?: ResultadoFechar | null;
  sharepoint?: SharepointAviso | null;
  conflitos?: number;
}

export interface RespostaInicioFecharSebrae {
  iniciado?: boolean;
  numeros?: string[];
  pulados?: PuladoFechar[];
  motivo?: string;
  [chave: string]: unknown;
}

export interface RespostaAtualizarDashboard {
  arquivo: string;
  conteudo_base64: string;
  linhas: Array<{ tipo?: string }>;
  base?: { importado_em?: string } | null;
  enviar?: { iniciado?: boolean; motivo?: string; [chave: string]: unknown } | null;
  fechar?: RespostaInicioFecharSebrae | null;
  [chave: string]: unknown;
}

export interface RespostaAntigosApi {
  em_andamento?: boolean;
  resultado?: ResultadoLeituraAntigos | null;
}

export interface AutomacaoEstado {
  estado?: string;
  rotina?: string;
  ultima?: { rotina?: string } | null;
}

export interface DestaqueLocal {
  em?: string;
  observacao?: string;
}

export interface DestaqueUltimo {
  versao: number;
  ligado: boolean;
  em: string;
}

export interface ObservacaoChamado {
  enviado: string;
  textarea: HTMLTextAreaElement;
  feedback: ElementoSebrae;
}

export interface RefChamado {
  texto: HTMLTextAreaElement;
  feedbackDescricao: ElementoSebrae;
  arquivo: HTMLInputElement;
  infoPdf: ElementoSebrae;
  remover: HTMLButtonElement;
  tentarRemover: HTMLButtonElement;
  feedbackPdf: ElementoSebrae;
  botao: HTMLButtonElement;
  cancelar: HTMLButtonElement;
  resultado: ElementoSebrae;
  orientacao: HTMLDivElement;
  conferir: HTMLButtonElement;
}

export interface DialogoConfirmacao {
  titulo: string;
  mensagem: string;
  confirmar: string;
  cancelar: string;
}

/** Bloco com caixa do diálogo de confirmação (`blocoOutroTecnico`); `bloqueio` não vazio deixa a caixa desabilitada e explica o motivo. */
export interface BlocoConfirmacao {
  id: string;
  titulo: string;
  texto: string;
  linhas: string[][];
  caixa: string;
  ajudaDesmarcada: string;
  ajudaMarcada: string;
  bloqueio: string;
}

/** Resposta do diálogo com blocos: `marcados` são os `id` das caixas marcadas (vazio se Esc, fechar ou Cancelar). */
export interface RespostaBlocos { confirmado: boolean | null; marcados: string[] }

/** O que o painel usa do restante do app (window): chamadas feitas na hora, nunca guardadas em `montar`. */
export interface AppSebrae {
  apiFetch<T = unknown>(url: string, opcoes?: Omit<ApiFetchOptions, "responseType">): Promise<T>;
  showToast(mensagem: string, tipo?: string): void;
  copiarTextoParaAreaTransferencia(texto: string): Promise<unknown>;
  confirmarAcao(dialogo: DialogoConfirmacao & { blocos: BlocoConfirmacao[] }): Promise<RespostaBlocos>;
  confirmarAcao(dialogo: DialogoConfirmacao): Promise<boolean | null>;
  abrirJanelaChamadoOs?: (alvo: { chamado: string; serie: unknown; os: unknown }, origem: ElementoSebrae) => unknown;
  atualizarEstadoAutomacao?: () => void;
  acompanharExecucaoAutomacao?: (estado: AutomacaoEstado) => void;
  carregarResumoHistoricoSebrae?: () => unknown;
  carregarConflitosSebrae?: () => unknown;
  normalizarFiltroChamados?: (valor: unknown) => string;
}

export interface DomSebrae {
  createTextElement(tag: string, classe: string, texto: unknown): ElementoSebrae;
}

/** Textos de uma OS como o servidor os devolve em `os_nova`: strings vazias quando a OS não tem texto. */
export interface TextosOs { os: string; assunto: string; descricao: string; data: string }

/** `abertos[].os_nova` (GET /api/sebrae/novos): troca já feita, sugestão com OS em E, ou OS achada para chamado sem OS. */
export interface OsNova {
  tipo: "troca" | "sugestao" | "sem_os";
  atual: TextosOs | null;
  nova: TextosOs & { serie: string; fonte: string };
  sinais: { mesma_serie: boolean; nome: boolean; assunto: boolean; numero_chamado: boolean };
  /** Corpo pronto de PUT /api/operacoes/chamados/vinculos-os. */
  aceitar: { fonte: string; serie: string; os: string; ano: number; numero: string };
}

/** `abertos[].os_sem_relacao` (GET /api/sebrae/novos, 18/11/2026): a OS da coluna E não tem relação com o chamado. Sem `nova` nem `aceitar`; quando existe, `os_nova` vem null. */
export interface OsSemRelacao {
  tipo: "sem_relacao";
  atual: TextosOs;
  sinais: { assunto: boolean; numero_chamado: boolean; data_anterior: boolean };
}

/** Resultado de uma decisão já gravada: a nota fica no cartão mesmo depois que o recarregamento tira `os_nova`. */
export interface DecisaoOs { acao: "aceita" | "recusada" | "juntas"; os: string; atual?: string }

/** Mesma ideia para o aviso "sem relação": Manter ou Remover a OS da coluna E (`os` é a OS atual, não uma nova). */
export interface DecisaoSemRelacao { acao: "mantida" | "removida"; os: string }

/** Ponte do componente React `sugestao-os.tsx` (injetada por montar.tsx): estado.ts não importa JSX porque os testes o carregam sem transformação. */
export interface SugestaoOsPainel {
  /** Desenha (ou redesenha) a caixa no host; desmonta a raiz anterior do mesmo chamado. `recarregar` roda depois de uma decisão gravada. */
  montar(host: HTMLElement, chamado: { numero: string; osNova: OsNova | null; osSemRelacao: OsSemRelacao | null; recarregar: () => unknown }): void;
  /** Há decisão guardada para o chamado: o host precisa existir mesmo sem `os_nova`. */
  temDecisao(numero: string): boolean;
  /** Desmonta as raízes cujo host saiu do DOM (lista redesenhada, chamado finalizado). */
  limparOrfas(): void;
}

export interface ContextoSebraeDashboard {
  app: AppSebrae;
  dom: DomSebrae;
  sebraeDashboardModel: ModeloSebrae;
  ticketRules?: { normalizarFiltroChamados?: (valor: unknown) => string };
  /** Opcional: sem ele a sugestão de OS não é desenhada (testes sem React). */
  sugestaoOs?: SugestaoOsPainel;
  /** Loja dos chips da última leitura dos antigos; o montar cria a que o React lê (sem ela a fábrica usa uma própria). */
  lojaLeitura?: LojaLeitura;
  /** Lojas dos avisos dos novos e do rascunho (avisos-rascunho.tsx); mesma regra da lojaLeitura. */
  lojaAvisos?: LojaAvisos;
  lojaRascunho?: LojaRascunho;
  /** Loja das contagens das sub-abas e do resultado do filtro (abas.tsx); mesma regra da lojaLeitura. */
  lojaAbas?: LojaAbas;
  /** Loja do resultado do Atualizar/Fechar (fechar.tsx); mesma regra da lojaLeitura. */
  lojaFechar?: LojaFechar;
  /** Loja dos avisos dos destaques (destaques.tsx); mesma regra da lojaLeitura. */
  lojaDestaques?: LojaDestaques;
  /** Loja da lista mestre das sub-abas (mestre.tsx); mesma regra da lojaLeitura. */
  lojaMestre?: LojaMestre;
  /** Ponte das ilhas de destaque (selo e botão dentro dos cartões) e loja dos cartões da aba Destaques (ilhas-destaque.tsx); mesma regra da lojaLeitura. */
  ilhasDestaque?: IlhasDestaque;
  lojaCartoesDestaque?: LojaCartoesDestaque;
  /** Ponte e loja dos cartões da aba Finalizados (finalizados.tsx); mesma regra da lojaLeitura. */
  finalizados?: Finalizados;
}

export interface EstadoSebrae {
  naoSalvos: { valores: Record<string, Record<string, string>>; edicoes: Record<string, Record<string, string>> };
  rascunhoExterno: boolean;
  formulario: ItemNovoChamado[];
  valores: Record<string, CamposChamado>;
  consulta: number;
  /** `Date.now()` do pedido de GET /api/sebrae/novos que está na tela (sem lista: ausente). */
  novosPedidoEm?: number;
  listas: Record<string, string[]>;
  abertos: ItemAntigoAberto[];
  edicoes: Record<string, CamposChamado>;
  atualizavel: boolean;
  importadoEm: string;
  versaoImportacao: string;
  descartar: boolean;
  soft: Record<string, SoftExpertChamadoLocal>;
  refs: Map<string, RefChamado>;
  temporizadores: Record<string, number>;
  salvando: Record<string, Promise<boolean>>;
  finalizados: Set<string>;
  observacoes: Record<string, ObservacaoChamado>;
  temporizadoresObs: Record<string, number>;
  salvandoObs: Record<string, Promise<boolean>>;
  /** Trava por chamado enquanto Finalizar ou o envio/remoção do PDF está em andamento (os recálculos de botão a respeitam). */
  finalizando: Set<string>;
  pdfOcupado: Map<string, number>;
  destaques: Record<string, DestaqueLocal>;
  destaqueEditados: Set<string>;
  destaqueOcupado: Set<string>;
  finalizadosItens: ItemFinalizado[];
  destaqueVersao: number;
  destaqueUltimo: Record<string, DestaqueUltimo>;
  fechar: {
    emAndamento: boolean;
    mensagemInicio: string;
    numeros: string[];
    pulados: PuladoFechar[];
    resultado: ResultadoFechar | null;
    sharepoint: SharepointAviso | null;
    token: number;
    recarregado: string;
  };
  antigos: {
    emAndamento: boolean;
    resultado: ResultadoLeituraAntigos | null;
    mensagem: string;
    token: number;
    anteriorEm: string | null;
  };
}

export interface VisaoSebrae {
  aba: string;
  termo: string;
  paginas: Record<string, number>;
  novosAbertos: Set<string> | null;
  itens: ItemVisao[];
  porNo: Map<Element, ItemVisao>;
}

/** Erro de apiFetch como o código antigo o lia: mensagem, status HTTP e o corpo de erro. */
export type ErroApi = Error & {
  status?: number;
  data?: { numero?: unknown; pdf_remocao_pendente?: unknown; pdf?: PdfAnexo | null; [chave: string]: unknown };
  /** `detail` do corpo de erro (apiFetch); o 409 `chamado_aberto_softexpert` traz `numeros`, `sem_dados` e `fila_lida_em_texto`. */
  detail?: unknown;
};

/** 409 de D=FINALIZADO com o chamado ainda aberto na última leitura da fila do SoftExpert (decisão do usuário, 03/12/2026). */
export interface ChamadoAbertoSoftExpert { numeros: string[]; leitura: string; semDados: string[] }

/** Um campo pesquisável de um cartão: rótulo, valor e se aparece na linha recolhida. */
export interface CampoVisao { rotulo: string; valor: string; naLinha: boolean; norma: string }

export interface ItemVisao {
  numero: string;
  aba: string;
  no: ElementoSebrae;
  resumo: ElementoSebrae | null;
  campos: CampoVisao[];
  achado: ElementoSebrae | null;
}
