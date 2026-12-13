import unittest
from unittest.mock import MagicMock
from fastapi import FastAPI, HTTPException
from .lead_routes import register_crm_leads_module


class FailureResponseTests(unittest.TestCase):
    def test_unexpected_database_failure(self):
        app = FastAPI()
        db = MagicMock()
        db.cursor.return_value.execute.side_effect = RuntimeError("private_table")
        register_crm_leads_module(app, dict(get_db=lambda: db, require_roles=lambda *r: lambda: {},
            resolve_work_company_context=None, effective_company_actors=None,
            resolve_crm_create_owner=lambda *a: {"companyId":2}))
        create = next(r.endpoint for r in app.routes if r.path=='/crm-leads' and 'POST' in r.methods)
        with self.assertRaises(HTTPException) as err:
            create({},_current_user={})
        self.assertNotIn("private_table",err.exception.detail)
        self.assertIn("попробуйте",err.exception.detail)
        db.rollback.assert_called_once()
