"""Exercise real route dependencies without invoking any handler on denied requests."""
from importlib import import_module
import json
import os
from pathlib import Path
import re
import unittest

from fastapi import HTTPException, Request
from . import test_december_boundaries_postgres as matrix


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "requires disposable PostgreSQL")
class NamesakeProjects(unittest.TestCase):
    api = matrix.CompanyBoundaries.api
    sql = matrix.CompanyBoundaries.sql
    setUpClass = classmethod(matrix.CompanyBoundaries.setUpClass.__func__)

    def test_unrelated_company_header_for_each_authenticated_operation(self):
        inventory = Path(__file__).resolve().parents[3] / 'docs/route-access-inventory.json'
        routes = json.loads(inventory.read_text())['routes']
        token = self.main.create_auth_token(self.fixture['users']['stranger'], two_factor_passed=True)
        # Never enter a handler even if authentication unexpectedly allows the header.
        def stop_after_auth(request: Request):
            self.main.get_current_user(request, request.headers['Authorization'])
            raise HTTPException(418, 'unrelated selection accepted')

        overrides = self.main.app.dependency_overrides
        previous = overrides.copy()
        seen = set()
        try:
            def stop_after_readonly_auth(request: Request):
                self.main.get_current_user_readonly(request, request.headers['Authorization'])
                raise HTTPException(418, 'unrelated read-only selection accepted')

            overrides[self.main.get_current_user] = stop_after_auth
            overrides[self.main.get_current_user_readonly] = stop_after_readonly_auth
            for route in routes:
                if not any(d['callable'] in ('get_current_user', 'get_current_user_readonly') for d in route['dependencies']):
                    continue
                path = re.sub(r'{[^}]+}', str(self.pl), route['path'])
                for method in route['methods']:
                    with self.subTest(method=method, path=path):
                        res = self.client.request(method, path, json={}, headers={
                            'Authorization': 'Bearer ' + token, 'X-Company-Id': '2',
                            'X-Company-Mode': 'company'})
                        self.assertIn(res.status_code, (403, 404), route['path'])
                        seen.add((method, route['path']))
        finally:
            overrides.clear()
            overrides.update(previous)
        self.assertGreaterEqual(len(seen), 640)

    def test_each_role_gets_only_its_own_project_rows(self):
        f = self.fixture
        self.sql("ALTER TABLE accountable_payments ADD COLUMN IF NOT EXISTS company_id INTEGER")
        for name in ('0114_performer_advances', '0115_performer_retention',
                     '0116_tool_deductions', '0142_retention_status'):
            self.sql(import_module("migrations.versions." + name).SCHEMA_SQL)
        self.sql("ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS project_id INTEGER")
        other_id = self.sql("INSERT INTO projects(name,company_id) VALUES(%s,3) RETURNING id",
                            (f['project'],))[0][0]
        self.sql("ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN DEFAULT FALSE")
        schemas = {
            'contracts': 'master_name', 'brigade_contracts': 'brigade_name',
            'hidden_works_acts': 'work_name', 'interim_acts': 'master_name',
            'inventory': 'notes', 'tools': 'name', 'tool_history': 'tool_name',
            'material_aliases': 'alias_name', 'material_norm_overrides': 'work_name',
            'materials': 'name', 'piecework': 'description', 'project_checklists': 'name',
            'supply_requests': 'material_name', 'warehouse_invoices': 'number', 'estimates': 'name',
            'material_transfers': 'material_name', 'staff': 'name',
            'warehouse_history': 'material', 'supplier_offers': 'notes', 'project_payments': 'note',
        }
        for table, field in schemas.items():
            with self.subTest(table=table):
                path = '/' + table.replace('_', '-')
                if table == 'material_norm_overrides':
                    path = '/material-norms/overrides'
                keys = {a[0] for a in self.sql("""SELECT column_name FROM information_schema.columns
                           WHERE table_schema='public' AND table_name=%s""", (table,))}
                offer_ids = {}
                for company, pk, tag in ((2, f['projectId'], 'ThisSide'), (3, other_id, 'OtherSide')):
                    common = dict(company_id=company, owner_scope='project', project_id=pk,
                                  project=f['project'], project_name=f['project'], work_package=f['workPackage'],
                                  canonical_name=tag, company_scope_verified=True)
                    cols = {k: v for k, v in common.items() if k in keys}
                    cols[field] = tag
                    if table == 'supplier_offers':
                        cols['request_id'] = self.sql(
                            "SELECT id FROM supply_requests WHERE company_id=%s AND material_name=%s",
                            (company, tag))[0][0]
                    if table == 'project_payments':
                        cols.update(amount=11, date='2026-01-01')
                    if table == 'warehouse_invoices':
                        cols['items'] = json.dumps([{'name': tag, 'unit': 'шт', 'quantity': 1,
                                                     'workPackage': f['workPackage']}])
                    if table == 'estimates' and company == 2:
                        # The fixture already holds the one current approved
                        # estimate for this folder. Rename it for the isolation check.
                        self.sql("UPDATE estimates SET name=%s WHERE id=%s AND company_id=2",
                                 (tag, f['estimateId']))
                        row_id = f['estimateId']
                    else:
                        if table == 'estimates':
                            cols.update(status='Активная', sections_json='[]')
                        row_id = self.sql('INSERT INTO ' + table + '(' + ','.join(cols) + ') VALUES (' +
                                          ','.join(['%s'] * len(cols)) + ') RETURNING id', tuple(cols.values()))[0][0]
                    if table == 'supplier_offers':
                        offer_ids[company] = row_id
                    if table == 'brigade_contracts':
                        self.sql('INSERT INTO brigade_contract_items(contract_id,work_package) VALUES(%s,%s)',
                                 (row_id, f['workPackage']))
                if table == 'project_payments':
                    # Until ambiguous payment links have been reconciled the legacy
                    # ledger hides both sides. Include a positive, unambiguous control.
                    self.sql("INSERT INTO projects(company_id,name) VALUES(2,'SingleTarget')")
                    self.sql("INSERT INTO project_payments(company_id,project_name,amount,note,date) "
                             "VALUES(2,'SingleTarget',11,'VerifiedRow','2026-01-01')")
                roles = ('director', 'accountant') if table == 'project_payments' else ('director', 'foreman')
                for role in roles:
                    with self.subTest(role=role):
                        data = self.api(role, 'GET', path, **{'X-Company-Id': '2', 'X-Company-Mode': 'company'})
                        if table == 'project_payments':
                            self.assertIn("VerifiedRow", str(data))
                            self.assertNotIn("ThisSide", str(data))
                        elif table == 'supplier_offers' and role == 'foreman':
                            # Free-text notes can contain quotes. Check tenant isolation by immutable ID.
                            self.assertIn(offer_ids[2], {row['id'] for row in data})
                            self.assertNotIn(offer_ids[3], {row['id'] for row in data})
                            for row in data:
                                self.assertEqual(row['companyId'], 2)
                                self.assertTrue({'notes', 'pricePerUnit', 'totalPrice'}.isdisjoint(row))
                        else:
                            self.assertIn("ThisSide", str(data))
                        self.assertNotIn("OtherSide", str(data))
                        if table == "staff" and role == "director":
                            self.assertTrue(all(r.get("companyId") == 2 for r in data))

    def test_invalid_numbers_are_not_saved_as_zero(self):
        f = self.fixture
        room = self.sql('INSERT INTO rooms(company_id,project_id,project,name) VALUES(2,%s,%s,%s) RETURNING id',
                        (f['projectId'], f['project'], 'Группа'))[0][0]
        metadata = {'projectId': f['projectId'], 'projectName': f['project'], 'companyId': 2}
        requests = [('/unexpected-works', metadata, 'quantity', 'Количество'),
                    ('/unexpected-works', metadata, 'price', 'Цена'),
                    ('/room-windows', {'roomId': room}, 'width', 'Размер'),
                    ('/room-doors', {'roomId': room}, 'height', 'Размер'),
                    ('/supplier-invoices', {'supplierId': f['supplierId'], 'companyId': 2}, 'amount', 'Сумма')]
        for path, body, field, label in requests:
            for value in (None, '', 'текст'):
                with self.subTest(path=path, field=field, value=value):
                    response = self.api('director', 'POST', path, {**body, field: value}, expected=400,
                                        **{'X-Company-Id': '2', 'X-Company-Mode': 'company'})
                    self.assertIn(label, str(response.get('detail')))

    def test_foreman_cannot_create_import_or_generate_an_estimate(self):
        headers = {'X-Company-Id': '2', 'X-Company-Mode': 'company'}
        # No valid input or access to a model is necessary for an authorization denial.
        for path in ('/estimates', '/ai-generate-estimate', '/parse-smeta'):
            with self.subTest(path=path):
                self.api('foreman', 'POST', path, {'status': 'Черновик'}, expected=403, **headers)
        self.api('director', 'POST', '/parse-smeta', {}, expected=422, **headers)

    def test_foreman_only_sees_execution_money(self):
        self.sql("""ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_id INTEGER,
                  ADD COLUMN IF NOT EXISTS archived BOOLEAN DEFAULT FALSE, ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP,
                  ADD COLUMN IF NOT EXISTS floors INT, ADD COLUMN IF NOT EXISTS liters TEXT,
                  ADD COLUMN IF NOT EXISTS warranty_start_date DATE, ADD COLUMN IF NOT EXISTS warranty_end_date DATE,
                  ADD COLUMN IF NOT EXISTS warranty_contact TEXT, ADD COLUMN IF NOT EXISTS address TEXT""")
        f = self.fixture
        self.sql("ALTER TABLE estimates ADD COLUMN IF NOT EXISTS creator_user_id int")
        self.sql("ALTER TABLE brigade_contracts ADD COLUMN IF NOT EXISTS settlement_version int")
        wid = self.sql("""INSERT INTO work_journal(company_id,project_id,project,work_package,description,
              quantity,price_per_unit,total,customer_price_per_unit,customer_total,
              execution_price_per_unit,execution_total,status)
              VALUES(2,%s,%s,'Основная','Тест цен',2,53.77,107.54,53.77,107.54,20.03,40.06,'Подтверждено')
              RETURNING id""", (f['projectId'],f['project']))[0][0]
        def record(actor, url, key):
            return next(x for x in self.api(actor, 'GET', url) if x['id'] == key)
        director = record('director', '/work-journal', wid)
        self.assertEqual((director['customerPricePerUnit'],director['customerTotal']), (53.77,107.54))
        foreman = record('foreman', '/work-journal', wid)
        self.assertTrue({'customerPricePerUnit','customerTotal'}.isdisjoint(foreman))
        self.assertEqual((foreman['pricePerUnit'],foreman['total']), (20.03,40.06))
        self.assertEqual((foreman['executionPricePerUnit'],foreman['executionTotal']), (20.03,40.06))
        project = record('foreman', '/projects', f['projectId'])
        self.assertTrue({'budget','estimateSummary','signedActSummary','plan','done'}.isdisjoint(project))
        self.assertGreater(record('director', '/projects', f['projectId'])['budget'], 0)

        chief = 'главный_инженер'
        matrix.CompanyBoundaries.add_role(self, chief)
        engineer = record(chief, '/projects', f['projectId'])
        journal = record(chief, '/work-journal', wid)
        self.assertTrue({'executionPricePerUnit', 'executionTotal', 'executionPriceMode'}.isdisjoint(journal))
        self.assertEqual(journal['customerTotal'], 107.54)
        self.assertNotIn('budget', engineer)
        self.api(chief, 'PUT', f"/projects/{f['projectId']}", {'budget': 123}, expected=403)
        self.api(chief, 'POST', '/projects', {'name': 'Пробный павильон', 'budget': 123, 'companyId': 2}, expected=403)
        self.assertNotIn('budget', engineer.get('estimateSummary', {}))
        self.assertGreater(self.api(chief, 'GET', f"/estimates/{f['estimateId']}")['total'], 0)

        eid = f['estimateId']
        detail = self.api('foreman','GET',f'/estimates/{eid}')
        self.assertTrue(detail['sectionsLoaded'])
        self.assertTrue(detail['sections'][0]['items'])
        standard = record('foreman','/estimates',eid)
        self.assertFalse(standard['sectionsLoaded'])
        self.assertEqual(standard['sections'], [])
        self.assertEqual(standard, record('foreman','/estimates-summary',eid))
        explicit = record('foreman','/estimates?summary=false',eid)
        self.assertTrue(explicit['sectionsLoaded'])
        self.assertTrue(explicit['sections'][0]['items'])
        for item in (detail, standard, explicit):
            self.assertEqual((item['total'],item['summaryTotal']), (0,0))
            for section in item['sections']:
                for line in section['items']:
                    self.assertTrue({'priceWork','priceMaterial','lineTotal','customerTotal','price'}.isdisjoint(line))

    def test_foreman_can_save_progress_on_an_unnamed_section_and_reopen(self):
        f = self.fixture
        self.sql("ALTER TABLE estimates ADD COLUMN IF NOT EXISTS creator_user_id int")
        sections=json.dumps([{'items':[dict(name='Проверка выполнения',unit='шт',quantity=5,
            priceWork=10.25,priceMaterial=0,doneQuantity=0,estimateItemKey='test-entry',itemType='work')]}])
        eid=f['estimateId']
        self.sql("""UPDATE estimates SET name='Ход работ', sections_json=%s
                     WHERE id=%s AND company_id=2""",
                 (sections, eid))
        path=f'/estimates/{eid}'
        initial=self.api('foreman','GET',path)
        line=initial['sections'][0]['items'][0]
        self.assertNotIn('priceWork',line)
        line.update(doneQuantity=2,comment='Подтверждено на объекте')
        patch={key:line[key] for key in ('estimateItemKey','doneQuantity','comment')}
        result=self.api('foreman','PUT',path,dict(expectedRevision=initial['revision'],progressOnly=True,
                                                 sections=[{'items':[patch]}]))
        saved=self.api('foreman','GET',path)
        self.assertEqual(result['revision'],saved['revision'])
        actual=saved['sections'][0]['items'][0]
        self.assertEqual((actual['doneQuantity'],actual['comment']),(2,line['comment']))
        self.assertNotIn('priceWork',actual)
        self.assertEqual(self.api('director','GET',path)['sections'][0]['items'][0]['priceWork'],10.25)

    def test_signed_totals_for_finance_only_and_no_cross_company_or_draft(self):
        self.sql("""ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_id INTEGER,
                  ADD COLUMN IF NOT EXISTS archived BOOLEAN DEFAULT FALSE, ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP,
                  ADD COLUMN IF NOT EXISTS floors INT, ADD COLUMN IF NOT EXISTS liters TEXT,
                  ADD COLUMN IF NOT EXISTS warranty_start_date DATE, ADD COLUMN IF NOT EXISTS warranty_end_date DATE,
                  ADD COLUMN IF NOT EXISTS warranty_contact TEXT, ADD COLUMN IF NOT EXISTS address TEXT""")
        name = 'Тестовая секция с двумя актами'
        pk = self.sql('INSERT INTO projects(name,company_id,budget) VALUES(%s,2,0) RETURNING id', (name,))[0][0]
        self.sql('INSERT INTO projects(name,company_id) VALUES(%s,3)', (name,))
        sections = json.dumps([{'name': 'Работы', 'items': [
            {'name': 'Первая строка', 'quantity': 1, 'priceWork': 2581705.23}]}])
        self.sql("""INSERT INTO estimates(company_id,project_id,project_name,sections_json,smeta_type,status)
                    VALUES(2,%s,%s,%s,'Заказчик','Активная')""", (pk, name, sections))
        for cid, status, value in [(2, 'Подписан', 256.68), (2, 'Оплачен', 143.95),
                                   (2, 'Новый', 4000), (3, 'Подписан', 9999)]:
            self.sql("""INSERT INTO interim_acts(company_id,project,status,total_amount)
                        VALUES(%s,%s,%s,%s)""", (cid, name, status, value))

        def project(actor):
            return next(r for r in self.api(actor, 'GET', '/projects') if r['id'] == pk)

        for actor in ('director', 'accountant'):
            card = project(actor)
            self.assertEqual(card['estimateSummary']['budget'], 2581705.23)
            self.assertEqual(card.get('signedActSummary'), {'count': 2, 'total': 400.63})
            source = self.api(actor, 'GET', f'/interim-acts?statement_project_id={pk}')
            self.assertEqual(sorted(r['totalAmount'] for r in source), [143.95, 256.68])
            self.assertTrue(all(r['sourceType']=='interim' and r['projectId']==pk for r in source))
        from ..director_agent.read_tools import build_director_agent_tools, execute_director_agent_read_query
        tools = build_director_agent_tools(lambda sql, params=(): execute_director_agent_read_query(
            sql, params, connection_factory=self.main.get_db))
        projects = tools['projects']['fn']({'search': name}, [2])
        self.assertEqual([(r['budget'], r['estimateBudget']) for r in projects], [(0, 2581705.23)])
        self.assertEqual(tools['finances']['fn']({'view':'signed_acts','project':name}, [2])[0]['count'], 2)
        self.assertEqual(tools['finances']['fn']({'view':'signed_acts'}, [2,3]), [])
        self.assertEqual(tools['finances']['fn']({'view':'journal','project':name}, [2]), [])
        self.assertTrue(all('signedActSummary' not in r for r in self.api('foreman', 'GET', '/projects')))
        self.sql("UPDATE projects SET budget=100000 WHERE id=%s", (pk,))
        self.assertEqual(project('director')['estimateSummary']['budget'], 100000)
        updated = tools['projects']['fn']({'search': name}, [2])
        self.assertEqual([(r['budget'], r['estimateBudget']) for r in updated], [(100000, 2581705.23)])
        self.sql("INSERT INTO projects(name,company_id) VALUES(%s,2)", (' '+name+' ',))
        self.assertIsNone(project('director').get('signedActSummary'))

    def test_director_reads_acts_without_model_or_unrelated_company(self):
        for cid, status, value in [(2, 'Подписан', 256.68), (2, 'Оплачен', 143.95),
                                   (2, 'Новый', 4000), (3, 'Подписан', 9999)]:
            self.sql("""INSERT INTO interim_acts(company_id,master_id,project,status,total_amount)
                        VALUES(%s,12,%s,%s,%s)""", (cid, 'Тест актов помощника', status, value))
        path = '/director-agent/ask'
        payload = {'question':'Сколько актов бригадам и на какую сумму?'}
        headers = {'X-Company-Id':'2', 'X-Company-Mode':'company'}
        self.api('stranger', 'POST', path, payload, expected=403, **headers)
        self.api('foreman', 'POST', path, payload, expected=403, **headers)
        reply = self.api('director', 'POST', path, payload, **headers)
        self.assertIn('400,63 ₽', reply['answer'])
        self.assertIn('2 акт', reply['answer'])
        self.assertNotRegex(reply['answer'], r'4000|9 999|tool|[{}]')
