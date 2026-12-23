import copy
import unittest
from pathlib import Path
from backend.features.customer_cabinet.estimates import (
    customer_estimate_sections,
    customer_estimate_total,
)

class CustomerEstimateTest(unittest.TestCase):
    def test_internal_and_unknown_metadata_are_not_published(self):
        source = [{'id': 7, 'name': 'Отделка', 'internalNotes':'secret', 'items': [{
            'id': 9, 'name':'Стены','quantity':10,'unit':'м2','priceWork':100,'priceMaterial':20,
            'executionPricePerUnit':40,'internalPricePerUnit':30,'masterPricePerUnit':25,
            'priceBrigade':10,'futureInternalField':{'secret':123},'notes':'internal',
        }]}]
        original=copy.deepcopy(source)
        self.assertEqual(customer_estimate_sections(source), [{'id':7,'name':'Отделка','items':[{
            'id':9,'name':'Стены','quantity':10,'unit':'м2','priceWork':100,'priceMaterial':20}]}])
        self.assertEqual(source,original)

    def test_imported_customer_totals_and_adjustments_survive(self):
        rows=[{'name':'Импорт','items':[
            {'name':'Работа','type':'work','isImported':True,'totalWork':1000,'totalMaterial':300,'quantity':2},
            {'name':'Коррекция','type':'adjustment','itemType':'adjustment','isImported':True,'lineTotal':-50},
        ]}]
        self.assertEqual(customer_estimate_sections(rows),rows)

    def test_unexpected_nested_data_in_public_field_is_not_a_bypass(self):
        self.assertEqual(customer_estimate_sections([{'name':{'secret':2},'items':[
            None, 'invalid', {'name':'Работа','priceWork':{'secret':1}, 'workKey':{'internal':42}, 'quantity':[10]}]}]),
            [{'items':[{'name':'Работа'}]}])
        self.assertEqual(customer_estimate_sections(None),[])

    def test_contract_prices_stay_and_internal_cost_columns_are_removed(self):
        source = [{'name': 'Договор', 'items': [{
            'name': 'Штукатурка', 'unit': 'м2', 'quantity': 8,
            'priceWork': 500, 'priceMaterial': 120, 'customerPricePerUnit': 620,
            'customerTotal': 4960, 'price': 620,
            'executionPricePerUnit': 200, 'internalPricePerUnit': 180,
            'masterPricePerUnit': 150, 'contractorPricePerUnit': 160,
            'executorPricePerUnit': 140, 'executionPriceMode': 'percent_40',
            'baseUnitPrice': 90, 'baseTotal': 720, 'costCoefficient': 1.2,
            'resourceCost': 80, 'priceBase': 70, 'estimatedCost': 4960,
            'priceBrigade': 200, 'priceSmeta': 620,
            'supplierPrice': 40, 'purchasePrice': 35, 'priceSupplier': 30,
            'margin': 180, 'profit': 200, 'marginPercent': 36,
        }]}]
        item = customer_estimate_sections(source)[0]['items'][0]
        self.assertEqual(item['priceWork'], 500)
        self.assertEqual(item['priceMaterial'], 120)
        self.assertEqual(item['customerPricePerUnit'], 620)
        self.assertEqual(item['quantity'], 8)
        self.assertEqual(item['estimatedCost'], 4960)
        for hidden in (
            'executionPricePerUnit', 'internalPricePerUnit', 'masterPricePerUnit',
            'contractorPricePerUnit', 'executorPricePerUnit', 'executionPriceMode',
            'baseUnitPrice', 'baseTotal', 'costCoefficient', 'resourceCost', 'priceBase',
            'priceBrigade', 'priceSmeta', 'supplierPrice', 'purchasePrice', 'priceSupplier',
            'margin', 'profit', 'marginPercent',
        ):
            self.assertNotIn(hidden, item)
        self.assertEqual(customer_estimate_total(source), 4960)

    def test_saved_version_detail_uses_the_same_customer_projection(self):
        source = (Path(__file__).resolve().parents[1] / "estimate_versions" / "routes.py").read_text(encoding="utf-8")
        self.assertIn('actor.get("role") == "заказчик"', source)
        self.assertIn("customer_estimate_sections(sections)", source)
        self.assertIn("customer_estimate_total(sections)", source)

