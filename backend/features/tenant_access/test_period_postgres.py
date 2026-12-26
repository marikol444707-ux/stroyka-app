"""09.1. Opt in on an isolated local PostgreSQL cluster with STROYKA_PILOT_PGPORT.

Only synthetic rows. The role needs CREATEDB. No application DSN or external
services. The database name is generated here and never comes from the caller.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from datetime import date
from decimal import Decimal
import os
from threading import Barrier
import unittest
from uuid import uuid4

from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient
import psycopg2
from psycopg2.extras import Json, RealDictCursor

from ..agent_jobs.query_service import list_agent_jobs, get_agent_job
from ..company_context.service import effective_company_actors
from ..customer_contract_parties.act_payments import record_receipt, original_link, attach_reversal
from ..customer_contract_parties.ks_collection import ks3_items
from ..customer_contract_parties.settlement import register_customer_settlement
from ..customer_contract_parties.snapshot import contract_snapshot_digest
from ..document_access.customer_files import authorize_customer_read
from ..project_payment_access.receipt_reversals import reversal_note

# Minimal relations consumed by the real SQL. Schema migrations have a separate test.
SCHEMA = """
CREATE TABLE projects(id int PRIMARY KEY, company_id int, name text, client_id int, archived boolean DEFAULT false);
CREATE TABLE project_documents(
    id int PRIMARY KEY, company_id int, project_id int, customer_client_id int,
    doc_type text, side text DEFAULT 'customer', number text DEFAULT '1',
    amount numeric(16,2), sign_status text DEFAULT 'Подписан', basis_contract_document_id int,
    party_snapshot_json jsonb, party_snapshot_hash text, contract_version int DEFAULT 1,
    revises_document_id int, scan_url text, doc_date date DEFAULT '2026-12-10');
CREATE TABLE file_ownership(id int PRIMARY KEY, company_id int, project_id int,
    deletion_status text DEFAULT 'active', retained_at timestamp DEFAULT now());
CREATE TABLE customer_ks3_items(company_id int, project_id int, ks3_id int,
    ks2_id int UNIQUE, ks2_hash text, ks2_file_id int UNIQUE);
CREATE TABLE project_payments(id serial PRIMARY KEY, company_id int, project_name text,
    work_package text, amount numeric(16,2), note text, date date, added_by text,
    company_scope_verified boolean DEFAULT true);
CREATE TABLE customer_act_payments(payment_id int PRIMARY KEY, company_id int, project_id int,
    document_id int, snapshot_hash text, command_id uuid, recorded_by int, reverses_id int UNIQUE,
    UNIQUE(company_id,command_id));
CREATE TABLE customer_advance_entries(company_id int, project_id int, document_id int, amount numeric(16,2));
CREATE TABLE agent_jobs(id int PRIMARY KEY, company_id int, project_id int, requested_by_user_id int,
    requested_by_role text, job_type text, correlation_id text, status text, priority int,
    attempts int, max_attempts int, run_after timestamp, heartbeat_at timestamp, lease_expires_at timestamp,
    started_at timestamp, completed_at timestamp, last_error text, created_at timestamp, updated_at timestamp);
