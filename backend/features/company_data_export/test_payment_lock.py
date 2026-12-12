"""The company export stays reachable during a non-payment lock.

Other writes stay blocked. Login for a suspended company is unchanged.
"""
import datetime as dt
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.features.client_account.payment_access_state import is_billing_lock_exempt_path
from backend.features.client_account.subscription_access import register_subscription_read_only_middleware
from backend.features.company_data_export.routes import DIRECTOR_COLLECTION, DIRECTOR_DOWNLOAD
from backend.features.platform_admin.payment_access import register_payment_access
from backend.features.platform_admin.test_payment_access import CompanyConnection, CompanyCursor, company


TODAY = dt.date(2026, 12, 12)


class ExportLockPathTests(unittest.TestCase):
    def test_only_the_export_paths_are_exempt(self):
        self.assertTrue(is_billing_lock_exempt_path(DIRECTOR_COLLECTION))
        self.assertTrue(is_billing_lock_exempt_path("/account/export/9"))
        self.assertTrue(is_billing_lock_exempt_path("/account/export/9/download"))
        self.assertTrue(is_billing_lock_exempt_path("/account/password"))
        self.assertFalse(is_billing_lock_exempt_path("/projects"))
        self.assertFalse(is_billing_lock_exempt_path("/account/settings"))
        self.assertTrue(DIRECTOR_DOWNLOAD.startswith("/account/export"))


def _stub_routes(app):
    @app.post(DIRECTOR_COLLECTION)
    def start_export():
        return {"exported": True}

    @app.get(DIRECTOR_DOWNLOAD)
    def download_export(job_id: int):
        return {"downloaded": job_id}

    @app.post("/projects")
    def create_project():
        return {"created": True}

    @app.get("/projects")
    def read_projects():
        return {"ok": True}

    @app.post("/account/settings")
    def save_settings():
        return {"saved": True}


class SuspendedExportTests(unittest.TestCase):
    def test_suspended_company_can_export_and_cannot_change_other_data(self):
        cursor = CompanyCursor([company(payment_access_status="suspended")])
        app = FastAPI()
        register_payment_access(app, {
            "get_db": lambda: CompanyConnection(cursor),
            "require_roles": lambda *_roles: (lambda: {"id": 1, "role": "system_owner"}),
            "billing_roles": ("system_owner",),
            "request_user_snapshot": lambda *_args: {
                "id": 7, "role": "директор", "companyId": 2, "company_id": 2,
            },
        })
        _stub_routes(app)
        client = TestClient(app)
        headers = {"Authorization": "Bearer test-token"}
        self.assertEqual(client.post(DIRECTOR_COLLECTION, headers=headers).status_code, 200)
        self.assertEqual(client.get("/account/export/9/download", headers=headers).status_code, 200)
        self.assertEqual(client.get("/projects", headers=headers).status_code, 403)
        self.assertEqual(client.post("/projects", headers=headers).status_code, 403)
        self.assertEqual(client.post("/account/settings", headers=headers).status_code, 403)
        client.close()


class ReadOnlyExportTests(unittest.TestCase):
    def test_read_only_company_can_start_export_and_cannot_post_projects(self):
        row = {
            "id": 2,
            "plan": "pro",
            "plan_expires_at": TODAY + dt.timedelta(days=30),
            "payment_status": "active",
            "suspended_at": None,
            "payment_access_status": "read_only",
            "payment_read_only_since": TODAY,
            "payment_grace_days": 14,
            "payment_suspend_on": TODAY + dt.timedelta(days=14),
        }

        class Connection:
            def __init__(self):
                self.autocommit = True

            def cursor(self, **_kwargs):
                return self

            def execute(self, *_args, **_kwargs):
                return None

            def fetchone(self):
                return dict(row)

            def rollback(self):
                return None

            def close(self):
                return None

        app = FastAPI()
        register_subscription_read_only_middleware(app, {
            "get_db": Connection,
            "request_user_snapshot": lambda *_args: {"id": 7, "role": "директор", "companyId": 2},
            "resolve_work_company_context": lambda *_args, **_kwargs: {"mode": "company", "companyId": 2},
            "platform_staff_roles": ("system_owner", "platform_admin", "platform_support", "billing_admin"),
            "today": lambda: TODAY,
        })
        _stub_routes(app)
        client = TestClient(app)
        self.assertEqual(client.post(DIRECTOR_COLLECTION).status_code, 200)
        blocked = client.post("/projects")
        self.assertEqual(blocked.status_code, 402)
        self.assertEqual(blocked.json()["code"], "payment_read_only")
        client.close()


if __name__ == "__main__":
    unittest.main()
