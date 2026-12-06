import { apiFetch, apiRota } from "../../api";
import type { ColetaPadroes, PadroesColeta } from "../../api-tipos.gerado";
import { ASSUNTO_PADRAO, CORPO_PADRAO, MODELO_EMAIL, TEXTO, nomeDoArquivo, type Dados, type Valores } from "./regras-puro";

const JSON_HEADERS = { "Content-Type": "application/json" };
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// Só um sinalizador (não é dado pessoal): o modelo de e-mail "Coleta de peças" é criado na primeira vez ao abrir o e-mail; se for excluído, não volta por aí (só o botão "Salvar modelo" o recria).
const CHAVE_MODELO_CRIADO = "simpress_coleta_modelo_email_criado";

export const lerPadroes = () => apiRota("GET /api/coleta-pecas/padroes", {});
export const salvarPadroes = (corpo: Valores, estado: EstadoPecas): Promise<PadroesColeta> => apiRota("PUT /api/coleta-pecas/padroes", { corpo: { ...corpo, estado } as ColetaPadroes });
export type EstadoPecas = "NOVAS" | "USADAS";

export interface Planilha { blob: Blob; nome: string }

export async function gerarPlanilha(valores: Valores, dados: Dados, estado: EstadoPecas, observacao: string): Promise<Planilha> {
  const resposta = await apiFetch("/api/gerar-planilha/coleta", {
    method: "POST", headers: JSON_HEADERS, responseType: "response", errorMessage: "Não foi possível gerar a planilha.",
    body: JSON.stringify({ ...valores, ...dados, estado, observacao }),
  });
  const blob = (await resposta.blob()).slice(0, undefined, XLSX);
  return { blob, nome: nomeDoArquivo(resposta.headers.get("Content-Disposition") || "") };
}

export function baixar({ blob, nome }: Planilha) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface Modelo { id: string; nome: string; para?: string; cc?: string; assunto?: string; corpo?: string }
export interface Conta { id: string; rotulo?: string; email?: string }
// conta_coleta: id da conta da Coleta (sempre "simpress"); a tela cai nesse id se o campo faltar.
export const CONTA_COLETA = "simpress";
export interface ConfigEmail { contas: Conta[]; modelos: Modelo[]; conta_coleta?: string | null }
export const lerConfigEmail = () => apiFetch<ConfigEmail>("/api/outlook/email/configuracao");

export const salvarModeloEmail = (para: string, cc: string, corpo?: string) =>
  apiRota("PUT /api/outlook/email/coleta", { corpo: corpo === undefined ? { para, cc } : { para, cc, corpo }, errorMessage: "Não foi possível salvar o modelo do e-mail." }) as Promise<Modelo>;

// Como o servidor: o nome do modelo vale sem diferenciar maiúsculas e minúsculas.
export const acharModelo = (modelos: Modelo[]) => modelos.find(m => m.nome.toLowerCase() === MODELO_EMAIL.toLowerCase());

const comNf = (texto: string, nf: string) => texto.replace(/\{nf\}/gi, () => nf);

// Para/Cc: os digitados na tela, campo a campo, se o usuário mexeu; senão os do modelo lido agora (validados no servidor por origem "coleta"). Só ABRE o e-mail (modo "abrir", confirmado false): nunca envia. Mesmo caminho multipart dos anexos da Home F1.
export async function abrirEmailComPlanilha({ blob, nome }: Planilha, nf: string, contaId: string, digitados: { para: string | null; cc: string | null; corpo: string | null }): Promise<void> {
  const config = await lerConfigEmail();
  // Conta: sempre a da Coleta (Simpress); a Home F1 continua com a sua escolha.
  const conta = config.contas.find(c => c.id === contaId);
  if (!conta?.email) throw new Error(TEXTO.contaSimpressSemEmail);
  let modelo = acharModelo(config.modelos);
  if (!modelo && !localStorage.getItem(CHAVE_MODELO_CRIADO)) {
    // Falhar ao criar o modelo não impede abrir o e-mail: segue com o assunto padrão. A lista acima já veio do servidor (sem duplicar entre navegadores).
    try {
      const criado = await apiFetch<Modelo>("/api/outlook/email/modelos", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ nome: MODELO_EMAIL }) });
      modelo = await apiFetch<Modelo>(`/api/outlook/email/modelos/${encodeURIComponent(criado.id)}`, {
        method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ conta: conta.id, assunto: ASSUNTO_PADRAO("{nf}"), corpo: CORPO_PADRAO }),
      });
      localStorage.setItem(CHAVE_MODELO_CRIADO, "1");
    } catch { modelo = undefined; }
  }
  const formulario = new FormData();
  const campos: Record<string, string> = {
    conta: conta.id, para: digitados.para ?? modelo?.para ?? "", cc: digitados.cc ?? modelo?.cc ?? "",
    assunto: comNf(modelo?.assunto || ASSUNTO_PADRAO("{nf}"), nf), corpo: comNf(digitados.corpo?.trim() ? digitados.corpo : (modelo?.corpo?.trim() ? modelo.corpo : CORPO_PADRAO), nf),
    nome: "", setor: "", modo: "abrir", confirmado: "false", origem: "coleta",
  };
  for (const [chave, valor] of Object.entries(campos)) formulario.append(chave, valor);
  formulario.append("anexos", new File([blob], nome, { type: XLSX }), nome);
  await apiFetch("/api/outlook/email", { method: "POST", body: formulario, errorMessage: "O Outlook não abriu o e-mail." });
}
