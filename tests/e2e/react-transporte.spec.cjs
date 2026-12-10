const { test, expect } = require("@playwright/test");
const { abrirEtapaTransporte } = require("./support/etapas-transporte.cjs");

// Caracterização do painel Transporte (frontend/src/paineis/transporte/{etapas,estado,montar}), escrita ANTES da
// conversão para React (E2-B5/E2-B6): tem de passar igual antes e depois. Dados 100% sintéticos; nada sai do navegador:
// toda rota usada é interceptada por page.route (a fixture não falha em rota ausente, então roteie tudo que usar).
// Fora do escopo: "Gerando Excel" pertence à importação de planilhas (outro painel), não ao Transporte.

const UNIDADES = [
  { id: 101, cidade: "Cidade Alfa", cep: "80000-001", cnpj: "11.111.111/0001-11", endereco: "Rua Alfa, 10", endereco_completo: "Rua Alfa, 10 - Centro - Cidade Alfa/PR - CEP 80000-001", label: "Cidade Alfa - Rua Alfa, 10 (11.111.111/0001-11)" },
  { id: 102, cidade: "Cidade Beta", cep: "80000-002", cnpj: "22.222.222/0001-22", endereco: "Rua Beta, 20", endereco_completo: "Rua Beta, 20 - Centro - Cidade Beta/PR - CEP 80000-002" },
  { id: 103, cidade: "Cidade Gama", cep: "80000-003", cnpj: "33.333.333/0001-33", endereco: "Rua Gama, 30", endereco_completo: "Rua Gama, 30 - Centro - Cidade Gama/PR - CEP 80000-003", label: "Gama (rótulo próprio)" },
];
const UNIDADE_DELTA = { id: 104, cidade: "Cidade Delta", cep: "80000-004", cnpj: "44.444.444/0001-44", endereco: "Rua Delta, 40", endereco_completo: "Rua Delta, 40 - Centro - Cidade Delta/PR - CEP 80000-004" };
const EQUIPAMENTO = {
  serial: "SN-TESTE-001", apelido: "PRTESTE001", tipo: "Notebook", modelo: "Modelo de teste", idCliente: "",
  retirada_cidade: "Cidade Origem", retirada_cnpj: "00.000.000/0001-00", retirada_cep: "80000-000",
  retirada_endereco: "Rua Origem, 100 - Centro, Cidade Origem/PR", descricao_sugerida: "Notebook de teste",
  usuarios_logados: "", usuarios_logados_origem: "", nome_pessoa: "", nome_pessoa_origem: "", nome_pessoa_editavel: false,
};
const OPCAO_VAZIA = ["", "Selecione a filial"];
const OPCOES_INICIAIS = [
  OPCAO_VAZIA,
  ["101", "Cidade Alfa - Rua Alfa, 10 (11.111.111/0001-11)"],
  ["102", "Cidade Beta - Rua Beta, 20 (22.222.222/0001-22)"],
  ["103", "Gama (rótulo próprio)"],
];
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PLANILHA_OK = () => ({
  status: 200,
  headers: { "Content-Type": XLSX, "Content-Disposition": 'attachment; filename="Transferencia_SN-TESTE-001_teste.xlsx"' },
  body: Buffer.from("PK\u0003\u0004teste"),
});
const MSG_STATUS_CARREGADO = "loaded|Equipamento SN-TESTE-001 (Modelo de teste) carregado. Selecione a Unidade de Destino e preencha o destinatário.";
// Contato regional padrão de "Cidade Alfa" (rota de representantes-regionais): o representante vira o destinatário.
const VALORES_ALFA = {
  "entrega-endereco": "Rua Alfa, 10 - Centro - Cidade Alfa/PR - CEP 80000-001",
  "entrega-contato": "Rep Alfa Teste",
  "entrega-email": "alfa@exemplo.invalid",
  "entrega-telefone": "(41) 99999-0001",
  "entrega-horario": "08:00:00 às 17:00:00",
  "entrega-almoco": "11:30:00",
  "entrega-pausa-duracao": "1h30",
  "entrega-representante": "Cidade Alfa",
};

// Corpo exato de POST /api/gerar-planilha para o fluxo completo (unidade 102, destinatário e observações de teste).
const CORPO_ESPERADO = {
  serial: "SN-TESTE-001",
  descricao_equipamento: "",
  razao_social: "SERVICO DE APOIO AS MICRO E PEQUENAS EMPRESAS DO PARANA - SEBRAE/PR",
  contrato: "000000/2026",
  retirada_cidade: "Cidade Origem",
  retirada_cnpj: "00.000.000/0001-00",
  retirada_endereco: "Rua Origem, 100 - Centro, Cidade Origem/PR",
  retirada_horario: "09:00:00 às 18:00:00",
  retirada_almoco: "12:00:00",
  retirada_pausa_duracao: "1h12",
  retirada_tipo_acesso: "Elevador / Rampa / Térreo",
  retirada_acesso_obs: "",
  retirada_contato: "Contato de Origem Teste",
  retirada_email: "origem.teste@exemplo.invalid",
  retirada_telefone: "(41) 90000-0009",
  retirada_obs: "Notebook de teste",
  retirada_voltagem: "Bivolt",
  entrega_cidade: "Cidade Beta",
  entrega_cnpj: "22.222.222/0001-22",
  entrega_endereco: "Rua Beta, 20 - Centro - Cidade Beta/PR - CEP 80000-002",
  entrega_horario: "09:00:00 às 18:00:00",
  entrega_almoco: "12:00:00",
  entrega_pausa_duracao: "1h",
  entrega_tipo_acesso: "Elevador / Rampa / Térreo",
  entrega_acesso_obs: "",
  entrega_contato: "Destinatario Teste",
  entrega_email: "destino.teste@exemplo.invalid",
  entrega_telefone: "(41) 90000-0001",
  entrega_obs: "Entrega de teste",
  entrega_voltagem: "Bivolt",
};

const responder = async (route, opcoes) => {
  // Rota já abortada (página navegou ou fechou): não é falha do teste.
  try { await route.fulfill(opcoes); } catch (erro) { /* abortada */ }
};
const criarPortao = () => {
  let liberar;
  const promessa = new Promise(resolver => { liberar = resolver; });
  return { promessa, liberar };
};

