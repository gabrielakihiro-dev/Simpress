import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { abrirEmailComPlanilha, baixar, gerarPlanilha, lerPadroes, salvarPadroes, type Planilha } from "./acoes";
import {
  CAMPOS_FIXOS, LOCAL, MAX_OBS, ROTULOS, SOLICITANTE, TEXTO, baixada, camposFaltando, completar, dataLocal, falta, faltam, vazios,
  type CampoFixo, type Valores,
} from "./regras-puro";

type Vista = "coleta" | "padroes";
type Tipo = "ok" | "aviso" | "erro";
interface Aviso { texto: string; tipo: Tipo }

const ehCelular = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse) and (hover: none)").matches;
const mensagem = (erro: unknown, reserva: string) => (erro as Error | null)?.message || reserva;

function Entrada({ id, rotulo, valor, aoMudar, etiqueta, ...resto }: {
  id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; etiqueta?: ReactNode;
  inputMode?: "numeric" | "decimal"; placeholder?: string; maxLength?: number; extra?: ReactNode;
}) {
  const { extra, ...entrada } = resto;
  return (
    <div className="ck-campo coleta__campo">
      <label className="ck-campo__rotulo coleta__rotulo" htmlFor={id}>{rotulo}{etiqueta}</label>
      <div className="ck-campo__linha">
        <input id={id} type="text" className="ck-entrada" autoComplete="off" value={valor} onChange={e => aoMudar(e.target.value)} {...entrada} />
        {extra}
      </div>
    </div>
  );
}

const Etiqueta = ({ tipo, children }: { tipo: "padrao" | "editado" | "preencher" | "nao-salvo"; children: ReactNode }) => (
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
          <Entrada key={c} id={`${prefixo}-${c}`} rotulo={ROTULOS[c]} valor={valores[c]} aoMudar={v => aoMudar(c, v)}
            etiqueta={igual && rotuloDiferente === "nao-salvo" ? null
              : <Etiqueta tipo={igual ? "padrao" : rotuloDiferente}>{igual ? "padrão" : rotuloDiferente === "editado" ? "editado" : TEXTO.naoSalvo}</Etiqueta>} />
        );
      })}
    </div>
  );
}

function Secao({ titulo, aberta, children }: { titulo: string; aberta: boolean; children: ReactNode }) {
  return (
    <details className="coleta__secao" open={aberta || undefined}>
      <summary className="coleta__secao-titulo">{titulo}</summary>
      <div className="coleta__secao-corpo">{children}</div>
    </details>
  );
}

