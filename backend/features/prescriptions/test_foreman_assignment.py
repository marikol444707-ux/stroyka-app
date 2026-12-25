import unittest

from .routes import finish_prescription_tasks, queue_prescription_assignment


class Cursor:
    def __init__(self):
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((' '.join(sql.split()), params))


class PrescriptionForemanAssignmentTests(unittest.TestCase):
    def test_open_prescription_creates_one_foreman_task(self):
        cursor = Cursor()
        queue_prescription_assignment(
            cursor, company_id=2, project_id=128, project_name='Общее',
            prescription_id=15, text='Нет ограждения', deadline='2026-12-20',
            actor={'id': 4, 'name': 'Инспектор'},
        )
        sql, params = cursor.calls[0]
        self.assertIn('INSERT INTO ai_tasks', sql)
        self.assertIn("'прораб'", sql)
        self.assertEqual(params[0], 2)
        self.assertEqual(params[1], 128)
        self.assertIn('Нет ограждения', params[4])
        self.assertEqual(params[7], 'PRESCRIPTION:15')
        self.assertEqual(params[8], '15')
        self.assertEqual(params[-3], 'PRESCRIPTION:15')
        self.assertEqual(params[-2], 'PRESCRIPTION_REVIEW:15:')
        self.assertEqual(params[-1], '15')
        self.assertIn("source_type='prescription'", sql)
        self.assertIn("starts_with(dedupe_key", sql)

    def test_finish_closes_source_created_prescription_tasks(self):
        cursor = Cursor()
        finish_prescription_tasks(cursor, (128, 2), 15)
        sql, params = cursor.calls[0]
        self.assertIn("source_type='prescription'", sql)
        self.assertEqual(params[-1], "15")


if __name__ == '__main__':
    unittest.main()
