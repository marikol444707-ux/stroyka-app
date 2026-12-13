"""Offline review by a trusted database operator for an authenticated platform owner.

Use a restored, access-controlled copy first. This tool has no application endpoint.
Run without --assign for a read-only report. Never supply a password on the CLI.
"""
import argparse

LEGACY = {"pricelists": "name", "material_norm_overrides": "work_name"}
AGREEMENTS = """
WITH printed AS (
  SELECT company_id,project_id,id,agreement_number,
         row_number() OVER (PARTITION BY company_id,project_id ORDER BY id) AS previous_number
    FROM unexpected_works
   WHERE status IN ('Утверждено','Утверждено отдельной допработой')
)
SELECT company_id,project_id,id,previous_number,agreement_number FROM printed
 WHERE company_id IS NULL OR project_id IS NULL OR previous_number IS DISTINCT FROM agreement_number
 ORDER BY company_id,project_id,id
"""


def owner(cur, actor):
    cur.execute("SELECT name,role FROM users WHERE id=%s AND active AND role IN ('system_owner','platform_admin') FOR SHARE", (actor,))
    row = cur.fetchone()
    if not row:
        raise PermissionError("Требуется активный администратор платформы")
    return row


def pending(cur, actor):
    owner(cur, actor)
    rows = []
    for table, label in LEGACY.items():
        cur.execute(f"SELECT %s,id,{label} FROM {table} WHERE ownership_review AND company_id IS NULL ORDER BY id", (table,))
        rows.extend(cur.fetchall())
    return rows


def assign(cur, actor, table, key, company, reason):
    name, role = owner(cur, actor)
    if table not in LEGACY or not reason.strip():
        raise ValueError("Укажите тип записи и основание")
    cur.execute("SELECT id FROM companies WHERE id=%s AND active FOR SHARE", (company,))
    if not cur.fetchone():
        raise ValueError("Компания недоступна")
    if table == "material_norm_overrides":
        cur.execute("""SELECT m.id FROM material_norm_overrides m
            JOIN projects p ON p.company_id=%s AND p.name=m.project_name
            LEFT JOIN estimates e ON e.id=m.estimate_id AND e.company_id=p.company_id AND e.project_name=p.name
            WHERE m.id=%s AND (m.estimate_id IS NULL OR e.id IS NOT NULL) FOR SHARE OF p,m""", (company, key))
        if len(cur.fetchall()) != 1:
            raise ValueError("Сначала проверьте привязку к объекту и смете")
    cur.execute(f"""UPDATE {table} SET company_id=%s,ownership_review=false
                    WHERE id=%s AND company_id IS NULL AND ownership_review RETURNING id""", (company, key))
    if not cur.fetchone():
        raise ValueError("Запись отсутствует или уже назначена")
    cur.execute("""INSERT INTO audit_log(user_id,user_name,user_role,action,entity_type,entity_id,description,owner_scope,company_id)
                   VALUES (%s,%s,%s,'assign_legacy_owner',%s,%s,%s,'company',%s)""",
                (actor, name, role, table, key, reason.strip(), company))


def main():
    import psycopg2
    from contextlib import closing
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--owner', type=int, required=True)
    parser.add_argument('--assign', nargs=3, metavar=('TABLE', 'ID', 'COMPANY'))
    parser.add_argument('--reason', default='')
    args = parser.parse_args()
    with closing(psycopg2.connect('')) as db, db, db.cursor() as cur:
        if args.assign:
            table, key, company = args.assign
            assign(cur, args.owner, table, int(key), int(company), args.reason)
        print('Ожидают назначения', pending(cur, args.owner))
        cur.execute(AGREEMENTS)
        print('Расхождения ДС (компания, объект, запись, прежний номер, номер в БД)', cur.fetchall())
        cur.execute("""SELECT company_id,name,array_agg(id ORDER BY id) FROM projects
                         WHERE company_id IS NOT NULL GROUP BY company_id,name HAVING count(*)>1""")
        print('Дубли объектов', cur.fetchall())


if __name__ == '__main__':
    main()
