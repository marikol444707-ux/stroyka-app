from decimal import Decimal
import unittest

from fastapi import HTTPException

from .policy import guard_legacy_update, review_quantities


class ReviewPolicyTests(unittest.TestCase):
    def test_legacy_confirmation_rounds_only_the_stored_quantity(self):
        actor = {"role": "директор"}
        for stored, full in [(0.09999999999999964, 0.1), (0.129999999999999, 0.13)]:
            work = {"quantity": stored}
            payload = {"status": "Подтверждено"}
            guard_legacy_update(work, actor, {**payload, "quantity": full})
            guard_legacy_update(work, actor, {**payload, "quantity": 0.08, "comment": "Доделать"})
            for invalid in [dict(quantity=0.08), dict(quantity=0.08, comment="  "),
                            dict(quantity=stored, comment="Остаток"), dict(quantity=0.14)]:
                with self.subTest(stored=stored, invalid=invalid), self.assertRaises(HTTPException) as exc:
                    guard_legacy_update(work, actor, {**payload, **invalid})
                self.assertEqual(exc.exception.status_code, 400)

    def test_partial_keeps_exact_total_and_requires_reason(self):
        self.assertEqual(review_quantities('100', '60', 'accept', 'Исправить оставшиеся участки'),
                         (Decimal('60'), Decimal('40')))
        with self.assertRaises(HTTPException):
            review_quantities('100', '60', 'accept', ' ')

    def test_full_acceptance_and_full_return_are_different_decisions(self):
        self.assertEqual(review_quantities('0.3', '0.3', 'accept', ''),
                         (Decimal('0.3'), Decimal('0')))
        self.assertEqual(review_quantities('0.3', None, 'return', 'Нужно исправить'),
                         (Decimal('0'), Decimal('0.3')))
        with self.assertRaises(HTTPException):
            review_quantities('0.3', '0', 'accept', 'Нужно исправить')

    def test_float_residue_is_rejected_but_rounded_acceptance_is_valid(self):
        self.assertEqual(review_quantities('0.1', '0.08', 'accept', 'Оставить остаток'),
                         (Decimal('0.08'), Decimal('0.02')))
        self.assertEqual(review_quantities('0.1', '0.1', 'accept', ''),
                         (Decimal('0.1'), Decimal('0')))
        with self.assertRaises(HTTPException):
            review_quantities('0.1', '0.09999999999999964', 'accept', '')

    def test_invalid_quantities_and_unknown_decisions_fail(self):
        for value in ('-1', '0', '2', 'NaN', 'Infinity', True, '0.0000001'):
            with self.subTest(value=value), self.assertRaises(HTTPException):
                review_quantities('1', value, 'accept', 'Причина')
        with self.assertRaises(HTTPException):
            review_quantities('1', '1', 'other', '')
        with self.assertRaises(HTTPException):
            review_quantities('1', '0.5', 'return', 'Причина')
