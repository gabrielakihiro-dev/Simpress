import { apiFetch } from "../../api.ts";
import * as modelo from "./chamados-os.ts";
import type { Janela } from "./tipos";
import { formatNumber, orderKey, pluralize, serialKey } from "./utilitarios.ts";

export type SituacaoOs = "abertas" | "pendentes" | "finalizadas";
type AbasOs = Record<SituacaoOs, number>;
type FonteOs = "oracle" | "simpress";
type AcaoMarcaOs = "conferir" | "desfazer" | "refazer";
type MarcaFinalizacao = NonNullable<Parameters<typeof modelo.descreverMarca>[0]>;

interface SolicitacaoOracleRelatorio {
  ordem_servico?: unknown;
  envio_tecnico?: unknown;
  dias_aberta?: unknown;
  aberta_no_oracle?: unknown;
  data_criacao?: unknown;
  solicitacao?: unknown;
  descricao?: unknown;
}

interface ChamadoRelatorioOs {
  serie?: unknown;
  relacao?: unknown;
  simpress?: {
    etapa_atual?: { chave?: unknown; data?: unknown } | null;
    ordens_servico?: unknown[] | null;
    modelos?: unknown[] | null;
  } | null;
  oracle?: SolicitacaoOracleRelatorio[] | null;
}

interface RelatorioOs {
  chamados?: ChamadoRelatorioOs[] | null;
  [chave: string]: unknown;
}

interface SolicitacaoOracleAgrupada {
  solicitacao: string;
  descricao: string;
}

interface LinhaOsBruta {
  fonte: FonteOs;
  serie: string;
  os: string;
  descricao: string;
  descricaoBusca?: string;
  entregue?: string;
  solicitacoes?: SolicitacaoOracleAgrupada[];
  envioTecnico?: boolean;
  diasAberta?: number | null;
  abertaOracle?: boolean;
}

interface LinhaOsOracle {
  fonte: "oracle";
  serie: string;
  os: string;
  solicitacoes: SolicitacaoOracleAgrupada[];
  envioTecnico: boolean;
  diasAberta: number | null;
  abertaOracle: boolean;
  entregue?: string;
  descricao?: string;
  descricaoBusca?: string;
}

interface OrdemAgrupada {
  serie: string;
  os: string;
  fontes: FonteOs[];
  descricao: string;
  descricaoBusca: string;
  envioTecnico: boolean;
  diasAberta: number | null;
  abertaOracle: boolean;
  entregue: string;
}

interface RegistroOsAgrupado {
  serie: string;
  ordens: OrdemAgrupada[];
  fontes?: FonteOs[];
}

interface UsuarioLogadoOs {
  usuario?: unknown;
  candidatos?: unknown[] | null;
  hostname?: unknown;
  hostname_candidatos?: unknown[] | null;
  hostname_ambiguo?: unknown;
}

interface VinculoOs {
  fonte: FonteOs;
  serie: string;
  os: string;
  ano?: number | string;
  numero?: string;
  chamado?: string;
  origem?: string;
}

interface NotasOs {
  seq: number;
  itens: Map<string, string>;
}

interface RegistroObservacaoOs {
  texto: string;
  enviado: string;
  seq: number;
  emVoo: number;
  timer: number;
  fila: Promise<boolean> | null;
  serie?: string;
  os?: string;
  textarea?: HTMLTextAreaElement;
  feedback?: HTMLElement;
}

interface ItemLateralOs {
  li: HTMLLIElement;
  botao: HTMLButtonElement;
}

interface SoOsOpcoes {
  serie?: string;
  os: string | number;
  chamado?: string;
  lembrete?: boolean;
}

export interface OpcoesTabelaOs {
  titulo?: string;
  semBusca?: boolean;
  lateral?: boolean;
  somenteLeitura?: boolean;
  soOs?: SoOsOpcoes | null;
  statusEm?: HTMLElement | null;
  incluirSemOs?: boolean;
  aoExpandirSerie?: (serie: string, celula: HTMLTableCellElement) => void;
  grupoSerie?: (chamado: ChamadoRelatorioOs) => string | null | undefined;
  aoCarregar?: (relatorio: RelatorioOs) => void;
  aoContarSituacao?: (contagem: { os: number; chamados: ChamadoRelatorioOs[] }) => void;
  aoContarAbas?: (porAba: AbasOs) => void;
  aoMudarSituacao?: (situacao: SituacaoOs) => void;
  aoFocarAba?: () => void;
}

export interface FiltroTabelaOs {
  busca?: string;
  relacao?: string;
  triagem?: string;
  atencao?: boolean;
  situacao?: string;
}

interface EstadoTabelaOs {
  busca: string;
  relacao: string;
  triagem: string;
  atencao: boolean;
  limite: number;
  grupoSerie?: (chamado: ChamadoRelatorioOs) => string | null | undefined;
  renderizada: boolean;
  falhaUsuarios: boolean;
  falhaMarcas: boolean;
  avisoFalhas: string;
  carregada: boolean;
  aoExpandirSerie?: (serie: string, celula: HTMLTableCellElement) => void;
  aoCarregar?: (relatorio: RelatorioOs) => void;
  abertas: Set<string>;
  soOs: SoOsOpcoes | null;
  somenteLeitura: boolean;
  situacao: "" | SituacaoOs;
  status: HTMLElement;
  lateral: Map<HTMLElement, ItemLateralOs> | null;
  selecionada: string;
  aoContarSituacao?: (contagem: { os: number; chamados: ChamadoRelatorioOs[] }) => void;
  aoContarAbas?: (porAba: AbasOs) => void;
  aoMudarSituacao?: (situacao: SituacaoOs) => void;
  aoFocarAba?: () => void;
  abas: AbasOs | null;
}

// Criado uma vez: localeCompare com opções remonta as regras de idioma a cada comparação da ordenação.
export const collatorOs = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