"""
# Same project name, document numbers and period. Client 1 has two legal entities.
ENTITIES = {11: (1, '300.00'), 12: (1, '500000.00'), 21: (2, '800.00')}
MEMBERSHIPS = {
    'first': {11: 'директор', 12: 'бухгалтер'},
    'second': {21: 'директор'},
    'site': {11: 'прораб'},
    'customer': {11: 'заказчик'},
}


def seed(cur, company, client, amount):
    project = company * 10
    cur.execute("INSERT INTO projects(id,company_id,name,client_id) VALUES(%s,%s,'Цех',%s)",
                (project, company, client))
    cur.execute("INSERT INTO agent_jobs(id,company_id,project_id,status) VALUES(%s,%s,%s,'queued')",
                (project, company, project))
    cur.execute("""INSERT INTO project_documents(id,company_id,project_id,customer_client_id,doc_type,amount)
                   VALUES(%s,%s,%s,%s,'Договор',%s)""", (project+1, company, project, client, amount))
    items = []
    for offset, kind in ((2, 'Акт КС-2'), (3, 'Акт КС-3')):
        key = project + offset
        url = f'/tenant-files/{key}/content'
        snap = dict(documentKind='customerWorkAct', bothSignaturesVerified=True,
                    frozenBy=dict(role='директор', userId=company),
                    executor=dict(companyId=company), project=dict(id=project), customer=dict(clientId=client),
                    contractBasis=dict(documentId=project+1), source=dict(fileId=key, fileUrl=url),
                    document=dict(id=key, documentType=kind, amount=amount))
        if offset == 3:
            snap['includedKs2'] = ks3_items(cur, snap, items, reserve=True)
        digest = contract_snapshot_digest(snap)
        items.append(dict(documentId=key, partySnapshotHash=digest))
        cur.execute("INSERT INTO file_ownership(id,company_id,project_id) VALUES(%s,%s,%s)",
                    (key, company, project))
        cur.execute("""INSERT INTO project_documents(id,company_id,project_id,customer_client_id,doc_type,
                       amount,basis_contract_document_id,party_snapshot_json,party_snapshot_hash,scan_url)
                       VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (key, company, project, client, kind, amount, project+1, Json(snap), digest, url))
    return digest


