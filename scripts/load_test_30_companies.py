#!/usr/bin/env python3
"""Manual load test: 30 companies, real HTTP, local PostgreSQL only.

This module is not part of CI. Unittest discovery runs ``backend/test_*.py``
and a few named ``scripts/test_*.py`` modules; this file is neither.

The script refuses any database whose name does not contain ``load`` and any
base URL that is not localhost. It does not import or modify ``backend/main.py``.

Typical run, after init_db and ``alembic upgrade head`` on a disposable
database (revision 0114 also needs the accounting-ownership columns; see
docs/load-test-30-companies-report.md):

    python3 scripts/load_test_30_companies.py seed
    uvicorn backend.main:app --host 127.0.0.1 --port 8011 --workers 1
    python3 scripts/load_test_30_companies.py load --base-url http://127.0.0.1:8011 \\
        --label workers-1 --out /tmp/load30-workers-1.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
import queue
import random
import re
import statistics
import subprocess
import threading
import time
import uuid
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

# Defaults stay on the disposable local database. Real environment wins.
os.environ.setdefault("DB_NAME", "stroyka_load30")
os.environ.setdefault("DB_USER", "stroyka")
os.environ.setdefault("DB_PASSWORD", "stroyka")
os.environ.setdefault("DB_HOST", "localhost")
os.environ.setdefault("DB_PORT", "5432")
os.environ.setdefault("AUTH_SECRET", "LoadTest-Local-Only-Auth-Secret-30co-2026")
os.environ.setdefault("AUTH_SECRET_REQUIRED", "false")
os.environ.setdefault("APP_PUBLIC_URL", "http://127.0.0.1:8011")
os.environ.setdefault("PUBLIC_UPLOADS_MOUNT_ENABLED", "false")

import httpx
import psycopg2
import psycopg2.extras
from psycopg2.extras import Json

from backend.auth import _totp_code, hash_password
from backend.db import DB_CONFIG

COMPANY_COUNT = 30
COMPANY_ID_BASE = 101
SUPPLIER_COUNT = 5
PASSWORD = os.environ.get("LOAD_TEST_PASSWORD", "LoadTest-Only!2026")
OVERLAP_INVOICE = "СЧ-2026-0001"
OVERLAP_PAYMENT = "ПП-2026-0001"
OVERLAP_CHAT_DOC = "ДОК-2026-0001"
MARKER_RE = re.compile(r"LT30C(\d{3})")
COMPANY_ID_RE = re.compile(r'"(?:companyId|company_id)"\s*:\s*(\d+)')
SIGNATURE_RE = re.compile(r"\b9001(?:0[1-9]|[12]\d|30)\b")
PG_LOG = os.environ.get(
    "LOAD_TEST_PG_LOG", "/var/log/postgresql/postgresql-16-main.log"
)

# 11 company roles. Directors, deputies, accountants and HR must pass 2FA.
ROLES = (
    ("director", "директор", True),
    ("deputy", "зам_директора", True),
    ("accountant", "бухгалтер", True),
    ("foreman", "прораб", False),
    ("supply", "снабженец", False),
    ("storekeeper", "кладовщик", False),
    ("estimator", "сметчик", False),
    ("master", "мастер", False),
    ("engineer", "главный_инженер", False),
    ("brigadier", "бригадир", False),
    ("hr", "кадровик", True),
)
ASSIGNED_ROLES = {"foreman", "supply", "storekeeper", "master", "brigadier"}
FINANCE_ROLES = {"директор", "зам_директора", "бухгалтер"}
WAREHOUSE_WRITE_ROLES = {"директор", "зам_директора", "кладовщик", "снабженец"}
SUPPLY_WRITE_ROLES = {
    "директор", "зам_директора", "снабженец", "кладовщик", "прораб",
    "мастер", "бригадир", "бухгалтер", "главный_инженер",
}
CASH_READ_ROLES = {"директор", "бухгалтер"}
PROJECT_WRITE_ROLES = {"директор", "зам_директора"}

READS = (
    ("dashboard", "GET", "/projects"),
    ("dashboard", "GET", "/estimates-summary"),
    ("dashboard", "GET", "/company-context"),
    ("dashboard", "GET", "/auth/me"),
    ("dashboard", "GET", "/projects"),
    ("estimates", "GET", "/estimates"),
    ("warehouse", "GET", "/warehouse-main"),
    ("warehouse", "GET", "/warehouse-history"),
    ("notifications", "GET", "/messages"),
    ("notifications", "GET", "/online"),
    ("notifications", "POST", "/online"),
    ("supply", "GET", "/supply-requests"),
    ("supply", "GET", "/supplier-offers"),
    ("supply", "GET", "/supplier-invoices"),
    ("accounting", "GET", "/project-payments"),
    ("accounting", "GET", "/expenses"),
    ("accounting", "GET", "/staff"),
    ("cash", "GET", "/accountable-payments"),
    ("cash", "GET", "/accountable-payments/cash"),
)


def company_ids():
    return list(range(COMPANY_ID_BASE, COMPANY_ID_BASE + COMPANY_COUNT))


def marker(company_id: int) -> str:
    return f"LT30C{company_id:03d}"


def signature_amount(company_id: int) -> int:
    return 900000 + int(company_id)


def assert_local_target(base_url: str | None = None) -> None:
    host = str(DB_CONFIG.get("host") or "")
    name = str(DB_CONFIG.get("dbname") or "")
    if host not in {"localhost", "127.0.0.1"} and not host.startswith("/"):
        raise SystemExit(f"Refusing non-local DB_HOST={host!r}")
    if "load" not in name:
        raise SystemExit(f"Refusing database {name!r}; name must contain 'load'")
    if base_url:
        parsed = urlparse(base_url)
        if parsed.hostname not in {"localhost", "127.0.0.1"}:
            raise SystemExit(f"Refusing non-local base URL {base_url}")


def connect():
    assert_local_target()
    return psycopg2.connect(**DB_CONFIG)


def percentile(values, ratio):
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return round(ordered[0], 2)
    index = (len(ordered) - 1) * ratio
    low = int(index)
    high = min(low + 1, len(ordered) - 1)
    weight = index - low
    return round(ordered[low] * (1 - weight) + ordered[high] * weight, 2)


def summarize_latencies(values):
    if not values:
        return {"count": 0}
    return {
        "count": len(values),
        "min": round(min(values), 2),
        "mean": round(statistics.fmean(values), 2),
        "p50": percentile(values, 0.50),
        "p95": percentile(values, 0.95),
        "p99": percentile(values, 0.99),
        "max": round(max(values), 2),
    }


class Stats:
    def __init__(self):
        self.lock = threading.Lock()
        self.latency = defaultdict(list)
        self.all_latency = []
        self.status = Counter()
        self.classes = Counter()
        self.endpoint_status = Counter()
        self.isolation = []
        self.probe_denied = 0
        self.probe_open = 0
        self.errors = []
        self.writes = Counter()

    def add(self, row):
        with self.lock:
            status = int(row["status"] or 0)
            kind = row["kind"]
            endpoint = row["endpoint"]
            if row.get("probe"):
                if row.get("leaks"):
                    self.isolation.append(row)
                if status in (403, 404, 409):
                    self.probe_denied += 1
                elif status < 400 and not row.get("leaks"):
                    self.probe_open += 1
                elif status >= 500 or status == 0:
                    self.classes["probe_hard_error"] += 1
                    self.errors.append(_clip(row))
                return
            self.endpoint_status[(endpoint, status)] += 1
            self.status[status] += 1
            self.classes[kind] += 1
            if row.get("latency_ms") is not None:
                self.all_latency.append(row["latency_ms"])
                if kind == "ok":
                    self.latency[endpoint].append(row["latency_ms"])
            if row.get("leaks"):
                self.isolation.append(row)
            if kind != "ok" and len(self.errors) < 40:
                self.errors.append(_clip(row))
            if row.get("write_key") and kind == "ok":
                self.writes[(row["company_id"], row["write_key"])] += 1

    def snapshot(self):
        with self.lock:
            return {
                "requests": sum(self.status.values()),
                "status": {str(k): v for k, v in sorted(self.status.items())},
                "classes": dict(self.classes),
                "latency_ms": summarize_latencies(list(self.all_latency)),
                "ok_latency_ms": summarize_latencies([
                    value for values in self.latency.values() for value in values
                ]),
                "isolation_leaks": len(self.isolation),
                "isolation_samples": [_clip(row) for row in self.isolation[:12]],
                "cross_company_denied": self.probe_denied,
                "cross_company_open": self.probe_open,
                "error_samples": list(self.errors),
                "writes": {f"{cid}:{key}": count for (cid, key), count in self.writes.items()},
            }


def _clip(row):
    body = str(row.get("body") or "")
    return {
        "endpoint": row.get("endpoint"),
        "status": row.get("status"),
        "kind": row.get("kind"),
        "company_id": row.get("company_id"),
        "leaks": row.get("leaks"),
        "body": body[:240],
    }


def classify_status(status, exc_name):
    if exc_name == "timeout":
        return "timeout"
    if exc_name:
        return "connect"
    if 200 <= status < 400:
        return "ok"
    if status == 429:
        return "rate_limited"
    if status >= 500:
        return "http_5xx"
    if status in (409, 422):
        return "business_4xx"
    if status in (401, 403, 404):
        return "auth_4xx"
    if 400 <= status < 500:
        return "other_4xx"
    return "other"


def find_leaks(text, allowed):
    leaks = []
    allowed = {int(item) for item in allowed}
    for match in MARKER_RE.finditer(text or ""):
        company_id = int(match.group(1))
        if COMPANY_ID_BASE <= company_id < COMPANY_ID_BASE + COMPANY_COUNT and company_id not in allowed:
            leaks.append(f"marker:{marker(company_id)}")
    for match in COMPANY_ID_RE.finditer(text or ""):
        company_id = int(match.group(1))
        if company_id not in allowed and company_id != 0:
            leaks.append(f"company_id:{company_id}")
    for match in SIGNATURE_RE.finditer(text or ""):
        company_id = int(match.group(0)) - 900000
        if company_id not in allowed:
            leaks.append(f"amount:{match.group(0)}")
    # Preserve order while dropping duplicates.
    return list(dict.fromkeys(leaks))


def seed(reseed=False):
    password_hash = hash_password(PASSWORD)
    # Fixed base32 secret so every 2FA login in this fixture is deterministic.
    secret = "OBHXJM4H57YIF6CTKAXOJYKG2SLYW5SP"
    # Confirm the secret decodes before inserting it.
    _totp_code(secret)
    conn = connect()
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        cur.execute(
            "SELECT COUNT(*) AS n FROM companies WHERE id BETWEEN %s AND %s",
            (COMPANY_ID_BASE, COMPANY_ID_BASE + COMPANY_COUNT - 1),
        )
        existing = int(cur.fetchone()["n"])
        if existing and not reseed:
            raise SystemExit(
                f"{existing} load-test companies already exist. Re-run with --reseed."
            )
        if existing:
            _delete_seed(cur)
        sections_by_company = {}
        for company_id in company_ids():
            token = marker(company_id)
            price = signature_amount(company_id)
            sections_by_company[company_id] = [{
                "name": "Основная",
                "items": [
                    {
                        "id": f"lt30-{company_id}-cement",
                        "name": "Цемент М500",
                        "type": "material",
                        "itemType": "material",
                        "unit": "шт",
                        "quantity": 200,
                        "price": price,
                        "priceMaterial": price,
                        "lineTotal": price * 200,
                        "workPackage": "Основная",
                    },
                    {
                        "id": f"lt30-{company_id}-secret",
                        "name": f"Позиция {token}",
                        "type": "material",
                        "itemType": "material",
                        "unit": "шт",
                        "quantity": 1,
                        "price": price,
                        "priceMaterial": price,
                        "lineTotal": price,
                        "workPackage": "Основная",
                    },
                ],
            }]
            cur.execute(
                """INSERT INTO platform_accounts(id,name,owner_name,plan,status,active)
                   VALUES(%s,%s,%s,'pro','active',TRUE)
                   ON CONFLICT (id) DO NOTHING""",
                (company_id, f"LT30 account {company_id}", token),
            )
            cur.execute(
                """INSERT INTO companies(
                       id,name,short_name,inn,plan,active,payment_status,
                       payment_access_status,platform_account_id,is_demo)
                   VALUES(%s,%s,%s,%s,'pro',TRUE,'active','active',%s,FALSE)""",
                (
                    company_id,
                    f"LT30 company {company_id}",
                    token,
                    f"{7701000000 + company_id}",
                    company_id,
                ),
            )
            cur.execute(
                """INSERT INTO company_requisites(company_id,full_name,short_name,inn,kpp)
                   VALUES(%s,%s,%s,%s,%s)""",
                (
                    company_id,
                    f"ООО {token}",
                    token,
                    f"{7701000000 + company_id}",
                    "770101001",
                ),
            )
            project_name = f"Объект {token}"
            cur.execute(
                """INSERT INTO projects(name,company_id,status,budget,archived,client)
                   VALUES(%s,%s,'В работе',%s,FALSE,%s) RETURNING id""",
                (project_name, company_id, price, f"Заказчик {token}"),
            )
            project_id = cur.fetchone()["id"]
            cur.execute(
                """INSERT INTO estimates(
                       company_id,project_id,project_name,name,version,sections_json,
                       status,is_template,smeta_type,work_package)
                   VALUES(%s,%s,%s,%s,'1',%s,'Активная',FALSE,'Заказчик','Основная')""",
                (
                    company_id,
                    project_id,
                    project_name,
                    f"Смета {token}",
                    json.dumps(sections_by_company[company_id], ensure_ascii=False),
                ),
            )
            cur.execute(
                """INSERT INTO warehouse_main(name,unit,quantity,price,min_quantity,category,company_id)
                   VALUES(%s,'шт',12,%s,1,%s,%s)""",
                ("Цемент М500", price, token, company_id),
            )
            cur.execute(
                """INSERT INTO warehouse_main(name,unit,quantity,price,min_quantity,category,company_id)
                   VALUES(%s,'шт',1,%s,0,%s,%s)""",
                (f"Позиция {token}", price, token, company_id),
            )
            cur.execute(
                """INSERT INTO messages(
                       company_id,chat_type,author_name,author_role,text,read_by)
                   VALUES(%s,'company',%s,'директор',%s,'[]'::jsonb)""",
                (
                    company_id,
                    f"Директор {token}",
                    f"Чат {token} номер {OVERLAP_CHAT_DOC}",
                ),
            )
            cur.execute(
                """INSERT INTO project_payments(
                       company_id,company_scope_verified,project_name,amount,note,date,added_by)
                   VALUES(%s,TRUE,%s,%s,%s,'2026-12-01',%s)""",
                (
                    company_id,
                    project_name,
                    price,
                    f"Платёж {token} номер {OVERLAP_PAYMENT}",
                    f"Бухгалтер {token}",
                ),
            )
            cur.execute(
                """INSERT INTO expenses(
                       company_id,project_id,company_scope_verified,project,category,
                       amount,note,date,added_by,source)
                   VALUES(%s,%s,TRUE,%s,'materials',%s,%s,'2026-12-01',%s,'manual')""",
                (
                    company_id,
                    project_id,
                    project_name,
                    price,
                    f"Расход {token}",
                    f"Бухгалтер {token}",
                ),
            )
            for role_key, role_name, needs_2fa in ROLES:
                email = f"c{company_id}.{role_key}@loadtest.invalid"
                assigned = [project_name] if role_key in ASSIGNED_ROLES else []
                cur.execute(
                    """INSERT INTO users(
                           name,email,password,role,active,company_id,project_id,project_name,
                           assigned_projects,assigned_packages,platform_account_id,
                           two_factor_required,two_factor_enabled,two_factor_secret,
                           two_factor_confirmed_at)
                       VALUES(%s,%s,%s,%s,TRUE,%s,%s,%s,%s,%s,%s,%s,%s,%s,
                              CASE WHEN %s THEN NOW() ELSE NULL END)
                       RETURNING id""",
                    (
                        f"{role_name} {token}",
                        email,
                        password_hash,
                        role_name,
                        company_id,
                        project_id,
                        project_name,
                        Json(assigned),
                        Json(["Основная"] if assigned else []),
                        company_id,
                        needs_2fa,
                        needs_2fa,
                        secret if needs_2fa else None,
                        needs_2fa,
                    ),
                )
                user_id = cur.fetchone()["id"]
                cur.execute(
                    """INSERT INTO user_company_roles(
                           user_id,company_id,platform_account_id,role,
                           assigned_projects,assigned_packages,active,is_default)
                       VALUES(%s,%s,%s,%s,%s,%s,TRUE,TRUE)""",
                    (
                        user_id,
                        company_id,
                        company_id,
                        role_name,
                        Json(assigned),
                        Json(["Основная"] if assigned else []),
                    ),
                )
        supplier_ids = []
        for index in range(SUPPLIER_COUNT):
            email = f"supplier{index}@loadtest.invalid"
            cur.execute(
                """INSERT INTO users(name,email,password,role,active,two_factor_required,two_factor_enabled)
                   VALUES(%s,%s,%s,'поставщик',TRUE,FALSE,FALSE) RETURNING id""",
                (f"LT30 supplier {index}", email, password_hash),
            )
            user_id = cur.fetchone()["id"]
            cur.execute(
                """INSERT INTO suppliers(name,email,inn,status,user_id,registered_at)
                   VALUES(%s,%s,%s,'Активный',%s,NOW()) RETURNING id""",
                (
                    f"LT30 supplier {index}",
                    email,
                    f"{7702000000 + index}",
                    user_id,
                ),
            )
            supplier_ids.append(cur.fetchone()["id"])
        for company_id in company_ids():
            for supplier_id in supplier_ids:
                cur.execute(
                    """INSERT INTO company_supplier_links(
                           company_id,supplier_id,platform_account_id,status)
                       VALUES(%s,%s,%s,'Активный')""",
                    (company_id, supplier_id, company_id),
                )
            supplier_id = supplier_ids[company_id % SUPPLIER_COUNT]
            cur.execute(
                "SELECT user_id FROM suppliers WHERE id=%s",
                (supplier_id,),
            )
            supplier_user_id = cur.fetchone()["user_id"]
            project_name = f"Объект {marker(company_id)}"
            note = f"Заявка {marker(company_id)}"
            cur.execute(
                """INSERT INTO supply_requests(
                       material_name,quantity,unit,project,created_by,date,status,notes,
                       company_id,work_package,items_json,prorab_confirmed_at,
                       director_approved_at,requested_by_role,selected_suppliers)
                   VALUES('Цемент М500',2,'шт',%s,%s,'2026-12-01','КП запрошено',%s,
                          %s,'Основная',%s,NOW(),NOW(),'директор',%s)
                   RETURNING id""",
                (
                    project_name,
                    f"Снабженец {marker(company_id)}",
                    note,
                    company_id,
                    json.dumps([{
                        "materialName": "Цемент М500",
                        "quantity": 2,
                        "unit": "шт",
                        "workPackage": "Основная",
                    }], ensure_ascii=False),
                    [supplier_id],
                ),
            )
            request_id = cur.fetchone()["id"]
            cur.execute(
                """INSERT INTO supply_request_recipients(
                       company_id,request_id,supplier_id,target_supplier_id,supplier_user_id,
                       visible_to_supplier,status)
                   VALUES(%s,%s,%s,%s,%s,TRUE,'Ожидает ответа')""",
                (company_id, request_id, supplier_id, supplier_id, supplier_user_id),
            )
            price = signature_amount(company_id)
            cur.execute(
                """INSERT INTO supplier_offers(
                       request_id,supplier_id,company_id,price_per_unit,total_price,
                       delivery_days,notes,status,payment_terms,vat_included)
                   VALUES(%s,%s,%s,%s,%s,3,%s,'Ответ получен','Предоплата 100%%',FALSE)""",
                (
                    request_id,
                    supplier_id,
                    company_id,
                    price,
                    price * 2,
                    f"КП {marker(company_id)} номер {OVERLAP_INVOICE}",
                ),
            )
            cur.execute(
                """INSERT INTO supplier_invoices(
                       company_id,supplier_id,supplier_name,project_name,invoice_number,
                       invoice_date,amount,description,status,paid_amount)
                   VALUES(%s,%s,%s,%s,%s,'2026-12-01',%s,%s,'На утверждении',0)""",
                (
                    company_id,
                    supplier_id,
                    f"LT30 supplier {company_id % SUPPLIER_COUNT}",
                    project_name,
                    OVERLAP_INVOICE,
                    price,
                    f"Счёт {marker(company_id)} номер {OVERLAP_INVOICE}",
                ),
            )
        cur.execute(
            "SELECT setval(pg_get_serial_sequence('companies','id'), GREATEST((SELECT MAX(id) FROM companies), 1), true)"
        )
        cur.execute(
            "SELECT setval(pg_get_serial_sequence('platform_accounts','id'), GREATEST((SELECT MAX(id) FROM platform_accounts), 1), true)"
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()
    print(
        f"Seeded {COMPANY_COUNT} companies, {SUPPLIER_COUNT} suppliers, "
        f"{COMPANY_COUNT * len(ROLES) + SUPPLIER_COUNT} users."
    )


def _delete_seed(cur):
    low, high = COMPANY_ID_BASE, COMPANY_ID_BASE + COMPANY_COUNT - 1
    statements = (
        "DELETE FROM company_cash_events WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM company_cash_shifts WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM supplier_invoices WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM supplier_offers WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM supply_request_recipients WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM supply_requests WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM messages WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM expenses WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM project_payments WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM warehouse_main WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM estimates WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM projects WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM company_supplier_links WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM company_requisites WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM user_company_roles WHERE company_id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM users WHERE email LIKE '%%@loadtest.invalid'",
        "DELETE FROM suppliers WHERE email LIKE 'supplier%%@loadtest.invalid'",
        "DELETE FROM companies WHERE id BETWEEN %(low)s AND %(high)s",
        "DELETE FROM platform_accounts WHERE id BETWEEN %(low)s AND %(high)s",
    )
    for statement in statements:
        cur.execute(statement, {"low": low, "high": high})


def load_actors(conn):
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    cur.execute(
        """SELECT id,email,role,company_id,two_factor_enabled,two_factor_secret
             FROM users WHERE email LIKE '%%@loadtest.invalid' ORDER BY id"""
    )
    users = [dict(row) for row in cur.fetchall()]
    cur.execute(
        """SELECT id AS project_id, company_id, name
             FROM projects
            WHERE company_id BETWEEN %s AND %s AND name LIKE 'Объект LT30C%%'
            ORDER BY id""",
        (COMPANY_ID_BASE, COMPANY_ID_BASE + COMPANY_COUNT - 1),
    )
    projects = {int(row["company_id"]): dict(row) for row in cur.fetchall()}
    cur.execute(
        """SELECT so.company_id, s.user_id
             FROM supplier_offers so
             JOIN suppliers s ON s.id=so.supplier_id
            WHERE so.company_id BETWEEN %s AND %s""",
        (COMPANY_ID_BASE, COMPANY_ID_BASE + COMPANY_COUNT - 1),
    )
    addressed = defaultdict(set)
    for row in cur.fetchall():
        addressed[int(row["user_id"])].add(int(row["company_id"]))
    cur.close()
    actors = []
    for user in users:
        company_id = user.get("company_id")
        if user["role"] == "поставщик":
            allowed = set(addressed.get(int(user["id"]), ()))
        else:
            allowed = {int(company_id)}
        project = projects.get(int(company_id)) if company_id else None
        actors.append({
            "id": int(user["id"]),
            "email": user["email"],
            "role": user["role"],
            "company_id": int(company_id) if company_id else None,
            "two_factor": bool(user["two_factor_enabled"]),
            "secret": user.get("two_factor_secret") or "",
            "allowed": allowed,
            "project_id": project["project_id"] if project else None,
            "project_name": project["name"] if project else "",
            "token": "",
        })
    return actors


def login_all(client, actors, workers):
    failures = []
    lock = threading.Lock()

    def login(actor):
        ip = f"10.30.{actor['id'] // 250}.{actor['id'] % 250 + 1}"
        headers = {"X-Forwarded-For": ip}
        started = time.perf_counter()
        response = client.post(
            "/login",
            json={"email": actor["email"], "password": PASSWORD},
            headers=headers,
        )
        payload = response.json() if response.content else {}
        if response.status_code == 200 and payload.get("authToken"):
            actor["token"] = payload["authToken"]
        elif response.status_code == 200 and payload.get("challengeToken"):
            code = _totp_code(actor["secret"])
            verified = client.post(
                "/login/2fa/verify",
                json={"challengeToken": payload["challengeToken"], "code": code},
                headers=headers,
            )
            verified_payload = verified.json() if verified.content else {}
            if verified.status_code == 200 and verified_payload.get("authToken"):
                actor["token"] = verified_payload["authToken"]
            else:
                with lock:
                    failures.append({
                        "email": actor["email"],
                        "step": "2fa",
                        "status": verified.status_code,
                        "body": verified.text[:200],
                    })
        else:
            with lock:
                failures.append({
                    "email": actor["email"],
                    "step": "login",
                    "status": response.status_code,
                    "body": response.text[:200],
                })
        return (time.perf_counter() - started) * 1000

    with ThreadPoolExecutor(max_workers=workers) as pool:
        latencies = list(pool.map(login, actors))
    missing = [actor["email"] for actor in actors if not actor["token"]]
    return {
        "users": len(actors),
        "logged_in": len(actors) - len(missing),
        "failed": len(missing),
        "latency_ms": summarize_latencies(latencies),
        "failures": failures[:15],
    }


def auth_headers(actor, company_id=None):
    headers = {
        "Authorization": f"Bearer {actor['token']}",
        "X-Company-Id": str(company_id if company_id is not None else actor["company_id"] or ""),
    }
    return headers


def scenario_for(actor, write_bias):
    role = actor["role"]
    if role == "поставщик":
        name, method, path = random.choice((
            ("supply", "GET", "/supply-requests"),
            ("supply", "GET", "/supplier-offers"),
            ("supply", "GET", "/supplier-invoices"),
            ("dashboard", "GET", "/auth/me"),
        ))
        return name, method, path, None, None
    if random.random() < write_bias:
        write = _write_for(actor)
        if write is not None:
            return write
    candidates = []
    for item in READS:
        group, method, path = item
        if path == "/accountable-payments/cash" and role not in CASH_READ_ROLES:
            continue
        if path in ("/expenses", "/project-payments", "/accountable-payments") and role not in FINANCE_ROLES:
            continue
        candidates.append(item)
    group, method, path = random.choice(candidates or READS[:4])
    body = {"page": "dashboard", "lastSeen": "2026-12-18T12:00:00"} if path == "/online" and method == "POST" else None
    return group, method, path, body, None


def _write_for(actor):
    role = actor["role"]
    company_id = actor["company_id"]
    token = marker(company_id)
    nonce = uuid.uuid4().hex[:12]
    options = []
    if role in WAREHOUSE_WRITE_ROLES:
        options.append((
            "warehouse", "POST", "/warehouse-main",
            {
                "name": f"LT-WRITE-{token}-{nonce}",
                "unit": "шт",
                "quantity": 1,
                "price": 1,
                "minQuantity": 0,
                "category": token,
            },
            "warehouse",
        ))
    options.append((
        "notifications", "POST", "/messages",
        {"chatType": "company", "text": f"load-write {token} {nonce}"},
        "message",
    ))
    if role in FINANCE_ROLES and actor.get("project_id"):
        options.append((
            "accounting", "POST", "/expenses",
            {
                "projectId": actor["project_id"],
                "amount": 1,
                "category": "other",
                "note": f"load-write {token} {nonce}",
                "date": "2026-12-18",
            },
            "expense",
        ))
        options.append((
            "accounting", "POST", "/project-payments",
            {
                "projectId": actor["project_id"],
                "projectName": actor["project_name"],
                "amount": 1,
                "note": f"load-write {token} {OVERLAP_PAYMENT} {nonce}",
                "date": "2026-12-18",
                "companyId": company_id,
            },
            "payment",
        ))
    if role == "бухгалтер":
        options.append(("cash", "POST", "/accountable-payments/cash", None, "cash"))
    if role in PROJECT_WRITE_ROLES:
        options.append((
            "dashboard", "POST", "/projects",
            {"name": f"Доп {token} {nonce}", "status": "Планирование", "budget": 0},
            "project",
        ))
    if role in SUPPLY_WRITE_ROLES and actor.get("project_id"):
        options.append((
            "supply", "POST", "/supply-requests",
            {
                "project": actor["project_name"],
                "projectId": actor["project_id"],
                "companyId": company_id,
                "workPackage": "Основная",
                "items": [{
                    "materialName": "Цемент М500",
                    "quantity": 1,
                    "unit": "шт",
                    "workPackage": "Основная",
                }],
            },
            "supply_request",
        ))
    if not options:
        return None
    group, method, path, body, write_key = random.choice(options)
    return group, method, path, body, write_key


def issue_request(client, actor, method, path, body, timeout, company_override=None, probe=False):
    company_id = actor["company_id"]
    target_company = company_override if company_override is not None else company_id
    headers = auth_headers(actor, target_company)
    url = path
    payload = body
    write_key = None
    if path == "/accountable-payments/cash" and method == "GET":
        url = f"/accountable-payments/cash?companyId={target_company}"
    if path == "/accountable-payments/cash" and method == "POST":
        journal = client.get(
            f"/accountable-payments/cash?companyId={company_id}",
            headers=headers,
            timeout=timeout,
        )
        journal_payload = journal.json() if journal.content else {}
        payload = {
            "companyId": company_id,
            "kind": "deposit",
            "amount": 1,
            "note": f"load-write {marker(company_id)} {uuid.uuid4().hex[:8]}",
            "commandId": str(uuid.uuid4()),
            "revision": int(journal_payload.get("revision") or 0),
            "shiftId": journal_payload.get("activeShiftId"),
        }
        write_key = "cash"
    started = time.perf_counter()
    try:
        response = client.request(method, url, headers=headers, json=payload, timeout=timeout)
        latency = (time.perf_counter() - started) * 1000
        text = response.text or ""
        kind = classify_status(response.status_code, None)
        leaks = []
        if text and response.status_code < 400:
            leaks = find_leaks(text, actor["allowed"])
        elif text and response.status_code >= 400:
            # An error may echo the requested id. A foreign marker or price
            # still means another company's data was rendered.
            leaks = [
                item for item in find_leaks(text, actor["allowed"])
                if item.startswith("marker:") or item.startswith("amount:")
            ]
        if leaks and kind == "ok":
            kind = "isolation"
        return {
            "endpoint": f"{method} {path}",
            "status": response.status_code,
            "latency_ms": latency,
            "kind": kind,
            "company_id": company_id,
            "leaks": leaks,
            "body": text[:300] if kind != "ok" or leaks else "",
            "probe": probe,
            "write_key": write_key if method == "POST" else None,
        }
    except httpx.TimeoutException:
        return _exc_row(method, path, company_id, started, "timeout", probe)
    except httpx.HTTPError as exc:
        return _exc_row(method, path, company_id, started, "connect", probe, str(exc.__class__.__name__))


def _exc_row(method, path, company_id, started, exc_name, probe, detail=""):
    return {
        "endpoint": f"{method} {path}",
        "status": 0,
        "latency_ms": (time.perf_counter() - started) * 1000,
        "kind": classify_status(0, exc_name),
        "company_id": company_id,
        "leaks": [],
        "body": detail,
        "probe": probe,
        "write_key": None,
    }


def open_cash_shifts(client, actors, timeout):
    opened = 0
    failed = []
    accountants = [actor for actor in actors if actor["role"] == "бухгалтер" and actor["token"]]
    for actor in accountants:
        body = {
            "companyId": actor["company_id"],
            "kind": "open",
            "amount": 0,
            "note": "",
            "commandId": str(uuid.uuid4()),
            "revision": 0,
        }
        response = client.post(
            "/accountable-payments/cash",
            headers=auth_headers(actor),
            json=body,
            timeout=timeout,
        )
        if response.status_code < 400:
            opened += 1
        else:
            failed.append({
                "company_id": actor["company_id"],
                "status": response.status_code,
                "body": response.text[:180],
            })
    return {"opened": opened, "failed": failed[:10], "accountants": len(accountants)}


def probe_matrix(client, actors, timeout, stats):
    by_role = {}
    for actor in actors:
        by_role.setdefault(actor["role"], actor)
    rows = []
    for role, actor in sorted(by_role.items()):
        paths = (
            ("/supply-requests", "GET"),
            ("/supplier-offers", "GET"),
            ("/supplier-invoices", "GET"),
            ("/auth/me", "GET"),
        ) if role == "поставщик" else tuple((path, method) for _g, method, path in READS)
        seen = set()
        for path, method in paths:
            if (method, path) in seen:
                continue
            seen.add((method, path))
            body = {"page": "probe", "lastSeen": ""} if path == "/online" and method == "POST" else None
            row = issue_request(client, actor, method, path, body, timeout)
            row["role"] = role
            rows.append({
                "role": role,
                "endpoint": row["endpoint"],
                "status": row["status"],
                "kind": row["kind"],
                "leaks": row["leaks"],
                "body": (row.get("body") or "")[:160],
            })
            if row["leaks"]:
                stats.add(row)
    neighbor = actors[0]
    other = COMPANY_ID_BASE + 1 if neighbor["company_id"] == COMPANY_ID_BASE else COMPANY_ID_BASE
    # One explicit cross-company read per company, on the director.
    directors = [actor for actor in actors if actor["role"] == "директор"]
    for actor in directors:
        foreign = actor["company_id"] + 1
        if foreign >= COMPANY_ID_BASE + COMPANY_COUNT:
            foreign = COMPANY_ID_BASE
        for path in ("/projects", "/estimates", "/warehouse-main", "/expenses", "/project-payments", "/supplier-invoices"):
            row = issue_request(
                client, actor, "GET", path, None, timeout,
                company_override=foreign, probe=True,
            )
            stats.add(row)
            rows.append({
                "role": "cross-company",
                "endpoint": row["endpoint"],
                "status": row["status"],
                "kind": row["kind"],
                "company_id": actor["company_id"],
                "foreign_company_id": foreign,
                "leaks": row["leaks"],
            })
    return rows


def run_stage(client, actors, concurrency, seconds, timeout, stats, write_bias):
    sem = threading.Semaphore(concurrency)
    results = queue.Queue()
    stop = time.perf_counter() + seconds

    def invoke(actor, probe_company):
        try:
            if probe_company is not None:
                row = issue_request(
                    client, actor, "GET", "/projects", None, timeout,
                    company_override=probe_company, probe=True,
                )
            else:
                group, method, path, body, write_key = scenario_for(actor, write_bias)
                row = issue_request(client, actor, method, path, body, timeout)
                if write_key and row.get("write_key") is None and method == "POST":
                    row["write_key"] = write_key
                row["group"] = group
            results.put(row)
        finally:
            sem.release()

    submitted = 0
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        while time.perf_counter() < stop:
            sem.acquire()
            if time.perf_counter() >= stop:
                sem.release()
                break
            actor = random.choice(actors)
            probe_company = None
            # About 3% of in-flight calls deliberately ask for the neighbor
            # company. Those are isolation probes, not capacity errors.
            if actor["role"] != "поставщик" and random.random() < 0.03:
                probe_company = actor["company_id"] + 1
                if probe_company >= COMPANY_ID_BASE + COMPANY_COUNT:
                    probe_company = COMPANY_ID_BASE
            pool.submit(invoke, actor, probe_company)
            submitted += 1
    rows = []
    while not results.empty():
        row = results.get()
        stats.add(row)
        rows.append(row)
    latencies = [row["latency_ms"] for row in rows if row.get("latency_ms") is not None and not row.get("probe")]
    return {
        "submitted": submitted,
        "completed": len(rows),
        "workload_completed": len(latencies),
        "latency_ms": summarize_latencies(latencies),
    }


def pg_activity(monitor=None):
    sql = """
        SELECT COALESCE(wait_event_type, state, 'unknown') AS kind, count(*)
          FROM pg_stat_activity
         WHERE datname = current_database()
           AND pid <> pg_backend_pid()
         GROUP BY 1
    """
    locks = "SELECT count(*) FROM pg_locks WHERE NOT granted"
    if monitor is not None:
        try:
            with monitor.cursor() as cur:
                cur.execute(sql)
                rows = cur.fetchall()
                cur.execute(locks)
                waiting = int(cur.fetchone()[0])
            by_kind = {kind: int(count) for kind, count in rows}
            return {
                "total": sum(by_kind.values()),
                "locks_not_granted": waiting,
                "by_kind": by_kind,
            }
        except psycopg2.Error as exc:
            return {"error": exc.__class__.__name__, "total": 0, "locks_not_granted": 0, "by_kind": {}}
    try:
        text = subprocess.check_output(
            ["sudo", "-n", "-u", "postgres", "psql", "-d", DB_CONFIG["dbname"], "-At", "-F", ",", "-c", sql],
            text=True,
            timeout=4,
        )
        lock_text = subprocess.check_output(
            ["sudo", "-n", "-u", "postgres", "psql", "-d", DB_CONFIG["dbname"], "-At", "-c", locks],
            text=True,
            timeout=4,
        )
    except (subprocess.SubprocessError, OSError) as exc:
        return {"error": exc.__class__.__name__, "total": 0, "locks_not_granted": 0, "by_kind": {}}
    by_kind = {}
    total = 0
    for line in text.splitlines():
        if "," not in line:
            continue
        kind, count = line.rsplit(",", 1)
        by_kind[kind] = int(count)
        total += int(count)
    try:
        waiting = int(lock_text.strip() or 0)
    except ValueError:
        waiting = 0
    return {"total": total, "locks_not_granted": waiting, "by_kind": by_kind}


def pg_log_counts():
    try:
        text = open(PG_LOG, errors="replace").read()
    except OSError:
        try:
            text = subprocess.check_output(["sudo", "-n", "cat", PG_LOG], text=True, errors="replace", timeout=4)
        except (subprocess.SubprocessError, OSError):
            return {"too_many_clients": None, "lock_waits": None, "deadlocks": None}
    return {
        "too_many_clients": text.count("too many clients"),
        "lock_waits": text.count("still waiting for"),
        "deadlocks": text.count("deadlock detected"),
    }


def _cmdline(pid):
    try:
        return open(f"/proc/{pid}/cmdline", "rb").read().replace(b"\0", b" ").decode(errors="replace")
    except OSError:
        return ""


def _ppid(pid):
    try:
        for line in open(f"/proc/{pid}/status", "r", errors="replace"):
            if line.startswith("PPid:"):
                return int(line.split()[1])
    except (OSError, ValueError, IndexError):
        return 0
    return 0


def _pids(fragment):
    found = []
    for name in os.listdir("/proc"):
        if name.isdigit() and fragment in _cmdline(int(name)):
            found.append(int(name))
    return found


def process_groups():
    """Uvicorn's extra workers are multiprocessing children and do not keep the parent command line."""
    commands = {}
    parents_of = defaultdict(list)
    for name in os.listdir("/proc"):
        if not name.isdigit():
            continue
        pid = int(name)
        commands[pid] = _cmdline(pid)
        parents_of[_ppid(pid)].append(pid)
    descendants = set()
    pending = [pid for pid, command in commands.items() if "uvicorn backend.main:app" in command]
    while pending:
        pid = pending.pop()
        if pid in descendants:
            continue
        descendants.add(pid)
        pending.extend(parents_of.get(pid, ()))
    postgres = [pid for pid, command in commands.items() if command.startswith("postgres") or "/postgres" in command]
    return {"uvicorn": sorted(descendants), "postgres": postgres}


