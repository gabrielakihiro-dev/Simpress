# Regra Simpress — pendências futuras

Decisão do usuário (06/12/2026): "deixe no plano futuro". Nada abaixo está feito; cada item vira tarefa só quando o usuário pedir.

- Encerramento da necessidade não é reavaliado quando uma série vira Sebrae por mudança no cadastro.
- Cancelar movimentação excedente exige dois cliques (a reserva volta a `ativa` e precisa ser desfeita à parte).
- `cancelar_demanda` com movimentação `em_transito` ou `recebida_com_divergencia` não mexe na disponibilidade.
- `AVISO_EXCEDENTE` está duplicado em `frontend/src/paineis/cobertura/modelo.ts`; poderia usar `vaga.motivo`.
- Busca de OS por hostname ou usuário perde resultados do Sebrae.
- "Cancelar movimentação" com filtro de tipo só tem teste unitário; falta teste e2e.
- Conferir `candidatos_por_movimentacao`.
- A regex do modelo pode não casar "640G11", "MacBook Pro (14-inch" e "G1i".
- A listagem completa do Histórico leva ~4 s no volume sintético; avaliar cache com volume real.
- Os POSTs da Cobertura (`routers/coverage.py`, ~388-472) devolvem o registro bruto mesmo quando a série está escondida.
- `_ambiguidade_so_do_sebrae` não usa `so_endpoint`: ambiguidade com um lado só do Endpoint, fora do cadastro, continua visível.
- As três listas do Assistente (`listar_transferencias`, `listar_historico_alteracoes`, `listar_apelidos_modificados`) filtram por série, mas não por hostname de servidor (`PRSRV*`/`PRNOTETREIN*`), que já aparecia antes.
- A rota de transferências corta em 50 antes do filtro do Assistente: a lista pode vir menor e o total ainda conta escondidos fora dessa janela.
