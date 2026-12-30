import unittest
from decimal import Decimal
from fastapi import HTTPException
from .manual_assignment import (
    is_manual_assignment, manual_assignment, require_manual_capacity, reserved_volume,
)


class Cursor:
    def __init__(self, rows):
        self.rows = iter(rows)
        self.calls = []

    def execute(self, query, params):
        self.calls.append((query, params))

    def fetchone(self):
        return next(self.rows)


class ManualAssignmentTests(unittest.TestCase):
    def setUp(self):
        self.project = {"id": 9, "companyId": 3}
        self.actor = {"id": 5}
        self.initial = {"id": 14, "contract_id": 7, "work_package": "Основная"}
        self.issued = dict(self.initial, description="Уборка", unit="ч", quantity=Decimal("10"),
                           done_quantity=Decimal("2"), price_brigade=350, price_smeta=500)
        self.volume = {"confirmed": Decimal("2"), "outstanding": Decimal("3")}

    def call(self, cursor, **kwargs):
        args = dict(estimate_id=None, line_key="", quantity=5, room_id=21, room_name="Чужой текст",
                    amount_column=lambda a, c, cur: a + "." + c)
        args.update(kwargs)
        return manual_assignment(cursor, self.project, self.actor, self.initial, **args)

    def test_exact_scope_locked_and_canonical_room_and_amount(self):
        cur = Cursor([self.issued, self.volume, {"name": "Кабинет 1"}])
        row, room = self.call(cur)
        self.assertEqual(row["description"], "Уборка")
        self.assertEqual(row["price_brigade"], 350)
        self.assertEqual(row["issued_source"], "manual")
        self.assertEqual(room, "Кабинет 1")
        self.assertIn("FOR UPDATE OF i FOR SHARE OF c", cur.calls[0][0])
        self.assertIn("c.company_id=%s", cur.calls[0][0])
        self.assertIn("c.project_id=%s", cur.calls[0][0])
        self.assertIn("c.contractor_id=%s", cur.calls[0][0])
        self.assertIn("i.source_type='manual'", cur.calls[0][0])
        self.assertEqual(cur.calls[0][1][:5], (14, 7, 3, 9, 5))
        self.assertEqual(cur.calls[1][1], (14, 3, 9))
        self.assertIn("'Отклонено','Аннулировано'", cur.calls[1][0])
        self.assertEqual(cur.calls[2][1], (21, 3, 9))

    def test_estimate_coordinates_forbidden(self):
        for kwargs in ({"estimate_id": 8}, {"line_key": "1:2:3"}):
            cur = Cursor([])
            with self.assertRaises(HTTPException) as e:
                self.call(cur, **kwargs)
            self.assertEqual(e.exception.status_code, 409)
            self.assertFalse(cur.calls)

    def test_invalid_quantity(self):
        for quantity in (0, -1, "NaN", "Infinity", "bad"):
            cur = Cursor([])
            with self.assertRaises(HTTPException):
                self.call(cur, quantity=quantity)
            self.assertFalse(cur.calls)

    def test_foreign_or_inactive_contract_rejected(self):
        with self.assertRaises(HTTPException) as e:
            self.call(Cursor([None]))
        self.assertEqual(e.exception.status_code, 409)

    def test_outstanding_reserves_remaining_volume(self):
        with self.assertRaises(HTTPException) as e:
            self.call(Cursor([self.issued, self.volume]), quantity="5.001")
        self.assertEqual(e.exception.status_code, 409)

    def test_existing_confirmed_counter_not_discarded(self):
        with self.assertRaises(HTTPException):
            self.call(Cursor([dict(self.issued, done_quantity=4), self.volume]), quantity=4)

    def test_edit_excludes_only_its_existing_confirmed_volume(self):
        cur = Cursor([{"confirmed": Decimal("2"), "outstanding": Decimal("3")}])
        item = dict(self.issued, done_quantity=4)
        require_manual_capacity(cur, item, 3, 9, 5, excluded_id=77, excluded_confirmed=2)
        self.assertEqual(cur.calls[0][1], (14, 3, 9, 77))
        self.assertIn("id<>%s", cur.calls[0][0])
        with self.assertRaises(HTTPException):
            require_manual_capacity(Cursor([{"confirmed": 2, "outstanding": 3}]), item,
                                    3, 9, "5.01", excluded_id=77, excluded_confirmed=2)

    def test_contract_quantity_uses_tuple_cursor_and_legacy_rows(self):
        cur = Cursor([(2, 3)])
        self.assertEqual(reserved_volume(cur, 14, 3, 9, 4), Decimal("7"))
        self.assertIn("project_id IS NULL", cur.calls[0][0])

    def test_foreign_room_rejected(self):
        with self.assertRaises(HTTPException) as e:
            self.call(Cursor([self.issued, self.volume, None]))
        self.assertEqual(e.exception.status_code, 409)

    def test_room_required_when_present(self):
        with self.assertRaises(HTTPException):
            self.call(Cursor([self.issued, self.volume, {"id": 21}]), room_id=None, room_name="")

    def test_roomless_project_supported(self):
        _, room = self.call(Cursor([self.issued, self.volume, None]), room_id=None, room_name="")
        self.assertEqual(room, "Без помещения")

    def test_fractional_remainder_accepts_the_exact_remaining_volume(self):
        issued = dict(self.issued, quantity=Decimal("0.3"), done_quantity=Decimal("0.1"))
        volume = {"confirmed": Decimal("0.1"), "outstanding": Decimal("0")}
        cur = Cursor([issued, volume, None])
        row, room = self.call(cur, quantity="0.2", room_id=None, room_name="")
        self.assertEqual(row["quantity"], Decimal("0.3"))
        self.assertEqual(room, "Без помещения")
        with self.assertRaises(HTTPException) as e:
            self.call(Cursor([issued, volume]), quantity="0.200001", room_id=None, room_name="")
        self.assertEqual(e.exception.status_code, 409)

    def test_only_explicit_manual_source_is_off_estimate(self):
        self.assertTrue(is_manual_assignment({"issued_source": "manual"}, "Основная"))
        self.assertFalse(is_manual_assignment({"issued_source": "estimate"}, "Основная"))
        self.assertFalse(is_manual_assignment({"issued_source": "legacy"}, "Основная"))
        self.assertFalse(is_manual_assignment({"issued_source": "manual"}, "Прайс"))
        self.assertFalse(is_manual_assignment({"issued_source": None}, "Основная"))


if __name__ == "__main__":
    unittest.main()
