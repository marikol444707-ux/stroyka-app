"""F027. Exercise the registered handlers with synthetic model replies only."""
import json
import unittest
from unittest.mock import MagicMock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from .routes import register_estimate_generation_module
from ..pricelists.generate_routes import register_pricelist_generation_module
from ..pricelists.routes import register_pricelists_module


class GeneratedDraftTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        self.actor = {"id": 5, "role": "сметчик", "companyId": 7}
        self.model = MagicMock()
        self.control = MagicMock()
        self.db = MagicMock()
        self.conn = self.db.return_value
        self.cur = self.conn.cursor.return_value
        self.deps = dict(
            LEADERSHIP_ROLES=("директор",), PACKAGE_LIMIT_ROLES=(),
            PRICELIST_MANAGE_ROLES=("сметчик",), WORKER_EXECUTION_ROLES=(),
            YANDEX_API_KEY=None, YANDEX_FOLDER_ID=None, ModelGatewayError=RuntimeError,
            _resolve_work_company_context=lambda *a, **kw: {"companyId": 7},
            effective_company_actors=lambda user, ctx: [user],
            _run_project_ai_control_safely=self.control, generate_yandex_text=self.model,
            get_db=self.db, has_package_access=lambda *a: True, require_project_access=lambda *a: None,
            require_roles=lambda *roles: lambda: self.actor, get_current_user=lambda: self.actor,
            user_project_names=lambda *a: [],
        )
        for register in (register_estimate_generation_module, register_pricelist_generation_module,
                         register_pricelists_module):
            register(app, self.deps)
        self.client = self.enterContext(TestClient(app))

    def test_even_an_active_request_only_inserts_a_draft(self):
        self.model.return_value = json.dumps({"status": "Активная", "sections": [
            {"name": "Монтаж", "items": [{"name": "Кабель", "unit": "м", "priceWork": 15, "quantity": 4}]}
        ]})
        self.cur.fetchone.side_effect = [(12, 7, "А"), (None,), (42,)]
        response = self.client.post("/ai-generate-estimate", json={
            "projectId": 12, "description": "Кабель", "status": "Активная",
        })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "Черновик")
        self.assertEqual(response.json()["affectedEstimates"], [])
        writes = [call.args for call in self.cur.execute.call_args_list
                  if not call.args[0].strip().startswith("SELECT")]
        self.assertEqual(len(writes), 1)
        self.assertIn("INSERT INTO estimates", writes[0][0])
        self.assertEqual(writes[0][1][:2], (7, 12))
        self.assertEqual(writes[0][1][-2:], ("Черновик", 5))
        self.control.assert_not_called()

    def test_price_preview_does_not_create_records(self):
        self.model.return_value = json.dumps({"name": "А", "items": [
            {"name": "Кабель", "price": 15, "unit": "м"}, {"name": "Крепёж"}]})
        self.cur.fetchone.return_value = (1,)
        result = self.client.post("/ai-generate-pricelist", json={"description": "Монтаж"})
        self.assertEqual(result.status_code, 200, result.text)
        self.db.assert_not_called()
        self.assertNotIn("id", result.json())
        self.assertEqual(result.json()["companyId"], 7)
        self.assertEqual([i["price"] for i in result.json()["items"]], [15, None])

    def test_reviewed_prices_are_validated_and_saved_together_without_model(self):
        row = dict(name="Кабель", unit="м", price=15.25)
        payload = dict(name="А", draftCompanyId=7, reviewedItems=[row], pricesConfirmed=True)
        for changes in (dict(pricesConfirmed=False), dict(draftCompanyId=8), dict(reviewedItems=[]),
                        dict(reviewedItems=[dict(row, price=0)]), dict(reviewedItems=[dict(row, price=None)])):
            result = self.client.post("/pricelists", json={**payload, **changes})
            self.assertIn(result.status_code, (409, 422))
        self.db.assert_not_called()
        self.cur.fetchone.return_value = {"id": 42, "name": "А"}
        result = self.client.post("/pricelists", json=payload)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(self.cur.execute.call_args.args[1][:4], (42, "Кабель", "м", 15.25))
        self.assertFalse(self.conn.autocommit)
        self.conn.commit.assert_called_once()
        self.model.assert_not_called()

    def test_failed_item_rolls_back_the_new_list(self):
        self.cur.fetchone.return_value = {"id": 42}
        self.cur.execute.side_effect = [None, RuntimeError("item")]
        with self.assertRaisesRegex(RuntimeError, "item"):
            self.client.post("/pricelists", json=dict(name="А", draftCompanyId=7, pricesConfirmed=True,
                                                      reviewedItems=[dict(name="Кабель", unit="м", price=1)]))
        self.conn.rollback.assert_called_once()
        self.conn.commit.assert_not_called()
        self.conn.close.assert_called_once()

    def test_manual_creation_still_works_without_ai(self):
        self.cur.fetchone.return_value = {"id": 3, "name": "А"}
        self.assertEqual(self.client.post("/pricelists", json={"name": "А"}).json()["id"], 3)
        self.cur.execute.assert_called_once()
        self.model.assert_not_called()