export default function TelaColeta({ ativo }: { ativo: boolean }) {
  const [vista, setVista] = useState<Vista>("coleta");
  const [celular] = useState(ehCelular);
  const [carregado, setCarregado] = useState(false);
  const [padroes, setPadroes] = useState<Valores>(vazios);
  const [modelo, setModelo] = useState<Valores>(vazios);
  const [situacaoModelo, setSituacaoModelo] = useState<"ok" | "ausente" | "invalido">("ok");
  const [arquivoInvalido, setArquivoInvalido] = useState(false);
  const [valores, setValores] = useState<Valores>(vazios);
  const [rascunho, setRascunho] = useState<Valores>(vazios);
  const [data, setData] = useState("");
  const [estado, setEstado] = useState<"NOVAS" | "USADAS">("NOVAS");
  const [nf, setNf] = useState("");
  const [quantidade, setQuantidade] = useState("");
  const [peso, setPeso] = useState("");
  const [observacao, setObservacao] = useState("");
  const [abrirEmail, setAbrirEmail] = useState(!celular);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [baixadas, setBaixadas] = useState<string[]>([]);
  const [falhaEmail, setFalhaEmail] = useState("");
  const planilha = useRef<Planilha | null>(null); // só na memória da tela; o servidor não guarda a planilha

  const aplicar = (resposta: Awaited<ReturnType<typeof lerPadroes>>, primeira: boolean) => {
    const p = completar(resposta.padroes);
    setPadroes(p);
    setModelo(completar(resposta.padroes_modelo));
    setSituacaoModelo(resposta.modelo);
    setArquivoInvalido(resposta.arquivo_invalido);
    setRascunho(p);
    if (primeira) setValores(p);
  };

  useEffect(() => {
    if (!ativo || carregado) return;
    let vivo = true;
    lerPadroes().then(r => { if (vivo) { aplicar(r, true); setCarregado(true); } })
      .catch(e => { if (vivo) setAviso({ texto: mensagem(e, "Não foi possível ler os dados padrão."), tipo: "erro" }); });
    return () => { vivo = false; };
  }, [ativo, carregado]);

  const dados = { data, nf, quantidade, peso };
  const faltando = camposFaltando(dados);
  const rascunhoSujo = useMemo(() => CAMPOS_FIXOS.some(c => rascunho[c] !== padroes[c]), [rascunho, padroes]);

  async function salvar(origem: Valores, depois: (r: Awaited<ReturnType<typeof lerPadroes>>) => void) {
    setOcupado(true);
    setAviso(null);
    try {
      const r = await salvarPadroes(origem);
      aplicar(r, false);
      depois(r);
      setAviso({ texto: TEXTO.padroesSalvos, tipo: "ok" });
    } catch (e) {
      setAviso({ texto: mensagem(e, "Não foi possível salvar os dados padrão."), tipo: "erro" });
    } finally {
      setOcupado(false);
    }
  }

  async function gerar() {
    if (faltando.length || ocupado) return;
    setOcupado(true);
    setAviso(null);
    let gerada: Planilha;
    try {
      gerada = await gerarPlanilha(valores, dados, estado, observacao);
    } catch (e) {
      setAviso({ texto: mensagem(e, "Não foi possível gerar a planilha."), tipo: "erro" });
      setOcupado(false);
      return;
    }
    planilha.current = gerada;
    baixar(gerada);
    let aberto = false;
    let motivo = "";
    if (abrirEmail) {
      try { await abrirEmailComPlanilha(gerada, nf.trim()); aberto = true; } catch (e) { motivo = mensagem(e, "O Outlook não abriu o e-mail."); }
    }
    // A planilha continua baixada mesmo se o Outlook falhar; a tela diz o motivo.
    setAviso({ texto: TEXTO.sucesso, tipo: "ok" });
    setFalhaEmail(motivo ? `E-mail não aberto no Outlook: ${motivo} A planilha continua baixada.` : "");
    setBaixadas(celular ? [aberto ? TEXTO.celularEmail : TEXTO.celular] : [baixada(gerada.nome), ...(aberto ? [TEXTO.emailAberto] : [])]);
    setOcupado(false);
  }

  const abertaMobile = !celular; // celular: Local recolhido; Solicitante (traz a Data) e Dados abertos
  const avisoModelo = situacaoModelo === "ausente"
    ? "O modelo da planilha não foi encontrado. Copie o arquivo para data/planilhas_entrada/_modelos/coleta_pecas.xlsx."
    : situacaoModelo === "invalido" ? "O modelo da planilha não é o esperado. Confira o arquivo em data/planilhas_entrada/_modelos/coleta_pecas.xlsx." : "";

  return (
    <>
        <section className="coleta__tela" aria-labelledby="coleta-titulo" data-celular={celular || undefined}>
          <header className="coleta__cab">
            <h2 id="coleta-titulo" className="coleta__titulo">{vista === "coleta" ? "Coleta de peças" : "Dados padrão"}</h2>
            <button type="button" className="ck-btn ck-btn--secundario" id="coleta-alternar" onClick={() => { setVista(vista === "coleta" ? "padroes" : "coleta"); setAviso(null); }}>
              {vista === "coleta" ? "Dados padrão" : "Voltar à coleta"}
            </button>
          </header>
          {avisoModelo && <p className="coleta__aviso" role="alert" data-tipo="aviso">{avisoModelo}</p>}
          {arquivoInvalido && <p className="coleta__aviso" role="alert" data-tipo="aviso">O arquivo de dados padrão está inválido; valem os valores do modelo.</p>}
          {vista === "padroes" ? (
            <div className="coleta__form">
              <p className="coleta__estado" role="status" data-sujo={rascunhoSujo || undefined}>{rascunhoSujo ? TEXTO.naoSalvas : TEXTO.tudoSalvo}</p>
              <Secao titulo="Solicitante" aberta><GrupoCampos campos={SOLICITANTE} prefixo="padrao" valores={rascunho} base={padroes} rotuloDiferente="nao-salvo" aoMudar={(c, v) => setRascunho(r => ({ ...r, [c]: v }))} /></Secao>
              <Secao titulo="Local" aberta><GrupoCampos campos={LOCAL} prefixo="padrao" valores={rascunho} base={padroes} rotuloDiferente="nao-salvo" aoMudar={(c, v) => setRascunho(r => ({ ...r, [c]: v }))} /></Secao>
              <div className="coleta__acoes">
                <button type="button" className="ck-btn ck-btn--primario" id="coleta-salvar-padroes" disabled={ocupado || !rascunhoSujo} onClick={() => void salvar(rascunho, () => undefined)}>Salvar padrões</button>
                <button type="button" className="ck-btn ck-btn--secundario" id="coleta-voltar-modelo" disabled={ocupado} onClick={() => setRascunho(modelo)}>Voltar ao modelo da planilha</button>
              </div>
            </div>
          ) : (
            <div className="coleta__layout">
              <div className="coleta__form">
                <Secao titulo="Solicitante" aberta>
                  <GrupoCampos campos={SOLICITANTE} prefixo="coleta" valores={valores} base={padroes} rotuloDiferente="editado" aoMudar={(c, v) => setValores(r => ({ ...r, [c]: v }))} />
                  <Entrada id="coleta-data" rotulo="Data" valor={data} aoMudar={setData} placeholder="dd/mm/aaaa" maxLength={10} inputMode="numeric"
                    etiqueta={<Etiqueta tipo="preencher">você preenche</Etiqueta>}
                    extra={<button type="button" className="ck-btn ck-btn--secundario" id="coleta-agora" onClick={() => setData(dataLocal())}>Agora</button>} />
                </Secao>
                <Secao titulo="Local" aberta={abertaMobile}>
                  <GrupoCampos campos={LOCAL} prefixo="coleta" valores={valores} base={padroes} rotuloDiferente="editado" aoMudar={(c, v) => setValores(r => ({ ...r, [c]: v }))} />
                </Secao>
                <Secao titulo="Dados" aberta>
                  <div className="coleta__campo">
                    <span className="ck-campo__rotulo coleta__rotulo" id="coleta-estado-rotulo">Estado das peças <Etiqueta tipo="preencher">você preenche</Etiqueta></span>
                    <div className="coleta__estados" role="group" aria-labelledby="coleta-estado-rotulo">
                      {(["NOVAS", "USADAS"] as const).map(o => (
                        <button key={o} type="button" className="coleta__estado-op" aria-pressed={estado === o} onClick={() => setEstado(o)}>{o}</button>
                      ))}
                    </div>
                  </div>
                  <div className="coleta__grade">
                    <Entrada id="coleta-nf" rotulo="Nota fiscal" valor={nf} aoMudar={setNf} inputMode="numeric" maxLength={40} etiqueta={<Etiqueta tipo="preencher">você preenche</Etiqueta>} />
                    <Entrada id="coleta-quantidade" rotulo="Quantidade" valor={quantidade} aoMudar={setQuantidade} inputMode="numeric" maxLength={10} etiqueta={<Etiqueta tipo="preencher">você preenche</Etiqueta>} />
                    <Entrada id="coleta-peso" rotulo="Peso" valor={peso} aoMudar={setPeso} inputMode="decimal" maxLength={20} etiqueta={<Etiqueta tipo="preencher">você preenche</Etiqueta>} />
                  </div>
                  <div className="ck-campo coleta__campo">
                    <label className="ck-campo__rotulo coleta__rotulo" htmlFor="coleta-observacao">Observação</label>
                    <textarea id="coleta-observacao" className="ck-entrada" rows={3} maxLength={MAX_OBS} value={observacao} onChange={e => setObservacao(e.target.value)} />
                    <span className="coleta__contador" aria-live="polite">{observacao.length}/{MAX_OBS}</span>
                  </div>
                </Secao>
                <div className="coleta__acoes">
                  <button type="button" className="ck-btn ck-btn--secundario" id="coleta-salvar-como-padrao" disabled={ocupado} onClick={() => void salvar(valores, () => undefined)}>Salvar como padrão</button>
                  <button type="button" className="ck-btn ck-btn--secundario" id="coleta-voltar-padrao" disabled={ocupado} onClick={() => setValores(padroes)}>Voltar aos dados padrão</button>
                </div>
              </div>
              <aside className="coleta__previa" aria-label="Prévia da planilha">
                <div className="coleta__papel" data-testid="coleta-papel">
                  <h3 className="coleta__papel-titulo">Solicitação de Coleta - APOIO_013</h3>
                  <dl className="coleta__papel-lista">
                    {[...SOLICITANTE, ...LOCAL].map(c => <div key={c}><dt>{ROTULOS[c]}</dt><dd>{valores[c] || "—"}</dd></div>)}
                    <div><dt>Data</dt><dd>{data || "—"}</dd></div>
                    <div><dt>Estado</dt><dd>{estado}</dd></div>
                    <div><dt>Nota fiscal</dt><dd>{nf || "—"}</dd></div>
                    <div><dt>Quantidade</dt><dd>{quantidade || "—"}</dd></div>
                    <div><dt>Peso</dt><dd>{peso || "—"}</dd></div>
                    <div><dt>Observação</dt><dd>{observacao || "—"}</dd></div>
                  </dl>
                </div>
                <p className="coleta__nota">{TEXTO.avisoPrevia}</p>
              </aside>
              <div className="coleta__rodape">
                <p className="coleta__contagem" role="status" data-pronto={faltando.length ? undefined : "true"}>
                  {faltando.length ? faltam(faltando.length) : TEXTO.pronto}
                </p>
                {faltando.length > 0 && <p className="coleta__falta">{falta(faltando)}</p>}
                <label className="coleta__email">
                  <input type="checkbox" id="coleta-abrir-email" checked={abrirEmail} onChange={e => setAbrirEmail(e.target.checked)} />
                  <span>{celular ? TEXTO.abrirCelular : TEXTO.abrirPc}</span>
                </label>
                <button type="button" className="ck-btn ck-btn--primario coleta__gerar" id="coleta-gerar" disabled={ocupado || faltando.length > 0} aria-busy={ocupado} onClick={() => void gerar()}>Gerar planilha</button>
              </div>
            </div>
          )}
          {aviso && <p className="coleta__aviso" role="status" aria-live="polite" id="coleta-status" data-tipo={aviso.tipo}>{aviso.texto}</p>}
          {vista === "coleta" && falhaEmail && <p className="coleta__aviso" role="alert" id="coleta-falha-email" data-tipo="aviso">{falhaEmail}</p>}
          {vista === "coleta" && baixadas.length > 0 && (
            <p className="coleta__baixada" role="status" id="coleta-baixada">{baixadas.map(l => <span key={l}>{l}<br /></span>)}</p>
          )}
        </section>
    </>
  );
}
