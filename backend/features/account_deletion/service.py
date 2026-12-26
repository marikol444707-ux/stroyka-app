"""Anonymize the signed-in account without breaking historical business rows.

Login is turned off immediately. Personal profile fields are replaced with
tombstones. Work journal, accounting and contract rows keep their foreign
keys and no longer expose a usable login or personal contacts.
"""

from datetime import datetime

from fastapi import HTTPException

CONFIRM_WORD = "УДАЛИТЬ"
BLOCKED_SELF_DELETE_ROLES = frozenset({"system_owner"})
OWNER_ROLES = frozenset({"директор", "account_owner"})
ANONYMOUS_NAME = "Удалённый пользователь"

SOLE_DIRECTOR_DETAIL = (
    "Вы единственный активный директор компании, в которой ещё есть другие сотрудники. "
    "Сначала передайте права директора другому пользователю или отключите остальных сотрудников, "
    "затем удалите аккаунт."
)
SYSTEM_OWNER_DETAIL = "Владелец платформы не может удалить свой аккаунт этой кнопкой."
WRONG_PASSWORD_DETAIL = "Неверный пароль"
WRONG_CONFIRM_DETAIL = "Чтобы подтвердить удаление, введите слово УДАЛИТЬ"
SOLE_OWNER_CONFIRM_DETAIL = (
    "Вы единственный пользователь компании. Подтвердите удаление аккаунта. "
    "Компания останется в системе без активных пользователей."
)
NO_PASSWORD_DETAIL = (
    "У этой учётной записи нет пароля. Задайте пароль или войдите заново, затем повторите удаление."
)


def _text(value):
    return str(value or "").strip()


def _user_id(user):
    try:
        number = int((user or {}).get("id"))
    except (TypeError, ValueError):
        number = 0
    if number <= 0:
        raise HTTPException(status_code=401, detail="Требуется вход в систему")
    return number


def _row_value(row, key, index=0):
    if row is None:
        return None
    if isinstance(row, dict):
        return row.get(key)
    try:
        return row[index]
    except (IndexError, TypeError, KeyError):
        return None


def _anonymous_email(user_id):
    stamp = datetime.now().strftime("%Y%m%d%H%M%S%f")
    return f"deleted-{int(user_id)}-{stamp}@deleted.local"


def _table_exists(cur, table):
    cur.execute(
        """SELECT 1
             FROM information_schema.tables
            WHERE table_schema = 'public' AND table_name = %s
            LIMIT 1
            /* account-delete-table */""",
        (table,),
    )
    return cur.fetchone() is not None


def _column_exists(cur, table, column):
    cur.execute(
        """SELECT 1
             FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = %s AND column_name = %s
            LIMIT 1
            /* account-delete-column */""",
        (table, column),
    )
    return cur.fetchone() is not None


def load_account(cur, user_id):
    cur.execute(
        """SELECT id, name, email, password, role, company_id, active, deleted_at
             FROM users
            WHERE id = %s
            LIMIT 1
            /* account-delete-load */""",
        (int(user_id),),
    )
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Сессия недействительна. Войдите заново.")
    if isinstance(row, dict):
        return dict(row)
    return {
        "id": row[0],
        "name": row[1],
        "email": row[2],
        "password": row[3],
        "role": row[4],
        "company_id": row[5],
        "active": row[6],
        "deleted_at": row[7],
    }


def _has_explicit_memberships(cur, user_id):
    if not _table_exists(cur, "user_company_roles"):
        return False
    cur.execute(
        """SELECT 1
             FROM user_company_roles
            WHERE user_id = %s
            LIMIT 1
            /* account-delete-has-memberships */""",
        (int(user_id),),
    )
    return cur.fetchone() is not None


