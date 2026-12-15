"""OS nova sugerida para um chamado antigo em aberto do F5 (decisão de 17/11/2026).

Funções puras sobre o relatório de chamados (``chamados[]``: ``serie``, ``simpress.ordens_servico``,
``simpress.chamados_cliente`` e ``oracle[]`` com ``ordem_servico``, ``assunto``, ``descricao``, ``data_criacao``).
A série (coluna K) é a chave principal; nome do solicitante e assunto parecido são só sinais. A chave forte é o número
UTIC do chamado escrito no texto da OS (``sebrae_vinculos.cita_chamado``). Nada aqui lê ou grava disco.

``E`` efetiva = OS do vínculo manual do chamado ou, sem ele, a coluna E da linha.

- Uma OS que já está na E efetiva de OUTRO chamado aberto nunca é sugerida nem trocada para este (decisão de 17/11/2026).
- E preenchida: as OS mais novas da série (ou toda OS da série, se E não é dela) que não foram recusadas para o chamado.
  Alguma com chave forte: ``troca`` (a mais nova entre elas; grava em E e o vínculo derivado aponta para ela).
  Sem chave forte: ``sugestao`` (a mais nova), que espera Aceitar ou Manter.
- E vazia e a série com OS: automático (``sebrae_novos.preenchimentos``); nada a sugerir. Com vínculo manual a E efetiva
  não está vazia: vale o item "E preenchida" acima. Ex.: E da planilha vazia, vínculo manual M e uma OS N mais nova da
  série que cita o UTIC dão ``troca`` para N; ``trocas_e`` devolve N e a gravação escreve N na E, por cima do M que o
  preenchimento poria (decisão registrada em 17/11/2026, revisão do PR #284).
- E vazia e a série sem OS: ``sem_os``, só quando exatamente uma OS do relatório tem a chave forte ou, na falta
  dela, cita o nome da pessoa do chamado. A chave forte não troca nada sozinha aqui.

OS relacionada ao chamado (regra de 18/11/2026, ``os_relacionada``): cita o número UTIC; ou foi criada no dia da abertura do
chamado ou depois; ou, criada antes, tem assunto parecido. O nome da pessoa não conta. OS sem data ou chamado sem data de
abertura valem como relacionados (nada se adivinha). ``os_da_chegada`` escolhe a OS mais nova da série que passa nessa regra.
E preenchida na planilha (não por vínculo manual), sem OS mais nova a trocar e sem relação com o chamado: ``sem_relacao``
(``atual`` e ``sinais``, sem ``nova``), a menos que o usuário já tenha escolhido Manter essa OS para o chamado.

Manter as duas (pedido do usuário de 04/12/2026; registro ``juntas`` de ``sebrae_os_recusadas``): a OS sugerida fica no chamado
junto com a da E. Ela não volta como sugestão (como uma recusada), conta como do chamado para os outros chamados abertos
(``donos_da_e``) e, registrada (finalizada ou não), cala o ``sem_relacao`` do chamado. A E da planilha não muda enquanto as
duas estão abertas; quando a E efetiva finaliza e há junta aberta, ``trocas_e`` troca a E pela junta (nova exceção à regra da
coluna E, 04/12/2026); a junta que finaliza só some do cartão (``juntas_ativas``). A E nunca volta para OS finalizada: com a
junta já na E gravada, o vínculo manual só a troca se a OS dele está no relatório e não finalizou (``_e_efetiva``).
Finalizada = ``os_finalizada`` (abaixo); OS ausente do relatório nunca finaliza ("Ausência na planilha não confirma
resolução."), então a E fora do relatório (sem dados) nunca sai sozinha, e a junta fora do relatório vale como aberta.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from typing import Any, Collection, Dict, List, Mapping, Optional, Sequence

from domains.assistant_lgpd import e_solicitante_sistema
from domains.sebrae_chamados import NUMERO_UTIC, interpretar_data
from domains.sebrae_cruzamento import _numero_da_os, _palavras, nome_do_chamado
from domains.sebrae_vinculos import (
    _data_br, _os_chave, candidatas_de_troca, cita_chamado, donos_da_e, ordens_da_serie_com_macbook, os_cita_chamado,
    os_do_chamado, textos_da_os,
)

LIMIAR_ASSUNTO = 0.25  # Jaccard mínimo entre as palavras do chamado e as da OS para o sinal "assunto parecido"
_DATA_COMPLETA = re.compile(r"^\d{2}/\d{2}/\d{4}$")  # a mesma data completa do selo "Pedido entregue" da aba OS (F6)


def os_finalizada(chamados: Sequence[Any], os_: Any) -> bool:
    """A OS terminou, pelo relatório de chamados? Regra de 04/12/2026 ("Manter as duas").

    Oracle: TODOS os registros de ``oracle[]`` do relatório com essa ``ordem_servico`` têm ``data_conclusao`` preenchida (várias
    solicitações na mesma OS: uma aberta segura a OS aberta, decisão conservadora da revisão de 04/12/2026); havendo registro
    Oracle da OS, a Oracle decide sozinha. Sem registro Oracle, Simpress/UX: a mesma
    regra do selo da aba OS (F6, ``collectTicketOsRows`` em ``frontend/src/paineis/paineis-dados/tabela-os.ts``): a linha cujo
    ``simpress.ordens_servico`` tem a OS está com ``etapa_atual.chave == "entregue"`` e data completa ``DD/MM/AAAA``. Limite: a
    etapa é da série (``ticket_reconciliation._build_order_stages`` sobre o pedido atual) e ``ordens_servico`` só traz a OS
    mais recente da série, então uma OS antiga do Simpress que saiu dessa lista nunca conta como entregue. Não contam o status
    fechado da Oracle sem data de conclusão nem a marca manual de finalização do F6. OS fora do relatório: ``False``."""
    return _situacao_os(chamados, os_) is True


def _situacao_os(chamados: Sequence[Any], os_: Any) -> Optional[bool]:
    """A varredura de ``os_finalizada``: ``True`` finalizada, ``False`` no relatório e aberta, ``None`` fora do relatório."""
    alvo = _os_chave(os_)
    if not alvo:
        return None
    linhas = [chamado for chamado in chamados if isinstance(chamado, dict)]
    registros = [r for chamado in linhas if isinstance(chamado.get("oracle"), list) for r in chamado["oracle"]]
    conclusoes = [
        bool(str(registro.get("data_conclusao") or "").strip())
        for registro in registros if isinstance(registro, dict) and _os_chave(registro.get("ordem_servico")) == alvo
    ]
    if conclusoes:
        return all(conclusoes)
    presente = False
    for chamado in linhas:
        simpress = chamado.get("simpress")
        ordens = simpress.get("ordens_servico") if isinstance(simpress, dict) else None
        if not isinstance(simpress, dict) or not isinstance(ordens, list) or not any(_os_chave(o) == alvo for o in ordens):
            continue  # ``ordens_servico`` que não é lista vale como vazia
        presente = True
        if simpress_entregue(simpress):
            return True
    return False if presente else None


def simpress_entregue(simpress: Any) -> bool:
    """O selo "Pedido entregue" da aba OS (F6) para a linha Simpress do chamado: etapa atual ``entregue`` com data ``DD/MM/AAAA``."""
    etapa = simpress.get("etapa_atual") if isinstance(simpress, dict) else None
    return isinstance(etapa, dict) and etapa.get("chave") == "entregue" and bool(_DATA_COMPLETA.match(str(etapa.get("data") or "").strip()))


def _juntas_abertas(chamados: Sequence[Any], juntas: Sequence[str], fora: Collection[str] = ()) -> List[str]:
    """OS juntas (``_os_chave``, sem repetir, na ordem do registro) que não finalizaram e não estão em ``fora``."""
    abertas: List[str] = []
    for junta in juntas:
        chave = _os_chave(junta)
        if chave and chave not in fora and chave not in abertas and not os_finalizada(chamados, chave):
            abertas.append(chave)
    return abertas


def _e_efetiva(chamados: Sequence[Any], juntas_do_chamado: Sequence[str], ligada: Any, gravada: Any) -> str:
    """``_os_chave`` da E efetiva: o vínculo manual, senão a E gravada; mas, se a E gravada é junta do chamado e difere do
    vínculo, ele só vale com a OS no relatório e não finalizada; finalizada ou fora do relatório (inclusive sem relatório), vale
    a E gravada (a E nunca volta para OS finalizada nem alterna entre importações; revisão de 04/12/2026)."""
    ligada_, gravada_ = _os_chave(ligada), _os_chave(gravada)
    juntas_ = {_os_chave(o) for o in juntas_do_chamado}
    if ligada_ and gravada_ and ligada_ != gravada_ and gravada_ in juntas_ and _situacao_os(chamados, ligada_) is not False:
        return gravada_
    return ligada_ or gravada_


def juntas_ativas(
    abertos: Sequence[Mapping[str, Any]], relatorio: Mapping[str, Any] | None, vinculos: Sequence[Mapping[str, Any]],
    juntas: Mapping[str, Sequence[str]] | None,
) -> Dict[str, List[str]]:
    """``{numero: [OS]}`` das OS juntas ATIVAS de cada chamado de ``abertos`` (cartão, ``os_juntas``): não finalizadas e
    diferentes da E efetiva (``_e_efetiva``) e da E gravada na linha. Chamado sem nenhuma fica de fora. Sem relatório, nada
    finaliza."""
    chamados = (relatorio or {}).get("chamados")
    lista = chamados if isinstance(chamados, list) else []
    resultado: Dict[str, List[str]] = {}
    for item in abertos:
        numero = str(item.get("numero") or "").strip()
        do_chamado = (juntas or {}).get(numero) if numero else None
        if not do_chamado:
            continue
        gravada = (item.get("automaticos") or {}).get("E")
        efetiva = _e_efetiva(lista, do_chamado, os_do_chamado(vinculos, numero), gravada)
        ativas = _juntas_abertas(lista, do_chamado, {efetiva, _os_chave(gravada)})
        if ativas:
            resultado[numero] = ativas
    return resultado


def _palavras_longas(texto: Any) -> set:
    return {palavra for palavra in _palavras(texto).split() if len(palavra) >= 3}


def _assunto_parecido(chamado: Any, os_: Any) -> bool:
    a, b = _palavras_longas(chamado), _palavras_longas(os_)
    return bool(a and b) and len(a & b) / len(a | b) >= LIMIAR_ASSUNTO


def _dia(texto: Any) -> Optional[date]:
    """Dia de uma data ``DD/MM/AAAA`` (da OS) ou de uma abertura com hora (Dashboard, SoftExpert); ``None`` se não for data."""
    data = interpretar_data(texto)
    if data:
        return data.date()
    try:
        return datetime.strptime(str(texto or "").strip(), "%d/%m/%Y").date()
    except ValueError:
        return None


def os_relacionada(chamados: Sequence[Any], chave: str, ano: Any, digitos: Any, abertura: Any, texto_chamado: Any) -> bool:
    """A OS ``chave`` (``_os_chave``) tem relação com o chamado? Regra de 18/11/2026.

    Cita o UTIC: sim. Criada no dia da abertura ou depois: sim. Criada antes: só com assunto parecido (título e descrição
    do chamado contra assunto e descrição da OS); o nome da pessoa não conta. Sem data da OS ou da abertura: sim."""
    if os_cita_chamado(chamados, chave, ano, digitos):
        return True
    texto = textos_da_os(chamados, chave)
    dia_os, dia_abertura = _dia(texto["data"]), _dia(abertura)
    if dia_os is None or dia_abertura is None or dia_os >= dia_abertura:
        return True
    return _assunto_parecido(texto_chamado, f"{texto['assunto']} {texto['descricao']}")


def os_da_chegada(
    relatorio: Mapping[str, Any] | None, serie: str, indice_endpoint: Mapping[str, Any] | None, numero: Any, abertura: Any,
    texto_chamado: Any, recusadas: Collection[str] = (),
) -> str:
    """E de um chamado que chega: a OS mais nova da série (MacBook como em ``os_da_serie``), não recusada e relacionada a ele; "" se nenhuma."""
    chamados = (relatorio or {}).get("chamados")
    if not serie or not isinstance(chamados, list):
        return ""
    achado = NUMERO_UTIC.fullmatch(str(numero or "").strip())
    ano, digitos = achado.groups() if achado else ("", "")
    ordens = ordens_da_serie_com_macbook(chamados, serie, indice_endpoint)
    for chave in candidatas_de_troca(ordens, "", recusadas):
        if os_relacionada(chamados, chave, ano, digitos, abertura, texto_chamado):
            return next(iter(ordens[chave].values()))[0]
    return ""


def _nome_normalizado(item: Mapping[str, Any], registros: Sequence[Mapping[str, Any]]) -> str:
    """Nome da pessoa do chamado em palavras normalizadas, ou "" quando não há nome com duas palavras ou mais.

    Solicitante de sistema (``API SEBRAE``) não é pessoa: vale como sem nome."""
    bruto = nome_do_chamado(item.get("descricao"), item.get("usuario"), registros)[0]
    nome = "" if e_solicitante_sistema(bruto) else _palavras(bruto)
    return nome if len(nome.split()) >= 2 else ""


def _indice_de_os(chamados: Sequence[Any]) -> Dict[str, Dict[str, Any]]:
    """Toda OS do relatório: ``{chave: {os, serie, fonte, assunto, descricao, data, textos, palavras}}``.

    ``textos`` = assunto e descrição da Oracle mais os ``chamados_cliente`` do UX (onde mora a chave forte); ``palavras`` =
    assunto e descrição da Oracle normalizados (onde se procura o nome). A Oracle vale primeiro, como em ``textos_da_os``."""
    indice: Dict[str, Dict[str, Any]] = {}
    for chamado in chamados:
        if not isinstance(chamado, dict):
            continue
        serie = str(chamado.get("serie") or "").strip()
        oracle = chamado.get("oracle")
        for registro in oracle if isinstance(oracle, list) else []:
            ordem = str((registro or {}).get("ordem_servico") or "").strip() if isinstance(registro, dict) else ""
            if not ordem:
                continue
            assunto, descricao = str(registro.get("assunto") or "").strip(), str(registro.get("descricao") or "").strip()
            atual = indice.get(_os_chave(ordem))
            if atual is None or atual["fonte"] != "oracle":
                textos = atual["textos"] if atual else []
                atual = indice[_os_chave(ordem)] = {
                    "os": ordem, "serie": serie, "fonte": "oracle", "assunto": assunto, "descricao": descricao,
                    "data": _data_br(registro.get("data_criacao")), "textos": textos, "palavras": "",
                }
            atual["textos"] += [assunto, descricao]
            atual["palavras"] += " " + _palavras(f"{assunto} {descricao}")
        simpress = chamado.get("simpress")
        simpress = simpress if isinstance(simpress, dict) else {}
        for ordem in simpress.get("ordens_servico") or []:
            ordem = str(ordem or "").strip()
            if not ordem:
                continue
            atual = indice.setdefault(_os_chave(ordem), {
                "os": ordem, "serie": serie, "fonte": "simpress", "assunto": "", "descricao": "", "data": "",
                "textos": [], "palavras": "",
            })
            atual["textos"] += [str(c or "") for c in simpress.get("chamados_cliente") or []]
    return indice


def _da_serie(chamados: Sequence[Any], ordens: Mapping[str, Mapping[str, Any]], chave: str) -> Dict[str, str]:
    """``{os, serie, fonte, assunto, descricao, data}`` de uma OS da série do chamado, grafada como o relatório."""
    fonte = "oracle" if "oracle" in ordens[chave] else "simpress"
    ordem, serie = ordens[chave][fonte]
    texto = textos_da_os(chamados, chave)
    return {"os": ordem, "serie": serie, "fonte": fonte, "assunto": texto["assunto"], "descricao": texto["descricao"], "data": texto["data"]}


def _atual(chamados: Sequence[Any], ordens: Mapping[str, Mapping[str, Any]], atual: str, escrita: str) -> Dict[str, str]:
    """OS que está em E; fora do relatório só o número (como foi digitado), sem texto."""
    texto = textos_da_os(chamados, atual)
    ordem = next(iter(ordens[atual].values()))[0] if atual in ordens else escrita
    return {"os": ordem, "assunto": texto["assunto"], "descricao": texto["descricao"], "data": texto["data"]}


def _montar(
    tipo: str, atual: Optional[Dict[str, str]], nova: Dict[str, str], ano: str, numero: str, *,
    mesma_serie: bool, nome: bool, assunto: bool, numero_chamado: bool,
) -> Dict[str, Any]:
    return {
        "tipo": tipo, "atual": atual, "nova": nova,
        "sinais": {"mesma_serie": mesma_serie, "nome": nome, "assunto": assunto, "numero_chamado": numero_chamado},
        "aceitar": {"fonte": nova["fonte"], "serie": nova["serie"], "os": nova["os"], "ano": int(ano), "numero": numero},
    }


def os_novas(
    abertos_efetivos: Sequence[Mapping[str, Any]], relatorio: Mapping[str, Any] | None, vinculos: Sequence[Mapping[str, Any]],
    recusadas: Mapping[str, Sequence[str]] | None, registros: Sequence[Mapping[str, Any]],
    indice_endpoint: Mapping[str, Any] | None = None, mantidas: Mapping[str, Sequence[str]] | None = None,
    juntas: Mapping[str, Sequence[str]] | None = None,
) -> Dict[str, Dict[str, Any]]:
    """``{numero do chamado: sugestão}`` para os antigos em aberto que têm OS nova a trocar ou sugerir.

    ``abertos_efetivos``: itens como ``ChamadoAberto.como_dict()`` já completados (``descricao`` e ``usuario`` do SoftExpert) e
    com ``automaticos`` K e E já preenchidos pelo cruzamento. ``vinculos``: vínculos manuais UTIC -> OS. ``recusadas``:
    ``{numero: [OS]}`` de ``sebrae_os_recusadas.ler``; ``mantidas``: o mesmo formato, de ``sebrae_os_recusadas.mantidas``. Formato
    de cada sugestão: ``tipo`` (``troca``, ``sugestao``, ``sem_os`` ou ``sem_relacao``), ``atual`` (OS que está em E, ou ``None``),
    ``nova``, ``sinais`` e ``aceitar`` (corpo pronto do vínculo manual); ``sem_relacao`` leva só ``tipo``, ``atual`` e ``sinais``
    (``assunto``, ``numero_chamado`` e ``data_anterior``). ``abertura`` do item (data de abertura do chamado) alimenta a regra de relação.
    ``juntas``: o mesmo formato, de ``sebrae_os_recusadas.juntas`` ("Manter as duas", 04/12/2026): a junta do chamado nunca volta
    como candidata; a não finalizada conta como do chamado para os outros; qualquer junta registrada (finalizada ou não,
    inclusive a que já virou a E) cala o ``sem_relacao`` dele."""
    chamados = (relatorio or {}).get("chamados")
    if not isinstance(chamados, list):
        return {}
    resultado: Dict[str, Dict[str, Any]] = {}
    geral: Optional[Dict[str, Dict[str, Any]]] = None  # só o caso sem OS precisa dele
    numeros = {str(item.get("numero") or "").strip() for item in abertos_efetivos}  # a mesma chave que ``donos_da_e`` procura
    abertas = {  # posse: toda junta não finalizada, só dos chamados em aberto (o registro guarda também os já finalizados)
        numero: _juntas_abertas(chamados, lista) for numero, lista in (juntas or {}).items() if numero in numeros
    }
    da_e = donos_da_e(abertos_efetivos, vinculos, abertas)
    for item in abertos_efetivos:
        achado = NUMERO_UTIC.fullmatch(str(item.get("numero") or "").strip())  # ``linha:<n>`` nunca casa
        if not achado or not 2000 <= int(achado.group(1)) <= 9999 or len(achado.group(2)) > 24:
            continue
        ano, digitos = achado.group(1), achado.group(2)
        numero = f"UTIC-{ano}-{digitos}"
        automaticos = item.get("automaticos") or {}
        serie = str(automaticos.get("K") or "").strip()
        ligada, gravada = os_do_chamado(vinculos, numero), str(automaticos.get("E") or "").strip()
        # a E efetiva: o vínculo manual, salvo a junta já na E com o vínculo para OS finalizada ou fora do relatório (``_e_efetiva``)
        usa_gravada = bool(ligada) and _e_efetiva(chamados, (juntas or {}).get(numero) or (), ligada, gravada) != _os_chave(ligada)
        escrita = gravada if usa_gravada else (ligada or gravada)
        atual = _os_chave(escrita)
        ordens = ordens_da_serie_com_macbook(chamados, serie, indice_endpoint) if serie else {}
        proprias = {_os_chave(o) for o in (recusadas or {}).get(numero) or ()}
        juntas_do_chamado = {_os_chave(o) for o in (juntas or {}).get(numero) or ()} - {""}  # finalizada ou não, a junta não volta
        banidas = proprias | juntas_do_chamado | {chave for chave, quem in da_e.items() if quem - {str(item.get("numero")).strip()}}  # + E de outro chamado
        texto_chamado = f"{item.get('titulo') or ''} {item.get('descricao') or ''}"

        if atual:
            candidatas = candidatas_de_troca(ordens, atual, banidas)
            if not candidatas:
                mantidas_do_chamado = {_os_chave(o) for o in (mantidas or {}).get(numero) or ()}
                if (
                    not os_do_chamado(vinculos, numero) and atual not in proprias | mantidas_do_chamado and not juntas_do_chamado
                    and not os_relacionada(chamados, atual, ano, digitos, item.get("abertura"), texto_chamado)
                ):
                    resultado[str(item.get("numero")).strip()] = {
                        "tipo": "sem_relacao", "atual": _atual(chamados, ordens, atual, escrita),
                        "sinais": {"assunto": False, "numero_chamado": False, "data_anterior": True},  # sem relação = nenhum sinal e OS anterior à abertura
                    }
                continue
            fortes = [c for c in candidatas if os_cita_chamado(chamados, c, ano, digitos)]
            nova = _da_serie(chamados, ordens, (fortes or candidatas)[0])
            nome = _nome_normalizado(item, registros)
            resultado[str(item.get("numero")).strip()] = _montar(
                "troca" if fortes else "sugestao", _atual(chamados, ordens, atual, escrita), nova, ano, digitos,
                mesma_serie=True, nome=bool(nome) and nome in _palavras(f"{nova['assunto']} {nova['descricao']}"),
                assunto=_assunto_parecido(texto_chamado, f"{nova['assunto']} {nova['descricao']}"), numero_chamado=bool(fortes),
            )
        elif not ordens:
            geral = geral if geral is not None else _indice_de_os(chamados)
            nome = _nome_normalizado(item, registros)
            livres = {c: r for c, r in geral.items() if c not in banidas}
            fortes = [c for c, r in livres.items() if any(cita_chamado(t, ano, digitos) for t in r["textos"])]
            por_nome = [] if fortes or not nome else [c for c, r in livres.items() if nome in r["palavras"]]
            achadas = fortes or por_nome
            if len(achadas) != 1:
                continue  # nenhuma ou mais de uma: nada se adivinha
            registro = livres[achadas[0]]
            nova = {k: registro[k] for k in ("os", "serie", "fonte", "assunto", "descricao", "data")}
            resultado[str(item.get("numero")).strip()] = _montar(
                "sem_os", None, nova, ano, digitos, mesma_serie=False,
                nome=bool(nome) and nome in _palavras(f"{nova['assunto']} {nova['descricao']}"),
                assunto=_assunto_parecido(texto_chamado, f"{nova['assunto']} {nova['descricao']}"), numero_chamado=bool(fortes),
            )
    return resultado


def trocas_e(
    sugestoes: Mapping[str, Mapping[str, Any]], abertos: Sequence[Mapping[str, Any]], vinculos: Sequence[Mapping[str, Any]],
    relatorio: Mapping[str, Any] | None = None, juntas: Mapping[str, Sequence[str]] | None = None, *, registro_ilegivel: bool = False,
) -> Dict[str, str]:
    """``{numero: OS}`` que a gravação do Dashboard escreve na coluna E mesmo com E já preenchida.

    Junta o vínculo manual cuja OS difere da E da linha (``abertos`` com a E gravada na planilha) e as sugestões do tipo
    ``troca`` (a troca vale mais que o vínculo manual, como em ``os_novas``). Só chamados de ``abertos``, só a coluna E e só
    quando a OS difere da E gravada. E vazia sem ``troca`` segue o preenchimento normal (``sebrae_novos.preenchimentos``);
    E vazia COM ``troca`` (vínculo manual M e OS N mais nova com chave forte) também entra aqui: a gravação aplica a troca
    depois dos automáticos, então N vai para a E no lugar de M. Uma OS recusada para o chamado nunca chega aqui, porque
    ``os_novas`` já a descarta.

    Troca por junta ("Manter as duas", 04/12/2026; só com ``relatorio`` e ``juntas``): a E efetiva (vínculo manual, senão a E
    gravada) finalizou (``os_finalizada``) e há junta ativa: a E vai para a junta (com várias, a de maior número). Prioridade:
    ``troca`` por chave forte > junta > vínculo manual diferente da E. O vínculo manual para OS finalizada perde para a junta
    aberta; o para OS não finalizada continua valendo (a E efetiva não finalizou, então não há troca por junta). Com a junta já
    na E gravada, o vínculo manual só a troca se a OS dele está no relatório e não finalizou (``_e_efetiva``); finalizada ou
    fora do relatório (inclusive sem relatório), a E fica. Não é promovida a junta que é a E efetiva de outro chamado aberto
    (``donos_da_e``). A junta também recusada para o chamado não é filtrada aqui: "Manter as duas" só existe sobre OS
    sugerida, e a recusada nunca é sugerida.

    ``registro_ilegivel`` (registro de recusas ocupado ou ilegível; ``juntas`` é desconhecido, não vazio; revisão de
    04/12/2026): sem promoção de junta nem troca por chave forte; a E gravada vale como possível junta, então só troca o
    vínculo manual cuja OS está no relatório e não finalizou (sem relatório, nenhuma troca). ``juntas=None`` sem a marca
    continua sendo "sem juntas"."""
    gravadas = {str(item.get("numero") or "").strip(): str((item.get("automaticos") or {}).get("E") or "").strip() for item in abertos}
    chamados = (relatorio or {}).get("chamados")
    lista: List[Any] = chamados if isinstance(chamados, list) else []
    trocas: Dict[str, str] = {}
    for numero, gravada in gravadas.items():
        ligada = os_do_chamado(vinculos, numero)
        do_chamado = (gravada,) if registro_ilegivel else (juntas or {}).get(numero) or ()
        if gravada and ligada and _e_efetiva(lista, do_chamado, ligada, gravada) == _os_chave(ligada):
            trocas[numero] = ligada
    if lista and juntas and not registro_ilegivel:
        donos = donos_da_e(abertos, vinculos)
        for numero, gravada in gravadas.items():
            do_chamado = (juntas or {}).get(numero) or ()
            efetiva = _e_efetiva(lista, do_chamado, os_do_chamado(vinculos, numero), gravada)
            if not efetiva or not do_chamado or not os_finalizada(lista, efetiva):
                continue
            abertas = [c for c in _juntas_abertas(lista, do_chamado, {efetiva, _os_chave(gravada)}) if not donos.get(c, set()) - {numero}]
            if abertas:
                trocas[numero] = max(abertas, key=lambda chave: (_numero_da_os(chave), chave))
    for numero, sugestao in ({} if registro_ilegivel else sugestoes).items():  # registro ilegível: nem chave forte às cegas
        if sugestao.get("tipo") == "troca" and numero in gravadas:
            trocas[numero] = str(sugestao["nova"]["os"])
    return {numero: os_ for numero, os_ in trocas.items() if _os_chave(os_) != _os_chave(gravadas[numero])}


def limpar_e(
    abertos: Sequence[Mapping[str, Any]], removidas: Mapping[str, Sequence[str]], vinculos: Sequence[Mapping[str, Any]],
    trocas: Mapping[str, str],
) -> Dict[str, str]:
    """``{numero: OS}`` das E que a gravação do Dashboard esvazia: o usuário clicou Remover (``removidas``) e a E da linha ainda é essa OS.

    Fica de fora o chamado com vínculo manual (o vínculo vale sempre para limpar; a troca da E segue `_e_efetiva`) ou com troca na mesma gravação."""
    resultado: Dict[str, str] = {}
    for item in abertos:
        numero, atual = str(item.get("numero") or "").strip(), str((item.get("automaticos") or {}).get("E") or "").strip()
        if atual and numero not in trocas and not os_do_chamado(vinculos, numero) and _os_chave(atual) in {_os_chave(o) for o in removidas.get(numero, ())}:
            resultado[numero] = atual
    return resultado
