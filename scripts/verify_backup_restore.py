#!/usr/bin/env python3
"""Restore the newest database dump into a throwaway database and read it.

The working database is only read. The dump file is never deleted. The
throwaway database is dropped at the end, including when the check fails.
Passwords and the contents of the dump are not written to the log.
"""

from __future__ import annotations

import datetime as dt
import fcntl
import gzip
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import psycopg2
from psycopg2 import sql


KEY_TABLES = (
    "companies",
    "users",
    "projects",
    "estimates",
    "materials",
    "warehouse_main",
    "supply_requests",
    "suppliers",
    "expenses",
    "work_journal",
    "alembic_version",
)
TEMP_NAME_RE = re.compile(r"^stroyka_bakecheck_[0-9a-f]{12}$")
TABLE_RE = re.compile(r"^[a-z_][a-z0-9_]*$")
DANGEROUS_SQL = re.compile(br"(?im)^[ \t]*(\\connect\b|\\c\b|create\s+database\b|drop\s+database\b)")
DUMP_SUFFIXES = (".sql", ".sql.gz", ".dump", ".dump.gz", ".backup", ".custom")


def log(message):
    password = os.environ.get("DB_PASSWORD", "")
    if password:
        message = message.replace(password, "[скрыто]")
    print(message, flush=True)


def assert_temp_name(name, working):
    if not name or name == working or not TEMP_NAME_RE.fullmatch(name):
        raise RuntimeError("refusing to touch this database")


def new_temp_name():
    return "stroyka_bakecheck_" + secrets.token_hex(6)


def enough_space(free_bytes, dump_bytes):
    return free_bytes >= dump_bytes * 2 + 64 * 1024 * 1024


def load_env_file(path):
    file_path = Path(path)
    if not file_path.is_file():
        return
    for line in file_path.read_text(encoding="utf-8", errors="replace").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        key = key.strip()
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            continue
        os.environ.setdefault(key, value.strip().strip('"').strip("'"))


def db_settings():
    env_file = os.environ.get("STROYKA_ENV_FILE")
    if env_file:
        load_env_file(env_file)
    else:
        load_env_file(Path(__file__).resolve().parents[1] / "backend" / ".env")
    return {
        "host": os.environ.get("DB_HOST", "localhost"),
        "port": os.environ.get("DB_PORT", "5432"),
        "user": os.environ.get("DB_USER", "nikolas"),
        "password": os.environ.get("DB_PASSWORD", ""),
        "dbname": os.environ.get("DB_NAME", "stroyka"),
    }


def looks_like_dump(path):
    name = path.name.lower()
    if name.endswith(".conf") or name.endswith(".json") or name.endswith(".log"):
        return False
    if name.endswith(DUMP_SUFFIXES):
        return True
    try:
        header = path.read_bytes()[:5]
    except OSError:
        return False
    return header.startswith(b"PGDMP") or header[:2] == b"\x1f\x8b"


def newest_dump(directory):
    folder = Path(directory)
    if not folder.is_dir():
        return None
    newest = None
    for path in folder.iterdir():
        if not path.is_file() or path.is_symlink() or not looks_like_dump(path):
            continue
        if path.stat().st_size <= 0:
            continue
        if newest is None or path.stat().st_mtime > newest.stat().st_mtime:
            newest = path
    return newest


def open_dump(path):
    header = path.read_bytes()[:8]
    if header[:2] == b"\x1f\x8b":
        temporary = tempfile.NamedTemporaryFile(prefix="stroyka-dump-", delete=False)
        temporary.close()
        extracted = Path(temporary.name)
        os.chmod(extracted, 0o600)
        with gzip.open(path, "rb") as source, extracted.open("wb") as target:
            shutil.copyfileobj(source, target)
        kind = "custom" if extracted.read_bytes()[:5].startswith(b"PGDMP") else "plain"
        return kind, extracted, extracted
    if header.startswith(b"PGDMP"):
        return "custom", path, None
    return "plain", path, None


def plain_sql_is_safe(path):
    with Path(path).open("rb") as handle:
        for line in handle:
            if DANGEROUS_SQL.match(line):
                return False
    return True


def pgpass_escape(value):
    return str(value).replace("\\", "\\\\").replace(":", "\\:")