def _company_ids(cur, account):
    ids = []
    user_id = int(account["id"])
    explicit = _has_explicit_memberships(cur, user_id)
    if not explicit:
        company_id = account.get("company_id")
        try:
            company_id = int(company_id) if company_id not in (None, "") else None
        except (TypeError, ValueError):
            company_id = None
        if company_id:
            ids.append(company_id)
        return ids
    cur.execute(
        """SELECT DISTINCT company_id
             FROM user_company_roles
            WHERE user_id = %s
              AND COALESCE(active, TRUE) = TRUE
              AND company_id IS NOT NULL
            /* account-delete-companies */""",
        (user_id,),
    )
    for row in cur.fetchall() or []:
        value = _row_value(row, "company_id", 0)
        try:
            number = int(value)
        except (TypeError, ValueError):
            continue
        if number > 0 and number not in ids:
            ids.append(number)
    return ids


def _is_owner_in_company(cur, account, company_id):
    user_id = int(account["id"])
    if _has_explicit_memberships(cur, user_id):
        cur.execute(
            """SELECT 1
                 FROM user_company_roles
                WHERE user_id = %s
                  AND company_id = %s
                  AND role = ANY(%s)
                  AND COALESCE(active, TRUE) = TRUE
                LIMIT 1
                /* account-delete-owner-role */""",
            (user_id, int(company_id), list(OWNER_ROLES)),
        )
        return cur.fetchone() is not None
    role = _text(account.get("role"))
    return role in OWNER_ROLES and int(account.get("company_id") or 0) == int(company_id)


def _active_member_ids(cur, company_id, exclude_user_id):
    members = set()
    if _table_exists(cur, "user_company_roles"):
        cur.execute(
            """SELECT DISTINCT m.user_id
                 FROM user_company_roles m
                 JOIN users other ON other.id = m.user_id
                WHERE m.company_id = %s
                  AND m.user_id <> %s
                  AND COALESCE(m.active, TRUE) = TRUE
                  AND other.deleted_at IS NULL
                  AND COALESCE(other.active, TRUE) = TRUE
                /* account-delete-company-members */""",
            (int(company_id), int(exclude_user_id)),
        )
        for row in cur.fetchall() or []:
            value = _row_value(row, "user_id", 0)
            try:
                members.add(int(value))
            except (TypeError, ValueError):
                continue
        cur.execute(
            """SELECT u.id
                 FROM users u
                WHERE u.company_id = %s
                  AND u.id <> %s
                  AND u.deleted_at IS NULL
                  AND COALESCE(u.active, TRUE) = TRUE
                  AND NOT EXISTS (
                        SELECT 1 FROM user_company_roles m WHERE m.user_id = u.id
                  )
                /* account-delete-legacy-members */""",
            (int(company_id), int(exclude_user_id)),
        )
    else:
        cur.execute(
            """SELECT id
                 FROM users
                WHERE company_id = %s
                  AND id <> %s
                  AND deleted_at IS NULL
                  AND COALESCE(active, TRUE) = TRUE
                /* account-delete-company-users */""",
            (int(company_id), int(exclude_user_id)),
        )
    for row in cur.fetchall() or []:
        value = _row_value(row, "id", 0) or _row_value(row, "user_id", 0)
        try:
            members.add(int(value))
        except (TypeError, ValueError):
            continue
    return members


