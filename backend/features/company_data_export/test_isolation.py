"""Company A archive must not contain company B rows, files or secrets."""
import io
import json
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.company_data_export.builder import build_company_archive
from backend.features.company_data_export import routes
from backend.features.company_data_export.routes import (
    company_id_for_director,
    register_company_data_export_routes,
)


COMPANY_A = 10
COMPANY_B = 20
MARKER_A = "MARKER-COMPANY-A-ONLY"
MARKER_B = "MARKER-COMPANY-B-SECRET"
FILE_A = b"FILE-BYTES-ONLY-COMPANY-A"
FILE_B = b"FILE-BYTES-ONLY-COMPANY-B"
SHARED = b"SHARED-KEY-BYTES-NOT-FOR-EITHER"
LOCAL_A = b"LOCAL-FILE-ONLY-COMPANY-A"
PASSWORD_A = "password-hash-company-a"
PASSWORD_B = "password-hash-company-b"
EXPORT_PATH_MARKER = "SECRET-EXPORT-PATH"


def sample_store():
    return {
        "tables": {
            "projects": [
                {"id": 1, "company_id": COMPANY_A, "name": MARKER_A},
                {"id": 2, "company_id": COMPANY_B, "name": MARKER_B},
            ],
            "users": [
                {"id": 1, "company_id": COMPANY_A, "name": "Анна", "password": PASSWORD_A, "two_factor_secret": "otp-a"},
                {"id": 2, "company_id": COMPANY_B, "name": "Борис", "password": PASSWORD_B, "reset_token": "reset-b"},
            ],
            "audit_log": [
                {"id": 1, "company_id": COMPANY_A, "description": MARKER_A + "-AUDIT"},
                {"id": 2, "company_id": COMPANY_B, "description": MARKER_B + "-AUDIT"},
            ],
            "notes": [
                {"id": 1, "company_id": COMPANY_A, "body": MARKER_A + "-NOTE"},
                {"id": 2, "company_id": COMPANY_B, "body": MARKER_B + "-NOTE"},
            ],
            "file_ownership": [
                {"id": 7, "company_id": COMPANY_A, "storage_key": "a-key", "original_name": "own.pdf", "file_url": "", "deletion_status": "active"},
                {"id": 8, "company_id": COMPANY_B, "storage_key": "b-key", "original_name": "foreign.pdf", "file_url": "", "deletion_status": "active"},
                {"id": 9, "company_id": COMPANY_A, "storage_key": "shared-key", "original_name": "shared.pdf", "file_url": "", "deletion_status": "active"},
                {"id": 10, "company_id": COMPANY_B, "storage_key": "shared-key", "original_name": "shared-b.pdf", "file_url": "", "deletion_status": "active"},
                {"id": 11, "company_id": COMPANY_A, "storage_key": "", "original_name": "local.txt", "file_url": "/uploads/a/local.txt", "deletion_status": "active"},
            ],
            "company_data_exports": [
                {"id": 1, "company_id": COMPANY_A, "archive_path": EXPORT_PATH_MARKER + "-A"},
                {"id": 2, "company_id": COMPANY_B, "archive_path": EXPORT_PATH_MARKER + "-B"},
            ],
        },
        "companies": {
            COMPANY_A: {"id": COMPANY_A, "name": "Альфа " + MARKER_A},
            COMPANY_B: {"id": COMPANY_B, "name": "Бета " + MARKER_B},
        },
        "files": {
            "a-key": FILE_A,
            "b-key": FILE_B,
            "shared-key": SHARED,
        },
        "jobs": [],
        "audits": [],
        "queries": [],
        "next_job": 1,
        "next_audit": 1,
    }


