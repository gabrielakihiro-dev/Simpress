import logging
import tempfile
import unittest
import unittest.mock
from pathlib import Path

from core.errors import DomainValidationError

from domains import effective_alias


def endpoint_index(records):
    return effective_alias.build_endpoint_alias_index(records)


def equipment(serial, simpress_alias="SIMPRESS-ALIAS", manual_alias=None):
    item = {"serial": serial, "_apelido_base": simpress_alias}
    if manual_alias is not None:
        item["_apelido_local"] = manual_alias
        item["_apelido_manual_override"] = True
    return item


class ManualAliasMarkerTests(unittest.TestCase):
    def test_marker_is_appended_once(self):
        mark = effective_alias.with_manual_alias_marker
        self.assertEqual(mark("PRNOTETI024 Gabriel"), "PRNOTETI024 Gabriel (M)")
        self.assertEqual(mark("PRNOTETI024 Gabriel (M)"), "PRNOTETI024 Gabriel (M)")
        self.assertEqual(mark("  PRNOTETI024 Gabriel(m)  "), "PRNOTETI024 Gabriel (M)")

    def test_empty_alias_gets_no_marker(self):
        self.assertEqual(effective_alias.with_manual_alias_marker("  "), "")
        self.assertEqual(effective_alias.with_manual_alias_marker("(M)"), "")

    def test_strip_removes_only_trailing_marker(self):
        strip = effective_alias.strip_manual_alias_marker
        self.assertEqual(strip("HOST (M)"), "HOST")
        self.assertEqual(strip("HOST (M) 2"), "HOST (M) 2")


