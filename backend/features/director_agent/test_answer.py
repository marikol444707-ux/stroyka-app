import unittest
from .routes import readable_answer


class ReadableAnswer(unittest.TestCase):
    def test_wrappers_and_numbers(self):
        for text in ('{"tool":"answer","text":"8.0 шт, 66955.0 руб."}',
                     '```json\n{"tool": "answer", "text":"8.0 шт, 66955.0 руб."}\n```',
                     '8.0 шт, 66955.0 руб.'):
            self.assertEqual(readable_answer(text), '8 шт, 66 955,00 ₽')
        self.assertEqual(readable_answer('Срок 12.12.2026, выполнено 0.5 м'), 'Срок 12.12.2026, выполнено 0,5 м')

    def test_malformed_control_message_is_not_displayed(self):
        for text in ('{"tool":"staff","args":{}', '{"tool":"answer", "text": null}', '{"tool":"projects"}', '[{"id":42}]'):
            self.assertNotRegex(readable_answer(text), r'[{}]|tool|staff|projects')

    def test_estimates_identify_type_and_package_without_technical_ids(self):
        from .routes import model_payload
        result = model_payload('estimates',[dict(id=987, project='Корпус', name='Работы',
            type='Заказчик', package='Электрика', status='Активная', total=66955.0)])
        self.assertNotIn('987', str(result))
        self.assertIn('Заказчик', str(result))
        self.assertIn('Электрика', str(result))
        self.assertIn('66 955,00 ₽', str(result))

    def test_supply_report_distinguishes_claim_and_pending_delivery(self):
        from .routes import _supply_question, _supply_reply
        self.assertTrue(_supply_question("Где есть риски по снабжению?"))
        self.assertFalse(_supply_question("Где есть риски по снабжению школы?"))
        reply = _supply_reply(dict(openClaims=[dict(project="Дом",material="Кран",shortage=2)],
            recentDeliveries=[dict(project="Школа",material="Цемент",planned=10,received=5,unit="т")]))
        self.assertIn("Дом — Кран", reply)
        self.assertIn("Принято 5 из 10 т", reply)
        self.assertNotIn("не хватает", reply)

    def test_budget_is_separate_from_estimate(self):
        from .read_tools import build_director_agent_tools
        from unittest.mock import patch
        row = dict(id=1, company_id=7, budget=18750000, estimateSummary={"budget":18750000,"plan":2400000,"source":"confirmed","percent":20})
        with patch("backend.features.projects.summary.calculate_visible_projects"):
            projects = build_director_agent_tools(lambda *args:[row])["projects"]["fn"]({},[7])
        self.assertEqual(projects[0]["budget"], 18750000)
        self.assertEqual(projects[0]["estimateBudget"], 2400000)
        self.assertEqual(projects[0]["progress"], 20)

    def test_conflicting_estimates_do_not_replace_budget_or_show_a_false_zero(self):
        from .read_tools import build_director_agent_tools
        from unittest.mock import patch
        row = dict(id=1, company_id=7, budget=100000, estimateSummary={"budget":100000, "source":"conflict", "plan":None, "percent":None})
        with patch("backend.features.projects.summary.calculate_visible_projects"):
            result = build_director_agent_tools(lambda *args:[row])["projects"]["fn"]({},[7])
        self.assertEqual(result[0]["budget"], 100000)
        self.assertIsNone(result[0]["estimateBudget"])
