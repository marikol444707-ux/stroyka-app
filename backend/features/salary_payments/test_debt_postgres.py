"""PostgreSQL checks for draft acts, namesake isolation and duplicate salary."""
import os
import unittest
from concurrent.futures import ThreadPoolExecutor

from ..accountable_payments import test_advances_postgres as fixture
from .routes import register_salary_payments_module


@unittest.skipUnless(
    fixture.guarded.RUN_POSTGRES or os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1",
    "Requires an isolated PostgreSQL launcher",
)
class PerformerDebtPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1":
            from ..supplier_access.test_postgres_chain_support import connection_settings, _assert_empty_database
            import psycopg2
            settings = connection_settings(os.environ)
            cls.connect = staticmethod(lambda: psycopg2.connect(**settings))
            cls.connection = cls.conn = cls.connect()
            cls.addClassCleanup(cls.conn.close)
            cls.conn.autocommit = True
            _assert_empty_database(cls.conn, settings)
            fixture.guarded.A93ResourceLimitsPostgresTests._create_fixture_schema.__func__(cls)
            fixture.AdvancePostgresTests.setup_advance_schema.__func__(cls)
        else:
            fixture.AdvancePostgresTests.setUpClass.__func__(cls)

    tearDownClass = classmethod(fixture.AdvancePostgresTests.tearDownClass.__func__)
    sql = fixture.AdvancePostgresTests.sql

    def setUp(self):
        fixture.AdvancePostgresTests.setUp(self)
        self.sql("ALTER TABLE staff ADD COLUMN IF NOT EXISTS employment_type text")
        self.sql("ALTER TABLE salary_payments ADD COLUMN IF NOT EXISTS staff_name TEXT, ADD COLUMN IF NOT EXISTS paid_by TEXT, ADD COLUMN IF NOT EXISTS paid_date TEXT, ADD COLUMN IF NOT EXISTS note TEXT, ADD COLUMN IF NOT EXISTS tool_deduction_snapshot JSONB")
        self.sql("DELETE FROM salary_payments")

        def connect():
            conn = self.connect()
            conn.autocommit = True
            return conn

        register_salary_payments_module(self.app, dict(
            get_db=connect,
            get_current_user=lambda: self.user,
            resolve_work_company_context=lambda *a, **k: {"companyId": 4, "mode": "company"},
            effective_company_actors=lambda u, c: [u],
            finance_roles=("бухгалтер", "директор"),
        ))

    def act(self, act_id=1):
        rows = self.client.get("/interim-acts").json()
        return next(row for row in rows if row["id"] == act_id)

    def salary_payload(self, staff_id=100, month="2026-07", amount=100):
        state = next(
            row for row in self.client.get("/salary-tool-deductions", params={"month": month}).json()["rows"]
            if row["staffId"] == staff_id
        )
        return {
            "staffId": staff_id,
            "month": month,
            "amount": amount,
            "expectedToolState": state["state"],
            "toolDeductionAmount": state["amount"],
        }

    def test_draft_act_is_plan_and_not_confirmed_debt(self):
        row = self.act(1)
        self.assertEqual(row["status"], "Новый")
        self.assertEqual(row["planAmount"], 10000)
        self.assertEqual(row["confirmedRemainingAmount"], 0)
        unsigned = self.client.put("/interim-acts/1", json={"status": "Подписан"})
        self.assertEqual(unsigned.status_code, 400, unsigned.text)
        signed_put = self.client.put("/interim-acts/1", json={"scanUrl": "/signed-act.pdf", "status": "Подписан"})
        self.assertEqual(signed_put.status_code, 200, signed_put.text)
        signed = self.act(1)
        self.assertEqual(signed["status"], "Подписан")
        self.assertEqual(signed["paidAmount"], 0)
        self.assertEqual(signed["planAmount"], 0)
        self.assertEqual(signed["confirmedRemainingAmount"], 10000)

    def test_namesake_in_another_company_or_card_is_not_listed(self):
        ids = {row["id"] for row in self.client.get("/interim-acts").json()}
        self.assertIn(1, ids)
        self.assertNotIn(3, ids)
        self.assertEqual(self.act(4)["masterId"], 102)

    def test_second_salary_payment_is_blocked_including_concurrent_requests(self):
        first = self.client.post("/salary-payments", json=self.salary_payload())
        self.assertEqual(first.status_code, 200, first.text)
        second = self.client.post("/salary-payments", json=self.salary_payload())
        self.assertEqual(second.status_code, 409, second.text)
        self.sql("DELETE FROM salary_payments")
        payload = self.salary_payload()
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.client.post("/salary-payments", json=payload), range(2)))
        self.assertEqual(sorted(response.status_code for response in results), [200, 409])
        self.assertEqual(self.sql("SELECT count(*) FROM salary_payments WHERE company_id=4 AND staff_id=100 AND month='2026-07'"), [(1,)])

    def test_foreign_company_staff_cannot_receive_salary(self):
        response = self.client.post("/salary-payments", json={
            "staffId": 101, "month": "2026-07", "amount": 100,
            "expectedToolState": "foreign", "toolDeductionAmount": 0,
        })
        self.assertEqual(response.status_code, 404, response.text)
        self.assertEqual(self.sql("SELECT count(*) FROM salary_payments"), [(0,)])
