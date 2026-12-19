"""Sample company with fictional documents, created only by the owner button.

Nothing here reads another company's rows. Names, the tax number, phones and
mailboxes are made up. Mailboxes use the .invalid domain so they cannot be
delivered. Passwords are random hashes; the plaintext is not stored or logged.
The owner hands each person a one-time password-reset link.
"""
import json
import re
import secrets
from datetime import date, timedelta

import psycopg2
import psycopg2.extras
from fastapi import HTTPException

try:
    from backend.auth import hash_password
    from backend.features.company_requisites.service import upsert_company_requisites
except ModuleNotFoundError:
    from auth import hash_password
    from features.company_requisites.service import upsert_company_requisites

OWNER_COMPANY_ID = 1
PRESENTATION_MARKER = "stroyka.demo.seed.v1"
SAMPLE_DEMO_LOCK = "stroyka-sample-demo"
# Client statistics and the non-payment lock skip rows where this is false.
SAMPLE_DEMO_SQL = "COALESCE({alias}is_demo, FALSE) = FALSE"

DELETE_SAMPLE_COMPANY_SQL = (
    "DELETE FROM companies WHERE id=%s AND id<>1 AND is_demo IS TRUE"
)
_TABLE_NAME = re.compile(r"^[a-z][a-z0-9_]*$")
_SKIP_TABLES = frozenset({
    "companies",
    "platform_accounts",
    "platform_audit_log",
    "alembic_version",
})

DEMO_COMPANY_NAME = "ООО «Учебный Образец»"
DEMO_INN = "9900000099"
DEMO_PHONE = "+70000000000"
DEMO_EMAIL = "office@demo.invalid"

DEMO_USERS = (
    {"name": "Демо Директор", "email": "director@demo.invalid", "role": "директор", "label": "Директор"},
    {"name": "Демо Прораб", "email": "prorab@demo.invalid", "role": "прораб", "label": "Прораб"},
    {"name": "Демо Снабженец", "email": "supply@demo.invalid", "role": "снабженец", "label": "Снабженец"},
    {"name": "Демо Кладовщик", "email": "warehouse@demo.invalid", "role": "кладовщик", "label": "Кладовщик"},
    {"name": "Демо Бухгалтер", "email": "accountant@demo.invalid", "role": "бухгалтер", "label": "Бухгалтер"},
    {"name": "Демо Мастер", "email": "master@demo.invalid", "role": "мастер", "label": "Мастер"},
)
_LEADERSHIP = frozenset({"директор", "бухгалтер"})
_TWO_FACTOR_ROLES = frozenset({"директор", "бухгалтер"})

DEMO_PROJECTS = (
    {
        "name": "ЖК «Образец»",
        "client": "Заказчик Вымышленный",
        "floors": 9,
        "tasks": ["Проверить учебную кладку кирпича"],
    },
    {
        "name": "Школа «Пример»",
        "client": "Заказчик Учебный",
        "floors": 3,
        "tasks": ["Принять учебный кабель на склад объекта"],
    },
    {
        "name": "Склад «Учебный»",
        "client": "Заказчик Образец",
        "floors": 2,
        "tasks": ["Сверить учебный остаток"],
    },
)

DEMO_ESTIMATE = {
    "name": "Учебная смета ЖК «Образец»",
    "version": "1.0",
    "items": (
        {"name": "Кирпич учебный", "unit": "шт", "quantity": 400, "price": 18},
        {"name": "Кабель учебный", "unit": "м", "quantity": 120, "price": 46},
        {"name": "Раствор учебный", "unit": "м3", "quantity": 12, "price": 3400},
    ),
}

DEMO_SUPPLY = {
    "material": "Кирпич учебный",
    "quantity": 400,
    "unit": "шт",
    "project": "ЖК «Образец»",
}

DEMO_OFFER = {
    "supplier": "ООО «Вымышленный Кирпич»",
    "inn": "9900000088",
    "email": "offer@demo.invalid",
    "phone": "+70000000099",
    "price": 18,
    "quantity": 400,
    "deliveryDays": 5,
}

DEMO_STOCK = (
    {"name": "Кирпич учебный", "unit": "шт", "quantity": 500, "price": 18, "move": 40, "project": "ЖК «Образец»"},
    {"name": "Кабель учебный", "unit": "м", "quantity": 200, "price": 46, "move": 15, "project": "Школа «Пример»"},
)

