"""Staff directory routes.

Extracted from backend/main.py (Task 13.1, slice 39): the staff routes
with their column maps, sanitizer, access
provisioning (creates/updates the linked user account) and the
fire-with-deactivation flow that disables user logins and revokes
sessions. Shared access-scope validation stays in main.py and is
injected; password hashing and session revocation come from the
auth module.
"""

from ..money import amount_column
import json
from collections.abc import Mapping
from contextlib import closing

import psycopg2.extras
from fastapi import Depends, Header, HTTPException
from pydantic import BaseModel, Field
from typing import Optional

try:
    from backend.auth import hash_password, _revoke_user_sessions, _role_requires_2fa
    from backend.features.personal_data.masking import (
        PURPOSE_ACTIONS,
        access_description,
        clean_reason,
    )
    from backend.features.personal_data.records import mask_staff_row, plain_merged, reveal_staff_row, staff_write_values
    from backend.features.staff.assignment_history import (
        current_staff_assignment_names,
        remember_removed_project_assignments,
    )
    from backend.features.staff.assignment_sync import (
        apply_staff_assignment_change,
        lock_staff_assignment_targets,
    )
    from backend.features.staff.lifecycle import (
        dismiss_staff as apply_staff_dismissal,
        disable_staff_login,
        lifecycle_preview,
        lock_staff_lifecycle_targets,
        restore_staff as apply_staff_restore,
        staff_is_fired,
    )
except ModuleNotFoundError:
    from auth import hash_password, _revoke_user_sessions, _role_requires_2fa
    from features.personal_data.masking import (
        PURPOSE_ACTIONS,
        access_description,
        clean_reason,
    )
    from features.personal_data.records import mask_staff_row, plain_merged, reveal_staff_row, staff_write_values
    from features.staff.assignment_history import (
        current_staff_assignment_names,
        remember_removed_project_assignments,
    )
    from features.staff.assignment_sync import (
        apply_staff_assignment_change,
        lock_staff_assignment_targets,
    )
    from features.staff.lifecycle import (
        dismiss_staff as apply_staff_dismissal,
        disable_staff_login,
        lifecycle_preview,
        lock_staff_lifecycle_targets,
        restore_staff as apply_staff_restore,
        staff_is_fired,
    )


class StaffModel(BaseModel):
    name: str
    role: str = ""
    phone: str = ""
    salary: float = 0
    project: str = ""
    payType: str = "оклад"
    lastName: Optional[str] = ""
    firstName: Optional[str] = ""
    middleName: Optional[str] = ""
    birthDate: Optional[str] = ""
    citizenship: Optional[str] = ""
    address: Optional[str] = ""
    photoUrl: Optional[str] = ""
    emailWork: Optional[str] = ""
    emailPersonal: Optional[str] = ""
    phoneExtra: Optional[str] = ""
    passportSeries: Optional[str] = ""
    passportNumber: Optional[str] = ""
    passportIssuedBy: Optional[str] = ""
    passportIssuedDate: Optional[str] = ""
    inn: Optional[str] = ""
    snils: Optional[str] = ""
    specialization: Optional[str] = ""
    category: Optional[str] = ""
    employmentType: Optional[str] = ""
    hiredDate: Optional[str] = ""
    firedDate: Optional[str] = ""
    status: Optional[str] = "Активен"
    brigade: Optional[str] = ""
    bankAccount: Optional[str] = ""
    bankName: Optional[str] = ""
    bankBik: Optional[str] = ""
    bankCorr: Optional[str] = ""
    ogrnip: Optional[str] = ""
    cardNumber: Optional[str] = ""
    signatureUrl: Optional[str] = ""
    notes: Optional[str] = ""
    email: Optional[str] = ""
    password: Optional[str] = ""
    systemRole: Optional[str] = ""
    assignedProjects: list[str] = Field(default_factory=list)
    assignedPackages: list[str] = Field(default_factory=list)


class StaffAssignmentsModel(BaseModel):
    assignedProjects: list[str] = Field(default_factory=list)
    assignedPackages: Optional[list[str]] = None
    systemRole: Optional[str] = None


class StaffAccountLinkModel(BaseModel):
    userId: int = Field(gt=0)