def write_pgpass(settings):
    handle = tempfile.NamedTemporaryFile(prefix="stroyka-pgpass-", delete=False)
    handle.close()
    path = Path(handle.name)
    os.chmod(path, 0o600)
    line = ":".join([
        pgpass_escape(settings["host"]),
        pgpass_escape(settings["port"]),
        "*",
        pgpass_escape(settings["user"]),
        pgpass_escape(settings["password"]),
    ])
    path.write_text(line + "\n", encoding="utf-8")
    return path


UNKNOWN_PARAMETER = re.compile(r'unrecognized configuration parameter "([a-z_][a-z0-9_]*)"')


def unrecognized_parameter(output):
    match = UNKNOWN_PARAMETER.search(output or "")
    if not match or not re.fullmatch(r"[a-z_][a-z0-9_]*", match.group(1)):
        return ""
    return match.group(1)


def strip_session_setting(source, destination, parameter):
    """Drop one session SET from the script header, never from table data."""
    if not re.fullmatch(r"[a-z_][a-z0-9_]*", parameter):
        raise RuntimeError("bad parameter")
    pattern = re.compile(r"(?i)^[ \t]*SET[ \t]+" + re.escape(parameter) + r"\b")
    removed = False
    started = False
    with open(source, "rb") as incoming, open(destination, "wb") as outgoing:
        for line in incoming:
            if not started and (
                line.startswith(b"COPY ") or line.startswith(b"CREATE ") or line.startswith(b"-- Data")
            ):
                started = True
            if not started and pattern.match(line.decode("utf-8", "replace")):
                removed = True
                continue
            outgoing.write(line)
    return removed


def _psql_command(sql_path, settings, temp_name, peer):
    return restore_command("plain", sql_path, settings, temp_name, peer=peer)


def restore_dump(kind, dump_path, settings, temp_name, env, admin, mode):
    """Restore a dump. A newer client may send a setting this server does not know.

    That setting is removed from a script copy and the restore is tried again.
    The original dump file is not changed. At most four unknown settings are skipped.
    """
    peer = mode == "postgres"
    command = restore_command(kind, dump_path, settings, temp_name, peer=peer)
    if peer:
        command = ["sudo", "-n", "-u", "postgres", *command]
    completed = subprocess.run(command, capture_output=True, text=True, env=env, check=False)
    if completed.returncode == 0:
        return ""
    script_path = None
    stripped_paths = []
    try:
        current = Path(dump_path)
        if kind == "custom":
            parameter = unrecognized_parameter((completed.stderr or "") + (completed.stdout or ""))
            if not parameter:
                return (completed.stderr or completed.stdout or "").strip()
            script = tempfile.NamedTemporaryFile(prefix="stroyka-sql-", delete=False)
            script.close()
            script_path = Path(script.name)
            os.chmod(script_path, 0o600)
            with script_path.open("wb") as output:
                exported = subprocess.run(
                    ["pg_restore", "--no-owner", "--no-privileges", str(dump_path)],
                    stdout=output, stderr=subprocess.PIPE, env=env, check=False,
                )
            if exported.returncode != 0 or script_path.stat().st_size == 0:
                return (completed.stderr or completed.stdout or "").strip()
            if not plain_sql_is_safe(script_path):
                return "скрипт копии содержит команду смены базы"
            current = script_path
        seen = []
        for _attempt in range(4):
            parameter = unrecognized_parameter((completed.stderr or "") + (completed.stdout or ""))
            if not parameter or parameter in seen:
                break
            seen.append(parameter)
            stripped = tempfile.NamedTemporaryFile(prefix="stroyka-sql-", delete=False)
            stripped.close()
            stripped_path = Path(stripped.name)
            os.chmod(stripped_path, 0o600)
            stripped_paths.append(stripped_path)
            if not strip_session_setting(current, stripped_path, parameter):
                break
            drop_temp(admin, temp_name, settings["dbname"])
            _create_database(admin, settings, temp_name)
            command = _psql_command(stripped_path, settings, temp_name, peer)
            if peer:
                command = ["sudo", "-n", "-u", "postgres", *command]
            completed = subprocess.run(command, capture_output=True, text=True, env=env, check=False)
            current = stripped_path
            if completed.returncode == 0:
                log("В копии пропущена служебная настройка " + parameter + ". Файл копии не изменён.")
                return ""
        return (completed.stderr or completed.stdout or "").strip()
    finally:
        if script_path is not None:
            script_path.unlink(missing_ok=True)
        for path in stripped_paths:
            path.unlink(missing_ok=True)


