"""An application identifies a prospective supplier. It is never a directory grant."""
import re

import psycopg2.extras
from fastapi import HTTPException

from ..supplier_access.legal_identity import canonical_legal, legal_sql, lock_legal_keys

SIGNUP_SCHEMA = """
CREATE TABLE IF NOT EXISTS supplier_signups (
    id BIGSERIAL PRIMARY KEY,
    applicant_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    supplier_name VARCHAR(255) NOT NULL,
    inn VARCHAR(12) NOT NULL,
    buyer_inn VARCHAR(12),
    company_id INTEGER,
    platform_account_id INTEGER,
    state TEXT NOT NULL CHECK (state IN ('new','pending','approved','declined')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at TIMESTAMPTZ,
    decided_by INTEGER,
    matched_card_id INTEGER,
    revision INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS ix_supplier_signups_queue ON supplier_signups(company_id,platform_account_id,state);
"""


def inn(value):
    value = canonical_legal(value, (10, 12)) if isinstance(value, str) else None
    if not value:
        raise HTTPException(422, 'Укажите ИНН из 10 или 12 цифр')
    return value


def buyer(cur, number):
    company_inn = legal_sql('c.inn', (10, 12))
    requisites_inn = legal_sql('r.inn', (10, 12))
    cur.execute(f"""SELECT c.id,c.platform_account_id FROM companies c
                    LEFT JOIN company_requisites r ON r.company_id=c.id
                    WHERE c.active AND c.platform_account_id IS NOT NULL
                      AND COALESCE({company_inn}, {requisites_inn})=%s
                      AND (NULLIF(trim(c.inn),'') IS NULL OR {company_inn}=%s)
                      AND (NULLIF(trim(r.inn),'') IS NULL OR {requisites_inn}=%s)
                    ORDER BY c.id LIMIT 2 FOR SHARE OF c""", (number, number, number))
    rows = cur.fetchall()
    if len(rows) != 1:
        raise HTTPException(422, 'Не удалось определить покупателя. Сверьте ИНН или зарегистрируйтесь без него.')
    return rows[0]


def start(cur, user, data):
    from ..legal_consent.versions import PRIVACY_VERSION, TERMS_VERSION, SOGLASIE_ERP_VERSION
    if any(data.get(key+'Accepted') is not True or data.get(key+'Version') != version
           for key, version in [('consent', SOGLASIE_ERP_VERSION), ('terms', TERMS_VERSION), ('privacy', PRIVACY_VERSION)]):
        raise HTTPException(400, 'Подтвердите действующие условия регистрации')
    name = data.get('companyName')
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 255 or not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+', user['email']):
        raise HTTPException(422, 'Проверьте название поставщика и адрес электронной почты')
    number = inn(data.get('inn'))
    target = inn(data['buyerInn']) if data.get('buyerInn') else None
    company = buyer(cur, target) if target else {}
    # A profile is private until submission. Never create a global supplier at signup.
    cur.execute("""INSERT INTO supplier_signups(applicant_id,supplier_name,inn,buyer_inn,company_id,platform_account_id,state)
                   VALUES(%s,%s,%s,%s,%s,%s,%s)""",
                (user['id'], name.strip(), number, target, company.get('id'),
                 company.get('platform_account_id'), 'pending' if target else 'new'))


def own(get_db, user, data=None):
    if user.get('role') != 'поставщик':
        raise HTTPException(403, 'Только для поставщика')
    conn = get_db()
    try:
        conn.autocommit = False
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            target = inn(data.get('buyerInn')) if data is not None else None
            company = buyer(cur, target) if target else None
            cur.execute('SELECT * FROM supplier_signups WHERE applicant_id=%s FOR UPDATE', (user['id'],))
            row = cur.fetchone()
            if data is None:
                return {} if not row else {'state': row['state'], 'buyerInn': row['buyer_inn'], 'inn': row['inn']}
            if not row or row['state'] not in ('new', 'declined'):
                raise HTTPException(409, 'Проверьте состояние заявки')
            cur.execute("""UPDATE supplier_signups SET state='pending',buyer_inn=%s,company_id=%s,
                           platform_account_id=%s,revision=revision+1,decided_at=NULL,decided_by=NULL
                           WHERE id=%s""", (target, company['id'], company['platform_account_id'], row['id']))
            conn.commit()
            return {'state':'pending', 'buyerInn':target, 'inn':row['inn']}
    finally:
        conn.close()


def require_reviewer(actor):
    if actor.get('role') not in ('директор', 'зам_директора'):
        raise HTTPException(403, 'Заявки проверяет директор или заместитель')


def pending(cur, company, actor):
    require_reviewer(actor)
    cur.execute(f"""SELECT r.id,r.revision,r.supplier_name AS "supplierName",r.inn,u.name,u.email,
                (SELECT json_agg(json_build_object('id',s.id,'name',s.name) ORDER BY s.id)
                 FROM company_supplier_links l JOIN suppliers s ON s.id=l.supplier_id
                 WHERE l.company_id=r.company_id AND l.platform_account_id=r.platform_account_id
                 AND {legal_sql('s.inn',(10,12))}=r.inn) AS cards
                FROM supplier_signups r JOIN users u ON u.id=r.applicant_id
                WHERE r.company_id=%s AND r.platform_account_id=%s AND r.state='pending'
                ORDER BY r.id LIMIT 100""", (company['id'],company['platform_account_id']))
    return {'items':cur.fetchall()}


