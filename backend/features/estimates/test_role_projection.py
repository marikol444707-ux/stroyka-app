import unittest


class ProjectionTests(unittest.TestCase):
    def test_import_trade_in_both_type_fields_is_not_a_row_kind(self):
        from .calculations import project_sections, _sanitize_worker_estimate_sections
        for label in ("Общестрой", "Отделочные", "Электрика"):
            base = dict(type=label, itemType=label, unit="шт", quantity=48)
            data = [{"items": [
                dict(base, name="Цемент ПЦ 500", priceMaterial=900, priceWork=0),
                dict(base, name="Монтаж кабеля", priceWork=10, priceMaterial=900),
                dict(base, name="Кирпич", priceMaterial=0),
                dict(base, name="Машина", type="equipment", priceMaterial=900),
                dict(base, name="Работа", itemType="work", priceMaterial=900),
            ]}]
            for role in ("кладовщик", "снабженец"):
                rows = project_sections(role, data)[0]["items"]
                self.assertEqual([r["name"] for r in rows], ["Цемент ПЦ 500", "Кирпич"])
                self.assertTrue(all(r["itemType"] == "material" and r["quantity"] == 48 for r in rows))
                self.assertNotIn("price", str(rows))
            self.assertEqual([r["name"] for r in _sanitize_worker_estimate_sections(data)[0]["items"]],
                             ["Монтаж кабеля", "Работа"])
            self.assertEqual(data[0]["items"][0]["itemType"], label)

    def test_project_roles_cannot_see_customer_money(self):
        from .calculations import project_sections
        data = [{"items": [{"name": "Work", "type": "work", "lineTotal": "private"},
                           {"name": "Material", "type": "material", "priceMaterial": "private", "costIndex": "private"}]}]
        for role in ("снабженец", "кладовщик", "технадзор"):
            result = project_sections(role, data)
            self.assertNotIn("private", str(result))
            self.assertEqual(len(result[0]["items"]), 2 if role == "технадзор" else 1)
        self.assertNotIn("private", str(project_sections("прораб", data)))
        self.assertEqual(project_sections("директор", data), data)

    def test_limited_roles_receive_neither_contract_nor_internal_money(self):
        from .calculations import project_sections
        data = [{"name": "Отделка", "items": [
            {"name": "Work", "type": "work", "quantity": 2, "priceWork": 500,
             "lineTotal": 1000, "executionPricePerUnit": 200, "internalPricePerUnit": 180,
             "priceBrigade": 150, "margin": 300},
            {"name": "Material", "type": "material", "quantity": 4, "priceMaterial": 80,
             "purchasePrice": 30, "supplierPrice": 25},
        ]}]
        money_keys = (
            "priceWork", "priceMaterial", "lineTotal", "executionPricePerUnit",
            "internalPricePerUnit", "priceBrigade", "margin", "purchasePrice", "supplierPrice",
        )
        for role in ("прораб", "снабженец", "кладовщик", "технадзор", "стройконтроль", "менеджер_crm"):
            result = project_sections(role, data)
            blob = str(result)
            for key in money_keys:
                self.assertNotIn(key, blob)
            self.assertNotIn("500", blob)
            self.assertNotIn("200", blob)
            if role in ("снабженец", "кладовщик"):
                names = [item["name"] for section in result for item in section["items"]]
                self.assertEqual(names, ["Material"])
            else:
                names = [item["name"] for section in result for item in section["items"]]
                self.assertEqual(names, ["Work", "Material"])
        director = project_sections("директор", data)[0]["items"][0]
        self.assertEqual(director["priceWork"], 500)
        self.assertEqual(director["executionPricePerUnit"], 200)
        estimator = project_sections("сметчик", data)[0]["items"][0]
        self.assertEqual(estimator["priceWork"], 500)
        self.assertEqual(estimator["executionPricePerUnit"], 200)

    def test_author_from_session(self):
        from ..work_journal.service import confirmation_fields
        result = confirmation_fields({"status": "Подтверждено", "confirmedBy": "Other", "confirmedAt": "invalid"},
                                     "На проверке", {"name": "Actor"})
        self.assertEqual(result["confirmedBy"], "Actor")
        self.assertNotEqual(result["confirmedAt"], "invalid")

    def test_internal_error_does_not_disclose_driver_message(self):
        from ..input_validation import internal_error
        with self.assertLogs(level='ERROR'):
            self.assertNotIn("test_internal_detail", internal_error(RuntimeError("test_internal_detail")))

    def test_accountant_statement_projects_only_signed_rows_and_preserves_positions(self):
        from .statement_lines import statement_sections
        sections = [{'name': 'Hidden', 'items': [{'id': 'hidden', 'priceWork': 500}]},
                    {'name': 'Work', 'items': [{'id': 'other', 'priceWork': 999},
                                               {'id': 'shown', 'workKey': 'k', 'priceWork': 137.35,
                                                'priceMaster': 40, 'supplier': 'private'}]}]
        for keys in ({(8, 'k')}, {(8, 'shown')}, {(None, '8:1:1')}, {(8, '8:1:1')}):
            result = statement_sections(sections, 8, keys)
            self.assertEqual(result, [{'items': []}, {'name': 'Work', 'items': [
                {'type': 'note'}, {'id': 'shown', 'workKey': 'k', 'priceWork': 137.35}]}])
        for keys in (set(), {(7, 'shown')}, {(None, 'shown')}, {(None, '7:1:1')}):
            self.assertEqual(statement_sections(sections, 8, keys), [{'items': []}, {'items': []}])

    def test_statement_lookup_binds_both_company_and_project_and_only_signed_ids(self):
        from unittest.mock import MagicMock, patch
        from .statement_lines import signed_line_keys
        cur = MagicMock()
        reader = cur.connection.cursor.return_value.__enter__.return_value
        cur.fetchall.return_value = [(8, 'work-1'), (8, 'work-2'), (8, None)]
        with patch(__package__ + '.statement_lines.statement_acts') as load:
            load.return_value = [{'workJournalIds': [1, '3', 'bad']}, {'workJournalIds': []}]
            self.assertEqual(signed_line_keys(cur, 2, 10), {(8, 'work-1'), (8, 'work-2')})
            load.assert_called_once_with(reader, 2, 10)
            self.assertEqual(cur.execute.call_args.args[1], (2, 10, [1, 3]))
            cur.reset_mock()
            load.return_value = []
            self.assertEqual(signed_line_keys(cur, 2, 10), set())
            cur.execute.assert_not_called()


