const test = require("node:test");
const assert = require("node:assert/strict");
const { criarDashboardSebrae: createSebraeDashboard } = require("../../frontend/src/paineis/sebrae-dashboard/estado.ts");
const sebraeDashboardModel = require("../../frontend/src/comum/sebrae-dashboard-model.ts");
const { criarLojaAbas, criarLojaDestaques, criarIlhasDestaque, criarLojaCartoesDestaque, criarFinalizados } = require("../../frontend/src/paineis/sebrae-dashboard/lojas.ts");

// Número, aria-label e data-zero das sub-abas, selo de Destaques e resultado do filtro são desenhados pelo React (abas.tsx)
// a partir desta loja; os harnesses guardam a do teste em andamento (os testes do arquivo rodam um por vez).
let lojaAbasAtual = null;
const novaLojaAbas = () => (lojaAbasAtual = criarLojaAbas());
const abaTela = aba => lojaAbasAtual.ler().abas[aba];
const zero = aba => abaTela(aba).n === 0; // data-zero no botão
const contagem = aba => String(abaTela(aba).n); // texto de #sebrae-<aba>-contagem
const alertaDestaques = () => abaTela("destaques").n > 0; // data-status="alerta" em #sebrae-destaques-contagem
const resultadoFiltro = () => lojaAbasAtual.ler().resultado; // texto de #sebrae-filtro-resultado
// O anúncio de marcar/tirar e o resumo da aba Destaques são desenhados pelo React (destaques.tsx) a partir desta loja.
let lojaDestaquesAtual = null;
const novaLojaDestaques = () => (lojaDestaquesAtual = criarLojaDestaques());
const destaquesTela = () => lojaDestaquesAtual.ler();
// O botão, o conteúdo do selo e os cartões da aba Destaques são desenhados pelo React (ilhas-destaque.tsx); no Node só se prova a lógica
// pelas lojas da ponte: hosts registrados, retrato dos ligados, feedback do botão e a lista de cartões.
let ilhasAtual = null;
let lojaCartoesAtual = null;
let feedbackDestaque = {};
const novasIlhas = () => { feedbackDestaque = {}; return (ilhasAtual = criarIlhasDestaque()); };
// Faz o papel do React na aba: cada versão da loja vira um nó mínimo por cartão (data-sebrae-destaque-cartao) em #sebrae-destaques-lista,
// que é de onde a contagem e o filtro da aba Destaques leem (o conteúdo do cartão em si só se confere no e2e).
const novaLojaCartoes = () => {
  const loja = (lojaCartoesAtual = criarLojaCartoesDestaque());
  loja.assinar(() => {
    const lista = global.document.getElementById("sebrae-destaques-lista");
    lista.replaceChildren(...loja.ler().cartoes.map(({ numero }) => {
      const cartao = global.document.createElement("div");
      cartao.dataset.sebraeDestaqueCartao = numero;
      return cartao;
    }));
  });
  return loja;
};

// Os cartões de Finalizados são desenhados pelo React (finalizados.tsx): no Node a prova é dos DADOS, pela loja da ponte (`cartoesFinalizados`), e
// dos cliques, chamando os `ao...` da ponte (o que o onClick/onToggle do React faz). Este esqueleto faz só o papel do React na lista: um nó mínimo
// por cartão (li > details.sebrae-finalizado > summary + article), que é de onde a aba, o filtro, a paginação e "um aberto por vez" leem.
// O conteúdo do cartão (zonas, campos, selos, botões, foco) é conferido no e2e.
let finalizadosAtual = null;
const novosFinalizados = () => {
  const ponte = (finalizadosAtual = criarFinalizados());
  ponte.loja.assinar(() => {
    const doc = global.document;
    doc.getElementById("sebrae-finalizados-lista").replaceChildren(...ponte.loja.ler().cartoes.map(({ numero, resumo }) => {
      const li = doc.createElement("li");
      li.dataset.numero = numero;
      const detalhe = doc.createElement("details");
      detalhe.className = "sebrae-finalizado";
      detalhe.dataset.numero = numero;
      const sumario = doc.createElement("summary");
      sumario.className = "sebrae-finalizado__resumo";
      sumario.textContent = resumo;
      sumario.addEventListener("click", () => ponte.aoClicarResumo(detalhe));
      detalhe.addEventListener("toggle", () => ponte.aoAlternar(detalhe, numero));
      const artigo = doc.createElement("article");
      artigo.className = "sebrae-chamado sebrae-chamado--finalizado";
      artigo.dataset.numero = numero;
      detalhe.append(sumario, artigo);
      li.append(detalhe);
      return li;
    }));
  });
  return ponte;
};
const cartoesFinalizados = () => finalizadosAtual.loja.ler().cartoes;

const { formatarEncerramento, encerramentoParaCampo, payloadAtualizacao, payloadEdicoes, avisoOutraPessoa, avisoNomeDaDescricao, tituloAntigo, dadosAntigo, formatarAbertura, resumoLeituraAntigos, totalPreenchimentos,
  formatarTamanho, textoResultado, textoPulado, podeFinalizar, candidatosFinalizar, excluidosFinalizar, avisoExcluidosFinalizar, resultadoEnvioAtualizacao, resumoResultado, resumoInicio,
  lerRascunho, gravarRascunho, apagarRascunho, aplicarRascunho, camposFaltando } = sebraeDashboardModel;

test("window.SimpressSebraeDashboardModel publica tudo o que estado.ts tira do modelo (o app real lê de window, não do módulo)", () => {
  const ler = caminho => require("node:fs").readFileSync(require.resolve(caminho), "utf8");
  const nomesDe = (fonte, regex) => {
    const bloco = regex.exec(fonte);
    assert.ok(bloco, `achou ${regex}`);
    return bloco[1].split(",").map(nome => nome.trim()).filter(Boolean);
  };
  const usados = nomesDe(ler("../../frontend/src/paineis/sebrae-dashboard/estado.ts"), /const \{([^}]*)\} = context\.sebraeDashboardModel;/);
  const publicados = new Set(nomesDe(ler("../../frontend/src/comum/sebrae-dashboard-model.ts"), /window\.SimpressSebraeDashboardModel = Object\.freeze\(\{([^}]*)\}\);/));
  assert.deepEqual(usados.filter(nome => !publicados.has(nome)), [], "faltam em window.SimpressSebraeDashboardModel");
});

test("camposFaltando lista A, Status em FINALIZADO, J, a DT ENCERRAMENTO (R) e a descrição que faltam para finalizar", () => {
  const completo = { A: "CLIENTE", D: "FINALIZADO", J: "INCIDENTE", R: "2026-10-28T10:10" };
  assert.deepEqual(camposFaltando(completo, "Troquei o teclado."), []);
  assert.deepEqual(camposFaltando({ ...completo, R: "28/10/2026 10:10" }, "ok"), [], "R gravado no Dashboard vale");
  assert.deepEqual(camposFaltando({ ...completo, D: "EM ABERTO" }, "ok"), ["Status (D) em FINALIZADO (está EM ABERTO)"]);
  assert.deepEqual(camposFaltando({ ...completo, D: "" }, "ok"), ["Status (D) em FINALIZADO"]);
  // regra de 24/11/2026: sem R digitado não finaliza (nunca a hora atual)
  assert.deepEqual(camposFaltando({ ...completo, R: "  " }, "ok"), ["DT ENCERRAMENTO (R)"]);
  assert.deepEqual(camposFaltando({ ...completo, R: "28/10/2026" }, "ok"), ["DT ENCERRAMENTO (R)"], "R antigo só com a data: a coluna R só é gravada com a hora");
  assert.deepEqual(camposFaltando({ ...completo, R: "28/10" }, "ok"), ["DT ENCERRAMENTO (R)"]);
  assert.deepEqual(camposFaltando(completo, "   "), ["Descrição para Finalizar o Chamado"]);
  assert.deepEqual(camposFaltando(undefined, ""), ["Responsável (A)", "Status (D) em FINALIZADO", "Tipo do chamado (J)", "DT ENCERRAMENTO (R)", "Descrição para Finalizar o Chamado"]);
});

test("converte o campo de data e hora para dd/MM/aaaa HH:mm e ignora valor inválido", () => {
  assert.equal(formatarEncerramento("2026-10-28T14:30"), "28/10/2026 14:30");
  assert.equal(formatarEncerramento(""), "");
  assert.equal(formatarEncerramento("ontem"), "");
});

test("a atualização leva todos os chamados novos, com vazios em branco e a data formatada", () => {
  const formulario = [{ numero: "UTIC-2026-1" }, { numero: "UTIC-2026-2" }, { numero: "UTIC-2026-3" }];
  const valores = {
    "UTIC-2026-1": { A: "CLIENTE", D: "FINALIZADO", J: "INCIDENTE", R: "2026-10-28T09:05", S: "ok" },
    "UTIC-2026-2": { B: "REDE" },
  };
  assert.deepEqual(payloadAtualizacao(formulario, valores), [
    { numero: "UTIC-2026-1", A: "CLIENTE", B: "", D: "FINALIZADO", J: "INCIDENTE", R: "28/10/2026 09:05", S: "ok" },
    { numero: "UTIC-2026-2", A: "", B: "REDE", D: "", J: "", R: "", S: "" },
    { numero: "UTIC-2026-3", A: "", B: "", D: "", J: "", R: "", S: "" },
  ]);
  assert.deepEqual(payloadAtualizacao([], valores), []);
});

test("a data guardada no Dashboard volta para o campo de data e hora", () => {
  assert.equal(encerramentoParaCampo("28/10/2026 14:30"), "2026-10-28T14:30");
  assert.equal(encerramentoParaCampo("28/10/2026"), "", "só a data: nenhuma hora inventada (nunca T00:00)");
  assert.equal(encerramentoParaCampo(""), "");
  for (const impossivel of ["31/11/2026 10:00", "1/11/2026 9:05", "05/11/2026 25:00", "05/11/2026 10:60", "05/11/1999 10:00"]) {
    assert.equal(encerramentoParaCampo(impossivel), "", impossivel + ": o servidor recusaria, o campo fica editável");
  }
});

test("a atualização dos antigos leva só os campos mudados e nunca em branco", () => {
  const abertos = [
    { numero: "UTIC-2026-1", valores: { A: "CLIENTE", B: "", D: "EM ABERTO", J: "INCIDENTE", R: "", S: "" } },
    { numero: "UTIC-2026-2", valores: { A: "", B: "", D: "", J: "", R: "", S: "" } },
    { numero: "UTIC-2026-3", valores: { A: "CLIENTE", D: "EM ABERTO", J: "INCIDENTE" } },
  ];
  const edicoes = {
    "UTIC-2026-1": { A: "CLIENTE", B: "REDE", D: "FINALIZADO", R: "2026-10-28T09:05", S: "" },
    "UTIC-2026-2": { A: "", D: "  " },
    "UTIC-2026-3": { A: "CLIENTE" },
  };
  assert.deepEqual(payloadEdicoes(abertos, edicoes), [
    { numero: "UTIC-2026-1", B: "REDE", D: "FINALIZADO", R: "28/10/2026 09:05" },
  ]);
  assert.deepEqual(payloadEdicoes(abertos, {}), []);
});

// ---- Título (G) editável (11/2026): só chega à coluna G da cópia do Dashboard; o SoftExpert acha o chamado pelo número ----

test("Título (G) do antigo: vai no payload só se digitado, não vazio e diferente do que o Dashboard já tem; o limite é de 300", () => {
  const abertos = [
    { numero: "UTIC-2026-1", titulo: "Teclado sem resposta", valores: { A: "CLIENTE", D: "EM ABERTO" } },
    { numero: "UTIC-2026-2", titulo: "", valores: { A: "CLIENTE", D: "EM ABERTO" } },
  ];
  assert.deepEqual(payloadEdicoes(abertos, { "UTIC-2026-1": { G: "  Teclado sem resposta, trocado  " }, "UTIC-2026-2": { G: "Título novo" } }), [
    { numero: "UTIC-2026-1", G: "Teclado sem resposta, trocado" },
    { numero: "UTIC-2026-2", G: "Título novo" },
  ]);
  assert.deepEqual(payloadEdicoes(abertos, { "UTIC-2026-1": { G: "Teclado sem resposta" }, "UTIC-2026-2": { G: "   " } }), [], "igual ao Dashboard ou em branco: nada vai (em branco nunca apaga)");
  assert.deepEqual(payloadEdicoes(abertos, { "UTIC-2026-1": { G: "Novo", B: "REDE" } }), [{ numero: "UTIC-2026-1", G: "Novo", B: "REDE" }]);
  assert.equal(sebraeDashboardModel.MAX_TITULO, 300);
});

test("Título (G) do novo: linhaChamado só leva G quando há texto digitado, e G não entra nos campos manuais", () => {
  const item = { numero: "UTIC-2026-1378", linha: { G: "Computador travando" } };
  assert.deepEqual(sebraeDashboardModel.linhaChamado(item, { A: "CLIENTE" }), { numero: "UTIC-2026-1378", A: "CLIENTE", B: "", D: "", J: "", R: "", S: "" });
  assert.deepEqual(sebraeDashboardModel.linhaChamado(item, { A: "CLIENTE", G: "   " }), { numero: "UTIC-2026-1378", A: "CLIENTE", B: "", D: "", J: "", R: "", S: "" });
  assert.deepEqual(sebraeDashboardModel.linhaChamado(item, { G: " Computador travando na recepção " }),
    { numero: "UTIC-2026-1378", A: "", B: "", D: "", J: "", R: "", S: "", G: "Computador travando na recepção" });
  assert.deepEqual(payloadAtualizacao([item], { [item.numero]: { G: "Outro" } })[0].G, "Outro");
  assert.equal("G" in payloadAtualizacao([item], {})[0], false);
});

test("rascunho: G aceita até 300 caracteres e os campos manuais continuam limitados a 80", () => {
  const disco = armazenamentoFalso({
    "simpress:sebrae-rascunho": JSON.stringify({ importado_em: "x", valores: {
      "UTIC-2026-7": { G: "t".repeat(300), B: "x".repeat(80) }, "UTIC-2026-8": { G: "t".repeat(301), B: "x".repeat(81), A: "CLIENTE" } },
    edicoes: {} }),
  });
  assert.deepEqual(lerRascunho(disco, "x").valores, { "UTIC-2026-7": { G: "t".repeat(300), B: "x".repeat(80) }, "UTIC-2026-8": { A: "CLIENTE" } });
});

test("formatarAbertura: Habilitada em vira dd/mm/aaaa hh:mm sem segundos; sem data lida, traço", () => {
  assert.equal(formatarAbertura("26/10/2026, 12:42:09"), "26/10/2026 12:42");
  assert.equal(formatarAbertura("2026-10-05 09:12"), "05/10/2026 09:12");
  assert.equal(formatarAbertura("2026-10-05T09:12:30"), "05/10/2026 09:12");
  assert.equal(formatarAbertura("01/10/2026 08:00"), "01/10/2026 08:00");
  assert.equal(formatarAbertura("1/10/2026 8:05"), "01/10/2026 08:05");
  assert.equal(formatarAbertura("26/10/2026"), "26/10/2026");
  assert.equal(formatarAbertura("ontem às 10:30:15"), "ontem às 10:30");
  assert.equal(formatarAbertura(""), "—");
  assert.equal(formatarAbertura(undefined), "—");
  assert.equal(formatarAbertura("   "), "—");
  assert.equal(dadosAntigo({ leitura_softexpert: { habilitada_em: "26/10/2026, 12:42:09" } }).abertura, "26/10/2026, 12:42:09");
  // sem leitura, cai na coluna P (item.abertura); a leitura tem prioridade
  assert.equal(dadosAntigo({ abertura: "20/10/2026 09:15" }).abertura, "20/10/2026 09:15");
  assert.equal(dadosAntigo({ abertura: "20/10/2026 09:15", leitura_softexpert: { habilitada_em: "26/10/2026, 12:42:09" } }).abertura, "26/10/2026, 12:42:09");
  assert.equal(dadosAntigo({ abertura: "20/10/2026 09:15", leitura_softexpert: { habilitada_em: "" } }).abertura, "20/10/2026 09:15");
  assert.equal(dadosAntigo({}).abertura, "");
});

test("dadosAntigo: a descrição editada no lápis (H) vence a do Dashboard e a da leitura", () => {
  const leitura = { titulo: "T", solicitante: "S", descricao: "Da leitura.", atendimento: "", habilitada_em: "" };
  const editada = { softexpert: { descricao_editada: "Editada no site." }, descricao: "Do Dashboard.", leitura_softexpert: leitura };
  assert.equal(dadosAntigo(editada).descricao, "Editada no site.");
  assert.equal(dadosAntigo({ ...editada, softexpert: { descricao_editada: "" } }).descricao, "Do Dashboard.");
  assert.equal(dadosAntigo({ ...editada, softexpert: {}, descricao: "" }).descricao, "Da leitura.");
});

test("chamado antigo sem UTIC mostra o texto da coluna C e a linha; o botão conta os preenchimentos", () => {
  assert.equal(tituloAntigo({ numero: "linha:27", chamado: "Sem chamado" }), "Sem chamado (linha 27)");
  assert.equal(tituloAntigo({ numero: "linha:28", chamado: "" }), "Sem chamado (linha 28)");
  assert.equal(tituloAntigo({ numero: "UTIC-2026-1", chamado: "27371 / UTIC-2026-1" }), "27371 / UTIC-2026-1");
  assert.equal(tituloAntigo({ numero: "UTIC-2026-2" }), "UTIC-2026-2");
  assert.equal(totalPreenchimentos([{ automaticos_sugeridos: { K: "ABC" } }, { automaticos_sugeridos: {} }, {}]), 1);
  assert.equal(totalPreenchimentos(undefined), 0);
});

test("dadosAntigo: o Dashboard manda; título e solicitante vazios usam a leitura do SoftExpert", () => {
  const leitura = { titulo: " Monitor sem imagem ", solicitante: "Bruna", descricao: "Sem imagem.", atendimento: "", habilitada_em: "20/10/2026 09:15" };
  assert.deepEqual(dadosAntigo({ titulo: "", usuario: "", leitura_softexpert: leitura }),
    { lido: true, naoEncontrado: false, titulo: "Monitor sem imagem", solicitante: "Bruna", descricao: "Sem imagem.", atendimento: "", abertura: "20/10/2026 09:15" });
  const comDashboard = dadosAntigo({ titulo: "Do Dashboard", usuario: "Camila", leitura_softexpert: leitura });
  assert.equal(comDashboard.titulo, "Do Dashboard");
  assert.equal(comDashboard.solicitante, "Camila");
  assert.deepEqual(dadosAntigo({ titulo: "T", usuario: "U", leitura_softexpert: null }),
    { lido: false, naoEncontrado: false, titulo: "T", solicitante: "U", descricao: "", atendimento: "", abertura: "" });
  // 08/11/2026: não encontrado na última leitura (ex.: finalizado por outro técnico) só vale sem leitura no cache.
  assert.equal(dadosAntigo({ nao_encontrado_softexpert: true, leitura_softexpert: null }).naoEncontrado, true);
  assert.equal(dadosAntigo({ nao_encontrado_softexpert: true, leitura_softexpert: leitura }).naoEncontrado, false);
  // 05/11/2026: sem leitura, a descrição vem da coluna H do Dashboard (item.descricao); com leitura, o Dashboard ainda manda.
  assert.equal(dadosAntigo({ titulo: "T", usuario: "U", descricao: "Falha no teclado.", leitura_softexpert: null }).descricao, "Falha no teclado.");
  assert.equal(dadosAntigo({ titulo: "T", usuario: "U", descricao: "Da planilha.", leitura_softexpert: leitura }).descricao, "Da planilha.");
});

test("resumoLeituraAntigos: andamento com X de Y, resultado completo e interrompido", () => {
  assert.match(resumoLeituraAntigos(null, true), /^Lendo chamados antigos no SoftExpert… Para parar, use Cancelar execução\.$/);
  const parcial = { em: "novo", total: 5, lidos: ["a", "b"], falhas: { c: "x" } };
  assert.match(resumoLeituraAntigos(parcial, true, "", "velho"), /… 3 de 5\./);
  assert.doesNotMatch(resumoLeituraAntigos(parcial, true, "", "novo"), /de 5/); // resultado da execução anterior não é andamento
  const feito = { concluido: true, lidos: ["a"], falhas: {}, sem_utic: 2, ja_lidos: 3 };
  assert.equal(resumoLeituraAntigos(feito, false, "28/10/2026 10:40"),
    "Leitura dos antigos de 28/10/2026 10:40: 1 lido(s), 0 com falha, 3 já lido(s) antes, 2 sem UTIC (não dá para ler).");
  assert.equal(resumoLeituraAntigos({ ...feito, concluido: false, ja_lidos: 0, sem_utic: 0 }, false),
    "Leitura dos antigos interrompida: 1 lido(s), 0 com falha. Ler de novo continua de onde parou.");
  assert.equal(resumoLeituraAntigos(null, false), "");
});

test("resumoLeituraAntigos: conferência de um chamado só", () => {
  const um = { numero: "UTIC-2026-0099", em: "novo", concluido: true, lidos: [], falhas: {}, nao_encontrados: [] };
  assert.equal(resumoLeituraAntigos(um, true, "", "velho"), "Conferindo UTIC-2026-0099 no SoftExpert… Para parar, use Cancelar execução.");
  assert.equal(resumoLeituraAntigos({ ...um, lidos: ["UTIC-2026-0099"] }, false), "Conferência de UTIC-2026-0099: encontrado no SoftExpert e lido de novo.");
  assert.match(resumoLeituraAntigos({ ...um, nao_encontrados: ["UTIC-2026-0099"], falhas: { "UTIC-2026-0099": "x" } }, false, "27/11/2026 10:00"),
    /^Conferência de UTIC-2026-0099 de 27\/11\/2026 10:00: não encontrado no SoftExpert\./);
  assert.equal(resumoLeituraAntigos({ ...um, falhas: { "UTIC-2026-0099": "RuntimeError" } }, false), "Conferência de UTIC-2026-0099: não foi possível ler (RuntimeError).");
  assert.equal(resumoLeituraAntigos({ ...um, concluido: false }, false), "Conferência de UTIC-2026-0099 interrompida.");
});

