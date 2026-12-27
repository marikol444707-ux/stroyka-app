import unittest
from unittest.mock import MagicMock

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from .routes import register_legal_templates_module


class LegalTemplateRouteTests(unittest.TestCase):
    def setUp(self):
        self.conn = MagicMock()
        self.cur = self.conn.cursor.return_value
        self.context = {"mode": "company", "companyId": 7}
        self.actor = {
            "id": 3, "companyId": 7, "role": "директор", "name": "Директор",
            "assignedProjects": ["Лицей"],
        }
        self.access_calls = []

        def require_project_access(user, project_name):
            self.access_calls.append((user.get("role"), project_name))
            assigned = user.get("assignedProjects") or []
            if user.get("role") in ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"):
                return
            if project_name not in assigned:
                raise HTTPException(status_code=403, detail="Нет доступа к объекту")

        app = FastAPI()
        register_legal_templates_module(app, {
            "get_db": lambda: self.conn,
            "get_current_user": lambda: {"id": 3, "role": self.actor["role"], "name": self.actor["name"]},
            "resolve_work_company_context": lambda *a, **kw: self.context,
            "effective_company_actors": lambda *a: [self.actor],
            "require_project_access": require_project_access,
        })
        self.client = TestClient(app)

    def test_catalog_requires_selected_company(self):
        self.context = {"mode": "all"}
        response = self.client.get("/legal-templates")
        self.assertEqual(response.status_code, 409)

    def test_catalog_lists_thirteen_templates(self):
        response = self.client.get("/legal-templates")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["templateCount"], 13)
        self.assertEqual(payload["placeholderCount"], 286)
        titles = [item["title"] for group in payload["groups"] for item in group["templates"]]
        self.assertEqual(len(titles), 13)

    def test_foreign_company_claim_is_rejected(self):
        response = self.client.post("/legal-templates/01_podryad_b2b/preview", json={"companyId": 99, "values": {}})
        self.assertEqual(response.status_code, 409)

    def test_foreign_project_is_not_found(self):
        self.cur.fetchone.side_effect = [
            {"full_name": "ООО Подрядчик", "short_name": "Подрядчик", "inn": "0000000000"},
            None,
        ]
        response = self.client.post("/legal-templates/01_podryad_b2b/autofill", json={"projectId": 55})
        self.assertEqual(response.status_code, 404)
        sql, args = self.cur.execute.call_args_list[-1].args
        self.assertIn("company_id=%s", sql)
        self.assertEqual(args, (55, 7))

    def test_autofill_uses_company_requisites(self):
        self.cur.fetchone.side_effect = [
            {
                "full_name": "ООО Подрядчик",
                "short_name": "Подрядчик",
                "inn": "0000000000",
                "kpp": "000000000",
                "ogrn": "0000000000000",
                "legal_address": "г. Тестов, ул. Мира, 1",
                "actual_address": "г. Тестов, ул. Мира, 1",
                "phone": "+7 000 000-00-00",
                "email": "office@example.ru",
                "director_name": "Иванов Иван Иванович",
                "director_position": "Генеральный директор",
                "basis": "Устава",
                "bank_name": "Банк",
                "bik": "040000000",
                "rs": "40702810000000000000",
                "ks": "30101810000000000000",
            },
        ]
        response = self.client.post("/legal-templates/01_podryad_b2b/autofill", json={})
        self.assertEqual(response.status_code, 200)
        values = response.json()["values"]
        self.assertEqual(values["company_full_name"], "ООО Подрядчик")
        self.assertEqual(values["company_inn"], "0000000000")
        self.assertEqual(values["company_signer_fio"], "Иванов Иван Иванович")
        sql, args = self.cur.execute.call_args_list[0].args
        self.assertIn("company_id=%s", sql)
        self.assertEqual(args, (7,))

    def test_project_client_name_fills_counterparty(self):
        self.cur.fetchone.side_effect = [
            {"full_name": "ООО Подрядчик"},
            {"id": 4, "company_id": 7, "name": "Лицей", "address": "ул. Школьная, 1",
             "budget": 1000, "deadline": "31.12.2027", "client_id": None, "client": "ООО Заказчик"},
            None,
            None,
        ]
        response = self.client.post("/legal-templates/01_podryad_b2b/autofill", json={"projectId": 4})
        self.assertEqual(response.status_code, 200)
        values = response.json()["values"]
        self.assertEqual(values["counterparty_full_name"], "ООО Заказчик")
        self.assertEqual(values["object_name"], "Лицей")
        self.assertEqual(self.access_calls[-1], ("директор", "Лицей"))

    def test_preview_strips_comments(self):
        self.cur.fetchone.return_value = {"full_name": "ООО Подрядчик"}
        response = self.client.post("/legal-templates/13_pretenziya/preview", json={
            "modules": ["A"],
            "values": {"doc_number": "1"},
            "autofill": False,
        })
        self.assertEqual(response.status_code, 200)
        html = response.json()["html"]
        self.assertNotIn("<!--", html)
        self.assertIn("Об оплате задолженности", html)
        self.assertNotIn("О нарушении сроков выполнения работ", html)

    def test_user_without_project_access_is_denied(self):
        self.actor["role"] = "прораб"
        self.actor["assignedProjects"] = ["Другой объект"]
        project = {"id": 4, "company_id": 7, "name": "Лицей", "address": "ул. Школьная, 1",
                   "budget": 1000, "deadline": "31.12.2027", "client_id": 8, "client": "ООО Заказчик"}

        def fetchone_for_sql():
            sql = self.cur.execute.call_args.args[0]
            if "FROM projects" in sql:
                return project
            return {"full_name": "ООО Подрядчик"}

        self.cur.fetchone.side_effect = fetchone_for_sql
        for path in ("autofill", "preview", "export", "save"):
            with self.subTest(path=path):
                response = self.client.post(
                    f"/legal-templates/01_podryad_b2b/{path}",
                    json={"projectId": 4, "values": {}, "autofill": True},
                )
                self.assertIn(response.status_code, (403, 404))

    def test_customer_and_subcontractor_cannot_read_foreign_cards(self):
        for role in ("заказчик", "субподрядчик"):
            with self.subTest(role=role):
                self.actor["role"] = role
                catalog = self.client.get("/legal-templates")
                self.assertEqual(catalog.status_code, 403)
                autofill = self.client.post("/legal-templates/06_gph_fizlico/autofill", json={
                    "projectId": 4, "clientId": 8, "personUserId": 21,
                })
                self.assertEqual(autofill.status_code, 403)
                self.assertNotIn("counterparty_inn", autofill.text)
                self.assertNotIn("person_fio", autofill.text)

    def test_foreign_company_project_returns_404(self):
        def fetchone_for_sql():
            sql = self.cur.execute.call_args.args[0]
            if "FROM projects" in sql:
                return None
            return {"full_name": "ООО Подрядчик"}

        self.cur.fetchone.side_effect = fetchone_for_sql
        response = self.client.post("/legal-templates/01_podryad_b2b/preview", json={"projectId": 91})
        self.assertEqual(response.status_code, 404)
        sql, args = [call.args for call in self.cur.execute.call_args_list if "FROM projects" in call.args[0]][-1]
        self.assertIn("company_id=%s", sql)
        self.assertEqual(args, (91, 7))

    def test_supply_role_cannot_open_or_save(self):
        self.actor["role"] = "снабженец"
        self.assertEqual(self.client.get("/legal-templates").status_code, 403)
        response = self.client.post("/legal-templates/01_podryad_b2b/save", json={"projectId": 1, "values": {}})
        self.assertEqual(response.status_code, 403)

    def test_estimator_can_open_catalog(self):
        self.actor["role"] = "сметчик"
        response = self.client.get("/legal-templates")
        self.assertEqual(response.status_code, 200)

    def test_subcontract_does_not_silently_fill_project_customer(self):
        self.cur.fetchone.side_effect = [
            {"full_name": "ООО Подрядчик"},
            {"id": 4, "company_id": 7, "name": "Лицей", "address": "ул. Школьная, 1",
             "budget": 1000, "deadline": "2027-06-30", "client_id": 8, "client": "ООО Заказчик"},
            None,
        ]
        response = self.client.post("/legal-templates/03_subpodryad/autofill", json={"projectId": 4})
        self.assertEqual(response.status_code, 200)
        values = response.json()["values"]
        self.assertEqual(values.get("counterparty_full_name") or "", "")
        self.assertEqual(values.get("work_end_date"), "30.06.2027")
        self.assertFalse(any("FROM clients" in call.args[0] for call in self.cur.execute.call_args_list))

    def test_counterparties_are_company_scoped(self):
        self.cur.fetchall.side_effect = [
            [{"id": 8, "name": "ООО Заказчик", "inn": "2632000000"}],
            [{"id": 4, "name": "ООО Поставщик", "inn": "2632000001"}],
            [{"id": 21, "name": "Иванов Иван", "role": "мастер"}],
        ]
        response = self.client.get("/legal-templates/counterparties")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["clients"][0]["name"], "ООО Заказчик")
        self.assertEqual(payload["suppliers"][0]["id"], 4)
        self.assertEqual(payload["executors"][0]["role"], "мастер")
        sqls = [call.args[0] for call in self.cur.execute.call_args_list]
        self.assertTrue(any("FROM clients WHERE company_id=%s" in sql for sql in sqls))
        self.assertTrue(any("company_supplier_links" in sql and "l.company_id=%s" in sql for sql in sqls))

    def test_customer_cannot_list_counterparties(self):
        self.actor["role"] = "заказчик"
        response = self.client.get("/legal-templates/counterparties")
        self.assertEqual(response.status_code, 403)
        supply = self.actor
        supply["role"] = "снабженец"
        self.assertEqual(self.client.get("/legal-templates/counterparties").status_code, 403)