async function preparar(page) {
  const amb = {
    chamadas: [],
    unidades: UNIDADES,
    unidadesStatus: 200,
    gerar: { portao: null, resposta: PLANILHA_OK },
    downloads: 0,
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  page.on("download", () => { amb.downloads += 1; });
  page.on("request", requisicao => {
    const url = new URL(requisicao.url());
    if (url.pathname.startsWith("/api/")) amb.chamadas.push({ metodo: requisicao.method(), caminho: url.pathname, corpo: requisicao.postData() });
  });
  await page.route("**/api/unidades", route => (amb.unidadesStatus === 200
    ? responder(route, { json: amb.unidades })
    : responder(route, { status: amb.unidadesStatus, json: { detail: "Falha sintética." } })));
  await page.route("**/api/config/transferencia", route => responder(route, { json: {
    retirada_contato: "Contato de Origem Teste", retirada_email: "origem.teste@exemplo.invalid", retirada_telefone: "(41) 90000-0009",
    contato_origem_configurado: true, contato_origem_fontes: { retirada_contato: "arquivo", retirada_email: "arquivo", retirada_telefone: "arquivo" },
    contato_origem_arquivo_invalido: false, contrato: "000000/2026", cnpj_faturamento: "00.000.000/0001-00",
    cliente_configurado: true, modelo_transferencia_disponivel: true,
  } }));
  await page.route("**/api/config/cliente", route => responder(route, { json: {
    contrato: "000000/2026", cnpj_faturamento: "00.000.000/0001-00", series_sebrae_fora: [], cliente_configurado: true,
    cliente_fontes: { contrato: "arquivo", cnpj_faturamento: "arquivo", series_sebrae_fora: "arquivo" }, cliente_arquivo_invalido: false,
  } }));
  await page.route("**/api/config/representantes-regionais", route => responder(route, { json: {
    alteracoes: {}, arquivo_invalido: false, padroes_arquivo_invalido: false,
    padroes: [{ cidade: "Cidade Alfa", nome: "Rep Alfa Teste", email: "alfa@exemplo.invalid", telefone: "41999990001", horario: "08:00:00 às 17:00:00", almoco: "11:30:00", pausaDuracao: "1h30" }],
  } }));
  await page.route("**/api/buscar-expandida*", route => responder(route, { json: { items: [EQUIPAMENTO], total: 1, offset: 0, limit: 50, has_more: false, filters: { categories: [], cities: [], users: { sem: 0, com: 0 } } } }));
  await page.route("**/api/buscar/chamados-os*", route => responder(route, { json: { chamados: [], os: [] } }));
  await page.route("**/api/endpoint/powershell/codigos", route => responder(route, { json: { codigos: [] } }));
  await page.route("**/api/historico-alteracoes", route => responder(route, { json: { eventos: [], total: 0 } }));
  await page.route("**/api/modelos-chamado", route => responder(route, { json: { modelos: {} } }));
  await page.route("**/api/equipamento/*", route => responder(route, { json: { ...EQUIPAMENTO } }));
  await page.route("**/api/historico-transferencias", route => responder(route, { json: { sucesso: true } }));
  await page.route("**/api/ux/gerar-ticket/*", route => responder(route, { json: {} }));
  await page.route("**/api/gerar-planilha", async route => {
    if (amb.gerar.portao) await amb.gerar.portao.promessa;
    await responder(route, amb.gerar.resposta());
  });
  await page.goto("/");
  await expect(page.locator("#select-unidade-destino option")).toHaveCount(UNIDADES.length + 1);
  // O contato de origem é preenchido de forma assíncrona (config/transferencia): espere antes de qualquer instantâneo.
  await expect(page.locator("#retirada-contato")).toHaveValue("Contato de Origem Teste");
  await expect(page.locator("#retirada-telefone")).toHaveValue("(41) 90000-0009");
  return amb;
}

const chamadasDe = (amb, metodo, caminho) => amb.chamadas.filter(c => c.metodo === metodo && c.caminho === caminho);
const escritas = amb => amb.chamadas.filter(c => c.metodo !== "GET");
const planilhas = amb => chamadasDe(amb, "POST", "/api/gerar-planilha");

async function abrirTransporte(page) {
  const botaoMenu = page.locator("#btn-sidebar-open");
  const casca = page.locator("#simpress-app-shell");
  if (await botaoMenu.isVisible() && await casca.getAttribute("data-sidebar-open") !== "true") {
    await botaoMenu.click();
    await expect(casca).toHaveAttribute("data-sidebar-open", "true");
  }
  await page.locator("#tab-retirada-entrega").click();
  await expect(page.locator("#tab-panel-retirada-entrega")).toBeVisible();
}

async function buscar(page, serial) {
  await page.locator("#input-serial").fill(serial);
  await page.locator("#btn-buscar-serial").click();
  await expect(page.locator("#card-serial")).toHaveText(serial);
}

// Preenche o destinatário e escolhe a unidade 102; deixa só o e-mail, o celular e as observações da entrega por preencher.
async function escolherUnidadeBeta(page) {
  await abrirEtapaTransporte(page, 3);
  await page.locator("#entrega-contato").fill("Destinatario Teste");
  await page.locator("#select-unidade-destino").selectOption("102");
}
async function completarEntrega(page) {
  await page.locator("#entrega-email").fill("destino.teste@exemplo.invalid");
  await page.locator("#entrega-telefone").fill("41900000001");
  await page.locator("#entrega-obs").fill("Entrega de teste");
}
async function fluxoCompleto(page) {
  await buscar(page, "SN-TESTE-001");
  await abrirTransporte(page);
  await escolherUnidadeBeta(page);
  await completarEntrega(page);
}

const toasts = page => page.locator("#toast-container .ck-toast");
const toastExato = (page, texto) => toasts(page).filter({ hasText: texto }).last();
const esperarToast = (page, texto) => expect(toastExato(page, texto)).toHaveText(texto);

// Escuta os eventos de interface que o Transporte emite (simpress:transfer-generated e simpress:form-reset).
const escutarEventos = page => page.evaluate(() => {
  window.__eventosTransporte = [];
  for (const tipo of ["simpress:transfer-generated", "simpress:form-reset"]) {
    document.addEventListener(tipo, evento => window.__eventosTransporte.push({ tipo, chaves: Object.keys(evento.detail || {}), serial: evento.detail?.payload?.serial ?? null }));
  }
});
const eventos = page => page.evaluate(() => window.__eventosTransporte);

// Instantâneo de tudo que o Transporte escreve/expõe no DOM em cada etapa (estado, selos, chips, checklist, barra, avatares...).
const instantaneo = page => page.evaluate(() => {
  const id = x => document.getElementById(x);
  const texto = x => id(x)?.textContent ?? null;
  const secoes = { 1: "nlt-etapa-1", 2: "ck-passo-retirada", 3: "ck-passo-entrega", 4: "nlt-etapa-4" };
  const etapas = [1, 2, 3, 4].map(n => {
    const secao = id(secoes[n]);
    return `${n}|atual=${secao.dataset.atual}|estado=${secao.dataset.estado}|aberta=${secao.dataset.aberta}|exp=${id(`nlt-gatilho-${n}`).getAttribute("aria-expanded")}|corpoHidden=${id(`nlt-corpo-${n}`).hidden}|selo=${id(`nlt-selo-${n}`).dataset.estado}/${texto(`nlt-selo-${n}`)}|seg=${id(`nlt-seg-${n}`).dataset.estado}/${id(`nlt-seg-${n}`).getAttribute("aria-current")}`;
  });
  const chips = Object.fromEntries(["serie", "modelo", "apelido", "cidade", "ret-cidade", "ret-acesso", "ret-volt", "ent-filial", "ent-cnpj", "ag-exp", "ag-alm", "ag-pausa"].map(k => [k, texto(`nlt-chip-${k}`)]));
  const chk = ["equipamento", "retirada", "retirada-obs", "filial", "destinatario", "entrega-obs", "contrato", "horarios"].map(k => {
    const item = id(`nlt-chk-${k}`);
    const selo = item.querySelector(".nlt-selo");
    return `${k}=${item.dataset.estado}/${selo.dataset.estado}/${selo.textContent}`;
  });
  const passos = [1, 2, 3].map(n => `${id(`nlt-p3-${n}`).dataset.estado}/${id(`nlt-p3-${n}`).getAttribute("aria-current")}`);
  const barra = id("nlt-barra");
  const avatar = x => `${texto(x)}|${id(x).getAttribute("aria-label")}|${id(x).getAttribute("title")}`;
  const previa = id("cockpit-transport-preview-state");
  const pendente = id("ux-pending-chip");
  // E2-B6: as 13 linhas da pré-visualização por innerHTML (trava `<span class="ck-previa__falta">[Rótulo]</span> · ...`), os
  // nomes dos locais com a contagem de filhos (o CSS `:empty::before` só mostra o `data-vazio` com o nó realmente vazio),
  // a série do passo de retirada e o botão de copiar o CNPJ da entrega.
  const LINHAS_PREVIA = ["equipment", "alias", "pickup", "pickup-cnpj", "contact", "hours", "access", "delivery", "cep", "delivery-cnpj", "recipient", "delivery-hours", "notes"];
  const filhos = x => `${id(x).innerHTML}#${id(x).childNodes.length}`;
  return {
    resumo: LINHAS_PREVIA.map(k => `${k}=${id(`cockpit-preview-${k}`).innerHTML}`),
    locais: `${filhos("retirada-local-nome")}|${filhos("entrega-local-nome")}`,
    passoSerie: filhos("ck-passo-retirada-serie"),
    copiarCnpj: `copiar-cnpj-entrega.disabled=${id("btn-copiar-cnpj-instalacao-entrega").disabled}`,
    etapas, chips, chk, passos,
    barra: `${barra.getAttribute("aria-valuenow")}|${barra.style.getPropertyValue("--nlt-fracao")}`,
    contagem: `${texto("ck-previa-contagem-texto")}|${id("ck-previa-contagem").dataset.status}`,
    previa: `${texto("cockpit-transport-preview-state")}|${previa.dataset.state}|${previa.dataset.estado}|${previa.dataset.status}`,
    avatares: [avatar("nlt-av-retirada"), avatar("nlt-av-destino"), avatar("nlt-av-destino-resumo")],
    banner: `${id("transfer-equipment-banner").dataset.state}|${id("transfer-equipment-banner").dataset.estado}|${texto("transfer-serial")}|${texto("transfer-alias")}|${id("transfer-alias").hidden}|${texto("transfer-equipment-description")}`,
    status: `${id("status-indicator").dataset.state}|${id("status-summary").textContent.replace(/\s+/g, " ").trim()}`,
    pendente: pendente ? `${pendente.dataset.status}|${pendente.textContent.replace(/\s+/g, " ").trim()}` : null,
    botoes: `gerar.disabled=${id("btn-gerar-planilha").disabled}|transporte.disabled=${id("btn-alterar-endereco").disabled}`,
  };
});

// Construtores do valor esperado (mantêm o texto exato legível).
const etapa = (n, { atual = false, estado, aberta = false, seg }) =>
  `${n}|atual=${atual}|estado=${estado}|aberta=${aberta}|exp=${aberta}|corpoHidden=${!aberta}|selo=${estado}/${estado === "auto" ? "automático" : estado}|seg=${seg}`;
const SEG_ATUAL = "atual/step";
const SEG_PENDENTE = "pendente/null";
const SEG_FEITO = "feito/null";
const checklist = ({ equipamento, retirada, retiradaObs, filial, destinatario, entregaObs, contrato }) => [
  ["equipamento", equipamento], ["retirada", retirada], ["retirada-obs", retiradaObs], ["filial", filial],
  ["destinatario", destinatario], ["entrega-obs", entregaObs], ["contrato", contrato],
].map(([k, v]) => `${k}=${v}/${v}/${v}`).concat("horarios=auto/auto/automático");
const AVATAR_RETIRADA = "CT|Contato de Origem Teste, Responsável na retirada|Contato de Origem Teste, Responsável na retirada";
const AVATAR_DESTINO_VAZIO = "?|Responsável no destino|Responsável no destino";
const AVATAR_DESTINO = "DT|Destinatario Teste, Responsável no destino|Destinatario Teste, Responsável no destino";
const CHIPS_FIXOS = { "ret-acesso": "Elevador / Rampa / Térreo", "ret-volt": "Bivolt", "ag-exp": "09:00:00 às 18:00:00", "ag-alm": "almoço 12:00:00", "ag-pausa": "pausa 1h" };
const CHIPS_SEM_EQUIPAMENTO = { serie: "", modelo: "", apelido: "", cidade: "", "ret-cidade": "", "ent-filial": "", "ent-cnpj": "", ...CHIPS_FIXOS };
const CHIPS_EQUIPAMENTO = { ...CHIPS_SEM_EQUIPAMENTO, serie: "SN-TESTE-001", modelo: "Modelo de teste", apelido: "PRTESTE001", cidade: "Cidade Origem", "ret-cidade": "Cidade Origem" };
const CHIPS_UNIDADE = { ...CHIPS_EQUIPAMENTO, "ent-filial": "Cidade Beta", "ent-cnpj": "22.222.222/0001-22" };
// E2-B6: as 13 linhas da pré-visualização (innerHTML), na ordem de LINHAS_PREVIA do instantâneo.
const FALTA = rotulo => `<span class="ck-previa__falta">[${rotulo}]</span>`;
const LINHAS_SEM_EQUIPAMENTO = {
  equipment: "—", alias: "—", pickup: "—", "pickup-cnpj": "—", contact: "Contato de Origem Teste · (41) 90000-0009",
  hours: "09:00:00 às 18:00:00 · almoço 12:00:00", access: "Elevador / Rampa / Térreo · Bivolt", delivery: "—", cep: "—",
  "delivery-cnpj": "—", recipient: FALTA("Destinatário"),
  "delivery-hours": "09:00:00 às 18:00:00 · 12:00:00 · 1h", notes: "—",
};
const LINHAS_EQUIPAMENTO = {
  ...LINHAS_SEM_EQUIPAMENTO, equipment: "SN-TESTE-001 · Modelo de teste", alias: "PRTESTE001",
  pickup: "Cidade Origem — Rua Origem, 100 - Centro, Cidade Origem/PR", "pickup-cnpj": "00.000.000/0001-00",
};
const LINHAS_UNIDADE = {
  ...LINHAS_EQUIPAMENTO, delivery: "Cidade Beta — Rua Beta, 20 - Centro - Cidade Beta/PR - CEP 80000-002", cep: "80000-002",
  "delivery-cnpj": "22.222.222/0001-22", recipient: "Destinatario Teste",
};
const LINHAS_PREENCHIDO = { ...LINHAS_UNIDADE, recipient: "Destinatario Teste · (41) 90000-0001", notes: "Entrega de teste" };
const linhasDaPrevia = linhas => Object.entries(linhas).map(([chave, html]) => `${chave}=${html}`);
const BANNER_VAZIO = "empty|vazio|||true|Nenhum equipamento selecionado.";
const BANNER_SELECIONADO = "selected|pronto|SN-TESTE-001|PRTESTE001|false|Modelo de teste · Notebook";

// Estado inicial (config carregada, nenhum equipamento): também o estado depois de "Nova transferência".
const ESTADO_INICIAL = {
  etapas: [
    etapa(1, { atual: true, estado: "falta", aberta: true, seg: SEG_ATUAL }),
    etapa(2, { estado: "ok", seg: SEG_PENDENTE }),
    etapa(3, { estado: "falta", seg: SEG_PENDENTE }),
    etapa(4, { estado: "auto", seg: SEG_PENDENTE }),
  ],
  chips: CHIPS_SEM_EQUIPAMENTO,
  chk: checklist({ equipamento: "falta", retirada: "ok", retiradaObs: "opcional", filial: "falta", destinatario: "falta", entregaObs: "opcional", contrato: "ok" }),
  passos: ["atual/step", "pendente/null", "pendente/null"],
  barra: "71|0.7142857142857143",
  contagem: "5/7 campos|alerta",
  previa: "Aguardando equipamento|empty|vazio|neutro",
  avatares: [AVATAR_RETIRADA, AVATAR_DESTINO_VAZIO, AVATAR_DESTINO_VAZIO],
  banner: BANNER_VAZIO,
  status: "ready|Falta 1 campo obrigatório.",
  pendente: "pending|1pendente",
  botoes: "gerar.disabled=false|transporte.disabled=true",
  resumo: linhasDaPrevia(LINHAS_SEM_EQUIPAMENTO),
  locais: "#0|#0",
  passoSerie: "#0",
  copiarCnpj: "copiar-cnpj-entrega.disabled=true",
};
// Na carga, antes de recalcular com o contato de origem da configuração, a etapa 2 ainda aparece pendente.
const ETAPAS_ANTES_DO_RECALCULO = ESTADO_INICIAL.etapas.map((e, i) => (i === 1 ? e.replace("estado=ok", "estado=falta").replace("selo=ok/ok", "selo=falta/falta") : e));
const ESTADO_EQUIPAMENTO = {
  etapas: [
    etapa(1, { estado: "ok", seg: SEG_FEITO }),
    etapa(2, { estado: "ok", seg: SEG_FEITO }),
    etapa(3, { atual: true, estado: "falta", aberta: true, seg: SEG_ATUAL }),
    etapa(4, { estado: "auto", seg: SEG_PENDENTE }),
  ],
  chips: CHIPS_EQUIPAMENTO,
  chk: checklist({ equipamento: "ok", retirada: "ok", retiradaObs: "ok", filial: "falta", destinatario: "falta", entregaObs: "opcional", contrato: "ok" }),
  passos: ["feito/null", "atual/step", "pendente/null"],
  barra: "71|0.7142857142857143",
  contagem: "5/7 campos|alerta",
  previa: "Selecione a entrega|pending|vazio|alerta",
  avatares: [AVATAR_RETIRADA, AVATAR_DESTINO_VAZIO, AVATAR_DESTINO_VAZIO],
  banner: BANNER_SELECIONADO,
  status: MSG_STATUS_CARREGADO,
  pendente: "pending|1pendente",
  botoes: "gerar.disabled=false|transporte.disabled=true",
  resumo: linhasDaPrevia(LINHAS_EQUIPAMENTO),
  locais: "Cidade Origem#1|#0",
  passoSerie: "SN-TESTE-001#1",
  copiarCnpj: "copiar-cnpj-entrega.disabled=true",
};
const ESTADO_UNIDADE = {
  ...ESTADO_EQUIPAMENTO,
  etapas: [
    etapa(1, { estado: "ok", seg: SEG_FEITO }),
    etapa(2, { estado: "ok", seg: SEG_FEITO }),
    etapa(3, { atual: true, estado: "falta", aberta: true, seg: SEG_ATUAL }),
    etapa(4, { estado: "auto", seg: SEG_PENDENTE }),
  ],
  chips: CHIPS_UNIDADE,
  chk: checklist({ equipamento: "ok", retirada: "ok", retiradaObs: "ok", filial: "ok", destinatario: "falta", entregaObs: "opcional", contrato: "ok" }),
  barra: "86|0.8571428571428571",
  contagem: "6/7 campos|alerta",
  previa: "Prévia atualizada|ready|pronto|ok",
  avatares: [AVATAR_RETIRADA, AVATAR_DESTINO, AVATAR_DESTINO],
  botoes: "gerar.disabled=false|transporte.disabled=false",
  resumo: linhasDaPrevia(LINHAS_UNIDADE),
  locais: "Cidade Origem#1|Cidade Beta#1",
  copiarCnpj: "copiar-cnpj-entrega.disabled=false",
};
const ESTADO_PREENCHIDO = {
  ...ESTADO_UNIDADE,
  etapas: [
    etapa(1, { estado: "ok", seg: SEG_FEITO }),
    etapa(2, { estado: "ok", seg: SEG_FEITO }),
    etapa(3, { atual: true, estado: "ok", aberta: true, seg: SEG_ATUAL }),
    etapa(4, { estado: "auto", seg: SEG_FEITO }),
  ],
  chk: checklist({ equipamento: "ok", retirada: "ok", retiradaObs: "ok", filial: "ok", destinatario: "ok", entregaObs: "ok", contrato: "ok" }),
  barra: "100|1",
  contagem: "7/7 campos|ok",
  pendente: "success|✓Campos completos",
  resumo: linhasDaPrevia(LINHAS_PREENCHIDO),
};
const ESTADO_GERADO = { ...ESTADO_PREENCHIDO, passos: ["feito/null", "feito/null", "feito/null"] };

const opcoesDoSelect = page => page.locator("#select-unidade-destino option").evaluateAll(opcoes => opcoes.map(o => [o.value, o.textContent]));
const estadoEsperado = (page, esperado) => expect.poll(() => instantaneo(page)).toEqual(esperado);

const NOMES_PONTE = [
  "atualizarResumoSerieTransferencia", "ativarAbaTransferencia", "abrirAbaTransporteDoEquipamento",
  "abrirHomeParaPesquisarEquipamento", "controlarAbasTransferencia", "forcarSedePradoVelho",
  "atualizarEstadoCopiaCnpjEntrega", "atualizarChipsUnidade", "trocarEquipamentoTransporte", "handleUnidadeDestinoChange",
  "selecionarUnidadePorCidade", "adicionarObsChamado", "copiarModeloChamado", "alternarVisualizacaoModelo",
  "recolherVisualizacoesModelosChamado", "alternarChamadosManuais", "abrirModalPreview", "fecharModalPreview",
  "copiarTextoDoModal", "montarTextoSolicitacaoTransporte", "gerarTextoSolicitacaoTransporte", "montarTextoAlterarEndereco",
  "serialAlterarEndereco", "atualizarBotaoAlterarEndereco", "atualizarPreviaTransporteCockpit", "fecharModalTextoTransporte",
  "copiarSerieAtual", "copiarDadoLocalAtual", "copiarDadoEntrega", "copiarTextoSolicitacaoTransporte",
  "validarCamposObrigatoriosPlanilha", "construirPayload", "gerarPlanilhaExcel", "resetarFormulario", "prepararTransporte",
];

// Console esperado (padrão de react-final-c.spec.cjs): qualquer pageerror ou console.error fora desta lista falha o teste,
// para pegar erro do React (NotFoundError, "flushSync was called from inside a lifecycle method" etc.). Só entra aqui o
// que os próprios testes provocam ou que já existe na fixture, cada item com regex específica.
const CONSOLE_ESPERADO = [
  // Falha sintética (500/502) injetada pelos testes de unidades e de gerar planilha: o navegador loga o recurso e o app loga a falha.
  /^Failed to load resource: the server responded with a status of (500|502) /,
  /^Falha ao carregar unidades: Error: Falha sintética\./,
  /^Erro ao gerar planilha: Error: /,
  // Seta SVG do <select>, em data: URI, barrada pela CSP img-src 'self' blob: (efeito da CSP da fixture, não do React).
  /^Loading the image 'data:image\/svg\+xml,.*' violates the following Content Security Policy directive: "img-src 'self' blob:"\. The action has been blocked\.$/,
];
// Só o primeiro teste (page.goto sem preparar, nada roteado) tem um 404 de recurso estático.
const CONSOLE_404_PONTE = /^Failed to load resource: the server responded with a status of 404 /;
let consoleInesperado = [];

test.describe("Transporte (caracterização antes da conversão para React)", () => {
  test.describe.configure({ timeout: 60_000 });
  test.beforeEach(async ({ page }, info) => {
    // Lista local por teste: evento atrasado de página antiga não cai no teste seguinte.
    const lista = [];
    consoleInesperado = lista;
    const esperados = info.title.startsWith("ponte window.SimpressReact") ? [...CONSOLE_ESPERADO, CONSOLE_404_PONTE] : CONSOLE_ESPERADO;
    page.on("pageerror", erro => lista.push(`pageerror: ${erro.message}`));
    page.on("console", mensagem => {
      if (mensagem.type() === "error" && !esperados.some(regex => regex.test(mensagem.text()))) lista.push(`console.error: ${mensagem.text()}`);
    });
  });
  test.afterEach(() => {
    expect(consoleInesperado, "pageerror ou console.error inesperado").toEqual([]);
  });
  test("ponte window.SimpressReact.transporte expõe as funções públicas e contatos-regionais está publicado", async ({ page }) => {
    await page.goto("/");
    await expect.poll(() => page.evaluate(() => Boolean(window.SimpressReact?.transporte))).toBe(true);
    await expect.poll(() => page.evaluate(() => Boolean(window.SimpressReact?.["contatos-regionais"]))).toBe(true);
    const tipos = await page.evaluate(lista => Object.fromEntries(
      lista.map(nome => [nome, typeof window.SimpressReact.transporte[nome]]),
    ), NOMES_PONTE);
    expect(tipos).toEqual(Object.fromEntries(NOMES_PONTE.map(nome => [nome, "function"])));
    // Os nomes legados no window continuam chamáveis (data-on-click procura por eles).
    const globais = await page.evaluate(lista => lista.map(nome => typeof window[nome]), ["gerarPlanilhaExcel", "resetarFormulario", "gerarTextoSolicitacaoTransporte", "handleUnidadeDestinoChange"]);
    expect(globais).toEqual(["function", "function", "function", "function"]);
    expect(await page.evaluate(() => typeof window.SimpressReact["contatos-regionais"].formatarTelefoneBrasileiro)).toBe("function");
  });

  test("#select-unidade-destino: opções iniciais, efeito da escolha e reescrita ao atualizar a lista", async ({ page }) => {
    const amb = await preparar(page);
    const select = page.locator("#select-unidade-destino");
    await expect.poll(() => opcoesDoSelect(page)).toEqual(OPCOES_INICIAIS);
    await expect(select).toHaveValue("");
    await expect(page.locator("#filiais-count")).toHaveText("3 filiais catalogadas");

    await buscar(page, "SN-TESTE-001");
    await abrirTransporte(page);
    await abrirEtapaTransporte(page, 3);
    await select.selectOption("102");
    await esperarToast(page, "Destino definido: Cidade Beta");
    await expect(page.locator("#entrega-cnpj")).toHaveText("22.222.222/0001-22");
    await expect(page.locator("#entrega-endereco")).toHaveText("Rua Beta, 20 - Centro - Cidade Beta/PR - CEP 80000-002");
    await expect(page.locator("#nlt-chip-ent-filial")).toHaveText("Cidade Beta");
    await expect(page.locator("#nlt-chip-ent-cnpj")).toHaveText("22.222.222/0001-22");

    // Atualizar com a mesma lista: opções reescritas por innerHTML, seleção mantida e sem novo aviso de destino.
    const avisosAntes = await toasts(page).filter({ hasText: "Destino definido" }).count();
    await page.evaluate(() => window.carregarUnidades());
    await expect.poll(() => opcoesDoSelect(page)).toEqual(OPCOES_INICIAIS);
    await expect(select).toHaveValue("102");
    await expect(page.locator("#entrega-cnpj")).toHaveText("22.222.222/0001-22");
    expect(await toasts(page).filter({ hasText: "Destino definido" }).count()).toBeLessThanOrEqual(avisosAntes);

    // Lista nova que ainda tem a unidade selecionada: ordem da API, rótulo calculado, seleção mantida.
    amb.unidades = [UNIDADES[1], UNIDADE_DELTA];
    await page.evaluate(() => window.carregarUnidades());
    await expect.poll(() => opcoesDoSelect(page)).toEqual([
      OPCAO_VAZIA,
      ["102", "Cidade Beta - Rua Beta, 20 (22.222.222/0001-22)"],
      ["104", "Cidade Delta - Rua Delta, 40 (44.444.444/0001-44)"],
    ]);
    await expect(select).toHaveValue("102");
    await expect(page.locator("#filiais-count")).toHaveText("2 filiais catalogadas");

    // Lista sem a unidade selecionada: seleção, CNPJ e endereço da entrega são limpos.
    amb.unidades = [UNIDADES[0]];
    await page.evaluate(() => window.carregarUnidades());
    await expect.poll(() => opcoesDoSelect(page)).toEqual([OPCAO_VAZIA, OPCOES_INICIAIS[1]]);
    await expect(select).toHaveValue("");
    await expect(page.locator("#entrega-cnpj")).toHaveText("");
    await expect(page.locator("#entrega-endereco")).toHaveText("");
    await expect(page.locator("#filiais-count")).toHaveText("1 filial catalogada");
    // Os chips do resumo (CNPJ e filial) não são limpos pela atualização da lista: ficam com os valores antigos.
    await expect(page.locator("#nlt-chip-ent-cnpj")).toHaveText("22.222.222/0001-22");
    await expect(page.locator("#nlt-chip-ent-filial")).toHaveText("Cidade Beta");
    // E2-B6: a pré-visualização, os nomes dos locais e a prévia também ficam como estavam (só o botão de copiar o CNPJ da
    // entrega é recalculado pela atualização da lista).
    const semUnidade = await instantaneo(page);
    expect(semUnidade).toMatchObject({
      // Neste teste o destinatário não foi preenchido: sem ele, a contagem fica em 5/7 (celular e observações não contam).
      resumo: linhasDaPrevia({ ...LINHAS_UNIDADE, recipient: LINHAS_SEM_EQUIPAMENTO.recipient }), locais: ESTADO_UNIDADE.locais,
      previa: ESTADO_UNIDADE.previa, contagem: "5/7 campos|alerta", banner: ESTADO_UNIDADE.banner, passoSerie: ESTADO_UNIDADE.passoSerie,
      copiarCnpj: "copiar-cnpj-entrega.disabled=true", botoes: ESTADO_UNIDADE.botoes,
    });

    // Falha ao atualizar: aviso exato e opções intactas.
    amb.unidadesStatus = 500;
    await page.evaluate(() => window.carregarUnidades());
    await esperarToast(page, "Não foi possível carregar o catálogo de unidades. Recarregue a página e tente de novo.");
    await expect.poll(() => opcoesDoSelect(page)).toEqual([OPCAO_VAZIA, OPCOES_INICIAIS[1]]);
  });

  test("unidade com contato regional padrão preenche o representante e a agenda da entrega", async ({ page }) => {
    await preparar(page);
    await buscar(page, "SN-TESTE-001");
    await abrirTransporte(page);
    await abrirEtapaTransporte(page, 3);
    await page.locator("#select-unidade-destino").selectOption("101");
    await esperarToast(page, "Destino definido: Cidade Alfa");
    await expect(page.locator("#entrega-cnpj")).toHaveText("11.111.111/0001-11");
    const valores = await page.evaluate(() => Object.fromEntries(
      ["entrega-endereco", "entrega-contato", "entrega-email", "entrega-telefone", "entrega-horario", "entrega-almoco", "entrega-pausa-duracao", "entrega-representante"]
        .map(id => [id, document.getElementById(id).value]),
    ));
    expect(valores).toEqual(VALORES_ALFA);
  });

  test("etapas: estado, selos, chips, checklist, barra e botões em cada passo do fluxo até a planilha gerada", async ({ page }) => {
    const amb = await preparar(page);
    // Na carga o painel ainda não recalculou depois do contato de origem preenchido pela configuração (assíncrona):
    // checklist, barra, contagem e chip mostram o estado "velho" (7 pendentes). Só o que não depende disso é fixado aqui;
    // o estado completo, já recalculado, é o de ESTADO_INICIAL (depois de Nova transferência).
    await expect.poll(() => instantaneo(page)).toMatchObject({
      etapas: ETAPAS_ANTES_DO_RECALCULO, chips: ESTADO_INICIAL.chips, passos: ESTADO_INICIAL.passos, previa: ESTADO_INICIAL.previa,
      banner: ESTADO_INICIAL.banner, botoes: ESTADO_INICIAL.botoes, locais: ESTADO_INICIAL.locais,
      passoSerie: ESTADO_INICIAL.passoSerie, copiarCnpj: ESTADO_INICIAL.copiarCnpj,
    });

    await buscar(page, "SN-TESTE-001");
    await abrirTransporte(page);
    await esperarToast(page, "Equipamento SN-TESTE-001 localizado.");
    await estadoEsperado(page, ESTADO_EQUIPAMENTO);
    // As observações da retirada nascem da descrição sugerida do equipamento.
    await expect(page.locator("#retirada-obs")).toHaveValue("Notebook de teste");

    await escolherUnidadeBeta(page);
    await estadoEsperado(page, ESTADO_UNIDADE);

    await completarEntrega(page);
    // O celular da entrega é mascarado ao digitar.
    await expect(page.locator("#entrega-telefone")).toHaveValue("(41) 90000-0001");
    await estadoEsperado(page, ESTADO_PREENCHIDO);

    await page.locator("#btn-gerar-planilha").click();
    await esperarToast(page, "Planilha Exportada com Sucesso!");
    await page.locator("#ux-ticket-cancelar").click();
    // Só depois de gerar os três passos da jornada ficam "feito"; o resumo de status não muda.
    await estadoEsperado(page, ESTADO_GERADO);
    expect(planilhas(amb)).toHaveLength(1);
  });

  test("navegação das etapas: cabeçalhos, botões Voltar/Próximo e chip de pendências", async ({ page }) => {
    await preparar(page);
    await buscar(page, "SN-TESTE-001");
    await abrirTransporte(page);
    const resumo = () => page.evaluate(() => [1, 2, 3, 4].map(n => {
      const secao = document.getElementById({ 1: "nlt-etapa-1", 2: "ck-passo-retirada", 3: "ck-passo-entrega", 4: "nlt-etapa-4" }[n]);
      return `${n}:${document.getElementById(`nlt-gatilho-${n}`).getAttribute("aria-expanded")}/${secao.dataset.atual}`;
    }).join(" "));
    const foco = () => page.evaluate(() => document.activeElement.id);
    // Com equipamento carregado e a retirada completa, a etapa 3 (entrega) é a atual e a única aberta.
    await expect.poll(resumo).toBe("1:false/false 2:false/false 3:true/true 4:false/false");

    await page.locator("#nlt-gatilho-1").click();
    await expect.poll(resumo).toBe("1:true/false 2:false/false 3:true/true 4:false/false");
    expect(await foco()).toBe("nlt-gatilho-1");
    await page.locator("#nlt-gatilho-1").click();
    await expect.poll(resumo).toBe("1:false/false 2:false/false 3:true/true 4:false/false");

    // O chip de pendências abre a etapa do próximo campo pendente e leva o foco até ele.
    const chip = page.locator("#ux-pending-chip");
    await expect(chip).toHaveAttribute("aria-label", "Ir ao próximo campo pendente: 1 pendente. Próximo: E-mail do destinatário");
    await expect(chip).toHaveAttribute("title", "1 campo pendente. Próximo: E-mail do destinatário");
    // Com a etapa 3 (entrega) fechada, o chip a reabre e leva o foco ao campo pendente.
    await page.locator("#nlt-gatilho-3").click();
    await expect.poll(resumo).toBe("1:false/false 2:false/false 3:false/true 4:false/false");
    await chip.click();
    await expect.poll(resumo).toBe("1:false/false 2:false/false 3:true/true 4:false/false");
    expect(await foco()).toBe("entrega-email");

    await page.locator("#nlt-gatilho-2").click();
    await expect.poll(resumo).toBe("1:false/false 2:true/false 3:true/true 4:false/false");

    // "Voltar" da etapa 2 fecha a 2, abre a 1, marca-a como atual e foca o cabeçalho.
    await page.locator('#ck-passo-retirada [data-nlt-ir="1"]').click();
    await expect.poll(resumo).toBe("1:true/true 2:false/false 3:true/false 4:false/false");
    expect(await foco()).toBe("nlt-gatilho-1");

    await page.locator("#nlt-gatilho-4").click();
    await expect.poll(resumo).toBe("1:true/true 2:false/false 3:true/false 4:true/false");
    expect(await foco()).toBe("nlt-gatilho-4");
  });

  test("gerar planilha: corpo exato, trava com spinner, download, aviso de sucesso e eventos", async ({ page }) => {
    const amb = await preparar(page);
    await fluxoCompleto(page);
    await escutarEventos(page);
    amb.gerar.portao = criarPortao();
    const botao = page.locator("#btn-gerar-planilha");
    await expect(botao).toHaveText("Alterar Endereço");
    const download = page.waitForEvent("download");
    await botao.click();

    // Durante o envio: botão travado, ocupado e com o texto do spinner.
    await expect.poll(() => planilhas(amb).length).toBe(1);
    await expect(botao).toBeDisabled();
    await expect(botao).toHaveAttribute("aria-busy", "true");
    await expect(botao).toHaveText("Gerando Planilha...");
    await expect(botao.locator("[data-lucide='loader-2']")).toHaveCount(1);
    expect(await eventos(page)).toEqual([]);
    await expect(toasts(page).filter({ hasText: "Planilha Exportada com Sucesso!" })).toHaveCount(0);

    amb.gerar.portao.liberar();
    expect((await download).suggestedFilename()).toBe("Transferencia_SN-TESTE-001_teste.xlsx");
    await esperarToast(page, "Planilha Exportada com Sucesso!");
    // Depois: o botão volta ao original (rótulo e ícone), sem aria-busy.
    await expect(botao).toBeEnabled();
    await expect(botao).not.toHaveAttribute("aria-busy", /.*/);
    await expect(botao).toHaveText("Alterar Endereço");
    await expect(botao.locator("[data-lucide='loader-2']")).toHaveCount(0);

    expect(JSON.parse(planilhas(amb)[0].corpo)).toEqual(CORPO_ESPERADO);
    expect(await eventos(page)).toEqual([{ tipo: "simpress:transfer-generated", chaves: ["payload"], serial: "SN-TESTE-001" }]);
    // A geração abre o ticket do UX (preparar, nunca enviar) e liga a movimentação ao histórico.
    await expect(page.locator("#modal-ticket-ux")).toBeVisible();
    await expect.poll(() => escritas(amb).map(c => c.caminho).sort(), { timeout: 8000 }).toEqual(
      ["/api/gerar-planilha", "/api/historico-transferencias", "/api/ux/gerar-ticket/preparar"],
    );
    expect(chamadasDe(amb, "POST", "/api/ux/gerar-ticket/enviar")).toHaveLength(0);
  });

  test("gerar planilha sem Content-Disposition usa o nome montado pelo corpo (série e cidades)", async ({ page }) => {
    const amb = await preparar(page);
    amb.gerar.resposta = () => ({ status: 200, headers: { "Content-Type": XLSX }, body: Buffer.from("PK\u0003\u0004teste") });
    await fluxoCompleto(page);
    const download = page.waitForEvent("download");
    await page.locator("#btn-gerar-planilha").click();
    expect((await download).suggestedFilename()).toBe("Transferencia_SN-TESTE-001_CidadeOrigem-CidadeBeta.xlsx");
    await esperarToast(page, "Planilha Exportada com Sucesso!");
  });

  test("clique duplo e Ctrl+Enter: quantas requisições o código atual envia", async ({ page }) => {
    const amb = await preparar(page);
    await fluxoCompleto(page);
    const botao = page.locator("#btn-gerar-planilha");

    // Clique duplo humano (dois cliques em tarefas separadas): o botão já está travado no segundo, sai 1 requisição.
    amb.gerar.portao = criarPortao();
    await botao.dblclick();
    await expect.poll(() => planilhas(amb).length).toBe(1);
    // Com o botão travado, Ctrl+Enter e novo clique também não enviam nada.
    await page.keyboard.press("Control+Enter");
    await botao.evaluate(b => b.click());
    await page.waitForTimeout(300);
    expect(planilhas(amb)).toHaveLength(1);
    amb.gerar.portao.liberar();
    await esperarToast(page, "Planilha Exportada com Sucesso!");
    await expect(botao).toBeEnabled();
    expect(planilhas(amb)).toHaveLength(1);
    expect(amb.downloads).toBe(1);
    await page.locator("#ux-ticket-cancelar").click();

    // Dois cliques na MESMA tarefa (sem deixar o JS destravar): a ponte de gerarPlanilhaExcel é assíncrona, então o
    // botão ainda não foi desabilitado no segundo clique e o código atual envia 2 requisições (2 downloads, 2 avisos,
    // 2 eventos). Comportamento ATUAL registrado de propósito: se a conversão mudar isso, é decisão a revisar.
    // ATENÇÃO: este trecho trava o comportamento atual (2 requisições no mesmo turno = envio duplo). Se o E2-B6
    // corrigir o envio duplo, atualize aqui os números (requisições, downloads e eventos), em vez de tratar como regressão.
    amb.gerar.portao = criarPortao();
    await escutarEventos(page);
    await botao.evaluate(b => { b.click(); b.click(); });
    await expect.poll(() => planilhas(amb).length).toBe(3);
    amb.gerar.portao.liberar();
    await expect.poll(() => amb.downloads).toBe(3);
    await expect.poll(async () => (await eventos(page)).length).toBe(2);
    await expect(botao).toBeEnabled();
  });

  test("falha ao gerar: aviso exato do servidor, botão destravado e nenhuma baixa nem evento", async ({ page }) => {
    const amb = await preparar(page);
    await fluxoCompleto(page);
    await escutarEventos(page);
    const botao = page.locator("#btn-gerar-planilha");

    // Erro com detalhe do servidor: o texto do detalhe vira o aviso.
    amb.gerar.resposta = () => ({ status: 500, json: { detail: "Falha sintética do servidor." } });
    await botao.click();
    await esperarToast(page, "Falha sintética do servidor.");
    await expect(botao).toBeEnabled();
    await expect(botao).not.toHaveAttribute("aria-busy", /.*/);
    await expect(botao).toHaveText("Alterar Endereço");

    // Erro sem corpo JSON: cai na mensagem padrão do código.
    amb.gerar.resposta = () => ({ status: 502, contentType: "text/plain", body: "indisponivel" });
    await botao.click();
    await esperarToast(page, "Falha ao gerar o arquivo Excel no servidor.");
    await expect(botao).toBeEnabled();
    await expect(botao).toHaveText("Alterar Endereço");

    expect(planilhas(amb)).toHaveLength(2);
    expect(amb.downloads).toBe(0);
    expect(await eventos(page)).toEqual([]);
    await expect(toasts(page).filter({ hasText: "Planilha Exportada com Sucesso!" })).toHaveCount(0);
    await expect(page.locator("#modal-ticket-ux")).toBeHidden();
    // Sem planilha gerada, os passos da jornada não ficam "feito".
    expect((await instantaneo(page)).passos).toEqual(ESTADO_PREENCHIDO.passos);
    expect(escritas(amb).map(c => c.caminho)).toEqual(["/api/gerar-planilha", "/api/gerar-planilha"]);
  });

  test("validações antes de gerar: avisos exatos, foco no campo, sem requisição até o fim e geração com opcionais vazios", async ({ page }) => {
    const amb = await preparar(page);
    const botao = page.locator("#btn-gerar-planilha");
    await abrirTransporte(page);
    await botao.click();
    await esperarToast(page, "Pesquise e selecione o equipamento correto antes de gerar a transferência.");

    await buscar(page, "SN-TESTE-001");
    await abrirTransporte(page);
    await botao.click();
    await esperarToast(page, "Preencha o campo obrigatório “Nome do destinatário”.");
    expect(await page.evaluate(() => document.activeElement.id)).toBe("entrega-contato");

    await page.locator("#entrega-contato").fill("Destinatario Teste");
    await botao.click();
    await esperarToast(page, "Selecione uma unidade de destino para preencher automaticamente o CNPJ e o endereço de entrega.");
    expect(await page.evaluate(() => document.activeElement.id)).toBe("select-unidade-destino");

    await page.locator("#select-unidade-destino").selectOption("102");
    await botao.click();
    await esperarToast(page, "Preencha o campo obrigatório “E-mail do Destinatário” para gerar a planilha oficial.");
    expect(await page.evaluate(() => document.activeElement.id)).toBe("entrega-email");

    await page.locator("#entrega-email").fill("x");
    await page.locator("#entrega-telefone").fill("41900000001");
    await page.locator("#entrega-obs").fill("Entrega de teste");
    await botao.click();
    await esperarToast(page, "Corrija o formato do endereço de e-mail antes de gerar a planilha.");
    await expect(page.locator("#entrega-email")).toHaveAttribute("aria-invalid", "true");
    expect(await page.evaluate(() => document.activeElement.id)).toBe("entrega-email");

    await page.locator("#entrega-email").fill("destino.teste@exemplo.invalid");
    // Até aqui nenhuma requisição saiu.
    expect(planilhas(amb)).toHaveLength(0);
    expect(escritas(amb)).toHaveLength(0);

    // Celular e Observações da retirada e da entrega são opcionais: vazios, não bloqueiam a geração.
    await page.locator("#entrega-telefone").fill("");
    await page.locator("#entrega-obs").fill("");
    await abrirEtapaTransporte(page, 2);
    await page.locator("#retirada-telefone").fill("");
    await page.locator("#retirada-obs").fill("");
    await botao.click();
    await expect.poll(() => planilhas(amb).length).toBe(1);
  });

  test("textos de transporte e botão Transporte: liberados só com os dois endereços", async ({ page }) => {
    await preparar(page);
    await buscar(page, "SN-TESTE-001");
    await abrirTransporte(page);
    const botaoTransporte = page.locator("#btn-alterar-endereco");
    const botaoTexto = page.getByRole("button", { name: "Texto para Transporte" });
    await expect(botaoTransporte).toBeDisabled();

    await botaoTexto.click();
    await esperarToast(page, "Selecione o equipamento de origem e a unidade de destino para carregar os endereços.");
    await expect(page.locator("#modal-texto-transporte")).toBeHidden();
    expect(await page.evaluate(() => window.SimpressReact.transporte.montarTextoAlterarEndereco())).toEqual({
      aviso: "Selecione o equipamento de origem e a unidade de destino para carregar os endereços.",
    });

    await escolherUnidadeBeta(page);
    await expect(botaoTransporte).toBeEnabled();
    expect(await page.evaluate(() => window.SimpressReact.transporte.serialAlterarEndereco())).toBe("SN-TESTE-001");
    expect(await page.evaluate(() => window.SimpressReact.transporte.montarTextoAlterarEndereco())).toEqual({
      texto: "Prezados,\n\nSolicito alteração do endereço do equipamento da Unidade de Cidade Origem/PR para Cidade Beta/PR.",
    });
    const TEXTO_SOLICITACAO = "Prezados,\n\nSolicito o transporte do equipamento da unidade do Sebrae de Cidade Origem/PR para a unidade do Sebrae de Cidade Beta/PR\n\nO transporte dos equipamentos é previsto em edital e de responsabilidade da Simpress.\n\nEndereço para Retirada: Rua Origem, 100 - Centro, Cidade Origem/PR\nEndereço para Entrega: Rua Beta, 20 - Centro - Cidade Beta/PR - CEP 80000-002";
    expect(await page.evaluate(() => window.SimpressReact.transporte.montarTextoSolicitacaoTransporte())).toEqual({ texto: TEXTO_SOLICITACAO });

    await botaoTexto.click();
    await expect(page.locator("#modal-texto-transporte")).toBeVisible();
    await expect(page.locator("#textarea-texto-transporte")).toHaveValue(TEXTO_SOLICITACAO);
    await expect(page.locator("#textarea-texto-transporte")).toBeFocused();
  });

  test("banner da série e prévia: variantes pela ponte, regiões vivas reescritas a cada escrita e prévia síncrona", async ({ page }) => {
    await preparar(page);
    await buscar(page, "SN-TESTE-001");
    // Tudo no mesmo turno (page.evaluate): o DOM tem de estar final quando a ponte devolve o controle, sem esperar nada.
    const r = await page.evaluate(() => {
      const id = x => document.getElementById(x);
      const ponte = window.SimpressReact.transporte;
      const IDS_VIVOS = ["transfer-equipment-description", "cockpit-transport-preview-state"];
      const vivos = IDS_VIVOS.map(x => {
        const registros = [];
        const observador = new MutationObserver(lista => registros.push(...lista));
        observador.observe(id(x), { childList: true, characterData: true, subtree: true });
        return { x, observador, registros };
      });
      // Nós de texto acrescentados por região viva desde a última leitura (textContent = ... gera um por escrita, mesmo igual).
      const escritas = () => vivos.map(v => {
        v.registros.push(...v.observador.takeRecords());
        const n = v.registros.filter(registro => registro.addedNodes.length).length;
        v.registros.length = 0;
        return n;
      }).join("/");
      const ler = () => {
        const banner = id("transfer-equipment-banner");
        const alias = id("transfer-alias");
        return `${banner.dataset.state}|${banner.dataset.estado}|${id("transfer-serial").textContent}|${alias.textContent}|${alias.hidden}|${id("transfer-equipment-description").textContent}|${id("ck-passo-retirada-serie").textContent}`;
      };
      const resposta = {};
      escritas();
      const equipamentos = {
        completo: { serial: " ab-1 ", apelido: " Apelido X ", modelo: "Modelo M", tipo: "Tipo T", usuarios_logados: "usuario.a", nome_pessoa: "Pessoa Teste" },
        soSerie: { serial: "ab-2" },
        soModelo: { serial: "ab-3", modelo: "Só modelo", usuarios_logados: "u" },
        soNome: { serial: "ab-4", nome_pessoa: "N" },
      };
      ponte.atualizarResumoSerieTransferencia(equipamentos.completo);
      resposta.completo = [ler(), escritas()];
      ponte.atualizarResumoSerieTransferencia(equipamentos.completo);
      resposta.repetido = [ler(), escritas()];
      ponte.atualizarResumoSerieTransferencia(equipamentos.soSerie);
      resposta.soSerie = [ler(), escritas()];
      ponte.atualizarResumoSerieTransferencia(equipamentos.soModelo);
      resposta.soModelo = [ler(), escritas()];
      ponte.atualizarResumoSerieTransferencia(equipamentos.soNome);
      resposta.soNome = [ler(), escritas()];
      ponte.atualizarResumoSerieTransferencia(null);
      resposta.nenhum = [ler(), escritas()];

      // A prévia reescreve a região viva do estado a cada chamada, mesmo com o mesmo texto.
      ponte.atualizarPreviaTransporteCockpit();
      ponte.atualizarPreviaTransporteCockpit();
      resposta.previaDuas = escritas();

      // Digitar e preencher por código atualizam a prévia no mesmo turno.
      const obs = id("entrega-obs");
      const previa = () => `${id("cockpit-preview-notes").innerHTML}|${id("ck-previa-contagem-texto").textContent}|${id("ck-previa-contagem").dataset.status}`;
      obs.value = "Obs síncrona";
      obs.dispatchEvent(new Event("input", { bubbles: true }));
      resposta.digitar = [previa(), escritas()];
      obs.value = "";
      obs.dispatchEvent(new Event("input", { bubbles: true }));
      resposta.apagar = [previa(), escritas()];
      ponte.adicionarObsChamado("Texto extra");
      resposta.adicionar = [previa(), obs.value, escritas()];
      vivos.forEach(v => v.observador.disconnect());
      return resposta;
    });
    expect(r).toEqual({
      completo: ["selected|pronto|AB-1|Apelido X|false|Modelo M · Tipo T · Usuários logados: usuario.a · Nome: Pessoa Teste|AB-1", "1/0"],
      repetido: ["selected|pronto|AB-1|Apelido X|false|Modelo M · Tipo T · Usuários logados: usuario.a · Nome: Pessoa Teste|AB-1", "1/0"],
      soSerie: ["selected|pronto|AB-2||true|Equipamento pesquisado e selecionado.|AB-2", "1/0"],
      soModelo: ["selected|pronto|AB-3||true|Só modelo · Usuários logados: u|AB-3", "1/0"],
      soNome: ["selected|pronto|AB-4||true|Nome: N|AB-4", "1/0"],
      nenhum: ["empty|vazio|||true|Nenhum equipamento selecionado.|", "1/0"],
      previaDuas: "0/2",
      digitar: [`Obs síncrona|5/7 campos|alerta`, "0/1"],
      apagar: ["—|5/7 campos|alerta", "0/1"],
      adicionar: ["Texto extra|5/7 campos|alerta", "Texto extra", "0/1"],
    });
    // Abrir a aba Transporte relê o equipamento realmente selecionado e reescreve série, banner e descrição.
    await abrirTransporte(page);
    await expect(page.locator("#transfer-equipment-description")).toHaveText("Modelo de teste · Notebook");
    expect((await instantaneo(page)).banner).toBe(BANNER_SELECIONADO);
    expect((await instantaneo(page)).passoSerie).toBe("SN-TESTE-001#1");
  });

  test("Nova transferência: confirma antes de descartar e volta ao estado inicial", async ({ page }) => {
    await preparar(page);
    await fluxoCompleto(page);
    await escutarEventos(page);
    const caixa = page.locator("#modal-confirmar-acao");

    await page.locator("#btn-nova-transferencia").click();
    await expect(caixa).toBeVisible();
    await expect(caixa).toContainText("Descartar esta transferência?");
    await expect(page.locator("#mensagem-confirmar-acao")).toHaveText("Há dados preenchidos nesta transferência. Deseja descartar o rascunho e começar outra?");
    await expect(caixa.getByRole("button", { name: "Continuar editando" })).toBeVisible();
    await expect(caixa.getByRole("button", { name: "Descartar e começar outra" })).toBeVisible();

    // "Continuar editando": nada é descartado.
    await page.locator("#btn-confirmar-acao-cancelar").click();
    await expect(caixa).toBeHidden();
    await expect(page.locator("#card-serial")).toHaveText("SN-TESTE-001");
    await expect(page.locator("#entrega-contato")).toHaveValue("Destinatario Teste");
    expect(await eventos(page)).toEqual([]);

    // "Descartar e começar outra": limpa o formulário e volta ao estado inicial.
    await page.locator("#btn-nova-transferencia").click();
    await page.locator("#btn-confirmar-acao-ok").click();
    await esperarToast(page, "Formulário limpo. Pronto para uma nova busca.");
    await estadoEsperado(page, ESTADO_INICIAL);
    await expect(page.locator("#input-serial")).toHaveValue("");
    await expect(page.locator("#input-serial")).toBeFocused();
    await expect(page.locator("#select-unidade-destino")).toHaveValue("");
    await expect(page.locator("#tab-panel-retirada-entrega")).toBeHidden();
    await expect(page.locator("#entrega-cnpj")).toHaveText("");
    await expect(page.locator("#entrega-endereco")).toHaveText("");
    for (const campo of ["entrega-contato", "entrega-email", "entrega-telefone", "entrega-obs", "retirada-obs"]) {
      await expect(page.locator(`#${campo}`)).toHaveValue("");
    }
    expect(await eventos(page)).toEqual([{ tipo: "simpress:form-reset", chaves: [], serial: null }]);
  });
});