test("avisos de nome: mais de uma pessoa na descrição não preenche; uma só liga pelo nome citado", () => {
  assert.match(avisoOutraPessoa({ outra_pessoa: "Ícaro Gabriel Duarte Campos" }), /mais de uma pessoa \(Ícaro Gabriel Duarte Campos/);
  assert.equal(avisoOutraPessoa({}), "");
  assert.match(avisoNomeDaDescricao({ nome_da_descricao: "Daniel Krugel" }), /nome citado na descrição \(Daniel Krugel\)/);
  assert.equal(avisoNomeDaDescricao({}), "");
});

test("o botão Finalizar no SoftExpert exige descrição, nenhuma rotina rodando e chamado ainda não finalizado", () => {
  assert.equal(podeFinalizar("Troquei o teclado.", null, false), true);
  assert.equal(podeFinalizar("   ", null, false), false);
  assert.equal(podeFinalizar("", null, false), false);
  assert.equal(podeFinalizar("Texto", null, true), false);
  assert.equal(podeFinalizar("Texto", { status: "ok" }, false), false);
  assert.equal(podeFinalizar("Texto", { status: "ja_finalizado" }, false), true); // dado antigo: o backend só bloqueia "ok"
  assert.equal(podeFinalizar("Texto", { status: "nao_encontrado" }, false), true); // pode tentar de novo
  assert.equal(podeFinalizar("Texto", { status: "erro" }, false), true); // erro pode tentar de novo
});

test("Atualizar Dashboard só anuncia o que será finalizado: D virando FINALIZADO, UTIC, com descrição", () => {
  const abertos = [
    { numero: "UTIC-2026-1", valores: { D: "EM ABERTO" } },
    { numero: "UTIC-2026-2", valores: { D: "EM ABERTO" } },
    { numero: "UTIC-2026-3", valores: { D: "FINALIZADO" } },
    { numero: "linha:27", valores: { D: "EM ABERTO" } },
  ];
  const edicoes = { "UTIC-2026-1": { D: "FINALIZADO" }, "UTIC-2026-2": { D: "FINALIZADO" }, "UTIC-2026-3": { D: "FINALIZADO" }, "linha:27": { D: "FINALIZADO" } };
  const soft = { "UTIC-2026-1": { descricao: "Feito." }, "UTIC-2026-2": { descricao: " " }, "UTIC-2026-3": { descricao: "Feito." } };
  assert.deepEqual(candidatosFinalizar(abertos, edicoes, soft), ["UTIC-2026-1"]);
  assert.deepEqual(candidatosFinalizar(abertos, edicoes, {}), []);
  assert.deepEqual(candidatosFinalizar(abertos, {}, soft), []);
});

test("Atualizar Dashboard também anuncia chamados novos com D FINALIZADO, UTIC e descrição", () => {
  const formulario = [{ numero: "UTIC-2026-10" }, { numero: "UTIC-2026-11" }, { numero: "UTIC-2026-12" }];
  const valores = { "UTIC-2026-10": { D: "FINALIZADO" }, "UTIC-2026-11": { D: "FINALIZADO" }, "UTIC-2026-12": { D: "EM ABERTO" } };
  const soft = { "UTIC-2026-10": { descricao: "Feito." }, "UTIC-2026-11": { descricao: " " }, "UTIC-2026-12": { descricao: "Feito." } };
  assert.deepEqual(candidatosFinalizar([], {}, soft, formulario, valores), ["UTIC-2026-10"]);
  assert.deepEqual(candidatosFinalizar([], {}, {}, formulario, valores), []);
});

test("excluidosFinalizar lista cada FINALIZADO que não será finalizado, com o motivo, e é o complemento de candidatosFinalizar", () => {
  const abertos = [
    { numero: "UTIC-2026-1", valores: { D: "EM ABERTO" } },
    { numero: "UTIC-2026-2", valores: { D: "EM ABERTO" } },
    { numero: "UTIC-2026-3", valores: { D: "EM ABERTO" } },
    { numero: "linha:27", valores: { D: "EM ABERTO" } },
    { numero: "UTIC-2026-4", valores: { D: "EM ABERTO" } },
  ];
  const edicoes = Object.fromEntries(abertos.map(a => [a.numero, { D: "FINALIZADO" }]).filter(([n]) => n !== "UTIC-2026-4"));
  const soft = {
    "UTIC-2026-1": { descricao: "Feito." },
    "UTIC-2026-2": { descricao: " " },
    "UTIC-2026-3": { descricao: "Feito.", finalizacao: { status: "ok" } },
    "UTIC-2026-4": { descricao: "" },
  };
  assert.deepEqual(excluidosFinalizar(abertos, edicoes, soft), [
    { numero: "UTIC-2026-2", motivo: "sem_descricao" },
    { numero: "UTIC-2026-3", motivo: "ja_finalizado" },
    { numero: "linha:27", motivo: "sem_numero" },
  ]);
  // UTIC-2026-4 não foi marcado FINALIZADO: nem candidato nem excluído
  assert.deepEqual(candidatosFinalizar(abertos, edicoes, soft), ["UTIC-2026-1"]);
  assert.deepEqual(excluidosFinalizar(abertos, {}, soft), []);
  assert.deepEqual(excluidosFinalizar([], {}, {}), []);
});

test("excluidosFinalizar cobre os chamados novos do formulário e não repete o mesmo número", () => {
  const formulario = [{ numero: "UTIC-2026-10" }, { numero: "UTIC-2026-11" }, { numero: "UTIC-2026-12" }];
  const valores = { "UTIC-2026-10": { D: "FINALIZADO" }, "UTIC-2026-11": { D: "FINALIZADO" }, "UTIC-2026-12": { D: "EM ABERTO" } };
  const soft = { "UTIC-2026-10": { descricao: "Feito." }, "UTIC-2026-11": { descricao: " " } };
  assert.deepEqual(excluidosFinalizar([], {}, soft, formulario, valores), [{ numero: "UTIC-2026-11", motivo: "sem_descricao" }]);
  // mesmo número como aberto e como novo: aparece uma vez
  const abertos = [{ numero: "UTIC-2026-11", valores: { D: "EM ABERTO" } }];
  const dobrado = excluidosFinalizar(abertos, { "UTIC-2026-11": { D: "FINALIZADO" } }, soft, formulario, valores);
  assert.deepEqual(dobrado, [{ numero: "UTIC-2026-11", motivo: "sem_descricao" }]);
});

test("avisoExcluidosFinalizar monta a frase visível e fica vazio sem exclusões", () => {
  assert.equal(avisoExcluidosFinalizar([]), "");
  assert.equal(avisoExcluidosFinalizar(undefined), "");
  assert.equal(avisoExcluidosFinalizar([{ numero: "UTIC-2026-0617", motivo: "sem_descricao" }]),
    "Não serão finalizados no SoftExpert: UTIC-2026-0617 (sem descrição para finalizar).");
  assert.equal(avisoExcluidosFinalizar([{ numero: "UTIC-2026-1", motivo: "ja_finalizado" }, { numero: "linha:27", motivo: "sem_numero" }]),
    "Não serão finalizados no SoftExpert: UTIC-2026-1 (já finalizado no SoftExpert); linha:27 (sem número UTIC).");
});

test("resultadoEnvioAtualizacao diz o que o servidor fez: fechar, enviar iniciado, enviar não iniciado ou nada pedido", () => {
  assert.deepEqual(resultadoEnvioAtualizacao({ fechar: { iniciado: true }, enviar: { iniciado: false, motivo: "a rotina fechar já envia ao SharePoint" } }),
    { texto: "Dashboard atualizado. Finalizando no SoftExpert; o envio ao SharePoint só acontece se algum chamado for finalizado.", tipo: "success" });
  // o arquivo baixado sai sem D e R dos que vão à fechar: o status diz quais entram só depois da confirmação
  assert.deepEqual(resultadoEnvioAtualizacao({ fechar: { iniciado: true, numeros: ["UTIC-2026-1", "UTIC-2026-2"] } }),
    { texto: "Dashboard atualizado. Finalizando no SoftExpert; o envio ao SharePoint só acontece se algum chamado for finalizado. D e R de UTIC-2026-1, UTIC-2026-2 entram no Dashboard só depois da confirmação do SoftExpert.", tipo: "success" });
  assert.deepEqual(resultadoEnvioAtualizacao({ fechar: { iniciado: false }, enviar: { iniciado: true, motivo: "" } }),
    { texto: "Dashboard atualizado. Enviando ao SharePoint…", tipo: "success" });
  assert.deepEqual(resultadoEnvioAtualizacao({ enviar: { iniciado: false, motivo: "Já há uma rotina em andamento." } }),
    { texto: "Dashboard atualizado, mas não foi enviado ao SharePoint: Já há uma rotina em andamento. Use Enviar ao SharePoint.", tipo: "warning" });
  assert.deepEqual(resultadoEnvioAtualizacao({ enviar: { iniciado: false, motivo: "sem ponto final" } }),
    { texto: "Dashboard atualizado, mas não foi enviado ao SharePoint: sem ponto final. Use Enviar ao SharePoint.", tipo: "warning" });
  // servidor antigo (sem o campo) ou envio não pedido: comportamento anterior
  const antigo = { texto: "Dashboard atualizado. Use Enviar ao SharePoint para sobrepor o arquivo.", tipo: "success" };
  assert.deepEqual(resultadoEnvioAtualizacao({}), antigo);
  assert.deepEqual(resultadoEnvioAtualizacao({ enviar: { iniciado: false, motivo: "" } }), antigo);
  assert.deepEqual(resultadoEnvioAtualizacao(undefined), antigo);
});

test("textos de resultado e de chamado pulado ficam em português", () => {
  assert.equal(textoResultado({ status: "ok", encerrado_em: "28/10/2026 10:10" }), "Finalizado no SoftExpert (encerrado em 28/10/2026 10:10)");
  assert.equal(textoResultado({ status: "ja_finalizado" }), "Já estava finalizado no SoftExpert");
  assert.equal(textoResultado(undefined), "Sem resultado");
  assert.equal(textoResultado({ status: "erro", mensagem: "o formulário não abriu" }), "Erro ao finalizar: o formulário não abriu. O Dashboard não foi marcado como finalizado.");
  assert.equal(textoResultado({ status: "sem_descricao" }), "Sem descrição para finalizar. O Dashboard não foi marcado como finalizado.");
  assert.equal(textoResultado({ status: "nao_encontrado", mensagem: "UTIC-2026-4 não está na central de tarefas" }),
    "Não encontrado na central de tarefas: UTIC-2026-4 não está na central de tarefas. O Dashboard não foi marcado como finalizado.");
  assert.equal(textoResultado({ status: "nao_encontrado" }), "Não encontrado na central de tarefas. O Dashboard não foi marcado como finalizado.");
  assert.equal(textoResultado({ status: "finalizado_outro_tecnico", encerrado_em: "12/11/2026 09:30" }),
    "Finalizado por outro técnico (confirmado por você): Dashboard atualizado com a DT ENCERRAMENTO informada (encerrado em 12/11/2026 09:30)");
  assert.deepEqual(sebraeDashboardModel.STATUS_DESFEITOS, ["ok", "finalizado_outro_tecnico"]);
  assert.equal(textoPulado({ numero: "UTIC-2026-9", motivo: "sem_descricao" }), "UTIC-2026-9: não será finalizado no SoftExpert (sem descrição para finalizar).");
  assert.match(textoPulado({ numero: "UTIC-2026-8", motivo: "ja_finalizado" }), /já finalizado no SoftExpert/);
  assert.match(textoPulado({ numero: "linha:3", motivo: "sem_numero" }), /sem número UTIC/);
  assert.equal(textoPulado({ numero: "UTIC-2026-7", motivo: "sem_encerramento" }), "UTIC-2026-7: não será finalizado no SoftExpert (sem DT ENCERRAMENTO (R)).");
  assert.equal(textoResultado({ status: "sem_encerramento" }), "Sem DT ENCERRAMENTO (R). O Dashboard não foi marcado como finalizado.");
  // sem_pdf: pulado sem clicar; rótulo, mensagem do backend (MENSAGEM_SEM_PDF) e contagem no resumo. Sem o aviso "Dashboard não
  // foi marcado como finalizado": sem_pdf só existe com o D já FINALIZADO no Dashboard.
  const MENSAGEM_SEM_PDF = "Remoção de acesso ou desligamento sem o PDF anexado: anexe o PDF no chamado e peça de novo; nada foi aberto no SoftExpert.";
  assert.equal(textoResultado({ status: "sem_pdf", mensagem: MENSAGEM_SEM_PDF }), `Sem PDF: ${MENSAGEM_SEM_PDF}`);
  assert.equal(textoResultado({ status: "sem_pdf" }), "Sem PDF");
  assert.equal(sebraeDashboardModel.MOTIVOS_PULADO.sem_pdf, undefined);
  assert.equal(resumoResultado({ resultados: [{ status: "sem_pdf" }, { status: "sem_pdf" }, { status: "ok" }] }), "Finalização no SoftExpert terminada: 1 finalizado(s), 2 sem PDF.");
});

test("resumos do início e do fim da finalização em massa contam cada resultado", () => {
  assert.equal(resumoInicio({ iniciado: true, numeros: ["a", "b"], pulados: [{ numero: "c" }] }), "Finalizando 2 chamado(s) no SoftExpert… 1 pulado(s).");
  assert.equal(resumoInicio({ iniciado: false, motivo: "sem descrição", pulados: [] }), "Nenhum chamado foi finalizado no SoftExpert: sem descrição");
  // adiados (foram à cópia sem D e R) e a fechar não começou: o Dashboard ficou sem FINALIZADO
  assert.equal(resumoInicio({ iniciado: false, motivo: "Já há uma rotina em execução. Aguarde terminar.", pulados: [], adiados: ["a"] }),
    "Nenhum chamado foi finalizado no SoftExpert: Já há uma rotina em execução. Aguarde terminar. O Dashboard não foi marcado como finalizado.");
  const resultado = { resultados: [{ status: "ok" }, { status: "ok" }, { status: "ja_finalizado" }, { status: "erro" }, { status: "nao_encontrado" }, { status: "sem_descricao" }] };
  assert.equal(resumoResultado(resultado), "Finalização no SoftExpert terminada: 2 finalizado(s), 1 já finalizado(s), 1 com erro, 1 não encontrado(s), 1 sem descrição.");
  assert.equal(resumoResultado({ resultados: [], cancelado: true }), "Finalização cancelada. O Dashboard não foi marcado como finalizado.");
  // Revisão (04/12/2026): interrompida depois de gravar D/R na cópia local, a tela diz isso e que falta "Enviar ao SharePoint".
  const copia = "A cópia local já tem o FINALIZADO dos chamados finalizados; falta Enviar ao SharePoint.";
  assert.equal(resumoResultado({ resultados: [], cancelado: true, copia_local_sem_envio: copia }), `Finalização cancelada. ${copia}`);
  assert.equal(resumoResultado({ resultados: [], copia_local_sem_envio: copia }), `Finalização interrompida. ${copia}`);
  assert.equal(resumoResultado({ resultados: [{ status: "erro" }], cancelado: true, copia_local_sem_envio: copia }), `Finalização cancelada: 1 com erro. ${copia}`);
  assert.match(resumoResultado({ resultados: [{ status: "ok" }, { status: "finalizado_outro_tecnico" }, { status: "finalizado_outro_tecnico" }] }), /2 finalizado\(s\) por outro técnico/);
  // incerto (Finalizar clicado sem confirmação) e sem_encerramento entram no resumo; antes viravam "terminada: ."
  assert.equal(resumoResultado({ resultados: [{ status: "incerto" }, { status: "sem_encerramento" }] }),
    "Finalização no SoftExpert terminada: 1 incerto(s): confira no SoftExpert, 1 sem DT ENCERRAMENTO (R).");
  assert.equal(textoResultado({ status: "incerto", mensagem: "Confira no SoftExpert; o site não clica de novo." }),
    "Finalizar clicado, resultado não confirmado: Confira no SoftExpert; o site não clica de novo. O Dashboard não foi marcado como finalizado.");
  assert.equal(textoResultado({ status: "erro" }), "Erro ao finalizar. O Dashboard não foi marcado como finalizado.");
  assert.ok(podeFinalizar("feito", { status: "incerto" }, false)); // pedir de novo só confere a central
  // PDF já enviado num pedido anterior: a tela diz que não foi enviado de novo, também no "ok"
  assert.equal(textoResultado({ status: "ok", encerrado_em: "28/10/2026 10:10", pdf_nao_reenviado: true }),
    "Finalizado no SoftExpert (encerrado em 28/10/2026 10:10). O PDF já tinha sido enviado num pedido anterior e não foi enviado de novo; confira o anexo no SoftExpert.");
});

test("tamanho do PDF aparece em B, KB ou MB", () => {
  assert.equal(formatarTamanho(512), "512 B");
  assert.equal(formatarTamanho(2048), "2 KB");
  assert.equal(formatarTamanho(1572864), "1,5 MB");
});

// ---- Rascunho automático das seleções ----

function armazenamentoFalso(inicial = {}) {
  const dados = { ...inicial };
  return { dados, get length() { return Object.keys(dados).length; }, key: i => Object.keys(dados)[i] ?? null, getItem: k => (k in dados ? dados[k] : null), setItem: (k, v) => { dados[k] = String(v); }, removeItem: k => { delete dados[k]; } };
}

test("rascunho mantém UTIC estável após reimportação", () => {
  const disco = armazenamentoFalso();
  const valores = { "UTIC-2026-7": { A: "CLIENTE", J: "INCIDENTE" } };
  const edicoes = { "UTIC-2026-1": { D: "FINALIZADO", R: "2026-10-28T09:05" } };
  assert.equal(gravarRascunho(disco, "2026-10-28T10:00", valores, edicoes), true);
  const lido = lerRascunho(disco, "2026-10-28T10:00");
  assert.deepEqual(lido.valores, valores);
  assert.deepEqual(lido.edicoes, edicoes);
  assert.deepEqual(lerRascunho(disco, "2026-10-29T08:00").valores, valores);
  assert.deepEqual(lerRascunho(disco, "").edicoes, {});
  apagarRascunho(disco);
  assert.deepEqual(lerRascunho(disco, "2026-10-28T10:00").valores, {});
});

test("rascunho não quebra com armazenamento ausente, que lança erro ou com texto corrompido", () => {
  const quebrado = { getItem() { throw new Error("bloqueado"); }, setItem() { throw new Error("cheio"); }, removeItem() { throw new Error("bloqueado"); } };
  assert.equal(gravarRascunho(quebrado, "x", {}, {}), false);
  assert.equal(gravarRascunho(null, "x", {}, {}), false);
  assert.deepEqual(lerRascunho(quebrado, "x").valores, {});
  assert.deepEqual(lerRascunho(null, "x").edicoes, {});
  apagarRascunho(quebrado);
  assert.deepEqual(lerRascunho(armazenamentoFalso({ "simpress:sebrae-rascunho": "{nao e json" }), "x").valores, {});
});

test("rascunho descarta números estranhos, letras desconhecidas e textos longos", () => {
  const disco = armazenamentoFalso({
    "simpress:sebrae-rascunho": JSON.stringify({
      importado_em: "x",
      valores: { "UTIC-2026-7": { A: "CLIENTE", Z: "invasor", B: "x".repeat(81), J: 5 }, "__proto__": { A: "mal" }, "qualquer": { A: "x" } },
      edicoes: { "linha:12": { S: "DISPONIBILIDADE" } },
    }),
  });
  const lido = lerRascunho(disco, "x");
  assert.deepEqual(lido.valores, { "UTIC-2026-7": { A: "CLIENTE" } });
  assert.deepEqual(lido.edicoes, { "linha:12": { S: "DISPONIBILIDADE" } });
  assert.equal({}.A, undefined);
});

test("aplicar o rascunho mantém só chamados que ainda existem e campos de antigos ainda vazios", () => {
  const rascunho = {
    valores: { "UTIC-2026-7": { A: "CLIENTE" }, "UTIC-2026-8": { A: "SIMPRESS" } },
    edicoes: { "UTIC-2026-1": { A: "SIMPRESS", D: "FINALIZADO", S: "DISPONIBILIDADE" }, "UTIC-2026-9": { A: "CLIENTE" } },
    salvoEm: "2026-10-30T10:00:00.000Z",
  };
  const abertos = [{ numero: "UTIC-2026-1", valores: { A: "CLIENTE", D: "EM ABERTO" } }];
  const aplicado = aplicarRascunho(rascunho, [{ numero: "UTIC-2026-7" }], abertos);
  assert.deepEqual(aplicado.valores, { "UTIC-2026-7": { A: "CLIENTE" } }); // o 8 saiu do formulário
  assert.deepEqual(aplicado.edicoes, { "UTIC-2026-1": { S: "DISPONIBILIDADE" } }); // A já preenchido no Dashboard não é sobrescrito; o 9 não está em aberto
  assert.equal(aplicado.restaurado, true);
  assert.equal(aplicarRascunho({ valores: {}, edicoes: {}, salvoEm: "" }, [], abertos).restaurado, false);
});

// ---- Estrutura do cartão pelo DOM falso (redesenho de 01/11/2026): zonas, pendências, selos e ordem dos feedbacks ----

const { createFakeDocument } = require("./support/fake-dom.cjs");

const CARGA_CARTOES = {
  importado: {
    arquivo: "Dashboard.xlsx", importado_em: "2026-10-28T10:00:00-03:00", total: 3, atualizavel: true, saida_pronta: false,
    listas: { A: ["CLIENTE", "SIMPRESS"], B: ["REDE"] },
    abertos: [
      { numero: "UTIC-2026-1200", titulo: "Teclado sem resposta", chamado: "UTIC-2026-1200", usuario: "Camila", automaticos: {}, automaticos_sugeridos: {},
        valores: { A: "SIMPRESS", B: "", D: "EM ABERTO", J: "INCIDENTE", R: "", S: "" }, leitura_softexpert: null, softexpert: { descricao_finalizacao: "", pdf: null, finalizacao: null } },
      { numero: "linha:27", titulo: "Impressora offline", chamado: "Sem UTIC", usuario: "Paulo", automaticos: {}, automaticos_sugeridos: {},
        valores: { A: "", B: "", D: "EM ABERTO", J: "", R: "", S: "" }, leitura_softexpert: null },
    ],
    finalizados: [{ numero: "UTIC-2026-1100", encerrado_em: "27/10/2026 14:05", em: "2026-10-27T14:06:00-03:00", descricao: "Teclado trocado.", pdf: null, ficha: { titulo: "Teclado", solicitante: "Ana", fatos: [["Solicitante", "Ana"]], detalhes: [], manuais: { A: "CLIENTE" } } }],
  },
  novos: {
    lidos_em: "2026-10-28T10:05:00-03:00", ignorados: 1, pendentes: [], erros: {},
    formulario: [{ numero: "UTIC-2026-1378", cruzamento: { status: "unico", candidatos: 1 }, linha: { C: "UTIC-2026-1378", G: "Computador travando", H: "Travando.", I: "Camila", F: "", K: "", L: "", N: "" } }],
  },
};

async function renderizarCartoes(carga = CARGA_CARTOES, armazenamento = null, chamadasOuApiFetch = null, apiFetchOverride = null) {
  const doc = createFakeDocument();
  // O DOM falso não tem classList; só o `toggle` é usado (cor verde do Status FINALIZADO).
  const criar = doc.createElement;
  doc.createElement = tag => {
    const no = criar(tag);
    no.classList = { toggle(nome, forcar) { const outras = no.className.split(/\s+/).filter(c => c && c !== nome); no.className = (forcar ? [...outras, nome] : outras).join(" "); } };
    return no;
  };
  global.document = doc;
  global.window = { setTimeout: () => 0, clearTimeout() {}, localStorage: armazenamento };
  const ids = [["sebrae-novos-lista", "div"], ["sebrae-novos", "section"], ["sebrae-antigos-lista", "div"], ["sebrae-antigos", "section"], ["sebrae-finalizados-lista", "ul"], ["sebrae-finalizados", "section"], ["sebrae-sharepoint-aviso", "div"],
    ["sebrae-atualizar-status", "p"], ["sebrae-novos-resumo", "p"], ["sebrae-dashboard-status", "p"], ["btn-sebrae-atualizar", "button"],
    ["sebrae-destaques", "section"], ["sebrae-destaques-contagem", "span"], ["sebrae-destaques-resumo", "p"], ["sebrae-destaques-lista", "div"],
    ["sebrae-destaque-anuncio", "p"], ["sebrae-novos-secao", "h3"]];
  const el = {};
  for (const [id, tag] of ids) { el[id] = doc.createElement(tag); el[id].setAttribute("id", id); doc.body.append(el[id]); }
  // como no index.html: cada lista fica dentro do seu painel de aba (o foco depende disso)
  el["sebrae-novos"].append(el["sebrae-novos-lista"]);
  el["sebrae-antigos"].append(el["sebrae-antigos-lista"]);
  el["sebrae-finalizados"].append(el["sebrae-finalizados-lista"]);
  el["sebrae-destaques"].append(el["sebrae-destaques-lista"]);
  el["sebrae-novos-lista"].setAttribute("aria-busy", "true");
  ["novos", "antigos", "destaques", "finalizados"].forEach(aba => { const botao = doc.createElement("button"); botao.setAttribute("id", `sebrae-aba-${aba}`); doc.body.append(botao); el[`sebrae-aba-${aba}`] = botao; });
  ["sebrae-antigos", "sebrae-destaques", "sebrae-finalizados"].forEach(id => { el[id].hidden = true; }); // como no index.html: só o painel Novos nasce visível
  const chamadas = Array.isArray(chamadasOuApiFetch) ? chamadasOuApiFetch : null;
  const apiFetchPersonalizado = typeof chamadasOuApiFetch === "function" ? chamadasOuApiFetch : apiFetchOverride;
  const apiFetch = apiFetchPersonalizado || (async (url, opcoes = {}) => {
    chamadas?.push({ url, metodo: opcoes.method || "GET", corpo: opcoes.body });
    if (opcoes.method === "PUT" && url.endsWith("/descricao")) { const texto = JSON.parse(opcoes.body).descricao; return { descricao: texto || "Travando.", descricao_editada: texto }; }
    if (opcoes.method === "PUT" && url.endsWith("/destaque")) { const ligado = JSON.parse(opcoes.body).destaque; return { numero: decodeURIComponent(url.split("/")[4]), destaque: ligado, destaque_em: ligado ? "2026-11-05T09:00:00-03:00" : null }; }
    return carga;
  });
  const app = { apiFetch, showToast() {}, confirmarAcao: async () => true };
  const dom = { createTextElement: (tag, classe, texto) => { const no = doc.createElement(tag); no.className = classe || ""; no.textContent = texto; return no; } };
  const feature = createSebraeDashboard({ app, dom, sebraeDashboardModel, lojaAbas: novaLojaAbas(), lojaDestaques: novaLojaDestaques(), ilhasDestaque: novasIlhas(), lojaCartoesDestaque: novaLojaCartoes(), finalizados: novosFinalizados() });
  await feature.carregarNovosSebrae();
  return { doc, el, feature, app };
}

test("a OS do cartão é um botão que abre a janela Chamado × OS desse chamado, sem escrever nada", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  Object.assign(carga.novos.formulario[0].linha, { K: "BRJ54925BT", E: "7281145" });
  carga.importado.abertos[1].automaticos_sugeridos = { K: "BRJ1", E: "555" };
  carga.importado.finalizados[0].ficha.fatos.push(["Série", "BRJ9"], ["OS", "999"]);
  const chamadas = [];
  const { el, app } = await renderizarCartoes(carga, null, chamadas);
  const aberturas = [];
  app.abrirChamadoDaOs = () => assert.fail("a OS do F5 não vai mais direto para a aba OS (F6)");
  app.abrirJanelaChamadoOs = (...args) => aberturas.push(args);
  const botao = el["sebrae-novos-lista"].querySelector("button.sebrae-chamado__os");
  assert.ok(botao);
  assert.equal(botao.textContent, "7281145");
  assert.equal(botao.getAttribute("aria-label"), "Abrir a OS 7281145 na janela Chamado × OS");
  botao.click();
  assert.deepEqual(aberturas, [[{ chamado: "UTIC-2026-1378", serie: "BRJ54925BT", os: "7281145" }, botao]]);
  // antigo sem UTIC (chave linha:N, OS sugerida) e finalizado (série e OS da ficha) também passam a chave do chamado
  el["sebrae-antigos-lista"].querySelector("button.sebrae-chamado__os").click();
  // o cartão do finalizado é do React: o clique chama a ponte com o número, a série e a OS que a loja guarda (o botão em si é conferido no e2e)
  const [fin] = cartoesFinalizados();
  assert.deepEqual([fin.numero, fin.serie, fin.fatos.find(([rotulo]) => rotulo === "OS")?.[1]], ["UTIC-2026-1100", "BRJ9", "999"]);
  finalizadosAtual.aoAbrirOs(fin.numero, fin.serie, "999", { botao: "finalizado" });
  assert.deepEqual(aberturas.slice(1).map(([pedido]) => pedido), [
    { chamado: "linha:27", serie: "BRJ1", os: "555" }, { chamado: "UTIC-2026-1100", serie: "BRJ9", os: "999" },
  ]);
  assert.ok(chamadas.every(chamada => chamada.metodo === "GET"), "abrir a janela não grava nada");
});

test("cartaoChamadoSebraeLeitura devolve a cópia só leitura do cartão (zonas 1 e 2, sem zona 3) para a janela Chamado × OS", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  Object.assign(carga.novos.formulario[0].linha, { K: "BRJ54925BT", E: "7281145" });
  carga.novos.formulario[0].observacao = "Aguardando peça.";
  carga.importado.abertos[1].automaticos_sugeridos = { K: "BRJ1", E: "555" };
  carga.importado.finalizados[0].ficha.fatos.push(["Série", "BRJ9"], ["OS", "999"]);
  const chamadas = [];
  const { doc, el, feature } = await renderizarCartoes(carga, null, chamadas);
  const antesF5 = el["sebrae-novos-lista"].textContent;
  const semEscrita = cartao => {
    assert.equal(cartao.querySelector(".sebrae-zona--finalizacao"), null, "sem a zona 3");
    assert.equal(cartao.querySelector(".sebrae-chamado__recolher"), null, "sem Recolher");
    assert.equal(cartao.querySelector("button.sebrae-chamado__os"), null, "a OS é texto");
    assert.equal(cartao.querySelector("select"), null);
    cartao.querySelectorAll("input").forEach(campo => assert.equal(campo.disabled, true));
    cartao.querySelectorAll("textarea").forEach(campo => assert.equal(campo.readOnly, true));
    assert.equal(cartao.dataset.numero, undefined, "não se confunde com o cartão do F5");
    assert.ok(cartao.querySelector(".sebrae-zona--solicitacao") && cartao.querySelector(".sebrae-zona--classificacao"));
  };
  const novo = await feature.cartaoChamadoSebraeLeitura("UTIC-2026-1378");
  semEscrita(novo);
  assert.equal(novo.querySelectorAll("button").length, 0, "sem lápis nem botões de escrita");
  assert.match(novo.className, /sebrae-chamado--novo/);
  assert.deepEqual([novo.dataset.serie, novo.dataset.os], ["BRJ54925BT", "7281145"]);
  assert.match(novo.textContent, /Computador travando/);
  assert.match(novo.textContent, /Travando\./);
  assert.equal(novo.querySelector("[data-sebrae-observacao]").value, "Aguardando peça.");
  assert.equal(novo.querySelector('[data-sebrae-campo="D"]').value, "EM ABERTO");
  const antigo = await feature.cartaoChamadoSebraeLeitura("Sem UTIC"); // antigo sem UTIC único: acha pela coluna C
  semEscrita(antigo);
  assert.match(antigo.textContent, /Impressora offline/);
  assert.deepEqual([antigo.dataset.serie, antigo.dataset.os], ["BRJ1", "555"]);
  assert.equal((await feature.cartaoChamadoSebraeLeitura("linha:27")).dataset.os, "555");
  assert.equal((await feature.cartaoChamadoSebraeLeitura("UTIC-2026-1200")).querySelector('[data-sebrae-campo="A"]').value, "SIMPRESS");
  const fin = await feature.cartaoChamadoSebraeLeitura("UTIC-2026-1100");
  semEscrita(fin);
  assert.equal(fin.querySelector('[data-sebrae-campo="D"]').value, "FINALIZADO");
  assert.equal(fin.querySelector('[data-sebrae-campo="R"]').value, "27/10/2026 14:05");
  assert.deepEqual([fin.dataset.serie, fin.dataset.os], ["BRJ9", "999"]);
  assert.equal(await feature.cartaoChamadoSebraeLeitura("UTIC-2026-9"), null);
  assert.equal(await feature.cartaoChamadoSebraeLeitura(""), null);
  assert.equal(el["sebrae-novos-lista"].textContent, antesF5, "o cartão do F5 continua igual");
  assert.equal(doc.querySelectorAll("article.sebrae-chamado[data-numero]").length, 4, "as cópias não entram no documento");
  assert.ok(chamadas.every(chamada => chamada.metodo === "GET"), "nada é gravado");
});

test("ficha legada malformada preserva partes válidas e não interrompe os cartões", async () => {
  for (const detalhes of ["texto bruto", {}, [null, ["incompleto"], ["Descrição", "Válida"]]]) {
    const carga = structuredClone(CARGA_CARTOES);
    const ficha = carga.importado.finalizados[0].ficha;
    ficha.detalhes = detalhes;
    ficha.fatos.push(null, "inválido", ["incompleto"]);
    const original = JSON.stringify(carga);
    const { el } = await renderizarCartoes(carga);
    const [finalizado] = cartoesFinalizados();
    assert.ok(finalizado);
    assert.match(finalizado.titulo, /Teclado/);
    assert.match(finalizado.resumo, /Ana/);
    assert.deepEqual(finalizado.fatos, [["Solicitante", "Ana"]], "só os pares válidos de texto");
    assert.deepEqual(finalizado.detalhes, Array.isArray(detalhes) ? [["Descrição", "Válida"]] : []);
    assert.ok(el["sebrae-novos-lista"].querySelector("article.sebrae-chamado--novo"));
    assert.equal(JSON.stringify(carga), original, "dados brutos não são reescritos");
  }
});

test("envio confirmado com limpeza adiada mostra aviso sem oferecer reenvio", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.sharepoint = { falhou: false, limpeza_pendente: true };
  const { el } = await renderizarCartoes(carga);
  const aviso = el["sebrae-sharepoint-aviso"];
  assert.equal(aviso.hidden, false);
  assert.match(aviso.textContent, /enviado ao SharePoint/);
  assert.match(aviso.textContent, /preservadas/);
  assert.equal(aviso.querySelector("button"), null);
});

test("remoção de PDF pendente aparece após reload e retry preserva o PDF atual", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  const soft = carga.importado.abertos[0].softexpert;
  soft.pdf_remocao_pendente = true;
  soft.pdf = { nome: "novo.pdf", tamanho: 16 };
  const pedidos = [];
  const { el } = await renderizarCartoes(carga, null, async (url, opts) => {
    if (opts?.method === "DELETE") { pedidos.push(url); return { pdf: soft.pdf }; }
    return carga;
  });
  const botao = el["sebrae-antigos-lista"].querySelector('[data-sebrae-pdf-remocao="UTIC-2026-1200"]');
  assert.ok(botao);
  assert.equal(botao.hidden, false);
  assert.match(botao.textContent, /Tentar remover novamente/);
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(pedidos, ["/api/sebrae/chamados/UTIC-2026-1200/anexo?somente_pendentes=true"]);
  assert.equal(botao.hidden, true);
  assert.match(el["sebrae-antigos-lista"].textContent, /novo.pdf/);
});

test("erro de remoção com estado confirmado atualiza o PDF e oferece retry sem apagar anexo novo", async () => {
  for (const pdfAtual of [null, { nome: "novo.pdf", tamanho: 16 }]) {
    const carga = structuredClone(CARGA_CARTOES);
    const numero = "UTIC-2026-1200";
    carga.importado.abertos[0].softexpert.pdf = pdfAtual || { nome: "antigo.pdf", tamanho: 16 };
    carga.importado.abertos[0].softexpert.pdf_remocao_pendente = Boolean(pdfAtual);
    const pedidos = [];
    const { el } = await renderizarCartoes(carga, null, async (url, opts) => {
      if (opts?.method === "DELETE") {
        pedidos.push(url);
        throw Object.assign(new Error("A remoção do PDF está pendente."), {
          status: 503, data: { numero, pdf: pdfAtual, pdf_remocao_pendente: true },
        });
      }
      return carga;
    });
    const lista = el["sebrae-antigos-lista"];
    const remover = lista.querySelector(`[data-sebrae-pdf-remover="${numero}"]`);
    const retry = lista.querySelector(`[data-sebrae-pdf-remocao="${numero}"]`);
    (pdfAtual ? retry : remover).click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(pedidos, [`/api/sebrae/chamados/${numero}/anexo${pdfAtual ? "?somente_pendentes=true" : ""}`]);
    assert.equal(retry.hidden, false);
    assert.match(retry.textContent, /Tentar remover novamente/);
    assert.equal(remover.hidden, !pdfAtual);
    assert.doesNotMatch(lista.textContent, /antigo.pdf/);
    assert.match(lista.textContent, pdfAtual ? /PDF anexado: novo.pdf/ : /Nenhum PDF anexado/);
    assert.match(lista.textContent, /remoção do PDF está pendente/);
  }
});

test("falha de rede ou erro sem estado de remoção confirmado preserva o PDF exibido", async () => {
  const numero = "UTIC-2026-1200";
  for (const erro of [
    new TypeError("offline"),
    Object.assign(new Error("ocupado"), { status: 503, data: { detail: "ocupado" } }),
    Object.assign(new Error("outro chamado"), { status: 503, data: { numero: "UTIC-2026-9999", pdf: null, pdf_remocao_pendente: true } }),
    Object.assign(new Error("sem confirmação"), { status: 503, data: { numero, pdf: null } }),
  ]) {
    const carga = structuredClone(CARGA_CARTOES);
    carga.importado.abertos[0].softexpert.pdf = { nome: "atual.pdf", tamanho: 16 };
    const { el } = await renderizarCartoes(carga, null, async (_url, opts) => {
      if (opts?.method === "DELETE") throw erro;
      return carga;
    });
    const lista = el["sebrae-antigos-lista"];
    const remover = lista.querySelector(`[data-sebrae-pdf-remover="${numero}"]`);
    remover.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(remover.hidden, false);
    assert.equal(lista.querySelector(`[data-sebrae-pdf-remocao="${numero}"]`).hidden, true);
    assert.match(lista.textContent, /PDF anexado: atual.pdf/);
    assert.match(lista.textContent, /PDF não removido:/);
  }
});

test("envio incerto pede reconciliação manual sem confirmar envio nem oferecer retry", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.sharepoint = { falhou: false, limpeza_pendente: true, incerto: true };
  const { el } = await renderizarCartoes(carga);
  const aviso = el["sebrae-sharepoint-aviso"];
  assert.match(aviso.textContent, /incerto/);
  assert.match(aviso.textContent, /manualmente/);
  assert.doesNotMatch(aviso.textContent, /Dashboard enviado ao SharePoint/);
  assert.equal(aviso.querySelector("button"), null);
});

test("recuperação confirmada após reload só pede limpeza com o mesmo ID", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.sharepoint = { falhou: false, limpeza_pendente: true, incerto: false, envio_id: "a".repeat(32), snapshot_disponivel: true, status: "confirmado" };
  const pedidos = [];
  const { el } = await renderizarCartoes(carga, null, async (url, opts) => {
    if (opts?.method === "POST") { pedidos.push([url, JSON.parse(opts.body)]); return { sharepoint: { ...carga.sharepoint, limpeza_pendente: false, status: "concluido", recuperacao: { acao: "limpar" } } }; }
    return carga;
  });
  el["sebrae-sharepoint-aviso"].querySelector('[data-sebrae-envio-acao="limpar"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(pedidos, [["/api/sebrae/dashboard/envio/recuperar", { envio_id: "a".repeat(32), acao: "limpar", confirmacao: "" }]]);
  assert.match(el["sebrae-sharepoint-aviso"].textContent, /concluída/);
});

test("limpar que deixa cópia pendente avisa por toast e mostra a pasta, sem toast quando conclui", async () => {
  const pasta = "C:/fixture/pendentes";
  const pendente = { falhou: false, limpeza_pendente: true, incerto: false, envio_id: "a".repeat(32), snapshot_disponivel: true, status: "confirmado", pasta_pendente: pasta };
  for (const [restou, toasts] of [[true, 1], [false, 0]]) {
    const carga = structuredClone(CARGA_CARTOES);
    carga.sharepoint = pendente;
    const { el, app } = await renderizarCartoes(carga, null, async (_url, opts) => {
      if (opts?.method === "POST") return { sharepoint: restou ? { ...pendente } : { ...pendente, limpeza_pendente: false, status: "concluido", recuperacao: { acao: "limpar" } } };
      return carga;
    });
    const avisos = [];
    app.showToast = (mensagem, tipo) => avisos.push([mensagem, tipo]);
    const ajuda = () => el["sebrae-sharepoint-aviso"].querySelectorAll("p.ck-campo__ajuda").map(p => p.textContent);
    assert.ok(ajuda().includes(`Ainda há cópia diferente do que foi enviado em ${pasta}. O sistema não a remove: preserve-a em outro lugar e tente limpar de novo.`));
    el["sebrae-sharepoint-aviso"].querySelector('[data-sebrae-envio-acao="limpar"]').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(avisos.length, toasts);
    if (restou) {
      assert.equal(avisos[0][1], "warning");
      assert.match(avisos[0][0], /ainda há cópia local diferente/);
      assert.ok(ajuda().some(texto => texto.includes(pasta)), "a caixa continua com a pasta pendente");
      assert.ok(el["sebrae-sharepoint-aviso"].querySelector('[data-sebrae-envio-acao="limpar"]'), "pode tentar limpar de novo");
    }
  }
});

