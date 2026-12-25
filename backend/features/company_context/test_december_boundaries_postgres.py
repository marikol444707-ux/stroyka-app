"""Authenticated cross-company regression matrix, isolated PostgreSQL only."""
import json
import os
import unittest
from unittest.mock import patch
from . import service
from ..supplier_access import test_postgres_chain as chain


@unittest.skipUnless(os.getenv("SUPPLY_CHAIN_RUN_POSTGRES") == "1", "requires disposable PostgreSQL")
class CompanyBoundaries(unittest.TestCase):
    api = chain.PostgresSupplyChainTests.api
    sql = chain.PostgresSupplyChainTests.sql

    @classmethod
    def setUpClass(cls):
        chain.PostgresSupplyChainTests.setUpClass.__func__(cls)
        self = cls()
        from importlib import import_module
        migration = import_module("migrations.versions.0140_tenant_boundaries")
        self.sql("ALTER TABLE crm_leads ADD COLUMN IF NOT EXISTS company_id int")
        legacy = self.sql("INSERT INTO pricelists(name) VALUES ('Legacy') RETURNING id")[0][0]
        self.sql("INSERT INTO pricelists(name) VALUES ('Unassigned')")
        self.sql("UPDATE projects SET pricelist_id=%s WHERE id=%s", (legacy, cls.fixture["projectId"]))
        with patch.object(migration.op, "execute", self.sql):
            migration.upgrade()
            migration.upgrade()
            numbers = import_module("migrations.versions.0141_agreement_numbers")
            numbers.upgrade()
            numbers.upgrade()
        self.assertEqual(self.sql("SELECT company_id,ownership_review FROM pricelists WHERE name='Legacy'"), [(2, False)])
        self.assertEqual(self.sql("SELECT company_id,ownership_review FROM pricelists WHERE name='Unassigned'"), [(None, True)])
        self.sql("""ALTER TABLE brigade_contract_items ADD COLUMN IF NOT EXISTS source_type text,
                  ADD COLUMN IF NOT EXISTS source_estimate_version_id int,
                  ADD COLUMN IF NOT EXISTS source_section_index int, ADD COLUMN IF NOT EXISTS source_item_index int,
                  ADD COLUMN IF NOT EXISTS source_item_key text""")
        cls.pl = self.sql("INSERT INTO pricelists(name,company_id) VALUES ('HiddenList',2) RETURNING id")[0][0]
        cls.item = self.sql("INSERT INTO pricelist_items(pricelist_id,name) VALUES (%s,'HiddenItem') RETURNING id", (cls.pl,))[0][0]
        cls.lead = self.sql("INSERT INTO crm_leads(name,company_id) VALUES ('HiddenLead',2) RETURNING id")[0][0]
        cls.override = self.sql("INSERT INTO material_norm_overrides(project_name,work_name,company_id) VALUES (%s,'HiddenWork',2) RETURNING id", (cls.fixture['project'],))[0][0]
        self.sql("DELETE FROM company_supplier_links WHERE company_id=3")
        cls.catalog = self.sql("INSERT INTO supplier_catalog(supplier_id,material_name) VALUES (%s,'HiddenMaterial') RETURNING id", (cls.fixture['supplierId'],))[0][0]
        self.sql("INSERT INTO supply_history(company_id,material_name,price_per_unit) SELECT company_id,'HiddenMaterial',(sections_json::jsonb->0->'items'->0->>'price')::numeric FROM estimates WHERE id=%s", (cls.fixture['estimateId'],))
        self.sql("UPDATE projects SET public_show_on_site=true,public_title='HiddenProject' WHERE id=%s", (cls.fixture['projectId'],))

    def test_reads(self):
        self.api("director", "POST", "/online", {"page": "HiddenPage"})
        self.assertIn("HiddenPage", str(self.api("director", "GET", "/online")))
        self.assertEqual([], self.api('supplier', 'GET', '/online'))
        for path in ("/pricelists", "/online", "/material-price-history?material=Hidden", "/supplier-catalog",
                     "/material-norms/overrides", "/site/projects"):
            with self.subTest(path=path):
                self.assertNotIn("Hidden", str(self.api('stranger', 'GET', path)))

    def test_mutations(self):
        f = self.fixture
        item = {"name": "Changed", "pricelistId": self.pl}
        cases = [
            ("PUT", f"/pricelists/{self.pl}", item), ("POST", f"/pricelists/{self.pl}/copy", item),
            ("GET", f"/pricelists/{self.pl}/items", None),
            ("POST", "/pricelists/from-estimate", {"estimateId": f["estimateId"]}),
            ("POST", "/pricelist-items", item), ("PUT", f"/pricelist-items/{self.item}", item),
            ("DELETE", f"/pricelist-items/{self.item}", None), ("DELETE", f"/pricelists/{self.pl}", None),
            ("PUT", f"/crm-leads/{self.lead}", item), ("DELETE", f"/crm-leads/{self.lead}", None),
            ("GET", "/system-status", None), ("GET", "/site-price-rules", None), ("PUT", "/site-price-rules/1", {}),
            ("PUT", f"/projects/{f['projectId']}/site-publication", {"publicTitle": "Changed"}),
            ("POST", "/supplier-catalog", {"supplierId": f["supplierId"]}),
            ("PUT", f"/supplier-catalog/{self.catalog}", {}), ("DELETE", f"/supplier-catalog/{self.catalog}", None),
            ("POST", "/material-norms", item), ("PUT", "/material-norms/1", item), ("DELETE", "/material-norms/1", None),
            ("POST", "/material-norms/overrides", {"projectName": f["project"]}),
            ("PUT", f"/material-norms/overrides/{self.override}", {"projectName": f["project"]}),
            ("DELETE", f"/material-norms/overrides/{self.override}", None),
            ("POST", f"/estimates/{f['estimateId']}/ai-distribute-suggest", {"brigadeNames": ["Group"]}),
        ]
        token = self.main.create_auth_token(f["users"]["stranger"], two_factor_passed=True)
        with patch("backend.features.estimate_distribution.model.generate_estimate_distribution", return_value=[]):
            for method, path, payload in cases:
                with self.subTest(method=method, path=path):
                    result = self.client.request(method, path, json=payload, headers={"Authorization": "Bearer " + token})
                    self.assertIn(result.status_code, (403, 404), result.text[:80])
                    self.assertNotIn("Hidden", result.text)
        self.assertEqual(self.sql("SELECT name FROM crm_leads WHERE id=%s", (self.lead,)), [("HiddenLead",)])
        self.assertEqual(self.sql("SELECT name FROM pricelist_items WHERE id=%s", (self.item,)), [("HiddenItem",)])

    def test_create_and_copy(self):
        result = self.api('director', 'POST', '/pricelists', {'name': 'Owned'})
        copy = self.api('director', 'POST', f"/pricelists/{result['id']}/copy", {'name': 'Copy'})
        self.assertEqual(self.sql("SELECT company_id FROM pricelists WHERE id IN (%s,%s)", (result['id'], copy['id'])), [(2,), (2,)])

    def test_prompt(self):
        from fastapi import FastAPI
        from ..ai_chat.routes import register_ai_chat_module
        app = FastAPI()
        prompts = []
        deps = {key: getattr(self.main, key) for key in (
            "_brigade_contract_read_scope", "CONTRACT_ROLES", "can_see_warehouse_data", "package_access_filter",
            "FINANCE_ROLES", "WAREHOUSE_ROLES", "_resolve_work_company_context", "can_see_all_company_data",
            "effective_company_actors", "get_current_user", "get_db", "project_payment_visibility_filter", "visible_project_names")}
        register_ai_chat_module(app, dict(deps, company_id_scope_filter=service.company_id_scope_filter,
            ModelGatewayError=ValueError, YANDEX_API_KEY=None, YANDEX_FOLDER_ID=None,
            generate_yandex_text=lambda **kw: prompts.append(kw["instructions"]) or "ok"))
        route = next(r.endpoint for r in app.routes if r.path == '/ai-chat')
        route({}, None, None, self.fixture['users']['stranger'])
        self.assertNotIn(self.fixture['project'], prompts[0])
        self.assertNotIn(self.fixture['users']['director']['name'], prompts[0])

    def test_prompt_follows_material_and_brigade_access_and_keeps_kopecks(self):
        f = self.fixture
        for role in ("заказчик", "технадзор", "мастер"):
            if role not in f["users"]:
                self.add_role(role)
        pay = self.sql("""INSERT INTO project_payments(company_id,project_name,amount,note)
            VALUES(2,%s,123.99,'QA_PAY_22') RETURNING id""", (f["project"],))[0][0]
        self.addCleanup(self.sql, "DELETE FROM project_payments WHERE id=%s", (pay,))
        stock = self.sql("""INSERT INTO materials(company_id,name,quantity,unit,project,work_package)
            VALUES(2,'QA_STOCK_22',5,'м',%s,'Основная') RETURNING id""", (f["project"],))[0][0]
        self.addCleanup(self.sql, "DELETE FROM materials WHERE id=%s", (stock,))
        contract = self.sql("""INSERT INTO brigade_contracts(company_id,project_id,project_name,brigade_name,status)
            VALUES(2,%s,%s,'QA_TEAM_22','Подписан') RETURNING id""",
            (f["projectId"], f["project"]))[0][0]
        self.addCleanup(self.sql, "DELETE FROM brigade_contracts WHERE id=%s", (contract,))
        for role in ("director", "foreman", "заказчик", "технадзор", "мастер", "stranger"):
            with self.subTest(role=role), patch.object(self.main, "generate_yandex_text", return_value="ok") as model:
                headers = {"X-Company-Id": "3" if role == "stranger" else "2", "X-Company-Mode": "company"}
                visible = self.api(role, "GET", "/brigade-contracts", **headers)
                self.api(role, "POST", "/ai-chat", {"messages": [{"role": "user", "content": "Объект"}]}, **headers)
                model.assert_called_once()
                context = model.call_args.kwargs["instructions"]
                self.assertEqual("QA_TEAM_22" in context, any(c["id"] == contract for c in visible))
                if role == "director":
                    self.assertIn("123,99 руб - QA_PAY_22", context)
                else:
                    self.assertNotIn("QA_PAY_22", context)
                if role in ("заказчик", "технадзор", "stranger"):
                    self.assertNotIn("QA_STOCK_22", context)
                if role in ("director", "foreman"):
                    self.assertIn("QA_STOCK_22", context)

    def prepare_accountable_payments(self):
        from importlib import import_module
        from types import SimpleNamespace
        from contextlib import closing
        f = self.fixture
        for role in ('бухгалтер','зам_директора'):
            if role not in f['users']:
                self.add_role(role)
        for table in ('accountable_payments','accountable_expenses','staff','interim_acts'):
            self.sql('ALTER TABLE '+table+' ADD COLUMN IF NOT EXISTS company_id int, '
                     'ADD COLUMN IF NOT EXISTS company_scope_verified bool DEFAULT false, ADD COLUMN IF NOT EXISTS project_id int')
        self.sql(import_module('migrations.versions.0114_performer_advances').SCHEMA_SQL)
        if not self.sql("SELECT to_regclass('company_cash_events')")[0][0]:
            migration = import_module('migrations.versions.0159_company_cash')
            with closing(self.main.get_db()) as conn, conn, conn.cursor() as cur:
                with patch.object(migration, 'op', SimpleNamespace(execute=cur.execute)):
                    migration.upgrade()
        from backend.features.accountable_payments.money_schema import ensure_company_money_schema
        with closing(self.main.get_db()) as conn, conn, conn.cursor() as cur:
            ensure_company_money_schema(cur)

    def test_card_expense_reports_use_locked_balance_and_verified_deputy_scope(self):
        from concurrent.futures import ThreadPoolExecutor
        self.prepare_accountable_payments()
        staff = self.sql("""INSERT INTO staff(name,company_id,company_scope_verified)
            VALUES('Получатель на карту',2,true) RETURNING id""")[0][0]
        headers = {'X-Company-Id': '2', 'X-Company-Mode': 'company'}
        project = self.fixture['projectId']
        payment = self.api('director', 'POST', '/accountable-payments', dict(
            amount=1500.45, projectId=project, givenToId=staff, paymentKind='expense',
            paymentMethod='Перевод на карту'), **headers)['id']
        path = '/accountable-expenses'
        def post(amount):
            return dict(paymentId=payment, amount=amount, description='Доставка')
        self.api('бухгалтер', 'POST', path, post(1200.35), **headers)
        self.api('бухгалтер', 'POST', path, post(300.11), expected=409, **headers)
        def spend_last_part(role):
            token = self.main.create_auth_token(self.fixture['users'][role], two_factor_passed=True)
            return self.client.post(path, json=post(300.10), headers={
                **headers, 'Authorization': 'Bearer ' + token}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(spend_last_part, ['director', 'бухгалтер'])), [200, 409])
        self.assertEqual(self.sql("SELECT spent_amount::text, revision FROM accountable_payments WHERE id=%s",
                                  (payment,)), [('1500.45', 2)])
        for role in ('бухгалтер', 'зам_директора'):
            rows = self.api(role, 'GET', path + '?payment_id=' + str(payment), **headers)
            self.assertEqual(sorted(r['amount'] for r in rows), [300.10, 1200.35])
        self.api('foreman', 'GET', path, expected=403, **headers)
        self.api('stranger', 'GET', path + '?payment_id=' + str(payment), expected=404,
                 **{**headers, 'X-Company-Id': '3'})

    def test_cash_journal_is_serialized_and_tied_to_verified_expenses(self):
        from concurrent.futures import ThreadPoolExecutor
        from uuid import uuid4
        self.prepare_accountable_payments()
        f = self.fixture
        worker, foreign = [self.sql("""INSERT INTO staff(name,company_id,company_scope_verified)
            VALUES('Одинаковое имя',%s,true) RETURNING id""",(co,))[0][0] for co in (2,3)]
        accountant = 'бухгалтер'
        url = '/accountable-payments/cash'
        def api(who, method, path, payload=None, status=200):
            return self.api(who,method,path,payload,expected=status,
                **{'X-Company-Id':'3' if who=='stranger' else '2','X-Company-Mode':'company'})
        def read(who=accountant):
            return api(who,'GET',url+'?companyId=2')
        def intent(kind,amount,**extra):
            row=read()
            return dict(companyId=2,kind=kind,amount=amount,revision=row['revision'],
                shiftId=row['activeShiftId'],commandId=str(uuid4()),note='Тест',**extra)
        def send(cmd,status=200):
            return api(accountant,'POST',url,cmd,status)
        first=intent('open','1000.05')
        for role in ('director','зам_директора','foreman','stranger'):
            api(role,'POST',url,first,403)
        api('зам_директора','GET',url+'?companyId=2',None,403)
        api('stranger','GET',url+'?companyId=2',None,403)
        self.assertFalse(read('director')['events'])
        opened=send(first)
        self.assertEqual(send(first)['id'],opened['id'])
        send(dict(first,amount='900.00'),409)
        send(intent('open',10),409)
        send(intent('deposit','0.005'),400)
        send(intent('deposit','500.00'))
        issue=dict(projectId=f['projectId'],staffId=worker,paymentKind='expense')
        old=dict(issue,amount=99,givenToId=worker,paymentMethod='Наличные')
        for role,status in [('director',403),('зам_директора',403),(accountant,409)]:
            api(role,'POST','/accountable-payments',old,status)
        send(intent('issue',2000,**issue),409)
        send(intent('issue',200,**dict(issue,staffId=foreign)),404)
        cmd=intent('issue','800.05',**issue)
        with ThreadPoolExecutor(max_workers=4) as pool:
            sent=list(pool.map(send,[cmd]*4))
        self.assertEqual(len(set(r['id'] for r in sent)),1)
        self.assertEqual(read()['balance'],700)
        pid=next(r['paymentId'] for r in sent if 'paymentId' in r)
        send(dict(cmd,commandId=str(uuid4())),409)
        api(accountant,'POST','/accountable-expenses',dict(paymentId=pid,amount=200.02,description='Материал'))
        visible=api('зам_директора','GET','/accountable-expenses')
        self.assertEqual([r['amount'] for r in visible if r['paymentId']==pid],[200.02])
        send(intent('return','600.04',paymentId=pid,received=True),409)
        send(intent('return','600.03',paymentId=pid),422)
        send(intent('return','600.03',paymentId=pid,received=True))
        api(accountant,'POST','/accountable-expenses',dict(paymentId=pid,amount=0.01),409)
        self.assertFalse(read()['unsettled'])
        payment=next(r for r in api(accountant,'GET','/accountable-payments') if r['id']==pid)
        self.assertEqual((payment['spentAmount'],payment['returnedAmount']),(200.02,600.03))
        send(intent('close','1300.02'),409)
        send(intent('close','1300.03'))
        send(intent('deposit',5),409)
        send(intent('open','1300'),409)
        send(intent('open','1300.03'))
        self.assertEqual(read('director')['balance'],1300.03)
        self.assertEqual(len(read()['shifts']),2)
        history=api('director','GET',url+'?companyId=2&shiftId='+str(opened['shiftId']))
        self.assertEqual([e['kind'] for e in history['events']],['close','return','issue','deposit','open'])
        self.assertFalse(api('stranger','GET',url+'?companyId=3')['events'])

    def test_internal_transfer_keeps_company_total_and_rejects_foreign_accounts(self):
        from concurrent.futures import ThreadPoolExecutor
        from uuid import uuid4
        self.prepare_accountable_payments()
        accountant = 'бухгалтер'
        url = '/accountable-payments/cash'
        headers = {'X-Company-Id':'2','X-Company-Mode':'company'}
        def api(who, method, path, payload=None, status=200, company='2'):
            return self.api(who, method, path, payload, expected=status,
                            **{'X-Company-Id': company, 'X-Company-Mode': 'company'})
        def read(who=accountant, company='2'):
            return api(who, 'GET', url + '?companyId=' + company, company=company)
        def post(kind, status=200, **extra):
            row = read()
            body = dict(companyId=2, kind=kind, revision=row['revision'], moneyRevision=row['moneyRevision'],
                        shiftId=row['activeShiftId'], commandId=str(uuid4()), note='Перевод', **extra)
            return api(accountant, 'POST', url, body, status), body
        book = read()
        if not book['activeShiftId']:
            opening = '20000.00' if not book['revision'] else str(book['balance'])
            api(accountant, 'POST', url, dict(companyId=2, kind='open', amount=opening, revision=book['revision'],
                                              commandId=str(uuid4()), note='Касса'))
            book = read()
        bank = next(item for item in book['accounts'] if item['kind']=='bank')
        cash = next(item for item in book['accounts'] if item['kind']=='cash')
        if not bank['opened']:
            post('account_opening', amount='280000.00', accountId=bank['id'])
        before = read()
        total_before = float(before['companyTotal'])
        cash_before = float(before['balance'])
        bank_before = float(next(item['balance'] for item in before['accounts'] if item['kind']=='bank'))
        payments_before = self.sql('SELECT count(*) FROM project_payments WHERE company_id=2')[0][0]
        posted, cmd = post('transfer', amount='50.00', fromAccountId=bank['id'], toAccountId=cash['id'])
        self.assertEqual(float(posted['companyTotal']), total_before)
        after = read()
        self.assertEqual(float(after['balance']), cash_before + 50)
        self.assertEqual(float(next(item['balance'] for item in after['accounts'] if item['kind']=='bank')), bank_before - 50)
        self.assertEqual(float(after['companyTotal']), total_before)
        self.assertEqual(self.sql('SELECT count(*) FROM project_payments WHERE company_id=2')[0][0], payments_before)
        replay = api(accountant, 'POST', url, cmd)
        self.assertEqual(replay['id'], posted['id'])
        self.assertTrue(replay['duplicate'])
        api(accountant, 'POST', url, dict(cmd, amount='1.00'), 409)
        post('transfer', 422, amount='0', fromAccountId=bank['id'], toAccountId=cash['id'])
        post('transfer', 422, amount='10.00', fromAccountId=bank['id'], toAccountId=bank['id'])
        post('transfer', 404, amount='10.00', fromAccountId=bank['id'], toAccountId=999999)
        api('director', 'POST', url, dict(cmd, commandId=str(uuid4()), moneyRevision=after['moneyRevision'],
                                          revision=after['revision']), 403)
        foreign = read('stranger', '3')
        foreign_bank = next(item for item in foreign['accounts'] if item['kind']=='bank')
        post('transfer', 404, amount='10.00', fromAccountId=bank['id'], toAccountId=foreign_bank['id'])
        post('transfer', 404, amount='10.00', fromAccountId=foreign_bank['id'], toAccountId=cash['id'])
        current = read()
        race = dict(companyId=2, kind='transfer', amount='10.00', fromAccountId=bank['id'], toAccountId=cash['id'],
                    revision=current['revision'], moneyRevision=current['moneyRevision'], shiftId=current['activeShiftId'],
                    commandId=str(uuid4()), note='Гонка')
        def send(payload):
            token = self.main.create_auth_token(self.fixture['users'][accountant], two_factor_passed=True)
            return self.client.post(url, json=payload, headers={**headers, 'Authorization': 'Bearer ' + token}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(send, [race, race])), [200, 200])
        raced = read()
        self.assertEqual(float(raced['companyTotal']), total_before)
        self.assertEqual(len([item for item in raced['transfers'] if item['note']=='Гонка' and not item['reversesId']]), 1)
        leftover = float(next(item['balance'] for item in raced['accounts'] if item['kind']=='bank'))
        drain = dict(race, amount=str(leftover + 1), commandId=str(uuid4()), note='Сверх остатка',
                     revision=raced['revision'], moneyRevision=raced['moneyRevision'], shiftId=raced['activeShiftId'])
        rival = dict(drain, commandId=str(uuid4()))
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(send, [drain, rival])), [409, 409])
        self.assertEqual(float(read()['companyTotal']), total_before)
        storno_src = next(item for item in read()['transfers'] if not item['reversed'] and not item['reversesId']
                          and float(item['amount'])==50)
        post('transfer_storno', transferId=storno_src['id'], amount='1')
        restored = read()
        self.assertEqual(float(restored['companyTotal']), total_before)
        self.assertEqual(float(restored['balance']), cash_before + 10)
        post('transfer_storno', 409, transferId=storno_src['id'], amount='1')
        self.assertEqual(float(read('director')['companyTotal']), total_before)
        api('stranger', 'GET', url+'?companyId=2', None, 403, company='3')

    def test_cash_request_path_skips_schema_ddl_and_stores_wide_company_total(self):
        from decimal import Decimal
        from uuid import uuid4
        self.prepare_accountable_payments()
        accountant = 'бухгалтер'
        url = '/accountable-payments/cash'
        headers = {'X-Company-Id': '2', 'X-Company-Mode': 'company'}
        def api(who, method, path, payload=None, status=200):
            return self.api(who, method, path, payload, expected=status, **headers)
        def read():
            return api(accountant, 'GET', url + '?companyId=2')
        self.sql('DROP EVENT TRIGGER IF EXISTS cash_request_ddl_guard')
        self.sql('DROP FUNCTION IF EXISTS cash_request_ddl_guard()')
        self.sql('CREATE TABLE IF NOT EXISTS cash_request_ddl_log(command TEXT NOT NULL)')
        self.sql('TRUNCATE cash_request_ddl_log')
        self.sql("""CREATE FUNCTION cash_request_ddl_guard() RETURNS event_trigger LANGUAGE plpgsql AS $$
                    BEGIN
                      INSERT INTO cash_request_ddl_log(command)
                      SELECT command_tag FROM pg_event_trigger_ddl_commands();
                    END $$""")
        self.sql('CREATE EVENT TRIGGER cash_request_ddl_guard ON ddl_command_end EXECUTE FUNCTION cash_request_ddl_guard()')
        try:
            book = read()
            if not book['activeShiftId']:
                opening = '20000.00' if not book['revision'] else str(book['balance'])
                api(accountant, 'POST', url, dict(companyId=2, kind='open', amount=opening, revision=book['revision'],
                                                  commandId=str(uuid4()), note='Касса'))
                book = read()
            bank = next(item for item in book['accounts'] if item['kind']=='bank')
            cash = next(item for item in book['accounts'] if item['kind']=='cash')
            if not bank['opened']:
                api(accountant, 'POST', url, dict(companyId=2, kind='account_opening', amount='280000.00',
                    accountId=bank['id'], revision=book['revision'], moneyRevision=book['moneyRevision'],
                    commandId=str(uuid4()), note='Банк'))
                book = read()
            api(accountant, 'POST', url, dict(companyId=2, kind='transfer', amount='1.00',
                fromAccountId=bank['id'], toAccountId=cash['id'], revision=book['revision'],
                moneyRevision=book['moneyRevision'], shiftId=book['activeShiftId'],
                commandId=str(uuid4()), note='Без DDL'))
            self.assertEqual(self.sql('SELECT command FROM cash_request_ddl_log'), [])
        finally:
            self.sql('DROP EVENT TRIGGER IF EXISTS cash_request_ddl_guard')
            self.sql('DROP FUNCTION IF EXISTS cash_request_ddl_guard()')
        self.assertEqual(self.sql("""SELECT numeric_precision FROM information_schema.columns
            WHERE table_name='company_money_transfers' AND column_name='company_total'"""), [(18,)])
        book = read()
        last_event = self.sql('SELECT id FROM company_cash_events WHERE company_id=2 ORDER BY id DESC LIMIT 1')[0][0]
        self.sql('UPDATE company_cash_events SET balance=%s WHERE id=%s', ('600000000000.00', last_event))
        self.sql("""UPDATE company_money_accounts SET balance=%s, opened=TRUE
                    WHERE company_id=2 AND kind='bank'""", ('600000000000.00',))
        book = read()
        posted = api(accountant, 'POST', url, dict(companyId=2, kind='transfer', amount='1.00',
            fromAccountId=next(item['id'] for item in book['accounts'] if item['kind']=='bank'),
            toAccountId=next(item['id'] for item in book['accounts'] if item['kind']=='cash'),
            revision=book['revision'], moneyRevision=book['moneyRevision'], shiftId=book['activeShiftId'],
            commandId=str(uuid4()), note='Крупный остаток'))
        self.assertEqual(Decimal(str(posted['companyTotal'])), Decimal('1200000000000.00'))
        stored = self.sql('SELECT company_total FROM company_money_transfers WHERE id=%s', (posted['id'],))[0][0]
        self.assertEqual(Decimal(str(stored)), Decimal('1200000000000.00'))
        self.assertEqual(Decimal(str(read()['companyTotal'])), Decimal('1200000000000.00'))

    def test_z_namesakes_and_pricelist_duplicates(self):
        f = self.fixture
        name = f["project"]
        self.sql("INSERT INTO projects(name,company_id,status) VALUES (%s,3,'Active')", (name,))
        self.assertNotIn("HiddenWork", str(self.api('stranger', 'GET', '/material-norms/overrides', **{'X-Company-Id': '3'})))
        self.api('stranger', 'PUT', f"/material-norms/overrides/{self.override}", {"projectName": name}, expected=404)
        contract = self.sql("""INSERT INTO brigade_contracts(company_id,project_id,project_name,brigade_name,pricelist_id,work_package)
                            VALUES(2,%s,%s,'Group',%s,%s) RETURNING id""", (f["projectId"], name, self.pl, f["workPackage"]))[0][0]
        path = f'/brigade-contracts/{contract}/load-from-pricelist'
        self.api('stranger', 'POST', path, expected=403)
        for added, skipped in [(1, 0), (0, 1)]:
            result = self.api('director', 'POST', path)
            self.assertEqual((result["added"], result["skipped"]), (added, skipped))
        other = self.api('stranger', 'POST', '/pricelists', {"name": "Foreign"})
        self.api('director', 'PUT', f'/brigade-contracts/{contract}', {"pricelistId": other["id"]}, expected=404)

    def test_approval_is_atomic_and_idempotent(self):
        f = self.fixture
        change = self.sql("""INSERT INTO unexpected_works(company_id,project_id,project_name,description,quantity,status)
                            VALUES(2,%s,%s,'Test entry',1,'Ожидает согласования') RETURNING id""", (f["projectId"], f["project"]))[0][0]
        path = f"/unexpected-works/{change}"
        def snapshot():
            return (
                self.sql("SELECT * FROM unexpected_works WHERE id=%s", (change,)),
                self.sql("SELECT * FROM work_journal WHERE unexpected_work_id=%s", (change,)),
                self.sql("SELECT * FROM projects WHERE id=%s", (f["projectId"],)),
            )

        before = snapshot()
        for status in ("Утверждено", "Утверждено отдельной допработой"):
            for supplied in ({}, {"price": 0}, {"price": None}, {"price": ""}, {"price": "0.004"}):
                result = self.api("director", "PUT", path, {"status": status, "total": 100, **supplied}, expected=400)
                self.assertEqual(result["detail"], "Укажите цену")
                self.assertEqual(snapshot(), before)
        self.api("director", "PUT", path, {"status": "Утверждено", "price": "12.34"})
        approved = snapshot()
        self.api("director", "PUT", path, {"status": "Утверждено"})
        self.assertEqual(snapshot(), approved)
        self.assertEqual(self.sql("SELECT count(*) FROM work_journal WHERE company_id=2 AND unexpected_work_id=%s", (change,)), [(1,)])

    def test_site_confirmation_does_not_publish_or_freeze_price(self):
        f = self.fixture
        for role in ("сметчик", "главный_инженер"):
            if role not in f["users"]:
                self.add_role(role)
        self.api("главный_инженер","GET","/interim-acts",expected=403)
        for person in ("foreman", "главный_инженер"):
            work = self.api("foreman","POST","/unexpected-works",dict(
                projectName=f["project"], projectId=f["projectId"], workPackage=f["workPackage"],
                description="Подтверждение объёма " + person,quantity=2))
            path = f"/unexpected-works/{work['id']}"
            self.api(person,"PUT",path,{"status":"Ожидает согласования"},expected=409)
            for _ in range(2):
                self.assertTrue(self.api(person,"PUT",path,{"action":"confirm_site"})["siteConfirmed"])
            rows = self.api("сметчик","GET","/unexpected-works")
            row = next(x for x in rows if x["id"] == work["id"])
            self.assertTrue(row["siteConfirmed"])
            self.assertFalse(row.get("approvedAt"))
            self.assertEqual([(1,)],self.sql("SELECT count(*) FROM audit_log WHERE company_id=2 AND project_id=%s AND entity_id=%s AND action='site_confirm'",(f["projectId"],work["id"])))
            self.api("сметчик","PUT",path,{"price":71})
            self.assertEqual([(142, None)],self.sql("SELECT total,approved_at FROM unexpected_works WHERE id=%s",(work["id"],)))

    def test_foreman_unexpected_responses_contain_no_prices(self):
        f = self.fixture
        created = self.api("foreman","POST","/unexpected-works",dict(
            projectName=f["project"], projectId=f["projectId"], workPackage=f["workPackage"],
            description="Проба без расценки",quantity=2))
        self.assertEqual(set(created), {"id","ok"})
        self.api("foreman","POST",f"/unexpected-works/{created['id']}/ai-estimate", expected=403)
        path = f"/unexpected-works/{created['id']}"
        self.api("director","PUT",path,{"price":71})
        updated = self.api("foreman","PUT",path,dict(status="Утверждено"))
        self.assertTrue(updated["ok"])
        self.assertLessEqual(set(updated), {"ok","journalId","awaitingCustomer"})

    def test_supplement_history_and_approval_rollback(self):
        f = self.fixture
        change = self.api("director", "POST", "/unexpected-works", {
            "projectName": f["project"], "projectId": f["projectId"],
            "description": "Пробная работа", "quantity": 2,
        })["id"]
        path = f"/unexpected-works/{change}"

        def history():
            return self.sql("""SELECT action,company_id,project_id,user_id FROM audit_log
                WHERE entity_type='unexpected_work' AND entity_id=%s ORDER BY id""", (change,))

        owner = (2, f["projectId"], f["users"]["director"]["id"])
        self.assertEqual(history(), [("create", *owner)])
        self.api("director", "PUT", path, {"price": "5.01"})
        self.assertEqual(history()[-1], ("price_change", *owner))
        original = self.sql("SELECT * FROM unexpected_works WHERE id=%s", (change,))
        self.sql(f"""ALTER TABLE work_journal ADD CONSTRAINT test_failed_auto_journal
                      CHECK (unexpected_work_id IS DISTINCT FROM {int(change)})""")
        try:
            self.api("director", "PUT", path, {"status": "Утверждено", "price": 6}, expected=409)
            self.assertEqual(self.sql("SELECT * FROM unexpected_works WHERE id=%s", (change,)), original)
            self.assertEqual(len(history()), 2)
        finally:
            self.sql("ALTER TABLE work_journal DROP CONSTRAINT test_failed_auto_journal")
        self.api("director", "PUT", path, {"status": "Утверждено"})
        self.api("director", "PUT", path, {"status": "Утверждено"})
        self.assertEqual(history(), [(key, *owner) for key in ("create", "price_change", "status_change")])

    def test_cancel_only_by_director_with_reason_and_no_number_reuse(self):
        f = self.fixture

        def approve():
            change = self.api("director", "POST", "/unexpected-works", {
                "projectName": f["project"], "projectId": f["projectId"],
                "description": "Тест отмены", "quantity": 1,
            })["id"]
            self.api("director", "PUT", f"/unexpected-works/{change}",
                     {"status": "Утверждено отдельной допработой", "price": 20})
            return change, self.sql("SELECT agreement_number FROM unexpected_works WHERE id=%s", (change,))[0][0]

        row, number = approve()
        path = f"/unexpected-works/{row}"
        cancel = {"status": "Аннулировано", "reason": "Повторное внесение"}
        self.api("foreman", "PUT", path, cancel, expected=403)
        self.api("director", "DELETE", path, expected=409)
        self.api("director", "PUT", path, {**cancel, "reason": " "}, expected=400)
        self.assertEqual(self.sql("SELECT status FROM work_journal WHERE unexpected_work_id=%s", (row,)),
                         [("На проверке",)])
        for _ in range(2):
            self.api("director", "PUT", path, cancel)
        self.assertEqual(self.sql("SELECT status,agreement_number FROM unexpected_works WHERE id=%s", (row,)),
                         [("Аннулировано", number)])
        self.assertEqual(self.sql("SELECT status FROM work_journal WHERE unexpected_work_id=%s", (row,)),
                         [("Аннулировано",)])
        events = self.sql("""SELECT description FROM audit_log WHERE company_id=2 AND project_id=%s
                           AND action='cancel' AND entity_type='unexpected_work' AND entity_id=%s""",
                          (f["projectId"], row))
        self.assertEqual(len(events), 1)
        self.assertIn(cancel["reason"], events[0][0])
        other, new_number = approve()
        self.assertGreater(new_number, number)
        act = self.sql("""INSERT INTO interim_acts(company_id,project,status,total_amount,work_journal_ids)
                         SELECT 2,%s,'Подписан',20,json_build_array(id)::text FROM work_journal
                         WHERE unexpected_work_id=%s RETURNING id""", (f["project"], other))[0][0]
        blocked = self.api("director", "PUT", f"/unexpected-works/{other}", cancel, expected=409)
        self.assertIn("включена в акт", blocked["detail"])
        self.sql("UPDATE interim_acts SET status='Аннулирован' WHERE id=%s", (act,))
        self.sql("UPDATE work_journal SET status='Подтверждено' WHERE unexpected_work_id=%s", (other,))
        self.api("director", "PUT", f"/unexpected-works/{other}", cancel, expected=409)
        self.assertEqual(self.sql("SELECT status FROM unexpected_works WHERE id=%s", (other,)),
                         [("Утверждено отдельной допработой",)])

    def test_partial_signed_contract(self):
        f = self.fixture
        cid = self.sql("""INSERT INTO brigade_contracts(company_id,project_id,project_name,brigade_name,pricelist_id,status)
            VALUES(2,%s,%s,'Team',%s,'Подписан') RETURNING id""", (f['projectId'], f['project'], self.pl))[0][0]
        path = f'/brigade-contracts/{cid}'
        self.api('director', 'PUT', path, {'notes': 'note'})
        self.assertEqual(self.sql("SELECT status,brigade_name,pricelist_id FROM brigade_contracts WHERE id=%s", (cid,)),
                         [('Подписан','Team',self.pl)])
        self.api('director', 'PUT', path, {'pricelistId': None}, expected=409)
        self.api('director', 'PUT', path, {'totalAmount': 'NaN'}, expected=400)

    def test_stable_supplement_number(self):
        f = self.fixture
        ids = self.sql("""INSERT INTO unexpected_works(company_id,project_id,project_name,description,quantity,status)
            SELECT 2,%s,%s,'Entry ' || n,1,'Ожидает согласования' FROM generate_series(1,2) n RETURNING id""",
            (f["projectId"], f["project"]))
        for (row,) in ids:
            path = f'/unexpected-works/{row}'
            self.api('director', 'PUT', path, {'status': 'invalid'}, expected=400)
            self.api('director', 'PUT', path, {'price': 5})
            self.api('foreman', 'PUT', path, {'status': 'Утверждено', 'approvedAt': 'invalid'})
            self.api('director', 'PUT', path, {'status': 'Утверждено', 'price': 'NaN'}, expected=400)
        numbers = self.sql("SELECT agreement_number FROM unexpected_works WHERE id IN (%s,%s) ORDER BY id",
                           (ids[0][0], ids[1][0]))
        self.assertEqual(numbers[0][0] + 1, numbers[1][0])
        self.sql("UPDATE unexpected_works SET status='Аннулировано' WHERE id=%s", ids[0])
        self.assertEqual(self.sql("SELECT agreement_number FROM unexpected_works WHERE id=%s", ids[1]), [numbers[1]])

    def test_staff_card_is_bound_in_selected_company_only(self):
        from ..account_registration.routes import invitation_staff
        self.sql("ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN NOT NULL DEFAULT FALSE")
        email = "worker@local.invalid"
        self.sql("INSERT INTO staff(company_id,name,email_work) VALUES (3,'Different',%s)", (email,))
        conn = self.main.get_db()
        self.addCleanup(conn.close)
        conn.autocommit = False
        with conn.cursor(cursor_factory=self.main.psycopg2.extras.RealDictCursor) as cur:
            sid = invitation_staff(cur, 2, email, 'Worker', 'мастер')
            self.assertEqual(sid, invitation_staff(cur, 2, email, 'Worker', 'мастер'))
            cur.execute("SELECT company_id,company_scope_verified FROM staff WHERE id=%s", (sid,))
            self.assertEqual(dict(cur.fetchone()), dict(company_id=2, company_scope_verified=True))
            cur.execute("UPDATE staff SET company_scope_verified=FALSE WHERE id=%s", (sid,))
            from fastapi import HTTPException
            with self.assertRaises(HTTPException) as denied:
                invitation_staff(cur, 2, email, 'Worker', 'мастер')
            self.assertEqual(denied.exception.status_code, 409)
        conn.rollback()

    def test_staff_profile_does_not_include_namesake_from_another_company(self):
        project = self.fixture["project"]
        self.sql("ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN DEFAULT FALSE")
        self.sql("ALTER TABLE tb_journal ADD COLUMN IF NOT EXISTS project_id integer, ADD COLUMN IF NOT EXISTS company_id integer")
        sid = self.sql("INSERT INTO staff(company_scope_verified,company_id,name,project) VALUES (true,2,'WorkerZ',%s) RETURNING id", (project,))[0][0]
        self.sql("""INSERT INTO work_journal(company_id,project,master_name,description)
                    VALUES (3,%s,'WorkerZ','ForeignWork'),(2,%s,'WorkerZ','LocalWork')""", (project, project))
        profile = self.api("director", "GET", f"/staff/{sid}/profile")
        self.assertIn("LocalWork", str(profile))
        self.assertNotIn("ForeignWork", str(profile))

    def test_manual_ownership(self):
        from scripts.review_december import pending, assign
        conn = self.main.get_db()
        self.addCleanup(conn.close)
        conn.autocommit = False
        with conn.cursor() as cur:
            director = self.fixture["users"]["director"]["id"]
            with self.assertRaises(PermissionError):
                pending(cur, director)
            cur.execute("UPDATE users SET role='system_owner' WHERE id=%s", (director,))
            items = pending(cur, director)
            key = next(row[1] for row in items if row[0]=='pricelists' and row[2]=='Unassigned')
            self.assertNotIn("Unassigned", str(self.api("stranger","GET","/pricelists")))
            assign(cur, director, "pricelists", key, 2, "Подтверждение владельца")
            self.assertFalse(any(row[:2]==('pricelists',key) for row in pending(cur, director)))
            with self.assertRaises(ValueError):
                assign(cur, director, "pricelists", key, 3, "Повтор")
            cur.execute("UPDATE users SET role='директор' WHERE id=%s", (director,))
        conn.commit()
        self.assertIn("Unassigned", str(self.api("director","GET","/pricelists")))
        self.assertNotIn("Unassigned", str(self.api("stranger","GET","/pricelists")))
        self.assertEqual(self.sql("SELECT company_id FROM audit_log WHERE action='assign_legacy_owner' AND entity_id=%s",(key,)),[(2,)])

    def test_legacy_supplements(self):
        from importlib import import_module
        migration = import_module('migrations.versions.0147_project_agreements')
        project = self.sql("INSERT INTO projects(name,company_id) VALUES ('Archive',2) RETURNING id")[0][0]
        for n,status in enumerate(('Утверждено','Аннулировано','Утверждено отдельной допработой','Утверждено','Включено в новую смету')):
            self.sql("""INSERT INTO unexpected_works(company_id,project_id,project_name,description,quantity,status,approved_at)
                        VALUES (2,%s,'Archive','Document',1,%s,%s)""",(project,status,f'2026-01-0{5-n}'))
        with patch.object(migration.op,'execute',self.sql):
            migration.upgrade()
            migration.upgrade()
        self.assertEqual(self.sql("SELECT agreement_number FROM unexpected_works WHERE project_id=%s ORDER BY id",(project,)),
                         [(1,), (None,), (2,), (3,), (None,)])

    def test_director_closes_signed_contract(self):
        f = self.fixture
        for status in ('Завершён','Расторгнут'):
            with self.subTest(status=status):
                cid = self.sql("""INSERT INTO brigade_contracts(company_id,project_id,project_name,brigade_name,pricelist_id,status)
                    VALUES(2,%s,%s,'Team',%s,'Подписан') RETURNING id""", (f['projectId'],f['project'],self.pl))[0][0]
                path = f'/brigade-contracts/{cid}'
                data = {'status':status,'reason':'Решение сторон'}
                self.api('foreman','PUT',path,data,expected=403)
                self.api('director','PUT',path,{'status':status,'reason':' '},expected=400)
                self.api('director','PUT',path,{**data,'pricelistId':None},expected=409)
                self.api('director','PUT',path,data)
                self.api('director','PUT',path,{'status':'Черновик'},expected=409)
                self.assertEqual(self.sql("SELECT status,pricelist_id FROM brigade_contracts WHERE id=%s",(cid,)),[(status,self.pl)])
                self.assertEqual(self.sql("SELECT user_id,description FROM audit_log WHERE action='close_brigade_contract' AND entity_id=%s",(cid,)),
                                 [(f['users']['director']['id'],status+' — Решение сторон')])

    def test_selected_company_dependencies_reject_unrelated_headers(self):
        import json
        from pathlib import Path
        routes = json.loads((Path(__file__).resolve().parents[3] / 'docs/route-access-inventory.json').read_text())['routes']
        selected = [r for r in routes if any(d['callable'] in ('company_scoped_user', 'participant_or_company_user')
                                               for d in r['dependencies'])]
        self.assertGreaterEqual(len(selected), 25)
        import re
        token = self.main.create_auth_token(self.fixture['users']['stranger'], two_factor_passed=True)
        for r in selected:
            path = re.sub(r'{[^}]+}', str(self.pl), r['path'])
            for method in r['methods']:
                with self.subTest(method=method, path=path):
                    response = self.client.request(method, path, json={},
                        headers={'Authorization': 'Bearer ' + token, 'X-Company-Id': '2'})
                    self.assertIn(response.status_code, (403, 404))
                    self.assertNotIn('Hidden', response.text)

    def test_access_cache_is_scoped_to_request_and_company(self):
        from unittest.mock import patch
        actor = {'companyId': 2, 'role': 'директор'}
        name = self.fixture['project']
        cache = self.main._project_names_cache
        for _ in range(2):
            token = cache.set({})
            try:
                with patch.object(self.main, 'get_db', wraps=self.main.get_db) as connect:
                    self.assertTrue(self.main.has_project_access(actor, name))
                    self.assertFalse(self.main.has_project_access(actor, 'Unknown project'))
                    self.assertFalse(self.main.has_project_access(dict(actor, companyId=999999), name))
                    self.assertEqual(connect.call_count, 2)
            finally:
                cache.reset(token)

    def test_concurrent_export_checks_leave_table_writable(self):
        from ..company_data_export.schema import ensure_company_data_export_schema
        with self.main.get_db() as first, self.main.get_db() as second:
            first.autocommit = second.autocommit = False
            with first.cursor() as a, second.cursor() as b:
                ensure_company_data_export_schema(a)
                first.commit()
                a.execute("SET LOCAL lock_timeout='2s'")
                b.execute("SET LOCAL lock_timeout='2s'")
                ensure_company_data_export_schema(a)
                ensure_company_data_export_schema(b)
                a.execute("INSERT INTO company_data_exports(company_id) VALUES (2)")
                b.execute("INSERT INTO company_data_exports(company_id) VALUES (2)")
                first.rollback()
                second.rollback()

    def test_duplicate_projects_stop_migration(self):
        from importlib import import_module
        migration = import_module("migrations.versions.0147_project_agreements")
        with self.main.get_db() as conn, conn.cursor() as cur:
            conn.autocommit = False
            cur.execute('CREATE TEMP TABLE projects(company_id int,name text)')
            cur.execute("INSERT INTO projects VALUES(1,'Duplicate'),(1,'Duplicate')")
            with patch.object(migration.op, 'execute', cur.execute):
                with self.assertRaisesRegex(Exception, 'Duplicate project names'):
                    migration.upgrade()
            conn.rollback()

    def test_storekeeper_quantities_and_company_receipts_without_money(self):
        import json
        from copy import deepcopy
        users = self.fixture["users"]
        actor = users["accountant"]["id"]
        self.sql("UPDATE users SET role='кладовщик' WHERE id=%s", (actor,))
        self.sql("UPDATE user_company_roles SET role='кладовщик' WHERE user_id=%s", (actor,))
        backup = deepcopy(users["accountant"])
        users["accountant"]["role"] = 'кладовщик'
        try:
            self.sql("INSERT INTO tools(name,company_id,owner_scope) VALUES('Tool',2,'company')")
            self.sql("INSERT INTO materials(name,company_id,quantity,project) VALUES('Item',2,1,%s)",(self.fixture['project'],))
            self.sql("INSERT INTO warehouse_main(name,company_id,quantity) VALUES('Item',2,1)")
            line = {'name':'Item','quantity':1,'price':None,'total':None,'estimateControl':{'planPrice':None}}
            self.sql("INSERT INTO warehouse_invoices(company_id,number,project,location,items) VALUES(2,'Main','','Основной склад',%s)",(json.dumps([line]),))
            for path, field, value in (('/warehouse-invoices','number','Main'), ('/tools','name','Tool'),
                                       ('/materials','name','Item'), ('/warehouse-main','name','Item')):
                with self.subTest(path=path):
                    rows = self.api("accountant","GET",path)
                    row = next((r for r in rows if r.get(field)==value),None)
                    self.assertIsNotNone(row)
                    self.assertNotRegex(json.dumps(row), r'(?i)"[^"]*(?:price|cost|totalBase|totalVat|totalWithVat|paidAmount|^total)[^"]*":')
                    if path == '/warehouse-invoices':
                        self.assertEqual(row['items'][0]['quantity'],1)
                        self.assertNotIn('total',row['items'][0])
            self.api("accountant","GET","/material-price-history?material=Item",expected=403)
        finally:
            users["accountant"] = backup
            self.sql("UPDATE users SET role='бухгалтер' WHERE id=%s",(actor,))
            self.sql("UPDATE user_company_roles SET role='бухгалтер' WHERE user_id=%s",(actor,))

    def test_manual_estimate_numbers_create_and_edit(self):
        import json
        payload = dict(projectId=self.fixture['projectId'], companyId=2, status='Черновик',name='Расчёт')
        def rows(qty, price):
            return [{'name':'Раздел','items':[dict(name='Позиция',type='work',unit='м',quantity=qty,priceWork=price)]}]
        for q, p in [(-1,-1), ('2,5',-1), (0,'333,33'), ('abc',None)]:
            with self.subTest(quantity=q, price=p):
                self.api('director','POST','/estimates',dict(payload,sections=rows(q,p)),expected=400)
        result = self.api('director','POST','/estimates',dict(payload,sections=rows('2,5','333,33')))
        key = result['id']
        before = self.sql("SELECT sections_json,revision FROM estimates WHERE id=%s",(key,))
        self.assertEqual(json.loads(before[0][0]), rows(2.5,333.33))
        self.api('director','PUT',f'/estimates/{key}',dict(payload,sections=rows(-1,-1),expectedRevision=before[0][1]),expected=400)
        self.assertEqual(self.sql("SELECT sections_json,revision FROM estimates WHERE id=%s",(key,)),before)

    def test_crm_detail_and_audit_after_create(self):
        for table in ('crm_lead_documents','crm_lead_tasks','crm_leads'):
            self.sql(f'ALTER TABLE {table} ADD COLUMN IF NOT EXISTS company_id int, ADD COLUMN IF NOT EXISTS project_id int')
        path = f'/crm/leads/{self.lead}'
        self.api('stranger','GET',path+'/details',expected=404)
        task = self.api('director','POST',path+'/tasks',{'title':'Тестовый звонок'})
        detail = self.api('director','GET',path+'/details')
        self.assertEqual(detail['lead']['openTasksCount'],1)
        self.assertEqual([row['id'] for row in detail['tasks']],[task['id']])
        self.assertEqual(self.sql("SELECT company_id FROM audit_log WHERE entity_type='crm_lead_task' AND entity_id=%s",(task['id'],)),[(2,)])

    def test_project_summary_from_confirmed_work_and_active_customer_estimate(self):
        self.sql("""ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_id INTEGER,
                  ADD COLUMN IF NOT EXISTS archived BOOLEAN DEFAULT FALSE, ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP,
                  ADD COLUMN IF NOT EXISTS floors INT, ADD COLUMN IF NOT EXISTS liters TEXT,
                  ADD COLUMN IF NOT EXISTS warranty_start_date DATE, ADD COLUMN IF NOT EXISTS warranty_end_date DATE,
                  ADD COLUMN IF NOT EXISTS warranty_contact TEXT, ADD COLUMN IF NOT EXISTS address TEXT""")
        import json
        project_id = self.sql("INSERT INTO projects(name,company_id,budget) VALUES('Секция расчётов',2,0) RETURNING id")[0][0]
        rows = [{'name':'Работа','items':[{'name':'Задание','quantity':2.5,'priceWork':333.33,'workKey':'line'}]}]
        for kind, status in (('Материалы','Активная'), ('Заказчик','Черновик'), ('Заказчик','Активная')):
            estimate = self.sql("""INSERT INTO estimates (company_id,project_id,project_name,sections_json,smeta_type,status)
                                   VALUES(2,%s,'Секция расчётов',%s,%s,%s) RETURNING id""",
                                (project_id, json.dumps(rows), kind, status))[0][0]
        for status in ('На проверке', 'Подтверждено'):
            self.sql("""INSERT INTO work_journal(company_id,project_id,project,estimate_id,estimate_item_key,quantity,status)
                         VALUES(2,%s,'Секция расчётов',%s,'line',1.25,%s)""",(project_id,estimate,status))
        def summary(user):
            projects = self.api(user, 'GET', '/projects')
            return next(row for row in projects if row['id']==project_id).get('estimateSummary')
        result = summary('director')
        self.assertIsNotNone(result)
        self.assertEqual((result['plan'],result['budget'],result['percent']), (833.33,833.33,50))
        self.assertEqual(summary('accountant'),result)
        for role in ('технадзор','стройконтроль','менеджер_crm'):
            if role not in self.fixture['users']:
                self.add_role(role)
            self.sql("UPDATE user_company_roles SET assigned_projects=%s WHERE user_id=%s AND company_id=2",
                (json.dumps(['Секция расчётов']), self.fixture['users'][role]['id']))
            with self.subTest(role=role):
                rows=self.api(role,'GET','/projects')
                for project in rows:
                    self.assertTrue({'budget','expenses','signedActSummary'}.isdisjoint(project))
                if role=='технадзор':
                    self.assertEqual(summary(role),{'source':'confirmed','percent':50})
        self.sql("UPDATE user_company_roles SET assigned_projects=%s WHERE user_id=%s AND company_id=2",
                 (json.dumps([self.fixture['project']]),self.fixture['users']['стройконтроль']['id']))
        self.add_role('заказчик')
        uid = self.fixture['users']['заказчик']['id']
        self.sql("UPDATE user_company_roles SET assigned_projects=%s WHERE user_id=%s AND company_id=2",
                 (json.dumps(['Секция расчётов']), uid))
        self.assertEqual(summary('заказчик'),result)
        self.assertNotIn(project_id, [row['id'] for row in self.api('stranger','GET','/projects')])
        self.sql("UPDATE projects SET budget=%s WHERE id=%s",(333.33,project_id))
        self.assertEqual(summary('director')['budget'],333.33)
        self.assertEqual(summary('заказчик'),summary('director'))
        # Confirmed work is independent of the cash receipt and signed act totals.
        rows=[dict(name='Работы',items=[
            dict(name='Первый этап',quantity=1,priceWork=122911.93,workKey='line'),
            dict(name='Второй этап',quantity=1,priceWork=2458793.30,workKey='later')])]
        self.sql("UPDATE estimates SET sections_json=%s WHERE id=%s",(json.dumps(rows),estimate))
        self.sql("UPDATE work_journal SET quantity=1 WHERE estimate_id=%s",(estimate,))
        result=summary('accountant')
        self.assertEqual((result['done'],result['percent']),(122911.93,5))
        self.assertEqual(summary('технадзор'),{'source':'confirmed','percent':5})

    def test_partial_delivery_against_repeated_request_lines(self):
        from fastapi import HTTPException
        from ..supply_requests import estimate_control as control

        f = self.fixture
        db = self.main.get_db()
        self.addCleanup(db.close)
        db.autocommit = False
        owner = dict(companyId=2, id=f['projectId'], name=f['project'])
        name, unit, package = 'Тестовый лист 732', 'шт', f['workPackage']

        def line(qty, **changes):
            return {**dict(materialName=name, unit=unit, workPackage=package, quantity=qty), **changes}

        with db.cursor() as cur:
            try:
                sections = [{'name': 'Монтаж', 'items': [
                    dict(name=name, unit=unit, itemType='material', quantity=12, priceMaterial=20),
                ]}]
                cur.execute("UPDATE estimates SET sections_json=%s WHERE company_id=2 AND id=%s",
                            (json.dumps(sections), f['estimateId']))
                cur.execute("""INSERT INTO materials(company_id,project,work_package,name,unit,quantity)
                            VALUES(2,%s,%s,%s,%s,4)""", (owner['name'], package, name, unit))

                # Same material, different package. Only the chosen package funds the order.
                sections[0]['items'][0]['quantity'] = 27
                cur.execute("""INSERT INTO estimates(company_id,project_id,project_name,name,version,sections_json,
                            status,is_template,smeta_type,work_package)
                            VALUES(2,%s,%s,'Ceiling','1',%s,'Активная',FALSE,'Заказчик','Потолок')""",
                            (owner['id'], owner['name'], json.dumps(sections)))

                def order(lines, status):
                    # This shared fixture predates migration 0081. Resolve the
                    # exact project using its ID and company in both checks below.
                    cur.execute("""INSERT INTO supply_requests(company_id,project,work_package,
                                material_name,unit,quantity,status,items_json)
                                VALUES(2,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                                (owner['name'], package, name, unit, sum(x['quantity'] for x in lines),
                                 status, json.dumps(lines)))
                    return cur.fetchone()[0]

                def balance(exclude=None):
                    result = control._supply_material_estimate_control(
                        cur, owner, name, unit, package, exclude_request_id=exclude)
                    return tuple(result[k] for k in ('plannedQty', 'stockQty', 'requestedQty', 'remainingQty'))

                first = order([line(6), line(4), line(1, unit='м')], 'Частично поставлено')
                for company, status, qty in [(2, 'Принято', 1.5), (2, 'Принято', 2.5),
                                             (2, 'Отменена', 5), (3, 'Принято', 4)]:
                    cur.execute("""INSERT INTO supply_deliveries(company_id, request_id, project, work_package,
                                material_name, unit, received_quantity, status)
                                VALUES(%s,%s,%s,%s,%s,%s,%s,%s)""",
                                (company, first, owner['name'], package, name, unit, qty, status))
                self.assertEqual(balance(), (12, 4, 6, 2))
                self.assertEqual(balance(first), (12, 4, 0, 8))
                other = control._supply_material_estimate_control(cur, owner, name, unit, 'Потолок')
                self.assertEqual((other['plannedQty'], other['requestedQty']), (27, 0))

                def check(*quantities):
                    rows = control._attach_supply_estimate_control(
                        cur, owner['name'], [line(q) for q in quantities], company_id=2, project_id=owner['id'])
                    control._enforce_supply_estimate_control(rows)
                    return [r['estimateControl']['remainingAfterRequest'] for r in rows]

                self.assertEqual(check(1.25, 0.75), [0, 0])
                with self.assertRaises(HTTPException) as denied:
                    check(1.5, 1.5)
                self.assertEqual(denied.exception.status_code, 400)
                self.assertIn('запрошено 3 шт', denied.exception.detail)
                second = order([line(2)], 'Новая')
                self.assertEqual(balance(), (12, 4, 8, 0))
                cur.execute("UPDATE supply_requests SET status='Отменена' WHERE id=%s", (second,))
                self.assertEqual(balance(), (12, 4, 6, 2))
            finally:
                db.rollback()

    def test_material_options_only_active_package_with_exact_unit(self):
        import json
        f = self.fixture
        path = f"/supply-requests/material-options?companyId=2&projectId={f['projectId']}"
        self.sql("INSERT INTO warehouse_main(name,unit,company_id,quantity) VALUES(%s,'шт',2,3),(%s,'м',2,4),(%s,'шт',3,5)",
                 (f['materialName'],)*3)
        rows = json.dumps([{'items':[{'type':'material','name':'Скрытая строка','unit':'шт','quantity':1}]}])
        self.sql("""INSERT INTO estimates (company_id,project_id,project_name,sections_json,smeta_type,status,work_package)
                    VALUES(2,%s,%s,%s,'Материалы','Черновик',%s)""",
                 (f['projectId'], f['project'], rows, f['workPackage']))
        result = self.api('foreman','GET', path)
        self.assertEqual(result, [dict(materialName=f['materialName'], unit='шт', workPackage=f['workPackage'], available=3)])
        self.api('stranger','GET',path.replace('companyId=2','companyId=3'),expected=404)

    def test_closed_assignment_archive_preserves_decision_and_is_scoped(self):
        task_id = self.sql("""INSERT INTO ai_tasks(owner_scope,company_id,project_id,project_name,
                                 title,assigned_role,status,closed_by)
                            VALUES('company',2,%s,%s,'Осмотр','прораб','Отклонено','Автор')
                            RETURNING id""", (self.fixture['projectId'], self.fixture['project']))[0][0]
        path = f"/ai-tasks/{task_id}/close"
        self.api('stranger','POST',path,{'archive':True},expected=404)
        result = self.api('director','POST',path,{'archive':True})['task']
        self.assertTrue(result['archivedAt'])
        self.assertEqual((result['status'], result['closedBy']), ('Отклонено','Автор'))
        self.api('director','POST',path,{'status':'Закрыто'},expected=409)
        self.api('director','PUT',f'/ai-tasks/{task_id}',{'status':'Новое'},expected=409)

    def test_audit_day_starts_at_moscow_midnight(self):
        self.sql("""INSERT INTO audit_log(owner_scope,company_id,action,created_at)
            VALUES ('company',2,'test_midnight','2026-11-30 20:59:59'),
                   ('company',2,'test_midnight','2026-11-30 21:00:00'),
                   ('company',2,'test_midnight','2026-12-01 21:00:00')""")
        rows = self.api('director','GET','/audit-log?action=test_midnight&date_from=2026-12-01&date_to=2026-12-01')
        self.assertEqual([row['createdAt'] for row in rows], ['2026-11-30T21:00:00Z'])

    def test_failed_company_card_update_rolls_back_requisites(self):
        from fastapi import HTTPException
        from ..company_requisites import routes
        def fail_after_write(cur, company, payload):
            cur.execute("SELECT full_name FROM company_requisites WHERE company_id=%s", (company,))
            self.assertEqual(cur.fetchone()['full_name'], 'Проверка отката')
            raise HTTPException(409, 'Ошибка обновления карточки')
        before = self.sql('SELECT * FROM company_requisites WHERE company_id=2')
        with patch.object(routes,'mirror_company_identity',fail_after_write):
            self.api('director','POST','/company-requisites',{'fullName':'Проверка отката'},expected=409)
        self.assertEqual(self.sql('SELECT * FROM company_requisites WHERE company_id=2'),before)

    def test_chief_reads_assigned_projects_without_taking_others_tasks(self):
        f = self.fixture
        uid = self.sql("""INSERT INTO users(name,email,password,role,company_id,active,assigned_projects)
            SELECT 'Инженер','chief@project.invalid',password,'главный_инженер',2,true,assigned_projects
            FROM users WHERE id=%s RETURNING id""",(f['users']['foreman']['id'],))[0][0]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,role,platform_account_id,active,is_default,assigned_projects)
            SELECT %s,2,'главный_инженер',1,true,true,assigned_projects FROM user_company_roles
            WHERE user_id=%s AND company_id=2""",(uid,f['users']['foreman']['id']))
        f['users']['chief'] = dict(f['users']['foreman'],id=uid,role='главный_инженер',name='Инженер',email='chief@project.invalid')
        other = self.sql("INSERT INTO projects(name,company_id) VALUES ('Другой участок',2) RETURNING id")[0][0]
        def create(project, role):
            return self.sql("""INSERT INTO ai_tasks(company_id,owner_scope,project_id,project_name,title,status,assigned_role)
                SELECT 2,'company',id,name,'Осмотр','Новое',%s FROM projects WHERE id=%s RETURNING id""",(role,project))[0][0]
        self.sql("UPDATE user_company_roles SET assigned_projects=%s WHERE user_id=%s AND company_id=2", (json.dumps([f['project'], 'Старое имя']),uid))
        visible = create(f['projectId'],'мастер')
        hidden = create(other,'мастер')
        direct = create(other,'главный_инженер')
        rows = {r['id'] for r in self.api('chief','GET','/assignments')}
        self.assertIn(visible,rows)
        self.assertIn(direct,rows)
        self.assertNotIn(hidden,rows)
        mine = {r['id'] for r in self.api('chief','GET','/assignments?assigned_only=true')}
        self.assertIn(direct,mine)
        self.assertNotIn(visible,mine)
        self.api('chief','GET',f'/ai-tasks/{visible}/reports')
        self.api('chief','GET',f'/ai-tasks/{hidden}/reports',expected=403)
        self.api('chief','POST',f'/ai-tasks/{visible}/accept',{},expected=403)

    def ensure_act_table(self):
        self.sql("""CREATE TABLE IF NOT EXISTS hidden_works_acts(
            id serial primary key, company_id int, project_name text, estimate_id int, act_number text,
            work_name text, section_name text, brigade text, quantity numeric, unit text,
            price_per_unit numeric, total numeric, work_date text, status text,
            signed_customer text, signed_supervisor text, signed_contractor text, signed_subcontractor text,
            signed_customer_at text, signed_supervisor_at text, signed_contractor_at text, signed_subcontractor_at text,
            conclusion text, comments text, materials_used text, project_docs text,
            photos text, certificates text, city text, ai_filled bool, paid_status text, paid_amount numeric,
            paid_at text, paid_by text, paid_note text, work_journal_id int, work_package text, created_at timestamp)""")

    def test_foreman_cannot_read_hidden_act_prices(self):
        f = self.fixture
        self.ensure_act_table()
        key = self.sql("""INSERT INTO hidden_works_acts(company_id,project_name,work_package,work_name,
            quantity,price_per_unit,total,paid_amount,paid_note)
            VALUES (2,%s,%s,'Проверка акта',2,70,140,100,'Оплачено 100') RETURNING id""",
            (f['project'],f['workPackage']))[0][0]
        def get(role):
            return next(r for r in self.api(role,'GET','/hidden-works-acts') if r['id']==key)
        self.assertEqual(get('director')['total'],140)
        self.add_role('стройконтроль')
        self.assertFalse(set(get('стройконтроль')) & {'total','pricePerUnit','paidAmount','paidNote'})
        self.api('стройконтроль','PUT',f'/hidden-works-acts/{key}',{'comments':'x'},expected=403)
        row = get('foreman')
        self.assertEqual(row['quantity'],2)
        self.assertTrue(set(row).isdisjoint(('pricePerUnit','total','paidAmount','paidNote')))

        version = self.sql("""INSERT INTO document_versions(document_type,document_id,version_label,
                    snapshot_json,changed_by,change_reason)
                SELECT 'hidden_works_act',id,'v1',row_to_json(h)::text,'Сотрудник','Сумма 140'
                  FROM hidden_works_acts h WHERE id=%s RETURNING id""", (key,))[0][0]
        path = f'/document-versions/{version}'
        self.assertEqual(self.api('director','GET',path)['snapshot']['total'],140)
        for role in ('foreman','стройконтроль'):
            detail=self.api(role,'GET',path)
            self.assertEqual(detail['snapshot']['work_name'],'Проверка акта')
            self.assertTrue(set(detail['snapshot']).isdisjoint(('price_per_unit','total','paid_amount','paid_note')))
            self.assertNotIn('140',detail['changeReason'])

    def test_manual_hidden_act_uses_one_confirmed_journal_without_prices_or_duplicates(self):
        f = self.fixture
        self.ensure_act_table()
        if 'стройконтроль' not in f['users']:
            self.add_role('стройконтроль')
        def entry(company, state):
            return self.sql("""INSERT INTO work_journal(company_id,project_id,project,description,unit,quantity,
                    status,customer_price_per_unit,customer_total,work_package,date)
                VALUES(%s,%s,%s,'Участок испытаний','м',2,%s,42,84,%s,'2026-12-12') RETURNING id""",
                (company, f['projectId'], f['project'], state, f['workPackage']))[0][0]
        path = '/hidden-works-acts'
        journal = entry(2,'Подтверждено')
        payload = dict(projectId=f['projectId'],workJournalId=journal)
        self.api('стройконтроль','POST',path,payload,expected=403)
        self.api('stranger','POST',path,payload,expected=404)
        self.api('foreman','POST',path,dict(payload,total=1),expected=422)
        self.api('foreman','POST',path,dict(payload,workJournalId=entry(2,'На проверке')),expected=409)
        self.api('foreman','POST',path,dict(payload,workJournalId=entry(3,'Подтверждено')),expected=404)
        saved=self.api('foreman','POST',path,payload)
        self.assertEqual(set(saved),{'ok','id','actNumber'})
        self.api('director','POST',path,payload,expected=409)
        row=next(r for r in self.api('foreman','GET',path) if r['id']==saved['id'])
        self.assertEqual((row['status'],row['workJournalId'],row['quantity']),('Черновик',journal,2))
        self.assertEqual(row['workDate'],'2026-12-12')
        self.assertNotIn('total',row)
        self.assertEqual(self.sql("SELECT total FROM hidden_works_acts WHERE work_journal_id=%s",(journal,)),[(84,)])
        self.assertEqual(self.sql("SELECT status FROM work_journal WHERE id=%s",(journal,)),[('Подтверждено',)])

    def test_foreman_cannot_read_project_limit(self):
        self.api('foreman','GET','/unexpected-works/limit-check?project_name='+self.fixture['project'], expected=403)

    def test_director_restore_is_confirmed_and_audited_once(self):
        name = 'Возврат в работу'
        pid = self.sql("INSERT INTO projects(name,company_id,status,budget) VALUES (%s,2,'В работе',150) RETURNING id", (name,))[0][0]
        path = f"/projects/{pid}"
        self.api("director", "POST", path + "/archive", {})
        stamp = self.sql("SELECT archived_at FROM projects WHERE id=%s", (pid,))[0][0]
        body = dict(name=name, companyId=2, archivedAt=stamp.isoformat(), confirmed=True)
        self.api("director", "POST", path + "/restore", dict(body, confirmed=False), expected=422)
        self.api("зам_директора", "POST", path + "/restore", body, expected=403)
        self.api("director", "POST", path + "/restore", dict(body, archivedAt=None), expected=409)
        self.api("director", "POST", path + "/restore", body)
        self.api("director", "POST", path + "/restore", body, expected=409)
        self.assertEqual(self.sql('SELECT status,archived,archived_at,budget FROM projects WHERE id=%s', (pid,)),
                         [('В работе',False,None,150)])
        self.assertEqual(self.sql("SELECT user_role,company_id,project_id FROM audit_log "
                                  "WHERE action='restore' AND entity_type='project' AND entity_id=%s",(pid,)),
                         [('директор',2,pid)])
        self.api("director", "POST", path + "/archive", {})
        self.api("director", "POST", path + "/restore", body, expected=409)

    def test_manual_recipient_does_not_fall_back_to_another_person(self):
        employee = self.fixture['users']['foreman']
        payload = dict(title='Направить выбранному сотруднику', projectName=self.fixture['project'],
                       assignedTo=employee['name'], dueDate='2026-12-31',
                       actionPayload=json.dumps({'type':'manual_assignment'}))
        task = self.api('director','POST','/ai-tasks',payload)
        self.assertEqual((task['assignedRole'], task['assignedTo']), ('прораб', employee['name']))
        before = self.sql('SELECT count(*) FROM ai_tasks WHERE title=%s', (payload['title'],))
        for changed in (dict(assignedTo='Нет такого сотрудника', assignedRole='прораб'),
                        dict(assignedRole='директор'),
                        dict(actionPayload=json.dumps({'type':'manual_assignment','assignedUserId':-1}))):
            self.api('director','POST','/ai-tasks',{**payload, **changed},expected=409)
        self.assertEqual(before, self.sql('SELECT count(*) FROM ai_tasks WHERE title=%s', (payload['title'],)))

    def test_assignee_cannot_close_and_return_requires_a_fresh_report(self):
        name = 'Проверка поручения'
        self.sql("INSERT INTO projects(name,company_id,status) VALUES (%s,2,'В работе')", (name,))
        director = self.fixture["users"]["director"]
        task = self.api("зам_директора", "POST", "/ai-tasks", dict(
            title=name, projectName=name, assignedRole="директор", assignedTo=director["name"]))
        path = f"/ai-tasks/{task['id']}"
        self.api("director", "POST", path+"/accept", {})
        self.api("director", "POST", path+"/reports", dict(text='Сделано', taskStatus='Закрыто'), expected=422)
        self.api("director", "POST", path+"/reports", dict(text='Сделано'))
        self.api("director", "POST", path+"/close", {}, expected=403)
        self.api("director", "PUT", path, dict(status="Закрыто"), expected=409)
        self.api("зам_директора", "POST", path+"/close", dict(status='Отклонено'), expected=422)
        result = self.api("зам_директора", "POST", path+"/close", dict(status='Отклонено',text='Добавьте фото'))
        self.assertEqual(result["task"]["status"], "На доработке")
        self.assertFalse(result["task"]["closedAt"])
        self.assertEqual(result["task"]["latestReport"]["text"], "Добавьте фото")
        self.api("зам_директора", "POST", path+"/close", {}, expected=409)
        self.api("director", "POST", path+"/reports", dict(text='Дополнено'))
        self.api("зам_директора", "POST", path+"/close", dict(reportId=-1), expected=409)
        result = self.api("зам_директора", "POST", path+"/close", {})
        self.assertEqual(result["task"]["status"], "Закрыто")
        again = self.api("зам_директора", "POST", path+"/close", {})
        self.assertEqual(again["task"]["status"], "Закрыто")
        self.assertEqual(again["task"]["id"], result["task"]["id"])

    def test_archived_card_cannot_be_changed_by_an_open_editor(self):
        pid = self.sql("INSERT INTO projects(name,company_id,status,budget) VALUES ('Сохранить архив',2,'В работе',150) RETURNING id")[0][0]
        path = f"/projects/{pid}"
        self.api('director', 'PUT', path, {'budget': 160})
        self.api('director', 'POST', path + '/archive', {})
        self.api('director', 'PUT', path, {'name': 'Другой', 'budget': 50, 'archived': False}, expected=409)
        self.assertEqual(self.sql('SELECT name, budget, archived FROM projects WHERE id=%s', (pid,)),
                         [('Сохранить архив', 160, True)])

    def test_personal_assignment_uses_russian_case_and_company_scope(self):
        uid = self.fixture["users"]["foreman"]["id"]
        original = self.sql("SELECT name FROM users WHERE id=%s", (uid,))[0][0]
        other_project = self.sql("INSERT INTO projects(name,company_id) VALUES ('Отдельный',3) RETURNING id")[0][0]
        def add(company, recipient, author='Директор'):
            return self.sql("""INSERT INTO ai_tasks(company_id,owner_scope,project_id,project_name,
                title,status,assigned_role,assigned_to,created_by)
                VALUES(%s,'company',%s,%s,'Проверка','Новое','прораб',%s,%s) RETURNING id""",
                (company, self.fixture['projectId'] if company == 2 else other_project, self.fixture['project'] if company == 2 else 'Отдельный',
                 recipient, author))[0][0]
        try:
            self.sql("UPDATE users SET name='Пётр КОРОЛЁВ' WHERE id=%s", (uid,))
            own = add(2, ' ПЁТР Королёв ')
            written = add(2, 'Коллега', 'Пётр Королёв')
            someone_else = add(2, 'Пётр Королев')
            foreign = add(3, 'ПЁТР КОРОЛЁВ')
            for path in ('/assignments', '/ai-tasks'):
                ids = {row['id'] for row in self.api('foreman','GET',path)}
                self.assertTrue({own, written} <= ids, path)
                self.assertTrue({someone_else, foreign}.isdisjoint(ids), path)
        finally:
            self.sql("UPDATE users SET name=%s WHERE id=%s", (original, uid))

    def test_foreman_stale_assignment_skips_only_missing_project(self):
        f = self.fixture
        uid = f["users"]["foreman"]["id"]
        update = "UPDATE user_company_roles SET assigned_projects=%s WHERE user_id=%s AND company_id=2"
        other = self.sql("INSERT INTO projects(name,company_id) VALUES ('Вне назначения',2) RETURNING id")[0][0]
        def task(project):
            return self.sql("""INSERT INTO ai_tasks(company_id,owner_scope,project_id,project_name,title,status,assigned_role)
                SELECT 2,'company',id,name,'Осмотр','Новое','прораб' FROM projects WHERE id=%s RETURNING id""",(project,))[0][0]
        visible, hidden = task(f["projectId"]), task(other)
        try:
            self.sql(update, (json.dumps([f["project"],"Старое название"]),uid))
            ids = {row["id"] for row in self.api("foreman","GET","/assignments")}
            self.assertIn(visible,ids)
            self.assertNotIn(hidden,ids)
        finally:
            self.sql(update,(json.dumps([f["project"]]),uid))

    def test_each_control_original_needs_a_new_director_decision(self):
        from concurrent.futures import ThreadPoolExecutor
        from importlib import import_module
        from types import SimpleNamespace
        f = self.fixture
        self.prepare_control_documents()
        migration = import_module('migrations.versions.0158_control_originals')
        conn = self.main.get_db()
        try:
            with conn, conn.cursor() as cur, patch.object(migration, 'op', SimpleNamespace(execute=cur.execute)):
                migration.upgrade()
        finally:
            conn.close()
        role = 'стройконтроль'
        if 'зам_директора' not in f['users']:
            self.add_role('зам_директора')
        def raw(actor, method, path, **kwargs):
            token = self.main.create_auth_token(f['users'][actor], two_factor_passed=True)
            return self.client.request(method, path, headers={'Authorization':'Bearer '+token}, **kwargs)
        file_bytes = b'%PDF-1.4\nPrice 123.45\n%%EOF'
        up = raw('director','POST','/upload-photo',
                 data=dict(projectId=f['projectId'],projectName=f['project'],context='project-documents'),
                 files={'file':('original.pdf',file_bytes,'application/pdf')})
        self.assertEqual(up.status_code, 200, up.text)
        url = up.json()['contentUrl']
        did = self.api('director','POST','/project-documents',
            dict(projectId=f['projectId'],docType='Схема',number='111',scanUrl=url))['id']
        root = '/project-documents/control-originals/'+str(f['projectId'])
        base = root+'/'+str(did)+'/'
        def latest():
            return next(r for r in self.api(role,'GET',root) if r['documentId']==did)
        visible = next(r for r in self.api(role,'GET','/project-documents') if r['id']==did)
        self.assertTrue(visible['originalApprovalRequired'])
        self.assertFalse(visible['scanUrl'])
        self.assertEqual(raw('director','GET',url).content,file_bytes)
        self.assertEqual(raw('технадзор','GET',url).content,file_bytes)
        self.api(role,'GET',url,expected=403)
        self.api(role,'GET',url.removesuffix('/content'),expected=403)
        self.assertIn(raw('stranger','GET',root).status_code,(403,404,409))
        self.api('зам_директора','GET',root,expected=403)
        initial = latest()
        self.api(role,'POST',base+'request',initial)
        req = latest()
        self.assertEqual(req['state'],'pending')
        self.api(role,'POST',base+'request',initial,expected=409)
        self.api(role,'POST',base+'issue',req,expected=409)
        self.api(role,'POST',base+'approve',req,expected=403)
        self.api('зам_директора','POST',base+'approve',req,expected=403)
        self.api('director','POST',base+'deny',req)
        self.api(role,'POST',base+'issue',req,expected=409)
        self.api(role,'POST',base+'request',latest())
        req = latest()
        self.assertEqual(self.api('director','GET',root)[0]['requestId'],req['requestId'])
        self.api('director','POST',base+'approve',req)
        self.api('director','POST',base+'approve',req,expected=409)
        self.api(role,'GET',url,expected=403)
        self.api(role,'POST',base+'issue',dict(req,fileId=req['fileId']+1),expected=409)
        original = f['users'][role]
        self.add_role(role)
        try:
            self.api(role,'POST',base+'issue',req,expected=409)
        finally:
            f['users'][role] = original
        with ThreadPoolExecutor(max_workers=4) as pool:
            responses=list(pool.map(lambda _: raw(role,'POST',base+'issue',json=req),range(4)))
        self.assertEqual(sorted(r.status_code for r in responses),[200,409,409,409])
        success=next(r for r in responses if r.status_code==200)
        self.assertEqual(success.content,file_bytes)
        self.assertIn('no-store',success.headers['cache-control'])
        self.api(role,'POST',base+'issue',req,expected=409)
        self.api(role,'POST',base+'request',latest())
        req=latest()
        self.api('director','POST',base+'approve',req)
        self.sql("UPDATE project_documents SET number='111-B' WHERE id=%s",(did,))
        self.api(role,'POST',base+'issue',req,expected=409)
        self.assertIsNone(latest()['requestId'])

        # Packet permission is per original, version, company and requester.
        import base64
        self.api(role, 'POST', base+'request', latest())
        first = latest()
        self.api('director', 'POST', base+'approve', first)
        up2 = raw('director', 'POST', '/upload-photo',
                  data=dict(projectId=f['projectId'], projectName=f['project'], context='project-documents'),
                  files={'file': ('second.pdf', file_bytes, 'application/pdf')})
        other = self.api('director','POST','/project-documents',
            dict(projectId=f['projectId'],docType='Схема',number='112',scanUrl=up2.json()['contentUrl']))['id']
        def second_row():
            return next(r for r in self.api(role,'GET',root) if r['documentId']==other)
        prefix = root+'/'+str(other)+'/'
        self.api(role, 'POST', prefix+'request', second_row())
        second = second_row()
        packet = root+'/print'
        body = dict(items=[second, first])
        self.api(role, 'POST', packet, dict(items=[first,first]), expected=422)
        self.api(role, 'POST', packet, body, expected=409)
        self.assertEqual(latest()['state'], 'approved')
        self.api('director', 'POST', prefix+'approve', second)
        self.api('director', 'POST', packet, body, expected=403)
        self.assertIn(raw('stranger','POST',packet,json=body).status_code,(403,404,409))
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: raw(role,'POST',packet,json=body),range(2)))
        self.assertEqual(sorted(r.status_code for r in results),[200,409])
        response = next(r for r in results if r.status_code == 200)
        self.assertIn('no-store',response.headers['cache-control'])
        files = response.json()['files']
        self.assertEqual([x['documentId'] for x in files], [other,did])
        self.assertEqual([base64.b64decode(x['content']) for x in files], [file_bytes]*2)
        self.api(role, 'POST', base+'issue', first, expected=409)

    def prepare_control_documents(self):
        f = self.fixture
        # init_db fixture with the registry fields introduced by 0040, 0075 and 0077.
        self.sql("""ALTER TABLE project_documents
            ADD COLUMN IF NOT EXISTS company_id int, ADD COLUMN IF NOT EXISTS project_id int,
            ADD COLUMN IF NOT EXISTS created_by_user_id int, ADD COLUMN IF NOT EXISTS customer_client_id int,
            ADD COLUMN IF NOT EXISTS contract_version int, ADD COLUMN IF NOT EXISTS revises_document_id int,
            ADD COLUMN IF NOT EXISTS party_snapshot_json jsonb, ADD COLUMN IF NOT EXISTS party_snapshot_hash text,
            ADD COLUMN IF NOT EXISTS party_snapshot_frozen_at timestamptz,
            ADD COLUMN IF NOT EXISTS basis_contract_document_id int""")
        control = "стройконтроль"
        for role in (control, "технадзор"):
            if role not in f["users"]:
                self.add_role(role)
    def test_project_document_register_separates_inspection_and_money(self):
        self.prepare_control_documents()
        control = "стройконтроль"
        f = self.fixture
        path = "/project-documents"
        draft = {"projectId": f["projectId"], "docType": "Схема", "number": "QA-111", "amount": 123.45}
        doc = self.api("director", "POST", path, draft)["id"]
        target = f"{path}/{doc}"
        def get(role):
            return next(d for d in self.api(role, "GET", path) if d["id"] == doc)
        for role in (control, "технадзор", "foreman"):
            with self.subTest(role=role):
                self.assertNotIn("amount", get(role))
                self.api(role, "PUT", target, {"amount": 121}, expected=403)
                self.api(role, "POST", path, draft, expected=403)
        self.api(control, "POST", path, dict(draft, amount=""), expected=403)
        self.api(control, "PUT", target, {"notes": "Правка"}, expected=403)
        self.api(control, "DELETE", target, expected=403)
        self.api("технадзор", "PUT", target, {"notes": "Проверено"})
        self.assertEqual(get("director")["amount"], 123.45)
        self.assertEqual(get(control)["notes"], "Проверено")
        snapshot = {"documentKind": "customerWorkAct", "document": {"amount": "123.45"},
                    "includedKs2": [{"amount": "123.45"}]}
        self.sql("UPDATE project_documents SET party_snapshot_json=%s WHERE id=%s",
                 (json.dumps(snapshot), doc))
        for role in (control, "технадзор", "foreman"):
            self.assertNotIn("123.45", json.dumps(get(role)))
        self.assertEqual(get("director")["partySnapshot"], snapshot)

    def test_empty_estimate_photo_does_not_create_a_file_record(self):
        token = self.main.create_auth_token(self.fixture["users"]["foreman"], two_factor_passed=True)
        headers = {"Authorization": "Bearer " + token, "X-Company-Mode": "company", "X-Company-Id": "2"}
        before = self.sql("SELECT id FROM file_ownership ORDER BY id")
        response = self.client.post(
            "/upload-photo", headers=headers,
            data={"projectId": str(self.fixture["projectId"]), "context": "estimate-change"},
            files={"file": ("empty.jpg", b"", "image/jpeg")},
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("Файл пуст", response.json()["detail"])
        self.assertEqual(self.sql("SELECT id FROM file_ownership ORDER BY id"), before)

    def test_request_creation_time_includes_database_offset(self):
        from psycopg2.extras import RealDictCursor

        db = self.main.get_db()
        try:
            db.autocommit = False
            with db.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute('ALTER TABLE supply_requests ADD COLUMN IF NOT EXISTS project_id INTEGER')
                for zone in ('UTC', 'Europe/Moscow', 'Asia/Omsk'):
                    with self.subTest(zone=zone):
                        cur.execute("SET LOCAL TIME ZONE %s", (zone,))
                        cur.execute("""INSERT INTO supply_requests (company_id,project_id,project,material_name,quantity,unit)
                                       VALUES(2,%s,%s,'Смесь',3,'мешок') RETURNING id, CURRENT_TIMESTAMP AS instant""",
                                    (self.fixture['projectId'], self.fixture['project']))
                        saved = cur.fetchone()
                        cur.execute(self.main.SUPPLY_SELECT + " WHERE id=%s", (saved['id'],))
                        self.assertEqual(cur.fetchone()['createdAt'], saved['instant'])
        finally:
            db.rollback()
            db.close()

    def test_ai_control_same_name_different_companies(self):
        from fastapi import HTTPException
        from psycopg2.extras import RealDictCursor
        from backend.features.ai_findings.service import validate_linked_entity_owner

        name, mine = self.fixture['project'], self.fixture['projectId']
        self.add_role('зам_директора')
        deputy = self.fixture['users']['зам_директора']
        db = self.main.get_db()
        try:
            db.autocommit = False
            with db.cursor(cursor_factory=RealDictCursor) as cur:
                def insert(query, *args):
                    cur.execute(query + ' RETURNING id', args)
                    return cur.fetchone()['id']

                other = insert('INSERT INTO projects(name,company_id) VALUES(%s,3)', name)
                project = dict(id=mine, companyId=2, name=name)
                room = insert("""INSERT INTO rooms(company_id,project_id,project,name,floor_area,wall_area,ceiling_area,height)
                                 VALUES(2,%s,%s,'Зал',0,12,10,3)""", mine, name)
                keys = [f'ROOM_CONTROL:room:{room}:floor_area']
                for kind in ('window', 'door'):
                    item = insert(f'INSERT INTO room_{kind}s(room_id,company_id,project_id,width,height,reveal_depth)'
                                  ' VALUES(%s,2,%s,0,1,1)', room, mine)
                    keys.append(f'ROOM_CONTROL:{kind}:{item}:size')
                broken = insert('INSERT INTO room_doors(room_id,company_id,project_id) VALUES(%s,2,%s)', room, other)
                foreign = insert('INSERT INTO rooms(company_id,project_id,project) VALUES(3,%s,%s)', other, name)
                unowned = insert('INSERT INTO rooms(project) VALUES(%s)', name)
                for kind, record in (('room', foreign), ('room', unowned), ('room_door', broken)):
                    with self.assertRaises(HTTPException) as denied:
                        validate_linked_entity_owner(cur, project, kind, record)
                    self.assertIn(denied.exception.status_code, (404, 409))
                for cid, pid in ((2, mine), (3, other)):
                    journal = insert('INSERT INTO work_journal(company_id,project_id,project) VALUES(%s,%s,%s)',
                                     cid, pid, name)
                    norm = insert('INSERT INTO material_norm_suggestions(company_id,project_name) VALUES(%s,%s)',
                                  cid, name)
                    for kind, record in (('work_journal', journal), ('material_norm_suggestion', norm)):
                        if cid == 2:
                            validate_linked_entity_owner(cur, project, kind, record)
                        else:
                            with self.assertRaises(HTTPException) as denied:
                                validate_linked_entity_owner(cur, project, kind, record)
                            self.assertEqual(denied.exception.status_code, 409)

                for _ in range(2):
                    self.main._run_project_ai_control(cur, name, deputy, project_owner=project)
                    cur.execute("""SELECT f.linked_entity_type FROM ai_findings f JOIN ai_tasks t
                                     ON t.finding_id=f.id AND t.company_id=f.company_id AND t.project_id=f.project_id
                                    WHERE f.company_id=2 AND f.project_id=%s AND f.dedupe_key=ANY(%s)""",
                                (mine, keys))
                    self.assertCountEqual([r['linked_entity_type'] for r in cur.fetchall()],
                                          ['room', 'room_window', 'room_door'])
                    cur.execute('SELECT id FROM ai_findings WHERE project_id=%s', (other,))
                    self.assertEqual(cur.fetchall(), [])
        finally:
            db.rollback()
            db.close()

    def test_ai_control_persists_project_task_on_repeat(self):
        from psycopg2.extras import RealDictCursor
        f = self.fixture
        self.sql("""INSERT INTO rooms(company_id,project_id,project,name,floor_area,wall_area,ceiling_area,height)
            VALUES(2,%s,%s,'Проверка замечания',0,12,10,3)""",(f['projectId'],f['project']))
        transfer = self.sql("""INSERT INTO material_transfers(company_id,project_id,project_name,material_name,quantity,signed)
            VALUES(2,%s,%s,'Проверка передачи',1,false) RETURNING id""",(f['projectId'],f['project']))[0][0]
        key = f'MATERIAL_RULE:transfer_unsigned:{transfer}'
        db = self.main.get_db()
        try:
            db.autocommit = False
            for _ in range(2):
                with db.cursor(cursor_factory=RealDictCursor) as cur:
                    self.main._run_project_ai_control(cur,f['project'],f['users']['director'],
                        project_owner=dict(id=f['projectId'],companyId=2,name=f['project']))
                db.commit()
                self.assertEqual(self.sql("SELECT company_id,project_id FROM ai_findings WHERE title=%s",
                                          ('Нет площади пола: Проверка замечания',)), [(2,f['projectId'])])
                self.assertEqual(self.sql("SELECT owner_scope,company_id,project_id FROM ai_tasks WHERE dedupe_key=%s",(key,)),
                                 [('company',2,f['projectId'])])
        finally:
            db.close()

    def add_role(self,role):
        f = self.fixture
        from uuid import uuid4
        email = f"role-{uuid4().hex}@example.invalid"
        uid = self.sql("""INSERT INTO users(name,email,password,role,company_id,active,assigned_projects)
            SELECT %s,%s,password,%s,2,true,assigned_projects FROM users WHERE id=%s RETURNING id""",
            (role,email,role,f['users']['foreman']['id']))[0][0]
        self.sql("""INSERT INTO user_company_roles(user_id,company_id,role,platform_account_id,active,is_default,assigned_projects)
            SELECT %s,2,%s,1,true,true,assigned_projects FROM user_company_roles WHERE user_id=%s AND company_id=2""",
            (uid,role,f['users']['foreman']['id']))
        f['users'][role] = dict(f['users']['foreman'],id=uid,role=role,name=role,email=email)

    def test_line_half_kopeck_on_create(self):
        f = self.fixture
        item=self.api('director','POST','/unexpected-works',dict(projectName=f['project'],projectId=f['projectId'],
            workPackage=f['workPackage'],description='Тестовая строка',price=2.01,quantity=0.5))
        self.assertEqual(float(self.sql("SELECT total FROM unexpected_works WHERE id=%s",(item["id"],))[0][0]),1.01)

    def test_extra_work_price_roles(self):
        f = self.fixture
        data = dict(projectName=f['project'], projectId=f['projectId'], workPackage=f['workPackage'],
                    description='Тестовая операция',quantity=2)
        for role in ('главный_инженер','сметчик','зам_директора'):
            self.add_role(role)
        item = self.api('director','POST','/unexpected-works',data)
        path = f"/unexpected-works/{item['id']}"
        def state():
            return self.sql('SELECT price,total,approved_at FROM unexpected_works WHERE id=%s',(item['id'],))
        self.api('director','PUT',path,dict(status='Утверждено'),expected=400)
        self.api('director','PUT',path,dict(status='Утверждено отдельной допработой', price=0),expected=400)
        before = state()
        for role in ('foreman','главный_инженер'):
            with self.subTest(role=role):
                self.api(role,'POST','/unexpected-works',dict(data,price=5),expected=403)
                self.api(role,'PUT',path,dict(price=5),expected=403)
                self.assertEqual(state(),before)
        for n,role in enumerate(('сметчик','зам_директора','director'),1):
            with self.subTest(role=role):
                self.api(role,'PUT',path,dict(price=n))
                self.assertEqual(state(),[(n,2*n,None)])
        self.api('сметчик','PUT',path,dict(status='Утверждено'),expected=403)
        self.api('главный_инженер','PUT',path,dict(status='Утверждено'))

    def test_direct_assignment_survives_stale_projects(self):
        f=self.fixture
        uid=f['users']['foreman']['id']
        self.sql("UPDATE user_company_roles SET assigned_projects='[\"Старое\"]' WHERE user_id=%s",(uid,))
        self.sql("UPDATE users SET project_name='',assigned_projects='[\"Старое\"]' WHERE id=%s",(uid,))
        try:
            def create(name):
                return self.sql("""INSERT INTO ai_tasks(company_id,owner_scope,project_id,project_name,title,status,assigned_role,assigned_to)
                    SELECT 2,'company',id,name,'Проверка','Новое','прораб',%s FROM projects WHERE id=%s RETURNING id""",
                    (name,f['projectId']))[0][0]
            direct,group=create(str(uid)),create('')
            ids={r['id'] for r in self.api('foreman','GET','/assignments')}
            self.assertIn(direct,ids)
            self.assertNotIn(group,ids)
        finally:
            self.sql("UPDATE users SET project_name=%s,assigned_projects=%s WHERE id=%s",(f['project'],json.dumps([f['project']]),uid))
            self.sql("UPDATE user_company_roles SET assigned_projects=%s WHERE user_id=%s",(json.dumps([f['project']]),uid))

    def test_site_control_only_assigned_journal(self):
        f=self.fixture
        if 'стройконтроль' not in f['users']:
            self.add_role('стройконтроль')
        role='стройконтроль'
        other=self.sql("INSERT INTO projects(company_id,name) VALUES (2,'Другой журнал') RETURNING id")[0][0]
        def work(key):
            return self.sql("""INSERT INTO work_journal(company_id,project_id,project,description,photo_url,price_per_unit,total,
                execution_price_per_unit,execution_total,customer_price_per_unit,customer_total)
                SELECT company_id,id,name,'Тест','/photo.jpg',30,60,10,20,30,60 FROM projects WHERE id=%s RETURNING id""",(key,))[0][0]
        own=work(f['projectId'])
        foreign=work(other)
        rows={r['id']:r for r in self.api(role,'GET','/work-journal')}
        self.assertNotIn(foreign, rows)
        self.assertEqual(rows[own]['photoUrl'],'/photo.jpg')
        self.assertFalse(set(rows[own]) & {'pricePerUnit','total','customerPricePerUnit','customerTotal','executionPricePerUnit','executionTotal'})
        self.api(role,'GET',f'/work-journal?project_id={other}',expected=403)
        self.api(role,'GET','/work-journal',expected=403,**{'X-Company-Id':'3'})
        self.api(role,'PUT',f'/work-journal/{own}',{'description':'x'},expected=403)

    def test_writeoff_and_undo_preserve_exact_site_on_owned_schema(self):
        from types import SimpleNamespace
        from fastapi import HTTPException
        from psycopg2.extras import RealDictCursor
        from ..quality_journals.test_owner_migration import load_migration
        from ..warehouse_main.writeoff import writeoff

        f = self.fixture
        actor = f['users']['director']
        conn = self.main.get_db()
        self.addCleanup(conn.close)
        conn.autocommit = False
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            try:
                migration = load_migration()
                with patch.object(migration, 'op', SimpleNamespace(execute=cur.execute)):
                    migration.upgrade()
                cur.execute("""INSERT INTO materials(company_id,project,work_package,name,unit,quantity)
                    VALUES(2,%s,%s,'Провод на списание','м',10) RETURNING id""", (f['project'], f['workPackage']))
                stock = cur.fetchone()['id']
                posted = writeoff(cur, actor, 2, dict(stock='project', id=stock, quantity=2.75,
                                                    expected=10, reason='Повреждение'))
                self.assertEqual(posted['remaining'], 7.25)
                undo = dict(reverseId=posted['historyId'], reason='Сверка')
                with self.assertRaises(HTTPException) as error:
                    writeoff(cur, actor, 3, undo)
                self.assertEqual(error.exception.status_code, 404)
                restored = writeoff(cur, actor, 2, undo)
                self.assertEqual(restored['remaining'], 10)
                cur.execute("""SELECT company_id,project_id,work_package,source_type,source_id
                    FROM warehouse_history WHERE id IN (%s,%s) ORDER BY id""",
                            (posted['historyId'], restored['historyId']))
                self.assertEqual([tuple(row.values()) for row in cur.fetchall()], [
                    (2, f['projectId'], f['workPackage'], 'project_writeoff', stock),
                    (2, f['projectId'], f['workPackage'], 'project_writeoff_reversal', posted['historyId']),
                ])
            finally:
                conn.rollback()

    def test_writeoff_and_history_are_atomic(self):
        for main,table in ((True,'warehouse_main'),(False,'materials')):
            project='' if main else ',project'
            values=() if main else (self.fixture['project'],)
            uid=self.sql(f"""INSERT INTO {table}(company_id,name,unit,quantity{project})
                        VALUES(2,'Тест списания','шт',3{'' if main else ',%s'}) RETURNING id""",values)[0][0]
            path='/warehouse-main/writeoff'
            body=dict(stock='main' if main else 'project',id=uid,quantity=2,expected=3,reason='Повреждение')
            self.api('director','POST',path,dict(body,reason=''),expected=422)
            self.api('director','POST',path,dict(body,quantity=4),expected=409)
            self.api('foreman','POST',path,body,expected=403)
            self.api('stranger','POST',path,body,expected=404)
            result=self.api('director','POST',path,body)
            self.assertEqual(result['remaining'],1)
            self.api('director','POST',path,body,expected=409)
            self.assertEqual(self.sql(f'SELECT quantity FROM {table} WHERE id=%s',(uid,)),[(1,)])
            record=next(r for r in self.api('director','GET','/warehouse-history') if r['id']==result['historyId'])
            self.assertEqual(record['companyId'], 2)
            self.assertIn('Повреждение',record['type'])
            self.assertTrue(record['issuedBy'])
            self.assertTrue(record['dateTime'].endswith('Z'))
            undo=dict(reverseId=result['historyId'], reason='Исправление количества')
            self.api('foreman','POST',path,undo,expected=403)
            self.api('stranger','POST',path,undo,expected=404)
            restored=self.api('director','POST',path,undo)
            self.assertEqual(restored['remaining'],3)
            self.api('director','POST',path,undo,expected=409)
            self.assertEqual(self.sql(f'SELECT quantity FROM {table} WHERE id=%s',(uid,)),[(3,)])
            self.assertEqual(self.sql('SELECT source_id FROM warehouse_history WHERE id=%s',(restored['historyId'],)),[(result['historyId'],)])

    def test_seven_lot(self):
        self.sql('''CREATE TABLE IF NOT EXISTS warehouse_receipt_lots(id SERIAL PRIMARY KEY,company_id int, material_name text,
          unit text,warehouse_location text,status text,warehouse_invoice_id int,invoice_line_index int,
          received_quantity numeric,available_quantity numeric,warehouse_target text)''')
        stock=self.sql("INSERT INTO warehouse_main(company_id,name,unit,quantity) VALUES(2,'Пробная партия','шт',3) RETURNING id")[0][0]
        lot=self.sql('''INSERT INTO warehouse_receipt_lots(company_id,material_name,unit,warehouse_location,status,warehouse_invoice_id,
            invoice_line_index,received_quantity,available_quantity,warehouse_target)
            VALUES(2,'Пробная партия','шт','Основной склад','active',70001,0,3,3,'main') RETURNING id''')[0][0]
        path='/warehouse-main/writeoff'
        body=dict(stock='main',id=stock,quantity=1,expected=3,reason='Проверка')
        self.api('director','POST',path,body,expected=409)
        row=self.api('director','POST',path,dict(body,lotId=lot))
        self.assertEqual(row['remaining'],2)
        self.assertEqual(self.sql('SELECT available_quantity FROM warehouse_receipt_lots WHERE id=%s',(lot,)),[(2,)])
        self.api('director','POST',path,dict(reverseId=row['historyId'],reason='Исправление'))
        self.assertEqual(self.sql('SELECT available_quantity FROM warehouse_receipt_lots WHERE id=%s',(lot,)),[(3,)])

    def test_global_search_reads_beyond_loaded_rows_without_leaking_other_tenants(self):
        self.sql("ALTER TABLE project_documents ADD COLUMN IF NOT EXISTS company_id int, ADD COLUMN IF NOT EXISTS project_id int")
        self.sql("INSERT INTO projects(company_id,name) VALUES(2,'Шифр-Поиск'),(3,'Шифр-Чужой')")
        self.sql("INSERT INTO projects(company_id,name) SELECT 2,'Макет-'||i FROM generate_series(1,350) i")
        results=self.api('director','GET','/users/search?q=Шифр')
        self.assertIn('Шифр-Поиск',str(results))
        self.assertNotIn('Шифр-Чужой',str(results))
        self.assertNotIn('Шифр-Поиск',str(self.api('foreman','GET','/users/search?q=Шифр')))

    @patch.dict(os.environ, SUPPLIER_PAYMENTS_ENABLED="1")
    def test_eight_roles(self):
        self.sql("""ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_id INTEGER,
                  ADD COLUMN IF NOT EXISTS archived BOOLEAN DEFAULT FALSE, ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP,
                  ADD COLUMN IF NOT EXISTS floors INT, ADD COLUMN IF NOT EXISTS liters TEXT,
                  ADD COLUMN IF NOT EXISTS warranty_start_date DATE, ADD COLUMN IF NOT EXISTS warranty_end_date DATE,
                  ADD COLUMN IF NOT EXISTS warranty_contact TEXT, ADD COLUMN IF NOT EXISTS address TEXT""")
        self.sql("ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_scope_verified BOOLEAN DEFAULT FALSE")
        self.sql("ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS project_id int, ADD COLUMN IF NOT EXISTS company_id int, ADD COLUMN IF NOT EXISTS created_by_user_id int")
        self.sql("INSERT INTO staff(company_id,company_scope_verified,name,salary) VALUES (2,true,'Тестовый сотрудник',15)")
        f = self.fixture
        for role in ('стройконтроль', 'зам_директора', 'сметчик', 'главный_инженер'):
            if role not in f['users']:
                self.add_role(role)
        deputy = 'зам_директора'
        for path in ('/salary-payments', '/salary-tool-deductions?month=2026-12', '/piecework', '/brigade-payments', '/interim-acts',
                     '/warehouse-main', '/project-payments', '/supplier-invoices',
                     '/projects', '/staff', '/brigade-contracts'):
            with self.subTest(path=path):
                rows = self.api(deputy, 'GET', path, expected=403 if path in (
                    '/salary-payments','/salary-tool-deductions?month=2026-12','/piecework','/brigade-payments','/interim-acts') else 200, **{'X-Company-Id':'2','X-Company-Mode':'company'})
                if path in ('/staff','/projects','/brigade-contracts'):
                    for row in rows:
                        self.assertTrue({'salary','profit','margin','priceBrigade','paidAmount','executionTotal'}.isdisjoint(row))
        with self.subTest(issue=True):
            self.sql("ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS fix_notes TEXT, ADD COLUMN IF NOT EXISTS fix_photo_url TEXT")
            data = dict(projectId=f['projectId'], projectName=f['project'], violation='Проверка стыка')
            self.api('supplier','POST','/prescriptions',data,expected=403)
            result = self.api('стройконтроль','POST','/prescriptions',data)
            self.assertEqual(self.sql("SELECT project_id,company_id,created_by_user_id FROM prescriptions WHERE id=%s",
                                      (result['id'],)),[(f['projectId'],2,f['users']['стройконтроль']['id'])])
            pid = result["id"]

            def open_actions():
                return self.sql("""SELECT id, assigned_role, status FROM ai_tasks
                    WHERE owner_scope='company' AND company_id=2 AND project_id=%s
                    AND (dedupe_key=%s OR starts_with(dedupe_key,%s)) AND status<>'Закрыто'""",
                    (f["projectId"], f"PRESCRIPTION:{pid}", f"PRESCRIPTION_REVIEW:{pid}:"))

            def accept_step(user, role):
                rows = open_actions()
                self.assertEqual([row[1:] for row in rows], [(role, "Новое")])
                path = f"/ai-tasks/{rows[0][0]}"
                self.api(user, "POST", path + "/accept", {"status": "Принято к исполнению"})
                return path

            for outcome in ("В работе", "Закрыто"):
                work = accept_step("foreman", "прораб")
                self.api("foreman", "PUT", f"/prescriptions/{pid}", {"status": "На проверке", "fixNotes": "Готово"})
                review = accept_step("стройконтроль", "стройконтроль")
                self.api("стройконтроль", "PUT", f"/prescriptions/{pid}", {"status": outcome, "comment": "Проверено"})
                # An old tab must not reactivate the previous step on either transition.
                self.api("foreman", "POST", work + "/accept", {"status": "В работе"}, expected=409)
                self.api("director", "PUT", review, {"status": "Новое"}, expected=409)
                self.api("стройконтроль", "POST", review + "/reports", {"text": "Поздний ответ"}, expected=409)
            self.assertEqual(open_actions(), [])
            self.api("director", "POST", work + "/close", {"status": "Отклонено"}, expected=409)
            self.assertTrue(self.api("director", "POST", work + "/close", {"archive": True})["task"]["archivedAt"])
            self.api("stranger", "POST", work + "/accept", {}, expected=404)
            self.assertEqual(self.sql("SELECT count(*) FROM ai_task_reports WHERE task_id=%s",
                                      (int(review.rsplit("/", 1)[1]),)), [(0,)])
        with self.subTest(settlement=True):
            cid=self.sql("""INSERT INTO brigade_contracts(company_id,project_id,project_name,brigade_name,status,total_amount)
                       VALUES(2,%s,%s,'Группа восемь','Подписан',123) RETURNING id""",(f['projectId'],f['project']))[0][0]
            rows=self.api('сметчик','GET','/brigade-contracts')
            self.assertEqual(next(r for r in rows if r['id']==cid)['totalAmount'],123)

    def test_eight_costs(self):
        from ..public_site.routes import _site_price_rule
        with self.subTest(rate=True):
            self.assertEqual(_site_price_rule(dict(value_type='multiplier',value=1.125))['value'],1.125)
            self.assertEqual(_site_price_rule(dict(value_type='rate',unit='₽/м2',value=12.345))['value'],12.35)
        with self.subTest(tool=True):
            id_ = self.sql("INSERT INTO tools(company_id,name,cost,owner_scope) VALUES(2,'Тест 8',12.345,'company') RETURNING id")[0][0]
            self.assertEqual(next(r for r in self.api('director','GET','/tools') if r['id']==id_)['cost'],12.35)
        with self.subTest(brigade=True):
            f=self.fixture
            cid=self.sql("""INSERT INTO brigade_contracts(company_id,project_id,project_name,brigade_name,status)
                       VALUES(2,%s,%s,'Тест суммы','Подписан') RETURNING id""",(f['projectId'],f['project']))[0][0]
            self.sql("""INSERT INTO brigade_contract_items(contract_id,quantity,done_quantity,price_brigade,work_package)
                        VALUES(%s,1.5,1.5,1.01,%s)""",(cid,f['workPackage']))
            row=next(r for r in self.api('director','GET','/brigade-contracts') if r['id']==cid)
            self.assertEqual((row['planAmount'],row['doneAmount']),(1.52,1.52))

    def test_eight_expense_sources(self):
        f=self.fixture
        name=f['project']
        pid=f['projectId']
        item=dict(name='Материал восемь',unit='шт',quantity=2,price=100,total=200,workPackage=f['workPackage'])
        self.sql("""INSERT INTO warehouse_invoices(company_id,number,project,location,items)
                    VALUES(2,'Тест 8',%s,%s,%s)""",(name,name,json.dumps([item])))
        wid=self.sql("""INSERT INTO work_journal(company_id,project_id,project,status,description,execution_total)
                      VALUES(2,%s,%s,'Подтверждено','Работа восемь',400.63) RETURNING id""",(pid,name))[0][0]
        change=self.api('director','POST','/unexpected-works',dict(projectName=name,projectId=pid,
                   workPackage=f['workPackage'],description='Дополнение восемь',quantity=1,price=4000))
        self.api('director','PUT',f"/unexpected-works/{change['id']}",dict(status='Утверждено'))
        self.assertEqual(self.sql("SELECT total FROM unexpected_works WHERE id=%s",(change['id'],)),[(4000,)])
        for role in ('accountant','director'):
            invoices=self.api(role,'GET','/warehouse-invoices')
            row=next(inv for inv in invoices if inv['number']=='Тест 8')
            lines=row['items']
            materials=sum(i['total'] for i in (json.loads(lines) if isinstance(lines,str) else lines))
            journal=self.api(role,'GET','/work-journal')
            labor=next(r['executionTotal'] for r in journal if r['id']==wid)
            self.assertEqual(materials+labor,600.63)
