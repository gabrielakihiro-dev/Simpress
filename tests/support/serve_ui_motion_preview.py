"""Isolated UI fixture: python tests/support/serve_ui_motion_preview.py (port 8765).

Serves the real frontend and fictional responses. LENTO takes 2 seconds;
FALHA returns 503. History annotations are stored only in fixture memory.
"""

import json
import mimetypes
import os
import re
import struct
import sys
import time
import unicodedata
import zlib
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

STATIC = Path(__file__).resolve().parents[2] / "static"
sys.path.insert(0, str(STATIC.parent))
from domains.frontend_assets import CONTENT_SECURITY_POLICY, versioned_html
from domains.local_setup import REGIONAL_REPRESENTATIVE_DEFAULTS, regional_representative_defaults
import core.config  # noqa: E402

# Real routers mounted here (Cobertura) read the fictitious example, never an installation's config/cliente.json.
core.config.CLIENT_CONFIG_FILE = STATIC.parent / "config" / "cliente.exemplo.json"
EQUIPMENT = {"serial": "LENTO", "modelo": "Notebook de demonstração", "tipo": "Notebook",
             "apelido": "DEMO-001", "retirada_cidade": "Curitiba", "retirada_endereco": "Endereço fictício"}
DEMO_EVENT_ID = "fixture-event-001"
DEMO_ANNOTATION_ID = "fixture-annotation-001"
PREVIOUS_EVENT_ID = "fixture-event-000"
DEMO_EVENT = {
    "id": DEMO_EVENT_ID,
    "horario": "2026-10-08T12:00:00Z",
    "tipo": "atualizacao",
    "arquivos_enviados": {"endpoint": "endpoint-demo.csv", "detalhes": "simpress-demo.xlsx"},
    "resumo": {},
    "restauravel": False,
    "comparacao": {
        "filtros_atualizacao_aplicados": True,
        "apelidos_sem_atualizacao": [{
            "serie": "DEMO-SN-001", "computador": "DEMO-HOST-001",
            "motivo": "Linha fictícia para validar a conferência.",
            "anotacao_id": DEMO_ANNOTATION_ID, "anotacao": "",
        }],
    },
}
PREVIOUS_EVENT = {
    "id": PREVIOUS_EVENT_ID,
    "horario": "2026-10-07T12:00:00Z",
    "tipo": "atualizacao",
    "arquivos_enviados": {"endpoint": "endpoint-anterior.csv", "detalhes": "simpress-anterior.xlsx"},
    "resumo": {},
    "restauravel": False,
}
DEMO_ANNOTATION = ""
# Manual logged users saved from the comparison result; fixture memory only.
FIXTURE_MANUAL_USERS = {}
FIXTURE_MANUAL_DATE = "2026-10-20T09:00:00-03:00"
FIXTURE_MANUAL_DATES = {}
# Fictional series repeated in the Endpoint: its users are listed, none is chosen.
FIXTURE_AMBIGUOUS_USERS = {"DEMO-SN-001": ["usuario.a", "usuario.b"]}
FIXTURE_TICKET_OS_LINKS = {}
FIXTURE_OS_OBSERVACOES = {}
TICKET_REPORT = {
    "snapshot_id": "20261009_120000",
    "atualizado_em": "2026-10-09T12:00:00Z",
    "historico": [
        {"id": "20261009_120000", "atualizado_em": "2026-10-09T12:00:00Z",
         "fontes": {"simpress": "Acompanhamento_de_Pedidos.xlsx", "oracle": "Gestao_de_Solicitacoes.xlsx"}},
        {"id": "20261002_090000", "atualizado_em": "2026-10-02T09:00:00Z",
         "fontes": {"simpress": "Acompanhamento_de_Pedidos.xlsx", "oracle": "Gestao_de_Solicitacoes.xlsx"}},
    ],
    "fontes": {
        "simpress": {"arquivo": "Acompanhamento_de_Pedidos.xlsx", "linhas": 1, "series": 1, "linhas_sem_serie": 0},
        "oracle": {"arquivo": "Gestao_de_Solicitacoes.xlsx", "linhas": 1, "series": 1, "linhas_sem_serie": 0},
    },
    "resumo": {"series_total": 1, "conferidas": 1, "divergentes": 0, "sem_os": 0,
               "somente_simpress": 0, "somente_oracle": 0},
    "chamados": [{
        "serie": "DEMO-SN-001", "relacao": "conferida", "ordens_servico_conferidas": ["7285070"],
        "simpress": {"pedidos": ["48092691"], "ordens_servico": ["7285070"],
                     "chamados_cliente": [], "status": ["Em atendimento"], "datas_pedido": [], "modelos": ["Notebook de demonstração"]},
        "oracle": [{"solicitacao": "261009-000816", "ordem_servico": "7285070", "status": "Gestão da Mesa de Operações",
                    "sub_status": "Execução Pendente", "fila": "Mesa de Operações", "fase_atendimento": "Atendimento em Campo",
                    "status_entregas": "Sem Entregas", "status_atividades": "Atividades Pendentes", "assunto": "Corretiva Mobile",
                    "descricao": "Solicito suporte técnico para o equipamento de demonstração.",
                    "data_criacao": "2026-10-09", "ultima_atualizacao": "2026-10-09", "data_conclusao": ""}],
    }],
}
ticket_import_count = 0
TICKET_TIMELINE_NOTES = {}
DEFAULT_ORIGIN_CONTACT = {"contato": "Contato fictício", "email": "teste@example.invalid", "telefone": "41900000000"}
origin_contact = dict(DEFAULT_ORIGIN_CONTACT)
# Fictitious client data (the real values live only in the git-ignored config/cliente.json of an installation).
DEFAULT_CLIENT_CONFIG = {"contrato": "10101", "cnpj_faturamento": "11.222.333/0001-81", "series_sebrae_fora": []}
client_config = dict(DEFAULT_CLIENT_CONFIG)


def client_config_state():
    values = {key: client_config[key] for key in ("contrato", "cnpj_faturamento")}
    return {**values, "series_sebrae_fora": list(client_config["series_sebrae_fora"]),
            "cliente_configurado": all(values.values()),
            "cliente_fontes": {key: "arquivo" if value else "" for key, value in values.items()},
            "cliente_arquivo_invalido": False}


def origin_contact_config():
    values = {"retirada_contato": origin_contact["contato"], "retirada_email": origin_contact["email"],
              "retirada_telefone": origin_contact["telefone"]}
    client = client_config_state()
    return {**values, "contato_origem_configurado": all(values.values()),
            "contato_origem_fontes": {key: "arquivo" if value else "" for key, value in values.items()},
            "contato_origem_arquivo_invalido": False,
            "contrato": client["contrato"], "cnpj_faturamento": client["cnpj_faturamento"],
            "cliente_configurado": client["cliente_configurado"], "modelo_transferencia_disponivel": True}


# Assinatura do técnico (GET/PUT /api/config/local/assinatura), em memória.
FIXTURE_ASSINATURA = {"origem": "imagem", "nome": "", "fonte": "herr-von-muellerhoff"}

# Regional representatives edited by the user, in memory only (GET/PUT/DELETE /api/config/representantes-regionais).
regional_changes = {}
REGIONAL_FIELDS = ("nome", "email", "telefone", "horario", "almoco", "pausaDuracao")
# The code keeps no personal data, so the fixture plays the local defaults file with fictitious names: every city has one
# except Arapongas, which keeps the "Não definido ainda" option.
FIXTURE_REGIONAL_NAMES = {
    "Londrina": {"nome": "Rita Exemplo de Oliveira Teste", "email": "rita.exemplo@pr.sebrae.com.br", "telefone": "(41) 90000-0000"},
    "Maringá": {"nome": "Tereza Exemplar Santos"},
    "Toledo": {"nome": "Tania da Costa Fictícia"},
}


def fixture_regional_defaults():
    efetivos = {cidade: dict(padrao) for cidade, padrao in REGIONAL_REPRESENTATIVE_DEFAULTS.items()}
    for cidade, padrao in efetivos.items():
        if cidade != "Arapongas":
            padrao.update({"nome": f"Pessoa Exemplo {cidade}", **FIXTURE_REGIONAL_NAMES.get(cidade, {})})
    return regional_representative_defaults(efetivos)


def regional_config(with_defaults=False):
    # Like the real API: the defaults (single source: the backend) come only on GET.
    return {"alteracoes": regional_changes, "arquivo_invalido": False,
            **({"padroes": fixture_regional_defaults(), "padroes_arquivo_invalido": False} if with_defaults else {})}


def regional_error(message):
    return {"detail": [{"type": "value_error", "loc": ["body"], "msg": f"Value error, {message}"}]}


# Stale base alert: fresh by default so other tests keep the Home layout; e2e switches it per test.
BASE_FRESHNESS = {
    "atualizada": {"estado": "atualizada", "limite_dias": 7, "dias_sem_atualizacao": 2,
                   "ultima_atualizacao": "2026-10-15T20:15:53-03:00", "origem_data": "historico"},
    "desatualizada": {"estado": "desatualizada", "limite_dias": 7, "dias_sem_atualizacao": 9,
                      "ultima_atualizacao": "2026-10-08T20:15:00-03:00", "origem_data": "historico"},
    "sem_base": {"estado": "sem_base", "limite_dias": 7, "dias_sem_atualizacao": None,
                 "ultima_atualizacao": "", "origem_data": ""},
}
base_freshness_state = "atualizada"
cockpit_comparison_enabled = False
COCKPIT_COMPARISON_ID = "fixture-cockpit-comparison"
COCKPIT_COMPARISON_EVENT = {
    "id": COCKPIT_COMPARISON_ID,
    "horario": "2026-10-24T12:00:00-03:00",
    "tipo": "atualizacao",
    "resumo": {"sem_acesso_7_dias": 1, "divergencias_local": 1, "ausentes_no_endpoint": 0, "ausentes_em_detalhes": 0},
    "comparacao": {
        "total_endpoint": 1, "total_detalhes": 1, "equipamentos_sincronizados": 0,
        "sem_acesso_7_dias": [{"serie": "LENTO", "computador": "DEMO-HOST-001", "dias_sem_verificacao": 9}],
        "divergencias_local": [{"serie": "LENTO", "computador": "DEMO-HOST-001", "local_previsto": "Curitiba", "local_detalhes": "Londrina"}],
        "ausentes_no_endpoint": [], "ausentes_em_detalhes": [],
        "correspondencias_ambiguas": [], "registros_ambiguos": [],
        # Derived on read by the real server (list "Passou de 60 dias sem acesso").
        "sem_acesso_60_dias": [
            {"serie": "SAIU60", "computador": "DEMO-HOST-060", "dias": 68, "situacao": "saiu_endpoint",
             "anotacao_id": "fixture-60-saiu", "anotacao": "[Staged Computers 09/11/2026 08:00] Encontrado em Staged Computers do Endpoint."},
            {"serie": "PASSOU61", "computador": "DEMO-HOST-061", "dias": 61, "situacao": "passou",
             "anotacao_id": "fixture-60-passou", "anotacao": ""},
        ],
    },
}