test("aviso de recuperação concluída tem Fechar aviso: some, continua fechado no mesmo envio e volta em outro", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  const envio = "f".repeat(32);
  carga.sharepoint = { envio_id: envio, status: "concluido", snapshot_disponivel: true, falhou: false, limpeza_pendente: false, incerto: false, recuperacao: { acao: "limpar" } };
  const disco = armazenamentoFalso();
  const { el, feature } = await renderizarCartoes(carga, disco);
  const aviso = el["sebrae-sharepoint-aviso"];
  const fechar = () => aviso.querySelector('[id="btn-sebrae-fechar-recuperacao"]');
  assert.equal(aviso.hidden, false);
  assert.match(aviso.textContent, /Recuperação concluída/);
  assert.equal(fechar().textContent, "Fechar aviso");
  assert.match(fechar().className, /ck-btn--fantasma/);
  fechar().click();
  assert.equal(aviso.hidden, true);
  assert.deepEqual(disco.dados, { sebrae_sharepoint_recuperacao_descartada: envio });
  await feature.carregarNovosSebrae();
  assert.equal(aviso.hidden, true, "recarregar a tela não reabre o mesmo envio");
  carga.sharepoint = { ...carga.sharepoint, envio_id: "9".repeat(32) };
  await feature.carregarNovosSebrae();
  assert.equal(aviso.hidden, false, "novo envio mostra o aviso de novo");
  assert.ok(fechar());
});

test("os botões de baixar cópia do aviso pedem /snapshot do envio_id do aviso por fetch e ficam desabilitados durante o download", async () => {
  const envio = "e".repeat(32);
  const alvo = `/api/sebrae/dashboard/envio/${envio}/snapshot`;
  const guardado = { fetch: globalThis.fetch, criar: URL.createObjectURL, revogar: URL.revokeObjectURL };
  const urls = [];
  let liberar;
  globalThis.fetch = url => { urls.push(String(url)); return new Promise(ok => { liberar = () => ok(new Response("xlsx", { status: 200 })); }); };
  URL.createObjectURL = () => "blob:sintetico";
  URL.revokeObjectURL = () => {};
  try {
    const base = { envio_id: envio, sha256: "d".repeat(64), snapshot_disponivel: true, falhou: false };
    const estados = [ // um aviso para cada botão: envio incerto e envio declarado não enviado
      { ...base, status: "incerto", incerto: true, limpeza_pendente: true },
      { ...base, status: "falhou", limpeza_pendente: false, recuperacao: { acao: "declarar_nao_enviado" } },
    ];
    for (const sharepoint of estados) {
      const carga = structuredClone(CARGA_CARTOES);
      carga.sharepoint = sharepoint;
      const { el } = await renderizarCartoes(carga, armazenamentoFalso());
      const botoes = el["sebrae-sharepoint-aviso"].querySelectorAll("button").filter(b => /^Baixar (cópia local deste envio para conferir|ESTA cópia para revisar)$/.test(b.textContent));
      assert.equal(botoes.length, 1, sharepoint.status);
      const botao = botoes[0];
      urls.length = 0;
      botao.click();
      assert.deepEqual(urls, [alvo]);
      assert.equal(botao.disabled, true, "desabilitado durante o download");
      liberar();
      await new Promise(r => setImmediate(r));
      await new Promise(r => setImmediate(r));
      assert.equal(botao.disabled, false);
    }
  } finally { Object.assign(globalThis, { fetch: guardado.fetch }); URL.createObjectURL = guardado.criar; URL.revokeObjectURL = guardado.revogar; }
});

test("Fechar aviso não aparece quando o envio foi declarado não enviado (reenviar continua)", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.sharepoint = { envio_id: "c".repeat(32), sha256: "d".repeat(64), status: "falhou", snapshot_disponivel: true, falhou: false, limpeza_pendente: false, recuperacao: { acao: "declarar_nao_enviado" } };
  const { el } = await renderizarCartoes(carga, armazenamentoFalso());
  const aviso = el["sebrae-sharepoint-aviso"];
  assert.equal(aviso.querySelector('[id="btn-sebrae-fechar-recuperacao"]'), null);
  assert.ok(aviso.querySelector('[data-sebrae-envio-acao="reenviar_snapshot"]'));
});

test("declaração de não enviado exige texto forte e nunca dispara upload automaticamente", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  const envio = "b".repeat(32);
  carga.sharepoint = { falhou: false, limpeza_pendente: true, incerto: true, envio_id: envio, snapshot_disponivel: true, status: "incerto" };
  const pedidos = [];
  const { el } = await renderizarCartoes(carga, null, async (url, opts) => {
    if (opts?.method === "POST") { pedidos.push([url, JSON.parse(opts.body)]); return { sharepoint: { ...carga.sharepoint, incerto: false, limpeza_pendente: false, status: "falhou", recuperacao: { acao: "declarar_nao_enviado" } } }; }
    return carga;
  });
  const aviso = el["sebrae-sharepoint-aviso"];
  // 25/11/2026: "CONFIRMO APLICADO" digitado sem o arquivo ter chegado; a tela diz o que prova o envio
  assert.match(aviso.textContent, /feche o Dashboard no Excel \(Online e desktop\)/);
  assert.match(aviso.textContent, /linhas alteradas por este envio/);
  assert.match(aviso.textContent, /não provam que o envio chegou/);
  const botao = aviso.querySelector('[data-sebrae-envio-acao="declarar_nao_enviado"]');
  const entrada = aviso.querySelector("input");
  assert.equal(botao.disabled, true);
  entrada.value = "sim";
  entrada.dispatchEvent({ type: "input" });
  assert.equal(botao.disabled, true);
  entrada.value = `CONFIRMO NAO APLICADO ${envio}`;
  entrada.dispatchEvent({ type: "input" });
  assert.equal(botao.disabled, true, "a frase antiga com ID não vale mais");
  entrada.value = "CONFIRMO NAO APLICADO";
  entrada.dispatchEvent({ type: "input" });
  assert.equal(botao.disabled, false);
  botao.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(pedidos, [["/api/sebrae/dashboard/envio/recuperar", { envio_id: envio, acao: "declarar_nao_enviado", confirmacao: "CONFIRMO NAO APLICADO" }]]);
  assert.match(aviso.textContent, /Nenhum upload foi disparado/);
  assert.match(aviso.textContent, /declarou/);
});

test("clique separado reenvia ESTA snapshot por ID e hash sem escolher fila", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  const envio = "c".repeat(32), sha = "d".repeat(64);
  carga.sharepoint = { envio_id: envio, sha256: sha, status: "falhou", snapshot_disponivel: true, falhou: false, limpeza_pendente: false, recuperacao: { acao: "declarar_nao_enviado" } };
  const pedidos = [];
  const { el } = await renderizarCartoes(carga, null, async (url, opts) => { if (opts?.method === "POST") pedidos.push([url, JSON.parse(opts.body)]); return carga; });
  const botao = el["sebrae-sharepoint-aviso"].querySelector('[data-sebrae-envio-acao="reenviar_snapshot"]');
  assert.match(botao.textContent, /ESTA cópia/);
  assert.equal(pedidos.length, 0);
  botao.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(pedidos, [["/api/sebrae/dashboard/envio/reenviar-snapshot", { envio_id: envio, sha256: sha, confirmado: true }]]);
});

test("snapshot já reenviada não reaparece como ausência após reload", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.sharepoint = { envio_id: "c".repeat(32), sha256: "d".repeat(64), status: "concluido", reenvio_confirmado: true, snapshot_disponivel: true, falhou: false, limpeza_pendente: false, recuperacao: { acao: "declarar_nao_enviado" } };
  const { el, feature } = await renderizarCartoes(carga);
  for (let cargaAtual = 0; cargaAtual < 2; cargaAtual++) {
    const aviso = el["sebrae-sharepoint-aviso"];
    assert.equal(Boolean(aviso.querySelector('[data-sebrae-envio-acao="reenviar_snapshot"]')), false);
    assert.match(aviso.textContent, /reenviada ao SharePoint com sucesso/);
    assert.doesNotMatch(aviso.textContent, /não está aplicado|Nenhum upload/);
    await feature.carregarNovosSebrae();
  }
});

test("legado confirmado mostra pasta e só conclui após declaração forte de preservação", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  const envio = "e".repeat(32);
  carga.sharepoint = { envio_id: envio, status: "confirmado", legado: true, snapshot_disponivel: false, limpeza_pendente: true, pasta_pendente: "C:/fixture/pendentes" };
  const pedidos = [];
  const { el } = await renderizarCartoes(carga, null, async (url, opts) => {
    if (opts?.method === "POST") { pedidos.push([url, JSON.parse(opts.body)]); return { sharepoint: { ...carga.sharepoint, status: "concluido", limpeza_pendente: false, recuperacao: { acao: "concluir_legado" } } }; }
    return carga;
  });
  const aviso = el["sebrae-sharepoint-aviso"];
  assert.match(aviso.textContent, /C:\/fixture\/pendentes/);
  const botao = aviso.querySelector('[data-sebrae-envio-acao="concluir_legado"]');
  const entrada = aviso.querySelector("input");
  assert.equal(botao.disabled, true);
  entrada.value = `CONFIRMO LEGADO CONFERIDO E ARQUIVOS PRESERVADOS ${envio}`;
  entrada.dispatchEvent({ type: "input" });
  assert.equal(botao.disabled, true, "a frase antiga com ID não vale mais");
  entrada.value = "CONFIRMO LEGADO CONFERIDO E ARQUIVOS PRESERVADOS";
  entrada.dispatchEvent({ type: "input" });
  assert.equal(botao.disabled, false);
  botao.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pedidos[0][1].acao, "concluir_legado");
  assert.match(aviso.textContent, /Conclusão manual/);
});

test("PDF pendente de chamado finalizado também tem retry acessível após reload", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.importado.finalizados[0].pdf_remocao_pendente = true;
  const pedidos = [];
  const { el } = await renderizarCartoes(carga, null, async (url, opts) => {
    if (opts?.method === "DELETE") { pedidos.push(url); return { pdf: null }; }
    return carga;
  });
  assert.equal(cartoesFinalizados()[0].pdfRemocaoPendente, true, "a loja manda o React desenhar o botão e a mensagem");
  // o onClick do React chama a ponte com o botão; o parágrafo de status é o irmão seguinte dele
  const feedback = { textContent: "Remoção de PDF pendente." };
  const botao = { disabled: false, hidden: false, nextElementSibling: feedback };
  await finalizadosAtual.aoRemoverPdf("UTIC-2026-1100", botao);
  assert.deepEqual(pedidos, ["/api/sebrae/chamados/UTIC-2026-1100/anexo?somente_pendentes=true"]);
  assert.deepEqual([botao.hidden, botao.disabled, feedback.textContent], [true, false, "PDF antigo removido."]);
});

test("o cartão novo tem as três zonas na ordem, as quatro pendências e o R obrigatório", async () => {
  const { el } = await renderizarCartoes();
  const cartao = el["sebrae-novos-lista"].querySelector("article.sebrae-chamado--novo");
  assert.ok(cartao, "cartão novo renderizado");
  assert.equal(cartao.querySelector(".sebrae-chamado__selo").textContent, "Novo");
  assert.deepEqual(cartao.querySelectorAll(".sebrae-zona__titulo").map(no => no.textContent), ["Solicitação", "Classificação operacional", "Finalização no SoftExpert"]);
  assert.deepEqual(cartao.querySelectorAll(".sebrae-zona__selo").map(no => no.textContent), ["Somente leitura", "Preenchimento manual", "Irreversível"]);
  assert.match(cartao.querySelector(".sebrae-zona__aviso").textContent, /^Finalizar não tem volta: o chamado será encerrado no SoftExpert com a descrição informada\.$/);
  assert.deepEqual(cartao.querySelectorAll("li.sebrae-pend[data-req]").map(no => no.dataset.req), ["A", "D", "J", "DESC"]);
  assert.equal(cartao.querySelector("li.sebrae-pendencias__rotulo").textContent, "Para finalizar:");
  const encerramento = cartao.querySelector("li.sebrae-pend--encerramento");
  assert.equal(encerramento.textContent, "Encerramento (R): obrigatório");
  assert.doesNotMatch(encerramento.title, /SoftExpert substitui/);
  // Cada requisito traz os dois ícones (o CSS mostra um) e o texto para leitor de tela.
  const itemA = cartao.querySelector('li.sebrae-pend[data-req="A"]');
  const icones = itemA.children.filter(no => no.tagName === "SVG").map(no => no.getAttribute("class"));
  assert.equal(icones.filter(classe => /\bsebrae-pend__falta\b/.test(classe)).length, 1);
  assert.equal(icones.filter(classe => /\bsebrae-pend__ok\b/.test(classe)).length, 1);
  assert.deepEqual(itemA.querySelectorAll("span.sebrae-pend__falta, span.sebrae-pend__ok").map(no => no.textContent), [": pendente", ": ok"]);
});

test("a descrição nasce com placeholder vazio, e os dois feedbacks mantêm a ordem descrição, PDF", async () => {
  const { el } = await renderizarCartoes();
  const cartao = el["sebrae-novos-lista"].querySelector("article.sebrae-chamado--novo");
  const descricao = cartao.querySelector("textarea[data-sebrae-descricao]");
  assert.equal(descricao.placeholder, " ", "o CSS usa :placeholder-shown para saber se a descrição está vazia");
  assert.equal(cartao.querySelectorAll(".sebrae-chamado__feedback").length, 2);
  const [primeiro, segundo] = cartao.querySelectorAll(".sebrae-chamado__feedback");
  assert.ok(primeiro.parentNode.querySelector("textarea[data-sebrae-descricao]"), "o primeiro feedback é o da descrição");
  assert.ok(segundo.parentNode.querySelector("[data-sebrae-pdf]"), "o segundo feedback é o do PDF");
});

test("a lista carregada solta o aria-busy e o antigo vira details recolhido com os selos automáticos escondidos pelo CSS", async () => {
  const { el } = await renderizarCartoes();
  assert.equal(el["sebrae-novos-lista"].hasAttribute("aria-busy"), false);
  const itens = el["sebrae-antigos-lista"].querySelectorAll("details.sebrae-antigo");
  assert.equal(itens.length, 2);
  for (const item of itens) {
    assert.equal(item.hasAttribute("open"), false, "nasce recolhido");
    assert.equal(item.children[0].tagName, "SUMMARY");
    assert.equal(item.children[0].className, "sebrae-antigo__resumo");
    assert.equal(item.children[1].tagName, "ARTICLE");
    assert.deepEqual(item.querySelectorAll(".sebrae-selo--auto").map(no => no.textContent), ["D: FINALIZADO", "Pronto para finalizar", "Finalizando…", "Ver resultado", "Falhou"]);
  }
  const [comUtic, semUtic] = itens;
  const seloLeitura = item => item.querySelectorAll(".sebrae-antigo__resumo .sebrae-selo").filter(no => !no.className.includes("sebrae-selo--auto") && !no.className.includes("sebrae-selo-obs"));
  assert.deepEqual(seloLeitura(comUtic).map(no => no.textContent), ["Não lido"]);
  assert.deepEqual(seloLeitura(semUtic), [], "sem UTIC nada é prometido");
  assert.equal(semUtic.querySelectorAll("li.sebrae-pend[data-req]").length, 0, "sem UTIC não há seção de finalizar");
  assert.equal(comUtic.querySelector(".sebrae-chamado__selo").textContent, "Em aberto");
});

test("selo OS aparece no resumo do antigo só quando há OS vinculada (E gravado ou sugerido)", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.importado.abertos[0].automaticos = { E: "7281145" };
  const { el } = await renderizarCartoes(carga);
  const [comOs, semOs] = el["sebrae-antigos-lista"].querySelectorAll("details.sebrae-antigo");
  const selos = item => item.querySelectorAll(".sebrae-antigo__resumo .sebrae-selo-os");
  assert.deepEqual(selos(comOs).map(no => no.textContent), ["OS"]);
  assert.equal(selos(comOs)[0].title, "OS 7281145");
  assert.equal(selos(semOs).length, 0);
});

test("Desfazer finalização: confirma, desfaz e recarrega (a ponte do botão do cartão React)", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.importado.finalizados[0].status = "finalizado_outro_tecnico";
  const pedidos = [];
  const { el, app } = await renderizarCartoes(carga, null, async (url, opts = {}) => {
    pedidos.push({ url, metodo: opts.method || "GET", corpo: opts.body });
    return url.endsWith("/desfazer-outro-tecnico") ? { numero: "UTIC-2026-1100", desfeito: true } : carga;
  });
  assert.equal(cartoesFinalizados()[0].outroTecnico, true, "a loja manda o React desenhar o botão");
  const botao = { disabled: false };
  const confirmacoes = [];
  const toasts = [];
  app.showToast = (msg, tipo) => toasts.push([msg, tipo]);
  app.confirmarAcao = async opcoes => { confirmacoes.push(opcoes); return false; };
  const posts = () => pedidos.filter(p => p.metodo === "POST");
  await finalizadosAtual.aoDesfazer("UTIC-2026-1100", botao);
  assert.equal(confirmacoes.length, 1);
  assert.match(confirmacoes[0].mensagem, /Só os dados locais mudam/);
  assert.match(confirmacoes[0].mensagem, /SharePoint não é revertido/);
  assert.equal(confirmacoes[0].confirmar, "Desfazer finalização");
  assert.equal(posts().length, 0, "cancelar não envia nada");
  app.confirmarAcao = async () => true;
  const leiturasAntes = pedidos.filter(p => p.metodo === "GET").length;
  await finalizadosAtual.aoDesfazer("UTIC-2026-1100", botao);
  await new Promise(resolve => setImmediate(resolve)); // a recarga (carregarNovosSebrae) roda sem espera
  assert.deepEqual(posts().map(p => [p.url, JSON.parse(p.corpo)]), [["/api/sebrae/finalizacao/desfazer-outro-tecnico", { numero: "UTIC-2026-1100", confirmado: true }]]);
  assert.deepEqual(toasts, [["Finalização desfeita: o chamado voltou para os abertos. Corrija D e R no cartão e use Atualizar.", "success"]]);
  assert.ok(pedidos.filter(p => p.metodo === "GET").length > leiturasAntes, "recarrega os chamados");
});

test("falha ao desfazer mostra o erro e libera o botão de novo", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.importado.finalizados[0].status = "finalizado_outro_tecnico";
  const { app } = await renderizarCartoes(carga, null, async (url, opts = {}) => {
    if (opts.method === "POST") throw new Error("Só a finalização registrada como feita por outro técnico pode ser desfeita.");
    return carga;
  });
  const toasts = [];
  app.showToast = (msg, tipo) => toasts.push([msg, tipo]);
  const botao = { disabled: false };
  await finalizadosAtual.aoDesfazer("UTIC-2026-1100", botao);
  assert.deepEqual(toasts, [["Só a finalização registrada como feita por outro técnico pode ser desfeita.", "error"]]);
  assert.equal(botao.disabled, false);
});

test("a falta de saída pronta avisa em Atualizar Dashboard com data-estado alerta", async () => {
  const { el } = await renderizarCartoes();
  assert.equal(el["sebrae-atualizar-status"].textContent, "Gere o Dashboard atualizado antes de enviar ao SharePoint.");
  assert.equal(el["sebrae-atualizar-status"].dataset.estado, "alerta");
});

const { gravarCampoRascunho } = sebraeDashboardModel;
test("campos de duas abas sobrevivem à reimportação e novos migram para antigos", () => {
  const disco = armazenamentoFalso();
  gravarCampoRascunho(disco, "antes", "UTIC-2026-1", "A", "MANUAL", "novo");
  gravarCampoRascunho(disco, "antes", "UTIC-2026-1", "J", "INCIDENTE", "novo");
  gravarCampoRascunho(disco, "antes", "linha:4", "A", "OUTRA LINHA", "antigo");
  const lido = lerRascunho(disco, "depois");
  assert.deepEqual(lido.valores["UTIC-2026-1"], { A: "MANUAL", J: "INCIDENTE" });
  assert.equal(lido.edicoes["linha:4"], undefined);
  const aplicado = aplicarRascunho(lido, [], [{ numero: "UTIC-2026-1", valores: { A: "DA PLANILHA" } }]);
  assert.deepEqual(aplicado.edicoes["UTIC-2026-1"], { J: "INCIDENTE" });
  assert.equal(aplicado.conflitos.length, 1);
  assert.match(aplicado.conflitos[0], /MANUAL.*DA PLANILHA/);
  // A linha sem UTIC da importação anterior não volta mais: a leitura a apaga do armazenamento (11/2026).
  assert.deepEqual(Object.keys(disco.dados).sort(), ["simpress:sebrae-rascunho:campo:UTIC-2026-1:A", "simpress:sebrae-rascunho:campo:UTIC-2026-1:J"]);
  apagarRascunho(disco);
  assert.equal(Object.keys(disco.dados).length, 0);
});

// ---- Rascunho por campo (11/2026): uma chave fixa por campo, sem crescer a cada tecla ----

const CAMPO = "simpress:sebrae-rascunho:campo:";
function registroAntigo(numero, campo, valor, em, importado = "v1", alvo = "novo") {
  return JSON.stringify({ importado_em: importado, numero, campo, valor, alvo, em, instante: 0 });
}

test("100 gravações no mesmo campo deixam uma chave só, com o último valor", () => {
  const disco = armazenamentoFalso();
  for (let i = 0; i < 100; i++) assert.equal(gravarCampoRascunho(disco, "v1", "UTIC-2026-900", "A", `VALOR ${i}`, "novo"), true);
  assert.deepEqual(Object.keys(disco.dados), [`${CAMPO}UTIC-2026-900:A`]);
  assert.equal(lerRascunho(disco, "v1").valores["UTIC-2026-900"].A, "VALOR 99");
});

test("a leitura apaga registros de outra importação sem UTIC e mantém os UTIC", () => {
  const disco = armazenamentoFalso();
  gravarCampoRascunho(disco, "v1", "linha:7", "A", "LINHA ANTIGA", "antigo");
  gravarCampoRascunho(disco, "v1", "UTIC-2026-901", "B", "REDE", "novo");
  gravarCampoRascunho(disco, "v2", "linha:7", "A", "LINHA NOVA", "antigo");
  const lido = lerRascunho(disco, "v2");
  assert.deepEqual(lido.edicoes["linha:7"], { A: "LINHA NOVA" });
  assert.deepEqual(lido.valores["UTIC-2026-901"], { B: "REDE" });
  assert.deepEqual(Object.keys(disco.dados).sort(), [`${CAMPO}UTIC-2026-901:B`, `${CAMPO}v2:linha:7:A`]);
});

test("chaves antigas (uma por tecla, com data) migram para a chave fixa sem perder o rascunho", () => {
  const disco = armazenamentoFalso({
    [`${CAMPO}2026-11-01T10:00:00.000Z:aaa`]: registroAntigo("UTIC-2026-902", "A", "CLI", "2026-11-01T10:00:00.000Z"),
    [`${CAMPO}2026-11-01T10:00:02.000Z:ccc`]: registroAntigo("UTIC-2026-902", "A", "CLIENTE", "2026-11-01T10:00:02.000Z"),
    [`${CAMPO}2026-11-01T10:00:01.000Z:bbb`]: registroAntigo("UTIC-2026-902", "A", "CLIEN", "2026-11-01T10:00:01.000Z"),
    [`${CAMPO}2026-11-01T10:00:03.000Z:ddd`]: registroAntigo("linha:3", "S", "DISPONIBILIDADE", "2026-11-01T10:00:03.000Z", "v1", "antigo"),
  });
  const antes = lerRascunho(armazenamentoFalso({ ...disco.dados }), "v1");
  const lido = lerRascunho(disco, "v1");
  assert.deepEqual(lido.valores, { "UTIC-2026-902": { A: "CLIENTE" } });
  assert.deepEqual(lido.edicoes, { "linha:3": { S: "DISPONIBILIDADE" } });
  assert.deepEqual(Object.keys(disco.dados).sort(), [`${CAMPO}UTIC-2026-902:A`, `${CAMPO}v1:linha:3:S`]);
  const depois = lerRascunho(disco, "v1");
  assert.deepEqual({ valores: depois.valores, edicoes: depois.edicoes, salvoEm: depois.salvoEm }, { valores: antes.valores, edicoes: antes.edicoes, salvoEm: antes.salvoEm });
});

test("migração com a cota cheia: apaga as chaves velhas antes de gravar a nova e não perde o valor", () => {
  const dados = {};
  for (let i = 0; i < 5; i++) dados[`${CAMPO}2026-11-01T10:00:0${i}.000Z:x${i}`] = registroAntigo("UTIC-2026-903", "J", `TIPO ${i}`, `2026-11-01T10:00:0${i}.000Z`);
  const disco = armazenamentoFalso(dados);
  const gravar = disco.setItem;
  disco.setItem = (k, v) => { if (Object.keys(disco.dados).length >= 5) throw new Error("QuotaExceededError"); gravar(k, v); };
  assert.equal(lerRascunho(disco, "v1").valores["UTIC-2026-903"].J, "TIPO 4");
  assert.deepEqual(Object.keys(disco.dados), [`${CAMPO}UTIC-2026-903:J`]);
  assert.equal(lerRascunho(disco, "v1").valores["UTIC-2026-903"].J, "TIPO 4");
});

test("se a gravação da migração falhar, o rascunho lido volta inteiro e a chave antiga fica", () => {
  const antiga = `${CAMPO}2026-11-01T10:00:00.000Z:zzz`;
  const disco = armazenamentoFalso({ [antiga]: registroAntigo("UTIC-2026-904", "D", "FINALIZADO", "2026-11-01T10:00:00.000Z", "v1", "antigo") });
  disco.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.deepEqual(lerRascunho(disco, "v1").edicoes, { "UTIC-2026-904": { D: "FINALIZADO" } });
  assert.deepEqual(Object.keys(disco.dados), [antiga]);
});

test("duas abas no mesmo navegador: campos diferentes do mesmo chamado não se sobrescrevem", () => {
  const disco = armazenamentoFalso(); // o localStorage é um só para as abas
  gravarCampoRascunho(disco, "v1", "UTIC-2026-905", "A", "CLIENTE", "novo"); // aba 1
  gravarCampoRascunho(disco, "v1", "UTIC-2026-905", "J", "INCIDENTE", "novo"); // aba 2
  gravarCampoRascunho(disco, "v1", "UTIC-2026-905", "A", "SIMPRESS", "novo"); // aba 1 de novo
  assert.deepEqual(lerRascunho(disco, "v1").valores["UTIC-2026-905"], { A: "SIMPRESS", J: "INCIDENTE" });
  assert.equal(Object.keys(disco.dados).length, 2);
});

test("status divergente da nova importação não reaplica FINALIZADO e preserva conflito", () => {
  const rascunho = { valores: {}, edicoes: { "UTIC-2026-1": { D: "FINALIZADO" } }, salvoEm: "" };
  const aplicado = aplicarRascunho(rascunho, [], [{ numero: "UTIC-2026-1", valores: { D: "EM ABERTO" } }]);
  assert.equal(aplicado.edicoes["UTIC-2026-1"], undefined);
  assert.match(aplicado.conflitos[0], /FINALIZADO.*EM ABERTO/);
  assert.equal(rascunho.edicoes["UTIC-2026-1"].D, "FINALIZADO");
});

test("gravar campo após falha remove valor antigo mantido apenas em memória", async () => {
  const disco = armazenamentoFalso();
  const salvar = disco.setItem;
  disco.setItem = () => { throw new Error("quota cheia"); };
  const { el, feature } = await renderizarCartoes(CARGA_CARTOES, disco);
  let campo = el["sebrae-novos-lista"].querySelector('[data-sebrae-campo="A"]');
  campo.value = "FALHOU";
  campo.dispatchEvent({ type: "input", currentTarget: campo });
  disco.setItem = salvar;
  campo.value = "SALVO AGORA";
  campo.dispatchEvent({ type: "input", currentTarget: campo });
  await feature.carregarNovosSebrae();
  campo = el["sebrae-novos-lista"].querySelector('[data-sebrae-campo="A"]');
  assert.equal(campo.value, "SALVO AGORA");
});

test("Status manual continua editável na mesma versão da importação", () => {
  const disco = armazenamentoFalso();
  gravarCampoRascunho(disco, "versao-atual", "UTIC-2026-1", "D", "FINALIZADO", "antigo");
  const original = [{ numero: "UTIC-2026-1", valores: { D: "EM ABERTO" } }];
  const mesma = aplicarRascunho(lerRascunho(disco, "versao-atual"), [], original, "versao-atual");
  assert.equal(mesma.edicoes["UTIC-2026-1"].D, "FINALIZADO");
  assert.equal(mesma.conflitos.length, 0);
  const outra = aplicarRascunho(lerRascunho(disco, "nova-versao"), [], original, "nova-versao");
  assert.equal(outra.edicoes["UTIC-2026-1"], undefined);
  assert.equal(outra.conflitos.length, 1);
});

test("rascunho de antigo migra para novo e divergências entre os dois ficam explícitas", () => {
  const numero = "UTIC-2026-1";
  const rascunho = { valores: {}, edicoes: { [numero]: { A: "MANUAL", J: "INCIDENTE" } }, salvoEm: "" };
  const novo = aplicarRascunho(rascunho, [{ numero }], []);
  assert.deepEqual(novo.valores[numero], { A: "MANUAL", J: "INCIDENTE" });
  assert.equal(novo.pendentes.length, 0);
  rascunho.valores[numero] = { A: "OUTRO" };
  const conflito = aplicarRascunho(rascunho, [{ numero }], []);
  assert.equal(conflito.valores[numero].A, undefined);
  assert.match(conflito.conflitos[0], /MANUAL.*OUTRO/);
  assert.equal(rascunho.edicoes[numero].A, "MANUAL");
  assert.equal(rascunho.valores[numero].A, "OUTRO");
});

// ---- Padrões do API SEBRAE nos chamados novos (03/11/2026) ----

const { ehApiSebrae, padroesManuais } = sebraeDashboardModel;
const esvaziarFila = () => new Promise(resolver => setImmediate(resolver));

test("API SEBRAE é reconhecido sem acento, em qualquer caixa e com espaços extras; os padrões são por chamado", () => {
  ["API SEBRAE", "api sebrae", "  Api   Sébrae "].forEach(nome => assert.equal(ehApiSebrae(nome), true, nome));
  ["Camila", "", undefined, "API SEBRAE 2", "SEBRAE"].forEach(nome => assert.equal(ehApiSebrae(nome), false, String(nome)));
  assert.deepEqual({ ...padroesManuais("API SEBRAE") }, { A: "CLIENTE", B: "OUTRO", D: "EM ABERTO", J: "INCIDENTE", S: "DISPONIBILIDADE" });
  assert.deepEqual({ ...padroesManuais({ linha: { I: "api sebrae" } }) }, { A: "CLIENTE", B: "OUTRO", D: "EM ABERTO", J: "INCIDENTE", S: "DISPONIBILIDADE" });
  assert.deepEqual({ ...padroesManuais("Camila") }, { D: "EM ABERTO", S: "DISPONIBILIDADE" });
  assert.deepEqual({ ...padroesManuais(undefined) }, { D: "EM ABERTO", S: "DISPONIBILIDADE" });
});

