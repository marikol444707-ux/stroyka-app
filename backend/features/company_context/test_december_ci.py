from pathlib import Path
import unittest


class MandatoryDatabaseChecks(unittest.TestCase):
    def test_required_suites_cannot_skip(self):
        root = Path(__file__).resolve().parents[3]
        workflow = (root / '.github/workflows/ci.yml').read_text()
        for suite in ('company_context.test_december_boundaries_postgres',
                      'auth_login.test_second_factor_postgres',
                      'interim_acts.test_retention_postgres',
                      'interim_acts.test_exact_money.ExactPostgresTests'):
            with self.subTest(suite=suite):
                self.assertTrue(any('run_supplier_catalog_postgres_tests.py --require-no-skips' in step
                                    and 'backend.features.' + suite in step
                                    for step in workflow.split('- name:')))
        self.assertIn('python scripts/run_estimate_concurrency_tests.py', workflow)
        self.assertIn('require_no_skips=True', (root / 'scripts/run_estimate_concurrency_tests.py').read_text())