# Stale tickets and new divergences alerts: hidden by default; e2e turns them on per test.
PANEL_ALERTS = {
    "ocultos": {
        "os_paradas": {"estado": "em_dia", "limite_dias": 7, "total": 0,
                       "maior_dias_sem_atualizacao": None, "importado_em": "2026-10-18T09:00:00-03:00"},
        "divergencias_novas": {"estado": "sem_novas", "total": 0, "por_secao": [],
                               "anterior": None, "atual": None},
        "sem_acesso_60_dias": {"estado": "em_dia", "limite_aviso_dias": 55, "limite_dias": 60, "total_limite": 0,
                               "total_passou": 0, "total_saiu_endpoint": 0, "maior_dias": None,
                               "horario": "2026-10-18T09:00:00-03:00", "equipamentos": []},
    },
    "visiveis": {
        "os_paradas": {"estado": "paradas", "limite_dias": 7, "total": 3,
                       "maior_dias_sem_atualizacao": 21, "importado_em": "2026-10-18T09:00:00-03:00"},
        "divergencias_novas": {
            "estado": "novas", "total": 5,
            "por_secao": [{"secao": "Localidade divergente", "total": 3},
                          {"secao": "Séries sem local definido", "total": 2}],
            "anterior": {"id": "anterior", "horario": "2026-10-11T08:00:00-03:00"},
            "atual": {"id": "atual", "horario": "2026-10-18T09:00:00-03:00"},
        },
        "sem_acesso_60_dias": {"estado": "passou_60", "limite_aviso_dias": 55, "limite_dias": 60, "total_limite": 1,
                               "total_passou": 2, "total_saiu_endpoint": 1, "maior_dias": 72,
                               "horario": "2026-10-18T09:00:00-03:00",
                               "equipamentos": [
                                   {"serie": "BRJ111AAAA", "computador": "PRNOTE001", "dias": 72, "situacao": "passou"},
                                   {"serie": "BRJ222BBBB", "computador": "PRNOTE002", "dias": 61, "situacao": "saiu_endpoint"},
                                   {"serie": "BRJ333CCCC", "computador": "PRNOTE003", "dias": 57, "situacao": "limite"},
                               ]},
    },
    "somente_os": {
        "os_paradas": {"estado": "paradas", "limite_dias": 7, "total": 3,
                       "maior_dias_sem_atualizacao": 21, "importado_em": "2026-10-18T09:00:00-03:00"},
        "divergencias_novas": {"estado": "sem_novas", "total": 0, "por_secao": [],
                               "anterior": None, "atual": None},
        "sem_acesso_60_dias": {"estado": "em_dia", "limite_aviso_dias": 55, "limite_dias": 60, "total_limite": 0,
                               "total_passou": 0, "total_saiu_endpoint": 0, "maior_dias": None,
                               "horario": "2026-10-18T09:00:00-03:00", "equipamentos": []},
    },
    "somente_limite": {
        "os_paradas": {"estado": "em_dia", "limite_dias": 7, "total": 0,
                       "maior_dias_sem_atualizacao": None, "importado_em": "2026-10-18T09:00:00-03:00"},
        "divergencias_novas": {"estado": "sem_novas", "total": 0, "por_secao": [],
                               "anterior": None, "atual": None},
        "sem_acesso_60_dias": {"estado": "limite_55", "limite_aviso_dias": 55, "limite_dias": 60, "total_limite": 2,
                               "total_passou": 0, "total_saiu_endpoint": 0, "maior_dias": 58,
                               "horario": "2026-10-18T09:00:00-03:00",
                               "equipamentos": [
                                   {"serie": "BRJ333CCCC", "computador": "PRNOTE003", "dias": 58, "situacao": "limite"},
                                   {"serie": "BRJ444DDDD", "computador": "", "dias": 56, "situacao": "limite"},
                               ]},
    },
    # Seven items: the card lists five, then "e mais 2"; one item has neither serial nor hostname.
    "muitos_equipamentos": {
        "os_paradas": {"estado": "em_dia", "limite_dias": 7, "total": 0,
                       "maior_dias_sem_atualizacao": None, "importado_em": "2026-10-18T09:00:00-03:00"},
        "divergencias_novas": {"estado": "sem_novas", "total": 0, "por_secao": [],
                               "anterior": None, "atual": None},
        "sem_acesso_60_dias": {"estado": "passou_60", "limite_aviso_dias": 55, "limite_dias": 60, "total_limite": 4,
                               "total_passou": 3, "total_saiu_endpoint": 1, "maior_dias": 70,
                               "horario": "2026-10-18T09:00:00-03:00",
                               "equipamentos": [
                                   {"serie": "BRJ111AAAA", "computador": "PRNOTE001", "dias": 70, "situacao": "passou"},
                                   {"serie": "", "computador": "", "dias": 66, "situacao": "passou"},
                                   {"serie": "BRJ222BBBB", "computador": "", "dias": 61, "situacao": "saiu_endpoint"},
                                   {"serie": "BRJ333CCCC", "computador": "PRNOTE003", "dias": 58, "situacao": "limite"},
                                   {"serie": "BRJ444DDDD", "computador": "PRNOTE004", "dias": 57, "situacao": "limite"},
                                   {"serie": "BRJ555EEEE", "computador": "PRNOTE005", "dias": 56, "situacao": "limite"},
                                   {"serie": "BRJ666FFFF", "computador": "PRNOTE006", "dias": 56, "situacao": "limite"},
                               ]},
    },
}
# Chamados finalizados por outro técnico (4º aviso do sino): os estados acima trazem total 0; só estes dois ligam o aviso.
PANEL_ALERTS["outro_tecnico"] = {
    **PANEL_ALERTS["ocultos"],
    "chamados_outro_tecnico": {"total": 2, "itens": [
        {"chamado": "UTIC-2026-1378", "serie": "DEMO-SN-001", "os": "7285070", "motivo": "saiu_do_dashboard"},
        {"chamado": "UTIC-2026-1379", "serie": "DEMO-SN-002", "os": "7285071", "motivo": "nao_encontrado_softexpert"},
    ]},
}
PANEL_ALERTS["outro_tecnico_indisponivel"] = {
    **PANEL_ALERTS["ocultos"],
    "chamados_outro_tecnico": {"indisponivel": True, "total": 0, "itens": []},
}
panel_alerts_state = "ocultos"


# Backups regionais (Resumo F3): fictional series and nicknames, in memory only, same shape as the real `backups_regionais`.
# GET /__fixture_backups?estado=padrao|so_conferir|nulo|indisponivel resets the state (and picks the mode):
# padrao = Cascavel sem_backup, Londrina conferir, Pato Branco ok (com backup por confirmacao), Maringa e Ponta Grossa ok;
# so_conferir = so Londrina pendente; nulo = campo null (servico desligado); indisponivel = {indisponivel:true,...}.
# POST /api/backups-regionais/confirmar|desfazer|manter|excluir mexem nesse estado e o painel recalcula status, sobras e pendencias.
BACKUPS_MINIMO = 1
BACKUPS_MODOS = ("padrao", "so_conferir", "nulo", "indisponivel")
backups_state = {"modo": "padrao", "cidades": {}}


def backups_chave(texto):
    return unicodedata.normalize("NFD", str(texto or "")).encode("ascii", "ignore").decode().strip().casefold()


def backups_reset(modo="padrao"):
    modo = modo if modo in BACKUPS_MODOS else "padrao"
    agora = datetime.now().astimezone()

    def marca(serie, apelido):
        return {"serie": serie, "apelido": apelido, "origem": "marca", "confirmado_ate": None, "confirmacao": None,
                "ultima_verificacao": (agora - timedelta(days=2)).isoformat()}

    def confirmado(serie, apelido):
        expira = (agora + timedelta(days=5)).isoformat()
        return {"serie": serie, "apelido": apelido, "origem": "confirmacao", "ultima_verificacao": None,
                "confirmado_ate": expira, "confirmacao": {"estado": "vigente", "tipo": "7_dias", "expira_em": expira}}

    def confirmado_backup(serie, apelido):
        # Confirmação nova: sem prazo (confirmado_ate None) e tipo "backup".
        return {"serie": serie, "apelido": apelido, "origem": "confirmacao", "ultima_verificacao": None,
                "confirmado_ate": None, "confirmacao": {"estado": "vigente", "tipo": "backup", "expira_em": None}}

    def pendente(serie, apelido):
        # Apelido manual + usuário novo no Endpoint: confirmação vigente com decisão pendente (Manter/Excluir).
        return {"serie": serie, "apelido": apelido, "origem": "confirmacao", "ultima_verificacao": None,
                "confirmado_ate": None, "confirmacao": {"estado": "vigente", "tipo": "backup", "expira_em": None, "decisao_pendente": True}}

    def candidato(serie, apelido, motivo, dias=None):
        return {"serie": serie, "apelido": apelido, "motivo": motivo, "confirmacao": None, "dias_sem_verificacao": dias,
                "ultima_verificacao": (agora - timedelta(days=dias)).isoformat() if dias is not None else None}

    def grupo(cidade, prioritaria=True, backups=(), candidatos=(), conferencia=(), excluidos=()):
        return {"cidade": cidade, "prioritaria": prioritaria, "backups": list(backups), "candidatos": list(candidatos),
                "conferencia": list(conferencia), "excluidos": list(excluidos)}

    cascavel = [marca("TSTBK0009", "Estacao Teste 9")] if modo == "so_conferir" else []
    grupos = [
        grupo("Cascavel", backups=cascavel, excluidos=[
            {"serie": "TSTBK0005", "motivo": "usuario_vigente"},
            {"serie": "TSTBK0011", "motivo": "usuario_mudou", "confirmacao": {"estado": "invalidada", "motivo": "usuario_mudou"}},
            {"serie": "TSTBK0015", "motivo": "usuario_vigente",
             "confirmacao": {"estado": "invalidada", "motivo": "cidade_mudou", "cidade": "Londrina"}},
        ]),
        grupo("Londrina", candidatos=[candidato("TSTBK0001", "Estacao Teste 1", "sem_verificacao_7_dias", 9)],
              conferencia=[{"serie": "TSTBK0002", "apelido": "Estacao Teste 2", "motivo": "cidade_divergente"}]),
        grupo("Pato Branco", backups=[marca("TSTBK0003", "Estacao Teste 3"), confirmado("TSTBK0004", "Estacao Teste 4")]),
        grupo("Maringá", backups=[marca("TSTBK0006", "Estacao Teste 6"), confirmado_backup("TSTBK0010", "Estacao Teste 10")]),
        grupo("Ponta Grossa", backups=[marca("TSTBK0007", "Estacao Teste 7")]),
        grupo("Toledo", backups=[pendente("TSTBK0013", "Estacao Teste 13"), pendente("TSTBK0014", "Estacao Teste 14")]),
        grupo("Curitiba", prioritaria=False, candidatos=[candidato("TSTBK0008", "Estacao Teste 8", "ausente_no_endpoint"),
                                                    candidato("TSTBK0012", "Estacao Teste 12", "fonte_endpoint_indisponivel")]),
    ]
    backups_state.update(modo=modo, cidades={backups_chave(item["cidade"]): item for item in grupos})
    return {"estado": modo}


def backups_payload():
    if backups_state["modo"] == "nulo":
        return None
    if backups_state["modo"] == "indisponivel":
        return {"indisponivel": True, "fontes": {}, "limitacoes": ["Não foi possível calcular os backups regionais agora."]}
    prioritarias, sobras, outras, pendencias = [], [], [], {"sem_backup": [], "conferir": [], "usuario_endpoint": []}
    for item in backups_state["cidades"].values():
        backups = sorted(item["backups"], key=lambda backup: backup["origem"] != "marca")  # estável: marca antes
        itens = [{k: backup[k] for k in ("serie", "origem", "confirmado_ate", "confirmacao")} for backup in backups]
        series = [backup["serie"] for backup in backups]
        if item["prioritaria"]:
            status = "ok" if len(backups) >= BACKUPS_MINIMO else "conferir" if item["candidatos"] else "sem_backup"
            if status in pendencias:
                pendencias[status].append(item["cidade"])
            prioritarias.append({
                "cidade": item["cidade"], "status": status, "contados": len(backups), "minimo": BACKUPS_MINIMO,
                "excedente": max(0, len(backups) - BACKUPS_MINIMO), "backups": backups, "candidatos": item["candidatos"],
                "conferencia": item["conferencia"], "excluidos": item["excluidos"],
            })
            if len(backups) > BACKUPS_MINIMO:
                sobras.append({"cidade": item["cidade"], "quantidade": len(backups) - BACKUPS_MINIMO,
                               "series": series[BACKUPS_MINIMO:], "itens": itens[BACKUPS_MINIMO:], "prioritaria": True})
            continue
        if series:
            sobras.append({"cidade": item["cidade"], "quantidade": len(series), "series": series, "itens": itens,
                           "prioritaria": False})
        if item["candidatos"]:
            outras.append({"cidade": item["cidade"], "candidatos": item["candidatos"]})
    return {
        "gerado_em": datetime.now().astimezone().isoformat(), "minimo": BACKUPS_MINIMO,
        "fontes": {"cadastro": True, "endpoint": "ok", "cobertura": "ilegivel", "manutencao_verificada": True, "confirmacoes": "ok"},
        "limitacoes": [] if backups_state["modo"] == "so_conferir" else ["Cobertura ilegível: reservas e movimentações não conferidas."],
        "prioritarias": prioritarias, "sobras": sobras, "outras_candidatos": outras, "pendencias": pendencias,
    }


