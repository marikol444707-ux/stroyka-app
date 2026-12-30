import json
import unittest
from unittest.mock import Mock, patch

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

    def test_company_pricelist_preserves_kopecks_in_prompt_and_draft(self):
        self.cursor.fetchall.return_value = [(1, "Штукатурка", "м²", 137.35, "Отделка")]
        self.generate.return_value = sample(priceWork=137)
        result = self.endpoint({"description": "Ремонт", "pricelistId": 15},
                               _current_user={"id": 14, "companyId": 7, "role": "сметчик"})
        self.assertEqual(self.cursor.execute.call_args_list[0].args[1], (15, 7))
        self.assertIn("137.35₽", self.generate.call_args.kwargs["input_text"])
        self.assertEqual(result["sections"][0]["items"][0]["priceWork"], 137.35)
        saved = json.loads(self.cursor.execute.call_args.args[1][5])
        self.assertEqual(saved, result["sections"])
        self.assertEqual(result["status"], "Черновик")

    def test_material_uses_exact_unit_and_never_chooses_between_conflicting_rates(self):
        item = {"name": "Клей", "unit": "кг", "price": 28.95}
        raw = sample(name="Клей", unit="кг", itemType="material", priceMaterial=30, priceWork=0)
        for prices, expected in [([item], 28.95), ([dict(item, unit="т")], 30),
                                 ([item, dict(item, price=48), item], 30)]:
            row = parse_draft(raw, "План", prices)[1][0]["items"][0]
            self.assertEqual((row["priceMaterial"], row["priceWork"]), (expected, 0))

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

    def test_pdf_returns_checked_preview_without_insert(self):
        self.cursor.fetchone.return_value = None
        self.generate.return_value = sample()
        source = 'Штукатурка 2,5 м²'
        with patch('backend.features.project_access.service.resolve_project_parent',
                   return_value={'id': 5, 'companyId': 7, 'name': 'Проект'}) as resolve:
            result = self.endpoint({'sourceText': source, 'projectId': 5, 'status': 'Активная'},
                                   _current_user={'id': 14, 'companyId': 7, 'role': 'сметчик'})
        resolve.assert_called_once()
        self.assertTrue(result['previewOnly'])
        self.assertNotIn('id', result)
        self.assertEqual((result['status'], result['projectId'], result['companyId']), ('Черновик', 5, 7))
        self.assertEqual(result['sections'][0]['items'][0]['quantity'], 2.5)
        self.assertIn(source, self.generate.call_args.kwargs['input_text'])
        self.assertNotIn('прикинь', self.generate.call_args.kwargs['input_text'])
        self.assertTrue(all(c.args[0].startswith('SELECT') for c in self.cursor.execute.call_args_list))
        self.db.commit.assert_not_called()
        self.db.close.assert_called_once()

    def test_document_errors_never_fall_back_to_description_or_call_ai(self):
        for text, project in [(None, 1), (' ', 1), ('a'*30001, 1), ('a', None)]:
            with self.assertRaises(HTTPException) as exc:
                self.endpoint({'sourceText': text, 'projectId': project, 'description': 'Ремонт'})
            self.assertEqual(exc.exception.status_code, 400)
        with patch('backend.features.project_access.service.resolve_project_parent', side_effect=HTTPException(403)):
            with self.assertRaises(HTTPException) as exc:
                self.endpoint({'sourceText': 'Работы', 'projectId': 12},
                              _current_user={'id': 14, 'companyId': 7, 'role': 'сметчик'})
            self.assertEqual(exc.exception.status_code, 403)
        self.generate.assert_not_called()
        self.db.commit.assert_not_called()