def _other_active_owners(cur, company_id, exclude_user_id):
    owners = set()
    if _table_exists(cur, "user_company_roles"):
        cur.execute(
            """SELECT DISTINCT m.user_id
                 FROM user_company_roles m
                 JOIN users other ON other.id = m.user_id
                WHERE m.company_id = %s
                  AND m.user_id <> %s
                  AND m.role = ANY(%s)
                  AND COALESCE(m.active, TRUE) = TRUE
                  AND other.deleted_at IS NULL
                  AND COALESCE(other.active, TRUE) = TRUE
                /* account-delete-other-owner-roles */""",
            (int(company_id), int(exclude_user_id), list(OWNER_ROLES)),
        )
        for row in cur.fetchall() or []:
            value = _row_value(row, "user_id", 0)
            try:
                owners.add(int(value))
            except (TypeError, ValueError):
                continue
        cur.execute(
            """SELECT u.id
                 FROM users u
                WHERE u.company_id = %s
                  AND u.id <> %s
                  AND u.deleted_at IS NULL
                  AND COALESCE(u.active, TRUE) = TRUE
                  AND u.role = ANY(%s)
                  AND NOT EXISTS (
                        SELECT 1 FROM user_company_roles m WHERE m.user_id = u.id
                  )
                /* account-delete-legacy-directors */""",
            (int(company_id), int(exclude_user_id), list(OWNER_ROLES)),
        )
    else:
        cur.execute(
            """SELECT id
                 FROM users
                WHERE company_id = %s
                  AND id <> %s
                  AND deleted_at IS NULL
                  AND COALESCE(active, TRUE) = TRUE
                  AND role = ANY(%s)
                /* account-delete-other-directors */""",
            (int(company_id), int(exclude_user_id), list(OWNER_ROLES)),
        )
    for row in cur.fetchall() or []:
        value = _row_value(row, "id", 0) or _row_value(row, "user_id", 0)
        try:
            owners.add(int(value))
        except (TypeError, ValueError):
            continue
    return owners


def sole_owner_state(cur, account):
    """Return companies where this user is the only remaining owner."""
    sole = []
    only_member = True
    user_id = int(account["id"])
    for company_id in _company_ids(cur, account):
        others = _active_member_ids(cur, company_id, user_id)
        if others:
            only_member = False
        if not _is_owner_in_company(cur, account, company_id):
            continue
        if _other_active_owners(cur, company_id, user_id):
            continue
        sole.append({"companyId": company_id, "otherMembers": len(others)})
    blocked = [item for item in sole if item["otherMembers"] > 0]
    return {
        "soleOwnerCompanies": sole,
        "blocked": blocked,
        "onlyMember": only_member and bool(sole),
    }


def verify_confirmation(account, payload, verify_password):
    confirm = _text((payload or {}).get("confirm") or (payload or {}).get("confirmation"))
    if confirm != CONFIRM_WORD:
        raise HTTPException(status_code=400, detail=WRONG_CONFIRM_DETAIL)
    stored = account.get("password") or ""
    if not stored:
        raise HTTPException(status_code=400, detail=NO_PASSWORD_DETAIL)
    password = (payload or {}).get("password")
    if not isinstance(password, str) or not verify_password(password, stored):
        raise HTTPException(status_code=400, detail=WRONG_PASSWORD_DETAIL)


def guard_self_delete(cur, account, payload):
    if account.get("deleted_at") or account.get("active") is False:
        raise HTTPException(status_code=400, detail="Аккаунт уже удалён")
    if _text(account.get("role")) in BLOCKED_SELF_DELETE_ROLES:
        raise HTTPException(status_code=403, detail=SYSTEM_OWNER_DETAIL)
    state = sole_owner_state(cur, account)
    if state["blocked"]:
        raise HTTPException(status_code=409, detail=SOLE_DIRECTOR_DETAIL)
    if state["onlyMember"] and not bool((payload or {}).get("confirmSoleOwner")):
        raise HTTPException(status_code=400, detail=SOLE_OWNER_CONFIRM_DETAIL)
    return state


def _staff_ids_for_user(cur, user_id):
    ids = []
    if not _table_exists(cur, "user_company_roles") or not _column_exists(cur, "user_company_roles", "staff_id"):
        return ids
    cur.execute(
        """SELECT DISTINCT m.staff_id
             FROM user_company_roles m
            WHERE m.user_id = %s
              AND m.staff_id IS NOT NULL
              AND NOT EXISTS (
                    SELECT 1
                      FROM user_company_roles other
                     WHERE other.staff_id = m.staff_id
                       AND other.user_id <> %s
                       AND COALESCE(other.active, TRUE) = TRUE
              )
            /* account-delete-staff-ids */""",
        (int(user_id), int(user_id)),
    )
    for row in cur.fetchall() or []:
        value = _row_value(row, "staff_id", 0)
        try:
            number = int(value)
        except (TypeError, ValueError):
            continue
        if number > 0 and number not in ids:
            ids.append(number)
    return ids


