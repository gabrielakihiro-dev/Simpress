import copy
import unittest
import io
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from core.errors import DomainError
from domains.inventory_update import _build_commit_response

with patch("openpyxl.load_workbook", side_effect=RuntimeError("testes não acessam planilhas locais")):
    with redirect_stdout(io.StringIO()):
        import main


def source_table(records, sheet="Inventario"):
    return {"sheet": sheet, "headers": set(), "records": records}


class InventoryComparisonTests(unittest.TestCase):
    def test_synchronized_count_includes_only_unambiguous_entities_present_in_both_sources(self):
        endpoint = source_table([
            {"NOMEDOCOMPUTADOR": "PRNOTECWB01", "ROTULODESERVICONUMERODESERIE": "SN-MATCH"},
            {"NOMEDOCOMPUTADOR": "PRNOTECWB02", "ROTULODESERVICONUMERODESERIE": "SN-ENDPOINT"},
            {"NOMEDOCOMPUTADOR": "PRNOTECWB03", "ROTULODESERVICONUMERODESERIE": "SN-DUP"},
        ])
        details = source_table([
            {"NUMEROSERIE": "SN-MATCH", "APELIDO": "PRNOTECWB01", "CIDADE": "Curitiba"},
            {"NUMEROSERIE": "SN-DETAILS", "APELIDO": "PRNOTECWB04", "CIDADE": "Curitiba"},
            {"NUMEROSERIE": "SN-DUP", "APELIDO": "PRNOTECWB03", "CIDADE": "Curitiba"},
            {"NUMEROSERIE": "SN-DUP", "APELIDO": "PRNOTECWB03-ALT", "CIDADE": "Curitiba"},
        ])

        result = main.compare_uploaded_workbooks(endpoint, details, {})

        self.assertEqual(result["equipamentos_sincronizados"], 1)
        self.assertEqual(result["total_detalhes"], 4)
        self.assertEqual(result["ausentes_no_endpoint"][0]["serie"], "SN-DETAILS")
        self.assertEqual(result["ausentes_em_detalhes"][0]["serie"], "SN-ENDPOINT")
        self.assertTrue(any(item["serie"] == "SN-DUP" for item in result["registros_ambiguos"]))

    def test_endpoint_comparison_prioritizes_last_logon_and_keeps_legacy_fallback(self):
        rows = main._comparison_source_records(source_table([
            {
                "NOMEDOCOMPUTADOR": "PRNOTE-LAST",
                "SERIAL": "SN-LAST",
                "USUARIODOULTIMOLOGON": "ultimo.logon",
                "USUARIOSLOGADOS": "usuario.grade",
            },
            {
                "NOMEDOCOMPUTADOR": "PRNOTE-EMPTY",
                "SERIAL": "SN-EMPTY",
                "USUARIODOULTIMOLOGON": "N/A",
                "USUARIOLOGADO": "usuario.legado",
            },
            {
                "NOMEDOCOMPUTADOR": "PRNOTE-OLD",
                "SERIAL": "SN-OLD",
                "USUARIOSLOGADOS": "usuario.arquivo.antigo",
            },
        ]), "endpoint")

        self.assertEqual([row["usuario"] for row in rows], [
            "ultimo.logon", "usuario.legado", "usuario.arquivo.antigo",
        ])

    def test_usuario_administrador_marca_item_so_quando_verdadeiro(self):
        endpoint = source_table([
            {"NOMEDOCOMPUTADOR": "PRNOTEADM01", "SERIAL": "SN-ADM",
             "USUARIODOULTIMOLOGON": "fulano", "USUARIOSLOGADOS": "fulano, Administrador"},
            {"NOMEDOCOMPUTADOR": "PRNOTEOK01", "SERIAL": "SN-OK",
             "USUARIODOULTIMOLOGON": "fulano", "USUARIOSLOGADOS": "fulano"},
        ])
        result = main.compare_uploaded_workbooks(endpoint, source_table([]), {})
        itens = {item["serie"]: item for item in result["ausentes_em_detalhes"]}
        self.assertIs(itens["SN-ADM"]["usuario_administrador"], True)
        self.assertNotIn("usuario_administrador", itens["SN-OK"])
        self.assertEqual(itens["SN-ADM"]["usuario"], "fulano")

    # --- filtro Backup <Cidade> e Administrador (Resumo F3) ---

    @staticmethod
    def _ausente(computador, serie, usuario="", **extra):
        return {
            "computador": computador, "serie": serie, "usuario": usuario,
            "local_previsto": "Sem mapeamento de local",
            "fontes": {"no endpoint": "ausente", "EquipamentosDetalhes": "presente"},
            "ausente_em": ["no endpoint"], "fonte_ausente": "no endpoint", **extra,
        }

    @staticmethod
    def _evento(**listas):
        return {"id": "evt-sintetico", "horario": "2026-11-01T10:00:00-03:00", "comparacao": dict(listas)}

    def _view(self, evento, **kw):
        from domains.inventory_comparison import comparison_history_for_display
        return comparison_history_for_display(evento, **kw)["comparacao"]

    def test_backup_sem_usuario_e_ausente_fica_com_local_previsto(self):
        evento = self._evento(ausentes_no_endpoint=[self._ausente("BACKUP CURITIBA 03 (M)", "BRJB1")])
        antes = copy.deepcopy(evento)
        itens = self._view(evento)["ausentes_no_endpoint"]
        self.assertEqual([i["serie"] for i in itens], ["BRJB1"])
        self.assertEqual(itens[0]["local_previsto"], "Curitiba")
        self.assertEqual(evento, antes)

    def test_servidor_treinamento_some_da_visao_sem_alterar_o_evento_salvo(self):
        evento = self._evento(
            series_sem_mapeamento=[
                {"serie": "TREINGPV", "quantidade": 1, "exemplos": ["PRNOTETREINGPV1"]},
                {"serie": "YYY", "quantidade": 2, "exemplos": ["PRNOTETREINYYY1", "PRNOTEYYY01"]},
                {"serie": "WWW", "quantidade": 25, "exemplos": ["PRNOTETREINA1"] + [f"PRNOTEWWW{n}" for n in range(9)]},
                {"serie": "VVV", "quantidade": 12, "exemplos": ["PRNOTETREINA2"]},
            ],
            apelidos_sem_atualizacao=[
                {"serie": "SN-T3", "computador": "PRNOTETREINA3", "motivo": "x"},
            ],
            registros_ambiguos=[
                {"computador": "PRNOTETREINA4 / PRNOTETREINA5", "serie": "SN-T4"},
                {"computador": "PRNOTETREINA4 / PRNOTEYYY02", "serie": "SN-Y2"},
            ],
            ausentes_em_detalhes=[self._ausente("PRNOTETREINGPV1", "SN-T1"), self._ausente("PRNOTEYYY01", "SN-Y1")],
            sem_acesso_7_dias=[{"computador": "prnotetreinugp4", "serie": "SN-T2"}],
        )
        antes = copy.deepcopy(evento)
        view = self._view(evento)
        grupos = {g["serie"]: g for g in view["series_sem_mapeamento"]}
        self.assertEqual(list(grupos), ["YYY", "WWW", "VVV"])
        self.assertEqual(grupos["YYY"]["exemplos"], ["PRNOTEYYY01"])
        self.assertEqual(grupos["YYY"]["quantidade"], 1)
        self.assertEqual(grupos["WWW"]["quantidade"], 24)  # 25 no total, só 10 exemplos
        self.assertEqual(grupos["VVV"]["quantidade"], 11)  # sobra quantidade além dos exemplos: o grupo fica
        self.assertEqual(view["apelidos_sem_atualizacao"], [])
        self.assertEqual([r["serie"] for r in view["registros_ambiguos"]], ["SN-Y2"])
        self.assertNotIn("SN-T1", [i["serie"] for i in view["ausentes_em_detalhes"]])
        self.assertEqual(view["sem_acesso_7_dias"], [])
        self.assertEqual(evento, antes)

    def test_backup_com_usuario_do_item_some(self):
        evento = self._evento(ausentes_no_endpoint=[self._ausente("BACKUP CURITIBA 01 (M)", "BRJB2", "asoliveira")])
        self.assertEqual(self._view(evento)["ausentes_no_endpoint"], [])

    def test_backup_com_usuario_do_cadastro_some_e_so_consulta_candidatos(self):
        chamadas = []

        def com_usuario(series):
            chamadas.append(list(series))
            return {"BRJB3"}

        evento = self._evento(ausentes_no_endpoint=[
            self._ausente("BACKUP CURITIBA 01 (M)", "BRJB3"),
            self._ausente("Não encontrado 2", "BRJN2"),
        ])
        itens = self._view(evento, series_com_usuario=com_usuario)["ausentes_no_endpoint"]
        self.assertEqual([i["serie"] for i in itens], ["BRJN2"])
        self.assertEqual(chamadas, [["BRJB3"]])

    def test_backup_presente_no_endpoint_some(self):
        evento = self._evento(sem_acesso_7_dias=[
            {"computador": "Backup Paranavaí 01 (M)", "serie": "BRJB4", "dias_sem_verificacao": 9},
        ])
        self.assertEqual(self._view(evento)["sem_acesso_7_dias"], [])

    def test_nao_backup_ausente_sem_usuario_fica_inalterado(self):
        evento = self._evento(ausentes_no_endpoint=[self._ausente("Não encontrado 2", "BRJN2")])
        itens = self._view(evento)["ausentes_no_endpoint"]
        self.assertEqual(itens[0]["local_previsto"], "Sem mapeamento de local")

    def test_apelido_manual_vem_de_apelidos_manuais(self):
        evento = self._evento(ausentes_no_endpoint=[self._ausente("OUTRO TEXTO", "BRJB5")])
        itens = self._view(evento, apelidos_manuais={"BRJB5": "Backup Paranavaí 01 (M)"})["ausentes_no_endpoint"]
        self.assertEqual(itens[0]["local_previsto"], "Paranavaí")

    def test_administrador_some_de_divergencias_local_e_fica_em_ambiguos(self):
        evento = self._evento(
            divergencias_local=[{"computador": "PRNOTEAPU01", "serie": "SN-A1", "local_previsto": "Apucarana",
                                 "local_detalhes": "Londrina", "usuario_administrador": True}],
            registros_ambiguos=[{"computador": "PRNOTEAPU01", "serie": "SN-A1", "usuario_administrador": True}],
        )
        view = self._view(evento)
        self.assertEqual(view["divergencias_local"], [])
        self.assertEqual(len(view["registros_ambiguos"]), 1)

    def test_evento_antigo_sem_campo_usa_texto_do_usuario(self):
        item = self._ausente("PRMACAPU02", "SN-A2", ".\\Administrador")
        evento = self._evento(ausentes_em_detalhes=[item])
        self.assertEqual(self._view(evento)["ausentes_em_detalhes"], [])

    def test_serie_sem_mapeamento_pula_administrador_na_importacao(self):
        endpoint = source_table([
            {"NOMEDOCOMPUTADOR": "PRNOTEZZZ01", "SERIAL": "SN-Z1", "USUARIOSLOGADOS": "Administrador"},
            {"NOMEDOCOMPUTADOR": "PRNOTEYYY01", "SERIAL": "SN-Y1", "USUARIOSLOGADOS": "fulano"},
        ])
        result = main.compare_uploaded_workbooks(endpoint, source_table([]), {})
        self.assertEqual([s["serie"] for s in result["series_sem_mapeamento"]], ["YYY"])

    def test_notebook_do_sebrae_some_da_visao_sem_alterar_o_evento_salvo(self):
        cadastro = {"CWT0XX0X01": True, "BRJ5512X03": False, "BRJ0MON006": False, "BRJ100X0XX": True}
        evento = self._evento(
            sem_acesso_7_dias=[
                {"serie": "CWT0XX0X01", "computador": "PRNOTEFAKE1", "dias_sem_verificacao": 9},
                {"serie": "BRJ5512X03", "computador": "PRNOTEFAKE2", "dias_sem_verificacao": 9},
            ],
            divergencias_local=[{"serie": "CWT0XX0X01", "computador": "PRNOTEFAKE1", "local_previsto": "Curitiba"}],
            ausentes_no_endpoint=[
                self._ausente("MONITOR-FAKE", "BRJ0MON006"),  # monitor: fica
                self._ausente("PRNOTEFAKE7", "BRJ100X0XX"),  # notebook do Sebrae: sai
            ],
            ausentes_em_detalhes=[
                self._ausente("PRMACFAKE9", "CWT0XX0X99"),  # só no Endpoint: sai
                self._ausente("PRMACFAKE8", "BRJ5492X00"),  # só no Endpoint, prefixo Simpress: fica
            ],
        )
        evento["resumo"] = {"sem_acesso_7_dias": 2, "divergencias_local": 1, "ausentes_em_detalhes": 2, "ausentes_no_endpoint": 2}
        antes = copy.deepcopy(evento)
        view = self._view(evento, cadastro_sebrae=cadastro)
        self.assertEqual([i["serie"] for i in view["sem_acesso_7_dias"]], ["BRJ5512X03"])
        self.assertEqual(view["divergencias_local"], [])
        self.assertEqual([i["serie"] for i in view["ausentes_no_endpoint"]], ["BRJ0MON006"])
        self.assertEqual([i["serie"] for i in view["ausentes_em_detalhes"]], ["BRJ5492X00"])
        from domains.inventory_comparison import comparison_history_for_display
        resumo = comparison_history_for_display(evento, cadastro_sebrae=cadastro)["resumo"]
        for campo in ("sem_acesso_7_dias", "divergencias_local", "ausentes_em_detalhes", "ausentes_no_endpoint"):
            self.assertEqual(resumo[campo], len(view[campo]), campo)
        self.assertEqual(evento, antes)
        # Sem cadastro a visão é a de antes da regra.
        sem_regra = self._view(evento)
        self.assertEqual(len(sem_regra["sem_acesso_7_dias"]), 2)
        self.assertEqual(len(sem_regra["ausentes_em_detalhes"]), 2)
        self.assertEqual(len(sem_regra["ausentes_no_endpoint"]), 2)

    def test_servidor_treinamento_do_endpoint_e_ignorado_em_tudo(self):
        endpoint = source_table([
            {"NOMEDOCOMPUTADOR": "PRNOTETREINGPV1", "SERIAL": "SN-T1", "USUARIOSLOGADOS": "fulano"},
            {"NOMEDOCOMPUTADOR": "prnotetreinugp4", "SERIAL": "SN-T2", "USUARIOSLOGADOS": "fulano"},
            {"NOMEDOCOMPUTADOR": "PRNOTETREINA1", "SERIAL": "SN-T3", "USUARIOSLOGADOS": "fulano"},
            {"NOMEDOCOMPUTADOR": "PRNOTEYYY01", "SERIAL": "SN-Y1", "USUARIOSLOGADOS": "fulano"},
        ])
        result = main.compare_uploaded_workbooks(endpoint, source_table([]), {})
        self.assertEqual([s["serie"] for s in result["series_sem_mapeamento"]], ["YYY"])
        self.assertNotIn("TREIN", str(result).upper())
        self.assertEqual(result["total_endpoint"], 1)

    def test_serie_sem_mapeamento_com_administrador_entre_usuarios_logados(self):
        def codigos(logados):
            endpoint = source_table([{
                "NOMEDOCOMPUTADOR": "PRNOTEYYY01", "SERIAL": "SN-Y1",
                "USUARIODOULTIMOLOGON": "fulano", "USUARIOSLOGADOS": logados,
            }])
            result = main.compare_uploaded_workbooks(endpoint, source_table([]), {})
            return [s["serie"] for s in result["series_sem_mapeamento"]]

        self.assertEqual(codigos("fulano, Administrador"), [])
        self.assertEqual(codigos("fulano"), ["YYY"])

    def test_wrapper_do_main_usa_apelido_manual_usuario_do_cadastro_e_tolera_falha(self):
        def evento():
            return self._evento(ausentes_no_endpoint=[self._ausente("OUTRO TEXTO", "BRJW1")])

        def lista(view):
            return view["comparacao"]["ausentes_no_endpoint"]

        manual = {"BRJW1": "BACKUP CURITIBA 03 (M)"}
        with patch.object(main, "load_modified_apelidos", return_value=manual):
            self.assertEqual(lista(main.comparison_history_for_display(evento()))[0]["local_previsto"], "Curitiba")
            with patch.object(main.user_changes, "logged_users_for_series",
                              return_value={"usuarios": {"BRJW1": {"usuario": "fulano"}}}):
                self.assertEqual(lista(main.comparison_history_for_display(evento())), [])
        with patch.object(main, "load_modified_apelidos", side_effect=main.LocalJsonCorruptionError("x")):
            self.assertEqual(len(lista(main.comparison_history_for_display(evento()))), 1)

    def test_backup_em_ausentes_no_endpoint_sem_campos_de_fonte_continua_aparecendo(self):
        item = {"computador": "BACKUP CURITIBA 03 (M)", "serie": "BRJL1"}
        evento = self._evento(ausentes_no_endpoint=[item])
        itens = self._view(evento)["ausentes_no_endpoint"]
        self.assertEqual([i["serie"] for i in itens], ["BRJL1"])

    def test_texto_administrador_do_cadastro_em_ausentes_no_endpoint_nao_remove(self):
        evento = self._evento(ausentes_no_endpoint=[self._ausente("PRNOTEX01", "BRJL2", "Administrador")])
        self.assertEqual(len(self._view(evento)["ausentes_no_endpoint"]), 1)

    def test_wrapper_do_main_tolera_erro_de_dominio_ao_ler_usuarios(self):
        from core.errors import DomainBusyError
        evento = self._evento(ausentes_no_endpoint=[self._ausente("BACKUP CURITIBA 03 (M)", "BRJL3")])
        with patch.object(main, "load_modified_apelidos", return_value={}), \
                patch.object(main.user_changes, "logged_users_for_series", side_effect=DomainBusyError("x")):
            itens = main.comparison_history_for_display(evento)["comparacao"]["ausentes_no_endpoint"]
        self.assertEqual(len(itens), 1)

    def test_wrapper_do_main_tolera_erro_inesperado_ao_ler_apelidos(self):
        from core.errors import DomainBusyError
        evento = self._evento(ausentes_no_endpoint=[self._ausente("BACKUP CURITIBA 03 (M)", "BRJL4")])
        with patch.object(main, "load_modified_apelidos", side_effect=DomainBusyError("x")):
            itens = main.comparison_history_for_display(evento)["comparacao"]["ausentes_no_endpoint"]
        self.assertEqual(len(itens), 1)

    def test_stale_access_includes_exactly_seven_days_and_uses_current_category(self):
        reference = datetime(2026, 10, 12, 15, 30, tzinfo=timezone(timedelta(hours=-3)))
        ages = {
            "RECENT": timedelta(days=7) - timedelta(seconds=1),
            "BOUNDARY": timedelta(days=7),
            "OLDER": timedelta(days=7, seconds=1),
            "FUTURE": -timedelta(days=1),
        }
        records = [{
            "NOMEDOCOMPUTADOR": f"PRNOTE-{serial}",
            "SERIAL": serial,
            "ULTIMAVERIFICACAOCOMEXITO": (reference - age).astimezone(timezone.utc).isoformat(),
        } for serial, age in ages.items()]
        records.append({"NOMEDOCOMPUTADOR": "PRNOTE-UNKNOWN", "SERIAL": "UNKNOWN"})

        result = main.compare_uploaded_workbooks(
            source_table(records), source_table([]), {}, as_of=reference,
        )

        self.assertEqual(
            [key for key in result if key.startswith("sem_acesso_")],
            ["sem_acesso_7_dias"],
        )
        rows = result["sem_acesso_7_dias"]
        self.assertEqual([row["serie"] for row in rows], ["BOUNDARY", "OLDER"])
        self.assertEqual([row["dias_sem_verificacao"] for row in rows], [7, 7])
        event = {"id": "seven-day-boundary", "comparacao": result}
        view = main.comparison_history_for_display(event)
        self.assertEqual(view["resumo"]["sem_acesso_7_dias"], 2)
        self.assertTrue(all(row["anotacao_id"] for row in view["comparacao"]["sem_acesso_7_dias"]))

    def test_legacy_review_item_id_survives_display_filtering(self):
        hidden_review = {
            "serie": "SERIE-LOCAL-1",
            "computador": "PRNOTE-LOCAL-1",
            "motivo": "Série não encontrada na InvAll; apelido atual preservado.",
        }
        visible_review = {
            "serie": "SERIE-DUP-1",
            "computador": "PRNOTE-DUP-1, PRNOTE-DUP-2",
            "motivo": "Série duplicada na InvAll; nenhum hostname foi escolhido.",
        }
        event = {
            "id": "evento-anotacao-filtro",
            "comparacao": {"apelidos_sem_atualizacao": [hidden_review, visible_review]},
        }

        displayed = main.comparison_history_for_display(event)
        displayed_reviews = displayed["comparacao"]["apelidos_sem_atualizacao"]

        self.assertEqual(len(displayed_reviews), 1)
        self.assertEqual(
            displayed_reviews[0]["anotacao_id"],
            main.comparison_review_item_id(event["id"], 1, visible_review),
        )
        self.assertNotIn("anotacao_id", visible_review)

    def test_review_rows_are_removed_only_when_the_same_series_is_shown_elsewhere(self):
        review_items = [
            {
                "serie": "BRJ-DUP-MATCH",
                "computador": "PRNOTE-DUP-MATCH",
                "motivo": "Série duplicada no Endpoint; nenhum hostname foi escolhido.",
            },
            {
                "serie": "BRJ-DUP-STANDALONE",
                "computador": "PRNOTE-DUP-STANDALONE",
                "motivo": "Série duplicada no Endpoint; nenhum hostname foi escolhido.",
            },
            {
                "serie": "BRJ-MISSING-MATCH",
                "computador": "PRNOTE-MISSING-MATCH",
                "motivo": "Série não encontrada no Endpoint; apelido atual preservado.",
            },
            {
                "serie": "BRJ-MISSING-STANDALONE",
                "computador": "PRNOTE-MISSING-STANDALONE",
                "motivo": "Série não encontrada no Endpoint; apelido atual preservado.",
            },
        ]
        event = {
            "id": "evento-series-sobrepostas",
            "comparacao": {
                "apelidos_sem_atualizacao": review_items,
                "ausentes_no_endpoint": [{
                    "serie": "BRJ-MISSING-MATCH",
                    "computador": "PRNOTE-MISSING-MATCH",
                }],
                "correspondencias_ambiguas": [{
                    "tipo": "Número de série duplicado",
                    "chave": "BRJ-DUP-MATCH",
                    "mensagem": "Série repetida no Endpoint.",
                }],
            },
        }

        displayed = main.comparison_history_for_display(event)["comparacao"]

        self.assertEqual(
            [item["serie"] for item in displayed["apelidos_sem_atualizacao"]],
            ["BRJ-DUP-STANDALONE", "BRJ-MISSING-STANDALONE"],
        )
        self.assertEqual(
            [item["serie"] for item in displayed["ausentes_no_endpoint"]],
            ["BRJ-MISSING-MATCH"],
        )
        self.assertEqual(
            [item["serie"] for item in displayed["registros_ambiguos"]],
            ["BRJ-DUP-MATCH"],
        )

    def test_pinned_comparison_review_rows_receive_annotation_ids(self):
        review = {
            "serie": "BRJ-PINNED-1",
            "computador": "PRNOTE-PINNED-1",
            "motivo": "Série não encontrada na InvAll; apelido atual preservado.",
        }
        event = {
            "id": main.PINNED_COMPARISON_EVENT_ID,
            "horario": main.PINNED_COMPARISON_EVENT_TIME,
            "comparacao": {"apelidos_sem_atualizacao": [review]},
        }

        displayed = main.comparison_history_for_display(event)
        displayed_review = displayed["comparacao"]["apelidos_sem_atualizacao"][0]

        self.assertEqual(
            displayed_review["anotacao_id"],
            main.comparison_review_item_id(event["id"], 0, review),
        )

    def test_all_history_detail_categories_receive_stable_event_scoped_annotation_ids(self):
        filtered_endpoint = {"serie": "SERIE-IGNORADA", "computador": "PRNOTE-IGNORADO"}
        endpoint_row = {"serie": "BRM-ENDPOINT-1", "computador": "PRNOTE-ENDPOINT"}
        filtered_details = {"serie": "S-IGNORADA", "computador": "PRNOTE-IGNORADO"}
        details_row = {"serie": "S-DETALHES-1", "computador": "PRMAC-DETALHES"}
        filtered_location = {"serie": "S-CURITIBA", "computador": "PRNOTESJP01"}
        location_row = {"serie": "S-LOCAL-1", "computador": "PRNOTEAPU01"}
        event = {
            "id": "evento-anotacoes-categorias",
            "comparacao": {
                "sem_acesso_7_dias": [{"serie": "S-ACESSO", "computador": "PRNOTE-ACESSO"}],
                "ausentes_no_endpoint": [filtered_endpoint, endpoint_row],
                "ausentes_em_detalhes": [filtered_details, details_row],
                "divergencias_local": [filtered_location, location_row],
                "correspondencias_ambiguas": [{"tipo": "Série duplicada", "chave": "S-DUP", "mensagem": "Revisar"}],
                "registros_ambiguos": [{"serie": "S-AMB", "computador": "PRNOTE-AMB", "motivo": "Sem correspondência única"}],
                "series_sem_mapeamento": [{"serie": "ZZ-SEM-LOCAL", "quantidade": 2, "exemplos": ["PRNOTE-X"]}],
            },
        }

        displayed = main.comparison_history_for_display(event)["comparacao"]
        visible_rows = [
            displayed["sem_acesso_7_dias"][0],
            displayed["ausentes_no_endpoint"][0],
            displayed["ausentes_em_detalhes"][0],
            displayed["divergencias_local"][0],
            displayed["correspondencias_ambiguas"][0],
            displayed["registros_ambiguos"][0],
            displayed["series_sem_mapeamento"][0],
        ]

        self.assertEqual(len({row["anotacao_id"] for row in visible_rows}), len(visible_rows))
        self.assertEqual(
            displayed["ausentes_no_endpoint"][0]["anotacao_id"],
            main.comparison_annotation_item_id(event["id"], "ausentes_no_endpoint", 1, endpoint_row),
        )
        self.assertEqual(
            displayed["ausentes_em_detalhes"][0]["anotacao_id"],
            main.comparison_annotation_item_id(event["id"], "ausentes_em_detalhes", 1, details_row),
        )
        self.assertEqual(
            displayed["divergencias_local"][0]["anotacao_id"],
            main.comparison_annotation_item_id(event["id"], "divergencias_local", 1, location_row),
        )
        self.assertNotIn("anotacao_id", endpoint_row)
        self.assertNotIn("anotacao_id", details_row)
        self.assertNotIn("anotacao_id", location_row)

    def test_two_sources_report_absence_and_location_without_comparing_ip(self):
        endpoint = source_table([
            {"NOMEDOCOMPUTADOR": "PRNOTEAPU01", "ROTULODESERVICONUMERODESERIE": "S-001", "IP": "10.0.0.1"},
            {"NOMEDOCOMPUTADOR": "PRNOTESJP02", "ROTULODESERVICONUMERODESERIE": "S-002", "IP": "10.0.0.2"},
            {"NOMEDOCOMPUTADOR": "PRNOTETI03", "ROTULODESERVICONUMERODESERIE": "S-003", "IP": "10.0.0.3"},
            {"NOMEDOCOMPUTADOR": "PRNOTELON04", "ROTULODESERVICONUMERODESERIE": "", "IP": "10.0.0.4"},
            {"NOMEDOCOMPUTADOR": "PRNOTECAS05", "ROTULODESERVICONUMERODESERIE": "S-005", "IP": "10.0.0.5"},
        ])
        details = source_table([
            {"NUMEROSERIE": "S-001", "APELIDO": "Nome alterado", "CIDADE": "Araucária", "IP": "10.0.0.99"},
            {"NUMEROSERIE": "S-002", "APELIDO": "PRNOTESJP02", "CIDADE": "São José dos Pinhais", "IP": "10.0.0.2"},
            {"NUMEROSERIE": "S-003", "APELIDO": "PRNOTETI03", "CIDADE": "Curitiba UTIC", "IP": "10.0.0.3"},
            {"NUMEROSERIE": "S-004", "APELIDO": "PRNOTELON04", "CIDADE": "Londrina", "IP": "10.0.0.4"},
            {"NUMEROSERIE": "S-006", "APELIDO": "PRNOTEFOZ06", "CIDADE": "Foz do Iguaçu", "IP": "10.0.0.6"},
        ])
        result = main.compare_uploaded_workbooks(endpoint, details, {
            "endpoint": "endpoint-teste.xlsx",
            "detalhes": "detalhes-teste.xlsx",
        })

        self.assertEqual({item["serie"] for item in result["ausentes_no_endpoint"]}, {"S-006"})
        self.assertEqual({item["serie"] for item in result["ausentes_em_detalhes"]}, {"S-005"})
        self.assertEqual(len(result["divergencias_local"]), 1)
        self.assertEqual(result["divergencias_local"][0]["serie"], "S-001")
        self.assertNotIn("divergencias_endereco", result)
        self.assertNotIn("ausentes_na_base_principal", result)
        self.assertNotIn("S-001", {item["serie"] for item in result["ausentes_em_detalhes"]})
        self.assertNotIn("S-002", {item["serie"] for item in result["divergencias_local"]})

    def test_unique_alias_can_match_when_serial_is_missing(self):
        endpoint = source_table([
            {"NOMEDOCOMPUTADOR": "PRNOTELON04", "ROTULODESERVICONUMERODESERIE": ""},
        ])
        details = source_table([
            {"NUMEROSERIE": "S-004", "APELIDO": "PRNOTELON04", "CIDADE": "Londrina"},
        ])
        result = main.compare_uploaded_workbooks(endpoint, details, {})

        self.assertEqual(result["ausentes_no_endpoint"], [])
        self.assertEqual(result["ausentes_em_detalhes"], [])

    def test_duplicate_serial_is_flagged_and_not_selected_as_a_single_row(self):
        endpoint = source_table([
            {"NOMEDOCOMPUTADOR": "PRNOTEFOZ08", "ROTULODESERVICONUMERODESERIE": "S-008"},
        ])
        details = source_table([
            {"NUMEROSERIE": "S-008", "APELIDO": "PRNOTEFOZ08", "CIDADE": "Foz do Iguaçu"},
            {"NUMEROSERIE": "S-008", "APELIDO": "PRNOTEFOZ08-ALT", "CIDADE": "Foz do Iguaçu"},
        ])
        result = main.compare_uploaded_workbooks(endpoint, details, {})

        self.assertTrue(any(issue["tipo"] == "Número de série duplicado" for issue in result["correspondencias_ambiguas"]))
        self.assertTrue(any(item["fontes"]["EquipamentosDetalhes"] == "ambíguo" for item in result["registros_ambiguos"]))
        self.assertEqual(result["ausentes_em_detalhes"], [])

    def test_duplicate_alias_is_ambiguous_when_it_is_the_only_match(self):
        endpoint = source_table([
            {"NOMEDOCOMPUTADOR": "PRNOTEMAR09", "ROTULODESERVICONUMERODESERIE": ""},
        ])
        details = source_table([
            {"NUMEROSERIE": "S-091", "APELIDO": "PRNOTEMAR09", "CIDADE": "Maringá"},
            {"NUMEROSERIE": "S-092", "APELIDO": "PRNOTEMAR09", "CIDADE": "Maringá"},
        ])
        result = main.compare_uploaded_workbooks(endpoint, details, {})

        self.assertTrue(any(issue["tipo"] == "Hostname/Apelido duplicado" for issue in result["correspondencias_ambiguas"]))
        self.assertEqual(result["ausentes_em_detalhes"], [])
        self.assertTrue(any(item["fontes"]["EquipamentosDetalhes"] == "ambíguo" for item in result["registros_ambiguos"]))

    def test_duplicate_hostname_warnings_are_bounded_and_deterministic(self):
        endpoint = source_table([
            {
                "NOMEDOCOMPUTADOR": "PRNOTEAPU-HOST-DUPLICADO",
                "ROTULODESERVICONUMERODESERIE": f"END-{index:03d}",
            }
            for index in range(100)
        ])
        details = source_table([
            {
                "NUMEROSERIE": f"DET-{index:03d}",
                "APELIDO": "PRNOTEAPU-HOST-DUPLICADO",
                "CIDADE": "Apucarana",
            }
            for index in range(100)
        ])

        first_result = main.compare_uploaded_workbooks(endpoint, details, {})
        second_result = main.compare_uploaded_workbooks(endpoint, details, {})
        issues = first_result["correspondencias_ambiguas"]
        hostname_issues = [item for item in issues if item["tipo"] == "Hostname/Apelido duplicado"]
        divergent_issues = [
            item for item in issues
            if item["tipo"] == "Série divergente para o mesmo hostname/Apelido"
        ]

        self.assertEqual(issues, second_result["correspondencias_ambiguas"])
        self.assertEqual(len(issues), 2)
        self.assertEqual(len(hostname_issues), 1)
        self.assertEqual(
            hostname_issues[0]["fontes"],
            [
                {"fonte": "Endpoint", "quantidade": 100},
                {"fonte": "EquipamentosDetalhes", "quantidade": 100},
            ],
        )
        self.assertEqual(len(divergent_issues), 1)
        divergent_issue = divergent_issues[0]
        self.assertEqual(divergent_issue["fontes"], [
            {"fonte": "Endpoint", "quantidade": 100},
            {"fonte": "EquipamentosDetalhes", "quantidade": 100},
        ])
        self.assertIn("10000 combinações", divergent_issue["mensagem"])
        self.assertIn("END-000, END-001, END-002", divergent_issue["mensagem"])
        self.assertIn("DET-000, DET-001, DET-002", divergent_issue["mensagem"])
        self.assertLess(len(divergent_issue["mensagem"]), 400)

    def test_sebrae_owned_serials_are_filtered_from_old_and_new_history_without_rewriting_events(self):
        owned_serials = [
            "BRT100XA01",
            "BRT100XA02",
            "BRT200XB0R",
            "BRT200XB0F",
            "BRT300XC01",
        ]
        result = main.compare_uploaded_workbooks(
            source_table([{"NOMEDOCOMPUTADOR": "PRNOTEAPU01", "ROTULODESERVICONUMERODESERIE": "BRT100XA01"}]),
            source_table([]),
            {},
        )
        self.assertEqual(result["ausentes_no_endpoint"], [])
        self.assertEqual(result["ausentes_em_detalhes"], [])

        owned_endpoint_items = [
            {"computador": f"PRNOTESEBRAE{index}", "serie": serial}
            for index, serial in enumerate(owned_serials, start=1)
        ]
        owned_detail_items = [
            {"computador": f"PRMAC-SEBRAE{index}", "serie": serial}
            for index, serial in enumerate(owned_serials, start=1)
        ]
        common_endpoint_item = {"computador": "PRNOTECOMUM01", "serie": "BRJ00000001"}
        common_detail_item = {"computador": "PRMAC-COMUM01", "serie": "BRJ00000002"}
        expected_endpoint_items = owned_endpoint_items + [common_endpoint_item]
        expected_detail_items = owned_detail_items + [common_detail_item]

        new_event = {
            "id": "evento-novo-ficticio",
            "horario": "2026-09-29T10:00:00-03:00",
            "arquivos_enviados": {"endpoint": "endpoint.xlsx", "detalhes": "detalhes.xlsx", "base_principal": "base.xlsx"},
            "resumo": {"ausentes_no_endpoint": 6, "ausentes_em_detalhes": 6, "ausentes_na_base_principal": 1, "divergencias_endereco": 1},
            "comparacao": {
                "ausentes_no_endpoint": expected_endpoint_items,
                "ausentes_em_detalhes": expected_detail_items,
                "ausentes_na_base_principal": [owned_endpoint_items[0]],
                "divergencias_endereco": [{"ip_endpoint": "10.0.0.1"}],
                "divergencias_local": [{"local_base_principal": "Apucarana", "local_detalhes": "Araucária"}],
                "arquivos_enviados": {"endpoint": "endpoint.xlsx", "detalhes": "detalhes.xlsx", "base_principal": "base.xlsx"},
                "correspondencias_ambiguas": [{"fontes": [{"fonte": "Endpoint"}, {"fonte": "Base principal"}]}],
                "registros_ambiguos": [{"fontes": {"Endpoint": "presente", "Base principal": "ambíguo"}}],
            },
        }
        displayed_new = main.comparison_history_for_display(new_event)
        self.assertEqual(
            [{key: value for key, value in item.items() if key != "anotacao_id"}
             for item in displayed_new["comparacao"]["ausentes_no_endpoint"]],
            [common_endpoint_item],
        )
        self.assertEqual(
            [{key: value for key, value in item.items() if key != "anotacao_id"}
             for item in displayed_new["comparacao"]["ausentes_em_detalhes"]],
            [common_detail_item],
        )
        self.assertEqual(displayed_new["resumo"]["ausentes_no_endpoint"], 1)
        self.assertEqual(displayed_new["resumo"]["ausentes_em_detalhes"], 1)
        self.assertNotIn("ausentes_na_base_principal", displayed_new["comparacao"])
        self.assertNotIn("divergencias_endereco", displayed_new["comparacao"])
        self.assertNotIn("local_base_principal", displayed_new["comparacao"]["divergencias_local"][0])
        self.assertEqual(displayed_new["comparacao"]["arquivos_enviados"], {"endpoint": "endpoint.xlsx", "detalhes": "detalhes.xlsx"})
        self.assertEqual(displayed_new["comparacao"]["correspondencias_ambiguas"][0]["fontes"], [{"fonte": "no endpoint"}])
        self.assertEqual(displayed_new["comparacao"]["registros_ambiguos"][0]["fontes"], {"no endpoint": "presente"})
        self.assertEqual(displayed_new["arquivos_enviados"], {"endpoint": "endpoint.xlsx", "detalhes": "detalhes.xlsx"})
        self.assertEqual(new_event["comparacao"]["ausentes_no_endpoint"], expected_endpoint_items)
        self.assertEqual(new_event["comparacao"]["ausentes_em_detalhes"], expected_detail_items)

        old_event = {
            "id": main.PINNED_COMPARISON_EVENT_ID,
            "horario": main.PINNED_COMPARISON_EVENT_TIME,
            "resumo": {"ausentes_no_endpoint": 6, "ausentes_em_detalhes": 6},
            "comparacao": {
                "ausentes_no_endpoint": expected_endpoint_items,
                "ausentes_em_detalhes": expected_detail_items,
            },
        }
        displayed_old = main.comparison_history_for_display(old_event)
        self.assertEqual(
            [{key: value for key, value in item.items() if key != "anotacao_id"}
             for item in displayed_old["comparacao"]["ausentes_no_endpoint"]],
            [common_endpoint_item],
        )
        self.assertEqual(
            [{key: value for key, value in item.items() if key != "anotacao_id"}
             for item in displayed_old["comparacao"]["ausentes_em_detalhes"]],
            [common_detail_item],
        )
        self.assertEqual(displayed_old["resumo"]["ausentes_no_endpoint"], 1)
        self.assertEqual(displayed_old["resumo"]["ausentes_em_detalhes"], 1)
        self.assertEqual(old_event["comparacao"]["ausentes_no_endpoint"], expected_endpoint_items)
        self.assertEqual(old_event["comparacao"]["ausentes_em_detalhes"], expected_detail_items)

    def test_legacy_history_event_without_update_filters_flag_leaves_without_sebrae_series(self):
        # O renderizador não filtra mais as séries do Sebrae: o backend entrega as listas já limpas,
        # inclusive para eventos antigos (sem filtros_atualizacao_aplicados) e para a resposta do envio.
        sebrae_variants = ["BRT100XA01", "brt100xa02", "BRT-200XB0R", " BRT 200XB0F ", "BRT300XC01"]
        common_endpoint_item = {"computador": "PRNOTECOMUM01", "serie": "BRJ00000001"}
        common_detail_item = {"computador": "PRMAC-COMUM01", "serie": "BRJ00000002"}
        event = {
            "id": "evento-antigo-ficticio",
            "horario": "2026-08-10T10:00:00-03:00",
            "resumo": {"ausentes_no_endpoint": 6, "ausentes_em_detalhes": 6},
            "comparacao": {
                "ausentes_no_endpoint": [
                    {"computador": f"PRNOTESEBRAE{index}", "serie": serie}
                    for index, serie in enumerate(sebrae_variants, start=1)
                ] + [common_endpoint_item],
                "ausentes_em_detalhes": [
                    {"computador": f"PRMAC-SEBRAE{index}", "serie": serie}
                    for index, serie in enumerate(sebrae_variants, start=1)
                ] + [common_detail_item],
            },
        }
        self.assertNotIn("filtros_atualizacao_aplicados", event["comparacao"])
        original = copy.deepcopy(event)

        def series(view, key):
            return [item["serie"] for item in view["comparacao"][key]]

        displayed = main.comparison_history_for_display(event)
        self.assertEqual(series(displayed, "ausentes_no_endpoint"), ["BRJ00000001"])
        self.assertEqual(series(displayed, "ausentes_em_detalhes"), ["BRJ00000002"])
        self.assertEqual(displayed["resumo"]["ausentes_no_endpoint"], 1)
        self.assertEqual(displayed["resumo"]["ausentes_em_detalhes"], 1)
        self.assertEqual(event, original)

        response = _build_commit_response(
            SimpleNamespace(comparison_history_for_display=main.comparison_history_for_display),
            event, [], {"stats_cache": {}, "equipamentos_cache": {}},
        )
        self.assertEqual(series(response, "ausentes_no_endpoint"), ["BRJ00000001"])
        self.assertEqual(series(response, "ausentes_em_detalhes"), ["BRJ00000002"])

    def test_serie_fora_do_mapa_fica_nas_listas_do_cadastro_e_sai_nas_do_endpoint(self):
        itens = [{"serie": "BRJ0MON999", "computador": "-"}, {"serie": "BRJ6000G11", "computador": "-"}]
        evento = self._evento(ausentes_no_endpoint=itens, divergencias_local=itens)
        view = self._view(evento, cadastro_sebrae={"OUTRA": False})
        self.assertEqual([i["serie"] for i in view["ausentes_no_endpoint"]], ["BRJ0MON999", "BRJ6000G11"])
        evento = self._evento(
            ausentes_em_detalhes=[{**i, "computador": "PRMAC01"} for i in itens]
            + [{"serie": "BRJ5512ABC", "computador": "PRMAC02"}],
            sem_acesso_7_dias=itens,
        )
        view = self._view(evento, cadastro_sebrae={"OUTRA": False})
        self.assertEqual([i["serie"] for i in view["ausentes_em_detalhes"]], ["BRJ5512ABC"])
        self.assertEqual(view["sem_acesso_7_dias"], [])

    def test_existing_hostname_classification_and_specific_prefix_order_are_preserved(self):
        self.assertEqual(main.location_for_computer_name("PRNOTEBACKUP123"), "Curitiba")
        self.assertEqual(main.location_for_computer_name("PRNOTEBACKUPSJP123"), "São José dos Pinhais")
        self.assertEqual(main.location_for_computer_name("PRNOTEBKPSJP123"), "São José dos Pinhais")
        self.assertEqual(main.location_for_computer_name("PRNOTETI123"), "Curitiba UTIC")
        self.assertEqual(main.location_for_computer_name("PRNOTESJP123"), "Curitiba")

        original_map = dict(main.SERIE_LOCAL_MAP)
        try:
            main.SERIE_LOCAL_MAP["AB"] = "Local curto"
            main.SERIE_LOCAL_MAP["ABCD"] = "Local específico"
            self.assertEqual(main.location_for_computer_name("PRNOTEABCD123"), "Local específico")
        finally:
            main.SERIE_LOCAL_MAP.clear()
            main.SERIE_LOCAL_MAP.update(original_map)

    def test_bkp_and_bk_hostname_city_or_sector_names_are_not_unmapped(self):
        hostname_locations = [
            ("PRNOTEBKPMARINGA001", "Maringá"),
            ("PRNOTEBKMARINGA002", "Maringá"),
            ("PRNOTEBKPPATOBRANCO003", "Pato Branco"),
            ("PRNOTEBKCORNELIOPROCOPIO004", "Cornélio Procópio"),
            ("PRNOTEBKPDIREX005", "Curitiba"),
            ("PRNOTEBKTI006", "Curitiba UTIC"),
        ]

        for hostname, expected_location in hostname_locations:
            with self.subTest(hostname=hostname):
                self.assertEqual(main.location_for_computer_name(hostname), expected_location)

        result = main.compare_uploaded_workbooks(
            source_table([
                {"NOMEDOCOMPUTADOR": hostname, "SERIAL": f"SERIAL-{index}"}
                for index, (hostname, _) in enumerate(hostname_locations, start=1)
            ]),
            source_table([]),
            {},
        )

        self.assertEqual(result["series_sem_mapeamento"], [])

    def test_multiple_matching_sheets_return_a_clear_error(self):
        tables = [
            {"sheet": "Endpoint 1", "headers": {"NOMEDOCOMPUTADOR", "SERIAL"}, "records": [{"SERIAL": "S1"}]},
            {"sheet": "Endpoint 2", "headers": {"HOSTNAME", "SERVICETAG"}, "records": [{"SERVICETAG": "S2"}]},
        ]

        with self.assertRaises(DomainError) as raised:
            main.select_upload_table(tables, "endpoint")

        self.assertIn("Endpoint 1", raised.exception.detail)
        self.assertIn("Endpoint 2", raised.exception.detail)
        self.assertIn("seleção automática foi cancelada", raised.exception.detail)

    def _vanished_hostname_items(self, details_rows):
        reference = datetime(2026, 10, 19, 12, 0, tzinfo=timezone(timedelta(hours=-3)))
        stale = (reference - timedelta(days=70)).isoformat()
        endpoint = [{"SERIAL": "CMVXKV7YCM", "NOMEDOCOMPUTADOR": "", "ULTIMAVERIFICACAOCOMEXITO": stale}]
        details = [
            {"SERIAL": serial, "APELIDO": alias, "CIDADE": "Curitiba"} for serial, alias in details_rows
        ]
        result = main.compare_uploaded_workbooks(
            source_table(endpoint), source_table(details), {}, as_of=reference,
        )
        return result["sem_acesso_7_dias"]

    def test_vanished_hostname_s_prefix_matches_unique_macbook(self):
        items = self._vanished_hostname_items([("SCMVXKV7YCM", "PRMAC-ANA01")])

        self.assertEqual([item["computador"] for item in items], ["PRMAC-ANA01"])
        self.assertEqual(items[0]["hostname_origem"], "simpress")
        self.assertEqual(items[0]["serie"], "CMVXKV7YCM")

    def test_vanished_hostname_s_prefix_does_not_choose_ambiguous_macbook(self):
        two_variants = self._vanished_hostname_items([
            ("SCMVXKV7YCM", "PRMAC-ANA01"), ("SCMVXKV7YCM", "PRMAC-ANA02"),
        ])
        exact_and_variant = self._vanished_hostname_items([
            ("CMVXKV7YCM", "PRMAC-ANA01"), ("SCMVXKV7YCM", "PRMAC-ANA02"),
        ])

        self.assertEqual(two_variants, [])
        self.assertEqual(exact_and_variant, [])

    def test_vanished_hostname_s_prefix_ignores_non_macbook_series(self):
        items = self._vanished_hostname_items([("SCMVXKV7YCM", "PRNOTERL01")])

        self.assertEqual(items, [])


if __name__ == "__main__":
    unittest.main()
