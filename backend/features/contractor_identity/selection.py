"""Resolve explicit user, staff or existing-contract selections from stored links."""
import re

from fastapi import HTTPException

from .identity import PERFORMER_ROLES, classify_reference, positive_id
from .evidence import REFERENCE_EVIDENCE_SQL


def _id(value):
    if isinstance(value, str) and re.fullmatch(r'[1-9][0-9]{0,9}', value):
        value = int(value)
    try:
        return positive_id(value)
    except ValueError:
        raise HTTPException(400, 'Некорректный идентификатор исполнителя')


NO_CABINET_ACCESS = (
    'У исполнителя нет входа в программу. Мастер не увидит задание. '
    'Выберите учётную запись мастера или создайте ему вход.'
)
AMBIGUOUS_PERFORMER = (
    'В выбранной компании несколько учётных записей с таким ФИО. '
    'Выберите точного мастера из списка.'
)


def company_performer_ids(cur, company_id, name):
    """Active performer logins in this company only, matched by exact name."""
    name = str(name or '').strip()
    if not name:
        return []
    roles = sorted(PERFORMER_ROLES)
    cur.execute('''SELECT u.id FROM users u
        JOIN user_company_roles m ON m.user_id=u.id
        WHERE m.company_id=%s AND m.active IS TRUE
            AND u.active IS TRUE AND u.role=ANY(%s) AND m.role=ANY(%s)
            AND LOWER(TRIM(COALESCE(u.name,'')))=LOWER(TRIM(%s))
        ORDER BY u.id''', (company_id, roles, roles, name))
    found = []
    for row in cur.fetchall() or []:
        user_id = row['id'] if isinstance(row, dict) else row[0]
        if user_id not in found:
            found.append(user_id)
    return found


def lock_named_performer(cur, company_id, user_id):
    """Lock the membership that was just matched, and refuse it if it is gone."""
    roles = sorted(PERFORMER_ROLES)
    cur.execute('''SELECT u.id FROM users u JOIN user_company_roles m ON m.user_id=u.id
        WHERE u.id=%s AND u.active IS TRUE AND u.role=ANY(%s)
            AND m.company_id=%s AND m.active IS TRUE AND m.role=ANY(%s)
        ORDER BY m.id FOR UPDATE OF m''',
        (user_id, roles, company_id, roles))
    found = []
    for row in cur.fetchall() or []:
        matched = row['id'] if isinstance(row, dict) else row[0]
        if matched not in found:
            found.append(matched)
    if found == [user_id]:
        return user_id
    raise HTTPException(400, NO_CABINET_ACCESS)


def require_named_performer(cur, company_id, name):
    matches = company_performer_ids(cur, company_id, name)
    if len(matches) == 1:
        return lock_named_performer(cur, company_id, matches[0])
    if len(matches) > 1:
        raise HTTPException(400, AMBIGUOUS_PERFORMER)
    raise HTTPException(400, NO_CABINET_ACCESS)


def _row_field(row, key, index, default=''):
    if isinstance(row, dict):
        return row.get(key, default)
    if isinstance(row, (list, tuple)) and len(row) > index:
        return row[index]
    return default


def _staff_emails(row):
    emails = []
    for key, index in (('email_work', 1), ('email_personal', 2)):
        email = str(_row_field(row, key, index) or '').strip().lower()
        if email and email not in emails:
            emails.append(email)
    return emails


def _ids(rows):
    found = []
    for row in rows or []:
        user_id = row['id'] if isinstance(row, dict) else row[0]
        if user_id not in found:
            found.append(user_id)
    return found


AMBIGUOUS_EMAIL = (
    'В выбранной компании несколько учётных записей с этой почтой. '
    'Выберите точного исполнителя.'
)
OTHER_STAFF_LINK = 'Аккаунт уже связан с другой карточкой сотрудника'


