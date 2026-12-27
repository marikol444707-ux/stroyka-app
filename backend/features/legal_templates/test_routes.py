import unittest
from unittest.mock import MagicMock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from .routes import register_legal_templates_module


class LegalTemplateRouteTests(unittest.TestCase):
    def setUp(self):
        self.conn = MagicMock()
        self.cur = self.conn.cursor.return_value
        self.context = {"mode": "company", "companyId": 7}
        self.actor = {"id": 3, "companyId": 7, "role": "директор", "name": "Директор"}
        app = FastAPI()
        register_legal_templates_module(app, {
            "get_db": lambda: self.conn,
            "get_current_user": lambda: {"id": 3, "role": "директор", "name": "Директор"},
            "resolve_work_company_context": lambda *a, **kw: self.context,
            "effective_company_actors": lambda *a: [self.actor],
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

    def test_supply_role_cannot_save(self):
        self.actor["role"] = "снабженец"
        response = self.client.post("/legal-templates/01_podryad_b2b/save", json={"projectId": 1, "values": {}})
        self.assertEqual(response.status_code, 403)

    def test_reader_role_can_open_catalog(self):
        self.actor["role"] = "снабженец"
        response = self.client.get("/legal-templates")
        self.assertEqual(response.status_code, 200)