def backups_acao(acao, corpo):
    """Returns (status, body) like routers/backups_regionais.py: 422 serie_nao_elegivel; 409 endpoint_indisponivel;
    desfazer sem registro → removido false. Confirmar grava confirmação nova (tipo backup, sem prazo); desfazer vale
    para confirmação vigente (item em backups) e invalidada (item em excluidos)."""
    grupo = backups_state["cidades"].get(backups_chave(corpo.get("cidade")))
    serie = backups_chave(corpo.get("serie"))

    def procurar(lista, filtro=lambda item: True):
        return next((i for i in (grupo[lista] if grupo else []) if backups_chave(i["serie"]) == serie and filtro(i)), None)

    if acao in ("manter", "excluir"):
        achado = procurar("backups", lambda i: (i.get("confirmacao") or {}).get("decisao_pendente"))
        if achado is None:
            return 409, {"detail": {"codigo": "sem_decisao_pendente", "mensagem": "Este backup não tem decisão pendente."}}
        if acao == "manter":
            achado["confirmacao"] = {"estado": "vigente", "tipo": "backup", "expira_em": None}
        else:
            grupo["backups"].remove(achado)
        return 200, {"serie": achado["serie"], "cidade": grupo["cidade"], "decisao": acao}
    if acao == "desfazer":
        achado = procurar("backups", lambda i: i.get("confirmacao"))
        if achado is None:
            # cidade_mudou: o corpo traz a cidade gravada, e o item está na regional atual (outro grupo).
            invalidado = None
            for g in backups_state["cidades"].values():
                invalidado = next((i for i in g["excluidos"] if backups_chave(i["serie"]) == serie
                                   and (i.get("confirmacao") or {}).get("estado") == "invalidada"), None)
                if invalidado is not None:
                    g["excluidos"].remove(invalidado)
                    break
            return 200, {"serie": corpo.get("serie"), "cidade": corpo.get("cidade"), "removido": invalidado is not None}
        grupo["backups"].remove(achado)
        grupo["candidatos"].append({"serie": achado["serie"], "apelido": achado["apelido"], "motivo": "ausente_no_endpoint",
                                    "ultima_verificacao": None, "dias_sem_verificacao": None, "confirmacao": None})
        return 200, {"serie": achado["serie"], "cidade": grupo["cidade"], "removido": True}
    achado = procurar("candidatos")
    if achado is None:
        return 422, {"detail": {"codigo": "serie_nao_elegivel", "mensagem": "A série não é candidata a backup nesta cidade."}}
    if achado["motivo"] == "fonte_endpoint_indisponivel":
        return 409, {"detail": {"codigo": "endpoint_indisponivel", "mensagem": "Endpoint indisponível: não foi possível confirmar."}}
    grupo["candidatos"].remove(achado)
    grupo["backups"].append({"serie": achado["serie"], "apelido": achado["apelido"], "origem": "confirmacao",
                             "ultima_verificacao": achado["ultima_verificacao"], "confirmado_ate": None,
                             "confirmacao": {"estado": "vigente", "tipo": "backup", "expira_em": None}})
    agora = datetime.now().astimezone().isoformat()
    return 200, {"confirmacao": {"serie": achado["serie"], "cidade": grupo["cidade"], "confirmado_em": agora, "tipo": "backup"},
                 "repetido": False}


backups_reset()


def dashboard_payload():
    return {
        "base_importada": True, "total_equipamentos": 1, "total_unidades": 0,
        "por_categoria": [{"value": "notebook", "label": "Notebooks", "total": 1}],
        "sem_categoria": 0, "cidades_principais": [{"cidade": "Curitiba", "total": 1}],
        "cidades_por_categoria": {"notebook": [{"cidade": "Curitiba", "total": 1}]},
        "total_cidades": 1, "sem_cidade": 0, "ultima_atualizacao": "08/10/2026 09:00",
        "arquivo_origem": "simpress-demo.xlsx",
        "ultima_comparacao": {"id": COCKPIT_COMPARISON_ID, "horario": COCKPIT_COMPARISON_EVENT["horario"]}
        if cockpit_comparison_enabled else None,
        "base_desatualizada": BASE_FRESHNESS[base_freshness_state],
        "chamados_outro_tecnico": {"total": 0, "itens": []},
        "backups_regionais": backups_payload(),
        "lembretes_agendados": LEMBRETES_AGENDADOS[lembretes_agendados_estado["modo"]],
        **PANEL_ALERTS[panel_alerts_state],
    }


# Automação tab: fictional runs only; nothing starts a process. e2e resets it per test.
AUTOMATION_BASE_HISTORY = [
    {"id": "20261020_080000_inventarios", "rotina": "inventarios", "origem": "site",
     "inicio": "2026-10-20T08:00:00-03:00", "fim": "2026-10-20T08:06:30-03:00", "status": "concluido", "codigo": 0,
     "mensagem": "", "lotes": [{"id": "lote-demo-001", "status": "concluido"}], "capturas": [], "log": "demo.site.log"},
    {"id": "20261019_170000_os", "rotina": "os", "origem": "externo",
     "inicio": "2026-10-19T17:00:00-03:00", "fim": "2026-10-19T17:02:10-03:00", "status": "falha", "codigo": 1,
     "mensagem": "Login não concluído em 10 minutos.", "lotes": [],
     "capturas": [{"nome": "20261019_170210_Oracle.png", "url": "/api/automacao/capturas/20261019_170210_Oracle.png"}],
     "log": "demo.log"},
    {"id": "20261018_091500_sebrae", "rotina": "sebrae", "origem": "site",
     "inicio": "2026-10-18T09:15:00-03:00", "fim": "2026-10-18T09:18:00-03:00", "status": "concluido", "codigo": 0,
     "mensagem": "", "lotes": [], "capturas": [], "log": "demo_sebrae.log"},
]
AUTOMATION_HISTORY = list(AUTOMATION_BASE_HISTORY)
AUTOMATION_LINES = [
    "[08:00:01] [Chrome] Reaproveitando o Chrome de automação na porta 9333.",
    "[08:00:02] [Oracle] Abrindo https://simpress.custhelp.com/AgentWeb/",
    "[08:00:20] [Oracle] AÇÃO NECESSÁRIA: faça o login na janela do Chrome de automação.",
]
SEBRAE_AUTOMATION_LINES = [
    "=== SINCRONIZAR CHAMADOS SEBRAE ===",
    "[09:00:01] [SoftExpert] Leitura em andamento.",
    "[09:00:02] [Dashboard Operacional_SEBRAE] Gravação em andamento.",
]
automation_run = None
automation_dashboard = False  # /__fixture_automacao?run=enviar&dashboard=1: a rotina enviar espera o Dashboard ser fechado no Excel
automation_last_sebrae = False

# Sincronizar chamados Sebrae: fictional summary; the PUT never persists anything outside this process.
SEBRAE_PENDENCIAS = [
    {"numero": "UTIC-2026-1253", "motivo": "Alerta automático do Endpoint; aguardando a classificação do usuário."},
    {"numero": "UTIC-2026-1177", "motivo": "Alerta automático do Endpoint; aguardando a classificação do usuário."},
    {"numero": "UTIC-2026-0412", "motivo": "sem_indicios_de_tipo"},
]
SEBRAE_ULTIMA = {
    "inicio": "2026-10-20T16:45:02-03:00", "fim": "2026-10-20T16:49:40-03:00", "situacao": "concluido",
    "incluidos": 2, "ignorados": 31, "pendentes": 3, "detalhes": "",
}
SEBRAE_SCENARIOS = ("padrao", "vazio", "pronta", "login", "finalizado")
# Variante `finalizado`: acrescenta um chamado com D=FINALIZADO no Dashboard (aviso próprio); `padrao` fica com 1 ausente.
SEBRAE_FINALIZADO_NO_DASHBOARD = {"numero": "UTIC-2026-1098", "titulo": "Teclado trocado", "habilitada_em": "25/10/2026, 10:00:00", "status_dashboard": "FINALIZADO"}
sebrae_state = {"scenario": "padrao", "ativo": False}

SEBRAE_NOVOS_FIXTURE = {
    "importado": {
        "arquivo": "Dashboard Operacional_SEBRAE.xlsx", "importado_em": "2026-10-28T10:00:00-03:00", "total": 331,
        "atualizavel": True, "listas": {"A": ["CLIENTE", "SIMPRESS"], "B": ["LENTIDÃO", "REDE"]},
        "abertos": [{"numero": "UTIC-2026-1200", "titulo": "Teclado sem resposta", "chamado": "UTIC-2026-1200", "usuario": "Camila Vitoria Lopes de Oliveira", "abertura": "20/10/2026 09:15", "automaticos": {"E": ""}, "automaticos_sugeridos": {"K": "DEMO0001", "L": "Dell Latitude", "N": "Curitiba", "E": "7303022"}, "valores": {
            "A": "SIMPRESS", "B": "", "D": "EM ABERTO", "J": "INCIDENTE", "R": "", "S": "DISPONIBILIDADE"}}],
        "finalizados": [{"numero": "UTIC-2026-1100", "encerrado_em": "27/10/2026 14:05", "em": "2026-10-27T14:06:00-03:00", "descricao": "Teclado trocado."}],
    },
    "novos": {
        "lidos_em": "2026-10-28T10:05:00-03:00", "ignorados": 36,
        "pendentes": [{"numero": "UTIC-2026-1387", "motivo": "Alerta automático do Endpoint; fica pendente até o usuário classificar."}],
        "erros": {"UTIC-2026-1457": "o formulário do Registro de Chamados não abriu em 60 s."},
        "ausentes_dashboard": [{"numero": "UTIC-2026-1099", "titulo": "Impressora sem conexão", "habilitada_em": "26/10/2026, 09:15:00", "status_dashboard": ""}],
        "formulario": [
            {"numero": "UTIC-2026-1378", "habilitada_em": "26/10/2026, 12:42:09", "cruzamento": {"status": "unico", "candidatos": 1}, "linha": {
                "C": "UTIC-2026-1378", "E": "7303022", "F": "Chamado sendo direcionado.", "G": "Verificar por que o computador está travando",
                "H": "Meu computador esta travando demais.", "I": "Camila Vitoria Lopes de Oliveira", "K": "DEMO0001",
                "L": "Dell Latitude 5440", "M": "Sebrae", "N": "Curitiba", "O": "PR", "P": "26/10/2026 12:42"}},
            {"numero": "UTIC-2026-1336", "cruzamento": {"status": "ambiguo", "candidatos": 2}, "linha": {
                "C": "UTIC-2026-1336", "E": "", "F": "Chamado encaminhado.", "G": "Instalar programa",
                "H": "Instalação para acessar o site do Banco do Brasil", "I": "Nicole Marin", "K": "", "L": "",
                "M": "Sebrae", "N": "", "O": "PR", "P": "23/10/2026 15:41"}},
        ],
    },
}


# Finalizar no SoftExpert: fictional state; nothing here reaches the real SoftExpert or SharePoint.
FINALIZAR_NUMERO = "UTIC-2026-1200"
FINALIZAR_SHAREPOINT = {
    "falhou": True, "motivo": "o SharePoint pediu login de novo", "copia_local": "data/state/sebrae_dashboard_pendente/Dashboard Operacional_SEBRAE (pendente 2026-10-28 1030).xlsx",
    "copia_sharepoint": False,
    "sugestoes": ["Confira o login do SharePoint no Chrome de automação (porta 9333) e use Tentar substituir de novo.",
                  "Antes de substituir, confira se ninguém alterou o original no SharePoint."],
}
finalizar_state = {}


def reset_finalizar(sharepoint_falha=False, outro_tecnico=False, aberto_softexpert=False):
    finalizar_state.clear()
    finalizar_state.update(descricao="", pdf=None, finalizacao=None, polls=0, rodando=False, acao="finalizar",
                           numeros=[], resultado=None, sharepoint=None, sharepoint_falha=sharepoint_falha,
                           ficha=None, manuais=None, encerramentos={},
                           # /__fixture_automacao?aberto_softexpert=1: a última leitura da fila (fictícia) ainda lista os chamados abertos (03/12/2026)
                           aberto_softexpert=aberto_softexpert,
                           # /__fixture_automacao?outro_tecnico=1: o finalizado da fixture vira "finalizado por outro técnico" (Desfazer finalização)
                           outro_tecnico="registrado" if outro_tecnico else "")


reset_finalizar()

