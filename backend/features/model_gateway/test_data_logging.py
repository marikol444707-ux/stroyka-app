import ast
import unittest
from pathlib import Path


GATEWAY_ROOT = Path(__file__).resolve().parent
HEADER = "x-data-logging-enabled"
YANDEX_HOSTS = ("ai.api.cloud.yandex.net", "llm.api.cloud.yandex.net")


def _call_name(node):
    func = node.func
    if isinstance(func, ast.Name):
        return func.id
    if isinstance(func, ast.Attribute):
        return func.attr
    return ""


def _dict_disables_logging(node):
    if not isinstance(node, ast.Dict):
        return False
    for key, value in zip(node.keys, node.values):
        if not isinstance(key, ast.Constant) or key.value != HEADER:
            continue
        if isinstance(value, ast.Constant) and str(value.value).lower() == "false":
            return True
    return False


def _call_disables_logging(node):
    for keyword in node.keywords:
        if keyword.arg in {"default_headers", "headers"} and _dict_disables_logging(keyword.value):
            return True
    return False


class YandexDataLoggingTest(unittest.TestCase):
    def test_every_gateway_client_disables_provider_logging(self):
        failures = []
        for path in sorted(GATEWAY_ROOT.glob("*.py")):
            if path.name.startswith("test_"):
                continue
            source = path.read_text(encoding="utf-8")
            builds_client = (
                "client_factory(" in source
                or "OpenAI(" in source
                or "urllib.request.Request(" in source
            )
            if builds_client and any(host in source for host in YANDEX_HOSTS):
                if HEADER not in source or "false" not in source:
                    failures.append(path.name + " calls Yandex without x-data-logging-enabled=false")
            tree = ast.parse(source, filename=str(path))
            for node in ast.walk(tree):
                if not isinstance(node, ast.Call):
                    continue
                if _call_name(node) not in {"client_factory", "OpenAI", "Request"}:
                    continue
                if _call_name(node) == "Request" and HEADER not in source:
                    continue
                if not _call_disables_logging(node):
                    failures.append(f"{path.name}:{node.lineno} {_call_name(node)} has no logging header")
        self.assertEqual(failures, [])


if __name__ == "__main__":
    unittest.main()
