"""Revision 0129 on a disposable database that is already stamped 0128.

The production failure was psycopg2 adapting a tuple as a record, so ANY()
rejected it before any project was updated. This runs the Alembic upgrade
against the same constraints a 0128 database already has: the customer
foreign key and the distribution identity triggers.
"""
import io
import os
from contextlib import redirect_stdout
from pathlib import Path
import unittest
from unittest.mock import patch

import psycopg2
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine
from sqlalchemy.pool import NullPool

from backend.features.explicit_company.project_company_links import apply_project_company_links
from backend.features.supplier_access.test_postgres_chain_support import connection_settings


SCHEMA = """
-- Minimal foreign key targets from the existing supply chain, used by revision 0155.
CREATE TABLE users(id integer PRIMARY KEY);
CREATE TABLE supply_deliveries(id integer PRIMARY KEY, project text);
CREATE TABLE warehouse_invoices(id integer PRIMARY KEY, company_id integer);
INSERT INTO warehouse_invoices(id, company_id) VALUES (1, 7), (2, NULL);
CREATE TABLE warehouse_receipt_lots(id integer PRIMARY KEY);
CREATE TABLE suppliers(id integer PRIMARY KEY);
CREATE TABLE supplier_invoices(id integer PRIMARY KEY);
CREATE TABLE supplier_payment_operations(id bigint PRIMARY KEY);
CREATE TABLE project_documents(id serial PRIMARY KEY,company_id int,project_id int);
CREATE TABLE file_ownership(id serial PRIMARY KEY,company_id int,project_id int);
CREATE TABLE project_payments(id serial PRIMARY KEY,company_id int,project_name text,amount numeric(14,2));
INSERT INTO project_payments(company_id,project_name,amount) VALUES (7,'Старая оплата',15.17);
CREATE TABLE invite_codes (id bigint PRIMARY KEY, code varchar(20) UNIQUE);
INSERT INTO invite_codes (id,code) VALUES (1,'SYNTHETIC');
CREATE TABLE companies (
    id integer PRIMARY KEY,
    name text NOT NULL
);
CREATE TABLE clients (
    id integer PRIMARY KEY,
    company_id integer REFERENCES companies(id),
    name text NOT NULL,
    UNIQUE (id, company_id)
);
CREATE TABLE projects (
    id integer PRIMARY KEY,
    name text NOT NULL,
    company_id integer,
    client_id integer,
    FOREIGN KEY (client_id, company_id) REFERENCES clients(id, company_id)
);
CREATE TABLE estimates (
    id integer PRIMARY KEY,
    project_id integer,
    company_id integer
);
CREATE TABLE work_journal (
    id integer PRIMARY KEY,
    project_id integer,
    company_id integer
);
CREATE TABLE supply_requests (
    id integer PRIMARY KEY,
    project_id integer,
    company_id integer,
    project text
);
CREATE TABLE contracts (
    id integer PRIMARY KEY,
    project_id integer,
    company_id integer
);
CREATE TABLE brigade_contracts (
    id integer PRIMARY KEY,
    project_id integer,
    company_id integer
);
CREATE TABLE warehouse_distribution_allocations (
    id integer PRIMARY KEY,
    company_id integer NOT NULL,
    project_id integer NOT NULL,
    project_name text NOT NULL
);
CREATE TABLE warehouse_distribution_transfers (
    id integer PRIMARY KEY,
    company_id integer NOT NULL,
    to_project_id integer NOT NULL,
    to_project_name text NOT NULL
);
"""

IDENTITY_GUARD = """
CREATE FUNCTION guard_warehouse_distribution_identity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME='projects' AND TG_OP IN ('INSERT','UPDATE') THEN
        IF EXISTS (
            SELECT 1 FROM warehouse_distribution_allocations
             WHERE company_id=NEW.company_id AND project_id<>NEW.id
               AND lower(btrim(project_name))=lower(btrim(NEW.name))
        ) THEN
            RAISE EXCEPTION 'Duplicate distributed project identity is protected';
        END IF;
        IF TG_OP='INSERT' THEN RETURN NEW; END IF;
    END IF;
    IF TG_TABLE_NAME='projects' THEN
        IF EXISTS (
            SELECT 1 FROM warehouse_distribution_allocations WHERE project_id=OLD.id
        ) AND (
            TG_OP='DELETE'
            OR (OLD.name, OLD.company_id) IS DISTINCT FROM (NEW.name, NEW.company_id)
        ) THEN
            RAISE EXCEPTION 'Distributed project identity is protected';
        END IF;
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER projects_distribution_identity
    BEFORE INSERT OR UPDATE OR DELETE ON projects
    FOR EACH ROW EXECUTE FUNCTION guard_warehouse_distribution_identity();
"""

