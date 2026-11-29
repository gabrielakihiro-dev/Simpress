// Dados dos trechos que listas.tsx desenha por portal nos <ul> do partial; estado.ts calcula tudo e só grava aqui.
// Só sintaxe apagável e sem React: os testes carregam estado.ts direto no Node. versao 0 = nunca desenhado (o <ul> fica vazio).
export interface AcaoProntidaoDesenho {
  id?: string;
  classe: string;
  rotulo: string;
  icone: string;
  ariaLabel: string;
  onClick(evento: Event): unknown;
}
export interface ItemProntidaoDesenho {
  id?: string;
  status?: "ok" | "pendente" | "invalido";
  pendencia?: string;
  icone: string;
  titulo: string;
  metaTitle: string;
  /** Texto do selo (ex.: "Em dia"); ausente: item sem selo. */
  rotuloEstado?: string;
  /** Texto depois do selo (já com " · ") ou, sem selo, a descrição. */
  metaTexto: string;
  secundario?: string;
  acao?: AcaoProntidaoDesenho;
}
export interface EstadoIndicadores {
  /** erro: desenha só o aviso (texto em `aviso`, gravado por estado.ts). */
  prontidao: { erro: boolean; aviso: string; itens: ItemProntidaoDesenho[]; versao: number };
  hostnames: { itens: { serie: string; texto: string }[]; versao: number };
  semAcesso: { linhas: string[]; versao: number };
  backups: { linhas: string[]; versao: number };
}
export type LojaIndicadores = ReturnType<typeof criarLojaIndicadores>;

export function criarLojaIndicadores() {
  let estado: EstadoIndicadores = {
    prontidao: { erro: false, aviso: "", itens: [], versao: 0 },
    hostnames: { itens: [], versao: 0 },
    semAcesso: { linhas: [], versao: 0 },
    backups: { linhas: [], versao: 0 },
  };
  const ouvintes = new Set<() => void>();
  return {
    assinar(ouvinte: () => void) { ouvintes.add(ouvinte); return () => { ouvintes.delete(ouvinte); }; },
    ler: () => estado,
    atualizar(parte: Partial<EstadoIndicadores>) { estado = { ...estado, ...parte }; ouvintes.forEach(ouvinte => ouvinte()); },
  };
}
