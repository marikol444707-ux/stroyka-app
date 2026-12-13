"""Use the owner's 100-line acceptance example."""
from decimal import Decimal
from importlib import import_module
from unittest.mock import patch
import os
import unittest

from fastapi import HTTPException

from .test_routes import FakeCursor, act_model, build


class ExactActTests(unittest.TestCase):
    def test_one_hundred_lines_exactly_and_no_cent_tolerance(self):
        ids = list(range(1, 101))
        unit = Decimal("33.33")
        expected = unit * len(ids)
        for delta in (Decimal("0.01"), Decimal(0)):
            cursor = FakeCursor(rows=[{"id": i, "execution_total": unit} for i in ids],
                                fetchone_results=[None, {"id": 1}])
            app, conn = build(cursor, confirmed_total=float(expected + delta))
            create = app.routes["POST", "/interim-acts"]
            data = act_model(totalAmount=expected + delta, workJournalIds=ids)
            if delta:
                with self.assertRaises(HTTPException) as err:
                    create(data, _current_user={"role": "директор"})
                self.assertEqual(err.exception.status_code, 400)
                self.assertFalse(conn.committed)
            else:
                create(data, _current_user={"role": "директор"})
                value = next(params[7] for sql, params in cursor.calls if sql.startswith("INSERT INTO interim_acts"))
                self.assertIsInstance(value, Decimal)
                self.assertEqual(value, expected)
                self.assertTrue(conn.committed)


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "requires disposable PostgreSQL")
class ExactPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from ..supplier_access import test_postgres_chain as chain
        chain.PostgresSupplyChainTests.setUpClass.__func__(cls)

    def test_upgrade_backfill_repeat_and_new_rows(self):
        module = import_module("migrations.versions.0143_exact_money")
        from ..money import amount_column
        conn = self.main.get_db()
        self.addCleanup(conn.close)
        conn.autocommit = False
        with conn.cursor() as cur:
            cur.execute("INSERT INTO work_journal (execution_total) SELECT 33.33 FROM generate_series(1,100) RETURNING id")
            rows = [r[0] for r in cur.fetchall()]
            with patch.object(module.op, "execute", cur.execute):
                module.upgrade()
                module.upgrade()
            cur.execute("SELECT SUM(execution_total_money) FROM work_journal WHERE id=ANY(%s)", (rows,))
            self.assertEqual(cur.fetchone()[0], Decimal("33.33") * 100)
            cur.execute("SELECT " + amount_column("work_journal", "execution_total") +
                        " FROM work_journal WHERE id=%s", (rows[0],))
            self.assertEqual(cur.fetchone()[0], Decimal("33.33"))
            cur.execute("""UPDATE work_journal SET execution_total=33.33 + 0.005
                          WHERE id=%s RETURNING execution_total_money, execution_total::numeric""", (rows[0],))
            self.assertEqual(cur.fetchone(), (Decimal("33.34"), Decimal("33.34")))
            cur.execute("""SELECT numeric_precision,numeric_scale FROM information_schema.columns
                            WHERE table_schema='public' AND table_name='interim_acts' AND column_name='total_amount_money'""")
            self.assertEqual(cur.fetchone(), (14, 2))
            cur.execute("""INSERT INTO interim_acts(total_amount)
                           SELECT SUM(execution_total_money) FROM work_journal WHERE id=ANY(%s)
                           RETURNING total_amount_money""", (rows,))
            self.assertEqual(cur.fetchone()[0], Decimal("33.33") * len(rows) + Decimal("0.01"))
            cur.execute("INSERT INTO pricelist_items(price) VALUES (33.33 + 0.005) RETURNING price_money")
            self.assertEqual(cur.fetchone()[0], Decimal("33.34"))
        conn.rollback()

    def test_journal_reads_do_not_serialize_rows(self):
        from ..money import amount_column
        self.assertNotIn("to_jsonb", amount_column("wj","execution_total"))
        conn = self.main.get_db()
        self.addCleanup(conn.close)
        conn.autocommit = False
        with conn.cursor() as cur:
            module = import_module("migrations.versions.0143_exact_money")
            with patch.object(module.op, "execute", cur.execute):
                module.upgrade()
            expression = amount_column("wj","execution_total",cur)
            self.assertIn('wj.execution_total_money',expression)
            cur.execute("EXPLAIN (ANALYZE, VERBOSE) SELECT SUM(" + expression + ") FROM work_journal wj")
            self.assertNotIn("to_jsonb", str(cur.fetchall()))
        conn.rollback()
