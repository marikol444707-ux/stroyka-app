"""Isolated, repeatable projection of old prices, no rewrite of business values."""
from importlib import import_module
import os
import unittest
from unittest.mock import patch

import psycopg2
from ..supplier_access.test_postgres_chain_support import connection_settings, _assert_empty_database
from ..money import amount_column


@unittest.skipUnless(os.getenv('SUPPLY_CHAIN_RUN_POSTGRES') == '1', 'Disposable PostgreSQL only')
class PriceProjections(unittest.TestCase):
    def test_mixed_schema_and_replay(self):
        settings = connection_settings(os.environ)
        db = psycopg2.connect(**settings)
        self.addCleanup(db.close)
        _assert_empty_database(db, settings)
        with db.cursor() as cur:
            cur.execute('CREATE TABLE projects(id integer, budget float)')
            cur.execute('CREATE TABLE supplier_offers(price_per_unit float,total_price float)')
            cur.execute('CREATE TABLE warehouse_main(price numeric(14,2))')
            cur.execute('INSERT INTO projects VALUES (1,10.005),(2,NULL)')
            migration = import_module('migrations.versions.0150_supply_money')
            with patch.object(migration.op, 'execute', cur.execute):
                migration.upgrade()
                migration.upgrade()
            cur.execute('SELECT budget,budget_money FROM projects ORDER BY id')
            values=cur.fetchall()
            self.assertEqual(str(values[0][1]), '10.01')
            self.assertEqual(values[0][0], 10.005)
            self.assertEqual(values[1], (None,None))
            cur.execute('UPDATE projects SET budget=2.125 WHERE id=1')
            cur.execute(f"SELECT {amount_column('p','budget',cur)} FROM projects p WHERE id=1")
            self.assertEqual(str(cur.fetchone()[0]),'2.13')
            self.assertIn('budget_money',amount_column('p','budget',cur))
            cur.execute('SELECT * FROM warehouse_main')
            self.assertEqual(len(cur.description),1)
            cur.execute('INSERT INTO supplier_offers(price_per_unit,total_price) VALUES (1.005,2.345) RETURNING price_per_unit_money,total_price_money')
            self.assertEqual(tuple(map(str,cur.fetchone())), ('1.01','2.35'))
