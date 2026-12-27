import unittest
from unittest.mock import Mock
from backend.features.ai_chat.routes import register_ai_chat_module
from backend.features.model_gateway.contract import ModelGatewayError, build_model_request


class ChatInstructionTests(unittest.TestCase):
    def test_supply_advice_without_company_snapshot(self):
        app = Mock()
        deps = {name: Mock() for name in (
            "get_current_user", "get_db", "_resolve_work_company_context", "effective_company_actors",
            "company_id_scope_filter", "can_see_all_company_data", "project_payment_visibility_filter",
            "visible_project_names", "generate_yandex_text",
        )}
        deps.update(FINANCE_ROLES=[], WAREHOUSE_ROLES=[], YANDEX_API_KEY="", YANDEX_FOLDER_ID="",
                    ModelGatewayError=ModelGatewayError)
        deps["generate_yandex_text"].return_value = "Не хватает 7 мешков"
        register_ai_chat_module(app, deps)
        chat = app.include_router.call_args.args[0].routes[0].endpoint
        result = chat({"skipContext": True, "messages": [{"role": "user", "content": "Нужно 12, есть 5"}]})
        values = deps["generate_yandex_text"].call_args.kwargs
        request = build_model_request(deadline_seconds=120, **{k: values[k] for k in (
            "capability", "instructions", "input_text", "temperature", "max_output_tokens")})
        self.assertEqual(request.capability, "ai_chat")
        self.assertTrue(request.instructions.strip())
        self.assertEqual(result["response"], "Не хватает 7 мешков")
        deps["get_db"].assert_not_called()
