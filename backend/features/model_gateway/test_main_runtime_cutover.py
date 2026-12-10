import ast
import unittest
from pathlib import Path

from backend.features.model_gateway.contract import ModelInputPart


MAIN_PATH = Path(__file__).parents[2] / "main.py"
INVOICE_SCAN_PATH = MAIN_PATH.parent / "features" / "invoice_scan" / "routes.py"
INVOICE_SCAN_HELPERS_PATH = MAIN_PATH.parent / "features" / "invoice_scan" / "scan_helpers.py"
DIRECTOR_PATH = MAIN_PATH.parent / "features" / "director_agent" / "routes.py"
QUALITY_PATH = MAIN_PATH.parent / "features" / "quality_journals" / "routes.py"
TB_PATH = MAIN_PATH.parent / "features" / "tb_journal" / "ai_routes.py"
HIDDEN_WORKS_PATH = MAIN_PATH.parent / "features" / "hidden_works" / "routes.py"
AI_CHAT_PATH = MAIN_PATH.parent / "features" / "ai_chat" / "routes.py"
ESTIMATE_GENERATION_PATH = MAIN_PATH.parent / "features" / "estimate_generation" / "routes.py"
PRICELIST_GENERATION_PATH = MAIN_PATH.parent / "features" / "pricelists" / "generate_routes.py"
NORM_SUGGESTIONS_PATH = MAIN_PATH.parent / "features" / "material_norm_suggestions" / "routes.py"


def _function_node(path, name):
    tree = ast.parse(Path(path).read_text(encoding="utf-8"), filename=str(path))
    return next(
        node for node in ast.walk(tree)
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == name
    )

EXPECTED = {
    "_enhance_norm_suggestions_with_ai": ("material_norm_suggestion", 3000),
    "ai_suggest_material_inspection": ("material_inspection_suggestion", 1500),
    "ai_suggest_cable_journal": ("cable_journal_suggestion", 1500),
    "ai_generate_tb_instruction": ("tb_instruction", 2000),
    "ai_generate_estimate": ("estimate_generation", 6000),
    "ai_generate_pricelist": ("pricelist_generation", 5000),
    "ai_prefill_hidden_works_act": ("hidden_works_act_prefill", 2000),
}


