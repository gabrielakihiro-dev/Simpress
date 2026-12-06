// Nome do técnico em fonte cursiva, apoiado numa linha (prévia da Configuração local e folha do termo).
// O pai é position:relative e container-type:inline-size; o .assin-fonte (static/styles/ck-termos.css) sobe até a linha,
// reduz o tamanho para caber na largura do pai e o marcador [data-baseline] (altura 0) fica na base das letras.
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { fonteDaAssinatura, medirAssinatura } from "./assinatura-tecnico";

export function AssinaturaTexto({ nome, fonte, tamanho }: { nome: string; fonte: string; tamanho?: number }) {
  const { familia, previa } = fonteDaAssinatura(fonte);
  const [fontes, setFontes] = useState(0);
  // A fonte pode chegar depois do primeiro desenho: mede de novo quando ela carregar.
  // Se ela já carregou antes deste efeito (o loadingdone passou), remede logo.
  useEffect(() => {
    const aoCarregar = () => setFontes(n => n + 1);
    document.fonts.addEventListener("loadingdone", aoCarregar);
    if (document.fonts.status === "loaded" || document.fonts.check(`${previa}px "${familia}"`)) aoCarregar();
    return () => document.fonts.removeEventListener("loadingdone", aoCarregar);
  }, [familia, previa]);
  const medida = useMemo(() => medirAssinatura(nome, familia), [nome, familia, fontes]);
  const estilo = {
    fontFamily: `"${familia}", cursive`,
    "--assin-base": `${tamanho ?? previa}px`,
    "--assin-razao": medida.razao,
    "--assin-desvio": medida.desvio,
  } as CSSProperties;
  return (
    <span className="assin-fonte" data-assinatura-fonte={fonte} style={estilo}>
      <span className="assin-fonte__texto">{nome}</span>
      <i className="assin-fonte__base" data-baseline="" aria-hidden="true" />
    </span>
  );
}
