"""Dismissal, login disable and restore keep work history while access matches assignments."""
import json

from fastapi import HTTPException

from .assignment_history import _as_names, current_staff_assignment_names
from .assignment_sync import next_primary_project, staff_primary_project

FIRED_STATUSES = frozenset({"Уволен", "Уволена"})


def _row_value(row, key, index=0):
    if row is None:
        return None
    if isinstance(row, dict):
        return row.get(key)
    if isinstance(row, (list, tuple)) and len(row) > index:
        return row[index]
    return None


def _positive_int(value):
    return value if type(value) is int and value > 0 else None


def staff_is_fired(status, fired_date=""):
    if str(status or "").strip() in FIRED_STATUSES:
        return True
    return bool(str(fired_date or "").strip())


def _json_list(values):
    return json.dumps(_as_names(values), ensure_ascii=False)


def lock_staff_lifecycle_targets(cur, company_id, staff_id):
    """Lock the linked account first, including an already disabled membership."""
    cur.execute(
        """SELECT id
             FROM public.staff
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (staff_id, company_id),
    )
    if _positive_int(_row_value(cur.fetchone(), "id", 0)) is None:
        raise HTTPException(
            status_code=404,
            detail="Сотрудник не найден в выбранной компании",
        )
    cur.execute(
        """SELECT user_id
             FROM public.user_company_roles
            WHERE company_id=%s AND staff_id=%s
            ORDER BY COALESCE(active, TRUE) DESC, id DESC
            LIMIT 1""",
        (company_id, staff_id),
    )
    user_id = _positive_int(_row_value(cur.fetchone(), "user_id", 0))
    if user_id:
        cur.execute(
            "SELECT id FROM public.users WHERE id=%s FOR UPDATE",
            (user_id,),
        )
        if _positive_int(_row_value(cur.fetchone(), "id", 0)) is None:
            raise HTTPException(
                status_code=409,
                detail="Связанный аккаунт сотрудника не найден",
            )
        cur.execute(
            """SELECT id
                 FROM public.user_company_roles
                WHERE user_id=%s
                ORDER BY active DESC, id DESC
                FOR UPDATE""",
            (user_id,),
        )
        cur.fetchall()
    cur.execute(
        """SELECT id
             FROM public.staff
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE
            FOR UPDATE""",
        (staff_id, company_id),
    )
    if _positive_int(_row_value(cur.fetchone(), "id", 0)) is None:
        raise HTTPException(
            status_code=404,
            detail="Сотрудник не найден в выбранной компании",
        )
    return user_id


def latest_staff_membership(cur, company_id, staff_id):
    cur.execute(
        """SELECT membership.id,
                  membership.user_id,
                  membership.role,
                  membership.assigned_projects,
                  membership.assigned_packages,
                  membership.active,
                  account.company_id AS user_company_id,
                  account.email,
                  account.active AS user_active,
                  EXISTS(
                      SELECT 1 FROM public.user_company_roles other
                       WHERE other.user_id=membership.user_id
                         AND other.company_id<>%s
                  ) AS shared
             FROM public.user_company_roles membership
             JOIN public.users account ON account.id=membership.user_id
            WHERE membership.company_id=%s
              AND membership.staff_id=%s
            ORDER BY COALESCE(membership.active, TRUE) DESC,
                     membership.updated_at DESC NULLS LAST,
                     membership.id DESC
            LIMIT 1""",
        (company_id, company_id, staff_id),
    )
    return cur.fetchone()


def _company_name(cur, company_id):
    cur.execute(
        "SELECT COALESCE(NULLIF(BTRIM(short_name), ''), name, '') AS name FROM public.companies WHERE id=%s",
        (company_id,),
    )
    return str(_row_value(cur.fetchone(), "name", 0) or "").strip()


def _outstanding_tools(cur, company_id, user_id, staff_name):
    cur.execute(
        """SELECT id, COALESCE(name, '') AS name, COALESCE(inventory_number, '') AS inventory_number
             FROM public.tools
            WHERE company_id=%s
              AND COALESCE(status, '')='У мастера'
              AND (
                    (%s IS NOT NULL AND master_id=%s)
                    OR (master_id IS NULL AND BTRIM(COALESCE(master_name, ''))=%s)
                  )
            ORDER BY id""",
        (company_id, user_id, user_id, staff_name),
    )
    rows = []
    for item in cur.fetchall() or []:
        rows.append({
            "id": _positive_int(_row_value(item, "id", 0)),
            "name": str(_row_value(item, "name", 1) or "").strip(),
            "inventoryNumber": str(_row_value(item, "inventory_number", 2) or "").strip(),
        })
    return [row for row in rows if row["id"]]


def _money_total(cur, sql, params):
    cur.execute(sql, params)
    value = _row_value(cur.fetchone(), "total", 0)
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def lifecycle_preview(cur, company_id, staff_id, actor=None):
    cur.execute(
        """SELECT id, name, COALESCE(role, '') AS role, COALESCE(status, '') AS status,
                  COALESCE(project, '') AS project, fired_date,
                  COALESCE(email_work, '') AS email_work,
                  COALESCE(email_personal, '') AS email_personal
             FROM public.staff
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (staff_id, company_id),
    )
    staff = cur.fetchone()
    if _positive_int(_row_value(staff, "id", 0)) is None:
        raise HTTPException(
            status_code=404,
            detail="Сотрудник не найден в выбранной компании",
        )
    staff_name = str(_row_value(staff, "name", 1) or "").strip()
    membership = latest_staff_membership(cur, company_id, staff_id)
    user_id = _positive_int(_row_value(membership, "user_id", 1)) if membership else None
    access_active = bool(
        membership
        and _row_value(membership, "active", 5) is not False
        and _row_value(membership, "user_active", 8) is not False
    )
    assigned = _as_names(_row_value(membership, "assigned_projects", 3) if membership else [])
    if not assigned:
        assigned = current_staff_assignment_names(
            cur, company_id, staff_id, str(_row_value(staff, "project", 4) or "")
        )
    packages = _as_names(_row_value(membership, "assigned_packages", 4) if membership else [])
    tools = _outstanding_tools(cur, company_id, user_id, staff_name)
    piecework_total = _money_total(
        cur,
        """SELECT COALESCE(SUM(total), 0) AS total
             FROM public.piecework
            WHERE company_id=%s AND CAST(staff_id AS TEXT)=%s""",
        (company_id, str(staff_id)),
    )
    paid_total = _money_total(
        cur,
        """SELECT COALESCE(SUM(amount), 0) AS total
             FROM public.salary_payments
            WHERE company_id=%s AND staff_id=%s
              AND company_scope_verified IS TRUE""",
        (company_id, staff_id),
    )
    open_settlement = piecework_total > paid_total + 0.001
    fired = staff_is_fired(_row_value(staff, "status", 3), _row_value(staff, "fired_date", 5))
    preview = {
        "staffId": staff_id,
        "companyId": company_id,
        "companyName": _company_name(cur, company_id) or ("Компания №" + str(company_id)),
        "name": staff_name,
        "position": str(_row_value(staff, "role", 2) or "").strip(),
        "status": str(_row_value(staff, "status", 3) or "").strip() or "Активен",
        "fired": fired,
        "firedDate": str(_row_value(staff, "fired_date", 5) or ""),
        "project": str(_row_value(staff, "project", 4) or "").strip(),
        "accessUserId": user_id,
        "accessActive": access_active,
        "accessRole": str(_row_value(membership, "role", 2) or "").strip() if membership else "",
        "assignedProjects": assigned,
        "assignedPackages": packages,
        "outstandingTools": tools,
        "hasOpenSettlements": open_settlement,
        "hasOpenIssues": bool(tools) or open_settlement,
    }
    if str((actor or {}).get("role") or "") == "директор":
        preview["pieceworkTotal"] = piecework_total
        preview["salaryPaidTotal"] = paid_total
    return preview