DEMO_TASKS = (
    {"title": "Проверить учебную кладку кирпича", "role": "прораб", "project": "ЖК «Образец»"},
    {"title": "Принять учебный кабель на склад объекта", "role": "кладовщик", "project": "Школа «Пример»"},
    {"title": "Сверить учебный остаток", "role": "снабженец", "project": "Склад «Учебный»"},
)


class _Movement:
    def __init__(self, **kwargs):
        self.invoiceId = None
        self.invoiceLineIndex = None
        self.__dict__.update(kwargs)


def _row(cur, row):
    if row is None:
        return None
    if isinstance(row, dict):
        return dict(row)
    columns = [column[0] for column in (getattr(cur, "description", None) or [])]
    if columns and len(columns) == len(row):
        return dict(zip(columns, row))
    return {"id": row[0]}


def _as_bool(value):
    if isinstance(value, str):
        return value.strip().lower() in {"1", "t", "true", "yes", "on"}
    return bool(value)


def assert_sample_demo_target(company):
    """Refuse anything except the single sample company. Company 1 never qualifies."""
    if not company:
        raise HTTPException(status_code=404, detail="Учебная демо-компания не найдена")
    try:
        company_id = int(company.get("id"))
    except (TypeError, ValueError):
        company_id = 0
    if company_id <= OWNER_COMPANY_ID or company_id == OWNER_COMPANY_ID:
        raise HTTPException(status_code=400, detail="Компанию владельца платформы сбросить нельзя")
    if not _as_bool(company.get("is_demo")):
        raise HTTPException(
            status_code=400,
            detail="Сбросить можно только учебную демо-компанию. Клиентские компании не трогаем",
        )
    return company_id


def _lock(cur):
    cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (SAMPLE_DEMO_LOCK,))


def load_sample_demo(cur, *, for_update=False):
    lock = " FOR UPDATE" if for_update else ""
    cur.execute(
        """SELECT id, name, short_name, inn, plan, trial_until, platform_account_id,
                  is_demo, active, contact_email, notes
             FROM companies
            WHERE is_demo IS TRUE AND id<>1
            ORDER BY id
            LIMIT 1""" + lock
    )
    company = _row(cur, cur.fetchone())
    if company and int(company.get("id") or 0) == OWNER_COMPANY_ID:
        return None
    if company and not _as_bool(company.get("is_demo")):
        return None
    return company


def _unusable_password_hash():
    secret = secrets.token_urlsafe(32)
    digest = hash_password(secret)
    del secret
    return digest


def _insert_users(cur, company_id, account_id, project_names):
    created = []
    project_json = json.dumps(list(project_names), ensure_ascii=False)
    for person in DEMO_USERS:
        if not str(person["email"]).endswith("@demo.invalid"):
            raise HTTPException(status_code=500, detail="Учебная почта должна быть на домене .invalid")
        assigned = "[]" if person["role"] in _LEADERSHIP else project_json
        cur.execute(
            """INSERT INTO users
                   (name, email, password, role, company_id, platform_account_id, active,
                    two_factor_required, assigned_projects, assigned_packages)
               VALUES (%s,%s,%s,%s,%s,%s,TRUE,%s,%s::jsonb,'[]'::jsonb)
               RETURNING id, name, email, role""",
            (
                person["name"],
                person["email"],
                _unusable_password_hash(),
                person["role"],
                int(company_id),
                int(account_id),
                person["role"] in _TWO_FACTOR_ROLES,
                assigned,
            ),
        )
        inserted = _row(cur, cur.fetchone())
        user = {
            "id": inserted["id"],
            "name": person["name"],
            "email": person["email"],
            "role": person["role"],
            "roleLabel": person["label"],
        }
        cur.execute(
            """INSERT INTO user_company_roles
                   (user_id, platform_account_id, company_id, role,
                    assigned_projects, assigned_packages, active, is_default)
               VALUES (%s,%s,%s,%s,%s::jsonb,'[]'::jsonb,TRUE,TRUE)""",
            (user["id"], int(account_id), int(company_id), person["role"], assigned),
        )
        created.append(user)
    return created


