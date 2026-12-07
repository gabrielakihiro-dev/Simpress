import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { abrirEmailComPlanilha, baixar, CONTA_COLETA, gerarPlanilha, acharModelo, lerConfigEmail, lerPadroes, salvarModeloEmail, salvarPadroes, type Conta, type EstadoPecas, type Planilha } from "./acoes";
import type { ApiFetchError } from "../../api";
import {
  CAMPOS_FIXOS, CORPO_PADRAO, LOCAL, MAX_OBS, ROTULOS, SOLICITANTE, TEXTO, baixada, camposFaltando, completar, contatos, dataLocal, falta, faltam, vazios,
  type CampoFixo, type Valores,
} from "./regras-puro";

type Vista = "coleta" | "padroes";
type Tipo = "ok" | "aviso" | "erro";
interface Aviso { texto: string; tipo: Tipo }

// Largura de cada campo na grade de 6 colunas do desenho (no celular vira coluna única).
const COLUNAS: Record<CampoFixo, number> = {
  nome: 4, matricula: 2, depto: 4, centro_custo: 2, telefone: 3, cliente: 2, cnpj: 2, horario: 2, endereco: 3, numero: 1, uf: 1, cep: 1,
  bairro: 2, complemento: 2, cidade: 2, contato1: 2, contato1_depto: 2, contato1_tel: 2, contato2: 2, contato2_depto: 2, contato2_tel: 2,
};
// `telefone` vira `fone` no id: a máscara global de `-telefone` (ux-enhancements) reescreveria o valor e dessincronizaria o input controlado.
const idCampo = (prefixo: string, c: CampoFixo) => `${prefixo}-${c === "telefone" ? "fone" : c}`;
const colunas = (n: number) => ({ "--col": n }) as CSSProperties;

const ehCelular = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse) and (hover: none)").matches;
const mensagem = (erro: unknown, reserva: string) => (erro as Error | null)?.message || reserva;
const textoFalhaEmail = (motivo: string) => `E-mail não aberto no Outlook: ${motivo} A planilha continua baixada.`;

function Entrada({ id, rotulo, valor, aoMudar, etiqueta, col, ...resto }: {
  id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; etiqueta?: ReactNode; col?: number;
  inputMode?: "numeric" | "decimal"; placeholder?: string; maxLength?: number; extra?: ReactNode;
}) {
  const { extra, ...entrada } = resto;
  return (
    <div className="ck-campo coleta__campo" style={col ? colunas(col) : undefined}>
      <label className="ck-campo__rotulo coleta__rotulo" htmlFor={id}>{rotulo}{etiqueta}</label>
      <div className="ck-campo__linha">
        <input id={id} type="text" className="ck-entrada" autoComplete="off" value={valor} onChange={e => aoMudar(e.target.value)} {...entrada} />
        {extra}
      </div>
    </div>
  );
}

const Etiqueta = ({ tipo, children }: { tipo: "padrao" | "editado" | "nao-salvo"; children: ReactNode }) => (
  <span className="coleta__etiqueta" data-tipo={tipo}>{children}</span>
);

// Campos fixos de um grupo; `base` é o que a etiqueta compara ("padrão" ou "editado"; no editor, "não salvo").
function GrupoCampos({ campos, prefixo, valores, base, aoMudar, rotuloDiferente }: {
  campos: readonly CampoFixo[]; prefixo: string; valores: Valores; base: Valores; aoMudar: (c: CampoFixo, v: string) => void;
  rotuloDiferente: "editado" | "nao-salvo";
}) {
  return (
    <div className="coleta__grade">
      {campos.map(c => {
        const igual = valores[c] === base[c];
        return (
          <Entrada key={c} col={COLUNAS[c]} id={idCampo(prefixo, c)} maxLength={200} rotulo={ROTULOS[c]} valor={valores[c]} aoMudar={v => aoMudar(c, v)}
            etiqueta={igual && rotuloDiferente === "nao-salvo" ? null
              : <Etiqueta tipo={igual ? "padrao" : rotuloDiferente}>{igual ? "padrão" : rotuloDiferente === "editado" ? "editado" : TEXTO.naoSalvo}</Etiqueta>} />
        );
      })}
    </div>
  );
}

