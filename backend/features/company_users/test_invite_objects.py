"""Invitation objects stay inside the inviting company."""
import unittest

from fastapi import HTTPException

from backend.features.company_users.access import (
    REGISTRATION_OBJECT_MESSAGE,
    assignments,
    client_invite_scope,
)
from backend.features.invite_codes.company_membership import registration_scope


class Cursor:
    def __init__(self, batches):
        self.batches = list(batches)
        self.calls = []

    def execute(self, sql, params=None):
        self.calls.append((sql, params))

    def fetchall(self):
        return self.batches.pop(0)

    def fetchone(self):
        return self.batches.pop(0)


class InviteObjectTests(unittest.TestCase):
    def test_supply_and_warehouse_invitations_require_a_company_object(self):
        for role in ('снабженец', 'кладовщик'):
            with self.assertRaises(HTTPException) as error:
                client_invite_scope(Cursor([]), 2, role, {})
            self.assertEqual(error.exception.status_code, 400)
            self.assertEqual(error.exception.detail, 'Назначьте хотя бы один объект')

    def test_supply_invitation_keeps_only_the_chosen_company_object(self):
        cursor = Cursor([[{'id': 7, 'name': 'Учебный объект'}], [{'id': 7, 'name': 'Учебный объект'}]])
        project_id, name, projects, packages = client_invite_scope(
            cursor, 2, 'снабженец', {'projectIds': [7]})
        self.assertEqual((project_id, name, projects, packages), (7, 'Учебный объект', ['Учебный объект'], []))
        self.assertEqual(cursor.calls[0][1], (2, [7]))

    def test_master_invitation_without_object_is_rejected(self):
        with self.assertRaises(HTTPException) as error:
            client_invite_scope(Cursor([]), 2, 'мастер', {})
        self.assertEqual(error.exception.status_code, 400)
        self.assertEqual(error.exception.detail, 'Назначьте хотя бы один объект')

    def test_company_object_is_saved_without_requiring_work_packages(self):
        cursor = Cursor([[{'id': 7, 'name': 'Учебный объект'}], [{'id': 7, 'name': 'Учебный объект'}]])
        project_id, name, projects, packages = client_invite_scope(
            cursor, 2, 'мастер', {'projectIds': [7]})
        self.assertEqual((project_id, name, projects, packages), (7, 'Учебный объект', ['Учебный объект'], []))
        self.assertIn('company_id=%s AND id=ANY(%s)', cursor.calls[0][0])
        self.assertEqual(cursor.calls[0][1], (2, [7]))

    def test_object_from_another_company_is_forbidden(self):
        cursor = Cursor([[]])
        with self.assertRaises(HTTPException) as error:
            client_invite_scope(cursor, 2, 'мастер', {'projectIds': [99]})
        self.assertEqual(error.exception.status_code, 403)
        self.assertEqual(error.exception.detail, 'Объект относится к другой компании')
        self.assertEqual(cursor.calls[0][1][0], 2)

    def test_existing_employee_assignment_update_allows_empty_projects(self):
        project_id, name, projects, packages = assignments(
            Cursor([]), 2, {'role': 'прораб', 'assignedProjects': []}, require_projects=False)
        self.assertEqual((project_id, name, projects, packages), (None, '', [], []))
        project_id, name, projects, packages = assignments(
            Cursor([]), 2, {'role': 'кладовщик', 'assignedProjects': []}, require_projects=False)
        self.assertEqual((project_id, name, projects, packages), (None, '', [], []))

    def test_company_user_creation_still_requires_work_packages(self):
        cursor = Cursor([[{'id': 7, 'name': 'Учебный объект'}], [{'id': 7, 'name': 'Учебный объект'}]])
        with self.assertRaises(HTTPException) as error:
            assignments(cursor, 2, {'role': 'мастер', 'projectId': 7})
        self.assertEqual(error.exception.status_code, 400)
        self.assertEqual(error.exception.detail, 'Назначьте виды работ или пакеты смет')

    def test_registration_without_object_tells_the_user_to_ask_an_admin(self):
        cursor = Cursor([
            {'id': 2, 'platform_account_id': 9, 'active': True},
            {'max_users': None, 'max_projects': None},
        ])
        invite = {
            'company_id': 2, 'role': 'мастер', 'platform_account_id': 9,
            'project_name': '', 'assigned_projects': [], 'assigned_packages': [],
        }
        with self.assertRaises(HTTPException) as error:
            registration_scope(cursor, invite)
        self.assertEqual(error.exception.status_code, 400)
        self.assertEqual(error.exception.detail, REGISTRATION_OBJECT_MESSAGE)

    def test_registration_applies_the_saved_company_object(self):
        cursor = Cursor([
            {'id': 2, 'platform_account_id': 9, 'active': True},
            {'max_users': None, 'max_projects': None},
            [{'id': 7, 'name': 'Учебный объект'}],
        ])
        invite = {
            'company_id': 2, 'role': 'мастер', 'platform_account_id': 9,
            'project_name': 'Учебный объект', 'assigned_projects': ['Учебный объект'],
            'assigned_packages': [],
        }
        company_id, account_id, project_id, name, projects, packages = registration_scope(cursor, invite)
        self.assertEqual(company_id, 2)
        self.assertEqual(account_id, 9)
        self.assertEqual((project_id, name, projects, packages), (7, 'Учебный объект', ['Учебный объект'], []))
        self.assertIn('company_id=%s AND name=ANY(%s)', cursor.calls[-1][0])
        self.assertEqual(cursor.calls[-1][1][0], 2)
