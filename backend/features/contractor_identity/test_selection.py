"""Explicit selections never fall back to legacy numeric/name matching."""
import unittest

from fastapi import HTTPException

from ..brigade_access.service import resolve_brigade_contractor_user
from ..brigade_access.test_service import SequencedCursor


class TypedContractorSelectionTests(unittest.TestCase):
    def test_staff_number_selects_its_linked_user_even_when_a_user_has_that_number(self):
        cur=SequencedCursor(one=[(23,)],many=[[(41,)]])
        self.assertEqual(resolve_brigade_contractor_user(cur,4,23,'Other name',
            contractor_ref={'type':'staff','id':23}),41)
        self.assertNotIn('LOWER', ' '.join(sql for sql,_ in cur.calls))

    def test_user_namespace_never_looks_up_staff_with_the_same_id(self):
        cur=SequencedCursor(many=[[(23,)]])
        self.assertEqual(resolve_brigade_contractor_user(cur,4,23,'Changed display name',
            contractor_ref={'type':'user','id':23}),23)
        self.assertEqual(len(cur.calls),1)

    def test_missing_staff_link_binds_one_company_name_and_rejects_none_or_many(self):
        from .selection import NO_CABINET_ACCESS
        cursor = SequencedCursor(one=[('Иван',)], many=[[], [(41,)], [(41,)]])
        bound = resolve_brigade_contractor_user(cursor, 4, 23, 'Иван', contractor_ref={'type': 'staff', 'id': 23})
        self.assertEqual(bound, 41)
        self.assertTrue(any('FOR UPDATE OF m' in sql and params[2] == 4 for sql, params in cursor.calls))
        revoked = SequencedCursor(one=[('Иван',)], many=[[], [(41,)], []])
        with self.assertRaises(HTTPException) as raised:
            resolve_brigade_contractor_user(revoked, 4, 23, 'Иван', contractor_ref={'type': 'staff', 'id': 23})
        self.assertEqual(raised.exception.status_code, 400)
        self.assertEqual(raised.exception.detail, NO_CABINET_ACCESS)
        for matches, detail in (([], NO_CABINET_ACCESS), ([(41,), (42,)], 'несколько учётных записей')):
            cursor = SequencedCursor(one=[('Иван',)], many=[[], matches])
            with self.subTest(matches=matches), self.assertRaises(HTTPException) as raised:
                resolve_brigade_contractor_user(cursor, 4, 23, 'Иван', contractor_ref={'type': 'staff', 'id': 23})
            self.assertEqual(raised.exception.status_code, 400)
            self.assertIn(detail, raised.exception.detail)
            self.assertTrue(any('m.company_id=%s' in sql for sql, _params in cursor.calls))

    def test_staff_email_binds_one_same_company_account_when_the_name_differs(self):
        cursor = SequencedCursor(
            one=[{'name': 'Карточка бригадира', 'email_work': 'brigadir@qa.test', 'email_personal': ''}],
            many=[[], [(41,)]],
        )
        bound = resolve_brigade_contractor_user(
            cursor, 4, 23, 'Карточка бригадира', contractor_ref={'type': 'staff', 'id': 23},
        )
        self.assertEqual(bound, 41)
        email_sql, email_params = next(
            call for call in cursor.calls if 'LOWER(BTRIM(COALESCE(u.email' in call[0]
        )
        self.assertEqual(email_params[0], 4)
        self.assertIn('brigadir@qa.test', email_params[-1])
        self.assertTrue(any('SET staff_id=%s' in sql for sql, _params in cursor.calls))
        self.assertFalse(any('LOWER(TRIM(COALESCE(u.name' in sql for sql, _params in cursor.calls))

    def test_several_staff_links_do_not_guess_by_name_or_email(self):
        cursor = SequencedCursor(one=[('Иван',)], many=[[(41,), (42,)]])
        with self.assertRaises(HTTPException) as raised:
            resolve_brigade_contractor_user(cursor, 4, 23, 'Иван', contractor_ref={'type': 'staff', 'id': 23})
        self.assertEqual(raised.exception.status_code, 409)
        self.assertNotIn('LOWER', ' '.join(sql for sql, _params in cursor.calls))

    def test_invalid_reference_cannot_downgrade_to_the_legacy_resolver(self):
        for reference in (None,{},[],{'type':'contractor','id':23},{'type':'user','id':True},
                          {'type':'staff','id':1.5},{'type':'user','id':0},
                          {'type':'user','id':23,'companyId':3}):
            cur=SequencedCursor(many=[[(23,)]])
            with self.subTest(reference=reference), self.assertRaises(HTTPException) as raised:
                resolve_brigade_contractor_user(cur,4,23,'Иван',contractor_ref=reference)
            self.assertEqual(raised.exception.status_code,400)
            self.assertEqual(cur.calls,[])

    def test_conflicting_legacy_id_is_rejected_before_reading_any_identity(self):
        cur=SequencedCursor()
        with self.assertRaises(HTTPException) as raised:
            resolve_brigade_contractor_user(cur,4,41,'Иван',contractor_ref={'type':'staff','id':23})
        self.assertEqual(raised.exception.status_code,400)
        self.assertEqual(cur.calls,[])

    def test_contract_selection_requires_exact_project_and_package_before_reading(self):
        for scope in ({}, {'project_id': True, 'work_package': 'Основная'},
                      {'project_id': 17, 'work_package': ''}):
            cur = SequencedCursor()
            with self.subTest(scope=scope), self.assertRaises(HTTPException) as raised:
                resolve_brigade_contractor_user(cur, 4, contractor_ref={'type': 'contract', 'id': 71}, **scope)
            self.assertEqual(raised.exception.status_code, 400)
            self.assertEqual(cur.calls, [])
