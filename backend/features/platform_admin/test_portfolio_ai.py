import unittest
from unittest.mock import Mock
from backend.features.platform_admin.company_ai import platform_ai_switches


class PortfolioAi(unittest.TestCase):
    def test_current_table_reports_only_switch(self):
        cur = Mock()
        cur.fetchone.return_value = {"relation": "platform_company_features"}
        cur.fetchall.return_value = [{"company_id": 21, "enabled": True},
                                     {"company_id": 22, "enabled": False}]
        self.assertEqual(platform_ai_switches(cur, [21,22,23]),
                         {21:"enabled",22:"disabled",23:"disabled"})
        self.assertEqual(cur.execute.call_count, 2)
        self.assertEqual(cur.execute.call_args.args[1], ("company_ai",[21,22,23]))

    def test_missing_schema_is_unknown(self):
        cur = Mock()
        cur.fetchone.return_value = {"relation": None}
        self.assertEqual(platform_ai_switches(cur,[21]),{21:"unknown"})
        self.assertEqual(cur.execute.call_count,1)

    def test_empty_registry(self):
        cur = Mock()
        self.assertEqual(platform_ai_switches(cur,[]),{})
        cur.execute.assert_not_called()
