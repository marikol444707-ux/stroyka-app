import importlib.util
import os
import shutil
import socket
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("canonical_nginx", ROOT / "scripts" / "canonical_nginx.py")
nginx = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(nginx)

CERT = "/etc/nginx/certs/fullchain.pem"
KEY = "/etc/nginx/certs/privkey.pem"


def plan(source, acme_root="/var/www/html"):
    return nginx.plan_text(source.replace("__CERT__", CERT).replace("__KEY__", KEY), acme_root)


class PlannerTests(unittest.TestCase):
    def test_default_server_stays_and_names_redirect(self):
        result = plan(nginx.FIXTURE_DEFAULT_500)
        self.assertFalse(result.blocked, result.notes)
        self.assertTrue(result.changed)
        self.assertEqual(result.updated.count("default_server"), 1)
        self.assertIn("return 500;", result.updated)
        self.assertEqual(result.updated.count("server_name stroyka26.pro www.stroyka26.pro;"), 1)
        apex = result.updated.split("# stroyka-canonical-http", 1)[0]
        self.assertIn("server_name stroyka26.pro;", apex)
        self.assertNotIn("www.stroyka26.pro", apex)
        self.assertIn("server_name www.stroyka26.pro;", result.updated)
        self.assertEqual(result.updated.count("return 301 https://stroyka26.pro$request_uri;"), 2)
        self.assertIn("location = /health", result.updated)
        self.assertIn("location = /yandex_bf1e930f40c739ae.html", result.updated)
        self.assertIn("proxy_pass http://127.0.0.1:8001;", result.updated)
        self.assertIn("location ^~ /.well-known/acme-challenge/", result.updated)
        self.assertNotIn("listen 443 ssl http2 default_server", result.updated)
        again = nginx.plan_text(result.updated)
        self.assertFalse(again.changed)
        self.assertFalse(again.blocked)
        self.assertEqual(again.updated, result.updated)

    def test_certbot_host_redirect_becomes_canonical_and_keeps_acme_root(self):
        result = plan(nginx.FIXTURE_CERTBOT)
        self.assertFalse(result.blocked, result.notes)
        self.assertNotIn("$host", result.updated)
        self.assertIn("root /var/www/certbot;", result.updated)
        self.assertIn("listen [::]:80;", result.updated)
        self.assertIn("server_name www.stroyka26.pro;", result.updated)
        self.assertEqual(result.updated.count("default_server"), 0)
        again = nginx.plan_text(result.updated)
        self.assertEqual(again.updated, result.updated)

    def test_ssl_include_is_copied_onto_the_www_redirect(self):
        source = nginx.FIXTURE_DEFAULT_500.replace(
            "ssl_certificate_key __KEY__;",
            "ssl_certificate_key __KEY__;\n    include /etc/letsencrypt/options-ssl-nginx.conf;",
        )
        result = plan(source)
        self.assertIn("include /etc/letsencrypt/options-ssl-nginx.conf;", result.updated)
        www = result.updated.split("# stroyka-canonical-www", 1)[1]
        self.assertIn("include /etc/letsencrypt/options-ssl-nginx.conf;", www)
        apex = result.updated.split("# stroyka-canonical-www", 1)[0]
        self.assertIn("location = /health", apex)

    def test_foreign_port_80_name_is_not_rewritten(self):
        source = """
        server {
            listen 80;
            server_name stroyka26.pro example.com;
            location / { proxy_pass http://127.0.0.1:8001; }
        }
        server {
            listen 443 ssl http2;
            server_name stroyka26.pro;
            ssl_certificate __CERT__;
            ssl_certificate_key __KEY__;
            location / { root /var/www/stroyka-app/build; }
        }
        """
        result = plan(textwrap.dedent(source))
        self.assertFalse(result.blocked, result.notes)
        self.assertIn("server_name stroyka26.pro example.com;", result.updated)
        self.assertIn("proxy_pass http://127.0.0.1:8001;", result.updated)
        self.assertIn("server_name www.stroyka26.pro;", result.updated)
        self.assertNotIn("server_name stroyka26.pro www.stroyka26.pro;", result.updated)
        self.assertTrue(any("другими сайтами" in note for note in result.notes))

    def test_two_apex_servers_are_left_untouched(self):
        source = nginx.FIXTURE_DEFAULT_500 + nginx.FIXTURE_DEFAULT_500
        result = plan(source)
        self.assertTrue(result.blocked)
        self.assertEqual(result.updated, source.replace("__CERT__", CERT).replace("__KEY__", KEY))

    def test_missing_certificate_does_not_invent_a_www_server(self):
        source = """
        server {
            listen 80;
            server_name _;
            return 500;
        }
        server {
            listen 443 ssl;
            server_name stroyka26.pro www.stroyka26.pro;
            location / { return 200; }
        }
        """
        result = plan(textwrap.dedent(source))
        self.assertFalse(result.blocked, result.notes)
        self.assertNotIn("server_name www.stroyka26.pro;", result.updated)
        self.assertIn("server_name stroyka26.pro www.stroyka26.pro;", result.updated)
        self.assertTrue(any("сертификат" in note for note in result.notes))
        self.assertIn("return 301 https://stroyka26.pro$request_uri;", result.updated)

    def test_sanitize_hides_bearer_and_keeps_certificate_path(self):
        source = nginx.FIXTURE_DEFAULT_500.replace(
            "proxy_pass http://127.0.0.1:8001;",
            'proxy_pass http://127.0.0.1:8001;\n        proxy_set_header Authorization "Bearer keep-me-secret";',
        )
        result = plan(source)
        self.assertIn("keep-me-secret", result.updated)
        excerpt = nginx.relevant_excerpt(result.original.replace("__CERT__", CERT).replace("__KEY__", KEY) if False else result.updated)
        self.assertNotIn("keep-me-secret", excerpt)
        self.assertIn("ssl_certificate_key /etc/nginx/certs/privkey.pem;", excerpt)
        self.assertIn("[скрыто]", excerpt)

    def test_health_answer_must_stay_json(self):
        before = (True, (200, "", '{"ok": true}'))
        self.assertTrue(nginx._same_answer(before, before, '"ok"'))
        self.assertFalse(nginx._same_answer(before, (True, (200, "", "<html>index</html>")), '"ok"'))
        self.assertFalse(nginx._same_answer(before, (True, (301, "https://stroyka26.pro/health", "")), '"ok"'))

    def test_location_target_includes_path_and_query(self):
        self.assertTrue(nginx.location_is_canonical("https://stroyka26.pro/pricing?plan=1", "/pricing?plan=1"))
        self.assertFalse(nginx.location_is_canonical("https://www.stroyka26.pro/", "/"))
        self.assertFalse(nginx.location_is_canonical("https://stroyka26.pro.evil/", "/"))


