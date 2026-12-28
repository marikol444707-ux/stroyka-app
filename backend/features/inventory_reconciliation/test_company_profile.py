import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from backend.features.inventory_reconciliation.snapshot import company_profile


class InventoryCompanyProfileTest(unittest.TestCase):
    def test_exact_company_profile_with_okpo_and_leading_zero(self):
        cursor = Mock()
        cursor.fetchone.return_value = {
            'id': 5, 'full_name': 'Тестовая компания', 'short_name': 'Тест',
            'inn': '1234567890', 'okpo': '00123456', 'source': 'company_requisites',
        }
        profile = company_profile(cursor, 5)
        self.assertEqual(profile, {
            'id': 5, 'fullName': 'Тестовая компания', 'shortName': 'Тест',
            'inn': '1234567890', 'okpo': '00123456', 'source': 'company_requisites',
        })
        sql, params = cursor.execute.call_args.args
        self.assertIn('WHERE c.id=%s', sql)
        self.assertEqual(params, (5,))

    def test_no_company_is_not_filled_by_another_profile(self):
        cursor = Mock()
        cursor.fetchone.return_value = None
        with self.assertRaises(HTTPException) as error:
            company_profile(cursor, 5)
        self.assertEqual(error.exception.status_code, 409)