const softexpertVazio = definida => ({ descricao_finalizacao: "", descricao_definida: definida, pdf: null, finalizacao: null });
const novoDe = (numero, solicitante, softexpert) => ({
  numero, softexpert, cruzamento: { status: "unico", candidatos: 1 },
  linha: { C: numero, G: "Computador travando", H: "Travando.", I: solicitante, F: "", K: "", L: "", N: "" },
});
const cargaCom = formulario => ({ ...CARGA_CARTOES, novos: { ...CARGA_CARTOES.novos, formulario } });
const valorDe = (cartao, letra) => cartao.querySelector(`[data-sebrae-campo="${letra}"]`).value;
const cartaoDe = (el, numero) => el["sebrae-novos-lista"].querySelectorAll("article.sebrae-chamado--novo").find(no => no.querySelector(`[data-sebrae-numero="${numero}"]`));
const puts = chamadas => chamadas.filter(c => c.metodo === "PUT" && c.url.endsWith("/finalizacao"));

test("chamado novo do API SEBRAE nasce com A, B, D, J e S padrão, R vazio e a descrição Revisado. salva; os demais só com D e S", async () => {
  const chamadas = [];
  const carga = cargaCom([
    novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(false)),
    novoDe("UTIC-2026-1501", "Camila", softexpertVazio(false)),
  ]);
  const { el } = await renderizarCartoes(carga, null, chamadas);
  await esvaziarFila();
  const api = cartaoDe(el, "UTIC-2026-1500");
  assert.deepEqual(["A", "B", "D", "J", "R", "S"].map(letra => valorDe(api, letra)), ["CLIENTE", "OUTRO", "EM ABERTO", "INCIDENTE", "", "DISPONIBILIDADE"]);
  assert.equal(api.querySelector("textarea[data-sebrae-descricao]").value, "Revisado.");
  const outro = cartaoDe(el, "UTIC-2026-1501");
  assert.deepEqual(["A", "B", "D", "J", "R", "S"].map(letra => valorDe(outro, letra)), ["", "", "EM ABERTO", "", "", "DISPONIBILIDADE"]);
  assert.equal(outro.querySelector("textarea[data-sebrae-descricao]").value, "");
  // "Revisado." é salvo pelo mesmo PUT do autosave, só no API SEBRAE; nada chama a finalização
  assert.deepEqual(puts(chamadas).map(c => [c.url, JSON.parse(c.corpo)]), [["/api/sebrae/chamados/UTIC-2026-1500/finalizacao", { descricao_finalizacao: "Revisado." }]]);
  assert.equal(chamadas.some(c => c.metodo !== "GET" && c.url.includes("finalizar-softexpert")), false);
});

test("Revisado. não volta depois que a descrição foi guardada, nem se o usuário a apagou", async () => {
  const chamadas = [];
  const carga = cargaCom([
    novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(true)), // apagada: "" guardado
    novoDe("UTIC-2026-1502", "API SEBRAE", { ...softexpertVazio(true), descricao_finalizacao: "Troquei o cabo" }),
  ]);
  const { el } = await renderizarCartoes(carga, null, chamadas);
  await esvaziarFila();
  assert.equal(cartaoDe(el, "UTIC-2026-1500").querySelector("textarea[data-sebrae-descricao]").value, "");
  assert.equal(cartaoDe(el, "UTIC-2026-1502").querySelector("textarea[data-sebrae-descricao]").value, "Troquei o cabo");
  assert.equal(puts(chamadas).length, 0);
  // servidor antigo, sem o campo novo: não presume "ausente"
  const semCampo = cargaCom([novoDe("UTIC-2026-1500", "API SEBRAE", { descricao_finalizacao: "", pdf: null, finalizacao: null })]);
  const outras = [];
  const { el: el2 } = await renderizarCartoes(semCampo, null, outras);
  await esvaziarFila();
  assert.equal(cartaoDe(el2, "UTIC-2026-1500").querySelector("textarea[data-sebrae-descricao]").value, "");
  assert.equal(puts(outras).length, 0);
});

test("o rascunho do usuário vence o padrão do API SEBRAE e campo apagado não é preenchido de novo", async () => {
  const disco = armazenamentoFalso();
  gravarCampoRascunho(disco, "2026-10-28T10:00:00-03:00", "UTIC-2026-1500", "A", "SIMPRESS", "novo");
  gravarCampoRascunho(disco, "2026-10-28T10:00:00-03:00", "UTIC-2026-1500", "B", "", "novo");
  const { el } = await renderizarCartoes(cargaCom([novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(true))]), disco);
  const api = cartaoDe(el, "UTIC-2026-1500");
  assert.deepEqual(["A", "B", "J"].map(letra => valorDe(api, letra)), ["SIMPRESS", "", "INCIDENTE"]);
});

test("o API SEBRAE só com padrões não é tratado como trabalhado e finalizar continua sendo clique do usuário", async () => {
  const chamadas = [];
  const carga = cargaCom([
    novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(false)),
    novoDe("UTIC-2026-1501", "Camila", softexpertVazio(true)),
  ]);
  const { el } = await renderizarCartoes(carga, null, chamadas);
  await esvaziarFila();
  const botao = (cartao) => cartao.querySelector("button[data-sebrae-finalizar]");
  // clicar com D em EM ABERTO só avisa o que falta (nenhuma chamada de finalização)
  botao(cartaoDe(el, "UTIC-2026-1500")).dispatchEvent({ type: "click", currentTarget: botao(cartaoDe(el, "UTIC-2026-1500")) });
  await esvaziarFila();
  assert.equal(chamadas.some(c => c.metodo === "POST" && c.url.includes("finalizar-softexpert")), false);
  // o usuário finaliza o 1501 à mão; o 1500, que só tem os padrões, não vai no corpo
  const outro = cartaoDe(el, "UTIC-2026-1501");
  const editar = (letra, valor) => { const campo = outro.querySelector(`[data-sebrae-campo="${letra}"]`); campo.value = valor; campo.dispatchEvent({ type: "input", currentTarget: campo }); };
  editar("A", "CLIENTE"); editar("J", "INCIDENTE"); editar("D", "FINALIZADO"); editar("R", "2026-10-30T14:05");
  const texto = outro.querySelector("textarea[data-sebrae-descricao]");
  texto.value = "Feito.";
  texto.dispatchEvent({ type: "change", currentTarget: texto });
  await esvaziarFila();
  botao(outro).dispatchEvent({ type: "click", currentTarget: botao(outro) });
  for (let i = 0; i < 20 && !chamadas.some(c => c.metodo === "POST" && c.url.includes("finalizar-softexpert")); i++) await esvaziarFila();
  const envio = chamadas.filter(c => c.metodo === "POST" && c.url.includes("finalizar-softexpert"));
  assert.equal(envio.length, 1);
  const corpo = JSON.parse(envio[0].corpo);
  assert.equal(corpo.numero, "UTIC-2026-1501");
  assert.deepEqual(corpo.chamados.map(c => c.numero), ["UTIC-2026-1501"]);
});

test("API SEBRAE: trocar D para FINALIZADO, digitar R e clicar leva A, B, J e S padrão e o R no corpo; recarregar com a descrição guardada não reaplica nem duplica o PUT", async () => {
  const chamadas = [];
  const { el, app } = await renderizarCartoes(cargaCom([novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(false))]), null, chamadas);
  await esvaziarFila();
  const dialogos = [];
  app.confirmarAcao = async opcoes => { dialogos.push(opcoes); return true; };
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  const digitar = (letra, valor) => { const campo = cartao.querySelector(`[data-sebrae-campo="${letra}"]`); campo.value = valor; campo.dispatchEvent({ type: "input", currentTarget: campo }); };
  digitar("D", "FINALIZADO");
  digitar("R", "2026-10-30T14:05");
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  const envios = () => chamadas.filter(c => c.metodo === "POST" && c.url.includes("finalizar-softexpert"));
  for (let i = 0; i < 20 && !envios().length; i++) await esvaziarFila();
  assert.equal(envios().length, 1);
  const corpo = JSON.parse(envios()[0].corpo);
  assert.deepEqual(corpo.chamados, [{ numero: "UTIC-2026-1500", A: "CLIENTE", B: "OUTRO", D: "FINALIZADO", J: "INCIDENTE", R: "30/10/2026 14:05", S: "DISPONIBILIDADE" }]);
  assert.equal(corpo.encerramento, "30/10/2026 14:05");
  assert.match(dialogos[0].mensagem, /DT ENCERRAMENTO \(R\): 30\/10\/2026 14:05\./, "o diálogo mostra a data que vai ao servidor");
  assert.equal(puts(chamadas).length, 1); // só o "Revisado." inicial; salvar de novo no clique não repete o mesmo texto
  // nova carga já com "Revisado." guardado no servidor: nada é reaplicado nem reenviado
  const outras = [];
  const { el: el2 } = await renderizarCartoes(cargaCom([novoDe("UTIC-2026-1500", "API SEBRAE", { ...softexpertVazio(true), descricao_finalizacao: "Revisado." })]), null, outras);
  await esvaziarFila();
  assert.equal(cartaoDe(el2, "UTIC-2026-1500").querySelector("textarea[data-sebrae-descricao]").value, "Revisado.");
  assert.equal(puts(outras).length, 0);
});

test("chamado incerto: o diálogo diz que só confere a central, sem clicar Finalizar de novo", async () => {
  const chamadas = [];
  const soft = { ...softexpertVazio(true), descricao_finalizacao: "Feito.", finalizacao: { status: "incerto", em: "", encerrado_em: "" } };
  const { el, app } = await renderizarCartoes(cargaCom([novoDe("UTIC-2026-1502", "Fulano Teste", soft)]), null, chamadas);
  await esvaziarFila();
  const dialogos = [];
  app.confirmarAcao = async opcoes => { dialogos.push(opcoes); return false; };
  const cartao = cartaoDe(el, "UTIC-2026-1502");
  const digitar = (letra, valor) => { const campo = cartao.querySelector(`[data-sebrae-campo="${letra}"]`); campo.value = valor; campo.dispatchEvent({ type: "input", currentTarget: campo }); };
  digitar("A", "CLIENTE");
  digitar("D", "FINALIZADO");
  digitar("J", "INCIDENTE");
  digitar("R", "2026-10-30T14:05");
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  for (let i = 0; i < 20 && !dialogos.length; i++) await esvaziarFila();
  assert.equal(dialogos.length, 1);
  assert.equal(dialogos[0].titulo, "Conferir no SoftExpert");
  assert.match(dialogos[0].mensagem, /não clica de novo: só confere a central de tarefas/);
  assert.match(dialogos[0].mensagem, /DT ENCERRAMENTO \(R\): 30\/10\/2026 14:05\./);
  assert.equal(chamadas.filter(c => c.metodo === "POST" && c.url.includes("finalizar-softexpert")).length, 0); // cancelado: nada sai
});

// ---- Atualizar Dashboard envia ao SharePoint junto (09/11/2026) ----

const POST_ATUALIZAR = "/api/sebrae/dashboard/atualizar";
const AVISO_SEM_DESCRICAO = "Não serão finalizados no SoftExpert: UTIC-2026-1501 (sem descrição para finalizar).";

/** Roda `atualizarDashboardSebrae` com o diálogo respondendo `resposta` (true, false ou null) e devolve o que foi ao servidor e o que a tela mostrou. */
async function atualizarDashboardCom({ carga, resposta, retorno = {}, marcar = [], editar = [], armazenamento = null }) {
  const posts = [];
  const apiFetch = async (url, opcoes = {}) => {
    if (opcoes.method === "POST" && url === POST_ATUALIZAR) {
      posts.push(JSON.parse(opcoes.body));
      // `retorno` função: pode lançar o erro do servidor (ex.: 409) conforme o corpo enviado
      const extra = typeof retorno === "function" ? retorno(posts[posts.length - 1]) : retorno;
      return { arquivo: "Dashboard.xlsx", conteudo_base64: "AA==", linhas: [{ tipo: "novo" }], base: { importado_em: "2026-10-28T10:00:00-03:00" }, ...extra };
    }
    return carga;
  };
  const { el, feature, app } = await renderizarCartoes(carga, armazenamento, apiFetch);
  await esvaziarFila();
  global.window.URL = { createObjectURL: () => "blob:teste", revokeObjectURL() {} };
  for (const numero of marcar) {
    // D=FINALIZADO sempre com a DT ENCERRAMENTO (R) digitada: sem ela o Atualizar fica bloqueado (regra de 24/11/2026)
    for (const [letra, valor] of [["D", "FINALIZADO"], ["R", "2026-10-30T14:05"]]) {
      const campo = cartaoDe(el, numero).querySelector(`[data-sebrae-campo="${letra}"]`);
      campo.value = valor;
      campo.dispatchEvent({ type: "input", currentTarget: campo });
    }
  }
  // editar: [lista, número, letra, valor]; a lista é o id do painel ("sebrae-novos-lista" ou "sebrae-antigos-lista")
  for (const [lista, numero, letra, valor] of editar) {
    const campo = el[lista].querySelectorAll(`[data-sebrae-campo="${letra}"]`).find(no => no.dataset.sebraeNumero === numero);
    campo.value = valor;
    campo.dispatchEvent({ type: "input", currentTarget: campo });
  }
  const dialogos = [];
  const toasts = [];
  let nudges = 0;
  app.confirmarAcao = async opcoes => { dialogos.push(opcoes); return resposta; };
  app.showToast = (texto, tipo) => toasts.push([texto, tipo]);
  app.atualizarEstadoAutomacao = () => { nudges += 1; };
  await feature.atualizarDashboardSebrae();
  return { posts, dialogos, toasts, nudges, status: el["sebrae-atualizar-status"].textContent };
}

const ENVIO_INICIADO = { enviar: { iniciado: true, motivo: "" } };
const UM_FINALIZAVEL = () => cargaCom([novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(false))]);
const FINALIZAVEL_E_SEM_DESCRICAO = () => cargaCom([
  novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(false)),
  novoDe("UTIC-2026-1501", "Camila", softexpertVazio(true)),
]);

test("Atualizar Dashboard sem chamado a finalizar não abre diálogo, pede o envio ao SharePoint e avisa quando o envio começou", async () => {
  const { posts, dialogos, toasts, nudges, status } = await atualizarDashboardCom({ carga: CARGA_CARTOES, resposta: true, retorno: ENVIO_INICIADO });
  assert.equal(dialogos.length, 0);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].finalizar_softexpert, false);
  assert.equal(posts[0].enviar_sharepoint, true);
  assert.deepEqual(toasts, [["Dashboard atualizado. Enviando ao SharePoint…", "success"]]);
  assert.equal(nudges, 1, "avisa a Automação para mostrar a rotina enviar");
  assert.doesNotMatch(status, /não foi enviado/);
});

test("envio que não começou aparece no aviso e na linha de status, com o motivo, sem puxar a consulta da Automação", async () => {
  const retorno = { enviar: { iniciado: false, motivo: "A automação não está disponível neste servidor." } };
  const { toasts, nudges, status } = await atualizarDashboardCom({ carga: CARGA_CARTOES, resposta: true, retorno });
  const texto = "Dashboard atualizado, mas não foi enviado ao SharePoint: A automação não está disponível neste servidor. Use Enviar ao SharePoint.";
  assert.deepEqual(toasts, [[texto, "warning"]]);
  assert.ok(status.includes(texto));
  assert.equal(nudges, 0);
  // resposta de servidor antigo, sem o campo enviar: texto de antes
  const antigo = await atualizarDashboardCom({ carga: CARGA_CARTOES, resposta: true });
  assert.deepEqual(antigo.toasts, [["Dashboard atualizado. Use Enviar ao SharePoint para sobrepor o arquivo.", "success"]]);
});

test("diálogo com chamado a finalizar: Atualizar e finalizar finaliza e envia, Atualizar sem finalizar e Esc só atualizam, sem enviar", async () => {
  const casos = [
    ["botão Atualizar e finalizar", true, { finalizar_softexpert: true, enviar_sharepoint: true }],
    ["botão Atualizar sem finalizar", false, { finalizar_softexpert: false, enviar_sharepoint: false }],
    ["Esc ou fechar o diálogo", null, { finalizar_softexpert: false, enviar_sharepoint: false }],
  ];
  for (const [nome, resposta, esperado] of casos) {
    const { posts, dialogos, status } = await atualizarDashboardCom({ carga: UM_FINALIZAVEL(), resposta, marcar: ["UTIC-2026-1500"] });
    assert.equal(dialogos.length, 1, nome);
    assert.equal(dialogos[0].confirmar, "Atualizar e finalizar", nome);
    assert.equal(dialogos[0].cancelar, "Atualizar sem finalizar", nome);
    assert.match(dialogos[0].mensagem, /UTIC-2026-1500/, nome);
    assert.equal(posts.length, 1, nome);
    assert.equal(posts[0].finalizar_softexpert, esperado.finalizar_softexpert, nome);
    assert.equal(posts[0].enviar_sharepoint, esperado.enviar_sharepoint, nome);
    if (resposta !== true) assert.match(status, /nenhum chamado foi finalizado no SoftExpert/, nome);
  }
});

test("409 de chamado aberto com sem_dados: o modal Forçar avisa que forçar não finaliza no SoftExpert", async () => {
  const retorno = corpo => {
    if (corpo.forcar_finalizacao) return {};
    const erro = new Error("aberto");
    erro.status = 409;
    erro.detail = { codigo: "chamado_aberto_softexpert", numeros: ["UTIC-2026-1501"], sem_dados: ["UTIC-2026-1501"], fila_lida_em_texto: "03/12/2026 09:15" };
    throw erro;
  };
  const { posts, dialogos } = await atualizarDashboardCom({ carga: FINALIZAVEL_E_SEM_DESCRICAO(), resposta: true, retorno, marcar: ["UTIC-2026-1500", "UTIC-2026-1501"] });
  const forcar = dialogos.find(d => d.confirmar === "Forçar finalização");
  assert.ok(forcar, "abre o modal Forçar");
  assert.ok(forcar.mensagem.includes("Falta descrição ou DT ENCERRAMENTO em UTIC-2026-1501: forçar não finaliza no SoftExpert."));
  assert.equal(posts.length, 2);
  assert.equal(posts[1].forcar_finalizacao, true);
  // sem sem_dados (servidor antigo ou nenhum pulado): a frase não aparece
  const semCampo = corpo => {
    if (corpo.forcar_finalizacao) return {};
    const erro = new Error("aberto");
    erro.status = 409;
    erro.detail = { codigo: "chamado_aberto_softexpert", numeros: ["UTIC-2026-1500"], fila_lida_em_texto: "03/12/2026 09:15" };
    throw erro;
  };
  const outro = await atualizarDashboardCom({ carga: UM_FINALIZAVEL(), resposta: true, retorno: semCampo, marcar: ["UTIC-2026-1500"] });
  assert.doesNotMatch(outro.dialogos.find(d => d.confirmar === "Forçar finalização").mensagem, /Falta descrição/);
});

test("FINALIZADO que não pode ser finalizado aparece com número e motivo no diálogo e na linha de status, sem calar", async () => {
  const comDialogo = await atualizarDashboardCom({ carga: FINALIZAVEL_E_SEM_DESCRICAO(), resposta: false, marcar: ["UTIC-2026-1500", "UTIC-2026-1501"] });
  assert.equal(comDialogo.dialogos.length, 1);
  assert.ok(comDialogo.dialogos[0].mensagem.includes(AVISO_SEM_DESCRICAO));
  assert.ok(comDialogo.status.includes(AVISO_SEM_DESCRICAO));
});

test("só FINALIZADO sem descrição: pede confirmação antes de enviar ao SharePoint sem passar pelo SoftExpert", async () => {
  const casos = [
    ["botão Atualizar e enviar", true, true],
    ["botão Atualizar sem enviar", false, false],
    ["Esc ou fechar o diálogo", null, false],
  ];
  for (const [nome, resposta, enviar] of casos) {
    const { posts, dialogos, status } = await atualizarDashboardCom({ carga: FINALIZAVEL_E_SEM_DESCRICAO(), resposta, marcar: ["UTIC-2026-1501"] });
    assert.equal(dialogos.length, 1, nome);
    assert.equal(dialogos[0].titulo, "Enviar ao SharePoint sem finalizar no SoftExpert", nome);
    assert.equal(dialogos[0].confirmar, "Atualizar e enviar", nome);
    assert.equal(dialogos[0].cancelar, "Atualizar sem enviar", nome);
    assert.ok(dialogos[0].mensagem.includes(AVISO_SEM_DESCRICAO), nome);
    assert.equal(posts.length, 1, nome);
    assert.equal(posts[0].finalizar_softexpert, false, nome);
    assert.equal(posts[0].enviar_sharepoint, enviar, nome);
    assert.ok(status.includes(AVISO_SEM_DESCRICAO), nome);
  }
});

test("o lápis abre o editor com o texto atual, salva só no site e a restauração volta ao original", async () => {
  const chamadas = [];
  const { el } = await renderizarCartoes(cargaCom([novoDe("UTIC-2026-1500", "Camila", softexpertVazio(false))]), null, chamadas);
  await esvaziarFila();
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  const lapis = cartao.querySelector("button[data-sebrae-editar-descricao]");
  assert.equal(lapis.getAttribute("aria-label"), "Editar descrição de UTIC-2026-1500");
  assert.equal(lapis.getAttribute("aria-expanded"), "false");
  const editor = cartao.querySelector(".sebrae-descricao__editor");
  const selo = cartao.querySelector(".sebrae-descricao__selo");
  const restaurar = cartao.querySelector("button[data-sebrae-restaurar-descricao]");
  assert.equal(editor.hidden, true);
  assert.equal(selo.hidden, true, "sem edição não há selo");
  assert.equal(restaurar.hidden, true, "sem edição não há o que restaurar");
  assert.equal(lapis.parentNode.className, "sebrae-descricao", "botão dentro do summary é nested-interactive no axe");
  lapis.click();
  assert.equal(editor.hidden, false);
  assert.equal(lapis.getAttribute("aria-expanded"), "true");
  const texto = cartao.querySelector("textarea[data-sebrae-descricao-editada]");
  assert.equal(texto.value, "Travando.");
  texto.value = "Travando. Cliente também reclamou do teclado.";
  cartao.querySelector("button[data-sebrae-salvar-descricao]").click();
  await esvaziarFila();
  const descricoes = chamadas.filter(c => c.metodo === "PUT" && c.url.endsWith("/descricao"));
  assert.deepEqual(descricoes.map(c => [c.url, JSON.parse(c.corpo)]), [["/api/sebrae/chamados/UTIC-2026-1500/descricao", { descricao: "Travando. Cliente também reclamou do teclado." }]]);
  assert.equal(editor.hidden, true);
  assert.equal(selo.hidden, false);
  assert.equal(restaurar.hidden, false);
  assert.equal(puts(chamadas).filter(c => c.url.endsWith("/finalizacao")).length, 0, "editar a descrição nunca finaliza nem grava a descrição de finalização");
  restaurar.click();
  await esvaziarFila();
  assert.deepEqual(JSON.parse(chamadas.filter(c => c.url.endsWith("/descricao")).pop().corpo), { descricao: "" });
  assert.equal(selo.hidden, true);
});

// ---- Título (G) nos cartões e lápis da descrição (H) em todo antigo com UTIC (11/2026) ----

const cartaoAntigoDe = (el, numero) => el["sebrae-antigos-lista"].querySelectorAll("details.sebrae-antigo").find(no => no.dataset.numero === numero);
const campoG = cartao => cartao.querySelector('[data-sebrae-campo="G"]');

test("Título (G) do chamado novo: nasce com o título do SoftExpert, não grava rascunho ao abrir, acompanha o assunto e só o texto digitado vira rascunho", async () => {
  const disco = armazenamentoFalso();
  const { el } = await renderizarCartoes(CARGA_CARTOES, disco);
  await esvaziarFila();
  const cartao = cartaoDe(el, "UTIC-2026-1378");
  const g = campoG(cartao);
  assert.equal(g.value, "Computador travando");
  assert.equal(g.maxLength, 300);
  assert.notEqual(g.disabled, true, "G é sempre editável");
  assert.equal(g.getAttribute("list"), null, "texto livre, sem lista de sugestões");
  assert.ok(cartao.textContent.includes("Título (G)"));
  assert.equal(lerRascunho(disco, "2026-10-28T10:00:00-03:00").valores["UTIC-2026-1378"]?.G, undefined, "o valor inicial não vira rascunho");
  // digitar muda o assunto do cartão e o da linha recolhida, e só então grava o rascunho
  g.value = "Computador travando na recepção";
  g.dispatchEvent({ type: "input", currentTarget: g });
  assert.equal(cartao.querySelector(".sebrae-chamado__assunto").textContent, "Computador travando na recepção");
  assert.equal(el["sebrae-novos-lista"].querySelector("details.sebrae-novo .sebrae-antigo__assunto").textContent, "Computador travando na recepção");
  assert.equal(lerRascunho(disco, "2026-10-28T10:00:00-03:00").valores["UTIC-2026-1378"].G, "Computador travando na recepção");
  // apagar tudo volta ao título do SoftExpert (vazio nunca apaga)
  g.value = "   ";
  g.dispatchEvent({ type: "input", currentTarget: g });
  assert.equal(cartao.querySelector(".sebrae-chamado__assunto").textContent, "Computador travando");
});

test("Título (G) do novo: Atualizar leva G só quando foi digitado; sem edição o corpo não tem G", async () => {
  const semEdicao = await atualizarDashboardCom({ carga: CARGA_CARTOES, resposta: false, retorno: ENVIO_INICIADO });
  assert.equal(semEdicao.posts.length, 1);
  assert.equal("G" in semEdicao.posts[0].chamados[0], false);
  const comEdicao = await atualizarDashboardCom({ carga: CARGA_CARTOES, resposta: false, retorno: ENVIO_INICIADO, editar: [["sebrae-novos-lista", "UTIC-2026-1378", "G", "  Computador travando na recepção "]] });
  assert.equal(comEdicao.posts[0].chamados[0].G, "Computador travando na recepção");
  assert.equal(comEdicao.posts[0].chamados[0].numero, "UTIC-2026-1378", "o chamado continua identificado pelo número UTIC");
});

test("Título (G) do antigo em aberto: vem do Dashboard, aparece em UTIC e linha:N, e só a edição diferente vai em edicoes", async () => {
  const { el } = await renderizarCartoes(CARGA_CARTOES);
  await esvaziarFila();
  const utic = cartaoAntigoDe(el, "UTIC-2026-1200");
  const semUtic = cartaoAntigoDe(el, "linha:27");
  assert.equal(campoG(utic).value, "Teclado sem resposta");
  assert.equal(campoG(semUtic).value, "Impressora offline");
  assert.equal(campoG(utic).maxLength, 300);
  campoG(utic).value = "Teclado sem resposta, trocado";
  campoG(utic).dispatchEvent({ type: "input", currentTarget: campoG(utic) });
  assert.equal(utic.querySelector(".sebrae-chamado__assunto").textContent, "Teclado sem resposta, trocado");
  assert.equal(utic.querySelector(".sebrae-antigo__assunto").textContent, "Teclado sem resposta, trocado");

  const mudou = await atualizarDashboardCom({ carga: CARGA_CARTOES, resposta: false, retorno: ENVIO_INICIADO,
    editar: [["sebrae-antigos-lista", "UTIC-2026-1200", "G", "Teclado sem resposta, trocado"], ["sebrae-antigos-lista", "linha:27", "G", "Impressora offline"]] });
  assert.deepEqual(mudou.posts[0].edicoes, [{ numero: "UTIC-2026-1200", G: "Teclado sem resposta, trocado" }], "G igual ao Dashboard (linha:27) não vai");
  const vazio = await atualizarDashboardCom({ carga: CARGA_CARTOES, resposta: false, retorno: ENVIO_INICIADO, editar: [["sebrae-antigos-lista", "UTIC-2026-1200", "G", "  "]] });
  assert.deepEqual(vazio.posts[0].edicoes, [], "G em branco nunca apaga");
});

test("Título (G) digitado sobrevive a recarregar a página, no novo e no antigo", async () => {
  const disco = armazenamentoFalso();
  const primeira = await renderizarCartoes(CARGA_CARTOES, disco);
  await esvaziarFila();
  const novo = campoG(cartaoDe(primeira.el, "UTIC-2026-1378"));
  novo.value = "Título do novo";
  novo.dispatchEvent({ type: "input", currentTarget: novo });
  const antigo = campoG(cartaoAntigoDe(primeira.el, "UTIC-2026-1200"));
  antigo.value = "Título do antigo";
  antigo.dispatchEvent({ type: "input", currentTarget: antigo });
  const segunda = await renderizarCartoes(CARGA_CARTOES, disco);
  await esvaziarFila();
  assert.equal(campoG(cartaoDe(segunda.el, "UTIC-2026-1378")).value, "Título do novo");
  assert.equal(campoG(cartaoAntigoDe(segunda.el, "UTIC-2026-1200")).value, "Título do antigo");
});

test("o lápis da descrição aparece em todo antigo com UTIC (lido ou não), nunca em linha:N, e o texto inicial é o H do Dashboard ou a leitura", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario = [];
  carga.importado.abertos[0].descricao = "H do Dashboard.";
  carga.importado.abertos.push({ numero: "UTIC-2026-1201", titulo: "Mouse", chamado: "UTIC-2026-1201", usuario: "Ana", automaticos: {}, automaticos_sugeridos: {},
    valores: { A: "", B: "", D: "EM ABERTO", J: "", R: "", S: "" }, softexpert: { descricao_finalizacao: "", pdf: null, finalizacao: null },
    leitura_softexpert: { titulo: "Mouse", solicitante: "Ana", descricao: "Da leitura.", atendimento: "Feito.", habilitada_em: "" } });
  const { el } = await renderizarCartoes(carga);
  await esvaziarFila();
  const naoLido = cartaoAntigoDe(el, "UTIC-2026-1200");
  const lido = cartaoAntigoDe(el, "UTIC-2026-1201");
  const semUtic = cartaoAntigoDe(el, "linha:27");
  assert.ok(naoLido.querySelector("button[data-sebrae-editar-descricao]"), "antigo ainda não lido, mas com H no Dashboard, tem lápis");
  assert.ok(lido.querySelector("button[data-sebrae-editar-descricao]"));
  assert.equal(semUtic.querySelector("button[data-sebrae-editar-descricao]"), null, "linha:<n> não tem lápis");
  naoLido.querySelector("button[data-sebrae-editar-descricao]").click();
  assert.equal(naoLido.querySelector("textarea[data-sebrae-descricao-editada]").value, "H do Dashboard.");
  lido.querySelector("button[data-sebrae-editar-descricao]").click();
  assert.equal(lido.querySelector("textarea[data-sebrae-descricao-editada]").value, "Da leitura.");
  assert.match(naoLido.textContent, /Ainda não lido no SoftExpert/, "a dica de leitura continua");
  assert.equal(lido.textContent.includes("Atendimento realizado"), true);
  assert.equal(naoLido.textContent.includes("Atendimento realizado"), false, "sem leitura não há atendimento");
});

