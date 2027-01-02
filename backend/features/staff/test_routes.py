import unittest
from unittest.mock import patch

from fastapi import HTTPException

from backend.features.staff.routes import StaffAccountLinkModel, StaffModel, register_staff_module


class FakeApp:
    def __init__(self):
        self.routes = {}

    def get(self, path):
        return self._register("GET", path)

    def post(self, path):
        return self._register("POST", path)

    def put(self, path):
        return self._register("PUT", path)

    def delete(self, path):
        return self._register("DELETE", path)

    def _register(self, method, path):
        def decorator(handler):
            self.routes[(method, path)] = handler
            return handler
        return decorator


class FakeCursor:
    def __init__(self, effects=()):
        self.effects = list(effects)
        self.current = {}
        self.calls = []
        self.rowcount = -1
        self.closed = False

    def execute(self, sql, params=()):
        self.calls.append((" ".join(sql.split()), tuple(params or ())))
        if 'SELECT max_projects,max_users FROM companies' in sql:
            self.current = {'row': {'max_projects':None,'max_users':None}}
            return
        if 'SELECT id FROM public.staff' in sql and 'AND id<>%s' in sql:
            self.current = {'row': getattr(self, 'onboarding_match', None)}
            return
        self.current = self.effects.pop(0) if self.effects else {}
        error = self.current.get("error")
        if error is not None:
            raise error
        self.rowcount = self.current.get("rowcount", -1)

    def fetchall(self):
        return list(self.current.get("rows", ()))

    def fetchone(self):
        return self.current.get("row")

    def close(self):
        self.closed = True


class FakeConnection:
    def __init__(self, cursor):
        self._cursor = cursor
        self.commits = 0
        self.rollbacks = 0
        self.closed = False

    def cursor(self, **_kwargs):
        return self._cursor

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        self.closed = True


def build(effects=(), audit_calls=None, context=None, actors=None):
    app = FakeApp()
    cursor = FakeCursor(effects)
    connection = FakeConnection(cursor)
    audit_log = audit_calls if audit_calls is not None else []
    selected_context = context or {"mode": "company", "companyId": 4}
    selected_actors = actors if actors is not None else [
        {"companyId": 4, "role": "директор", "name": "Директор компании"}
    ]

    register_staff_module(app, {
        "get_db": lambda: connection,
        "get_current_user": lambda: {},
        "require_roles": lambda *roles: (lambda: None),
        "staff_view_roles": ("директор", "прораб", "главный_инженер"),
        "staff_manage_roles": ("директор",),
        "staff_full_view_roles": ("директор", "бухгалтер"),
        "user_project_names": lambda user: ["Объект"],
        "safe_project_list": lambda v: v if isinstance(v, list) else [],
        "prepare_user_access_scope": lambda cur, role, project, projects, packages: (projects, packages),
        "date_or_none": lambda v: v or None,
        "log_audit": lambda *args, **kwargs: audit_log.append((args, kwargs)),
        "resolve_work_company_context": (
            lambda _cur, _user, _claimed, _mode, **_headers: selected_context
        ),
        "effective_company_actors": lambda _user, _context: selected_actors,
    })
    return app, connection, cursor


def call(handler, *args, user=None, **kwargs):
    actor = user or {"id": 9, "role": "директор", "name": "Заголовок не источник"}
    parameter = "current_user" if "current_user" in handler.__annotations__ else "_current_user"
    return handler(
        *args,
        x_company_id="4",
        x_company_mode="company",
        **{parameter: actor},
        **kwargs,
    )


