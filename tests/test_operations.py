"""Tests for the operational history and ticket workflows."""

from io import BytesIO
from datetime import date, timedelta
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import openpyxl
from pydantic import ValidationError
from openpyxl.utils import column_index_from_string
from openpyxl import Workbook
from starlette.datastructures import UploadFile

from domains.history_insights import compare_updates, latest_update, pending_rows
from domains.monthly_report import ReportMonth, tickets_section
from domains.ticket_reconciliation import ORACLE_FIELDS, TicketWorkbookError, _source_table
from domains.sebrae_vinculos import vinculos_derivados
from domains.ticket_reporting import annotate_ticket_os_signals, build_ticket_workbook
from core.errors import DomainBusyError, DomainValidationError
from domains.os_marcas_finalizacao import FontesMarcas
from routers.operations import OsMarcaPayload, TicketExportPayload, TicketOsLinkPayload, TicketTimelineAnnotationPayload, create_operations_router

PROJECT_ROOT = Path(__file__).resolve().parents[1]


def route_handler(router, path, method):
    return next(
        route.endpoint for route in router.routes
        if getattr(route, "path", None) == path and method in getattr(route, "methods", set())
    )


class HistoryInsightTests(unittest.TestCase):
    def test_pending_center_uses_latest_update_and_keeps_annotation_identity(self):
        old = {"id": "old", "horario": "2026-01-01", "comparacao": {"sem_acesso_7_dias": []}}
        current = {
            "id": "current", "horario": "2026-02-01", "comparacao": {
                "sem_acesso_7_dias": [{"serie": "ABC-1", "anotacao_id": "row-1", "anotacao": "Ver chamado"}],
                "divergencias_local": [{"serie": "XYZ-2"}],
            },
        }
        restoration = {"id": "restore", "horario": "2026-03-01", "tipo": "restauracao", "comparacao": {}}

        self.assertEqual(latest_update([old, current, restoration]), current)
        rows = pending_rows(current)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["item"]["anotacao_id"], "row-1")
        self.assertEqual(rows[0]["item"]["anotacao"], "Ver chamado")

    def test_update_evolution_labels_new_continued_and_resolved_rows(self):
        previous = {"id": "before", "horario": "2026-01-01", "comparacao": {
            "divergencias_local": [{"serie": "A-1"}, {"serie": "B-2"}],
        }}
        current = {"id": "after", "horario": "2026-02-01", "comparacao": {
            "divergencias_local": [{"serie": "A1"}, {"serie": "C-3"}],
        }}

        result = compare_updates(previous, current)
        self.assertEqual(result["contagens"], {"novos": 1, "continuam": 1, "resolvidos": 1})
        self.assertEqual(result["mudancas"]["novos"][0]["evento_id"], "after")
        self.assertEqual(result["mudancas"]["resolvidos"][0]["evento_id"], "before")

    def test_operational_read_routes_serve_pending_and_evolution_views(self):
        history = [
            {"id": "before", "horario": "2026-01-01", "comparacao": {"divergencias_local": [{"serie": "A-1"}]}},
            {"id": "after", "horario": "2026-02-01", "comparacao": {
                "divergencias_local": [{"serie": "A1", "anotacao_id": "note-1"}],
                "sem_acesso_7_dias": [{"serie": "B-2", "computador": "PRNOTE2", "anotacao_id": "note-2"}],
            }},
            {"id": "restore", "horario": "2026-03-01", "tipo": "restauracao", "comparacao": {}},
        ]
        router = create_operations_router(
            load_comparison_history=lambda: history,
            comparison_history_for_display=lambda event: event,
            ticket_report_path=lambda: Path(tempfile.gettempdir()) / "simpress-unused-tickets.json",
            transaction_root=lambda: Path(tempfile.gettempdir()),
        )

        pending = route_handler(router, "/api/operacoes/pendencias", "GET")()
        evolution = route_handler(router, "/api/operacoes/evolucao", "GET")(anterior="before", atual="after")

        self.assertEqual(pending["evento"]["id"], "after")
        self.assertEqual(len(pending["pendencias"]), 2)
        self.assertEqual(evolution["contagens"], {"novos": 1, "continuam": 1, "resolvidos": 0})


