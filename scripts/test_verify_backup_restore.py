import importlib.util
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import psycopg2


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "verify_backup_restore", ROOT / "scripts" / "verify_backup_restore.py"
)
verify = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(verify)

SECRET = "backup-verify-secret-value"
ROLE = "stroyka_bakecheck_login"


def load_ok():
    try:
        connection = psycopg2.connect(
            host="127.0.0.1", port=5432, user="postgres", password="postgres",
            dbname="postgres", connect_timeout=3,
        )
    except Exception as exc:
        if os.environ.get("CI"):
            raise
        raise unittest.SkipTest("local Postgres is not reachable: " + exc.__class__.__name__)
    connection.close()


class GuardTests(unittest.TestCase):
    def test_temp_name_cannot_be_the_working_database(self):
        with self.assertRaises(RuntimeError):
            verify.assert_temp_name("stroyka", "stroyka")
        with self.assertRaises(RuntimeError):
            verify.assert_temp_name("stroyka_bakecheck_short", "stroyka")
        verify.assert_temp_name("stroyka_bakecheck_abc123def456", "stroyka")

    def test_restore_command_names_only_the_temporary_database(self):
        settings = {"host": "127.0.0.1", "port": "5432", "user": "reader", "dbname": "stroyka"}
        command = verify.restore_command(
            "custom", "/tmp/copy.dump", settings, "stroyka_bakecheck_abc123def456"
        )
        self.assertIn("--dbname", command)
        self.assertEqual(command[command.index("--dbname") + 1], "stroyka_bakecheck_abc123def456")
        self.assertNotIn("stroyka", [command[command.index("--dbname") + 1]])
        with self.assertRaises(RuntimeError):
            verify.restore_command("plain", "/tmp/copy.sql", settings, "stroyka")

    def test_space_and_dump_choice(self):
        self.assertFalse(verify.enough_space(1000, 1000))
        self.assertTrue(verify.enough_space(64 * 1024 * 1024 + 20, 8))
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            old = folder / "old.sql"
            new = folder / "new.dump"
            note = folder / "readme.conf"
            old.write_text("select 1;\n", encoding="utf-8")
            new.write_bytes(b"PGDMP")
            note.write_text("limit_req;\n", encoding="utf-8")
            os.utime(old, (1, 1))
            os.utime(new, (2, 2))
            self.assertEqual(verify.newest_dump(folder), new)

    def test_session_setting_is_removed_only_from_the_script_header(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = Path(temporary) / "in.sql"
            target = Path(temporary) / "out.sql"
            source.write_bytes(
                b"SET transaction_timeout = 0;\n"
                b"CREATE TABLE companies (note text);\n"
                b"COPY companies (note) FROM stdin;\n"
                b"SET transaction_timeout = 0;\n"
                b"\\.\n"
            )
            self.assertTrue(verify.strip_session_setting(source, target, "transaction_timeout"))
            text = target.read_text(encoding="utf-8")
            self.assertNotIn("SET transaction_timeout", text.split("CREATE", 1)[0])
            self.assertIn("SET transaction_timeout = 0;\n\\.\n", text)
            self.assertEqual(verify.unrecognized_parameter(
                'ERROR:  unrecognized configuration parameter "transaction_timeout"'
            ), "transaction_timeout")
            self.assertEqual(verify.unrecognized_parameter("password authentication failed"), "")

    def test_plain_sql_that_switches_database_is_refused(self):
        with tempfile.TemporaryDirectory() as temporary:
            dump = Path(temporary) / "switch.sql"
            dump.write_text("\\connect stroyka\nSELECT 1;\n", encoding="utf-8")
            self.assertFalse(verify.plain_sql_is_safe(dump))

    def test_log_redacts_the_database_password(self):
        previous = os.environ.get("DB_PASSWORD")
        os.environ["DB_PASSWORD"] = SECRET
        try:
            with tempfile.TemporaryDirectory() as temporary:
                folder = Path(temporary)
                os.environ["BACKUP_DIR"] = str(folder)
                os.environ["STROYKA_DEPLOY_LOCK_FILE"] = str(folder / "deploy.lock")
                os.environ["STROYKA_BACKUP_VERIFY_LOCK"] = str(folder / "verify.lock")
                held = open(folder / "deploy.lock", "a", encoding="utf-8")
                import fcntl
                fcntl.flock(held.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                try:
                    from io import StringIO
                    import contextlib
                    buffer = StringIO()
                    with contextlib.redirect_stdout(buffer):
                        status = verify.run()
                    text = buffer.getvalue()
                finally:
                    held.close()
                self.assertEqual(status, 0)
                self.assertNotIn(SECRET, text)
                self.assertIn("выкладка", text)
        finally:
            if previous is None:
                os.environ.pop("DB_PASSWORD", None)
            else:
                os.environ["DB_PASSWORD"] = previous


class InstallerTests(unittest.TestCase):
    def test_installer_refuses_a_normal_user_and_is_idempotent(self):
        script = str(ROOT / "scripts" / "install-backup-verify.sh")
        shellcheck = shutil.which("shellcheck")
        if shellcheck is not None:
            checked = subprocess.run(
                [shellcheck, script, str(ROOT / "scripts" / "check-canonical-nginx.sh")],
                check=False, capture_output=True, text=True,
            )
            self.assertEqual(checked.returncode, 0, checked.stdout + checked.stderr)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            log = root / "systemctl.log"
            fake_id = root / "id"
            fake_id.write_text(
                "#!/bin/bash\nif [[ \"${1:-}\" == \"-u\" ]]; then printf '1000\\n'; exit 0; fi\nexit 1\n",
                encoding="utf-8",
            )
            fake_id.chmod(0o755)
            fake = root / "systemctl"
            fake.write_text("#!/bin/bash\nprintf '%s\\n' \"$*\" >> \"$SYSTEMCTL_LOG\"\nexit 0\n", encoding="utf-8")
            fake.chmod(0o755)
            env = os.environ.copy()
            env.pop("STROYKA_INSTALL_PREFIX", None)
            env.update({"PATH": str(root) + os.pathsep + env["PATH"], "SYSTEMCTL_LOG": str(log)})
            refused = subprocess.run(["bash", script], check=False, capture_output=True, text=True, env=env)
            self.assertEqual(refused.returncode, 1, refused.stdout + refused.stderr)
            self.assertIn("root", refused.stderr)
            env["STROYKA_INSTALL_PREFIX"] = str(root / "prefix")
            first = subprocess.run(["bash", script], check=False, capture_output=True, text=True, env=env)
            self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
            unit = root / "prefix" / "etc" / "systemd" / "system" / "stroyka-backup-verify.service"
            timer = root / "prefix" / "etc" / "systemd" / "system" / "stroyka-backup-verify.timer"
            self.assertEqual(unit.read_text(encoding="utf-8"), (ROOT / "deploy" / "systemd" / "stroyka-backup-verify.service").read_text(encoding="utf-8"))
            self.assertIn("OnCalendar=*-*-* 03:40:00", timer.read_text(encoding="utf-8"))
            self.assertIn("Persistent=false", timer.read_text(encoding="utf-8"))
            self.assertNotIn(SECRET, first.stdout)
            recorded = log.read_text(encoding="utf-8")
            self.assertIn("daemon-reload", recorded)
            self.assertIn("enable --now stroyka-backup-verify.timer", recorded)
            second = subprocess.run(["bash", script], check=False, capture_output=True, text=True, env=env)
            self.assertEqual(second.returncode, 0, second.stdout + second.stderr)
            removed = subprocess.run(["bash", script, "--uninstall"], check=False, capture_output=True, text=True, env=env)
            self.assertEqual(removed.returncode, 0, removed.stdout + removed.stderr)
            self.assertFalse(unit.exists())
            self.assertFalse(timer.exists())
        analyze = shutil.which("systemd-analyze")
        if analyze is not None:
            verified = subprocess.run(
                [
                    analyze, "verify",
                    str(ROOT / "deploy" / "systemd" / "stroyka-backup-verify.service"),
                    str(ROOT / "deploy" / "systemd" / "stroyka-backup-verify.timer"),
                ],
                check=False, capture_output=True, text=True,
            )
            self.assertEqual(verified.returncode, 0, verified.stdout + verified.stderr)


class RestoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_ok()
        if shutil.which("pg_dump") is None or shutil.which("pg_restore") is None:
            raise unittest.SkipTest("pg_dump is not installed")
        cls.admin = psycopg2.connect(
            host="127.0.0.1", port=5432, user="postgres", password="postgres", dbname="postgres"
        )
        cls.admin.autocommit = True
        with cls.admin.cursor() as cursor:
            cursor.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (ROLE,))
            if cursor.fetchone() is None:
                cursor.execute("CREATE ROLE " + ROLE + " LOGIN PASSWORD %s CREATEDB", (SECRET,))
            else:
                cursor.execute("ALTER ROLE " + ROLE + " WITH LOGIN PASSWORD %s CREATEDB", (SECRET,))

    @classmethod
    def tearDownClass(cls):
        if not getattr(cls, "admin", None):
            return
        with cls.admin.cursor() as cursor:
            cursor.execute(
                "SELECT datname FROM pg_database WHERE datname LIKE 'stroyka_bakecheck_%' "
                "OR datname = 'stroyka_backup_verify_src'"
            )
            names = [row[0] for row in cursor.fetchall()]
            for name in names:
                cursor.execute("DROP DATABASE IF EXISTS " + name)
            cursor.execute("DROP ROLE IF EXISTS " + ROLE)
        cls.admin.close()

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.folder = Path(self.temporary.name)
        self._previous = {key: os.environ.get(key) for key in (
            "DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME",
            "BACKUP_DIR", "STROYKA_DEPLOY_LOCK_FILE", "STROYKA_BACKUP_VERIFY_LOCK", "STROYKA_ENV_FILE",
        )}
        os.environ["STROYKA_ENV_FILE"] = str(self.folder / "missing.env")
        os.environ["DB_HOST"] = "127.0.0.1"
        os.environ["DB_PORT"] = "5432"
        os.environ["DB_USER"] = ROLE
        os.environ["DB_PASSWORD"] = SECRET
        os.environ["DB_NAME"] = "stroyka_backup_verify_src"
        os.environ["BACKUP_DIR"] = str(self.folder)
        os.environ["STROYKA_DEPLOY_LOCK_FILE"] = str(self.folder / "deploy.lock")
        os.environ["STROYKA_BACKUP_VERIFY_LOCK"] = str(self.folder / "verify.lock")
        self._use_matching_client()
        with self.admin.cursor() as cursor:
            cursor.execute("DROP DATABASE IF EXISTS stroyka_backup_verify_src")
            cursor.execute("CREATE DATABASE stroyka_backup_verify_src OWNER " + ROLE)
        self.source = psycopg2.connect(
            host="127.0.0.1", port=5432, user=ROLE, password=SECRET, dbname="stroyka_backup_verify_src"
        )
        self.source.autocommit = True

    def tearDown(self):
        self.source.close()
        with self.admin.cursor() as cursor:
            cursor.execute(
                "SELECT datname FROM pg_database WHERE datname LIKE 'stroyka_bakecheck_%' "
                "OR datname = 'stroyka_backup_verify_src'"
            )
            for (name,) in cursor.fetchall():
                cursor.execute("DROP DATABASE IF EXISTS " + name)
        for key, value in self._previous.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        if getattr(self, "_previous_path", None) is not None:
            os.environ["PATH"] = self._previous_path
        self.temporary.cleanup()

    def test_custom_and_gzip_dumps_restore_without_touching_the_working_database(self):
        self._prepare_source()
        before_oid = self._database_oid()
        custom = self.folder / "night.dump"
        self._dump(custom, "custom")
        with self.source.cursor() as cursor:
            cursor.execute("INSERT INTO companies (id) VALUES (3)")
            cursor.execute("DROP TABLE only_in_dump")
        output = self._run()
        self.assertEqual(output["status"], 0, output["text"])
        self.assertNotIn(SECRET, output["text"])
        self.assertIn("Проверка копии пройдена", output["text"])
        self.assertIn("companies: в копии 2, в рабочей 3", output["text"])
        self.assertEqual(self._database_oid(), before_oid)
        with self.source.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM companies")
            self.assertEqual(cursor.fetchone()[0], 3)
            cursor.execute("SELECT to_regclass('public.only_in_dump')")
            self.assertIsNone(cursor.fetchone()[0])
            cursor.execute("SELECT note FROM sentinel")
            self.assertEqual(cursor.fetchone()[0], "live")
        self.assertTrue(custom.is_file())
        self.assertEqual(self._temp_databases(), [])

        plain = self.folder / "morning.sql.gz"
        with self.source.cursor() as cursor:
            cursor.execute("DELETE FROM companies WHERE id = 3")
            cursor.execute("CREATE TABLE only_in_dump (id int)")
        self._dump(plain, "plain")
        custom.unlink()
        os.utime(plain, None)
        output = self._run()
        self.assertEqual(output["status"], 0, output["text"])
        self.assertNotIn(SECRET, output["text"])
        self.assertTrue(plain.is_file())
        self.assertEqual(self._temp_databases(), [])
        with self.source.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM companies")
            self.assertEqual(cursor.fetchone()[0], 2)

    def test_broken_dump_is_kept_and_the_working_database_stays(self):
        self._prepare_source()
        dump = self.folder / "broken.dump"
        self._dump(dump, "custom")
        dump.write_bytes(dump.read_bytes()[:24])
        before = self._database_oid()
        output = self._run()
        self.assertEqual(output["status"], 1, output["text"])
        self.assertNotIn(SECRET, output["text"])
        self.assertIn("не удалён", output["text"])
        self.assertTrue(dump.is_file())
        self.assertEqual(dump.stat().st_size, 24)
        self.assertEqual(self._database_oid(), before)
        self.assertEqual(self._temp_databases(), [])

    def test_newer_client_setting_is_skipped_and_the_dump_stays(self):
        self._prepare_source()
        before = self._database_oid()
        dump = self.folder / "newer.sql"
        dump.write_text(
            "SET transaction_timeout = 0;\n"
            "CREATE TABLE companies (id int);\n"
            "INSERT INTO companies (id) VALUES (1);\n"
            "CREATE TABLE projects (id int);\n"
            "INSERT INTO projects (id) VALUES (1);\n",
            encoding="utf-8",
        )
        original = dump.read_text(encoding="utf-8")
        output = self._run()
        self.assertEqual(output["status"], 0, output["text"])
        self.assertNotIn(SECRET, output["text"])
        self.assertIn("transaction_timeout", output["text"])
        self.assertIn("Проверка копии пройдена", output["text"])
        self.assertEqual(dump.read_text(encoding="utf-8"), original)
        self.assertEqual(self._database_oid(), before)
        self.assertEqual(self._temp_databases(), [])
        with self.source.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM companies")
            self.assertEqual(cursor.fetchone()[0], 2)
            cursor.execute("SELECT note FROM sentinel")
            self.assertEqual(cursor.fetchone()[0], "live")

    def test_dump_that_switches_database_is_not_restored(self):
        self._prepare_source()
        dump = self.folder / "switch.sql"
        dump.write_text("\\connect stroyka_backup_verify_src\nDROP TABLE companies;\n", encoding="utf-8")
        output = self._run()
        self.assertEqual(output["status"], 1, output["text"])
        self.assertNotIn(SECRET, output["text"])
        self.assertTrue(dump.is_file())
        with self.source.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM companies")
            self.assertEqual(cursor.fetchone()[0], 2)

    def _prepare_source(self):
        with self.source.cursor() as cursor:
            cursor.execute("CREATE TABLE companies (id int)")
            cursor.execute("INSERT INTO companies (id) VALUES (1), (2)")
            cursor.execute("CREATE TABLE projects (id int)")
            cursor.execute("INSERT INTO projects (id) VALUES (1)")
            cursor.execute("CREATE TABLE only_in_dump (id int)")
            cursor.execute("INSERT INTO only_in_dump (id) VALUES (9)")
            cursor.execute("CREATE TABLE sentinel (note text)")
            cursor.execute("INSERT INTO sentinel (note) VALUES ('live')")

    def _dump(self, destination, kind):
        env = os.environ.copy()
        env["PGPASSWORD"] = SECRET
        prefix = self._pg_dump_prefix()
        command = [
            *prefix, "--format", "custom" if kind == "custom" else "plain",
            "--host", "127.0.0.1", "--port", "5432", "--username", ROLE,
            "--dbname", "stroyka_backup_verify_src",
        ]
        completed = subprocess.run(command, capture_output=True, env=env, check=False)
        detail = (completed.stderr or b"").decode("utf-8", "replace")
        self.assertEqual(completed.returncode, 0, detail)
        self.assertNotIn(SECRET, detail)
        payload = completed.stdout or b""
        self.assertGreater(len(payload), 0)
        if kind == "custom":
            destination.write_bytes(payload)
        else:
            import gzip
            with gzip.open(destination, "wb") as handle:
                handle.write(payload)
        self.assertGreater(destination.stat().st_size, 0)

    def _use_matching_client(self):
        with self.admin.cursor() as cursor:
            cursor.execute("SHOW server_version_num")
            server_major = int(cursor.fetchone()[0]) // 10000
        local = subprocess.run(["pg_restore", "--version"], capture_output=True, text=True, check=False)
        match = re.search(r"(\d+)", local.stdout or "")
        if match and int(match.group(1)) == server_major:
            return
        container = self._postgres_container()
        bin_dir = self.folder / "bin"
        bin_dir.mkdir()
        wrapper = """#!/bin/bash
set -euo pipefail
tool="$(basename "$0")"
args=()
for arg in "$@"; do
  if [[ -f "$arg" ]]; then
    remote="/tmp/stroyka-ci-$(basename "$arg")-$$"
    docker cp "$arg" "$CONTAINER:$remote" >/dev/null
    args+=("$remote")
  else
    args+=("$arg")
  fi
done
exec docker exec -e PGPASSWORD "$CONTAINER" "$tool" "${args[@]}"
"""
        for tool in ("pg_dump", "pg_restore", "psql"):
            path = bin_dir / tool
            path.write_text(wrapper.replace("$CONTAINER", container), encoding="utf-8")
            path.chmod(0o755)
        self._previous_path = os.environ.get("PATH", "")
        os.environ["PATH"] = str(bin_dir) + os.pathsep + self._previous_path

    def _postgres_container(self):
        if shutil.which("docker") is None:
            self.fail("клиент базы новее сервера, а docker недоступен")
        listed = subprocess.run(
            ["docker", "ps", "--format", "{{.ID}} {{.Image}} {{.Names}}"],
            capture_output=True, text=True, check=False,
        )
        for line in (listed.stdout or "").splitlines():
            if "postgres" in line.lower():
                return line.split()[0]
        self.fail("нет запущенного контейнера PostgreSQL с подходящими программами")

    def _pg_dump_prefix(self):
        with self.admin.cursor() as cursor:
            cursor.execute("SHOW server_version_num")
            server_major = int(cursor.fetchone()[0]) // 10000
        local = subprocess.run(["pg_dump", "--version"], capture_output=True, text=True, check=False)
        match = re.search(r"(\d+)", local.stdout or "")
        if match and int(match.group(1)) == server_major:
            return ["pg_dump"]
        if shutil.which("docker") is None:
            self.fail("pg_dump is newer than the database and docker is not available")
        listed = subprocess.run(
            ["docker", "ps", "--format", "{{.ID}} {{.Image}} {{.Names}}"],
            capture_output=True, text=True, check=False,
        )
        for line in (listed.stdout or "").splitlines():
            if "postgres" not in line:
                continue
            container = line.split()[0]
            # The copy must be made by the same major version as the server.
            # A newer pg_dump writes settings the server cannot restore.
            return ["docker", "exec", "-e", "PGPASSWORD", container, "pg_dump"]
        self.fail("no running Postgres container has a matching pg_dump")

    def _run(self):
        from io import StringIO
        import contextlib
        buffer = StringIO()
        with contextlib.redirect_stdout(buffer):
            status = verify.run()
        return {"status": status, "text": buffer.getvalue()}

    def _database_oid(self):
        with self.admin.cursor() as cursor:
            cursor.execute("SELECT oid FROM pg_database WHERE datname = 'stroyka_backup_verify_src'")
            return cursor.fetchone()[0]

    def _temp_databases(self):
        with self.admin.cursor() as cursor:
            cursor.execute("SELECT datname FROM pg_database WHERE datname LIKE 'stroyka_bakecheck_%'")
            return [row[0] for row in cursor.fetchall()]


if __name__ == "__main__":
    unittest.main()
