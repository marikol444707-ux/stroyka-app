"""Independent remainder of invoice, payment, credit, refund and cancellation."""
import unittest
from decimal import Decimal

from fastapi import HTTPException

from .obligation_registry import (
    independent_from_operations,
    listed_fields,
    recalculate,
    require_voidable,
)


def op(identity, kind, amount, reverses_id=None):
    return dict(id=identity, kind=kind, amount=Decimal(str(amount)), reverses_id=reverses_id)


class ObligationRegistryTests(unittest.TestCase):
    def test_invoice_partial_payment_credit_and_undo_match_independent_remainder(self):
        amount = Decimal('200.00')
        opening = Decimal('0.00')
        operations = []

        def remainder():
            projected = independent_from_operations(amount, opening, operations)
            stored = recalculate(amount, projected['paidAmount'], projected['creditAmount'])
            self.assertEqual(projected, stored)
            return projected

        invoice = remainder()
        self.assertEqual(invoice['remainingAmount'], Decimal('200.00'))

        operations.append(op(1, 'payment', '120.00'))
        after_payment = remainder()
        self.assertEqual(
            (after_payment['paidAmount'], after_payment['remainingAmount']),
            (Decimal('120.00'), Decimal('80.00')),
        )

        operations.append(op(2, 'credit', '40.00'))
        after_credit = remainder()
        self.assertEqual(
            (after_credit['effectiveAmount'], after_credit['paidAmount'], after_credit['remainingAmount']),
            (Decimal('160.00'), Decimal('120.00'), Decimal('40.00')),
        )

        operations.append(op(3, 'refund', '25.00'))
        after_refund = remainder()
        self.assertEqual(
            (after_refund['paidAmount'], after_refund['remainingAmount']),
            (Decimal('95.00'), Decimal('65.00')),
        )

        operations.append(op(4, 'reversal', '25.00', reverses_id=3))
        after_refund_undo = remainder()
        self.assertEqual(after_refund_undo['remainingAmount'], Decimal('40.00'))
        self.assertEqual(after_refund_undo['paidAmount'], Decimal('120.00'))

        operations.append(op(5, 'reversal', '40.00', reverses_id=2))
        after_credit_undo = remainder()
        self.assertEqual(after_credit_undo['creditAmount'], Decimal('0.00'))
        self.assertEqual(after_credit_undo['remainingAmount'], Decimal('80.00'))

        operations.append(op(6, 'reversal', '120.00', reverses_id=1))
        after_payment_undo = remainder()
        self.assertEqual(after_payment_undo['paidAmount'], Decimal('0.00'))
        self.assertEqual(after_payment_undo['remainingAmount'], Decimal('200.00'))

        cancelled = independent_from_operations(amount, opening, operations, cancelled=True)
        self.assertEqual(cancelled['remainingAmount'], Decimal('0.00'))
        self.assertEqual(cancelled['overpaidAmount'], Decimal('0.00'))

    def test_f080_refund_after_partial_payment_leaves_105(self):
        projected = independent_from_operations(
            '200.00', '0.00',
            [op(1, 'payment', '120.00'), op(2, 'refund', '25.00')],
        )
        self.assertEqual(projected['remainingAmount'], Decimal('105.00'))
        self.assertEqual(listed_fields(projected)['remainingAmount'], 105.0)

    def test_retry_of_same_operations_does_not_change_remainder(self):
        operations = [op(1, 'payment', '40.00'), op(2, 'credit', '10.00')]
        first = independent_from_operations('200.00', '0.00', operations)
        second = independent_from_operations('200.00', '0.00', list(operations))
        self.assertEqual(first, second)
        self.assertEqual(first['remainingAmount'], Decimal('150.00'))

    def test_void_is_blocked_while_paid_or_credited_and_allowed_when_clear(self):
        require_voidable(recalculate('200.00', '0.00', '0.00'))
        require_voidable(recalculate('200.00', '0.00', '0.00', cancelled=True))
        with self.assertRaises(HTTPException) as paid:
            require_voidable(recalculate('200.00', '10.00', '0.00'))
        self.assertEqual(paid.exception.status_code, 409)
        with self.assertRaises(HTTPException) as credited:
            require_voidable(recalculate('200.00', '0.00', '10.00'))
        self.assertEqual(credited.exception.status_code, 409)

    def test_cancelled_invoice_has_no_hanging_remainder_or_overpay(self):
        projected = recalculate('200.00', '50.00', '20.00', cancelled=True)
        self.assertEqual(projected['remainingAmount'], Decimal('0.00'))
        self.assertEqual(projected['overpaidAmount'], Decimal('0.00'))
        self.assertEqual(projected['paidAmount'], Decimal('50.00'))