class ApplyTests(unittest.TestCase):
    def test_failed_nginx_check_restores_the_file_and_does_not_reload(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            config = root / "site"
            original = plan(nginx.FIXTURE_DEFAULT_500).original
            config.write_text(original, encoding="utf-8")
            calls = []

            class Commands:
                def test(self):
                    calls.append("test")
                    if calls.count("test") == 1:
                        return 1, "nginx: [emerg] bad"
                    return 0, "ok"

                def reload(self):
                    calls.append("reload")
                    return 0, ""

            status = nginx.apply_file(
                config, "/var/www/html", Commands(), root / "state",
                probe_after=lambda _plan: (True, ""), reachability=True,
            )
            self.assertEqual(status, 2)
            self.assertEqual(config.read_text(encoding="utf-8"), original)
            self.assertEqual(calls, ["test", "test"])
            self.assertIn("stroyka26.pro www.stroyka26.pro", (root / "state" / "previous.conf").read_text(encoding="utf-8"))

    def test_failed_probe_reloads_the_previous_file(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            config = root / "site"
            original = plan(nginx.FIXTURE_DEFAULT_500).original
            config.write_text(original, encoding="utf-8")
            calls = []

            class Commands:
                def test(self):
                    calls.append("test")
                    return 0, "ok"

                def reload(self):
                    calls.append("reload")
                    return 0, ""

            status = nginx.apply_file(
                config, "/var/www/html", Commands(), root / "state",
                probe_after=lambda _plan: (False, "https www -> 200"), reachability=True,
            )
            self.assertEqual(status, 2)
            self.assertEqual(config.read_text(encoding="utf-8"), original)
            self.assertEqual(calls, ["test", "reload", "test", "reload"])

    def test_unreachable_nginx_does_not_write(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            config = root / "site"
            original = plan(nginx.FIXTURE_DEFAULT_500).original
            config.write_text(original, encoding="utf-8")

            class Commands:
                def test(self):
                    raise AssertionError("nginx -t")

                def reload(self):
                    raise AssertionError("reload")

            status = nginx.apply_file(
                config, "/var/www/html", Commands(), root / "state", reachability=False,
            )
            self.assertEqual(status, 2)
            self.assertEqual(config.read_text(encoding="utf-8"), original)

    def test_second_apply_does_not_reload(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            config = root / "site"
            config.write_text(plan(nginx.FIXTURE_DEFAULT_500).updated, encoding="utf-8")
            calls = []

            class Commands:
                def test(self):
                    calls.append("test")
                    return 0, ""

                def reload(self):
                    calls.append("reload")
                    return 0, ""

            status = nginx.apply_file(
                config, "/var/www/html", Commands(), root / "state", reachability=True,
            )
            self.assertEqual(status, 0)
            self.assertEqual(calls, [])


class NginxBinaryTests(unittest.TestCase):
    def test_planned_config_passes_nginx_and_routes(self):
        binary = shutil.which("nginx")
        if binary is None:
            self.skipTest("nginx is not installed")
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            web = root / "web"
            acme = web / ".well-known" / "acme-challenge"
            acme.mkdir(parents=True)
            (acme / "token").write_text("ok", encoding="utf-8")
            (web / "yandex_bf1e930f40c739ae.html").write_text(
                "Verification: bf1e930f40c739ae\n", encoding="utf-8"
            )
            cert = root / "fullchain.pem"
            key = root / "privkey.pem"
            subprocess.check_call(
                [
                    "openssl", "req", "-x509", "-nodes", "-newkey", "rsa:2048",
                    "-keyout", str(key), "-out", str(cert), "-days", "2",
                    "-subj", "/CN=stroyka26.pro",
                ],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            source = nginx.FIXTURE_DEFAULT_500.replace("/var/www/stroyka-app/build", str(web))
            source = source.replace(
                "proxy_pass http://127.0.0.1:8001;",
                "default_type application/json; return 200 '{\"ok\":true}';",
            )
            prepared = source.replace("__CERT__", str(cert)).replace("__KEY__", str(key))
            result = nginx.plan_text(prepared, str(web))
            self.assertFalse(result.blocked, result.notes)
            http_port = _free_port()
            https_port = _free_port()
            servers = result.updated
            servers = servers.replace("listen 80 default_server;", "listen 127.0.0.1:%d default_server;" % http_port)
            servers = servers.replace("listen 443 ssl http2;", "listen 127.0.0.1:%d ssl http2;" % https_port)
            servers = servers.replace("listen 80;", "listen 127.0.0.1:%d;" % http_port)
            for name in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi"):
                (root / name).mkdir()
            conf = root / "nginx.conf"
            conf.write_text(
                nginx.wrap_nginx(servers, str(root / "error.log"), str(root / "nginx.pid"), str(root)),
                encoding="utf-8",
            )
            checked = subprocess.run([binary, "-t", "-c", str(conf)], capture_output=True, text=True, check=False)
            self.assertEqual(checked.returncode, 0, checked.stderr)
            process = subprocess.Popen(
                [binary, "-c", str(conf)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
            )
            try:
                self.assertTrue(_wait_port(http_port), (root / "error.log").read_text(encoding="utf-8", errors="replace"))
                self.assertEqual(_status(http_port, "stroyka26.pro", "/"), (301, "https://stroyka26.pro/"))
                self.assertEqual(
                    _status(http_port, "www.stroyka26.pro", "/pricing?plan=1"),
                    (301, "https://stroyka26.pro/pricing?plan=1"),
                )
                self.assertEqual(_status(http_port, "example.com", "/"), (500, ""))
                acme_status, _location, body = _fetch(http_port, "stroyka26.pro", "/.well-known/acme-challenge/token", False)
                self.assertEqual(acme_status, 200)
                self.assertEqual(body, "ok")
                self.assertEqual(
                    _status(https_port, "www.stroyka26.pro", "/", True),
                    (301, "https://stroyka26.pro/"),
                )
                health_status, health_location, health_body = _fetch(https_port, "stroyka26.pro", "/health", True)
                self.assertEqual(health_status, 200, health_location)
                self.assertIn('"ok":true', health_body)
                yandex_status, _location, yandex_body = _fetch(
                    https_port, "stroyka26.pro", "/yandex_bf1e930f40c739ae.html", True
                )
                self.assertEqual(yandex_status, 200)
                self.assertIn("bf1e930f40c739ae", yandex_body)
            finally:
                process.terminate()
                process.wait(timeout=10)


def _free_port():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


def _wait_port(port):
    for _ in range(50):
        try:
            with socket.create_connection(("127.0.0.1", port), 0.1):
                return True
        except OSError:
            import time
            time.sleep(0.05)
    return False


def _fetch(port, host, path, https=False):
    if https:
        status, location, body = nginx._request("127.0.0.1", port, host, path, True, host)
        return status, location, body
    status, location, body = nginx._request("127.0.0.1", port, host, path, False, host)
    return status, location, body


def _status(port, host, path, https=False):
    status, location, _body = _fetch(port, host, path, https)
    return status, location


class DeployHookTests(unittest.TestCase):
    def test_deploy_installs_backup_timer_and_nginx_without_failing_closed(self):
        text = (ROOT / "deploy.sh").read_text(encoding="utf-8")
        self.assertIn("scripts/install-backup-verify.sh", text)
        self.assertIn("scripts/canonical_nginx.py", text)
        self.assertIn('nginx_status', text)
        self.assertLess(text.index("prod-smoke-check.sh"), text.index("canonical_nginx.py"))


if __name__ == "__main__":
    unittest.main()