def performer_by_unique_email(cur, company_id, emails):
    """One active performer login in this company, matched by exact email."""
    emails = [str(email or '').strip().lower() for email in emails or [] if str(email or '').strip()]
    if not emails:
        return None
    roles = sorted(PERFORMER_ROLES)
    cur.execute('''SELECT u.id FROM users u
        JOIN user_company_roles m ON m.user_id=u.id
        WHERE m.company_id=%s AND m.active IS TRUE
            AND u.active IS TRUE AND u.role=ANY(%s) AND m.role=ANY(%s)
            AND LOWER(BTRIM(COALESCE(u.email,''))) = ANY(%s)
        ORDER BY u.id, m.id FOR UPDATE OF m''',
        (company_id, roles, roles, emails))
    found = _ids(cur.fetchall())
    if not found:
        return None
    if len(found) > 1:
        raise HTTPException(409, AMBIGUOUS_EMAIL)
    return found[0]


def attach_staff_membership(cur, company_id, staff_id, user_id):
    """Remember the account on this company's staff card. Never move another card's link."""
    roles = sorted(PERFORMER_ROLES)
    cur.execute('''SELECT staff_id FROM user_company_roles
        WHERE company_id=%s AND user_id=%s AND active IS TRUE
          AND staff_id IS NOT NULL AND staff_id<>%s
        LIMIT 1''', (company_id, user_id, staff_id))
    if cur.fetchone():
        raise HTTPException(409, OTHER_STAFF_LINK)
    cur.execute('''UPDATE user_company_roles
        SET staff_id=%s, updated_at=NOW()
        WHERE company_id=%s AND user_id=%s AND active IS TRUE
          AND role = ANY(%s) AND (staff_id IS NULL OR staff_id=%s)''',
        (staff_id, company_id, user_id, roles, staff_id))
    return user_id


def link_staff_account_by_email(cur, company_id, staff_id, emails):
    """Link a saved staff card to one same-company account. A missing match is not an error."""
    try:
        company_id = _id(company_id)
        staff_id = _id(staff_id)
    except HTTPException:
        return None
    emails = [str(email or '').strip().lower() for email in emails or [] if str(email or '').strip()]
    if not emails:
        return None
    cur.execute('''SELECT u.id FROM users u
        JOIN user_company_roles m ON m.user_id=u.id
        WHERE m.company_id=%s AND m.staff_id=%s AND m.active IS TRUE AND u.active IS TRUE
        ORDER BY u.id''', (company_id, staff_id))
    existing = _ids(cur.fetchall())
    if len(existing) == 1:
        return existing[0]
    if existing:
        return None
    try:
        matched = performer_by_unique_email(cur, company_id, emails)
        if matched is None:
            return None
        return attach_staff_membership(cur, company_id, staff_id, matched)
    except HTTPException:
        return None


