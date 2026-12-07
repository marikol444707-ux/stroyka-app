import ast
import unittest
from pathlib import Path

from backend.features.explicit_company.project_company_links import (
    LINK_TABLES,
    _assign_project_company,
    apply_project_company_links,
    plan_project_company_links,
)


ROOT = Path(__file__).resolve().parents[3]
MIGRATION = ROOT / "migrations" / "versions" / "0129_project_company_links.py"


class ProjectCompanyLinkTests(unittest.TestCase):
    def test_one_agreeing_link_fills_a_blank_project_only(self):
        assignments = plan_project_company_links(
            [
                {"id": 12, "company_id": None, "name": "Школа"},
                {"id": 13, "company_id": 7, "name": "Школа"},
                {"id": 14, "company_id": None, "name": "Склад"},
            ],
            [
                {"project_id": 12, "company_id": 7},
                {"project_id": 13, "company_id": 3},
                {"project_id": 14, "company_id": 7},
                {"project_id": 14, "company_id": 3},
            ],
            [{"id": 7}, {"id": 3}],
        )
        self.assertEqual(assignments, [{"id": 12, "company_id": 7}])

    def test_unknown_company_and_missing_links_do_not_guess(self):
        self.assertEqual(plan_project_company_links(
            [{"id": 12, "company_id": None}],
            [{"project_id": 12, "company_id": 99}],
            [{"id": 7}],
        ), [])
        self.assertEqual(plan_project_company_links(
            [{"id": 12, "company_id": None}],
            [],
            [{"id": 7}],
        ), [])

    def test_sql_updates_only_blank_rows_and_does_not_read_names(self):
        source = Path(
            ROOT / "backend/features/explicit_company/project_company_links.py"
        ).read_text(encoding="utf-8")
        self.assertIn(
            "UPDATE projects SET company_id=%s WHERE id=%s AND company_id IS NULL",
            source,
        )
        self.assertNotIn("SET company_id=1", source)
        self.assertNotIn("projects.name", source)
        self.assertNotIn("BTRIM(name)", source)
        self.assertIn("FROM {table} ", source)
        for table in LINK_TABLES:
            self.assertIn('"' + table + '"', source)

    def test_apply_uses_project_id_links_and_skips_an_owned_row(self):
        class Cursor:
            def __init__(self):
                self.updates = []
                self.last = ""

            def execute(self, sql, params=()):
                self.last = " ".join(sql.split())
                self.updates.append((self.last, tuple(params)))
                self.rowcount = 1 if self.last.startswith("UPDATE") else 0

            def fetchall(self):
                sql = self.last
                if "FROM information_schema.tables" in sql:
                    return [("companies",), ("projects",), ("clients",), ("estimates",), ("work_journal",)]
                if "table_name='projects'" in sql or "table_name=%s" in sql and "projects" in str(self.updates[-1][1]):
                    return [("id",), ("company_id",), ("client_id",)]
                if "table_name='clients'" in sql:
                    return [("id",), ("company_id",)]
                if "table_name=%s" in sql:
                    return [("project_id",), ("company_id",)]
                if sql.startswith("SELECT id FROM companies"):
                    return [(7,), (3,)]
                if sql.startswith("SELECT id, company_id FROM projects"):
                    return [(12, None), (13, 7), (15, None)]
                if "FROM estimates" in sql:
                    return [(12, 7)]
                if "FROM work_journal" in sql:
                    return [(15, 7), (15, 3)]
                if "JOIN clients" in sql:
                    return [(12, 7)]
                return []

        cursor = Cursor()
        plan = apply_project_company_links(cursor)
        updates = [item for item in cursor.updates if item[0].startswith("UPDATE")]
        self.assertEqual(plan["assignments"], [{"id": 12, "company_id": 7}])
        self.assertEqual(updates, [(
            "UPDATE projects SET company_id=%s WHERE id=%s AND company_id IS NULL",
            (7, 12),
        )])
        self.assertNotIn(13, [params[1] for _sql, params in updates])
        self.assertNotIn(15, [params[1] for _sql, params in updates])
        lookups = [params for sql, params in cursor.updates if "table_name = ANY" in sql]
        self.assertEqual(lookups, [(
            ["companies", "projects", "clients", *LINK_TABLES],
        )])
        # psycopg2 sends a tuple as a record ('a','b') and a list as ARRAY[...].
        # ANY() rejects the record, which is what aborted revision 0129.
        from psycopg2.extensions import adapt
        quoted = adapt(lookups[0][0]).getquoted()
        self.assertTrue(quoted.startswith(b"ARRAY["), quoted)
        self.assertFalse(quoted.startswith(b"("))

    def test_record_cast_error_still_aborts_the_upgrade(self):
        class WrongObject(Exception):
            pgcode = "42809"

        class Cursor:
            def execute(self, sql, params=()):
                if str(sql).lstrip().startswith("UPDATE"):
                    raise WrongObject()

        with self.assertRaises(WrongObject):
            _assign_project_company(Cursor(), 7, 12)

    def test_migration_is_idempotent_and_has_no_downgrade(self):
        source = MIGRATION.read_text(encoding="utf-8")
        self.assertIn('revision = "0129_project_company_links"', source)
        self.assertIn('down_revision = "0128_login_attempt_buckets"', source)
        self.assertLessEqual(len("0129_project_company_links"), 32)
        self.assertNotIn("company_id=1", source)
        tree = ast.parse(source)
        downgrade = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "downgrade")
        self.assertIsInstance(downgrade.body[0], ast.Raise)


if __name__ == "__main__":
    unittest.main()