def _staff_emails(staff_row):
    return sorted({
        str(_row_value(staff_row, "email_work", 0) or "").strip().lower(),
        str(_row_value(staff_row, "email_personal", 1) or "").strip().lower(),
        str(staff_row.get("emailWork") or "").strip().lower() if isinstance(staff_row, dict) else "",
        str(staff_row.get("emailPersonal") or "").strip().lower() if isinstance(staff_row, dict) else "",
    } - {""})


def disable_staff_login(cur, company_id, staff_id, staff_row, revoke_sessions=None):
    emails = _staff_emails(staff_row)
    cur.execute(
        """UPDATE public.user_company_roles membership
              SET active=FALSE, updated_at=NOW()
             FROM public.users linked_user
            WHERE membership.user_id=linked_user.id
              AND membership.company_id=%s
              AND membership.active IS TRUE
              AND (
                    membership.staff_id=%s
                    OR LOWER(COALESCE(linked_user.email, ''))=ANY(%s)
                  )
            RETURNING membership.user_id AS id""",
        (company_id, staff_id, emails),
    )
    user_ids = []
    for row in cur.fetchall() or []:
        user_id = _positive_int(_row_value(row, "id", 0))
        if user_id and user_id not in user_ids:
            user_ids.append(user_id)
    disabled_users = 0
    revoked = 0
    for user_id in user_ids:
        cur.execute(
            """SELECT EXISTS(
                          SELECT 1 FROM public.user_company_roles other
                           WHERE other.user_id=%s AND other.company_id<>%s
                      ) AS shared,
                      company_id
                 FROM public.users
                WHERE id=%s""",
            (user_id, company_id, user_id),
        )
        identity = cur.fetchone() or {}
        shared = bool(_row_value(identity, "shared", 0))
        if not shared:
            cur.execute(
                "UPDATE public.users SET active=FALSE WHERE id=%s",
                (user_id,),
            )
            if callable(revoke_sessions):
                revoked += int(revoke_sessions(cur, user_id) or 0)
        disabled_users += 1
    return {"disabledUsers": disabled_users, "revokedSessions": revoked, "userIds": user_ids}