def _insert_projects(cur, company_id):
    rows = []
    for project in DEMO_PROJECTS:
        cur.execute(
            """INSERT INTO projects
                   (company_id, name, client, status, deadline, progress, tasks,
                    pricelist_id, floors, liters)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
               RETURNING id, name""",
            (
                int(company_id),
                project["name"],
                project["client"],
                "В работе",
                "2026-11-30",
                15,
                list(project["tasks"]),
                None,
                project["floors"],
                "А",
            ),
        )
        inserted = _row(cur, cur.fetchone())
        inserted["name"] = inserted.get("name") or project["name"]
        rows.append(inserted)
    return rows


def _insert_estimate(cur, company_id, project):
    items = []
    for item in DEMO_ESTIMATE["items"]:
        total = round(float(item["quantity"]) * float(item["price"]), 2)
        items.append({
            "name": item["name"],
            "type": "material",
            "itemType": "material",
            "unit": item["unit"],
            "quantity": item["quantity"],
            "price": item["price"],
            "priceMaterial": item["price"],
            "lineTotal": total,
            "workPackage": "Основная",
        })
    sections = [{"name": "Основная", "items": items}]
    cur.execute(
        """INSERT INTO estimates
               (company_id, project_id, project_name, name, version, sections_json,
                smeta_type, work_package, status)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
           RETURNING id""",
        (
            int(company_id),
            int(project["id"]),
            project["name"],
            DEMO_ESTIMATE["name"],
            DEMO_ESTIMATE["version"],
            json.dumps(sections, ensure_ascii=False),
            "Заказчик",
            "Основная",
            "Черновик",
        ),
    )
    return _row(cur, cur.fetchone())


def _insert_supply_and_offer(cur, company_id, account_id, project, requester):
    items = [{
        "materialName": DEMO_SUPPLY["material"],
        "quantity": DEMO_SUPPLY["quantity"],
        "unit": DEMO_SUPPLY["unit"],
        "workPackage": "Основная",
    }]
    cur.execute(
        """INSERT INTO supply_requests
               (material_name, quantity, unit, project, project_id, delivery_address, company_id,
                work_package, created_by, date, notes, selected_suppliers, status,
                requested_by_role, requested_by_id, urgency, category, items_json)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
           RETURNING id""",
        (
            DEMO_SUPPLY["material"],
            DEMO_SUPPLY["quantity"],
            DEMO_SUPPLY["unit"],
            project["name"],
            int(project["id"]),
            "Учебный адрес, дом 1",
            int(company_id),
            "Основная",
            requester.get("name") or "Демо Прораб",
            "2026-03-02",
            "Вымышленная заявка учебной демо-компании",
            [],
            "Новая",
            "прораб",
            requester.get("id"),
            "обычная",
            "Материалы",
            json.dumps(items, ensure_ascii=False),
        ),
    )
    request_id = _row(cur, cur.fetchone())["id"]
    cur.execute(
        """INSERT INTO suppliers
               (name, phone, email, inn, specialization, status, notes)
           VALUES (%s,%s,%s,%s,%s,%s,%s)
           RETURNING id""",
        (
            DEMO_OFFER["supplier"],
            DEMO_OFFER["phone"],
            DEMO_OFFER["email"],
            DEMO_OFFER["inn"],
            "Учебные материалы",
            "Учебный",
            "Вымышленный поставщик учебной демо-компании",
        ),
    )
    supplier_id = int(_row(cur, cur.fetchone())["id"])
    cur.execute(
        """INSERT INTO company_supplier_links
               (company_id, supplier_id, platform_account_id, status, source_type, source_detail)
           VALUES (%s,%s,%s,%s,%s,%s)""",
        (
            int(company_id),
            supplier_id,
            int(account_id),
            "Активный",
            "demo",
            "Вымышленная связь учебной компании",
        ),
    )
    total = round(float(DEMO_OFFER["price"]) * float(DEMO_OFFER["quantity"]), 2)
    party = {
        "name": DEMO_OFFER["supplier"],
        "inn": DEMO_OFFER["inn"],
        "email": DEMO_OFFER["email"],
        "phone": DEMO_OFFER["phone"],
        "fictional": True,
    }
    lines = [{
        "materialName": DEMO_SUPPLY["material"],
        "quantity": DEMO_OFFER["quantity"],
        "unit": DEMO_SUPPLY["unit"],
        "price": DEMO_OFFER["price"],
        "total": total,
    }]
    cur.execute(
        """INSERT INTO supplier_offers
               (request_id, supplier_id, company_id, status, price_per_unit, total_price,
                delivery_days, notes, payment_terms, vat_included, items_kp_json,
                party_snapshot_json, requested_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, TRUE, %s, %s, NOW())
           RETURNING id""",
        (
            request_id,
            supplier_id,
            int(company_id),
            "Получено",
            DEMO_OFFER["price"],
            total,
            DEMO_OFFER["deliveryDays"],
            "Вымышленное КП учебной демо-компании.",
            "Постоплата",
            json.dumps(lines, ensure_ascii=False),
            psycopg2.extras.Json(party),
        ),
    )
    offer_id = _row(cur, cur.fetchone())["id"]
    return request_id, offer_id


