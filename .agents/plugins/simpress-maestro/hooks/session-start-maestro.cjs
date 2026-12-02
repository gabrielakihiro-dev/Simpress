#!/usr/bin/env node
// Hook SessionStart do Antigravity (plano AI Pro): injeta uma unica vez por sessao
// as regras de esforco/modelo (Hydrogen, Neon e Carbon; sem Flash nem 3.1 Pro),
// delegacao Maestro, /swarm, revisao pre-PR, abertura automatica de #PR e #CI.
"use strict";

function buildOutput() {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage:
            "Simpress Maestro (AI Pro — use exclusivamente Hydrogen, Neon e Carbon): " +
            "1) Na primeira resposta de uma sessao nova no chat principal (nunca em subagente, em tarefa direta/trivial de 1-3 passos, nem se o usuario ja especificou), " +
            "use ask_question apenas quando a tarefa for media, grande ou ambigua para escolher o par Esforco — Modelo: " +
            "Low — Hydrogen, Medium — Hydrogen, High — Hydrogen, High — Neon, xHigh — Carbon, " +
            "colocando a recomendada primeiro com '(Recommended)'. " +
            "2) Roteamento Hibrido (Opcao A) para os 10 agentes consolidados (batedor, executor, front-react, depurador, testador, testador-e2e, documentador, implementador, revisor, arquiteto): " +
            "resolva tarefas triviais (1-3 passos) direto na conversa principal sem cold-start; " +
            "no mesmo modelo/esforco do chat, use invoke_subagent(..., Model='inherit') e reutilize subagente ocioso via send_message; " +
            "em modelo/esforco diferente, dispare 1 worker pontual via /swarm (swarm(action='add', ...)) e encerre com swarm(action='kill', ...) apos integrar, " +
            "ou use /swarm completo (swarm-simpress) para 3+ frentes paralelas — escolhendo exclusivamente Hydrogen " +
            "(Low: batedor, documentador de leitura/glossario; Medium: executor, testador, testador-e2e, front-react, documentador; High: depurador, executor complexo), " +
            "Neon (Medium/High: revisor, implementador, 1a passagem do arquiteto) " +
            "e Carbon (High/xHigh: arquiteto/impasse somente quando o Neon nao resolver). " +
            "3) Ponytail /review obrigatorio antes de abrir #PR: passe o diff pela revisao (Neon Medium para mudanca enxuta ou Neon High para complexa/critica via revisor) e corrija 'Corrigir antes'. " +
            "4) Em entregas prontas e verificadas (npm run verify verde) em branch de worktree, " +
            "faca commit, push e abra #PR automaticamente (gh pr create) sem pedir, acompanhe a #CI da #PR ate ficar verde, " +
            "faca o merge (gh pr merge) respeitando a fila numerica (gh pr list --state open) e depois git pull na main do checkout principal.",
        },
      },
    ],
  };
}

function main() {
  process.stdin.resume();
  process.stdin.on("end", () => {
    process.stdout.write(JSON.stringify(buildOutput()) + "\n");
  });
}

if (require.main === module) main();

module.exports = { buildOutput };
