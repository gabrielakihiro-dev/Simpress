import { Fragment, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { trechosDestaque, type EstadoAutocomplete, type LinhaAutocomplete, type LojaAutocomplete } from "./autocomplete-loja";

// Autocomplete da busca: o esqueleto de #autocomplete-box (cabeçalho, rodapé "Mostrar mais") fica no static/index.html
// e segue imperativo em estado.ts (hidden, aria-expanded, destaque por setas). O React só preenche por portal a contagem,
// as opções e o estado vazio, com o mesmo DOM que os templates de innerHTML criavam, inclusive os nós de espaço entre
// as tags (as strings "\n   …" abaixo), para o outerHTML não mudar.
export interface AlvosAutocomplete { lista: HTMLElement; vazio: HTMLElement; contagem: HTMLElement }

// Recuos dos templates antigos: linha (8 espaços entre spans, 6 no fim) e estado vazio (10, 12, 14 e 8 no fim).
const L = "\n        ";
const LF = "\n      ";
const V10 = "\n          ";
const V12 = "\n            ";
const V14 = "\n              ";
const VF = "\n        ";

function Destaque({ texto, consulta }: { texto: string; consulta: string }) {
  return trechosDestaque(texto, consulta).map(([parte, casou], i) => casou
    ? <span key={i} className="ck-ac__prefixo">{parte}</span>
    : <Fragment key={i}>{parte}</Fragment>);
}

function Linha({ linha, consulta, s }: { linha: LinhaAutocomplete; consulta: string; s: EstadoAutocomplete }) {
  return (
    <div
      id={`autocomplete-option-${linha.indice}`}
      role="option"
      aria-selected="false"
      className="ck-ac__item autocomplete-row"
      aria-label={linha.rotulo || undefined}
      onClick={() => s.aoSelecionar(linha.indice)}
      onMouseEnter={() => s.aoDestacar(linha.indice)}
    >
      {L}<span className="ck-ac__serie"><Destaque texto={linha.numero} consulta={consulta} /></span>
      {L}<span className="ck-ac__local">{linha.local}</span>
      {L}{linha.tituloModelo === null
        ? <span className="ck-ac__modelo">{linha.modelo}</span>
        : <span className="ck-ac__modelo" title={linha.tituloModelo}>{linha.modelo}</span>}
      {L}{linha.semUsuario
        ? <span className="ck-status" data-status="info"><svg className="ck-ico ck-ico--xs" aria-hidden="true" focusable="false"><use href="#i-user"></use></svg>Sem usuário</span>
        : linha.campo ? <span className="ck-ac__campo">{linha.campo}</span> : null}
      {LF}
    </div>
  );
}

function Lista({ s }: { s: EstadoAutocomplete }) {
  const { consulta, agrupar, grupos } = s.lista;
  // Sem chamados nem OS, as linhas ficam direto no listbox, sem cabeçalho (como sempre foi).
  return grupos.filter(grupo => grupo.linhas.length > 0).map(grupo => {
    const linhas = grupo.linhas.map(linha => <Linha key={linha.indice} linha={linha} consulta={consulta} s={s} />);
    if (!agrupar) return <Fragment key={grupo.id}>{linhas}</Fragment>;
    return (
      <div key={grupo.id} className="ck-ac__grupo" role="group" aria-labelledby={`autocomplete-grupo-${grupo.id}`}>
        <div className="ck-ac__grupo-cab"><span id={`autocomplete-grupo-${grupo.id}`}>{grupo.titulo}</span><span className="ck-ac__grupo-n">{String(grupo.linhas.length)}</span></div>
        {linhas}
      </div>
    );
  });
}

// Frases com a consulta num nó de texto só (template string): dividida em nós, o Chrome desenha o texto diferente.
// Os botões seguem com data-on-click: a delegação global (aplicarSugestaoBusca recebe o próprio botão) não muda.
function Vazio({ vazio }: { vazio: NonNullable<EstadoAutocomplete["vazio"]> }) {
  const { consulta, sugestao, comExtras } = vazio;
  return (
    <>
      {V10}<div className="ck-ac__vazio">
        {V12}<svg className="ck-ico ck-ico--lg" aria-hidden="true" focusable="false"><use href="#i-search"></use></svg>
        {V12}{comExtras ? null : <p className="ck-ac__vazio-titulo" role="status" aria-live="polite">Nenhum equipamento localizado</p>}
        {V12}{comExtras ? null : <p className="ck-ac__vazio-texto">Nenhum registro com o termo <strong className="ck-ac__vazio-termo">{`"${consulta}"`}</strong> foi encontrado no inventário do SEBRAE/PR.</p>}
        {V12}{sugestao ? <p className="ck-ac__vazio-sugestao">Você quis dizer <button type="button" className="ck-ac__vazio-sugestao-botao" data-on-click="aplicarSugestaoBusca" data-args='["$this"]' data-sugestao={sugestao}>{sugestao}</button>?</p> : null}
        {V12}<button type="button" data-on-click="cadastrarNovoSerialPesquisado" className="ck-btn ck-btn--primario ck-btn--sm">
          {V14}<svg className="ck-ico ck-ico--sm" aria-hidden="true" focusable="false"><use href="#i-plus"></use></svg>
          {V14}<span>{`Cadastrar "${consulta}" como Novo Equipamento`}</span>
          {V12}</button>
        {V10}</div>
      {VF}
    </>
  );
}

export function Autocomplete({ alvos, loja }: { alvos: AlvosAutocomplete; loja: LojaAutocomplete }) {
  const s = useSyncExternalStore(loja.assinar, loja.ler);
  // key com a versão: cada render recria os nós (o estado vazio, só quando é redesenhado), como o innerHTML (sem "active"/aria-selected velhos; role=status anuncia de novo).
  return (
    <>
      {createPortal(<Fragment key={s.versao}><strong>Equipamentos</strong>{` · ${s.contagem}`}</Fragment>, alvos.contagem)}
      {createPortal(<Fragment key={s.versao}><Lista s={s} /></Fragment>, alvos.lista)}
      {createPortal(s.vazio ? <Vazio key={s.vazio.versao} vazio={s.vazio} /> : null, alvos.vazio)}
    </>
  );
}