def register_staff_module(app, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    require_roles = deps["require_roles"]
    staff_view_roles = tuple(deps.get("staff_view_roles") or ())
    staff_manage_roles = tuple(deps.get("staff_manage_roles") or ())
    staff_full_view_roles = tuple(deps.get("staff_full_view_roles") or ())
    user_project_names = deps["user_project_names"]
    safe_project_list = deps["safe_project_list"]
    prepare_user_access_scope = deps["prepare_user_access_scope"]
    date_or_none = deps["date_or_none"]
    log_audit = deps["log_audit"]
    resolve_work_company_context = deps["resolve_work_company_context"]
    effective_company_actors = deps["effective_company_actors"]

    def _positive_int(value):
        return value if type(value) is int and value > 0 else None

    def _row_value(row, key, index):
        if isinstance(row, Mapping):
            return row.get(key)
        if isinstance(row, (list, tuple)) and len(row) > index:
            return row[index]
        return None

    def _selected_actor(
        cur, current_user, action_mode, x_company_id, x_company_mode, allowed_roles
    ):
        context = resolve_work_company_context(
            cur,
            current_user,
            None,
            action_mode,
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
        )
        if (context or {}).get("mode") != "company":
            raise HTTPException(
                status_code=409,
                detail="Для сотрудников выберите одну конкретную компанию",
            )
        company_id = _positive_int(
            (context or {}).get("companyId") or (context or {}).get("company_id")
        )
        if company_id is None:
            raise HTTPException(status_code=409, detail="Компания сотрудников не определена")
        actors = [
            dict(actor or {})
            for actor in effective_company_actors(current_user, context)
            if str((actor or {}).get("role") or "").strip() in allowed_roles
        ]
        if len(actors) != 1:
            if not actors:
                return None
            raise HTTPException(
                status_code=409,
                detail="Для сотрудников выберите одну конкретную компанию",
            )
        actor = actors[0]
        actor_company_id = _positive_int(
            actor.get("companyId") or actor.get("company_id")
        )
        if actor_company_id != company_id:
            raise HTTPException(
                status_code=409,
                detail="Компания сотрудника не совпадает с выбранной компанией",
            )
        actor["companyId"] = company_id
        actor["company_id"] = company_id
        return actor

    def _actor_name(actor):
        return str(
            (actor or {}).get("name")
            or (actor or {}).get("email")
            or (actor or {}).get("id")
            or ""
        ).strip()

    def _exact_project(cur, company_id, project_name):
        project_name = str(project_name or "").strip()
        if not project_name:
            return {"id": None, "name": ""}
        cur.execute(
            """SELECT id,name
                 FROM public.projects
                WHERE name=%s AND company_id=%s
                ORDER BY id
                LIMIT 2""",
            (project_name, company_id),
        )
        rows = cur.fetchall()
        if len(rows) != 1:
            raise HTTPException(
                status_code=404,
                detail="Объект сотрудника не найден в выбранной компании",
            )
        row = rows[0]
        project_id = _positive_int(_row_value(row, "id", 0))
        exact_name = str(_row_value(row, "name", 1) or "").strip()
        if project_id is None or not exact_name:
            raise HTTPException(
                status_code=404,
                detail="Объект сотрудника не найден в выбранной компании",
            )
        return {"id": project_id, "name": exact_name}

    def _exact_staff(cur, company_id, staff_id, *, lock=None, columns="id"):
        if _positive_int(staff_id) is None:
            raise HTTPException(status_code=400, detail="Некорректный id сотрудника")
        suffix = ""
        if lock == "update":
            suffix = " FOR UPDATE"
        elif lock == "share":
            suffix = " FOR SHARE"
        cur.execute(
            f"""SELECT {columns}
                  FROM public.staff
                 WHERE id=%s AND company_id=%s
                   AND company_scope_verified IS TRUE{suffix}""",
            (staff_id, company_id),
        )
        row = cur.fetchone()
        if _positive_int(_row_value(row, "id", 0)) is None:
            raise HTTPException(
                status_code=404,
                detail="Сотрудник не найден в выбранной компании",
            )
        return row

    def staff_columns(cur):
        return f"""id, name, role, phone, {amount_column('staff', 'salary', cur)} AS salary, project, pay_type as "payType",
        last_name as "lastName", first_name as "firstName", middle_name as "middleName",
        birth_date as "birthDate", citizenship, address, photo_url as "photoUrl",
        email_work as "emailWork", email_personal as "emailPersonal", phone_extra as "phoneExtra",
        passport_series as "passportSeries", passport_number as "passportNumber",
        passport_issued_by as "passportIssuedBy", passport_issued_date as "passportIssuedDate",
        inn, snils, specialization, category,
        employment_type as "employmentType", hired_date as "hiredDate", fired_date as "firedDate",
        status, brigade, bank_account as "bankAccount", bank_name as "bankName",
        bank_bik as "bankBik", bank_corr as "bankCorr", ogrnip, card_number as "cardNumber",
        signature_url as "signatureUrl", notes,
        assigned_project_history as "assignedProjectHistory" """

    SENSITIVE_STAFF_FIELDS = {
        "salary", "birthDate", "citizenship", "address", "emailPersonal", "phoneExtra",
        "passportSeries", "passportNumber", "passportIssuedBy", "passportIssuedDate",
        "inn", "snils", "bankAccount", "bankName", "bankBik", "bankCorr", "ogrnip",
        "cardNumber", "signatureUrl", "notes",
    }

    def _sanitize_staff_for_project_roles(row: dict) -> dict:
        data = dict(row or {})
        for key in SENSITIVE_STAFF_FIELDS:
            if key in data:
                data[key] = ""
        return data

    def _staff_tuple(s, existing=None):
        def d(v):
            return v if v else None
        passport_series, passport_number, passport_issued_by, passport_issued_date = staff_write_values(s, existing)
        stored = existing or {}
        inn = plain_merged(s.inn, stored.get("inn"))
        bank_account = plain_merged(s.bankAccount, stored.get("bankAccount") or stored.get("bank_account"))
        return (s.name, s.role, s.phone, s.salary, s.project, s.payType,
                s.lastName or None, s.firstName or None, s.middleName or None,
                d(s.birthDate), s.citizenship or None, s.address or None, s.photoUrl or None,
                s.emailWork or None, s.emailPersonal or None, s.phoneExtra or None,
                passport_series or None, passport_number or None,
                passport_issued_by or None, passport_issued_date or None,
                inn or None, s.snils or None, s.specialization or None, s.category or None,
                s.employmentType or None, d(s.hiredDate), d(s.firedDate),
                s.status or "Активен", s.brigade or None,
                bank_account or None, s.bankName or None, s.bankBik or None, s.bankCorr or None,
                s.ogrnip or None, s.cardNumber or None, s.signatureUrl or None, s.notes or None)

    STAFF_INSERT_COLS = """name, role, phone, salary, project, pay_type,
        last_name, first_name, middle_name, birth_date, citizenship, address, photo_url,
        email_work, email_personal, phone_extra,
        passport_series, passport_number, passport_issued_by, passport_issued_date,
        inn, snils, specialization, category,
        employment_type, hired_date, fired_date, status, brigade,
        bank_account, bank_name, bank_bik, bank_corr, ogrnip, card_number,
        signature_url, notes, company_id, company_scope_verified"""
    STAFF_PLACEHOLDERS = ",".join(["%s"] * 39)

    STAFF_ACCESS_ROLES = (
        "директор", "зам_директора", "бухгалтер", "прораб", "главный_инженер",
        "сметчик", "мастер", "субподрядчик", "бригадир", "кладовщик", "снабженец",
        "технадзор", "стройконтроль", "менеджер_crm",
    )

    def _sync_staff_access(cur, s: StaffModel, company_id, staff_id, exact_project, actor, *, creating=False):
        if _positive_int(staff_id) is None:
            raise HTTPException(status_code=400, detail="Некорректная связь сотрудника")
        from ..company_limits.service import lock_company, require_user_capacity
        email = ((s.email or s.emailWork or "") or "").strip().lower()
        password = ((s.password or "") or "").strip()
        role = ((s.systemRole or "") or "").strip()
        has_access_input = bool(email or password or role or s.assignedProjects or s.assignedPackages)
        if not has_access_input:
            return None
        if not email or not role:
            raise HTTPException(status_code=400, detail="Для доступа сотрудника нужны системная роль и email")
        if role not in STAFF_ACCESS_ROLES:
            raise HTTPException(status_code=400, detail="Недопустимая системная роль: " + role)
        from ..company_users.access import require_role
        require_role(actor, role)
        if password:
            from ..account_registration.password_policy import ensure_new_password
            password = ensure_new_password(password)

        lock_company(cur, company_id)
        # A pre-existing staff card need not have a login yet. Check under
        # the company lock and discard the provisional insert on conflict.
        if creating:
            cur.execute(
                """SELECT id FROM public.staff
                    WHERE company_id=%s AND company_scope_verified IS TRUE
                      AND id<>%s
                      AND (LOWER(BTRIM(email_work))=%s
                           OR LOWER(BTRIM(email_personal))=%s)
                    LIMIT 1""",
                (company_id, staff_id, email, email),
            )
            if cur.fetchone():
                raise HTTPException(
                    status_code=409,
                    detail="В компании уже есть карточка с этой почтой. Обновите список и откройте её для назначения доступа.",
                )
        assigned_projects = safe_project_list(s.assignedProjects or [])
        assigned_packages = safe_project_list(s.assignedPackages or [])
        project_name = exact_project["name"]
        project_id = exact_project["id"]
        if project_name and project_name not in assigned_projects:
            assigned_projects.append(project_name)
        assigned_projects = list(dict.fromkeys(assigned_projects))
        if assigned_projects:
            cur.execute(
                """SELECT name
                     FROM public.projects
                    WHERE company_id=%s AND name=ANY(%s)
                    ORDER BY name""",
                (company_id, assigned_projects),
            )
            exact_names = {
                str(_row_value(row, "name", 0) or "").strip()
                for row in cur.fetchall()
            }
            if exact_names != set(assigned_projects):
                raise HTTPException(
                    status_code=404,
                    detail="Один из объектов доступа не найден в выбранной компании",
                )

        cur.execute(
            """SELECT u.id,u.company_id,u.email,u.role,
                      EXISTS(SELECT 1 FROM user_company_roles m WHERE m.user_id=u.id AND m.company_id<>%s) AS shared
                 FROM public.users u
                WHERE LOWER(u.email)=LOWER(%s) OR EXISTS(
                    SELECT 1 FROM user_company_roles m WHERE m.user_id=u.id AND m.company_id=%s AND m.staff_id=%s)
                ORDER BY id
                LIMIT 2
                FOR UPDATE""",
            (company_id, email, company_id, staff_id),
        )
        identity_rows = cur.fetchall()
        if len(identity_rows) > 1:
            raise HTTPException(
                status_code=409,
                detail="Email уже используется другим аккаунтом или связан с дубликатами",
            )
        existing = identity_rows[0] if identity_rows else None
        user_id = _positive_int(_row_value(existing, "id", 0))
        if not user_id and role in ("снабженец", "кладовщик") and not assigned_projects:
            raise HTTPException(status_code=400, detail="Назначьте хотя бы один объект")
        require_user_capacity(cur, company_id, user_id)
        full_name = (s.name or "Сотрудник").strip()
        if user_id:
            # A password and the global user identity are shared by all company
            # memberships. A manager of one company must never rewrite them.
            action = "updated"
            if existing.get('company_id') == company_id and not existing.get('shared'):
                if existing.get('role') in ('директор', 'зам_директора') and actor.get('role') == 'зам_директора':
                    raise HTTPException(403, 'Изменять доступ руководителя может директор')
                if user_id == actor.get('id') and role != existing.get('role'):
                    raise HTTPException(400, 'Нельзя изменить собственную роль')
                cur.execute('''UPDATE public.users SET name=%s,email=%s,role=%s,
                    project_id=%s,project_name=%s,assigned_projects=%s::jsonb,assigned_packages=%s::jsonb,
                    password=CASE WHEN %s<>'' THEN %s ELSE password END WHERE id=%s''',
                    (full_name, email, role, project_id, project_name, json.dumps(assigned_projects),
                     json.dumps(assigned_packages), password, hash_password(password) if password else '', user_id))
                if password or role != existing.get('role') or email != existing.get('email'):
                    _revoke_user_sessions(cur, user_id)
                if password: action = 'password_updated'
            elif password or email != existing.get('email', email):
                raise HTTPException(409, 'Аккаунт используется в другой компании. Здесь можно менять только доступ; email и пароль меняет владелец аккаунта')
            elif existing.get('company_id') == company_id:
                cur.execute('''UPDATE public.users
                    SET project_id=%s,project_name=%s,assigned_projects=%s::jsonb,assigned_packages=%s::jsonb
                    WHERE id=%s''',
                    (project_id, project_name, json.dumps(assigned_projects),
                     json.dumps(assigned_packages), user_id))
        else:
            if not password:
                raise HTTPException(status_code=400, detail="Для нового доступа сотрудника нужен пароль")
            cur.execute("""
                INSERT INTO public.users
                    (name,email,password,role,project_id,project_name,
                     assigned_projects,assigned_packages,active,company_id)
                VALUES (%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,TRUE,%s)
                RETURNING id
            """, (full_name, email, hash_password(password), role, project_id, project_name,
                  json.dumps(assigned_projects), json.dumps(assigned_packages), company_id))
            new_row = cur.fetchone()
            user_id = _positive_int(_row_value(new_row, "id", 0))
            if user_id is None:
                raise HTTPException(status_code=400, detail="Не удалось создать доступ сотрудника")
            action = "created"
        cur.execute(
            """SELECT user_id
                 FROM public.user_company_roles
                WHERE company_id=%s
                  AND staff_id=%s
                  AND COALESCE(active,TRUE)=TRUE
                  AND user_id<>%s
                LIMIT 1
                FOR UPDATE""",
            (company_id, staff_id, user_id),
        )
        if cur.fetchone() is not None:
            raise HTTPException(
                status_code=409,
                detail="Карточка сотрудника уже связана с другим аккаунтом",
            )
        cur.execute(
            """SELECT staff_id
                 FROM public.user_company_roles
                WHERE company_id=%s
                  AND user_id=%s
                  AND staff_id IS NOT NULL
                  AND staff_id<>%s
                  AND COALESCE(active,TRUE)=TRUE
                LIMIT 1
                FOR UPDATE""",
            (company_id, user_id, staff_id),
        )
        if cur.fetchone() is not None:
            raise HTTPException(
                status_code=409,
                detail="Аккаунт уже связан с другой карточкой сотрудника",
            )
        previous_assignments = current_staff_assignment_names(
            cur, company_id, staff_id, project_name
        )
        cur.execute(
            """UPDATE public.user_company_roles
                  SET active=FALSE,updated_at=NOW()
                WHERE user_id=%s AND company_id=%s AND role<>%s AND active IS TRUE""",
            (user_id, company_id, role),
        )
        cur.execute(
            """INSERT INTO public.user_company_roles
                   (user_id,company_id,staff_id,role,assigned_projects,assigned_packages,
                    active,is_default,updated_at)
                VALUES (%s,%s,%s,%s,%s::jsonb,%s::jsonb,TRUE,FALSE,NOW())
                ON CONFLICT (user_id,company_id,role) DO UPDATE
                  SET staff_id=EXCLUDED.staff_id,
                      assigned_projects=EXCLUDED.assigned_projects,
                      assigned_packages=EXCLUDED.assigned_packages,
                      active=TRUE,updated_at=NOW()""",
            (
                user_id,
                company_id,
                staff_id,
                role,
                json.dumps(assigned_projects),
                json.dumps(assigned_packages),
            ),
        )
        remember_removed_project_assignments(
            cur,
            company_id,
            staff_id,
            previous_assignments,
            assigned_projects,
        )
        return {
            "id": user_id,
            "email": email,
            "role": role,
            "action": action,
            "assignedProjects": assigned_projects,
            "assignedPackages": assigned_packages,
        }

    def _notice_staff_password(access, actor):
        if not access or access.get("action") != "password_updated":
            return
        from ..password_reset.notices import notify_changed
        log_audit(user_name=actor.get("name") or str(actor.get("id")), user_role=actor.get("role"),
                  action="password_change", entity_type="user", entity_id=access["id"],
                  description="Пароль изменён через карточку сотрудника")
        notify_changed(access["email"], deps.get("send_email"), deps.get("skip_password_reset_email"))

    @app.get("/staff")
    def get_staff(
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        with closing(get_db()) as conn, closing(
            conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        ) as cur:
            actor = _selected_actor(
                cur, current_user, "read", x_company_id, x_company_mode,
                staff_view_roles,
            )
            if actor is None:
                return []
            company_id = actor["companyId"]
            role = actor.get("role")
            where = ["company_id=%s", "company_scope_verified IS TRUE"]
            params = [company_id]
            if role in ("прораб", "главный_инженер") and role not in staff_manage_roles:
                projects = user_project_names(actor)
                if not projects:
                    return []
                where.append(
                    "("
                    "project = ANY(%s) OR EXISTS ("
                    "SELECT 1 FROM public.user_company_roles membership "
                    "WHERE membership.company_id = public.staff.company_id "
                    "AND membership.staff_id = public.staff.id "
                    "AND EXISTS ("
                    "SELECT 1 FROM jsonb_array_elements_text("
                    "COALESCE(membership.assigned_projects, '[]'::jsonb)"
                    ") assigned(name) WHERE assigned.name = ANY(%s)"
                    ")) OR EXISTS ("
                    "SELECT 1 FROM jsonb_array_elements_text("
                    "COALESCE(assigned_project_history, '[]'::jsonb)"
                    ") history(name) WHERE history.name = ANY(%s)"
                    "))"
                )
                params.extend([projects, projects, projects])
            cur.execute(
                "SELECT " + staff_columns(cur) + " FROM public.staff WHERE "
                + " AND ".join(where) + " ORDER BY id",
                tuple(params),
            )
            rows = cur.fetchall()
            access_by_staff = {}
            if role in staff_view_roles:
                cur.execute(
                    """SELECT DISTINCT ON (membership.staff_id)
                              membership.staff_id,
                              account.id AS "accessUserId",
                              account.email AS "accessEmail",
                              membership.role AS "accessRole",
                              membership.assigned_projects AS "accessAssignedProjects",
                              membership.assigned_packages AS "accessAssignedPackages",
                              (COALESCE(membership.active,TRUE)=TRUE
                               AND COALESCE(account.active,TRUE)=TRUE) AS "accessActive"
                         FROM public.user_company_roles membership
                         JOIN public.users account ON account.id=membership.user_id
                        WHERE membership.company_id=%s
                          AND membership.staff_id IS NOT NULL
                        ORDER BY membership.staff_id,
                                 (COALESCE(membership.active,TRUE)=TRUE
                                  AND COALESCE(account.active,TRUE)=TRUE) DESC,
                                 membership.id DESC""",
                    (company_id,),
                )
                for access_row in cur.fetchall():
                    staff_id = _positive_int(_row_value(access_row, "staff_id", 0))
                    if staff_id is None:
                        continue
                    raw_active = _row_value(access_row, "accessActive", 6)
                    access_active = True if raw_active is None else bool(raw_active)
                    assigned_projects = safe_project_list(
                        _row_value(access_row, "accessAssignedProjects", 4) or []
                    )
                    assigned_packages = safe_project_list(
                        _row_value(access_row, "accessAssignedPackages", 5) or []
                    )
                    access_role = str(
                        _row_value(access_row, "accessRole", 3) or ""
                    ).strip()
                    if access_active:
                        access_by_staff[staff_id] = {
                            "accessActive": True,
                            "accessUserId": _positive_int(
                                _row_value(access_row, "accessUserId", 1)
                            ),
                            "accessRole": access_role,
                            "accessAssignedProjects": assigned_projects,
                            "accessAssignedPackages": assigned_packages,
                        }
                        if role in staff_full_view_roles:
                            access_by_staff[staff_id]["accessEmail"] = str(
                                _row_value(access_row, "accessEmail", 2) or ""
                            ).strip()
                    else:
                        access_by_staff[staff_id] = {
                            "accessActive": False,
                            "lastAccessRole": access_role,
                            "lastAssignedProjects": assigned_projects,
                            "lastAssignedPackages": assigned_packages,
                        }
        result = []
        for r in rows:
            d = dict(r)
            d.update(access_by_staff.get(_positive_int(d.get("id")), {}))
            if role in ("прораб", "главный_инженер") and role not in staff_manage_roles:
                d = _sanitize_staff_for_project_roles(d)
            elif role in staff_full_view_roles:
                d = mask_staff_row(d)
            else:
                d = _sanitize_staff_for_project_roles(d)
            d["companyId"] = company_id
            if role in ("зам_директора", "главный_инженер"):
                d.pop("salary", None)
            if role == "главный_инженер":
                d.pop("payType", None)
            for k in ("birthDate", "passportIssuedDate", "hiredDate", "firedDate"):
                d[k] = str(d[k]) if d.get(k) else ""
            for k in list(d.keys()):
                if d[k] is None:
                    d[k] = ""
            d["assignedProjectHistory"] = safe_project_list(
                d.get("assignedProjectHistory") or []
            )
            result.append(d)
        return result

    def _audit_staff(actor, action, staff_id, subject, reason):
        try:
            log_audit(
                _actor_name(actor),
                actor.get("role", ""),
                action,
                "staff",
                staff_id,
                access_description(subject, reason),
                "",
                user_id=actor.get("id"),
                owner_scope="company",
                company_id=actor.get("companyId"),
            )
        except Exception:
            pass

    @app.get("/staff/{staff_id}/reveal")
    def reveal_staff(
        staff_id: int,
        reason: str = "",
        purpose: str = "reveal",
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        why = clean_reason(reason)
        action = PURPOSE_ACTIONS.get(purpose)
        if not why:
            raise HTTPException(400, "Укажите причину просмотра: от 3 до 500 символов")
        if not action:
            raise HTTPException(400, "Неизвестная цель просмотра")
        with closing(get_db()) as conn, closing(
            conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        ) as cur:
            actor = _selected_actor(
                cur, current_user, "read", x_company_id, x_company_mode,
                staff_full_view_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Полные персональные данные сотрудника вам недоступны")
            row = _exact_staff(cur, actor["companyId"], staff_id, columns=staff_columns(cur))
            data = reveal_staff_row(dict(row))
            if actor.get("role") in ("зам_директора", "главный_инженер"):
                data.pop("salary", None)
            if actor.get("role") == "главный_инженер":
                data.pop("payType", None)
            for key in ("birthDate", "passportIssuedDate", "hiredDate", "firedDate"):
                if data.get(key) and data[key] != "••••":
                    data[key] = str(data[key])
        # log_audit checks out its own connection, including with a one-slot pool.
        _audit_staff(actor, action, staff_id, data.get("name") or staff_id, why)
        return data

    @app.post("/staff/current-user-link")
    def link_current_user_to_staff(
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "write", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для сотрудников")
            company_id = actor["companyId"]
            user_id = _positive_int(actor.get("id"))
            membership_id = _positive_int(
                actor.get("membershipId") or actor.get("membership_id")
            )
            role = str(actor.get("role") or "").strip()
            email = str(actor.get("email") or "").strip().lower()
            name = _actor_name(actor)
            if user_id is None or membership_id is None or not email or not role:
                raise HTTPException(
                    status_code=409,
                    detail="Основной аккаунт выбранной компании не определён",
                )

            cur.execute(
                """SELECT id,user_id,company_id,staff_id,role
                     FROM public.user_company_roles
                    WHERE id=%s AND user_id=%s AND company_id=%s AND role=%s
                      AND COALESCE(active,TRUE)=TRUE
                    FOR UPDATE""",
                (membership_id, user_id, company_id, role),
            )
            membership = cur.fetchone()
            if _positive_int(_row_value(membership, "id", 0)) is None:
                raise HTTPException(
                    status_code=409,
                    detail="Активная роль основного аккаунта не найдена",
                )

            linked_staff_id = _positive_int(_row_value(membership, "staff_id", 3))
            if linked_staff_id is not None:
                staff_row = _exact_staff(
                    cur, company_id, linked_staff_id,
                    columns="id,name,email_work",
                )
                return {
                    "ok": True,
                    "created": False,
                    "staffId": linked_staff_id,
                    "email": str(_row_value(staff_row, "email_work", 2) or email),
                }

            cur.execute(
                """SELECT id
                     FROM public.staff
                    WHERE company_id=%s
                      AND company_scope_verified IS TRUE
                      AND (LOWER(BTRIM(email_work))=%s
                           OR LOWER(BTRIM(email_personal))=%s)
                    ORDER BY id
                    LIMIT 2
                    FOR UPDATE""",
                (company_id, email, email),
            )
            matching_staff = list(cur.fetchall() or [])
            if len(matching_staff) > 1:
                raise HTTPException(
                    status_code=409,
                    detail="Email связан с несколькими сотрудниками",
                )

            created = not matching_staff
            if matching_staff:
                staff_id = _positive_int(_row_value(matching_staff[0], "id", 0))
            else:
                human_role = {
                    "директор": "Директор",
                    "зам_директора": "Заместитель директора",
                }.get(role, role.replace("_", " ").strip().title())
                cur.execute(
                    """INSERT INTO public.staff
                              (name,role,salary,pay_type,email_work,status,
                               company_id,company_scope_verified)
                         VALUES (%s,%s,0,'оклад',%s,'Активен',%s,TRUE)
                      RETURNING id""",
                    (name or email, human_role, email, company_id),
                )
                staff_id = _positive_int(_row_value(cur.fetchone(), "id", 0))
            if staff_id is None:
                raise HTTPException(status_code=409, detail="Карточка сотрудника не определена")

            cur.execute(
                """SELECT user_id
                     FROM public.user_company_roles
                    WHERE company_id=%s AND staff_id=%s
                      AND COALESCE(active,TRUE)=TRUE AND user_id<>%s
                    LIMIT 1
                    FOR UPDATE""",
                (company_id, staff_id, user_id),
            )
            if cur.fetchone() is not None:
                raise HTTPException(
                    status_code=409,
                    detail="Карточка сотрудника уже связана с другим аккаунтом",
                )

            cur.execute(
                """UPDATE public.user_company_roles
                      SET staff_id=%s,updated_at=NOW()
                    WHERE id=%s AND user_id=%s AND company_id=%s
                      AND COALESCE(active,TRUE)=TRUE""",
                (staff_id, membership_id, user_id, company_id),
            )
            if cur.rowcount != 1:
                raise HTTPException(
                    status_code=409,
                    detail="Не удалось связать основной аккаунт с сотрудником",
                )
            conn.commit()
            log_audit(
                _actor_name(actor), role, "link", "staff", staff_id,
                "Основной аккаунт связан с карточкой сотрудника", "",
            )
            return {
                "ok": True,
                "created": created,
                "staffId": staff_id,
                "email": email,
            }
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.post("/staff/{staff_id}/link-account")
    def link_staff_account(
        staff_id: int,
        data: StaffAccountLinkModel,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        """Bind an existing company performer login to one staff card by id."""
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "write", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для сотрудников")
            company_id = actor["companyId"]
            # Lock the selected account and all of its memberships before the
            # staff card.  Assignment/lifecycle writers use the same order;
            # keeping it here prevents deadlocks during relinking.
            cur.execute(
                """SELECT id FROM public.users
                     WHERE id=%s AND COALESCE(active,TRUE) IS TRUE
                     FOR UPDATE""",
                (data.userId,),
            )
            if cur.fetchone() is None:
                raise HTTPException(status_code=404, detail="Аккаунт не найден")
            cur.execute(
                """SELECT id
                     FROM public.user_company_roles
                    WHERE user_id=%s
                    ORDER BY COALESCE(active,TRUE) DESC, id DESC
                    FOR UPDATE""",
                (data.userId,),
            )
            cur.fetchall()
            staff_row = _exact_staff(cur, company_id, staff_id, lock="update", columns="id,name,status")
            if staff_is_fired(staff_row.get("status")):
                raise HTTPException(status_code=409, detail="Сначала восстановите карточку сотрудника")
            cur.execute(
                """SELECT m.id,m.user_id,m.staff_id,m.role,m.active,
                          u.name,u.email,u.active AS user_active
                     FROM public.user_company_roles m
                     JOIN public.users u ON u.id=m.user_id
                    WHERE m.user_id=%s AND m.company_id=%s
                      AND COALESCE(m.active,TRUE) IS TRUE
                      AND COALESCE(u.active,TRUE) IS TRUE
                    ORDER BY m.id LIMIT 2""",
                (data.userId, company_id),
            )
            memberships = list(cur.fetchall() or [])
            if len(memberships) != 1:
                raise HTTPException(status_code=404, detail="Аккаунт не найден в выбранной компании")
            membership = memberships[0]
            if membership.get("role") not in ("мастер", "субподрядчик", "бригадир"):
                raise HTTPException(status_code=400, detail="Связать с ЖПР можно только аккаунт мастера, бригадира или субподрядчика")
            current_staff_id = _positive_int(membership.get("staff_id"))
            if current_staff_id is not None and current_staff_id != staff_id:
                raise HTTPException(status_code=409, detail="Аккаунт уже связан с другой карточкой сотрудника")
            cur.execute(
                """SELECT user_id FROM public.user_company_roles
                    WHERE company_id=%s AND staff_id=%s
                      AND COALESCE(active,TRUE) IS TRUE AND user_id<>%s
                    LIMIT 1 FOR UPDATE""",
                (company_id, staff_id, data.userId),
            )
            if cur.fetchone() is not None:
                raise HTTPException(status_code=409, detail="Карточка сотрудника уже связана с другим аккаунтом")
            if current_staff_id == staff_id:
                return {"ok": True, "staffId": staff_id, "userId": data.userId,
                        "email": membership.get("email"), "linked": False}
            cur.execute(
                """UPDATE public.user_company_roles
                      SET staff_id=%s,updated_at=NOW()
                    WHERE id=%s AND company_id=%s AND user_id=%s
                      AND COALESCE(active,TRUE) IS TRUE""",
                (staff_id, membership["id"], company_id, data.userId),
            )
            if cur.rowcount != 1:
                raise HTTPException(status_code=409, detail="Не удалось связать аккаунт с карточкой сотрудника")
            conn.commit()
            log_audit(
                _actor_name(actor), actor.get("role", ""), "link", "staff", staff_id,
                "Существующий аккаунт исполнителя связан с карточкой сотрудника", "",
            )
            return {"ok": True, "staffId": staff_id, "userId": data.userId,
                    "email": membership.get("email"), "linked": True}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    def _link_staff_card_by_email(cur, company_id, staff_id, staff):
        """Connect a card to one same-company account when the email already exists."""
        emails = []
        for value in (getattr(staff, "email", None), getattr(staff, "emailWork", None), getattr(staff, "emailPersonal", None)):
            email = str(value or "").strip().lower()
            if email and email not in emails:
                emails.append(email)
        if not emails:
            return None
        from ..contractor_identity.selection import link_staff_account_by_email
        return link_staff_account_by_email(cur, company_id, staff_id, emails)

    @app.post("/staff")
    def create_staff(
        s: StaffModel,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "create", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для сотрудников")
            company_id = actor["companyId"]
            project = _exact_project(cur, company_id, s.project)
            if actor.get("role") == "зам_директора" and s.salary:
                raise HTTPException(403, "Нет доступа к зарплате")
            values = list(_staff_tuple(s))
            values[4] = project["name"]
            cur.execute(
                "INSERT INTO public.staff (" + STAFF_INSERT_COLS + ") VALUES ("
                + STAFF_PLACEHOLDERS + ") RETURNING id",
                tuple(values) + (company_id, True),
            )
            new_id = _positive_int(_row_value(cur.fetchone(), "id", 0))
            if new_id is None:
                raise HTTPException(status_code=400, detail="Не удалось создать сотрудника")
            access = _sync_staff_access(cur, s, company_id, new_id, project, actor, creating=True)
            if access is None:
                _link_staff_card_by_email(cur, company_id, new_id, s)
            conn.commit()
            _notice_staff_password(access, actor)
            log_audit(
                _actor_name(actor), actor.get("role", ""),
                "create",
                "staff",
                new_id,
                ("Создан сотрудник: " + str(s.name or "") + ", роль " + str(s.role or ""))[:250],
                s.project or "",
            )
            return {"id": new_id, "ok": True, "access": access}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.put("/staff/{id}")
    def update_staff(
        id: int,
        s: StaffModel,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "write", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для сотрудников")
            company_id = actor["companyId"]
            project = _exact_project(cur, company_id, s.project)
            existing = _exact_staff(cur, company_id, id, lock="update", columns=staff_columns(cur))
            existing_fired = staff_is_fired(existing.get("status"), existing.get("firedDate"))
            next_fired = staff_is_fired(s.status, s.firedDate)
            if next_fired and not existing_fired:
                raise HTTPException(
                    status_code=409,
                    detail="Для увольнения используйте отдельное действие «Уволить»",
                )
            if existing_fired and not next_fired:
                raise HTTPException(
                    status_code=409,
                    detail="Для восстановления используйте отдельное действие «Восстановить»",
                )
            if existing_fired and (s.password or "").strip():
                raise HTTPException(
                    status_code=409,
                    detail="У уволенного сотрудника нельзя менять вход и назначения. Сначала восстановите карточку.",
                )
            previous_assignments = current_staff_assignment_names(
                cur, company_id, id, existing.get("project") or ""
            )
            values = list(_staff_tuple(s, existing))
            if actor.get("role") == "зам_директора":
                if s.salary:
                    raise HTTPException(403, "Нет доступа к зарплате")
                values[3] = existing.get("salary")
            values[4] = existing.get("project") if existing_fired else project["name"]
            cur.execute("""UPDATE staff SET name=%s, role=%s, phone=%s, salary=%s, project=%s, pay_type=%s,
                last_name=%s, first_name=%s, middle_name=%s, birth_date=%s, citizenship=%s, address=%s, photo_url=%s,
                email_work=%s, email_personal=%s, phone_extra=%s,
                passport_series=%s, passport_number=%s, passport_issued_by=%s, passport_issued_date=%s,
                inn=%s, snils=%s, specialization=%s, category=%s,
                employment_type=%s, hired_date=%s, fired_date=%s, status=%s, brigade=%s,
                bank_account=%s, bank_name=%s, bank_bik=%s, bank_corr=%s, ogrnip=%s, card_number=%s,
                signature_url=%s, notes=%s
                WHERE id=%s AND company_id=%s
                  AND company_scope_verified IS TRUE""", tuple(values) + (id, company_id))
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail="Сотрудник не найден")
            access = None
            if existing_fired:
                current_assignments = previous_assignments
            else:
                access = _sync_staff_access(cur, s, company_id, id, project, actor)
                if access is None:
                    _link_staff_card_by_email(cur, company_id, id, s)
                current_assignments = (
                    access.get("assignedProjects")
                    if access
                    else current_staff_assignment_names(
                        cur, company_id, id, project["name"]
                    )
                )
                remember_removed_project_assignments(
                    cur,
                    company_id,
                    id,
                    previous_assignments,
                    current_assignments or [project["name"]],
                )
            conn.commit()
            _notice_staff_password(access, actor)
            log_audit(
                _actor_name(actor), actor.get("role", ""),
                "update",
                "staff",
                id,
                ("Обновлен сотрудник: " + str(s.name or "") + ", роль " + str(s.role or ""))[:250],
                s.project or "",
            )
            return {"ok": True, "access": access}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.put("/staff/{staff_id}/assignments")
    def update_staff_assignments(
        staff_id: int,
        data: StaffAssignmentsModel,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "write", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для сотрудников")
            company_id = actor["companyId"]
            lock_staff_assignment_targets(cur, company_id, staff_id)
            current = _exact_staff(
                cur, company_id, staff_id, lock="update",
                columns="id,status,fired_date",
            )
            if staff_is_fired(current.get("status"), current.get("fired_date")):
                raise HTTPException(
                    status_code=409,
                    detail="У уволенного сотрудника нельзя менять назначения. Сначала восстановите карточку.",
                )
            result = apply_staff_assignment_change(
                cur,
                company_id,
                staff_id,
                assigned_projects=data.assignedProjects,
                assigned_packages=data.assignedPackages,
                system_role=data.systemRole,
                actor=actor,
                revoke_sessions=_revoke_user_sessions,
                requires_2fa=_role_requires_2fa,
            )
            conn.commit()
            log_audit(
                _actor_name(actor), actor.get("role", ""),
                "update",
                "staff",
                staff_id,
                "Обновлены назначения сотрудника",
                result.get("project") or "",
            )
            return {"ok": True, **result}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.delete("/staff/{id}")
    def delete_staff(
        id: int,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "write", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для сотрудников")
            company_id = actor["companyId"]
            lock_staff_lifecycle_targets(cur, company_id, id)
            staff_row = _exact_staff(
                cur, company_id, id, lock="update",
                columns=("id,name,role,COALESCE(project,'') AS project,"
                         "email_work,email_personal,status,fired_date"),
            )
            result = apply_staff_dismissal(
                cur, company_id, id, staff_row, revoke_sessions=_revoke_user_sessions,
            )
            conn.commit()
            log_audit(
                _actor_name(actor), actor.get("role", ""),
                "deactivate",
                "staff",
                id,
                ("Сотрудник уволен: " + str(staff_row.get("name") or "") + ", роль " + str(staff_row.get("role") or ""))[:250],
                staff_row.get("project") or "",
            )
            return result
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.get("/staff/{staff_id}/lifecycle")
    def get_staff_lifecycle(
        staff_id: int,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "read", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для сотрудников")
            return lifecycle_preview(cur, actor["companyId"], staff_id, actor)
        finally:
            cur.close()
            conn.close()

    @app.post("/staff/{staff_id}/disable-login")
    def disable_staff_login_route(
        staff_id: int,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "write", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для сотрудников")
            company_id = actor["companyId"]
            lock_staff_lifecycle_targets(cur, company_id, staff_id)
            staff_row = _exact_staff(
                cur, company_id, staff_id, lock="update",
                columns=("id,name,role,COALESCE(project,'') AS project,"
                         "email_work,email_personal,status,fired_date"),
            )
            if staff_is_fired(staff_row.get("status"), staff_row.get("fired_date")):
                raise HTTPException(
                    status_code=409,
                    detail="Сотрудник уже уволен, вход в компанию закрыт",
                )
            result = disable_staff_login(
                cur, company_id, staff_id, staff_row, revoke_sessions=_revoke_user_sessions,
            )
            conn.commit()
            log_audit(
                _actor_name(actor), actor.get("role", ""),
                "deactivate",
                "staff",
                staff_id,
                ("Отключён вход сотрудника: " + str(staff_row.get("name") or ""))[:250],
                staff_row.get("project") or "",
            )
            return {"ok": True, "status": staff_row.get("status") or "Активен", **result}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.post("/staff/{staff_id}/restore")
    def restore_staff_route(
        staff_id: int,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "write", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для сотрудников")
            company_id = actor["companyId"]
            from ..company_limits.service import lock_company
            lock_company(cur, company_id)
            lock_staff_lifecycle_targets(cur, company_id, staff_id)
            result = apply_staff_restore(cur, company_id, staff_id, actor)
            conn.commit()
            log_audit(
                _actor_name(actor), actor.get("role", ""),
                "restore",
                "staff",
                staff_id,
                "Сотрудник восстановлен",
                "",
            )
            return result
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.get("/staff/{staff_id}/profile")
    def get_staff_profile(
        staff_id: int,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_view_roles)),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "read", x_company_id, x_company_mode,
                staff_view_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Нет доступа к сотрудникам")
            company_id = actor["companyId"]
            row = _exact_staff(
                cur, company_id, staff_id,
                columns=("id,name,COALESCE(project,'') AS project,"
                         "email_work,email_personal"),
            )
            staff_name = str(_row_value(row, "name", 1) or "")
            staff_project = str(_row_value(row, "project", 2) or "")
            emails = sorted({
                str(_row_value(row, "email_work", 3) or "").strip().lower(),
                str(_row_value(row, "email_personal", 4) or "").strip().lower(),
            } - {""})

            cur.execute(
                "SELECT name FROM public.projects WHERE company_id=%s ORDER BY name",
                (company_id,),
            )
            company_projects = [
                str(_row_value(item, "name", 0) or "") for item in cur.fetchall()
            ]
            full_view = actor.get("role") in staff_full_view_roles
            if full_view:
                allowed_staff_projects = company_projects
            else:
                assigned = set(user_project_names(actor))
                allowed_staff_projects = [name for name in company_projects if name in assigned]
                if staff_project not in allowed_staff_projects:
                    raise HTTPException(
                        status_code=403,
                        detail="Нет доступа к карточке сотрудника этого объекта",
                    )

            custom = []
            if full_view:
                cur.execute(
                    """SELECT id,doc_type,title,file_url,status,signed_at,
                              expires_at,notes,created_at
                         FROM public.staff_documents
                        WHERE staff_id=%s ORDER BY id DESC""",
                    (staff_id,),
                )
                for item in cur.fetchall():
                    custom.append({
                        "id": _row_value(item, "id", 0),
                        "docType": _row_value(item, "doc_type", 1),
                        "title": _row_value(item, "title", 2) or "",
                        "fileUrl": _row_value(item, "file_url", 3) or "",
                        "status": _row_value(item, "status", 4) or "",
                        "signedAt": str(_row_value(item, "signed_at", 5) or ""),
                        "expiresAt": str(_row_value(item, "expires_at", 6) or ""),
                        "notes": _row_value(item, "notes", 7) or "",
                        "createdAt": str(_row_value(item, "created_at", 8) or ""),
                    })

            user_id = None
            if emails:
                cur.execute(
                    """SELECT u.id
                         FROM public.users u
                         JOIN public.user_company_roles membership
                           ON membership.user_id=u.id
                          AND membership.company_id=%s
                          AND membership.active IS TRUE
                        WHERE LOWER(COALESCE(u.email,''))=ANY(%s)
                        ORDER BY u.id LIMIT 2""",
                    (company_id, emails),
                )
                linked = cur.fetchall()
                if len(linked) == 1:
                    user_id = _positive_int(_row_value(linked[0], "id", 0))

            contracts_list = []
            acts_list = []
            pd_consents = []
            if allowed_staff_projects:
                cur.execute(
                    """SELECT id,contract_number,project,start_date,end_date
                         FROM public.contracts
                        WHERE company_id=%s AND master_id=%s AND project=ANY(%s)
                        ORDER BY id DESC""",
                    (company_id, staff_id, allowed_staff_projects),
                )
                for item in cur.fetchall():
                    contracts_list.append({
                        "id": _row_value(item, "id", 0),
                        "contractNumber": _row_value(item, "contract_number", 1) or "",
                        "project": _row_value(item, "project", 2) or "",
                        "startDate": str(_row_value(item, "start_date", 3) or ""),
                        "endDate": str(_row_value(item, "end_date", 4) or ""),
                        "signedAt": "", "status": "",
                    })
                cur.execute(
                    """SELECT id,project,COALESCE(work_package,'') AS work_package,
                              period_start,period_end,total_amount,paid_amount,status
                         FROM public.interim_acts
                        WHERE company_id=%s AND master_id=%s AND project=ANY(%s)
                        ORDER BY id DESC""",
                    (company_id, staff_id, allowed_staff_projects),
                )
                for item in cur.fetchall():
                    item_id = _row_value(item, "id", 0)
                    acts_list.append({
                        "id": item_id, "actNumber": str(item_id),
                        "project": _row_value(item, "project", 1) or "",
                        "workPackage": _row_value(item, "work_package", 2) or "",
                        "periodFrom": str(_row_value(item, "period_start", 3) or ""),
                        "periodTo": str(_row_value(item, "period_end", 4) or ""),
                        "totalAmount": float(_row_value(item, "total_amount", 5) or 0),
                        "paidAmount": float(_row_value(item, "paid_amount", 6) or 0),
                        "status": _row_value(item, "status", 7) or "", "createdAt": "",
                    })
            if user_id is not None and full_view:
                cur.execute(
                    """SELECT id,signed_at,scan_url,uploaded_by
                         FROM public.pd_consents
                        WHERE user_id=%s ORDER BY id DESC""",
                    (user_id,),
                )
                for item in cur.fetchall():
                    pd_consents.append({
                        "id": _row_value(item, "id", 0),
                        "signedAt": _row_value(item, "signed_at", 1) or "",
                        "scanUrl": _row_value(item, "scan_url", 2) or "",
                        "uploadedBy": _row_value(item, "uploaded_by", 3) or "",
                    })

            tb_entries = []
            works = []
            if allowed_staff_projects:
                cur.execute(
                    """SELECT t.id,p.name AS project_name,t.instructor,t.instruction_type,t.date
                         FROM public.tb_journal t JOIN public.projects p
                           ON p.id=t.project_id AND p.company_id=t.company_id
                        WHERE t.company_id=%s AND t.master_name=%s AND p.name=ANY(%s)
                        ORDER BY t.id DESC LIMIT 20""",
                    (company_id, staff_name, allowed_staff_projects),
                )
                for item in cur.fetchall():
                    tb_entries.append({
                        "id": _row_value(item, "id", 0),
                        "projectName": _row_value(item, "project_name", 1) or "",
                        "instructor": _row_value(item, "instructor", 2) or "",
                        "instructionType": _row_value(item, "instruction_type", 3) or "",
                        "date": str(_row_value(item, "date", 4) or ""),
                    })
                cur.execute(
                    """SELECT project,description,quantity,unit,total,date,status
                         FROM public.work_journal
                        WHERE company_id=%s AND master_name=%s AND project=ANY(%s)
                        ORDER BY id DESC LIMIT 50""",
                    (company_id, staff_name, allowed_staff_projects),
                )
                for item in cur.fetchall():
                    works.append({
                        "project": _row_value(item, "project", 0) or "",
                        "description": _row_value(item, "description", 1) or "",
                        "quantity": float(_row_value(item, "quantity", 2) or 0),
                        "unit": _row_value(item, "unit", 3) or "",
                        "total": float(_row_value(item, "total", 4) or 0),
                        "date": str(_row_value(item, "date", 5) or ""),
                        "status": _row_value(item, "status", 6) or "",
                    })

            return {
                "staffId": staff_id,
                "staffName": staff_name,
                "userId": user_id,
                "customDocuments": custom,
                "contracts": contracts_list,
                "acts": acts_list,
                "pdConsents": pd_consents,
                "tbJournal": tb_entries,
                "workJournal": works,
            }
        finally:
            cur.close()
            conn.close()

    @app.post("/staff/{staff_id}/documents")
    def add_staff_document(
        staff_id: int,
        data: dict,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "create", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для документов")
            company_id = actor["companyId"]
            _exact_staff(cur, company_id, staff_id, lock="share")
            signed_at = date_or_none(data.get("signedAt") or data.get("signed_at"))
            expires_at = date_or_none(data.get("expiresAt") or data.get("expires_at"))
            cur.execute(
                """INSERT INTO public.staff_documents
                       (staff_id,doc_type,title,file_url,status,signed_at,
                        expires_at,notes,created_by)
                    VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (
                    staff_id, data.get("docType", "другое"), data.get("title", ""),
                    data.get("fileUrl", "") or None,
                    data.get("status", "действует"), signed_at, expires_at,
                    data.get("notes", ""), _actor_name(actor),
                ),
            )
            new_id = _positive_int(_row_value(cur.fetchone(), "id", 0))
            if new_id is None:
                raise HTTPException(status_code=400, detail="Не удалось создать документ")
            conn.commit()
            return {"id": new_id, "ok": True}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.delete("/staff-documents/{doc_id}")
    def delete_staff_document(
        doc_id: int,
        x_company_id: Optional[str] = Header(None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(None, alias="X-Company-Mode"),
        _current_user: dict = Depends(require_roles(*staff_manage_roles)),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = _selected_actor(
                cur, _current_user, "write", x_company_id, x_company_mode,
                staff_manage_roles,
            )
            if actor is None:
                raise HTTPException(status_code=403, detail="Недостаточно прав для документов")
            company_id = actor["companyId"]
            cur.execute(
                """SELECT document.id,document.staff_id
                     FROM public.staff_documents document
                     JOIN public.staff staff_row ON staff_row.id=document.staff_id
                    WHERE document.id=%s AND staff_row.company_id=%s
                      AND staff_row.company_scope_verified IS TRUE
                    FOR UPDATE OF document,staff_row""",
                (doc_id, company_id),
            )
            row = cur.fetchone()
            document_id = _positive_int(_row_value(row, "id", 0))
            staff_id = _positive_int(_row_value(row, "staff_id", 1))
            if document_id is None or staff_id is None:
                raise HTTPException(status_code=404, detail="Документ сотрудника не найден")
            cur.execute(
                "DELETE FROM public.staff_documents WHERE id=%s AND staff_id=%s",
                (document_id, staff_id),
            )
            if cur.rowcount == 0:
                raise HTTPException(status_code=404, detail="Документ сотрудника не найден")
            conn.commit()
            return {"ok": True}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()