test("descrição editada no lápis de um antigo habilita Atualizar sozinha, restaurar desabilita de novo e o texto nunca viaja no corpo nem chama o SoftExpert", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario = [];
  carga.importado.abertos[0].descricao = "H do Dashboard.";
  const chamadas = [];
  const posts = [];
  const apiFetch = async (url, opcoes = {}) => {
    chamadas.push({ url, metodo: opcoes.method || "GET" });
    if (opcoes.method === "PUT" && url.endsWith("/descricao")) {
      const texto = JSON.parse(opcoes.body).descricao;
      return { descricao: texto || "H do Dashboard.", descricao_editada: texto };
    }
    if (opcoes.method === "POST" && url === POST_ATUALIZAR) { posts.push(JSON.parse(opcoes.body)); return { arquivo: "Dashboard.xlsx", conteudo_base64: "AA==", linhas: [], base: { importado_em: "2026-10-28T10:00:00-03:00" }, ...ENVIO_INICIADO }; }
    return carga;
  };
  const { el, feature, app } = await renderizarCartoes(carga, null, apiFetch);
  await esvaziarFila();
  global.window.URL = { createObjectURL: () => "blob:teste", revokeObjectURL() {} };
  app.atualizarEstadoAutomacao = () => {};
  const botaoAtualizar = el["btn-sebrae-atualizar"];
  assert.equal(botaoAtualizar.disabled, true, "sem nada a enviar");
  await feature.atualizarDashboardSebrae();
  assert.equal(posts.length, 0, "sem alteração o clique não envia");
  const cartao = cartaoAntigoDe(el, "UTIC-2026-1200");
  const editar = texto => {
    cartao.querySelector("button[data-sebrae-editar-descricao]").click();
    cartao.querySelector("textarea[data-sebrae-descricao-editada]").value = texto;
    cartao.querySelector("button[data-sebrae-salvar-descricao]").click();
  };
  editar("H novo, escrito no site.");
  await esvaziarFila();
  assert.equal(botaoAtualizar.disabled, false, "H editado e ainda não enviado habilita Atualizar");
  const feedback = cartao.querySelector(".sebrae-descricao__feedback").textContent;
  assert.match(feedback, /coluna H do Dashboard/);
  assert.match(feedback, /SoftExpert não recebe/);
  assert.equal(cartao.querySelector(".sebrae-descricao__selo").hidden, false);
  // restaurar: o texto volta ao original e não há mais o que enviar; o aviso diz que um H já enviado não é desfeito
  cartao.querySelector("button[data-sebrae-restaurar-descricao]").click();
  await esvaziarFila();
  assert.equal(botaoAtualizar.disabled, true);
  assert.match(cartao.querySelector(".sebrae-descricao__feedback").textContent, /não é desfeito/);
  // edita de novo e atualiza: o corpo não leva a descrição (o servidor a lê do estado local)
  editar("H novo, escrito no site.");
  await esvaziarFila();
  await feature.atualizarDashboardSebrae();
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].chamados, []);
  assert.deepEqual(posts[0].edicoes, []);
  assert.equal(JSON.stringify(posts[0]).includes("H novo"), false, "a descrição editada não viaja no corpo de Atualizar");
  assert.equal(posts[0].finalizar_softexpert, false, "só atualiza o Dashboard; nada vai ao SoftExpert");
  assert.deepEqual(chamadas.filter(c => c.metodo !== "GET").map(c => `${c.metodo} ${c.url}`), [...Array(3).fill("PUT /api/sebrae/chamados/UTIC-2026-1200/descricao"), `POST ${POST_ATUALIZAR}`]);
});

test("descrição já editada e ainda não enviada ao Dashboard: ao recarregar mostra o texto editado, o selo e Atualizar habilitado", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario = [];
  carga.importado.abertos[0].descricao = "H antigo.";
  carga.importado.abertos[0].softexpert = { descricao_finalizacao: "", pdf: null, finalizacao: null, descricao_editada: "Editada antes de recarregar." };
  const { el } = await renderizarCartoes(carga);
  await esvaziarFila();
  const cartao = cartaoAntigoDe(el, "UTIC-2026-1200");
  assert.equal(cartao.querySelector(".sebrae-descricao__selo").hidden, false);
  assert.equal(el["btn-sebrae-atualizar"].disabled, false);
  cartao.querySelector("button[data-sebrae-editar-descricao]").click();
  assert.equal(cartao.querySelector("textarea[data-sebrae-descricao-editada]").value, "Editada antes de recarregar.");
  // já igual ao H do Dashboard: não há o que enviar
  carga.importado.abertos[0].descricao = "Editada antes de recarregar.";
  const { el: el2 } = await renderizarCartoes(carga);
  await esvaziarFila();
  assert.equal(el2["btn-sebrae-atualizar"].disabled, true);
});

test("descricaoJaNoDashboard compara na mesma forma do servidor: uma linha, sem apóstrofo protetor e tolerando o corte de 2000 do H lido", () => {
  const { descricaoJaNoDashboard: jaNoDashboard } = sebraeDashboardModel;
  assert.equal(jaNoDashboard("Cartucho trocado.", "Cartucho trocado."), true);
  assert.equal(jaNoDashboard("  linha 1\n\nlinha   2  ", "linha 1 linha 2"), true, "Enter e espaço duplo viram um espaço no Dashboard");
  assert.equal(jaNoDashboard("-trocar toner", "-trocar toner"), true);
  assert.equal(jaNoDashboard("'-trocar toner", "-trocar toner"), true, "o apóstrofo protetor não fica na célula lida");
  assert.equal(jaNoDashboard("'=1+1", "=1+1"), true);
  assert.equal(jaNoDashboard("'abc", "abc"), false, "apóstrofo que não protege fórmula é texto do usuário");
  assert.equal(jaNoDashboard("outro texto", "Cartucho trocado."), false);
  const longa = "palavra ".repeat(300).trim();
  assert.equal(jaNoDashboard(longa, longa.slice(0, 2000)), true, "H lido cortado em 2000: só o começo precisa bater");
  assert.equal(jaNoDashboard(longa, (longa + " ").slice(0, 2000)), true, "o corte pode terminar num espaço");
  assert.equal(jaNoDashboard("x".repeat(2500), "y".repeat(2000)), false, "corte com começo diferente continua pendente");
  assert.equal(jaNoDashboard("x".repeat(1999) + "yz", "x".repeat(1999)), false, "abaixo de 2000 não houve corte: texto maior é diferente");
  assert.equal(jaNoDashboard("abc", ""), false, "H vazio e texto editado: há o que enviar");
});

test("depois de reimportar o Dashboard enviado, descrição com Enter, início de fórmula ou acima de 2000 não deixa Atualizar habilitado; texto diferente deixa", async () => {
  const longa = "palavra ".repeat(300).trim();
  const casos = [
    ["Enter e espaço duplo", "linha 1\n\nlinha   2", "linha 1 linha 2", true],
    ["início de fórmula", "-trocar toner", "-trocar toner", true],
    ["acima de 2000", longa, longa.slice(0, 2000), true],
    ["texto diferente", "H novo", "H do Dashboard.", false],
  ];
  for (const [nome, editada, h, igual] of casos) {
    const carga = structuredClone(CARGA_CARTOES);
    carga.novos.formulario = [];
    carga.importado.abertos[0].descricao = h;
    carga.importado.abertos[0].softexpert = { descricao_finalizacao: "", pdf: null, finalizacao: null, descricao_editada: editada };
    const { el } = await renderizarCartoes(carga);
    await esvaziarFila();
    assert.equal(el["btn-sebrae-atualizar"].disabled, igual, nome);
  }
});

test("Título (G) de antigo com título original acima de 300 caracteres abre cortado em 300, para o Atualizar não voltar 422", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario = [];
  carga.importado.abertos[0].titulo = "t".repeat(400);
  const { el } = await renderizarCartoes(carga);
  await esvaziarFila();
  const g = campoG(cartaoAntigoDe(el, "UTIC-2026-1200"));
  assert.equal(g.value.length, 300);
  assert.equal(g.maxLength, 300);
  assert.equal(el["btn-sebrae-atualizar"].disabled, true, "o valor inicial cortado não conta como edição");
});

test("campo de observação é renderizado na Zona 2 em novos, antigos (com UTIC e linha:N) e finalizados", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario[0].observacao = "Observação de chamado novo.";
  carga.importado.abertos[0].observacao = "Observação de chamado antigo UTIC.";
  carga.importado.abertos[1].observacao = "Observação de antigo linha:27.";
  carga.importado.finalizados[0].observacao = "Observação de chamado finalizado.";

  const { el } = await renderizarCartoes(carga);

  // Novo: na Zona 2 (Classificação operacional)
  const cartaoNovo = el["sebrae-novos-lista"].querySelector("article.sebrae-chamado--novo");
  const zonasNovo = cartaoNovo.querySelectorAll(".sebrae-zona");
  assert.equal(zonasNovo.length, 3, "preserva o layout de exatamente 3 zonas");
  const zona2Novo = zonasNovo[1];
  assert.equal(zona2Novo.querySelector(".sebrae-zona__titulo").textContent, "Classificação operacional");
  const obsNovo = zona2Novo.querySelector('textarea[data-sebrae-observacao="UTIC-2026-1378"]');
  assert.ok(obsNovo);
  assert.equal(obsNovo.value, "Observação de chamado novo.");
  assert.equal(Boolean(obsNovo.readOnly), false);
  const feedbackNovo = zona2Novo.querySelector(".sebrae-obs__feedback");
  assert.ok(feedbackNovo);
  assert.equal(feedbackNovo.textContent, "Salva automaticamente.");

  // Antigo com UTIC:
  const cartaoAntigoUtic = el["sebrae-antigos-lista"].querySelectorAll("details.sebrae-antigo")[0];
  const obsAntigoUtic = cartaoAntigoUtic.querySelector('textarea[data-sebrae-observacao="UTIC-2026-1200"]');
  assert.ok(obsAntigoUtic);
  assert.equal(obsAntigoUtic.value, "Observação de chamado antigo UTIC.");
  assert.equal(Boolean(obsAntigoUtic.readOnly), false);
  const feedbackAntigoUtic = cartaoAntigoUtic.querySelector(".sebrae-obs__feedback");
  assert.ok(feedbackAntigoUtic);

  // Antigo sem UTIC (linha:27):
  const cartaoAntigoLinha = el["sebrae-antigos-lista"].querySelectorAll("details.sebrae-antigo")[1];
  const obsAntigoLinha = cartaoAntigoLinha.querySelector('textarea[data-sebrae-observacao="linha:27"]');
  assert.ok(obsAntigoLinha);
  assert.equal(obsAntigoLinha.value, "Observação de antigo linha:27.");
  assert.equal(Boolean(obsAntigoLinha.readOnly), false);

  // Finalizado (React): a loja leva o texto; o textarea só leitura e a falta de feedback ficam no e2e
  assert.equal(cartoesFinalizados()[0].observacao, "Observação de chamado finalizado.");
});

test("autosave de observação dispara PUT com debounce no input e imediato no change/blur", async () => {
  const chamadas = [];
  const { el } = await renderizarCartoes(CARGA_CARTOES, null, chamadas);
  const cartaoNovo = el["sebrae-novos-lista"].querySelector("article.sebrae-chamado--novo");
  const textarea = cartaoNovo.querySelector('textarea[data-sebrae-observacao="UTIC-2026-1378"]');
  const feedback = cartaoNovo.querySelector(".sebrae-obs__feedback");

  // Digitar: muda para pendente
  textarea.value = "Aguardando confirmação do usuário.";
  textarea.dispatchEvent({ type: "input" });
  assert.equal(feedback.textContent, "Alteração ainda não salva…");
  assert.equal(feedback.dataset.estado, "pendente");

  // Disparar blur (imediato)
  textarea.dispatchEvent({ type: "blur" });
  await esvaziarFila();

  const putsObs = chamadas.filter(c => c.metodo === "PUT" && c.url.includes("/observacao"));
  assert.equal(putsObs.length, 1);
  assert.equal(putsObs[0].url, "/api/sebrae/chamados/UTIC-2026-1378/observacao");
  assert.deepEqual(JSON.parse(putsObs[0].corpo), { observacao: "Aguardando confirmação do usuário." });
  assert.equal(feedback.textContent, "Salva.");
  assert.equal(feedback.dataset.estado, "ok");
});

// ---- Destaque manual (botão, selo, seção `Chamados em destaque`) ----

// hosts do bloco do botão (o botão em si é do React) dentro de `raiz`
const botoesDestaque = (raiz, numero) => ilhasAtual.loja.ler().hosts.filter(h => h.tipo === "bloco" && h.numero === numero && raiz.contains(h.host)).map(h => h.host);
const ligado = numero => Boolean(ilhasAtual.loja.ler().ligados[numero]); // aria-pressed e texto do botão
// o clique do botão React: chama o que estado.ts pôs em aoAlternar e guarda o feedback (texto/situação) que ele mostraria
const alternarDestaque = numero => ilhasAtual.aoAlternar(numero, {}, (texto, situacao) => { feedbackDestaque[numero] = { texto, situacao }; });
const artigosDe = numero => global.document.querySelectorAll("article[data-numero]").filter(no => no.dataset.numero === numero);
const seloDe = (raiz, numero) => raiz.querySelectorAll(".sebrae-selo-destaque").filter(no => no.dataset.sebraeDestaqueSelo === numero);
const cartaoDaSecao = (el, numero) => { const c = lojaCartoesAtual.ler().cartoes.find(item => item.numero === numero); return c && { ...c, textContent: [c.titulo, ...c.fatos.flat(), c.observacao].join(" ") }; };
const putsDestaque = chamadas => chamadas.filter(c => c.metodo === "PUT" && c.url.endsWith("/destaque"));

test("o botão do chamado novo alterna, chama o PUT e acende selo, classe e a aba Destaques; o do cartão da aba desfaz tudo", async () => {
  const chamadas = [];
  const { el } = await renderizarCartoes(CARGA_CARTOES, null, chamadas);
  const numero = "UTIC-2026-1378";
  assert.equal(botoesDestaque(el["sebrae-novos-lista"], numero).length, 1, "o cartão novo tem o host do botão");
  const [artigo] = artigosDe(numero);
  assert.equal(zero("destaques"), true, "sem destaque a aba fica apagada");
  assert.equal(ligado(numero), false);
  assert.equal(seloDe(artigo, numero)[0].hidden, true);
  assert.ok(!artigo.className.includes("sebrae-chamado--destaque"));

  alternarDestaque(numero);
  await esvaziarFila();
  assert.deepEqual(putsDestaque(chamadas).map(c => [c.url, JSON.parse(c.corpo)]), [[`/api/sebrae/chamados/${numero}/destaque`, { destaque: true }]]);
  assert.equal(ligado(numero), true);
  const selo = seloDe(artigo, numero)[0];
  assert.equal(selo.hidden, false);
  assert.ok(artigo.className.includes("sebrae-chamado--destaque"));
  assert.equal(contagem("destaques"), "1");
  assert.equal(zero("destaques"), false);
  assert.equal(alertaDestaques(), true);
  const cartao = cartaoDaSecao(el, numero);
  assert.ok(cartao.textContent.includes("Computador travando"));
  assert.ok(cartao.textContent.includes("Em destaque desde"));
  assert.equal(artigosDe(numero).length, 1, "o F5 da Home acha só o artigo original");

  alternarDestaque(numero); // o botão do cartão da aba chama a mesma ponte
  await esvaziarFila();
  assert.deepEqual(putsDestaque(chamadas).map(c => JSON.parse(c.corpo)), [{ destaque: true }, { destaque: false }]);
  assert.equal(ligado(numero), false);
  assert.equal(seloDe(artigo, numero)[0].hidden, true);
  assert.ok(!artigo.className.includes("sebrae-chamado--destaque"));
  assert.equal(zero("destaques"), true, "sem destaque a aba volta a ficar apagada");
  assert.equal(cartaoDaSecao(el, numero), undefined);
});

test("destaque vindo das listas: antigo UTIC e linha:N mostram selo e classe, entram na seção e usam a URL codificada", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.importado.abertos[0].destaque = true;
  carga.importado.abertos[0].observacao = "Cobrar o fornecedor.";
  const chamadas = [];
  const { el } = await renderizarCartoes(carga, null, chamadas);
  const lista = el["sebrae-antigos-lista"];
  const [artigoUtic] = artigosDe("UTIC-2026-1200");
  assert.ok(artigoUtic.className.includes("sebrae-chamado--destaque"));
  assert.equal(lista.querySelectorAll(".sebrae-antigo__resumo .sebrae-selo-destaque").map(no => no.hidden).join(), "false,true", "só o selo do resumo do UTIC acende");
  assert.equal(zero("destaques"), false);
  assert.equal(contagem("destaques"), "1");
  assert.ok(cartaoDaSecao(el, "UTIC-2026-1200").textContent.includes("Cobrar o fornecedor."), "a observação fica sempre visível no cartão da seção");
  assert.equal(artigosDe("UTIC-2026-1200").length, 1);
  assert.equal(lista.querySelectorAll(".sebrae-antigo__resumo .sebrae-selo-obs").map(no => no.hidden).join(), "false,true", "só o resumo com observação anotada mostra o selo Observação");

  assert.equal(botoesDestaque(lista, "linha:27").length, 1);
  alternarDestaque("linha:27");
  await esvaziarFila();
  assert.equal(putsDestaque(chamadas)[0].url, "/api/sebrae/chamados/linha%3A27/destaque");
  assert.equal(contagem("destaques"), "2");
  assert.ok(cartaoDaSecao(el, "linha:27").textContent.includes("Impressora offline"));
});

test("chamado finalizado em destaque fica na ordem do servidor (data de finalização); o botão de destaque age sem mudar a ordem", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.importado.finalizados.unshift({ ...structuredClone(carga.importado.finalizados[0]), numero: "UTIC-2026-1090", ficha: { titulo: "Mouse", solicitante: "Bia", fatos: [], detalhes: [], manuais: {} } });
  carga.importado.finalizados[1].destaque = true;
  const chamadas = [];
  const { el } = await renderizarCartoes(carga, null, chamadas);
  const ordem = () => el["sebrae-finalizados-lista"].children.map(li => li.dataset.numero);
  assert.deepEqual(ordem(), ["UTIC-2026-1090", "UTIC-2026-1100"], "o destaque não sobe: a ordem é a do servidor");
  assert.deepEqual(cartoesFinalizados().map(c => [c.numero, c.destaque]), [["UTIC-2026-1090", false], ["UTIC-2026-1100", true]], "a loja leva o destaque do renderizar (classe do article e selos)");
  const outro = el["sebrae-finalizados-lista"].children[0];
  alternarDestaque("UTIC-2026-1090");
  await esvaziarFila();
  assert.deepEqual(putsDestaque(chamadas).map(c => c.url), ["/api/sebrae/chamados/UTIC-2026-1090/destaque"]);
  assert.deepEqual(ordem(), ["UTIC-2026-1090", "UTIC-2026-1100"], "marcar destaque não muda a ordem");
  assert.ok(outro.querySelector("article").className.includes("sebrae-chamado--destaque"));
  assert.equal(contagem("destaques"), "2");
  assert.ok(cartaoDaSecao(el, "UTIC-2026-1090").textContent.includes("Mouse"));
});

test("destaque fora das listas vem de GET /api/sebrae/observacoes e aparece como cartão mínimo; chaves inválidas e sem destaque são ignoradas", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.observacoes = {
    "UTIC-2026-0999": { observacao: "Anotação antiga importante.", atualizado_em: "2026-10-01T08:00:00-03:00", destaque: true, destaque_em: "2026-11-01T10:00:00-03:00" },
    "linha:5": { observacao: "Só observação.", atualizado_em: "2026-10-02T08:00:00-03:00", destaque: false, destaque_em: null },
  };
  Object.defineProperty(carga.observacoes, "__proto__", { value: { observacao: "x", destaque: true, destaque_em: "2026-11-01T10:00:00-03:00" }, enumerable: true });
  const chamadas = [];
  const { el } = await renderizarCartoes(carga, null, chamadas);
  await esvaziarFila();
  assert.ok(chamadas.some(c => c.metodo === "GET" && c.url === "/api/sebrae/observacoes"));
  assert.equal(zero("destaques"), false);
  assert.equal(contagem("destaques"), "1");
  const cartao = cartaoDaSecao(el, "UTIC-2026-0999");
  assert.ok(cartao.textContent.includes("Anotação antiga importante."));
  assert.ok(cartao.textContent.includes("Em destaque desde"));
  assert.equal(cartaoDaSecao(el, "linha:5"), undefined);
  assert.equal(artigosDe("UTIC-2026-0999").length, 0, "não existe cartão original; o mínimo não é article[data-numero]");
  assert.equal(ligado("UTIC-2026-0999"), true);
  alternarDestaque("UTIC-2026-0999");
  await esvaziarFila();
  assert.deepEqual(putsDestaque(chamadas).map(c => [c.url, JSON.parse(c.corpo)]), [["/api/sebrae/chamados/UTIC-2026-0999/destaque", { destaque: false }]]);
  assert.equal(zero("destaques"), true);
});

test("falha do PUT mostra a mensagem no cartão, mantém o estado e deixa tentar de novo", async () => {
  let falhar = true;
  const apiFetch = async (url, opcoes = {}) => {
    if (opcoes.method === "PUT" && url.endsWith("/destaque")) {
      if (falhar) throw new Error("Servidor fora do ar");
      return { numero: "UTIC-2026-1378", destaque: true, destaque_em: "2026-11-05T09:00:00-03:00" };
    }
    return CARGA_CARTOES;
  };
  const { el } = await renderizarCartoes(CARGA_CARTOES, null, apiFetch);
  const numero = "UTIC-2026-1378";
  const [artigo] = artigosDe(numero);
  alternarDestaque(numero);
  await esvaziarFila();
  assert.deepEqual(feedbackDestaque[numero], { texto: "Não foi possível salvar o destaque: Servidor fora do ar", situacao: "erro" });
  assert.equal(ligado(numero), false);
  assert.equal(seloDe(artigo, numero)[0].hidden, true);
  assert.ok(!artigo.className.includes("sebrae-chamado--destaque"));
  assert.equal(zero("destaques"), true);

  falhar = false;
  alternarDestaque(numero);
  await esvaziarFila();
  assert.equal(feedbackDestaque[numero].texto, "", "o sucesso limpa a mensagem de erro");
  assert.equal(ligado(numero), true);
  assert.equal(zero("destaques"), false);
});

test("falha do GET de destaques não derruba a tela: os destaques das listas ficam e a seção avisa", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario[0].destaque = true;
  const apiFetch = async url => {
    if (url === "/api/sebrae/observacoes") throw new Error("Sem resposta");
    return carga;
  };
  const { el } = await renderizarCartoes(carga, null, apiFetch);
  await esvaziarFila();
  assert.equal(zero("destaques"), false);
  assert.equal(contagem("destaques"), "1");
  assert.equal(destaquesTela().resumo, "Sem resposta"); // texto de #sebrae-destaques-resumo
});

// ---- Destaque: anúncio, foco, corrida de PUT × recarga ----

const adiado = () => { let liberar; const promessa = new Promise(resolver => { liberar = resolver; }); return { promessa, liberar }; };
const respostaDestaque = (url, opcoes) => { const ligado = JSON.parse(opcoes.body).destaque; return { numero: decodeURIComponent(url.split("/")[4]), destaque: ligado, destaque_em: ligado ? "2026-11-05T09:00:00-03:00" : null }; };

test("marcar e tirar o destaque anunciam o resultado na região aria-live, a cada vez com um nó novo", async () => {
  const { el } = await renderizarCartoes(CARGA_CARTOES);
  assert.deepEqual([destaquesTela().anuncio, destaquesTela().versaoAnuncio], ["", 0]);
  alternarDestaque("UTIC-2026-1378");
  await esvaziarFila();
  assert.deepEqual([destaquesTela().anuncio, destaquesTela().versaoAnuncio], ["Destaque marcado.", 1]);
  alternarDestaque("UTIC-2026-1378");
  await esvaziarFila();
  // versão nova = key nova em destaques.tsx = nó de texto novo, mesmo que o texto se repita
  assert.deepEqual([destaquesTela().anuncio, destaquesTela().versaoAnuncio], ["Destaque removido.", 2]);
});

test("recarregar a lista com o PUT em andamento não apaga o destaque marcado", async () => {
  const put = adiado();
  const apiFetch = async (url, opcoes = {}) => {
    if (opcoes.method === "PUT" && url.endsWith("/destaque")) { await put.promessa; return respostaDestaque(url, opcoes); }
    return url === "/api/sebrae/observacoes" ? { observacoes: {} } : CARGA_CARTOES;
  };
  const { el, feature } = await renderizarCartoes(CARGA_CARTOES, null, apiFetch);
  alternarDestaque("UTIC-2026-1378");
  await esvaziarFila();
  await feature.carregarNovosSebrae(); // recarga (autosave, importação…) enquanto o PUT não respondeu
  await esvaziarFila();
  put.liberar();
  await esvaziarFila();
  assert.equal(zero("destaques"), false);
  assert.equal(contagem("destaques"), "1");
  assert.equal(ligado("UTIC-2026-1378"), true);
});

// Servidor falso com estado: o PUT muda o destaque; a lista de novos e as leituras refletem o estado no momento da chamada.
function servidorDestaque({ destaque, adiarPut, adiarLeitura }) {
  const servidor = { destaque, leituras: 0 };
  const apiFetch = async (url, opcoes = {}) => {
    if (opcoes.method === "PUT" && url.endsWith("/destaque")) {
      if (adiarPut) await adiarPut.promessa;
      servidor.destaque = JSON.parse(opcoes.body).destaque;
      return respostaDestaque(url, opcoes);
    }
    const carga = structuredClone(CARGA_CARTOES);
    carga.novos.formulario[0].destaque = servidor.destaque;
    if (url !== "/api/sebrae/observacoes") return carga;
    servidor.leituras += 1;
    const retrato = { "UTIC-2026-1378": { observacao: "", destaque: servidor.destaque, destaque_em: "2026-11-01T10:00:00-03:00" } };
    if (servidor.leituras === adiarLeitura?.numero) await adiarLeitura.promessa; // este retrato fica velho enquanto espera
    return { observacoes: retrato };
  };
  return { servidor, apiFetch };
}

test("GET de destaques lido antes de um PUT que retirou o destaque não o ressuscita, mesmo depois de outra recarga", async () => {
  const antigo = adiado();
  const { apiFetch } = servidorDestaque({ destaque: true, adiarLeitura: { numero: 2, promessa: antigo.promessa } });
  const { el, feature } = await renderizarCartoes(CARGA_CARTOES, null, apiFetch);
  await esvaziarFila();
  await feature.carregarNovosSebrae(); // 2ª leitura de destaques: retrato "com destaque", pendente
  await esvaziarFila();
  alternarDestaque("UTIC-2026-1378"); // tira o destaque (PUT responde na hora)
  await esvaziarFila();
  await feature.carregarNovosSebrae(); // outra recarga (autosave…) zera os números "mexidos"
  await esvaziarFila();
  assert.equal(zero("destaques"), true);
  antigo.liberar();
  await esvaziarFila();
  assert.equal(zero("destaques"), true, "a leitura antiga não ressuscita o destaque retirado");
  assert.equal(ligado("UTIC-2026-1378"), false);
});

test("recarga com o PUT que retira o destaque em andamento: a leitura que chega depois do PUT não o ressuscita", async () => {
  const put = adiado();
  const leitura = adiado();
  const { apiFetch } = servidorDestaque({ destaque: true, adiarPut: put, adiarLeitura: { numero: 2, promessa: leitura.promessa } });
  const { el, feature } = await renderizarCartoes(CARGA_CARTOES, null, apiFetch);
  await esvaziarFila();
  alternarDestaque("UTIC-2026-1378"); // PUT pendente
  await esvaziarFila();
  await feature.carregarNovosSebrae(); // recarga durante o PUT: a lista ainda traz o destaque e a leitura (2ª) fica pendente
  await esvaziarFila();
  assert.equal(zero("destaques"), false, "com o PUT em andamento o destaque segue como estava");
  put.liberar();
  await esvaziarFila();
  assert.equal(zero("destaques"), true);
  leitura.liberar(); // retrato de antes do PUT
  await esvaziarFila();
  assert.equal(zero("destaques"), true);
  assert.equal(ligado("UTIC-2026-1378"), false);
});

test("a lista lida antes de um PUT concluído não desfaz o resultado dele", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario[0].destaque = true;
  const lenta = adiado();
  let chamadasNovos = 0;
  const apiFetch = async (url, opcoes = {}) => {
    if (opcoes.method === "PUT" && url.endsWith("/destaque")) return respostaDestaque(url, opcoes);
    if (url === "/api/sebrae/novos") { chamadasNovos += 1; if (chamadasNovos === 2) await lenta.promessa; return carga; } // 2ª lista: ainda com o destaque
    return { observacoes: {} };
  };
  const { el, feature } = await renderizarCartoes(carga, null, apiFetch);
  await esvaziarFila();
  const recarga = feature.carregarNovosSebrae();
  await esvaziarFila();
  alternarDestaque("UTIC-2026-1378");
  await esvaziarFila();
  lenta.liberar();
  await recarga;
  await esvaziarFila();
  assert.equal(zero("destaques"), true);
  assert.equal(ligado("UTIC-2026-1378"), false);
});

// Sub-abas, filtro (lupa) e paginação do F5 (07/11/2026). O DOM imita o index.html: abas, lupa, caixa do filtro e os quatro painéis.
const ABERTOS_VISAO = Array.from({ length: 30 }, (_, i) => ({
  numero: `UTIC-2026-${2000 + i}`, titulo: `Antigo ${i}`, chamado: `UTIC-2026-${2000 + i}`, usuario: "Paulo",
  automaticos: i === 29 ? { K: "BRJ999XYZ", N: "São José" } : {}, automaticos_sugeridos: {}, valores: { A: "", B: "", D: "EM ABERTO", J: "", R: "", S: "" }, leitura_softexpert: null,
}));
const CARGA_VISAO = {
  importado: { arquivo: "D.xlsx", importado_em: "2026-11-07T10:00:00-03:00", total: 40, atualizavel: true, saida_pronta: false, listas: {}, abertos: ABERTOS_VISAO,
    finalizados: [{ numero: "UTIC-2026-1100", encerrado_em: "27/10/2026 14:05", ficha: { titulo: "Teclado", solicitante: "Ana", fatos: [["Solicitante", "Ana"], ["Série", "ABC123"]], detalhes: [] }, destaque: true }] },
  novos: { lidos_em: "", ignorados: 0, pendentes: [], erros: {}, formulario: [
    { numero: "UTIC-2026-1378", linha: { C: "UTIC-2026-1378", G: "Computador travando", H: "x", I: "Camila", F: "", K: "SER1", L: "Latitude", N: "Brasília", E: "" } },
    { numero: "UTIC-2026-1379", linha: { C: "UTIC-2026-1379", G: "Mouse", H: "x", I: "João", F: "", K: "", L: "", N: "", E: "" } },
  ] },
};
const ABAS = ["novos", "antigos", "destaques", "finalizados"];
const tecla = (no, key) => no.dispatchEvent({ type: "keydown", key, preventDefault() {} });