def _anonymize_staff(cur, staff_ids):
    if not staff_ids or not _table_exists(cur, "staff"):
        return
    assignments = ["name = %s"]
    params = [ANONYMOUS_NAME]
    for column in (
        "phone",
        "phone_extra",
        "email_work",
        "email_personal",
        "address",
        "passport_series",
        "passport_number",
        "passport_issued_by",
        "passport_issued_date",
        "inn",
        "snils",
        "bank_account",
        "bank_name",
        "bank_bik",
        "bank_corr",
        "card_number",
        "photo_url",
        "signature_url",
        "birth_date",
        "notes",
    ):
        if _column_exists(cur, "staff", column):
            assignments.append(f"{column} = NULL")
    cur.execute(
        f"""UPDATE staff
               SET {", ".join(assignments)}
             WHERE id = ANY(%s)
             /* account-delete-staff */""",
        (*params, staff_ids),
    )


def _anonymize_master_profile(cur, user_id):
    if not _table_exists(cur, "master_profiles"):
        return
    assignments = []
    if _column_exists(cur, "master_profiles", "full_name"):
        assignments.append("full_name = %s")
    for column in (
        "passport",
        "inn",
        "bank_account",
        "bank_name",
        "phone",
        "ogrnip",
        "kpp",
        "ogrn",
        "legal_address",
        "bank_bik",
        "bank_corr",
        "signatory_name",
    ):
        if _column_exists(cur, "master_profiles", column):
            assignments.append(f"{column} = NULL")
    if not assignments:
        return
    params = []
    if _column_exists(cur, "master_profiles", "full_name"):
        params.append(ANONYMOUS_NAME)
    params.append(int(user_id))
    cur.execute(
        f"""UPDATE master_profiles
               SET {", ".join(assignments)}
             WHERE user_id = %s
             /* account-delete-master-profile */""",
        tuple(params),
    )


def anonymize_account(cur, account):
    user_id = int(account["id"])
    email = _anonymous_email(user_id)
    assignments = [
        "active = FALSE",
        "deleted_at = NOW()",
        "email = %s",
        "name = %s",
        "password = %s",
        "reset_token = NULL",
        "reset_token_expires = NULL",
        "locked_until = NULL",
    ]
    params = [email, ANONYMOUS_NAME, ""]
    for column in ("telegram_id", "telegram_chat_id", "vk_id", "two_factor_secret", "two_factor_enabled"):
        if _column_exists(cur, "users", column):
            if column == "two_factor_enabled":
                assignments.append("two_factor_enabled = FALSE")
            else:
                assignments.append(f"{column} = NULL")
    cur.execute(
        f"""UPDATE users
               SET {", ".join(assignments)}
             WHERE id = %s
               AND deleted_at IS NULL
             /* account-delete-user */""",
        (*params, user_id),
    )
    cur.execute(
        """UPDATE user_sessions
              SET revoked_at = NOW()
            WHERE user_id = %s AND revoked_at IS NULL
            /* account-delete-sessions */""",
        (user_id,),
    )
    revoked = int(getattr(cur, "rowcount", 0) or 0)
    if _table_exists(cur, "user_company_roles"):
        cur.execute(
            """UPDATE user_company_roles
                  SET active = FALSE
                WHERE user_id = %s
                /* account-delete-membership */""",
            (user_id,),
        )
    _anonymize_staff(cur, _staff_ids_for_user(cur, user_id))
    _anonymize_master_profile(cur, user_id)
    return {"email": email, "sessionsRevoked": revoked}


def delete_own_account(cur, current_user, payload, verify_password):
    user_id = _user_id(current_user)
    account = load_account(cur, user_id)
    verify_confirmation(account, payload, verify_password)
    guard_self_delete(cur, account, payload)
    result = anonymize_account(cur, account)
    result["userId"] = user_id
    result["companyId"] = account.get("company_id")
    result["role"] = account.get("role")
    result["name"] = account.get("name")
    return result
