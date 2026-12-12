import unittest
from unittest.mock import MagicMock

from fastapi import HTTPException

from datetime import datetime, timedelta

from backend.features.invite_codes.supplier_relationship import link_registered_supplier, redeem_supplier_invite
from backend.features.supplier_access.company_directory import refuse_existing_supplier_cabinet


class SupplierInviteRelationshipTests(unittest.TestCase):
    def test_legacy_invite_cannot_grant_company_relationship(self):
        cur = MagicMock()
        cur.fetchone.return_value = None
        self.assertIsNone(link_registered_supplier(cur, {'id': 8}, 40, {'id': 50}, {}))
        self.assertEqual(cur.execute.call_count, 1)

    def test_company_is_taken_from_verified_binding_not_registration_payload(self):
        cur = MagicMock()
        cur.fetchone.side_effect = [
            {'company_id': 2, 'platform_account_id': 3},
            {'id': 2, 'platform_account_id': 3, 'active': True},
            {'id': 60},
        ]
        link_registered_supplier(cur, {'id': 8, 'preset_category': 'Материалы'}, 40,
                                 {'id': 50, 'name': 'Supplier'},
                                 {'companyId': 999, 'email': 'supplier@example.invalid'})
        insert = next(c for c in cur.execute.call_args_list if 'INSERT INTO company_supplier_links' in c.args[0])
        self.assertEqual(insert.args[1][:3], (2, 40, 3))
        self.assertFalse(any('user_company_roles' in c.args[0] for c in cur.execute.call_args_list))

    def test_inactive_or_moved_company_rejects_registration(self):
        for company in (None, {'active': False, 'platform_account_id': 3},
                        {'active': True, 'platform_account_id': 4}):
            cur = MagicMock()
            cur.fetchone.side_effect = [{'company_id': 2, 'platform_account_id': 3}, company]
            with self.assertRaises(HTTPException) as raised:
                link_registered_supplier(cur, {'id': 8}, 40, {'id': 50}, {})
            self.assertEqual(raised.exception.status_code, 409)
            self.assertFalse(any('INSERT' in c.args[0] for c in cur.execute.call_args_list))

    def test_signed_in_supplier_joins_a_second_company_by_invite(self):
        cur = MagicMock()
        cur.rowcount = 1
        cur.fetchall.return_value = [{'id': 40}]
        cur.fetchone.side_effect = [
            {'id': 8, 'role': 'поставщик', 'used': False, 'expires_at': datetime.now() + timedelta(days=1),
             'supplier_id': None, 'preset_category': ''},
            {'company_id': 6, 'platform_account_id': 3},
            {'id': 6, 'platform_account_id': 3, 'active': True},
            {'id': 70},
        ]
        result = redeem_supplier_invite(cur, {'id': 50, 'role': 'поставщик', 'email': 's@example.test'}, 'abc')
        self.assertEqual(result['supplierId'], 40)
        self.assertEqual(result['linkId'], 70)
        insert = next(c for c in cur.execute.call_args_list if 'INSERT INTO company_supplier_links' in c.args[0])
        self.assertEqual(insert.args[1][:3], (6, 40, 3))
        self.assertTrue(any('UPDATE invite_codes SET used=TRUE' in c.args[0] for c in cur.execute.call_args_list))
        self.assertFalse(any('user_company_roles' in c.args[0] for c in cur.execute.call_args_list))

    def test_invite_for_another_supplier_card_is_refused(self):
        cur = MagicMock()
        cur.fetchall.return_value = [{'id': 40}]
        cur.fetchone.return_value = {'id': 8, 'role': 'поставщик', 'used': False, 'expires_at': None, 'supplier_id': 99}
        with self.assertRaises(HTTPException) as raised:
            redeem_supplier_invite(cur, {'id': 50, 'role': 'поставщик'}, 'ABC')
        self.assertEqual(raised.exception.status_code, 409)

    def test_existing_supplier_cabinet_is_not_attached_by_inn(self):
        with self.assertRaises(HTTPException) as raised:
            refuse_existing_supplier_cabinet({'id': 4, 'user_id': 50})
        self.assertEqual(raised.exception.status_code, 409)
        refuse_existing_supplier_cabinet({'id': 4, 'user_id': None})