async function montarVisao() {
  const doc = createFakeDocument();
  const criar = doc.createElement;
  doc.createElement = tag => {
    const no = criar(tag);
    no.classList = { toggle(nome, forcar) { const outras = no.className.split(/\s+/).filter(c => c && c !== nome); no.className = (forcar ? [...outras, nome] : outras).join(" "); } };
    // `hidden` e `open` refletidos em atributo, como no navegador
    ["hidden", "open"].forEach(p => Object.defineProperty(no, p, { get() { return no.hasAttribute(p); }, set(v) { if (v) no.setAttribute(p, ""); else no.removeAttribute(p); } }));
    return no;
  };
  global.document = doc;
  global.window = { setTimeout: () => 0, clearTimeout() {}, localStorage: null };
  const el = {};
  const novo = (id, tag, pai = doc.body, attrs = {}) => {
    const no = doc.createElement(tag);
    if (id) { no.setAttribute("id", id); el[id] = no; }
    Object.entries(attrs).forEach(([k, v]) => no.setAttribute(k, v));
    pai.append(no);
    return no;
  };
  ABAS.forEach(aba => novo(`sebrae-${aba}-contagem`, "span", novo(`sebrae-aba-${aba}`, "button")));
  novo("btn-sebrae-filtro", "button", doc.body, { "aria-expanded": "false" });
  const caixa = novo("sebrae-filtro", "div");
  caixa.hidden = true;
  novo("sebrae-filtro-termo", "input", caixa);
  novo("btn-sebrae-limpar-filtro", "button", caixa);
  novo("sebrae-filtro-resultado", "p");
  ABAS.forEach(aba => {
    const painel = novo(`sebrae-${aba}`, "section");
    painel.className = "sebrae-painel";
    painel.hidden = aba !== "novos";
    if (aba !== "novos") novo(`sebrae-${aba}-resumo`, "p", painel);
    novo(`sebrae-${aba}-lista`, aba === "finalizados" ? "ul" : "div", painel);
    const vazio = novo("", "div", painel, { "data-sebrae-vazio-filtro": "" });
    vazio.hidden = true;
    novo("", "p", vazio).className = "sebrae-vazio__1";
    const ir = novo("", "button", vazio);
    ir.className = "sebrae-vazio__ir";
    ir.hidden = true;
    if (aba === "antigos" || aba === "finalizados") {
      const mais = novo("", "div", painel, { "data-sebrae-mais": "" });
      mais.hidden = true;
      novo("", "button", mais).className = "sebrae-mais__botao";
      novo("", "span", mais).className = "sebrae-mais__n";
    }
  });
  ["sebrae-novos-secao", "sebrae-destaque-anuncio", "sebrae-novos-resumo", "sebrae-dashboard-status"].forEach(id => novo(id, "p"));
  const carga = structuredClone(CARGA_VISAO);
  const apiFetch = async (url, opcoes = {}) => {
    if (opcoes.method === "PUT" && url.endsWith("/destaque")) { const ligado = JSON.parse(opcoes.body).destaque; return { numero: decodeURIComponent(url.split("/")[4]), destaque: ligado, destaque_em: ligado ? "2026-11-07T09:00:00-03:00" : null }; }
    return url.includes("observacoes") ? { observacoes: {} } : carga;
  };
  const app = { apiFetch, showToast() {}, confirmarAcao: async () => true };
  const dom = { createTextElement: (tag, classe, texto) => { const no = doc.createElement(tag); no.className = classe || ""; no.textContent = texto; return no; } };
  const feature = createSebraeDashboard({ app, dom, sebraeDashboardModel, lojaAbas: novaLojaAbas(), lojaDestaques: novaLojaDestaques(), ilhasDestaque: novasIlhas(), lojaCartoesDestaque: novaLojaCartoes(), finalizados: novosFinalizados() });
  await feature.carregarNovosSebrae();
  await esvaziarFila(); await esvaziarFila();
  return {
    doc, el, feature, caixa, entrada: el["sebrae-filtro-termo"],
    visiveis: id => el[id].children.filter(no => !no.hidden),
    aria: aba => abaTela(aba).rotulo, // aria-label do botão (abas.tsx)
    abaVisivel: () => ABAS.find(aba => !el[`sebrae-${aba}`].hidden),
    filtrar(termo) { el["sebrae-filtro-termo"].value = termo; el["sebrae-filtro-termo"].dispatchEvent({ type: "input" }); },
  };
}

test("abas: abre em Novos; aria-selected, tabindex, hidden dos painéis, aria-label no singular/plural e badge de alerta em Destaques", async () => {
  const { el, aria, abaVisivel } = await montarVisao();
  assert.equal(abaVisivel(), "novos");
  assert.equal(el["sebrae-aba-novos"].getAttribute("aria-selected"), "true");
  assert.equal(el["sebrae-aba-antigos"].getAttribute("aria-selected"), "false");
  assert.equal(el["sebrae-aba-novos"].tabIndex, 0);
  assert.equal(el["sebrae-aba-antigos"].tabIndex, -1);
  assert.equal(el["sebrae-antigos"].hidden, true);
  assert.equal(aria("novos"), "Novos: 2 chamados");
  assert.equal(aria("antigos"), "Antigos: 30 chamados");
  assert.equal(aria("destaques"), "Destaques: 1 chamado");
  assert.equal(aria("finalizados"), "Finalizados: 1 chamado");
  assert.equal(contagem("antigos"), "30");
  assert.equal(alertaDestaques(), true);
  ABAS.forEach(aba => assert.equal(zero(aba), false));
});

test("abas: setas com volta, Home e End trocam a aba e levam o foco", async () => {
  const { doc, el, abaVisivel } = await montarVisao();
  tecla(el["sebrae-aba-novos"], "ArrowRight");
  assert.equal(abaVisivel(), "antigos");
  assert.equal(el["sebrae-aba-antigos"].getAttribute("aria-selected"), "true");
  assert.equal(el["sebrae-aba-antigos"].tabIndex, 0);
  assert.equal(el["sebrae-aba-novos"].tabIndex, -1);
  assert.equal(doc.activeElement, el["sebrae-aba-antigos"]);
  tecla(el["sebrae-aba-antigos"], "End");
  assert.equal(abaVisivel(), "finalizados");
  tecla(el["sebrae-aba-finalizados"], "ArrowRight");
  assert.equal(abaVisivel(), "novos", "depois da última volta para a primeira");
  tecla(el["sebrae-aba-novos"], "ArrowLeft");
  assert.equal(abaVisivel(), "finalizados", "antes da primeira vai para a última");
  tecla(el["sebrae-aba-finalizados"], "Home");
  assert.equal(abaVisivel(), "novos");
  assert.equal(doc.activeElement, el["sebrae-aba-novos"]);
});

test("Novos: só a primeira linha nasce aberta e Recolher chamado fecha a linha e foca o resumo", async () => {
  const { doc, el } = await montarVisao();
  const [primeira, segunda] = el["sebrae-novos-lista"].children;
  assert.equal(primeira.className, "sebrae-novo");
  assert.equal(primeira.open, true);
  assert.equal(segunda.open, false);
  const recolher = primeira.querySelector("header.sebrae-chamado__cab").children[0];
  assert.equal(recolher.className, "sebrae-chamado__recolher");
  assert.equal(recolher.getAttribute("aria-label"), "Recolher chamado");
  recolher.click();
  assert.equal(primeira.open, false);
  primeira.dispatchEvent({ type: "toggle" }); // o navegador dispara o toggle sozinho
  assert.equal(doc.activeElement, primeira.querySelector("summary"));
});

test("um chamado aberto por vez: abrir um novo, antigo ou finalizado fecha o outro, sem perder a observação digitada", async () => {
  const { el } = await montarVisao();
  const abrir = linha => { linha.open = true; linha.dispatchEvent({ type: "toggle" }); }; // o navegador dispara o toggle sozinho
  const [novo1, novo2] = el["sebrae-novos-lista"].children;
  const antigo = el["sebrae-antigos-lista"].children[0];
  const finalizado = el["sebrae-finalizados-lista"].querySelector("details.sebrae-finalizado");
  assert.equal(antigo.className, "sebrae-antigo");
  assert.equal(finalizado.className, "sebrae-finalizado");
  novo1.dispatchEvent({ type: "toggle" }); // a primeira linha nasce aberta
  const observacao = antigo.querySelector("textarea[data-sebrae-observacao]");
  abrir(antigo);
  assert.equal(novo1.open, false, "abrir um antigo fecha o novo aberto");
  observacao.value = "texto ainda não salvo";
  abrir(finalizado);
  assert.equal(antigo.open, false, "abrir um finalizado fecha o antigo aberto");
  assert.equal(observacao.value, "texto ainda não salvo", "fechar não apaga o que foi digitado");
  abrir(novo2);
  assert.equal(finalizado.open, false, "abrir um novo fecha o finalizado aberto");
  abrir(novo1);
  assert.equal(novo2.open, false, "na mesma lista também fica um só");
  assert.deepEqual([novo1, novo2, antigo, finalizado].map(l => l.open), [true, false, false, false]);
});

test("paginação de 25: Carregar mais e Mostrando N de M sem filtro; com filtro todos os achados aparecem e o botão some", async () => {
  const { el, visiveis, filtrar } = await montarVisao();
  el["sebrae-aba-antigos"].click();
  assert.equal(el["sebrae-antigos"].hidden, false);
  assert.equal(el["sebrae-novos"].hidden, true);
  const mais = el["sebrae-antigos"].querySelector("[data-sebrae-mais]");
  assert.equal(visiveis("sebrae-antigos-lista").length, 25);
  assert.equal(mais.hidden, false);
  assert.equal(mais.querySelector(".sebrae-mais__n").textContent, "Mostrando 25 de 30");
  filtrar("antigo");
  assert.equal(visiveis("sebrae-antigos-lista").length, 30, "com filtro não há paginação");
  assert.equal(mais.hidden, true);
  filtrar("");
  assert.equal(visiveis("sebrae-antigos-lista").length, 25, "sem filtro volta à primeira página");
  assert.equal(mais.hidden, false);
  mais.querySelector(".sebrae-mais__botao").click();
  assert.equal(visiveis("sebrae-antigos-lista").length, 30);
  assert.equal(mais.hidden, true, "tudo à vista: o botão some");
  assert.equal(el["sebrae-finalizados"].querySelector("[data-sebrae-mais]").hidden, true, "lista menor que 25 não mostra o botão");
});

test("filtro: lupa abre e foca; busca sem acento acha São José, mostra o campo achado e conta por aba com data-zero", async () => {
  const { doc, el, caixa, entrada, aria, visiveis, abaVisivel, filtrar } = await montarVisao();
  el["btn-sebrae-filtro"].click();
  assert.equal(caixa.hidden, false);
  assert.equal(el["btn-sebrae-filtro"].getAttribute("aria-expanded"), "true");
  assert.equal(doc.activeElement, entrada);
  filtrar("sao jose");
  assert.equal(resultadoFiltro(), "1 chamado(s) encontrado(s)");
  assert.equal(aria("novos"), "Novos: 0 chamados encontrados");
  assert.equal(aria("antigos"), "Antigos: 1 chamado encontrado");
  assert.ok(zero("novos"));
  assert.equal(zero("antigos"), false);
  assert.ok(el["sebrae-novos"].hasAttribute("data-filtrando"));
  const vazio = el["sebrae-novos"].querySelector("[data-sebrae-vazio-filtro]");
  assert.equal(vazio.hidden, false);
  assert.equal(vazio.querySelector(".sebrae-vazio__1").textContent, "Nenhum chamado encontrado para “sao jose”.");
  const ir = vazio.querySelector(".sebrae-vazio__ir");
  assert.equal(ir.hidden, false);
  assert.equal(ir.textContent, "Ir para Antigos");
  ir.click();
  assert.equal(abaVisivel(), "antigos");
  const achados = visiveis("sebrae-antigos-lista");
  assert.equal(achados.length, 1);
  const achado = achados[0].querySelector(".sebrae-achado");
  assert.equal(achado.textContent, "Cidade: São José");
  assert.equal(achado.querySelector("mark").textContent, "São José");
});

test("filtro: Esc com texto limpa, Esc vazio fecha e devolve o foco à lupa; Limpar filtro limpa e foca o campo", async () => {
  const { doc, el, caixa, entrada, visiveis, filtrar } = await montarVisao();
  el["sebrae-aba-antigos"].click();
  el["btn-sebrae-filtro"].click();
  filtrar("sao jose");
  const [linha] = visiveis("sebrae-antigos-lista");
  tecla(entrada, "Escape");
  assert.equal(entrada.value, "");
  assert.equal(resultadoFiltro(), "");
  assert.equal(linha.querySelector(".sebrae-achado"), null);
  assert.equal(visiveis("sebrae-antigos-lista").length, 25);
  assert.equal(caixa.hidden, false);
  tecla(entrada, "Escape");
  assert.equal(caixa.hidden, true);
  assert.equal(el["btn-sebrae-filtro"].getAttribute("aria-expanded"), "false");
  assert.equal(doc.activeElement, el["btn-sebrae-filtro"]);
  el["btn-sebrae-filtro"].click();
  filtrar("mouse");
  el["btn-sebrae-limpar-filtro"].click();
  assert.equal(entrada.value, "");
  assert.equal(doc.activeElement, entrada);
});

test("filtro: sem achado em nenhuma aba não há Ir para; destaque achado em duas abas conta uma vez só", async () => {
  const { el, aria, filtrar } = await montarVisao();
  el["btn-sebrae-filtro"].click();
  filtrar("inexistente");
  assert.equal(resultadoFiltro(), "0 chamado(s) encontrado(s)");
  assert.equal(el["sebrae-novos"].querySelector(".sebrae-vazio__ir").hidden, true);
  filtrar("teclado");
  assert.equal(aria("destaques"), "Destaques: 1 chamado encontrado");
  assert.equal(aria("finalizados"), "Finalizados: 1 chamado encontrado");
  assert.equal(resultadoFiltro(), "1 chamado(s) encontrado(s)", "o mesmo número nas duas abas conta uma vez");
});

test("mostrarChamadoSebrae limpa o filtro que esconde o chamado, abre a aba e a página certas e devolve null se não achar", async () => {
  const { el, feature, entrada, abaVisivel, filtrar } = await montarVisao();
  el["btn-sebrae-filtro"].click();
  filtrar("mouse");
  const artigo = feature.mostrarChamadoSebrae("UTIC-2026-2028"); // 29º antigo: fora da primeira página
  assert.equal(artigo.dataset.numero, "UTIC-2026-2028");
  assert.equal(entrada.value, "", "o filtro que escondia o chamado foi limpo");
  assert.equal(abaVisivel(), "antigos");
  assert.equal(artigo.closest("details").open, true);
  assert.equal(artigo.closest("details").hidden, false);
  assert.equal(feature.mostrarChamadoSebrae("UTIC-2026-1100").dataset.numero, "UTIC-2026-1100");
  assert.equal(abaVisivel(), "finalizados", "finalizado em destaque abre em Finalizados, não em Destaques");
  assert.equal(feature.mostrarChamadoSebrae("UTIC-0000-0000"), null);
});

test("recarga em segundo plano mantém a aba, a página e o Novo recolhido", async () => {
  const { el, feature, visiveis, abaVisivel } = await montarVisao();
  const primeiroNovo = el["sebrae-novos-lista"].children[0];
  primeiroNovo.open = false;
  primeiroNovo.dispatchEvent({ type: "toggle" });
  el["sebrae-aba-antigos"].click();
  el["sebrae-antigos"].querySelector(".sebrae-mais__botao").click();
  await feature.carregarNovosSebrae();
  await esvaziarFila(); await esvaziarFila();
  assert.equal(abaVisivel(), "antigos");
  assert.equal(visiveis("sebrae-antigos-lista").length, 30);
  assert.equal(el["sebrae-novos-lista"].children[0].open, false);
});

test("tirar o último destaque pela aba Destaques zera a contagem e apaga o alerta", async () => {
  const { el, aria } = await montarVisao();
  el["sebrae-aba-destaques"].click();
  alternarDestaque("UTIC-2026-1100");
  await esvaziarFila(); await esvaziarFila();
  assert.equal(aria("destaques"), "Destaques: 0 chamados");
  assert.ok(zero("destaques"));
  assert.equal(alertaDestaques(), false);
});

test("o destaque é achado também por série (campo da sub-aba de origem), não só pelo título", async () => {
  const { el, aria, filtrar } = await montarVisao();
  el["btn-sebrae-filtro"].click();
  filtrar("abc123");
  assert.equal(aria("finalizados"), "Finalizados: 1 chamado encontrado");
  assert.equal(aria("destaques"), "Destaques: 1 chamado encontrado");
  assert.equal(resultadoFiltro(), "1 chamado(s) encontrado(s)");
});

test("tirar o destaque de um finalizado além do 25º não o esconde atrás de Carregar mais", async () => {
  const original = CARGA_VISAO.importado.finalizados;
  const ficha = titulo => ({ titulo, solicitante: "X", fatos: [], detalhes: [] });
  const extra = Array.from({ length: 29 }, (_, i) => ({ numero: `UTIC-2026-${3000 + i}`, encerrado_em: "", ficha: ficha(`F${i}`) }));
  const alvo = { numero: "UTIC-2026-3999", encerrado_em: "", ficha: ficha("Alvo"), destaque: true };
  CARGA_VISAO.importado.finalizados = [...extra.slice(0, 28), alvo, extra[28], ...original];
  try {
    const { el } = await montarVisao();
    el["sebrae-aba-finalizados"].click();
    const li = el["sebrae-finalizados-lista"].children.find(n => n.dataset.numero === "UTIC-2026-3999");
    li.querySelector("details").open = true;
    alternarDestaque("UTIC-2026-3999");
    await esvaziarFila(); await esvaziarFila();
    assert.ok(el["sebrae-finalizados-lista"].children.indexOf(li) >= 25, "voltou à posição original, além da 1ª página");
    assert.equal(li.hidden, false);
    assert.equal(el["sebrae-finalizados"].hidden, false);
  } finally {
    CARGA_VISAO.importado.finalizados = original;
  }
});

// ---- Sugestão de Categoria (B) e Tipo (J) em chamado novo ----

const IMPORTADO_EM = CARGA_CARTOES.importado.importado_em;
function cargaSugestao(sugestoes = { sugestao_categoria: "IMPRESSORA", sugestao_tipo: "INCIDENTE" }, solicitante = "Camila") {
  const carga = structuredClone(CARGA_CARTOES);
  Object.assign(carga.novos.formulario[0], sugestoes);
  carga.novos.formulario[0].linha.I = solicitante;
  return carga;
}
const campoNovo = (el, letra) => el["sebrae-novos-lista"].querySelector(`[data-sebrae-campo="${letra}"]`);
const chipsDe = el => el["sebrae-novos-lista"].querySelectorAll(".sebrae-sugestao").filter(chip => chip.dataset.sebraeSugestao !== "D") // o chip FINALIZADO do Status (D) tem testes próprios;

test("sugestão aparece em B e J do chamado novo, com texto e rótulo exatos, sem preencher nada", async () => {
  const disco = armazenamentoFalso();
  const { el } = await renderizarCartoes(cargaSugestao(), disco);
  const chips = chipsDe(el);
  assert.equal(chips.length, 2);
  assert.equal(chips[0].querySelector(".sebrae-sugestao__texto").textContent, "Sugestão: IMPRESSORA");
  assert.equal(chips[1].querySelector(".sebrae-sugestao__texto").textContent, "Sugestão: INCIDENTE");
  const botoes = chips.map(chip => chip.querySelector("button"));
  assert.deepEqual(botoes.map(b => b.textContent), ["Usar", "Usar"]);
  assert.equal(botoes[0].getAttribute("aria-label"), "Usar sugestão IMPRESSORA em Categoria (B)");
  assert.equal(botoes[1].getAttribute("aria-label"), "Usar sugestão INCIDENTE em Tipo do chamado (J)");
  assert.equal(botoes[0].type, "button");
  assert.equal(campoNovo(el, "B").value, "");
  assert.equal(campoNovo(el, "J").value, "");
  // sem o clique, nada vai ao rascunho
  assert.deepEqual(lerRascunho(disco, IMPORTADO_EM).valores["UTIC-2026-1378"] || {}, {});
  // sem sugestao_responsavel na carga, A fica sem chip; R e S nunca têm (D tem o chip FINALIZADO, testado à parte)
  for (const letra of ["A", "R", "S"]) assert.equal(campoNovo(el, letra).parentNode.querySelector(".sebrae-sugestao"), null, letra);
});

test("sem chip: sugestão nula ou vazia, API SEBRAE, campo já preenchido (rascunho) e B do chamado antigo", async () => {
  for (const sugestoes of [{ sugestao_categoria: null, sugestao_tipo: null }, { sugestao_categoria: "  ", sugestao_tipo: "" }, {}]) {
    const { el } = await renderizarCartoes(cargaSugestao(sugestoes));
    assert.equal(chipsDe(el).length, 0, JSON.stringify(sugestoes));
  }
  const api = await renderizarCartoes(cargaSugestao(undefined, "API SEBRAE"));
  assert.equal(chipsDe(api.el).length, 0, "API SEBRAE já vem preenchido pelo programa");

  const disco = armazenamentoFalso();
  gravarCampoRascunho(disco, IMPORTADO_EM, "UTIC-2026-1378", "B", "REDE", "novo");
  gravarCampoRascunho(disco, IMPORTADO_EM, "UTIC-2026-1378", "J", "SOLICITAÇÃO", "novo");
  const { el } = await renderizarCartoes(cargaSugestao(), disco);
  assert.equal(chipsDe(el).length, 0, "valor do rascunho esconde os dois chips");
  assert.equal(campoNovo(el, "B").value, "REDE");

  const parcial = armazenamentoFalso();
  gravarCampoRascunho(parcial, IMPORTADO_EM, "UTIC-2026-1378", "B", "REDE", "novo");
  const metade = await renderizarCartoes(cargaSugestao(), parcial);
  const chips = chipsDe(metade.el);
  assert.equal(chips.length, 1, "só J continua vazio");
  assert.equal(chips[0].querySelector(".sebrae-sugestao__texto").textContent, "Sugestão: INCIDENTE");

  // antigo nunca tem chip de B (mesmo com sugestao_categoria no item), e finalizado não tem chip
  const carga = cargaSugestao();
  carga.importado.abertos[0].sugestao_categoria = "IMPRESSORA";
  carga.importado.abertos[1].sugestao_categoria = "IMPRESSORA";
  carga.importado.finalizados[0].sugestao_tipo = "INCIDENTE";
  const antigos = await renderizarCartoes(carga);
  assert.equal(chipsAntigos(antigos.el).length, 0);
  assert.equal(antigos.el["sebrae-finalizados-lista"].querySelectorAll(".sebrae-sugestao").length, 0);
});

test("Usar preenche o campo, grava no rascunho pelo caminho da edição manual e remove o chip", async () => {
  const disco = armazenamentoFalso();
  const { doc, el } = await renderizarCartoes(cargaSugestao({ sugestao_categoria: "REDE", sugestao_tipo: "SOLICITAÇÃO" }), disco);
  const selectB = campoNovo(el, "B");
  const selectJ = campoNovo(el, "J");
  const [chipB, chipJ] = chipsDe(el);
  chipJ.querySelector("button").click();
  assert.equal(selectJ.value, "SOLICITAÇÃO");
  assert.equal(chipsDe(el).length, 1, "só o chip de J saiu");
  assert.equal(selectB.value, "", "B continua vazio");
  assert.ok(doc.activeElement === selectJ, "foco volta ao campo preenchido");
  assert.equal(lerRascunho(disco, IMPORTADO_EM).valores["UTIC-2026-1378"].J, "SOLICITAÇÃO");
  chipB.querySelector("button").click();
  assert.equal(selectB.value, "REDE");
  assert.equal(chipsDe(el).length, 0);
  assert.deepEqual(lerRascunho(disco, IMPORTADO_EM).valores["UTIC-2026-1378"], { B: "REDE", J: "SOLICITAÇÃO" });
});

test("sugestão de Responsável (A): chip CLIENTE/SIMPRESS só com o clique em Usar; API SEBRAE e A no rascunho ficam sem chip", async () => {
  const disco = armazenamentoFalso();
  const { el } = await renderizarCartoes(cargaSugestao({ sugestao_responsavel: "SIMPRESS" }), disco);
  const selectA = campoNovo(el, "A");
  const chipA = chipsDe(el).find(chip => chip.querySelector("button").getAttribute("aria-label").endsWith("Responsável (A)"));
  assert.ok(chipA, "A ganha chip");
  assert.equal(chipA.querySelector(".sebrae-sugestao__texto").textContent, "Sugestão: SIMPRESS");
  assert.equal(chipA.querySelector("button").getAttribute("aria-label"), "Usar sugestão SIMPRESS em Responsável (A)");
  assert.equal(selectA.value, "", "nada é preenchido sem o clique");
  chipA.querySelector("button").click();
  assert.equal(selectA.value, "SIMPRESS");
  assert.equal(lerRascunho(disco, IMPORTADO_EM).valores["UTIC-2026-1378"].A, "SIMPRESS");

  const api = await renderizarCartoes(cargaSugestao({ sugestao_responsavel: "SIMPRESS" }, "API SEBRAE"));
  assert.equal(chipsDe(api.el).length, 0, "API SEBRAE já vem com CLIENTE");
  const comRascunho = armazenamentoFalso();
  gravarCampoRascunho(comRascunho, IMPORTADO_EM, "UTIC-2026-1378", "A", "CLIENTE", "novo");
  const { el: elRascunho } = await renderizarCartoes(cargaSugestao({ sugestao_responsavel: "SIMPRESS", sugestao_categoria: null, sugestao_tipo: null }), comRascunho);
  assert.equal(chipsDe(elRascunho).length, 0, "valor do rascunho esconde o chip de A");
});

test("Usar com valor fora da lista cria opção extra no select; em B sem lista (input) só põe o texto", async () => {
  const disco = armazenamentoFalso();
  const { el } = await renderizarCartoes(cargaSugestao({ sugestao_categoria: "IMPRESSORA", sugestao_tipo: null }), disco);
  const select = campoNovo(el, "B");
  assert.equal(select.tagName, "SELECT");
  assert.deepEqual(select.children.map(o => o.value), ["", "REDE"]);
  chipsDe(el)[0].querySelector("button").click();
  assert.deepEqual(select.children.map(o => o.value), ["", "REDE", "IMPRESSORA"]);
  assert.equal(select.children[2].textContent, "IMPRESSORA");
  assert.equal(select.value, "IMPRESSORA");
  assert.equal(lerRascunho(disco, IMPORTADO_EM).valores["UTIC-2026-1378"].B, "IMPRESSORA");

  const semLista = cargaSugestao({ sugestao_categoria: "IMPRESSORA", sugestao_tipo: null });
  semLista.importado.listas.B = [];
  const discoInput = armazenamentoFalso();
  const { el: elInput } = await renderizarCartoes(semLista, discoInput);
  const entrada = campoNovo(elInput, "B");
  assert.equal(entrada.tagName, "INPUT");
  chipsDe(elInput)[0].querySelector("button").click();
  assert.equal(entrada.value, "IMPRESSORA");
  assert.equal(entrada.children.length, 0);
  assert.equal(lerRascunho(discoInput, IMPORTADO_EM).valores["UTIC-2026-1378"].B, "IMPRESSORA");
  assert.equal(chipsDe(elInput).length, 0);
});

test("escolher um valor à mão esconde o chip; esvaziar o campo o mostra de novo", async () => {
  const { el } = await renderizarCartoes(cargaSugestao());
  const select = campoNovo(el, "B");
  const chip = chipsDe(el)[0];
  assert.ok(!chip.hidden, "nasce visível");
  select.value = "REDE";
  select.dispatchEvent({ type: "change", currentTarget: select });
  assert.equal(chip.hidden, true);
  select.value = "";
  select.dispatchEvent({ type: "change", currentTarget: select });
  assert.equal(chip.hidden, false);
});

test("a opção extra criada por Usar sobrevive à recarga da lista: o select mostra o valor e o chip não volta", async () => {
  const disco = armazenamentoFalso();
  const { el, feature } = await renderizarCartoes(cargaSugestao({ sugestao_categoria: "IMPRESSORA", sugestao_tipo: null }), disco);
  chipsDe(el)[0].querySelector("button").click();
  await feature.carregarNovosSebrae();
  const select = campoNovo(el, "B");
  assert.deepEqual(select.children.map(o => o.value), ["", "REDE", "IMPRESSORA"], "a opção precisa existir; só `.value` não prova nada num select");
  assert.equal(select.value, "IMPRESSORA");
  assert.equal(chipsDe(el).length, 0);
  // a mesma garantia vale para um rascunho que já nasce com valor fora da lista (recarregar a página)
  const novoDisco = armazenamentoFalso();
  gravarCampoRascunho(novoDisco, IMPORTADO_EM, "UTIC-2026-1378", "B", "IMPRESSORA", "novo");
  const { el: elRascunho } = await renderizarCartoes(cargaSugestao({ sugestao_categoria: "IMPRESSORA", sugestao_tipo: null }), novoDisco);
  assert.deepEqual(campoNovo(elRascunho, "B").children.map(o => o.value), ["", "REDE", "IMPRESSORA"]);
  assert.equal(chipsDe(elRascunho).length, 0);
});

test("Usar em J põe INCIDENTE no select (a pendência J some só por CSS :has; não testável no DOM falso)", async () => {
  const { el } = await renderizarCartoes(cargaSugestao());
  const select = campoNovo(el, "J");
  chipsDe(el)[1].querySelector("button").click();
  assert.equal(select.value, "INCIDENTE");
});

// ---- Sugestão de Responsável (A) e Tipo (J) em chamado antigo em aberto (regras locais do servidor; B nunca) ----

const ANTIGO_SUGESTAO = "linha:27"; // A e J vazios na carga de teste
function cargaSugestaoAntigo(sugestoes = { sugestao_responsavel: "CLIENTE", sugestao_tipo: "INCIDENTE" }, numero = 1) {
  const carga = structuredClone(CARGA_CARTOES);
  Object.assign(carga.importado.abertos[numero], sugestoes);
  return carga;
}
const campoAntigo = (el, numero, letra) => el["sebrae-antigos-lista"].querySelectorAll(`[data-sebrae-campo="${letra}"]`).find(c => c.dataset.sebraeNumero === numero);
const chipsAntigos = el => el["sebrae-antigos-lista"].querySelectorAll(".sebrae-sugestao").filter(chip => chip.dataset.sebraeSugestao !== "D") // o chip FINALIZADO do Status (D) tem testes próprios;

test("antigo com A e J vazios mostra o mesmo chip de A e J, com texto e rótulo exatos, sem preencher nada", async () => {
  const disco = armazenamentoFalso();
  const { el } = await renderizarCartoes(cargaSugestaoAntigo(), disco);
  const chips = chipsAntigos(el);
  assert.equal(chips.length, 2);
  assert.deepEqual(chips.map(chip => chip.className), ["sebrae-sugestao", "sebrae-sugestao"]);
  assert.equal(chips[0].querySelector(".sebrae-sugestao__texto").textContent, "Sugestão: CLIENTE");
  assert.equal(chips[1].querySelector(".sebrae-sugestao__texto").textContent, "Sugestão: INCIDENTE");
  const botoes = chips.map(chip => chip.querySelector("button"));
  assert.deepEqual(botoes.map(b => b.textContent), ["Usar", "Usar"]);
  assert.equal(botoes[0].getAttribute("aria-label"), "Usar sugestão CLIENTE em Responsável (A)");
  assert.equal(botoes[1].getAttribute("aria-label"), "Usar sugestão INCIDENTE em Tipo do chamado (J)");
  assert.equal(botoes[0].type, "button");
  assert.equal(campoAntigo(el, ANTIGO_SUGESTAO, "A").value, "");
  assert.equal(campoAntigo(el, ANTIGO_SUGESTAO, "J").value, "");
  assert.deepEqual(lerRascunho(disco, IMPORTADO_EM).edicoes[ANTIGO_SUGESTAO] || {}, {}, "sem o clique, nada vai ao rascunho");
  for (const letra of ["B", "R", "S"]) assert.equal(campoAntigo(el, ANTIGO_SUGESTAO, letra).parentNode.querySelector(".sebrae-sugestao"), null, letra);
});