class ExportCursor:
    def __init__(self, store):
        self.store = store
        self._one = None
        self._many = []

    def execute(self, sql, params=None):
        text = " ".join(str(sql).split())
        lowered = text.lower()
        params = tuple(params or ())
        self.store["queries"].append((text, params))
        self._one = None
        self._many = []
        if lowered.startswith("select 1 where to_regclass("):
            self._one = (1,)
            return
        if lowered.startswith("select pg_advisory_xact_lock"):
            return
        if lowered.startswith("select * from company_data_exports where company_id=%s and source=%s"):
            self._one = next((row.copy() for row in reversed(self.store["jobs"])
                if (row["company_id"],row.get("source"),row.get("requested_by_user_id")) == params[:3]
                and row["status"] in ("queued","running") and row["expires_at"] > params[3]), None)
            return
        if lowered.startswith("create table") or lowered.startswith("create index"):
            return
        if "information_schema" in lowered and "company_id" in lowered:
            self._many = [{"table_name": name} for name in sorted(self.store["tables"])]
            return
        if lowered.startswith("select * from companies where id = %s") and len(params) == 1:
            company = self.store["companies"].get(int(params[0]))
            self._one = dict(company) if company else None
            return
        if lowered.startswith("select") and " from companies" in lowered and "company_data_exports" not in lowered:
            self._many = [dict(row) for row in self.store["companies"].values()]
            return
        if lowered == "select distinct company_id from file_ownership where storage_key = %s":
            owners = []
            for row in self.store["tables"]["file_ownership"]:
                if row.get("storage_key") == params[0] and row["company_id"] not in owners:
                    owners.append(row["company_id"])
            self._many = [{"company_id": owner} for owner in owners]
            return
        table = _quoted_table(lowered)
        if table and lowered.startswith("select count(*) as rows from") and lowered.endswith("where company_id = %s"):
            self._one = {"rows": _count(self.store["tables"].get(table, []), params[0] if params else None, exact=True)}
            return
        if table and lowered.startswith("select * from") and lowered.endswith("where company_id = %s"):
            self._many = _rows(self.store["tables"].get(table, []), params[0] if params else None, exact=True)
            return
        if table and lowered.startswith("select"):
            self._many = [dict(row) for row in self.store["tables"].get(table, [])]
            return
        if lowered.startswith("insert into company_data_exports"):
            job_id = self.store["next_job"]
            self.store["next_job"] += 1
            self.store["jobs"].append({
                "id": job_id,
                "company_id": params[0],
                "requested_by_user_id": params[1],
                "requested_by_name": params[2],
                "requested_by_role": params[3],
                "source": params[4],
                "status": params[5],
                "is_async": params[6],
                "created_at": params[7],
                "expires_at": params[8],
                "row_count": None,
                "file_count": None,
                "archive_path": None,
                "archive_bytes": None,
                "error_text": None,
                "finished_at": None,
                "download_name": None,
            })
            self._one = {"id": job_id}
            return
        if lowered.startswith("update company_data_exports"):
            job = _job(self.store, params[8])
            job.update({
                "status": params[0],
                "row_count": params[1],
                "file_count": params[2],
                "archive_path": params[3],
                "archive_bytes": params[4],
                "error_text": params[5],
                "finished_at": params[6],
                "download_name": params[7],
            })
            return
        if "from company_data_exports" in lowered and "expires_at < %s" in lowered:
            self._many = []
            return
        if lowered.startswith("update company_data_exports set archive_path=null"):
            return
        if lowered == "delete from company_data_exports where id=%s and company_id=%s":
            self.store["jobs"].remove(_find_job(self.store,*params))
            return
        if lowered.removesuffix(" for update") == "select * from company_data_exports where id=%s and company_id=%s":
            self._one = _copy(_find_job(self.store, params[0], params[1]))
            return
        if lowered == "select * from company_data_exports where company_id=%s order by id desc":
            self._many = [_copy(job) for job in self.store["jobs"] if job["company_id"] == params[0]]
            self._many.sort(key=lambda job: job["id"], reverse=True)
            return
        if "from company_data_exports" in lowered and lowered.startswith("select"):
            self._many = [_copy(job) for job in self.store["jobs"]]
            return
        if lowered.startswith("insert into audit_log"):
            audit_id = self.store["next_audit"]
            self.store["next_audit"] += 1
            row = {
                "id": audit_id,
                "user_id": params[0],
                "user_name": params[1],
                "user_role": params[2],
                "action": params[3],
                "entity_type": params[4],
                "entity_id": params[5],
                "description": params[6],
                "project_name": params[7],
                "owner_scope": params[8],
                "company_id": params[9],
                "project_id": params[10],
            }
            self.store["audits"].append(row)
            self.store["tables"]["audit_log"].append(dict(row))
            self._one = {"id": audit_id}
            return
        raise AssertionError("unexpected export sql: " + lowered)

    def fetchone(self):
        return self._one

    def fetchall(self):
        return list(self._many)

    def close(self):
        return None