class EffectiveAliasPrecedenceTests(unittest.TestCase):
    def apply(self, item, index, **kwargs):
        effective_alias.apply_effective_alias(item, index, **kwargs)
        return item

    def test_manual_override_wins_over_unique_endpoint_hostname(self):
        index = endpoint_index([{"SERIAL": "s-1", "NOMEDOCOMPUTADOR": "PRNOTE-ENDPOINT"}])
        item = self.apply(equipment("S1", manual_alias="MANUAL"), index)
        self.assertEqual(item["apelido"], "MANUAL")
        self.assertEqual(item["invall_alias_status"], "aplicado")
        self.assertEqual(item["invall_alias_detail"], "Série associada ao Endpoint; o apelido manual prevalece.")

    def test_backup_hostname_with_known_city_wins_over_manual_override(self):
        for hostname in ("PRNOTEBKPCWB01", "PRNOTEBKCWB02", "PRNOTEBKPAB01", "PRNOTEBKP-CWB-01"):
            with self.subTest(hostname=hostname):
                index = endpoint_index([{"SERIAL": "S1", "NOMEDOCOMPUTADOR": hostname}])
                item = self.apply(equipment("S1", manual_alias="MANUAL (M)"), index)
                self.assertEqual(item["apelido"], hostname)
                self.assertEqual(item["invall_alias_status"], "aplicado")
                self.assertEqual(
                    item["invall_alias_detail"], "Hostname de backup do Endpoint; prevalece sobre o apelido manual.",
                )

    def test_backup_hostname_with_unknown_sigla_keeps_manual_override(self):
        index = endpoint_index([{"SERIAL": "S1", "NOMEDOCOMPUTADOR": "PRNOTEBKPXYZ01"}])
        item = self.apply(equipment("S1", manual_alias="MANUAL"), index)
        self.assertEqual(item["apelido"], "MANUAL")
        self.assertEqual(item["invall_alias_detail"], "Série associada ao Endpoint; o apelido manual prevalece.")

    def test_server_row_of_a_repeated_serial_does_not_make_it_a_duplicate(self):
        index = endpoint_index([
            {"SERIAL": "S1", "NOMEDOCOMPUTADOR": "PRNOTETREIN1"},
            {"SERIAL": "S1", "NOMEDOCOMPUTADOR": "PRNOTEABC"},
        ])
        self.assertEqual(index["unique"]["S1"], "PRNOTEABC")
        self.assertNotIn("S1", index["duplicates"])

    def test_unique_endpoint_hostname_wins_over_simpress_alias(self):
        index = endpoint_index([{"SERIAL": " s1 ", "NOMEDOCOMPUTADOR": "PRNOTE-ENDPOINT", "USUARIOSLOGADOS": "ana"}])
        item = self.apply(equipment("S1"), index)
        self.assertEqual(item["apelido"], "PRNOTE-ENDPOINT")
        self.assertEqual(item["usuarios_logados"], "ana")
        self.assertEqual(item["invall_alias_status"], "aplicado")

    def test_endpoint_user_index_prefers_last_logon_and_falls_back_for_legacy_rows(self):
        index = endpoint_index([
            {
                "SERIAL": "S1", "NOMEDOCOMPUTADOR": "PRNOTE-1",
                "USUARIODOULTIMOLOGON": "ultimo.logon", "USUARIOSLOGADOS": "usuario.grade",
            },
            {
                "SERIAL": "S2", "NOMEDOCOMPUTADOR": "PRNOTE-2",
                "USUARIODOULTIMOLOGON": "N/A", "USUARIOLOGADO": "usuario.legado",
            },
            {"SERIAL": "S3", "NOMEDOCOMPUTADOR": "PRNOTE-3", "USUARIOSLOGADOS": "usuario.antigo"},
        ])
        equipamentos = [equipment(serial) for serial in ("S1", "S2", "S3")]

        for item in equipamentos:
            self.apply(item, index)

        self.assertEqual([item["usuarios_logados"] for item in equipamentos], [
            "ultimo.logon", "usuario.legado", "usuario.antigo",
        ])

    def test_repeated_serial_takes_the_user_of_the_latest_verified_row(self):
        def rows(old, new):
            return [
                {"SERIAL": "S1", "NOMEDOCOMPUTADOR": "HOST-A", "USUARIOSLOGADOS": "antigo",
                 "ULTIMAVERIFICACAOCOMEXITO": old},
                {"SERIAL": "S1", "NOMEDOCOMPUTADOR": "HOST-B", "USUARIOSLOGADOS": "recente",
                 "ULTIMAVERIFICACAOCOMEXITO": new},
            ]

        item = self.apply(equipment("S1"), endpoint_index(rows("out 14, 2026 03:06 PM", "out 29, 2026 12:13 PM")))
        self.assertEqual((item["usuarios_logados"], item["usuarios_logados_candidatos"]), ("recente", []))
        self.assertEqual(item["invall_alias_status"], "aplicado_mais_recente")

        for case, old, new in (
            ("mesma data", "out 29, 2026 12:13 PM", "out 29, 2026 12:13 PM"),
            ("sem data", "", "out 29, 2026 12:13 PM"),
        ):
            with self.subTest(case):
                item = self.apply(equipment("S1"), endpoint_index(rows(old, new)))
                self.assertEqual(item["usuarios_logados"], "")
                self.assertEqual(item["usuarios_logados_candidatos"], ["antigo", "recente"])

    def test_simpress_alias_is_kept_without_a_unique_endpoint_hostname(self):
        index = endpoint_index([
            {"SERIAL": "DUP", "NOMEDOCOMPUTADOR": "HOST-A"},
            {"SERIAL": "DUP", "NOMEDOCOMPUTADOR": "HOST-B"},
            {"SERIAL": "BLANK", "NOMEDOCOMPUTADOR": ""},
        ])
        cases = {
            "DUP": "serie_invall_duplicada",
            "BLANK": "hostname_vazio",
            "MISSING": "serie_nao_encontrada",
        }
        for serial, status in cases.items():
            with self.subTest(serial=serial):
                item = self.apply(equipment(serial), index)
                self.assertEqual(item["apelido"], "SIMPRESS-ALIAS")
                self.assertEqual(item["invall_alias_status"], status)

    def test_duplicate_simpress_serial_and_unavailable_endpoint_keep_current_alias(self):
        index = endpoint_index([{"SERIAL": "S1", "NOMEDOCOMPUTADOR": "PRNOTE-ENDPOINT"}])
        item = self.apply(equipment("S1"), index, details_duplicate=True)
        self.assertEqual(item["apelido"], "SIMPRESS-ALIAS")
        self.assertEqual(item["invall_alias_status"], "serie_detalhes_duplicada")

        item = self.apply(equipment("S1"), effective_alias.unavailable_endpoint_alias_index())
        self.assertEqual(item["apelido"], "SIMPRESS-ALIAS")
        self.assertEqual(item["invall_alias_status"], "indisponivel")

    def test_export_aliases_prefer_unambiguous_manual_overrides(self):
        aliases = effective_alias.merge_export_aliases(
            {"S1": "HOST-1", "S2": "HOST-2", "S3": "HOST-3"},
            {"s1": "MANUAL-1", "S-3": "MANUAL-A", "s3": "MANUAL-B"},
        )
        self.assertEqual(aliases, {"S1": "MANUAL-1", "S2": "HOST-2", "S3": "HOST-3"})

    def test_export_aliases_keep_backup_hostname_over_manual_override(self):
        aliases = effective_alias.merge_export_aliases(
            {"S1": "PRNOTEBKPCWB01", "S2": "PRNOTEBKPXYZ01", "S3": "HOST-3"},
            {"s1": "MANUAL-1", "S2": "MANUAL-2", "S3": "MANUAL-3", "S4": "MANUAL-4"},
        )
        self.assertEqual(aliases, {"S1": "PRNOTEBKPCWB01", "S2": "MANUAL-2", "S3": "MANUAL-3", "S4": "MANUAL-4"})

    def test_manual_alias_for_serial_requires_a_single_normalized_match(self):
        overrides = {"s-1": "ONE", "S2": "A", "s2": "B"}
        self.assertEqual(effective_alias.manual_alias_for_serial(overrides, "S1", "fallback"), "ONE")
        self.assertEqual(effective_alias.manual_alias_for_serial(overrides, "S2", "fallback"), "fallback")
        self.assertEqual(effective_alias.manual_alias_for_serial(overrides, "", "fallback"), "fallback")

    def test_colliding_override_keys_with_the_same_alias_are_kept(self):
        overrides = {"ab-1": "MANUAL", "AB1": "MANUAL", "C2": "X", "c-2": "Y"}
        effective_alias._last_alias_conflicts = 0
        with self.assertLogs("domains.effective_alias", level="WARNING") as logs:
            aliases = effective_alias.manual_aliases_by_serial(overrides)
        self.assertEqual(aliases, {"AB1": "MANUAL"})
        self.assertIn("1 série(s)", logs.output[0])
        self.assertNotIn("C2", logs.output[0])
        with self.assertNoLogs("domains.effective_alias", level="WARNING"):
            effective_alias.manual_aliases_by_serial(overrides)


