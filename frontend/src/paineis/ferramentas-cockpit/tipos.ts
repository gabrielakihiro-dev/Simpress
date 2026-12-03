import type { ApiFetchOptions } from "../../api";
import type { AcoesEventoHistorico } from "../historico-apelidos/historico-apelidos-puro";
import type { criarPaineisDados } from "../paineis-dados/paineis";
import type { LojaApelidos } from "./apelidos-loja";
import type { LojaOs } from "./os-loja";
import type { LojaPlanilhas } from "./planilhas-loja";
import type { LojaRelatorio } from "./relatorio-loja";

// Tipos das ferramentas do Cockpit.

/** Elemento do DOM com as propriedades de controle (value, checked, open, max, disabled, type, href, download, scope). */
export interface ElementoCockpit extends HTMLElement {
  value: string;
  checked: boolean;
  disabled: boolean;
  open: boolean;
  max: string;
  type: string;
  href: string;
  download: string;
  scope: string;
}

export interface EventoHistoricoEntrada {
  id?: string | number;
  serial?: string;
  tipo?: string;
  acao?: string;
}

export interface FormatoHistorico {
  formatarHorarioHistorico?: (horario: unknown) => string;
  formatarNomeFonteHistorico?: (valor: unknown) => string;
}

export type PaineisDadosCockpit = Pick<
  ReturnType<typeof criarPaineisDados>,
  "montarTabelaOs" | "atualizarTabelaOs" | "filtrarTabelaOs" | "revelarLinhaOs"
>;

/** Ações publicadas em window pelos módulos antigos e pelos outros painéis. */
export interface AppCockpit {
  compararOrdensServicoDecrescente?: (left: unknown, right: unknown) => number;
  atendimentosDoChamado?: (record: unknown) => string[];
  etapasProcessoPedido?: (simpress: unknown) => Array<{ chave?: string; rotulo?: string; data?: unknown }>;
  formatarDataEtapa?: (value: unknown) => string;
  idadeAtualizacaoChamado?: (current: unknown) => { rotulo?: string } | null | undefined;
  cidadesDoChamado?: (record: unknown) => string[];
  chamadosClienteInformados?: (values: unknown) => string[];
  resumirDescricaoChamado?: (descricao: unknown) => string;
  classificarAtencaoChamado?: (record: unknown) => { em_atencao?: boolean; motivo?: string } | null | undefined;
  grupoTriagemChamado?: (record: unknown) => string;
  sincronizarGestaoChamadosCockpit?: (report: unknown) => void;
  selecionarAbaResumo?: (aba: string) => void;
  ativarAbaTransferencia: (aba: string) => void;
  buscarSerial: () => Promise<unknown> | unknown;
  abrirModalAtualizarPlanilhas: () => void;
  limparAbasResumo?: (aba?: string) => void;
  carregarSemUsuarioResumo?: () => Promise<unknown>;
  renderizarSemUsuarioSemComparacao: (semUsuario: unknown, target: unknown) => void;
  renderizarResultadoComparacao: (comparison: unknown, target?: unknown, semUsuario?: unknown) => void;
  acoesEventoHistorico: (
    evento: EventoHistoricoEntrada,
    eventos: readonly EventoHistoricoEntrada[],
    ultimaPorCampo: Map<string, string>,
  ) => AcoesEventoHistorico;
  ultimoRegistroPorCampo: (eventos: readonly EventoHistoricoEntrada[]) => Map<string, string>;
  desfazerEventoHistoricoApelidos: (evento: EventoHistoricoEntrada, aoConcluir?: (sucesso: boolean) => Promise<void> | void) => Promise<boolean>;
  excluirRegistroHistorico: (evento: EventoHistoricoEntrada, aoConcluir?: (sucesso: boolean) => Promise<void> | void) => Promise<boolean>;
  montarAcoesDetalheHistorico?: (
    alvo: ElementoCockpit | null,
    opcoes?: {
      evento: EventoHistoricoEntrada;
      permitido: AcoesEventoHistorico;
      abrirNaHome?: () => void;
      aoConcluir?: (sucesso: boolean) => Promise<void> | void;
    },
  ) => void;
  copiarTextoParaAreaTransferencia: (texto: string) => Promise<unknown> | unknown;
  showToast: (mensagem: string, tipo?: string) => void;
  abrirChamadoSebraeNoF5?: (chave: string) => unknown;
  exportarRelatorioMensal: (mes?: string) => Promise<unknown> | unknown;
  abrirModalHistoricoComparacoes: () => void;
  invalidarSemUsuarioResumo?: () => void;
  carregarResumoAtivos?: () => Promise<unknown> | unknown;
  carregarCobertura?: () => Promise<unknown> | unknown;
  termosSelecionarAba?: (aba: string) => void;
  carregarLembretes?: () => Promise<unknown> | unknown;
  toggleFormNovaUnidade?: (aberto?: boolean) => void;
  recarregarUnidadesCockpit: () => Promise<unknown> | unknown;
  abrirModalAcessivel: (id: string, foco?: string, callback?: string) => void;
  cartaoChamadoSebraeLeitura?: (chamado: string) => Promise<ElementoCockpit | HTMLElement | null | undefined>;
  fecharModalAcessivel: (id: string) => void;
}

/** Contexto da fábrica: o mesmo objeto de contexto que frontend/src/aplicacao/app.ts monta para as features, lido de window no montar. */
export interface ContextoFerramentasCockpit {
  /** Ações publicadas em window pelos módulos antigos e pelos outros painéis (selecionarAbaResumo, showToast...). */
  app: AppCockpit;
  appState?: unknown;
  /** Método (não propriedade) para aceitar o apiFetch com sobrecarga de frontend/src/api.ts. */
  apiFetch<T = unknown>(url: string, options?: ApiFetchOptions): Promise<T>;
  historyFormat?: FormatoHistorico;
  /** Painéis de dados no lugar da instância real (só os testes injetam). */
  dataPanels?: PaineisDadosCockpit;
  /** Loja da sub-aba Planilhas; o montar cria a que o React lê (sem ela a fábrica usa uma própria). */
  lojaPlanilhas?: LojaPlanilhas;
  /** Loja de KPIs, triagem e abas da F6 (OS); o montar cria a que o React lê. */
  lojaOs?: LojaOs;
  /** Loja de KPIs e lista da F7 (Apelidos); o montar cria a que o React lê. */
  lojaApelidos?: LojaApelidos;
  /** Loja das pílulas, do selo do período e dos números das sub-abas da F8; o montar cria a que o React lê. */
  lojaRelatorio?: LojaRelatorio;
}
