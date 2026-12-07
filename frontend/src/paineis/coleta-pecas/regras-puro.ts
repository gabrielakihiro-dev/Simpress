// Regras puras da Coleta de peças (F2): campos, textos aprovados (docs/planos/coleta-pecas-e-anexos-outlook.md, seção 9),
// data local e contagem do que falta. Sem import de valor, para teste em Node sem build.

export const CAMPOS_FIXOS = [
  "nome", "matricula", "depto", "centro_custo", "telefone", "cliente", "cnpj", "horario", "endereco", "numero", "uf", "cep",
  "bairro", "complemento", "cidade", "contato1", "contato1_depto", "contato1_tel", "contato2", "contato2_depto", "contato2_tel",
] as const;
export type CampoFixo = (typeof CAMPOS_FIXOS)[number];
export type Valores = Record<CampoFixo, string>;

export const ROTULOS: Record<CampoFixo, string> = {
  nome: "Nome", matricula: "Matrícula", depto: "Depto", centro_custo: "Centro de custo", telefone: "Telefone",
  cliente: "Cliente (SEBRAE)", cnpj: "CNPJ", horario: "Horário", endereco: "Endereço", numero: "Nº", uf: "UF", cep: "CEP",
  bairro: "Bairro", complemento: "Complemento", cidade: "Cidade", contato1: "Contato 1", contato1_depto: "Depto do contato 1",
  contato1_tel: "Tel do contato 1", contato2: "Contato 2", contato2_depto: "Depto do contato 2", contato2_tel: "Tel do contato 2",
};
export const SOLICITANTE: readonly CampoFixo[] = ["nome", "matricula", "depto", "centro_custo", "telefone"];
export const LOCAL: readonly CampoFixo[] = CAMPOS_FIXOS.slice(5);

export const vazios = (): Valores => Object.fromEntries(CAMPOS_FIXOS.map(c => [c, ""])) as Valores;
export const completar = (parcial: Partial<Record<CampoFixo, string>> | undefined): Valores => ({ ...vazios(), ...parcial });

export const MAX_OBS = 250;
export const MODELO_EMAIL = "Coleta de peças";
export const ASSUNTO_PADRAO = (nf: string) => `Solicitação de Coleta - NF ${nf}`;
export const CORPO_PADRAO = "Olá,\n\nSolicito a coleta de peças no Sebrae conforme o Anexo.\n\nAtt."; // igual a CORPO_COLETA em domains/outlook_mail.py

export const TEXTO = {
  padroesSalvos: "Dados padrão salvos neste computador.",
  naoSalvas: "Alterações não salvas",
  tudoSalvo: "Tudo salvo",
  naoSalvo: "não salvo",
  pronto: "Pronto para gerar",
  sucesso: "Planilha Exportada com Sucesso!",
  avisoPrevia: "O arquivo gerado sai só com a aba APOIO_013.",
  emailAberto: "E-mail aberto no Outlook com a planilha anexada. Escreva e envie por lá.",
  celular: "Planilha baixada no celular.",
  celularEmail: "Planilha baixada no celular. E-mail aberto no Outlook do computador, com a planilha anexada.",
  abrirPc: "Ao gerar, abrir o e-mail no Outlook com a planilha anexada",
  contaSimpressSemEmail: "Configure o e-mail da conta Simpress na Configuração local.",
  reabrir: "Abrir o e-mail de novo",
  dicaEnderecos: "Separe os endereços com ;",
  semModelo: "Não foi possível ler o modelo do e-mail; o botão Salvar modelo fica desligado.",
  salvarModelo: "Salvar modelo",
  modeloSalvo: "Modelo do e-mail salvo.",
  abrirCelular: "Ao gerar, abrir o e-mail no Outlook do computador com a planilha anexada",
  rotuloCorpo: "Mensagem",
  dadosPadrao: "Dados padrão",
  editar: "Editar",
  dadosColeta: "Dados da coleta",
  emailOutlook: "E-mail no Outlook",
  solicitante: "Solicitante",
  localColeta: "Local da coleta",
  contatos: "Contatos",
  voceDia: "Você preenche a cada coleta",
  dicaPadrao: "Vem dos dados padrão; tudo editável",
  verPrevia: "Ver pré-visualização da planilha",
  previa: "Pré-visualização",
};
export const contatos = (n: number) => (n === 1 ? "1 contato" : `${n} contatos`);
export const faltam = (n: number) => (n === 1 ? "Falta 1 campo" : `Faltam ${n} campos`);
export const falta = (nomes: string[]) => `Falta preencher: ${nomes.join(", ")}.`;
export const baixada = (nome: string) => `Planilha baixada: ${nome}`;

export interface Dados { data: string; nf: string; quantidade: string; peso: string }
export const OBRIGATORIOS: { campo: keyof Dados; rotulo: string }[] = [
  { campo: "data", rotulo: "Data" }, { campo: "nf", rotulo: "Nota fiscal" },
  { campo: "quantidade", rotulo: "Quantidade" }, { campo: "peso", rotulo: "Peso" },
];
export const camposFaltando = (dados: Dados) => OBRIGATORIOS.filter(o => !dados[o.campo].trim()).map(o => o.rotulo);

// Relógio do computador (nunca UTC): 23h50 do dia 04/12 continua 04/12/2026.
export function dataLocal(agora: Date = new Date()): string {
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${dois(agora.getDate())}/${dois(agora.getMonth() + 1)}/${agora.getFullYear()}`;
}

// Nome do Content-Disposition: prefere filename*=UTF-8'' e cai no filename="...".
export function nomeDoArquivo(disposicao: string, reserva = "Solicitacao_Coleta.xlsx"): string {
  const estendido = /filename\*=UTF-8''([^;]+)/i.exec(disposicao)?.[1];
  if (estendido) {
    try { return decodeURIComponent(estendido.trim()); } catch { /* cai no simples */ }
  }
  return /filename="([^"]+)"/i.exec(disposicao)?.[1] || reserva;
}