class EndpointAliasIndexTests(unittest.TestCase):
    def test_index_separates_unique_duplicate_and_blank_rows(self):
        index = endpoint_index([
            {"SERIAL": "S1", "NOMEDOCOMPUTADOR": "HOST-1", "USUARIOSLOGADOS": "N/A"},
            {"SERIAL": "DUP", "NOMEDOCOMPUTADOR": "HOST-A"},
            {"SERIAL": "DUP", "NOMEDOCOMPUTADOR": "HOST-B"},
            {"SERIAL": "", "NOMEDOCOMPUTADOR": "ORPHAN"},
            {"SERIAL": "BLANK", "NOMEDOCOMPUTADOR": ""},
        ])
        self.assertTrue(index["available"])
        self.assertEqual(index["unique"], {"S1": "HOST-1"})
        self.assertEqual(set(index["duplicates"]), {"DUP"})
        self.assertEqual(index["blank_serials"], [{"serie": "", "hostname": "ORPHAN"}])
        self.assertEqual(set(index["blank_hostnames"]), {"BLANK"})
        self.assertEqual(index["users"], {})

    def test_verified_by_serial_keeps_the_latest_dated_verification_per_serial(self):
        index = endpoint_index([
            {"SERIAL": "S1", "NOMEDOCOMPUTADOR": "HOST-1", "ULTIMAVERIFICACAOCOMEXITO": "2026-11-01T10:00:00+00:00"},
            {"SERIAL": "S1", "NOMEDOCOMPUTADOR": "HOST-1B", "ULTIMAVERIFICACAOCOMEXITO": "2026-11-05T10:00:00+00:00"},
            {"SERIAL": "S1", "NOMEDOCOMPUTADOR": "HOST-1C", "ULTIMAVERIFICACAOCOMEXITO": ""},
            {"SERIAL": "S2", "NOMEDOCOMPUTADOR": "HOST-2", "ULTIMAVERIFICACAOCOMEXITO": ""},
            {"SERIAL": "S3", "NOMEDOCOMPUTADOR": "HOST-3"},
        ])
        self.assertEqual(index["verified_by_serial"], {"S1": "2026-11-05T10:00:00+00:00"})

    def test_verified_by_serial_keeps_a_date_without_timezone_without_one(self):
        index = endpoint_index([
            {"SERIAL": "S1", "NOMEDOCOMPUTADOR": "HOST-1", "ULTIMAVERIFICACAOCOMEXITO": "05/11/2026 13:00"},
        ])
        self.assertEqual(index["verified_by_serial"], {"S1": "2026-11-05T13:00:00"})

    def test_unavailable_index_has_empty_verified_by_serial(self):
        self.assertEqual(effective_alias.unavailable_endpoint_alias_index()["verified_by_serial"], {})

    def test_review_items_keep_source_labels(self):
        index = endpoint_index([{"SERIAL": "S1", "NOMEDOCOMPUTADOR": "HOST-1"}])
        reasons = {item["serie"]: item["motivo"] for item in effective_alias.endpoint_alias_review_items(index, {"S2"})}
        self.assertEqual(reasons, {
            "S2": "Série não encontrada no endpoint; apelido atual preservado.",
            "S1": "Série não encontrada na Simpress; nenhum dado foi alterado.",
        })

    def test_unreadable_endpoint_returns_unavailable_index(self):
        with tempfile.TemporaryDirectory() as directory:
            endpoint_file = Path(directory) / "InvAll.xlsx"
            endpoint_file.write_bytes(b"fixture")

            def reject(*_args):
                raise DomainValidationError("invalid")

            services = effective_alias.EffectiveAliasServices(
                endpoint_upload_file=lambda: endpoint_file,
                validate_uploaded_workbook=reject,
                logger=logging.getLogger("tests.effective_alias"),
            )
            with self.assertLogs("tests.effective_alias", level="WARNING"):
                index = effective_alias.read_endpoint_alias_index(services)
            self.assertEqual(index, effective_alias.unavailable_endpoint_alias_index())

            missing = effective_alias.EffectiveAliasServices(
                endpoint_upload_file=lambda: Path(directory) / "missing.xlsx",
                validate_uploaded_workbook=reject,
                logger=logging.getLogger("tests.effective_alias"),
            )
            self.assertFalse(effective_alias.read_endpoint_alias_index(missing)["available"])

    def test_unchanged_endpoint_is_parsed_once_and_changes_are_read_again(self):
        with tempfile.TemporaryDirectory() as directory:
            endpoint_file = Path(directory) / "InvAll.xlsx"
            endpoint_file.write_bytes(b"fixture-1")
            reads = []

            def parse(file_bytes, role):
                reads.append(file_bytes)
                return {"records": [{"SERIAL": "S1", "NOMEDOCOMPUTADOR": file_bytes.decode()}]}

            services = effective_alias.EffectiveAliasServices(
                endpoint_upload_file=lambda: endpoint_file,
                validate_uploaded_workbook=parse,
                logger=logging.getLogger("tests.effective_alias"),
            )
            first = effective_alias.read_endpoint_alias_index(services)
            first["unique"]["S1"] = "CHANGED-BY-CALLER"
            removed = frozenset({("S1", effective_alias.normalize_reference_value("fixture-1"))})
            second = effective_alias.read_endpoint_alias_index(services, removed)
            self.assertEqual(len(reads), 1)
            self.assertEqual(second["unique"], {}, "removed hostnames still apply to cached rows")
            self.assertEqual(effective_alias.read_endpoint_alias_index(services)["unique"], {"S1": "fixture-1"})

            endpoint_file.write_bytes(b"fixture-22")
            self.assertEqual(effective_alias.read_endpoint_alias_index(services)["unique"], {"S1": "fixture-22"})
            self.assertEqual(len(reads), 2)

    def test_cached_rows_build_the_index_once_per_removed_set(self):
        with tempfile.TemporaryDirectory() as directory:
            endpoint_file = Path(directory) / "InvAll.xlsx"
            endpoint_file.write_bytes(b"fixture-1")
            services = effective_alias.EffectiveAliasServices(
                endpoint_upload_file=lambda: endpoint_file,
                validate_uploaded_workbook=lambda file_bytes, role: {
                    "records": [{"SERIAL": "S1", "NOMEDOCOMPUTADOR": file_bytes.decode()}]},
                logger=logging.getLogger("tests.effective_alias"),
            )
            builds = []
            original = effective_alias.build_endpoint_alias_index

            def counting(records, removed=frozenset()):
                builds.append(removed)
                return original(records, removed)

            with unittest.mock.patch.object(effective_alias, "build_endpoint_alias_index", counting):
                effective_alias.read_endpoint_alias_index(services)  # parses the file and fills the row cache
                cached = effective_alias.read_endpoint_alias_index(services)
                cached["unique"]["S1"] = "CHANGED-BY-CALLER"
                self.assertEqual(effective_alias.read_endpoint_alias_index(services)["unique"], {"S1": "fixture-1"},
                                 "callers do not share the cached index")
                self.assertEqual(len(builds), 2)

                removed = frozenset({("S1", effective_alias.normalize_reference_value("fixture-1"))})
                self.assertEqual(effective_alias.read_endpoint_alias_index(services, removed)["unique"], {})
                self.assertEqual(len(builds), 3, "a new removed set builds the index again")