class ExportConnection:
    def __init__(self, store):
        self.store = store
        self.autocommit = True

    def cursor(self, cursor_factory=None):
        return ExportCursor(self.store)

    def commit(self):
        return None

    def rollback(self):
        return None

    def close(self):
        return None


def _quoted_table(lowered):
    marker = 'from "'
    start = lowered.find(marker)
    if start < 0:
        return None
    rest = lowered[start + len(marker):]
    end = rest.find('"')
    if end < 0:
        return None
    return rest[:end]


def _count(rows, company_id, exact):
    return len(_rows(rows, company_id, exact))


def _rows(rows, company_id, exact):
    if not exact:
        return [dict(row) for row in rows]
    return [dict(row) for row in rows if row.get("company_id") == company_id]


def _job(store, job_id):
    found = next(job for job in store["jobs"] if job["id"] == job_id)
    return found


def _find_job(store, job_id, company_id):
    for job in store["jobs"]:
        if job["id"] == job_id and job["company_id"] == company_id:
            return job
    return None


def _copy(job):
    return dict(job) if job else None


def read_file(store, row, company_id):
    if int(row["company_id"]) != int(company_id):
        raise AssertionError("reader called for another company")
    key = row.get("storage_key") or ""
    if key:
        return store["files"][key], None
    if row.get("file_url") == "/uploads/a/local.txt" and int(company_id) == COMPANY_A:
        return LOCAL_A, None
    return None, "missing"


def assert_only_company(blob, company_id):
    archive = zipfile.ZipFile(io.BytesIO(blob))
    raw = b"".join(archive.read(name) for name in archive.namelist())
    own_marker = MARKER_A if company_id == COMPANY_A else MARKER_B
    foreign_marker = MARKER_B if company_id == COMPANY_A else MARKER_A
    own_file = FILE_A if company_id == COMPANY_A else FILE_B
    foreign_file = FILE_B if company_id == COMPANY_A else FILE_A
    if own_marker.encode() not in raw:
        raise AssertionError("own company marker missing")
    if foreign_marker.encode() in raw:
        raise AssertionError("foreign company marker leaked")
    if own_file not in raw:
        raise AssertionError("own file missing")
    if foreign_file in raw or SHARED in raw:
        raise AssertionError("foreign or shared file leaked")
    if company_id == COMPANY_A and LOCAL_A not in raw:
        raise AssertionError("own local file missing")
    if PASSWORD_A.encode() in raw or PASSWORD_B.encode() in raw:
        raise AssertionError("password leaked")
    if b"otp-a" in raw or b"reset-b" in raw or EXPORT_PATH_MARKER.encode() in raw:
        raise AssertionError("secret leaked")
    for name in archive.namelist():
        if not name.endswith(".json") or name.startswith("files/"):
            continue
        rows = json.loads(archive.read(name).decode("utf-8"))
        if name == "files/manifest.json" or name == "manifest.json":
            continue
        for row in rows:
            if name.startswith("tables/companies."):
                if int(row["id"]) != company_id:
                    raise AssertionError("foreign company profile leaked")
            elif "company_id" in row and int(row["company_id"]) != company_id:
                raise AssertionError(name + " contains another company")
    audit = json.loads(archive.read("audit/audit_log.json").decode("utf-8"))
    if any(int(row["company_id"]) != company_id for row in audit):
        raise AssertionError("audit journal contains another company")
    names = set(archive.namelist())
    for required in ("tables/projects.csv", "tables/projects.json", "tables/projects.xlsx", "audit/audit_log.csv", "audit/audit_log.json"):
        if required not in names:
            raise AssertionError("missing " + required)


