"""Unit checks for tool custody state transitions and operation dates."""
import unittest

from fastapi import HTTPException

from backend.features.tool_custody import policy


def tool(**changes):
    row = {"status": "На складе", "master_id": None, "master_name": "", "custody_version": 1}
    row.update(changes)
    return row


class ToolCustodyPolicyTests(unittest.TestCase):
    def test_issue_is_blocked_when_the_tool_is_already_held_or_in_repair(self):
        with self.assertRaises(HTTPException) as held:
            policy.next_status(tool(status="У мастера", master_id=7, master_name="Иван"),
                               "issue", "", "кладовщик")
        self.assertEqual(held.exception.status_code, 409)
        with self.assertRaises(HTTPException) as repair:
            policy.next_status(tool(status="На ремонте"), "issue", "", "кладовщик")
        self.assertEqual(repair.exception.status_code, 409)

    def test_transfer_and_send_repair_follow_the_physical_lifecycle(self):
        held = tool(status="У мастера", master_id=7, master_name="Иван")
        self.assertEqual(policy.next_status(held, "transfer", "", "кладовщик"), "У мастера")
        self.assertEqual(policy.next_status(tool(), "transfer", "", "директор"), "На складе")
        self.assertEqual(policy.next_status(tool(), "send_repair", "", "кладовщик"), "На ремонте")
        self.assertEqual(policy.next_status(held, "send_repair", "", "кладовщик"), "На ремонте")
        self.assertEqual(policy.next_status(tool(status="На ремонте"), "repair", "", "кладовщик"), "На складе")

    def test_worker_cannot_write_off_and_issue_requires_a_basis(self):
        with self.assertRaises(HTTPException) as denied:
            policy.next_status(tool(), "write_off", "", "мастер")
        self.assertEqual(denied.exception.status_code, 403)
        self.assertTrue(policy.reason_required("issue"))
        self.assertTrue(policy.reason_required("transfer"))
        self.assertFalse(policy.reason_required("return", "good"))
        self.assertEqual(policy.operation_date({"date": "2026-12-24"}), "2026-12-24")
        with self.assertRaises(HTTPException):
            policy.operation_date({"date": "24.12.2026"})


if __name__ == "__main__":
    unittest.main()
