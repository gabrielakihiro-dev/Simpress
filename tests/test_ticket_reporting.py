"""Tests for ticket filters, attention, snapshots, and spreadsheet export."""

from datetime import date, datetime
from io import BytesIO
import unittest
from unittest.mock import patch

import openpyxl

from domains.ticket_reporting import (
    TICKET_TIMELINE_ANNOTATION_CATEGORY,
    TICKET_TIMELINE_STATE_FIELDS,
    _stable_serial,
    annotate_ticket_os_signals,
    build_ticket_timeline_index,
    build_ticket_timeline,
    build_ticket_workbook,
    compare_ticket_snapshots,
    filter_ticket_records,
    normalize_ticket_snapshot,
    ticket_attention,
    ticket_relation_alerts,
    ticket_relation_provenance,
    ticket_report_snapshots,
    ticket_timeline_item_id,
    ticket_timeline_state,
)


def _ticket(
    serial="SN-1",
    *,
    relation="conferida",
    status="Em execução",
    queue="Fila A",
    last_update="2026-10-01",
    order="OS-1",
):
    oracle = [] if status is None else [{
        "solicitacao": "REQ-1", "ordem_servico": order, "status": status,
        "sub_status": "Pendente", "fila": queue, "fase_atendimento": "Execução",
        "ultima_atualizacao": last_update, "status_entregas": "", "status_atividades": "",
        "assunto": "Atendimento", "descricao": "Solicito suporte para o equipamento.",
    }]
    return {
        "serie": serial,
        "relacao": relation,
        "ordens_servico_conferidas": [order] if relation == "conferida" else [],
        "simpress": {"pedidos": ["PED-1"], "ordens_servico": [order], "chamados_cliente": [], "status": ["Em atendimento"]},
        "oracle": oracle,
    }


def _legacy_ticket_timeline(snapshots, serial):
    """Reference the pre-index projection so fixtures compare every emitted field."""
    serial_key = _stable_serial(serial)
    previous_state = None
    events = []
    for snapshot in snapshots:
        if not isinstance(snapshot, dict):
            continue
        ticket = next((
            item for item in snapshot.get("chamados", [])
            if isinstance(item, dict) and _stable_serial(item.get("serie")) == serial_key
        ), None)
        if ticket is None:
            continue
        state = ticket_timeline_state(ticket)
        changes = []
        for field, label in TICKET_TIMELINE_STATE_FIELDS:
            current_value = state.get(field)
            previous_value = previous_state.get(field) if previous_state is not None else None
            if previous_state is None:
                if current_value in (None, "", []):
                    continue
                changes.append({"campo": label, "anterior": [], "atual": current_value})
            elif current_value != previous_value:
                changes.append({"campo": label, "anterior": previous_value, "atual": current_value})
        snapshot_id = str(snapshot.get("id") or "")
        events.append({
            "snapshot_id": snapshot_id,
            "item_id": ticket_timeline_item_id(snapshot_id, ticket.get("serie") or serial),
            "serie": str(ticket.get("serie") or serial),
            "atualizado_em": str(snapshot.get("atualizado_em") or ""),
            "estado": state,
            "mudancas": changes,
            "tipo": "Importação inicial" if previous_state is None else "Dados alterados" if changes else "Sem mudanças",
            "anotacao": "",
        })
        previous_state = state
    return events