# Conflitos de edição do Dashboard (F5): fictional cells, titles and requesters; /__fixture_automacao?conflitos=1 brings three (the 3rd accepts only SharePoint),
# /__fixture_conflitos reads the last POST. Like the real route, the POST needs the version the GET gave (409) and refuses "site" on c3 (422).
VERSAO_CONFLITOS = "versao-fixture-conflitos"
CONFLITOS_FIXTURE = [
    {"id": "c1", "tipo": "celula", "chamado": "UTIC-2026-9001", "coluna": "G", "sharepoint": "Título no SharePoint", "site": "Título no site", "aceita_site": True,
     "titulo": "Impressora do 2º andar sem toner", "solicitante": "Pessoa Fictícia Um"},
    {"id": "c2", "tipo": "linha_apagada", "chamado": "UTIC-2026-9002", "aceita_site": True,
     "titulo": "Notebook não liga", "solicitante": "Pessoa Fictícia Dois"},
    {"id": "c3", "tipo": "celula", "chamado": "linha:3", "coluna": "J", "sharepoint": "", "site": "INCIDENTE", "aceita_site": False,
     "titulo": "", "solicitante": ""},  # linha sem UTIC: o servidor não acha a linha e manda vazio
]
conflitos_state = {}


def reset_conflitos(ativo=False):
    conflitos_state.clear()
    conflitos_state.update(conflitos=[dict(item) for item in CONFLITOS_FIXTURE] if ativo else [], escolhas={}, post=None)


reset_conflitos()


# Ler chamados antigos (rotina `antigos`): fictional; the scenarios come from /__fixture_automacao?antigos=...
# "leitura" adds old tickets (one already read, one unread, one without UTIC); "conflito" makes the POST answer 409.
ANTIGOS_CENARIOS = ("", "leitura", "conflito")
ANTIGOS_VALORES = {"A": "", "B": "", "D": "EM ABERTO", "J": "", "R": "", "S": ""}
ANTIGOS_LEITURA_1210 = {
    "titulo": "Monitor sem imagem", "descricao": "O monitor da sala 3 ficou sem imagem.", "solicitante": "Bruna Alves Teixeira",
    "habilitada_em": "26/10/2026, 12:42:09", "atendimento": "Cabo HDMI trocado <b>hoje</b>.", "lido_em": "2026-10-28T10:30:00-03:00",
}
ANTIGOS_LEITURA_1211 = {
    "titulo": "Notebook não liga", "descricao": "O notebook não liga mesmo na tomada.", "solicitante": "Diego Martins Costa",
    "habilitada_em": "21/10/2026 14:02", "atendimento": "Aguardando retirada do equipamento.", "lido_em": "2026-10-28T10:40:00-03:00",
}
ANTIGOS_EXTRAS = [
    {"numero": "UTIC-2026-1210", "titulo": "", "chamado": "UTIC-2026-1210", "usuario": "", "automaticos": {}, "automaticos_sugeridos": {"G": "Monitor sem imagem", "I": "Bruna Alves Teixeira", "N": "Londrina"},  # G e I vazios: vêm da leitura
     "valores": dict(ANTIGOS_VALORES), "leitura_softexpert": ANTIGOS_LEITURA_1210},
    {"numero": "UTIC-2026-1211", "titulo": "", "chamado": "UTIC-2026-1211", "usuario": "", "automaticos": {}, "automaticos_sugeridos": {},
     "valores": dict(ANTIGOS_VALORES), "leitura_softexpert": None},
    {"numero": "linha:27", "titulo": "Impressora offline", "chamado": "Chamado antigo sem UTIC", "usuario": "Paulo Ribeiro", "automaticos": {},
     "automaticos_sugeridos": {}, "valores": dict(ANTIGOS_VALORES), "leitura_softexpert": None},
]
antigos_state = {}


def reset_antigos(cenario=""):
    antigos_state.clear()
    antigos_state.update(cenario=cenario if cenario in ANTIGOS_CENARIOS else "", rodando=False, polls=0, resultado=None, lido=False)


reset_antigos()


def antigos_resultado(concluido, lidos):
    return {"em": "2026-10-28T10:40:00-03:00", "concluido": concluido, "total": 1, "lidos": lidos, "falhas": {}, "sem_utic": 1, "ja_lidos": 1}


def antigos_consulta():
    """First poll: still running; second poll: finished (UTIC-2026-1211 read) and the runner is free again."""
    st = antigos_state
    if st["rodando"]:
        st["polls"] += 1
        if st["polls"] < 2:
            return {"em_andamento": True, "resultado": antigos_resultado(False, [])}
        st.update(rodando=False, lido=True, resultado=antigos_resultado(True, ["UTIC-2026-1211"]))
        globals()["automation_run"] = None
    return {"em_andamento": st["rodando"], "resultado": st["resultado"]}


SENHA_NUMERO, SENHA_FICTICIA = "UTIC-2026-1378", "Ficticia#2026"


def sebrae_novos_payload():
    dados = json.loads(json.dumps(SEBRAE_NOVOS_FIXTURE))
    if sebrae_state["scenario"] == "finalizado":
        dados["novos"]["ausentes_dashboard"].append(dict(SEBRAE_FINALIZADO_NO_DASHBOARD))
    for item in dados["novos"]["formulario"]:
        item["tem_credencial"] = item["numero"] == SENHA_NUMERO  # só o sinal; o valor vem de .../credenciais
    if antigos_state["cenario"] == "leitura":
        dados["importado"]["abertos"] += json.loads(json.dumps(ANTIGOS_EXTRAS))
        if antigos_state["lido"]:
            dados["importado"]["abertos"][2]["leitura_softexpert"] = ANTIGOS_LEITURA_1211
    for item in dados["importado"]["abertos"]:
        item.setdefault("leitura_softexpert", None)
        item.setdefault("abertura", "")  # a API real manda a coluna P (pode vir vazia) em todo aberto
        item["softexpert"] = {"descricao_finalizacao": finalizar_state["descricao"], "pdf": finalizar_state["pdf"],
                              "finalizacao": finalizar_state["finalizacao"]}
    if (finalizar_state["finalizacao"] or {}).get("status") == "ok":  # o servidor real lista todo `ok` em finalizados, mesmo antes da próxima importação
        pdf = finalizar_state["pdf"]
        dados["importado"]["finalizados"].insert(0, {
            "numero": FINALIZAR_NUMERO, "encerrado_em": finalizar_state["finalizacao"]["encerrado_em"], "em": finalizar_state["finalizacao"]["em"],
            "descricao": finalizar_state["descricao"], "ficha": finalizar_state["ficha"], "pdf": pdf["nome"] if pdf else None})
    if finalizar_state["outro_tecnico"] == "registrado":
        dados["importado"]["finalizados"][-1]["status"] = "finalizado_outro_tecnico"
    elif finalizar_state["outro_tecnico"] == "desfeito":  # como no servidor real, o desfeito sai de Finalizados
        dados["importado"]["finalizados"] = [f for f in dados["importado"]["finalizados"] if f["numero"] != "UTIC-2026-1100"]
    return dados


def iniciar_finalizar(acao, numeros, encerramentos=None):
    # encerramentos = {UTIC: "dd/MM/aaaa HH:mm"} digitado pelo usuário: como no servidor real, é o R gravado (nunca a hora da rotina)
    finalizar_state.update(rodando=True, polls=0, acao=acao, numeros=numeros, encerramentos=dict(encerramentos or {}))


def finalizar_consulta():
    """First poll: still running; second poll: finished (ok for the ticket, plus the SharePoint notice when requested)."""
    st = finalizar_state
    if st["rodando"]:
        st["polls"] += 1
        if st["polls"] < 2:
            return {"em_andamento": True, "resultado": {"acao": st["acao"], "em_andamento": True, "resultados": [], "pulados": []},
                    "sharepoint": st["sharepoint"]}
        st["rodando"] = False
        if st["acao"] == "reenviar_pendente":
            st["sharepoint"] = None
            st["resultado"] = {"acao": st["acao"], "iniciado_em": "2026-10-28T10:20:00-03:00", "em_andamento": False, "resultados": [], "pulados": []}
        else:
            resultados = [{"numero": n, "status": "ok", "em": "2026-10-28T10:10:00-03:00", "encerrado_em": st["encerramentos"].get(n, ""), "mensagem": ""}
                          for n in st["numeros"]]
            st["finalizacao"] = {"status": "ok", "em": "2026-10-28T10:10:00-03:00",
                                 "encerrado_em": st["encerramentos"].get(st["numeros"][0], "") if st["numeros"] else ""}
            st["resultado"] = {"acao": "finalizar", "iniciado_em": "2026-10-28T10:10:00-03:00", "em_andamento": False,
                               "resultados": resultados, "pulados": []}
            st["sharepoint"] = FINALIZAR_SHAREPOINT if st["sharepoint_falha"] else None
    return {"em_andamento": st["rodando"], "resultado": st["resultado"], "sharepoint": st["sharepoint"]}


# Histórico do Dashboard Sebrae: fictional entries, only counts and ticket numbers (never ticket text).
SEBRAE_HISTORICO_FIXTURE = [
    {"id": "h3", "seq": 3, "tipo": "busca", "em": "2026-10-28T10:05:00-03:00", "importacao_id": "h2", "ignorados": 36,
     "n_lidos": 2, "n_pendentes": 1, "n_erros": 1, "lidos": ["UTIC-2026-1378", "UTIC-2026-1336"],
     "pendentes": ["UTIC-2026-1387"], "erros": ["UTIC-2026-1457"]},
    {"id": "h2", "seq": 2, "tipo": "importacao", "em": "2026-10-28T10:00:00-03:00", "arquivo": "Dashboard Operacional_SEBRAE.xlsx",
     "sha256": "0123456789abcdef0123456789abcdef", "total": 331, "inicial": False, "n_adicionados": 2, "n_removidos": 0,
     "n_alterados": 1, "truncado": False, "repeticoes": 2, "ultima_repeticao_em": "2026-10-28T11:00:00-03:00",
     "adicionados": ["UTIC-2026-1378", "UTIC-2026-1336"], "removidos": [],
     "alterados": [{"numero": "UTIC-2026-1200", "de": "EM ABERTO", "para": "FINALIZADO", "encerramento": "27/10/2026 16:00"}]},
    {"id": "h1", "seq": 1, "tipo": "importacao", "em": "2026-10-27T09:00:00-03:00", "arquivo": "Dashboard Operacional_SEBRAE.xlsx",
     "sha256": "fedcba9876543210fedcba9876543210", "total": 329, "inicial": True, "n_adicionados": 329, "n_removidos": 0,
     "n_alterados": 0, "truncado": True, "repeticoes": 0, "ultima_repeticao_em": "",
     "adicionados": ["UTIC-2026-0001"], "removidos": [], "alterados": []},
]
_ARRAYS_HISTORICO = ("adicionados", "removidos", "alterados", "lidos", "pendentes", "erros")


def sebrae_historico_lista(tipo):
    itens = [e for e in SEBRAE_HISTORICO_FIXTURE if not tipo or e["tipo"] == tipo]
    return {
        "total": len(itens), "pagina": 1,
        "itens": [{k: v for k, v in e.items() if k not in _ARRAYS_HISTORICO} for e in itens],
        "importacoes": sum(e["tipo"] == "importacao" for e in SEBRAE_HISTORICO_FIXTURE),
        "buscas": sum(e["tipo"] == "busca" for e in SEBRAE_HISTORICO_FIXTURE),
    }


def sebrae_summary():
    scenario, ativo = sebrae_state["scenario"], sebrae_state["ativo"]
    pronta = scenario == "pronta"
    return {
        "agendamento": {
            "ativo": ativo and pronta, "pronta": pronta,
            "horario": "segunda a sexta, das 09h15 às 17h45, a cada 30 minutos", "fuso": "America/Sao_Paulo",
            "proxima_execucao": "2026-10-21T10:15:00-03:00" if ativo and pronta else None,
            "ultimo_disparo": {"horario": "2026-10-21T09:45:00-03:00", "resultado": "pulado: ocupada", "em": "2026-10-21T09:45:03-03:00"}
            if ativo and pronta else None,
            "aviso": "O computador precisa estar ligado e o servidor local da Simpress em execução.",
        },
        "ultima_execucao": None if scenario == "vazio" else SEBRAE_ULTIMA,
        "pendencias": [] if scenario == "vazio" else SEBRAE_PENDENCIAS,
        "login_necessario": scenario == "login",
    }


PNG_SIGNATURE = bytes([137, 80, 78, 71, 13, 10, 26, 10])