@unittest.skipUnless(os.environ.get('STROYKA_PILOT_PGPORT'), 'requires disposable local PostgreSQL')
class PeriodTests(unittest.TestCase):
    def setUp(self):
        self.db = 'pilot_' + uuid4().hex
        self.admin = self.connect('postgres')
        self.addCleanup(self.admin.close)
        self.admin.autocommit = True
        with self.admin.cursor() as cur:
            cur.execute('CREATE DATABASE ' + self.db + ' TEMPLATE template0')
        self.addCleanup(self.drop_database)
        with self.cursor() as cur:
            cur.execute(SCHEMA)
            self.hashes = {c: seed(cur, c, *params) for c, params in ENTITIES.items()}

    def connect(self, database=None):
        return psycopg2.connect(host='127.0.0.1', hostaddr='127.0.0.1',
                                port=int(os.environ['STROYKA_PILOT_PGPORT']),
                                dbname=database or self.db, connect_timeout=4,
                                options='-c statement_timeout=8000')

    def drop_database(self):
        with self.admin.cursor() as cur:
            cur.execute('DROP DATABASE ' + self.db)

    @contextmanager
    def cursor(self):
        with closing(self.connect()) as conn, conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            yield cur

    def app(self, barrier=None):
        # Replace only login and membership lookup. Route, role projection,
        # document visibility, settlement queries and serialization are real.
        def user(identity: str = Header()):
            uid = list(MEMBERSHIPS).index(identity) + 1
            return dict(id=uid, identity=identity, clientId=2 if identity == 'second' else 1,
                        projectId=110 if identity == 'customer' else None)

        def context(cur, actor, company, mode, **kwargs):
            role = MEMBERSHIPS[actor['identity']].get(company)
            if not role:
                raise HTTPException(403)
            return dict(mode='company', companyId=company, role=role, assignedProjects=['Цех'])

        def connect():
            conn = self.connect()
            try:
                if barrier:
                    barrier.wait(timeout=8)
                return conn
            except Exception:
                conn.close()
                raise

        app = FastAPI()
        register_customer_settlement(app, dict(get_db=connect, get_current_user=user,
            resolve_work_company_context=context, effective_company_actors=effective_company_actors,
            visible_project_names=lambda actor: actor['assignedProjects']))
        return app

    def post(self, company, amount, key=None):
        project = company * 10
        data = dict(customerActDocumentId=project+3, customerActSnapshotHash=self.hashes[company],
                    customerActPaymentKey=key or uuid4().hex)
        with self.cursor() as cur:
            return record_receipt(cur, data, {'id': 1}, company, project, 'Цех', '',
                                  Decimal(amount), date(2026, 12, 16), '', 'Тест')

    def request(self, app, identity, company, project, status=200):
        with TestClient(app) as client:
            response = client.get(f'/projects/{project}/customer-settlement',
                                  headers={'identity': identity, 'X-Company-Id': str(company)})
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def test_period_parallel_reads_and_role_switch(self):
        key = uuid4().hex
        first = self.post(11, '100.05', key)
        self.post(11, '199.95')
        self.assertEqual(self.post(11, '100.05', key)['id'], first['id'])
        self.assertEqual(self.request(self.app(), 'first', 11, 110)['remainingDebt'], '0.00')
        with self.cursor() as cur:
            link = original_link(cur, 11, first['id'])
            cur.execute("SELECT note FROM project_payments WHERE id=%s", (first['id'],))
            memo = reversal_note(first['id'], cur.fetchone()['note'])
            cur.execute("""INSERT INTO project_payments(company_id,project_name,amount,note)
                           VALUES(11,'Цех',-100.05,%s) RETURNING id""", (memo,))
            attach_reversal(cur, 11, {'id': 1}, link, first['id'], cur.fetchone()['id'])
            cur.execute("INSERT INTO project_payments(company_id,project_name,amount) VALUES(12,'Цех',100000)")
            cur.execute("INSERT INTO customer_advance_entries VALUES(12,120,123,100000)")
        self.post(12, '250000')
        self.post(21, '800')
        cases = [('first', 11, 110, 200), ('first', 12, 120, 200), ('second', 21, 210, 200),
                 ('customer', 11, 110, 200), ('site', 11, 110, 403)]
        app = self.app(Barrier(len(cases)))
        with ThreadPoolExecutor(max_workers=len(cases)) as pool:
            rows = list(pool.map(lambda case: self.request(app, *case), cases))
        for row, company, cash, debt in zip(rows[:4], (11, 12, 21, 11),
                ('199.95', '350000.00', '800.00', '199.95'), ('100.05', '150000.00', '0.00', '100.05')):
            self.assertEqual([r['contractId'] for r in row['contracts']], [company*10+1])
            self.assertEqual(row['acceptedAmount'], ENTITIES[company][1])
            self.assertEqual((row['cashReceived'], row['remainingDebt']), (cash, debt))
            self.assertTrue(row['reconciled'], row['issues'])
        self.assertEqual(rows[1]['advanceCredited'], '100000.00')
        self.assertIn('independent', rows[0])
        self.assertNotIn('independent', rows[3])
        self.request(self.app(), 'first', 11, 120, 403)
        self.request(self.app(), 'first', 21, 210, 403)
        self.request(self.app(), 'second', 11, 110, 403)

    def test_parallel_retry_posts_once(self):
        barrier = Barrier(5)
        key = uuid4().hex

        def retry(_):
            barrier.wait(timeout=8)
            return self.post(11, '100.05', key)

        with ThreadPoolExecutor(max_workers=5) as pool:
            results = list(pool.map(retry, range(5)))
        self.assertEqual(len({result['id'] for result in results}), 1)
        self.assertEqual(sum(bool(result.get('duplicate')) for result in results), 4)
        row = self.request(self.app(), 'first', 11, 110)
        self.assertEqual((row['cashReceived'], row['remainingDebt']), ('100.05', '199.95'))
        with self.cursor() as cur:
            cur.execute("SELECT count(*) AS n FROM project_payments")
            self.assertEqual(cur.fetchone()['n'], 1)

    def test_archive_files_and_job_queues(self):
        self.post(11, '90')
        before = self.request(self.app(), 'first', 11, 110)
        with self.cursor() as cur:
            cur.execute('UPDATE projects SET archived=true WHERE company_id=11')
            for company in ENTITIES:
                project = company * 10
                jobs = list_agent_jobs(cur, company_id=company)['items']
                self.assertEqual([row['id'] for row in jobs], [project])
                other = 210 if company != 21 else 110
                self.assertIsNone(get_agent_job(cur, company_id=company, job_id=other))
                actor = dict(id=company, role='заказчик', companyId=company)
                cur.execute('SELECT * FROM file_ownership WHERE id=%s', (project+3,))
                authorize_customer_read(cur, actor, cur.fetchone())
                cur.execute('SELECT * FROM file_ownership WHERE id=%s', (other+3,))
                with self.assertRaises(HTTPException) as denied:
                    authorize_customer_read(cur, actor, cur.fetchone())
                self.assertEqual(denied.exception.status_code, 403)
        self.assertEqual(self.request(self.app(), 'first', 11, 110), before)
        self.request(self.app(), 'second', 11, 110, 403)