class TicketReportingTests(unittest.TestCase):
    def test_export_summary_external_text_is_literal_in_every_metadata_and_filter(self):
        filter_labels = {
            "relation": "Relação", "status": "Status Oracle", "queue": "Fila Oracle",
            "city": "Cidade", "provider": "Atendimento", "age_filter": "Atualização",
            "search": "Busca", "attention_only": "Somente atenção (3 dias)",
        }
        for value in ("=1+1", "+1+1", "-1+1", "@SUM(A1)", "texto comum.xlsx", " \t=1+1"):
            with self.subTest(value=value):
                snapshot = {"atualizado_em": value, "fontes": {
                    "simpress": {"arquivo": value}, "oracle": {"arquivo": value},
                }}
                content = build_ticket_workbook(snapshot, [_ticket()], dict.fromkeys(filter_labels, value))
                workbook = openpyxl.load_workbook(BytesIO(content), data_only=False, keep_links=False)
                try:
                    rows = {row[0].value: row[1] for row in workbook["Resumo"].iter_rows(min_row=2)}
                    expected = "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value
                    for label in ("Versão importada", "Arquivo Simpress", "Arquivo Oracle", *filter_labels.values()):
                        with self.subTest(label=label):
                            self.assertEqual(rows[label].data_type, "s")
                            self.assertEqual(rows[label].value, expected)
                            self.assertIsNone(rows[label].hyperlink)
                    self.assertEqual(rows["Séries no resultado"].value, 1)
                    self.assertEqual(rows["Séries no resultado"].data_type, "n")
                    self.assertEqual(workbook["Resumo"].column_dimensions["A"].width, 24)
                    self.assertEqual(workbook["Resumo"].column_dimensions["B"].width, 48)
                finally:
                    workbook.close()

    def test_export_preserves_native_summary_dates_and_numeric_counts(self):
        for timestamp in (date(2026, 10, 11), datetime(2026, 10, 11, 15, 30)):
            with self.subTest(timestamp=timestamp):
                content = build_ticket_workbook({"atualizado_em": timestamp}, [_ticket(), _ticket("SN-2")], {
                    "age_filter": 7, "attention_only": True, "search": "", "status": None,
                })
                workbook = openpyxl.load_workbook(BytesIO(content), data_only=False, keep_links=False)
                try:
                    sheet = workbook["Resumo"]
                    expected = timestamp if isinstance(timestamp, datetime) else datetime(2026, 10, 11)
                    self.assertEqual(sheet["B2"].value, expected)
                    self.assertEqual(sheet["B2"].data_type, "d")
                    self.assertEqual(sheet["B5"].value, 2)
                    self.assertEqual(sheet["B5"].data_type, "n")
                    rows = {row[0].value: row[1].value for row in sheet.iter_rows(min_row=2)}
                    self.assertEqual(rows["Atualização"], "7")
                    self.assertEqual(rows["Somente atenção (3 dias)"], "True")
                    self.assertNotIn("Busca", rows)
                    self.assertNotIn("Status Oracle", rows)
                finally:
                    workbook.close()

    def test_export_detail_review_and_timeline_inputs_remain_literal_and_keep_layout(self):
        for value in ("=1+1", "+1+1", "-1+1", "@SUM(A1)", "texto comum", " \t=1+1"):
            with self.subTest(value=value):
                ticket = _ticket(value, last_update=value, order=value)
                ticket["simpress"].update({field: [value] for field in (
                    "pedidos", "ordens_venda", "chamados_cliente", "status", "datas_pedido", "modelos",
                    "descricoes_produto", "cidades_entrega", "enderecos_entrega", "previsoes_entrega",
                )})
                ticket["simpress"]["pedido_em_andamento"] = True
                ticket["oracle"][0].update(dict.fromkeys((
                    "solicitacao", "logradouro", "numero_endereco", "bairro", "cidade", "atendido_pela_inibicao",
                    "nome_filial", "status", "sub_status", "fila", "fase_atendimento", "ultima_atualizacao",
                    "status_entregas", "status_atividades", "assunto", "descricao",
                ), value))
                event = {"atualizado_em": value, "tipo": value, "anotacao": value, "estado": {
                    field: [value] for field in (
                        "pedidos_simpress", "solicitacoes_oracle", "ordens_venda_simpress",
                        "ordens_servico_simpress", "ordens_servico_oracle", "status_simpress", "status_oracle",
                        "filas_oracle", "atualizacoes_oracle",
                    )
                }}
                content = build_ticket_workbook({}, [ticket], {}, timelines={value: [event]})
                workbook = openpyxl.load_workbook(BytesIO(content), data_only=False, keep_links=False)
                try:
                    expected = "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value
                    self.assertEqual(workbook.sheetnames, ["Resumo", "Chamados", "Conferência das relações", "Linha do tempo"])
                    for name, columns in (("Chamados", 44), ("Conferência das relações", 10), ("Linha do tempo", 13)):
                        sheet = workbook[name]
                        self.assertEqual(sheet.max_row, 2)
                        self.assertEqual(sheet.max_column, columns)
                        self.assertEqual(sheet.freeze_panes, "A2")
                        self.assertEqual(sheet.auto_filter.ref, sheet.dimensions)
                        self.assertEqual(sheet.row_dimensions[1].height, 30)
                        self.assertEqual(sheet["A2"].value, expected)
                        self.assertTrue(sheet["A1"].font.bold)
                        for row in sheet:
                            for cell in row:
                                self.assertNotEqual(cell.data_type, "f", (name, cell.coordinate))
                                self.assertIsNone(cell.hyperlink)
                    self.assertEqual(workbook["Chamados"]["D2"].value, expected)
                    # The provenance view already trims surrounding whitespace.
                    review_expected = "'" + value.strip() if value.strip().startswith(("=", "+", "-", "@")) else value.strip()
                    self.assertEqual(workbook["Conferência das relações"]["E2"].value, review_expected)
                    self.assertEqual(workbook["Linha do tempo"]["B2"].value, expected)
                    self.assertEqual(workbook["Linha do tempo"]["M2"].value, expected)
                finally:
                    workbook.close()

    def test_filters_match_relation_status_queue_search_and_age(self):
        tickets = [
            _ticket(),
            _ticket("SN-2", relation="divergente", queue="Fila B", last_update="2026-10-09"),
            _ticket("SN-3", relation="somente_simpress", status=None),
        ]
        result = filter_ticket_records(
            tickets, relation="conferida", status="Em execução", queue="Fila A",
            search="sn-1", age_filter="7", today=date(2026, 10, 10),
        )
        self.assertEqual([row["serie"] for row in result], ["SN-1"])

        split_match = _ticket("SN-4")
        split_match["oracle"].append({"status": "Aguardando", "fila": "Fila B"})
        self.assertEqual(
            filter_ticket_records([split_match], status="Em execução", queue="Fila B", today=date(2026, 10, 10)),
            [],
        )

    def test_triage_filters_by_city_and_simpress_or_partner_provider(self):
        curitiba = _ticket("SN-CURITIBA")
        parceiro = _ticket("SN-PARCEIRO")
        parceiro["oracle"][0]["nome_filial"] = "PARCEIRO"
        parceiro["oracle"][0]["cidade"] = "Maringá"
        parceiro["simpress"]["cidades_entrega"] = ["Curitiba"]

        rows = filter_ticket_records(
            [curitiba, parceiro], city="Maringá", provider="parceiro", queue="Fila A",
            today=date(2026, 10, 10),
        )

        self.assertEqual([row["serie"] for row in rows], ["SN-PARCEIRO"])

    def test_attention_queue_only_flags_active_tickets_without_update_for_three_days(self):
        divergent_but_recent = _ticket("SN-DIVERGENTE", relation="divergente", last_update="2026-10-09")
        no_order_but_recent = _ticket("SN-SEM-OS", relation="sem_os", last_update="2026-10-09", order="")
        only_one_source_but_recent = _ticket("SN-SOMENTE-SIMPRESS", relation="somente_simpress", status=None)
        stale_at_threshold = _ticket("SN-3-DIAS", last_update="2026-10-07")
        stale = _ticket("SN-ANTIGA", last_update="2026-09-20")
        closed = _ticket("SN-FECHADA", status="Concluído", last_update="2026-01-01")

        rows = filter_ticket_records(
            [closed, only_one_source_but_recent, no_order_but_recent, divergent_but_recent, stale, stale_at_threshold],
            attention_only=True, today=date(2026, 10, 10),
        )

        self.assertEqual([row["serie"] for row in rows], ["SN-ANTIGA", "SN-3-DIAS"])
        self.assertFalse(ticket_attention(divergent_but_recent, today=date(2026, 10, 10))["em_atencao"])
        self.assertFalse(ticket_attention(no_order_but_recent, today=date(2026, 10, 10))["em_atencao"])
        self.assertFalse(ticket_attention(only_one_source_but_recent, today=date(2026, 10, 10))["em_atencao"])
        self.assertFalse(ticket_attention(closed, today=date(2026, 10, 10))["em_atencao"])
        self.assertIn("Sem atualização há 3 dias", ticket_attention(stale_at_threshold, today=date(2026, 10, 10))["motivo"])
        self.assertIn("Sem atualização há 20 dias", ticket_attention(stale, today=date(2026, 10, 10))["motivo"])

    def test_ticket_results_sort_by_highest_os_and_leave_missing_os_last(self):
        high = _ticket("SN-7279287", order="7279287")
        middle = _ticket("SN-7279280", order="7279280")
        low = _ticket("SN-7265402", order="7265402")
        no_order = _ticket("SN-SEM-OS", status=None, relation="sem_os", order="")
        no_order["simpress"]["ordens_servico"] = []
        no_order["ordens_servico_conferidas"] = []

        rows = filter_ticket_records([low, no_order, middle, high], today=date(2026, 10, 10))

        self.assertEqual(
            [row["serie"] for row in rows],
            ["SN-7279287", "SN-7279280", "SN-7265402", "SN-SEM-OS"],
        )

    def test_missing_active_update_is_a_filterable_attention_item(self):
        missing = _ticket("SN-4", last_update="")
        attention = ticket_attention(missing, today=date(2026, 10, 10))
        self.assertTrue(attention["em_atencao"])
        self.assertIsNone(attention["dias_sem_atualizacao"])
        self.assertEqual(
            [row["serie"] for row in filter_ticket_records([missing], age_filter="sem_data", today=date(2026, 10, 10))],
            ["SN-4"],
        )

    def test_ticket_timeline_tracks_order_status_and_update_changes_per_import(self):
        first_ticket = _ticket("SN-LINHA", order="7232035", last_update="2026-10-01")
        first_ticket["simpress"]["pedidos"] = ["48076976"]
        first_ticket["simpress"]["status"] = ["Em separação"]
        second_ticket = _ticket("SN-LINHA", order="7279287", last_update="2026-10-09")
        second_ticket["simpress"]["pedidos"] = ["48076980"]
        second_ticket["simpress"]["status"] = ["Pedido em transporte"]
        second_ticket["oracle"][0]["solicitacao"] = "REQ-2"
        snapshots = [
            {"id": "version-1", "atualizado_em": "2026-10-01T09:00:00", "chamados": [first_ticket]},
            {"id": "version-2", "atualizado_em": "2026-10-10T09:00:00", "chamados": [second_ticket]},
        ]

        events = build_ticket_timeline(snapshots, "sn linha")
        changed_fields = {change["campo"] for change in events[1]["mudancas"]}

        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]["item_id"], build_ticket_timeline(snapshots, "SN-LINHA")[0]["item_id"])
        self.assertNotEqual(events[0]["item_id"], events[1]["item_id"])
        self.assertTrue({"Pedido Simpress", "Solicitação Oracle", "OS Oracle", "Status Simpress", "Última atualização Oracle"}.issubset(changed_fields))
        self.assertEqual(events[1]["estado"]["pedidos_simpress"], ["48076980"])

    def test_indexed_timeline_matches_legacy_output_with_absence_and_duplicate_series(self):
        first = _ticket("SN-A", status="Em execução", order="100")
        duplicate = _ticket("sn a", status="Aguardando", order="999")
        snapshots = [
            {"id": "v1", "atualizado_em": "2026-10-01", "chamados": [first, duplicate, _ticket("SN-B")]},
            {"id": "v2", "atualizado_em": "2026-10-02", "chamados": [_ticket("SN-B", status="Em rota")]},
            {"id": "v3", "atualizado_em": "2026-10-03", "chamados": [
                _ticket("SN-A", status="Concluído", order="200"), _ticket("SN-B", status="Concluído"),
            ]},
        ]
        index = build_ticket_timeline_index(snapshots)

        for serial in ("sn-a", "SN-B", "missing"):
            with self.subTest(serial=serial):
                expected = _legacy_ticket_timeline(snapshots, serial)
                self.assertEqual(build_ticket_timeline(snapshots, serial, index=index), expected)

        duplicate_rows = index.rows_by_snapshot_serial[(id(snapshots[0]), "SNA")]
        self.assertEqual(len(duplicate_rows), 2)
        self.assertIs(duplicate_rows[0], first)
        self.assertEqual(index.events_by_serial["SNA"][0]["estado"], ticket_timeline_state(first))
        self.assertEqual([event["snapshot_id"] for event in index.events_by_serial["SNA"]], ["v1", "v3"])

    def test_timeline_index_scans_each_snapshot_row_once_for_many_series(self):
        class CountingRows(list):
            visits = 0

            def __iter__(self):
                for row in super().__iter__():
                    type(self).visits += 1
                    yield row

        series_count = 40
        snapshot_count = 8
        snapshots = [
            {"id": f"v{snapshot_index}", "chamados": CountingRows([
                _ticket(f"SN-{serial_index}", last_update=f"2026-10-{snapshot_index + 1:02d}")
                for serial_index in range(series_count)
            ])}
            for snapshot_index in range(snapshot_count)
        ]
        CountingRows.visits = 0

        with patch("domains.ticket_reporting._stable_serial", wraps=_stable_serial) as normalize_serial:
            index = build_ticket_timeline_index(snapshots)
            for serial_index in range(series_count):
                build_ticket_timeline(snapshots, f"SN-{serial_index}", index=index)

        self.assertEqual(CountingRows.visits, snapshot_count * series_count)
        self.assertLess(normalize_serial.call_count, snapshot_count * series_count * series_count)

    def test_provenance_and_uncertain_relationships_are_exported_for_review(self):
        ticket = _ticket("SN-REVISAR", relation="divergente", order="7232035")
        ticket["simpress"]["pedidos"] = ["48076976"]
        ticket["oracle"][0]["ordem_servico"] = "7124895"
        ticket["oracle"][0]["solicitacao"] = "REQ-9"
        provenance = ticket_relation_provenance(ticket)
        alerts = ticket_relation_alerts(ticket)
        timeline = build_ticket_timeline([{"id": "version-1", "atualizado_em": "2026-10-10", "chamados": [ticket]}], "SN-REVISAR")
        timeline[0]["anotacao"] = "Cobrar retorno do parceiro"

        workbook = openpyxl.load_workbook(BytesIO(build_ticket_workbook(
            {"atualizado_em": "2026-10-10"}, [ticket], {}, timelines={"SN-REVISAR": timeline},
        )), data_only=True)
        review = workbook["Conferência das relações"]
        review_columns = {cell.value: index for index, cell in enumerate(review[1], start=1)}
        self.assertTrue(provenance["serie"]["simpress"] and provenance["serie"]["oracle"])
        self.assertEqual(provenance["pedido"]["simpress"], ["48076976"])
        self.assertEqual(provenance["pedido"]["oracle_solicitacao"], ["REQ-9"])
        self.assertIn("os_divergente", {item["tipo"] for item in alerts})
        self.assertEqual(review.cell(2, review_columns["Série na Simpress"]).value, "Simpress")
        self.assertEqual(review.cell(2, review_columns["Solicitação Oracle"]).value, "REQ-9")
        self.assertEqual(review.cell(2, review_columns["Revisão necessária"]).value, "Sim")
        exported_timeline = workbook["Linha do tempo"]
        self.assertEqual(exported_timeline.cell(2, 13).value, "Cobrar retorno do parceiro")
        self.assertEqual(TICKET_TIMELINE_ANNOTATION_CATEGORY, "linha_do_tempo_chamados")
        workbook.close()

    def test_snapshot_comparison_reports_changes_new_and_absent_without_calling_absent_resolved(self):
        previous = {"id": "old", "atualizado_em": "2026-10-01", "fontes": {}, "resumo": {}, "chamados": [
            _ticket("ABC-1", order="100"), _ticket("OLD-2", status=None, relation="somente_simpress"),
        ]}
        current = {"id": "new", "atualizado_em": "2026-10-10", "fontes": {}, "resumo": {}, "chamados": [
            _ticket("abc1", order="200"), _ticket("NEW-3", status=None, relation="somente_simpress"),
        ]}

        result = compare_ticket_snapshots(previous, current)
        self.assertEqual(result["contagens"], {"novos": 1, "alterados": 1, "iguais": 0, "ausentes_arquivo": 1})
        self.assertEqual(result["mudancas"]["ausentes_arquivo"], ["OLD-2"])
        self.assertNotIn("resolvidos", result["contagens"])
        self.assertIn("não confirma", result["aviso_ausentes"])

    def test_simpress_delivery_details_are_compared_and_exported_only_while_in_progress(self):
        previous_ticket = _ticket("SN-DELIVERY")
        previous_ticket["simpress"].update({
            "descricoes_produto": ["Notebook modelo antigo"],
            "previsoes_entrega": ["28/09/2026"],
            "cidades_entrega": ["Curitiba"],
            "enderecos_entrega": ["Rua antiga, 10, Curitiba - PR"],
            "pedido_em_andamento": True,
        })
        current_ticket = _ticket("SN-DELIVERY")
        current_ticket["simpress"].update({
            "ordens_venda": ["OV_15799764"],
            "descricoes_produto": ["Notebook modelo novo"],
            "previsoes_entrega": ["15/09/2026"],
            "cidades_entrega": ["Maringá"],
            "enderecos_entrega": [],
            "pedido_em_andamento": False,
        })
        comparison = compare_ticket_snapshots(
            {"chamados": [previous_ticket]}, {"chamados": [current_ticket]},
        )
        changed_fields = {
            field["campo"]
            for row in comparison["mudancas"]["alterados"]
            for field in row["campos"]
        }
        self.assertTrue({
            "Descrição do produto Simpress", "Previsão de entrega Simpress",
            "Cidade de entrega Simpress", "Endereço de entrega Simpress",
        }.issubset(changed_fields))

        current_ticket["simpress"].update({
            "descricoes_produto": ["Notebook modelo novo"],
            "previsoes_entrega": ["15/09/2026"],
            "cidades_entrega": ["Maringá"],
            "enderecos_entrega": ["Avenida Central, 500, Maringá - PR"],
            "pedido_em_andamento": True,
        })
        content = build_ticket_workbook({"atualizado_em": "2026-10-10"}, [current_ticket], {})
        workbook = openpyxl.load_workbook(BytesIO(content), data_only=True)
        sheet = workbook["Chamados"]
        columns = {cell.value: index for index, cell in enumerate(sheet[1], start=1)}
        self.assertEqual(sheet.cell(2, columns["OV Simpress"]).value, "OV_15799764")
        self.assertEqual(sheet.cell(2, columns["Descrição do produto"]).value, "Notebook modelo novo")
        self.assertEqual(sheet.cell(2, columns["Cidade de entrega"]).value, "Maringá")
        self.assertEqual(sheet.cell(2, columns["Endereço de entrega"]).value, "Avenida Central, 500, Maringá - PR")
        self.assertEqual(sheet.cell(2, columns["Previsão de entrega"]).value, "15/09/2026")
        workbook.close()

        current_ticket["simpress"]["pedido_em_andamento"] = False
        hidden_address = openpyxl.load_workbook(
            BytesIO(build_ticket_workbook({"atualizado_em": "2026-10-10"}, [current_ticket], {})),
            data_only=True,
        )
        hidden_columns = {cell.value: index for index, cell in enumerate(hidden_address["Chamados"][1], start=1)}
        self.assertEqual(
            hidden_address["Chamados"].cell(2, hidden_columns["Endereço de entrega"]).value,
            None,
        )
        hidden_address.close()

    def test_oracle_description_is_compared_and_exported(self):
        previous = _ticket("SN-DESCRIPTION")
        previous["oracle"][0]["descricao"] = "Solicito diagnóstico do equipamento."
        current = _ticket("SN-DESCRIPTION")
        long_description = "Solicito a troca do teclado e do mouse. " * 20
        current["oracle"][0]["descricao"] = long_description
        current["oracle"][0].update({
            "logradouro": "R Caeté", "numero_endereco": "150", "bairro": "Prado Velho",
            "cidade": "Curitiba", "atendido_pela_inibicao": "Não", "nome_filial": "SIMPRESS - PR",
        })
        without_description = _ticket("SN-SEM-DESCRICAO")
        without_description["oracle"][0]["descricao"] = ""

        comparison = compare_ticket_snapshots(
            {"chamados": [previous]}, {"chamados": [current]},
        )
        changed_fields = [
            field["campo"]
            for row in comparison["mudancas"]["alterados"]
            for field in row["campos"]
        ]
        self.assertIn("Descrição do chamado Oracle", changed_fields)
        self.assertTrue({
            "Logradouro Oracle", "Número do endereço Oracle", "Bairro Oracle", "Cidade Oracle",
            "Atendido pela inibição Oracle", "Nome da filial Oracle",
        }.issubset(changed_fields))

        workbook = openpyxl.load_workbook(
            BytesIO(build_ticket_workbook({"atualizado_em": "2026-10-10"}, [current, without_description], {})),
            data_only=True,
        )
        sheet = workbook["Chamados"]
        description_column = next(
            index for index, cell in enumerate(sheet[1], start=1)
            if cell.value == "Descrição do chamado Oracle"
        )
        self.assertEqual(sheet.cell(2, description_column).value, long_description)
        self.assertFalse(sheet.cell(2, description_column).alignment.wrap_text)
        self.assertEqual(sheet.row_dimensions[2].height, sheet.row_dimensions[3].height)
        exported_columns = {cell.value: index for index, cell in enumerate(sheet[1], start=1)}
        self.assertEqual(sheet.cell(2, exported_columns["Logradouro Oracle"]).value, "R Caeté")
        self.assertEqual(sheet.cell(2, exported_columns["Número do endereço Oracle"]).value, "150")
        self.assertEqual(sheet.cell(2, exported_columns["Bairro Oracle"]).value, "Prado Velho")
        self.assertEqual(sheet.cell(2, exported_columns["Cidade Oracle"]).value, "Curitiba")
        self.assertEqual(sheet.cell(2, exported_columns["Atendido pela inibição Oracle"]).value, "Não")
        self.assertEqual(sheet.cell(2, exported_columns["Nome da filial Oracle"]).value, "SIMPRESS - PR")
        workbook.close()

    def test_oracle_service_orders_export_in_descending_numeric_order(self):
        ticket = _ticket("SN-OS-ORDER")
        ticket["simpress"]["ordens_servico"] = ["7124895", "7134662"]
        ticket["oracle"] = [
            {"solicitacao": "REQ-OLD", "ordem_servico": "7124895", "descricao": "OS anterior"},
            {"solicitacao": "REQ-NEW", "ordem_servico": "7134662", "descricao": "OS atual"},
        ]

        workbook = openpyxl.load_workbook(
            BytesIO(build_ticket_workbook({"atualizado_em": "2026-10-10"}, [ticket], {})),
            data_only=True,
        )
        sheet = workbook["Chamados"]
        order_column = next(index for index, cell in enumerate(sheet[1], start=1) if cell.value == "OS Oracle")
        simpress_order_column = next(index for index, cell in enumerate(sheet[1], start=1) if cell.value == "OS Simpress")
        self.assertEqual(order_column, simpress_order_column + 1)
        self.assertEqual([sheet.cell(row, order_column).value for row in (2, 3)], ["7134662", "7124895"])
        self.assertEqual(sheet.cell(2, simpress_order_column).value, "7134662, 7124895")
        workbook.close()

    def test_sales_order_is_included_in_simpress_history_comparison(self):
        previous = _ticket("SN-OV")
        current = _ticket("SN-OV")
        previous["simpress"]["ordens_venda"] = ["OV_15799763"]
        current["simpress"]["ordens_venda"] = ["OV_15799764"]

        comparison = compare_ticket_snapshots(
            {"chamados": [previous]}, {"chamados": [current]},
        )

        changed_fields = {
            field["campo"]
            for row in comparison["mudancas"]["alterados"]
            for field in row["campos"]
        }
        self.assertIn("Ordem de venda (OV) Simpress", changed_fields)

    def test_legacy_report_gets_a_stable_snapshot_id_and_export_is_a_valid_filtered_xlsx(self):
        legacy = {"atualizado_em": "2026-10-09", "fontes": {}, "resumo": {}, "chamados": [_ticket()]}
        first = ticket_report_snapshots(legacy)
        second = ticket_report_snapshots(legacy)
        self.assertEqual(first[0]["id"], second[0]["id"])

        filtered = filter_ticket_records(legacy["chamados"], relation="conferida")
        content = build_ticket_workbook(first[0], filtered, {"relation": "conferida"})
        workbook = openpyxl.load_workbook(BytesIO(content), data_only=True)
        self.assertEqual(workbook.sheetnames, ["Resumo", "Chamados", "Conferência das relações", "Linha do tempo"])
        sheet = workbook["Chamados"]
        self.assertEqual(sheet.max_row, 2)
        self.assertEqual(sheet.cell(2, 1).value, "SN-1")
        self.assertEqual(sheet.cell(1, 1).value, "Série")

        unsafe = _ticket("=1+1")
        unsafe_content = build_ticket_workbook(first[0], [unsafe], {})
        unsafe_workbook = openpyxl.load_workbook(BytesIO(unsafe_content), data_only=False)
        self.assertEqual(unsafe_workbook["Chamados"].cell(2, 1).value, "'=1+1")
        self.assertEqual(unsafe_workbook["Chamados"].cell(2, 1).data_type, "s")

    def test_current_screen_projection_keeps_latest_request_and_hides_raw_order_details(self):
        raw = {
            "id": "snapshot-1",
            "chamados": [{
                "serie": "SN-1",
                "simpress": {
                    "pedidos": ["100", "200"],
                    "pedidos_detalhados": [
                        {"identificador": "100", "datas_pedido": ["01/09/2026"]},
                        {"identificador": "200", "datas_pedido": ["01/10/2026"]},
                    ],
                },
            }],
        }

        displayed = normalize_ticket_snapshot(raw)

        self.assertEqual(displayed["chamados"][0]["simpress"]["pedidos"], ["200"])
        self.assertNotIn("pedidos_detalhados", displayed["chamados"][0]["simpress"])
        self.assertEqual(len(raw["chamados"][0]["simpress"]["pedidos_detalhados"]), 2)
        self.assertEqual(raw["chamados"][0]["simpress"]["pedidos"], ["100", "200"])

    def test_snapshot_retention_keeps_only_the_50_most_recent_versions(self):
        history = [
            {"id": f"version-{index}", "atualizado_em": f"2026-10-{(index % 28) + 1:02d}", "chamados": []}
            for index in range(60)
        ]
        report = {**history[-1], "snapshot_id": history[-1]["id"], "historico": history}
        snapshots = ticket_report_snapshots(report)
        self.assertEqual(len(snapshots), 50)
        self.assertEqual(snapshots[0]["id"], "version-10")
        self.assertEqual(snapshots[-1]["id"], "version-59")


    def test_os_signal_envio_tecnico_matches_only_narrow_phrases(self):
        def flag(texto):
            snapshot = {"atualizado_em": "2026-11-09T12:00:00-03:00", "chamados": [{"serie": "S1", "oracle": [{"descricao": texto}]}]}
            return annotate_ticket_os_signals(snapshot)["chamados"][0]["oracle"][0]["envio_tecnico"]

        for texto in (
            "Solicito o envio de um técnico", "solicito o envio de um tecnico",
            "Preciso de um técnico para vir aqui", "Preciso de um técnico para fazer o colaborador assinar",
            "Visita técnica agendada", "Atendimento PRESENCIAL", "Atendimento in loco",
            "Não liga. Solicito envio de técnico", "Notebook sem rede, precisa de técnico",
        ):
            self.assertTrue(flag(texto), texto)
        for texto in (
            "vai precisar assinar o laudo técnico", "Solicito suporte para o equipamento.", "", None,
            "Não precisa de técnico", "Sem necessidade de atendimento presencial", "nao e necessario envio de tecnico",
        ):
            self.assertFalse(flag(texto), texto)

    def test_os_signal_dias_aberta_counts_calendar_days_to_the_import(self):
        def days(criacao, conclusao="", atualizado="2026-11-09T12:38:17-03:00", status=""):
            snapshot = {"atualizado_em": atualizado, "chamados": [{"serie": "S1", "oracle": [
                {"data_criacao": criacao, "data_conclusao": conclusao, "status": status}]}]}
            return annotate_ticket_os_signals(snapshot)["chamados"][0]["oracle"][0]["dias_aberta"]

        self.assertEqual(days("03/11/2026 10:00"), 6)
        self.assertEqual(days("03/11/2026"), 6)
        self.assertEqual(days("09/11/2026 08:00"), 0)
        self.assertIsNone(days("03/11/2026 10:00", conclusao="05/11/2026 09:00"))
        self.assertIsNone(days("data inválida"))
        self.assertIsNone(days(""))
        self.assertIsNone(days("10/11/2026 10:00"))
        self.assertIsNone(days("03/11/2026 10:00", atualizado=""))
        self.assertIsNone(days("03/11/2026 10:00", status="Cancelada"))

    def test_os_signal_aberta_no_oracle_follows_the_same_closed_rule(self):
        def aberta(**campos):
            snapshot = {"atualizado_em": "2026-11-09T12:38:17-03:00", "chamados": [{"serie": "S1", "oracle": [campos]}]}
            return annotate_ticket_os_signals(snapshot)["chamados"][0]["oracle"][0]["aberta_no_oracle"]

        self.assertIs(aberta(data_criacao="03/11/2026", status="Em andamento"), True)
        self.assertIs(aberta(data_criacao="03/11/2026"), True)
        self.assertIs(aberta(status="Cancelada"), False)
        self.assertIs(aberta(status="Em andamento", sub_status="Finalizado"), False)
        self.assertIs(aberta(status="Aberto", data_conclusao="05/11/2026 09:00"), False)

    def test_os_signals_return_a_copy_and_leave_the_input_untouched(self):
        snapshot = {"atualizado_em": "2026-11-09", "chamados": [{"serie": "S1", "oracle": [
            {"descricao": "Envio de técnico", "data_criacao": "08/11/2026"}]}]}
        annotated = annotate_ticket_os_signals(snapshot)
        self.assertEqual(annotated["chamados"][0]["oracle"][0]["dias_aberta"], 1)
        self.assertNotIn("envio_tecnico", snapshot["chamados"][0]["oracle"][0])
        self.assertNotIn("dias_aberta", snapshot["chamados"][0]["oracle"][0])
        self.assertNotIn("envio_tecnico", normalize_ticket_snapshot(snapshot)["chamados"][0]["oracle"][0])


if __name__ == "__main__":
    unittest.main()
