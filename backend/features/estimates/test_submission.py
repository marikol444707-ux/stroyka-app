import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from fastapi import HTTPException
from . import progress
from . import calculations
from ..work_journal import helpers


class SubmissionTest(unittest.TestCase):
    def test_worker_assignment_accepts_active_same_company_legacy_staff_link(self):
        actor = {"id": 8, "role": "мастер", "companyId": 2}
        cur = Mock()
        cur.fetchall.return_value = []
        with patch.multiple(
            calculations,
            WORKER_EXECUTION_ROLES={"мастер"},
            _positive_int_or_none=lambda value: int(value) if value else None,
        ):
            calculations._worker_allowed_estimate_items_for_scopes(
                cur, actor, [("Школа №14 — капремонт крыла А", "Основная")]
            )
        sql, params = cur.execute.call_args.args
        self.assertIn("legacy_link.staff_id=bc.contractor_id", sql)
        self.assertIn("COALESCE(legacy_link.active, TRUE) IS TRUE", sql)
        self.assertIn("NOT EXISTS", sql)
        self.assertIn("FROM users canonical_user", sql)
        self.assertEqual(params[0:3], (2, 8, 8))

        journal_cur = Mock()
        journal_cur.fetchone.return_value = None
        with patch.multiple(
            helpers,
            WORKER_EXECUTION_ROLES={"мастер"},
            _positive_int_or_none=lambda value: int(value) if value else None,
        ):
            with self.assertRaises(HTTPException) as raised:
                helpers._worker_contract_item_for_work(
                    journal_cur, actor, "Школа №14 — капремонт крыла А", "Гипсокартон",
                    contract_item_id=17, work_package="Основная",
                )
        self.assertEqual(raised.exception.status_code, 403)
        journal_sql, journal_params = journal_cur.execute.call_args.args
        self.assertIn("legacy_link.staff_id=bc.contractor_id", journal_sql)
        self.assertIn("COALESCE(legacy_link.active, TRUE) IS TRUE", journal_sql)
        self.assertIn("NOT EXISTS", journal_sql)
        self.assertIn("FROM users canonical_user", journal_sql)
        self.assertEqual(journal_params[3:5], (8, 8))

    def test_project_access_fallback_is_opt_in_for_volume_submission(self):
        source = (Path(__file__).resolve().parents[2] / "main.py").read_text(encoding="utf-8")
        self.assertIn("allow_worker_project_submit", source)
        self.assertIn("if (not allow_worker_project_submit", source)

    def test_signed_sheet_is_spent_once_across_work_packages(self):
        actor = {"id": 8, "role": "мастер", "name": "Иван", "companyId": 2}
        sheet = {"name": "ГКЛ", "unit": "лист", "quantity": 1,
                 **progress.material_source({"workPackage": "Пакет-3"}, 1, v2=False)}
        cur = Mock()
        issued = [("ГКЛ", 1, "лист", "Иван", 8)]
        # The balance is intentionally loaded across packages after a local issue
        # is found, so both calls consume local+global issue rows before reading usage.
        cur.fetchall.side_effect = [issued, issued, [], [], issued, issued, [([sheet], 1, "Подтверждено", "Пакет-1")], []]
        with patch.multiple(helpers, WORKER_EXECUTION_ROLES={"мастер"}, _float_or_zero=lambda x: float(x or 0),
                            _positive_int_or_none=int, _norm_base_unit=str, _sql_norm_unit=str,
                            _material_control_key_resolved=lambda cur, project, name, unit, **kw: (name, unit),
                            insert_movement=Mock()):
            helpers._force_work_material_package([sheet], "Пакет-1")
            helpers._apply_material_work_writeoff(cur, "Школа", sheet, actor, "2026-12-30", project_id=9)
            self.assertEqual(cur.execute.call_args_list[0].args[1][-2:], ("Пакет-3", "лист"))
            self.assertEqual(helpers.insert_movement.call_args.kwargs["work_package"], "Пакет-3")
            with self.assertRaises(HTTPException) as error:
                helpers._apply_material_work_writeoff(cur, "Школа", sheet, actor, "2026-12-31", project_id=9)
            self.assertEqual(error.exception.status_code, 400)
            self.assertIn("доступно 0", error.exception.detail)
            helpers.insert_movement.assert_called_once()

    def test_v1_uses_only_personal_quantity_from_the_material_package(self):
        with patch.object(helpers, "_float_or_zero", lambda value: float(value or 0)):
            for key in ("workPackage", "work_package"):
                item = progress.material_source({key: " Пакет-3 ", "warehouseMaterialId": 99,
                                                 "personalQuantity": 10}, 1, v2=False)
                helpers._force_work_material_package([item], "Пакет-1")
                self.assertEqual(item, {"workPackage": "Пакет-3", "personalQuantity": 1})
            missing = progress.material_source({}, 1, v2=False)
            helpers._force_work_material_package([missing], "Пакет-1")
            self.assertEqual(missing, {"workPackage": "Пакет-1"})
            with self.assertRaises(HTTPException):
                progress.material_source({"workPackage": ["Пакет-3"]}, 1, v2=False)

    def test_warehouse_and_mixed_sources_cannot_switch_packages(self):
        for personal in (0, 1):
            item = progress.material_source({"workPackage": "Пакет-3", "warehouseMaterialId": 21,
                                             "personalQuantity": personal, "warehouseQuantity": 1},
                                            personal + 1, v2=True)
            with patch.object(helpers, "_float_or_zero", float), self.assertRaises(HTTPException) as error:
                helpers._force_work_material_package([item], "Пакет-1")
            self.assertEqual(error.exception.status_code, 400)

    def test_worker_delta_is_not_cumulative(self):
        sections = [{'name':'Rows','items':[{'name':'Work','doneQuantity':99,'quantity':100},
                                             {'name':'Work','quantity':100}]}]
        self.assertEqual(progress.submissions(12,sections,{'12:0:0':'0.1'},lambda *_:True),{(0,0):0.1})
        self.assertEqual(sections[0]['items'][0]['doneQuantity'],99)
        for values in ({'12:0:0':99.1},{'other':1},{'12:0:0':-1}):
            with self.assertRaises(HTTPException):
                progress.submissions(12,sections,values,lambda *_:True)
        with self.assertRaises(HTTPException):
            progress.submissions(12,sections,{'12:0:0':0.1},lambda *_:False)

    def test_progress_roundtrip(self):
        row={'quantity':100,'doneQuantity':99,'name':'Work'}
        def update(**changes):
            return progress.progress_sections([{'items':[row]}],{'sections':[{'_idx':0,'items':[{**row,**changes}]}]}, {})
        self.assertEqual(update(_idx=0,doneQuantity=100,comment='ok')[0]['items'],[{**row,'doneQuantity':100,'comment':'ok'}])
        for changes in ({'doneQuantity':1},{'quantity':101},{'priceWork':0}):
            with self.assertRaises(HTTPException):
                update(**changes)

    def test_foreman_projected_edit_preserves_hidden_prices(self):
        from .calculations import project_sections, _sanitize_worker_estimate_total
        old = [{'name':'A','items':[]}, {'name':'B','items':[
            {'name':'Test','priceWork':32,'lineTotal':64,'quantity':2,'workKey':'x'}]}]
        visible = project_sections('прораб', old)
        self.assertEqual(_sanitize_worker_estimate_total({'role':'прораб'},64), 0)
        self.assertNotIn('priceWork', visible[1]['items'][0])
        self.assertNotIn('lineTotal', visible[1]['items'][0])
        visible[1]['items'][0].update(doneQuantity=1, comment='готово')
        saved = progress.progress_sections(old, {'sections':visible}, {}, projected=True)
        self.assertEqual(saved[1]['items'][0], dict(old[1]['items'][0],doneQuantity=1,comment='готово'))
        visible[1]['items'][0]['priceWork'] = 5
        with self.assertRaises(HTTPException):
            progress.progress_sections(old, {'sections':visible}, {}, projected=True)

    def test_progress_only_requires_exact_order_and_does_not_replace_the_plan(self):
        old=[{'items':[dict(name='QA',quantity=4,priceWork=2.01,estimateItemKey='q',workKey='old')]}]
        row=dict(estimateItemKey='q',doneQuantity='2',comment='готово')
        def apply(line):
            return progress.progress_sections(old,dict(expectedRevision=3,progressOnly=True,sections=[{'items':[line]}]),{},projected=True)
        self.assertEqual(apply(row),[{'items':[dict(old[0]['items'][0],doneQuantity=2,comment='готово')]}])
        for patch in (dict(priceWork=4),dict(quantity=5),dict(estimateItemKey='other'),dict(doneQuantity='NaN')):
            with self.assertRaises(HTTPException):
                apply(dict(row,**patch))