class StaffRoutesTest(unittest.TestCase):
    def test_all_urls_registered(self):
        app, _conn, _cursor = build()
        self.assertEqual(set(app.routes), {
            ("GET", "/staff"),
            ("GET", "/staff/{staff_id}/reveal"),
            ("POST", "/staff/current-user-link"),
            ("POST", "/staff/{staff_id}/link-account"),
            ("POST", "/staff"),
            ("PUT", "/staff/{id}"),
            ("PUT", "/staff/{staff_id}/assignments"),
            ("DELETE", "/staff/{id}"),
            ("GET", "/staff/{staff_id}/lifecycle"),
            ("POST", "/staff/{staff_id}/disable-login"),
            ("POST", "/staff/{staff_id}/restore"),
            ("GET", "/staff/{staff_id}/profile"),
            ("POST", "/staff/{staff_id}/documents"),
            ("DELETE", "/staff-documents/{doc_id}"),
        })

    def test_non_staff_role_gets_empty_list_without_query(self):
        app, _conn, cursor = build(actors=[
            {"companyId": 4, "role": "мастер", "name": "Мастер"}
        ])
        result = call(app.routes[("GET", "/staff")], user={"role": "мастер"})
        self.assertEqual(result, [])
        self.assertEqual(cursor.calls, [])

    def test_list_is_verified_and_company_scoped(self):
        app, conn, cursor = build([{"rows": []}, {"rows": []}])
        self.assertEqual(call(app.routes[("GET", "/staff")]), [])
        sql, params = cursor.calls[0]
        self.assertIn("company_id=%s", sql)
        self.assertIn("company_scope_verified IS TRUE", sql)
        self.assertEqual(params, (4,))
        self.assertTrue(conn.closed)

    def test_full_staff_list_includes_exact_account_membership_link(self):
        app, _conn, cursor = build([
            {"rows": [{"id": 5, "name": "Директор"}]},
            {"rows": [{
                "staff_id": 5,
                "accessUserId": 42,
                "accessEmail": "director@example.test",
                "accessRole": "директор",
                "accessAssignedProjects": ["Объект"],
                "accessAssignedPackages": [],
            }]},
        ])

        result = call(app.routes[("GET", "/staff")])

        self.assertEqual(result[0]["accessUserId"], 42)
        self.assertEqual(result[0]["accessEmail"], "director@example.test")
        access_sql, access_params = cursor.calls[1]
        self.assertIn("FROM public.user_company_roles", access_sql)
        self.assertIn("membership.staff_id IS NOT NULL", access_sql)
        self.assertIn("membership.company_id=%s", access_sql)
        self.assertEqual(access_params, (4,))
        self.assertEqual(result[0]["companyId"], 4)
        self.assertTrue(result[0]["accessActive"])

    def test_chief_engineer_list_omits_salary_and_payment_type(self):
        app, _conn, _cursor = build([
            {"rows": [{"id": 5, "name": "Инженер", "salary": 80000, "payType": "оклад", "project": "Объект"}]},
            {"rows": []},
        ], actors=[{"companyId": 4, "role": "главный_инженер", "name": "ГИ"}])
        result = call(app.routes[("GET", "/staff")], user={"role": "главный_инженер"})
        self.assertEqual(result[0]["name"], "Инженер")
        self.assertNotIn("salary", result[0])
        self.assertNotIn("payType", result[0])
        self.assertEqual(result[0]["companyId"], 4)

    def test_inactive_membership_keeps_last_object_assignment_without_active_role(self):
        app, _conn, cursor = build([
            {"rows": [{"id": 8, "name": "Уволенный", "project": "Объект", "status": "Уволен"}]},
            {"rows": [{
                "staff_id": 8,
                "accessUserId": 77,
                "accessEmail": "fired@example.test",
                "accessRole": "мастер",
                "accessAssignedProjects": ["Объект"],
                "accessAssignedPackages": ["Кровля"],
                "accessActive": False,
            }]},
        ])
        row = call(app.routes[("GET", "/staff")])[0]
        self.assertFalse(row["accessActive"])
        self.assertEqual(row["lastAccessRole"], "мастер")
        self.assertEqual(row["lastAssignedProjects"], ["Объект"])
        self.assertEqual(row["lastAssignedPackages"], ["Кровля"])
        self.assertNotIn("accessUserId", row)
        self.assertNotIn("accessRole", row)
        self.assertNotIn("accessEmail", row)
        access_sql, access_params = cursor.calls[1]
        self.assertIn("membership.company_id=%s", access_sql)
        self.assertEqual(access_params, (4,))

    def test_foreman_sees_assignment_role_without_account_email(self):
        app, _conn, _cursor = build([
            {"rows": [{"id": 5, "name": "Мастер", "project": "Объект"}]},
            {"rows": [{
                "staff_id": 5,
                "accessUserId": 42,
                "accessEmail": "hidden@example.test",
                "accessRole": "мастер",
                "accessAssignedProjects": ["Объект"],
                "accessAssignedPackages": ["Отделка"],
                "accessActive": True,
            }]},
        ], actors=[{"companyId": 4, "role": "прораб", "name": "Прораб"}])
        row = call(app.routes[("GET", "/staff")], user={"role": "прораб"})[0]
        self.assertEqual(row["accessUserId"], 42)
        self.assertEqual(row["accessRole"], "мастер")
        self.assertEqual(row["accessAssignedPackages"], ["Отделка"])
        self.assertNotIn("accessEmail", row)
        self.assertEqual(row["companyId"], 4)

    def test_current_user_link_creates_director_staff_and_links_exact_membership(self):
        actor = {
            "id": 9,
            "membershipId": 71,
            "companyId": 4,
            "role": "директор",
            "name": "Основной директор",
            "email": "director@example.test",
        }
        app, conn, cursor = build([
            {"row": {
                "id": 71, "user_id": 9, "company_id": 4,
                "staff_id": None, "role": "директор",
            }},
            {"rows": []},
            {"row": {"id": 12}},
            {"row": None},
            {"rowcount": 1},
        ], actors=[actor])

        result = call(
            app.routes[("POST", "/staff/current-user-link")],
            user=actor,
        )

        self.assertEqual(result, {
            "ok": True,
            "created": True,
            "staffId": 12,
            "email": "director@example.test",
        })
        insert_sql, insert_params = cursor.calls[2]
        self.assertIn("INSERT INTO public.staff", insert_sql)
        self.assertIn("company_scope_verified", insert_sql)
        self.assertIn("Основной директор", insert_params)
        self.assertIn("director@example.test", insert_params)
        update_sql, update_params = cursor.calls[4]
        self.assertIn("UPDATE public.user_company_roles", update_sql)
        self.assertEqual(update_params, (12, 71, 9, 4))
        self.assertEqual(conn.commits, 1)

    def test_existing_performer_account_can_be_linked_by_company_scoped_id(self):
        app, conn, cursor = build([
            {"row": {"id": 1672}},
            {"rows": [{"id": 71}]},
            {"row": {"id": 355, "name": "Волков Андрей", "status": "Активен"}},
            {"rows": [{"id": 71, "user_id": 1672, "staff_id": None, "role": "мастер", "active": True, "email": "worker@example.test"}]},
            {"row": None},
            {"rowcount": 1},
        ])
        result = call(
            app.routes[("POST", "/staff/{staff_id}/link-account")],
            staff_id=355, data=StaffAccountLinkModel(userId=1672),
        )
        self.assertEqual(result["staffId"], 355)
        self.assertEqual(result["userId"], 1672)
        update = next((params for sql, params in cursor.calls if sql.startswith("UPDATE public.user_company_roles")), None)
        self.assertEqual(update, (355, 71, 4, 1672))
        self.assertEqual(conn.commits, 1)

    def test_current_user_link_is_idempotent_for_existing_exact_link(self):
        actor = {
            "id": 9,
            "membershipId": 71,
            "companyId": 4,
            "role": "директор",
            "name": "Основной директор",
            "email": "director@example.test",
        }
        app, conn, _cursor = build([
            {"row": {
                "id": 71, "user_id": 9, "company_id": 4,
                "staff_id": 12, "role": "директор",
            }},
            {"row": {
                "id": 12, "name": "Основной директор",
                "email_work": "director@example.test",
            }},
        ], actors=[actor])

        result = call(
            app.routes[("POST", "/staff/current-user-link")],
            user=actor,
        )

        self.assertEqual(result["staffId"], 12)
        self.assertFalse(result["created"])
        self.assertEqual(conn.commits, 0)

    def test_current_user_link_reuses_unique_same_email_staff(self):
        actor = {
            "id": 9,
            "membershipId": 71,
            "companyId": 4,
            "role": "директор",
            "name": "Основной директор",
            "email": "director@example.test",
        }
        app, conn, cursor = build([
            {"row": {
                "id": 71, "user_id": 9, "company_id": 4,
                "staff_id": None, "role": "директор",
            }},
            {"rows": [{"id": 12}]},
            {"row": None},
            {"rowcount": 1},
        ], actors=[actor])

        result = call(
            app.routes[("POST", "/staff/current-user-link")],
            user=actor,
        )

        self.assertEqual(result["staffId"], 12)
        self.assertFalse(result["created"])
        self.assertFalse(any(
            "INSERT INTO public.staff" in sql
            for sql, _params in cursor.calls
        ))
        self.assertEqual(conn.commits, 1)

    def test_current_user_link_rejects_staff_owned_by_another_account(self):
        actor = {
            "id": 9,
            "membershipId": 71,
            "companyId": 4,
            "role": "директор",
            "name": "Основной директор",
            "email": "director@example.test",
        }
        app, conn, cursor = build([
            {"row": {
                "id": 71, "user_id": 9, "company_id": 4,
                "staff_id": None, "role": "директор",
            }},
            {"rows": [{"id": 12}]},
            {"row": {"user_id": 99}},
        ], actors=[actor])

        with self.assertRaises(HTTPException) as caught:
            call(
                app.routes[("POST", "/staff/current-user-link")],
                user=actor,
            )

        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("другим аккаунтом", caught.exception.detail)
        self.assertFalse(any(
            "UPDATE public.user_company_roles" in sql
            for sql, _params in cursor.calls
        ))
        self.assertEqual(conn.rollbacks, 1)

    def test_foreman_list_adds_project_scope_after_company_scope(self):
        app, _conn, cursor = build(
            [{"rows": []}],
            actors=[{"companyId": 4, "role": "прораб", "name": "Прораб"}],
        )
        call(app.routes[("GET", "/staff")], user={"role": "прораб"})
        sql, params = cursor.calls[0]
        self.assertIn("company_id=%s", sql)
        self.assertIn("project = ANY(%s)", sql)
        self.assertIn("membership.assigned_projects", sql)
        self.assertIn("assigned_project_history", sql)
        self.assertNotIn("COALESCE(membership.active, TRUE) = TRUE", sql)
        self.assertEqual(params, (4, ["Объект"], ["Объект"], ["Объект"]))

    def test_create_derives_verified_company_and_project(self):
        app, conn, cursor = build([
            {"rows": [{"id": 12, "name": "Точный объект"}]},
            {"row": {"id": 7}},
        ])
        created = call(
            app.routes[("POST", "/staff")],
            StaffModel(name="Новый", role="мастер", project="Точный объект"),
        )
        self.assertEqual(created["id"], 7)
        project_sql, project_params = cursor.calls[0]
        insert_sql, insert_params = cursor.calls[1]
        self.assertIn("FROM public.projects", project_sql)
        self.assertIn("company_id=%s", project_sql)
        self.assertEqual(project_params, ("Точный объект", 4))
        self.assertIn("company_scope_verified", insert_sql)
        self.assertIn("company_id", insert_sql)
        self.assertEqual(insert_params[-2:], (4, True))
        self.assertEqual(conn.commits, 1)

    def test_update_locks_and_updates_only_exact_verified_staff(self):
        app, conn, cursor = build([
            {"rows": [{"id": 12, "name": "Объект"}]},
            {"row": {"id": 5}},
            {"rowcount": 1},
        ])
        result = call(
            app.routes[("PUT", "/staff/{id}")],
            id=5,
            s=StaffModel(name="Обновлён", role="мастер", project="Объект"),
        )
        self.assertTrue(result["ok"])
        lookup_sql, lookup_params = cursor.calls[1]
        update_sql, update_params = next(
            call for call in cursor.calls if call[0].startswith("UPDATE staff SET name=")
        )
        self.assertIn("company_id=%s", lookup_sql)
        self.assertIn("company_scope_verified IS TRUE", lookup_sql)
        self.assertIn("FOR UPDATE", lookup_sql)
        self.assertEqual(lookup_params, (5, 4))
        self.assertIn("company_id=%s", update_sql)
        self.assertIn("company_scope_verified IS TRUE", update_sql)
        self.assertIn("passport_series", lookup_sql)
        self.assertIn("bank_account", lookup_sql)
        self.assertEqual(update_params[-2:], (5, 4))
        self.assertEqual(conn.commits, 1)

    def test_update_keeps_stored_inn_and_bank_when_form_sends_masks(self):
        app, _conn, cursor = build([
            {"rows": [{"id": 12, "name": "Объект"}]},
            {"row": {
                "id": 5,
                "inn": "770708389312",
                "bankAccount": "40802810000000001234",
                "passportSeries": "4510",
                "passportNumber": "123412",
            }},
            {"rowcount": 1},
        ])
        call(
            app.routes[("PUT", "/staff/{id}")],
            id=5,
            s=StaffModel(
                name="Иванов", role="мастер", project="Объект",
                inn="7707******12", bankAccount="40802…1234",
                passportSeries="45 **", passportNumber="****12",
            ),
        )
        _update_sql, update_params = next(
            call for call in cursor.calls if call[0].startswith("UPDATE staff SET name=")
        )
        self.assertIn("770708389312", update_params)
        self.assertIn("40802810000000001234", update_params)
        self.assertIn("4510", update_params)
        self.assertIn("123412", update_params)
        self.assertNotIn("7707******12", update_params)
        self.assertNotIn("40802…1234", update_params)

    def test_reveal_releases_pool_slot_before_audit(self):
        class Audit(list):
            def append(self, event):
                super().append(conn.closed)

        observed = Audit()
        app, conn, _ = build([{"row": {"id": 5, "name": "Fixture"}}], audit_calls=observed)
        call(app.routes[("GET", "/staff/{staff_id}/reveal")], staff_id=5, reason="fixture")
        self.assertEqual(observed, [True])

    def test_cursor_failure_returns_staff_pool_slot(self):
        from unittest.mock import Mock
        for path, kwargs in [("/staff", {}), ("/staff/{staff_id}/reveal", dict(staff_id=5, reason="fixture"))]:
            app, conn, _ = build()
            conn.cursor = Mock(side_effect=RuntimeError)
            with self.assertRaises(RuntimeError):
                call(app.routes[("GET", path)], **kwargs)
            self.assertTrue(conn.closed)

    def test_reveal_returns_full_passport_only_with_reason_and_full_role(self):
        secret = {
            "id": 5, "name": "Иванов",
            "passportSeries": "4510", "passportNumber": "123412",
            "inn": "770708389312", "bankAccount": "40802810000000001234",
        }
        app, _conn, _cursor = build([{"row": secret}])
        reveal = app.routes[("GET", "/staff/{staff_id}/reveal")]
        with self.assertRaises(HTTPException) as missing:
            call(reveal, staff_id=5, reason="ок")
        self.assertEqual(missing.exception.status_code, 400)
        opened = call(reveal, staff_id=5, reason="оформление договора", purpose="contract")
        reveal_sql = _cursor.calls[-1][0]
        self.assertIn("passport_series", reveal_sql)
        self.assertIn("bank_account", reveal_sql)
        self.assertIn('inn', reveal_sql)
        self.assertEqual(opened["passportSeries"], "4510")
        self.assertEqual(opened["passportNumber"], "123412")
        self.assertEqual(opened["bankAccount"], "40802810000000001234")
        blocked, _blocked_conn, _blocked_cursor = build(
            actors=[{"companyId": 4, "role": "прораб", "name": "Прораб"}],
        )
        with self.assertRaises(HTTPException) as forbidden:
            call(blocked.routes[("GET", "/staff/{staff_id}/reveal")], staff_id=5, reason="хочу посмотреть", user={"role": "прораб"})
        self.assertEqual(forbidden.exception.status_code, 403)

    def test_full_view_list_masks_passport_inn_and_account(self):
        app, _conn, _cursor = build([
            {"rows": [{
                "id": 5, "name": "Иванов",
                "passportSeries": "4510", "passportNumber": "123412",
                "inn": "770708389312", "bankAccount": "40802810000000001234",
            }]},
            {"rows": []},
        ])
        row = call(app.routes[("GET", "/staff")])[0]
        self.assertEqual(row["passportSeries"], "45 **")
        self.assertEqual(row["passportNumber"], "****12")
        self.assertEqual(row["inn"], "7707******12")
        self.assertEqual(row["bankAccount"], "40802…1234")
        self.assertNotIn("4510", row["passportSeries"])

    def test_create_access_rejects_existing_card_before_account_changes(self):
        app, conn, cursor = build([{"row": {"id": 7}}])
        cursor.onboarding_match = {"id": 5}
        with self.assertRaises(HTTPException) as caught:
            call(app.routes[("POST", "/staff")], StaffModel(
                name="Сотрудник", email="  WORKER@example.test ", systemRole="мастер"))
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual((conn.rollbacks, conn.commits), (1, 0))
        query, params = cursor.calls[-1]
        self.assertIn("company_id=%s AND company_scope_verified IS TRUE", query)
        self.assertIn("LOWER(BTRIM(email_personal))", query)
        self.assertEqual(params, (4, 7, "worker@example.test", "worker@example.test"))
        self.assertFalse(any("public.users" in sql for sql, _ in cursor.calls))

    def test_existing_cross_company_password_change_is_rejected(self):
        app, conn, cursor = build([
            {"row": {"id": 7}},
            {"rows": [{"id": 41, "company_id": 5, "email": "shared@example.test"}]},
        ])
        with self.assertRaises(HTTPException) as caught:
            call(app.routes[("POST", "/staff")], StaffModel(
                name="Новый", role="мастер", email="shared@example.test",
                password="NEW SECRET", systemRole="мастер"))
        self.assertEqual(caught.exception.status_code, 409)
        self.assertFalse(any(sql.startswith("UPDATE public.users") for sql, _ in cursor.calls))
        self.assertEqual(conn.rollbacks, 1)

    def test_shared_identity_membership_can_change_without_password(self):
        app, conn, cursor = build([
            {"row": {"id": 7}},
            {"rows": [{"id": 41, "company_id": 5, "email": "shared@example.test"}]},
            {"row": None}, {"row": None}, {"row": None}, {"rowcount": 1}, {"rowcount": 1},
        ])
        created = call(app.routes[("POST", "/staff")], StaffModel(
            name="Новый", role="мастер", email="shared@example.test", systemRole="мастер"))
        self.assertEqual(created["access"]["action"], "updated")
        self.assertFalse(any(sql.startswith("UPDATE public.users") for sql, _ in cursor.calls))
        self.assertEqual(conn.commits, 1)

    def test_staff_access_membership_is_explicitly_linked_to_staff_record(self):
        app, conn, cursor = build([
            {"row": {"id": 7}},
            {"rows": [{"id": 42, "company_id": 4, "shared": True}]},
            {"rowcount": 1},
            {"row": None},
            {"row": None},
            {"row": None},
            {"rowcount": 1},
            {"rowcount": 1},
        ])

        created = call(
            app.routes[("POST", "/staff")],
            StaffModel(
                name="Новый", role="мастер", email="worker@example.test",
                systemRole="мастер",
            ),
        )

        self.assertEqual(created["id"], 7)
        membership_sql, membership_params = next(
            item for item in cursor.calls
            if "INSERT INTO public.user_company_roles" in item[0]
        )
        self.assertIn("staff_id", membership_sql)
        self.assertIn("staff_id=EXCLUDED.staff_id", membership_sql)
        self.assertIn(7, membership_params)
        self.assertEqual(conn.commits, 1)

    def test_staff_access_rejects_link_owned_by_another_active_account(self):
        app, conn, cursor = build([
            {"row": {"id": 7}},
            {"rows": [{"id": 42, "company_id": 4, "shared": True}]},
            {"rowcount": 1},
            {"row": {"user_id": 99}},
        ])

        with self.assertRaises(HTTPException) as caught:
            call(
                app.routes[("POST", "/staff")],
                StaffModel(
                    name="Новый", role="мастер", email="worker@example.test",
                    systemRole="мастер",
                ),
            )

        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("другим аккаунтом", caught.exception.detail)
        self.assertFalse(any(
            "INSERT INTO public.user_company_roles" in sql
            for sql, _params in cursor.calls
        ))
        self.assertEqual(conn.rollbacks, 1)
        self.assertTrue(conn.closed)

    def test_staff_access_rejects_ambiguous_case_insensitive_email(self):
        app, conn, cursor = build([
            {"row": {"id": 7}},
            {"rows": [
                {"id": 42, "company_id": 4, "shared": True},
                {"id": 43, "company_id": 4},
            ]},
        ])

        with self.assertRaises(HTTPException) as caught:
            call(
                app.routes[("POST", "/staff")],
                StaffModel(
                    name="Новый", role="мастер", email="WORKER@example.test",
                    systemRole="мастер",
                ),
            )

        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("другим аккаунтом", caught.exception.detail)
        identity_sql, identity_params = next(call for call in cursor.calls if "LOWER(u.email)=LOWER" in call[0])
        self.assertIn("ORDER BY id", identity_sql)
        self.assertIn("LIMIT 2", identity_sql)
        self.assertIn("FOR UPDATE", identity_sql)
        self.assertEqual(identity_params, (4, "worker@example.test", 4, 7))
        self.assertEqual(conn.rollbacks, 1)

    def test_staff_access_does_not_move_account_from_another_staff_record(self):
        app, conn, cursor = build([
            {"row": {"id": 7}},
            {"rows": [{"id": 42, "company_id": 4, "shared": True}]},
            {"rowcount": 1},
            {"row": None},
            {"row": {"staff_id": 6}},
        ])

        with self.assertRaises(HTTPException) as caught:
            call(
                app.routes[("POST", "/staff")],
                StaffModel(
                    name="Новый", role="мастер", email="worker@example.test",
                    systemRole="мастер",
                ),
            )

        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("другой карточкой сотрудника", caught.exception.detail)
        self.assertFalse(any(
            "INSERT INTO public.user_company_roles" in sql
            for sql, _params in cursor.calls
        ))
        self.assertEqual(conn.rollbacks, 1)
        self.assertTrue(conn.closed)

    def test_mutation_rolls_back_and_closes_on_named_control(self):
        control = KeyboardInterrupt("stop")
        app, conn, _cursor = build([{"error": control}])
        with self.assertRaises(KeyboardInterrupt) as caught:
            call(
                app.routes[("POST", "/staff")],
                StaffModel(name="Новый", role="мастер"),
            )
        self.assertIs(caught.exception, control)
        self.assertEqual(conn.rollbacks, 1)
        self.assertTrue(conn.closed)

    def test_fire_revokes_only_selected_company_membership(self):
        staff_row = {
            "id": 5,
            "name": "Мастер Тест",
            "role": "мастер",
            "project": "Объект",
            "email_work": "",
            "email_personal": "",
            "status": "Активен",
            "fired_date": None,
        }
        app, conn, cursor = build([
            {"row": {"id": 5}},
            {"row": {"user_id": 42}},
            {"row": {"id": 42}},
            {"rows": [{"id": 1}]},
            {"row": {"id": 5}},
            {"row": staff_row},
            {"rowcount": 1},
            {"rows": [{"id": 42}]},
            {"row": {"shared": False, "company_id": 4}},
            {"rowcount": 1},
        ])
        with patch("backend.features.staff.routes._revoke_user_sessions", return_value=1) as revoke:
            result = call(app.routes[("DELETE", "/staff/{id}")], id=5)
        self.assertEqual(result["status"], "Уволен")
        lookup_sql, lookup_params = cursor.calls[5]
        self.assertIn("company_id=%s", lookup_sql)
        self.assertIn("company_scope_verified IS TRUE", lookup_sql)
        self.assertIn("FOR UPDATE", lookup_sql)
        self.assertEqual(lookup_params, (5, 4))
        membership_calls = [item for item in cursor.calls if "UPDATE public.user_company_roles" in item[0]]
        self.assertEqual(len(membership_calls), 1)
        self.assertIn("membership.staff_id=%s", membership_calls[0][0])
        self.assertEqual(membership_calls[0][1], (4, 5, []))
        private_disable = [
            item for item in cursor.calls
            if item[0].startswith("UPDATE public.users SET active=FALSE")
        ]
        self.assertEqual(len(private_disable), 1)
        self.assertEqual(private_disable[0][1], (42,))
        revoke.assert_called_once()
        self.assertEqual(conn.commits, 1)

    def test_foreign_or_quarantined_staff_profile_is_not_found(self):
        app, conn, cursor = build([{"row": None}])
        with self.assertRaises(HTTPException) as ctx:
            call(app.routes[("GET", "/staff/{staff_id}/profile")], staff_id=99)
        self.assertEqual(ctx.exception.status_code, 404)
        sql, params = cursor.calls[0]
        self.assertIn("company_id=%s", sql)
        self.assertIn("company_scope_verified IS TRUE", sql)
        self.assertEqual(params, (99, 4))
        self.assertTrue(conn.closed)

    def test_document_create_locks_exact_staff_owner(self):
        app, conn, cursor = build([
            {"row": {"id": 5}},
            {"row": {"id": 8}},
        ])
        result = call(
            app.routes[("POST", "/staff/{staff_id}/documents")],
            staff_id=5,
            data={"title": "Паспорт", "createdBy": "ПОДМЕНА"},
        )
        self.assertEqual(result, {"id": 8, "ok": True})
        staff_sql, staff_params = cursor.calls[0]
        _insert_sql, insert_params = cursor.calls[1]
        self.assertIn("company_id=%s", staff_sql)
        self.assertIn("company_scope_verified IS TRUE", staff_sql)
        self.assertIn("FOR SHARE", staff_sql)
        self.assertEqual(staff_params, (5, 4))
        self.assertIn("Директор компании", insert_params)
        self.assertNotIn("ПОДМЕНА", insert_params)
        self.assertEqual(conn.commits, 1)

    def test_document_delete_verifies_parent_company_before_delete(self):
        app, conn, cursor = build([
            {"row": {"id": 8, "staff_id": 5}},
            {"rowcount": 1},
        ])
        self.assertEqual(
            call(app.routes[("DELETE", "/staff-documents/{doc_id}")], doc_id=8),
            {"ok": True},
        )
        lookup_sql, lookup_params = cursor.calls[0]
        _delete_sql, delete_params = cursor.calls[1]
        self.assertIn("JOIN public.staff", lookup_sql)
        self.assertIn("company_id=%s", lookup_sql)
        self.assertIn("company_scope_verified IS TRUE", lookup_sql)
        self.assertIn("FOR UPDATE", lookup_sql)
        self.assertEqual(lookup_params, (8, 4))
        self.assertEqual(delete_params, (8, 5))
        self.assertEqual(conn.commits, 1)

    def test_update_flow_records_removed_project_for_object_archive(self):
        app, conn, cursor = build([
            {"rows": [{"id": 22, "name": "Сад"}]},
            {"row": {"id": 5, "project": "Школа", "name": "Мастер"}},
            {"row": {"assigned_projects": ["Школа"]}},
            {"rowcount": 1},
            {"rows": [{"name": "Сад"}]},
            {"rows": [{"id": 42, "company_id": 4, "email": "master@example.test", "role": "мастер", "shared": False}]},
            {"rows": []},
            {"rowcount": 1},
            {"row": None},
            {"row": None},
            {"row": {"assigned_projects": ["Школа"]}},
            {"rowcount": 1},
            {"rowcount": 1},
            {"rowcount": 1},
            {"rowcount": 1},
        ])
        result = call(
            app.routes[("PUT", "/staff/{id}")],
            id=5,
            s=StaffModel(
                name="Мастер", role="мастер", project="Сад",
                email="master@example.test", systemRole="мастер",
                assignedProjects=["Сад"],
            ),
        )
        self.assertTrue(result["ok"])
        history_sql, history_params = next(
            call for call in cursor.calls
            if call[0].startswith("UPDATE public.staff") and "assigned_project_history" in call[0]
        )
        self.assertIn("UPDATE public.staff", history_sql)
        self.assertIn("Школа", history_params[0])
        self.assertEqual(history_params[1:], (5, 4))
        self.assertEqual(conn.commits, 1)

        listed, _listed_conn, _listed_cursor = build([
            {"rows": [{
                "id": 5, "name": "Мастер", "project": "Сад", "status": "Активен",
                "assignedProjectHistory": ["Школа"],
            }]},
            {"rows": [{
                "staff_id": 5, "accessUserId": 42, "accessEmail": "master@example.test",
                "accessRole": "мастер", "accessAssignedProjects": ["Сад"],
                "accessAssignedPackages": [], "accessActive": True,
            }]},
        ])
        row = call(listed.routes[("GET", "/staff")])[0]
        self.assertEqual(row["project"], "Сад")
        self.assertEqual(row["assignedProjectHistory"], ["Школа"])
        self.assertEqual(row["accessAssignedProjects"], ["Сад"])

    def test_foreman_scope_includes_inactive_secondary_and_history(self):
        app, _conn, cursor = build(
            [{"rows": []}],
            actors=[{"companyId": 4, "role": "прораб", "name": "Прораб"}],
        )
        call(app.routes[("GET", "/staff")], user={"role": "прораб"})
        sql, params = cursor.calls[0]
        self.assertIn("assigned_project_history", sql)
        self.assertIn("membership.assigned_projects", sql)
        self.assertNotIn("AND COALESCE(membership.active, TRUE) = TRUE", sql)
        self.assertEqual(params[-1], ["Объект"])

    def test_aggregate_mode_is_rejected_before_query(self):
        app, _conn, cursor = build(context={"mode": "all_companies"})
        with self.assertRaises(HTTPException) as ctx:
            call(app.routes[("GET", "/staff")])
        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(cursor.calls, [])


if __name__ == "__main__":
    unittest.main()
