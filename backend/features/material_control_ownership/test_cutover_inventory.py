import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from backend.features.material_control_ownership.cutover_inventory import (
    audit_cutover_inventory,
)


REQUIRED_CHECKS = (
    "test_same_name_cross_company_fixture_is_ready_and_unchanged",
    "test_zz_same_name_runtime_queries_are_owner_isolated",
    "test_zzz_foreign_lineage_rolls_back_without_protected_history_changes",
    "test_zzzz_concurrent_lineage_requests_serialize_without_duplicate",
    "test_zzzzz_final_cutover_report_is_read_only_and_exact",
)


def integration_source(*names):
    return "\n".join(f"def {name}(): pass" for name in names)


class MaterialControlCutoverInventoryTests(unittest.TestCase):
    def test_repository_inventory_has_only_reviewed_writers_and_all_real_postgres_checks(self):
        report = audit_cutover_inventory(Path(__file__).resolve().parents[3])

        self.assertTrue(report["ok"], report["violations"])
        self.assertTrue(report["writerInventoryReady"], report["violations"])
        self.assertTrue(report["dryRun"])
        self.assertEqual(report["writesAttempted"], 0)
        self.assertEqual(report["dmlStatements"], 4)
        self.assertEqual(report["expectedDmlStatements"], 4)
        self.assertEqual(report["requiredIntegrationChecks"], 5)
        self.assertEqual(report["missingIntegrationChecks"], [])
        self.assertEqual(report["violations"], [])

    def test_creation_time_rfq_status_writer_is_not_allowlisted(self):
        report = audit_cutover_inventory(
            source_files={
                "backend/features/supply_requests/routes.py": """
                    def create_supply_request(cur):
                        cur.execute("INSERT INTO supply_requests(id) VALUES (1)")
                        cur.execute(
                            "UPDATE supply_requests SET status=%s WHERE id=%s",
                            ("КП запрошены", 1),
                        )
                """,
            },
            integration_test_source=integration_source(*REQUIRED_CHECKS),
            enforce_complete_inventory=False,
        )

        self.assertFalse(report["writerInventoryReady"])
        self.assertEqual(
            [
                (item["reasonCode"], item["symbol"], item["operation"], item["table"])
                for item in report["violations"]
            ],
            [("writer_not_allowlisted", "create_supply_request", "update", "supply_requests")],
        )

    def test_protected_history_mutation_fails_closed(self):
        report = audit_cutover_inventory(
            source_files={
                "backend/features/supply_lineage/service.py": """
                    def unsafe(cur):
                        cur.execute(
                            "UPDATE public.work_journal SET quantity=0 WHERE id=%s",
                            (1,),
                        )
                """,
            },
            integration_test_source=integration_source(*REQUIRED_CHECKS),
            enforce_complete_inventory=False,
        )

        self.assertFalse(report["writerInventoryReady"])
        self.assertIn(
            "protected_history_mutation",
            {item["reasonCode"] for item in report["violations"]},
        )

    def test_repository_inventory_scans_nested_production_modules(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "backend").mkdir()
            (root / "backend/main.py").write_text("", encoding="utf-8")
            package = root / "backend/features/material_control_ownership"
            nested = root / "backend/features/supply_lineage/nested"
            package.mkdir(parents=True)
            nested.mkdir(parents=True)
            (package / "test_postgres_readiness.py").write_text(
                integration_source(*REQUIRED_CHECKS),
                encoding="utf-8",
            )
            (nested / "unsafe.py").write_text(
                "def unsafe(cur):\n"
                "    cur.execute('DELETE FROM public.work_journal WHERE id=1')\n",
                encoding="utf-8",
            )

            report = audit_cutover_inventory(
                root,
                enforce_complete_inventory=False,
            )

        self.assertFalse(report["writerInventoryReady"])
        self.assertIn(
            "protected_history_mutation",
            {item["reasonCode"] for item in report["violations"]},
        )

    def test_writer_drift_or_missing_postgres_check_blocks_cutover(self):
        report = audit_cutover_inventory(
            source_files={
                "backend/main.py": """
                    def create_supply_request(cur):
                        cur.execute("INSERT INTO supply_requests(id) VALUES (1)")
                """,
            },
            integration_test_source=integration_source(REQUIRED_CHECKS[0]),
            enforce_complete_inventory=True,
        )

        self.assertFalse(report["writerInventoryReady"])
        reasons = {item["reasonCode"] for item in report["violations"]}
        self.assertIn("writer_inventory_mismatch", reasons)
        self.assertIn("integration_check_missing", reasons)


if __name__ == "__main__":
    unittest.main()
