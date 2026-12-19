#!/usr/bin/env python3
"""Create a single fictional presentation company. Never send invitations or payments."""
import argparse
import json
import sys
from datetime import date, timedelta
from pathlib import Path

import psycopg2.extras

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.features.platform_admin import demo_company as sample
from backend.features.warehouse_history.movements import insert_movement

NAME = "ДемоСтрой"
MARKER = sample.PRESENTATION_MARKER
PACKAGE = "Основная"
MAIN = "Основной склад"
PEOPLE = (
    ("director", "директор", "Антон Дёмин"),
    ("foreman", "прораб", "Роман Луговой"),
    ("estimator", "сметчик", "Ирина Береговая"),
    ("accountant", "бухгалтер", "Вера Светлая"),
    ("master", "мастер", "Максим Соснов"),
    ("customer", "заказчик", "Ольга Полевая"),
)
SITES = (
    dict(name="ЖК «Южный» · секция А", work="Монтаж труб отопления", unit="м",
         material="Труба армированная ПП Ø25", price=180, planned=420, delivered=340,
         done=280, returned=20, rate=720, wage=360, paid=80000),
    dict(name="Лицей «Исток» · спортивный зал", work="Монтаж светильников", unit="шт",
         material="Светильник светодиодный 36 Вт", price=1750, planned=64, delivered=68,
         done=64, returned=4, rate=940, wage=520, paid=33280),
)


class DemoConflict(Exception):
    pass


def _people(cur, company, account, projects):
    users = {}
    for login, role, name in PEOPLE:
        assigned = [projects[0]] if role == "заказчик" else projects
        packages = [PACKAGE] if role == "мастер" else []
        names = json.dumps([p["name"] for p in assigned], ensure_ascii=False)
        email = login + "@demostroy.invalid"
        cur.execute("""INSERT INTO users (name,email,password,role,company_id,platform_account_id,
                       active,two_factor_required,project_id,project_name,assigned_projects,assigned_packages)
                       VALUES (%s,%s,%s,%s,%s,%s,true,%s,%s,%s,%s::jsonb,%s::jsonb) RETURNING id""",
                    (name, email, sample._unusable_password_hash(), role, company, account,
                     role in ("директор", "бухгалтер"), assigned[0]["id"], assigned[0]["name"],
                     names, json.dumps(packages)))
        uid = cur.fetchone()["id"]
        cur.execute("""INSERT INTO user_company_roles (user_id,platform_account_id,company_id,role,
                       assigned_projects,assigned_packages,active,is_default)
                       VALUES (%s,%s,%s,%s,%s::jsonb,%s::jsonb,true,true)""",
                    (uid, account, company, role, names, json.dumps(packages)))
        users[login] = dict(id=uid, name=name, email=email, role=role)
    return users


