import unittest
from unittest.mock import MagicMock
from fastapi import HTTPException
from .receipts import receipt_ids, check_photos
from .test_routes import FakeApp
from .routes import register_accountable_payments_module


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        self.conn = MagicMock()
        self.cur = self.conn.cursor.return_value.__enter__.return_value
        self.actor = dict(id=8, companyId=4, role='мастер')
        app = FakeApp()
        register_accountable_payments_module(app, {
            'get_db': lambda: self.conn, 'get_current_user': lambda: None,
            'resolve_work_company_context': lambda *a, **kw: {'mode':'company','companyId':4},
            'effective_company_actors': lambda *a: [self.actor],
            'receipt_project_access': lambda actor, project: project == 'Объект',
            'finance_roles': ('директор','бухгалтер','зам_директора'),
            'own_expense_roles': ('директор','бухгалтер','мастер','прораб'),
        })
        self.routes = app.routes

    def test_personal_scope_requires_single_confirmed_staff_link(self):
        mine = self.routes['GET', '/accountable-payments/mine']
        for values in ([], [{'id':14}, {'id':15}]):
            self.cur.fetchall.return_value = values
            self.assertEqual(mine(self.actor,'4','company'), [])
        self.assertIn('company_scope_verified IS TRUE', self.cur.execute.call_args.args[0])
        self.assertEqual(self.cur.execute.call_args.args[1], (8,4))

    def test_no_general_ledger_or_review_for_foreman(self):
        for method, path, args in [('GET','/accountable-payments/receipts',()),
                                   ('GET','/accountable-payments',('',)),
                                   ('POST','/accountable-payments/receipts/{rid}/review',(1,{'state':'approved'}))]:
            with self.assertRaises(HTTPException) as err:
                handler = self.routes[method, path]
                if path == '/accountable-payments':
                    handler(*args, '4', 'company', self.actor)
                else:
                    handler(*args, self.actor, '4', 'company')
            self.assertEqual(err.exception.status_code,403)

    def test_own_payment_excludes_another_project_and_uses_staff_not_login_id(self):
        rows = [dict(id=i,projectName=name,amount=100,spentAmount=0,returnedAmount=ret)
                for i,name,ret in [(1,'Объект',0),(2,'Другой',0),(3,'Объект',100)]]
        self.cur.fetchall.side_effect = [[{'id':14}], rows]
        self.assertEqual(self.routes['GET','/accountable-payments/mine'](self.actor,'4','company'),rows[:1])
        sql, params = self.cur.execute.call_args.args
        self.assertIn('p.given_to_id=%s',sql)
        self.assertEqual(params,(8,14,4,14))

    def test_receipt_requires_owned_project_photo(self):
        url = '/tenant-files/9/content'
        for value in ('', 'https://example.invalid',url+','+url):
            with self.assertRaises(HTTPException):
                receipt_ids(value)
        self.cur.fetchall.return_value = []
        with self.assertRaises(HTTPException):
            check_photos(self.cur,4,5,8,url)
        self.assertEqual(self.cur.execute.call_args.args[1],([9],4,5,8))

    def test_repeated_review_never_posts_expense(self):
        self.actor['role'] = 'бухгалтер'
        self.cur.fetchone.return_value = None
        with self.assertRaises(HTTPException) as err:
            self.routes['POST','/accountable-payments/receipts/{rid}/review'](3,{'state':'approved'},self.actor,'4','company')
        self.assertEqual(err.exception.status_code,409)
        self.conn.rollback.assert_called_once()
        self.conn.commit.assert_not_called()