def _cpu_ticks(pid):
    try:
        data = open(f"/proc/{pid}/stat", "r", errors="replace").read()
        rss = 0
        for line in open(f"/proc/{pid}/status", "r", errors="replace"):
            if line.startswith("VmRSS:"):
                rss = int(line.split()[1])
        tail = data[data.rfind(")") + 2:].split()
        return int(tail[11]) + int(tail[12]), rss
    except (OSError, IndexError, ValueError):
        return None


def resource_sampler(stop, samples, monitor_dsn=""):
    ticks = os.sysconf("SC_CLK_TCK")
    previous = {}
    previous_at = time.perf_counter()
    monitor = None
    if monitor_dsn:
        try:
            monitor = psycopg2.connect(monitor_dsn)
            monitor.autocommit = True
        except psycopg2.Error:
            monitor = None
    while not stop.is_set():
        now = time.perf_counter()
        groups = process_groups()
        point = {"t": round(now, 3)}
        for label, pids in groups.items():
            cpu = 0
            rss = 0
            alive = 0
            for pid in pids:
                current = _cpu_ticks(pid)
                if current is None:
                    continue
                alive += 1
                ticks_now, rss_kb = current
                rss += rss_kb
                prev = previous.get(pid)
                if prev is not None and now > previous_at:
                    cpu += (ticks_now - prev) / ticks / (now - previous_at) * 100
                previous[pid] = ticks_now
            point[label] = {"pids": alive, "cpu_percent": round(cpu, 1), "rss_mb": round(rss / 1024, 1)}
        previous_at = now
        point["pg"] = pg_activity(monitor)
        samples.append(point)
        stop.wait(0.05 if monitor is not None else 0.4)
    if monitor is not None:
        monitor.close()


