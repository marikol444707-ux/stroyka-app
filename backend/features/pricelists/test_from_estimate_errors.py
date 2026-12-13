import unittest
from unittest.mock import MagicMock

from fastapi import FastAPI, HTTPException
from .from_estimate_routes import register_pricelist_from_estimate_module


class PriceErrorTest(unittest.TestCase):
    def test_database_error_is_logged_and_rolled_back_without_internal_details(self):
        conn = MagicMock()
        conn.cursor.return_value.execute.side_effect = RuntimeError("private_driver_diagnostic")
        app = FastAPI()
        register_pricelist_from_estimate_module(app, {
            "PRICELIST_MANAGE_ROLES": ("директор",),
            "_estimate_imported_quantity": None, "_estimate_item_type_backend": None,
            "_estimate_scaled_unit": None, "get_db": lambda: conn,
            "require_estimate_access": lambda *args: None, "require_roles": lambda *roles: lambda: {},
        })
        call = next(r.endpoint for r in app.routes if r.path == "/pricelists/from-estimate")
        with self.assertLogs(level="ERROR") as records:
            with self.assertRaises(HTTPException) as caught:
                call({"estimateId": 1}, {"companyId": 2})
            self.assertEqual(caught.exception.status_code, 500)
            self.assertNotIn("private_driver_diagnostic", caught.exception.detail)
        self.assertIn("private_driver_diagnostic", str(records.output))
        conn.rollback.assert_called_once()
        conn.commit.assert_not_called()
        conn.close.assert_called_once()
