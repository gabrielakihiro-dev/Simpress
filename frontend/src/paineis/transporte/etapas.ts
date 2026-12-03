import { listPendingFields } from "../../ui/ux-enhancements.ts";
import {
  CAMPOS_LIDOS, primeiraEtapaIncompleta,
  type BaseEtapas, type EstadoEtapa, type LeituraEtapas, type SaidaEtapas,
} from "./etapas-exibicao.ts";

// Novo layout do Transporte (F2): só apresentação. Quatro etapas recolhíveis, linha de progresso, checklist da
// pré-visualização e iniciais dos responsáveis. Nada aqui gera planilha, envia ou valida: a geração e as regras
// continuam no estado.ts, que só chama `abrirDoCampo` antes de focar um campo que pode estar numa etapa recolhida.
// O que aparece na tela (selos, segmentos, chips, checklist, passos, avatares, barra, abertura dos corpos) é desenhado
// pelo React a partir da loja de etapas-exibicao.ts: este arquivo guarda a máquina de estado (etapa atual, abertas, gerado),
// lê os campos pelo id (document.getElementById, com chamadas opcionais, porque o harness de testes não tem DOM completo)
// e mantém os ouvintes imperativos no document (gatilhos, `[data-nlt-ir]`, filial, contato e o chip de pendências).

export type { EstadoEtapa };

export interface FonteEtapas {
  serial(): string;
  modelo(): string;
  apelido(): string;
  cidadeRetirada(): string;
  cidadeEntrega(): string;
  contrato(): string;
}

type Campo = HTMLElement & { value?: string };

// Em que etapa mora cada campo (para abrir a etapa certa antes de focar).
const ETAPA_DO_CAMPO: Record<string, number> = {
  "retirada-representante": 2, "retirada-tipo-acesso": 2, "retirada-voltagem": 2, "retirada-obs": 2,
  "retirada-contato": 2, "retirada-email": 2, "retirada-telefone": 2,
  "select-unidade-destino": 3, "entrega-representante": 3, "entrega-obs": 3,
  "entrega-contato": 3, "entrega-email": 3, "entrega-telefone": 3,
  "retirada-horario": 4, "retirada-almoco": 4, "retirada-pausa-duracao": 4,
  "entrega-horario": 4, "entrega-almoco": 4, "entrega-pausa-duracao": 4,
};

// Os ouvintes de clique ficam no document e valem para a única instância do formulário; duas instalações abririam e fechariam a mesma etapa.
let instalado = false;

const campo = (id: string) => document.getElementById(id) as Campo | null;
const valor = (id: string) => String(campo(id)?.value ?? "").trim();

export function criarEtapasTransporte(fonte: FonteEtapas, saida: SaidaEtapas) {
  let atual = 1;
  let abertas = new Set<number>([1]);
  let gerado = false;
  let ultimaSerie = "";
  let contagem = { preenchidos: 0, total: 0 };

  function lerBase(): BaseEtapas {
    return { serie: fonte.serial(), campos: Object.fromEntries(CAMPOS_LIDOS.map(id => [id, valor(id)])) };
  }

  function lerLeitura(): LeituraEtapas {
    return {
      ...lerBase(),
      modelo: fonte.modelo(),
      apelido: fonte.apelido(),
      cidadeRetirada: fonte.cidadeRetirada(),
      cidadeEntrega: fonte.cidadeEntrega(),
      contrato: fonte.contrato(),
    };
  }

  function desenhar() {
    saida.desenhar(lerLeitura(), { atual, abertas, gerado, contagem });
  }

  function reposicionar() {
    atual = primeiraEtapaIncompleta(lerBase());
    abertas = new Set([atual]);
    desenhar();
  }

  // Chamado pela pré-visualização a cada digitação; não mexe na etapa aberta.
  function sincronizar(novaContagem?: { preenchidos: number; total: number }) {
    if (novaContagem) contagem = novaContagem;
    desenhar();
  }

  // Equipamento novo (ou removido): a etapa atual volta à primeira incompleta.
  function aoMudarEquipamento(serial: string) {
    if (serial === ultimaSerie) return sincronizar();
    ultimaSerie = serial;
    gerado = false;
    reposicionar();
  }

  function reiniciar() {
    ultimaSerie = fonte.serial();
    gerado = false;
    reposicionar();
  }

  function marcarGerado() {
    gerado = true;
    desenhar();
  }

  function alternar(etapa: number) {
    if (abertas.has(etapa)) abertas.delete(etapa);
    else abertas.add(etapa);
    desenhar();
  }

  function irPara(etapa: number, origem?: number) {
    atual = etapa;
    if (origem) abertas.delete(origem);
    abertas.add(etapa);
    desenhar();
    campo(`nlt-gatilho-${etapa}`)?.focus?.();
  }

  // Abre a etapa do campo antes de focá-lo: campo em etapa recolhida (hidden) não recebe foco.
  function abrirDoCampo(id: string) {
    const etapa = ETAPA_DO_CAMPO[id];
    if (!etapa || abertas.has(etapa)) return;
    abertas.add(etapa);
    desenhar();
  }

  function instalar() {
    if (instalado || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    instalado = true;
    document.addEventListener("click", evento => {
      const alvo = evento.target as Element | null;
      const gatilho = alvo?.closest?.<HTMLElement>(".nlt-gatilho");
      if (gatilho) return alternar(Number(gatilho.id.replace("nlt-gatilho-", "")));
      const ir = alvo?.closest?.<HTMLElement>("[data-nlt-ir]");
      if (ir) {
        const origem = Number(ir.closest?.<HTMLElement>(".nlt-etapa")?.dataset.etapa) || undefined;
        irPara(Number(ir.dataset.nltIr), origem);
      }
    });
    // "Duplicar destino" (Transferências geradas) troca a filial por fora e foca o contato logo depois: a etapa Entrega
    // precisa estar aberta nesse momento, senão o foco cai num campo escondido.
    document.addEventListener("change", evento => {
      if ((evento.target as HTMLElement | null)?.id === "select-unidade-destino") abrirDoCampo("select-unidade-destino");
    });
    // Mesmo fluxo com o destino fora do catálogo: a filial não muda, só o contato é preenchido por fora (evento `input`) e focado.
    // Ninguém digita em campo de etapa recolhida, então esse `input` só pode vir de código.
    document.addEventListener("input", evento => {
      if ((evento.target as HTMLElement | null)?.id === "entrega-contato") abrirDoCampo("entrega-contato");
    });
    // O link "N pendentes" (ux-enhancements) foca o primeiro campo pendente: a etapa dele precisa estar aberta antes.
    document.addEventListener("click", evento => {
      if (!(evento.target as Element | null)?.closest?.("#ux-pending-chip")) return;
      const primeira = listPendingFields(id => document.getElementById(id))[0];
      if (primeira?.field?.id) abrirDoCampo(primeira.field.id);
    }, true);
  }

  function iniciar() {
    instalar();
    ultimaSerie = fonte.serial();
    reposicionar();
  }

  return { iniciar, sincronizar, aoMudarEquipamento, reiniciar, marcarGerado, abrirDoCampo };
}