def _apply_movement(cur, movement, company_id, actor):
    from backend.features.record_access.guards import _apply_warehouse_movement
    return _apply_warehouse_movement(cur, movement, company_id, actor)


def _insert_task(cur, data, actor, owner):
    from backend.features.ai_control.project_control import _insert_ai_task
    return _insert_ai_task(cur, data, actor, owner)


def _seed_stock_and_tasks(cur, company_id, projects, actor):
    by_name = {project["name"]: project for project in projects}
    cur.execute("ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS created_by TEXT")
    cur.execute("ALTER TABLE ai_tasks ADD COLUMN IF NOT EXISTS created_by_id INT")
    movements = 0
    for stock in DEMO_STOCK:
        cur.execute(
            """INSERT INTO warehouse_main
                   (name, unit, quantity, price, min_quantity, category, company_id)
               VALUES (%s,%s,%s,%s,%s,%s,%s)""",
            (stock["name"], stock["unit"], stock["quantity"], stock["price"], 20, "Учебные материалы", int(company_id)),
        )
        _apply_movement(
            cur,
            _Movement(
                materialName=stock["name"],
                fromLocation="Основной склад",
                toLocation=stock["project"],
                quantity=stock["move"],
                unit=stock["unit"],
                workPackage="Основная",
                date="2026-03-03",
                createdBy="Демо Кладовщик",
                notes="Учебное перемещение на объект",
            ),
            int(company_id),
            actor,
        )
        movements += 1
    tasks = 0
    for task in DEMO_TASKS:
        project = by_name[task["project"]]
        _insert_task(
            cur,
            {
                "projectName": project["name"],
                "title": task["title"],
                "description": "Вымышленное поручение учебной демо-компании",
                "assignedRole": task["role"],
                "status": "Новое",
                "dueDate": "2026-04-01",
            },
            actor,
            {
                "scope": "company",
                "companyId": int(company_id),
                "projectId": int(project["id"]),
                "projectName": project["name"],
            },
        )
        tasks += 1
    return movements, tasks


def seed_sample_content(cur, company_id, account_id, actor):
    """Fill one already-created sample company. Callers pass that company's id."""
    if int(company_id) == OWNER_COMPANY_ID:
        raise HTTPException(status_code=400, detail="Компанию владельца платформы наполнять нельзя")
    users = _insert_users(cur, company_id, account_id, [item["name"] for item in DEMO_PROJECTS])
    projects = _insert_projects(cur, company_id)
    estimate = _insert_estimate(cur, company_id, projects[0])
    requester = next(user for user in users if user["role"] == "прораб")
    request_id, offer_id = _insert_supply_and_offer(cur, company_id, account_id, projects[0], requester)
    director = next(user for user in users if user["role"] == "директор")
    task_actor = {
        "id": director["id"],
        "name": director["name"],
        "role": "директор",
        "companyId": int(company_id),
        "company_id": int(company_id),
    }
    movements, tasks = _seed_stock_and_tasks(cur, company_id, projects, task_actor)
    return {
        "users": [{key: user[key] for key in ("id", "name", "email", "role", "roleLabel")} for user in users],
        "projects": [project["name"] for project in projects],
        "estimateId": estimate["id"],
        "supplyRequestId": request_id,
        "supplierOfferId": offer_id,
        "warehouseMovements": movements,
        "tasks": tasks,
    }


