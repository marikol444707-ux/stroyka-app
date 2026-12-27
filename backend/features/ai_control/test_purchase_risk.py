import unittest

from .project_control import _purchase_risk_text


class PurchaseRiskTest(unittest.TestCase):
    def test_unknown_price_is_not_zero_risk(self):
        self.assertNotIn("₽", _purchase_risk_text([{"riskSum": 0}]*10))
        text = _purchase_risk_text([{"riskSum": 1250}, {"riskSum": 0}])
        self.assertIn("1 250,00 ₽", text)
        self.assertIn("Без цены · 1", text)
