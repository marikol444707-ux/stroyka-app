"""Company archive: only rows whose company_id is the requested company.

Tables without company_id are not copied, except the companies row itself
(matched by id). Passwords, session secrets and the export-job table stay out.
"""
import csv
import datetime as dt
import io
import json
import re
import zipfile
from decimal import Decimal
from pathlib import Path

from openpyxl import Workbook


IDENT = re.compile(r"^[a-z_][a-z0-9_]*$")
# The job table stores the server path of the archive. It is not company data.
EXCLUDED_TABLES = frozenset({"company_data_exports"})
REDACTED_COLUMNS = frozenset({
    "password",
    "password_hash",
    "passwd",
    "reset_token",
    "reset_token_expires",
    "two_factor_secret",
    "session_hash",
    "secret",
    "token",
    "access_token",
    "refresh_token",
    "api_key",
    "smtp_password",
})
XLSX_ROW_CAP = 5000
_ILLEGAL_XLSX = re.compile(r"[\000-\010\013\014\016-\037]")

DISCOVERY_SQL = """
SELECT c.table_name
  FROM information_schema.columns c
  JOIN information_schema.tables t
    ON t.table_schema = c.table_schema
   AND t.table_name = c.table_name
 WHERE c.table_schema = 'public'
   AND t.table_type = 'BASE TABLE'
   AND c.column_name = 'company_id'
 ORDER BY c.table_name
"""


def quote_table(name):
    if not IDENT.fullmatch(str(name or "")):
        raise ValueError("unsafe table name")
    return '"' + name + '"'


def company_table_sql(table, kind):
    quoted = quote_table(table)
    if kind == "count":
        return f"SELECT COUNT(*) AS rows FROM {quoted} WHERE company_id = %s"
    if kind == "rows":
        return f"SELECT * FROM {quoted} WHERE company_id = %s"
    raise ValueError("unknown company table query")


def _mapping(cur, row):
    if row is None:
        return None
    if isinstance(row, dict):
        return dict(row)
    columns = [column[0] for column in (getattr(cur, "description", None) or [])]
    if isinstance(row, (list, tuple)) and columns and len(columns) == len(row):
        return dict(zip(columns, row))
    raise TypeError("export query returned a row without column names")


def _cell(value):
    if isinstance(value, dt.datetime):
        return value.isoformat(sep=" ", timespec="seconds")
    if isinstance(value, dt.date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (bytes, memoryview)):
        return ""
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, default=str)
    return value


def public_row(row):
    cleaned = {}
    for key, value in (row or {}).items():
        if str(key).lower() in REDACTED_COLUMNS:
            continue
        cleaned[key] = value
    return cleaned


def discover_company_tables(cur):
    cur.execute(DISCOVERY_SQL)
    names = []
    for row in cur.fetchall() or []:
        mapped = _mapping(cur, row) or {}
        name = str(mapped.get("table_name") or "")
        if IDENT.fullmatch(name) and name not in EXCLUDED_TABLES and name != "companies":
            names.append(name)
    return names


def count_company_rows(cur, table, company_id):
    cur.execute(company_table_sql(table, "count"), (int(company_id),))
    mapped = _mapping(cur, cur.fetchone()) or {}
    value = mapped.get("rows")
    if value is None:
        value = mapped.get("count")
    return int(value or 0)


def fetch_company_rows(cur, table, company_id):
    cur.execute(company_table_sql(table, "rows"), (int(company_id),))
    return [public_row(_mapping(cur, row)) for row in (cur.fetchall() or [])]


def fetch_company(cur, company_id):
    cur.execute("SELECT * FROM companies WHERE id = %s", (int(company_id),))
    mapped = _mapping(cur, cur.fetchone())
    if not mapped:
        return None
    return public_row(mapped)


def storage_key_company_ids(cur, storage_key):
    cur.execute(
        "SELECT DISTINCT company_id FROM file_ownership WHERE storage_key = %s",
        (storage_key,),
    )
    found = []
    for row in cur.fetchall() or []:
        mapped = _mapping(cur, row) or {}
        if mapped.get("company_id") is not None:
            found.append(int(mapped["company_id"]))
    return found


def _columns(rows):
    columns = []
    for row in rows:
        for key in row.keys():
            if key not in columns:
                columns.append(key)
    return columns


def _csv_bytes(rows):
    columns = _columns(rows)
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=columns, extrasaction="ignore")
    if columns:
        writer.writeheader()
    for row in rows:
        writer.writerow({key: "" if _cell(row.get(key)) is None else _cell(row.get(key)) for key in columns})
    return buffer.getvalue().encode("utf-8-sig")


def _json_bytes(rows):
    return json.dumps(rows, ensure_ascii=False, indent=2, default=_cell).encode("utf-8")