def _work(cur, company, project, users, site, day):
    pid, name = project["id"], project["name"]
    planned, done, rate, wage = (site[k] for k in ("planned", "done", "rate", "wage"))
    work, unit = site["work"], site["unit"]
    items = []
    for kind, title, price in (("work", work, rate), ("material", site["material"], site["price"])):
        items.append(dict(id=f"demo-{pid}-{kind}", name=title, type=kind, itemType=kind, unit=unit,
                          price=price, priceWork=price if kind == "work" else 0,
                          priceMaterial=price if kind == "material" else 0,
                          quantity=planned, lineTotal=planned * price, workPackage=PACKAGE))
    cur.execute("""INSERT INTO estimates (company_id,project_id,project_name,name,version,sections_json,
                   status,is_template,smeta_type,work_package)
                   VALUES (%s,%s,%s,%s,'1',%s,'Активная',false,'Заказчик',%s) RETURNING id""",
                (company, pid, name, "Смета · " + name,
                 json.dumps([dict(name=PACKAGE, items=items)], ensure_ascii=False), PACKAGE))
    estimate = cur.fetchone()["id"]
    brigade = "Бригада «Монтаж»"
    cur.execute("""INSERT INTO brigade_contracts (company_id,project_id,project_name,work_package,
                   brigade_name,total_amount,status,signed_at,notes,contractor_id)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (company, pid, name, PACKAGE, brigade, planned*wage,
                 "Завершён" if done == planned else "В работе", day-timedelta(days=14), MARKER, users["master"]["id"]))
    contract = cur.fetchone()["id"]
    cur.execute("""INSERT INTO brigade_contract_items (contract_id,estimate_section,description,
                   work_package,estimate_item_key,unit,quantity,price_smeta,price_brigade,done_quantity,status)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (contract, PACKAGE, work, PACKAGE, items[0]["id"], unit, planned, rate, wage, done,
                 "Выполнено" if done == planned else "В работе"))
    line = cur.fetchone()["id"]
    cur.execute("""INSERT INTO work_journal (company_id,project_id,project,work_package,estimate_id,
                   section_name,description,unit,quantity,price_per_unit,total,date,status,master_id,
                   master_name,confirmed_by,contract_item_id,room_name,customer_price_per_unit,
                   customer_total,execution_price_per_unit,execution_total,estimate_item_name,estimate_item_key,
                   materials_used)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'Подтверждено',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   RETURNING id""",
                (company,pid,name,PACKAGE,estimate,PACKAGE,work,unit,done,wage,wage*done,day.isoformat(),
                 users["master"]["id"],users["master"]["name"],users["foreman"]["name"],line,
                 "Спортивный зал" if planned == done else "Секция А",rate,rate*done,wage,wage*done,
                 work,items[0]["id"], json.dumps([dict(name=site["material"], unit=unit,
                    quantity=done, price=site["price"], workPackage=PACKAGE)], ensure_ascii=False)))
    journal = cur.fetchone()["id"]
    payer = users["accountant"]["name"]
    cur.execute("""INSERT INTO project_payments (company_id,company_scope_verified,project_name,
                   work_package,amount,note,date,added_by) VALUES (%s,true,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (company, name, PACKAGE, site["paid"], "Оплата бригаде " + brigade, day.isoformat(), payer))
    payment = cur.fetchone()["id"]
    cur.execute("""INSERT INTO brigade_payments (company_id,contract_id,project_payment_id,amount,
                   paid_by,paid_date,note) VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                (company, contract, payment, site["paid"], payer, day, MARKER))
    return journal


