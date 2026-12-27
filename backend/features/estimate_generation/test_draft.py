import json
import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from backend.features.estimate_generation.draft import parse_draft
from backend.features.estimate_generation.routes import register_estimate_generation_module
from backend.features.model_gateway.contract import ModelGatewayError


def sample(**changes):
    item = dict(name="Штукатурка", unit="м²", quantity="2,5", priceWork=430, priceMaterial=0)
    item.update(changes)
    return json.dumps({"sections": [{"name": "Отделка", "items": [item]}]})


class EstimateDraftTests(unittest.TestCase):
    def setUp(self):
        app = Mock()
        self.db = Mock()
        self.cursor = self.db.cursor.return_value
        self.cursor.fetchone.return_value = (52,)
        self.generate = Mock()
        register_estimate_generation_module(app, {
            "get_db": lambda: self.db, "require_roles": lambda *roles: lambda: {},
            "LEADERSHIP_ROLES": ["директор"], "PACKAGE_LIMIT_ROLES": [],
            "effective_company_actors": lambda actor, ctx: [actor],
            "_resolve_work_company_context": Mock(), "require_project_access": Mock(),
            "has_package_access": Mock(), "generate_yandex_text": self.generate,
            "YANDEX_API_KEY": "", "YANDEX_FOLDER_ID": "", "ModelGatewayError": ModelGatewayError,
        })
        self.endpoint = next(r.endpoint for r in app.include_router.call_args.args[0].routes if r.path == "/ai-generate-estimate")

    def generate_draft(self):
        return self.endpoint({"description": "Ремонт", "name": "План", "status": "Активная"},
                             _current_user={"id": 14, "companyId": 7, "role": "сметчик"})

    def test_incomplete_then_complete_writes_once(self):
        self.generate.side_effect = [sample()[:-3], "```json\n" + sample() + "\n```"]
        result = self.generate_draft()
        self.assertEqual(self.generate.call_count, 2)
        self.assertEqual(result["sections"][0]["items"][0]["quantity"], 2.5)
        self.assertEqual((result["name"], result["status"], result["companyId"]), ("План", "Черновик", 7))
        self.cursor.execute.assert_called_once()
        self.db.commit.assert_called_once()

    def test_missing_unit_rejected_without_guessing_pieces(self):
        data = json.loads(sample())
        del data["sections"][0]["items"][0]["unit"]
        with self.assertRaises(ValueError):
            parse_draft(json.dumps(data), "План")

    def test_invalid_is_never_saved(self):
        self.generate.side_effect = ['{"sections":[]}', sample(priceWork="NaN")]
        with self.assertRaises(HTTPException) as error:
            self.generate_draft()
        self.assertEqual(error.exception.status_code, 502)
        self.cursor.execute.assert_not_called()
        self.db.close.assert_called_once()

    def test_reject_bad_items_and_truncated_responses(self):
        for raw in [sample(quantity=True), sample(quantity=-1), sample(priceWork=1e309),
                    sample(priceMaterial=10), sample(name=""), sample() + sample(), sample()[:-1]]:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                parse_draft(raw, "План")