def _create_shell(cur, actor, *, name=DEMO_COMPANY_NAME, short_name="Учебный Образец"):
    cur.execute(
        """INSERT INTO platform_accounts
               (name, owner_name, contact_email, plan, status, notes, active)
           VALUES (%s,%s,%s,%s,%s,%s,TRUE)
           RETURNING id""",
        (
            "Учебный демо-аккаунт",
            "Демо Директор",
            DEMO_EMAIL,
            "demo",
            "trial",
            "Вымышленный аккаунт. Не клиент платформы.",
        ),
    )
    account_id = int(_row(cur, cur.fetchone())["id"])
    if account_id == OWNER_COMPANY_ID:
        raise HTTPException(status_code=409, detail="Учебный аккаунт не должен совпасть с аккаунтом платформы")
    trial_until = date.today() + timedelta(days=3650)
    cur.execute(
        """INSERT INTO companies
               (platform_account_id, name, short_name, inn, contact_name, contact_phone,
                contact_email, plan, trial_until, monthly_fee, payment_status,
                payment_access_status, active, notes, is_demo)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,TRUE,%s,TRUE)
           RETURNING id""",
        (
            account_id,
            name,
            short_name,
            DEMO_INN,
            "Демо Директор",
            DEMO_PHONE,
            DEMO_EMAIL,
            "demo",
            trial_until,
            0,
            "trial",
            "active",
            "Учебная демо-компания с вымышленными примерами. Не клиент.",
        ),
    )
    company_id = int(_row(cur, cur.fetchone())["id"])
    if company_id == OWNER_COMPANY_ID:
        raise HTTPException(status_code=409, detail="Учебная компания не должна совпасть с компанией платформы")
    upsert_company_requisites(cur, company_id, {
        "fullName": name,
        "shortName": short_name,
        "inn": DEMO_INN,
        "phone": DEMO_PHONE,
        "email": DEMO_EMAIL,
        "directorName": "Демо Директор",
        "directorPosition": "Директор",
        "legalAddress": "Учебный город, улица Примерная, дом 1",
    })
    return company_id, account_id, trial_until


def create_sample_demo(cur, actor):
    """Create the sample company once. A second call returns it unchanged."""
    _lock(cur)
    existing = load_sample_demo(cur, for_update=True)
    if existing:
        summary = sample_demo_summary(cur, existing)
        summary["created"] = False
        return summary
    company_id, account_id, trial_until = _create_shell(cur, actor)
    content = seed_sample_content(cur, company_id, account_id, actor)
    summary = sample_demo_summary(cur, {
        "id": company_id,
        "name": DEMO_COMPANY_NAME,
        "platform_account_id": account_id,
        "is_demo": True,
        "trial_until": trial_until,
        "plan": "demo",
        "inn": DEMO_INN,
    })
    summary["users"] = content["users"]
    summary["created"] = True
    summary["content"] = content
    return summary


def _company_id_tables(cur):
    cur.execute(
        """SELECT c.table_name
             FROM information_schema.columns c
             JOIN information_schema.tables t
               ON t.table_schema=c.table_schema AND t.table_name=c.table_name
            WHERE c.table_schema='public'
              AND c.column_name='company_id'
              AND t.table_type='BASE TABLE'"""
    )
    names = []
    for row in cur.fetchall() or []:
        table = row.get("table_name") if isinstance(row, dict) else row[0]
        if table and _TABLE_NAME.match(str(table)) and table not in _SKIP_TABLES:
            names.append(str(table))
    return names