def peak_resources(samples):
    peak = {
        "uvicorn_cpu_percent": 0,
        "uvicorn_rss_mb": 0,
        "postgres_cpu_percent": 0,
        "postgres_rss_mb": 0,
        "pg_connections": 0,
        "pg_locks_not_granted": 0,
        "pg_wait_kinds": {},
    }
    for point in samples:
        for label in ("uvicorn", "postgres"):
            item = point.get(label) or {}
            peak[f"{label}_cpu_percent"] = max(peak[f"{label}_cpu_percent"], item.get("cpu_percent") or 0)
            peak[f"{label}_rss_mb"] = max(peak[f"{label}_rss_mb"], item.get("rss_mb") or 0)
        pg = point.get("pg") or {}
        peak["pg_connections"] = max(peak["pg_connections"], pg.get("total") or 0)
        peak["pg_locks_not_granted"] = max(peak["pg_locks_not_granted"], pg.get("locks_not_granted") or 0)
        for kind, count in (pg.get("by_kind") or {}).items():
            peak["pg_wait_kinds"][kind] = max(peak["pg_wait_kinds"].get(kind, 0), count)
    return peak


def consistency_snapshot(conn):
    cur = conn.cursor()
    low, high = COMPANY_ID_BASE, COMPANY_ID_BASE + COMPANY_COUNT - 1
    queries = {
        "warehouse_seed_amount": """
            SELECT company_id, COALESCE(SUM(price),0)
              FROM warehouse_main
             WHERE company_id BETWEEN %s AND %s AND name NOT LIKE 'LT-WRITE-%%'
             GROUP BY company_id ORDER BY company_id
        """,
        "warehouse_writes": """
            SELECT company_id, COUNT(*)
              FROM warehouse_main
             WHERE company_id BETWEEN %s AND %s AND name LIKE 'LT-WRITE-%%'
             GROUP BY company_id ORDER BY company_id
        """,
        "payments_seed": """
            SELECT company_id, COALESCE(SUM(amount),0)
              FROM project_payments
             WHERE company_id BETWEEN %s AND %s AND note NOT LIKE 'load-write%%'
             GROUP BY company_id ORDER BY company_id
        """,
        "payment_writes": """
            SELECT company_id, COUNT(*)
              FROM project_payments
             WHERE company_id BETWEEN %s AND %s AND note LIKE 'load-write%%'
             GROUP BY company_id ORDER BY company_id
        """,
        "expense_seed": """
            SELECT company_id, COALESCE(SUM(amount),0)
              FROM expenses
             WHERE company_id BETWEEN %s AND %s
               AND company_scope_verified IS TRUE
               AND note NOT LIKE 'load-write%%'
             GROUP BY company_id ORDER BY company_id
        """,
        "expense_writes": """
            SELECT company_id, COUNT(*)
              FROM expenses
             WHERE company_id BETWEEN %s AND %s AND note LIKE 'load-write%%'
             GROUP BY company_id ORDER BY company_id
        """,
        "messages_writes": """
            SELECT company_id, COUNT(*)
              FROM messages
             WHERE company_id BETWEEN %s AND %s AND text LIKE 'load-write%%'
             GROUP BY company_id ORDER BY company_id
        """,
        "projects_writes": """
            SELECT company_id, COUNT(*)
              FROM projects
             WHERE company_id BETWEEN %s AND %s AND name LIKE 'Доп LT30C%%'
             GROUP BY company_id ORDER BY company_id
        """,
        "cash_balance": """
            SELECT company_id, balance
              FROM (
                SELECT DISTINCT ON (company_id) company_id, balance
                  FROM company_cash_events
                 WHERE company_id BETWEEN %s AND %s
                 ORDER BY company_id, id DESC
              ) latest ORDER BY company_id
        """,
        "cash_deposits": """
            SELECT company_id, COUNT(*), COALESCE(SUM(amount),0)
              FROM company_cash_events
             WHERE company_id BETWEEN %s AND %s AND kind='deposit'
             GROUP BY company_id ORDER BY company_id
        """,
        "invoice_overlap": """
            SELECT invoice_number, COUNT(*), COUNT(DISTINCT company_id)
              FROM supplier_invoices
             WHERE company_id BETWEEN %s AND %s
             GROUP BY invoice_number
        """,
    }
    out = {}
    for name, sql in queries.items():
        cur.execute(sql, (low, high))
        out[name] = [list(row) for row in cur.fetchall()]
    cur.execute("SELECT version_num FROM alembic_version")
    out["alembic"] = cur.fetchone()[0]
    cur.execute("SHOW max_connections")
    out["max_connections"] = cur.fetchone()[0]
    cur.close()
    return out


