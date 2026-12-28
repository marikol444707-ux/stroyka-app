"""The company row serializes admission; caller owns the transaction."""
from fastapi import HTTPException


def purchased_capacity(cur, company_id):
    """Only paid, current add-ons of the exact legal entity count towards admission."""
    cur.execute("""SELECT item->>'code' AS code, SUM((item->>'quantity')::int) AS quantity
                     FROM platform_billing_documents d
                     JOIN companies c ON c.id=d.company_id AND c.platform_account_id=d.platform_account_id
                     CROSS JOIN LATERAL jsonb_array_elements(d.module_lines) item
                    WHERE d.company_id=%s AND d.status='closed' AND d.module_payment_id IS NOT NULL
                      AND CURRENT_DATE BETWEEN d.period_start AND d.period_end
                      AND item->>'code' IN ('extra_users','extra_projects')
                    GROUP BY item->>'code'""", (company_id,))
    return {row['code']: int(row['quantity']) for row in cur.fetchall()}


def lock_company(cur, company_id):
    cur.execute('SELECT max_projects,max_users FROM companies WHERE id=%s FOR UPDATE',(company_id,))
    company = cur.fetchone()
    if not company:
        raise HTTPException(404,'Компания не найдена')
    return company


def require_project_capacity(cur, company_id):
    company = lock_company(cur, company_id)
    limit = company['max_projects']
    if not limit or limit < 0:
        return
    limit += purchased_capacity(cur, company_id).get('extra_projects', 0)
    cur.execute('SELECT COUNT(*) AS count FROM projects WHERE company_id=%s AND NOT COALESCE(archived,FALSE)',(company_id,))
    if cur.fetchone()['count'] >= limit:
        raise HTTPException(409,'Достигнут лимит активных объектов компании. Обратитесь к владельцу платформы для изменения тарифа.')


# Login identities, not staff/payroll records. A MAX account is also registered
# with email/password in the existing registration flow. Do not select password values.
ACTIVE_LOGIN_SQL = """u.deleted_at IS NULL AND COALESCE(u.active,TRUE)
    AND NULLIF(BTRIM(u.email),'') IS NOT NULL AND COALESCE(u.password,'')<>''
    AND COALESCE(u.role,'') NOT IN ('system_owner','platform_admin','platform_support','billing_admin')"""

def active_company_user_roles(cur, company_id):
    # Explicit memberships supersede legacy company_id, including revoked access.
    cur.execute(f"""SELECT u.id, COALESCE(m.role,u.role,'без роли') AS role
        FROM users u LEFT JOIN user_company_roles m ON m.user_id=u.id AND m.company_id=%s
        WHERE {ACTIVE_LOGIN_SQL} AND (
            (m.user_id IS NOT NULL AND COALESCE(m.active,TRUE))
            OR (u.company_id=%s AND NOT EXISTS(SELECT 1 FROM user_company_roles r WHERE r.user_id=u.id)))""",
        (company_id,company_id))
    return {row['id']: row.get('role') or 'без роли' for row in cur.fetchall()}

def active_user_ids(cur, company_id):
    return set(active_company_user_roles(cur, company_id))

def active_account_user_ids(cur, account_id):
    """Deduplicate shared logins in the exact account; never count other accounts' memberships."""
    cur.execute(f"""SELECT DISTINCT u.id FROM users u WHERE {ACTIVE_LOGIN_SQL} AND (
        (u.platform_account_id=%s AND u.role IN ('account_owner','account_admin'))
        OR EXISTS (
            SELECT 1 FROM companies c WHERE c.platform_account_id=%s AND c.active IS NOT FALSE AND c.id<>1 AND (
                EXISTS (SELECT 1 FROM user_company_roles m WHERE m.user_id=u.id AND m.company_id=c.id AND COALESCE(m.active,TRUE))
                OR (u.company_id=c.id AND NOT EXISTS (SELECT 1 FROM user_company_roles m WHERE m.user_id=u.id))
            )
        ))""", (account_id,account_id))
    return {row['id'] for row in cur.fetchall()}


def user_capacity(cur, company_id):
    """A non-locking snapshot for administrators. Admission rechecks under the company lock."""
    cur.execute("SELECT max_users FROM companies WHERE id=%s", (company_id,))
    limit = cur.fetchone()['max_users'] or 0
    if limit > 0:
        limit += purchased_capacity(cur, company_id).get('extra_users', 0)
    used = len(active_user_ids(cur, company_id))
    return {'used': used, 'limit': limit if limit > 0 else None,
            'available': max(0, limit-used) if limit > 0 else None}


def require_user_capacity(cur, company_id, user_id=None):
    company = lock_company(cur, company_id)
    limit = company['max_users']
    if not limit or limit < 0:
        return
    limit += purchased_capacity(cur, company_id).get('extra_users', 0)
    active_ids = active_user_ids(cur, company_id)
    if user_id in active_ids:
        return
    if len(active_ids) >= limit:
        raise HTTPException(409, f'Достигнут лимит пользователей компании. Занято {len(active_ids)} из {limit}. Отключите ненужный доступ или измените тариф.')
