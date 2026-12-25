from unittest import TestCase

from fastapi import HTTPException

from . import policy, service


class InventoryCountPolicyTests(TestCase):
    rows = [{'key': 'material:1', 'kind': 'material', 'expected': '5.25'},
            {'key': 'tool:3', 'kind': 'tool'}]

    def test_zero_is_a_count_and_difference_is_server_derived(self):
        counts = policy.validate_counts(self.rows, [
            {'key': 'material:1', 'actual': '0', 'reason': 'Пересчитано'},
            {'key': 'tool:3', 'condition': 'as_recorded', 'reason': ''}])
        self.assertEqual(counts['material:1']['actual'], '0')
        self.assertEqual(policy.difference(self.rows[0], counts['material:1']), '-5.25')
        policy.require_complete(self.rows, counts)

    def test_blank_is_not_zero_and_cannot_be_submitted(self):
        counts = policy.validate_counts(self.rows, [{'key': 'material:1', 'actual': '', 'reason': ''}])
        self.assertIsNone(counts['material:1']['actual'])
        with self.assertRaises(HTTPException):
            policy.require_complete(self.rows, counts)

    def test_untrusted_expected_and_difference_are_rejected(self):
        for field in ('expected', 'difference', 'unit', 'materialName', 'price', 'createdBy'):
            with self.subTest(field=field), self.assertRaises(HTTPException):
                policy.validate_counts(self.rows, [{'key': 'material:1', 'actual': '5.25', field: 99}])

    def test_invalid_quantity_duplicates_and_foreign_keys_are_rejected(self):
        for value in (-1, True, 'NaN', 'Infinity', '0.0000001'):
            with self.subTest(value=value), self.assertRaises(HTTPException):
                policy.validate_counts(self.rows, [{'key': 'material:1', 'actual': value}])
        for values in ([{'key': 'material:99', 'actual': '1'}],
                       [{'key': 'material:1', 'actual': '1'}] * 2):
            with self.assertRaises(HTTPException):
                policy.validate_counts(self.rows, values)

    def test_discrepancy_needs_reason_before_submission(self):
        for key, value in [('material:1', {'actual': '4'}), ('tool:3', {'condition': 'missing'})]:
            counts = {'material:1': {'actual': '5.25', 'reason': ''},
                      'tool:3': {'condition': 'as_recorded', 'reason': ''}}
            counts[key] = {**value, 'reason': ''}
            with self.assertRaises(HTTPException):
                policy.require_complete(self.rows, counts)

    def test_count_28_and_fact_27_yields_a_single_minus_one_discrepancy(self):
        row = {'key': 'material:28', 'kind': 'material', 'expected': '28'}
        counts = policy.validate_counts([row], [{'key': 'material:28', 'actual': '27', 'reason': 'Недостача 1 м'}])
        self.assertEqual(policy.difference(row, counts['material:28']), '-1')
        policy.require_complete([row], counts)

    def test_f070_book_28_and_fact_27_yield_minus_one(self):
        row = {'key': 'material:28', 'kind': 'material', 'expected': '28'}
        counts = policy.validate_counts([row], [{'key': 'material:28', 'actual': '27', 'reason': 'Недостача 1 м'}])
        self.assertEqual(policy.difference(row, counts['material:28']), '-1')
        policy.require_complete([row], counts)

    def test_approval_compares_stock_state_without_replacing_frozen_company_identity(self):
        rows = [{'key': 'material:1', 'kind': 'material', 'expected': '5.25'}]
        opened = {'projectId': 7, 'project': 'Старое название', 'company': {'fullName': 'ООО Старое'}, 'rows': rows}
        current = {'projectId': 7, 'project': 'Новое название', 'company': {'fullName': 'ООО Новое'}, 'rows': rows}
        self.assertEqual(service.stock_state(opened), service.stock_state(current))