def fixture_capture_png(width=640, height=400):
    """Fictional failure screenshot (a login form mock-up) so the preview needs no files from data/."""
    rows = []
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            color = (241, 245, 249)
            if y < 36:
                color = (30, 41, 59)
            elif 120 <= y < 150 and 160 <= x < 480:
                color = (255, 255, 255) if y not in (120, 149) and x not in (160, 479) else (148, 163, 184)
            elif 170 <= y < 200 and 160 <= x < 480:
                color = (255, 255, 255) if y not in (170, 199) and x not in (160, 479) else (148, 163, 184)
            elif 230 <= y < 262 and 160 <= x < 320:
                color = (2, 132, 199)
            elif 290 <= y < 320 and 160 <= x < 480:
                color = (254, 226, 226)
            row += bytes(color)
        rows.append(bytes(row))

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (PNG_SIGNATURE + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b""))


FIXTURE_CAPTURE = fixture_capture_png()


def automation_state(offset=0):
    lines = SEBRAE_AUTOMATION_LINES if automation_run and automation_run["rotina"] == "sebrae" else AUTOMATION_LINES if automation_run else []
    start = offset if 0 <= offset <= len(lines) else 0
    latest = next((entry for entry in AUTOMATION_HISTORY if entry["rotina"] == "sebrae"), None) if automation_last_sebrae else (AUTOMATION_HISTORY[0] if AUTOMATION_HISTORY else None)
    return {
        "estado": "em_andamento" if automation_run else "livre",
        "rotina": automation_run["rotina"] if automation_run else "",
        "inicio": automation_run["inicio"] if automation_run else "",
        "origem": "site" if automation_run else "", "pid": 4242 if automation_run else None,
        "cancelamento_pedido": False,
        "aguardando_login": bool(automation_run) and not automation_dashboard, "aguardando_dashboard": bool(automation_run) and automation_dashboard, "login_origem": "Oracle" if automation_run else "",
        "log": {"arquivo": "fixture_sebrae.site.log" if automation_run and automation_run["rotina"] == "sebrae" else "fixture.site.log" if automation_run else "", "offset": len(lines),
                "linhas": lines[start:], "reiniciado": start != offset},
        "ultima": latest,
    }


# Cobertura (F10): the real /api/cobertura router over a temporary folder, synthetic data and a fixed date.
# /__fixture_cobertura?cenario=base|manutencao|ilegivel resets it; &historico=SERIE&cidade=X appends a sheet record.
COBERTURA = {"client": None, "dir": None, "sebrae": {}}
COBERTURA_HOJE = (2026, 11, 6)
COBERTURA_AGORA = "2026-11-06T09:00:00-03:00"


def cobertura_reset(cenario="base"):
    import shutil
    import tempfile
    from datetime import date

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from domains.coverage import Manutencao
    from routers.coverage import CoverageServices, create_coverage_router

    if COBERTURA["dir"]:
        shutil.rmtree(COBERTURA["dir"], ignore_errors=True)
    root = Path(tempfile.mkdtemp(prefix="simpress-cobertura-ui-"))
    state_dir = root / "data" / "state"
    state_dir.mkdir(parents=True)
    manutencao = Manutencao(ilegivel=cenario == "manutencao")
    router, _ = create_coverage_router(CoverageServices(
        state_file=lambda: state_dir / "operacao_cobertura.json",
        archive_file=lambda: state_dir / "operacao_cobertura_arquivados.json",
        transaction_root=lambda: root,
        hoje=lambda: date(*COBERTURA_HOJE),
        agora=lambda: COBERTURA_AGORA,
        manutencao=lambda: manutencao,
        cadastro=lambda: [{"serial": "SINT-001", "retirada_cidade": "Cidade A", "modelo": "EliteBook 640 G10", "tipo": "Notebook"},
                          {"serial": "SINT-002", "retirada_cidade": "Cidade B", "modelo": "ProDesk 400 G9", "tipo": "Micro Computador"}],
        history_file=lambda: state_dir / "historico_transferencias.json",
        cadastro_sebrae=lambda: COBERTURA["sebrae"],  # &sebrae=SERIE&valor=1|0 vira a série em Sebrae (some da visão) e desvira
    ))
    api = FastAPI()
    api.include_router(router)
    client = TestClient(api)
    COBERTURA.update(client=client, dir=str(root), sebrae={})
    # V1-V4: four slots in Cidade A; SINT-001 is local, SINT-002 needs a transfer, SINT-003 returns later, one is uncovered.
    client.post("/api/cobertura/demandas", json={"data": "2026-11-20", "cidade": "Cidade A", "quantidade": 4,
                                                  "perfil": "Padrão", "observacao": "Necessidade sintética"})
    client.post("/api/cobertura/disponibilidade", json={"serie": "SINT-001", "estado": "disponivel"})
    client.post("/api/cobertura/disponibilidade", json={"serie": "SINT-002", "estado": "disponivel"})
    client.post("/api/cobertura/devolucoes", json={"serie": "SINT-003", "data_prevista": "2026-11-15", "cidade": "Cidade A"})
    if cenario == "ilegivel":
        (state_dir / "operacao_cobertura.json").write_text("{ilegível", encoding="utf-8")
    return {"cenario": cenario}


def cobertura_historico(serie, cidade):
    arquivo = Path(COBERTURA["dir"]) / "data" / "state" / "historico_transferencias.json"
    registros = json.loads(arquivo.read_text(encoding="utf-8")) if arquivo.exists() else []
    registros.append({"id": f"hist-{len(registros) + 1}", "criado_em": "2026-11-06T10:00:00-03:00", "serial": serie,
                      "retirada_cidade": "Cidade B", "entrega_cidade": cidade, "entrega_contato": "Pessoa Sintética",
                      "entrega_obs": "", "payload": {"serial": serie}})
    arquivo.write_text(json.dumps(registros, ensure_ascii=False), encoding="utf-8")
    return {"historico": len(registros)}


def cobertura_proxy(handler, method, raw_path, body=None):
    if COBERTURA["client"] is None:
        cobertura_reset()
    if method == "GET":
        resposta = COBERTURA["client"].get(raw_path)
    else:
        resposta = COBERTURA["client"].post(raw_path, content=body or b"{}", headers={"Content-Type": "application/json"})
    handler.send(resposta.content, resposta.status_code)


# Lembretes: the real /api/lembretes router over a temporary file. /__fixture_lembretes resets it to an empty list;
# ?itens=N seeds N synthetic reminders. Every test that writes starts from this reset.
LEMBRETES = {"client": None, "dir": None}


def lembretes_reset(itens=0):
    import shutil
    import tempfile

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from routers.lembretes import create_lembretes_router

    if LEMBRETES["dir"]:
        shutil.rmtree(LEMBRETES["dir"], ignore_errors=True)
    root = Path(tempfile.mkdtemp(prefix="simpress-lembretes-ui-"))
    api = FastAPI()
    api.include_router(create_lembretes_router(root / "lembretes.json"))
    client = TestClient(api)
    LEMBRETES.update(client=client, dir=str(root))
    for numero in range(1, itens + 1):
        client.post("/api/lembretes", json={"descricao": f"Lembrete sintético {numero}"})
    return {"itens": itens}


# Lembretes agendados (sino): so numeros, como o `lembretes_agendados` real. Padrao = zero, para nao mudar o badge dos outros e2e.
# GET /__fixture_lembretes_agendados?estado=zero|atrasados|hoje|ambos|indisponivel escolhe o estado; /__fixture_lembretes volta ao padrao.
LEMBRETES_AGENDADOS = {
    "zero": {"total": 0, "atrasados": 0, "hoje": 0, "indisponivel": False},
    "atrasados": {"total": 2, "atrasados": 2, "hoje": 0, "indisponivel": False},
    "hoje": {"total": 1, "atrasados": 0, "hoje": 1, "indisponivel": False},
    "ambos": {"total": 3, "atrasados": 2, "hoje": 1, "indisponivel": False},
    "indisponivel": {"total": 0, "atrasados": 0, "hoje": 0, "indisponivel": True},
}
lembretes_agendados_estado = {"modo": "zero"}


def lembretes_proxy(handler, method, raw_path, body=None):
    if LEMBRETES["client"] is None:
        lembretes_reset()
    cabecalhos = {"Content-Type": "application/json"}
    resposta = LEMBRETES["client"].request(method, raw_path, content=body or None, headers=cabecalhos)
    if resposta.status_code == 204:
        handler.send(b"", 204)  # 204 has no body: Content-Length 0 is enough for fetch.
    else:
        handler.send(resposta.content, resposta.status_code)


# Assinatura do técnico nos PDFs dos Termos: SVG sintético (um traço), nunca a assinatura real de data/state.
FIXTURE_ASSINATURA_SVG = (
    b'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80" viewBox="0 0 200 80">'
    b'<path d="M10 60 C 40 10, 70 70, 100 40 S 160 20, 190 50" fill="none" stroke="#000" stroke-width="3"/></svg>'
)


