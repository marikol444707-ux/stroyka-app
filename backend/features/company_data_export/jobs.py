import datetime as dt
from pathlib import Path


def utcnow():
    return dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)


def insert_export_job(cur, *, company_id, user, source, is_async, expires_at):
    cur.execute(
        """INSERT INTO company_data_exports
              (company_id, requested_by_user_id, requested_by_name, requested_by_role,
               source, status, is_async, created_at, expires_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
           RETURNING id""",
        (
            int(company_id),
            user.get("id"),
            user.get("name") or user.get("email") or "",
            user.get("role") or "",
            source,
            "queued" if is_async else "running",
            bool(is_async),
            utcnow(),
            expires_at,
        ),
    )
    row = cur.fetchone()
    if isinstance(row, dict):
        return int(row["id"])
    return int(row[0])


def update_export_job(
    cur,
    job_id,
    *,
    status,
    row_count=None,
    file_count=None,
    archive_path=None,
    archive_bytes=None,
    error_text=None,
    finished_at=None,
    download_name=None,
):
    cur.execute(
        """UPDATE company_data_exports
              SET status=%s, row_count=%s, file_count=%s, archive_path=%s,
                  archive_bytes=%s, error_text=%s, finished_at=%s, download_name=%s
            WHERE id=%s""",
        (
            status,
            row_count,
            file_count,
            archive_path,
            archive_bytes,
            error_text,
            finished_at,
            download_name,
            int(job_id),
        ),
    )


def load_export_job(cur, job_id, company_id):
    cur.execute(
        "SELECT * FROM company_data_exports WHERE id=%s AND company_id=%s",
        (int(job_id), int(company_id)),
    )
    row = cur.fetchone()
    if not isinstance(row, dict):
        return None
    return dict(row)


def list_export_jobs(cur, company_id):
    cur.execute(
        "SELECT * FROM company_data_exports WHERE company_id=%s ORDER BY id DESC",
        (int(company_id),),
    )
    return [dict(row) for row in (cur.fetchall() or []) if isinstance(row, dict)]


def write_export_audit(cur, user, company_id, job_id):
    try:
        from backend.features.audit_ownership.runtime import insert_audit_event
    except ModuleNotFoundError:
        from features.audit_ownership.runtime import insert_audit_event
    insert_audit_event(
        cur,
        user_id=user.get("id"),
        user_name=user.get("name") or user.get("email") or "",
        user_role=user.get("role") or "",
        action="company_data_export",
        entity_type="company",
        entity_id=int(company_id),
        description=f"Запрошена полная выгрузка данных компании, задание {int(job_id)}",
        owner_scope="company",
        company_id=int(company_id),
    )


def isoformat(value):
    if value in (None, ""):
        return None
    if isinstance(value, dt.datetime):
        return value.isoformat(sep=" ", timespec="seconds")
    return str(value)


def public_export_job(row, download_url):
    status = row.get("status")
    return {
        "id": row.get("id"),
        "companyId": row.get("company_id"),
        "status": status,
        "async": bool(row.get("is_async")),
        "canDelete": row.get("source") == "director",
        "downloadUrl": download_url if status == "ready" else None,
        "createdAt": isoformat(row.get("created_at")),
        "finishedAt": isoformat(row.get("finished_at")),
        "expiresAt": isoformat(row.get("expires_at")),
        "error": row.get("error_text") or None,
        "rowCount": row.get("row_count"),
        "fileCount": row.get("file_count"),
    }


def sweep_expired_exports(cur, export_dir, now=None):
    """Delete archives whose download window has closed."""
    now = now or utcnow()
    cur.execute(
        """SELECT id, archive_path FROM company_data_exports
            WHERE expires_at IS NOT NULL AND expires_at < %s AND archive_path IS NOT NULL""",
        (now,),
    )
    root = Path(export_dir).resolve()
    for row in cur.fetchall() or []:
        if not isinstance(row, dict):
            continue
        stored = row.get("archive_path")
        if stored:
            try:
                path = Path(stored).resolve()
                if (path == root or root in path.parents) and path.is_file():
                    path.unlink()
            except OSError:
                pass
        cur.execute(
            "UPDATE company_data_exports SET archive_path=NULL WHERE id=%s",
            (int(row["id"]),),
        )


def job_expired(row, now=None):
    expires_at = row.get("expires_at")
    if not isinstance(expires_at, dt.datetime):
        return False
    now = now or utcnow()
    if expires_at.tzinfo is not None:
        expires_at = expires_at.astimezone(dt.timezone.utc).replace(tzinfo=None)
    return now > expires_at
