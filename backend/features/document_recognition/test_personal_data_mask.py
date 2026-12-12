import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from backend.features.document_recognition import routes


class FakeGateway:
    def __init__(self):
        self.requests = []

    def generate(self, request):
        self.requests.append(request)
        return SimpleNamespace(output_text='{"inn":"должно быть проигнорировано","bankAccount":"000","passportData":"из модели"}')


class DocumentRecognitionPersonalDataTest(unittest.TestCase):
    def test_prompt_hides_personal_numbers_and_local_extract_keeps_them(self):
        source = (
            "Договор с Ивановым. Паспорт 45 10 123412, ИНН 770708389312, "
            "р/с 40817810099910004312. ИНН ООО 7707083893."
        )
        gateway = FakeGateway()
        with patch.object(routes, "build_yandex_model_adapter", lambda **_values: gateway):
            fields, warning = routes._ai_extract(
                source, "staff", "card", "", {}, "key", "folder",
            )
        self.assertEqual(warning, "")
        sent = json.loads(gateway.requests[0].input_text)
        self.assertNotIn("passportData", sent["requiredJsonKeys"])
        self.assertNotIn("123412", sent["documentText"])
        self.assertNotIn("770708389312", sent["documentText"])
        self.assertNotIn("40817810099910004312", sent["documentText"])
        self.assertIn("7707083893", sent["documentText"])
        self.assertNotIn("123412", gateway.requests[0].input_text)

        heuristic = routes._heuristic_extract(source)
        merged = routes._merge_fields(fields, heuristic)
        merged["passportData"] = heuristic.get("passportData") or ""
        merged["inn"] = heuristic.get("inn") or ""
        merged["bankAccount"] = heuristic.get("bankAccount") or ""
        self.assertIn("123412", merged["passportData"])
        self.assertEqual(merged["inn"], "770708389312")
        self.assertEqual(merged["bankAccount"], "40817810099910004312")
        self.assertNotIn("из модели", merged["passportData"])


if __name__ == "__main__":
    unittest.main()
