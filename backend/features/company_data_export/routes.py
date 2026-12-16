"""Full company export.

Director routes stay under /account/export. That prefix is already exempt from
the non-payment read-only and suspended locks (payment_access middleware and
the subscription write lock). Other routes stay blocked.

A small archive is built in the request. A large one is built after the
response, and the same download link starts working when the file is ready.
"""
import datetime as dt
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi import Depends, HTTPException, Request
from fastapi.responses import FileResponse

from ..request_capacity import request_slot
from .builder import build_company_archive, fetch_company, measure_company_export
from .jobs import (
    insert_export_job,
    job_expired,
    list_export_jobs,
    load_export_job,
    public_export_job,
    sweep_expired_exports,
    update_export_job,
    utcnow,
    write_export_audit,
)
from .schema import ensure_company_data_export_schema
from .storage_reader import read_owned_file


DIRECTOR_COLLECTION = "/account/export"
DIRECTOR_JOB = "/account/export/{job_id}"
DIRECTOR_DOWNLOAD = "/account/export/{job_id}/download"
PLATFORM_COLLECTION = "/system/companies/{company_id}/data-export"
PLATFORM_JOB = "/system/companies/{company_id}/data-export/{job_id}"
PLATFORM_DOWNLOAD = "/system/companies/{company_id}/data-export/{job_id}/download"

DIRECTOR_ROLE = "директор"
DEFAULT_ASYNC_ROW_LIMIT = 5000
DEFAULT_ASYNC_FILE_LIMIT = 20
EXPORT_TTL = dt.timedelta(days=7)

# Even measuring an archive touches hundreds of tables and holds relation
# locks until commit. Wait before acquiring a connection or a worker thread.
export_slot = request_slot("company_export_slots", 2)
_archive_workers = ThreadPoolExecutor(max_workers=2, thread_name_prefix="company-data-export")


def company_id_for_director(context):
    if (context or {}).get("mode") != "company":
        raise HTTPException(status_code=400, detail="Выберите компанию, данные которой нужно выгрузить")
    role = str((context or {}).get("role") or (context or {}).get("effectiveRole") or "")
    if role != DIRECTOR_ROLE:
        raise HTTPException(status_code=403, detail="Выгрузить данные компании может только её директор")
    try:
        company_id = int((context or {}).get("companyId") or (context or {}).get("company_id") or 0)
    except (TypeError, ValueError):
        company_id = 0
    if company_id <= 0:
        raise HTTPException(status_code=403, detail="Компания пользователя не назначена")
    return company_id


def _limits(deps):
    return (
        int(deps.get("async_row_limit", DEFAULT_ASYNC_ROW_LIMIT)),
        int(deps.get("async_file_limit", DEFAULT_ASYNC_FILE_LIMIT)),
    )


def _export_dir(deps):
    configured = deps.get("export_dir") or os.environ.get("COMPANY_DATA_EXPORT_DIR") or "var/company-data-exports"
    path = Path(configured)
    path.mkdir(parents=True, exist_ok=True)
    return path.resolve()


def _spawn(target):
    # A large job outlives its HTTP request. Bound this work independently.
    _archive_workers.submit(target)


def _download_url(kind, company_id, job_id):
    if kind == "director":
        return f"/account/export/{int(job_id)}/download"
    return f"/system/companies/{int(company_id)}/data-export/{int(job_id)}/download"


def _connection(get_db):
    conn = get_db()
    try:
        conn.autocommit = False
    except Exception:
        pass
    return conn


def _cursor(conn):
    try:
        import psycopg2.extras
        return conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    except Exception:
        return conn.cursor()


def _finish_job(deps, job_id, company_id):
    export_dir = _export_dir(deps)
    destination = export_dir / f"{int(company_id)}-{int(job_id)}.zip"
    read_file = deps.get("read_file") or read_owned_file
    conn = _connection(deps["get_db"])
    cur = _cursor(conn)
    try:
        ensure_company_data_export_schema(cur)
        job = load_export_job(cur, job_id, company_id)
        if not job:
            return
        update_export_job(cur, job_id, status="running")
        conn.commit()
        summary = build_company_archive(cur, company_id, destination, read_file)
        update_export_job(
            cur,
            job_id,
            status="ready",
            row_count=summary["rowCount"],
            file_count=summary["fileCount"],
            archive_path=str(destination),
            archive_bytes=summary["byteSize"],
            error_text=None,
            finished_at=utcnow(),
            download_name=f"company-{int(company_id)}-data.zip",
        )
        conn.commit()
    except Exception as exc:
        print("COMPANY EXPORT FAILED", job_id, exc.__class__.__name__)
        try:
            conn.rollback()
        except Exception:
            pass
        try:
            update_export_job(
                cur,
                job_id,
                status="failed",
                error_text="Не удалось собрать архив",
                finished_at=utcnow(),
            )
            conn.commit()
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
    finally:
        try:
            cur.close()
        except Exception:
            pass
        try:
            conn.close()
        except Exception:
            pass


