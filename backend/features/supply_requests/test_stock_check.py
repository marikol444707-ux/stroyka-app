import unittest
from unittest.mock import Mock

from backend.features.supply_requests.stock_check import stock_checks


def line(qty, package="Основная"):
    return {"materialName": "Штукатурка МП 75", "quantity": qty, "unit": "меш.", "workPackage": package}


def stock(id, quantity, unit="мешков", name="Штукатурка   МП 75", package=""):
    return dict(id=id, name=name, unit=unit, quantity=quantity, price=550, category="", work_package=package)


class StockTests(unittest.TestCase):
    def test_exact_name_and_unit_only(self):
        cur = Mock()
        cur.fetchall.return_value = [stock(1, 5), stock(2, 640, "шт"), stock(3, 10, name="Краска"),
                                     stock(4, 25, name="Кабель"), stock(5, 20, name="Штукатурка МП 35")]
        checks, matches = stock_checks(cur, 15, "", [line(12)], True)
        self.assertEqual([(m["id"], m["price"]) for m in matches], [(1, 0)])
        self.assertEqual((checks[0]["available"], checks[0]["shortage"]), (5, 7))
        self.assertEqual(cur.execute.call_args.args[1], (15, ["штукатурка мп 75"]))

    def test_allocate_on_site_then_main_once(self):
        cur = Mock()
        cur.fetchall.side_effect = [[stock(1, 5)], [stock(1, 3, package="А"), stock(2, 77, package="В")]]
        checks, matches = stock_checks(cur, 7, "Дом", [line(4, "А"), line(6, "Б")], False)
        self.assertEqual([row["shortage"] for row in checks], [0, 2])
        self.assertEqual(len(matches), 2)
        self.assertEqual(cur.execute.call_args.args[1][:3], (7, "Дом", ["А", "Б"]))