class IsolationTests(unittest.TestCase):
    def test_empty_legacy_file_is_reported_and_not_counted_as_an_original(self):
        store = sample_store()
        store["files"]["a-key"] = b""
        destination = Path(self.id().replace(".", "_") + ".zip")
        self.addCleanup(lambda: destination.unlink(missing_ok=True))
        result = build_company_archive(ExportCursor(store), COMPANY_A, destination,
                                       lambda row, company_id: read_file(store, row, company_id))
        with zipfile.ZipFile(destination) as archive:
            files = json.loads(archive.read("files/manifest.json"))
            self.assertEqual(files, json.loads(archive.read("manifest.json"))["files"])
            empty = next(item for item in files if item["id"] == 7)
            self.assertFalse(empty["included"])
            self.assertIn("пуст", empty["error"])
            self.assertNotIn("files/7-own.pdf", archive.namelist())
            self.assertEqual(archive.read("files/11-local.txt"), LOCAL_A)
            self.assertEqual(result["fileCount"], 1)

    def test_direct_archive_keeps_companies_apart(self):
        store = sample_store()
        destination = Path(self.id().replace(".", "_") + ".zip")
        self.addCleanup(lambda: destination.unlink(missing_ok=True))
        build_company_archive(
            ExportCursor(store),
            COMPANY_A,
            destination,
            lambda row, company_id: read_file(store, row, company_id),
        )
        assert_only_company(destination.read_bytes(), COMPANY_A)
        selects = [params for sql, params in store["queries"] if sql.lower().startswith("select")]
        for params in selects:
            flat = []
            for param in params:
                flat.extend(param if isinstance(param, (list, tuple)) else [param])
            self.assertNotIn(COMPANY_B, flat)

    def test_director_context_rejects_another_role(self):
        self.assertEqual(company_id_for_director({"mode": "company", "role": "директор", "companyId": 4}), 4)
        with self.assertRaises(HTTPException) as raised:
            company_id_for_director({"mode": "company", "role": "бухгалтер", "companyId": 4})
        self.assertEqual(raised.exception.status_code, 403)


def make_client(store, user, export_dir, *, row_limit=100000, file_limit=100, background=None):
    state = {"user": user}

    def get_current_user():
        return state["user"]

    def require_roles(*roles):
        allowed = set(roles)

        def _dep(current=Depends(get_current_user)):
            if current.get("role") not in allowed:
                raise HTTPException(status_code=403, detail="Недостаточно прав")
            return current

        return _dep

    def resolve(_cur, current, request):
        if current.get("role") != "директор":
            raise HTTPException(status_code=403, detail="Выгрузить данные компании может только её директор")
        company_id = int(current["company_id"])
        header = request.headers.get("x-company-id")
        if header and int(header) != company_id:
            raise HTTPException(status_code=403, detail="Нет доступа к выбранной компании")
        return company_id

    app = FastAPI()
    register_company_data_export_routes(app, {
        "get_db": lambda: ExportConnection(store),
        "require_roles": require_roles,
        "resolve_director_company": resolve,
        "manage_roles": ("system_owner", "platform_admin"),
        "export_dir": export_dir,
        "async_row_limit": row_limit,
        "async_file_limit": file_limit,
        "run_background": background or (lambda _fn: (_ for _ in ()).throw(AssertionError("unexpected async export"))),
        "read_file": lambda row, company_id: read_file(store, row, company_id),
    })
    client = TestClient(app)
    return client, state


