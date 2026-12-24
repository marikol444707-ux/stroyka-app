"""Repeat and concurrent supplier choice against disposable PostgreSQL."""
import json
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from backend.features.supplier_access import test_postgres_chain as chain_support
from .test_retry_support import api_after_busy


@unittest.skipUnless(os.environ.get("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "Requires isolated PostgreSQL")
class OfferSelectionPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        chain_support.PostgresSupplyChainTests.setUpClass.__func__(cls)
        conn = cls.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT sections_json FROM estimates WHERE id=%s", (cls.fixture["estimateId"],))
                sections = json.loads(cur.fetchone()[0])
                sections[0]["items"][0]["quantity"] = 100
                cur.execute(
                    "UPDATE estimates SET sections_json=%s WHERE id=%s",
                    (json.dumps(sections), cls.fixture["estimateId"]),
                )
                cur.execute(
                    "SELECT id FROM suppliers WHERE user_id=%s",
                    (cls.fixture["users"]["stranger_supplier"]["id"],),
                )
                cls.second_supplier = cur.fetchone()[0]
                cur.execute(
                    """INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id)
                       SELECT id,%s,platform_account_id FROM companies WHERE id=%s
                       AND NOT EXISTS (
                           SELECT 1 FROM company_supplier_links
                            WHERE company_id=%s AND supplier_id=%s
                       )""",
                    (cls.second_supplier, cls.fixture["companyId"],
                     cls.fixture["companyId"], cls.second_supplier),
                )
            conn.commit()
        finally:
            conn.close()

    api = chain_support.PostgresSupplyChainTests.api
    sql = chain_support.PostgresSupplyChainTests.sql

    def setUp(self):
        self.sql(
            "INSERT INTO company_requisites(company_id,full_name,inn) "
            "SELECT 2,'Synthetic buyer','7702222222' WHERE NOT EXISTS "
            "(SELECT 1 FROM company_requisites WHERE company_id=2)"
        )

    def quote_pair(self):
        fixture = self.fixture
        item = {key: fixture[key] for key in ("materialName", "quantity", "unit", "workPackage")}
        item["quantity"] = 1
        request = self.api("director", "POST", "/supply-requests", {
            "project": fixture["project"], "companyId": fixture["companyId"],
            "workPackage": fixture["workPackage"], "items": [item],
        })
        path = "/supply-requests/" + str(request["id"])
        self.api("foreman", "PUT", path, {"action": "confirm_prorab"})
        self.api("director", "POST", path + "/request-kp", {
            "supplierIds": [fixture["supplierId"], self.second_supplier],
        })
        offers = {
            row["supplierId"]: row
            for row in self.api("director", "GET", "/supplier-offers")
            if row["requestId"] == request["id"]
        }
        body = dict(
            action="respond", requestId=str(uuid4()), expectedRespondedAt=None,
            pricePerUnit=100, totalPrice=100, deliveryDays=1, paymentTerms="Постоплата",
            itemsKp=[dict(item, pricePerUnit=100)],
        )
        first = offers[fixture["supplierId"]]
        second = offers[self.second_supplier]
        self.api("supplier", "PUT", "/supplier-offers/" + str(first["id"]), body)
        self.api("stranger_supplier", "PUT", "/supplier-offers/" + str(second["id"]), dict(
            body, requestId=str(uuid4()),
        ))
        return request, first, second

    def selected_events(self, offer_id):
        return self.sql(
            "SELECT COUNT(*) FROM supplier_offer_events WHERE offer_id=%s AND event_type='selected'",
            (offer_id,),
        )[0][0]

    def approved_count(self, request_id):
        return self.sql(
            "SELECT COUNT(*) FROM supplier_offers WHERE request_id=%s AND status='Утверждено'",
            (request_id,),
        )[0][0]

    def test_repeat_select_returns_the_same_order_without_a_second_event(self):
        request, first, second = self.quote_pair()
        path = "/supplier-offers/" + str(first["id"])
        chosen = self.api("director", "PUT", path, {"action": "select"})
        self.assertEqual(chosen["status"], "Утверждено")
        replay = self.api("director", "PUT", path, {"action": "select"})
        self.assertEqual(replay["id"], first["id"])
        self.assertEqual(replay["status"], "Утверждено")
        self.assertTrue(replay.get("idempotent"))
        status_replay = self.api("director", "PUT", path, {"status": "Утверждено"})
        self.assertEqual(status_replay["id"], first["id"])
        self.assertTrue(status_replay.get("idempotent"))
        self.assertEqual(self.approved_count(request["id"]), 1)
        self.assertEqual(self.selected_events(first["id"]), 1)
        self.assertEqual(
            self.sql("SELECT status FROM supplier_offers WHERE id=%s", (second["id"],)),
            [("Отклонено",)],
        )
        conflict = self.client.put(
            "/supplier-offers/" + str(second["id"]),
            json={"action": "select"},
            headers={"Authorization": "Bearer " + self.main.create_auth_token(
                self.fixture["users"]["director"], two_factor_passed=True,
            )},
        )
        self.assertEqual(conflict.status_code, 409, conflict.text)
        self.assertIn("уже выбран другой поставщик", conflict.json()["detail"])
        self.assertEqual(self.approved_count(request["id"]), 1)

    def test_foreign_company_and_foreman_cannot_replay_another_order(self):
        _, first, _ = self.quote_pair()
        path = "/supplier-offers/" + str(first["id"])
        self.api("director", "PUT", path, {"action": "select"})
        self.api("foreman", "PUT", path, {"action": "select"}, expected=403)
        self.api("stranger_supplier", "PUT", path, {"action": "select"}, expected=403)
        self.assertEqual(self.selected_events(first["id"]), 1)

    def test_concurrent_repeat_and_competing_choice_create_one_order(self):
        request, first, second = self.quote_pair()
        token = self.main.create_auth_token(self.fixture["users"]["director"], two_factor_passed=True)

        def choose(offer_id):
            return api_after_busy(
                self, "director", "PUT", "/supplier-offers/" + str(offer_id), {"action": "select"},
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            same = list(pool.map(lambda _: choose(first["id"]), range(2)))
        self.assertEqual([row["id"] for row in same], [first["id"], first["id"]])
        self.assertEqual([row["status"] for row in same], ["Утверждено", "Утверждено"])
        self.assertEqual(self.approved_count(request["id"]), 1)
        self.assertEqual(self.selected_events(first["id"]), 1)

        request, first, second = self.quote_pair()

        def compete(offer_id):
            response = self.client.put(
                "/supplier-offers/" + str(offer_id),
                json={"action": "select"},
                headers={"Authorization": "Bearer " + token},
            )
            if (
                response.status_code == 409
                and response.json().get("detail") == "Документы снабжения заняты другой операцией. Повторите запрос."
            ):
                response = self.client.put(
                    "/supplier-offers/" + str(offer_id),
                    json={"action": "select"},
                    headers={"Authorization": "Bearer " + token},
                )
            return response

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(compete, (first["id"], second["id"])))
        codes = sorted(row.status_code for row in results)
        self.assertEqual(codes, [200, 409], [row.text for row in results])
        self.assertEqual(self.approved_count(request["id"]), 1)
        self.assertEqual(
            self.selected_events(first["id"]) + self.selected_events(second["id"]),
            1,
        )
