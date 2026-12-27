"""Keep staff cards, company memberships and assignment history in one state."""
import json

from fastapi import HTTPException

from .assignment_history import (
    _as_names,
    current_staff_assignment_names,
    remember_removed_project_assignments,
)

STAFF_ACCESS_ROLES = (
    "директор", "зам_директора", "бухгалтер", "прораб", "главный_инженер",
    "сметчик", "мастер", "субподрядчик", "бригадир", "кладовщик", "снабженец",
    "технадзор", "стройконтроль", "менеджер_crm",
)
PACKAGE_REQUIRED_ROLES = ("мастер", "субподрядчик", "бригадир")


def _row_value(row, key, index=0):
    if row is None:
        return None
    if isinstance(row, dict):
        return row.get(key)
    if isinstance(row, (list, tuple)) and len(row) > index:
        return row[index]
    return None


def next_primary_project(primary, current_names):
    names = _as_names(current_names)
    preferred = str(primary or "").strip()
    if preferred and preferred in names:
        return preferred
    return names[0] if names else ""


def exact_company_project_names(cur, company_id, names):
    requested = _as_names(names)
    if not requested:
        return []
    cur.execute(
        """SELECT name
             FROM public.projects
            WHERE company_id=%s AND name=ANY(%s)
            ORDER BY name""",
        (company_id, requested),
    )
    found = {
        str(_row_value(row, "name", 0) or "").strip()
        for row in cur.fetchall()
    }
    if found != set(requested):
        raise HTTPException(
            status_code=404,
            detail="Один из объектов доступа не найден в выбранной компании",
        )
    return requested


def lock_staff_assignment_targets(cur, company_id, staff_id):
    """Lock linked account rows before the staff card, matching /users updates."""
    cur.execute(
        """SELECT id
             FROM public.staff
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (staff_id, company_id),
    )
    if _row_value(cur.fetchone(), "id", 0) is None:
        raise HTTPException(
            status_code=404,
            detail="Сотрудник не найден в выбранной компании",
        )
    cur.execute(
        """SELECT user_id
             FROM public.user_company_roles
            WHERE company_id=%s AND staff_id=%s
              AND COALESCE(active, TRUE)=TRUE
            ORDER BY id DESC
            LIMIT 1""",
        (company_id, staff_id),
    )
    user_id = _row_value(cur.fetchone(), "user_id", 0)
    if user_id:
        cur.execute(
            "SELECT id FROM public.users WHERE id=%s FOR UPDATE",
            (user_id,),
        )
        if _row_value(cur.fetchone(), "id", 0) is None:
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
    if _row_value(cur.fetchone(), "id", 0) is None:
        raise HTTPException(
            status_code=404,
            detail="Сотрудник не найден в выбранной компании",
        )
    if user_id:
        cur.execute(
            """SELECT user_id
                 FROM public.user_company_roles
                WHERE company_id=%s AND staff_id=%s
                  AND COALESCE(active, TRUE)=TRUE
                ORDER BY id DESC
                LIMIT 1""",
            (company_id, staff_id),
        )
        if _row_value(cur.fetchone(), "user_id", 0) != user_id:
            raise HTTPException(
                status_code=409,
                detail="Связь сотрудника с аккаунтом изменилась",
            )
    return user_id


def staff_primary_project(cur, company_id, staff_id):
    cur.execute(
        """SELECT COALESCE(project, '') AS project
             FROM public.staff
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (staff_id, company_id),
    )
    return str(_row_value(cur.fetchone(), "project", 0) or "").strip()


def active_staff_membership(cur, company_id, staff_id):
    cur.execute(
        """SELECT membership.user_id,
                  membership.role,
                  membership.assigned_projects,
                  membership.assigned_packages,
                  account.company_id AS user_company_id,
                  account.email,
                  EXISTS(
                      SELECT 1 FROM public.user_company_roles other
                       WHERE other.user_id=membership.user_id
                         AND other.company_id<>%s
                  ) AS shared
             FROM public.user_company_roles membership
             JOIN public.users account ON account.id=membership.user_id
            WHERE membership.company_id=%s
              AND membership.staff_id=%s
              AND COALESCE(membership.active, TRUE)=TRUE
            ORDER BY membership.id DESC
            LIMIT 1
            FOR UPDATE OF membership, account""",
        (company_id, company_id, staff_id),
    )
    return cur.fetchone()


