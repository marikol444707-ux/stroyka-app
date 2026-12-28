"""The read response must not infer the project from a same-name record."""
import sqlite3
import unittest
from collections import defaultdict
from unittest.mock import Mock


from .routes import register_hidden_works_module


class Cursor:
    def __init__(self, db):
        self.cursor = db.cursor()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def execute(self, query, params=()):
        self.cursor.execute(query.replace("%s", "?"), params)

    def fetchall(self):
        return self.cursor.fetchall()

    def close(self):
        self.cursor.close()


class Connection:
    def __init__(self, db):
        self.db = db

    def cursor(self, **kwargs):
        return Cursor(self.db)

    def close(self):
        pass


class PrintOwnershipTests(unittest.TestCase):
    def test_selected_owner_and_linked_project_returned_without_name_guessing(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        columns = """id, project_name, estimate_id, act_number, work_name, section_name, brigade,
                quantity, unit, price_per_unit, total, work_date, status,
                signed_customer, signed_supervisor, signed_contractor, signed_subcontractor,
                signed_customer_at, signed_supervisor_at, signed_contractor_at, signed_subcontractor_at,
                conclusion, comments, materials_used, project_docs, photos, certificates, city, ai_filled,
                paid_status, paid_amount, paid_at, paid_by, paid_note, work_journal_id, work_package,
                created_at, company_id"""
        db.execute("CREATE TABLE hidden_works_acts (" + columns + ")")
        db.execute("CREATE TABLE work_journal (id INTEGER PRIMARY KEY, company_id, project_id)")
        db.execute("CREATE TABLE projects (id INTEGER PRIMARY KEY, company_id, name)")
        db.executemany("INSERT INTO projects VALUES (?, ?, ?)", [(11, 2, "Same"), (12, 3, "Same")])
        db.executemany("INSERT INTO work_journal VALUES (?, ?, ?)", [(21, 2, 11), (22, 3, 12)])
        db.executemany("""INSERT INTO hidden_works_acts
            (id, company_id, project_name, act_number, work_journal_id)
            VALUES (?, ?, ?, ?, ?)""",
            [(1, 2, "Old name", "own", 21), (2, 2, "Same", "foreign link", 22),
             (3, 2, "Same", "legacy", None), (4, 3, "Same", "foreign owner", 22)])
        actor = {"id": 5, "companyId": 2, "role": "бухгалтер"}

        def user():
            return actor

        deps = defaultdict(Mock)
        deps.update(get_db=lambda: Connection(db), get_current_user=user,
                    effective_company_actors=lambda *_: [actor],
                    WORKER_EXECUTION_ROLES=(), visible_project_names=lambda *_: None,
                    hidden_work_effective_status=lambda *_: "Черновик")
        app = Mock()
        register_hidden_works_module(app, deps)
        endpoint = next(route.endpoint for route in app.include_router.call_args.args[0].routes
                        if route.path == "/hidden-works-acts" and "GET" in route.methods)
        rows = {row["actNumber"]: row for row in endpoint(current_user=actor)}
        self.assertEqual(set(rows), {"own", "foreign link", "legacy"})
        self.assertEqual((rows["own"]["companyId"], rows["own"]["projectId"]), (2, 11))
        for label in ("foreign link", "legacy"):
            self.assertEqual(rows[label]["companyId"], 2)
            self.assertIsNone(rows[label]["projectId"])