class Handler(BaseHTTPRequestHandler):
    def send(self, body, status=200, content_type="application/json; charset=utf-8"):
        payload = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        if content_type.startswith("text/html"):
            self.send_header("Content-Security-Policy", CONTENT_SECURITY_POLICY)
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass  # Expected when testing cancelled searches.

    def do_GET(self):
        global base_freshness_state, panel_alerts_state, cockpit_comparison_enabled
        url = urlsplit(self.path)
        path = unquote(url.path)
        if path == "/" or path.startswith("/static/"):
            relative_path = (
                "index.html" if path == "/"
                else path.removeprefix("/static/")
            )
            target = (STATIC / relative_path).resolve()
            if not target.is_relative_to(STATIC) or not target.is_file():
                self.send({"detail": "Arquivo não encontrado"}, 404)
                return
            payload = versioned_html(STATIC).encode("utf-8") if path == "/" else target.read_bytes()
            content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            self.send(payload, content_type=content_type)
        elif path == "/api/relatorio-mensal/dados":
            month = parse_qs(url.query).get("mes", ["2026-10"])[0]
            self.send({
                "mes": {"key": month, "label": month, "parcial": month == "2026-10", "data_corte": "2026-10-25"},
                "gerado_em": "2026-10-25T09:00:00-03:00",
                "inventario": {"total": 1, "unidades": 1, "por_tipo": [["Notebook", 1]], "por_unidade": [["Curitiba", "Endereço fictício", 1]]},
                "comparacao": {"horario": "2026-10-20T09:00:00", "evento_id": DEMO_EVENT_ID, "atualizacoes_no_mes": 1, "contagens": {}, "linhas": []},
                "os": {"oracle": {"abertas": 1, "concluidas": 0, "pendentes": 1},
                       "simpress": {"abertas": 1, "concluidas": 0, "pendentes": 1}, "linhas": [], "dados_insuficientes": []},
            })
        elif path == "/api/relatorio-mensal/tendencias":
            dias = 90 if parse_qs(url.query).get("dias", ["30"])[0] == "90" else 30
            totais = [47, 46, 48, 44, 45, 43, 44, 42, 41]
            self.send({
                "dias": dias, "inicio": "2026-08-28" if dias == 90 else "2026-10-27", "data_corte": "2026-11-25",
                "tempo_medio_os": {"media_dias": 12.4, "encerradas": 38, "encerradas_sem_data": 2,
                                   "media_dias_anterior": 14.1 if dias == 30 else None, "encerradas_anterior": 30 if dias == 30 else 0},
                "sem_acesso_7_dias": {"pontos": [{"horario": f"2026-11-{16 + i:02d}T09:00:00", "data": f"2026-11-{16 + i:02d}", "total": total}
                                                 for i, total in enumerate(totais)],
                                      "historico_desde": "2026-11-16" if dias == 90 else "2026-10-20"},
            })
        elif path == "/api/stats":
            self.send({"total_equipamentos": 1, "total_unidades": 0, "exportacao_disponivel": False})
        elif path == "/api/painel":
            self.send(dashboard_payload())
        elif path == "/api/prontidao":
            self.send({"functions": {"consulta_equipamentos": {"available": True}}, "files": {}})
        elif path == "/__fixture_cockpit":
            cockpit_comparison_enabled = parse_qs(url.query).get("comparacao", ["0"])[0] == "1"
            self.send({"comparacao": cockpit_comparison_enabled})
        elif path == "/__fixture_base_desatualizada":
            requested = parse_qs(url.query).get("estado", ["atualizada"])[0]
            base_freshness_state = requested if requested in BASE_FRESHNESS else "atualizada"
            self.send({"estado": base_freshness_state})
        elif path == "/__fixture_alertas_painel":
            requested = parse_qs(url.query).get("estado", ["ocultos"])[0]
            panel_alerts_state = requested if requested in PANEL_ALERTS else "ocultos"
            self.send({"estado": panel_alerts_state})
        elif path == "/__fixture_backups":
            self.send(backups_reset(parse_qs(url.query).get("estado", ["padrao"])[0]))
        elif path == "/__fixture_automacao":
            AUTOMATION_HISTORY[:] = AUTOMATION_BASE_HISTORY
            count = int(parse_qs(url.query).get("quantidade", ["0"])[0])
            if count:
                AUTOMATION_HISTORY[:] = [
                    {**AUTOMATION_BASE_HISTORY[index % 2], "id": f"demo-{index}",
                     "inicio": f"2026-10-{20 if index < 8 else 19}T{23 - index:02d}:00:00-03:00"}
                    for index in range(min(count, 20))
                ]
                AUTOMATION_HISTORY.append(AUTOMATION_BASE_HISTORY[2])
            query = parse_qs(url.query)
            globals()["automation_run"] = None
            globals()["automation_dashboard"] = query.get("dashboard", ["0"])[0] == "1"
            globals()["automation_last_sebrae"] = query.get("ultimo_sebrae", ["0"])[0] == "1"
            rotina_ativa = query.get("run", [""])[0]
            if rotina_ativa in ("os", "inventarios", "usuarios", "ambas", "login", "sebrae", "dashboard", "enviar"):
                globals()["automation_run"] = {
                    "rotina": rotina_ativa,
                    "inicio": "2026-10-24T09:00:00-03:00",
                }
            reset_finalizar(query.get("sharepoint_falha", ["0"])[0] == "1", query.get("outro_tecnico", ["0"])[0] == "1",
                            query.get("aberto_softexpert", ["0"])[0] == "1")
            reset_conflitos(query.get("conflitos", ["0"])[0] == "1")
            reset_antigos(query.get("antigos", [""])[0])
            scenario = query.get("sebrae", ["padrao"])[0]
            sebrae_state.update(scenario=scenario if scenario in SEBRAE_SCENARIOS else "padrao", ativo=False)
            self.send({"estado": "livre"})
        elif path == "/api/sebrae/novos":
            self.send(sebrae_novos_payload())
        elif path.startswith("/api/sebrae/chamados/") and path.endswith("/credenciais"):  # senha fictícia, só no clique
            numero = unquote(path.split("/")[4])
            self.send({"numero": numero, "credenciais": [SENHA_FICTICIA] if numero == SENHA_NUMERO else []})
        elif path == "/api/sebrae/finalizar-softexpert":
            self.send(finalizar_consulta())
        elif path == "/api/sebrae/dashboard/conflitos":
            self.send({"conflitos": conflitos_state["conflitos"], "escolhas": conflitos_state["escolhas"], "criado_em": "", "versao_importacao": VERSAO_CONFLITOS})
        elif path == "/__fixture_conflitos":
            self.send({"post": conflitos_state["post"]})
        elif path == "/api/usuarios-entra/estado":
            # Synthetic "nothing imported" state: the Entra section and the Home load it on open.
            self.send({"updated_at": "", "users": 0})
        elif path == "/api/sebrae/observacoes":
            # Synthetic "no notes saved" state: the Sebrae dashboard reads the highlights from it.
            self.send({"observacoes": {}})
        elif path == "/api/sebrae/antigos/ler":
            self.send(antigos_consulta())
        elif path == "/api/sebrae/historico":
            self.send(sebrae_historico_lista(parse_qs(url.query).get("tipo", [""])[0]))
        elif path.startswith("/api/sebrae/historico/"):
            entrada = next((e for e in SEBRAE_HISTORICO_FIXTURE if e["id"] == path.rsplit("/", 1)[-1]), None)
            self.send(entrada or {"detail": "Entrada do histórico não encontrada."}, 200 if entrada else 404)
        elif path == "/api/automacao/sebrae/resumo":
            self.send(sebrae_summary())
        elif path == "/api/automacao/estado":
            offset = parse_qs(url.query).get("offset", ["0"])[0]
            self.send(automation_state(int(offset) if offset.isdigit() else 0))
        elif path == "/api/automacao/historico":
            query = parse_qs(url.query)
            entries = [entry for entry in AUTOMATION_HISTORY
                       if (not query.get("data_inicio") or entry["inicio"][:10] >= query["data_inicio"][0])
                       and (not query.get("data_fim") or entry["inicio"][:10] <= query["data_fim"][0])
                       and (not query.get("rotina") or entry["rotina"] == query["rotina"][0])
                       and (not query.get("ocultar_rotina") or entry["rotina"] != query["ocultar_rotina"][0])
                       and (not query.get("status") or entry["status"] == query["status"][0])]
            limit = max(1, min(int(query.get("limite", ["5"])[0]), 50))
            pages = max(1, (len(entries) + limit - 1) // limit)
            page = max(1, min(int(query.get("pagina", ["1"])[0]), pages))
            self.send({"execucoes": entries[(page - 1) * limit:page * limit], "total": len(entries),
                       "pagina": page, "paginas": pages, "limite": limit})
        elif path == "/api/automacao/historico/ultimas":
            self.send({"ultimas": {rotina: next((entry for entry in AUTOMATION_HISTORY if entry["rotina"] == rotina), None)
                                   for rotina in parse_qs(url.query).get("rotina", [])}})
        elif path.startswith("/api/automacao/capturas/"):
            self.send(FIXTURE_CAPTURE, content_type="image/png")
        elif path.startswith("/api/automacao/execucoes/") and path.endswith("/log"):
            identifier = path.split("/")[-2]
            entry = next((item for item in AUTOMATION_HISTORY if item["id"] == identifier), None)
            if entry is None:
                self.send({"detail": "Execução não encontrada."}, 404)
            else:
                limit = min(500, int(parse_qs(url.query).get("linhas", ["200"])[0]))
                self.send({"execucao": entry, "arquivo": entry["log"], "linhas":
                           [f"Histórico {identifier} · linha {i} <script>texto</script>" for i in range(600 - limit, 600)], "limitado": True})
        elif path == "/__fixture_state":
            self.send({"annotation": DEMO_ANNOTATION})
        elif path == "/api/unidades":
            self.send([])
        elif path == "/api/config/local/assinatura":
            self.send(FIXTURE_ASSINATURA)
        elif path == "/api/config/transferencia":
            self.send(origin_contact_config())
        elif path == "/api/config/cliente":
            self.send(client_config_state())
        elif path == "/api/config/representantes-regionais":
            self.send(regional_config(with_defaults=True))
        elif path == "/__fixture_representantes":
            regional_changes.clear()
            self.send({"ok": True})
        elif path == "/api/historico-comparacoes":
            events = [DEMO_EVENT, PREVIOUS_EVENT]
            if cockpit_comparison_enabled:
                events.insert(0, {key: value for key, value in COCKPIT_COMPARISON_EVENT.items() if key != "comparacao"})
            self.send({"eventos": events, "total": len(events)})
        elif path == "/api/operacoes/pendencias":
            item = json.loads(json.dumps(DEMO_EVENT["comparacao"]["apelidos_sem_atualizacao"][0]))
            item["anotacao"] = DEMO_ANNOTATION
            self.send({"evento": {"id": DEMO_EVENT_ID, "horario": DEMO_EVENT["horario"]},
                       "pendencias": [{"categoria": "apelidos_sem_atualizacao",
                                       "secao": "Linhas mantidas para conferência", "item": item}]})
        elif path == "/api/operacoes/evolucao":
            self.send({"anterior": {"id": PREVIOUS_EVENT_ID, "horario": PREVIOUS_EVENT["horario"]},
                       "atual": {"id": DEMO_EVENT_ID, "horario": DEMO_EVENT["horario"]},
                       "contagens": {"novos": 1, "continuam": 0, "resolvidos": 0},
                       "mudancas": {"novos": [{"categoria": "apelidos_sem_atualizacao",
                           "secao": "Linhas mantidas para conferência", "evento_id": DEMO_EVENT_ID,
                           "item": {**DEMO_EVENT["comparacao"]["apelidos_sem_atualizacao"][0], "anotacao": DEMO_ANNOTATION}}],
                           "continuam": [], "resolvidos": []}})
        elif path == "/api/operacoes/chamados":
            self.send(TICKET_REPORT)
        elif path == "/api/operacoes/chamados/evolucao":
            self.send({"contagens": {"novos": 0, "alterados": 1, "iguais": 0, "ausentes_arquivo": 0},
                       "mudancas": {"novos": [], "ausentes_arquivo": [],
                                    "alterados": [{"serie": "DEMO-SN-001", "campos": [{"campo": "Status Oracle"}]}]},
                       "aviso_ausentes": "Ausência na planilha não confirma resolução."})
        elif path == "/api/operacoes/chamados/exportar":
            self.send(b"PK fixture", 200, "application/octet-stream")
        elif path.startswith("/api/operacoes/chamados/linha-do-tempo/"):
            item_id = "demo-item"
            self.send({"serie": "DEMO-SN-001", "total": 2, "eventos": [
                {"snapshot_id": TICKET_REPORT["snapshot_id"], "item_id": item_id, "tipo": "Atualização",
                 "atualizado_em": "09/10/2026 09:00", "anotacao": TICKET_TIMELINE_NOTES.get(item_id, ""),
                 "mudancas": [{"campo": "Status Oracle", "anterior": "Aberto", "atual": "Gestão da Mesa de Operações"}]},
                {"snapshot_id": "20261002_090000", "item_id": item_id, "tipo": "Primeira importação",
                 "atualizado_em": "02/10/2026 09:00", "anotacao": "", "mudancas": []}]})
        elif path == "/api/operacoes/chamados/vinculos-os":
            self.send({"vinculos": list(FIXTURE_TICKET_OS_LINKS.values())})
        elif path == "/api/operacoes/chamados/observacoes":
            self.send({"observacoes": list(FIXTURE_OS_OBSERVACOES.values())})
        elif path == "/api/operacoes/chamados/marcas-finalizacao":
            self.send({"marcas": []})  # sem marcas por padrão; os e2e da marca usam page.route
        elif path == "/__ticket_import_state":
            self.send({"imports": ticket_import_count})
        elif path == f"/api/historico-comparacoes/{DEMO_EVENT_ID}":
            comparison = json.loads(json.dumps(DEMO_EVENT["comparacao"]))
            comparison["apelidos_sem_atualizacao"][0]["anotacao"] = DEMO_ANNOTATION
            event = {**DEMO_EVENT, "comparacao": comparison}
            self.send({"evento": event})
        elif path == f"/api/historico-comparacoes/{COCKPIT_COMPARISON_ID}":
            self.send({"evento": json.loads(json.dumps(COCKPIT_COMPARISON_EVENT))})
        elif path == f"/api/historico-comparacoes/{PREVIOUS_EVENT_ID}":
            self.send({"evento": {**PREVIOUS_EVENT, "comparacao": {}}})
        elif path == "/api/historico-alteracoes":
            self.send({"eventos": [], "total": 0})
        elif path.startswith("/api/equipamento/"):
            serial = path.rsplit("/", 1)[1].upper()
            time.sleep(2)
            if serial == "FALHA":
                self.send({"detail": "Falha simulada para teste de interface."}, 503)
            else:
                self.send({**EQUIPMENT, "serial": serial})
        elif path in ("/api/buscar", "/api/buscar-expandida"):
            params = parse_qs(url.query)
            time.sleep(2)
            if path == "/api/buscar-expandida" and params.get("listar_todos", [""])[0] == "true":
                equipment = {**EQUIPMENT, "usuarios_logados": "usuario.demo", "usuarios_logados_origem": "endpoint"}
                if params.get("usuario", [""])[0] == "sem":
                    equipment = None
                term = params.get("q", [""])[0].strip().lower()
                requested_serials = {value.strip().upper() for value in params.get("serie", []) if value.strip()}
                all_items = [equipment] if equipment and (not term or term in json.dumps(equipment, ensure_ascii=False).lower()) else []
                if requested_serials:
                    all_items = [item for item in all_items if item["serial"].upper() in requested_serials]
                offset = max(0, int(params.get("offset", ["0"])[0]))
                limit = max(1, min(int(params.get("limit", ["50"])[0]), 100))
                self.send({
                    "items": all_items[offset:offset + limit], "total": len(all_items),
                    "offset": offset, "limit": limit, "has_more": offset + limit < len(all_items),
                    "filters": {"categories": [], "cities": ["Curitiba"], "users": {"sem": 0, "com": 1}},
                })
                return
            # Fictional logged user, shown beside the hostname in the result row; "manual" and
            # "ambiguo" in the query show a manual user with its date and ambiguous Endpoint users.
            term = params.get("q", [""])[0].lower()
            item = {**EQUIPMENT, "usuarios_logados": "usuario.demo", "usuarios_logados_origem": "endpoint"}
            if "manual" in term:
                item.update(usuarios_logados_origem="manual", usuarios_logados_informado_em=FIXTURE_MANUAL_DATE)
            if "ambiguo" in term:
                item.update(usuarios_logados="", usuarios_logados_origem="",
                            usuarios_logados_candidatos=["usuario.a", "usuario.b"])
            if params.get("usuario", [""])[0] == "sem":
                # "Sem usuário" filter: a fictional equipment with neither an Endpoint nor a manual user.
                item = {**EQUIPMENT, "serial": "DEMO-SEM-USUARIO", "apelido": "PRNOTEDEMO02",
                        "usuarios_logados": "", "usuarios_logados_origem": ""}
            self.send({"items": [item], "total": 1, "has_more": False,
                       "filters": {"categories": [], "cities": [], "users": {"sem": 1, "com": 1}},
                       "query": params.get("q", [""])[0]})
        elif path == "/__fixture_cobertura":
            params = parse_qs(url.query)
            if "sebrae" in params:
                COBERTURA["sebrae"][params["sebrae"][0]] = params.get("valor", ["1"])[0] == "1"
                self.send({"sebrae": COBERTURA["sebrae"]})
            elif "historico" in params:
                self.send(cobertura_historico(params["historico"][0], params.get("cidade", ["Cidade A"])[0]))
            else:
                self.send(cobertura_reset(params.get("cenario", ["base"])[0]))
        elif path == "/api/cobertura" or path.startswith("/api/cobertura/"):
            cobertura_proxy(self, "GET", self.path)
        elif path == "/__fixture_lembretes_agendados":
            modo = parse_qs(url.query).get("estado", ["zero"])[0]
            lembretes_agendados_estado["modo"] = modo if modo in LEMBRETES_AGENDADOS else "zero"
            self.send({"estado": lembretes_agendados_estado["modo"]})
        elif path == "/__fixture_lembretes":
            lembretes_agendados_estado["modo"] = "zero"
            self.send(lembretes_reset(int(parse_qs(url.query).get("itens", ["0"])[0])))
        elif path == "/api/lembretes":
            lembretes_proxy(self, "GET", self.path)
        elif path == "/api/assinatura-tecnico":
            self.send(FIXTURE_ASSINATURA_SVG, content_type="image/svg+xml")
        elif path == "/api/endpoint/powershell/codigos":
            # The Home PowerShell form is always visible and loads the ready-made codes on the first selection.
            self.send({"codigos": [{"id": "demo", "titulo": "Listar serviços", "modo": "sistema", "comando": "Get-Service"}]})
        else:
            self.send({"detail": "Endpoint de teste não encontrado"}, 404)

    def do_PUT(self):
        global DEMO_ANNOTATION
        path = urlsplit(self.path).path
        if path == "/api/config/local/assinatura":
            size = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(size) or b"{}")
            nome = str(payload.get("nome") or "").strip()
            if payload.get("origem") not in ("fonte", "imagem") or len(nome) > 60 or (payload["origem"] == "fonte" and not nome):
                self.send({"detail": "Assinatura inválida."}, 422)
            else:
                FIXTURE_ASSINATURA.update({"origem": payload["origem"], "nome": nome, "fonte": payload.get("fonte") or FIXTURE_ASSINATURA["fonte"]})
                self.send(FIXTURE_ASSINATURA)
            return
        if path == "/api/operacoes/chamados/observacoes":
            size = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(size) or b"{}")
            key = ("".join(ch for ch in str(payload.get("serie") or "").upper() if ch.isalnum()),
                   "".join(str(payload.get("os") or "").upper().split()))
            item = {"serie": payload.get("serie"), "os": payload.get("os"),
                    "observacao": str(payload.get("observacao") or "").strip(), "atualizado_em": "2026-10-20T09:00:00-03:00"}
            if item["observacao"]:
                FIXTURE_OS_OBSERVACOES[key] = item
            else:
                FIXTURE_OS_OBSERVACOES.pop(key, None)
            self.send(item)
            return
        if path == "/api/operacoes/chamados/vinculos-os":
            size = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(size) or b"{}")
            key = (payload.get("fonte"), str(payload.get("serie") or "").upper(),
                   "".join(str(payload.get("os") or "").upper().split()))
            if payload.get("numero"):
                vinculo = {**payload, "chamado": f"UTIC-{payload['ano']}-{payload['numero']}"}
                FIXTURE_TICKET_OS_LINKS[key] = vinculo
            else:
                vinculo = FIXTURE_TICKET_OS_LINKS.pop(key, None)
            self.send({"vinculo": vinculo})
            return
        if path == f"/api/sebrae/chamados/{FINALIZAR_NUMERO}/finalizacao":
            size = int(self.headers.get("Content-Length", "0"))
            finalizar_state["descricao"] = str(json.loads(self.rfile.read(size) or b"{}").get("descricao_finalizacao", ""))[:4000]
            self.send({"numero": FINALIZAR_NUMERO, "descricao_finalizacao": finalizar_state["descricao"],
                       "pdf": finalizar_state["pdf"], "finalizacao": finalizar_state["finalizacao"]})
            return
        if path.startswith("/api/sebrae/chamados/") and path.endswith("/descricao"):  # lápis do bloco Descrição: só ecoa, sem guardar
            size = int(self.headers.get("Content-Length", "0"))
            texto = str(json.loads(self.rfile.read(size) or b"{}").get("descricao", ""))[:4000].strip()
            self.send({"numero": path.split("/")[-2], "descricao": texto or "O monitor da sala 3 ficou sem imagem.", "descricao_editada": texto})
            return
        if path == f"/api/sebrae/chamados/{FINALIZAR_NUMERO}/ficha":
            size = int(self.headers.get("Content-Length", "0"))
            finalizar_state["ficha"] = json.loads(self.rfile.read(size) or b"{}").get("ficha")
            self.send({"numero": FINALIZAR_NUMERO})
            return
        if path == "/api/automacao/sebrae/agendamento":
            size = int(self.headers.get("Content-Length", "0"))
            ativo = bool(json.loads(self.rfile.read(size) or b"{}").get("ativo"))
            if ativo and sebrae_state["scenario"] != "pronta":
                self.send({"detail": "A sincronização ainda não está completa (leitura do SoftExpert e gravação no Dashboard). "
                                     "O agendamento só pode ser ativado depois da execução controlada."}, 409)
            else:
                sebrae_state["ativo"] = ativo
                self.send(sebrae_summary())
            return
        if path.startswith("/api/config/representantes-regionais/"):
            size = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(size) or b"{}")
            if not re.fullmatch(r"\d{2}:\d{2}:\d{2} às \d{2}:\d{2}:\d{2}", str(payload.get("horario", ""))):
                self.send(regional_error("Informe o expediente no formato 08:00:00 às 18:00:00."), 422)
            elif payload.get("email") and "@" not in payload["email"]:
                self.send(regional_error("Informe um e-mail válido."), 422)
            else:
                regional_changes[unquote(path.rsplit("/", 1)[-1])] = {key: str(payload.get(key, "")) for key in REGIONAL_FIELDS}
                self.send(regional_config())
            return
        if path == "/api/config/cliente":
            size = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(size) or b"{}")
            if not all(str(payload.get(key) or "").strip() for key in ("contrato", "cnpj_faturamento")):
                self.send({"detail": 'Preencha o campo "Contrato" dos dados do cliente.'}, 422)
                return
            client_config.update({key: str(payload[key]).strip() for key in ("contrato", "cnpj_faturamento")})
            if payload.get("series_sebrae_fora") is not None:
                client_config["series_sebrae_fora"] = [str(item) for item in payload["series_sebrae_fora"]]
            self.send(client_config_state())
            return
        if path == "/api/config/transferencia/contato-origem":
            size = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(size) or b"{}")
            if not all(str(payload.get(key) or "").strip() for key in DEFAULT_ORIGIN_CONTACT):
                self.send({"detail": 'Preencha o campo "Nome" do contato de origem.'}, 422)
                return
            origin_contact.update({key: str(payload[key]).strip() for key in DEFAULT_ORIGIN_CONTACT})
            self.send(origin_contact_config())
            return
        if path.startswith("/api/operacoes/chamados/linha-do-tempo/"):
            size = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(size) or b"{}")
            TICKET_TIMELINE_NOTES[path.rsplit("/", 1)[-1]] = str(payload.get("anotacao") or "")[:2000]
            self.send({"sucesso": True, "sincronizacao": "sincronizada",
                       "anotacao_revisoes": [payload["revisao_id"]] if payload.get("revisao_id") else []})
            return
        if path != f"/api/historico-comparacoes/{DEMO_EVENT_ID}/anotacoes/{DEMO_ANNOTATION_ID}":
            self.send({"detail": "Endpoint de teste não encontrado"}, 404)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(size))
            annotation = payload.get("anotacao")
            if not isinstance(annotation, str) or len(annotation) > 2000:
                self.send({"detail": "Anotação inválida"}, 422)
                return
            DEMO_ANNOTATION = annotation
            self.send({"sucesso": True, "sincronizacao": "sincronizada",
                       "anotacao_revisoes": [payload["revisao_id"]] if payload.get("revisao_id") else []})
        except (ValueError, json.JSONDecodeError):
            self.send({"detail": "JSON inválido"}, 400)

    def do_PATCH(self):
        if urlsplit(self.path).path.startswith("/api/lembretes/"):
            lembretes_proxy(self, "PATCH", self.path, self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        else:
            self.send({"detail": "Endpoint de teste não encontrado"}, 404)

    def do_DELETE(self):
        if urlsplit(self.path).path.startswith("/api/lembretes/"):
            lembretes_proxy(self, "DELETE", self.path)
        elif urlsplit(self.path).path.startswith("/api/config/representantes-regionais/"):
            if regional_changes.pop(unquote(urlsplit(self.path).path.rsplit("/", 1)[-1]), None) is None:
                self.send({"detail": "Esta cidade não tem alteração salva."}, 404)
            else:
                self.send(regional_config())
        elif urlsplit(self.path).path == f"/api/sebrae/chamados/{FINALIZAR_NUMERO}/anexo":
            finalizar_state["pdf"] = None
            self.send({"numero": FINALIZAR_NUMERO, "pdf": None})
        elif urlsplit(self.path).path == "/api/operacoes/chamados/historico/antigas":
            del TICKET_REPORT["historico"][1:]
            self.send({"removidas": 1})
        else:
            self.send({"detail": "Endpoint de teste não encontrado"}, 404)

    def do_POST(self):
        global ticket_import_count
        path = urlsplit(self.path).path
        if path in ("/api/backups-regionais/confirmar", "/api/backups-regionais/desfazer", "/api/backups-regionais/manter", "/api/backups-regionais/excluir"):
            size = int(self.headers.get("Content-Length", "0"))
            try:
                corpo = json.loads(self.rfile.read(size) or b"{}")
            except json.JSONDecodeError:
                corpo = None
            if not isinstance(corpo, dict) or not corpo.get("serie") or not corpo.get("cidade"):
                self.send({"detail": {"codigo": "corpo_invalido", "mensagem": "Informe série e cidade."}}, 422)
            else:
                status, resposta = backups_acao(path.rsplit("/", 1)[-1], corpo)
                self.send(resposta, status)
            return
        if path.startswith("/api/cobertura/"):
            size = int(self.headers.get("Content-Length", "0"))
            cobertura_proxy(self, "POST", self.path, self.rfile.read(size))
            return
        if path in ("/api/lembretes", "/api/lembretes/reagendar-atrasados"):
            lembretes_proxy(self, "POST", self.path, self.rfile.read(int(self.headers.get("Content-Length", "0"))))
            return
        if path == "/api/operacoes/chamados/exportar":
            self.rfile.read(int(self.headers.get("Content-Length", "0")))
            self.send(b"PK fixture", 200, "application/octet-stream")
            return
        if path == f"/api/sebrae/chamados/{FINALIZAR_NUMERO}/anexo":
            size = int(self.headers.get("Content-Length", "0"))
            corpo = self.rfile.read(size)
            nome = re.search(rb'filename="([^"]+)"', corpo)
            finalizar_state["pdf"] = {"nome": nome.group(1).decode() if nome else "anexo.pdf", "tamanho": len(corpo)}
            self.send({"numero": FINALIZAR_NUMERO, "pdf": finalizar_state["pdf"]})
            return
        if path == "/api/sebrae/finalizacao/desfazer-outro-tecnico":
            size = int(self.headers.get("Content-Length", "0"))
            corpo = json.loads(self.rfile.read(size) or b"{}")
            if corpo.get("confirmado") is not True:
                self.send({"detail": "Confirme para desfazer a finalização."}, 422)
            elif finalizar_state["outro_tecnico"] != "registrado" or corpo.get("numero") != "UTIC-2026-1100":
                self.send({"detail": "Só a finalização registrada como feita por outro técnico pode ser desfeita."}, 422)
            else:
                finalizar_state["outro_tecnico"] = "desfeito"
                self.send({"numero": "UTIC-2026-1100", "desfeito": True})
            return
        if path == "/api/sebrae/finalizar-softexpert":
            size = int(self.headers.get("Content-Length", "0"))
            corpo = json.loads(self.rfile.read(size) or b"{}")
            numero = corpo.get("numero")
            encerramento = str(corpo.get("encerramento") or "").strip()
            finalizar_state["manuais"] = {"chamados": corpo.get("chamados") or [], "edicoes": corpo.get("edicoes") or []}
            if not corpo.get("confirmado"):
                self.send({"detail": "Confirme a finalização no SoftExpert antes de enviar."}, 422)
            elif not finalizar_state["descricao"].strip():
                self.send({"detail": "Preencha a descrição para finalizar o chamado."}, 422)
            elif not encerramento:  # mesma frase do servidor (regra de 24/11/2026)
                self.send({"detail": f"Informe a DT ENCERRAMENTO (coluna R) do chamado {numero} antes de finalizar."}, 422)
            elif finalizar_state["rodando"]:
                self.send({"detail": "Já há uma finalização em andamento."}, 409)
            else:
                iniciar_finalizar("finalizar", [numero], {numero: encerramento})
                self.send({"iniciado": True, "numeros": [numero]}, 202)
            return
        if path == "/api/sebrae/antigos/ler":
            self.rfile.read(int(self.headers.get("Content-Length", "0")))  # corpo opcional {numero} ("Conferir este chamado")
            if antigos_state["cenario"] == "conflito" or automation_run or antigos_state["rodando"]:
                self.send({"detail": "Já há uma rotina em andamento: Rotina de OS desde 08:00. Aguarde terminar ou cancele."}, 409)
            else:
                antigos_state.update(rodando=True, polls=0)
                globals()["automation_run"] = {"rotina": "antigos", "inicio": "2026-10-28T10:40:00-03:00"}
                self.send({"iniciado": True}, 202)
            return
        if path == "/api/sebrae/dashboard/conflitos":
            size = int(self.headers.get("Content-Length", "0"))
            corpo = json.loads(self.rfile.read(size) or b"{}")
            ids = {item["id"] for item in conflitos_state["conflitos"]}
            so_sharepoint = {item["id"] for item in conflitos_state["conflitos"] if item.get("aceita_site") is False}
            escolhas = corpo.get("escolhas") or {}
            if corpo.get("versao_importacao") != VERSAO_CONFLITOS:
                self.send({"detail": "O Dashboard foi reimportado ou a tela está desatualizada. Recarregue e confira os campos antes de atualizar ou finalizar. Nada foi gravado ou finalizado."}, 409)
            elif not ids or not set(escolhas) <= ids:
                self.send({"detail": "Há escolha para um conflito que não existe mais; recarregue a lista."}, 422)
            elif any(valor == "site" and chave in so_sharepoint for chave, valor in escolhas.items()):
                self.send({"detail": "Esse conflito só pode manter o valor do SharePoint."}, 422)
            else:
                # Como o servidor ao concluir o envio: a lista esvazia e as escolhas ficam gravadas.
                conflitos_state.update(post=corpo, conflitos=[], escolhas=corpo["escolhas"])
                self.send({"escolhas": corpo["escolhas"], "enviar": {"iniciado": corpo.get("enviar") is True, "motivo": ""}})
            return
        if path == "/api/sebrae/dashboard/pendente/reenviar":
            if not finalizar_state["sharepoint"]:
                self.send({"detail": "Não há cópia pendente para reenviar."}, 422)
            else:
                iniciar_finalizar("reenviar_pendente", [])
                self.send({"iniciado": True}, 202)
            return
        if path == "/api/sebrae/dashboard/atualizar":
            size = int(self.headers.get("Content-Length", "0"))
            corpo = json.loads(self.rfile.read(size) or b"{}")
            finalizando = [c["numero"] for c in corpo.get("edicoes") or [] if c.get("D") == "FINALIZADO"]
            com_descricao = bool(finalizar_state["descricao"].strip())
            # Como domains/sebrae_fila_aberta.py: o FINALIZADO que não vai à rotina fechar, com o chamado ainda aberto na última leitura, é 409
            # antes de qualquer gravação, salvo forcar_finalizacao (clique em "Forçar finalização"). Hora da leitura fictícia.
            vai_a_fechar = com_descricao and corpo.get("finalizar_softexpert") is True
            if finalizar_state["aberto_softexpert"] and finalizando and not vai_a_fechar and corpo.get("forcar_finalizacao") is not True:
                self.send({"detail": {
                    "codigo": "chamado_aberto_softexpert", "numeros": finalizando, "fila_lida_em": "2026-10-28T09:15:00-03:00",
                    "fila_lida_em_texto": "28/10/2026 09:15",
                    "msg": "Chamado ainda aberto no SoftExpert na última leitura (28/10/2026 09:15). Leia a fila de novo ou force a finalização no Dashboard.",
                }}, 409)
                return
            if finalizando and com_descricao and corpo.get("finalizar_softexpert") is True:
                iniciar_finalizar("finalizar", finalizando, {c["numero"]: c.get("R", "") for c in corpo.get("edicoes") or [] if c.get("D") == "FINALIZADO"})
                fechar = {"iniciado": True, "motivo": "", "numeros": finalizando, "pulados": []}
            elif finalizando and com_descricao:
                fechar = {"iniciado": False, "motivo": "finalização no SoftExpert não confirmada", "numeros": [], "pulados": []}
            else:
                fechar = {"iniciado": False, "motivo": "nenhum chamado com descrição para finalizar", "numeros": [],
                          "pulados": [{"numero": n, "motivo": "sem_descricao"} for n in finalizando]}
            # Como o servidor: a rotina enviar só começa quando o front pediu e a fechar (que já envia) não rodou.
            if fechar["iniciado"]:
                enviar = {"iniciado": False, "motivo": "a rotina fechar já envia ao SharePoint"}
            elif corpo.get("finalizar_softexpert") is True and corpo.get("enviar_sharepoint"):
                enviar = {"iniciado": False, "motivo": "nenhum chamado foi finalizado no SoftExpert"}
            else:
                enviar = {"iniciado": bool(corpo.get("enviar_sharepoint")), "motivo": ""}
            linhas = [{"numero": c["numero"], "linha": 340 + i, "tipo": "novo", "celulas": ["A", "C", "D"]}
                      for i, c in enumerate(corpo.get("chamados") or [])]
            linhas += [{"numero": c["numero"], "linha": 12, "tipo": "alterado", "celulas": sorted(set(c) - {"numero"})}
                       for c in corpo.get("edicoes") or []]
            self.send({"arquivo": "Dashboard Operacional_SEBRAE.xlsx",
                       "base": {"arquivo": "Dashboard Operacional_SEBRAE.xlsx", "importado_em": "2026-10-28T10:00:00-03:00"},
                       "linhas": linhas, "conteudo_base64": "UEsDBA==", "fechar": fechar, "enviar": enviar})
            return
        if path == "/api/sebrae/dashboard":
            size = int(self.headers.get("Content-Length", "0"))
            self.rfile.read(size)
            self.send(sebrae_novos_payload())
            return
        if path in ("/api/equipamentos/usuarios-logados", "/api/equipamento/atualizar-usuario"):
            size = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(size) or b"{}")
            if path.endswith("usuarios-logados"):
                self.send({"usuarios": {
                    serie: {"usuario": FIXTURE_MANUAL_USERS.get(serie, ""),
                            "origem": "manual" if FIXTURE_MANUAL_USERS.get(serie) else "",
                            "serial_cadastro": serie,
                            "informado_em": FIXTURE_MANUAL_DATES.get(serie, "") if FIXTURE_MANUAL_USERS.get(serie) else "",
                            "candidatos": FIXTURE_AMBIGUOUS_USERS.get(serie, []),
                            "hostname": "" if serie in FIXTURE_AMBIGUOUS_USERS else "PRNOTEDEMO01",
                            "hostname_ambiguo": serie in FIXTURE_AMBIGUOUS_USERS,
                            "hostname_candidatos": (["PRNOTEDEMO-A", "PRNOTEDEMO-B"]
                                                     if serie in FIXTURE_AMBIGUOUS_USERS else [])}
                    for serie in body.get("series", [])
                }})
            else:
                FIXTURE_MANUAL_USERS[body["serial"]] = body.get("usuario", "")
                FIXTURE_MANUAL_DATES[body["serial"]] = FIXTURE_MANUAL_DATE
                self.send({"sucesso": True, "equipamento": {
                    "serial": body["serial"], "usuarios_logados": body.get("usuario", ""),
                    "usuarios_logados_origem": "manual" if body.get("usuario") else "",
                    "usuarios_logados_informado_em": FIXTURE_MANUAL_DATE if body.get("usuario") else "",
                    "usuarios_logados_candidatos": FIXTURE_AMBIGUOUS_USERS.get(body["serial"], []),
                }})
            return
        if path == "/api/automacao/executar":
            size = int(self.headers.get("Content-Length", "0"))
            rotina = json.loads(self.rfile.read(size) or b"{}").get("rotina")
            if rotina not in ("os", "inventarios", "usuarios", "ambas", "login", "sebrae"):
                self.send({"detail": "Rotina inválida."}, 422)
            elif automation_run:
                self.send({"detail": "Já há uma rotina em andamento: Rotina de OS desde 08:00. Aguarde terminar ou cancele."}, 409)
            else:
                globals()["automation_run"] = {"rotina": rotina, "inicio": "2026-10-20T08:00:00-03:00"}
                self.send(automation_state(), 202)
            return
        if path == "/api/automacao/cancelar":
            if finalizar_state["rodando"]:  # a rotina fechar roda no mesmo runner da tela Automação
                finalizar_state.update(rodando=False, resultado={
                    "acao": finalizar_state["acao"], "iniciado_em": "2026-10-28T10:15:00-03:00", "em_andamento": False,
                    "cancelado": True, "resultados": [], "pulados": []})
                self.send({"metodo": "processo", "mensagem": "Rotina encerrada. O Chrome de automação continua aberto.", "estado": automation_state()}, 202)
                return
            if antigos_state["rodando"]:  # a rotina antigos também roda no runner da tela Automação; cancelar mantém o que já foi lido
                antigos_state.update(rodando=False, resultado=antigos_resultado(False, []))
            if not automation_run:
                self.send({"detail": "Nenhuma rotina em andamento para cancelar."}, 409)
                return
            AUTOMATION_HISTORY.insert(0, {
                "id": "20261020_080000_fixture", "rotina": automation_run["rotina"], "origem": "site",
                "inicio": automation_run["inicio"], "fim": "2026-10-20T08:01:00-03:00", "status": "cancelado",
                "codigo": 1, "mensagem": "", "lotes": [], "capturas": [], "log": "fixture.site.log"})
            globals()["automation_run"] = None
            self.send({"metodo": "processo", "mensagem": "Rotina encerrada. O Chrome de automação continua aberto.",
                       "estado": automation_state()}, 202)
            return
        if path != "/api/operacoes/chamados/importar":
            self.send({"detail": "Endpoint de teste não encontrado"}, 404)
            return
        size = int(self.headers.get("Content-Length", "0"))
        self.rfile.read(size)
        ticket_import_count += 1
        self.send(TICKET_REPORT)


class UIFixtureServer(ThreadingHTTPServer):
    # The module graph arrives in a burst. The default queue of five connections
    # drops imports when Windows CI is slower to accept them, preventing startup.
    request_queue_size = 128


if __name__ == "__main__":
    port = int(os.environ.get("SIMPRESS_UI_FIXTURE_PORT", "8765"))
    print(f"UI fixture: http://127.0.0.1:{port}/ — LENTO / FALHA", flush=True)
    UIFixtureServer(("127.0.0.1", port), Handler).serve_forever()