class RouteIsolationTests(unittest.TestCase):
    def test_archive_starts_share_capacity_and_downloads_do_not_wait(self):
        waiting = {(method, route.path) for route in self.client.app.routes
                   if hasattr(route, "dependant") for method in route.methods
                   if any(d.call is routes.export_slot for d in route.dependant.dependencies)}
        self.assertEqual(waiting, {("POST", routes.DIRECTOR_COLLECTION),
                                   ("POST", routes.PLATFORM_COLLECTION)})

    def test_background_archive_uses_bounded_pool_after_request_finishes(self):
        with patch.object(routes._archive_workers, "submit") as submit:
            routes._spawn(sample_store)
        submit.assert_called_once_with(sample_store)

    def setUp(self):
        self.directory = Path("var/test-company-export")
        self.directory.mkdir(parents=True, exist_ok=True)
        self.store = sample_store()
        self.client, self.state = make_client(
            self.store,
            {"id": 7, "name": "Анна", "role": "директор", "company_id": COMPANY_A},
            self.directory,
        )

    def tearDown(self):
        self.client.close()
        for path in self.directory.glob("*.zip"):
            path.unlink()

    def test_director_download_contains_only_own_company_and_is_audited(self):
        created = self.client.post("/account/export", headers={"X-Company-Id": str(COMPANY_A)})
        self.assertEqual(created.status_code, 200, created.text)
        self.assertEqual(created.json()["status"], "ready")
        self.assertNotIn("archive_path", created.json())
        self.assertNotIn("archivePath", created.json())
        download = self.client.get(created.json()["downloadUrl"], headers={"X-Company-Id": str(COMPANY_A)})
        self.assertEqual(download.status_code, 200)
        assert_only_company(download.content, COMPANY_A)
        self.assertTrue(any(row["action"] == "company_data_export" and row["company_id"] == COMPANY_A for row in self.store["audits"]))
        listed = self.client.get("/account/export", headers={"X-Company-Id": str(COMPANY_A)})
        self.assertTrue(all(item["companyId"] == COMPANY_A for item in listed.json()["items"]))

    def test_other_company_header_and_foreign_job_are_refused(self):
        self.store["jobs"].append({
            "id": 50,
            "company_id": COMPANY_B,
            "status": "ready",
            "is_async": False,
            "archive_path": str(self.directory / "foreign.zip"),
            "download_name": "foreign.zip",
            "expires_at": None,
            "row_count": 1,
            "file_count": 0,
            "error_text": None,
            "finished_at": None,
            "created_at": None,
        })
        (self.directory / "foreign.zip").write_bytes(b"FOREIGN-JOB")
        self.store["next_job"] = 51
        refused = self.client.post("/account/export", headers={"X-Company-Id": str(COMPANY_B)})
        self.assertEqual(refused.status_code, 403)
        missing = self.client.get("/account/export/50/download", headers={"X-Company-Id": str(COMPANY_A)})
        self.assertEqual(missing.status_code, 404)
        self.assertNotIn(b"FOREIGN-JOB", missing.content)

    def test_accountant_and_director_cannot_use_each_others_routes(self):
        self.state["user"] = {"id": 3, "name": "Вера", "role": "бухгалтер", "company_id": COMPANY_A}
        self.assertEqual(self.client.post("/account/export").status_code, 403)
        self.state["user"] = {"id": 7, "name": "Анна", "role": "директор", "company_id": COMPANY_A}
        self.assertEqual(self.client.post(f"/system/companies/{COMPANY_B}/data-export").status_code, 403)

    def test_platform_admin_export_of_company_b_excludes_company_a(self):
        self.state["user"] = {"id": 1, "name": "Платформа", "role": "platform_admin", "company_id": 1}
        created = self.client.post(f"/system/companies/{COMPANY_B}/data-export")
        self.assertEqual(created.status_code, 200, created.text)
        download = self.client.get(created.json()["downloadUrl"])
        self.assertEqual(download.status_code, 200)
        assert_only_company(download.content, COMPANY_B)
        self.assertTrue(any(row["company_id"] == COMPANY_B for row in self.store["audits"]))

    def test_large_export_waits_for_the_background_job(self):
        self.store['tables']['audit_log'].extend(dict(id=n,company_id=COMPANY_A,description='audit-row-'+str(n)) for n in range(10,6010))
        queued = []
        self.client.close()
        self.client, self.state = make_client(
            self.store,
            {"id": 7, "name": "Анна", "role": "директор", "company_id": COMPANY_A},
            self.directory,
            row_limit=0,
            background=queued.append,
        )
        created = self.client.post("/account/export", headers={"X-Company-Id": str(COMPANY_A)})
        self.assertEqual(created.status_code, 200, created.text)
        self.assertEqual(created.json()["status"], "queued")
        self.assertIsNone(created.json()["downloadUrl"])
        self.assertEqual(len(queued), 1)
        again = self.client.post("/account/export", headers={"X-Company-Id": str(COMPANY_A)})
        self.assertEqual(again.json()["id"], created.json()["id"])
        self.assertEqual(len(queued), 1)
        early = self.client.get(f"/account/export/{created.json()['id']}/download", headers={"X-Company-Id": str(COMPANY_A)})
        self.assertEqual(early.status_code, 409)
        url = f"/account/export/{created.json()['id']}"
        headers = {"X-Company-Id":str(COMPANY_A)}
        self.assertEqual(self.client.delete(url, headers=headers).status_code,409)
        queued[0]()
        ready = self.client.get(f"/account/export/{created.json()['id']}", headers={"X-Company-Id": str(COMPANY_A)})
        self.assertEqual(ready.json()["status"], "ready")
        download = self.client.get(ready.json()["downloadUrl"], headers={"X-Company-Id": str(COMPANY_A)})
        self.assertEqual(download.status_code, 200)
        assert_only_company(download.content, COMPANY_A)
        self.assertGreater(ready.json()['rowCount'],6000)
        self.assertEqual(self.client.delete(url,headers=headers).status_code,200)
        self.assertEqual(self.client.get(url,headers=headers).status_code,404)
        self.assertFalse(list(self.directory.glob("*.zip")))


if __name__ == "__main__":
    unittest.main()
