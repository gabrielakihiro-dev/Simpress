// Tipos do painel de dados (densidade, ordenação, tabela de OS, selo de divergências e central de notificações).

/** O `window` do navegador ou o objeto falso dos testes: só os membros que o painel lê. */
export interface Janela {
  document: Document;
  localStorage: Pick<Storage, "getItem" | "setItem">;
  navigator: { clipboard: { writeText: (data: string) => Promise<void> } };
  getComputedStyle: (elt: Element) => { display: string };
  Event: typeof Event;
  CustomEvent: typeof CustomEvent;
  MutationObserver: typeof MutationObserver;
  console?: Pick<Console, "warn">;
  matchMedia?: (query: string) => { matches: boolean; addEventListener?: (type: string, listener: () => void) => void } | null;
  showToast?: (mensagem: string, tipo: string) => void;
  copiarTextoParaAreaTransferencia?: (texto: string) => Promise<void> | void;
  confirmarAcao?: (opcoes: {
    titulo: string;
    mensagem: string;
    confirmar: string;
    cancelar: string;
    destrutiva: boolean;
  }) => Promise<boolean>;
}
