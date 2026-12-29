"""Regression cases for explicit M-4 header confirmation; no database required."""
import unittest

from fastapi import HTTPException

from .receipt_order_header import proposed_header, valid_receipt_lines, _saved_header, accepted_receipt_status


class ReceiptOrderHeaderTests(unittest.TestCase):
    def setUp(self):
        self.row = {"company_id": 2, "id": 31, "items": [
            {"name": "Synthetic material", "unit": "шт", "quantity": 3}
        ]}
        self.profile = {"company_id": 2, "full_name": "ООО Тест",
                        "short_name": "Тест", "inn": "0123456789", "okpo": "01234567"}

    def test_legacy_empty_status_matches_listing_without_rewriting(self):
        for status in (None, "", "Принята", "К оплате", "Частично оплачена", "Оплачена"):
            with self.subTest(status=status):
                self.assertTrue(accepted_receipt_status(status))
        for status in ("Черновик", "Отменена", "Ожидает", " "):
            with self.subTest(status=status):
                self.assertFalse(accepted_receipt_status(status))

    def test_candidate_exact_scope_and_leading_zeroes(self):
        self.assertEqual(proposed_header(self.row, None, self.profile),
                         {"companyId": 2, "invoiceId": 31, "name": "ООО Тест",
                          "inn": "0123456789", "okpo": "01234567"})

    def test_missing_foreign_or_incomplete_profile_is_optional(self):
        for profile in (None, {**self.profile, "company_id": 3},
                        {**self.profile, "okpo": ""}, {**self.profile, "inn": "x"}):
            with self.subTest(profile=profile):
                self.assertIsNone(proposed_header(self.row, None, profile))

    def test_original_name_and_codes_are_preserved(self):
        parties = {"buyer": {"fullName": "Историческое имя", "inn": self.profile["inn"]}}
        self.assertEqual(proposed_header(self.row, parties, self.profile)["name"], "Историческое имя")
        self.assertIsNone(proposed_header(self.row, {"buyer": {**parties["buyer"], "inn": "9999999999"}}, self.profile))
        self.assertIsNone(proposed_header(self.row, {"buyer": {"fullName": "Иная компания"}}, self.profile))
        self.assertIsNone(proposed_header(self.row, {"buyer": {"fullName": "Архив", "okpo": "12345678"}}, self.profile))
        self.assertEqual(proposed_header(self.row, {"buyer": {"okpo": "87654321"}}, self.profile)["okpo"], "87654321")

    def test_saved_header_independent_of_current_profile(self):
        saved = proposed_header(self.row, None, self.profile)
        row = {**self.row, "receipt_order_header": {**saved, "reviewedBy": 5, "reviewedAt": "synthetic"}}
        self.assertEqual(_saved_header(row), saved)
        self.profile["full_name"] = "New name"
        self.assertEqual(_saved_header(row), saved)
        with self.assertRaises(HTTPException) as exc:
            _saved_header({**row, "company_id": 3})
        self.assertEqual(exc.exception.status_code, 409)

    def test_reject_invalid_or_foreign_receipt_lines(self):
        self.assertTrue(valid_receipt_lines(self.row))
        for change in ({"quantity": -1}, {"quantity": 0}, {"quantity": "NaN"},
                       {"quantity": True}, {"name": ""}, {"unit": ""},
                       {"companyId": 3}, {"invoiceId": 99},
                       {"conversionStatus": "needs_review"},
                       {"conversionStatus": "confirmed", "documentUnit": "уп",
                        "documentQuantity": 1, "packageContentQuantity": 0}):
            with self.subTest(change=change):
                self.assertFalse(valid_receipt_lines({**self.row, "items": [{**self.row["items"][0], **change}]}))


if __name__ == "__main__":
    unittest.main()
