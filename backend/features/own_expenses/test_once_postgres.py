"""PostgreSQL proofs that one confirmed expense is stored once."""
import os
import shutil
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path

import psycopg2
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.accountable_payments.routes import register_accountable_payments_module
from backend.features.own_expenses.routes import register_own_expenses_module


RUN = os.getenv("OWN_EXPENSE_RUN_POSTGRES") == "1"


@unittest.skipUnless(RUN, "isolated PostgreSQL opt-in")
class OwnAccountableOncePostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.work = Path(tempfile.mkdtemp(prefix="own-once-"))
        cls.data = cls.work / "data"
        bindir = Path("/usr/lib/postgresql/16/bin")
        initdb = str(bindir / "initdb") if (bindir / "initdb").exists() else "initdb"
        pg_ctl = str(bindir / "pg_ctl") if (bindir / "pg_ctl").exists() else "pg_ctl"
        cls.pg_ctl = pg_ctl
        subprocess.run([initdb, "-D", str(cls.data), "--auth=trust", "-U", "once"], check=True, capture_output=True)
        subprocess.run(
            [pg_ctl, "-D", str(cls.data), "-o", f"-k {cls.work} -p 6549", "-l", str(cls.work / "postgres.log"), "-w", "start"],
            check=True,
        )
        cls.conn = psycopg2.connect(host=str(cls.work), port=6549, user="once", dbname="postgres")
        cls.conn.autocommit = True
        cls._schema()
        cls.user = {"id": 8, "companyId": 4, "company_id": 4, "name": "Бухгалтер", "role": "бухгалтер", "staffId": 100}
        app = FastAPI()

        def get_db():
            conn = psycopg2.connect(host=str(cls.work), port=6549, user="once", dbname="postgres")
            conn.autocommit = True
            return conn

        def access(_cur, user, _project, _mode, **kw):
            if kw.get("x_company_id") not in (None, "4"):
                raise HTTPException(403, "Foreign company")
            return {"companyId": 4, "mode": "company"}

        deps = dict(
            get_db=get_db, get_current_user=lambda: cls.user,
            resolve_work_company_context=access,
            effective_company_actors=lambda user, context: [user],
            require_roles=lambda *roles: (lambda: None),
            own_expense_roles=("директор", "зам_директора", "бухгалтер", "мастер", "прораб"),
            own_expense_review_roles=("директор", "зам_директора", "бухгалтер"),
            finance_roles=("директор", "зам_директора", "бухгалтер"),
            leadership_roles=("директор",),
            worker_execution_roles=("мастер",),
            warehouse_roles=("кладовщик",),
            own_expense_no_project_category="personal_no_project",
            require_project_access=lambda *a: None,
            user_project_names=lambda user: ["Object"],
            safe_project_list=lambda value: value if isinstance(value, list) else [],
            safe_float=lambda value, default=None: float(value) if value not in (None, "") else default,
            supply_work_package=lambda value=None: (value or "Основная"),
            create_warehouse_invoice_record=lambda payload, employee: {"ok": True, "id": 1},
            receipt_project_access=lambda actor, project: True,
        )
        register_own_expenses_module(app, deps)
        register_accountable_payments_module(app, deps)
        cls.client = TestClient(app)

    @classmethod
    def _schema(cls):
        with cls.conn.cursor() as cur:
            cur.execute("""
                CREATE TABLE companies(id INTEGER PRIMARY KEY, name TEXT);
                CREATE TABLE projects(id INTEGER PRIMARY KEY, company_id INTEGER, name TEXT);
                CREATE TABLE staff(
                    id INTEGER PRIMARY KEY, company_id INTEGER, name TEXT,
                    company_scope_verified BOOLEAN DEFAULT TRUE, status TEXT DEFAULT 'Активен',
                    email_work TEXT, email_personal TEXT
                );
                CREATE TABLE user_company_roles(
                    user_id INTEGER, company_id INTEGER, staff_id INTEGER, active BOOLEAN DEFAULT TRUE
                );
                CREATE TABLE own_expenses(
                    id SERIAL PRIMARY KEY, company_id INTEGER, project_id INTEGER,
                    company_scope_verified BOOLEAN DEFAULT TRUE, project_name TEXT, employee_name TEXT,
                    employee_id INTEGER, description TEXT, amount NUMERIC(14,2), photo_url TEXT,
                    date TEXT, category TEXT, status TEXT DEFAULT 'Ожидает', approved_by TEXT,
                    rejection_reason TEXT, expense_id INTEGER, linked_expense_id INTEGER,
                    linked_warehouse_invoice_id INTEGER, telegram_id TEXT, telegram_chat_id TEXT
                );
                CREATE TABLE expenses(
                    id SERIAL PRIMARY KEY, company_id INTEGER, project_id INTEGER,
                    company_scope_verified BOOLEAN DEFAULT TRUE, project TEXT, category TEXT,
                    amount NUMERIC(14,2), note TEXT, date TEXT, added_by TEXT, own_expense_id INTEGER,
                    source TEXT, photo_url TEXT
                );
                CREATE TABLE project_payments(
                    id SERIAL PRIMARY KEY, company_id INTEGER, project_name TEXT, amount NUMERIC(14,2),
                    note TEXT, date DATE, added_by TEXT, work_package TEXT, own_expense_id INTEGER,
                    expense_id INTEGER, company_scope_verified BOOLEAN DEFAULT TRUE
                );
                CREATE UNIQUE INDEX idx_project_payments_own_expense_id
                    ON project_payments(own_expense_id) WHERE own_expense_id IS NOT NULL;
                CREATE TABLE accountable_payments(
                    id SERIAL PRIMARY KEY, company_id INTEGER, project_id INTEGER,
                    company_scope_verified BOOLEAN DEFAULT TRUE, project_name TEXT, given_to TEXT,
                    given_to_id INTEGER, amount NUMERIC(14,2), spent_amount NUMERIC(14,2) DEFAULT 0,
                    payment_method TEXT, purpose TEXT, date TEXT, added_by TEXT, status TEXT,
                    payment_kind TEXT, revision INTEGER DEFAULT 0
                );
                CREATE TABLE accountable_expenses(
                    id SERIAL PRIMARY KEY, payment_id INTEGER, company_id INTEGER, project_id INTEGER,
                    company_scope_verified BOOLEAN DEFAULT TRUE, project_name TEXT, description TEXT,
                    amount NUMERIC(14,2), photo_url TEXT, date TEXT, added_by TEXT
                );
                CREATE TABLE accountable_receipt_reviews(
                    id BIGSERIAL PRIMARY KEY, company_id INTEGER, project_id INTEGER, payment_id INTEGER,
                    staff_id INTEGER, user_id INTEGER, amount NUMERIC(14,2), own_amount NUMERIC(14,2) DEFAULT 0,
                    description TEXT, photo_url TEXT, created_at TIMESTAMPTZ DEFAULT NOW(),
                    state TEXT DEFAULT 'pending', reviewed_by INTEGER, reviewed_at TIMESTAMPTZ,
                    reason TEXT, expense_id INTEGER
                );
                CREATE TABLE warehouse_invoices(
                    id INTEGER PRIMARY KEY, company_id INTEGER, project_id INTEGER, total_with_vat NUMERIC(14,2)
                );
                CREATE TABLE company_cash_events(
                    id SERIAL PRIMARY KEY, company_id INTEGER, payment_id INTEGER, kind TEXT, amount NUMERIC(14,2)
                );
                INSERT INTO companies VALUES (4,'One'),(5,'Two');
                INSERT INTO projects VALUES (19,4,'Object'),(20,5,'Object');
                INSERT INTO staff(id,company_id,name) VALUES (100,4,'Мастер'),(101,5,'Мастер');
                INSERT INTO user_company_roles VALUES (8,4,100,TRUE);
            """)

    @classmethod
    def tearDownClass(cls):
        cls.conn.close()
        subprocess.run([cls.pg_ctl, "-D", str(cls.data), "-m", "fast", "stop"], check=False, capture_output=True)
        shutil.rmtree(cls.work, ignore_errors=True)

    def sql(self, query, args=()):
        with self.conn.cursor() as cur:
            cur.execute(query, args)
            return cur.fetchall() if cur.description else []

    def setUp(self):
        self.sql("TRUNCATE own_expenses, expenses, project_payments, accountable_expenses, accountable_payments, accountable_receipt_reviews RESTART IDENTITY CASCADE")
        self.user.update(id=8, role="бухгалтер", staffId=100, companyId=4, company_id=4)

    def test_reimburse_2000_creates_one_cost_and_one_payment(self):
        created = self.client.post("/own-expenses", json={
            "projectId": 19, "description": "Проезд", "amount": 2000, "date": "2026-12-24",
        }, headers={"X-Company-Id": "4", "X-Company-Mode": "company"})
        self.assertEqual(created.status_code, 200, created.text)
        expense_id = created.json()["id"]
        paid = self.client.put(f"/own-expenses/{expense_id}", json={"status": "Возмещено"},
                               headers={"X-Company-Id": "4", "X-Company-Mode": "company"})
        self.assertEqual(paid.status_code, 200, paid.text)
        again = self.client.put(f"/own-expenses/{expense_id}", json={"status": "Возмещено"},
                                headers={"X-Company-Id": "4", "X-Company-Mode": "company"})
        self.assertEqual(again.status_code, 200, again.text)
        self.assertEqual(self.sql("SELECT count(*), sum(amount) FROM expenses WHERE own_expense_id=%s", (expense_id,)), [(1, Decimal("2000.00"))])
        self.assertEqual(self.sql("SELECT count(*), sum(amount) FROM project_payments WHERE own_expense_id=%s", (expense_id,)), [(1, Decimal("-2000.00"))])

    def test_parallel_reimbursement_keeps_one_payment(self):
        created = self.client.post("/own-expenses", json={
            "projectId": 19, "description": "Проезд", "amount": 2000,
        }, headers={"X-Company-Id": "4", "X-Company-Mode": "company"}).json()
        def pay():
            return self.client.put(f"/own-expenses/{created['id']}", json={"status": "Возмещено"},
                                   headers={"X-Company-Id": "4", "X-Company-Mode": "company"}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            codes = list(pool.map(lambda _: pay(), range(2)))
        self.assertTrue(all(code in (200, 409) for code in codes))
        self.assertEqual(self.sql("SELECT count(*) FROM project_payments WHERE own_expense_id=%s", (created["id"],)), [(1,)])

    def test_foreign_company_cannot_see_or_reimburse(self):
        created = self.client.post("/own-expenses", json={
            "projectId": 19, "description": "Проезд", "amount": 2000,
        }, headers={"X-Company-Id": "4", "X-Company-Mode": "company"}).json()
        denied = self.client.put(f"/own-expenses/{created['id']}", json={"status": "Возмещено"},
                                 headers={"X-Company-Id": "5", "X-Company-Mode": "company"})
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(self.sql("SELECT status FROM own_expenses WHERE id=%s", (created["id"],)), [("Ожидает",)])

    def test_issue_800_05_closes_with_300_03_and_500_02(self):
        self.sql("""INSERT INTO accountable_payments
            (company_id,project_id,company_scope_verified,project_name,given_to,given_to_id,amount,payment_kind)
            VALUES (4,19,TRUE,'Object','Мастер',100,800.05,'expense')""")
        first = self.client.post("/accountable-expenses", json={
            "paymentId": 1, "amount": 300.03, "description": "Чек 1",
        }, headers={"X-Company-Id": "4", "X-Company-Mode": "company"})
        self.assertEqual(first.status_code, 200, first.text)
        second = self.client.post("/accountable-expenses", json={
            "paymentId": 1, "amount": 500.02, "description": "Чек 2",
        }, headers={"X-Company-Id": "4", "X-Company-Mode": "company"})
        self.assertEqual(second.status_code, 200, second.text)
        self.assertEqual(self.sql("SELECT amount, spent_amount FROM accountable_payments WHERE id=1"),
                         [(Decimal("800.05"), Decimal("800.05"))])
        overflow = self.client.post("/accountable-expenses", json={
            "paymentId": 1, "amount": 0.01, "description": "Лишнее",
        }, headers={"X-Company-Id": "4", "X-Company-Mode": "company"})
        self.assertEqual(overflow.status_code, 409)
        replay = self.client.post("/accountable-expenses", json={
            "paymentId": 1, "amount": 500.02, "description": "Чек 2", "photoUrl": "",
        }, headers={"X-Company-Id": "4", "X-Company-Mode": "company"})
        self.assertEqual(replay.status_code, 409)

    def test_master_sees_own_issue_in_selected_company(self):
        self.sql("""INSERT INTO accountable_payments
            (company_id,project_id,company_scope_verified,project_name,given_to,given_to_id,amount,spent_amount,payment_kind)
            VALUES (4,19,TRUE,'Object','Мастер',100,800.05,0,'expense'),
                   (5,20,TRUE,'Object','Мастер',101,800.05,0,'expense')""")
        self.user.update(role="мастер", staffId=100)
        rows = self.client.get("/accountable-payments/mine", headers={"X-Company-Id": "4", "X-Company-Mode": "company"})
        self.assertEqual(rows.status_code, 200, rows.text)
        payload = rows.json()
        self.assertEqual(len(payload), 1)
        self.assertEqual(payload[0]["amount"], 800.05)
        self.assertEqual(payload[0]["companyId"], 4)


if __name__ == "__main__":
    unittest.main()