def dismiss_staff(cur, company_id, staff_id, staff_row, revoke_sessions=None):
    if staff_is_fired(
        _row_value(staff_row, "status", 0) if not isinstance(staff_row, dict) else staff_row.get("status"),
        _row_value(staff_row, "fired_date", 1) if not isinstance(staff_row, dict) else staff_row.get("fired_date") or staff_row.get("firedDate"),
    ):
        raise HTTPException(status_code=409, detail="Сотрудник уже уволен")
    cur.execute(
        """UPDATE staff
              SET status='Уволен',
                  fired_date=COALESCE(fired_date, CURRENT_DATE)
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (staff_id, company_id),
    )
    access = disable_staff_login(cur, company_id, staff_id, staff_row, revoke_sessions)
    return {"ok": True, "status": "Уволен", **access}


def restore_staff(cur, company_id, staff_id, actor):
    cur.execute(
        """SELECT id, name, COALESCE(status, '') AS status, fired_date,
                  COALESCE(project, '') AS project
             FROM public.staff
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (staff_id, company_id),
    )
    staff = cur.fetchone()
    if _positive_int(_row_value(staff, "id", 0)) is None:
        raise HTTPException(status_code=404, detail="Сотрудник не найден в выбранной компании")
    if not staff_is_fired(_row_value(staff, "status", 2), _row_value(staff, "fired_date", 3)):
        raise HTTPException(status_code=409, detail="Сотрудник уже работает в компании")
    membership = latest_staff_membership(cur, company_id, staff_id)
    restored_access = False
    assigned = []
    role = ""
    if membership:
        role = str(_row_value(membership, "role", 2) or "").strip()
        if role in ("директор", "зам_директора") and (actor or {}).get("role") == "зам_директора":
            raise HTTPException(403, "Восстановить доступ руководителя может директор")
        user_id = _positive_int(_row_value(membership, "user_id", 1))
        assigned = _as_names(_row_value(membership, "assigned_projects", 3))
        packages = _as_names(_row_value(membership, "assigned_packages", 4))
        if not assigned:
            assigned = current_staff_assignment_names(
                cur, company_id, staff_id, str(_row_value(staff, "project", 4) or "")
            )
        from ..company_limits.service import require_user_capacity
        require_user_capacity(cur, company_id, user_id)
        cur.execute(
            """UPDATE public.user_company_roles
                  SET active=FALSE, updated_at=NOW()
                WHERE user_id=%s AND company_id=%s AND role<>%s AND active IS TRUE""",
            (user_id, company_id, role),
        )
        cur.execute(
            """INSERT INTO public.user_company_roles
                   (user_id, company_id, staff_id, role, assigned_projects, assigned_packages,
                    active, is_default, updated_at)
                VALUES (%s,%s,%s,%s,%s::jsonb,%s::jsonb,TRUE,FALSE,NOW())
                ON CONFLICT (user_id, company_id, role) DO UPDATE
                  SET staff_id=EXCLUDED.staff_id,
                      assigned_projects=EXCLUDED.assigned_projects,
                      assigned_packages=EXCLUDED.assigned_packages,
                      active=TRUE, updated_at=NOW()""",
            (user_id, company_id, staff_id, role, _json_list(assigned), _json_list(packages)),
        )
        shared = bool(_row_value(membership, "shared", 9))
        if not shared:
            primary = next_primary_project(_row_value(staff, "project", 4), assigned)
            project_id = None
            if primary:
                cur.execute(
                    """SELECT id FROM public.projects
                        WHERE company_id=%s AND name=%s
                        ORDER BY id LIMIT 1""",
                    (company_id, primary),
                )
                project_id = _row_value(cur.fetchone(), "id", 0)
            cur.execute(
                """UPDATE public.users
                      SET active=TRUE, role=%s, project_id=%s, project_name=%s,
                          assigned_projects=%s::jsonb, assigned_packages=%s::jsonb
                    WHERE id=%s""",
                (role, project_id, primary, _json_list(assigned), _json_list(packages), user_id),
            )
        restored_access = True
        primary = next_primary_project(
            staff_primary_project(cur, company_id, staff_id), assigned
        )
        if primary:
            cur.execute(
                """UPDATE public.staff
                      SET project=%s
                    WHERE id=%s AND company_id=%s
                      AND company_scope_verified IS TRUE""",
                (primary, staff_id, company_id),
            )
    cur.execute(
        """UPDATE public.staff
              SET status='Активен', fired_date=NULL
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (staff_id, company_id),
    )
    return {
        "ok": True,
        "status": "Активен",
        "accessRestored": restored_access,
        "accessRole": role,
        "assignedProjects": assigned,
        "staffId": staff_id,
    }


def assert_login_allowed_for_staff(cur, company_id, staff_id):
    if not staff_id:
        return
    cur.execute(
        """SELECT status, fired_date
             FROM public.staff
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (staff_id, company_id),
    )
    row = cur.fetchone()
    if row and staff_is_fired(_row_value(row, "status", 0), _row_value(row, "fired_date", 1)):
        raise HTTPException(
            status_code=409,
            detail="Сначала восстановите сотрудника, затем включайте вход",
        )