def restore_command(kind, dump_path, settings, temp_name, peer=False):
    assert_temp_name(temp_name, settings["dbname"])
    common = [] if peer else [
        "--host", settings["host"],
        "--port", str(settings["port"]),
        "--username", settings["user"],
    ]
    if kind == "custom":
        return [
            "pg_restore", "--no-owner", "--no-privileges", "--exit-on-error",
            "--dbname", temp_name, *common, str(dump_path),
        ]
    return [
        "psql", "--no-psqlrc", "--set", "ON_ERROR_STOP=1",
        *common, "--dbname", temp_name, "--file", str(dump_path),
    ]


def connect(settings, dbname, read_only=False):
    options = "-c default_transaction_read_only=on" if read_only else None
    return psycopg2.connect(
        host=settings["host"],
        port=settings["port"],
        user=settings["user"],
        password=settings["password"],
        dbname=dbname,
        connect_timeout=10,
        options=options,
    )


def table_counts(connection):
    counts = {}
    with connection.cursor() as cursor:
        for table in KEY_TABLES:
            if not TABLE_RE.fullmatch(table):
                raise RuntimeError("bad table")
            cursor.execute("SELECT to_regclass(%s)", ("public." + table,))
            if cursor.fetchone()[0] is None:
                counts[table] = None
                continue
            cursor.execute(sql.SQL("SELECT COUNT(*) FROM {}").format(sql.Identifier(table)))
            counts[table] = int(cursor.fetchone()[0])
    return counts


def compare_counts(live, restored):
    errors = []
    present = 0
    lines = []
    for table in KEY_TABLES:
        left = live.get(table)
        right = restored.get(table)
        if left is None and right is None:
            continue
        lines.append(
            table + ": в копии " + _count_text(right) + ", в рабочей " + _count_text(left)
        )
        if left is not None and right is None:
            errors.append("в копии нет таблицы " + table)
            continue
        present += 1
        if left and right == 0:
            errors.append("таблица " + table + " в копии пустая")
    if present == 0:
        errors.append("в копии нет ключевых таблиц")
    return errors, lines


def _count_text(value):
    if value is None:
        return "нет"
    return str(value)


def drop_temp(connection, temp_name, working):
    assert_temp_name(temp_name, working)
    connection.autocommit = True
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
            "WHERE datname = %s AND pid <> pg_backend_pid()",
            (temp_name,),
        )
        cursor.execute(sql.SQL("DROP DATABASE IF EXISTS {}").format(sql.Identifier(temp_name)))


def _local_server(host):
    return host in ("localhost", "127.0.0.1", "::1", "/var/run/postgresql", "")


def _create_database(admin, settings, temp_name):
    assert_temp_name(temp_name, settings["dbname"])
    try:
        admin.autocommit = True
        with admin.cursor() as cursor:
            cursor.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(temp_name)))
        return "user"
    except psycopg2.Error as exc:
        if getattr(exc, "pgcode", None) != "42501" or not _local_server(settings["host"]) or os.geteuid() != 0:
            raise
    subprocess.run(
        ["sudo", "-n", "-u", "postgres", "psql", "-v", "ON_ERROR_STOP=1",
         "-c", "CREATE DATABASE " + temp_name],
        check=True, capture_output=True, text=True,
    )
    return "postgres"


def _format_bytes(size):
    if size >= 1024 * 1024:
        return str(round(size / (1024 * 1024), 1)) + " МБ"
    if size >= 1024:
        return str(round(size / 1024, 1)) + " КБ"
    return str(size) + " Б"