class TicketOsLinkRouteTests(unittest.TestCase):
    def test_manual_ticket_number_accepts_only_the_numeric_suffix(self):
        payload = TicketOsLinkPayload(
            fonte="oracle", serie="SN-1", os="7285070", ano=2026, numero="1116",
        )
        self.assertEqual(payload.numero, "1116")
        with self.assertRaises(ValidationError):
            TicketOsLinkPayload(
                fonte="oracle", serie="SN-1", os="7285070", ano=2026, numero="UTIC-2026-1116",
            )

    def test_manual_ticket_links_are_persisted_by_source_serial_and_order(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            root = Path(directory)
            link_path = root / "data" / "state" / "os_chamados_vinculos.json"

            def make_router():
                return create_operations_router(
                    load_comparison_history=lambda: [],
                    comparison_history_for_display=lambda event: event,
                    ticket_report_path=lambda: root / "tickets.json",
                    transaction_root=lambda: root,
                    ticket_os_links_file=lambda: link_path,
                )

            get_links = route_handler(make_router(), "/api/operacoes/chamados/vinculos-os", "GET")
            save_link = route_handler(make_router(), "/api/operacoes/chamados/vinculos-os", "PUT")
            self.assertEqual(get_links(), {"vinculos": []})

            simpress_link = TicketOsLinkPayload(
                fonte="simpress", serie="SN-1", os="7285070", ano=2026, numero="1116",
            )
            oracle_link = TicketOsLinkPayload(
                fonte="oracle", serie="SN-1", os="7285070", ano=2026, numero="1117",
            )
            self.assertEqual(save_link(simpress_link)["vinculo"]["chamado"], "UTIC-2026-1116")
            self.assertEqual(save_link(oracle_link)["vinculo"]["chamado"], "UTIC-2026-1117")

            # A new route instance still reads the local state, and source keeps same-number OS entries distinct.
            persisted = route_handler(make_router(), "/api/operacoes/chamados/vinculos-os", "GET")()
            self.assertEqual({item["fonte"]: item["chamado"] for item in persisted["vinculos"]}, {
                "simpress": "UTIC-2026-1116", "oracle": "UTIC-2026-1117",
            })

            save_link(TicketOsLinkPayload(
                fonte="simpress", serie="SN-1", os="7285070", ano=2027, numero="42",
            ))
            self.assertEqual(route_handler(make_router(), "/api/operacoes/chamados/vinculos-os", "GET")()["vinculos"][0]["chamado"], "UTIC-2027-42")
            save_link(TicketOsLinkPayload(
                fonte="simpress", serie="SN-1", os="7285070", ano=2027, numero="",
            ))
            restante = route_handler(make_router(), "/api/operacoes/chamados/vinculos-os", "GET")()["vinculos"]
            self.assertRegex(restante[0].pop("salvo_em"), r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$")
            self.assertEqual(restante, [
                {"fonte": "oracle", "serie": "SN-1", "os": "7285070", "ano": 2026, "numero": "1117", "chamado": "UTIC-2026-1117"},
            ])

    def test_aceitar_os_nova_so_da_ux_vence_o_vinculo_manual_anterior_do_chamado(self):
        """Revisão do PR #284: o corpo ``aceitar`` de uma OS só da UX (``fonte: simpress``, número menor ou não numérico)
        vira o vínculo que vale em ``preenchimentos``, ``os_novas``/``trocas_e`` e ``donos_da_e``, mesmo com um vínculo
        manual Oracle mais antigo no mesmo chamado. Dados sintéticos."""
        from domains import sebrae_novos
        from domains.sebrae_os_nova import os_novas, trocas_e
        from domains.sebrae_vinculos import donos_da_e, os_do_chamado

        relatorio = {"chamados": [
            {"serie": "SN-1", "oracle": [{"ordem_servico": "7400000", "assunto": "", "descricao": ""}], "simpress": {}},
            {"serie": "SN-1", "simpress": {"ordens_servico": ["UX-12"], "chamados_cliente": []}},
        ]}
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            root = Path(directory)
            link_path = root / "os_chamados_vinculos.json"
            router = create_operations_router(
                load_comparison_history=lambda: [], comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: root / "tickets.json", transaction_root=lambda: root,
                ticket_os_links_file=lambda: link_path,
            )
            save_link = route_handler(router, "/api/operacoes/chamados/vinculos-os", "PUT")
            # relógio fixo: o Windows pode dar o mesmo instante para dois PUT seguidos
            with patch("routers.operations.datetime") as relogio:
                relogio.now.return_value.strftime.side_effect = ["2026-11-17T10:00:00.000000Z", "2026-11-17T10:05:00.000000Z"]
                save_link(TicketOsLinkPayload(fonte="oracle", serie="SN-1", os="7400000", ano=2026, numero="0094"))
                aceitar = {"fonte": "simpress", "serie": "SN-1", "os": "UX-12", "ano": 2026, "numero": "0094"}
                save_link(TicketOsLinkPayload(**aceitar))
            manuais = list(json.loads(link_path.read_text(encoding="utf-8"))["vinculos"].values())

        self.assertEqual(os_do_chamado(manuais, "UTIC-2026-0094"), "UX-12")
        vazio = [{"numero": "UTIC-2026-0094", "automaticos": {"K": "SN-1", "E": ""}}]
        self.assertEqual(sebrae_novos.preenchimentos(vazio, [], relatorio, manuais)["UTIC-2026-0094"]["E"], "UX-12")
        self.assertEqual(donos_da_e(vazio, manuais), {"UX-12": {"UTIC-2026-0094"}})
        gravado = [{"numero": "UTIC-2026-0094", "titulo": "", "descricao": "", "usuario": "", "automaticos": {"K": "SN-1", "E": "7400000"}}]
        self.assertEqual(trocas_e(os_novas(gravado, relatorio, manuais, {}, []), gravado, manuais), {"UTIC-2026-0094": "UX-12"})


class DashboardDerivedOsLinkTests(unittest.TestCase):
    REPORT = {"chamados": [{"serie": "SN-1", "simpress": {"ordens_servico": ["7285070"]}}]}
    OPEN = [{"numero": "UTIC-2026-0094", "automaticos": {"K": "sn1", "E": ""}}, {"numero": "linha:3", "automaticos": {"K": "SN-1"}}]

    def get_links(self, root, derive, manual=None):
        link_path = root / "os_chamados_vinculos.json"
        if manual is not None:
            link_path.write_text(json.dumps({"version": 1, "vinculos": manual}), encoding="utf-8")
        (root / "tickets.json").write_text(json.dumps(self.REPORT), encoding="utf-8")
        router = create_operations_router(
            load_comparison_history=lambda: [], comparison_history_for_display=lambda event: event,
            ticket_report_path=lambda: root / "tickets.json", transaction_root=lambda: root,
            ticket_os_links_file=lambda: link_path, dashboard_vinculos=derive,
        )
        return route_handler(router, "/api/operacoes/chamados/vinculos-os", "GET")()["vinculos"]

    def derive(self, report):
        return vinculos_derivados(self.OPEN, report)

    def test_dashboard_row_appears_in_the_get_marked_as_derived(self):
        with tempfile.TemporaryDirectory() as directory:
            links = self.get_links(Path(directory), self.derive)
        self.assertEqual([(v["chamado"], v["origem"], v["os"]) for v in links], [("UTIC-2026-0094", "dashboard", "7285070")])

    def test_manual_link_on_the_same_key_is_not_overridden(self):
        manual = {json.dumps(["simpress", "SN1", "7285070"], separators=(",", ":")): {
            "fonte": "simpress", "serie": "SN-1", "os": "7285070", "ano": 2026, "numero": "5", "chamado": "UTIC-2026-5"}}
        with tempfile.TemporaryDirectory() as directory:
            links = self.get_links(Path(directory), self.derive, manual)
        self.assertEqual([v["chamado"] for v in links], ["UTIC-2026-5"])

    def test_derivation_failure_returns_only_the_manual_links(self):
        def broken(report):
            raise RuntimeError("boom")

        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(self.get_links(Path(directory), broken), [])


class FinalizationDerivedOsLinkTests(unittest.TestCase):
    """GET de vinculos-os com os vínculos das marcas de finalização ATIVAS: manual > finalizacao > dashboard."""

    CAMINHO = "/api/operacoes/chamados/vinculos-os"
    CAMINHO_MARCAS = "/api/operacoes/chamados/marcas-finalizacao"
    REPORT = {"chamados": [
        {"serie": "SN-1", "simpress": {"ordens_servico": ["7285070"]}, "oracle": [{"ordem_servico": "7285070"}]},
        {"serie": "SN-2", "simpress": {"ordens_servico": ["99"]}},
    ]}
    OPEN = [{"numero": "UTIC-2026-0094", "automaticos": {"K": "SN-1", "E": ""}}, {"numero": "UTIC-2026-0095", "automaticos": {"K": "SN-2", "E": ""}}]
    # Marca do ano passado, com série em outra grafia (minúscula, espaço) e OS com espaço: a chave tem de ser a do relatório.
    FINALIZACAO = {"UTIC-2025-77": {
        "finalizacao": {"status": "ok", "em": "2025-12-30T10:00:00"},
        "os_vinculada": {"fonte": "simpress", "serie": " sn 1 ", "os": "7285 070", "origem": "manual", "em": "2025-12-30T09:00:00"},
    }}

    def setUp(self):
        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.root = Path(pasta.name)
        self.links = self.root / "os_chamados_vinculos.json"
        (self.root / "tickets.json").write_text(json.dumps(self.REPORT), encoding="utf-8")

    def router(self, finalizacao=None, dashboard=True):
        fontes = FontesMarcas(finalizacao=self.FINALIZACAO if finalizacao is None else finalizacao)
        return create_operations_router(
            load_comparison_history=lambda: [], comparison_history_for_display=lambda event: event,
            ticket_report_path=lambda: self.root / "tickets.json", transaction_root=lambda: self.root,
            ticket_os_links_file=lambda: self.links,
            dashboard_vinculos=(lambda report: vinculos_derivados(self.OPEN, report)) if dashboard else None,
            ticket_os_marks_file=lambda: self.root / "marcas.json", ticket_os_marks_sources=lambda: fontes,
        )

    def get(self, **kwargs):
        return route_handler(self.router(**kwargs), self.CAMINHO, "GET")()["vinculos"]

    def manual(self, fonte="simpress", serie="SN-1", os="7285070", chamado="UTIC-2026-5"):
        ano, numero = chamado.split("-")[1:]
        chave = json.dumps([fonte, serie.replace("-", ""), os], separators=(",", ":"))
        self.links.write_text(json.dumps({"version": 1, "vinculos": {chave: {
            "fonte": fonte, "serie": serie, "os": os, "ano": int(ano), "numero": numero, "chamado": chamado}}}), encoding="utf-8")

    def test_active_mark_gives_a_finalizacao_link_with_the_year_of_its_ticket_and_the_report_spelling(self):
        links = self.get(dashboard=False)
        self.assertEqual({(v["fonte"], v["serie"], v["os"], v["ano"], v["numero"], v["chamado"], v["origem"]) for v in links}, {
            ("simpress", "SN-1", "7285070", 2025, "77", "UTIC-2025-77", "finalizacao"),
            ("oracle", "SN-1", "7285070", 2025, "77", "UTIC-2025-77", "finalizacao"),
        })
        self.assertEqual({v["finalizado_em"] for v in links}, {"2025-12-30T10:00:00"})

    def test_manual_beats_finalizacao_beats_dashboard_on_the_same_key(self):
        por_chave = lambda links: {(v["fonte"], v["serie"], v["os"]): (v["chamado"], v.get("origem")) for v in links}  # manual não tem origem
        self.assertEqual(por_chave(self.get()), {
            ("simpress", "SN-1", "7285070"): ("UTIC-2025-77", "finalizacao"),  # dashboard (UTIC-2026-0094) perde
            ("oracle", "SN-1", "7285070"): ("UTIC-2025-77", "finalizacao"),
            ("simpress", "SN-2", "99"): ("UTIC-2026-0095", "dashboard"),  # sem marca, o derivado do Dashboard segue
        })
        self.manual()
        com_manual = self.get()
        self.assertEqual(por_chave(com_manual)[("simpress", "SN-1", "7285070")], ("UTIC-2026-5", None))  # manual vence
        self.assertEqual([v.get("origem") for v in com_manual], [None, "finalizacao", "dashboard"])  # ordem: manual, finalizacao, dashboard

    def test_undone_mark_gives_no_link(self):
        router = self.router()
        route_handler(router, self.CAMINHO_MARCAS, "PUT")(OsMarcaPayload(serie="sn 1", os="7285 070", chamado="UTIC-2025-77", acao="desfazer"))
        links = route_handler(router, self.CAMINHO, "GET")()["vinculos"]
        self.assertEqual([(v["chamado"], v["origem"]) for v in links], [("UTIC-2026-0094", "dashboard"), ("UTIC-2026-0094", "dashboard"), ("UTIC-2026-0095", "dashboard")])

    def test_mark_serial_and_os_spelling_resolve_to_the_same_key_as_the_report(self):
        self.manual(chamado="UTIC-2026-5")  # chave manual da grafia do relatório: a marca " sn 1 " / "7285 070" cai na mesma chave
        self.assertEqual([(v["fonte"], v["chamado"]) for v in self.get(dashboard=False)], [("simpress", "UTIC-2026-5"), ("oracle", "UTIC-2025-77")])

    def test_unreadable_marks_keep_the_manual_and_dashboard_links_with_only_the_error_type_in_the_log(self):
        self.manual()
        esperado = [("UTIC-2026-5", None), ("UTIC-2026-0094", "dashboard"), ("UTIC-2026-0095", "dashboard")]
        (self.root / "marcas.json").write_text("{ não é json UTIC-2025-77", encoding="utf-8")
        causas = {"arquivo ilegível": None, "ler_marcas ocupado": patch("routers.operations.ler_marcas", side_effect=DomainBusyError("segredo UTIC-2025-77"))}
        for nome, causa in causas.items():
            with self.subTest(nome), self.assertLogs("routers.operations", level="WARNING") as log:
                if causa is None:
                    links = self.get()
                else:
                    with causa:
                        links = self.get()
            self.assertEqual([(v["chamado"], v.get("origem")) for v in links], esperado)
            self.assertIn("DomainBusyError", log.output[0])
            self.assertNotIn("UTIC-2025-77", log.output[0])

    def test_without_a_marks_file_provider_nothing_is_derived_from_marks(self):
        router = create_operations_router(
            load_comparison_history=lambda: [], comparison_history_for_display=lambda event: event,
            ticket_report_path=lambda: self.root / "tickets.json", transaction_root=lambda: self.root,
            ticket_os_links_file=lambda: self.links, ticket_os_marks_sources=lambda: FontesMarcas(finalizacao=self.FINALIZACAO),
        )
        self.assertEqual(route_handler(router, self.CAMINHO, "GET")()["vinculos"], [])

    def test_manual_links_file_is_never_written_by_the_get_or_by_the_marks_put(self):
        self.manual()
        antes = self.links.read_bytes()
        router = self.router()
        route_handler(router, self.CAMINHO, "GET")()
        route_handler(router, self.CAMINHO_MARCAS, "PUT")(OsMarcaPayload(serie="sn 1", os="7285 070", chamado="UTIC-2025-77", acao="desfazer"))
        route_handler(router, self.CAMINHO_MARCAS, "PUT")(OsMarcaPayload(serie="sn 1", os="7285 070", chamado="UTIC-2025-77", acao="refazer"))
        route_handler(router, self.CAMINHO, "GET")()
        self.assertEqual(self.links.read_bytes(), antes)
        self.links.unlink()
        route_handler(router, self.CAMINHO, "GET")()
        self.assertFalse(self.links.exists())  # GET sem arquivo também não cria nada


class TicketOsMarksRouteTests(unittest.TestCase):
    """GET/PUT das marcas de OS finalizada (``/api/operacoes/chamados/marcas-finalizacao``)."""

    CAMINHO = "/api/operacoes/chamados/marcas-finalizacao"
    FINALIZACAO = {
        "UTIC-2026-7": {
            "finalizacao": {"status": "ok", "em": "2026-11-08T10:00:00"},
            "os_vinculada": {"fonte": "simpress", "serie": "SN-1", "os": "7285070", "origem": "manual", "em": "2026-11-08T09:59:00"},
        },
    }
    OUTRO_TECNICO = {"UTIC-2026-8": {"fonte": "oracle", "serie": "SN-2", "os": "7285071", "origem": "dashboard"}}

    def setUp(self):
        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.root = Path(pasta.name)
        self.arquivo = self.root / "marcas.json"
        self.fontes = FontesMarcas(
            finalizacao=self.FINALIZACAO, nao_encontrados=("UTIC-2026-8",), nao_encontrados_em="2026-11-08T11:00:00",
            abertos=("UTIC-2026-8",), vinculo_atual=lambda numero: self.OUTRO_TECNICO.get(numero),
        )

    def router(self, fontes="padrao", arquivo="padrao"):
        return create_operations_router(
            load_comparison_history=lambda: [], comparison_history_for_display=lambda event: event,
            ticket_report_path=lambda: self.root / "tickets.json", transaction_root=lambda: self.root,
            ticket_os_marks_file=(lambda: self.arquivo) if arquivo == "padrao" else None,
            ticket_os_marks_sources=(lambda: self.fontes) if fontes == "padrao" else fontes,
        )

    def get(self, **kwargs):
        return route_handler(self.router(**kwargs), self.CAMINHO, "GET")()

    def put(self, acao, serie="SN-1", os="7285070", chamado="UTIC-2026-7", **kwargs):
        carga = OsMarcaPayload(serie=serie, os=os, chamado=chamado, acao=acao)
        return route_handler(self.router(**kwargs), self.CAMINHO, "PUT")(carga)

    def test_get_lists_the_marks_from_the_server_sources(self):
        marcas = self.get()["marcas"]
        self.assertEqual({(m["chamado"], m["origem"], m["motivo"]) for m in marcas}, {
            ("UTIC-2026-7", "site", ""),
            ("UTIC-2026-8", "outro_tecnico", "nao_encontrado_softexpert"),
        })
        site = next(m for m in marcas if m["origem"] == "site")
        self.assertEqual((site["serie"], site["os"], site["ativa"], site["conferido_em"]), ("SN-1", "7285070", True, ""))
        self.assertEqual(site["historico"], [{"acao": "marcada", "origem": "auto", "em": "2026-11-08T10:00:00"}])

    def test_without_a_sources_provider_there_is_nothing_to_mark(self):
        self.assertEqual(self.get(fontes=None), {"marcas": []})

    def test_marks_file_defaults_to_the_folder_of_the_ticket_report(self):
        self.put("desfazer", arquivo=None)
        self.assertTrue((self.root / "os_marcas_finalizacao.json").exists())

    def test_undo_redo_and_confirm_return_the_mark_and_persist_the_adjustment(self):
        desfeita = self.put("desfazer")["marca"]
        self.assertFalse(desfeita["ativa"])
        self.assertEqual([e["acao"] for e in desfeita["historico"]], ["marcada", "desfeita"])
        self.assertEqual(desfeita["historico"][-1]["origem"], "manual")
        refeita = self.put("refazer")["marca"]
        self.assertTrue(refeita["ativa"])
        self.assertEqual([e["acao"] for e in refeita["historico"]], ["marcada", "desfeita", "refeita"])
        conferida = self.put("conferir", serie="SN-2", os="7285071", chamado="UTIC-2026-8")["marca"]
        self.assertTrue(conferida["conferido_em"])
        persistido = {m["chamado"]: m for m in self.get()["marcas"]}
        self.assertTrue(persistido["UTIC-2026-7"]["ativa"])
        self.assertEqual(persistido["UTIC-2026-8"]["conferido_em"], conferida["conferido_em"])

    def test_missing_mark_invalid_action_and_confirming_a_site_mark_are_422(self):
        for chamado, serie, os, acao in (
            ("UTIC-2026-99", "SN-1", "7285070", "desfazer"),  # a marca não existe
            ("UTIC-2026-7", "SN-1", "7285070", "apagar"),  # ação inválida
            ("UTIC-2026-7", "SN-1", "7285070", "conferir"),  # só o outro técnico se confere
        ):
            with self.subTest(acao=acao, chamado=chamado):
                with self.assertRaises(DomainValidationError) as erro:
                    self.put(acao, serie=serie, os=os, chamado=chamado)
                self.assertEqual(erro.exception.status_code, 422)
        self.assertFalse(self.arquivo.exists())

    def test_payload_rejects_extra_and_blank_fields(self):
        with self.assertRaises(ValidationError):
            OsMarcaPayload(serie="SN-1", os="7285070", chamado="UTIC-2026-7", acao="desfazer", extra="x")
        with self.assertRaises(ValidationError):
            OsMarcaPayload(serie="  ", os="7285070", chamado="UTIC-2026-7", acao="desfazer")

    def test_unreadable_marks_file_is_503_and_stays_untouched(self):
        self.arquivo.write_text("{quebrado", encoding="utf-8")
        with self.assertRaises(DomainBusyError):
            self.get()
        with self.assertRaises(DomainBusyError):
            self.put("desfazer")
        self.assertEqual(self.arquivo.read_text(encoding="utf-8"), "{quebrado")

    def test_failing_sources_provider_is_503_without_leaking_the_error(self):
        def quebrada():
            raise RuntimeError("segredo do chamado")

        for chamada in (lambda: self.get(fontes=quebrada), lambda: self.put("desfazer", fontes=quebrada)):
            with self.assertLogs("routers.operations", "WARNING") as logs, self.assertRaises(DomainBusyError) as erro:
                chamada()
            self.assertNotIn("segredo", str(erro.exception.detail) + " ".join(logs.output))
        self.assertFalse(self.arquivo.exists())


class TicketImportRouteTests(unittest.TestCase):
    @staticmethod
    def workbook_bytes(rows):
        workbook = Workbook()
        worksheet = workbook.active
        for row in rows:
            worksheet.append(row)
        output = BytesIO()
        workbook.save(output)
        return output.getvalue()

    @staticmethod
    def workbook_bytes_by_sheet(sheets):
        workbook = Workbook()
        for index, (name, rows) in enumerate(sheets.items()):
            worksheet = workbook.active if index == 0 else workbook.create_sheet()
            worksheet.title = name
            for row in rows:
                worksheet.append(row)
        output = BytesIO()
        workbook.save(output)
        return output.getvalue()

    def test_import_reconciles_sources_and_persists_latest_report(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            path = Path(directory) / "state" / "tickets.json"
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: path,
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "NumeroChamadoCliente", "StatusAtual"],
                ["PED-1", "SN-1", 1001, "INC-1", "Em atendimento"],
                ["PED-1", "SN-1", 1001, "INC-1", "Em atendimento"],
                ["PED-2", "SN-2", 1002, None, "Aguardando"],
                ["PED-3", "SN-3", 1003, None, "Aguardando"],
            ])
            oracle = self.workbook_bytes([
                ["Gestão de Solicitações"],
                ["Solicitação", "ID OS Corporate", "Número de Série", "Logradouro", "Número", "Bairro", "Cidade", "Atendido pela Inibição", "Nome da Filial", "Fila", "Status", "Sub-status", "Descrição"],
                ["REQ-1", 1001, "sn 1", "R Caeté", 150, "Prado Velho", "Curitiba", "Não", "SIMPRESS - PR", "Fila A", "Em execução", "Pendente", "Solicito troca do teclado e mouse."],
                ["REQ-2", 2002, "SN-2", "R Vitória", 2564, "Centro", "Cascavel", "Sim", "PARCEIRO", "Fila B", "Aguardando", "", "Aguardando diagnóstico técnico."],
                ["REQ-4", 9004, "SN-4", "R Alfredo Bufren", 365, "Centro", "Irati", "Não", "SIMPRESS - PR", "Fila C", "Aberto", "", "Verificar equipamento."],
            ])

            endpoint = route_handler(router, "/api/operacoes/chamados/importar", "POST")
            report = endpoint(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )
            by_serial = {ticket["serie"]: ticket for ticket in report["chamados"]}
            self.assertEqual(report["resumo"], {
                "series_total": 4, "conferidas": 1, "divergentes": 1,
                "sem_os": 0, "somente_simpress": 1, "somente_oracle": 1,
            })
            self.assertEqual(by_serial["SN-1"]["simpress"]["ordens_servico"], ["1001"])
            self.assertEqual(by_serial["SN-1"]["oracle"][0]["solicitacao"], "REQ-1")
            self.assertEqual(by_serial["SN-1"]["oracle"][0]["descricao"], "Solicito troca do teclado e mouse.")
            self.assertEqual(by_serial["SN-1"]["oracle"][0]["logradouro"], "R Caeté")
            self.assertEqual(by_serial["SN-1"]["oracle"][0]["numero_endereco"], "150")
            self.assertEqual(by_serial["SN-1"]["oracle"][0]["bairro"], "Prado Velho")
            self.assertEqual(by_serial["SN-1"]["oracle"][0]["cidade"], "Curitiba")
            self.assertEqual(by_serial["SN-1"]["oracle"][0]["atendido_pela_inibicao"], "Não")
            self.assertEqual(by_serial["SN-1"]["oracle"][0]["nome_filial"], "SIMPRESS - PR")
            self.assertEqual(by_serial["SN-2"]["oracle"][0]["nome_filial"], "PARCEIRO")
            self.assertEqual(by_serial["SN-1"]["relacao"], "conferida")
            self.assertEqual(by_serial["SN-2"]["relacao"], "divergente")
            self.assertEqual(report["fontes"]["simpress"]["linhas"], 4)
            persisted = route_handler(router, "/api/operacoes/chamados", "GET")()
            self.assertEqual(persisted["chamados"], annotate_ticket_os_signals(report)["chamados"])
            self.assertEqual(persisted["atualizado_em"], report["atualizado_em"])

    def test_import_keeps_highest_simpress_os_even_when_its_order_date_is_older(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "DataPedido"],
                ["PED-OLD", "SN-MULTI", 7124895, "Pedido antigo", "10/10/2026"],
                ["PED-NEW", "SN-MULTI", 7134662, "Pedido ativo", "09/10/2026"],
            ])
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série", "Data de Criação", "Status"],
                ["REQ-OLD", 7124895, "SN-MULTI", "2026-10-09T10:00:00", "Concluído"],
                ["REQ-NEW", 7134662, "SN-MULTI", "2026-10-10T10:00:00", "Em execução"],
            ])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            ticket = report["chamados"][0]
            self.assertEqual(ticket["simpress"]["pedidos"], ["PED-NEW"])
            self.assertEqual(ticket["simpress"]["ordens_servico"], ["7134662"])
            self.assertEqual(ticket["simpress"]["status"], ["Pedido ativo"])
            self.assertEqual(len(ticket["oracle"]), 1)
            self.assertEqual(ticket["oracle"][0]["ordem_servico"], "7134662")
            self.assertEqual(ticket["oracle"][0]["solicitacao"], "REQ-NEW")
            self.assertEqual(ticket["ordens_servico_conferidas"], ["7134662"])

    def test_import_keeps_highest_pedido_attached_to_the_latest_simpress_os(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "DataPedido"],
                [46735940, "SN-PEDIDO", 7134662, "Pedido antigo", "10/10/2026"],
                [48076976, "SN-PEDIDO", 7134662, "Pedido atual", "09/10/2026"],
                [46000000, "SN-PEDIDO", 7124895, "OS antiga", "11/10/2026"],
            ])
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série"],
                ["REQ-ATUAL", 7134662, "SN-PEDIDO"],
            ])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            ticket = report["chamados"][0]
            self.assertEqual(ticket["simpress"]["pedidos"], ["48076976"])
            self.assertEqual(ticket["simpress"]["ordens_servico"], ["7134662"])
            self.assertEqual(ticket["simpress"]["status"], ["Pedido atual"])

    def test_import_includes_simpress_product_city_and_only_active_delivery_addresses(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                [
                    "NumeroPedido", "NumeroSerie", "OrdemServico", "OrdemVenda", "StatusAtual", "DescricaoProduto",
                    "PrevisaoEntrega", "CidadeEntrega", "EnderecoEntrega", "NumeroEntrega", "ComplementoEntrega",
                    "BairroEntrega", "EstadoEntrega", "CepEntrega",
                ],
                [
                    48076976, "SN-ATIVO", 7232035, "OV_15799764", "Verificação de estoque", "Notebook HP ProBook",
                    "28/09/2026", "Curitiba", "Rua das Flores", 123, "Sala 4", "Centro", "PR", "80000-000",
                ],
                [
                    48076977, "SN-ENTREGUE", 7232036, "OV_15799772", "Pedido entregue", "Monitor HP",
                    "15/09/2026", "Maringá", "Avenida Central", 500, "Bloco B", "Zona 1", "PR", "87000-000",
                ],
                [
                    48076978, "SN-CANCELADO", 7232037, "OV_15785398", "Cancelado", "Teclado sem fio",
                    "", "Londrina", "Rua Norte", 25, "", "Centro", "PR", "86000-000",
                ],
            ])
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série"],
                ["REQ-ATIVO", 7232035, "SN-ATIVO"],
            ])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            by_serial = {ticket["serie"]: ticket["simpress"] for ticket in report["chamados"]}
            self.assertEqual(by_serial["SN-ATIVO"]["descricoes_produto"], ["Notebook HP ProBook"])
            self.assertEqual(by_serial["SN-ATIVO"]["ordens_venda"], ["OV_15799764"])
            self.assertEqual(by_serial["SN-ATIVO"]["previsoes_entrega"], ["28/09/2026"])
            self.assertEqual(by_serial["SN-ATIVO"]["cidades_entrega"], ["Curitiba"])
            self.assertTrue(by_serial["SN-ATIVO"]["pedido_em_andamento"])
            self.assertEqual(
                by_serial["SN-ATIVO"]["enderecos_entrega"],
                ["Rua das Flores, 123, Sala 4, Centro, Curitiba - PR, CEP 80000-000"],
            )
            for serial in ("SN-ENTREGUE", "SN-CANCELADO"):
                self.assertFalse(by_serial[serial]["pedido_em_andamento"])
                self.assertEqual(by_serial[serial]["enderecos_entrega"], [])
                self.assertEqual(len(by_serial[serial]["descricoes_produto"]), 1)
                self.assertEqual(len(by_serial[serial]["cidades_entrega"]), 1)
            self.assertEqual(by_serial["SN-ENTREGUE"]["previsoes_entrega"], ["15/09/2026"])
            self.assertEqual(by_serial["SN-CANCELADO"]["previsoes_entrega"], [])

    def test_import_exposes_each_order_stage_date_separately_in_process_order(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                [
                    "NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "DataPedido",
                    "Liberação do Pedido", "Verificado e Estoque", "PedidoEmSeparacao", "NotaFiscalEmitida", "ACaminho", "PrevisaoEntrega",
                ],
                [1, "SN-COMPLETO", 10, "Em transporte", "01/09/2026", "02/09/2026", "03/09/2026", "04/09/2026", "05/09/2026", "06/09/2026", "20/09/2026"],
                [2, "SN-PARCIAL", 11, "Em separação", "01/09/2026", "02/09/2026", "03/09/2026", "", "", "", ""],
            ])
            oracle = self.workbook_bytes([["Solicitação", "ID OS Corporate", "Número de Série"], ["REQ-1", 10, "SN-COMPLETO"]])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            by_serial = {ticket["serie"]: ticket["simpress"] for ticket in report["chamados"]}
            complete = by_serial["SN-COMPLETO"]
            self.assertEqual(
                [(stage["chave"], stage["data"]) for stage in complete["etapas_pedido"]],
                [
                    ("data_pedido", "01/09/2026"), ("liberacao_pedido", "02/09/2026"),
                    ("verificado_estoque", "03/09/2026"), ("pedido_separacao", "04/09/2026"),
                    ("nota_fiscal_emitida", "05/09/2026"), ("a_caminho", "06/09/2026"),
                    ("previsao_entrega", "20/09/2026"),
                    ("entregue", ""),
                ],
            )
            self.assertEqual(complete["etapa_atual"]["rotulo"], "A caminho")
            self.assertIsNone(complete["proxima_etapa"])
            partial = by_serial["SN-PARCIAL"]
            self.assertEqual(partial["etapa_atual"]["rotulo"], "Verificando estoque")
            self.assertEqual(partial["proxima_etapa"]["rotulo"], "Pedido em separação")
            self.assertEqual(
                [stage["data"] for stage in partial["etapas_pedido"]],
                ["01/09/2026", "02/09/2026", "03/09/2026", "", "", "", "", ""],
            )

    def test_import_reads_the_stock_check_stage_from_the_real_export_header(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "DataPedido", "LiberacaoDoPedido", "VerificandoEstoque"],
                [1, "SN-REAL", 10, "Verificação de estoque", "08/10/2026", "08/10/2026", "09/10/2026"],
            ])
            oracle = self.workbook_bytes([["Solicitação", "ID OS Corporate", "Número de Série"], ["REQ-1", 10, "SN-REAL"]])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            stages = {stage["chave"]: stage["data"] for stage in report["chamados"][0]["simpress"]["etapas_pedido"]}
            self.assertEqual(stages["verificado_estoque"], "09/10/2026")

    def test_import_maps_each_stage_to_its_fixed_column_of_the_real_export(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            stage_headers = {
                "AR": "LiberacaoDoPedido", "AS": "VerificandoEstoque", "AT": "PedidoEmSeparacao",
                "AU": "NotaFiscalEmitida", "AY": "ACaminho", "AZ": "PrevisaoEntrega", "BA": "Entregue",
            }
            fixed = {"A": "NumeroPedido", "C": "DataPedido", "O": "OrdemServico", "S": "NumeroSerie", "AQ": "StatusAtual"}
            header = [""] * column_index_from_string("BA")
            row = [""] * len(header)
            for letter, name in {**fixed, **stage_headers}.items():
                header[column_index_from_string(letter) - 1] = name
            row[0], row[2], row[14], row[18], row[42] = 1, "01/10/2026", 10, "SN-REAL", "Entregue"
            for offset, letter in enumerate(stage_headers):
                row[column_index_from_string(letter) - 1] = f"{offset + 2:02d}/10/2026"
            simpress = self.workbook_bytes([header, row])
            oracle = self.workbook_bytes([["Solicitação", "ID OS Corporate", "Número de Série"], ["REQ-1", 10, "SN-REAL"]])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            stages = {stage["chave"]: stage["data"] for stage in report["chamados"][0]["simpress"]["etapas_pedido"]}
            self.assertEqual(
                stages,
                {
                    "data_pedido": "01/10/2026", "liberacao_pedido": "02/10/2026", "verificado_estoque": "03/10/2026",
                    "pedido_separacao": "04/10/2026", "nota_fiscal_emitida": "05/10/2026", "a_caminho": "06/10/2026",
                    "previsao_entrega": "07/10/2026", "entregue": "08/10/2026",
                },
            )

    def test_import_reads_the_delivery_date_and_makes_delivered_the_current_stage(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "DataPedido", "NotaFiscalEmitida", "PrevisaoEntrega", "Entregue"],
                [1, "SN-ENTREGUE", 10, "Pedido entregue", "20/09/2026", "24/09/2026", "28/09/2026", "27/09/2026"],
            ])
            oracle = self.workbook_bytes([["Solicitação", "ID OS Corporate", "Número de Série"], ["REQ-1", 10, "SN-ENTREGUE"]])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            simpress_data = report["chamados"][0]["simpress"]
            stages = {stage["chave"]: stage["data"] for stage in simpress_data["etapas_pedido"]}
            self.assertEqual(stages["entregue"], "27/09/2026")
            self.assertEqual(simpress_data["etapa_atual"]["rotulo"], "Pedido entregue")

    def test_import_without_stage_columns_still_works_and_marks_them_absent(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "DataPedido"],
                [1, "SN-ANTIGO", 10, "Em andamento", "01/09/2026"],
            ])
            oracle = self.workbook_bytes([["Solicitação", "ID OS Corporate", "Número de Série"], ["REQ-1", 10, "SN-ANTIGO"]])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            simpress_data = report["chamados"][0]["simpress"]
            columns = {stage["chave"]: stage["coluna_na_planilha"] for stage in simpress_data["etapas_pedido"]}
            self.assertEqual(
                columns,
                {"data_pedido": True, "liberacao_pedido": False, "verificado_estoque": False,
                 "pedido_separacao": False, "nota_fiscal_emitida": False, "a_caminho": False, "previsao_entrega": False,
                 "entregue": False},
            )
            self.assertEqual(simpress_data["etapa_atual"]["rotulo"], "Data do pedido")
            self.assertIsNone(simpress_data["proxima_etapa"])

    def test_import_keeps_the_sales_order_attached_to_the_latest_simpress_order(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "OrdemVenda"],
                ["PED-OLD", "SN-OV", 7124895, "OV_15799763"],
                ["PED-NEW", "SN-OV", 7134662, "OV_15799764"],
            ])
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série"],
                ["REQ-NEW", 7134662, "SN-OV"],
            ])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            ticket = report["chamados"][0]
            self.assertEqual(ticket["simpress"]["pedidos"], ["PED-NEW"])
            self.assertEqual(ticket["simpress"]["ordens_servico"], ["7134662"])
            self.assertEqual(ticket["simpress"]["ordens_venda"], ["OV_15799764"])

    def test_import_uses_highest_numeric_order_service_when_dates_are_missing(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico"],
                ["PED-OLD", "SN-MULTI", 7056941],
                ["PED-NEW", "SN-MULTI", 7232035],
            ])
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série"],
                ["REQ-OLD", 7056941, "SN-MULTI"],
                ["REQ-NEW", 7232035, "SN-MULTI"],
            ])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            ticket = report["chamados"][0]
            self.assertEqual(ticket["simpress"]["pedidos"], ["PED-NEW"])
            self.assertEqual(ticket["simpress"]["ordens_servico"], ["7232035"])
            self.assertEqual([row["ordem_servico"] for row in ticket["oracle"]], ["7232035"])
            self.assertEqual(ticket["ordens_servico_conferidas"], ["7232035"])

    def test_ticket_timeline_annotations_follow_exact_rows_with_independent_import_ids(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            root = Path(directory)
            shared = root / "shared-annotations"
            outbox = root / "annotation-outbox"
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: root / "tickets.json",
                transaction_root=lambda: root,
                history_annotations_directory=lambda: shared,
                local_annotation_outbox_directory=lambda: outbox,
                history_annotations_sync_enabled=lambda: False,
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "CidadeEntrega"],
                [48076976, "SN-TIMELINE", 7232035, "Em separação", "Curitiba"],
            ])
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série", "Data da Última Atualização", "Nome da Filial", "Fila", "Status"],
                ["REQ-TIMELINE", 7232035, "SN-TIMELINE", "2026-10-10 09:00", "PARCEIRO", "Fila A", "Em execução"],
            ])
            import_route = route_handler(router, "/api/operacoes/chamados/importar", "POST")

            def import_same_rows():
                return import_route(
                    simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                    oracle_file=UploadFile(filename="oracle.xlsx", file=BytesIO(oracle)),
                )

            first = import_same_rows()
            first_event = route_handler(router, "/api/operacoes/chamados/linha-do-tempo/{serial}", "GET")(
                "SN-TIMELINE", snapshot_id=first["snapshot_id"],
            )["eventos"][0]
            save_annotation = route_handler(
                router, "/api/operacoes/chamados/linha-do-tempo/{event_id}/{item_id}", "PUT",
            )
            saved = save_annotation(
                event_id=first_event["snapshot_id"], item_id=first_event["item_id"],
                payload=TicketTimelineAnnotationPayload(anotacao="Cobrar o parceiro", base_revisoes=first_event["anotacao_revisoes"]),
            )
            self.assertEqual(saved["sincronizacao"], "local")

            second = import_same_rows()
            events = route_handler(router, "/api/operacoes/chamados/linha-do-tempo/{serial}", "GET")(
                "SN-TIMELINE",
            )["eventos"]
            self.assertEqual(len(events), 2)
            self.assertEqual(events[-1]["anotacao"], "Cobrar o parceiro")
            self.assertNotEqual(events[0]["item_id"], events[1]["item_id"])

            save_annotation(
                event_id=second["snapshot_id"], item_id=events[-1]["item_id"],
                payload=TicketTimelineAnnotationPayload(anotacao="", base_revisoes=events[-1]["anotacao_revisoes"]),
            )
            third = import_same_rows()
            third_events = route_handler(router, "/api/operacoes/chamados/linha-do-tempo/{serial}", "GET")(
                "SN-TIMELINE",
            )["eventos"]
            self.assertEqual(third_events[-1]["snapshot_id"], third["snapshot_id"])
            self.assertEqual(third_events[-1]["anotacao"], "")

            fourth = import_same_rows()
            fourth_events = route_handler(router, "/api/operacoes/chamados/linha-do-tempo/{serial}", "GET")(
                "SN-TIMELINE",
            )["eventos"]
            self.assertEqual(fourth_events[-1]["snapshot_id"], fourth["snapshot_id"])
            self.assertEqual(fourth_events[-1]["anotacao"], "")

    def test_ticket_import_flags_duplicate_rows_and_ambiguous_source_relations(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "OrdemVenda"],
                [48076976, "SN-REVISAO", 7279287, "OV_15785398"],
                [48076976, "SN-REVISAO", 7279287, "OV_15785398"],
            ])
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série"],
                ["REQ-1", 7279287, "SN-REVISAO"],
                ["REQ-1", 7279287, "SN-REVISAO"],
                ["REQ-2", 7279287, "SN-REVISAO"],
            ])

            report = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="simpress.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="oracle.xlsx", file=BytesIO(oracle)),
            )
            ticket = report["chamados"][0]
            alert_types = {alert["tipo"] for alert in ticket["alertas_relacao"]}

            self.assertEqual(ticket["fontes_relacao"]["serie"], {"simpress": True, "oracle": True})
            self.assertEqual(ticket["fontes_relacao"]["pedido"]["simpress"], ["48076976"])
            self.assertEqual(ticket["fontes_relacao"]["pedido"]["oracle_solicitacao"], ["REQ-1", "REQ-2"])
            self.assertIn("duplicidade_simpress", alert_types)
            self.assertIn("duplicidade_oracle", alert_types)
            self.assertIn("solicitacoes_ambiguas_oracle", alert_types)
            self.assertTrue(ticket["revisao_relacao"])

    def test_export_keeps_attention_rule_fixed_at_three_days(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            path = Path(directory) / "tickets.json"
            today = date.today()
            tickets = []
            for serial, order, age in (("SN-FRESH", "7279287", 2), ("SN-STALE", "7279280", 3)):
                updated = (today - timedelta(days=age)).isoformat()
                tickets.append({
                    "serie": serial, "relacao": "conferida", "ordens_servico_conferidas": [order],
                    "simpress": {"serie": serial, "pedidos": ["48076976"], "ordens_servico": [order]},
                    "oracle": [{"ordem_servico": order, "status": "Em execução", "ultima_atualizacao": updated}],
                })
            path.write_text(json.dumps({
                "snapshot_id": "attention-version", "atualizado_em": today.isoformat(),
                "fontes": {}, "resumo": {"series_total": 2}, "chamados": tickets,
            }), encoding="utf-8")
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: path,
                transaction_root=lambda: Path(directory),
            )

            captured = {}

            def capture_export(snapshot, filtered, filters, **kwargs):
                captured["serials"] = [ticket["serie"] for ticket in filtered]
                captured["stale_days"] = filters["stale_days"]
                return b"xlsx"

            with patch("routers.operations.build_ticket_workbook", side_effect=capture_export):
                response = route_handler(router, "/api/operacoes/chamados/exportar", "GET")(
                    snapshot_id="attention-version", relation="", status="", queue="", city="", provider="",
                    search="", stale_days=30, age_filter="", attention_only=True,
                )
            self.assertEqual(captured["serials"], ["SN-STALE"])
            self.assertEqual(captured["stale_days"], 3)
            self.assertEqual(response.headers["content-type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

    def test_post_export_uses_screen_series_without_refiltering(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            path = Path(directory) / "tickets.json"
            today = date.today()
            tickets = []
            for serial, order, age in (("SN-FRESH", "7279287", 1), ("SN-STALE", "7279280", 5), ("SN-OTHER", "7279290", 1)):
                updated = (today - timedelta(days=age)).isoformat()
                tickets.append({
                    "serie": serial, "relacao": "conferida", "ordens_servico_conferidas": [order],
                    "simpress": {"serie": serial, "pedidos": ["48076976"], "ordens_servico": [order]},
                    "oracle": [{"ordem_servico": order, "status": "Em execução", "ultima_atualizacao": updated}],
                })
            path.write_text(json.dumps({
                "snapshot_id": "screen-version", "atualizado_em": today.isoformat(),
                "fontes": {}, "resumo": {"series_total": 3}, "chamados": tickets,
            }), encoding="utf-8")
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: path,
                transaction_root=lambda: Path(directory),
            )
            endpoint = route_handler(router, "/api/operacoes/chamados/exportar", "POST")
            outputs = []

            def keep_workbook(*args, **kwargs):
                outputs.append(build_ticket_workbook(*args, **kwargs))
                return outputs[-1]

            def exported_serials(payload):
                with patch("routers.operations.build_ticket_workbook", side_effect=keep_workbook):
                    response = endpoint(TicketExportPayload(**payload))
                self.assertEqual(response.headers["content-type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
                workbook = openpyxl.load_workbook(BytesIO(outputs[-1]))
                summary = {row[0]: row[1] for row in workbook["Resumo"].iter_rows(values_only=True)}
                return [row[0] for row in workbook["Chamados"].iter_rows(min_row=2, values_only=True)], summary

            # A busca por nome de usuário só existe na tela: o servidor não a acharia, mas exporta as séries recebidas.
            serials, summary = exported_serials({
                "snapshot_id": "screen-version", "series": ["sn-fresh", "SN-STALE"], "search": "Maria Usuária",
            })
            with patch("routers.operations.build_ticket_workbook", side_effect=keep_workbook):
                route_handler(router, "/api/operacoes/chamados/exportar", "GET")(snapshot_id="screen-version")
            get_order = [row[0] for row in openpyxl.load_workbook(BytesIO(outputs[-1]))["Chamados"].iter_rows(min_row=2, values_only=True)]
            self.assertEqual(serials, [serial for serial in get_order if serial in {"SN-FRESH", "SN-STALE"}], "mesma ordem do GET")
            self.assertEqual(summary["Busca"], "Maria Usuária")
            self.assertEqual(summary["Séries no resultado"], 2)

            serials, summary = exported_serials({"snapshot_id": "screen-version", "series": []})
            self.assertEqual(serials, [], "lista vazia exporta zero chamados, nunca todos")
            self.assertEqual(summary["Séries no resultado"], 0)

            with self.assertRaises(ValidationError):
                TicketExportPayload(snapshot_id="screen-version")
            with self.assertRaises(ValidationError):
                TicketExportPayload(series=["X" * 101])

            # Pelo HTTP de verdade: corpo JSON lido pelo FastAPI e 422 sem a lista.
            app = FastAPI()
            app.include_router(router)
            client = TestClient(app)
            response = client.post("/api/operacoes/chamados/exportar", json={"snapshot_id": "screen-version", "series": ["SN-OTHER"]})
            self.assertEqual(response.status_code, 200, response.text)
            rows = list(openpyxl.load_workbook(BytesIO(response.content))["Chamados"].iter_rows(min_row=2, values_only=True))
            self.assertEqual([row[0] for row in rows], ["SN-OTHER"])
            self.assertEqual(client.post("/api/operacoes/chamados/exportar", json={"snapshot_id": "screen-version"}).status_code, 422)
            self.assertEqual(client.post("/api/operacoes/chamados/exportar", json={"snapshot_id": "nao-existe", "series": []}).status_code, 404)

    def test_import_rejects_non_xlsx_and_missing_source_columns(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            endpoint = route_handler(router, "/api/operacoes/chamados/importar", "POST")
            simpress = self.workbook_bytes([["NumeroPedido", "NumeroSerie", "OrdemServico"], ["1", "A1", "100"]])
            with self.assertRaises(HTTPException) as invalid_extension:
                endpoint(
                    simpress_file=UploadFile(filename="pedidos.csv", file=BytesIO(simpress)),
                    oracle_file=UploadFile(filename="oracle.xlsx", file=BytesIO(simpress)),
                )
            self.assertEqual(invalid_extension.exception.status_code, 400)

            oracle = self.workbook_bytes([
                ["Solicitação", "Número de Série"],
                ["REQ-1", "A1"],
            ])
            with self.assertRaises(HTTPException) as missing_columns:
                endpoint(
                    simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                    oracle_file=UploadFile(filename="oracle.xlsx", file=BytesIO(oracle)),
                )
            self.assertEqual(missing_columns.exception.status_code, 422)

    def test_import_accepts_simpress_zip_with_one_xlsx_member(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: Path(directory) / "tickets.json",
                transaction_root=lambda: Path(directory),
            )
            endpoint = route_handler(router, "/api/operacoes/chamados/importar", "POST")
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico"],
                ["PED-1", "SN-1", "1001"],
            ])
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série"],
                ["REQ-1", "1001", "SN-1"],
            ])
            archive = BytesIO()
            with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as output:
                output.writestr("Acompanhamento_de_pedidos.xlsx", simpress)

            report = endpoint(
                simpress_file=UploadFile(
                    filename="Acompanhamento_de_pedidos.zip",
                    file=BytesIO(archive.getvalue()),
                ),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            self.assertEqual(report["fontes"]["simpress"]["arquivo"], "Acompanhamento_de_pedidos.zip")
            self.assertEqual(report["resumo"]["conferidas"], 1)

    def test_source_table_rejects_duplicate_and_semantic_alias_columns(self):
        for headers in (
            ["NumeroPedido", "NumeroSerie", "NumeroSerie", "OrdemServico"],
            ["NumeroPedido", "NumeroSerie", "Serial", "OrdemServico"],
            ["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "StatusAtual"],
        ):
            with self.subTest(headers=headers):
                workbook = self.workbook_bytes([headers, ["PED-1", "SN-1", "SN-2", 1001, "Em atendimento"][:len(headers)]])
                with self.assertRaisesRegex(
                    TicketWorkbookError,
                    r"campo '.*' na aba 'Sheet', linha 1",
                ):
                    _source_table(
                        workbook,
                        "Simpress",
                        {
                            "serie": ("numeroserie", "serial"),
                            "pedido": ("numeropedido",),
                            "ordem_servico": ("ordemservico",),
                            "status": ("statusatual",),
                        },
                        ("serie", "pedido", "ordem_servico"),
                    )

    def test_source_table_deduplicates_aliases_matching_the_same_physical_column(self):
        workbook = self.workbook_bytes([
            ["Numero Serie", "Pedido", "OS"],
            ["SN-1", "PED-1", 1001],
        ])
        records, rows_without_serial = _source_table(
            workbook,
            "Teste",
            {
                "serie": ("numeroserie", "Número Série"),
                "pedido": ("pedido",),
                "ordem_servico": ("os",),
            },
            ("serie", "pedido", "ordem_servico"),
        )

        self.assertEqual(rows_without_serial, 0)
        self.assertEqual(records[0]["serie"], "SN-1")
        self.assertEqual(records[0]["pedido"], "PED-1")

    def test_ambiguous_source_table_does_not_fall_back_to_a_valid_sheet(self):
        workbook = self.workbook_bytes_by_sheet({
            "Ambígua": [
                ["NumeroPedido", "NumeroSerie", "Serial", "OrdemServico"],
                ["PED-1", "SN-1", "SN-2", 1001],
            ],
            "Tabela válida": [
                ["NumeroPedido", "NumeroSerie", "OrdemServico"],
                ["PED-2", "SN-3", 1002],
            ],
        })

        with self.assertRaisesRegex(
            TicketWorkbookError,
            r"campo 'serie' na aba 'Ambígua', linha 1",
        ):
            _source_table(
                workbook,
                "Simpress",
                {
                    "serie": ("numeroserie", "serial"),
                    "pedido": ("numeropedido",),
                    "ordem_servico": ("ordemservico",),
                },
                ("serie", "pedido", "ordem_servico"),
            )

    def test_oracle_source_rejects_multiple_columns_for_one_logical_field(self):
        workbook = self.workbook_bytes([
            ["Solicitação", "ID OS Corporate", "Número de Série", "Serial"],
            ["REQ-1", 1001, "SN-1", "SN-2"],
        ])

        with self.assertRaisesRegex(
            TicketWorkbookError,
            r"Oracle.*campo 'serie'.*aba 'Sheet', linha 1",
        ):
            _source_table(
                workbook,
                "Oracle",
                ORACLE_FIELDS,
                ("serie", "solicitacao", "ordem_servico"),
            )

    def test_ambiguous_import_is_rejected_before_report_or_receipt_changes(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            path = Path(directory) / "state" / "tickets.json"
            path.parent.mkdir(parents=True)
            original = {
                "chamados": [{"serie": "SN-OLD"}],
                "historico": [{"id": "snapshot-old", "chamados": [{"serie": "SN-OLD"}]}],
                "importacoes_automaticas": [{"lote_id": "lote-anterior", "snapshot_id": "snapshot-old"}],
            }
            original_bytes = json.dumps(original, ensure_ascii=False).encode("utf-8")
            path.write_bytes(original_bytes)
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: path,
                transaction_root=lambda: Path(directory),
            )
            endpoint = route_handler(router, "/api/operacoes/chamados/importar", "POST")
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série"],
                ["REQ-1", 1001, "SN-1"],
            ])
            cases = (
                ("repetido", ["NumeroPedido", "NumeroSerie", "NumeroSerie", "OrdemServico"]),
                ("aliases", ["NumeroPedido", "NumeroSerie", "Serial", "OrdemServico"]),
                ("opcional", ["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "StatusAtual"]),
            )

            for case_name, headers in cases:
                with self.subTest(case=case_name):
                    simpress = self.workbook_bytes([headers, ["PED-1", "SN-1", "SN-2", 1001, "Aberto"][:len(headers)]])
                    with self.assertRaises(HTTPException) as raised:
                        endpoint(
                            simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                            oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
                            automatic_import_id=f"lote-{case_name}",
                        )
                    self.assertEqual(raised.exception.status_code, 422)
                    self.assertIn("campo", raised.exception.detail)
                    self.assertIn("aba 'Sheet', linha 1", raised.exception.detail)
                    self.assertEqual(path.read_bytes(), original_bytes)

    def test_import_history_snapshot_comparison_and_filtered_excel_export(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            path = Path(directory) / "state" / "tickets.json"
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: path,
                transaction_root=lambda: Path(directory),
            )
            import_endpoint = route_handler(router, "/api/operacoes/chamados/importar", "POST")

            def import_version(simpress_rows, oracle_rows):
                return import_endpoint(
                    simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(self.workbook_bytes(simpress_rows))),
                    oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(self.workbook_bytes(oracle_rows))),
                )

            first = import_version(
                [["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual"], ["PED-1", "SN-1", 1001, "Aberto"]],
                [["Solicitação", "ID OS Corporate", "Número de Série", "Status", "Fila"], ["REQ-1", 1001, "SN-1", "Em execução", "Fila A"]],
            )
            current = import_version(
                [["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual"], ["PED-1", "SN-1", 2002, "Aberto"], ["PED-2", "SN-2", 3003, "Aguardando"]],
                [["Solicitação", "ID OS Corporate", "Número de Série", "Status", "Fila"], ["REQ-1", 2002, "SN-1", "Em espera", "Fila B"]],
            )

            history = route_handler(router, "/api/operacoes/chamados/historico", "GET")()
            self.assertEqual(history["total"], 2)
            self.assertEqual(history["eventos"][0]["id"], current["snapshot_id"])
            self.assertEqual(history["eventos"][1]["id"], first["snapshot_id"])

            snapshot = route_handler(router, "/api/operacoes/chamados/snapshot/{snapshot_id}", "GET")(first["snapshot_id"])
            self.assertEqual(len(snapshot["chamados"]), 1)
            evolution = route_handler(router, "/api/operacoes/chamados/evolucao", "GET")(
                anterior=first["snapshot_id"], atual=current["snapshot_id"]
            )
            self.assertEqual(evolution["contagens"], {"novos": 1, "alterados": 1, "iguais": 0, "ausentes_arquivo": 0})
            self.assertIn("Status Oracle", [field["campo"] for field in evolution["mudancas"]["alterados"][0]["campos"]])

            response = route_handler(router, "/api/operacoes/chamados/exportar", "GET")(
                snapshot_id=current["snapshot_id"], relation="conferida", status="", queue="",
                search="", stale_days=7, age_filter="", attention_only=False,
            )
            self.assertEqual(response.headers["content-type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            self.assertIn("Acompanhamento_de_Chamados_", response.headers["content-disposition"])

    def test_import_persists_order_level_rows_and_keeps_current_screen_projection(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tickets.json"
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: path,
                transaction_root=lambda: Path(directory),
            )
            simpress = self.workbook_bytes([
                ["NumeroPedido", "NumeroSerie", "OrdemServico", "StatusAtual", "DataPedido", "Entregue"],
                [100, "SN-FIC-A", 1001, "Em separação", date(2026, 9, 30), None],
                [200, "SN-FIC-A", 2002, "Em separação", date(2026, 10, 5), None],
                [200, "SN-FIC-B", 2002, "Em separação", date(2026, 10, 5), None],
            ])
            oracle = self.workbook_bytes([
                ["Solicitação", "ID OS Corporate", "Número de Série"],
                ["REQ-200", 2002, "SN-FIC-A"],
            ])
            response = route_handler(router, "/api/operacoes/chamados/importar", "POST")(
                simpress_file=UploadFile(filename="pedidos.xlsx", file=BytesIO(simpress)),
                oracle_file=UploadFile(filename="solicitacoes.xlsx", file=BytesIO(oracle)),
            )

            displayed = {item["serie"]: item for item in response["chamados"]}
            self.assertEqual(displayed["SN-FIC-A"]["simpress"]["pedidos"], ["200"])
            self.assertNotIn("pedidos_detalhados", displayed["SN-FIC-A"]["simpress"])

            raw = json.loads(path.read_text(encoding="utf-8"))
            saved = {item["serie"]: item for item in raw["historico"][-1]["chamados"]}
            self.assertEqual(
                [item["identificador"] for item in saved["SN-FIC-A"]["simpress"]["pedidos_detalhados"]],
                ["100", "200"],
            )
            monthly = tickets_section(raw, ReportMonth(2026, 10))
            rows = [item for item in monthly["linhas"] if item["fonte"] == "Simpress"]
            self.assertEqual({item["identificador"] for item in rows}, {"100", "200"})
            self.assertEqual(sum(item["identificador"] == "200" for item in rows), 1)
            self.assertEqual(next(item["serie"] for item in rows if item["identificador"] == "200"), "SN-FIC-A, SN-FIC-B")

    def test_legacy_reports_show_only_latest_simpress_pedido_and_os_without_rewriting_raw_data(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            path = Path(directory) / "tickets.json"
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: path,
                transaction_root=lambda: Path(directory),
            )
            legacy_ticket = {
                "serie": "BRJ5512DK7",
                "relacao": "conferida",
                "ordens_servico_conferidas": ["7124895"],
                "simpress": {
                    "serie": "BRJ5512DK7", "pedidos": ["48076976", "46735940"],
                    "ordens_servico": ["7134662", "7124895"], "chamados_cliente": [],
                    "status": ["Pedido entregue", "Cancelado"], "datas_pedido": [], "modelos": [],
                },
                "oracle": [{"ordem_servico": "7124895", "solicitacao": "REQ-1"}],
            }
            previous = {
                "id": "previous", "atualizado_em": "2026-10-09T10:00:00",
                "fontes": {}, "resumo": {"series_total": 1, "conferidas": 1},
                "chamados": [{
                    **legacy_ticket,
                    "simpress": {**legacy_ticket["simpress"], "ordens_servico": ["7124895"]},
                }],
            }
            current = {
                "id": "current", "atualizado_em": "2026-10-10T10:00:00",
                "fontes": {}, "resumo": {"series_total": 1, "conferidas": 1},
                "chamados": [legacy_ticket],
            }
            report = {
                "snapshot_id": "current", "atualizado_em": current["atualizado_em"],
                "fontes": current["fontes"], "resumo": current["resumo"],
                "chamados": current["chamados"], "historico": [previous, current],
            }
            path.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")

            displayed = route_handler(router, "/api/operacoes/chamados", "GET")()
            self.assertEqual(displayed["chamados"][0]["simpress"]["pedidos"], ["48076976"])
            self.assertEqual(displayed["chamados"][0]["simpress"]["ordens_servico"], ["7134662"])
            self.assertEqual(displayed["chamados"][0]["ordens_servico_conferidas"], [])
            self.assertEqual(displayed["chamados"][0]["relacao"], "divergente")
            self.assertEqual(displayed["resumo"]["divergentes"], 1)
            history = route_handler(router, "/api/operacoes/chamados/historico", "GET")()
            self.assertEqual(history["eventos"][0]["resumo"]["divergentes"], 1)

            snapshot = route_handler(router, "/api/operacoes/chamados/snapshot/{snapshot_id}", "GET")("current")
            self.assertEqual(snapshot["chamados"][0]["simpress"]["pedidos"], ["48076976"])
            self.assertEqual(snapshot["chamados"][0]["simpress"]["ordens_servico"], ["7134662"])
            evolution = route_handler(router, "/api/operacoes/chamados/evolucao", "GET")(
                anterior="previous", atual="current"
            )
            self.assertIn("OS Simpress", [field["campo"] for field in evolution["mudancas"]["alterados"][0]["campos"]])

            exported_workbook = {}

            def build_and_capture(snapshot, tickets, filters, **kwargs):
                exported_workbook["bytes"] = build_ticket_workbook(snapshot, tickets, filters, **kwargs)
                return exported_workbook["bytes"]

            with patch("routers.operations.build_ticket_workbook", side_effect=build_and_capture):
                export = route_handler(router, "/api/operacoes/chamados/exportar", "GET")(
                    snapshot_id="current", relation="", status="", queue="", search="",
                    stale_days=7, age_filter="", attention_only=False,
                )
            workbook_bytes = exported_workbook["bytes"]
            self.assertEqual(export.headers["content-type"], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            workbook = openpyxl.load_workbook(BytesIO(workbook_bytes), read_only=True, data_only=True)
            try:
                sheet = workbook["Chamados"]
                headers = next(sheet.iter_rows(min_row=1, max_row=1))
                columns = {cell.value: index for index, cell in enumerate(headers, start=1)}
                self.assertEqual(sheet.cell(2, columns["Pedidos Simpress"]).value, "48076976")
                self.assertEqual(sheet.cell(2, columns["OS Simpress"]).value, "7134662")
            finally:
                workbook.close()

            raw_ticket = json.loads(path.read_text(encoding="utf-8"))["chamados"][0]
            self.assertEqual(raw_ticket["simpress"]["pedidos"], ["48076976", "46735940"])
            self.assertEqual(raw_ticket["simpress"]["ordens_servico"], ["7134662", "7124895"])

    def test_ticket_routes_carry_os_signals_without_storing_them(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            path = Path(directory) / "tickets.json"
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: path,
                transaction_root=lambda: Path(directory),
            )
            ticket = {
                "serie": "BRJ5512DK7", "relacao": "somente_oracle", "ordens_servico_conferidas": [],
                "simpress": {"serie": "BRJ5512DK7", "pedidos": [], "ordens_servico": [], "chamados_cliente": [], "status": []},
                "oracle": [
                    {"ordem_servico": "7124895", "solicitacao": "REQ-1", "data_criacao": "03/11/2026 10:00",
                     "descricao": "Solicito o envio de um técnico"},
                    {"ordem_servico": "7124896", "solicitacao": "REQ-2", "data_criacao": "03/11/2026 10:00",
                     "data_conclusao": "05/11/2026 09:00", "descricao": "Troca de toner"},
                ],
            }
            snapshot = {
                "id": "current", "atualizado_em": "2026-11-09T12:38:17-03:00", "fontes": {},
                "resumo": {"series_total": 1, "somente_oracle": 1}, "chamados": [ticket],
            }
            report = {**snapshot, "snapshot_id": "current", "historico": [snapshot]}
            path.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")

            displayed = route_handler(router, "/api/operacoes/chamados", "GET")()
            from_snapshot = route_handler(router, "/api/operacoes/chamados/snapshot/{snapshot_id}", "GET")("current")
            for payload in (displayed, from_snapshot):
                open_item, closed_item = payload["chamados"][0]["oracle"]
                self.assertIs(open_item["envio_tecnico"], True)
                self.assertEqual(open_item["dias_aberta"], 6)
                self.assertIs(closed_item["envio_tecnico"], False)
                self.assertIsNone(closed_item["dias_aberta"])
            stored = json.loads(path.read_text(encoding="utf-8"))
            self.assertNotIn("envio_tecnico", stored["chamados"][0]["oracle"][0])
            self.assertNotIn("dias_aberta", stored["historico"][0]["chamados"][0]["oracle"][0])

    def test_ticket_routes_carry_aberta_no_oracle_without_storing_it(self):
        with tempfile.TemporaryDirectory(dir=tempfile.gettempdir()) as directory:
            path = Path(directory) / "tickets.json"
            router = create_operations_router(
                load_comparison_history=lambda: [],
                comparison_history_for_display=lambda event: event,
                ticket_report_path=lambda: path,
                transaction_root=lambda: Path(directory),
            )
            ticket = {
                "serie": "BRJ5512DK7", "relacao": "somente_oracle", "ordens_servico_conferidas": [],
                "simpress": {"serie": "BRJ5512DK7", "pedidos": [], "ordens_servico": [], "chamados_cliente": [], "status": []},
                "oracle": [
                    {"ordem_servico": "7124895", "solicitacao": "REQ-1", "data_criacao": "03/11/2026 10:00",
                     "status": "Em andamento", "descricao": "Troca de toner"},
                    {"ordem_servico": "7124896", "solicitacao": "REQ-2", "data_criacao": "03/11/2026 10:00",
                     "data_conclusao": "05/11/2026 09:00", "status": "Em andamento", "descricao": "Troca de toner"},
                    {"ordem_servico": "7124897", "solicitacao": "REQ-3", "data_criacao": "03/11/2026 10:00",
                     "status": "Concluído", "descricao": "Troca de toner"},
                ],
            }
            snapshot = {
                "id": "current", "atualizado_em": "2026-11-09T12:38:17-03:00", "fontes": {},
                "resumo": {"series_total": 1, "somente_oracle": 1}, "chamados": [ticket],
            }
            report = {**snapshot, "snapshot_id": "current", "historico": [snapshot]}
            path.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
            conteudo_antes = path.read_bytes()

            displayed = route_handler(router, "/api/operacoes/chamados", "GET")()
            from_snapshot = route_handler(router, "/api/operacoes/chamados/snapshot/{snapshot_id}", "GET")("current")
            for payload in (displayed, from_snapshot):
                aberta, com_conclusao, status_concluido = payload["chamados"][0]["oracle"]
                self.assertIs(aberta["aberta_no_oracle"], True, "sem data_conclusao e com status aberto")
                self.assertIs(com_conclusao["aberta_no_oracle"], False, "data_conclusao preenchida")
                self.assertIs(status_concluido["aberta_no_oracle"], False, "status de encerramento")
            self.assertEqual(path.read_bytes(), conteudo_antes, "ler as rotas não reescreve o arquivo")
            self.assertNotIn("aberta_no_oracle", path.read_text(encoding="utf-8"))
            stored = json.loads(path.read_text(encoding="utf-8"))
            for item in stored["chamados"][0]["oracle"] + stored["historico"][0]["chamados"][0]["oracle"]:
                self.assertNotIn("aberta_no_oracle", item)

if __name__ == "__main__":
    unittest.main()