def _xlsx_bytes(name, rows):
    columns = _columns(rows)
    book = Workbook(write_only=True)
    sheet = book.create_sheet(title=(name or "data")[:31])
    if columns:
        sheet.append(columns)
    for row in rows:
        sheet.append([
            _ILLEGAL_XLSX.sub("", value) if isinstance(value, str) else value
            for value in (_cell(row.get(key)) for key in columns)
        ])
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def _table_members(folder, name, rows):
    members = {
        f"{folder}/{name}.csv": _csv_bytes(rows),
        f"{folder}/{name}.json": _json_bytes(rows),
    }
    formats = ["csv", "json"]
    if len(rows) <= XLSX_ROW_CAP:
        members[f"{folder}/{name}.xlsx"] = _xlsx_bytes(name, rows)
        formats.append("xlsx")
    return members, formats


def _safe_filename(name):
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "-", str(name or "")).strip(".-")[:60]
    return cleaned or "file"


def measure_company_export(cur, company_id):
    tables = discover_company_tables(cur)
    counts = {table: count_company_rows(cur, table, company_id) for table in tables}
    row_count = 1 + sum(counts.values())
    file_count = counts.get("file_ownership", 0)
    return {"tables": tables, "counts": counts, "rowCount": row_count, "fileCount": file_count}


def build_company_archive(cur, company_id, destination, read_file):
    """Write one zip. Every copied data row belongs to company_id."""
    company_id = int(company_id)
    company = fetch_company(cur, company_id)
    if company is None:
        raise LookupError("company")
    tables = discover_company_tables(cur)
    table_rows = {table: fetch_company_rows(cur, table, company_id) for table in tables}
    for rows in table_rows.values():
        for row in rows:
            if "company_id" in row and int(row["company_id"]) != company_id:
                raise RuntimeError("export leaked a foreign company row")
    destination = Path(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    manifest_tables = []
    file_manifest = []
    with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for table, rows in table_rows.items():
            _write_table(archive, "tables", table, rows, manifest_tables)
        _write_table(archive, "tables", "companies", [company], manifest_tables)
        audit_rows = table_rows.get("audit_log") or []
        audit_formats = _write_table(archive, "audit", "audit_log", audit_rows, None)
        _write_files(archive, cur, company_id, table_rows.get("file_ownership") or [], read_file, file_manifest)
        manifest = {
            "companyId": company_id,
            "exportedAt": dt.datetime.now(dt.timezone.utc).replace(tzinfo=None).isoformat(timespec="seconds") + "Z",
            "tables": manifest_tables,
            "auditJournal": {"formats": audit_formats, "rows": len(audit_rows)},
            "files": file_manifest,
            "redactedColumns": sorted(REDACTED_COLUMNS),
            "excludedTables": sorted(EXCLUDED_TABLES),
            "note": "В архиве только строки этой компании. Пароли и секреты сессий удалены.",
        }
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
        archive.writestr("files/manifest.json", json.dumps(file_manifest, ensure_ascii=False, indent=2).encode("utf-8"))
    included = sum(1 for item in file_manifest if item["included"])
    return {
        "rowCount": sum(item["rows"] for item in manifest_tables),
        "fileCount": included,
        "byteSize": destination.stat().st_size,
    }


def _write_table(archive, folder, name, rows, manifest_tables):
    members, formats = _table_members(folder, name, rows)
    for arcname, payload in members.items():
        archive.writestr(arcname, payload)
    if manifest_tables is not None:
        manifest_tables.append({"name": name, "rows": len(rows), "formats": formats})
    return formats


def _write_files(archive, cur, company_id, rows, read_file, file_manifest):
    for row in rows:
        entry = {
            "id": row.get("id"),
            "name": row.get("original_name") or "",
            "included": False,
            "error": None,
        }
        owner = row.get("company_id")
        if owner is None or int(owner) != company_id:
            entry["error"] = "файл другой компании пропущен"
            file_manifest.append(entry)
            continue
        status = str(row.get("deletion_status") or "active").strip().lower()
        if status != "active":
            entry["error"] = "файл помечен удалённым"
            file_manifest.append(entry)
            continue
        storage_key = str(row.get("storage_key") or "").strip()
        if storage_key:
            owners = storage_key_company_ids(cur, storage_key)
            if set(owners) != {company_id}:
                entry["error"] = "ключ хранилища числится не только за этой компанией"
                file_manifest.append(entry)
                continue
        try:
            content, error = read_file(row, company_id)
        except Exception:
            content, error = None, "не удалось прочитать файл"
        if not error and content == b"":
            error = "пустой файл (0 байт)"
        if error or content is None:
            entry["error"] = error or "файл не найден"
            file_manifest.append(entry)
            continue
        arcname = f"files/{int(row.get('id') or 0)}-{_safe_filename(row.get('original_name'))}"
        archive.writestr(arcname, content)
        del content
        entry["included"] = True
        entry["path"] = arcname
        file_manifest.append(entry)
