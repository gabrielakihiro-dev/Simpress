// Autocomplete da busca (#autocomplete-box): estado.ts calcula e grava aqui; autocomplete.tsx lê por useSyncExternalStore
// e desenha por portal em #autocomplete-list, #autocomplete-empty-state e #autocomplete-count.
// Só sintaxe apagável: os testes carregam este arquivo e estado.ts direto no Node.

/** Uma opção do listbox (equipamento, chamado ou OS), com os textos já prontos. */
export interface LinhaAutocomplete {
  /** Vai para o id `autocomplete-option-<indice>`; é a posição na navegação por setas. */
  indice: number;
  /** Texto de .ck-ac__serie; o trecho que casa com a consulta ganha .ck-ac__prefixo. */
  numero: string;
  local: string;
  modelo: string;
  /** title de .ck-ac__modelo; null = sem o atributo (linha de chamado). */
  tituloModelo: string | null;
  semUsuario: boolean;
  /** Pílula "encontrado em: …"; vazio = sem pílula. */
  campo: string;
  /** aria-label da linha; vazio = sem o atributo (linha de equipamento). */
  rotulo: string;
}
export interface GrupoAutocomplete { id: string; titulo: string; linhas: LinhaAutocomplete[] }
export interface EstadoAutocomplete {
  /** Texto depois de "Equipamentos · " em #autocomplete-count; o inicial repete o static/index.html. */
  contagem: string;
  /** Linhas do listbox; `agrupar` = há chamados ou OS, e cada grupo com linhas ganha cabeçalho. */
  lista: { consulta: string; agrupar: boolean; grupos: GrupoAutocomplete[] };
  /** Estado vazio; null = nunca desenhado (alvo vazio). Só muda quando a busca não traz equipamento. */
  vazio: { consulta: string; sugestao: string; comExtras: boolean; versao: number } | null;
  /** Conta as chamadas de renderAutocomplete: cada uma recria os nós, como o innerHTML fazia (destaque e role=status). */
  versao: number;
  aoSelecionar(indice: number): void;
  aoDestacar(indice: number): void;
}
export type LojaAutocomplete = ReturnType<typeof criarLojaAutocomplete>;

export function criarLojaAutocomplete() {
  let estado: EstadoAutocomplete = {
    contagem: "0", lista: { consulta: "", agrupar: false, grupos: [] }, vazio: null, versao: 0,
    aoSelecionar() {}, aoDestacar() {},
  };
  const ouvintes = new Set<() => void>();
  return {
    assinar(ouvinte: () => void) { ouvintes.add(ouvinte); return () => { ouvintes.delete(ouvinte); }; },
    ler: () => estado,
    atualizar(parte: Partial<EstadoAutocomplete>) { estado = { ...estado, ...parte }; ouvintes.forEach(ouvinte => ouvinte()); },
  };
}

/** Mesmo corte do highlightMatch (comum/dom-utils.ts): regex com cada caractere escapado, flags "gi". [texto, casou]. */
export function trechosDestaque(texto: string, consulta: string): [string, boolean][] {
  if (!texto) return [];
  const q = consulta.trim();
  if (!q) return [[texto, false]];
  const regex = new RegExp(q.split("").map(caractere => "^$.*+?()[]{}|\\".includes(caractere) ? "\\" + caractere : caractere).join(""), "gi");
  const trechos: [string, boolean][] = [];
  let cursor = 0;
  let achado: RegExpExecArray | null;
  while ((achado = regex.exec(texto)) !== null) {
    trechos.push([texto.slice(cursor, achado.index), false], [achado[0], true]);
    cursor = achado.index + achado[0].length;
  }
  trechos.push([texto.slice(cursor), false]);
  return trechos.filter(([parte]) => parte !== "");
}

// Textos aprovados; "numero" e "os" (achou pelo próprio número) ficam sem rótulo.
const ROTULO_CAMPO: Record<string, string> = {
  titulo: "título", descricao: "descrição", solicitante: "solicitante", os_vinculada: "OS vinculada",
  serie: "série", equipamento: "equipamento", chamado_vinculado: "chamado vinculado",
};
// Object.hasOwn: um valor como "__proto__" não pode virar filho do React (o erro de render esvaziaria o autocomplete).
const rotulo = (mapa: Record<string, string>, chave: unknown): string => Object.hasOwn(mapa, String(chave)) ? mapa[String(chave)] : "";
const rotuloCampo = (campo: unknown): string => rotulo(ROTULO_CAMPO, campo) ? `encontrado em: ${rotulo(ROTULO_CAMPO, campo)}` : "";
const ROTULO_ABA: Record<string, string> = { novos: "Novos", antigos: "Antigos", finalizados: "Finalizados" };

interface ItemEquipamento { serial?: unknown; retirada_cidade?: unknown; modelo?: unknown; usuarios_logados?: unknown; usuarios_logados_origem?: unknown; usuarios_logados_candidatos?: unknown }
interface ItemChamado { numero?: unknown; aba?: unknown; campo?: unknown }
interface ItemOs { os?: unknown; fonte?: unknown; serie?: unknown; status?: unknown; utic?: unknown; campo?: unknown }

/** `textoAmbiguo` vem do contexto (loggedUserMarkers), como no criarLinhaAutocomplete antigo. */
export function linhaEquipamento(item: ItemEquipamento, indice: number, textoAmbiguo: (candidatos: unknown) => string): LinhaAutocomplete {
  const usuario = String(item.usuarios_logados || "").trim();
  const usuarioTexto = usuario
    ? `${usuario}${item.usuarios_logados_origem === "manual" ? " (M)" : ""}`
    : textoAmbiguo(item.usuarios_logados_candidatos);
  const detalhe = [item.modelo, usuarioTexto].filter(Boolean).join(" · ");
  return {
    indice, numero: String(item.serial || "").trim(), local: String(item.retirada_cidade || "PR"),
    modelo: detalhe, tituloModelo: detalhe, semUsuario: !usuarioTexto, campo: "", rotulo: "",
  };
}

export function linhaChamado(item: ItemChamado, indice: number): LinhaAutocomplete {
  const aba = rotulo(ROTULO_ABA, item.aba) || String(item.aba || "");
  const campo = rotuloCampo(item.campo);
  return {
    indice, numero: String(item.numero || ""), local: aba, modelo: "Chamado Sebrae", tituloModelo: null, semUsuario: false,
    campo, rotulo: [item.numero, aba, "Chamado Sebrae", campo].filter(Boolean).join(", "),
  };
}

export function linhaOs(item: ItemOs, indice: number): LinhaAutocomplete {
  const detalhe = [item.serie, item.status, item.utic].filter(Boolean).join(" · ");
  const local = item.fonte === "oracle" ? "Oracle" : "Simpress";
  const campo = rotuloCampo(item.campo);
  return {
    indice, numero: String(item.os || ""), local, modelo: detalhe, tituloModelo: detalhe, semUsuario: false,
    campo, rotulo: [item.os, local, detalhe, campo].filter(Boolean).join(", "),
  };
}
