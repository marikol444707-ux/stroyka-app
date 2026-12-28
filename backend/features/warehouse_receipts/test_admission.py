import unittest
from unittest.mock import Mock, patch
from fastapi import HTTPException
from .admission import require_standalone_receipt
from .inventory_document import resolve_inventory_act, DUPLICATE_INVENTORY_ACT_MESSAGE


class AdmissionTests(unittest.TestCase):
    def setUp(self):
        retention = patch('backend.features.warehouse_receipts.admission.retain_originals')
        self.retain = retention.start()
        self.addCleanup(retention.stop)
        self.data = dict(physicalReceiptConfirmed=True, newDocumentConfirmed=True,
            receiptDocument={'documentType':'waybill','supplierInn':'1234567890','waybillNumber':'OLD'},
            number='NEW',date='2026-10-18',supplierInn='1234567890',
            items=[{'name':'Brick','quantity':'2','unit':'шт'}],
            originalUrls=['/tenant-files/1/content'], companyId=2,project='School')

    def test_rechecks_edited_fields_and_owned_original(self):
        with patch('backend.features.warehouse_receipts.admission.resolve_receipt',return_value={'status':'no_match'}) as resolve:
            require_standalone_receipt(Mock(),self.data,{'id':1},{},{})
        payload=resolve.call_args.args[1]
        self.assertEqual(payload['document']['waybillNumber'],'NEW')
        self.assertEqual(payload['document']['lines'][0]['quantity'],'2')
        self.assertEqual(payload['originalUrls'],self.data['originalUrls'])

    def test_both_confirmations_are_required(self):
        for key in ('physicalReceiptConfirmed','newDocumentConfirmed'):
            with self.subTest(key=key), self.assertRaises(HTTPException) as error:
                require_standalone_receipt(Mock(),{**self.data,key:False},{},{},{})
            self.assertEqual(error.exception.status_code, 400)
            self.assertIn('«Вручную»', error.exception.detail)
            self.assertIn('Черновик не проведён', error.exception.detail)

    def test_missing_original_still_rejects_and_names_manual_entry(self):
        data = {**self.data, 'originalUrls': []}
        with patch('backend.features.warehouse_receipts.admission.resolve_receipt') as resolve, self.assertRaises(HTTPException) as error:
            require_standalone_receipt(Mock(), data, {}, {}, {})
        self.assertEqual(error.exception.status_code, 400)
        self.assertIn('«Принять товар»', error.exception.detail)
        self.assertIn('«Вручную»', error.exception.detail)
        resolve.assert_not_called()
        self.retain.assert_not_called()

    def test_match_ambiguity_or_review_never_posts_as_new(self):
        for status in ('match','ambiguous','review','existing_receipt','source_selection'):
            with self.subTest(status=status), patch('backend.features.warehouse_receipts.admission.resolve_receipt',return_value={'status':status}), self.assertRaises(HTTPException) as error:
                require_standalone_receipt(Mock(),self.data,{},{},{})
            self.assertEqual(error.exception.status_code,409)

    def test_missing_document_does_not_resolve(self):
        with patch('backend.features.warehouse_receipts.admission.resolve_receipt') as resolve, self.assertRaises(HTTPException):
            require_standalone_receipt(Mock(),{**self.data,'receiptDocument':None},{},{},{})
        resolve.assert_not_called()

    def test_payment_invoice_no_match_never_admits_stock(self):
        for kind in ('payment_invoice','invoice',''):
            data={**self.data,'receiptDocument':{**self.data['receiptDocument'],'documentType':kind}}
            with self.subTest(kind=kind),patch('backend.features.warehouse_receipts.admission.resolve_receipt',return_value={'status':'no_match','requiresWaybill':True}) as resolve,self.assertRaises(HTTPException):
                require_standalone_receipt(Mock(),data,{},{},{})
            resolve.assert_not_called()
            self.retain.assert_not_called()

    def test_requires_waybill_is_rejected_even_with_no_match(self):
        with patch('backend.features.warehouse_receipts.admission.resolve_receipt',return_value={'status':'no_match','requiresWaybill':True}),self.assertRaises(HTTPException):
            require_standalone_receipt(Mock(),self.data,{},{},{})

    def test_location_only_request_checks_actual_stock_destination(self):
        data={**self.data,'project':'','location':'Clinic'}
        with patch('backend.features.warehouse_receipts.admission.resolve_receipt',return_value={'status':'no_match'}) as resolve:
            require_standalone_receipt(Mock(),data,{},{},{})
        self.assertEqual(resolve.call_args.args[1]['project'],'Clinic')

    def test_explicit_manual_inventory_act_uses_validated_internal_document(self):
        data = {**self.data, 'receiptDocument': {'documentType':'inventory_act'},
                'supplierInn':'', 'project':'', 'location':'Основной склад',
                'inventoryOnly':True, 'manualQuantityConfirmed':True, 'originalUrls':[]}
        with patch('backend.features.warehouse_receipts.admission.resolve_receipt',
                   return_value={'status':'no_match'}) as resolve:
            result = require_standalone_receipt(Mock(), data, {'role':'директор'}, {}, {})
        resolve.assert_called_once()
        self.assertEqual(result['originalUrls'], [])
        self.retain.assert_not_called()

    def test_inventory_act_other_original_states_require_retention(self):
        for manual, urls in ((False, []), (True, None), (True, {}),
                             (True, ['/tenant-files/1/content'])):
            self.retain.reset_mock()
            data = {**self.data, 'receiptDocument': {'documentType':'inventory_act'},
                    'inventoryOnly':True, 'manualQuantityConfirmed':manual, 'originalUrls':urls}
            with self.subTest(manual=manual, urls=urls), patch(
                    'backend.features.warehouse_receipts.admission.resolve_receipt',
                    return_value={'status':'no_match'}):
                require_standalone_receipt(Mock(), data, {}, {}, {})
            self.retain.assert_called_once_with(unittest.mock.ANY, urls, 2, target_project='School')

    def test_manual_inventory_act_does_not_skip_resolver_rejection(self):
        data = {**self.data, 'receiptDocument': {'documentType':'inventory_act'},
                'inventoryOnly':True, 'manualQuantityConfirmed':True, 'originalUrls':[]}
        with patch('backend.features.warehouse_receipts.admission.resolve_receipt',
                   side_effect=HTTPException(403, 'Роль не позволяет')), self.assertRaises(HTTPException) as error:
            require_standalone_receipt(Mock(), data, {}, {}, {})
        self.assertEqual(error.exception.status_code, 403)
        self.retain.assert_not_called()

    def test_registered_internal_act_has_specific_conflict_message(self):
        data = {**self.data, 'receiptDocument': {'documentType':'inventory_act'},
                'supplierInn':'', 'project':'', 'location':'Основной склад',
                'inventoryOnly':True, 'manualQuantityConfirmed':True, 'originalUrls':[]}
        cur = Mock()
        cur.fetchall.return_value = [{'number':'NEW', 'date':'2026-10-18'}]

        def inventory_preview(cursor, payload, *_):
            return resolve_inventory_act(cursor, payload, payload['document'],
                                         {'role':'директор'}, 2, '')

        with patch('backend.features.warehouse_receipts.admission.resolve_receipt',
                   side_effect=inventory_preview), self.assertRaises(HTTPException) as error:
            require_standalone_receipt(cur, data, {'role':'директор'}, {}, {})
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(error.exception.detail, DUPLICATE_INVENTORY_ACT_MESSAGE)
        self.retain.assert_not_called()

    def test_other_review_messages_remain_generic(self):
        for kind, reason in [('waybill', DUPLICATE_INVENTORY_ACT_MESSAGE),
                             ('inventory_act', 'Неоднозначный документ')]:
            data = {**self.data, 'receiptDocument': {'documentType':kind}}
            with self.subTest(kind=kind), patch(
                    'backend.features.warehouse_receipts.admission.resolve_receipt',
                    return_value={'status':'review','reason':reason}), self.assertRaises(HTTPException) as error:
                require_standalone_receipt(Mock(), data, {}, {}, {})
            self.assertEqual(error.exception.status_code, 409)
            self.assertIn('требует сверки', error.exception.detail)