class EstimateSummaryDefaultTests(unittest.TestCase):
    def make_client(self, actors):
        import json
        from unittest.mock import MagicMock
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from .calculations import (_estimate_response_payload_from_row,
                                   _estimate_sections_total_for_summary)
        from .routes import register_estimate_read_module

        # Exact response tuples use different companies/roles to ensure the
        # SQL projection never suppresses a financial membership's totals.
        sections = json.dumps([{"name":"Works","items":[
            {"id":"work","name":"Work","quantity":2,"priceWork":137.35,"priceMaterial":10,
             "workPackage":"Пакет-3"}
        ]}])
        rows = [(i, i, "Site", "Estimate", "1", sections, "Заказчик", "Основная",
                 False, "Активная", None, 1, None, actor["companyId"], 1, actor["id"])
                for i, actor in enumerate(actors, 1)]
        conn = MagicMock()
        cur = conn.cursor.return_value
        queries = []
        def select(sql, params):
            queries.append((sql, params))
            skip = set(params[0]) if "CASE WHEN e.company_id = ANY(%s)" in sql else set()
            # Summary rows keep source JSON internally; the response mapper
            # still emits sections=[] for sections_loaded=False.
            cur.fetchall.return_value = rows
        cur.execute.side_effect = select
        normalize = MagicMock(side_effect=lambda sections: (sections, False))
        app = FastAPI()
        register_estimate_read_module(app, {
            "PACKAGE_LIMIT_ROLES": (),
            "WORKER_EXECUTION_ROLES": (),
            "_estimate_response_payload_from_row": _estimate_response_payload_from_row,
            "_estimate_sections_total_for_summary": _estimate_sections_total_for_summary,
            "_normalize_estimate_adjustment_rows": normalize,
            "_resolve_work_company_context": lambda *args, **kwargs: {},
            "_sanitize_worker_estimate_sections": lambda sections, *args, **kwargs: sections,
            "_worker_allowed_estimate_items_for_scopes": lambda *args: {},
            "effective_company_actors": lambda *args: actors,
            "get_current_user": lambda: {"id": 1},
            "get_db": lambda: conn,
        })
        return TestClient(app), queries, normalize

    def test_default_and_explicit_summary_skip_json_only_for_zero_total_memberships(self):
        roles = ["директор", "бухгалтер", "прораб", "сметчик"]
        actors = [{"companyId": n, "role": role, "id": n, "assignedProjects": ["Site"]}
                  for n, role in enumerate(roles, 1)]
        client, queries, normalize = self.make_client(actors)
        default = client.get("/estimates")
        self.assertEqual(default.status_code, 200)
        data = default.json()
        self.assertEqual([x["companyId"] for x in data], [1,2,3,4])
        self.assertEqual([x["summaryTotal"] for x in data], [294.7,0,0,294.7])
        self.assertTrue(all(x["sections"] == [] and x["sectionsLoaded"] is False for x in data))
        self.assertTrue(data[3]["ownEstimate"])
        sql, params = queries[0]
        self.assertIn("CASE WHEN e.company_id = ANY(%s) THEN e.sections_json ELSE e.sections_json END", sql)
        self.assertEqual(params[0], [2,3])
        self.assertEqual(normalize.call_count, 2)
        self.assertEqual(client.get("/estimates?summary=true").json(), data)
        self.assertEqual(client.get("/estimates-summary").json(), data)

        explicit = client.get("/estimates?summary=false").json()
        self.assertNotIn("CASE WHEN e.company_id", queries[-1][0])
        self.assertTrue(explicit[0]["sectionsLoaded"])
        self.assertEqual(explicit[0]["sections"][0]["items"][0]["priceWork"], 137.35)
        self.assertFalse(explicit[1]["sectionsLoaded"])
        self.assertTrue(explicit[2]["sectionsLoaded"])
        self.assertNotIn("priceWork", explicit[2]["sections"][0]["items"][0])
        self.assertEqual([x["summaryTotal"] for x in explicit], [294.7,0,0,294.7])

    def test_summary_exposes_row_package_without_sections_for_limited_role(self):
        roles = [{"companyId": 1, "role": "прораб", "id": 1, "assignedProjects": ["Site"]}]
        client, _, _ = self.make_client(roles)
        data = client.get("/estimates").json()[0]
        self.assertFalse(data["sectionsLoaded"])
        self.assertEqual(data["sections"], [])
        self.assertIn("Пакет-3", data["workPackages"])

    def test_material_reconciliation_returns_material_rows_without_money(self):
        import json
        from unittest.mock import MagicMock
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from .calculations import (_estimate_response_payload_from_row,
                                   _estimate_sections_total_for_summary)
        from .routes import register_estimate_read_module

        sections = json.dumps([{"name":"Works","items":[
            {"id":"work","name":"Работа","type":"work","quantity":2,"priceWork":500,"lineTotal":1000},
            {"id":"material","name":"Цемент","type":"material","quantity":4,
             "unit":"кг","priceMaterial":80,"purchasePrice":30,"lineTotal":320},
            {"id":"category-material","name":"Щебень","category":"Сыпучие материалы",
             "quantity":3,"unit":"м3","priceMaterial":1500,"lineTotal":4500},
            {"id":"category-work","name":"Монтаж основания","category":"Работы",
             "quantity":1,"priceWork":2000,"lineTotal":2000},
            {"id":"172","name":"Цемент ПЦ 500","type":"Общестрой","itemType":"Общестрой",
             "quantity":48,"unit":"шт","priceMaterial":900,"priceWork":0},
        ]}])
        row = (1, 1, "Site", "Estimate", "1", sections, "Заказчик", "Основная",
               False, "Активная", None, 1, None, 2, 1, 2)
        conn = MagicMock()
        cur = conn.cursor.return_value
        cur.fetchall.return_value = [row]
        app = FastAPI()
        register_estimate_read_module(app, {
            "PACKAGE_LIMIT_ROLES": (),
            "WORKER_EXECUTION_ROLES": (),
            "_estimate_response_payload_from_row": _estimate_response_payload_from_row,
            "_estimate_sections_total_for_summary": _estimate_sections_total_for_summary,
            "_normalize_estimate_adjustment_rows": MagicMock(side_effect=lambda value: (value, False)),
            "_resolve_work_company_context": lambda *args, **kwargs: {},
            "_sanitize_worker_estimate_sections": lambda sections, *args, **kwargs: sections,
            "_worker_allowed_estimate_items_for_scopes": lambda *args: {},
            "effective_company_actors": lambda *args: [{"companyId":2,"role":"бухгалтер","id":2}],
            "get_current_user": lambda: {"id": 2},
            "get_db": lambda: conn,
        })
        client = TestClient(app)
        response = client.get(
            "/estimates?summary=false&ids=1&material_reconciliation=true",
            headers={"X-Company-Mode":"company","X-Company-Id":"2"},
        )
        self.assertEqual(response.status_code, 200)
        data = response.json()[0]
        self.assertTrue(data["sectionsLoaded"])
        items = data["sections"][0]["items"]
        self.assertEqual(
            [item["name"] for item in items],
            ["Работа", "Цемент", "Щебень", "Монтаж основания", "Цемент ПЦ 500"],
        )
        by_id = {item["id"]: item for item in items}
        self.assertEqual((by_id["172"]["quantity"], by_id["172"]["itemType"]), (48, "Общестрой"))
        self.assertEqual(by_id["category-material"]["category"], "Сыпучие материалы")
        self.assertEqual(by_id["material"]["priceMaterial"], 80)
        self.assertEqual(by_id["category-material"]["priceMaterial"], 1500)
        self.assertEqual(by_id["172"]["priceMaterial"], 900)
        self.assertEqual(by_id["material"]["purchasePrice"], 30)

    def test_statement_detail_requires_explicit_full_and_uses_existing_signed_scope(self):
        from unittest.mock import patch
        client, queries, _ = self.make_client([{"companyId": 2, "role": "бухгалтер", "id": 2}])
        headers = {"X-Company-Mode": "company", "X-Company-Id": "2"}
        with patch(__package__ + ".statement_lines.signed_line_keys", return_value={(1, "work")}) as keys:
            summary = client.get("/estimates?ids=1&statement_project_id=1", headers=headers).json()
            self.assertFalse(summary[0]["sectionsLoaded"])
            keys.assert_not_called()
            explicit = client.get("/estimates?summary=false&ids=1&statement_project_id=1", headers=headers).json()
            keys.assert_called_once()
            self.assertTrue(explicit[0]["sectionsLoaded"])
            self.assertEqual(explicit[0]["sections"][0]["items"][0]["priceWork"],137.35)
            self.assertEqual(explicit[0]["summaryTotal"],0)
            self.assertNotIn("CASE WHEN e.company_id",queries[-1][0])
