import os
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from .manual_contracts import bindings_enabled, select_manual_invoice_contract


class ManualContractSelectionTests(unittest.TestCase):
    def test_bindings_require_the_existing_contract_flags(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop('SUPPLIER_DEAL_PARTIES_ENABLED', None)
            os.environ.pop('SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED', None)
            os.environ.pop('SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED', None)
            self.assertFalse(bindings_enabled())
        with patch.dict(os.environ, {
            'SUPPLIER_DEAL_PARTIES_ENABLED': '1',
            'SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED': '1',
            'SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED': '1',
        }):
            self.assertTrue(bindings_enabled())

    def test_truncated_contract_search_is_not_treated_as_no_contracts(self):
        class Cursor:
            def execute(self, *_args, **_kwargs):
                return None

            def fetchall(self):
                return [{}] * 101

        from .manual_contracts import eligible_manual_invoice_contracts
        with self.assertRaises(HTTPException) as error:
            eligible_manual_invoice_contracts(Cursor(), 2, 5)
        self.assertEqual(error.exception.status_code, 409)

    def test_disabled_flags_reject_an_explicit_contract(self):
        with patch.dict(os.environ, {
            'SUPPLIER_DEAL_PARTIES_ENABLED': '0',
            'SUPPLIER_CONTRACT_SNAPSHOTS_ENABLED': '0',
            'SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED': '0',
        }):
            with self.assertRaises(HTTPException) as error:
                select_manual_invoice_contract(None, 2, 5, {'contractVersionId': 9}, 100)
            self.assertEqual(error.exception.status_code, 409)
