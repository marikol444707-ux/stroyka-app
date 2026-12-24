from unittest.mock import patch
from ..projects import summary
import json
import unittest
from copy import deepcopy

from .statement_lineage import resolve_parents
from .statement_lines import statement_sections
from ..projects.summary import summarize


class StatementLineageTests(unittest.TestCase):
    def setUp(self):
        self.item = dict(id="w1", name="A", unit="м²", itemType="work", quantity=10, priceWork=80)
        self.first = [{"name": "A", "items": [self.item]}]
        self.current = deepcopy(self.first)
        self.current.append({"name": "Доп.", "items": [dict(id="w2", sourceUnexpectedWorkId=42,
                                                           itemType="work", quantity=1, priceWork=400)]})
        self.links = [(3, 1, 42, json.dumps(self.first))]

    def fetch(self, sql, params):
        self.assertIn("old.company_id=current_row.company_id", sql)
        self.assertEqual(params, (2, 6, 3, 2, 6, 3, 2, 6))
        return self.links

    @patch.object(summary, "_estimate_item_type_backend", lambda item, section: item.get("itemType"))
    def test_approved_quantity_change_preserves_progress_only(self):
        row = self.current[0]["items"][0]
        row.update(quantity=12, changeType="Дополнительный объём к строке сметы", sourceUnexpectedWorkId=42)
        resolve_parents(self.fetch, 2, 6, 3, self.current)
        self.assertNotIn("statementParents", row)
        est = dict(company_id=2, project_id=6, estimate_id=3, package="A", sections=json.dumps(self.current))
        result = summarize({}, [est], [dict(estimate_id=1,line_key="w1",quantity=10)], self.fetch)
        self.assertEqual(result["done"], 800)

    @patch.object(summary, "_estimate_item_type_backend", lambda item, section: item.get("itemType"))
    def test_copy_maps_stable_and_position_keys_to_one_line(self):
        est = dict(company_id=2, project_id=6, estimate_id=3, package="A", sections=json.dumps(self.current))
        entries = [dict(estimate_id=1, line_key="w1", quantity=2),
                   dict(estimate_id=1, line_key="1:0:0", quantity=1),
                   dict(estimate_id=3, line_key="w1", quantity=1)]
        result = summarize({}, [est], entries, self.fetch)
        self.assertEqual((result["plan"], result["done"]), (1200, 320))
        resolve_parents(self.fetch, 2, 6, 3, self.current)
        visible = statement_sections(self.current, 3, {(1, "w1")})
        self.assertEqual(visible[0]["items"][0]["statementParents"], "1")
        self.assertFalse(visible[1]["items"])

    @patch.object(summary, "_estimate_item_type_backend", lambda item, section: item.get("itemType"))
    def test_issued_estimate_key_prices_only_the_exact_item_and_owner(self):
        for field in ("estimateItemKey", "estimate_item_key"):
            line = dict(self.item, **{field: "issued-row"})
            sections = [{"name": "A", "items": [line, dict(self.item, id="w2")]}]
            entry = dict(estimate_id=3, line_key="issued-row", quantity=2)
            def progress(row):
                est = dict(estimate_id=3, package="A", sections=json.dumps(sections))
                return summarize({}, [est], [row])
            self.assertEqual(progress(entry)["done"], 160)
            self.assertEqual(progress(dict(entry, estimate_id=4))["source"], "unlinked")
            visible = statement_sections(sections, 3, {(3, "issued-row")})
            self.assertEqual(visible[0]["items"][0][field], "issued-row")
            self.assertEqual(visible[0]["items"][1], {"type": "note"})
            sections[0]["items"][1]["workKey"] = "issued-row"
            self.assertEqual(progress(entry)["source"], "unlinked")
            self.assertFalse(statement_sections(sections, 3, {(3, "issued-row")})[0]["items"])

    def test_no_discovery_by_name_or_by_input_tags(self):
        for change in (dict(priceWork=99), dict(id="w3"), dict(unit="т"), dict(quantity=15), dict(name="B")):
            mutated = deepcopy(self.current)
            mutated[0]["items"][0].update(change, statementParents="1")
            resolve_parents(self.fetch, 2, 6, 3, mutated)
            self.assertNotIn("statementParents", mutated[0]["items"][0])
        self.current[0]["items"][0]["statementParents"] = "999"
        self.links = []
        resolve_parents(self.fetch, 2, 6, 3, self.current)
        self.assertNotIn("statementParents", self.current[0]["items"][0])

    def test_ambiguous_and_duplicate_links_rejected(self):
        self.links.append((3, 2, 42, json.dumps(self.first)))
        resolve_parents(self.fetch, 2, 6, 3, self.current)
        self.assertNotIn("statementParents", self.current[0]["items"][0])
        self.links.pop()
        self.current[0]["items"].append(self.item.copy())
        resolve_parents(self.fetch, 2, 6, 3, self.current)
        self.assertNotIn("statementParents", self.current[0]["items"][0])

    def test_successive_changes_to_one_line_preserve_other_lines_history(self):
        v2 = deepcopy(self.current)
        self.current[1]["items"][0].update(sourceUnexpectedWorkId=43, quantity=3)
        self.links = [(3, 2, 43, json.dumps(v2)), (2, 1, 42, json.dumps(self.first))]
        resolve_parents(self.fetch, 2, 6, 3, self.current)
        self.assertEqual(self.current[0]["items"][0]["statementParents"], "2,1")
        self.assertNotIn("statementParents", self.current[1]["items"][0])
        self.current[1]["items"][0]["sourceUnexpectedWorkId"] = 999
        resolve_parents(self.fetch, 2, 6, 3, self.current)
        self.assertNotIn("statementParents", self.current[0]["items"][0])
