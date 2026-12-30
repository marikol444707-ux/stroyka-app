from unittest import TestCase
from unittest.mock import Mock

from .receipt_history import HISTORY_SQL, history_suppliers
from .routes import receipt_quantities


def receipt(supplier=None, direct=None):
    row = [None] * 34
    row[0], row[3], row[32], row[33] = 71, supplier, direct, 2
    return tuple(row)


class ReceiptHistoryTest(TestCase):
    def lookup(self, rows, *, direct=None, settlement=None, role='директор', packages=()):
        cur = Mock()
        cur.fetchall.return_value = rows
        context = {71: {'settlementInvoiceId': settlement}} if settlement else {}
        ids = history_suppliers(cur, [receipt(direct=direct)], context, {2: {'role': role}}, packages)
        cur.execute.assert_called_once_with(HISTORY_SQL, ([71], [settlement]))
        return ids

    def test_quantity_roles_use_no_bill_or_price_fields(self):
        for role in ('кладовщик', 'прораб'):
            ids = self.lookup([(71, 2, 63, 12, None, True)], direct=63, role=role)
            view = receipt_quantities({
                'id': 71, 'companyId': 2, 'supplierId': None, 'historySupplierId': ids[71],
                'supplierInvoiceId': 63, 'settlementInvoiceId': 63, 'totalWithVat': 81,
                'items': [{'name': 'Кабель', 'quantity': 3, 'price': 27}],
            })
            self.assertEqual(view, {'id': 71, 'companyId': 2, 'supplierId': None,
                                    'historySupplierId': 12, 'items': [{'name': 'Кабель', 'quantity': 3}]})

    def test_stored_links_only_and_conflicts_are_not_resolved_by_guessing(self):
        match = (71, 2, 63, 12, 'А', True)
        self.assertEqual(self.lookup([match]), {71: 12})
        self.assertEqual(self.lookup([match], settlement=63), {71: 12})
        self.assertEqual(self.lookup([match], direct=65), {})
        self.assertEqual(self.lookup([match], settlement=65), {})
        self.assertEqual(self.lookup([match], packages=['Б']), {})
        self.assertEqual(self.lookup([match, (71, 2, 65, 99, 'А', True)]), {})
        self.assertEqual(self.lookup([(71, 3, 63, 12, 'А', True)]), {})
        self.assertEqual(self.lookup([(71, 2, 63, 12, 'А', False)]), {})
        self.assertEqual(self.lookup([]), {})
        self.assertNotIn('request_id', HISTORY_SQL)
        self.assertNotIn('delivery_id', HISTORY_SQL)

    def test_do_not_query_unassigned_company_or_overwrite_stored_supplier(self):
        cur = Mock()
        for actors, row in [({}, receipt()), ({2: {'role': 'заказчик'}}, receipt()),
                            ({2: {'role': 'директор'}}, receipt(supplier=12))]:
            self.assertEqual(history_suppliers(cur, [row], {}, actors, []), {})
        cur.execute.assert_not_called()
