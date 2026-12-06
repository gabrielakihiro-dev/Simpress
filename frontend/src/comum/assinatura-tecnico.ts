// Assinatura do técnico nos termos: imagem SVG (padrão) ou o nome digitado em fonte cursiva.
// Contrato: GET/PUT /api/config/local/assinatura. As @font-face vêm de /static/vendor/fonts.css. O nome é dado pessoal:
// fica só na tela e na folha, nunca em log nem storage.
import { apiFetch } from "../api.ts";

export const URL_CONFIG_ASSINATURA = "/api/config/local/assinatura";
export const NOME_MAX = 60;
export const FONTE_PADRAO = "herr-von-muellerhoff";

export interface FonteAssinatura {
  id: string;
  familia: string;
  /** Tamanho da prévia na Configuração local, em px. */
  previa: number;
  /** Tamanho base na folha do termo, em px; a folha reduz se o nome não couber na coluna. */
  folha: number;
}

export const FONTES_ASSINATURA: readonly FonteAssinatura[] = [
  { id: "herr-von-muellerhoff", familia: "Herr Von Muellerhoff", previa: 44, folha: 30 },
  { id: "mrs-saint-delafield", familia: "Mrs Saint Delafield", previa: 44, folha: 30 },
  { id: "great-vibes", familia: "Great Vibes", previa: 32, folha: 21 },
  { id: "alex-brush", familia: "Alex Brush", previa: 32, folha: 21 },
  { id: "homemade-apple", familia: "Homemade Apple", previa: 19, folha: 12 },
];

export interface ConfigAssinatura {
  origem: "imagem" | "fonte";
  nome: string;
  fonte: string;
}

export const ASSINATURA_VAZIA: ConfigAssinatura = { origem: "imagem", nome: "", fonte: FONTE_PADRAO };

export const fonteDaAssinatura = (id: string): FonteAssinatura =>
  FONTES_ASSINATURA.find(item => item.id === id) || FONTES_ASSINATURA[0];

export const lerConfigAssinatura = (signal?: AbortSignal) =>
  apiFetch<ConfigAssinatura>(URL_CONFIG_ASSINATURA, { signal, errorMessage: "Não foi possível ler a assinatura do técnico." });

export const gravarConfigAssinatura = (corpo: ConfigAssinatura) =>
  apiFetch<ConfigAssinatura>(URL_CONFIG_ASSINATURA, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
    errorMessage: "Não foi possível salvar a assinatura do técnico.",
  });

/** Texto de exemplo da prévia quando nada foi digitado (nunca um nome real). */
export const NOME_EXEMPLO = "Seu nome";

export interface MedidaAssinatura {
  /** Largura do nome (a maior entre o avanço e a tinta, que nos floreios passa dele) dividida pelo tamanho da fonte. */
  razao: number;
  /** Distância da base das letras à borda de baixo da caixa de linha 1, em em. */
  desvio: number;
}

/**
 * Mede o nome no canvas, sem depender de layout: a folha só tem layout na impressão (display:none na tela), então a
 * medição pelo DOM daria zero. O CSS (.assin-fonte) usa a razão para caber na coluna (cqw) e o desvio para apoiar a
 * base das letras na linha. Chamar com a fonte já carregada; sem ela, mede a substituta (cursive).
 */
export function medirAssinatura(nome: string, familia: string): MedidaAssinatura {
  const contexto = document.createElement("canvas").getContext("2d");
  if (!contexto) return { razao: 1, desvio: 0 };
  contexto.font = `100px "${familia}", cursive`;
  const medida = contexto.measureText(nome);
  const subida = medida.fontBoundingBoxAscent;
  const descida = medida.fontBoundingBoxDescent;
  // Com line-height 1, a caixa tem 1em: o que sobra do conteúdo (subida + descida) divide-se meio a meio.
  const largura = Math.max(medida.width, medida.actualBoundingBoxLeft + medida.actualBoundingBoxRight);
  return { razao: largura / 100 || 1, desvio: ((100 - (subida + descida)) / 2 + descida) / 100 };
}

/** Carrega a fonte antes de medir; se passar do tempo, segue com a substituta (cursive) e a medição fica nela. */
export async function carregarFonteAssinatura(config: ConfigAssinatura, tempoMs = 1500): Promise<void> {
  const fonte = fonteDaAssinatura(config.fonte);
  let relogio: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      document.fonts.load(`${fonte.folha}px "${fonte.familia}"`, config.nome),
      new Promise<void>(resolver => { relogio = setTimeout(resolver, tempoMs); }),
    ]);
  } catch { /* fonte indisponível: fica a substituta */ } finally {
    clearTimeout(relogio);
  }
}