def endpoint_table(stats: Stats):
    grouped = defaultdict(lambda: {"count": 0, "ok": 0, "4xx": 0, "5xx": 0, "timeout": 0, "latencies": []})
    with stats.lock:
        for (endpoint, status), count in stats.endpoint_status.items():
            bucket = grouped[endpoint]
            bucket["count"] += count
            if 200 <= status < 400:
                bucket["ok"] += count
            elif status >= 500 or status == 0:
                bucket["5xx"] += count
            elif status:
                bucket["4xx"] += count
        for endpoint, values in stats.latency.items():
            grouped[endpoint]["latencies"] = list(values)
            grouped[endpoint]["timeout"] = stats.endpoint_status.get((endpoint, 0), 0)
    rows = []
    for endpoint, bucket in grouped.items():
        latency = summarize_latencies(bucket["latencies"])
        rows.append({
            "endpoint": endpoint,
            "count": bucket["count"],
            "ok": bucket["ok"],
            "client_4xx": bucket["4xx"],
            "server_or_timeout": bucket["5xx"],
            "p50_ms": latency.get("p50"),
            "p95_ms": latency.get("p95"),
            "p99_ms": latency.get("p99"),
        })
    rows.sort(key=lambda item: (item["p95_ms"] is None, -(item["p95_ms"] or 0), -item["count"]))
    return rows


