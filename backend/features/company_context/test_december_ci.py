from pathlib import Path
import re
import shlex
import unittest


ROOT = Path(__file__).resolve().parents[3]
SUITES = (
    'messenger.test_supplier_dispatch_postgres.SupplierDispatchPostgresTests',
    'company_context.test_december_boundaries_postgres',
    'auth_login.test_second_factor_postgres',
    'interim_acts.test_retention_postgres',
    'interim_acts.test_exact_money.ExactPostgresTests',
    'warehouse_receipts.test_inventory_admission_postgres',
    'warehouse_distribution.test_postgres.PostgresTests.test_recipient_is_a_company_member_and_saved_with_movement',
    'warehouse_distribution.test_transfers_postgres',
    'company_context.test_release_508_postgres',
    'company_context.test_namesakes_postgres',
    'supplier_access.test_comparison_chain_postgres.ComparisonChainPostgresTests',
    'supplier_access.test_postgres_chain.PostgresSupplyChainTests',
    'material_aliases.test_owned_http_postgres.OwnedAliasHttpPostgresTests',
    'supplier_access.test_company_directory_postgres.CompanyDirectoryPostgresTests',
    'participant_support.test_issued_access_corrections_postgres.SupplierIssuedAccessCorrectionsPostgresTests',
    'participant_support.test_capabilities_postgres.SupportCapabilitiesPostgresTests',
    'supplier_access.test_multicompany_chain',
    'customer_cabinet.test_extra_works_postgres.CustomerExtraWorksTests',
    'supplier_payments.test_access_postgres.PaymentAccessTests',
    'supplier_payments.test_accounting_sync_guards_postgres.AccountingSyncGuardTests',
    'supplier_payments.test_delivery_payment_guards_postgres.DeliveryPaymentGuardTests',
    'supplier_payments.test_allocation_routes_postgres.AllocationHTTPPostgresTests',
    'supplier_payments.test_allocation_access_postgres',
    'supplier_payments.test_cancellations_postgres.CancellationTests',
    'company_users.test_postgres',
    'company_users.test_limits_postgres',
    'quality_journals.test_legacy_backfill_postgres',
    'invite_codes.test_company_registration_postgres.CompanyInvitationTests',
    'participant_support.test_directory_postgres.OrganizationDirectoryPostgresTests.test_invites_verified_purpose_scope_status_and_no_secrets',
)


def required_commands(workflow):
    for step in re.split(r'^      - name: ', workflow, flags=re.M)[1:]:
        if not step.startswith(('Run mandatory PostgreSQL checks for ',
                                'Run supplier quote and staff access PostgreSQL checks',
                                'Run supplier document and supply history company boundaries')):
            continue
        if re.search(r'^        (if|continue-on-error):', step, re.M):
            continue
        for line in step.replace('\\\n', ' ').splitlines():
            if line.strip().startswith('python scripts/') and not re.search(r'[;&|]',line):
                yield shlex.split(line, comments=True)


class MandatoryDatabaseChecks(unittest.TestCase):
    def test_required_suites_cannot_skip(self):
        workflow = (ROOT / '.github/workflows/ci.yml').read_text()
        commands = list(required_commands(workflow))
        for suite in SUITES:
            with self.subTest(suite=suite):
                self.assertTrue(any(cmd[:3] == ['python','scripts/run_supplier_catalog_postgres_tests.py',
                                                '--require-no-skips']
                                    and 'backend.features.' + suite in cmd[3:] for cmd in commands))
        self.assertIn(['python','scripts/run_estimate_concurrency_tests.py'], commands)
        self.assertIn('require_no_skips=True', (ROOT / 'scripts/run_estimate_concurrency_tests.py').read_text())

    def test_bypassed_steps_do_not_count(self):
        for bypass in ('        if: false','        continue-on-error: true'):
            self.assertFalse(list(required_commands(
                '      - name: Run mandatory PostgreSQL checks for test\n'+bypass+
                '\n        run: |\n          python scripts/anything.py')))