def _lock(path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    handle = open(path, "a", encoding="utf-8")
    try:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        handle.close()
        return None
    return handle


def run():
    settings = db_settings()
    deploy_lock_path = os.environ.get("STROYKA_DEPLOY_LOCK_FILE", "/var/lock/stroyka-deploy.lock")
    deploy_lock = _lock(deploy_lock_path)
    if deploy_lock is None:
        log("Идёт выкладка, проверку копии откладываю. Файл копии не трогаю.")
        return 0
    deploy_lock.close()
    own_lock = _lock(os.environ.get("STROYKA_BACKUP_VERIFY_LOCK", "/var/lock/stroyka-backup-verify.lock"))
    if own_lock is None:
        log("Проверка копии уже выполняется. Файл копии не трогаю.")
        return 0
    try:
        return _check(settings)
    finally:
        own_lock.close()


def restore_result_path(backup_dir):
    configured = os.environ.get("BACKUP_VERIFY_RESULT", "").strip()
    if configured:
        return Path(configured)
    # Keep the report beside BACKUP_DIR so freshness checks do not treat JSON as a dump.
    return Path(backup_dir).resolve().parent / "stroyka-last-restore-check.json"


def write_restore_check(backup_dir, *, ok, dump_name, result):
    path = restore_result_path(backup_dir)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({
            "ok": bool(ok),
            "checkedAt": dt.datetime.utcnow().replace(microsecond=0).isoformat() + "Z",
            "dumpName": dump_name or "",
            "result": result,
        }, ensure_ascii=False) + "\n", encoding="utf-8")
    except OSError as exc:
        log("Результат проверки не записан: " + exc.__class__.__name__)


def _check(settings):
    backup_dir = os.environ.get("BACKUP_DIR", "/var/backups/stroyka")
    dump = newest_dump(backup_dir)
    if dump is None:
        log("Файл резервной копии не найден в " + backup_dir + ". Удалять нечего.")
        write_restore_check(backup_dir, ok=False, dump_name="", result="Файл резервной копии не найден")
        return 1
    size = dump.stat().st_size
    free = shutil.disk_usage(dump.parent).free
    if not enough_space(free, size):
        log("Мало свободного места, копия не проверялась и не удалялась: " + dump.name)
        return 1
    log("Проверяю копию " + dump.name + ", " + _format_bytes(size) + ".")
    extracted = None
    temp_name = None
    admin = None
    pgpass = None
    try:
        kind, restored_path, extracted = open_dump(dump)
        if kind == "plain" and not plain_sql_is_safe(restored_path):
            log("Копия содержит команду смены или создания базы. Проверка остановлена, файл не удалён.")
            return 1
        temp_name = new_temp_name()
        assert_temp_name(temp_name, settings["dbname"])
        maintenance = "postgres"
        try:
            admin = connect(settings, maintenance)
        except psycopg2.Error:
            maintenance = "template1"
            admin = connect(settings, maintenance)
        if admin.info.dbname == settings["dbname"]:
            raise RuntimeError("refusing to use the working database for maintenance")
        mode = _create_database(admin, settings, temp_name)
        pgpass = write_pgpass(settings)
        env = os.environ.copy()
        env["PGPASSFILE"] = str(pgpass)
        if settings["password"]:
            env["PGPASSWORD"] = settings["password"]
        detail = restore_dump(kind, restored_path, settings, temp_name, env, admin, mode)
        if detail:
            log("Копия не развернулась. Файл не удалён. " + detail[-500:])
            write_restore_check(backup_dir, ok=False, dump_name=dump.name, result="Копия не развернулась")
            return 1
        live = connect(settings, settings["dbname"], read_only=True)
        try:
            live_counts = table_counts(live)
        finally:
            live.close()
        restored = connect(settings, temp_name, read_only=True)
        try:
            restored_counts = table_counts(restored)
        finally:
            restored.close()
        errors, lines = compare_counts(live_counts, restored_counts)
        for line in lines:
            log(line)
        if errors:
            log("Проверка копии не пройдена: " + "; ".join(errors) + ". Файл не удалён.")
            write_restore_check(backup_dir, ok=False, dump_name=dump.name, result="Проверка копии не пройдена")
            return 1
        if admin is not None and temp_name:
            drop_temp(admin, temp_name, settings["dbname"])
            temp_name = None
        log("Проверка копии пройдена. Временная база удалена, файл копии сохранён.")
        write_restore_check(backup_dir, ok=True, dump_name=dump.name, result="Проверка копии пройдена")
        return 0
    finally:
        if admin is not None and temp_name:
            try:
                drop_temp(admin, temp_name, settings["dbname"])
            except Exception as exc:
                log("Временную базу не удалось удалить: " + exc.__class__.__name__)
        if admin is not None:
            admin.close()
        if pgpass is not None:
            pgpass.unlink(missing_ok=True)
        if extracted is not None and extracted != dump:
            extracted.unlink(missing_ok=True)


def main():
    try:
        return run()
    except Exception as exc:
        log("Проверка копии остановилась: " + exc.__class__.__name__)
        return 1


if __name__ == "__main__":
    sys.exit(main())
