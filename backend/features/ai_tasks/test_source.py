import unittest

from fastapi import HTTPException

from backend.features.ai_tasks.source import (
    find_open_assignment,
    require_manual_assignment_fields,
    resolve_assignment_source,
)


class AssignmentSourceTests(unittest.TestCase):
    def test_finding_and_document_share_one_source_key(self):
        finding = resolve_assignment_source({"findingId": 17})
        self.assertEqual(finding["sourceType"], "finding")
        self.assertEqual(finding["dedupeKey"], "SOURCE:finding:17")
        document = resolve_assignment_source({"sourceType": "document", "sourceId": 9})
        self.assertEqual(document["dedupeKey"], "SOURCE:document:9")

    def test_manual_assignment_requires_one_person_and_due_date(self):
        with self.assertRaises(HTTPException) as missing_person:
            require_manual_assignment_fields({
                "actionPayload": '{"type":"manual_assignment"}',
                "dueDate": "2026-12-31",
            })
        self.assertEqual(missing_person.exception.status_code, 422)
        with self.assertRaises(HTTPException) as missing_due:
            require_manual_assignment_fields({
                "actionPayload": '{"type":"manual_assignment"}',
                "assignedTo": "Пётр",
            })
        self.assertEqual(missing_due.exception.status_code, 422)
        require_manual_assignment_fields({
            "actionPayload": '{"type":"source_assignment"}',
        })

    def test_open_source_lookup_stays_inside_company_owner(self):
        calls = []

        class Cursor:
            def execute(self, sql, params=()):
                calls.append((" ".join(sql.split()), params))

            def fetchone(self):
                return {"id": 4}

        row = find_open_assignment(
            Cursor(),
            "SELECT id FROM ai_tasks",
            "owner_scope='company' AND company_id=%s AND project_id=%s",
            (2, 10),
            resolve_assignment_source({"findingId": 17}),
        )
        self.assertEqual(row["id"], 4)
        self.assertIn("company_id=%s", calls[0][0])
        self.assertEqual(calls[0][1][:2], (2, 10))
        self.assertIn("SOURCE:finding:17", calls[0][1])

    def test_prescription_lookup_reuses_open_review_step(self):
        calls = []

        class Cursor:
            def execute(self, sql, params=()):
                calls.append((" ".join(sql.split()), params))

            def fetchone(self):
                return {"id": 9}

        source = resolve_assignment_source({"sourceType": "prescription", "sourceId": 15})
        self.assertEqual(source["prescriptionId"], 15)
        find_open_assignment(
            Cursor(),
            "SELECT id FROM ai_tasks",
            "owner_scope='company' AND company_id=%s",
            (2,),
            source,
        )
        self.assertIn("PRESCRIPTION:15", calls[0][1])
        self.assertIn("PRESCRIPTION_REVIEW:15:", calls[0][1])


if __name__ == "__main__":
    unittest.main()