def compare_consistency(before, after, stats: Stats):
    def as_map(rows, value_index=1):
        return {int(row[0]): row[value_index] for row in rows}

    report = {"seed_amounts_unchanged": True, "writes": {}, "cash": []}
    for key in ("warehouse_seed_amount", "payments_seed", "expense_seed"):
        if as_map(before[key]) != as_map(after[key]):
            report["seed_amounts_unchanged"] = False
            report[key] = {"before": before[key], "after": after[key]}
    write_map = {
        "warehouse": "warehouse_writes",
        "payment": "payment_writes",
        "expense": "expense_writes",
        "message": "messages_writes",
        "project": "projects_writes",
    }
    client = Counter()
    with stats.lock:
        for (company_id, key), count in stats.writes.items():
            client[(key, int(company_id))] += count
    for key, sql_key in write_map.items():
        sql_counts = as_map(after[sql_key])
        before_counts = as_map(before.get(sql_key) or [])
        delta = {
            company_id: int(sql_counts.get(company_id, 0)) - int(before_counts.get(company_id, 0))
            for company_id in set(sql_counts) | set(before_counts)
        }
        acknowledged = {
            company_id: client[(key, company_id)]
            for company_id in company_ids()
            if client[(key, company_id)]
        }
        report["writes"][key] = {
            "sql_new_rows": sum(delta.values()),
            "client_2xx": sum(acknowledged.values()),
            "companies_sql": len([value for value in delta.values() if value]),
        }
    deposits = {int(row[0]): (int(row[1]), float(row[2])) for row in after["cash_deposits"]}
    balances = {int(row[0]): float(row[1]) for row in after["cash_balance"]}
    for company_id, (count, amount) in deposits.items():
        balance = balances.get(company_id)
        report["cash"].append({
            "company_id": company_id,
            "deposits": count,
            "deposit_sum": amount,
            "balance": balance,
            "matches": balance == amount,
        })
    report["cash_balances_match_deposits"] = all(item["matches"] for item in report["cash"]) if report["cash"] else True
    report["invoice_numbers"] = after["invoice_overlap"]
    return report