def delete_sample_company_rows(cur, company):
    """Delete rows of this sample company only. Client companies and company 1 stay."""
    company_id = assert_sample_demo_target(company)
    account_id = company.get("platform_account_id")
    cur.execute(
        """DELETE FROM user_sessions
            WHERE user_id IN (
                SELECT id FROM users WHERE company_id=%s AND company_id<>1
            )""",
        (company_id,),
    )
    pending = _company_id_tables(cur)
    for _attempt in range(6):
        failed = []
        for table in pending:
            try:
                cur.execute("SAVEPOINT demo_purge")
                cur.execute("DELETE FROM %s WHERE company_id=%%s" % table, (company_id,))
                cur.execute("RELEASE SAVEPOINT demo_purge")
            except psycopg2.Error:
                cur.execute("ROLLBACK TO SAVEPOINT demo_purge")
                failed.append(table)
        pending = failed
        if not pending:
            break
    if pending:
        raise HTTPException(
            status_code=409,
            detail="Не удалось очистить учебную демо-компанию. Другие компании не изменялись",
        )
    cur.execute(
        """DELETE FROM suppliers s
            WHERE s.email=%s
              AND s.inn=%s
              AND NOT EXISTS (
                  SELECT 1 FROM company_supplier_links l
                   WHERE l.supplier_id=s.id AND l.company_id<>%s
              )
              AND NOT EXISTS (
                  SELECT 1 FROM supplier_offers o
                   WHERE o.supplier_id=s.id AND COALESCE(o.company_id, 0)<>%s
              )""",
        (DEMO_OFFER["email"], DEMO_OFFER["inn"], company_id, company_id),
    )
    cur.execute("DELETE FROM users WHERE company_id=%s AND company_id<>1", (company_id,))
    cur.execute(DELETE_SAMPLE_COMPANY_SQL, (company_id,))
    if int(getattr(cur, "rowcount", 0) or 0) != 1:
        raise HTTPException(status_code=409, detail="Учебная демо-компания не удалена")
    try:
        account_id = int(account_id)
    except (TypeError, ValueError):
        account_id = 0
    if account_id and account_id != OWNER_COMPANY_ID:
        cur.execute(
            """DELETE FROM platform_accounts
                WHERE id=%s AND id<>1
                  AND NOT EXISTS (
                      SELECT 1 FROM companies WHERE platform_account_id=%s
                  )""",
            (account_id, account_id),
        )
    return company_id


def recreate_sample_demo(cur, actor, confirm):
    if confirm is not True and str(confirm or "").strip().lower() not in {"true", "пересоздать"}:
        raise HTTPException(status_code=400, detail="Подтвердите пересоздание учебной демо-компании")
    _lock(cur)
    existing = load_sample_demo(cur, for_update=True)
    if existing and existing.get("notes") == PRESENTATION_MARKER:
        raise HTTPException(409, "Для пересоздания ДемоСтроя используйте seed_demo_company.py --reset")
    if existing:
        delete_sample_company_rows(cur, existing)
    summary = create_sample_demo(cur, actor)
    summary["recreated"] = True
    summary["created"] = True
    return summary


def sample_demo_summary(cur, company):
    company_id = int(company["id"])
    if company_id == OWNER_COMPANY_ID or not _as_bool(company.get("is_demo", True)):
        raise HTTPException(status_code=400, detail="Это не учебная демо-компания")
    cur.execute(
        """SELECT id, name, email, role
             FROM users
            WHERE company_id=%s AND company_id<>1
            ORDER BY id""",
        (company_id,),
    )
    labels = {person["role"]: person["label"] for person in DEMO_USERS}
    users = []
    for row in cur.fetchall() or []:
        user = _row(cur, row)
        users.append({
            "id": user.get("id"),
            "name": user.get("name"),
            "email": user.get("email"),
            "role": user.get("role"),
            "roleLabel": labels.get(user.get("role"), user.get("role") or ""),
        })
    presentation = company.get("notes") == PRESENTATION_MARKER
    if presentation:
        cur.execute("""SELECT p.name AS project_name, e.name AS estimate_name
                         FROM projects p LEFT JOIN estimates e
                           ON e.project_id=p.id AND e.company_id=p.company_id
                        WHERE p.company_id=%s ORDER BY p.id, e.id""", (company_id,))
        rows = [_row(cur, entry) for entry in cur.fetchall()]
        contents = {
            "projects": list(dict.fromkeys(entry["project_name"] for entry in rows)),
            "estimate": ", ".join(entry["estimate_name"] for entry in rows if entry["estimate_name"]),
        }
    return {
        "company": {
            "id": company_id,
            "name": company.get("name") or DEMO_COMPANY_NAME,
            "inn": company.get("inn") or DEMO_INN,
            "plan": company.get("plan") or "demo",
            "isDemo": True,
            "trialUntil": str(company.get("trial_until") or "")[:10] or None,
            "platformAccountId": company.get("platform_account_id"),
        },
        "users": users,
        "contents": contents if presentation else {
            "projects": [item["name"] for item in DEMO_PROJECTS],
            "estimate": DEMO_ESTIMATE["name"],
            "supplyRequest": DEMO_SUPPLY["material"],
            "supplierOffer": DEMO_OFFER["supplier"],
            "warehouseMovements": len(DEMO_STOCK),
            "tasks": [item["title"] for item in DEMO_TASKS],
        },
    }


def empty_sample_demo():
    return {"company": None, "users": [], "contents": None, "created": False}