TRANSIT_GUARD = """
CREATE FUNCTION guard_distribution_transit_project() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP<>'DELETE' AND lower(btrim(NEW.name))=lower('В пути') AND EXISTS (
        SELECT 1 FROM warehouse_distribution_transfers WHERE company_id=NEW.company_id
    ) THEN
        RAISE EXCEPTION 'Reserved transit location';
    END IF;
    IF TG_OP<>'DELETE' AND EXISTS (
        SELECT 1 FROM warehouse_distribution_transfers
         WHERE company_id=NEW.company_id AND to_project_id<>NEW.id
           AND lower(btrim(to_project_name))=lower(btrim(NEW.name))
    ) THEN
        RAISE EXCEPTION 'Duplicate transit project identity';
    END IF;
    IF TG_OP<>'INSERT' AND EXISTS (
        SELECT 1 FROM warehouse_distribution_transfers WHERE to_project_id=OLD.id
    ) AND (
        TG_OP='DELETE'
        OR (OLD.name, OLD.company_id) IS DISTINCT FROM (NEW.name, NEW.company_id)
    ) THEN
        RAISE EXCEPTION 'Transit project identity is protected';
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER distribution_transit_project
    BEFORE INSERT OR UPDATE OR DELETE ON projects
    FOR EACH ROW EXECUTE FUNCTION guard_distribution_transit_project();
"""


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "isolated PostgreSQL opt-in")
class ProjectCompanyLinksPostgresTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.settings = connection_settings(os.environ)
        cls.db = psycopg2.connect(**cls.settings)
        cls.db.autocommit = True
        with cls.db.cursor() as cur:
            cur.execute("SELECT current_database(), inet_server_addr()")
            name, address = cur.fetchone()
            if name != cls.settings["dbname"] or address is not None:
                raise RuntimeError("PostgreSQL test connected to an unexpected server")
            cur.execute("SELECT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public')")
            if cur.fetchone()[0]:
                raise RuntimeError("Project company link test requires an empty database")
            cur.execute(SCHEMA)
            cur.execute(IDENTITY_GUARD)
            cur.execute(TRANSIT_GUARD)

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "db", None) is not None:
            cls.db.close()

    def sql(self, statement, params=None):
        with self.db.cursor() as cur:
            cur.execute(statement, params)
            if cur.description:
                return cur.fetchall()
        return None

    def test_tuple_any_is_the_production_error_and_a_list_is_an_array(self):
        with self.db.cursor() as cur:
            with self.assertRaises(psycopg2.errors.WrongObjectType):
                cur.execute(
                    """SELECT table_name FROM information_schema.tables
                        WHERE table_schema='public' AND table_name = ANY(%s)""",
                    (("companies", "projects"),),
                )
            cur.execute(
                """SELECT table_name FROM information_schema.tables
                    WHERE table_schema='public' AND table_name = ANY(%s)""",
                (["companies", "projects"],),
            )
            found = {row[0] for row in cur.fetchall()}
        self.assertTrue({"companies", "projects"} <= found)

    def test_upgrade_from_0128_fills_agreeing_links_and_keeps_refused_rows_blank(self):
        self.sql(
            "INSERT INTO companies (id, name) VALUES (%s, %s), (%s, %s)",
            (7, "Альянс", 3, "Другая"),
        )
        self.sql(
            "INSERT INTO clients (id, company_id, name) VALUES (%s, %s, %s), (%s, %s, %s)",
            (1, 7, "Заказчик", 2, None, "Без компании"),
        )
        self.sql(
            """INSERT INTO projects (id, name, company_id, client_id) VALUES
               (12, 'Лицей', NULL, NULL),
               (13, 'Цех', 7, NULL),
               (14, 'Склад', NULL, NULL),
               (15, 'Офис', NULL, 1),
               (16, 'Ангар', NULL, 2),
               (17, 'База', NULL, NULL),
               (18, 'Школа', NULL, NULL),
               (19, 'Школа', 7, NULL),
               (20, 'В пути', NULL, NULL),
               (21, 'Двор', NULL, NULL),
               (22, 'Мост', NULL, NULL)"""
        )
        self.sql(
            """INSERT INTO estimates (id, project_id, company_id) VALUES
               (1, 12, 7), (2, 13, 3), (3, 14, 7), (4, 14, 3),
               (5, 16, 7), (6, 17, 7), (7, 18, 7), (8, 20, 7)"""
        )
        self.sql(
            "INSERT INTO work_journal (id, project_id, company_id) VALUES (1, 12, 7), (2, 14, 7)"
        )
        self.sql(
            "INSERT INTO supply_requests (id, project_id, company_id) VALUES (1, 22, 3)"
        )
        self.sql(
            """INSERT INTO warehouse_distribution_allocations
               (id, company_id, project_id, project_name) VALUES
               (1, 7, 17, 'База'), (2, 7, 19, 'Школа')"""
        )
        self.sql(
            """INSERT INTO warehouse_distribution_transfers
               (id, company_id, to_project_id, to_project_name) VALUES
               (1, 7, 19, 'Школа')"""
        )

        root = Path(__file__).resolve().parents[3]
        config = Config(str(root / "alembic.ini"))
        config.set_main_option("script_location", str(root / "migrations"))

        def connect():
            connection = psycopg2.connect(**self.settings)
            connection.autocommit = False
            return connection

        engine = create_engine("postgresql+psycopg2://", creator=connect, poolclass=NullPool)
        self.addCleanup(engine.dispose)

        with patch("sqlalchemy.create_engine", return_value=engine):
            command.stamp(config, "0128_login_attempt_buckets")
        self.assertEqual(
            self.sql("SELECT version_num FROM alembic_version"),
            [("0128_login_attempt_buckets",)],
        )
        upgrade_log = io.StringIO()
        with patch("sqlalchemy.create_engine", return_value=engine), redirect_stdout(upgrade_log):
            command.upgrade(config, "0129_project_company_links")
        self.assertIn('"applied": 3', upgrade_log.getvalue())
        self.assertIn('"skipped": 4', upgrade_log.getvalue())

        expected = [
            (12, 7),
            (13, 7),
            (14, None),
            (15, 7),
            (16, None),
            (17, None),
            (18, None),
            (19, 7),
            (20, None),
            (21, None),
            (22, 3),
        ]
        self.assertEqual(self.sql("SELECT id, company_id FROM projects ORDER BY id"), expected)
        self.assertEqual(
            self.sql("SELECT version_num FROM alembic_version"),
            [("0129_project_company_links",)],
        )

        replay = psycopg2.connect(**self.settings)
        self.addCleanup(replay.close)
        replay.autocommit = False
        with replay:
            with replay.cursor() as cur:
                again = apply_project_company_links(cur)
        self.assertEqual(again["applied"], 0)
        self.assertEqual(again["skipped"], 4)
        self.assertEqual(self.sql("SELECT id, company_id FROM projects ORDER BY id"), expected)
        # Simulate the ownership tool already installed on the minimal fixture.
        self.sql("CREATE TABLE api_errors(id serial primary key,owner_scope text,company_id int,project_id int)")
        self.sql("INSERT INTO api_errors(owner_scope,company_id) VALUES ('company',7)")
        self.sql("""CREATE TABLE IF NOT EXISTS demo_requests(id serial PRIMARY KEY);
                    CREATE TABLE IF NOT EXISTS company_payments(
                       id serial PRIMARY KEY,company_id int,amount numeric,status text)""")
        with patch("sqlalchemy.create_engine", return_value=engine):
            command.upgrade(config, "head")
        self.assertEqual(self.sql("SELECT count(*) FROM supplier_goods_returns"), [(0,)])
        self.assertEqual(self.sql("SELECT count(*) FROM supplier_goods_return_credits"), [(0,)])
        self.assertEqual(self.sql("SELECT owner_scope,company_id FROM api_errors"),[('company',7)])
        self.assertEqual(
            self.sql("SELECT version_num FROM alembic_version"),
            [("0188_supply_delivery_destination",)],

        )
        self.assertEqual(self.sql("SELECT id,company_id,receipt_order_header FROM warehouse_invoices ORDER BY id"), [(1,7,None),(2,None,None)])
        self.assertEqual(self.sql("SELECT company_id,amount::text FROM project_payments"), [(7,"15.17")])
        self.assertEqual(self.sql("SELECT count(*) FROM customer_act_payments"), [(0,)])
        self.assertEqual(self.sql("SELECT count(*) FROM customer_ks3_items"), [(0,)])
        self.assertEqual(self.sql("SELECT code,link_issue_count FROM invite_codes"), [("SYNTHETIC", 1)])
