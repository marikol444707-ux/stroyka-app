import ast
from pathlib import Path
import unittest


def load_projection_functions():
    source = (Path(__file__).with_name("calculations.py")).read_text(encoding="utf-8")
    tree = ast.parse(source)
    wanted = [
        node for node in tree.body
        if isinstance(node, ast.FunctionDef)
        and node.name in {"_estimate_work_packages", "_worker_estimate_item_kind_for_sanitize", "project_sections"}
    ]
    namespace = {
        "LIMITED_ROLES": {"менеджер_crm", "прораб", "снабженец", "кладовщик", "технадзор", "стройконтроль"},
        "_estimate_item_type_backend": lambda item, section_name="": (
            "material" if str(item.get("name") or "").lower() in {
                "гипсокартон листовой", "грунтовка глубокого проникновения", "цемент пц 500",
            } else "work"
        ),
    }
    exec(compile(ast.fix_missing_locations(ast.Module(body=wanted, type_ignores=[])), "<projection>", "exec"), namespace)
    return namespace["_estimate_work_packages"], namespace["_worker_estimate_item_kind_for_sanitize"], namespace["project_sections"]


class WorkerEstimateProjectionTest(unittest.TestCase):
    def test_summary_exposes_header_section_and_row_packages_without_sections(self):
        work_packages, _, _ = load_projection_functions()
        self.assertEqual(work_packages([{
            "workPackage": "Пакет-2",
            "items": [{"workPackage": "Пакет-3"}],
        }], "Пакет-1"), ["Пакет-1", "Пакет-2", "Пакет-3"])

    def test_imported_resource_names_follow_canonical_classifier_after_price_redaction(self):
        _, classify, _ = load_projection_functions()
        for name in ("Гипсокартон листовой", "Грунтовка глубокого проникновения", "Цемент ПЦ 500"):
            with self.subTest(name=name):
                self.assertEqual(classify({"name": name, "itemType": "work", "isImported": True}), "material")

    def test_accountant_projection_keeps_estimate_unit(self):
        _, _, project_sections = load_projection_functions()
        projected = project_sections("снабженец", [{
            "name": "Материалы",
            "items": [{
                "name": "Цемент ПЦ 500", "itemType": "work", "quantity": 48,
                "unit": "шт", "isImported": True,
            }],
        }])
        self.assertEqual(projected[0]["items"][0]["itemType"], "material")
        self.assertEqual(projected[0]["items"][0]["unit"], "шт")


if __name__ == "__main__":
    unittest.main()
