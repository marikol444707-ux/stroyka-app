import unittest

from .projections import customer_journal_entry


class CustomerJournalProjectionTests(unittest.TestCase):
    def test_customer_projection_keeps_settlement_status(self):
        entry = customer_journal_entry({
            'id': 7,
            'description': 'Монтаж',
            'settlementActStatus': 'Не подписан',
            'customerTotal': 12345,
            'internalSecret': 'hidden',
        })
        self.assertEqual(entry['settlementActStatus'], 'Не подписан')
        self.assertNotIn('customerTotal', entry)
        self.assertNotIn('internalSecret', entry)


if __name__ == '__main__':
    unittest.main()
