import unittest
from unittest.mock import Mock
from fastapi import HTTPException
from . import supplier_signup as signup
from ..legal_consent.versions import PRIVACY_VERSION, TERMS_VERSION, SOGLASIE_ERP_VERSION


def form(**changes):
    data = dict(supplierSignup=True, companyName='Учебный поставщик', inn='1234-567890',
                name='Участник', email='applicant@example.invalid', password='Example-signup-only',
                consentAccepted=True, privacyAccepted=True, termsAccepted=True,
                consentVersion=SOGLASIE_ERP_VERSION, privacyVersion=PRIVACY_VERSION, termsVersion=TERMS_VERSION)
    return {**data, **changes}


class SignupTests(unittest.TestCase):
    def test_no_public_lookup_or_directory_grant(self):
        cur = Mock()
        signup.start(cur, {'id':1, 'email':form()['email']}, form(role='директор',companyId=22,supplierId=88))
        cur.execute.assert_called_once()
        statement, args = cur.execute.call_args.args
        self.assertIn('INSERT INTO supplier_signups', statement)
        self.assertEqual(args, (1,'Учебный поставщик','1234567890',None,None,None,'new'))

    def test_identity_and_versioned_consent_required(self):
        for invalid in (dict(inn='1234abc567890'), dict(inn=''), dict(companyName=' '),
                        dict(privacyAccepted=False), dict(termsAccepted=None), dict(termsVersion='outdated')):
            cur = Mock()
            with self.subTest(invalid=invalid), self.assertRaises(HTTPException):
                signup.start(cur, {'id':1,'email':form()['email']}, form(**invalid))
            cur.execute.assert_not_called()

    def test_no_ambiguous_buyer(self):
        for rows in ([], [{'id':5},{'id':6}]):
            cur = Mock()
            cur.fetchall.return_value = rows
            with self.assertRaises(HTTPException):
                signup.start(cur, {'id':1,'email':form()['email']}, form(buyerInn='1234567890'))
            cur.execute.assert_called_once()

    def test_only_buyer_leadership_and_current_pending_request(self):
        for role in ('снабженец','поставщик','бухгалтер','platform_admin'):
            cur = Mock()
            for call in (lambda: signup.pending(cur,{},dict(role=role)),
                         lambda: signup.decide(cur,{},dict(role=role),{})):
                with self.assertRaises(HTTPException) as exc:
                    call()
                self.assertEqual(exc.exception.status_code,403)
            cur.execute.assert_not_called()
        cur = Mock()
        cur.fetchone.return_value = None
        with self.assertRaises(HTTPException) as exc:
            signup.decide(cur,dict(id=3,platform_account_id=2),dict(role='директор'),
                          dict(id=12,revision=7,action='approve',cardId=None))
        self.assertEqual(exc.exception.status_code,409)
        self.assertEqual(cur.execute.call_args.args[1],(12,3,2,7))