def approve(cur, company, row, expected):
    from ..invite_codes.supplier_relationship import unclaimed_supplier
    cid, account = company['id'], company['platform_account_id']
    uid, number = row['applicant_id'], row['inn']
    cur.execute("SELECT 1 FROM users WHERE id=%s AND role='поставщик' AND active AND company_id IS NULL AND platform_account_id IS NULL FOR UPDATE", (uid,))
    if not cur.fetchone():
        raise HTTPException(409, 'Профиль заявителя изменился')
    lock_legal_keys(cur, [('inn', number)])
    cur.execute("SELECT 1 FROM suppliers WHERE user_id=%s UNION ALL SELECT 1 FROM supplier_team_members WHERE user_id=%s", (uid,uid))
    if cur.fetchone():
        raise HTTPException(409, 'У заявителя уже есть кабинет')
    cur.execute(f"""SELECT id,user_id,ogrn FROM suppliers WHERE {legal_sql('inn',(10,12))}=%s
                    ORDER BY id LIMIT 2 FOR UPDATE""", (number,))
    cards = cur.fetchall()
    if len(cards) > 1 or (cards and cards[0]['user_id']):
        raise HTTPException(409, 'Нельзя однозначно подтвердить свободную карточку. Нужна проверка владельца.')
    if cards:
        card = cards[0]
        if type(expected) is not int or card['id'] != expected:
            raise HTTPException(409, 'Сверьте карточку по ИНН. Повторное создание запрещено.')
        cur.execute("""SELECT status FROM company_supplier_links WHERE supplier_id=%s AND company_id=%s
                       AND platform_account_id=%s FOR UPDATE""", (expected,cid,account))
        link = cur.fetchone()
        if not link or link['status'] != 'Активный':
            raise HTTPException(409, 'Подтвердить можно только активную карточку своей компании')
        unclaimed_supplier(cur, expected, cid, account)
        if card['ogrn']:
            ogrn = canonical_legal(card['ogrn'], (13, 15))
            cur.execute(f"SELECT 1 FROM suppliers WHERE user_id IS NOT NULL AND {legal_sql('ogrn',(13,15))}=%s", (ogrn,))
            if not ogrn or cur.fetchone():
                raise HTTPException(409, 'Требуется сверка ОГРН')
        cur.execute("""UPDATE company_supplier_links SET profile=COALESCE(profile,'{}'::jsonb)-'portalInviteRequired',
                       version=version+1 WHERE supplier_id=%s AND company_id=%s AND platform_account_id=%s
                       AND NOT EXISTS (SELECT 1 FROM company_supplier_links WHERE company_id=%s
                                       AND profile->>'mergedIntoSupplierId'=%s) RETURNING id""",
                    (expected,cid,account,cid,str(expected)))
        if not cur.fetchone():
            raise HTTPException(409, 'Нужна сверка объединённых карточек')
        cur.execute('UPDATE suppliers SET user_id=%s,registered_at=NOW() WHERE id=%s AND user_id IS NULL', (uid,expected))
        return expected
    if expected is not None:
        raise HTTPException(409, 'Карточка изменилась. Обновите список.')
    cur.execute("""INSERT INTO suppliers(name,inn,user_id,status,registered_at,source_type)
                   VALUES(%s,%s,%s,'Активный',NOW(),'self_signup') RETURNING id""",
                (row['supplier_name'],number,uid))
    sid = cur.fetchone()['id']
    cur.execute("""INSERT INTO company_supplier_links(company_id,platform_account_id,supplier_id,status,source_type,profile)
                   VALUES(%s,%s,%s,'Активный','self_signup','{}'::jsonb)""", (cid,account,sid))
    return sid


def decide(cur, company, actor, data):
    require_reviewer(actor)
    action = data.get('action')
    if (action not in ('approve','decline') or type(data.get('id')) is not int or
            type(data.get('revision')) is not int or 'cardId' not in data):
        raise HTTPException(422, 'Выберите заявку и решение')
    cur.execute("""SELECT * FROM supplier_signups WHERE id=%s AND company_id=%s AND platform_account_id=%s
                   AND revision=%s AND state='pending' FOR UPDATE""",
                (data['id'], company['id'], company['platform_account_id'], data['revision']))
    row = cur.fetchone()
    if not row:
        raise HTTPException(409, 'Заявка недоступна или уже рассмотрена')
    approved = action == 'approve'
    if approved and buyer(cur, row['buyer_inn'])['id'] != company['id']:
        raise HTTPException(409,'Реквизиты покупателя изменились')
    sid = approve(cur, company, row, data['cardId']) if approved else None
    state = 'approved' if approved else 'declined'
    cur.execute("""UPDATE supplier_signups SET state=%s, decided_by=%s, decided_at=NOW(),
                   revision=revision+1, matched_card_id=%s WHERE id=%s""", (state,actor['id'],sid,row['id']))
    cur.execute("""INSERT INTO audit_log(user_id,user_name,user_role,action,entity_type,entity_id,
                   description,owner_scope,company_id) VALUES(%s,%s,%s,%s,'supplier_signup',%s,%s,'company',%s)""",
                (actor['id'],actor.get('name'),actor['role'],'supplier_signup_'+state,row['id'],
                 'Подключение поставщика подтверждено' if approved else 'Заявка отклонена', company['id']))
    return {'ok':True, 'state':state}
