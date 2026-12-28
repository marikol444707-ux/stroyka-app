import unittest
from decimal import Decimal
from unittest.mock import MagicMock

from fastapi import HTTPException

from .tariffs import ALL_TARIFFS, SYSTEM_TARIFFS, STARTER_PLAN, AI_MODULE_CODE, get_platform_tariff
from .module_billing import ai_module_period_fee, ai_module_paid, prepare
from .company_ai import company_ai_is_enabled, company_ai_public


class Sell01TariffsTests(unittest.TestCase):
    def test_catalog_and_annual_price(self):
        self.assertEqual([(t["name"], t["monthlyFee"], t["maxUsers"]) for t in SYSTEM_TARIFFS],
                         [("Демо", 0, 5), ("Старт", 6900, 5), ("Бизнес", 14900, 20), ("Профи", 29900, 50)])
        self.assertEqual(SYSTEM_TARIFFS[0]["trialDays"], 14)
        self.assertIn("12 ИИ-помощников — дополнительно +3 000 ₽/мес.", get_platform_tariff(STARTER_PLAN)["features"])
        for t, annual in zip(SYSTEM_TARIFFS[1:], [66240, 143040, 287040]):
            self.assertEqual(t["annualFee"], annual)
            self.assertEqual(t["annualMonthlyFee"] * 12, annual)
            self.assertEqual(t["vatLabel"], "Без НДС")
            self.assertEqual(t["annualDiscountPercent"], 20)
        self.assertIsNone(SYSTEM_TARIFFS[2]["maxProjects"])
        self.assertEqual(len(set(t["id"] for t in ALL_TARIFFS)), len(ALL_TARIFFS))
        self.assertEqual(get_platform_tariff("starter")["monthlyFee"], 19900)
        self.assertTrue(get_platform_tariff("starter")["retired"])

    def test_module_months_and_amount(self):
        self.assertEqual(ai_module_period_fee("2032-01-01", "2032-02-29"), Decimal("6000.00"))
        for start,end in [("2032-01-02","2032-01-31"), ("2032-01-01","2032-02-28"), ("2032-02-01","2032-01-31"), ("2032-01-01","2033-01-31")]:
            with self.assertRaises(HTTPException):
                ai_module_period_fee(start,end)

    def test_invoice_requires_fixed_price_and_correct_tariff(self):
        company = dict(id=42, platform_account_id=3, active=True, is_demo=False, plan=STARTER_PLAN)
        def request(amount, plan=STARTER_PLAN):
            cursor = MagicMock()
            cursor.fetchone.side_effect = [dict(company,plan=plan), None]
            data = dict(status="issued",periodStart="2032-01-01",periodEnd="2032-02-29",
                        moduleLines=[dict(code=AI_MODULE_CODE,quantity=1,price=amount)])
            return prepare(cursor,data,42,3,Decimal(amount),dict(role="system_owner"))
        self.assertEqual(request("6000.00")[0]["amount"], "6000.00")
        with self.assertRaises(HTTPException):
            request("5999.99")
        with self.assertRaises(HTTPException):
            request("6000.00", "business")

    def test_payment_and_consent_are_separate(self):
        for consent, paid, expected in [(False,True,False),(True,False,False),(True,True,True)]:
            cursor = MagicMock()
            cursor.fetchone.side_effect = [{"enabled":consent},{"plan":STARTER_PLAN},{"paid":paid}]
            self.assertEqual(company_ai_is_enabled(cursor,42),expected)
            if consent:
                self.assertEqual(cursor.execute.call_args.args[1],(42,))
            public = company_ai_public({"enabled": consent},can_manage=True,entitled=paid)
            self.assertEqual(public["enabled"],expected)
            self.assertEqual(public["consentEnabled"],consent)
        cursor = MagicMock()
        cursor.fetchone.return_value = {"paid":True}
        self.assertTrue(ai_module_paid(cursor,42))
        sql,params = cursor.execute.call_args.args
        self.assertEqual(params,(42,))
        for clause in ["d.status='closed'","d.module_payment_id IS NOT NULL","CURRENT_DATE BETWEEN","c.platform_account_id=d.platform_account_id"]:
            self.assertIn(clause,sql)