def _start_export(deps, cur, conn, user, company_id, source):
    sweep_expired_exports(cur, _export_dir(deps))
    if fetch_company(cur, company_id) is None:
        raise HTTPException(status_code=404, detail="Компания не найдена")
    # Serialize creation only until commit. The worker builds the archive outside the lock.
    cur.execute("SELECT pg_advisory_xact_lock(513104, %s)", (company_id,))
    cur.execute("""SELECT * FROM company_data_exports WHERE company_id=%s AND source=%s
                   AND requested_by_user_id=%s AND status IN ('queued','running')
                   AND expires_at > %s ORDER BY id DESC LIMIT 1""",
                (company_id, source, user["id"], utcnow()))
    pending = cur.fetchone()
    if pending:
        conn.commit()
        return public_export_job(pending, _download_url(source, company_id, pending["id"]))
    measured = measure_company_export(cur, company_id)
    row_limit, file_limit = _limits(deps)
    is_async = measured["rowCount"] > row_limit or measured["fileCount"] > file_limit
    expires_at = utcnow() + EXPORT_TTL
    job_id = insert_export_job(
        cur,
        company_id=company_id,
        user=user,
        source=source,
        is_async=is_async,
        expires_at=expires_at,
    )
    write_export_audit(cur, user, company_id, job_id)
    conn.commit()
    if is_async:
        runner = deps.get("run_background") or _spawn
        runner(lambda: _finish_job(deps, job_id, company_id))
    else:
        _finish_job(deps, job_id, company_id)
    job = load_export_job(cur, job_id, company_id)
    if job is None:
        conn2 = _connection(deps["get_db"])
        cur2 = _cursor(conn2)
        try:
            ensure_company_data_export_schema(cur2)
            job = load_export_job(cur2, job_id, company_id)
        finally:
            cur2.close()
            conn2.close()
    return public_export_job(job or {"id": job_id, "company_id": company_id, "status": "queued", "is_async": is_async}, _download_url(source if source == "director" else "platform", company_id, job_id))


def _safe_archive(export_dir, stored):
    if not stored:
        raise HTTPException(status_code=404, detail="Архив не найден")
    root = Path(export_dir).resolve()
    path = Path(stored).resolve()
    if path != root and root not in path.parents:
        raise HTTPException(status_code=404, detail="Архив не найден")
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Архив не найден")
    return path