// Tabela de OS do Cockpit (F6), montada em Chamados via montarTabelaOs. Porta fiel do bloco "tabela de OS" de
// data-panels.js (legado, removido): o estado (seções montadas, pedidos em andamento) vive só dentro da fábrica.
export function criarTabelaOs(win: Janela, doc: Document, el: (tag: string, className?: string, text?: string) => HTMLElement) {
  // ----- tabela de OS (montada em Chamados via montarTabelaOs) -----
  let ticketSummaryRequestSerial = 0;
  const textoOs = (value: unknown) => String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  // Estado por seção montada via montarTabelaOs; o filtro externo só esconde linhas já renderizadas.
  const osExternas = new Map<HTMLElement, EstadoTabelaOs>();
  const osSerie = new WeakMap<HTMLElement, number>();
  let osExternaSeq = 0;
  const idLivre = (node: HTMLElement, id: string) => { if (!doc.getElementById(id)) node.id = id; };

  // Triagem (grupo da série, de opcoes.grupoSerie): "ativos" aceita qualquer grupo; atencao = atrasados ou sem data.
  function correspondeTriagemOs(st: EstadoTabelaOs, grupo: string) {
    if (st.atencao && grupo !== "atrasados" && grupo !== "sem_data") return false;
    if (!st.triagem) return true;
    return st.triagem === "ativos" ? Boolean(grupo) : grupo === st.triagem;
  }

  // Sem termo de busca a lista mostra 25 OS por vez ("Carregar mais", como a aba Chamados/F5); com termo, mostra todas as que casam.
  const OS_POR_PAGINA = 25;
  // data-busca: série, OS, usuário, hostname, modelo, UTIC salvo e "técnico" (OS com envio técnico), já sem acento; rótulos de botões ficam de fora.
  // data-busca-descricao: descrição da Oracle, sem acento; casa só por início de palavra ("ana" não acha "Mariana").
  // Equipamentos casam palavra inteira (com plural) na descrição e no data-busca; mac e macbook são sinônimos ("imac" e "macaco" ficam de fora).
  const EQUIPAMENTOS_OS = new Map([["mac", "mac(book)?s?"], ["macbook", "mac(book)?s?"], ["teclado", "teclados?"], ["mouse", "mouses?"], ["zbook", "zbooks?"], ["monitor", "monitor(es)?"]]);
  const escaparRegex = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regexesBusca = new Map<string, Array<(busca: string, descricao: string) => boolean>>();
  // Cada palavra do termo vira um teste; nome completo exige todas as palavras (AND).
  function testesBuscaOs(termo: string): Array<(busca: string, descricao: string) => boolean> {
    if (!regexesBusca.has(termo)) {
      if (regexesBusca.size > 50) regexesBusca.clear();
      regexesBusca.set(termo, termo.split(/\s+/).filter(Boolean).map(palavra => {
        const equipamento = EQUIPAMENTOS_OS.get(palavra);
        const regex = new RegExp("(^|[^a-z0-9])(" + (equipamento || escaparRegex(palavra)) + ")" + (equipamento ? "(?![a-z0-9])" : ""));
        return equipamento
          ? (busca: string, descricao: string) => regex.test(busca) || regex.test(descricao)
          : (busca: string, descricao: string) => busca.includes(palavra) || regex.test(descricao);
      }));
    }
    return regexesBusca.get(termo)!;
  }
  function casaTermoOs(termo: string, item: HTMLElement) {
    const busca = item.dataset.busca || "";
    if (!termo) return true;
    // Termo inteiro dentro do data-busca: comportamento anterior (série, OS, hostname, modelo...); termo com equipamento não usa o atalho ("mac" não casa "PRMAC01").
    if (busca.includes(termo) && !termo.split(/\s+/).some(palavra => EQUIPAMENTOS_OS.has(palavra))) return true;
    const descricao = item.dataset.buscaDescricao || "";
    return testesBuscaOs(termo).every(teste => teste(busca, descricao));
  }
  // Busca, Relação, Atenção e Triagem valem nas duas sub-abas (Abertas e Finalizadas); a sub-aba é só mais uma dimensão do filtro.
  const casaFiltrosOs = (st: EstadoTabelaOs, termo: string, item: HTMLElement) => casaTermoOs(termo, item)
    && (!st.relacao || st.relacao === "todos" || item.dataset.relacao === st.relacao)
    && correspondeTriagemOs(st, item.dataset.triagem || "");
  // st.situacao vazio = sem sub-aba (janela Chamado × OS): todas as linhas.
  const naSituacaoOs = (st: EstadoTabelaOs, item: HTMLElement) => !st.situacao || item.dataset.situacao === st.situacao;
  const casaOs = (st: EstadoTabelaOs, termo: string, item: HTMLElement) => casaFiltrosOs(st, termo, item) && naSituacaoOs(st, item);
  const statusOs = (section: HTMLElement): HTMLElement => osExternas.get(section)?.status || section.querySelector<HTMLElement>(".ticket-summary-status")!;
  // OS finalizada = marca ativa para a série+OS (a mesma regra do selo "Chamado finalizado"); marcas null (leitura falhou) = tudo em Abertas.
  const marcaAtivaOs = (marcas: Map<string, MarcaFinalizacao[]> | null | undefined, serie: unknown, os: unknown) => Boolean(marcas?.get(osObsKey(serie, os))?.some(marca => marca?.ativa));
  // OS com selo Entregue (Simpress, etapa "Pedido entregue" com data; em série divergente, também a OS do Oracle criada até o dia da entrega) ou marca ativa vai para Finalizadas, com ou sem vínculo UTIC, exceto se
  // ainda estiver entregue e aberta no Oracle (snapshot atual): aí é "Pendente para Finalizar", mesmo com marca. OS que some do Oracle ou fecha lá vai para Finalizadas.
  function situacaoDaOs(marcas: Map<string, MarcaFinalizacao[]> | null | undefined, serie: unknown, order: OrdemAgrupada): SituacaoOs {
    return order.entregue ? (order.abertaOracle ? "pendentes" : "finalizadas") : marcaAtivaOs(marcas, serie, order.os) ? "finalizadas" : "abertas";
  }

  // Leituras opcionais que falharam: a tabela segue montada e um toast curto diz o que faltou (uma vez por conjunto de falhas, não a cada carga).
  function avisarFalhasOs(st: EstadoTabelaOs | undefined, userFailure: boolean, marcas: Map<string, MarcaFinalizacao[]> | null) {
    if (!st) return;
    const falhas = [userFailure && "Usuário e hostname indisponíveis", marcas === null && "Marcas de OS finalizada indisponíveis"].filter(Boolean);
    const chave = falhas.join("|");
    if (chave && chave !== st.avisoFalhas) win.showToast?.(falhas.join(". ") + ".", "warning");
    st.avisoFalhas = chave;
  }

  // Números das abas (opcoes.aoContarAbas): só avisa o host quando mudam.
  function avisarAbasOs(st: EstadoTabelaOs, porAba: AbasOs) {
    if (!st.aoContarAbas || st.soOs || (st.abas?.abertas === porAba.abertas && st.abas?.pendentes === porAba.pendentes && st.abas?.finalizadas === porAba.finalizadas)) return;
    st.abas = { ...porAba };
    st.aoContarAbas({ ...porAba });
  }

  // KPIs e triagem do host contam só a sub-aba Abertas e não mudam ao trocar de sub-aba: o host recebe as OS abertas e, dos chamados do relatório,
  // só as séries com pelo menos uma OS aberta.
  function avisarSituacaoOs(st: EstadoTabelaOs, records: RegistroOsAgrupado[], report: RelatorioOs, marcas: Map<string, MarcaFinalizacao[]> | null) {
    const comAberta = new Set<string>();
    let os = 0;
    records.forEach(record => record.ordens.forEach(order => {
      if (situacaoDaOs(marcas, record.serie, order) !== "abertas") return;
      os += 1;
      comAberta.add(serialKey(record.serie));
    }));
    const chamados = (Array.isArray(report?.chamados) ? report.chamados : []).filter(ticket => comAberta.has(serialKey(ticket?.serie)));
    st.aoContarSituacao!({ os, chamados });
  }

  function filtrarSecaoOs(section: HTMLElement) {
    const st = osExternas.get(section);
    if (!st) return;
    const termo = textoOs(st.busca.trim());
    const itens = [...section.querySelectorAll<HTMLTableRowElement>("tbody tr[data-serial]")];
    const series = new Set<string>();
    const mostradas = new Set<string>();
    // Linhas que passam nos filtros em cada sub-aba, sem o limite da página: são os números das abas.
    const porAba: AbasOs = { abertas: 0, pendentes: 0, finalizadas: 0 };
    let visiveis = 0;
    let total = 0;
    itens.forEach(item => {
      const daSituacao = naSituacaoOs(st, item);
      if (daSituacao) total += 1;
      const passa = casaFiltrosOs(st, termo, item);
      if (passa) porAba[item.dataset.situacao as SituacaoOs] += 1;
      const ok = passa && daSituacao;
      item.hidden = !ok || (!termo && visiveis >= st.limite);
      if (!ok) return;
      series.add(item.dataset.serial!);
      if (!item.hidden) mostradas.add(item.dataset.serial!);
      visiveis += 1;
    });
    section.querySelectorAll<HTMLTableRowElement>("tbody tr[data-andamento]").forEach(row => { row.hidden = !mostradas.has(row.dataset.andamento!); });
    // Lista lateral (F6): cada cartão segue a visibilidade da própria linha; no modo detalhe sempre há uma OS mostrada.
    st.lateral?.forEach((item, row) => { item.li.hidden = row.hidden; });
    garantirSelecaoOs(st);
    const mais = section.querySelector<HTMLElement>("[data-os-mais]");
    if (mais) {
      mais.hidden = Boolean(termo) || visiveis <= st.limite;
      mais.querySelector(".sebrae-mais__n")!.textContent = mais.hidden ? ""
        : "Mostrando " + formatNumber(st.limite) + " de " + formatNumber(visiveis);
    }
    if (!st.renderizada) return;
    avisarAbasOs(st, porAba);
    const status = statusOs(section);
    const texto = (visiveis === total ? formatNumber(visiveis) : formatNumber(visiveis) + " de " + formatNumber(total)) + " OS · "
      + pluralize(series.size, "série", "séries");
    // role=status: reescrever o mesmo texto (ex.: "Carregar mais") faria o leitor de tela anunciar de novo.
    if (status.textContent !== texto) status.textContent = texto;
  }

  // Abrir uma OS escondida só pela página (não pelo filtro): amplia a página até ela. Devolve se a linha ficou visível.
  // No modo detalhe (F6 com a lista lateral) a OS revelada vira a OS mostrada à direita.
  function revelarLinhaOs(row: HTMLElement | null | undefined) {
    const ok = revelarLinhaPaginaOs(row);
    if (ok) selecionarOsLateral(osExternas.get(row!.closest<HTMLElement>(".ck-os")!), row!);
    return ok;
  }

  function revelarLinhaPaginaOs(row: HTMLElement | null | undefined) {
    const section = row?.closest?.(".ck-os") as HTMLElement | null | undefined;
    const st = osExternas.get(section!);
    if (!st || !row!.hidden) return Boolean(row && !row.hidden);
    const termo = textoOs(st.busca.trim());
    // A OS está na outra sub-aba: vai para ela (se passar nos filtros), volta à primeira página e avisa o host para atualizar as abas.
    if (!naSituacaoOs(st, row!)) {
      if (!casaFiltrosOs(st, termo, row!)) return false;
      st.situacao = row!.dataset.situacao as SituacaoOs;
      st.limite = OS_POR_PAGINA;
      st.aoMudarSituacao?.(st.situacao);
      filtrarSecaoOs(section!);
      if (!row!.hidden) return true;
    }
    const casam = [...section!.querySelectorAll<HTMLTableRowElement>("tbody tr[data-serial]")].filter(item => casaOs(st, termo, item));
    const posicao = casam.indexOf(row as HTMLTableRowElement);
    if (posicao < 0) return false;
    st.limite = Math.max(st.limite, Math.ceil((posicao + 1) / OS_POR_PAGINA) * OS_POR_PAGINA);
    filtrarSecaoOs(section!);
    return !row!.hidden;
  }

  // ----- lista lateral + detalhe (só a F6, opcoes.lateral): igual ao F5, a partir de 1024 px -----
  // Pedido do usuário (19/11/2026): clicar uma OS na lista mostra só ela à direita, em blocos, com o Andamento aberto.
  // As outras linhas só somem por CSS (data-selecionada); o atributo hidden continua só dos filtros e da página.
  const chaveLinhaOs = (row: HTMLElement) => JSON.stringify([serialKey(row.dataset.serial), orderKey(row.dataset.os)]);
  const modoDetalheOs = () => Boolean(win.matchMedia?.("(min-width: 1024px)")?.matches);
  function selecionarOsLateral(st: EstadoTabelaOs | undefined, row: HTMLElement) {
    if (!st?.lateral?.has(row)) return;
    st.selecionada = chaveLinhaOs(row);
    st.lateral.forEach((item, linha) => {
      const atual = linha === row;
      item.botao.setAttribute("aria-current", String(atual));
      if (atual) linha.dataset.selecionada = "true";
      else delete linha.dataset.selecionada;
    });
    // Só no modo detalhe a OS escolhida já mostra o Andamento (a série dela, uma por vez); no celular nada abre sozinho.
    if (!modoDetalheOs()) return;
    const toggle = [...row.closest("tbody")!.querySelectorAll<HTMLButtonElement>(".ck-os__andamento-btn")].find(btn => btn.dataset.serie === row.dataset.serial);
    if (toggle && toggle.getAttribute("aria-expanded") !== "true") alternarAndamento(toggle, st, row.dataset.serial!, true);
  }

  // Sem OS mostrada (primeira carga, filtro, troca de sub-aba, OS que mudou de sub-aba): mostra a primeira visível.
  function garantirSelecaoOs(st: EstadoTabelaOs | undefined) {
    if (!st?.lateral?.size || !modoDetalheOs()) return;
    const linhas = [...st.lateral.keys()];
    const atual = linhas.find(row => chaveLinhaOs(row) === st.selecionada);
    if (atual && !atual.hidden) {
      if (atual.dataset.selecionada !== "true") selecionarOsLateral(st, atual);
      return;
    }
    const primeira = linhas.find(row => !row.hidden);
    if (primeira) selecionarOsLateral(st, primeira);
  }

  function renderItemLateralOs(st: EstadoTabelaOs, row: HTMLElement, { os, serie, selos, quem }: { os: string; serie: string; selos: Element[]; quem: string }): ItemLateralOs {
    const li = el("li", "ck-os-lateral__li") as HTMLLIElement;
    const botao = el("button", "ck-os-lateral__item") as HTMLButtonElement;
    botao.type = "button";
    botao.setAttribute("aria-current", "false");
    botao.setAttribute("aria-label", `Mostrar a OS ${os}, série ${serie}`);
    if (row.dataset.triagem === "atrasados" || row.dataset.triagem === "sem_data") botao.dataset.tom = "alerta";
    const caixaSelos = el("span", "ck-os-lateral__selos");
    selos.forEach(selo => caixaSelos.append(el("span", selo.className, selo.textContent!)));
    botao.append(el("span", "ck-os-lateral__num", os), caixaSelos, el("span", "ck-os-lateral__serie", serie), el("span", "ck-os-lateral__quem", quem));
    botao.addEventListener("click", () => selecionarOsLateral(st, row));
    li.append(botao);
    return { li, botao };
  }

  // Séries de todas as OS que passam no filtro atual, em todas as páginas (o "Exportar Excel" sai igual à tela).
  // null = nenhuma tabela carregada (quem chama mantém o caminho antigo); tabela carregada sem OS devolve [].
  function seriesFiltradasOs(): string[] | null {
    let carregada = false;
    const series = new Set<string>();
    osExternas.forEach((st, section) => {
      if (st.soOs || !section.isConnected || !(st.renderizada || section.dataset.estado === "vazio")) return;
      carregada = true;
      const termo = textoOs(st.busca.trim());
      section.querySelectorAll<HTMLTableRowElement>("tbody tr[data-serial]").forEach(item => { if (casaOs(st, termo, item)) series.add(item.dataset.serial!); });
    });
    return carregada ? [...series] : null;
  }

  function filtrarTabelaOs(filtro: FiltroTabelaOs = {}) {
    osExternas.forEach((st, section) => {
      if (st.soOs) return; // janela Chamado × OS: mostra só a OS pedida, sem filtro da F6
      const antes = [st.busca, st.relacao, st.triagem, st.atencao, st.situacao].join("|");
      if ("busca" in filtro) {
        st.busca = String(filtro.busca || "");
        const campo = section.querySelector<HTMLInputElement>(".ck-os__busca input");
        if (campo) campo.value = st.busca;
      }
      if ("relacao" in filtro) st.relacao = String(filtro.relacao || "");
      if ("triagem" in filtro) st.triagem = String(filtro.triagem || "");
      if ("atencao" in filtro) st.atencao = Boolean(filtro.atencao);
      if ("situacao" in filtro) st.situacao = filtro.situacao === "finalizadas" || filtro.situacao === "pendentes" ? filtro.situacao : "abertas";
      // Só filtro novo (ou outra sub-aba) volta à primeira página; recriar a tabela (vínculo salvo) mantém o que já estava aberto.
      if (antes !== [st.busca, st.relacao, st.triagem, st.atencao, st.situacao].join("|")) st.limite = OS_POR_PAGINA;
      filtrarSecaoOs(section);
    });
  }

  function montarTabelaOs(host: HTMLElement | null | undefined, opcoes: OpcoesTabelaOs = {}) {
    if (!host) return null;
    osExternas.forEach((_, s) => { if (!s.isConnected) osExternas.delete(s); });
    const existente = [...osExternas.keys()].find(s => s.parentNode === host);
    if (existente) return existente;
    const section = el("section", "ck-cartao ck-os");
    const tituloId = "ck-os-titulo-" + (++osExternaSeq);
    section.setAttribute("aria-labelledby", tituloId);
    const title = el("h2", "ck-cartao__titulo", opcoes.titulo || "OS por equipamento");
    title.id = tituloId;
    const status = el("p", "ck-cartao__meta ticket-summary-status", "Carregando OS…");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    // opcoes.semBusca: o host já tem a própria busca (filtrarTabelaOs). aoExpandirSerie(serie, celula) preenche o "Andamento";
    // grupoSerie(chamado) devolve o grupo de triagem da série (data-triagem); aoCarregar(relatorio) recebe o GET /api/operacoes/chamados que a tabela já faz (evita segunda requisição).
    // soOs { serie, os, chamado? }: só essa OS (janela Chamado × OS), fora dos filtros da F6; somenteLeitura: sem edição nem autosave
    // e, das marcas de finalização, só o selo das ativas (do chamado pedido, quando houver).
    // Sub-abas da F6 (só no host sem soOs/somenteLeitura): a tabela abre em "abertas"; filtrarTabelaOs({ situacao }) troca. O host recebe
    // aoContarSituacao({ os, chamados }) com as OS da sub-aba Abertas (KPIs e triagem), aoContarAbas({ abertas, pendentes, finalizadas }) com os números das abas
    // (filtros aplicados, sem o limite da página), aoMudarSituacao(situacao) quando revelarLinhaOs troca de sub-aba e aoFocarAba() quando o foco
    // se perde porque a linha mudou de sub-aba. statusEm: elemento do host onde o status ("N OS · N séries") fica, em vez do cabeçalho.
    const st: EstadoTabelaOs = {
      busca: "", relacao: "", triagem: "", atencao: false, limite: OS_POR_PAGINA, grupoSerie: opcoes.grupoSerie, renderizada: false, falhaUsuarios: false, falhaMarcas: false, avisoFalhas: "", carregada: false,
      aoExpandirSerie: opcoes.aoExpandirSerie, aoCarregar: opcoes.aoCarregar, abertas: new Set<string>(),
      soOs: opcoes.soOs || null, somenteLeitura: Boolean(opcoes.somenteLeitura),
      situacao: opcoes.soOs || opcoes.somenteLeitura ? "" : "abertas", status,
      // Lista lateral (Map linha → cartão), só no host da F6; selecionada: chave série+OS marcada, refeita depois de recriar a tabela.
      lateral: opcoes.lateral && !opcoes.soOs && !opcoes.somenteLeitura ? new Map<HTMLElement, ItemLateralOs>() : null, selecionada: "",
      aoContarSituacao: opcoes.aoContarSituacao, aoContarAbas: opcoes.aoContarAbas, aoMudarSituacao: opcoes.aoMudarSituacao, aoFocarAba: opcoes.aoFocarAba, abas: null,
    };
    const head = el("div", "ck-cartao__cab");
    if (opcoes.statusEm && !st.soOs) {
      head.append(title);
      opcoes.statusEm.replaceChildren(status);
    } else head.append(title, status);
    if (!opcoes.semBusca) {
      const busca = el("label", "ck-os__busca");
      busca.append(el("span", "ck-sr", "Buscar série, OS ou usuário"));
      const campo = el("input", "ck-entrada ck-entrada--sm") as HTMLInputElement;
      campo.type = "search";
      campo.addEventListener("input", () => { st.busca = campo.value; st.limite = OS_POR_PAGINA; filtrarSecaoOs(section); });
      busca.append(campo);
      head.append(el("span", "ck-espaco"), busca);
      idLivre(campo, "ck-os-busca");
    }
    section.append(head);
    osExternas.set(section, st);
    // Passar a 1024 px ou mais (janela maior) já mostra uma OS no detalhe.
    if (st.lateral) win.matchMedia?.("(min-width: 1024px)")?.addEventListener?.("change", () => { if (section.isConnected) filtrarSecaoOs(section); });
    host.append(section);
    if (!st.soOs) idLivre(status, "ck-os-contagem");
    refreshTicketSummary(false);
    return section;
  }

  // Erro sem detail continua "Falha <status>"; com detail, a mensagem do servidor; 2xx com JSON ilegível vira {}.
  function osSummaryRequest<T = Record<string, unknown>>(url: string, options?: RequestInit): Promise<T> {
    return apiFetch(url, { ...options, headers: { Accept: "application/json", ...(options?.headers || {}) }, errorMessage: "", responseType: "response" })
      .then((response: Response) => response.json().catch(() => ({})) as Promise<T>, (error: unknown) => {
        throw (error as { status?: unknown; message?: unknown } | undefined)?.status && !(error as { message?: unknown }).message
          ? new Error(`Falha ${(error as { status?: unknown }).status}`)
          : error;
      });
  }

  // Janela Chamado × OS (mesmo critério de chamados-os.ts): MacBook, a outra grafia só sem a série exata;
  // sem série (ou série fora do relatório), pela OS só se ela está em uma única série. seriesRelatorio: chaves de todas as séries do relatório.
  function soEssaOs(records: RegistroOsAgrupado[], { serie, os }: SoOsOpcoes, seriesRelatorio: Map<string, string>): RegistroOsAgrupado[] {
    const alvo = orderKey(os);
    const chave = serialKey(serie);
    const outra = chave.startsWith("S") ? chave.slice(1) : `S${chave}`;
    const achada = !chave ? "" : seriesRelatorio.has(chave) ? chave : seriesRelatorio.has(outra) ? outra : "";
    let registro = achada ? records.find(record => serialKey(record.serie) === achada) : null;
    if (!achada) {
      const comOs = records.filter(record => record.ordens.some(order => orderKey(order.os) === alvo));
      if (new Set(comOs.map(record => serialKey(record.serie))).size === 1) registro = comOs[0];
    }
    const ordens = registro ? registro.ordens.filter(order => orderKey(order.os) === alvo) : [];
    return ordens.length ? [{ ...registro!, ordens }] : [];
  }

  function ticketOsLinkKey(record: { fonte: FonteOs; serie: unknown; os: unknown }) {
    return JSON.stringify([record.fonte, serialKey(record.serie), orderKey(record.os)]);
  }

  // Observação do andamento por série+OS (igual à do F5). Fica fora da tabela: recriar a tabela não perde o que ainda não foi salvo.
  const osObs = new Map<string, RegistroObservacaoOs>();
  let osObsSeq = 0;
  const osObsKey = (serie: unknown, os: unknown) => JSON.stringify([serialKey(serie), orderKey(os)]);
  const feedbackOs = (node: HTMLElement, texto: string, situacao = "") => { node.textContent = texto; node.dataset.estado = situacao; };

  // ----- marca de OS finalizada (GET/PUT /api/operacoes/chamados/marcas-finalizacao) -----
  // Só apresentação e o PUT local do backend: nada vai ao SoftExpert, SharePoint, Excel ou Oracle, e desfazer nunca reabre o chamado.
  const MARCA_ROTA = "/api/operacoes/chamados/marcas-finalizacao";
  const CONFIRMA_MARCA: Partial<Record<AcaoMarcaOs, { titulo: string; confirmar: string; mensagem: (chamado: unknown) => string }>> = Object.freeze({
    desfazer: { titulo: "Desfazer a marca de finalização?", confirmar: "Desfazer",
      mensagem: (chamado: unknown) => `A marca some desta OS. O chamado ${chamado} não é reaberto no SoftExpert.` },
    refazer: { titulo: "Refazer a marca de finalização?", confirmar: "Refazer",
      mensagem: (chamado: unknown) => `A marca volta a aparecer nesta OS. Nada é gravado no SoftExpert (chamado ${chamado}).` },
  });
  const chamadoIgual = (a: unknown, b: unknown) => String(a || "").trim().toUpperCase() === String(b || "").trim().toUpperCase();

  async function alterarMarcaOs(marca: MarcaFinalizacao, acao: AcaoMarcaOs, { bloco, status, section }: { bloco: HTMLElement; status: HTMLElement; section: HTMLElement }) {
    const confirma = CONFIRMA_MARCA[acao];
    // Sem o diálogo de confirmação (win.confirmarAcao ausente) nada é alterado.
    if (confirma && !(await win.confirmarAcao?.({
      titulo: confirma.titulo, mensagem: confirma.mensagem(marca.chamado), confirmar: confirma.confirmar, cancelar: "Cancelar", destrutiva: false,
    }))) return;
    const botoes = [...bloco.querySelectorAll<HTMLButtonElement>("button")];
    botoes.forEach(botao => { botao.disabled = true; botao.setAttribute("aria-busy", "true"); });
    try {
      await osSummaryRequest(MARCA_ROTA, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serie: marca.serie, os: marca.os, chamado: marca.chamado, acao }),
      });
      await refreshTicketSummary(true);
      doc.dispatchEvent(new win.CustomEvent("simpress:atualizar-notificacoes"));
      // A tabela foi recriada: devolve o foco ao primeiro botão da mesma marca.
      const id = bloco.dataset.marca;
      const novo = [...section.querySelectorAll<HTMLElement>(".ck-os-marca")].find(item => item.dataset.marca === id);
      // Desfazer/Refazer muda a OS de sub-aba: a linha nova fica escondida e o foco vai para a aba ativa (se o host tiver uma).
      if (novo && !novo.closest("tr")?.hidden) novo.querySelector<HTMLButtonElement>("button")?.focus();
      else osExternas.get(section)?.aoFocarAba?.();
    } catch (error: unknown) {
      status.textContent = "Não foi possível atualizar a marca.";
      win.showToast?.((error as { message?: string }).message || "Não foi possível atualizar a marca.", "error");
      botoes.forEach(botao => { botao.disabled = false; botao.removeAttribute("aria-busy"); });
      botoes[0]?.focus();
    }
  }

  // Bloco de uma marca na célula Chamado: selo (só se ativa), motivo, botões e histórico. Textos do servidor entram só por textContent.
  // chamadoExibido: chamado que a célula já mostra como link (não repete o texto na marca); comData: "Finalizado em DD/MM/AAAA" na marca ativa (sub-aba Finalizadas).
  function renderMarcaOs(marca: MarcaFinalizacao, { somenteLeitura, status, section, chamadoExibido = "", comData = false }: {
    somenteLeitura: boolean; status: HTMLElement; section: HTMLElement; chamadoExibido?: string; comData?: boolean;
  }) {
    const info = modelo.descreverMarca(marca);
    const bloco = el("div", "ck-os-marca");
    bloco.dataset.marca = JSON.stringify([modelo.chaveMarca(marca.serie, marca.os), String(marca.chamado || "")]);
    bloco.dataset.ativa = String(info.ativa);
    bloco.dataset.origem = String(marca.origem || "");
    const topo = el("div", "ck-os-marca__topo");
    if (info.selo) {
      const selo = el("span", "ck-badge ck-os-marca__selo", info.selo);
      selo.dataset.status = marca.origem === "outro_tecnico" ? "alerta" : "ok";
      topo.append(selo);
    }
    if (comData && info.ativa && marca.finalizado_em) topo.append(el("span", "os-finalizado-em", `Finalizado em ${modelo.formatarData(marca.finalizado_em)}`));
    if (marca.chamado && !(chamadoExibido && chamadoIgual(marca.chamado, chamadoExibido))) topo.append(el("span", "ck-os-marca__chamado ck-mono", String(marca.chamado)));
    if (info.dica) topo.append(el("span", "ck-os-marca__dica", info.dica));
    bloco.append(topo);
    if (info.motivo) bloco.append(el("p", "ck-os-marca__motivo", info.motivo));
    if (somenteLeitura) return bloco;
    const acoes = el("div", "ck-os-marca__acoes");
    const botao = (acao: AcaoMarcaOs, texto: string, classe: string) => {
      const button = el("button", `ck-btn ${classe} ck-btn--sm ck-os-marca__botao`, texto) as HTMLButtonElement;
      button.type = "button";
      button.dataset.acao = acao;
      button.setAttribute("aria-label", `${texto}, chamado ${marca.chamado}`);
      button.addEventListener("click", () => alterarMarcaOs(marca, acao, { bloco, status, section }));
      acoes.append(button);
    };
    if (info.podeConferir) botao("conferir", "Conferido", "ck-btn--secundario");
    if (info.podeDesfazer) botao("desfazer", "Desfazer", "ck-btn--fantasma");
    if (info.podeRefazer) botao("refazer", "Refazer", "ck-btn--secundario");
    bloco.append(acoes);
    if (info.historico.length) {
      const detalhes = el("details", "ck-os-marca__historico");
      detalhes.append(el("summary", "", "Histórico da marca"));
      const lista = el("ul", "ck-os-marca__lista");
      info.historico.forEach(linha => lista.append(el("li", "", linha)));
      detalhes.append(lista);
      bloco.append(detalhes);
    }
    return bloco;
  }

  // notas: { itens: Map(chave → texto salvo), seq } ou null quando a leitura falhou (caixa só leitura).
  function renderOsObservacao(serie: string, os: string, notas: NotasOs | null, somenteLeitura = false) {
    const textarea = el("textarea", "ck-entrada") as HTMLTextAreaElement;
    textarea.rows = 2;
    textarea.maxLength = 4000;
    textarea.setAttribute("aria-label", "Observação do andamento");
    const key = osObsKey(serie, os);
    let reg = osObs.get(key);
    // Só leitura (janela Chamado × OS): não entra em osObs, para não tomar a caixa da F6 nem salvar nada.
    if (somenteLeitura) {
      textarea.readOnly = true;
      textarea.value = notas?.itens.get(key) ?? reg?.enviado ?? "";
      return [textarea];
    }
    if (notas) {
      const salvo = notas.itens.get(key) || "";
      if (!reg) osObs.set(key, reg = { texto: salvo, enviado: salvo, seq: 0, emVoo: 0, timer: 0, fila: null });
      // Só troca pelo servidor sem rascunho nem envio posterior à leitura.
      else trocarPeloServidor(reg, notas, key);
    }
    textarea.value = reg ? reg.texto : "";
    if (!notas) {
      textarea.readOnly = true;
      return [textarea];
    }
    const pendente = reg!.texto !== reg!.enviado;
    const feedback = el("p", "ck-campo__ajuda sebrae-obs__feedback", pendente ? "Alteração ainda não salva…" : "Salva automaticamente.");
    feedback.setAttribute("role", "status");
    feedback.dataset.estado = pendente ? "pendente" : "";
    Object.assign(reg!, { serie, os, textarea, feedback });
    textarea.addEventListener("input", () => {
      reg!.texto = textarea.value;
      clearTimeout(reg!.timer);
      reg!.timer = setTimeout(() => salvarOsObservacao(reg!), 800);
      feedbackOs(feedback, "Alteração ainda não salva…", "pendente");
    });
    textarea.addEventListener("change", () => salvarOsObservacao(reg!));
    textarea.addEventListener("blur", () => salvarOsObservacao(reg!));
    return [textarea, feedback];
  }

  function salvarOsObservacao(reg: RegistroObservacaoOs) {
    clearTimeout(reg.timer);
    reg.fila = (reg.fila || Promise.resolve(true)).then(() => enviarOsObservacao(reg));
    return reg.fila;
  }

  async function enviarOsObservacao(reg: RegistroObservacaoOs) {
    const texto = reg.texto;
    if (texto === reg.enviado) {
      if (reg.feedback!.dataset.estado === "pendente") feedbackOs(reg.feedback!, "Salva automaticamente.");
      return true;
    }
    feedbackOs(reg.feedback!, "Salvando…", "salvando");
    reg.seq = ++osObsSeq;
    reg.emVoo += 1;
    try {
      const dados = await osSummaryRequest<{ observacao?: unknown }>("/api/operacoes/chamados/observacoes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serie: reg.serie, os: reg.os, observacao: texto }),
      });
      reg.enviado = typeof dados.observacao === "string" ? dados.observacao : texto;
      if (reg.texto === texto) {
        reg.texto = reg.enviado;
        if (reg.textarea!.value === texto) reg.textarea!.value = reg.enviado;
      }
      feedbackOs(reg.feedback!, "Salva.", "ok");
      // Chamado e OS vinculados têm o mesmo texto (08/12/2026): o F5 relê na próxima vez e as outras caixas daqui já trocam.
      doc.dispatchEvent(new Event("simpress:os"));
      void lerNotasOs().then(notas => notas && osObs.forEach((r, k) => trocarPeloServidor(r, notas, k)));
      return true;
    } catch (error: unknown) {
      feedbackOs(reg.feedback!, `Não foi possível salvar: ${(error as { message?: string }).message}`, "erro");
      return false;
    } finally {
      reg.emVoo -= 1;
    }
  }

  // Troca pelo servidor só a caixa sem rascunho nem envio posterior à leitura.
  function trocarPeloServidor(reg: RegistroObservacaoOs, notas: NotasOs, key: string) {
    if (reg.texto === reg.enviado && !reg.emVoo && reg.seq <= notas.seq) {
      reg.texto = reg.enviado = notas.itens.get(key) || "";
      if (reg.textarea) reg.textarea.value = reg.texto;
    }
  }

  // Falha na leitura vira null (caixa só leitura); `seq` é o da hora do pedido.
  function lerNotasOs(): Promise<NotasOs | null> {
    const seq = osObsSeq;
    return osSummaryRequest<{ observacoes?: Array<{ serie?: unknown; os?: unknown; observacao?: unknown }> }>("/api/operacoes/chamados/observacoes").then(dados => dados.observacoes ? {
      seq,
      itens: new Map<string, string>(dados.observacoes.map((item): [string, string] => [osObsKey(item.serie, item.os), String(item.observacao || "")])),
    } : null, () => null);
  }

  function ticketSummarySourceLabel(sources: FonteOs | FonteOs[]) {
    const selected = Array.isArray(sources) ? sources : [sources];
    const labels: string[] = [];
    if (selected.includes("oracle")) labels.push("Oracle");
    if (selected.includes("simpress")) labels.push("Simpress");
    return labels.join(" + ") || "Fonte não informada";
  }

  // Dia como AAAAMMDD (aceita "DD/MM/AAAA ..." e "AAAA-MM-DD..."); 0 se ilegível.
  function diaDe(valor: unknown): number {
    const texto = String(valor || "").trim();
    const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(texto);
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto);
    return br ? Number(br[3] + br[2] + br[1]) : iso ? Number(iso[1] + iso[2] + iso[3]) : 0;
  }

  function collectTicketOsRows(report: RelatorioOs | null | undefined): LinhaOsBruta[] {
    const rows: LinhaOsBruta[] = [];
    (Array.isArray(report?.chamados) ? report.chamados : []).forEach(ticket => {
      const serie = String(ticket?.serie || "").trim();
      if (!serie) return;
      const simpress = ticket?.simpress || {};
      const seenSimpressOrders = new Set<string>();
      // Etapa atual "Pedido entregue" com data completa (DD/MM/AAAA) vira o selo verde; sem data, sem selo.
      const etapa = simpress.etapa_atual;
      const entregue = etapa?.chave === "entregue" && /^\d{2}\/\d{2}\/\d{4}$/.test(String(etapa.data || "").trim()) ? String(etapa.data).trim() : "";
      (Array.isArray(simpress.ordens_servico) ? simpress.ordens_servico : []).forEach(value => {
        const os = String(value || "").trim();
        const key = orderKey(os);
        if (!key || seenSimpressOrders.has(key)) return;
        seenSimpressOrders.add(key);
        rows.push({ fonte: "simpress", serie, os, descricao: "", entregue });
      });

      const oracleByOrder = new Map<string, LinhaOsOracle>();
      (Array.isArray(ticket?.oracle) ? ticket.oracle : []).forEach(request => {
        const os = String(request?.ordem_servico || "").trim();
        const key = orderKey(os);
        if (!key) return;
        if (!oracleByOrder.has(key)) oracleByOrder.set(key, { fonte: "oracle", serie, os, solicitacoes: [], envioTecnico: false, diasAberta: null, abertaOracle: false, entregue: "" });
        const group = oracleByOrder.get(key)!;
        // Série divergente: a OS do Oracle só herda o selo se foi criada até o dia da entrega (sem data legível, não herda).
        const criada = diaDe(request?.data_criacao);
        if (entregue && ticket?.relacao === "divergente" && criada && criada <= diaDe(entregue)) group.entregue = entregue;
        if (request?.envio_tecnico === true) group.envioTecnico = true;
        if (request?.aberta_no_oracle === true) group.abertaOracle = true;
        const dias = request?.dias_aberta;
        if (Number.isFinite(dias as number) && (group.diasAberta === null || (dias as number) > group.diasAberta)) group.diasAberta = dias as number;
        const solicitacao = String(request?.solicitacao || "").trim();
        const descricao = String(request?.descricao || "").trim();
        if (solicitacao || descricao) group.solicitacoes.push({ solicitacao, descricao });
      });
      oracleByOrder.forEach(record => {
        record.descricao = record.solicitacoes.length
          ? record.solicitacoes.map(item => `${item.solicitacao ? `Solicitação ${item.solicitacao}: ` : ""}${item.descricao || "Descrição não informada"}`).join("\n")
          : "";
        // Só o texto cru das descrições, para a busca: sem "Solicitação N:" nem o rótulo "Descrição não informada".
        record.descricaoBusca = record.solicitacoes.map(item => item.descricao).filter(Boolean).join(" ");
        rows.push(record as LinhaOsBruta);
      });
    });
    const compareOrder = (left: LinhaOsBruta, right: LinhaOsBruta) => {
      const numeric = (value: string) => /[A-Za-z]/.test(value) ? null : value.replace(/\D/g, "");
      const leftDigits = numeric(left.os);
      const rightDigits = numeric(right.os);
      if (leftDigits && rightDigits) {
        const a = BigInt(leftDigits);
        const b = BigInt(rightDigits);
        if (a !== b) return a > b ? -1 : 1;
      } else if (leftDigits && !rightDigits) return -1;
      else if (!leftDigits && rightDigits) return 1;
      return collatorOs.compare(right.os, left.os)
        || left.fonte.localeCompare(right.fonte, "pt-BR");
    };
    return rows.sort(compareOrder);
  }

  function groupTicketOsRows(rows: LinhaOsBruta[]): RegistroOsAgrupado[] {
    const groups = new Map<string, RegistroOsAgrupado>();
    rows.forEach(record => {
      const key = serialKey(record.serie) || String(record.serie).trim().toUpperCase();
      if (!groups.has(key)) groups.set(key, { serie: record.serie, ordens: [] });
      const group = groups.get(key)!;
      let order = group.ordens.find(item => orderKey(item.os) === orderKey(record.os));
      if (!order) {
        order = { serie: record.serie, os: record.os, fontes: [], descricao: "", descricaoBusca: "", envioTecnico: false, diasAberta: null, abertaOracle: false, entregue: "" };
        group.ordens.push(order);
      }
      if (!order.fontes.includes(record.fonte)) order.fontes.push(record.fonte);
      if (record.entregue) order.entregue = record.entregue;
      if (record.fonte === "oracle") {
        if (record.envioTecnico) order.envioTecnico = true;
        if (record.abertaOracle) order.abertaOracle = true;
        if (Number.isFinite(record.diasAberta) && (order.diasAberta === null || record.diasAberta! > order.diasAberta)) order.diasAberta = record.diasAberta!;
      }
      if (record.fonte === "oracle" && record.descricao) {
        const descriptions = order.descricao ? order.descricao.split("\n") : [];
        if (!descriptions.includes(record.descricao)) descriptions.push(record.descricao);
        order.descricao = descriptions.join("\n");
      }
      if (record.descricaoBusca) order.descricaoBusca = [order.descricaoBusca, record.descricaoBusca].filter(Boolean).join(" ");
    });
    const result = [...groups.values()];
    result.forEach(group => {
      group.ordens.forEach(order => {
        order.fontes = (["oracle", "simpress"] as FonteOs[]).filter(source => order.fontes.includes(source));
      });
      group.fontes = (["oracle", "simpress"] as FonteOs[]).filter(source =>
        group.ordens.some(order => order.fontes.includes(source)));
    });
    return result;
  }

  function ticketUserLabel(user: UsuarioLogadoOs | null | undefined) {
    if (!user) return "Não informado";
    const candidates = Array.isArray(user.candidatos) ? user.candidatos.filter(Boolean) : [];
    if (candidates.length) return `Ambíguo: ${candidates.join(" / ")}`;
    return String(user.usuario || "Não informado");
  }

  function ticketHostnameLabel(user: UsuarioLogadoOs | null | undefined) {
    if (!user) return "Não informado";
    const candidates = Array.isArray(user.hostname_candidatos) ? user.hostname_candidatos.filter(Boolean) : [];
    if (user.hostname_ambiguo) return candidates.length ? `Ambíguo: ${candidates.join(" / ")}` : "Ambíguo no cadastro";
    return String(user.hostname || "Não informado");
  }

  let ticketDescriptionSeq = 0;
  // Uma linha por OS (fontes unidas): só a Oracle traz descrição.
  function renderTicketSummaryDescription(order: OrdemAgrupada, source: FonteOs) {
    const item = el("div", "ck-descricao ticket-summary-description-entry");
    const text = (source === "oracle" && order.descricao) || "Descrição não informada";
    const paragrafo = el("p", "ck-descricao__texto ticket-summary-description", text);
    item.append(paragrafo);
    // O texto fica em 3 linhas (CSS); "Ver tudo" só aparece quando pode haver corte. Sem data-expandir: o rótulo "Ver mais" do ouvinte global não vale aqui.
    if (text.length > 120 || text.split("\n").length > 3) {
      paragrafo.id = "resumo-os-descricao-" + (++ticketDescriptionSeq);
      const more = el("button", "ck-link-btn ck-os__ver-tudo", "Ver tudo") as HTMLButtonElement;
      more.type = "button";
      more.setAttribute("aria-controls", paragrafo.id);
      more.setAttribute("aria-expanded", "false");
      more.addEventListener("click", () => {
        const abrir = more.getAttribute("aria-expanded") !== "true";
        item.dataset.expandido = String(abrir);
        more.setAttribute("aria-expanded", String(abrir));
        more.textContent = abrir ? "Ver menos" : "Ver tudo";
      });
      item.append(more);
    }
    return item;
  }

  function renderTicketOsLinkEditor(record: { fonte: FonteOs; serie: string; os: string }, saved: VinculoOs | null | undefined, canSave: boolean, statusMessage: HTMLElement) {
    const editor = el("div", "ticket-os-link-editor");
    if (saved?.origem) editor.dataset.origem = String(saved.origem);
    if (!canSave) {
      editor.append(el("span", "ticket-os-link-value", saved?.chamado || "Não informado"));
      return editor;
    }
    const form = el("form", "ticket-os-link-form");
    const year = Number(saved?.ano) || new Date().getFullYear();
    const label = el("label", "ck-sr ticket-os-link-label", "Número do chamado UTIC");
    const controls = el("div", "ck-utic ticket-os-link-controls");
    // Vínculo salvo: o prefixo vira botão que abre a janela Chamado × OS (chamado da F5 + esta OS); o campo continua editável.
    const prefix = el(saved?.numero ? "button" : "span", "ticket-os-link-prefix", `UTIC-${year}-`);
    if (saved?.numero) {
      const chamado = `UTIC-${year}-${saved.numero}`;
      prefix.className = "ck-link-btn ticket-os-link-prefix ticket-os-link-goto";
      (prefix as HTMLButtonElement).type = "button";
      prefix.setAttribute("aria-label", `Abrir o chamado ${chamado} e a OS ${record.os} na janela Chamado × OS`);
      prefix.setAttribute("aria-haspopup", "dialog");
      prefix.setAttribute("data-on-click", "abrirJanelaChamadoOs");
      prefix.setAttribute("data-args", JSON.stringify([{ chamado, serie: record.serie, os: record.os }, "$this"]));
    }
    const input = el("input", "ck-entrada ck-entrada--sm ticket-os-link-input") as HTMLInputElement;
    input.type = "text";
    input.inputMode = "numeric";
    input.pattern = "[0-9]*";
    input.maxLength = 24;
    input.autocomplete = "off";
    input.value = saved?.numero || "";
    input.placeholder = "0000";
    input.setAttribute("aria-label", "Número do chamado para OS " + record.os
      + ", série " + record.serie + ", fonte " + ticketSummarySourceLabel([record.fonte]));
    const save = el("button", "ck-btn ck-btn--secundario ck-btn--sm ticket-os-link-save", saved ? "Atualizar" : "Salvar") as HTMLButtonElement;
    save.type = "submit";
    controls.append(prefix, input, save);
    if (saved) {
      const remove = el("button", "ck-btn ck-btn--fantasma ck-btn--sm ticket-os-link-remove", "Remover vínculo") as HTMLButtonElement;
      remove.type = "button";
      remove.addEventListener("click", () => persistTicketOsLink(record, year, "", input, save, remove, statusMessage));
      controls.append(remove);
    }
    form.append(label, controls);
    input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
    form.addEventListener("submit", event => {
      event.preventDefault();
      const numero = input.value.trim();
      if (!/^\d{1,24}$/.test(numero)) {
        statusMessage.textContent = "Digite os números depois do prefixo UTIC.";
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      persistTicketOsLink(record, year, numero, input, save, null, statusMessage);
    });
    editor.append(form);
    return editor;
  }

  // ----- célula Chamado das sub-abas da F6 (Abertas e Finalizadas) -----
  // Mesma ordem do servidor para a mesma chave: o vínculo manual (sem origem) vale sobre o da finalização, e este sobre o do Dashboard.
  const prioridadeVinculo = (saved: VinculoOs) => (saved.origem === "dashboard" ? 2 : saved.origem === "finalizacao" ? 1 : 0);
  const chamadoDoVinculo = (saved: VinculoOs | null | undefined) => saved?.chamado || (saved?.numero ? `UTIC-${saved.ano}-${saved.numero}` : "");
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ICONE_CORRENTE = ["M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7", "M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"];

  function iconeCorrente() {
    const svg = doc.createElementNS(SVG_NS, "svg");
    Object.entries({ "aria-hidden": "true", width: "12", height: "12", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
      "stroke-width": "2.4", "stroke-linecap": "round", "stroke-linejoin": "round" }).forEach(([nome, valor]) => svg.setAttribute(nome, valor));
    ICONE_CORRENTE.forEach(d => {
      const path = doc.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.append(path);
    });
    return svg;
  }

  // Abertas: só o vínculo do Dashboard vira link com o selo "Do Dashboard"; o da finalização nunca preenche o campo manual.
  // Finalizadas: o vínculo da finalização vira link com o selo "Vinculado automaticamente" (o manual, se houver, tem prioridade e segue no editor).
  function renderChamadoSubaba(sourceRecord: { fonte: FonteOs; serie: string; os: string }, saved: VinculoOs | null | undefined, finalizada: boolean, status: HTMLElement) {
    const origem = saved?.origem;
    const chamado = chamadoDoVinculo(saved);
    const automatico = (origem === "finalizacao" && finalizada) || origem === "dashboard";
    if (!automatico || !chamado) return renderTicketOsLinkEditor(sourceRecord, origem === "finalizacao" ? null : saved, true, status);
    const bloco = el("div", "os-chamado");
    bloco.dataset.origem = origem;
    bloco.dataset.chamado = chamado;
    const link = el("button", "ck-link-btn ck-mono os-chamado__link", chamado) as HTMLButtonElement;
    link.type = "button";
    link.setAttribute("aria-label", `Abrir o chamado ${chamado} e a OS ${sourceRecord.os} na janela Chamado × OS`);
    link.setAttribute("aria-haspopup", "dialog");
    link.setAttribute("data-on-click", "abrirJanelaChamadoOs");
    link.setAttribute("data-args", JSON.stringify([{ chamado, serie: sourceRecord.serie, os: sourceRecord.os }, "$this"]));
    const selo = el("span", `ck-badge os-selo os-selo--${origem === "finalizacao" ? "auto" : "dashboard"}`);
    if (origem === "finalizacao") selo.append(iconeCorrente());
    selo.append(el("span", "", origem === "finalizacao" ? "Vinculado automaticamente" : "Do Dashboard"));
    bloco.append(link, selo);
    return bloco;
  }

  async function persistTicketOsLink(
    record: { fonte: FonteOs; serie: string; os: string },
    year: number,
    numero: string,
    input: HTMLInputElement,
    save: HTMLButtonElement,
    remove: HTMLButtonElement | null,
    statusMessage: HTMLElement,
  ) {
    const buttons = [save, remove].filter(Boolean) as HTMLButtonElement[];
    buttons.forEach(button => { button.disabled = true; button.setAttribute("aria-busy", "true"); });
    statusMessage.textContent = "Salvando vínculo…";
    try {
      await osSummaryRequest("/api/operacoes/chamados/vinculos-os", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...record, ano: year, numero }),
      });
      await refreshTicketSummary(true);
      statusMessage.textContent = numero ? `Vínculo salvo: UTIC-${year}-${numero}.` : "Vínculo removido.";
    } catch (error: unknown) {
      statusMessage.textContent = "Não foi possível salvar o vínculo.";
      win.showToast?.((error as { message?: string }).message || "Não foi possível salvar o vínculo.", "error");
      buttons.forEach(button => { button.disabled = false; button.removeAttribute("aria-busy"); });
      input?.focus();
    }
  }

  function renderTicketSummary(
    section: HTMLElement,
    records: RegistroOsAgrupado[],
    users: Record<string, UsuarioLogadoOs>,
    links: Map<string, VinculoOs>,
    canSave: boolean,
    userFailure: boolean,
    relacoes = new Map<string, string>(),
    grupos = new Map<string, string>(),
    modelos = new Map<string, string>(),
    notas: NotasOs | null = null,
    marcas: Map<string, MarcaFinalizacao[]> | null = new Map(),
  ) {
    const status = statusOs(section);
    const content = el("div", "ck-os__corpo ticket-summary-content");
    const externa = osExternas.get(section);
    // Sub-abas (só o host da F6): a célula Chamado e a marca dependem da situação da própria OS.
    const subabas = Boolean(externa?.situacao);
    // marcas: Map(chave série+OS → marcas) ou null quando a leitura falhou (a tabela segue sem elas).
    if (externa) { externa.renderizada = records.length > 0; externa.falhaUsuarios = Boolean(userFailure); externa.falhaMarcas = marcas === null; }
    if (!records.length) {
      // Janela Chamado × OS: sem série pedida (link de lembrete) o que faltou foi a OS, não a série.
      status.textContent = !externa?.soOs ? "Nenhuma OS vinculada por série na importação atual."
        : externa.soOs.serie || !externa.soOs.lembrete ? "Série não encontrada na importação atual." : "OS não encontrada na importação atual.";
      if (externa) avisarAbasOs(externa, { abertas: 0, pendentes: 0, finalizadas: 0 });
      section.setAttribute("aria-busy", "false");
      section.dataset.estado = "vazio";
      section.querySelector(".ticket-summary-content")?.remove();
      section.append(content);
      return;
    }
    const orderCount = records.reduce((total, record) => total + record.ordens.length, 0);
    status.textContent = formatNumber(orderCount) + " OS · " + pluralize(records.length, "série", "séries");
    avisarFalhasOs(externa, userFailure, marcas);
    const table = el("table", "ck-tabela ck-tabela--cards ticket-summary-table");
    const cols = el("colgroup");
    ["fonte", "serie", "os", "usuario", "host", "chamado", "", "obs"].forEach(name => cols.append(el("col", name ? "ck-col-" + name : "")));
    table.append(cols);
    table.append(el("caption", "ck-sr", "Ordens de serviço associadas a equipamentos"));
    const header = doc.createElement("thead");
    const headRow = doc.createElement("tr");
    ["Fonte", "Série", "OS", "Usuário", "Hostname", "Chamado", "Descrição", "Observação do andamento"].forEach(title => {
      const cell = el("th", "", title) as HTMLTableCellElement;
      cell.scope = "col";
      headRow.append(cell);
    });
    header.append(headRow);
    table.append(header);
    const body = doc.createElement("tbody");
    const lista = externa?.lateral ? el("ul", "ck-os-lateral") : null;
    if (lista) {
      externa!.lateral!.clear();
      lista.setAttribute("aria-label", "Identificação das OS");
      content.className += " ck-os__corpo--lateral";
      content.append(lista);
    }
    records.forEach(record => {
      const user = users[record.serie];
      const userText = userFailure ? "Indisponível" : ticketUserLabel(user);
      const hostText = userFailure ? "Indisponível" : ticketHostnameLabel(user);
      record.ordens.forEach((order, orderIndex) => {
        const row = doc.createElement("tr");
        row.dataset.serial = record.serie;
        row.dataset.osCount = "1";
        row.dataset.os = String(order.os);
        row.dataset.relacao = relacoes.get(serialKey(record.serie)) || "";
        row.dataset.triagem = grupos.get(serialKey(record.serie)) || "";
        const utics = order.fontes.map(fonte => links.get(ticketOsLinkKey({ fonte, serie: record.serie, os: order.os })))
          .filter(saved => saved?.numero).map(saved => `UTIC-${saved!.ano}-${saved!.numero} ${saved!.numero}`);
        // Valores crus: "Não informado" e "Ambíguo" são rótulos e não entram na busca.
        const pessoa: UsuarioLogadoOs = userFailure ? {} : user || {};
        row.dataset.busca = textoOs([record.serie, order.os, pessoa.usuario, ...(pessoa.candidatos || []), pessoa.hostname,
          ...(pessoa.hostname_candidatos || []), modelos.get(serialKey(record.serie)) || "", ...utics,
          // Exceção aos rótulos: o selo "Técnico" entra na busca para filtrar as OS com envio técnico digitando "técnico".
          order.envioTecnico && "Técnico"].filter(Boolean).join(" "));
        // Só a descrição crua da Oracle; rótulos ("Solicitação N:", "Descrição não informada") não entram.
        row.dataset.buscaDescricao = textoOs(order.descricaoBusca);
        const cell = (label: string, className?: string) => {
          const td = el("td", className || "");
          td.setAttribute("data-label", label);
          row.append(td);
          return td;
        };
        // OS presente nas duas fontes: uma linha, com um selo e um editor de chamado por fonte (a chave do vínculo inclui a fonte).
        const sourceCell = cell("Fonte", "ck-os-fontes");
        const serieCell = cell("Série", "ck-mono");
        serieCell.textContent = record.serie;
        // Um botão por série (na primeira OS) abre a linha extra com o andamento.
        if (externa?.aoExpandirSerie && orderIndex === 0) serieCell.append(renderAndamentoToggle(externa, record.serie));
        // O número da OS é só texto: quem abre o Andamento é o botão da célula Série.
        const situacao = situacaoDaOs(marcas, record.serie, order);
        const osCell = cell("OS", "ck-mono");
        const osNumero = el("span", "ck-mono ticket-summary-order-link", order.os);
        osNumero.tabIndex = -1;
        osCell.append(osNumero);
        // Selos só da Oracle: record.diasAberta e record.envioTecnico vêm de order (fontes unidas); da Simpress vem só o selo Entregue.
        const dias = order.diasAberta;
        const temDias = dias !== null && dias !== undefined;
        // Peça entregue: o "Aberta há N dias" sai do selo cinza e vira sufixo do selo Entregue.
        if (temDias && !order.entregue) {
          osCell.append(el("span", "ck-os__selo ck-os__selo--dias",
            dias === 0 ? "Aberta hoje" : dias === 1 ? "Aberta há 1 dia" : `Aberta há ${dias!.toLocaleString("pt-BR")} dias`));
        }
        if (order.envioTecnico) {
          osCell.append(el("span", "ck-os__selo ck-os__selo--tecnico", "Técnico"));
        }
        // Selo Entregue: etapa atual "Pedido entregue" com data completa, da linha Simpress ou da OS Oracle de série divergente criada até a entrega.
        if (order.entregue) {
          const sufixo = !temDias ? "" : dias === 1 ? " · 1 dia" : ` · ${dias!.toLocaleString("pt-BR")} dias`;
          osCell.append(el("span", "ck-os__selo ck-os__selo--entregue", `Entregue · ${order.entregue}${sufixo}`));
        }
        // Entregue e ainda aberta no Oracle: falta só finalizar lá (nada é escrito no Oracle; só sinalização).
        if (situacao === "pendentes") osCell.append(el("span", "ck-os__selo ck-os__selo--pendente", "Pendente para Finalizar"));
        cell("Usuário").textContent = userText;
        cell("Hostname", "ck-mono").textContent = hostText;
        const linkCell = cell("Chamado", "ck-td--largo ck-os-fontes");
        // OS finalizada = marca ativa ou selo Entregue; a sub-aba filtra por este atributo (a janela Chamado × OS não usa).
        // O vínculo "Vinculado automaticamente" segue só com a marca ativa (finalizada).
        const marcasDaOs = marcas?.get(osObsKey(record.serie, order.os)) || [];
        const finalizada = marcasDaOs.some(marca => marca?.ativa);
        row.dataset.situacao = situacao;
        row.dataset.finalizada = String(situacao === "finalizadas");
        // Um único editor UTIC por linha: a fonte que já tem vínculo salvo, senão a primeira (nas sub-abas, a de maior prioridade).
        const salvoDe = (source: FonteOs) => links.get(ticketOsLinkKey({ fonte: source, serie: record.serie, os: order.os }));
        const comVinculo = order.fontes.filter(salvoDe);
        const linkSource = (subabas ? comVinculo.sort((a, b) => prioridadeVinculo(salvoDe(a)!) - prioridadeVinculo(salvoDe(b)!)) : comVinculo)[0] || order.fontes[0];
        let chamadoExibido = "";
        order.fontes.forEach(source => {
          const tagSlot = el("div", "ck-os-fonte");
          tagSlot.append(el("span", "ck-tag", ticketSummarySourceLabel([source])));
          sourceCell.append(tagSlot);
          const sourceRecord = { fonte: source, serie: record.serie, os: order.os };
          if (source !== linkSource) return;
          const slot = el("div", "ck-os-fonte");
          const conteudo = subabas ? renderChamadoSubaba(sourceRecord, salvoDe(source), finalizada, status)
            : renderTicketOsLinkEditor(sourceRecord, salvoDe(source), canSave, status);
          chamadoExibido = conteudo.dataset.chamado || "";
          slot.append(conteudo);
          linkCell.append(slot);
        });
        // Marca(s) da OS, uma por chamado. A janela Chamado × OS (somente leitura) só mostra o selo das ativas do chamado pedido.
        marcasDaOs
          .filter(marca => !externa?.somenteLeitura || (marca.ativa && (!externa.soOs?.chamado || chamadoIgual(marca.chamado, externa.soOs.chamado))))
          .forEach(marca => linkCell.append(renderMarcaOs(marca, { somenteLeitura: Boolean(externa?.somenteLeitura), status, section, chamadoExibido, comData: subabas })));
        const descCell = cell("Descrição", "ck-td--largo");
        descCell.append(renderTicketSummaryDescription(order, order.fontes.includes("oracle") ? "oracle" : "simpress"));
        cell("Observação do andamento", "ck-td--largo").append(...renderOsObservacao(record.serie, order.os, notas, externa?.somenteLeitura));
        body.append(row);
        if (lista) {
          const item = renderItemLateralOs(externa!, row, {
            os: order.os, serie: record.serie, selos: [...osCell.querySelectorAll(".ck-os__selo")], quem: `${hostText} · ${userText}`,
          });
          externa!.lateral!.set(row, item);
          lista.append(item.li);
        }
      });
    });
    table.append(body);
    content.append(table);
    if (externa && !externa.soOs) {
      const mais = el("div", "sebrae-mais ck-os__mais");
      mais.dataset.osMais = "";
      mais.hidden = true;
      const botao = el("button", "ck-btn ck-btn--secundario ck-btn--sm sebrae-mais__botao", "Carregar mais") as HTMLButtonElement;
      botao.type = "button";
      botao.addEventListener("click", () => {
        const linhas = [...body.querySelectorAll<HTMLTableRowElement>("tr[data-serial]")];
        const antes = linhas.filter(item => !item.hidden).length;
        externa.limite += OS_POR_PAGINA;
        filtrarSecaoOs(section);
        // Sem mais páginas o botão some: o foco vai para a primeira OS nova.
        if (mais.hidden) linhas.filter(item => !item.hidden)[antes]?.querySelector<HTMLElement>(".ticket-summary-order-link")?.focus();
      });
      mais.append(botao, el("span", "sebrae-mais__n"));
      content.append(mais);
    }
    section.querySelector(".ticket-summary-content")?.remove();
    section.append(content);
    section.setAttribute("aria-busy", "false");
    section.dataset.estado = "pronto";
    if (!externa?.soOs) idLivre(table, "ck-os-tabela");
    // Salvar um vínculo recria a tabela: reabre as linhas de andamento que estavam abertas.
    externa?.abertas.forEach(serie => {
      const toggle = [...table.querySelectorAll<HTMLButtonElement>(".ck-os__andamento-btn")].find(btn => btn.dataset.serie === serie);
      if (toggle) alternarAndamento(toggle, externa, serie, true);
      else externa.abertas.delete(serie);
    });
    // Recriar a tabela mantém a OS mostrada (filtrarSecaoOs → garantirSelecaoOs); fora do modo detalhe só refaz a marca.
    const marcada = externa?.selecionada && [...(externa.lateral?.keys() || [])].find(row => chaveLinhaOs(row) === externa.selecionada);
    if (marcada && !modoDetalheOs()) selecionarOsLateral(externa, marcada);
    filtrarSecaoOs(section);
  }

  let andamentoSeq = 0;
  function renderAndamentoToggle(st: EstadoTabelaOs, serie: string) {
    const button = el("button", "ck-link-btn ck-os__andamento-btn", "Andamento") as HTMLButtonElement;
    button.type = "button";
    button.dataset.serie = serie;
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", "Andamento registrado da série " + serie);
    button.addEventListener("click", () => alternarAndamento(button, st, serie));
    return button;
  }

  function alternarAndamento(button: HTMLButtonElement, st: EstadoTabelaOs, serie: string, abrir = button.getAttribute("aria-expanded") !== "true") {
    doc.getElementById(button.getAttribute("aria-controls") || "")?.remove();
    button.removeAttribute("aria-controls");
    button.setAttribute("aria-expanded", String(abrir));
    if (!abrir) { st.abertas.delete(serie); return; }
    const body = button.closest("tbody")!;
    // Uma OS aberta por vez: abrir outra série fecha a anterior.
    [...st.abertas].filter(outra => outra !== serie).forEach(outra => {
      const aberto = [...body.querySelectorAll<HTMLButtonElement>(".ck-os__andamento-btn")].find(btn => btn.dataset.serie === outra);
      if (aberto) alternarAndamento(aberto, st, outra, false);
      else st.abertas.delete(outra);
    });
    st.abertas.add(serie);
    const rows = [...body.querySelectorAll<HTMLTableRowElement>("tr[data-serial]")].filter(item => item.dataset.serial === serie);
    // Abrir o Andamento pela célula Série mostra a OS dessa linha (se a OS mostrada já é desta série, fica).
    const mostrada = rows.find(item => item.dataset.selecionada === "true");
    if (!mostrada) selecionarOsLateral(st, rows[0]);
    const detail = doc.createElement("tr");
    detail.id = "ck-os-andamento-" + (++andamentoSeq);
    detail.dataset.andamento = serie;
    const cell = el("td", "ck-td--largo ck-td--sem-rotulo") as HTMLTableCellElement;
    cell.colSpan = 8;
    cell.setAttribute("role", "region");
    cell.setAttribute("aria-label", "Andamento registrado da série " + serie);
    detail.append(cell);
    rows[rows.length - 1].after(detail);
    button.setAttribute("aria-controls", detail.id);
    st.aoExpandirSerie!(serie, cell);
  }

  async function refreshTicketSummary(force: boolean) {
    const alvos: HTMLElement[] = [];
    osExternas.forEach((st, s) => {
      if (!s.isConnected) osExternas.delete(s);
      else if (force || !st.carregada) alvos.push(s);
    });
    if (!alvos.length) return;
    const serial = ++ticketSummaryRequestSerial;
    // Cada seção só aceita o resultado da última carga que a incluiu.
    const vivos = () => alvos.filter(s => s.isConnected && osSerie.get(s) === serial);
    alvos.forEach(section => {
      osSerie.set(section, serial);
      section.setAttribute("aria-busy", "true");
      section.dataset.estado = "carregando";
      statusOs(section).textContent = "Carregando OS…";
    });
    try {
      const reportRequest = osSummaryRequest<RelatorioOs>("/api/operacoes/chamados");
      // O usuário logado depende só do relatório: o pedido sai assim que ele chega, junto das outras cargas.
      const usersRequest = reportRequest.then(async report => {
        const records = groupTicketOsRows(collectTicketOsRows(report));
        const relacoes = new Map<string, string>((Array.isArray(report?.chamados) ? report.chamados : [])
          .map((ticket): [string, string] => [serialKey(ticket?.serie), String(ticket?.relacao || "")]));
        // Registros de cada seção: a da janela Chamado × OS fica só com a OS pedida.
        const proprios = new Map<HTMLElement, RegistroOsAgrupado[]>(alvos.map((section): [HTMLElement, RegistroOsAgrupado[]] => {
          const st = osExternas.get(section);
          return [section, st?.soOs ? soEssaOs(records, st.soOs, relacoes) : records];
        }));
        // Só janelas na carga: o usuário logado é pedido só para as séries delas.
        const pedidas = [...new Set([...proprios.values()].flat().map(item => item.serie))];
        let users: Record<string, UsuarioLogadoOs> = {};
        let userFailure = false;
        if (pedidas.length) {
          try {
            const userData = await osSummaryRequest<{ usuarios?: Record<string, UsuarioLogadoOs> }>("/api/equipamentos/usuarios-logados", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ series: pedidas }),
            });
            users = userData.usuarios || {};
          } catch (_) {
            userFailure = true;
          }
        }
        return { records, relacoes, proprios, users, userFailure };
      });
      const [report, linksData, notas, marcasData, { records, relacoes, proprios, users, userFailure }] = await Promise.all([
        reportRequest,
        osSummaryRequest<{ vinculos?: VinculoOs[] }>("/api/operacoes/chamados/vinculos-os"),
        // Falha nas observações não derruba a tabela: a caixa fica só leitura.
        lerNotasOs(),
        // Falha nas marcas também não derruba a tabela: o status avisa que elas estão indisponíveis.
        osSummaryRequest<{ marcas?: unknown[] }>(MARCA_ROTA).catch(() => null),
        usersRequest,
      ]);
      const marcas = Array.isArray(marcasData?.marcas) ? modelo.marcasPorOs(marcasData.marcas) : null;
      const modelos = new Map<string, string>((Array.isArray(report?.chamados) ? report.chamados : [])
        .map((ticket): [string, string] => [serialKey(ticket?.serie), (Array.isArray(ticket?.simpress?.modelos) ? ticket.simpress.modelos : []).join(" ")]));
      const linkItems = Array.isArray(linksData.vinculos) ? linksData.vinculos : [];
      const links = new Map<string, VinculoOs>(linkItems.map((item): [string, VinculoOs] => [ticketOsLinkKey({ fonte: item.fonte, serie: item.serie, os: item.os }), item]));
      vivos().forEach(section => {
        const st = osExternas.get(section);
        if (st) st.carregada = true;
        st?.aoCarregar?.(report);
        const grupos = new Map<string, string>(st?.grupoSerie ? (Array.isArray(report?.chamados) ? report.chamados : [])
          .map((ticket): [string, string] => [serialKey(ticket?.serie), st.grupoSerie!(ticket) || ""]) : []);
        renderTicketSummary(section, proprios.get(section) || records, users, links, !st?.somenteLeitura, userFailure, relacoes, grupos, modelos, notas, marcas);
        if (st?.aoContarSituacao && !st.soOs) avisarSituacaoOs(st, proprios.get(section) || records, report, marcas);
      });
    } catch (error: unknown) {
      vivos().forEach(section => {
        section.querySelector(".ticket-summary-content")?.remove();
        section.setAttribute("aria-busy", "false");
        section.dataset.estado = "erro";
        const st = osExternas.get(section);
        if (st) st.renderizada = false;
        statusOs(section).textContent = (error as { message?: string }).message === "Failed to fetch"
          ? "Não foi possível carregar as OS. Tente novamente."
          : (error as { message?: string }).message || "Não foi possível carregar as OS.";
      });
    }
  }

  return { montarTabelaOs, refreshTicketSummary, filtrarTabelaOs, revelarLinhaOs, seriesFiltradasOs };
}