export default function TelaColeta({ ativo }: { ativo: boolean }) {
  const [vista, setVista] = useState<Vista>("coleta");
  const [editando, setEditando] = useState(false); // expande, no cartão Dados padrão, os campos de Solicitante e Local desta coleta
  const [celular] = useState(ehCelular);
  const [carregado, setCarregado] = useState(false);
  const [erroLeitura, setErroLeitura] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [contas, setContas] = useState<Conta[]>([]);
  const [contaServidor, setContaServidor] = useState<string | null>(null);
  const [padroes, setPadroes] = useState<Valores>(vazios);
  const [modelo, setModelo] = useState<Valores>(vazios);
  const [situacaoModelo, setSituacaoModelo] = useState<"ok" | "ausente" | "invalido" | "ilegivel">("ok");
  const [arquivoInvalido, setArquivoInvalido] = useState(false);
  const [valores, setValores] = useState<Valores>(vazios);
  const [rascunho, setRascunho] = useState<Valores>(vazios);
  const [data, setData] = useState("");
  const [estado, setEstado] = useState<EstadoPecas>("NOVAS");
  const [estadoPadrao, setEstadoPadrao] = useState<EstadoPecas>("NOVAS"); // o salvo em "Salvar como padrão"
  const [nf, setNf] = useState("");
  const [quantidade, setQuantidade] = useState("");
  const [peso, setPeso] = useState("");
  const [observacao, setObservacao] = useState("");
  const [abrirEmail, setAbrirEmail] = useState(!celular);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [baixadas, setBaixadas] = useState<string[]>([]);
  const [falhaEmail, setFalhaEmail] = useState("");
  const [para, setPara] = useState("");
  const [cc, setCc] = useState("");
  const [corpo, setCorpo] = useState(CORPO_PADRAO);
  const enderecosMexidos = useRef({ para: false, cc: false, corpo: false }); // o usuário digitou neste campo: a leitura do modelo não sobrescreve
  const [erroConfig, setErroConfig] = useState(false);
  const [configCarregada, setConfigCarregada] = useState(false); // Salvar modelo só liga depois da leitura: antes, gravaria vazio por cima
  const [enderecoInvalido, setEnderecoInvalido] = useState<"para" | "cc" | "corpo" | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const primeiraVista = useRef(true);
  const barra = useRef<HTMLDivElement>(null);
  const planilha = useRef<{ arquivo: Planilha; nf: string } | null>(null); // só na memória da tela; o servidor não guarda a planilha

  const aplicar = (resposta: Awaited<ReturnType<typeof lerPadroes>>, primeira: boolean) => {
    const p = completar(resposta.padroes);
    setPadroes(p);
    setModelo(completar(resposta.padroes_modelo));
    setSituacaoModelo(resposta.modelo);
    setArquivoInvalido(resposta.arquivo_invalido);
    setRascunho(p);
    const e: EstadoPecas = resposta.padroes.estado === "USADAS" ? "USADAS" : "NOVAS";
    setEstadoPadrao(e);
    if (primeira) { setValores(p); setEstado(e); }
    setAviso(null); // releitura bem-sucedida apaga o erro anterior; salvar põe o aviso de sucesso logo depois
  };

  useEffect(() => {
    if (!ativo || carregado) return;
    let vivo = true;
    setErroLeitura(false);
    lerPadroes().then(r => { if (vivo) { aplicar(r, true); setCarregado(true); } })
      .catch(e => { if (vivo) { setErroLeitura(true); setAviso({ texto: mensagem(e, "Não foi possível ler os dados padrão."), tipo: "erro" }); } });
    return () => { vivo = false; };
  }, [ativo, carregado, tentativa]);
  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    lerConfigEmail().then(c => {
      if (!vivo) return;
      setContas(c.contas);
      setContaServidor(c.conta_coleta ?? null);
      setErroConfig(false);
      setConfigCarregada(true);
      const m = acharModelo(c.modelos);
      if (!enderecosMexidos.current.para) setPara(m?.para ?? "");
      if (!enderecosMexidos.current.cc) setCc(m?.cc ?? "");
      if (!enderecosMexidos.current.corpo) setCorpo(m?.corpo?.trim() ? m.corpo : CORPO_PADRAO);
    }).catch(() => { if (vivo) { setErroConfig(true); setConfigCarregada(false); } }); // sem a leitura, Salvar modelo fica desligado: não grava vazio por cima
    return () => { vivo = false; };
  }, [ativo]);
  // Ao trocar de vista o botão clicado some: o foco vai para o título da nova vista.
  useEffect(() => {
    if (primeiraVista.current) { primeiraVista.current = false; return; }
    titulo.current?.focus();
  }, [vista]);
  // A barra fixa quebra em linhas: o espaço reservado embaixo (rolagem e prévia) desconta a altura real dela, como --ck-topbar-h.
  useEffect(() => {
    const el = barra.current;
    const raiz = document.documentElement;
    if (!el || !ativo || vista !== "coleta" || typeof ResizeObserver === "undefined") return;
    const gravar = () => { if (!el.offsetHeight) return; raiz.style.setProperty("--coleta-barra-h", `${el.offsetHeight}px`); }; // painel oculto (display:none) mede 0: mantém o último valor
    gravar();
    const obs = new ResizeObserver(gravar);
    obs.observe(el);
    return () => { obs.disconnect(); raiz.style.removeProperty("--coleta-barra-h"); };
  }, [ativo, vista]);
  const contaId = contaServidor || CONTA_COLETA;

  const dados = { data, nf, quantidade, peso };
  const faltando = camposFaltando(dados);
  const rascunhoSujo = useMemo(() => CAMPOS_FIXOS.some(c => rascunho[c] !== padroes[c]), [rascunho, padroes]);

  async function salvar(origem: Valores, estadoSalvo: EstadoPecas, depois: (r: Awaited<ReturnType<typeof lerPadroes>>) => void) {
    setOcupado(true);
    setAviso(null);
    try {
      const r = await salvarPadroes(origem, estadoSalvo);
      aplicar(r, false);
      depois(r);
      setAviso({ texto: TEXTO.padroesSalvos, tipo: "ok" });
    } catch (e) {
      setAviso({ texto: mensagem(e, "Não foi possível salvar os dados padrão."), tipo: "erro" });
    } finally {
      setOcupado(false);
    }
  }

  async function salvarEmail() {
    if (ocupado || !configCarregada) return;
    setOcupado(true);
    setAviso(null);
    setEnderecoInvalido(null);
    try {
      const m = await salvarModeloEmail(para, cc, enderecosMexidos.current.corpo ? corpo : undefined);
      enderecosMexidos.current = { ...enderecosMexidos.current, para: true, cc: true }; // uma leitura tardia não repõe os valores antigos
      setPara(m.para ?? "");
      setCc(m.cc ?? "");
      setCorpo(m.corpo?.trim() ? m.corpo : CORPO_PADRAO);
      setAviso({ texto: TEXTO.modeloSalvo, tipo: "ok" });
    } catch (e) {
      setAviso({ texto: mensagem(e, "Não foi possível salvar o modelo do e-mail."), tipo: "erro" });
      const erro = e as ApiFetchError;
      if (erro.status === 422 && (erro.data as { codigo?: string } | undefined)?.codigo === "campo_invalido") {
        const campo = /campo Cc\b/.test(erro.message) ? "cc" : /campo Mensagem\b/.test(erro.message) ? "corpo" : "para"; // o servidor cita o rótulo; sem ele, o Para
        setEnderecoInvalido(campo);
        document.getElementById(`coleta-${campo}`)?.focus();
      }
    } finally {
      setOcupado(false);
    }
  }

  // Sem digitação, null: o e-mail usa o Para/Cc do modelo lido no clique (a tela pode não tê-lo lido ainda).
  const enderecosDigitados = () => ({ para: enderecosMexidos.current.para ? para : null, cc: enderecosMexidos.current.cc ? cc : null, corpo: enderecosMexidos.current.corpo ? corpo : null });

  async function gerar() {
    if (ocupado || !carregado) return;
    if (faltando.length) { setFalhaEmail(""); setAviso({ texto: falta(faltando), tipo: "erro" }); return; }
    setOcupado(true);
    setAviso(null);
    let gerada: Planilha;
    try {
      gerada = await gerarPlanilha(valores, dados, estado, observacao);
    } catch (e) {
      // Uma geração que falha invalida a planilha anterior: "Abrir o e-mail de novo" não pode reabrir a antiga.
      planilha.current = null;
      setBaixadas([]);
      setFalhaEmail("");
      setAviso({ texto: mensagem(e, "Não foi possível gerar a planilha."), tipo: "erro" });
      setOcupado(false);
      return;
    }
    planilha.current = { arquivo: gerada, nf: nf.trim() };
    baixar(gerada);
    let aberto = false;
    let motivo = "";
    if (abrirEmail) {
      try { await abrirEmailComPlanilha(gerada, nf.trim(), contaId, enderecosDigitados()); aberto = true; } catch (e) { motivo = mensagem(e, "O Outlook não abriu o e-mail."); }
    }
    // A planilha continua baixada mesmo se o Outlook falhar; a tela diz o motivo.
    setAviso({ texto: TEXTO.sucesso, tipo: "ok" });
    setFalhaEmail(motivo ? textoFalhaEmail(motivo) : "");
    setBaixadas(celular ? [aberto ? TEXTO.celularEmail : TEXTO.celular] : [baixada(gerada.nome), ...(aberto ? [TEXTO.emailAberto] : [])]);
    setOcupado(false);
  }

  // Reabre o e-mail com a planilha já gerada (em memória), sem gerar de novo nem registrar outra entrada no histórico.
  async function reabrirEmail() {
    const g = planilha.current;
    if (!g || ocupado) return;
    setOcupado(true);
    try { await abrirEmailComPlanilha(g.arquivo, g.nf, contaId, enderecosDigitados()); setFalhaEmail(""); } catch (e) { setFalhaEmail(textoFalhaEmail(mensagem(e, "O Outlook não abriu o e-mail."))); }
    setOcupado(false);
  }

  const semEmailSimpress = configCarregada && !contas.find(c => c.id === contaId)?.email;
  const avisoModelo = situacaoModelo === "ausente"
    ? "O modelo da planilha não foi encontrado. Copie o arquivo para data/planilhas_entrada/_modelos/coleta_pecas.xlsx."
    : situacaoModelo === "ilegivel" ? "O modelo da coleta de peças (data/planilhas_entrada/_modelos/coleta_pecas.xlsx) não pôde ser lido. Feche-o se estiver aberto em outro programa e tente de novo."
    : situacaoModelo === "invalido" ? "O modelo da planilha não é o esperado. Confira o arquivo em data/planilhas_entrada/_modelos/coleta_pecas.xlsx." : "";
  const editarPadroes = (c: CampoFixo, v: string) => setRascunho(r => ({ ...r, [c]: v }));
  const editarValores = (c: CampoFixo, v: string) => setValores(r => ({ ...r, [c]: v }));
  const papel = (
    <div className="coleta__papel" data-testid="coleta-papel">
      <div className="coleta__papel-cab">
        <strong>Simpress</strong>
        <div><b>Título:</b><span>Solicitação de Coleta</span><b>Tipo de Documento:</b><span>Formulário</span></div>
        <div><span>Nº APOIO_013</span><span>Revisão: 01</span></div>
      </div>
      <p className="coleta__papel-barra">INFORMAÇÕES SOLICITANTE</p>
      <div className="coleta__papel-grade" data-colunas="2">
        {SOLICITANTE.map(c => <span key={c}>{ROTULOS[c]}: {valores[c]}</span>)}
        <span>Data: {data}</span>
      </div>
      <p className="coleta__papel-barra">INFORMAÇÕES LOCAL DA COLETA</p>
      <div className="coleta__papel-grade" data-colunas="3">
        {LOCAL.map(c => <span key={c}>{ROTULOS[c]}: {valores[c]}</span>)}
      </div>
      <p className="coleta__papel-barra">DADOS DA COLETA</p>
      <div className="coleta__papel-grade" data-colunas="2">
        <span>Estado das peças: {estado === "NOVAS" ? "◉" : "○"} NOVAS {estado === "USADAS" ? "◉" : "○"} USADAS</span>
        <span>Notas Fiscais: {nf}</span>
        <span>Quantidade: {quantidade}</span>
        <span>Peso: {peso}</span>
        <span className="coleta__papel-larga">Observação: {observacao}</span>
      </div>
    </div>
  );

  const norm = (t: string) => t.split(/\s+/).filter(Boolean).join(" "); // o servidor salva assim (limpar)
  const sujo = estado !== estadoPadrao || CAMPOS_FIXOS.some(c => norm(valores[c]) !== norm(padroes[c])); // o que "Salvar como padrão" gravaria
  const seloSujo = vista === "coleta" ? sujo : rascunhoSujo;
  const contagem = faltando.length ? faltam(faltando.length) : TEXTO.pronto;
  const resumoSolicitante = [valores.nome, valores.depto].map(v => v.trim()).filter(Boolean).join(" · ") || "—";
  const cidadeUf = [valores.cidade.trim(), valores.uf.trim()].filter(Boolean).join("/");
  const resumoLocal = [cidadeUf, valores.horario.trim()].filter(Boolean).join(" · ") || "—";
  const nContatos = [valores.contato1, valores.contato2].filter(v => v.trim()).length;
  const lapis = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>;
  const envelope = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>;

  const cartaoPadrao = (
    <section className="coleta__cartao" aria-labelledby="coleta-h-padrao">
      <div className="coleta__cartao-cab">
        <h3 id="coleta-h-padrao" className="coleta__cartao-titulo">{TEXTO.dadosPadrao}</h3>
        <button type="button" className="ck-btn ck-btn--secundario coleta__editar" id="coleta-editar" aria-expanded={editando} aria-controls="coleta-editor" onClick={() => setEditando(e => !e)}>{lapis}{TEXTO.editar}</button>
      </div>
      <p className="coleta__sub">{TEXTO.dicaPadrao}</p>
      <dl className="coleta__resumo">
        <div><dt>{TEXTO.solicitante}</dt><dd>{resumoSolicitante}</dd></div>
        <div><dt>{TEXTO.localColeta}</dt><dd>{resumoLocal}</dd></div>
        <div><dt>{TEXTO.contatos}</dt><dd>{contatos(nContatos)}</dd></div>
      </dl>
      <div className="coleta__editor" id="coleta-editor" hidden={!editando}>
        <p className="coleta__grupo">{TEXTO.solicitante}</p>
        <GrupoCampos campos={SOLICITANTE} prefixo="coleta" valores={valores} base={padroes} rotuloDiferente="editado" aoMudar={editarValores} />
        <p className="coleta__grupo">{TEXTO.localColeta}</p>
        <GrupoCampos campos={LOCAL} prefixo="coleta" valores={valores} base={padroes} rotuloDiferente="editado" aoMudar={editarValores} />
      </div>
      <div className="coleta__links">
        <button type="button" className="coleta__link" id="coleta-alternar" onClick={() => { setVista("padroes"); setAviso(null); }}>Dados padrão da coleta</button>
        <button type="button" className="coleta__link" id="coleta-voltar-padrao" disabled={ocupado} onClick={() => { setValores(padroes); setEstado(estadoPadrao); }}>Voltar aos dados padrão</button>
      </div>
    </section>
  );

  const cartaoColeta = (
    <section className="coleta__cartao coleta__cartao--destaque" aria-labelledby="coleta-h-coleta">
      <div className="coleta__cartao-cab">
        <div>
          <h3 id="coleta-h-coleta" className="coleta__cartao-titulo">{TEXTO.dadosColeta}</h3>
          <p className="coleta__sub">{TEXTO.voceDia}</p>
        </div>
        <p className="coleta__contagem" data-pronto={faltando.length ? undefined : "true"}>{contagem}</p>
      </div>
      <div className="coleta__estado-linha">
        <span className="ck-campo__rotulo coleta__rotulo" id="coleta-estado-rotulo">Estado das peças</span>
        <div className="coleta__estados" role="group" aria-labelledby="coleta-estado-rotulo">
          {(["NOVAS", "USADAS"] as const).map(o => (
            <button key={o} type="button" className="coleta__estado-op" aria-pressed={estado === o} onClick={() => setEstado(o)}>{o}</button>
          ))}
        </div>
      </div>
      <div className="coleta__grade coleta__grade--unica">
        <Entrada id="coleta-nf" rotulo="Nota fiscal" valor={nf} aoMudar={setNf} inputMode="numeric" maxLength={40} placeholder="Nº da NF" />
      </div>
      <div className="coleta__grade coleta__grade--dupla">
        <Entrada id="coleta-quantidade" rotulo="Quantidade" valor={quantidade} aoMudar={setQuantidade} maxLength={60} placeholder="Ex.: 6 caixas" />
        <Entrada id="coleta-peso" rotulo="Peso" valor={peso} aoMudar={setPeso} maxLength={60} placeholder="Ex.: 8 kg" />
      </div>
      <div className="ck-campo coleta__campo">
        <div className="ck-campo__rotulo coleta__rotulo"><label htmlFor="coleta-observacao">Observação</label><span className="coleta__contador">{observacao.length}/{MAX_OBS}</span></div>
        <textarea id="coleta-observacao" className="ck-entrada" rows={3} maxLength={MAX_OBS} value={observacao} onChange={e => setObservacao(e.target.value)} />
      </div>
      <div className="coleta__grade coleta__grade--unica">
        <Entrada id="coleta-data" rotulo="Data" valor={data} aoMudar={setData} placeholder="dd/mm/aaaa" maxLength={10}
          extra={<button type="button" className="ck-btn ck-btn--secundario" id="coleta-agora" onClick={() => setData(dataLocal())}>Agora</button>} />
      </div>
    </section>
  );

  const cartaoEmail = abrirEmail && (
    <section className="coleta__cartao coleta__cartao--email" aria-labelledby="coleta-h-email">
      <div className="coleta__cartao-cab">
        <h3 id="coleta-h-email" className="coleta__cartao-titulo coleta__cartao-titulo--icone">{envelope}{TEXTO.emailOutlook}</h3>
      </div>
      <div className="coleta__email-campos">
        {semEmailSimpress && <p className="coleta__nota" id="coleta-sem-email-conta" role="status">{TEXTO.contaSimpressSemEmail}</p>}
        {([["para", "Para", para, setPara], ["cc", "Cc", cc, setCc]] as const).map(([id, rotulo, valor, mudar]) => (
          <div className="ck-campo coleta__campo" key={id}>
            <label className="ck-campo__rotulo coleta__rotulo" htmlFor={`coleta-${id}`}>{rotulo}</label>
            <input id={`coleta-${id}`} type="text" className="ck-entrada" inputMode="email" autoComplete="off" maxLength={1000} aria-describedby="coleta-dica-enderecos" aria-invalid={enderecoInvalido === id || undefined} value={valor} onChange={e => { enderecosMexidos.current[id] = true; setEnderecoInvalido(null); mudar(e.target.value); }} />
          </div>
        ))}
        <p className="coleta__nota" id="coleta-dica-enderecos">{TEXTO.dicaEnderecos}</p>
        <div className="ck-campo coleta__campo">
          <label className="ck-campo__rotulo coleta__rotulo" htmlFor="coleta-corpo">{TEXTO.rotuloCorpo}</label>
          <textarea id="coleta-corpo" className="ck-entrada" rows={5} maxLength={4000} aria-invalid={enderecoInvalido === "corpo" || undefined} value={corpo} onChange={e => { enderecosMexidos.current.corpo = true; setEnderecoInvalido(null); setCorpo(e.target.value); }} />
        </div>
        {erroConfig && <p className="coleta__nota" id="coleta-sem-modelo" role="status">{TEXTO.semModelo}</p>}
      </div>
      {/* Último no DOM (a ordem do Tab segue Para, Cc, Mensagem, Salvar modelo); o CSS o põe no canto do cartão. */}
      <button type="button" className="coleta__link coleta__salvar-modelo" id="coleta-salvar-email" disabled={ocupado || !configCarregada} onClick={() => void salvarEmail()}>{TEXTO.salvarModelo}</button>
    </section>
  );

  const previa = celular ? (
    <details className="coleta__cartao coleta__previa-det">
      <summary className="coleta__sumario">{TEXTO.verPrevia}</summary>
      <div className="coleta__cartao-corpo">{papel}<p className="coleta__nota">{TEXTO.avisoPrevia}</p></div>
    </details>
  ) : (
    <aside className="coleta__previa" aria-label="Prévia da planilha">
      <div className="coleta__cartao-cab">
        <h3 className="coleta__cartao-titulo coleta__cartao-titulo--grande">{TEXTO.previa}</h3>
        <p className="coleta__contagem-previa" aria-hidden="true" data-pronto={faltando.length ? undefined : "true"}>{contagem}</p>
      </div>
      <p className="coleta__nota">{TEXTO.avisoPrevia}</p>
      {papel}
    </aside>
  );

  return (
    <section className="coleta__tela" aria-labelledby="coleta-titulo" data-celular={celular || undefined}>
      <header className="coleta__cab" data-vista={vista}>
        <div className="coleta__cab-texto">
          {vista === "padroes" && <button type="button" className="coleta__voltar" id="coleta-alternar" onClick={() => { setVista("coleta"); setAviso(null); }}>← Voltar para Coleta de peças</button>}
          <h2 id="coleta-titulo" ref={titulo} tabIndex={-1} className="coleta__titulo" data-vista={vista}>{vista === "coleta" ? "Coleta de peças" : "Dados padrão da coleta"}</h2>
        </div>
        {vista === "padroes"
          ? <p className="coleta__estado" role="status" data-sujo={seloSujo || undefined}>{seloSujo ? TEXTO.naoSalvas : TEXTO.tudoSalvo}</p>
          : carregado && !erroLeitura && <p className="coleta__estado" data-sujo={seloSujo || undefined}>{seloSujo ? TEXTO.naoSalvas : TEXTO.tudoSalvo}</p>}
      </header>
      {avisoModelo && <p className="coleta__aviso" role="alert" data-tipo="aviso">{avisoModelo}</p>}
      {arquivoInvalido && <p className="coleta__aviso" role="alert" data-tipo="aviso">O arquivo de dados padrão está inválido; valem os valores do modelo.</p>}
      {erroLeitura && <button type="button" className="ck-btn ck-btn--secundario coleta__reler" id="coleta-reler" onClick={() => setTentativa(n => n + 1)}>Tentar ler os dados padrão de novo</button>}
      {vista === "padroes" ? (
        <div className="coleta__form coleta__form--padroes">
          <p className="coleta__intro">Estes valores entram sozinhos no formulário a cada coleta. Você ainda pode mudar qualquer um na hora, sem alterar o padrão.</p>
          <section className="coleta__secao coleta__secao--fixa"><h3 className="coleta__secao-titulo">Solicitante</h3>
            <div className="coleta__secao-corpo"><GrupoCampos campos={SOLICITANTE} prefixo="padrao" valores={rascunho} base={padroes} rotuloDiferente="nao-salvo" aoMudar={editarPadroes} /></div></section>
          <section className="coleta__secao coleta__secao--fixa"><h3 className="coleta__secao-titulo">Local da coleta</h3>
            <div className="coleta__secao-corpo"><GrupoCampos campos={LOCAL} prefixo="padrao" valores={rascunho} base={padroes} rotuloDiferente="nao-salvo" aoMudar={editarPadroes} /></div></section>
          <p className="coleta__destaque"><strong>Não têm padrão:</strong> Data, Nota fiscal, Quantidade, Peso e Observação. Você preenche a cada coleta.</p>
          <p className="coleta__aviso" role="status" id="coleta-status" data-tipo={aviso?.tipo}>{aviso?.texto}</p>
          <div className="coleta__acoes">
            <button type="button" className="ck-btn ck-btn--primario" id="coleta-salvar-padroes" disabled={ocupado || !carregado || !rascunhoSujo} onClick={() => void salvar(rascunho, estadoPadrao, () => undefined)}>Salvar padrões</button>
            <button type="button" className="ck-btn ck-btn--secundario" id="coleta-voltar-modelo" disabled={ocupado || !carregado || situacaoModelo !== "ok"} onClick={() => setRascunho(modelo)}>Voltar ao modelo da planilha</button>
            <span className="coleta__nota">Fica salvo só neste computador, em <code>data/state/coleta_pecas_padroes.json</code>.</span>
          </div>
        </div>
      ) : (
        <>
          <div className="coleta__layout">
            <div className="coleta__form">
              {cartaoPadrao}
              {cartaoColeta}
              {celular && previa}
              {cartaoEmail}
            </div>
            {!celular && previa}
          </div>
          <div className="coleta__barra" ref={barra}>
            <div className="coleta__msgs">
              <p className="coleta__aviso" role="status" id="coleta-status" data-tipo={aviso?.tipo}>{aviso?.texto}</p>
              {falhaEmail && <p className="coleta__aviso" role="alert" id="coleta-falha-email" data-tipo="aviso">{falhaEmail}</p>}
              <p className="coleta__baixada" role="status" id="coleta-baixada">{baixadas.map(l => <span key={l}>{l}<br /></span>)}</p>
              {baixadas.length > 0 && <button type="button" className="coleta__link" id="coleta-reabrir-email" disabled={ocupado} onClick={() => void reabrirEmail()}>{TEXTO.reabrir}</button>}
            </div>
            <div className="coleta__barra-linha">
              <label className="coleta__email">
                <input type="checkbox" id="coleta-abrir-email" checked={abrirEmail} onChange={e => setAbrirEmail(e.target.checked)} />
                <span>{celular ? TEXTO.abrirCelular : TEXTO.abrirPc}</span>
              </label>
              <span className="coleta__espaco" />
              <button type="button" className="ck-btn ck-btn--secundario coleta__salvar-padrao" id="coleta-salvar-como-padrao" disabled={ocupado || !carregado} onClick={() => void salvar(valores, estado, () => undefined)}>Salvar como padrão</button>
              <button type="button" className="ck-btn ck-btn--primario coleta__gerar" id="coleta-gerar" disabled={!carregado} aria-disabled={ocupado || undefined} aria-busy={ocupado} onClick={() => void gerar()}>Gerar planilha</button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
