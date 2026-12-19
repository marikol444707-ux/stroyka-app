import json
import os
import unittest
from importlib import import_module
from unittest.mock import patch, MagicMock

from scripts import seed_demo_company as demo
from backend.features.supplier_access import test_postgres_chain as chain


class DemoSafety(unittest.TestCase):
    def test_rollback_and_close_on_conflict(self):
        conn = MagicMock()
        with patch.object(demo, 'seed', side_effect=demo.DemoConflict), self.assertRaises(demo.DemoConflict):
            demo.run(conn, True)
        conn.rollback.assert_called_once()
        conn.commit.assert_not_called()
        conn.close.assert_called_once()

    def test_material_and_payment_balance(self):
        self.assertEqual(len({login for login, _, _ in demo.PEOPLE}), 6)
        for site in demo.SITES:
            self.assertLessEqual(site['done'] + site['returned'], site['delivered'])
            self.assertLessEqual(site['paid'], site['done'] * site['wage'])


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "isolated PostgreSQL")
class DemoSeedPostgres(unittest.TestCase):
    sql = chain.PostgresSupplyChainTests.sql

    @classmethod
    def setUpClass(cls):
        chain.PostgresSupplyChainTests.setUpClass.__func__(cls)
        self = cls()
        for version in ('0005_platform_client_contracts', '0133_company_is_demo'):
            migration = import_module('migrations.versions.' + version)
            with patch.object(migration.op, 'execute', self.sql):
                migration.upgrade()
        for table in ('companies', 'platform_accounts'):
            self.sql(f"SELECT setval(pg_get_serial_sequence('{table}','id'),100)")

    def test_create_repeat_reset_and_protection(self):
        self.sql("INSERT INTO projects (company_id,name) VALUES (2,%s)", (demo.SITES[0]['name'],))
        def other():
            return [self.sql(f"SELECT to_jsonb(t) FROM {table} t WHERE company_id=2 ORDER BY id")
                    for table in ('projects','users','estimates','materials','user_company_roles')]
        before = other()
        company, created = demo.run(self.main.get_db())
        self.assertTrue(created)
        self.assertGreater(company, 3)
        def rows():
            return self.sql("SELECT id,status FROM projects WHERE company_id=%s ORDER BY id", (company,))
        original = rows()
        self.assertEqual([r[1] for r in original], ["В работе","Завершён"])
        self.assertEqual(demo.run(self.main.get_db()), (company,False))
        self.assertEqual(rows(), original)
        self.assertEqual(demo.run(self.main.get_db(), True), (company,True))
        self.assertNotEqual(original, rows())
        self.assertEqual(self.sql("SELECT role FROM users WHERE company_id=%s ORDER BY id", (company,)),
                         [(p[1],) for p in demo.PEOPLE])
        for table in ('projects','estimates','work_journal','warehouse_invoices','warehouse_movements',
                      'brigade_payments','project_payments','brigade_contracts'):
            self.assertEqual(self.sql(f"SELECT COUNT(*) FROM {table} WHERE company_id=%s", (company,)), [(2,)], table)
        from backend.features.brigade_access.service import brigade_contract_visibility_filter
        master, projects = self.sql("SELECT id,assigned_projects FROM users WHERE company_id=%s AND role='мастер'",
                                    (company,))[0]
        where, params = brigade_contract_visibility_filter(
            [dict(id=master, role='мастер', companyId=company, assignedProjects=projects)],
            allowed_roles=['мастер'], full_view_roles=[], worker_roles=['мастер'])
        self.assertEqual(self.sql(f"""SELECT count(*) FROM brigade_contracts bc
                                    JOIN brigade_contract_items i ON i.contract_id=bc.id WHERE {where}""",
                                  tuple(params)), [(2,)])
        journals = self.sql("""SELECT materials_used FROM work_journal
                               WHERE company_id=%s AND master_id=%s ORDER BY id""", (company,master))
        self.assertEqual([json.loads(row[0])[0]['quantity'] for row in journals],
                         [site['done'] for site in demo.SITES])
        self.assertEqual(self.sql("SELECT quantity FROM materials WHERE company_id=%s ORDER BY id", (company,)),
                         [(40,), (0,)])
        self.assertEqual(self.sql("SELECT quantity FROM warehouse_main WHERE company_id=%s ORDER BY id", (company,)),
                         [(20,), (4,)])
        self.assertEqual(self.sql("""SELECT sum(b.amount) FROM brigade_payments b JOIN project_payments p
                                     ON p.id=b.project_payment_id AND p.company_id=b.company_id
                                     WHERE b.company_id=%s AND b.amount=p.amount""", (company,)), [(113280,)])
        with self.main.get_db() as conn:
            with conn.cursor(cursor_factory=demo.psycopg2.extras.RealDictCursor) as cur:
                info = demo.sample.sample_demo_summary(cur, demo.sample.load_sample_demo(cur))
                self.assertEqual(info["contents"]["projects"], [s["name"] for s in demo.SITES])
                with self.assertRaises(demo.sample.HTTPException):
                    demo.sample.recreate_sample_demo(cur, {}, True)
        conn.close()
        updated = rows()
        with patch.object(demo, '_work', side_effect=RuntimeError), self.assertRaises(RuntimeError):
            demo.run(self.main.get_db(), True)
        self.assertEqual(updated, rows())
        self.sql("UPDATE companies SET notes='another sample' WHERE id=%s", (company,))
        with self.assertRaises(demo.DemoConflict):
            demo.run(self.main.get_db(), True)
        self.assertEqual(updated, rows())
        self.assertEqual(before, other())