test("Usar no antigo preenche o campo, grava em edicoes pelo caminho da edição do antigo e remove o chip", async () => {
  const disco = armazenamentoFalso();
  const { doc, el } = await renderizarCartoes(cargaSugestaoAntigo(), disco);
  const selectA = campoAntigo(el, ANTIGO_SUGESTAO, "A");
  const selectJ = campoAntigo(el, ANTIGO_SUGESTAO, "J");
  const [chipA, chipJ] = chipsAntigos(el);
  chipA.querySelector("button").click();
  assert.equal(selectA.value, "CLIENTE");
  assert.equal(chipsAntigos(el).length, 1, "só o chip de A saiu");
  assert.equal(selectJ.value, "", "J continua vazio");
  assert.ok(doc.focado === selectA, "foco volta ao campo preenchido (o painel de antigos nasce escondido no DOM falso, então `activeElement` seria o body)");
  assert.equal(lerRascunho(disco, IMPORTADO_EM).edicoes[ANTIGO_SUGESTAO].A, "CLIENTE");
  chipJ.querySelector("button").click();
  assert.equal(selectJ.value, "INCIDENTE");
  assert.equal(chipsAntigos(el).length, 0);
  assert.deepEqual(lerRascunho(disco, IMPORTADO_EM).edicoes[ANTIGO_SUGESTAO], { A: "CLIENTE", J: "INCIDENTE" });
  assert.deepEqual(lerRascunho(disco, IMPORTADO_EM).valores["UTIC-2026-1378"] || {}, {}, "o rascunho dos novos não é tocado");
});

test("sem chip no antigo: sugestão nula, campo já preenchido na planilha, rascunho existente e API SEBRAE", async () => {
  for (const sugestoes of [{ sugestao_responsavel: null, sugestao_tipo: null }, { sugestao_responsavel: "  ", sugestao_tipo: "" }, {}]) {
    const { el } = await renderizarCartoes(cargaSugestaoAntigo(sugestoes));
    assert.equal(chipsAntigos(el).length, 0, JSON.stringify(sugestoes));
  }
  // A e J já preenchidos na planilha (UTIC-2026-1200): o servidor não sugere, e o campo desabilitado nunca ganha chip
  const preenchido = await renderizarCartoes(cargaSugestaoAntigo(undefined, 0));
  assert.equal(chipsAntigos(preenchido.el).length, 0);
  const api = structuredClone(CARGA_CARTOES);
  Object.assign(api.importado.abertos[1], { usuario: "API SEBRAE", sugestao_responsavel: "CLIENTE", sugestao_tipo: "INCIDENTE" });
  assert.equal(chipsAntigos((await renderizarCartoes(api)).el).length, 0, "API SEBRAE já vem preenchido pelo programa");

  const disco = armazenamentoFalso();
  gravarCampoRascunho(disco, IMPORTADO_EM, ANTIGO_SUGESTAO, "A", "SIMPRESS", "antigo");
  const parcial = await renderizarCartoes(cargaSugestaoAntigo(), disco);
  const chips = chipsAntigos(parcial.el);
  assert.equal(chips.length, 1, "A do rascunho esconde o chip; só J continua vazio");
  assert.equal(chips[0].querySelector(".sebrae-sugestao__texto").textContent, "Sugestão: INCIDENTE");
  assert.equal(campoAntigo(parcial.el, ANTIGO_SUGESTAO, "A").value, "SIMPRESS");
});

test("escolher um valor à mão no antigo esconde o chip; esvaziar o campo o mostra de novo", async () => {
  const { el } = await renderizarCartoes(cargaSugestaoAntigo());
  const select = campoAntigo(el, ANTIGO_SUGESTAO, "A");
  const chip = chipsAntigos(el)[0];
  select.value = "SIMPRESS";
  select.dispatchEvent({ type: "change", currentTarget: select });
  assert.equal(chip.hidden, true);
  select.value = "";
  select.dispatchEvent({ type: "change", currentTarget: select });
  assert.equal(chip.hidden, false);
});

const { AJUDA_ENCERRAMENTO, encerramentoInformado, ajudaEncerramentoSemHora, encerramentoObrigatorio, pendenciasEncerramento, avisoEncerramento } = sebraeDashboardModel;
const NAO_ENCONTRADO = "UTIC-2026-1200";
const LEITURA_ACHADA = { titulo: "Teclado", descricao: "", solicitante: "Camila", habilitada_em: "", atendimento: "", lido_em: "agora" };

test("R obrigatório (regra de 24/11/2026): todo chamado com D FINALIZADO e sem R gravado, lido ou não no SoftExpert", () => {
  const antigo = (extra = {}) => ({ numero: NAO_ENCONTRADO, nao_encontrado_softexpert: true, leitura_softexpert: null, valores: { D: "EM ABERTO", R: "" }, ...extra });
  assert.equal(encerramentoObrigatorio(antigo(), undefined), false, "D ainda EM ABERTO");
  assert.equal(encerramentoObrigatorio(antigo(), { D: "FINALIZADO" }), true);
  assert.equal(encerramentoObrigatorio(antigo(), { D: " FINALIZADO " }), true, "espaços não escondem a regra");
  assert.equal(encerramentoObrigatorio(antigo({ valores: { D: "EM ABERTO", R: "20/10/2026 09:00" } }), { D: "FINALIZADO" }), false, "R já gravado na linha");
  // a coluna R só é gravada com data e hora: R antigo só com a data conta como falta e precisa ser redigitado com a hora
  assert.equal(encerramentoObrigatorio(antigo({ valores: { D: "EM ABERTO", R: "20/10/2026" } }), { D: "FINALIZADO" }), true, "R gravado só com a data conta como falta");
  assert.equal(encerramentoInformado("20/10/2026"), "");
  assert.equal(ajudaEncerramentoSemHora("20/10/2026"), "Informe também a hora (gravado: 20/10/2026).");
  for (const sem of ["", "20/10/2026 09:00"]) assert.equal(ajudaEncerramentoSemHora(sem), "", sem);
  assert.equal(encerramentoInformado("1/11/2026 9:05"), "1/11/2026 9:05", "o servidor normaliza os zeros");
  assert.equal(encerramentoInformado("2026-10-30T14:05"), "30/10/2026 14:05");
  for (const ruim of ["", "20/10", "2026-10-30", "20/10/2026 14", "ontem"]) assert.equal(encerramentoInformado(ruim), "", ruim);
  assert.equal(encerramentoObrigatorio(antigo({ leitura_softexpert: LEITURA_ACHADA }), { D: "FINALIZADO" }), true, "lido no SoftExpert: a hora do SoftExpert não vira R");
  assert.equal(encerramentoObrigatorio(antigo({ nao_encontrado_softexpert: false }), { D: "FINALIZADO" }), true, "nunca lido");
  assert.equal(encerramentoObrigatorio(antigo({ nao_encontrado_softexpert: undefined }), { D: "FINALIZADO" }), true);
  assert.equal(encerramentoObrigatorio(null, { D: "FINALIZADO" }), false);
  // chamado novo (item do formulário, sem `valores`): D FINALIZADO digitado e sem R também é obrigatório
  const novo = { numero: "UTIC-2026-1500", linha: { I: "Camila" } };
  assert.equal(encerramentoObrigatorio(novo, { D: "EM ABERTO" }), false);
  assert.equal(encerramentoObrigatorio(novo, { D: "FINALIZADO" }), true);
  assert.equal(encerramentoObrigatorio(novo, { D: "FINALIZADO", R: "2026-10-30T14:05" }), true, "o campo digitado não é R gravado; pendenciasEncerramento confere o campo");
});

test("pendenciasEncerramento lista antigos e novos ainda sem uma data válida e avisoEncerramento repete a frase do servidor no singular", () => {
  const abertos = [
    { numero: "UTIC-2026-1200", nao_encontrado_softexpert: true, leitura_softexpert: null, valores: { D: "EM ABERTO", R: "" } },
    { numero: "UTIC-2026-1201", nao_encontrado_softexpert: true, leitura_softexpert: null, valores: { D: "EM ABERTO", R: "" } },
    { numero: "UTIC-2026-1202", nao_encontrado_softexpert: false, leitura_softexpert: null, valores: { D: "EM ABERTO", R: "" } },
  ];
  const edicoes = { "UTIC-2026-1200": { D: "FINALIZADO" }, "UTIC-2026-1201": { D: "FINALIZADO", R: "2026-10-30T14:05" }, "UTIC-2026-1202": { D: "FINALIZADO" } };
  assert.deepEqual(pendenciasEncerramento(abertos, edicoes), ["UTIC-2026-1200", "UTIC-2026-1202"]);
  assert.deepEqual(pendenciasEncerramento(abertos, { ...edicoes, "UTIC-2026-1201": { D: "FINALIZADO", R: "data inválida" } }), ["UTIC-2026-1200", "UTIC-2026-1201", "UTIC-2026-1202"]);
  assert.deepEqual(pendenciasEncerramento(abertos, {}), []);
  const formulario = [{ numero: "UTIC-2026-1500" }, { numero: "UTIC-2026-1501" }, { numero: "UTIC-2026-1502" }];
  const valores = { "UTIC-2026-1500": { D: "FINALIZADO" }, "UTIC-2026-1501": { D: "FINALIZADO", R: "2026-10-30T14:05" }, "UTIC-2026-1502": { D: "EM ABERTO" } };
  assert.deepEqual(pendenciasEncerramento([], {}, formulario, valores), ["UTIC-2026-1500"], "novo com D FINALIZADO sem R");
  assert.equal(avisoEncerramento(["UTIC-2026-1200"]), "Informe a DT ENCERRAMENTO (coluna R) do chamado UTIC-2026-1200 antes de finalizar.");
  assert.equal(avisoEncerramento(["UTIC-2026-1200", "UTIC-2026-1201"]), "Informe a DT ENCERRAMENTO (coluna R) dos chamados UTIC-2026-1200, UTIC-2026-1201 antes de finalizar.");
});

async function telaNaoEncontrado(mudar = () => {}) {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario = [];
  carga.importado.abertos[0].nao_encontrado_softexpert = true;
  mudar(carga.importado.abertos[0]);
  const posts = [];
  const apiFetch = async (url, opcoes = {}) => {
    if (opcoes.method === "POST" && url === POST_ATUALIZAR) {
      posts.push(JSON.parse(opcoes.body));
      return { arquivo: "Dashboard.xlsx", conteudo_base64: "AA==", linhas: [], base: { importado_em: "2026-10-28T10:00:00-03:00" }, ...ENVIO_INICIADO };
    }
    return carga;
  };
  const { el, feature, app } = await renderizarCartoes(carga, null, apiFetch);
  await esvaziarFila();
  global.window.URL = { createObjectURL: () => "blob:teste", revokeObjectURL() {} };
  const toasts = [];
  app.showToast = (texto, tipo) => toasts.push([texto, tipo]);
  app.atualizarEstadoAutomacao = () => {};
  const digitar = (campo, valor) => { campo.value = valor; campo.dispatchEvent({ type: "input", currentTarget: campo }); };
  return { el, feature, posts, toasts, digitar, status: () => el["sebrae-atualizar-status"], botao: el["btn-sebrae-atualizar"] };
}

test("antigo não encontrado: D FINALIZADO torna R obrigatório, bloqueia Atualizar com a mensagem até a data ser informada e libera depois", async () => {
  const { el, feature, posts, toasts, digitar, status, botao } = await telaNaoEncontrado();
  const cartao = cartaoAntigoDe(el, NAO_ENCONTRADO);
  const r = cartao.querySelector('[data-sebrae-campo="R"]');
  const d = cartao.querySelector('[data-sebrae-campo="D"]');
  const ajuda = cartao.querySelector(".sebrae-chamado__encerramento-ajuda");
  assert.equal(ajuda.textContent, AJUDA_ENCERRAMENTO);
  assert.equal(ajuda.textContent, "Obrigatório ao finalizar o chamado");
  assert.equal(ajuda.hidden, true, "com D EM ABERTO a ajuda não aparece");
  assert.equal(r.required, false);
  assert.equal(r.getAttribute("aria-required"), "false");
  assert.equal(r.getAttribute("aria-describedby"), null);

  digitar(d, "FINALIZADO");
  assert.equal(r.required, true);
  assert.equal(r.getAttribute("aria-required"), "true");
  assert.equal(r.getAttribute("aria-describedby"), ajuda.id);
  assert.equal(ajuda.hidden, false);
  assert.equal(botao.disabled, true, "sem R o Atualizar fica bloqueado");
  assert.equal(status().textContent, avisoEncerramento([NAO_ENCONTRADO]));
  assert.equal(status().dataset.estado, "alerta");
  await feature.atualizarDashboardSebrae();
  assert.equal(posts.length, 0, "a barreira do clique também impede o envio");
  assert.deepEqual(toasts, [[avisoEncerramento([NAO_ENCONTRADO]), "warning"]]);

  digitar(r, "2026-10-30T14:05");
  assert.equal(botao.disabled, false);
  assert.equal(status().textContent, "", "o aviso some quando a falta some");
  assert.equal(r.required, true, "continua obrigatório enquanto D for FINALIZADO");
  await feature.atualizarDashboardSebrae();
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].edicoes, [{ numero: NAO_ENCONTRADO, D: "FINALIZADO", R: "30/10/2026 14:05" }]);

  digitar(d, "EM ABERTO");
  assert.equal(r.required, false);
  assert.equal(r.getAttribute("aria-required"), "false");
  assert.equal(ajuda.hidden, true);
});

test("R também é obrigatório para antigo nunca lido e lido no SoftExpert; só R já gravado no Dashboard libera Atualizar", async () => {
  const casos = [
    ["nunca lido (sem o selo Não encontrado)", () => {}, "linha:27", true],
    ["lido no SoftExpert", antigo => { antigo.leitura_softexpert = LEITURA_ACHADA; }, NAO_ENCONTRADO, true],
    ["R já gravado no Dashboard", antigo => { antigo.valores.R = "20/10/2026 09:00"; }, NAO_ENCONTRADO, false],
    ["R gravado só com a data", antigo => { antigo.valores.R = "20/10/2026"; }, NAO_ENCONTRADO, true],
  ];
  for (const [rotulo, mudar, numero, obrigatorio] of casos) {
    const { el, digitar, status, botao } = await telaNaoEncontrado(mudar);
    const cartao = cartaoAntigoDe(el, numero);
    const r = cartao.querySelector('[data-sebrae-campo="R"]');
    digitar(cartao.querySelector('[data-sebrae-campo="D"]'), "FINALIZADO");
    assert.equal(r.required, obrigatorio, rotulo);
    assert.equal(r.getAttribute("aria-required"), String(obrigatorio), rotulo);
    assert.equal(botao.disabled, obrigatorio, rotulo);
    if (obrigatorio) assert.equal(status().textContent, avisoEncerramento([numero]), rotulo);
    else assert.doesNotMatch(status().textContent, /DT ENCERRAMENTO/, rotulo);
    assert.equal(cartao.querySelector(".sebrae-chamado__encerramento-ajuda").hidden, !obrigatorio, rotulo);
  }
});

test("R antigo gravado só com a data: o campo fica editável e vazio (sem T00:00), a ajuda mostra a data e o R com hora vai ao Atualizar", async () => {
  const { el, digitar, status, botao, posts, feature } = await telaNaoEncontrado(antigo => { antigo.valores.R = "20/10/2026"; });
  const cartao = cartaoAntigoDe(el, NAO_ENCONTRADO);
  const r = cartao.querySelector('[data-sebrae-campo="R"]');
  const ajuda = cartao.querySelector(".sebrae-chamado__encerramento-ajuda");
  assert.ok(!r.disabled, "R sem hora não fica travado");
  assert.equal(cartao.querySelector('[data-sebrae-campo="A"]').disabled, true, "o resto do que já está gravado segue travado");
  assert.equal(r.value, "", "nenhuma hora inventada");
  assert.equal(ajuda.hidden, false, "a data gravada continua à vista mesmo com D EM ABERTO");
  assert.equal(ajuda.textContent, "Informe também a hora (gravado: 20/10/2026).");
  assert.equal(r.getAttribute("aria-describedby"), ajuda.id);
  digitar(cartao.querySelector('[data-sebrae-campo="D"]'), "FINALIZADO");
  assert.equal(r.required, true);
  assert.equal(botao.disabled, true);
  assert.equal(status().textContent, avisoEncerramento([NAO_ENCONTRADO]));
  digitar(r, "2026-10-20T09:30");
  assert.equal(botao.disabled, false);
  await feature.atualizarDashboardSebrae();
  assert.deepEqual(posts[0].edicoes, [{ numero: NAO_ENCONTRADO, D: "FINALIZADO", R: "20/10/2026 09:30" }]);
});

test("rascunho: R digitado com hora sobre um R gravado só com a data volta ao recarregar; sobre R completo, não", () => {
  const rascunho = { valores: {}, edicoes: { "UTIC-2026-1": { R: "2026-10-20T09:30" } }, salvoEm: "" };
  const soData = aplicarRascunho(rascunho, [], [{ numero: "UTIC-2026-1", valores: { R: "20/10/2026" } }]);
  assert.deepEqual(soData.edicoes, { "UTIC-2026-1": { R: "2026-10-20T09:30" } });
  assert.deepEqual(soData.conflitos, []);
  const completo = aplicarRascunho(rascunho, [], [{ numero: "UTIC-2026-1", valores: { R: "20/10/2026 08:00" } }]);
  assert.deepEqual(completo.edicoes, {});
});

test("chamado novo com D FINALIZADO sem R: R obrigatório, Atualizar bloqueado com a frase do servidor e o botão por chamado não envia", async () => {
  const chamadas = [];
  const { el } = await renderizarCartoes(cargaCom([novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(false))]), null, chamadas);
  await esvaziarFila();
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  const r = cartao.querySelector('[data-sebrae-campo="R"]');
  assert.equal(r.value, "", "o R nunca nasce com a hora atual");
  const ajuda = cartao.querySelector(".sebrae-chamado__encerramento-ajuda");
  assert.equal(ajuda.hidden, true, "com D EM ABERTO a ajuda não aparece");
  const digitar = (campo, valor) => { campo.value = valor; campo.dispatchEvent({ type: "input", currentTarget: campo }); };
  digitar(cartao.querySelector('[data-sebrae-campo="D"]'), "FINALIZADO");
  assert.equal(r.required, true);
  assert.equal(ajuda.hidden, false);
  assert.equal(el["btn-sebrae-atualizar"].disabled, true);
  assert.equal(el["sebrae-atualizar-status"].textContent, "Informe a DT ENCERRAMENTO (coluna R) do chamado UTIC-2026-1500 antes de finalizar.");
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  for (let i = 0; i < 5; i++) await esvaziarFila();
  assert.equal(chamadas.some(c => c.metodo === "POST" && c.url.includes("finalizar-softexpert")), false, "sem R nada é finalizado");
  digitar(r, "2026-10-30T14:05");
  assert.equal(el["btn-sebrae-atualizar"].disabled, false);
  assert.equal(el["sebrae-atualizar-status"].textContent, "");
});

test("encerramentoAgora usa o relógio local no formato do datetime-local, com zeros", () => {
  assert.equal(sebraeDashboardModel.encerramentoAgora(new Date(2026, 10, 7, 9, 5, 59)), "2026-11-07T09:05");
  assert.equal(sebraeDashboardModel.encerramentoAgora(new Date(2026, 0, 31, 23, 59)), "2026-01-31T23:59");
});

test("botão Agora do R: só o clique preenche data e hora do relógio, o campo segue editável e libera o Atualizar", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 10, 27, 14, 7, 30) });
  const chamadas = [];
  const { el, feature } = await renderizarCartoes(cargaCom([novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(false))]), null, chamadas);
  await esvaziarFila();
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  const r = cartao.querySelector('[data-sebrae-campo="R"]');
  const agora = cartao.querySelector("button.sebrae-encerramento__agora");
  assert.ok(agora, "o R tem o botão Agora");
  assert.equal(agora.type, "button", "não submete formulário");
  assert.equal(r.value, "", "sem clique o R continua vazio");
  const d = cartao.querySelector('[data-sebrae-campo="D"]');
  d.value = "FINALIZADO";
  d.dispatchEvent({ type: "input", currentTarget: d });
  assert.equal(el["btn-sebrae-atualizar"].disabled, true);
  agora.dispatchEvent({ type: "click", currentTarget: agora });
  assert.equal(r.value, "2026-11-27T14:07");
  assert.equal(formatarEncerramento(r.value), "27/11/2026 14:07", "vira o formato da coluna R");
  assert.equal(el["btn-sebrae-atualizar"].disabled, false, "o R preenchido libera o Atualizar, como se fosse digitado");
  assert.ok(!r.disabled, "o usuário pode corrigir");
  assert.ok(!agora.disabled, "o botão pode ser clicado de novo");
  // data ou hora errada: o usuário corrige depois do clique e vale o corrigido
  r.value = "2026-11-26T08:30";
  r.dispatchEvent({ type: "input", currentTarget: r });
  assert.equal(r.value, "2026-11-26T08:30");
  assert.equal(el["btn-sebrae-atualizar"].disabled, false);
  assert.equal(chamadas.some(c => c.metodo === "POST"), false, "o clique em Agora não envia nada");
  await feature.atualizarDashboardSebrae();
  const post = chamadas.find(c => c.metodo === "POST" && c.url.endsWith("/api/sebrae/dashboard/atualizar"));
  assert.equal(JSON.parse(post.corpo).chamados.find(c => c.numero === "UTIC-2026-1500").R, "26/11/2026 08:30", "vai o R corrigido");
});

test("resultado antigo da finalização ao abrir a lista avisa, mas não pede GET /api/sebrae/novos de novo", async () => {
  const urls = [];
  const fechar = terminado => ({ em_andamento: false, resultado: { iniciado_em: terminado, terminado_em: terminado, resultados: [{ numero: "UTIC-2026-9", status: "ok" }] } });
  for (const [terminado, esperado] of [["2026-11-17T19:40:32-03:00", 1], [new Date(Date.now() + 60000).toISOString(), 2]]) {
    urls.length = 0;
    await renderizarCartoes(structuredClone(CARGA_CARTOES), null, async url => {
      urls.push(url);
      return url === "/api/sebrae/finalizar-softexpert" ? fechar(terminado) : structuredClone(CARGA_CARTOES);
    });
    for (let i = 0; i < 20 && urls.filter(u => u === "/api/sebrae/novos").length < esperado; i++) await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
    assert.equal(urls.filter(u => u === "/api/sebrae/novos").length, esperado, terminado);
  }
});

test("quando a finalização acompanhada termina, a tela pede a atualização do sino uma vez (aviso de falha na hora)", async () => {
  const eventos = [];
  let consultas = 0;
  await renderizarCartoes(structuredClone(CARGA_CARTOES), null, async url => {
    if (url !== "/api/sebrae/finalizar-softexpert") return structuredClone(CARGA_CARTOES);
    consultas += 1;
    if (consultas === 1) {
      // a rotina está rodando ao abrir a lista: o acompanhamento espera sem atraso e os eventos do documento ficam registrados
      global.window.setTimeout = funcao => { setImmediate(funcao); return 0; };
      const original = global.document.dispatchEvent.bind(global.document);
      global.document.dispatchEvent = evento => { eventos.push(evento.type); return original(evento); };
      return { em_andamento: true, resultado: { iniciado_em: "2026-11-24T10:00:00-03:00", em_andamento: true, resultados: [] } };
    }
    return { em_andamento: false, resultado: { iniciado_em: "2026-11-24T10:00:00-03:00", terminado_em: "2026-11-24T10:05:00-03:00",
      resultados: [{ numero: "UTIC-2026-9", status: "erro", motivo: "erro_inesperado", mensagem: "" }] } };
  });
  for (let i = 0; i < 40 && !eventos.includes("simpress:atualizar-notificacoes"); i++) await new Promise(r => setImmediate(r));
  assert.deepEqual(eventos.filter(tipo => tipo === "simpress:atualizar-notificacoes"), ["simpress:atualizar-notificacoes"]);
  assert.ok(consultas >= 2, "acompanhou até o fim");
});

// ---- Sugestão FINALIZADO no Status (D) de todo chamado em aberto (pedido do usuário, 27/11/2026) ----

const chipD = (lista, numero) => lista.querySelectorAll('.sebrae-sugestao[data-sebrae-sugestao="D"]')
  .find(chip => chip.parentNode.querySelector('[data-sebrae-campo="D"]')?.dataset.sebraeNumero === numero);

test("Status (D) em EM ABERTO mostra `Sugestão: FINALIZADO` no novo e no antigo, sem preencher nada", async () => {
  const disco = armazenamentoFalso();
  const { el } = await renderizarCartoes(cargaSugestao(), disco);
  const novo = chipD(el["sebrae-novos-lista"], "UTIC-2026-1378");
  assert.ok(novo, "chip do novo");
  assert.equal(campoNovo(el, "D").value, "EM ABERTO");
  assert.equal(novo.querySelector(".sebrae-sugestao__texto").textContent, "Sugestão: FINALIZADO");
  assert.equal(novo.querySelector("button").getAttribute("aria-label"), "Usar sugestão FINALIZADO em Status (D)");
  assert.ok(chipD(el["sebrae-antigos-lista"], "linha:27"), "chip do antigo com D EM ABERTO");
  assert.equal(el["sebrae-finalizados-lista"].querySelectorAll(".sebrae-sugestao").length, 0, "finalizado não tem chip");
  assert.deepEqual(lerRascunho(disco, IMPORTADO_EM).edicoes["linha:27"] || {}, {}, "sem o clique, nada vai ao rascunho");
});

test("Usar em D muda de EM ABERTO para FINALIZADO, grava no rascunho e some; voltar a EM ABERTO mostra o chip de novo", async () => {
  const disco = armazenamentoFalso();
  const { el } = await renderizarCartoes(cargaSugestao(), disco);
  const lista = el["sebrae-antigos-lista"];
  const chip = chipD(lista, "linha:27");
  const select = campoAntigo(el, "linha:27", "D");
  chip.querySelector("button").click();
  assert.equal(select.value, "FINALIZADO");
  assert.equal(chipD(lista, "linha:27"), undefined, "chip removido");
  assert.equal(lerRascunho(disco, IMPORTADO_EM).edicoes["linha:27"].D, "FINALIZADO");

  const novo = chipD(el["sebrae-novos-lista"], "UTIC-2026-1378");
  const selectNovo = campoNovo(el, "D");
  selectNovo.value = "FINALIZADO";
  selectNovo.dispatchEvent({ type: "change", currentTarget: selectNovo });
  assert.equal(novo.hidden, true, "FINALIZADO escolhido à mão esconde o chip");
  selectNovo.value = "EM ABERTO";
  selectNovo.dispatchEvent({ type: "change", currentTarget: selectNovo });
  assert.equal(novo.hidden, false, "EM ABERTO mostra o chip de novo");
});

test("Status (D) já FINALIZADO (rascunho) não mostra o chip", async () => {
  const disco = armazenamentoFalso();
  gravarCampoRascunho(disco, IMPORTADO_EM, "UTIC-2026-1378", "D", "FINALIZADO", "novo");
  const { el } = await renderizarCartoes(cargaSugestao(), disco);
  assert.equal(chipD(el["sebrae-novos-lista"], "UTIC-2026-1378"), undefined);
});

// ---- Finalizar chamado antigo NÃO encontrado: bloco laranja e caixa "outro técnico" (decisão de 25/11/2026) ----

const POST_FINALIZAR = "/api/sebrae/finalizar-softexpert";

test("blocoOutroTecnico lista A, B, D e R e só libera a caixa com tudo preenchido", () => {
  const { blocoOutroTecnico } = sebraeDashboardModel;
  const completo = blocoOutroTecnico("UTIC-2026-1200", { A: "CLIENTE", B: "REDE", D: "FINALIZADO", R: "2026-10-30T14:05" });
  assert.equal(completo.titulo, "Este chamado não foi encontrado na última leitura do SoftExpert");
  assert.equal(completo.caixa, "Se o SoftExpert não encontrar o chamado, registrar como finalizado por outro técnico");
  assert.deepEqual(completo.linhas, [["A · Cliente/Simpress", "CLIENTE"], ["B · Categoria", "REDE"], ["D · Situação", "FINALIZADO"], ["R · DT ENCERRAMENTO", "30/10/2026 14:05"]]);
  assert.equal(completo.bloqueio, "");
  assert.equal(completo.ajudaDesmarcada, "Sem marcar: se achar, finaliza normalmente. Se não achar, fica “não encontrado”, D e R não vão ao SharePoint, e você pode tentar de novo.");
  assert.equal(completo.ajudaMarcada, "Marcado: se não achar, fica “finalizado por outro técnico” e A, B, D e R vão ao Dashboard e ao SharePoint.");
  assert.equal(blocoOutroTecnico("x", { A: "CLIENTE", B: "", D: "FINALIZADO", R: "30/10/2026 14:05" }).bloqueio, "Preencha B (Categoria) no cartão para poder confirmar.");
  assert.equal(blocoOutroTecnico("x", { A: "", B: "REDE", D: "EM ABERTO", R: "30/10/2026" }).bloqueio, "Preencha A (Cliente/Simpress), D (FINALIZADO) e R (DT ENCERRAMENTO) no cartão para poder confirmar.");
});

async function telaFinalizarNaoEncontrado({ naoEncontrado = true, B = "REDE", marcados = ["UTIC-2026-1200"], confirmado = true, falha422 = "" } = {}) {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario = [];
  carga.importado.abertos[0].nao_encontrado_softexpert = naoEncontrado;
  carga.importado.abertos[0].valores.B = B;
  const posts = [];
  const apiFetch = async (url, opcoes = {}) => {
    if (opcoes.method === "POST" && url === POST_FINALIZAR) {
      posts.push(JSON.parse(opcoes.body));
      if (falha422) throw Object.assign(new Error(falha422), { status: 422 });
      return { iniciado: true };
    }
    return carga;
  };
  const { el, app } = await renderizarCartoes(carga, null, apiFetch);
  await esvaziarFila();
  const dialogos = [];
  const toasts = [];
  app.confirmarAcao = async opcoes => { dialogos.push(opcoes); return opcoes.blocos ? { confirmado, marcados: confirmado ? marcados : [] } : confirmado; };
  app.showToast = (texto, tipo) => toasts.push([texto, tipo]);
  const cartao = cartaoAntigoDe(el, "UTIC-2026-1200");
  const digitar = (seletor, valor) => { const campo = cartao.querySelector(seletor); campo.value = valor; campo.dispatchEvent({ type: "input", currentTarget: campo }); };
  digitar('[data-sebrae-campo="D"]', "FINALIZADO");
  digitar('[data-sebrae-campo="R"]', "2026-10-30T14:05");
  digitar("textarea[data-sebrae-descricao]", "Teclado trocado.");
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  for (let i = 0; i < 25; i++) await esvaziarFila();
  return { dialogos, posts, toasts };
}

test("Finalizar de antigo não encontrado: o diálogo ganha o bloco laranja e a caixa marcada manda confirmar_outro_tecnico true", async () => {
  const { dialogos, posts } = await telaFinalizarNaoEncontrado();
  assert.equal(dialogos.length, 1);
  assert.equal(dialogos[0].blocos.length, 1);
  assert.deepEqual(dialogos[0].blocos[0].linhas, [["A · Cliente/Simpress", "SIMPRESS"], ["B · Categoria", "REDE"], ["D · Situação", "FINALIZADO"], ["R · DT ENCERRAMENTO", "30/10/2026 14:05"]]);
  assert.equal(dialogos[0].blocos[0].bloqueio, "");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].confirmar_outro_tecnico, true);
});

test("Finalizar de antigo não encontrado com a caixa desmarcada manda confirmar_outro_tecnico false", async () => {
  const { posts } = await telaFinalizarNaoEncontrado({ marcados: [] });
  assert.equal(posts.length, 1);
  assert.equal(posts[0].confirmar_outro_tecnico, false);
});

test("Finalizar cancelado no diálogo com bloco não envia nada, mesmo que a caixa estivesse marcada", async () => {
  const { dialogos, posts } = await telaFinalizarNaoEncontrado({ confirmado: false });
  assert.equal(dialogos.length, 1);
  assert.equal(posts.length, 0);
});

