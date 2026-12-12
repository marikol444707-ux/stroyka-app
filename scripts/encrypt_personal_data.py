#!/usr/bin/env python3
"""Encrypt existing personal-data fields. Safe to run more than once.

Without PD_ENCRYPTION_KEY the script changes nothing and exits with code 2.
Pass --dry-run to count rows and write nothing.
"""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.features.personal_data.crypto import load_keyring  # noqa: E402
from backend.features.personal_data.records import (
    ENCRYPTED_TABLES,
    WIDEN_PERSONAL_COLUMNS_SQL,
    encryption_plan,
)


def _select_rows(cur, spec):
    columns = spec["columns"]
    selected = ", ".join(f"{column}::text AS {column}" for column in columns)
    cur.execute(
        f"SELECT {spec['id_column']} AS id, {selected} FROM {spec['table']}"
    )
    return [dict(row) for row in cur.fetchall()]


def encrypt_existing(cur, *, dry_run):
    if not dry_run:
        cur.execute(WIDEN_PERSONAL_COLUMNS_SQL)
    summary = []
    for spec in ENCRYPTED_TABLES:
        rows = _select_rows(cur, spec)
        plan = encryption_plan(rows, spec["columns"])
        summary.append((spec["table"], len(plan)))
        if dry_run:
            continue
        for row_id, changes in plan:
            assignments = ", ".join(f"{column}=%s" for column in changes)
            cur.execute(
                f"UPDATE {spec['table']} SET {assignments} WHERE {spec['id_column']}=%s",
                tuple(changes[column] for column in changes) + (row_id,),
            )
    return summary


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Зашифровать уже сохранённые паспорт, ИНН и расчётный счёт."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Только посчитать строки, ничего не записывать",
    )
    args = parser.parse_args(argv)
    _keys, active_id = load_keyring()
    if not active_id:
        print("Ключ PD_ENCRYPTION_KEY не задан. Данные не изменялись.")
        return 2
    from backend.db import get_db

    conn = get_db()
    conn.autocommit = False
    try:
        import psycopg2.extras

        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            summary = encrypt_existing(cur, dry_run=args.dry_run)
        if args.dry_run:
            conn.rollback()
        else:
            conn.commit()
    except Exception:
        conn.rollback()
        print("Шифрование не выполнено, изменения отменены.")
        return 1
    finally:
        conn.close()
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
