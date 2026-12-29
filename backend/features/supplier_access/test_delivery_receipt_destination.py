"""Receipt-route validation under the same company/request/offer locks as posting."""
import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from .fulfilment import assert_delivery_chain, require_delivery_receipt_destination


class ReceiptDestinationChainTests(unittest.TestCase):
    def setUp(self):
        self.delivery = dict(id=19, offer_id=5, request_id=7, company_id=2,
                             supplier_id=8, project='Лицей')

    def cursor(self, request_target):
        cur = Mock()
        cur.fetchone.return_value = {'id': 5, 'request_warehouse_target': request_target}
        return cur

    def test_defaults_and_explicit_target_are_read_from_locked_chain(self):
        for project, request, dispatch, expected in (
            ('Лицей', None, None, 'object'),
            ('Лицей', None, 'object', 'object'),
            ('Лицей', 'main', 'main', 'main'),
            ('Основной склад', None, None, 'main'),
        ):
            with self.subTest(project=project, request=request, dispatch=dispatch):
                cur = self.cursor(request)
                delivery = {**self.delivery, 'project': project,
                            'delivery_warehouse_target': dispatch,
                            'warehouseTarget': 'object' if expected == 'main' else 'main'}
                self.assertEqual(require_delivery_receipt_destination(cur, delivery), expected)
                sql, params = cur.execute.call_args.args
                self.assertIn("to_jsonb(r)->>'delivery_warehouse_target'", sql)
                self.assertIn('FOR SHARE OF o,r', sql)
                self.assertIn('r.company_id=o.company_id', sql)
                self.assertIn('o.company_id=%s', sql)
                self.assertEqual(params, (5, 7, 2, 8, project))
                cur.execute.assert_called_once()

    def test_mismatch_and_invalid_target_stop_receipt(self):
        for project, request, dispatch in (
            ('Лицей', 'main', None),
            ('Лицей', None, 'main'),
            ('Лицей', 'main', 'object'),
            ('Лицей', None, 'invalid'),
            ('Основной склад', 'object', 'main'),
        ):
            with self.subTest(project=project, request=request, dispatch=dispatch):
                cur = self.cursor(request)
                with self.assertRaises(HTTPException) as error:
                    require_delivery_receipt_destination(cur, {
                        **self.delivery, 'project': project, 'delivery_warehouse_target': dispatch})
                self.assertEqual(error.exception.status_code, 409)

    def test_missing_company_chain_never_allows_receipt(self):
        cur = self.cursor(None)
        cur.fetchone.return_value = None
        with self.assertRaises(HTTPException) as error:
            require_delivery_receipt_destination(cur, self.delivery)
        self.assertEqual(error.exception.status_code, 409)

    def test_non_receipt_chain_check_does_not_change_its_rule(self):
        cur = self.cursor('main')
        # AI evidence / unrelated chain readers need not treat the route as
        # posting proof. This function checks only ownership and chain identity.
        self.assertEqual(assert_delivery_chain(cur, self.delivery)['id'], 5)