def _stock(cur, company, project, foreman, site, journal, day, index):
    pid, name = project["id"], project["name"]
    material, unit, price = site["material"], site["unit"], site["price"]
    delivered, used, returned = site["delivered"], site["done"], site["returned"]
    received = day - timedelta(days=7)
    item = dict(name=material, materialName=material, unit=unit, price=price, quantity=delivered,
                total=price*delivered, workPackage=PACKAGE)
    cur.execute("""INSERT INTO warehouse_invoices (company_id,number,date,supplier_name,accepted_by,
                   location,project,vat,items,total_base,total_with_vat,status,added_by,warehouse_target)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,'Без НДС',%s,%s,%s,'Принята',%s,'object') RETURNING id""",
                (company, f"ДС-{index:03}", received.isoformat(), "ДемоКомплект", foreman, name,
                 name, json.dumps([item], ensure_ascii=False), price*delivered, price*delivered, foreman))
    invoice = cur.fetchone()["id"]
    cur.execute("""INSERT INTO materials (company_id,project,name,unit,quantity,price,work_package)
                   VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                (company, name, material, unit, delivered-used-returned, price, PACKAGE))
    cur.execute("""INSERT INTO warehouse_main (company_id,name,unit,quantity,price,category)
                   VALUES (%s,%s,%s,%s,%s,'Возврат с объекта')""",
                (company, material, unit, returned, price))
    cur.execute("""INSERT INTO warehouse_movements (company_id,material_name,from_location,to_location,
                   quantity,unit,work_package,date,created_by,notes,source_invoice_id,source_invoice_line_index)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,'Возврат остатка с объекта',%s,0) RETURNING id""",
                (company,material,name,MAIN,returned,unit,PACKAGE,day.isoformat(),foreman,invoice))
    movement = cur.fetchone()["id"]
    for kind, qty, place, source, ref, when, hour in (
        ("приход", delivered, name, "warehouse_invoice", invoice, received, 8),
        ("расход (работа мастера)", used, name, "work_journal", journal, day, 15),
        ("перемещение: списание", returned, name, "warehouse_movement", movement, day, 16),
        ("перемещение: приход", returned, MAIN, "warehouse_movement", movement, day, 16),
    ):
        insert_movement(cur, company_id=company, project_id=pid if place == name else None,
                        material=material, movement_type=kind, quantity=qty, unit=unit, project=place,
                        issued_by=foreman, work_package=PACKAGE, date=when.isoformat(),
                        date_time=f"{when}T{hour:02}:00:00+03:00", source_type=source, source_id=ref)


def _reset(cur, company, account):
    # A demo user might later acquire another membership. Never delete a shared identity.
    cur.execute("""SELECT id,email,platform_account_id FROM users WHERE company_id=%s FOR UPDATE""",
                (company,))
    users = cur.fetchall()
    allowed = {login + "@demostroy.invalid" for login, _, _ in PEOPLE}
    if any(u["email"] not in allowed or u["platform_account_id"] != account for u in users):
        raise DemoConflict("Есть сторонние пользователи. Сброс отменён.")
    ids = [u["id"] for u in users]
    cur.execute("""SELECT 1 FROM user_company_roles WHERE user_id=ANY(%s)
                   AND company_id IS DISTINCT FROM %s LIMIT 1""", (ids, company))
    if cur.fetchone():
        raise DemoConflict("У демо-пользователя есть другая компания. Сброс отменён.")
    cur.execute("""SELECT 1 FROM user_company_roles WHERE company_id=%s
                   AND NOT (user_id=ANY(%s)) LIMIT 1""", (company, ids))
    if cur.fetchone():
        raise DemoConflict("В учебной компании есть внешний участник. Сброс отменён.")
    cur.execute("""DELETE FROM brigade_contract_items i USING brigade_contracts c
                   WHERE c.id=i.contract_id AND c.company_id=%s""", (company,))
    cur.execute("DELETE FROM user_sessions WHERE user_id=ANY(%s)", (ids,))
    for table in ("warehouse_history", "warehouse_movements", "materials", "warehouse_main",
                  "warehouse_invoices", "work_journal", "brigade_payments", "project_payments",
                  "brigade_contracts", "estimates", "user_company_roles", "users", "projects"):
        cur.execute(f"DELETE FROM {table} WHERE company_id=%s AND company_id<>1", (company,))


def seed(cur, reset=False):
    sample._lock(cur)
    row = sample.load_sample_demo(cur, for_update=True)
    if row:
        company = sample.assert_sample_demo_target(row)
        account = row["platform_account_id"]
        cur.execute("""SELECT 1 FROM companies WHERE id=%s AND is_demo IS TRUE AND id<>1
                       AND platform_account_id=%s AND platform_account_id<>1 AND name=%s AND notes=%s""",
                    (company, account, NAME, MARKER))
        if not cur.fetchone():
            raise DemoConflict("Уже есть другая учебная компания. Данные не изменены.")
        if not reset:
            return company, False
        _reset(cur, company, account)
    else:
        company, account, _ = sample._create_shell(cur, {}, name=NAME, short_name=NAME)
        cur.execute("UPDATE companies SET notes=%s WHERE id=%s AND is_demo IS TRUE AND id<>1",
                    (MARKER, company))
    today = date.today()
    projects = []
    for site in SITES:
        progress = round(100*site["done"]/site["planned"])
        cur.execute("""INSERT INTO projects (company_id,name,client,status,budget,progress,deadline,archived)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,false) RETURNING id,name""",
                    (company, site["name"], "ДемоЗаказчик", "Завершён" if progress == 100 else "В работе",
                     (site["price"]+site["rate"])*site["planned"], progress,
                     (today+timedelta(days=-10 if progress == 100 else 42)).isoformat()))
        projects.append(cur.fetchone())
    users = _people(cur, company, account, projects)
    for index, (project, site) in enumerate(zip(projects, SITES), 1):
        day = today - timedelta(days=12 if site["done"] == site["planned"] else 1)
        journal = _work(cur, company, project, users, site, day)
        _stock(cur, company, project, users["foreman"]["name"], site, journal, day, index)
    return company, True


def run(conn, reset=False):
    try:
        conn.autocommit = False
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            result = seed(cur, reset)
        conn.commit()
        return result
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def main(argv=None):
    parser = argparse.ArgumentParser(description="Учебные данные ДемоСтрой")
    parser.add_argument("--reset", action="store_true", help="Пересобрать учебные записи ДемоСтроя")
    args = parser.parse_args(argv)
    from backend.db import get_db
    try:
        company, changed = run(get_db(), args.reset)
    except DemoConflict as exc:
        print(str(exc), file=sys.stderr)
        return 2
    except Exception:
        print("Не удалось подготовить демо. Проверьте миграции и занятость учебных логинов.", file=sys.stderr)
        return 1
    print(f"{NAME} №{company} — " + ("подготовлено" if changed else "уже существует"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
