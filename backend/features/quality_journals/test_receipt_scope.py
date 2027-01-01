import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException

from backend.features.quality_journals import delivery_sources
from backend.features.work_journal import helpers
from backend.features.work_acceptance import sync


class ReceiptScopeTest(unittest.TestCase):
    @patch.object(delivery_sources, 'resolve_project_parent', return_value={'id': 3})
    def test_site_receipt_requires_matching_request(self, resolve):
        cur = Mock()
        delivery = dict(company_id=4, project='Дом', project_id=3, request_id=7)
        for project_id, request in [(3, None), (9, (1,))]:
            cur.fetchone.return_value = request
            with self.assertRaises(HTTPException) as error:
                delivery_sources.require_receipt_project(cur, {}, dict(delivery, project_id=project_id))
            self.assertEqual(error.exception.status_code, 409)
        delivery_sources.require_receipt_project(cur, {}, delivery)
        self.assertEqual(cur.execute.call_args.args[1], (7, 4, 3))

    @patch.object(helpers, '_positive_int_or_none', side_effect=int)
    def test_separate_act_per_journal_entry(self, _):
        cur = Mock()
        cur.fetchone.side_effect = [None, {'count': 1}]
        row = dict(id=2, company_id=5, estimate_id=7, description='Гидроизоляция', project='А', hidden_work=True)
        self.assertEqual(helpers._sync_hidden_work_act_from_journal(cur, row), 1)
        self.assertEqual(cur.execute.call_args.args[1][-1], 2)
        cur.fetchone.side_effect = [{'id': 4, 'status': 'Подписан'}]
        cur.execute.reset_mock()
        self.assertEqual(helpers._sync_hidden_work_act_from_journal(cur, row), 0)
        self.assertEqual(cur.execute.call_count, 1)

    def test_act_photo_requires_a_confirmed_local_journal_attachment(self):
        cur = Mock()
        row = dict(id=5, company_id=3, status='На проверке', photo_url='/tenant-files/14/content')
        self.assertEqual(helpers._confirmed_hidden_work_photo(cur, row), '')
        row['status'] = 'Подтверждено'
        cur.fetchone.return_value = None
        self.assertEqual(helpers._confirmed_hidden_work_photo(cur, row), '')
        self.assertEqual(cur.execute.call_args.args[1], (5, 3, row['photo_url'], 14))
        cur.fetchone.return_value = (1,)
        self.assertEqual(helpers._confirmed_hidden_work_photo(cur, row), row['photo_url'])
        row['photo_url'] = 'https://example.invalid/test.jpg'
        self.assertEqual(helpers._confirmed_hidden_work_photo(cur, row), '')

    def test_master_consumption_keeps_project(self):
        cur = Mock()
        with patch.multiple(helpers, _positive_int_or_none=int, _norm_base_unit=str,
                            WORKER_EXECUTION_ROLES=('мастер',),
                            _personal_material_balance=Mock(return_value={'issued': 2, 'available': 1})):
            helpers._apply_material_work_writeoff(cur, 'А', dict(name='Грунт', quantity=1),
                dict(id=3, role='мастер', companyId=4), '2026-12-16', project_id=6)
        self.assertEqual(cur.execute.call_args.args[1][:2], (4, 6))


    def test_worker_unassigned_same_day_duplicate_scope_keeps_pending_guard(self):
        cur = Mock()
        cur.fetchone.return_value = None
        with patch.object(helpers, '_positive_int_or_none', side_effect=int):
            helpers._work_journal_duplicate(
                cur, "Дом", room_name="Без помещения", estimate_item_key="183:0:1",
                description="Гипсокартон", work_package="Основная", company_id=55,
                on_date="2026-12-31", allow_confirmed_same_day=True,
            )
        sql = cur.execute.call_args.args[0]
        self.assertIn("COALESCE(status,'') <> 'Подтверждено'", sql)
        self.assertNotIn("LEFT(COALESCE(date,''),10)<>%s", sql)

    def test_room_work_scope_matches_same_day_worker_volume(self):
        cur = Mock()
        cur.fetchone.return_value = None
        with patch.object(helpers, '_positive_int_or_none', side_effect=int):
            helpers._room_work_duplicate(
                cur, "Дом", room_name="Без помещения", estimate_item_key="183:0:1",
                description="Гипсокартон", work_package="Основная", company_id=55,
                on_date="2026-12-31", allow_confirmed_same_day=True,
            )
        sql = cur.execute.call_args.args[0]
        self.assertIn("COALESCE(status,'') <> 'Подтверждено'", sql)
        self.assertNotIn("LEFT(COALESCE(date,''),10)<>%s", sql)

    def test_same_day_exception_requires_unassigned_row(self):
        cur = Mock()
        cur.fetchone.return_value = None
        with patch.object(helpers, '_positive_int_or_none', side_effect=int):
            helpers._work_journal_duplicate(
                cur, "Дом", room_id=7, room_name="Без помещения", estimate_item_key="183:0:1",
                description="Гипсокартон", work_package="Основная", company_id=55,
                on_date="2026-12-31", allow_confirmed_same_day=True,
            )
        sql = cur.execute.call_args.args[0]
        self.assertIn("LEFT(COALESCE(date,''),10)<>%s", sql)
        self.assertNotIn("COALESCE(status,'') <> 'Подтверждено'", sql)

    def test_room_sync_propagates_same_day_scope(self):
        cur = Mock()
        cur.fetchall.return_value = [{'id': 12}]
        sync_room = Mock()
        work = {'id': 12, 'companyId': 55, 'room_name': 'Без помещения', 'contract_item_id': 1}
        with patch.object(sync.records, 'load', return_value=work):
            sync.room(
                cur, 12, {'companyId': 55, 'id': 9}, {'sync_room': sync_room}
                , allow_confirmed_same_day=True
            )
        sync_room.assert_called_once_with(
            cur, work, family_journal_ids=[12], allow_confirmed_same_day=True
        )

    def test_reject_keeps_no_room_same_day_scope(self):
        from backend.features.work_acceptance import service
        cur = Mock()
        cur.fetchone.return_value = {'id': 42}
        cur.fetchall.return_value = []
        work = {
            'id': 317, 'status': 'На проверке', 'quantity': 1,
            'room_id': None, 'room_name': 'Без помещения', 'hidden_work': False,
        }
        project = {'companyId': 56, 'id': 9}
        actor = {'id': 7, 'name': 'Прораб'}
        deps = {}
        with patch.object(service, 'require_unacted_work'), patch.object(service, 'review_quantities', return_value=(0, 1)), patch.object(service, 'evidence', return_value=[]), patch.object(service, 'scaled_totals', return_value={'total': 0, 'execution_total': 0, 'customer_total': 0}), patch.object(service, 'create_rework', return_value=318), patch.object(service.sync, 'require_capacity'), patch.object(service.sync, 'related') as related, patch.object(service.sync, 'room') as room:
            service.review(
                cur, work, project, actor, 'op-317',
                {'decision': 'Отклонить'}, deps,
            )
        related.assert_called_once()
        self.assertTrue(related.call_args.kwargs['allow_confirmed_same_day'])
        room.assert_called_once()
        self.assertTrue(room.call_args.kwargs['allow_confirmed_same_day'])

    def test_writeoff_records_exact_warehouse_sources_and_prices(self):
        cur = Mock()
        stocks = [
            {"id": 101, "name": "Грунт", "quantity": 1.5, "unit": "кг", "price": 120.0},
            {"id": 102, "name": "Грунт", "quantity": 2.0, "unit": "кг", "price": 135.0},
        ]
        with patch.multiple(helpers, _positive_int_or_none=int, _norm_base_unit=str,
                            WORKER_EXECUTION_ROLES=("мастер",),
                            _personal_material_balance=Mock(return_value={"issued": 0, "available": 0}),
                            _stock_row_by_material_key=Mock(return_value=stocks),
                            insert_movement=Mock()):
            result = helpers._apply_material_work_writeoff(
                cur, "А", {"name": "Грунт", "quantity": 3, "unit": "кг"},
                {"id": 3, "role": "мастер", "companyId": 4}, "2026-12-16", project_id=6,
                allow_object_fallback=True,
            )
        self.assertEqual(result["warehouseQuantity"], 3)
        self.assertEqual(result["warehouseSources"], [
            {"id": 101, "quantity": 1.5, "unit": "кг", "price": 120.0},
            {"id": 102, "quantity": 1.5, "unit": "кг", "price": 135.0},
        ])

    def test_scale_work_materials_scales_persisted_split_and_sources(self):
        with patch.object(helpers, "_float_or_zero", side_effect=lambda value: float(value or 0)):
            scaled = helpers._scale_work_materials([{
                "name": "Грунт", "quantity": 10, "personalQuantity": 6,
                "warehouseQuantity": 4,
                "warehouseSources": [{"id": 101, "quantity": 2, "price": 120}, {"id": 102, "quantity": 2, "price": 135}],
            }], 0.5)
        self.assertEqual(scaled[0]["quantity"], 5)
        self.assertEqual(scaled[0]["personalQuantity"], 3)
        self.assertEqual(scaled[0]["warehouseQuantity"], 2)
        self.assertEqual([source["quantity"] for source in scaled[0]["warehouseSources"]], [1, 1])

    def test_material_correction_restores_each_warehouse_source(self):
        material_map = Mock(side_effect=[
            {"Цемент": {"name": "Цемент", "quantity": 4, "warehouseQuantity": 4,
                         "warehouseSources": [{"id": 11, "quantity": 2, "unit": "кг", "price": 120}, {"id": 12, "quantity": 2, "unit": "кг", "price": 135}]},
             "Песок": {"name": "Песок", "quantity": 4, "warehouseQuantity": 4,
                       "warehouseSources": [{"id": 21, "quantity": 4, "unit": "кг", "price": 80}]},
             "Щебень": {"name": "Щебень", "quantity": 1000, "personalQuantity": 999, "warehouseQuantity": 1,
                        "warehouseSources": [{"id": 31, "quantity": 1, "unit": "кг", "price": 70}]}},
            {"Цемент": {"name": "Цемент", "quantity": 2, "warehouseQuantity": 2,
                         "warehouseSources": [{"id": 11, "quantity": 1, "unit": "кг", "price": 120}, {"id": 12, "quantity": 1, "unit": "кг", "price": 135}]},
             "Песок": {"name": "Песок", "quantity": 1, "warehouseQuantity": 1,
                       "warehouseSources": [{"id": 21, "quantity": 1, "unit": "кг", "price": 80}]},
             "Щебень": {"name": "Щебень", "quantity": 999.9999, "personalQuantity": 998.9999, "warehouseQuantity": 1,
                        "warehouseSources": [{"id": 31, "quantity": 1, "unit": "кг", "price": 70}]}}
        ])
        restore = Mock()
        with patch.object(helpers, 'WORKER_EXECUTION_ROLES', ()), patch.object(helpers, '_positive_int_or_none', side_effect=int), patch.object(helpers, '_float_or_zero', side_effect=float), patch.object(helpers, '_work_material_map', material_map), patch.object(helpers, '_restore_material_work_writeoff', restore):
            helpers._apply_work_material_delta(
                Mock(), {"project": "Дом", "company_id": 5, "project_id": 3, "master_id": 9, "master_name": "Мастер", "work_package": "Основная"},
                [], [], {"role": "директор", "name": "Директор"}, "2026-12-31",
            )
        self.assertEqual(restore.call_count, 3)
        restored = {call.args[2]["name"]: call.args[2] for call in restore.call_args_list}
        self.assertEqual(restored["Цемент"]["warehouseQuantity"], 2)
        self.assertEqual([(x["id"], x["quantity"]) for x in restored["Цемент"]["warehouseSources"]], [(11, 1), (12, 1)])
        self.assertEqual(restored["Песок"]["warehouseSources"][0]["quantity"], 3)
        self.assertEqual(restored["Щебень"]["warehouseSources"], [])

    @patch("backend.features.warehouse_history.movements.has_project_column", return_value=False)
    def test_legacy_schema_preserves_the_project_name(self, _):
        from backend.features.warehouse_history.movements import insert_movement
        cur = Mock()
        insert_movement(cur, company_id=5, project_id=3, material="Грунт", movement_type="расход",
                        quantity=2, unit="кг", date=None, project="Дом", issued_by="Мастер",
                        work_package="Отделка", date_time="2026-12-16T12:00:00Z")
        sql, values = cur.execute.call_args.args
        self.assertNotIn("project_id", sql)
        self.assertIn("Дом", values)
        self.assertEqual(sql.count("%s"), len(values))