def run_load(args):
    assert_local_target(args.base_url)
    timeout = httpx.Timeout(args.timeout, connect=5.0)
    limits = httpx.Limits(max_connections=max(args.max_connections, 32), max_keepalive_connections=64)
    client = httpx.Client(base_url=args.base_url, timeout=timeout, limits=limits)
    try:
        health = client.get("/health")
        health_body = health.json() if health.content else {}
    except httpx.HTTPError as exc:
        raise SystemExit(f"Backend is not reachable at {args.base_url}: {exc}") from exc
    conn = connect()
    actors = load_actors(conn)
    if len([a for a in actors if a["company_id"]]) < COMPANY_COUNT * len(ROLES):
        conn.close()
        raise SystemExit("Seed is incomplete. Run the seed command first.")
    login_report = login_all(client, actors, args.login_workers)
    if login_report["failed"]:
        conn.close()
        client.close()
        raise SystemExit(f"Login failed for {login_report['failed']} users: {login_report['failures']}")
    cash_report = open_cash_shifts(client, actors, args.timeout)
    before = consistency_snapshot(conn)
    stats = Stats()
    probe = probe_matrix(client, actors, args.timeout, stats)
    stages = []
    log_before = pg_log_counts()
    samples = []
    stop = threading.Event()
    sampler = threading.Thread(
        target=resource_sampler,
        args=(stop, samples, os.environ.get("LOAD_TEST_MONITOR_DSN", "")),
        daemon=True,
    )
    sampler.start()
    started = time.perf_counter()
    for concurrency, seconds in _parse_stages(args.stages):
        stage_started = time.perf_counter()
        stage_log = pg_log_counts()
        stage_samples_from = len(samples)
        completed = run_stage(
            client, actors, concurrency, seconds, args.timeout, stats, args.write_bias,
        )
        stage_log_after = pg_log_counts()
        stages.append({
            "concurrency": concurrency,
            "seconds": seconds,
            "elapsed_s": round(time.perf_counter() - stage_started, 2),
            "submitted": completed["submitted"],
            "completed": completed["workload_completed"],
            "latency_ms": completed["latency_ms"],
            "rps": round(completed["workload_completed"] / max(time.perf_counter() - stage_started, 0.001), 2),
            "pg_log_delta": _log_delta(stage_log, stage_log_after),
            "resources": peak_resources(samples[stage_samples_from:]),
        })
    stop.set()
    sampler.join(timeout=3)
    elapsed = time.perf_counter() - started
    after = consistency_snapshot(conn)
    conn.close()
    client.close()
    endpoints = endpoint_table(stats)
    snapshot = stats.snapshot()
    hard = (
        snapshot["classes"].get("timeout", 0)
        + snapshot["classes"].get("connect", 0)
        + snapshot["classes"].get("http_5xx", 0)
        + snapshot["classes"].get("rate_limited", 0)
    )
    total = snapshot["requests"] or 1
    report = {
        "label": args.label,
        "base_url": args.base_url,
        "health": {"status": health.status_code, "body": health_body},
        "companies": COMPANY_COUNT,
        "users": len(actors),
        "login": login_report,
        "cash_open": cash_report,
        "elapsed_s": round(elapsed, 2),
        "requests": snapshot["requests"],
        "rps": round(snapshot["requests"] / elapsed, 2) if elapsed else 0,
        "classes": snapshot["classes"],
        "status": snapshot["status"],
        "hard_error_rate": round(hard / total, 4),
        "non_2xx_rate": round(1 - (snapshot["classes"].get("ok", 0) / total), 4),
        "latency_ms": snapshot["ok_latency_ms"],
        "latency_including_errors_ms": snapshot["latency_ms"],
        "slowest_endpoints": endpoints[:8],
        "endpoints": endpoints,
        "stages": stages,
        "resources": peak_resources(samples),
        "pg_log_delta": _log_delta(log_before, pg_log_counts()),
        "isolation": {
            "leaks": snapshot["isolation_leaks"],
            "samples": snapshot["isolation_samples"],
            "cross_company_denied": snapshot["cross_company_denied"],
            "cross_company_open_without_foreign_data": snapshot["cross_company_open"],
        },
        "consistency": compare_consistency(before, after, stats),
        "probe": _probe_summary(probe),
        "error_samples": snapshot["error_samples"],
        "database": {
            "name": DB_CONFIG["dbname"],
            "alembic": after["alembic"],
            "max_connections": after["max_connections"],
        },
    }
    text = json.dumps(report, ensure_ascii=False, indent=2, default=str)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.write("\n")
    print(text)
    return report