class MainRuntimeGatewayCutoverTest(unittest.TestCase):
    def _load_invoice_ai_content(self, **overrides):
        function = _function_node(INVOICE_SCAN_HELPERS_PATH, "_invoice_scan_ai_content")
        namespace = {"ModelInputPart": ModelInputPart, **overrides}
        module = ast.Module(body=[function], type_ignores=[])
        exec(compile(module, str(INVOICE_SCAN_HELPERS_PATH), "exec"), namespace)
        return namespace[function.name]

    def test_invoice_scan_and_its_retries_use_gateway_only(self):
        functions = {
            name: ast.unparse(_function_node(INVOICE_SCAN_PATH, name))
            for name in (
                "_repair_invoice_scan_json",
                "_retry_invoice_scan_compact_json",
                "scan_invoice",
            )
        }

        self.assertEqual(len(functions), 3)
        self.assertIn("generate_yandex_text", functions["_repair_invoice_scan_json"])
        self.assertIn("generate_yandex_parts", functions["_retry_invoice_scan_compact_json"])
        self.assertIn("generate_yandex_parts", functions["scan_invoice"])
        for source in functions.values():
            self.assertIn("capability='invoice_scan'", source)
            self.assertNotIn("OpenAI", source)
            self.assertNotIn("responses.create", source)
            self.assertNotIn("gpt://", source)

    def test_invoice_pdf_and_images_are_carried_as_provider_neutral_parts(self):
        source = ast.unparse(_function_node(INVOICE_SCAN_HELPERS_PATH, "_invoice_scan_ai_content"))

        self.assertNotIn("kind='file_data_url'", source)
        self.assertIn("kind='image_data_url'", source)
        self.assertIn("max_pages=7", source)
        self.assertIn("len(rendered_pages) > 6", source)
        self.assertIn("if not rendered_pages", source)
        self.assertNotIn("files.create", source)
        self.assertNotIn("files.delete", source)

    def test_invoice_pdf_uses_extracted_text_and_at_most_six_rendered_pages(self):
        render_calls = []

        def render(pdf_bytes, *, max_pages):
            render_calls.append((pdf_bytes, max_pages))
            return [f"page-{number}" for number in range(1, 7)]

        build_content = self._load_invoice_ai_content(
            _invoice_scan_pdf_bytes=lambda _entry: b"pdf bytes",
            _extract_invoice_scan_pdf_text=lambda _pdf: "INVOICE TOTAL 123",
            _render_invoice_scan_pdf_pages=render,
        )

        parts = build_content(
            {"mimeType": "application/pdf", "data": "encoded"}, 1, 1
        )

        self.assertEqual(render_calls, [(b"pdf bytes", 7)])
        self.assertEqual(sum(part.kind == "image_data_url" for part in parts), 6)
        self.assertTrue(any("INVOICE TOTAL 123" in part.value for part in parts))
        self.assertFalse(any(part.kind == "file_data_url" for part in parts))

    def test_invoice_pdf_rejects_unrenderable_or_over_six_page_documents(self):
        class FakeHTTPException(Exception):
            def __init__(self, *, status_code, detail):
                super().__init__(detail)
                self.status_code = status_code

        for rendered_pages in ([], [f"page-{number}" for number in range(7)]):
            with self.subTest(rendered_page_count=len(rendered_pages)):
                build_content = self._load_invoice_ai_content(
                    HTTPException=FakeHTTPException,
                    _invoice_scan_pdf_bytes=lambda _entry: b"pdf bytes",
                    _extract_invoice_scan_pdf_text=lambda _pdf: "",
                    _render_invoice_scan_pdf_pages=lambda _pdf, *, max_pages: rendered_pages,
                )

                with self.assertRaises(FakeHTTPException) as raised:
                    build_content(
                        {"mimeType": "application/pdf", "data": "encoded"},
                        1,
                        1,
                    )

                self.assertEqual(raised.exception.status_code, 422)

    def test_director_agent_serializes_its_read_only_conversation_for_gateway(self):
        source = ast.unparse(_function_node(DIRECTOR_PATH, "_director_agent_call_yandex"))

        self.assertIn("generate_yandex_text", source)
        self.assertIn("capability='director_agent'", source)
        self.assertIn("max_output_tokens=max_tokens", source)
        self.assertIn("role", source)
        self.assertNotIn("urlopen", source)
        self.assertNotIn("Api-Key", source)
        self.assertNotIn("gpt://", source)

    def test_ai_chat_uses_explicit_gateway_routes_for_text_and_json(self):
        source = ast.unparse(_function_node(AI_CHAT_PATH, "ai_chat"))

        self.assertIn("generate_yandex_text", source)
        self.assertIn("'ai_chat_json' if json_only else 'ai_chat'", source)
        self.assertIn("max_output_tokens=primary_tokens", source)
        self.assertNotIn("OpenAI", source)
        self.assertNotIn("responses.create", source)
        self.assertNotIn("gpt://", source)

    def test_business_callers_use_fixed_gateway_capabilities_and_limits(self):
        locations = {
            "_enhance_norm_suggestions_with_ai": NORM_SUGGESTIONS_PATH,
            "ai_suggest_material_inspection": QUALITY_PATH,
            "ai_suggest_cable_journal": QUALITY_PATH,
            "ai_generate_tb_instruction": TB_PATH,
            "ai_generate_estimate": ESTIMATE_GENERATION_PATH,
            "ai_generate_pricelist": PRICELIST_GENERATION_PATH,
            "ai_prefill_hidden_works_act": HIDDEN_WORKS_PATH,
        }
        functions = {
            name: ast.unparse(_function_node(path, name))
            for name, path in locations.items()
        }
        self.assertEqual(set(functions), set(EXPECTED))
        delegated = {
            "ai_suggest_material_inspection": "material_inspection_journal",
            "ai_suggest_cable_journal": "cable_journal",
        }
        for name, (capability, max_tokens) in EXPECTED.items():
            with self.subTest(name=name):
                source = functions[name]
                self.assertNotIn("OpenAI", source)
                self.assertNotIn("responses.create", source)
                self.assertNotIn("gpt://", source)
                if name in delegated:
                    self.assertIn("_owned_quality_suggestion", source)
                    self.assertIn(repr(delegated[name]), source)
                    continue
                self.assertIn("generate_yandex_text", source)
                self.assertIn(f"capability='{capability}'", source)
                self.assertIn(f"max_output_tokens={max_tokens}", source)
        suggestion = (MAIN_PATH.parent / "features" / "quality_journals" / "suggestions.py").read_text(encoding="utf-8")
        self.assertIn("build_model_request", suggestion)
        self.assertIn("max_output_tokens=1500", suggestion)
        self.assertIn("'material_inspection_suggestion'", suggestion)
        self.assertIn("'cable_journal_suggestion'", suggestion)
        self.assertNotIn("OpenAI", suggestion)
        self.assertNotIn("responses.create", suggestion)
        self.assertNotIn("gpt://", suggestion)


if __name__ == "__main__":
    unittest.main()
