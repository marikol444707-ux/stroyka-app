"""Supplier invoice contract choice stays inside the supplier's own deals."""
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from .access import SUPPLIER_BIND_ACTION, build_deal_access, supplier_contract_action
from .automatic_reuse import build_automatic_reuse
from .reusable_contracts import reusable_contracts


OFFER = {
    'id': 40, 'company_id': 12, 'request_id': 20, 'supplier_id': 5,
    'status': 'Утверждено', 'project': 'Объект А', 'work_package': 'Основная',
}
SUPPLIER = {'id': 14, 'role': 'поставщик', 'name': 'Поставщик'}


class Cursor:
    def __init__(self, visible=True):
        self.visible = visible
        self.sql = ''

    def execute(self, sql, params=()):
        self.sql = ' '.join(sql.split())

    def fetchone(self):
        if 'SELECT id FROM supplier_offers' in self.sql:
            return {'id': OFFER['id']} if self.visible else None
        if 'FROM supplier_offers o' in self.sql:
            return dict(OFFER)
        return None


def deal_access(*, visible=True):
    def resolve(cur, actor, company_id, mode, **kwargs):
        if actor.get('role') not in kwargs.get('allowed_roles', ()):
            raise HTTPException(403, 'Denied')
        return {'companyId': company_id}, actor

    _, load = build_deal_access({
        'resolve_resource_company_actor': resolve,
        'current_supplier_ids': lambda cur, actor: [5],
        'require_project_access': lambda *args: None,
        'has_package_access': lambda actor, package: True,
        'platform_staff_roles': (),
        'client_account_roles': (),
    })
    return load


class SupplierSavedContractAccessTests(unittest.TestCase):
    def test_supplier_can_read_and_bind_its_offer_but_not_change_parties(self):
        load = deal_access()
        cursor = Cursor()
        offer, _ = load(cursor, 40, SUPPLIER, 'read', None, None)
        self.assertEqual(offer['company_id'], 12)
        offer, _ = load(Cursor(), 40, SUPPLIER, SUPPLIER_BIND_ACTION, None, None)
        self.assertEqual(offer['supplier_id'], 5)
        with self.assertRaises(HTTPException) as denied:
            load(Cursor(), 40, SUPPLIER, 'update', None, None)
        self.assertEqual(denied.exception.status_code, 403)
        self.assertIn('уполномоченный сотрудник заказчика', denied.exception.detail)

    def test_supplier_cannot_open_another_companys_offer(self):
        load = deal_access(visible=False)
        with self.assertRaises(HTTPException) as denied:
            load(Cursor(visible=False), 40, SUPPLIER, SUPPLIER_BIND_ACTION, None, None)
        self.assertEqual(denied.exception.status_code, 403)
        self.assertIn('Нет доступа', denied.exception.detail)

    def test_listing_is_a_read_and_selection_is_a_bind(self):
        self.assertEqual(supplier_contract_action(SUPPLIER, listing=True), 'read')
        self.assertEqual(supplier_contract_action(SUPPLIER, listing=False), SUPPLIER_BIND_ACTION)
        self.assertEqual(supplier_contract_action({'role': 'бухгалтер'}, listing=True), 'update')

    def test_saved_contract_query_stays_on_the_offer_company_and_supplier(self):
        captured = {}

        class Query:
            def execute(self, sql, params):
                captured['sql'] = sql
                captured['params'] = params

            def fetchall(self):
                return []

        reusable_contracts(Query(), OFFER, {}, None, SUPPLIER, None, None, project_id=None)
        self.assertEqual(captured['params'][:2], (12, 5))
        self.assertIn('c.company_id=%s', captured['sql'])
        self.assertIn('supplier_id)=%s', captured['sql'])

    def test_supplier_lists_and_selects_without_authorizing_the_payer_company(self):
        seen = []

        def company_actor(*args, **kwargs):
            seen.append(('company', args[2] if len(args) > 2 else kwargs))
            raise HTTPException(403, 'Denied')

        def load_offer(cur, offer_id, user, action, header_id, header_mode):
            seen.append(action)
            return dict(OFFER), user

        class ListingCursor:
            def __init__(self):
                self.sql = ''

            def execute(self, sql, params=None):
                self.sql = sql

            def fetchone(self):
                if 'supplier_contract_versions' in self.sql and 'ORDER BY version' in self.sql:
                    return None
                if 'supplier_invoices' in self.sql:
                    return None
                if 'supplier_deal_parties' in self.sql:
                    return {'buyer_company_id': 12, 'payer_company_id': 99}
                if 'FROM suppliers' in self.sql:
                    return {'id': 5, 'name': 'Поставщик', 'inn': '7700000000'}
                return None

            def fetchall(self):
                if 'company_requisites' in self.sql:
                    return [{'company_id': 12, 'inn': '1'}, {'company_id': 99, 'inn': '2'}]
                return []

        with patch(
            'backend.features.supplier_deal_parties.automatic_reuse.build_deal_access',
            return_value=(company_actor, load_offer),
        ):
            reuse = build_automatic_reuse({})
            listed = reuse(ListingCursor(), 40, SUPPLIER, list_only=True)
            selected = reuse(type('SelectCursor', (), {
                'execute': lambda self, sql, params=None: None,
                'fetchone': lambda self: {'id': 8, 'snapshot_json': {'reusedFrom': {'contractId': 15}}},
                'fetchall': lambda self: [],
            })(), 40, SUPPLIER, selected_id=15)
        self.assertEqual(listed, [])
        self.assertEqual(selected, 8)
        self.assertEqual(seen, ['read', SUPPLIER_BIND_ACTION])


if __name__ == '__main__':
    unittest.main()