def sync_staff_card_assignments(
    cur, company_id, staff_id, previous_names, current_names, preferred_primary=""
):
    if not company_id or not staff_id:
        return ""
    current = _as_names(current_names)
    primary = next_primary_project(preferred_primary, current)
    cur.execute(
        """UPDATE public.staff
              SET project=%s
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (primary, staff_id, company_id),
    )
    remember_removed_project_assignments(
        cur, company_id, staff_id, previous_names, current
    )
    return primary


def _json_list(values):
    return json.dumps(_as_names(values), ensure_ascii=False)


def apply_staff_assignment_change(
    cur,
    company_id,
    staff_id,
    *,
    assigned_projects,
    assigned_packages=None,
    system_role=None,
    actor=None,
    revoke_sessions=None,
    requires_2fa=None,
):
    primary_before = staff_primary_project(cur, company_id, staff_id)
    previous = current_staff_assignment_names(
        cur, company_id, staff_id, primary_before
    )
    membership = active_staff_membership(cur, company_id, staff_id)
    current_role = str(_row_value(membership, "role", 1) or "").strip() if membership else ""
    next_role = str(system_role or current_role or "").strip()
    packages = (
        _as_names(assigned_packages)
        if assigned_packages is not None
        else _as_names(_row_value(membership, "assigned_packages", 3) if membership else [])
    )
    names = exact_company_project_names(cur, company_id, assigned_projects)
    if not membership and len(names) > 1:
        raise HTTPException(
            status_code=400,
            detail="Для карточки без доступа можно указать один основной объект",
        )
    current_names = names if membership else names[:1]
    primary = next_primary_project(primary_before, current_names)
    if membership:
        if not next_role:
            raise HTTPException(status_code=400, detail="Для доступа сотрудника нужны системная роль и email")
        if next_role not in STAFF_ACCESS_ROLES:
            raise HTTPException(status_code=400, detail="Недопустимая системная роль: " + next_role)
        from ..company_users.access import require_role
        require_role(actor or {}, next_role)
        if current_role in ("директор", "зам_директора") and (actor or {}).get("role") == "зам_директора":
            raise HTTPException(403, "Изменять доступ руководителя может директор")
        user_id = _row_value(membership, "user_id", 0)
        if user_id == (actor or {}).get("id") and next_role != current_role:
            raise HTTPException(400, "Нельзя изменить собственную роль")
        if next_role in PACKAGE_REQUIRED_ROLES and not packages:
            raise HTTPException(status_code=400, detail="Назначьте виды работ или пакеты смет")
        cur.execute(
            """UPDATE public.user_company_roles
                  SET active=FALSE,updated_at=NOW()
                WHERE user_id=%s AND company_id=%s AND role<>%s AND active IS TRUE""",
            (user_id, company_id, next_role),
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
            (user_id, company_id, staff_id, next_role, _json_list(names), _json_list(packages)),
        )
        shared = bool(_row_value(membership, "shared", 6))
        user_company_id = _row_value(membership, "user_company_id", 4)
        role_requires_2fa = bool(callable(requires_2fa) and requires_2fa(next_role))
        if user_company_id == company_id:
            project_id = None
            if primary:
                cur.execute(
                    """SELECT id FROM public.projects
                        WHERE company_id=%s AND name=%s
                        ORDER BY id LIMIT 1""",
                    (company_id, primary),
                )
                project_id = _row_value(cur.fetchone(), "id", 0)
            if not shared:
                cur.execute(
                    """UPDATE public.users
                          SET role=%s, project_id=%s, project_name=%s,
                              assigned_projects=%s::jsonb, assigned_packages=%s::jsonb,
                              two_factor_required=two_factor_required OR %s
                        WHERE id=%s""",
                    (
                        next_role, project_id, primary, _json_list(names), _json_list(packages),
                        role_requires_2fa, user_id,
                    ),
                )
                if next_role != current_role and callable(revoke_sessions):
                    revoke_sessions(cur, user_id)
            else:
                # Shared identity keeps the global role, but the home-company
                # project fields must follow the selected membership so an
                # emptied assignment cannot revive access through project_name.
                cur.execute(
                    """UPDATE public.users
                          SET project_id=%s, project_name=%s,
                              assigned_projects=%s::jsonb, assigned_packages=%s::jsonb,
                              two_factor_required=two_factor_required OR %s
                        WHERE id=%s""",
                    (
                        project_id, primary, _json_list(names), _json_list(packages),
                        role_requires_2fa, user_id,
                    ),
                )
        elif shared and role_requires_2fa:
            cur.execute(
                "UPDATE public.users SET two_factor_required=TRUE WHERE id=%s",
                (user_id,),
            )
    primary = sync_staff_card_assignments(
        cur,
        company_id,
        staff_id,
        previous,
        current_names,
        preferred_primary=primary_before,
    )
    return {
        "assignedProjects": current_names,
        "assignedPackages": packages if membership else [],
        "project": primary,
        "role": next_role,
        "linked": bool(membership),
    }