class CustomerEstimateRouteTest(unittest.TestCase):
    """Execute the real list/detail bodies with controlled repository rows."""
    @classmethod
    def setUpClass(cls):
        import ast
        from pathlib import Path
        backend=Path(__file__).resolve().parents[2]
        cls.path=backend/'features'/'estimates'/'calculations.py'
        cls.routes_path=backend/'features'/'estimates'/'routes.py'
        cls.tree=ast.parse(cls.path.read_text())
        cls.routes_tree=ast.parse(cls.routes_path.read_text())

    def response(self, name, role, summary=False):
        import ast
        import json
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        from backend.features.estimate_access import service
        sections=[{'name':'Отделка','items':[{'name':'Стена','quantity':10,'priceWork':100,'priceMaterial':20,'executionPricePerUnit':40,'internalNotes':'private'}]}]
        row=(7,1,'Лицей','Смета','1',json.dumps(sections),'Заказчик','Основная',False,'Активная',None,0,None,1,73)
        cur=Mock(); cur.fetchall.return_value=[row];cur.fetchone.return_value=row
        conn=Mock();conn.cursor.return_value=cur
        actor={'companyId':1,'role':role}
        helper_names={'_estimate_response_payload_from_row','_estimate_sections_total_for_summary','_estimate_item_total_for_summary'}
        functions=[]
        sources=((self.routes_tree, {name}), (self.tree, helper_names))
        for tree, selected in sources:
            for original in ast.walk(tree):
                if isinstance(original,ast.FunctionDef) and original.name in selected:
                    node=copy.deepcopy(original);node.decorator_list=[];node.returns=None
                    for arg in node.args.args+node.args.kwonlyargs: arg.annotation=None
                    if node.name==name:
                        node.args.defaults=[ast.Constant(None) for _ in node.args.defaults]
                    functions.append(node)
        from decimal import Decimal
        from ..money import cents
        namespace={
            "Decimal":Decimal, "cents":cents,
            'get_db':lambda:conn,'psycopg2':SimpleNamespace(extras=SimpleNamespace(RealDictCursor=object)),
            '_resolve_work_company_context':lambda *a,**kw:{},'effective_company_actors':lambda *a:[actor],
            'PACKAGE_LIMIT_ROLES':(), 'WORKER_EXECUTION_ROLES':('мастер',),
            '_normalize_estimate_adjustment_rows':lambda value:(value,False),
            '_safe_float':lambda value:float(value or 0),
        }
        exec(compile(ast.fix_missing_locations(ast.Module(body=functions,type_ignores=[])),str(self.path),'exec'),namespace)
        with patch.object(service,'estimate_visibility_filter',return_value=('TRUE',[])), patch.object(service,'resolve_estimate_parent',return_value={'id':1,'companyId':1}):
            kwargs={'current_user':actor}
            if name=='get_estimate_detail': kwargs['id']=7
            else: kwargs['summary']=summary
            result=namespace[name](**kwargs)
        return result[0] if isinstance(result,list) else result

    def test_customer_list_and_detail_exclude_internal_rates_preserve_total(self):
        for name in ('get_estimates','get_estimate_detail'):
            with self.subTest(route=name):
                result=self.response(name,'заказчик')
                item=result['sections'][0]['items'][0]
                self.assertNotIn('executionPricePerUnit',item)
                self.assertNotIn('internalNotes',item)
                self.assertEqual(result['total'],1200)

    def test_director_internal_rates_are_preserved(self):
        for name in ('get_estimates','get_estimate_detail'):
            with self.subTest(route=name):
                result=self.response(name,'директор')
                self.assertEqual(result['sections'][0]['items'][0]['executionPricePerUnit'],40)
                self.assertEqual(result['total'],1200)

    def test_list_summary_and_detail_expose_current_revision(self):
        for name, summary in (('get_estimates', False), ('get_estimates', True), ('get_estimate_detail', False)):
            with self.subTest(route=name, summary=summary):
                result = self.response(name, 'директор', summary=summary)
                self.assertEqual(result['revision'], 73)
                self.assertEqual(result['companyId'], 1)
                self.assertEqual(result['sectionsLoaded'], not summary)
