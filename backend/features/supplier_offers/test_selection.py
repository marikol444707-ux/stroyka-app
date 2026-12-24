import unittest

from fastapi import HTTPException

from backend.features.supplier_offers.selection import (
    OTHER_SUPPLIER_SELECTED,
    ORDER_POSITIONS_FIXED,
    selection_replay,
)


def offer(**overrides):
    row = dict(id=1, status="Получено", company_id=2, requested=None, awarded=None)
    row.update(overrides)
    return row


class SelectionReplayTests(unittest.TestCase):
    def test_first_choice_proceeds(self):
        self.assertIsNone(selection_replay([offer()], 1))

    def test_repeat_of_the_same_whole_request_order_is_replay(self):
        self.assertEqual(
            selection_replay([offer(status="Утверждено"), offer(id=2, status="Отклонено")], 1),
            "replay",
        )

    def test_repeat_cannot_open_a_second_whole_request_order(self):
        with self.assertRaises(HTTPException) as error:
            selection_replay(
                [offer(id=1, status="Отклонено"), offer(id=2, status="Утверждено")],
                1,
            )
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(error.exception.detail, OTHER_SUPPLIER_SELECTED)

    def test_repeat_of_the_same_awarded_lines_is_replay(self):
        awarded = '[{"requestPosition":0},{"requestPosition":2}]'
        current = offer(
            status="Утверждено",
            requested='[{"requestPosition":0},{"requestPosition":1},{"requestPosition":2}]',
            awarded=awarded,
        )
        self.assertEqual(selection_replay([current], 1, [2, 0]), "replay")

    def test_repeat_without_positions_matches_the_original_full_award(self):
        requested = '[{"requestPosition":0},{"requestPosition":1}]'
        current = offer(status="Утверждено", requested=requested, awarded=requested)
        self.assertEqual(selection_replay([current], 1), "replay")

    def test_changed_positions_do_not_rewrite_an_existing_order(self):
        current = offer(
            status="Утверждено",
            requested='[{"requestPosition":0},{"requestPosition":1}]',
            awarded='[{"requestPosition":0}]',
        )
        with self.assertRaises(HTTPException) as error:
            selection_replay([current], 1, [0, 1])
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(error.exception.detail, ORDER_POSITIONS_FIXED)

    def test_scoped_retry_of_another_quote_is_left_to_the_award_guard(self):
        first = offer(
            id=1,
            status="Утверждено",
            requested='[{"requestPosition":0}]',
            awarded='[{"requestPosition":0}]',
        )
        second = offer(id=2, status="Получено", requested='[{"requestPosition":1}]')
        self.assertIsNone(selection_replay([first, second], 2, [1]))
