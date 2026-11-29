// Recentes (#home-recentes-lista) e lista lateral (#home-equipment-list) da Home: estado.ts calcula e grava aqui;
// home-lista.tsx lê por useSyncExternalStore e desenha por portal. Só sintaxe apagável: os testes carregam este
// arquivo e estado.ts direto no Node.

export interface RecenteHome {
  serial: string;
  /** aria-label do botão (describeEntry ou a série). */
  rotulo: string;
  apelido: string;
  cidade: string;
  aoClicar(): void;
}
export interface StatusLinhaHome { tone: string; icon: string; label: string }
/** Uma opção do listbox. Fixa depois de criada: o destaque (aria-selected, is-focused) é imperativo em estado.ts. */
export interface LinhaHome {
  id: string;
  /** data-serial, em maiúsculas. */
  serial: string;
  serie: string;
  cidade: string;
  detalhe: string;
  titulo: string;
  /** aria-selected inicial, calculado na criação como antes. */
  selecionado: boolean;
  statuses: StatusLinhaHome[];
  aoClicar(li: HTMLElement): void;
}
export interface EstadoHome {
  /** `versao` sobe a cada desenho dos recentes: os botões são recriados, como o replaceChildren fazia. */
  recentes: { versao: number; itens: RecenteHome[] };
  /** `versao` sobe a cada esvaziamento: a lista é recriada; "Carregar mais" só acrescenta linhas na mesma versão. */
  lista: { versao: number; linhas: LinhaHome[] };
}
export type LojaHome = ReturnType<typeof criarLojaHome>;

export function criarLojaHome() {
  let estado: EstadoHome = { recentes: { versao: 0, itens: [] }, lista: { versao: 0, linhas: [] } };
  const ouvintes = new Set<() => void>();
  return {
    assinar(ouvinte: () => void) { ouvintes.add(ouvinte); return () => { ouvintes.delete(ouvinte); }; },
    ler: () => estado,
    atualizar(parte: Partial<EstadoHome>) { estado = { ...estado, ...parte }; ouvintes.forEach(ouvinte => ouvinte()); },
  };
}
