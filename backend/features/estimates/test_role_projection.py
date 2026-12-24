import unittest


class ProjectionTests(unittest.TestCase):
    def test_project_roles_cannot_see_customer_money(self):
        from .calculations import project_sections
        data = [{"items": [{"name": "Work", "type": "work", "lineTotal": "private"},
                           {"name": "Material", "type": "material", "priceMaterial": "private", "costIndex": "private"}]}]
        for role in ("снабженец", "кладовщик", "технадзор"):
            result = project_sections(role, data)
            self.assertNotIn("private", str(result))
            self.assertEqual(len(result[0]["items"]), 2 if role == "технадзор" else 1)
        self.assertNotIn("private", str(project_sections("прораб", data)))
        self.assertEqual(project_sections("директор", data), data)

    def test_limited_roles_receive_neither_contract_nor_internal_money(self):
        from .calculations import project_sections
        data = [{"name": "Отделка", "items": [
            {"name": "Work", "type": "work", "quantity": 2, "priceWork": 500,
             "lineTotal": 1000, "executionPricePerUnit": 200, "internalPricePerUnit": 180,
             "priceBrigade": 150, "margin": 300},
            {"name": "Material", "type": "material", "quantity": 4, "priceMaterial": 80,
             "purchasePrice": 30, "supplierPrice": 25},
        ]}]
        money_keys = (
            "priceWork", "priceMaterial", "lineTotal", "executionPricePerUnit",
            "internalPricePerUnit", "priceBrigade", "margin", "purchasePrice", "supplierPrice",
        )
        for role in ("прораб", "снабженец", "кладовщик", "технадзор", "стройконтроль", "менеджер_crm"):
            result = project_sections(role, data)
            blob = str(result)
            for key in money_keys:
                self.assertNotIn(key, blob)
            self.assertNotIn("500", blob)
            self.assertNotIn("200", blob)
            if role in ("снабженец", "кладовщик"):
                names = [item["name"] for section in result for item in section["items"]]
                self.assertEqual(names, ["Material"])
            else:
                names = [item["name"] for section in result for item in section["items"]]
                self.assertEqual(names, ["Work", "Material"])
        director = project_sections("директор", data)[0]["items"][0]
        self.assertEqual(director["priceWork"], 500)
        self.assertEqual(director["executionPricePerUnit"], 200)
        estimator = project_sections("сметчик", data)[0]["items"][0]
        self.assertEqual(estimator["priceWork"], 500)
        self.assertEqual(estimator["executionPricePerUnit"], 200)

    def test_author_from_session(self):
        from ..work_journal.service import confirmation_fields
        result = confirmation_fields({"status": "Подтверждено", "confirmedBy": "Other", "confirmedAt": "invalid"},
                                     "На проверке", {"name": "Actor"})
        self.assertEqual(result["confirmedBy"], "Actor")
        self.assertNotEqual(result["confirmedAt"], "invalid")

    def test_internal_error_does_not_disclose_driver_message(self):
        from ..input_validation import internal_error
        with self.assertLogs(level='ERROR'):
            self.assertNotIn("test_internal_detail", internal_error(RuntimeError("test_internal_detail")))

    def test_accountant_statement_projects_only_signed_rows_and_preserves_positions(self):
        from .statement_lines import statement_sections
        sections = [{'name': 'Hidden', 'items': [{'id': 'hidden', 'priceWork': 500}]},
                    {'name': 'Work', 'items': [{'id': 'other', 'priceWork': 999},
                                               {'id': 'shown', 'workKey': 'k', 'priceWork': 137.35,
                                                'priceMaster': 40, 'supplier': 'private'}]}]
        for keys in ({(8, 'k')}, {(8, 'shown')}, {(None, '8:1:1')}, {(8, '8:1:1')}):
            result = statement_sections(sections, 8, keys)
            self.assertEqual(result, [{'items': []}, {'name': 'Work', 'items': [
                {'type': 'note'}, {'id': 'shown', 'workKey': 'k', 'priceWork': 137.35}]}])
        for keys in (set(), {(7, 'shown')}, {(None, 'shown')}, {(None, '7:1:1')}):
            self.assertEqual(statement_sections(sections, 8, keys), [{'items': []}, {'items': []}])

    def test_statement_lookup_binds_both_company_and_project_and_only_signed_ids(self):
        from unittest.mock import MagicMock, patch
        from .statement_lines import signed_line_keys
        cur = MagicMock()
        reader = cur.connection.cursor.return_value.__enter__.return_value
        cur.fetchall.return_value = [(8, 'work-1'), (8, 'work-2'), (8, None)]
        with patch(__package__ + '.statement_lines.statement_acts') as load:
            load.return_value = [{'workJournalIds': [1, '3', 'bad']}, {'workJournalIds': []}]
            self.assertEqual(signed_line_keys(cur, 2, 10), {(8, 'work-1'), (8, 'work-2')})
            load.assert_called_once_with(reader, 2, 10)
            self.assertEqual(cur.execute.call_args.args[1], (2, 10, [1, 3]))
            cur.reset_mock()
            load.return_value = []
            self.assertEqual(signed_line_keys(cur, 2, 10), set())
            cur.execute.assert_not_called()
