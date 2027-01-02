"""Post a customer receipt to the company bank account or cash desk."""
import hashlib
import json
from decimal import Decimal
from uuid import uuid4

from fastapi import HTTPException


def _table(cur, name):
    cur.execute("SELECT to_regclass(%s) AS rel", (name,))
    row = cur.fetchone()
    if not row:
        return False
    if isinstance(row, dict) or hasattr(row, "keys"):
        rel = row["rel"] if "rel" in row else None
    else:
        rel = row[0]
    return bool(rel)


def _column(cur, table, column):
    cur.execute(
        """SELECT 1 FROM information_schema.columns
            WHERE table_schema='public' AND table_name=%s AND column_name=%s""",
        (table, column),
    )
    return cur.fetchone() is not None


def account_code(value):
    code = str(value or "bank").strip().lower()
    if code not in ("bank", "cash"):
        raise HTTPException(422, "Выберите расчётный счёт или кассу")
    return code


def ensure_receipt_account_column(cur):
    if not _table(cur, "project_payments") or _column(cur, "project_payments", "money_account_code"):
        return
    cur.execute("ALTER TABLE project_payments ADD COLUMN IF NOT EXISTS money_account_code TEXT")


def credit_customer_receipt(cur, company_id, payment_id, amount, code, actor_name, note, actor_id=None):
    """Increase the chosen company account. Missing money tables leave the receipt unposted."""
    if not _table(cur, "company_money_accounts"):
        return None
    ensure_receipt_account_column(cur)
    code = account_code(code)
    value = Decimal(str(amount))
    cur.execute(
        """INSERT INTO company_money_accounts(company_id, code, name, kind, balance, opened)
           VALUES (%s,'cash','Касса','cash',0,FALSE), (%s,'bank','Расчётный счёт','bank',0,FALSE)
           ON CONFLICT (company_id, code) DO NOTHING""",
        (company_id, company_id),
    )
    if code == "cash" and _table(cur, "company_cash_events"):
        cur.execute(
            """SELECT id, balance FROM company_cash_events
                WHERE company_id=%s ORDER BY id DESC LIMIT 1""",
            (company_id,),
        )
        last = cur.fetchone()
        cur.execute(
            "SELECT id FROM company_cash_shifts WHERE company_id=%s AND closed_at IS NULL",
            (company_id,),
        )
        shift = cur.fetchone()
        if not shift:
            raise HTTPException(409, "Касса закрыта. Выберите расчётный счёт или откройте кассу.")
        balance = Decimal(str(last["balance"] if last else 0)) + value
        command = str(uuid4())
        digest = hashlib.sha256(json.dumps({"paymentId": payment_id, "amount": str(value)}, sort_keys=True).encode()).hexdigest()
        cur.execute(
            """INSERT INTO company_cash_events
                   (company_id, shift_id, command_id, payload_hash, actor_id, actor_name, kind, amount, balance, payment_id, note)
               VALUES (%s,%s,%s,%s,%s,%s,'deposit',%s,%s,%s,%s)""",
            (company_id, shift["id"], command, digest, actor_id, actor_name or "", value, balance, payment_id,
             note or "Поступление от заказчика"),
        )
    else:
        cur.execute(
            """UPDATE company_money_accounts
                  SET balance = balance + %s, opened = TRUE
                WHERE company_id=%s AND code=%s""",
            (value, company_id, code),
        )
    if _column(cur, "project_payments", "money_account_code"):
        cur.execute(
            "UPDATE project_payments SET money_account_code=%s WHERE id=%s AND company_id=%s",
            (code, payment_id, company_id),
        )
    return code


def reverse_customer_receipt(cur, company_id, payment_id, amount, actor_name, actor_id=None):
    if not _table(cur, "project_payments") or not _column(cur, "project_payments", "money_account_code"):
        return
    cur.execute(
        "SELECT money_account_code FROM project_payments WHERE id=%s AND company_id=%s",
        (payment_id, company_id),
    )
    row = cur.fetchone()
    code = (row or {}).get("money_account_code") if isinstance(row, dict) else None
    if not code or not _table(cur, "company_money_accounts"):
        return
    value = Decimal(str(amount))
    if code == "cash" and _table(cur, "company_cash_events"):
        cur.execute(
            """SELECT balance FROM company_cash_events
                WHERE company_id=%s ORDER BY id DESC LIMIT 1""",
            (company_id,),
        )
        last = cur.fetchone()
        balance = Decimal(str(last["balance"] if last else 0)) - value
        if balance < 0:
            raise HTTPException(409, "В кассе недостаточно денег для сторно поступления")
        cur.execute(
            "SELECT id FROM company_cash_shifts WHERE company_id=%s AND closed_at IS NULL",
            (company_id,),
        )
        shift = cur.fetchone()
        if not shift:
            raise HTTPException(409, "Касса закрыта. Сторно кассового поступления недоступно.")
        command = str(uuid4())
        digest = hashlib.sha256(json.dumps({"reversalOf": payment_id, "amount": str(value)}, sort_keys=True).encode()).hexdigest()
        cur.execute(
            """INSERT INTO company_cash_events
                   (company_id, shift_id, command_id, payload_hash, actor_id, actor_name, kind, amount, balance, payment_id, note)
               VALUES (%s,%s,%s,%s,%s,%s,'issue',%s,%s,%s,%s)""",
            (company_id, shift["id"], command, digest, actor_id, actor_name or "", value, balance, payment_id,
             f"Сторно поступления #{payment_id}"),
        )
        return
    cur.execute(
        """UPDATE company_money_accounts
              SET balance = balance - %s
            WHERE company_id=%s AND code=%s AND balance >= %s""",
        (value, company_id, code, value),
    )
    if cur.rowcount != 1:
        raise HTTPException(409, "На счёте недостаточно денег для сторно поступления")