def _probe_summary(rows):
    counts = Counter((row["role"], row["endpoint"], row["status"]) for row in rows if row["role"] != "cross-company")
    failures = [
        {"role": role, "endpoint": endpoint, "status": status, "count": count}
        for (role, endpoint, status), count in counts.items()
        if status >= 400 or status == 0
    ]
    leaks = [row for row in rows if row.get("leaks")]
    return {"failures": failures, "leak_rows": leaks[:20], "rows": len(rows)}


def _log_delta(before, after):
    delta = {}
    for key, value in after.items():
        if value is None or before.get(key) is None:
            delta[key] = None
        else:
            delta[key] = value - before[key]
    return delta


def _parse_stages(text):
    stages = []
    for part in text.split(","):
        concurrency, seconds = part.split(":")
        stages.append((int(concurrency), float(seconds)))
    if not stages:
        raise SystemExit("No stages configured")
    return stages


def main(argv):
    parser = argparse.ArgumentParser(description="Local 30-company concurrent load test")
    parser.add_argument("command", choices=("seed", "load"))
    parser.add_argument("--reseed", action="store_true")
    parser.add_argument("--base-url", default="http://127.0.0.1:8011")
    parser.add_argument("--label", default="workers-1")
    parser.add_argument("--out", default="")
    parser.add_argument("--stages", default="30:12,100:15,200:15,300:15")
    parser.add_argument("--timeout", type=float, default=15.0)
    parser.add_argument("--login-workers", type=int, default=4)
    parser.add_argument("--write-bias", type=float, default=0.18)
    parser.add_argument("--max-connections", type=int, default=400)
    args = parser.parse_args(argv)
    if args.command == "seed":
        assert_local_target()
        seed(reseed=args.reseed)
        return 0
    run_load(args)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