def resolve_selected_user(cur, company_id, reference, legacy_id=None, *, project_id=None, work_package=None):
    company_id = _id(company_id)
    if isinstance(reference, dict) and reference.get('type') == 'manual':
        from .manual import manual_request_id
        manual_request_id(reference, legacy_id)
        return None
    if (not isinstance(reference, dict) or set(reference) != {'type', 'id'}
            or reference.get('type') not in ('user', 'staff', 'contract')):
        raise HTTPException(400, 'Выберите точную карточку исполнителя')
    selected_id = _id(reference['id'])
    if reference['type'] == 'contract':
        return _resolve_contract_user(cur, company_id, selected_id, legacy_id, project_id, work_package)
    if legacy_id not in (None, '') and _id(legacy_id) != selected_id:
        raise HTTPException(400, 'Карточка и идентификатор исполнителя не совпадают')
    roles = sorted(PERFORMER_ROLES)
    staff_name = ''
    staff_emails = []
    if reference['type'] == 'user':
        cur.execute('''SELECT u.id FROM users u JOIN user_company_roles m ON m.user_id=u.id
            WHERE u.id=%s AND u.active IS TRUE AND u.role=ANY(%s)
                AND m.company_id=%s AND m.active IS TRUE AND m.role=ANY(%s)
            ORDER BY m.id FOR UPDATE OF m''',
            (selected_id, roles, company_id, roles))
    else:
        cur.execute('''SELECT name, email_work, email_personal FROM staff WHERE id=%s AND company_id=%s
            AND company_scope_verified IS TRUE AND COALESCE(status,'Активен')='Активен' ''',
            (selected_id, company_id))
        staff_row = cur.fetchone()
        if not staff_row:
            raise HTTPException(409, 'Карточка исполнителя недоступна. Обновите список')
        staff_name = _row_field(staff_row, 'name', 0)
        staff_emails = _staff_emails(staff_row)
        cur.execute('''SELECT u.id FROM users u
            JOIN user_company_roles m ON m.user_id=u.id
            WHERE m.company_id=%s AND m.staff_id=%s AND m.active IS TRUE
                AND u.active IS TRUE AND u.role=ANY(%s) AND m.role=ANY(%s)
            ORDER BY u.id,m.id FOR UPDATE OF m''', (company_id, selected_id, roles, roles))
    rows = cur.fetchall()
    user_ids={_id(row['id'] if isinstance(row,dict) else row[0]) for row in rows}
    if len(user_ids) > 1:
        raise HTTPException(409, 'Для выбранного исполнителя нужен один действующий доступ. Проверьте карточку сотрудника')
    if len(user_ids) == 1:
        return user_ids.pop()
    if reference['type'] == 'staff':
        cur.execute('''SELECT 1 FROM user_company_roles
            WHERE company_id=%s AND staff_id=%s LIMIT 1''', (company_id, selected_id))
        if cur.fetchone():
            raise HTTPException(409, 'Для выбранного исполнителя нужен один действующий доступ. Проверьте карточку сотрудника')
        # The personnel list shows a check when the email matches, even before
        # staff_id is saved. Bind that exact company account, then the name.
        matched = performer_by_unique_email(cur, company_id, staff_emails)
        if matched is None:
            matched = require_named_performer(cur, company_id, staff_name)
        return attach_staff_membership(cur, company_id, selected_id, matched)
    raise HTTPException(409, 'Для выбранного исполнителя нужен один действующий доступ. Проверьте карточку сотрудника')


def _resolve_contract_user(cur, company_id, contract_id, legacy_id, project_id, work_package):
    project_id = _id(project_id)
    if not isinstance(work_package, str) or not work_package.strip():
        raise HTTPException(400, 'Не указан раздел работ договора')
    scope = (contract_id, company_id, project_id, work_package)
    where = ''' WHERE bc.id=%s AND bc.company_id=%s AND bc.project_id=%s
        AND COALESCE(NULLIF(bc.work_package,''),'Основная')=%s
        AND COALESCE(bc.status,'') NOT IN ('Аннулирован','Удалён','Удален')'''
    cur.execute('SELECT bc.contractor_id FROM brigade_contracts bc' + where, scope)
    row = cur.fetchone()
    owner = (row.get('contractor_id') if isinstance(row, dict) else row[0]) if row else None
    if row and owner is None:
        from .manual import require_manual_contract
        require_manual_contract(cur, company_id, project_id, contract_id, work_package)
        if legacy_id not in (None, ''):
            raise HTTPException(400, 'У выбранной бригады нет привязанного пользователя')
        return None
    if not row:
        raise HTTPException(409, 'Выбранный договор недоступен или его исполнитель не подтверждён. Проверьте договор')
    # Keep the same membership -> advisory scope -> contract locking order as
    # the ordinary creation path. Recheck the evidence after obtaining the lock.
    user_id = resolve_selected_user(cur, company_id, {'type': 'user', 'id': owner}, legacy_id)
    cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (company_id, project_id))
    cur.execute(REFERENCE_EVIDENCE_SQL + where + ' FOR UPDATE OF bc', scope)
    row = cur.fetchone()
    if row:
        evidence = row if isinstance(row, dict) else dict(zip((column[0] for column in cur.description), row))
        reference = classify_reference(evidence)['reference']
        if reference == {'type': 'user', 'id': user_id}:
            return user_id
    raise HTTPException(409, 'Не удалось подтвердить исполнителя выбранного договора. Проверьте связь в договоре')
