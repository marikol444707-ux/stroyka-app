import unittest
from collections import defaultdict
from contextlib import nullcontext
from unittest.mock import Mock, MagicMock

from ..hidden_works.routes import _act_draft
from ..material_norm_suggestions.routes import _norm_work_candidate
from ..pricelists.generate_routes import register_pricelist_generation_module
from ..tb_journal.ai_routes import register_tb_journal_module
from .routes import register_work_journal_write_module


def endpoint(register, suffix, **overrides):
    app = Mock()
    deps = defaultdict(MagicMock, get_current_user=lambda: {}, **overrides)
    register(app, deps)
    return next(route.endpoint for route in app.include_router.call_args.args[0].routes if route.path.endswith(suffix))


class DraftTests(unittest.TestCase):
    def test_journal_preview_rechecks_record_without_writing(self):
        db = MagicMock()
        cur = db.return_value.cursor.return_value
        cur.fetchone.return_value = {"description":"Монтаж", "project":"Дом"}
        resolve = Mock(return_value=({"role":"директор"}, {"name":"Дом"}, {"company_id":7}))
        preview = endpoint(register_work_journal_write_module, "/ai-prefill", get_db=db, WorkJournalModel=dict,
                           _resolve_work_journal_mutation=resolve, WORKER_EXECUTION_ROLES=[], PACKAGE_LIMIT_ROLES=[],
                           generate_work_journal_prefill=lambda *args: ('{"normatives":"Черновик"}', None))
        result = preview(1, _current_user={}, preview=True)
        self.assertEqual(result["normatives"], "Черновик")
        self.assertEqual([call.args[3] for call in resolve.call_args_list], ["read","update"])
        db.return_value.commit.assert_not_called()
        self.assertEqual(cur.execute.call_count, 2)
        self.assertTrue(all(call.args[0].strip().startswith("SELECT") for call in cur.execute.call_args_list))

    def test_no_decision_without_inspection(self):
        norms, draft = _act_draft({"normatives":" , СП 1, , ГОСТ 2, ", "conclusion":"Дефекты не выявлены"})
        self.assertEqual(norms, "СП 1, ГОСТ 2")
        self.assertNotIn("дефекты не выявлены", draft.lower())

    def test_material_is_not_a_work(self):
        self.assertFalse(_norm_work_candidate("Цемент ПЦ 500", "Песок"))
        self.assertFalse(_norm_work_candidate("Клей", " клей "))
        self.assertFalse(_norm_work_candidate("Труба", item_type="material"))
        self.assertTrue(_norm_work_candidate("Устройство цементной стяжки", "Цемент ПЦ 500"))
        self.assertTrue(_norm_work_candidate("Прокладка кабеля", "Кабель"))

    def test_user_pricelist_title_precedes_generated_title(self):
        generate = endpoint(register_pricelist_generation_module, "/ai-generate-pricelist",
                            PRICELIST_MANAGE_ROLES=[], require_roles=lambda *args: lambda: {},
                            generate_yandex_text=lambda **kwargs: '{"name":"Модель","items":[{"name":"Работа"}]}')
        for name, expected in [(" Фасад ", "Фасад"), ("", "Модель")]:
            result = generate({"description":"Тест","name":name}, {"companyId":7})
            self.assertEqual(result["name"], expected)

    def test_instruction_includes_program(self):
        scope = Mock()
        scope.transaction.return_value = nullcontext((Mock(),[{}]))
        scope.parent.return_value = {"name":"Дом"}
        model = Mock(return_value="Черновик")
        generate = endpoint(register_tb_journal_module, "/ai-generate", project_record_scope=scope,
                            generate_yandex_text=model)
        generate({"workContext":"Тема из формы"}, current_user={})
        self.assertIn("Тема из формы", model.call_args.kwargs["input_text"])
