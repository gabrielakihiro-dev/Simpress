import { lazy, Suspense, useEffect, useState } from "react";
import { PilulaSubaba } from "../../componentes/pilula-subaba";

// O formulário vem sob demanda (tela.tsx vira arquivo próprio): a partida do bundle só leva o seletor.
const TelaColeta = lazy(() => import("./tela"));

type Modo = "transferencia" | "coleta";
const OPCOES = [
  { valor: "transferencia", rotulo: "Transferência de equipamento" },
  { valor: "coleta", rotulo: "Coleta de peças" },
] as const;

export function ColetaPecas() {
  const [modo, setModo] = useState<Modo>("transferencia");
  const [visitada, setVisitada] = useState(false); // depois da primeira visita a tela fica montada: os valores digitados não se perdem
  // Transferência e coleta dividem a tela: o CSS esconde o painel de transferência quando data-modo="coleta".
  useEffect(() => {
    document.getElementById("ck-transp")?.setAttribute("data-modo", modo);
    if (modo === "coleta") setVisitada(true);
  }, [modo]);
  useEffect(() => {
    const abrir = () => setModo("coleta");
    const voltar = () => setModo("transferencia");
    window.addEventListener("simpress:abrir-coleta-pecas", abrir);
    document.addEventListener("simpress:abrir-transferencia", voltar);
    return () => {
      window.removeEventListener("simpress:abrir-coleta-pecas", abrir);
      document.removeEventListener("simpress:abrir-transferencia", voltar);
    };
  }, []);
  return (
    <div className="coleta">
      <div className="coleta__modo">
        <PilulaSubaba rotulo="Processo de transporte" opcoes={OPCOES} valor={modo} aoMudar={setModo} />
      </div>
      {visitada && (
        <div hidden={modo !== "coleta"}>
          <Suspense fallback={null}><TelaColeta ativo={modo === "coleta"} /></Suspense>
        </div>
      )}
    </div>
  );
}