test("Finalizar de antigo achado no SoftExpert não mostra o bloco e manda confirmar_outro_tecnico false", async () => {
  const { dialogos, posts } = await telaFinalizarNaoEncontrado({ naoEncontrado: false });
  assert.equal(dialogos[0].blocos, undefined);
  assert.equal(posts[0].confirmar_outro_tecnico, false);
});

test("Finalizar de antigo não encontrado sem B desabilita a caixa com o aviso do campo que falta", async () => {
  const { dialogos } = await telaFinalizarNaoEncontrado({ B: "", marcados: [] });
  assert.equal(dialogos[0].blocos[0].bloqueio, "Preencha B (Categoria) no cartão para poder confirmar.");
});

test("422 do servidor ao finalizar como outro técnico mostra o detail ao usuário", async () => {
  const detail = "Para registrar UTIC-2026-1200 como finalizado por outro técnico, preencha B (Categoria).";
  const { toasts } = await telaFinalizarNaoEncontrado({ falha422: detail });
  assert.deepEqual(toasts.at(-1), [detail, "error"]);
});

test("Atualizar Dashboard em lote: blocos só dos não encontrados e confirmar_outro_tecnico leva só os marcados", async () => {
  const montar = () => {
    const carga = structuredClone(CARGA_CARTOES);
    carga.novos.formulario = [];
    const [primeiro] = carga.importado.abertos;
    primeiro.nao_encontrado_softexpert = true;
    primeiro.valores.B = "REDE";
    primeiro.softexpert = { descricao_finalizacao: "Teclado trocado.", descricao_definida: true, pdf: null, finalizacao: null };
    carga.importado.abertos.push({ ...structuredClone(primeiro), numero: "UTIC-2026-1201", chamado: "UTIC-2026-1201", titulo: "Mouse", nao_encontrado_softexpert: false });
    return carga;
  };
  for (const [marcados, esperado] of [[["UTIC-2026-1200"], ["UTIC-2026-1200"]], [[], []]]) {
    const carga = montar();
    const posts = [];
    const apiFetch = async (url, opcoes = {}) => {
      if (opcoes.method === "POST" && url === POST_ATUALIZAR) { posts.push(JSON.parse(opcoes.body)); return { arquivo: "Dashboard.xlsx", conteudo_base64: "AA==", linhas: [], base: {}, ...ENVIO_INICIADO }; }
      return carga;
    };
    const { el, feature, app } = await renderizarCartoes(carga, null, apiFetch);
    await esvaziarFila();
    global.window.URL = { createObjectURL: () => "blob:teste", revokeObjectURL() {} };
    for (const numero of ["UTIC-2026-1200", "UTIC-2026-1201"]) {
      const cartao = cartaoAntigoDe(el, numero);
      for (const [letra, valor] of [["D", "FINALIZADO"], ["R", "2026-10-30T14:05"]]) {
        const campo = cartao.querySelector(`[data-sebrae-campo="${letra}"]`);
        campo.value = valor;
        campo.dispatchEvent({ type: "input", currentTarget: campo });
      }
    }
    const dialogos = [];
    app.confirmarAcao = async opcoes => { dialogos.push(opcoes); return { confirmado: true, marcados }; };
    app.showToast = () => {};
    app.atualizarEstadoAutomacao = () => {};
    await feature.atualizarDashboardSebrae();
    assert.equal(dialogos.length, 1);
    assert.deepEqual(dialogos[0].blocos.map(b => b.id), ["UTIC-2026-1200"], "só o não encontrado ganha bloco");
    assert.equal(posts.length, 1);
    assert.equal(posts[0].finalizar_softexpert, true);
    assert.deepEqual(posts[0].confirmar_outro_tecnico, esperado);
  }
});

// ---- Bloco C (26/11/2026): estado da aba Chamados ----

const digitarCampo = (campo, valor) => { campo.value = valor; campo.dispatchEvent({ type: "input", currentTarget: campo }); };
const portao = () => { let abrir; const espera = new Promise(resolver => { abrir = resolver; }); return { espera, abrir }; };

/** Servidor falso: guarda descrição e observação nos itens da carga, para a recarga devolvê-las como o servidor faria. */
function servidorBlocoC(carga, { falharDescricao = false, portaoPost = null } = {}) {
  const estado = { falharDescricao, falharEm: "", falharLapis: false, falharPost: false, portaoGet: null, puts: [], posts: [], gets: 0 };
  const apiFetch = async (url, opcoes = {}) => {
    const corpo = opcoes.body ? JSON.parse(opcoes.body) : null;
    if (opcoes.method === "PUT" && url.endsWith("/finalizacao")) {
      estado.puts.push(corpo.descricao_finalizacao);
      const numero = decodeURIComponent(url.split("/")[4]);
      if (estado.falharDescricao || estado.falharEm === numero) throw Object.assign(new Error("indisponível"), { status: 422 });
      const item = carga.novos.formulario.find(n => n.numero === numero);
      if (item) item.softexpert = { ...item.softexpert, descricao_finalizacao: corpo.descricao_finalizacao, descricao_definida: true };
      return { descricao_finalizacao: corpo.descricao_finalizacao };
    }
    if (opcoes.method === "PUT" && url.endsWith("/observacao")) {
      estado.puts.push(`obs:${corpo.observacao}`);
      carga.importado.abertos[0].observacao = corpo.observacao;
      return { observacao: corpo.observacao };
    }
    if (opcoes.method === "PUT" && url.endsWith("/descricao")) {
      if (estado.falharLapis) throw Object.assign(new Error("recusado"), { status: 422 });
      return { descricao: corpo.descricao || "Travando.", descricao_editada: corpo.descricao };
    }
    if (opcoes.method === "POST" && (url === POST_ATUALIZAR || url === POST_FINALIZAR)) {
      estado.posts.push({ url, corpo });
      if (portaoPost) await portaoPost.espera;
      if (estado.falharPost) throw Object.assign(new Error("Importação mudou."), { status: 409 });
      return url === POST_ATUALIZAR ? { arquivo: "Dashboard.xlsx", conteudo_base64: "AA==", linhas: [], base: {}, ...ENVIO_INICIADO } : { iniciado: true };
    }
    if (!opcoes.method) { estado.gets += 1; if (estado.portaoGet) await estado.portaoGet.espera; }
    return structuredClone(carga);
  };
  return { estado, apiFetch };
}

async function telaBlocoC(carga, opcoes) {
  const servidor = servidorBlocoC(carga, opcoes);
  const tela = await renderizarCartoes(carga, null, servidor.apiFetch);
  await esvaziarFila();
  global.window.URL = { createObjectURL: () => "blob:teste", revokeObjectURL() {} };
  const toasts = [];
  tela.app.showToast = (texto, tipo) => toasts.push([texto, tipo]);
  tela.app.atualizarEstadoAutomacao = () => {};
  return { ...tela, ...servidor, toasts };
}

const marcarFinalizado = (cartao) => {
  digitarCampo(cartao.querySelector('[data-sebrae-campo="D"]'), "FINALIZADO");
  digitarCampo(cartao.querySelector('[data-sebrae-campo="R"]'), "2026-10-30T14:05");
};

test("Atualizar e finalizar para quando o salvamento da descrição falha: sem diálogo, sem envio e com aviso", async () => {
  const { el, feature, app, estado, toasts } = await telaBlocoC(UM_FINALIZAVEL());
  const dialogos = [];
  app.confirmarAcao = async opcoes => { dialogos.push(opcoes); return true; };
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  marcarFinalizado(cartao);
  estado.falharDescricao = true;
  digitarCampo(cartao.querySelector("textarea[data-sebrae-descricao]"), "Teclado trocado.");
  await feature.atualizarDashboardSebrae();
  assert.equal(dialogos.length, 0);
  assert.equal(estado.posts.length, 0);
  assert.deepEqual(toasts.at(-1), ["Salve a descrição antes de finalizar.", "error"]);
  assert.equal(el["btn-sebrae-atualizar"].getAttribute("aria-busy"), null);
});

test("recarga com o diálogo aberto: o POST de Atualizar e o de Finalizar levam a versão da hora do payload", async () => {
  const carga = UM_FINALIZAVEL();
  carga.importado.versao = "v1";
  const { el, feature, app, estado } = await telaBlocoC(carga);
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  marcarFinalizado(cartao);
  digitarCampo(cartao.querySelector("textarea[data-sebrae-descricao]"), "Teclado trocado.");
  await esvaziarFila();
  app.confirmarAcao = async () => {
    carga.importado.versao = "v2"; // outra importação chega enquanto o diálogo está aberto
    await feature.carregarNovosSebrae();
    return true;
  };
  await feature.atualizarDashboardSebrae();
  assert.equal(estado.posts.at(-1).url, POST_ATUALIZAR);
  assert.equal(estado.posts.at(-1).corpo.versao_importacao, "v1");
  carga.importado.versao = "v1";
  await feature.carregarNovosSebrae();
  const novo = cartaoDe(el, "UTIC-2026-1500");
  const botao = novo.querySelector("button[data-sebrae-finalizar]");
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  for (let i = 0; i < 25; i++) await esvaziarFila();
  assert.equal(estado.posts.at(-1).url, POST_FINALIZAR);
  assert.equal(estado.posts.at(-1).corpo.versao_importacao, "v1");
});

test("Finalizar: recarga durante o diálogo não troca a versão enviada", async () => {
  const carga = UM_FINALIZAVEL();
  carga.importado.versao = "v1";
  const { el, feature, app, estado } = await telaBlocoC(carga);
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  marcarFinalizado(cartao);
  digitarCampo(cartao.querySelector("textarea[data-sebrae-descricao]"), "Teclado trocado.");
  await esvaziarFila();
  app.confirmarAcao = async () => { carga.importado.versao = "v2"; await feature.carregarNovosSebrae(); return true; };
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  for (let i = 0; i < 25; i++) await esvaziarFila();
  assert.equal(estado.posts.at(-1).corpo.versao_importacao, "v1");
});

test("recarga com texto não salvo: descrição e observação são salvas antes e voltam no cartão novo, com o foco", async () => {
  const { el, feature, estado, doc } = await telaBlocoC(UM_FINALIZAVEL());
  const antigo = cartaoDe(el, "UTIC-2026-1500");
  const texto = antigo.querySelector("textarea[data-sebrae-descricao]");
  digitarCampo(texto, "Teclado trocado.");
  const observacao = el["sebrae-antigos-lista"].querySelector('textarea[data-sebrae-observacao="UTIC-2026-1200"]');
  digitarCampo(observacao, "Liguei para o usuário.");
  texto.focus();
  await feature.carregarNovosSebrae();
  assert.ok(estado.puts.includes("Teclado trocado."));
  assert.ok(estado.puts.includes("obs:Liguei para o usuário."));
  const novo = cartaoDe(el, "UTIC-2026-1500");
  assert.notEqual(novo, antigo, "o cartão foi refeito");
  assert.equal(novo.querySelector("textarea[data-sebrae-descricao]").value, "Teclado trocado.");
  assert.equal(el["sebrae-antigos-lista"].querySelector('textarea[data-sebrae-observacao="UTIC-2026-1200"]').value, "Liguei para o usuário.");
  assert.equal(doc.activeElement, novo.querySelector("textarea[data-sebrae-descricao]"));
});

test("Atualizar Dashboard fica desabilitado durante o POST, mesmo quando um recálculo de botão acontece", async () => {
  const carga = UM_FINALIZAVEL();
  const porta = portao();
  const { el, feature, app, estado } = await telaBlocoC(carga, { portaoPost: porta });
  app.confirmarAcao = async () => false;
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  digitarCampo(cartao.querySelector('[data-sebrae-campo="B"]'), "REDE");
  assert.equal(el["btn-sebrae-atualizar"].disabled, false);
  const envio = feature.atualizarDashboardSebrae();
  for (let i = 0; i < 5; i++) await esvaziarFila();
  assert.equal(estado.posts.length, 1);
  digitarCampo(cartao.querySelector('[data-sebrae-campo="B"]'), "OUTRO"); // recalcula o botão
  assert.equal(el["btn-sebrae-atualizar"].disabled, true);
  porta.abrir();
  await envio;
  assert.equal(el["btn-sebrae-atualizar"].disabled, false);
});

test("Finalizar fica desabilitado durante guardar a ficha e o POST, mesmo quando a descrição é salva de novo", async () => {
  const porta = portao();
  const { el, app, estado } = await telaBlocoC(UM_FINALIZAVEL(), { portaoPost: porta });
  app.confirmarAcao = async () => true;
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  marcarFinalizado(cartao);
  const texto = cartao.querySelector("textarea[data-sebrae-descricao]");
  digitarCampo(texto, "Teclado trocado.");
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  for (let i = 0; i < 25; i++) await esvaziarFila();
  assert.equal(estado.posts.length, 1);
  digitarCampo(texto, "Teclado trocado!"); // recalcula o botão (atualizarFinalizar)
  assert.equal(botao.disabled, true);
  porta.abrir();
  for (let i = 0; i < 25; i++) await esvaziarFila();
});

test("Copiar senha: aviso de erro quando o navegador nega e aria-label numerado só com várias senhas", async () => {
  const carga = structuredClone(CARGA_CARTOES);
  carga.novos.formulario = [];
  carga.importado.abertos[0].tem_credencial = true;
  let credenciais = ["abc", "def"];
  const apiFetch = async url => (url.endsWith("/credenciais") ? { credenciais } : carga);
  const { el, app } = await renderizarCartoes(carga, null, apiFetch);
  await esvaziarFila();
  const toasts = [];
  app.showToast = (texto, tipo) => toasts.push([texto, tipo]);
  app.copiarTextoParaAreaTransferencia = async () => { throw new Error("negado"); };
  const mostrar = () => cartaoAntigoDe(el, "UTIC-2026-1200").querySelector(".sebrae-senha__mostrar");
  mostrar().dispatchEvent({ type: "click", currentTarget: mostrar() });
  await esvaziarFila();
  const copiar = cartaoAntigoDe(el, "UTIC-2026-1200").querySelectorAll(".sebrae-senha__copiar");
  assert.deepEqual(copiar.map(b => b.getAttribute("aria-label")), ["Copiar senha 1", "Copiar senha 2"]);
  copiar[0].dispatchEvent({ type: "click", currentTarget: copiar[0] });
  await esvaziarFila();
  assert.deepEqual(toasts.at(-1), ["Não foi possível copiar a senha.", "error"]);
  mostrar().dispatchEvent({ type: "click", currentTarget: mostrar() }); // oculta
  credenciais = ["so"];
  mostrar().dispatchEvent({ type: "click", currentTarget: mostrar() });
  await esvaziarFila();
  assert.equal(cartaoAntigoDe(el, "UTIC-2026-1200").querySelector(".sebrae-senha__copiar").getAttribute("aria-label"), null);
});

test("PDF em envio trava Finalizar e Atualizar Dashboard até terminar", async () => {
  const carga = UM_FINALIZAVEL();
  const porta = portao();
  const servidor = servidorBlocoC(carga);
  const apiFetch = async (url, opcoes = {}) => {
    if (opcoes.method === "POST" && url.endsWith("/anexo")) { await porta.espera; return { pdf: { nome: "a.pdf", tamanho: 10 } }; }
    return servidor.apiFetch(url, opcoes);
  };
  const { el } = await renderizarCartoes(carga, null, apiFetch);
  await esvaziarFila();
  global.FormData = global.FormData || class { append() {} };
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  digitarCampo(cartao.querySelector('[data-sebrae-campo="B"]'), "REDE");
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  const arquivo = cartao.querySelector("input[data-sebrae-pdf]");
  arquivo.files = [{ name: "a.pdf" }];
  arquivo.dispatchEvent({ type: "change", currentTarget: arquivo });
  await esvaziarFila();
  assert.equal(botao.disabled, true);
  assert.equal(el["btn-sebrae-atualizar"].disabled, true);
  porta.abrir();
  for (let i = 0; i < 5; i++) await esvaziarFila();
  assert.equal(botao.disabled, false);
  assert.equal(el["btn-sebrae-atualizar"].disabled, false);
});

test("422 permanente: a recarga acontece, o texto volta ao cartão e o aviso aparece", async () => {
  const { el, feature, estado, toasts } = await telaBlocoC(UM_FINALIZAVEL());
  const antigo = cartaoDe(el, "UTIC-2026-1500");
  estado.falharDescricao = true;
  digitarCampo(antigo.querySelector("textarea[data-sebrae-descricao]"), "Texto que não salva.");
  const gets = estado.gets;
  await feature.carregarNovosSebrae();
  assert.ok(estado.gets > gets, "a lista foi pedida de novo");
  const novo = cartaoDe(el, "UTIC-2026-1500");
  assert.notEqual(novo, antigo);
  assert.equal(novo.querySelector("textarea[data-sebrae-descricao]").value, "Texto que não salva.");
  assert.deepEqual(toasts.at(-1), ["Texto não salvo mantido nos campos.", "warning"]);
  assert.equal(el["sebrae-novos-lista"].getAttribute("aria-busy"), null);
});

test("chamado que saiu da lista: avisa uma vez com o número, descarta o texto e não trava as recargas seguintes", async () => {
  const carga = UM_FINALIZAVEL();
  const { el, feature, estado, toasts } = await telaBlocoC(carga);
  estado.falharDescricao = true;
  digitarCampo(cartaoDe(el, "UTIC-2026-1500").querySelector("textarea[data-sebrae-descricao]"), "Texto de quem saiu.");
  carga.novos.formulario = [];
  await feature.carregarNovosSebrae();
  assert.deepEqual(toasts.at(-1), ["UTIC-2026-1500: o chamado saiu da lista; o texto não salvo foi descartado.", "warning"]);
  assert.equal(cartaoDe(el, "UTIC-2026-1500"), undefined);
  const avisos = toasts.length;
  const gets = estado.gets;
  await feature.carregarNovosSebrae();
  assert.ok(estado.gets > gets);
  assert.equal(toasts.length, avisos, "nenhum aviso repetido");
});

test("lápis com Salvar que falhou: a recarga acontece e o texto do lápis é preservado em editor aberto", async () => {
  const { el, feature, estado } = await telaBlocoC(UM_FINALIZAVEL());
  estado.falharLapis = true;
  const antigo = el["sebrae-antigos-lista"].querySelector("details.sebrae-antigo");
  const lapis = antigo.querySelector("button[data-sebrae-editar-descricao]");
  lapis.dispatchEvent({ type: "click", currentTarget: lapis });
  digitarCampo(antigo.querySelector("textarea[data-sebrae-descricao-editada]"), "Descrição em edição.");
  const salvar = antigo.querySelector("button[data-sebrae-salvar-descricao]");
  salvar.dispatchEvent({ type: "click", currentTarget: salvar });
  await esvaziarFila();
  const gets = estado.gets;
  await feature.carregarNovosSebrae();
  assert.ok(estado.gets > gets, "sem espera: a lista foi pedida de novo");
  const novo = el["sebrae-antigos-lista"].querySelector("details.sebrae-antigo");
  assert.notEqual(novo, antigo);
  assert.equal(novo.querySelector("textarea[data-sebrae-descricao-editada]").value, "Descrição em edição.");
  assert.equal(novo.querySelector(".sebrae-descricao__editor").hidden, false, "o editor reabriu com o texto");
});

test("recarga devolve foco e cursor a qualquer campo das listas (lápis, campo manual) e reabre o antigo recolhido", async () => {
  const { el, doc, feature } = await telaBlocoC(UM_FINALIZAVEL());
  const criar = doc.createElement; // o DOM falso não tem seleção de texto
  doc.createElement = tag => Object.assign(criar(tag), { setSelectionRange(inicio, fim) { this.selectionStart = inicio; this.selectionEnd = fim; } });
  feature.mostrarChamadoSebrae("UTIC-2026-1200"); // aba Antigos, linha aberta
  const antigo = el["sebrae-antigos-lista"].querySelector("details.sebrae-antigo");
  assert.equal(antigo.open, true);
  const lapis = antigo.querySelector("button[data-sebrae-editar-descricao]");
  lapis.dispatchEvent({ type: "click", currentTarget: lapis });
  const entrada = antigo.querySelector("textarea[data-sebrae-descricao-editada]");
  digitarCampo(entrada, "Descrição em edição.");
  Object.assign(entrada, { selectionStart: 4, selectionEnd: 4 });
  assert.ok(doc.activeElement === entrada);
  await feature.carregarNovosSebrae();
  const antigoNovo = el["sebrae-antigos-lista"].querySelector("details.sebrae-antigo");
  assert.ok(antigoNovo !== antigo);
  assert.equal(antigoNovo.open, true, "o antigo recolhido pela recarga volta aberto");
  const entradaNova = antigoNovo.querySelector("textarea[data-sebrae-descricao-editada]");
  assert.ok(doc.activeElement === entradaNova, "o foco volta ao editor do lápis");
  assert.deepEqual([entradaNova.selectionStart, entradaNova.selectionEnd], [4, 4]);
  // campo manual do chamado novo
  feature.mostrarChamadoSebrae("UTIC-2026-1500");
  const campoB = cartaoDe(el, "UTIC-2026-1500").querySelector('[data-sebrae-campo="B"]');
  campoB.focus();
  await feature.carregarNovosSebrae();
  const campoBNovo = cartaoDe(el, "UTIC-2026-1500").querySelector('[data-sebrae-campo="B"]');
  assert.ok(campoBNovo !== campoB);
  assert.ok(doc.activeElement === campoBNovo, "o foco volta ao campo manual B");
});

test("lápis aberto sem digitação volta aberto, sem aviso, e a reabertura não tira o foco de quem está fora das listas", async () => {
  const { el, doc, feature, toasts } = await telaBlocoC(UM_FINALIZAVEL());
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  const lapis = cartao.querySelector("button[data-sebrae-editar-descricao]");
  lapis.dispatchEvent({ type: "click", currentTarget: lapis });
  assert.equal(cartao.querySelector(".sebrae-descricao__editor").hidden, false);
  el["btn-sebrae-atualizar"].focus();
  const antes = toasts.length;
  await feature.carregarNovosSebrae();
  const novo = cartaoDe(el, "UTIC-2026-1500");
  assert.ok(novo !== cartao);
  assert.equal(novo.querySelector(".sebrae-descricao__editor").hidden, false, "o editor do lápis volta aberto");
  assert.equal(novo.querySelector("textarea[data-sebrae-descricao-editada]").value, "Travando.");
  assert.equal(toasts.length, antes, "nada digitado: nenhum aviso");
  assert.ok(doc.activeElement === el["btn-sebrae-atualizar"], "a reabertura do lápis não leva o foco");
  // Cancelar fecha: a próxima recarga não reabre
  const cancelar = novo.querySelector("button[data-sebrae-cancelar-descricao]");
  cancelar.dispatchEvent({ type: "click", currentTarget: cancelar });
  await feature.carregarNovosSebrae();
  assert.equal(cartaoDe(el, "UTIC-2026-1500").querySelector(".sebrae-descricao__editor").hidden, true);
});

test("digitou com a consulta em voo: o texto vai ao servidor e volta no cartão novo", async () => {
  const { el, feature, estado } = await telaBlocoC(UM_FINALIZAVEL());
  const porta = portao();
  estado.portaoGet = porta;
  const recarga = feature.carregarNovosSebrae();
  for (let i = 0; i < 5; i++) await esvaziarFila();
  digitarCampo(cartaoDe(el, "UTIC-2026-1500").querySelector("textarea[data-sebrae-descricao]"), "Digitado durante a consulta.");
  estado.portaoGet = null;
  porta.abrir();
  await recarga;
  const novo = cartaoDe(el, "UTIC-2026-1500");
  assert.equal(novo.querySelector("textarea[data-sebrae-descricao]").value, "Digitado durante a consulta.");
  await esvaziarFila();
});

test("Atualizar só barra quando o chamado com descrição não salva seria finalizado; nos outros segue e avisa", async () => {
  const carga = cargaCom([novoDe("UTIC-2026-1500", "API SEBRAE", softexpertVazio(false)), novoDe("UTIC-2026-1501", "Camila", softexpertVazio(true))]);
  const { el, feature, app, estado, toasts } = await telaBlocoC(carga);
  app.confirmarAcao = async () => true;
  marcarFinalizado(cartaoDe(el, "UTIC-2026-1500"));
  digitarCampo(cartaoDe(el, "UTIC-2026-1500").querySelector("textarea[data-sebrae-descricao]"), "Teclado trocado.");
  await esvaziarFila();
  estado.falharEm = "UTIC-2026-1501";
  digitarCampo(cartaoDe(el, "UTIC-2026-1501").querySelector("textarea[data-sebrae-descricao]"), "Não salva.");
  await feature.atualizarDashboardSebrae();
  assert.equal(estado.posts.at(-1)?.url, POST_ATUALIZAR, "o Atualizar seguiu");
  assert.ok(toasts.some(([texto, tipo]) => texto === "Descrição não salva: UTIC-2026-1501." && tipo === "warning"));
});

async function finalizarCom({ confirmar = true, falharPost = false, falharDescricao = false } = {}) {
  const { el, app, estado, toasts } = await telaBlocoC(UM_FINALIZAVEL());
  app.confirmarAcao = async () => confirmar;
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  marcarFinalizado(cartao);
  digitarCampo(cartao.querySelector("textarea[data-sebrae-descricao]"), "Teclado trocado.");
  await esvaziarFila();
  estado.falharPost = falharPost;
  estado.falharDescricao = falharDescricao;
  if (falharDescricao) digitarCampo(cartao.querySelector("textarea[data-sebrae-descricao]"), "Outro texto.");
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  for (let i = 0; i < 25; i++) await esvaziarFila();
  return { botao, estado, toasts };
}

test("a trava do Finalizar é liberada com o diálogo cancelado, com o POST em erro e com a descrição que não salva", async () => {
  const cancelado = await finalizarCom({ confirmar: false });
  assert.equal(cancelado.botao.disabled, false);
  assert.equal(cancelado.estado.posts.length, 0);
  const comErro = await finalizarCom({ falharPost: true });
  assert.equal(comErro.botao.disabled, false);
  assert.deepEqual(comErro.toasts.at(-1), ["Importação mudou.", "error"]);
  const semDescricao = await finalizarCom({ falharDescricao: true });
  assert.equal(semDescricao.botao.disabled, false);
  assert.equal(semDescricao.estado.posts.length, 0);
  assert.deepEqual(semDescricao.toasts.at(-1), ["Salve a descrição antes de finalizar.", "error"]);
});

test("Finalizar com recarga durante o diálogo: o erro do POST aparece no cartão atual", async () => {
  const carga = UM_FINALIZAVEL();
  const { el, feature, app, estado } = await telaBlocoC(carga);
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  marcarFinalizado(cartao);
  digitarCampo(cartao.querySelector("textarea[data-sebrae-descricao]"), "Teclado trocado.");
  await esvaziarFila();
  estado.falharPost = true;
  app.confirmarAcao = async () => { await feature.carregarNovosSebrae(); return true; };
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  botao.dispatchEvent({ type: "click", currentTarget: botao });
  for (let i = 0; i < 25; i++) await esvaziarFila();
  const novo = cartaoDe(el, "UTIC-2026-1500");
  assert.notEqual(novo, cartao);
  assert.match(novo.querySelector(".sebrae-chamado__resultado").textContent, /Importação mudou\./);
  assert.equal(novo.querySelector("button[data-sebrae-finalizar]").disabled, false);
});

test("PDF: o contador por chamado só destrava quando envio e remoção terminam; erro também destrava", async () => {
  const carga = UM_FINALIZAVEL();
  const envio = portao();
  const remocao = portao();
  let falharEnvio = false;
  const servidor = servidorBlocoC(carga);
  const apiFetch = async (url, opcoes = {}) => {
    if (url.endsWith("/anexo")) {
      if (opcoes.method === "POST") { await envio.espera; if (falharEnvio) throw new Error("PDF recusado"); return { pdf: { nome: "a.pdf", tamanho: 10 } }; }
      if (opcoes.method === "DELETE") { await remocao.espera; return { pdf: null }; }
    }
    return servidor.apiFetch(url, opcoes);
  };
  const { el } = await renderizarCartoes(carga, null, apiFetch);
  await esvaziarFila();
  global.FormData = global.FormData || class { append() {} };
  const cartao = cartaoDe(el, "UTIC-2026-1500");
  digitarCampo(cartao.querySelector('[data-sebrae-campo="B"]'), "REDE");
  const botao = cartao.querySelector("button[data-sebrae-finalizar]");
  const arquivo = cartao.querySelector("input[data-sebrae-pdf]");
  const remover = cartao.querySelector("button[data-sebrae-pdf-remover]");
  assert.equal(el["btn-sebrae-atualizar"].disabled, false, "habilitado antes");
  arquivo.files = [{ name: "a.pdf" }];
  arquivo.dispatchEvent({ type: "change", currentTarget: arquivo });
  remover.dispatchEvent({ type: "click", currentTarget: remover });
  await esvaziarFila();
  assert.deepEqual([botao.disabled, arquivo.disabled, remover.disabled, el["btn-sebrae-atualizar"].disabled], [true, true, true, true]);
  envio.abrir();
  for (let i = 0; i < 5; i++) await esvaziarFila();
  assert.equal(botao.disabled, true, "a remoção ainda está em curso");
  assert.equal(el["btn-sebrae-atualizar"].disabled, true);
  remocao.abrir();
  for (let i = 0; i < 5; i++) await esvaziarFila();
  assert.deepEqual([botao.disabled, arquivo.disabled, remover.disabled, el["btn-sebrae-atualizar"].disabled], [false, false, false, false]);
  falharEnvio = true;
  arquivo.dispatchEvent({ type: "change", currentTarget: arquivo });
  for (let i = 0; i < 5; i++) await esvaziarFila();
  assert.deepEqual([botao.disabled, arquivo.disabled, el["btn-sebrae-atualizar"].disabled], [false, false, false], "erro também libera");
});

async function importarComResposta(resposta) {
  const apiFetch = async (url, opcoes = {}) => (opcoes.method === "POST" && url === "/api/sebrae/dashboard" ? { ...CARGA_CARTOES, ...resposta } : CARGA_CARTOES);
  const { el, feature, app } = await renderizarCartoes(CARGA_CARTOES, null, apiFetch);
  const botao = global.document.createElement("button");
  botao.setAttribute("id", "btn-sebrae-importar");
  const entrada = global.document.createElement("input");
  entrada.setAttribute("id", "sebrae-dashboard-file");
  entrada.files = [{ name: "Dashboard-sintetico.xlsx" }];
  global.document.body.append(botao, entrada);
  const toasts = [];
  app.showToast = (texto, tipo) => toasts.push([texto, tipo]);
  await feature.importarDashboardSebrae({ preventDefault() {} });
  return { toasts, status: el["sebrae-dashboard-status"].textContent };
}

test("importar o Dashboard com `aviso` na resposta mostra o texto no status e no toast (warning), junto da confirmação", async () => {
  const aviso = "A importação apagaria 6 senhas guardadas de chamados que sumiram da coluna C (de 10 guardadas); essas não foram apagadas. Confira se a planilha está completa.";
  const { toasts, status } = await importarComResposta({ aviso });
  assert.equal(status, `Dashboard importado: Dashboard.xlsx (3 chamados já lançados). ${aviso}`);
  assert.deepEqual(toasts, [[`Dashboard importado. ${aviso}`, "warning"]]);
});

test("importar o Dashboard sem `aviso` não acrescenta nada: toast success e status intactos", async () => {
  const { toasts, status } = await importarComResposta({});
  assert.equal(status, "Dashboard importado: Dashboard.xlsx (3 chamados já lançados).");
  assert.deepEqual(toasts, [["Dashboard importado.", "success"]]);
});
