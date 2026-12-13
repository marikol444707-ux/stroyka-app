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
