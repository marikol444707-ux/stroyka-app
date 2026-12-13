"""Real legacy backfill regression; requires a fresh isolated fixture database."""
import json
import os
import unittest
from unittest.mock import patch


@unittest.skipUnless(os.environ.get('SUPPLY_CHAIN_RUN_POSTGRES') == '1',
                     'Requires an explicitly provisioned empty PostgreSQL database')
class LegacyBackfillPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from .test_owner_stock_postgres import OwnerStockPostgresTests
        OwnerStockPostgresTests.setUpClass.__func__(cls)
        conn = cls.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                for name in ('Backfill A', 'Backfill B', 'Schema work regression',
                             'Schema retry regression', 'Custom unit regression'):
                    cur.execute("INSERT INTO projects(company_id,name) VALUES (2,%s),(3,%s)", (name, name))
        finally:
            conn.close()

    def check_history(self, function_name, table, quantity_column, filtered):
        conn = self.main.get_db()
        conn.autocommit = False
        try:
            with conn.cursor() as cur:
                # All mutations are rolled back, including legacy runtime DDL.
                for source in ('supply_deliveries', 'warehouse_invoices', 'materials',
                               'warehouse_history', 'material_inspection_journal', 'cable_journal'):
                    cur.execute('DELETE FROM ' + source)
                expected = []
                for project, kind, quantity in (
                    ('Backfill A', 'приход', 2),
                    ('Backfill A', 'приход: поставка', 3),
                    ('Backfill B', 'приход', 4),
                    ('Backfill A', 'расход', 5),
                    ('Backfill A', 'приход', 0),
                    ('Backfill A', 'приход', -1),
                    ('Основной склад', 'приход', 6),
                    ('', 'приход', 7),
                ):
                    cur.execute('''INSERT INTO warehouse_history
                        (company_id,material,quantity,unit,date,project,type,issued_by,work_package)
                        VALUES (2,%s,%s,'м','2026-09-16',%s,%s,'Regression','Основная')
                        RETURNING id''', ('ВВГнг 3х2,5', quantity, project, kind))
                    history_id = cur.fetchone()[0]
                    if (project in ('Backfill A', 'Backfill B') and quantity > 0
                            and kind.startswith('приход')
                            and (not filtered or project == 'Backfill A')):
                        expected.append((history_id, project, quantity))
                cur.execute("""INSERT INTO warehouse_history
                    (company_id,material,quantity,unit,date,project,type,issued_by,work_package)
                    VALUES (3,'ВВГнг 3х2,5',9,'м','2026-09-16','Backfill A','приход','Other','Основная')""")
                backfill = getattr(self.main, function_name)
                with self.assertRaises(TypeError):
                    backfill(cur)
                projects = ['Backfill A'] if filtered else None
                self.assertEqual(backfill(cur, projects, company_id=2), len(expected))
                query = ('SELECT warehouse_history_id,project_name,' + quantity_column
                         + ' FROM ' + table + ' WHERE company_id=2 ORDER BY warehouse_history_id')
                cur.execute(query)
                self.assertEqual(cur.fetchall(), expected)
                cur.execute('SELECT COUNT(*) FROM ' + table + ' WHERE company_id IS DISTINCT FROM 2')
                self.assertEqual(cur.fetchone(), (0,))
                self.assertEqual(backfill(cur, projects, company_id=2), 0)
                cur.execute(query)
                self.assertEqual(cur.fetchall(), expected)
        finally:
            conn.rollback()
            conn.close()

    def test_inspection_filtered_history(self):
        self.check_history('_backfill_material_inspection_journal',
                           'material_inspection_journal', 'quantity', True)

    def test_inspection_unfiltered_history(self):
        self.check_history('_backfill_material_inspection_journal',
                           'material_inspection_journal', 'quantity', False)

    def test_cable_filtered_history(self):
        self.check_history('_backfill_cable_journal', 'cable_journal', 'length_received', True)

    def test_cable_unfiltered_history(self):
        self.check_history('_backfill_cable_journal', 'cable_journal', 'length_received', False)

    def check_custom_units(self, stock_backfill):
        conn = self.main.get_db()
        conn.autocommit = False
        try:
            with conn.cursor() as cur:
                project = 'Custom unit regression'
                units = ('уп 100м', 'уп 50 шт', 'уп 100 шт')
                inspected_quantity = 1 if stock_backfill else 2
                for unit in units:
                    args = dict(company_id=2, project=project, material_name='Regression material',
                                qty=inspected_quantity, unit=unit, source_type='project_stock')
                    self.assertTrue(self.main._ensure_material_inspection_row(cur, **args))
                    if stock_backfill:
                        cur.execute('''INSERT INTO materials(company_id,name,quantity,unit,project,work_package)
                            VALUES (2,'Regression material',2,%s,%s,'Основная')''', (unit, project))
                    else:
                        self.assertFalse(self.main._ensure_material_inspection_row(cur, **args))
                if stock_backfill:
                    self.assertEqual(self.main._backfill_material_inspection_journal(cur, [project], company_id=2), 0)
                cur.execute('''SELECT unit,quantity FROM material_inspection_journal
                    WHERE project_name=%s ORDER BY unit''', (project,))
                self.assertEqual(cur.fetchall(), sorted((unit, inspected_quantity) for unit in units))
        finally:
            conn.rollback()
            conn.close()

    def test_custom_unit_ensure_is_idempotent(self):
        self.check_custom_units(False)

    def test_custom_unit_stock_backfill_is_idempotent(self):
        self.check_custom_units(True)

    def check_bounded_schema_work(self, function_name, table):
        class CountingCursor:
            def __init__(self, cursor):
                self.cursor = cursor
                self.alters = 0

            def __getattr__(self, name):
                return getattr(self.cursor, name)

            def execute(self, sql, *args):
                self.alters += int(sql.lstrip().upper().startswith('ALTER TABLE'))
                return self.cursor.execute(sql, *args)

        conn = self.main.get_db()
        conn.autocommit = False
        try:
            with conn.cursor() as raw:
                project = 'Schema work regression'
                for index in range(16):
                    name = 'ВВГнг 3х2,5 regression ' + str(index)
                    raw.execute('''INSERT INTO supply_deliveries
                        (company_id,project,material_name,received_quantity,unit,status,work_package)
                        VALUES (2,%s,%s,2,'м','Принято','Основная')''', (project, name + ' delivery'))
                    raw.execute('''INSERT INTO warehouse_invoices
                        (company_id,project,items,status) VALUES (2,%s,%s,'Принята')''',
                        (project, json.dumps([dict(name=name + ' invoice', quantity=3, unit='м')])))
                    raw.execute('''INSERT INTO warehouse_history
                        (company_id,project,material,quantity,unit,type,work_package)
                        VALUES (2,%s,%s,4,'м','приход','Основная')''', (project, name + ' history'))
                    raw.execute('''INSERT INTO materials
                        (company_id,project,name,quantity,unit,work_package)
                        VALUES (2,%s,%s,5,'м','Основная')''', (project, name + ' stock'))
                # Verify the bulk path still repairs an incomplete legacy schema.
                raw.execute('ALTER TABLE ' + table + ' DROP COLUMN source_item_key')
                for expected in (64, 0):
                    cur = CountingCursor(raw)
                    self.assertEqual(getattr(self.main, function_name)(cur, [project], company_id=2), expected)
                    raw.execute('SELECT COUNT(*) FROM ' + table + ' WHERE project_name=%s', (project,))
                    self.assertEqual(raw.fetchone()[0], 64)
                    self.assertLessEqual(cur.alters, 9, 'Schema work must not grow with journal rows')
        finally:
            conn.rollback()
            conn.close()

    def test_inspection_schema_work_is_bounded_for_all_sources(self):
        self.check_bounded_schema_work('_backfill_material_inspection_journal', 'material_inspection_journal')

    def test_cable_schema_work_is_bounded_for_all_sources(self):
        self.check_bounded_schema_work('_backfill_cable_journal', 'cable_journal')

    def test_standalone_rows_still_repair_legacy_schema(self):
        conn = self.main.get_db()
        conn.autocommit = False
        try:
            with conn.cursor() as cur:
                for table, function, args in (
                    ('material_inspection_journal', self.main._ensure_material_inspection_row,
                     dict(material_name='Schema repair', unit='уп 100м')),
                    ('cable_journal', self.main._ensure_cable_journal_row,
                     dict(cable_brand='ВВГнг 3х2,5 schema repair')),
                ):
                    cur.execute('ALTER TABLE ' + table + ' DROP COLUMN source_item_key')
                    args.update(project='Standalone schema regression', qty=2)
                    self.assertTrue(function(cur, **args))
                    self.assertFalse(function(cur, **args))
                    cur.execute('SELECT COUNT(*) FROM ' + table + ' WHERE project_name=%s', (args['project'],))
                    self.assertEqual(cur.fetchone()[0], 1)
        finally:
            conn.rollback()
            conn.close()

    def test_failed_bulk_schema_preparation_keeps_row_repair(self):
        conn = self.main.get_db()
        conn.autocommit = False
        try:
            with conn.cursor() as cur:
                project = 'Schema retry regression'
                cur.execute('''INSERT INTO warehouse_history
                    (company_id,project,material,quantity,unit,type)
                    VALUES (2,%s,'ВВГнг 3х2,5 retry',2,'м','приход')''', (project,))
                prepare = self.main._ensure_journal_source_columns
                for function_name, table in (
                    ('_backfill_material_inspection_journal', 'material_inspection_journal'),
                    ('_backfill_cable_journal', 'cable_journal'),
                ):
                    cur.execute('ALTER TABLE ' + table + ' DROP COLUMN source_item_key')
                    attempts = []

                    def fail_once(cursor):
                        attempts.append(True)
                        return False if len(attempts) == 1 else prepare(cursor)

                    with patch.dict(getattr(self.main, function_name).__globals__, _ensure_journal_source_columns=fail_once):
                        self.assertEqual(getattr(self.main, function_name)(cur, [project], company_id=2), 1)
                    cur.execute('SELECT COUNT(*) FROM ' + table + ' WHERE project_name=%s', (project,))
                    self.assertEqual(cur.fetchone()[0], 1)
        finally:
            conn.rollback()
            conn.close()
