// Textos e estados de exibição do cartão do equipamento (sem React nem DOM: roda em Node).
// O desenho fica em painel-exibicao.tsx; estado.ts e layout-nl.ts só escrevem aqui. As regras de composição dos textos
// (" (M)", " · ", ". ", " (manual)", plural das alterações, classe ambígua, oculto) moram nesta loja, não no estado.ts.
export interface ExibicaoUsuario {
  texto: string;
  /** Vazio remove o atributo `title`. */
  titulo: string;
  /** Classe `equipment-user-ambiguous`: só quando há ambiguidade e nenhum usuário. */
  ambiguo: boolean;
  /** Classe `hidden`: nem usuário nem ambiguidade. */
  oculto: boolean;
}

export interface ExibicaoNomePessoa {
  texto: string;
  /** Classe `hidden`: sem nome. */
  oculto: boolean;
}

export interface BotaoEditarNome {
  texto: string;
  expandido: boolean;
}

export interface EstadoExibicao {
  cidade: string;
  usuario: ExibicaoUsuario;
  nomePessoa: ExibicaoNomePessoa;
  botaoEditarNome: BotaoEditarNome;
  contadorEdicao: Readonly<{ texto: string; versao: number }>;
}

export interface EntradaUsuarioLogado {
  usuario: string;
  manual: boolean;
  /** Candidatos do Endpoint já escritos ("a / b"); vazio quando a série não é ambígua. */
  textoAmbiguo: string;
  /** Título do usuário manual (data do registro); só é lido quando `manual`. */
  tituloManual: string;
  tituloAmbiguo: string;
}

export const TEXTO_BOTAO_EDITAR_NOME = "Editar nome";
export const TEXTO_BOTAO_CANCELAR_NOME = "Cancelar edição";
export const TEXTO_CONTADOR_INICIAL = "Editando dados cadastrais · nenhuma alteração";

export function textoContadorCadastral(total: number): string {
  const texto = total === 0 ? "nenhuma alteração" : `${total} ${total === 1 ? "alteração" : "alterações"}`;
  return `Editando dados cadastrais · ${texto}`;
}

/** O que estado.ts e layout-nl.ts enxergam: só escrita. */
export interface SaidaExibicao {
  definirCidade(texto: string): void;
  definirUsuarioLogado(entrada: EntradaUsuarioLogado): void;
  definirNomePessoa(nome: string, manual: boolean): void;
  definirBotaoEditarNome(aberto: boolean): void;
  definirContadorEdicao(total: number): void;
}

export interface LojaExibicao extends SaidaExibicao {
  obter(): EstadoExibicao;
  assinar(ouvinte: () => void): () => void;
}

/**
 * `inicial`: os textos que o partial já traz (usuário "—", nome "—", botão "Editar nome" e o contador);
 * `montar` os lê do DOM e esvazia os nós antes do primeiro render, e o React passa a ser o dono do texto.
 */
export function criarLojaExibicao(
  inicial: Readonly<{ usuario?: string; nome?: string; botaoEditarNome?: string; contador?: string }> = {},
): LojaExibicao {
  let estado: EstadoExibicao = {
    cidade: "",
    usuario: { texto: inicial.usuario ?? "", titulo: "", ambiguo: false, oculto: true },
    nomePessoa: { texto: inicial.nome ?? "", oculto: true },
    botaoEditarNome: { texto: inicial.botaoEditarNome ?? TEXTO_BOTAO_EDITAR_NOME, expandido: false },
    contadorEdicao: { texto: inicial.contador ?? TEXTO_CONTADOR_INICIAL, versao: 0 },
  };
  const ouvintes = new Set<() => void>();
  const trocar = (parcial: Partial<EstadoExibicao>) => {
    estado = { ...estado, ...parcial };
    ouvintes.forEach((ouvinte) => ouvinte());
  };
  return {
    obter: () => estado,
    assinar(ouvinte) {
      ouvintes.add(ouvinte);
      return () => { ouvintes.delete(ouvinte); };
    },
    definirCidade(texto) {
      trocar({ cidade: texto });
    },
    definirUsuarioLogado({ usuario, manual, textoAmbiguo, tituloManual, tituloAmbiguo }) {
      const titulo = [manual ? tituloManual : "", textoAmbiguo ? tituloAmbiguo : ""].filter(Boolean).join(". ");
      trocar({
        usuario: {
          texto: [usuario ? `${usuario}${manual ? " (M)" : ""}` : "", textoAmbiguo].filter(Boolean).join(" · "),
          titulo,
          ambiguo: Boolean(textoAmbiguo) && !usuario,
          oculto: !usuario && !textoAmbiguo,
        },
      });
    },
    definirNomePessoa(nome, manual) {
      trocar({ nomePessoa: { texto: nome ? `${nome}${manual ? " (manual)" : ""}` : "", oculto: !nome } });
    },
    definirBotaoEditarNome(aberto) {
      trocar({ botaoEditarNome: { texto: aberto ? TEXTO_BOTAO_CANCELAR_NOME : TEXTO_BOTAO_EDITAR_NOME, expandido: aberto } });
    },
    definirContadorEdicao(total) {
      // `versao` sobe a cada escrita: o contador fica numa região viva e cada digitação recria o nó de texto.
      trocar({ contadorEdicao: { texto: textoContadorCadastral(total), versao: estado.contadorEdicao.versao + 1 } });
    },
  };
}
