#!/usr/bin/env python3
"""Encrypt existing personal-data fields. Safe to run more than once.

Without PD_ENCRYPTION_KEY the script changes nothing and exits with code 2.
Select one --company-id. Pass --dry-run to count rows and write nothing.
"""

import argparse
from contextlib import closing
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.features.personal_data.crypto import load_keyring  # noqa: E402
from backend.features.personal_data.records import (
    ENCRYPTED_TABLES,
    encryption_plan,
)


def _scope(table, company_id):
    if table == "public.staff":
        return "t.company_id=%s AND t.company_scope_verified IS TRUE", (company_id,)
    if table == "public.master_profiles":
        # Profiles belong to a user globally. Never rewrite a shared profile.
        return """EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id=t.user_id AND u.company_id=%s
              AND NOT EXISTS (
                SELECT 1 FROM public.user_company_roles r
                WHERE r.user_id=u.id AND r.company_id IS DISTINCT FROM %s
              )
        )""", (company_id, company_id)
    raise ValueError("Unknown personal data table")


def encrypt_existing(cur, *, company_id, dry_run):
    if not isinstance(company_id, int) or company_id <= 0:
        raise ValueError("Expected a positive company id")
    if dry_run:
        cur.execute("SET TRANSACTION READ ONLY")
    summary = []
    for spec in ENCRYPTED_TABLES:
        table, pk = spec["table"], spec["id_column"]
        scope, params = _scope(table, company_id)
        selected = ", ".join(f"t.{col}::text AS {col}" for col in spec["columns"])
        lock = "" if dry_run else " FOR UPDATE OF t"
        cur.execute(
            f"SELECT t.{pk} AS id, {selected} FROM {table} t WHERE {scope} ORDER BY t.{pk}{lock}",
            params,
        )
        plan = encryption_plan(cur.fetchall(), spec["columns"])
        summary.append((table, len(plan)))
        if dry_run:
            continue
        for row_id, changes in plan:
            assignments = ", ".join(f"{column}=%s" for column in changes)
            cur.execute(
                f"UPDATE {table} AS t SET {assignments} WHERE t.{pk}=%s AND {scope}",
                (*changes.values(), row_id, *params),
            )
            if cur.rowcount != 1:
                raise RuntimeError("Profile ownership changed")
    return summary


def _run(company_id, dry_run):
    from backend.db import get_db
    import psycopg2.extras

    with closing(get_db()) as conn:
        conn.autocommit = False
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                summary = encrypt_existing(cur, company_id=company_id, dry_run=dry_run)
            if dry_run:
                conn.rollback()
            else:
                conn.commit()
            return summary
        except Exception:
            conn.rollback()
            raise


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Зашифровать уже сохранённые паспорт, ИНН и расчётный счёт."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Только посчитать строки, ничего не записывать",
    )
    parser.add_argument("--company-id", type=int, help="Номер одной компании")
    args = parser.parse_args(argv)
    _keys, active_id = load_keyring()
    if not active_id:
        print("Ключ PD_ENCRYPTION_KEY не задан. Данные не изменялись.")
        return 2
    if not args.company_id or args.company_id < 1:
        print("Укажите положительный --company-id. Данные не изменялись.")
        return 2
    try:
        summary = _run(args.company_id, args.dry_run)
    except Exception:
        print("Ошибка шифрования. Проверьте состояние базы перед повторным запуском.")
        return 1
    total = 0
    for table, count in summary:
        total += count
        print(f"{table}: {count}")
    if args.dry_run:
        print(f"Проверка: можно зашифровать карточек: {total}. Запись не выполнялась.")
    else:
        print(f"Готово. Зашифровано карточек: {total}. Повторный запуск ничего не перезапишет.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