def register_company_data_export_routes(app, deps):
    get_db = deps["get_db"]
    require_roles = deps["require_roles"]
    manage_roles = tuple(deps.get("manage_roles") or ("system_owner", "platform_admin"))
    resolve_request_company_context = deps.get("resolve_request_company_context")
    platform_staff_roles = tuple(deps.get("platform_staff_roles") or ())
    client_account_roles = tuple(deps.get("client_account_roles") or ())

    def resolve_director_company(cur, user, request, action="read"):
        injected = deps.get("resolve_director_company")
        if injected is not None:
            return int(injected(cur, user, request))
        context = resolve_request_company_context(
            cur,
            user,
            None,
            action,
            x_company_id=request.headers.get("x-company-id"),
            x_company_mode=request.headers.get("x-company-mode"),
            platform_staff_roles=platform_staff_roles,
            client_account_roles=client_account_roles,
        )
        return company_id_for_director(context)

    def director_company(request: Request, user: dict, action="read"):
        conn = _connection(get_db)
        cur = _cursor(conn)
        try:
            ensure_company_data_export_schema(cur)
            return conn, cur, resolve_director_company(cur, user, request, action)
        except Exception:
            conn.rollback()
            cur.close()
            conn.close()
            raise

    @app.post(DIRECTOR_COLLECTION)
    def start_director_company_export(
        request: Request,
        user: dict = Depends(require_roles(DIRECTOR_ROLE)),
        _slot=Depends(export_slot),
    ):
        conn, cur, company_id = director_company(request, user)
        try:
            return _start_export(deps, cur, conn, user, company_id, "director")
        finally:
            cur.close()
            conn.close()

    @app.get(DIRECTOR_COLLECTION)
    def list_director_company_exports(
        request: Request,
        user: dict = Depends(require_roles(DIRECTOR_ROLE)),
    ):
        conn, cur, company_id = director_company(request, user)
        try:
            sweep_expired_exports(cur, _export_dir(deps))
            items = [
                public_export_job(row, _download_url("director", company_id, row["id"]))
                for row in list_export_jobs(cur, company_id)
            ]
            return {"items": items}
        finally:
            cur.close()
            conn.close()

    @app.delete(DIRECTOR_JOB)
    def remove_director_export(job_id:int, request:Request, user:dict=Depends(require_roles(DIRECTOR_ROLE))):
        conn, cur, company_id = director_company(request,user,"write")
        try:
            cur.execute("SELECT * FROM company_data_exports WHERE id=%s AND company_id=%s FOR UPDATE",
                        (job_id,company_id))
            job = cur.fetchone()
            if not job or job.get("source") != "director":
                raise HTTPException(404,"Выгрузка не найдена")
            if job["status"] not in ("ready","failed","expired","error"):
                raise HTTPException(409,"Дождитесь окончания подготовки")
            archive = job.get("archive_path")
            cur.execute("DELETE FROM company_data_exports WHERE id=%s AND company_id=%s",(job_id,company_id))
            if archive and Path(archive).exists():
                _safe_archive(_export_dir(deps),archive).unlink(missing_ok=True)
            conn.commit()
            return {"ok":True}
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.get(DIRECTOR_JOB)
    def get_director_company_export(
        job_id: int,
        request: Request,
        user: dict = Depends(require_roles(DIRECTOR_ROLE)),
    ):
        conn, cur, company_id = director_company(request, user)
        try:
            job = load_export_job(cur, job_id, company_id)
            if not job:
                raise HTTPException(status_code=404, detail="Выгрузка не найдена")
            return public_export_job(job, _download_url("director", company_id, job_id))
        finally:
            cur.close()
            conn.close()

    @app.get(DIRECTOR_DOWNLOAD)
    def download_director_company_export(
        job_id: int,
        request: Request,
        user: dict = Depends(require_roles(DIRECTOR_ROLE)),
    ):
        conn, cur, company_id = director_company(request, user)
        try:
            return _download(deps, cur, job_id, company_id)
        finally:
            cur.close()
            conn.close()

    @app.post(PLATFORM_COLLECTION)
    def start_platform_company_export(
        company_id: int,
        user: dict = Depends(require_roles(*manage_roles)),
        _slot=Depends(export_slot),
    ):
        conn = _connection(get_db)
        cur = _cursor(conn)
        try:
            ensure_company_data_export_schema(cur)
            return _start_export(deps, cur, conn, user, int(company_id), "platform")
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise
        finally:
            cur.close()
            conn.close()

    @app.get(PLATFORM_JOB)
    def get_platform_company_export(
        company_id: int,
        job_id: int,
        _user: dict = Depends(require_roles(*manage_roles)),
    ):
        conn = _connection(get_db)
        cur = _cursor(conn)
        try:
            ensure_company_data_export_schema(cur)
            job = load_export_job(cur, job_id, company_id)
            if not job:
                raise HTTPException(status_code=404, detail="Выгрузка не найдена")
            return public_export_job(job, _download_url("platform", company_id, job_id))
        finally:
            cur.close()
            conn.close()

    @app.get(PLATFORM_DOWNLOAD)
    def download_platform_company_export(
        company_id: int,
        job_id: int,
        _user: dict = Depends(require_roles(*manage_roles)),
    ):
        conn = _connection(get_db)
        cur = _cursor(conn)
        try:
            ensure_company_data_export_schema(cur)
            return _download(deps, cur, job_id, company_id)
        finally:
            cur.close()
            conn.close()


def _download(deps, cur, job_id, company_id):
    job = load_export_job(cur, job_id, company_id)
    if not job:
        raise HTTPException(status_code=404, detail="Выгрузка не найдена")
    if job_expired(job):
        stored = job.get("archive_path")
        if stored:
            try:
                _safe_archive(_export_dir(deps), stored).unlink()
            except Exception:
                pass
        raise HTTPException(status_code=410, detail="Срок хранения архива истёк. Запросите выгрузку ещё раз.")
    if job.get("status") != "ready":
        raise HTTPException(status_code=409, detail="Архив ещё готовится")
    path = _safe_archive(_export_dir(deps), job.get("archive_path"))
    return FileResponse(
        path,
        media_type="application/zip",
        filename=job.get("download_name") or f"company-{int(company_id)}-data.zip",
    )
