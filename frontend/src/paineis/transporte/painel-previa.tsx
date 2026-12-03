import { Fragment, memo, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { CHAVES_LINHA, type ChaveLinha, type EstadoPrevia, type ValorLinha } from "./previa-exibicao.ts";

type Alvo = HTMLElement | null;

export interface NosPrevia {
  banner: Alvo;
  serie: Alvo;
  apelido: Alvo;
  descricao: Alvo;
  passoSerie: Alvo;
  localRetirada: Alvo;
  localEntrega: Alvo;
  linhas: Readonly<Record<ChaveLinha, Alvo>>;
  contagem: Alvo;
  contagemTexto: Alvo;
  situacao: Alvo;
  botaoAlterarEndereco: Alvo;
  botaoCopiarCnpjEntrega: Alvo;
}

export function lerNosPrevia(): NosPrevia {
  const no = (id: string): Alvo => document.getElementById(id);
  return {
    banner: no("transfer-equipment-banner"),
    serie: no("transfer-serial"),
    apelido: no("transfer-alias"),
    descricao: no("transfer-equipment-description"),
    passoSerie: no("ck-passo-retirada-serie"),
    localRetirada: no("retirada-local-nome"),
    localEntrega: no("entrega-local-nome"),
    linhas: Object.fromEntries(CHAVES_LINHA.map(chave => [chave, no(`cockpit-preview-${chave}`)])) as Record<ChaveLinha, Alvo>,
    // O alvo do texto é o `<span>` interno: o selo `#ck-previa-contagem` guarda um SVG e só recebe atributo.
    contagem: no("ck-previa-contagem"),
    contagemTexto: no("ck-previa-contagem-texto"),
    situacao: no("cockpit-transport-preview-state"),
    botaoAlterarEndereco: no("btn-alterar-endereco"),
    botaoCopiarCnpjEntrega: no("btn-copiar-cnpj-instalacao-entrega"),
  };
}

/** Nós cujo texto é do React: o montar os esvazia antes do primeiro render, senão o portal acrescenta ao texto do partial. */
export function nosDeTextoPrevia(nos: NosPrevia): Alvo[] {
  return [
    nos.serie, nos.apelido, nos.descricao, nos.passoSerie, nos.localRetirada, nos.localEntrega, nos.contagemTexto, nos.situacao,
    ...Object.values(nos.linhas),
  ];
}

// Uma linha é texto puro ou uma lista de pedaços; o campo obrigatório vazio vira o `[Rótulo]` destacado.
function Linha({ valor }: { valor: ValorLinha }) {
  if (typeof valor === "string") return valor;
  return (
    <>
      {valor.map((pedaco, indice) => (
        <Fragment key={indice}>{pedaco.falta ? <span className="ck-previa__falta">{pedaco.texto}</span> : pedaco.texto}</Fragment>
      ))}
    </>
  );
}

// O React não controla atributos do nó que recebe um portal, nem dos nós que só recebem atributos (banner, selo da contagem,
// botões). Cada efeito depende da identidade do seu grupo no estado: a loja troca o grupo a cada escrita, então toda escrita
// reafirma os atributos, como o código imperativo anterior fazia. Os nós são do partial, que não muda.
function AtributosPrevia({ nos, estado }: { nos: NosPrevia; estado: EstadoPrevia }) {
  const { resumo, contagem, situacao, alterarEndereco, copiarCnpjEntrega } = estado;
  useLayoutEffect(() => {
    const { banner, apelido } = nos;
    if (banner) {
      banner.dataset.state = resumo.selecionado ? "selected" : "empty";
      banner.dataset.estado = resumo.selecionado ? "pronto" : "vazio";
    }
    if (apelido) apelido.hidden = !resumo.apelido;
  }, [nos, resumo]);
  useLayoutEffect(() => {
    if (nos.contagem) nos.contagem.dataset.status = contagem.status;
  }, [nos, contagem]);
  useLayoutEffect(() => {
    const { situacao: alvo } = nos;
    if (!alvo) return;
    if (situacao.state) alvo.dataset.state = situacao.state;
    alvo.dataset.estado = situacao.estado;
    alvo.dataset.status = situacao.status;
  }, [nos, situacao]);
  useLayoutEffect(() => {
    nos.botaoAlterarEndereco?.toggleAttribute("disabled", alterarEndereco.desabilitado);
  }, [nos, alterarEndereco]);
  useLayoutEffect(() => {
    nos.botaoCopiarCnpjEntrega?.toggleAttribute("disabled", copiarCnpjEntrega.desabilitado);
  }, [nos, copiarCnpjEntrega]);
  return null;
}

// `memo`: a loja das etapas redesenha a mesma raiz; sem ele os efeitos daqui rodariam a cada escrita de lá (e o contrário).
export const PainelPrevia = memo(function PainelPrevia({ estado, nos }: { estado: EstadoPrevia; nos: NosPrevia }) {
  const { resumo, locais, linhas, contagem, situacao } = estado;
  // O texto vazio sai como `null`: `.ck-local__nome:empty::before` mostra o `data-vazio` só com o nó sem filhos.
  return (
    <>
      {nos.serie ? createPortal(resumo.serie || null, nos.serie) : null}
      {nos.apelido ? createPortal(resumo.apelido || null, nos.apelido) : null}
      {/* Região viva: a chave recria o nó de texto a cada escrita, como `textContent =`. */}
      {nos.descricao ? createPortal(<Fragment key={resumo.versao}>{resumo.descricao}</Fragment>, nos.descricao) : null}
      {nos.passoSerie ? createPortal(resumo.serie || null, nos.passoSerie) : null}
      {nos.localRetirada ? createPortal(locais.retirada || null, nos.localRetirada) : null}
      {nos.localEntrega ? createPortal(locais.entrega || null, nos.localEntrega) : null}
      {CHAVES_LINHA.map(chave => {
        const alvo = nos.linhas[chave];
        return alvo ? createPortal(<Linha valor={linhas[chave]} />, alvo, chave) : null;
      })}
      {nos.contagemTexto ? createPortal(contagem.texto, nos.contagemTexto) : null}
      {nos.situacao ? createPortal(<Fragment key={situacao.versao}>{situacao.texto}</Fragment>, nos.situacao) : null}
      <AtributosPrevia nos={nos} estado={estado} />
    </>
  );
});
