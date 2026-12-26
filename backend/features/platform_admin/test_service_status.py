import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from backend.features.platform_admin.service_status import (
    build_service_status,
    job_counts,
    read_restore_check,
    restore_result_path,
)


class ServiceStatusTests(unittest.TestCase):
    def test_default_restore_report_stays_outside_backup_dir(self):
        path = restore_result_path()
        self.assertEqual(path.name, "stroyka-last-restore-check.json")
        self.assertNotEqual(path.parent.name, "stroyka")

    def test_missing_restore_file_is_unchecked(self):
        missing = Path(tempfile.gettempdir()) / "stroyka-missing-restore-check.json"
        if missing.exists():
            missing.unlink()
        payload = read_restore_check(missing)
        self.assertFalse(payload["checked"])
        self.assertIn("пока нет", payload["result"])

    def test_restore_file_reports_last_verified_result(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "last-restore-check.json"
            path.write_text(json.dumps({
                "ok": True,
                "checkedAt": "2026-12-26T10:00:00Z",
                "dumpName": "copy.dump",
                "result": "Проверка копии пройдена",
            }), encoding="utf-8")
            payload = read_restore_check(path)
            self.assertEqual(payload, {
                "checked": True,
                "ok": True,
                "checkedAt": "2026-12-26T10:00:00Z",
                "dumpName": "copy.dump",
                "result": "Проверка копии пройдена",
            })

    def test_missing_jobs_table_is_unavailable(self):
        cur = Mock()
        cur.fetchone.return_value = (None,)
        self.assertEqual(job_counts(cur)["available"], False)

    def test_job_counts_are_status_totals_without_payloads(self):
        cur = Mock()
        cur.fetchone.side_effect = [
            ("agent_jobs",),
            {"queued": 2, "running": 1, "failed": 0, "succeeded": 9},
        ]
        self.assertEqual(job_counts(cur), {
            "available": True, "queued": 2, "running": 1, "failed": 0, "succeeded": 9,
        })
        sql = " ".join(call.args[0] for call in cur.execute.call_args_list)
        self.assertNotIn("payload", sql)
        self.assertNotIn("result_json", sql)

    def test_snapshot_combines_jobs_and_restore(self):
        cur = Mock()
        cur.fetchone.side_effect = [("agent_jobs",), {"queued": 0, "running": 0, "failed": 1, "succeeded": 3}]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "last-restore-check.json"
            path.write_text(json.dumps({"ok": False, "result": "Проверка копии не пройдена"}), encoding="utf-8")
            snapshot = build_service_status(cur, path)
        self.assertTrue(snapshot["ok"])
        self.assertEqual(snapshot["jobs"]["failed"], 1)
        self.assertTrue(snapshot["restore"]["checked"])
        self.assertFalse(snapshot["restore"]["ok"])