def dup(*pairs, serial="SN9"):
    """Linhas repetidas no Endpoint: (hostname, última verificação)."""
    return [
        {"SERIAL": serial, "NOMEDOCOMPUTADOR": host, "ULTIMAVERIFICACAOCOMEXITO": when}
        for host, when in pairs
    ]


class ResolvedByRecencyTests(unittest.TestCase):
    OLD, NEW = "2026-11-16 10:00:00", "2026-11-26 10:00:00"

    def test_latest_row_wins_and_serial_stays_duplicated(self):
        index = endpoint_index(dup(("PRNOTEOLD", self.OLD), ("PRNOTENEW", self.NEW)))
        self.assertEqual(index["resolved_by_recency"], {"SN9": "PRNOTENEW"})
        self.assertIn("SN9", index["duplicates"])
        self.assertNotIn("SN9", index["unique"])

    def test_tie_missing_date_or_blank_latest_hostname_stay_ambiguous(self):
        cases = {
            "tie": dup(("A", self.NEW), ("B", self.NEW)),
            "no_date": dup(("A", self.OLD), ("B", "")),
            "blank_latest": dup(("A", self.OLD), ("", self.NEW)),
        }
        for name, records in cases.items():
            with self.subTest(name):
                self.assertEqual(endpoint_index(records)["resolved_by_recency"], {})

    def test_removed_pair_makes_serial_unique_not_resolved(self):
        records = dup(("PRNOTEOLD", self.OLD), ("PRNOTENEW", self.NEW))
        index = effective_alias.build_endpoint_alias_index(records, frozenset({("SN9", "PRNOTENEW")}))
        self.assertEqual(index["resolved_by_recency"], {})
        self.assertEqual(index["unique"], {"SN9": "PRNOTEOLD"})

    def test_apply_uses_latest_hostname(self):
        index = endpoint_index(dup(("PRNOTEOLD", self.OLD), ("PRNOTENEW", self.NEW)))
        item = equipment("SN9")
        effective_alias.apply_effective_alias(item, index)
        self.assertEqual(item["apelido"], "PRNOTENEW")
        self.assertEqual(item["invall_alias_status"], "aplicado_mais_recente")
        self.assertIn("verificação mais recente", item["invall_alias_detail"])

    def test_manual_override_keeps_precedence_but_backup_hostname_wins(self):
        index = endpoint_index(dup(("PRNOTEOLD", self.OLD), ("PRNOTENEW", self.NEW)))
        item = equipment("SN9", manual_alias="MANUAL (M)")
        effective_alias.apply_effective_alias(item, index)
        self.assertEqual(item["apelido"], "MANUAL (M)")
        backup = endpoint_index(dup(("PRNOTEOLD", self.OLD), ("PRNOTEBKPCWB002", self.NEW)))
        item = equipment("SN9", manual_alias="MANUAL (M)")
        effective_alias.apply_effective_alias(item, backup)
        self.assertEqual(item["apelido"], "PRNOTEBKPCWB002")

    def test_ambiguous_duplicate_keeps_current_alias(self):
        index = endpoint_index(dup(("A", self.NEW), ("B", self.NEW)))
        item = equipment("SN9")
        effective_alias.apply_effective_alias(item, index)
        self.assertEqual(item["invall_alias_status"], "serie_invall_duplicada")
        self.assertEqual(item["apelido"], "SIMPRESS-ALIAS")

    def test_review_item_names_the_chosen_hostname(self):
        index = endpoint_index(dup(("PRNOTEOLD", self.OLD), ("PRNOTENEW", self.NEW)) + dup(("A", self.NEW), ("B", self.NEW), serial="SN8"))
        motivos = {item["serie"]: item["motivo"] for item in effective_alias.endpoint_alias_review_items(index)}
        self.assertIn("verificação mais recente.", motivos["SN9"])
        self.assertNotIn("PRNOTENEW", motivos["SN9"])
        self.assertIn("nenhum hostname foi escolhido", motivos["SN8"])

    def test_export_uses_resolved_hostname(self):
        from domains import equipment_export

        index = endpoint_index(dup(("PRNOTEOLD", self.OLD), ("PRNOTENEW", self.NEW)))
        services = unittest.mock.Mock()
        services.load_modified_apelidos.return_value = {}
        aliases = equipment_export.get_export_aliases(services, index)
        self.assertEqual(aliases["SN9"], "PRNOTENEW")


