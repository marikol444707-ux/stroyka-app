"""Verify onboarding with a promo code and the real payment-ledger trigger."""
from contextlib import closing
from datetime import date, timedelta
from decimal import Decimal
from importlib import import_module
import os
import unittest
from unittest.mock import MagicMock

from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient
import psycopg2
from psycopg2.extras import RealDictCursor

from ..demo_requests.routes import register_demo_requests_module
from ..supplier_access.test_postgres_chain_support import connection_settings
from .routes import register_referral_partners
from .service import attribute_new_company, stats


def require_roles(*roles):
    def dependency(role: str = Header(default="")):
        if role not in roles:
            raise HTTPException(403)
        return {"role": role}
    return dependency


class ReferralRequestTests(unittest.TestCase):
    def test_promo_resolves_to_existing_partner_only_after_consent(self):
        conn = MagicMock()
        cur = conn.cursor.return_value
        cur.fetchone.side_effect = [{"id": 17}, {"id": 31}]
        app = FastAPI()
        register_demo_requests_module(app, {"get_db": lambda: conn, "require_roles": require_roles})
        with TestClient(app) as client:
            body = {"companyName": "Новая компания", "email": "test@example.test", "referralCode": "a1b2c3d4e5"}
            self.assertEqual(client.post("/demo-request", json=body).status_code, 422)
            cur.execute.assert_not_called()
            result = client.post("/demo-request", json={**body, "contactConsent": True, "referralPartnerId": 99})
            self.assertEqual(result.status_code, 200, result.text)
        lookup, insert = cur.execute.call_args_list
        self.assertEqual(lookup.args[1], ("A1B2C3D4E5",))
        self.assertEqual(insert.args[1][-1], 17)

    def test_statistics_use_canonical_subscription_states(self):
        today = date.today()
        cur = MagicMock()
        cur.fetchone.return_value = {"referred": 8, "accrued": 50, "paid": 12, "outstanding": 38}
        cur.fetchall.return_value = [
            {"plan": "starter_v2"},
            {"plan": "demo", "trial_until": today},
            {"plan": "business", "plan_expires_at": today + timedelta(days=4)},
            {"plan": "demo"},
            {"plan": "demo", "trial_until": today - timedelta(days=4)},
            {"plan": "business", "plan_expires_at": today - timedelta(days=4)},
            {"plan": "business", "suspended_at": today},
            {"plan": "starter_v2", "payment_status": "overdue"},
        ]
        self.assertEqual(stats(cur, 17), {
            "referred": 8, "active": 3, "accrued": "50.00", "paid": "12.00", "outstanding": "38.00",
        })
        totals, active = cur.execute.call_args_list
        self.assertEqual(totals.args[1], (17, 17))
        self.assertEqual(active.args[1], (17,))
        self.assertIn("c.active IS TRUE", active.args[0])
        self.assertIn("c.payment_access_status='active'", active.args[0])

    def test_statistics_does_not_accept_a_promo_or_expose_a_partner_id(self):
        conn = MagicMock()
        app = FastAPI()
        register_referral_partners(app, {"get_db": lambda: conn, "require_roles": require_roles}, ("system_owner",), MagicMock())
        with TestClient(app) as client:
            self.assertEqual(client.post("/site/referral-statistics", json={"token": "A1B2C3D4E5"}).status_code, 404)
            self.assertEqual(client.get("/system/referral-partners", headers={"Role": "director"}).status_code, 403)
        conn.cursor.assert_not_called()


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "isolated PostgreSQL")
class PartnerLedgerPostgresTests(unittest.TestCase):
    def test_accruals_cover_paid_events_once_and_portal_shows_own_totals(self):
        settings = connection_settings(os.environ)

        def get_db():
            return psycopg2.connect(**settings)

        migration = import_module("migrations.versions.0185_referral_partners")
        with closing(get_db()) as conn, conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("""
                CREATE TABLE public.companies (id serial PRIMARY KEY, name text,
                    active boolean DEFAULT TRUE, payment_access_status text DEFAULT 'active',
                    plan text DEFAULT 'starter_v2', trial_until date, plan_expires_at date,
                    payment_status text DEFAULT 'active', suspended_at timestamptz);
                CREATE TABLE public.demo_requests (id serial PRIMARY KEY);
                CREATE TABLE public.company_payments (id serial PRIMARY KEY, company_id int,
                    amount numeric(10,2), status text);
            """)
            cur.execute(migration.SCHEMA_SQL)
            cur.execute(migration.SCHEMA_SQL)
            cur.execute("INSERT INTO public.companies(name) VALUES ('A'),('B'),('Unaffiliated')")
            cur.execute("""INSERT INTO public.referral_partners(name,contacts,requisites,rate,code)
                           VALUES ('A','contact A','req A',12.50,'A1B2C3D4E5'),
                                  ('B','contact B','req B',10,'F1B2C3D4E5')""")
            attribute_new_company(cur, 1, 1)
            attribute_new_company(cur, 2, 2)
            cur.execute("""INSERT INTO public.companies
                (name, plan, trial_until, plan_expires_at, payment_status, suspended_at, active, payment_access_status)
                VALUES
                    ('Trial open', 'demo', CURRENT_DATE+4, NULL, 'active', NULL, TRUE, 'active'),
                    ('Trial expired', 'demo', CURRENT_DATE-4, NULL, 'active', NULL, TRUE, 'active'),
                    ('Paid expired', 'starter_v2', NULL, CURRENT_DATE-4, 'active', NULL, TRUE, 'active'),
                    ('Soft frozen', 'starter_v2', NULL, NULL, 'active', NOW(), TRUE, 'active'),
                    ('Overdue', 'starter_v2', NULL, NULL, 'overdue', NULL, TRUE, 'active'),
                    ('Disabled', 'starter_v2', NULL, NULL, 'active', NULL, FALSE, 'active'),
                    ('Read only', 'starter_v2', NULL, NULL, 'active', NULL, TRUE, 'read_only'),
                    ('Trial missing date', 'demo', NULL, NULL, 'active', NULL, TRUE, 'active'),
                    ('Paid expiring', 'starter_v2', NULL, CURRENT_DATE+4, 'active', NULL, TRUE, 'active')
                RETURNING id""")
            for company in cur.fetchall():
                attribute_new_company(cur, company["id"], 1)
            cur.execute("""INSERT INTO public.company_payments(company_id,amount,status)
                           VALUES(1,159.95,'paid'),(1,40.00,'pending'),(2,500,'paid'),(3,700,'paid')""")
            cur.execute("SELECT COUNT(*) AS n FROM public.referral_commissions")
            self.assertEqual(cur.fetchone()["n"], 2)
            cur.execute("UPDATE public.referral_partners SET rate=15 WHERE id=1")
            # Verify retry, payment confirmation and stored commission rate.
            for _ in range(2):
                cur.execute("UPDATE public.company_payments SET status='paid' WHERE id=2")
            cur.execute("SELECT partner_id,payment_id,amount,rate FROM public.referral_commissions ORDER BY payment_id")
            self.assertEqual([tuple(row.values()) for row in cur.fetchall()], [
                (1, 1, Decimal("19.99"), Decimal("12.50")),
                (1, 2, Decimal("5.00"), Decimal("12.50")),
                (2, 3, Decimal("50.00"), Decimal("10.00")),
            ])

        app = FastAPI()
        audit = MagicMock()
        register_referral_partners(app, {"get_db": get_db, "require_roles": require_roles}, ("system_owner",), audit)
        headers = {"Role": "system_owner"}
        with TestClient(app) as client:
            path = "/system/referral-partners/1/portal"
            token = client.post(path, headers=headers).json()["portalToken"]
            fresh = client.post(path, headers=headers).json()["portalToken"]
            self.assertEqual(client.post("/site/referral-statistics", json={"token": token}).status_code, 404)
            view = client.post("/site/referral-statistics", json={"token": fresh})
            self.assertEqual(view.headers["Cache-Control"], "no-store")
            self.assertEqual(view.json(), {"name": "A", "stats": {
                "referred": 10, "active": 3, "accrued": "24.99", "paid": "0.00", "outstanding": "24.99",
            }})
            owner_ledger = client.get("/system/referral-partners/1/accruals", headers=headers)
            self.assertEqual(owner_ledger.status_code, 200, owner_ledger.text)
            self.assertEqual(owner_ledger.json()["stats"], view.json()["stats"])
            wrong = client.post("/system/referral-partners/2/accruals/1/paid", headers=headers, json={"reference": "P-1"})
            self.assertEqual(wrong.status_code, 404)
            path = "/system/referral-partners/1/accruals/1/paid"
            for _ in range(2):
                self.assertEqual(client.post(path, headers=headers, json={"reference": "P-1"}).status_code, 200)
            self.assertEqual(client.post(path, headers=headers, json={"reference": "P-2"}).status_code, 409)
            view = client.post("/site/referral-statistics", json={"token": fresh})
            self.assertEqual(view.json()["stats"]["outstanding"], "5.00")
