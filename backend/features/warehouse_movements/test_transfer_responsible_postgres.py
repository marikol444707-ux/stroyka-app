"""04.4 warehouse-to-object transfer: responsible actor, stock conservation, replay."""
from decimal import Decimal
import os
import unittest
from uuid import uuid4

from backend.features.inventory_reconciliation.test_support import InventoryReconciliationPostgresSupport


@unittest.skipUnless(os.environ.get("SUPPLY_CHAIN_RUN_POSTGRES") == "1",
                     "Requires fresh explicitly provisioned PostgreSQL database")
class WarehouseTransferResponsiblePostgresTests(InventoryReconciliationPostgresSupport, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.sql("DELETE FROM warehouse_movements")
        self.sql("DELETE FROM warehouse_history")
        self.ensure_role("storekeeper", "кладовщик")
        self.ensure_role("supply", "снабженец")

    def ensure_role(self, key, role):
        if key in self.f["users"]:
            return
        from psycopg2.extras import Json, RealDictCursor
        uid = self.sql("""INSERT INTO users(name,email,password,role,active,company_id,
            assigned_projects,assigned_packages) VALUES(%s,%s,%s,%s,TRUE,2,%s,%s) RETURNING id""",
            (role, key + "@supply-chain.invalid", self.f["users"]["director"]["password"], role,
             Json([self.f["project"]]), Json(["Основная"])))[0][0]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,platform_account_id,
            role,assigned_projects,assigned_packages,active,is_default)
            VALUES(%s,2,1,%s,%s,%s,TRUE,TRUE)""",
            (uid, role, Json([self.f["project"]]), Json(["Основная"])))
        conn = self.main.get_db()
        try:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM users WHERE id=%s", (uid,))
                self.f["users"][key] = dict(cur.fetchone())
        finally:
            conn.close()

    def stock(self):
        main = self.sql("SELECT quantity FROM warehouse_main WHERE id=%s", (self.main_stock_id,))[0][0]
        project = self.sql("SELECT quantity FROM materials WHERE id=%s", (self.stock_id,))[0][0]
        return Decimal(str(main)), Decimal(str(project))

    def movement_payload(self, **changes):
        payload = {
            "materialName": self.f["materialName"], "fromLocation": "Основной склад",
            "toLocation": self.f["project"], "quantity": 3, "unit": self.f["unit"],
            "workPackage": "Основная", "date": "2026-12-25", "createdBy": "Подмена имени",
            "notes": "Передача на объект", "requestId": str(uuid4()),
        }
        payload.update(changes)
        return payload

    def test_storekeeper_transfer_saves_actor_conserves_stock_and_replay_is_idempotent(self):
        before_main, before_project = self.stock()
        payload = self.movement_payload()
        created = self.api("storekeeper", "POST", "/warehouse-movements", payload)
        self.assertEqual(created["createdBy"], self.f["users"]["storekeeper"]["name"])
        self.assertNotEqual(created["createdBy"], "Подмена имени")
        after_main, after_project = self.stock()
        self.assertEqual(after_main, before_main - 3)
        self.assertEqual(after_project, before_project + 3)
        self.assertEqual(after_main + after_project, before_main + before_project)
        replay = self.api("storekeeper", "POST", "/warehouse-movements", payload)
        self.assertEqual(replay["id"], created["id"])
        self.assertEqual(self.stock(), (after_main, after_project))
        self.assertEqual(self.sql("SELECT COUNT(*) FROM warehouse_movements WHERE company_id=2"), [(1,)])
        self.api("storekeeper", "POST", "/warehouse-movements", {**payload, "quantity": 1}, expected=409)
        listed = self.api("accountant", "GET", "/warehouse-movements")
        self.assertEqual(listed[0]["createdBy"], self.f["users"]["storekeeper"]["name"])

    def test_return_to_main_and_foreign_company_or_denied_roles_do_not_move_stock(self):
        self.api("director", "POST", "/warehouse-movements", self.movement_payload(quantity=1))
        before = self.stock()
        returned = self.api("supply", "POST", "/warehouse-movements", self.movement_payload(
            fromLocation=self.f["project"], toLocation="Основной склад", quantity=1, requestId=str(uuid4())))
        self.assertEqual(returned["createdBy"], self.f["users"]["supply"]["name"])
        self.assertEqual(self.stock()[0] + self.stock()[1], before[0] + before[1])
        snapshot = self.stock()
        for actor, status in (("accountant", 403), ("worker", 403)):
            with self.subTest(actor=actor):
                self.api(actor, "POST", "/warehouse-movements", self.movement_payload(requestId=str(uuid4())), expected=status)
        self.api("stranger", "POST", "/warehouse-movements", self.movement_payload(requestId=str(uuid4())), expected=403)
        self.assertEqual(self.stock(), snapshot)
        self.assertEqual(self.sql("SELECT quantity FROM warehouse_main WHERE company_id=3"), [(99,)])


if __name__ == "__main__":
    unittest.main()