class HostnamesAtualizadosTests(unittest.TestCase):
    OLD, NEW = "2026-11-16 10:00:00", "2026-11-26 10:00:00"

    def index(self, new_host="PRNOTENEW"):
        return endpoint_index(dup(("PRNOTEOLD", self.OLD), (new_host, self.NEW)))

    def test_first_run_without_base_lists_with_other_hostnames_as_previous(self):
        result = effective_alias.calcular_hostnames_atualizados(self.index(), {})
        self.assertEqual(result["aplicados"], {"SN9": "PRNOTENEW"})
        self.assertEqual(result["itens"], [{"serie": "SN9", "hostname_anterior": "PRNOTEOLD", "hostname_novo": "PRNOTENEW"}])

    def test_same_base_lists_nothing(self):
        result = effective_alias.calcular_hostnames_atualizados(self.index(), {"SN9": "PRNOTENEW"})
        self.assertEqual(result["itens"], [])
        self.assertEqual(result["aplicados"], {"SN9": "PRNOTENEW"})

    def test_change_uses_base_hostname_as_previous(self):
        result = effective_alias.calcular_hostnames_atualizados(self.index("PRNOTE3"), {"SN9": "PRNOTENEW"})
        self.assertEqual(result["itens"][0]["hostname_anterior"], "PRNOTENEW")
        self.assertEqual(result["itens"][0]["hostname_novo"], "PRNOTE3")

    def test_reader_missing_unreadable_and_valid(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "aviso.json"
            self.assertIsNone(effective_alias.ler_hostnames_atualizados(path))
            path.write_text("{quebrado", encoding="utf-8")
            self.assertEqual(effective_alias.ler_hostnames_atualizados(path), {"aplicados": {}, "itens": []})
            path.write_text('{"aplicados": {"A": "B"}, "itens": []}', encoding="utf-8")
            self.assertEqual(effective_alias.ler_hostnames_atualizados(path)["aplicados"], {"A": "B"})

    def test_import_stage_overwrites_file_each_time(self):
        from domains import inventory_update

        class Transaction:
            def stage_bytes(self, target, data, validator=None):
                Path(target).write_bytes(data)

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "aviso.json"
            services = unittest.mock.Mock(hostnames_atualizados_file=lambda: path)
            stage = inventory_update._stage_hostnames_atualizados
            stage(Transaction(), services, self.index())
            first = effective_alias.ler_hostnames_atualizados(path)
            self.assertEqual(len(first["itens"]), 1)
            stage(Transaction(), services, self.index())
            self.assertEqual(effective_alias.ler_hostnames_atualizados(path)["itens"], [])
            stage(Transaction(), services, self.index("PRNOTE3"))
            self.assertEqual(effective_alias.ler_hostnames_atualizados(path)["itens"][0]["hostname_anterior"], "PRNOTENEW")
            stage(Transaction(), services, effective_alias.unavailable_endpoint_alias_index())
            self.assertEqual(len(effective_alias.ler_hostnames_atualizados(path)["itens"]), 1)  # indisponível: não grava


if __name__ == "__main__":
    unittest.main()
