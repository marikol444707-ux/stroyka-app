import importlib.util
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch


def statements(method='upgrade'):
    path = Path(__file__).resolve().parents[3] / 'migrations/versions/0188_manual_invoice_contracts.py'
    spec = importlib.util.spec_from_file_location('manual_invoice_binding_migration', path)
    module = importlib.util.module_from_spec(spec)
    result = []
    fake = types.ModuleType('alembic')
    fake.op = types.SimpleNamespace(execute=result.append)
    with patch.dict(sys.modules, {'alembic': fake}):
        spec.loader.exec_module(module)
    getattr(module, method)()
    return result


class ManualInvoiceBindingMigrationTests(unittest.TestCase):
    def test_manual_invoices_may_bind_without_a_quote(self):
        sql = '\n'.join(statements())
        self.assertIn('offer_id IS NULL AND request_id IS NULL', sql)
        self.assertIn('supplier_invoices_contract_company_fk', sql)
        self.assertIn('NEW.offer_id IS NULL', sql)
        self.assertIn("column_name='contract_version_id'", sql)
        self.assertIn("ELSIF OLD.contract_version_id IS NULL THEN", sql)
        self.assertNotIn('UPDATE public.supplier_invoices SET', sql)

    def test_quote_bindings_keep_deal_party_checks(self):
        sql = '\n'.join(statements())
        self.assertIn('p.request_id=NEW.request_id AND p.supplier_id=NEW.supplier_id', sql)
        self.assertIn('supply_deliveries', sql)

    def test_downgrade_refuses_existing_manual_bindings(self):
        sql = '\n'.join(statements('downgrade'))
        self.assertIn('Cannot remove manual invoice contract bindings', sql)
        self.assertLess(sql.index('RAISE EXCEPTION'), sql.index('DROP CONSTRAINT'))
