"""Plain delivery acceptance by quantity does not require a scanned original."""
import unittest

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from .routes import register_supply_deliveries_module


WAREHOUSE_ROLES = ('директор', 'зам_директора', 'кладовщик', 'снабженец', 'прораб')


def client_for(role, receive):
    app = FastAPI()
    user = {'id': 4, 'role': role, 'name': 'Приёмка', 'companyId': 2}

    def current_user():
        return user

    register_supply_deliveries_module(app, {
        'CLIENT_ACCOUNT_ROLES': (),
        'DELIVERY_SELECT': 'SELECT 1',
        'PLATFORM_STAFF_ROLES': (),
        'WAREHOUSE_ROLES': WAREHOUSE_ROLES,
        'YANDEX_API_KEY': '',
        'YANDEX_FOLDER_ID': '',
        '_ensure_supply_runtime_columns': lambda cur: None,
        '_float_or_zero': lambda value: float(value or 0),
        '_fulfilment_visibility': lambda *args, **kwargs: ('TRUE', []),
        'authorize_procurement_document': lambda *args, **kwargs: None,
        'current_supplier_access_ids': lambda cur, actor: [],
        'generate_supply_delivery_check': lambda *args, **kwargs: '',
        'get_current_user': current_user,
        'get_db': lambda: None,
        'has_package_access': lambda actor, package: True,
        'limit_offset_sql': lambda limit, offset: ('', []),
        'require_project_or_warehouse_access': lambda *args: None,
        'resolve_resource_company_actor': lambda *args, **kwargs: ({}, user),
        'receive_delivery': receive,
    })
    return TestClient(app), user


class QuantityAcceptanceTests(unittest.TestCase):
    def test_foreman_accepts_by_quantity_without_a_scan(self):
        calls = []

        def receive(delivery_id, data, **kwargs):
            calls.append((delivery_id, data, kwargs))
            if kwargs.get('x_company_id') not in (None, '2'):
                raise HTTPException(403, 'Компания не соответствует поставке')
            return {'ok': True, 'invoiceId': 9}

        client, user = client_for('прораб', receive)
        response = client.put('/supply-deliveries/15/receive', json={
            'quantityAcceptance': True,
            'physicalReceiptConfirmed': True,
            'receivedQuantity': 2,
            'qualityStatus': 'Принято',
        }, headers={'X-Company-Id': '2', 'X-Company-Mode': 'company'})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['invoiceId'], 9)
        delivery_id, data, kwargs = calls[0]
        self.assertEqual(delivery_id, 15)
        self.assertEqual(data['receivedQuantity'], 2)
        self.assertEqual(data['receivedBy'], 'Приёмка')
        self.assertNotIn('originalUrls', data)
        self.assertEqual(kwargs['_current_user']['id'], user['id'])
        self.assertEqual(kwargs['x_company_id'], '2')

    def test_other_company_header_is_refused_by_the_writer(self):
        def receive(delivery_id, data, **kwargs):
            raise HTTPException(403, 'Компания не соответствует поставке')

        client, _ = client_for('кладовщик', receive)
        response = client.put('/supply-deliveries/15/receive', json={
            'quantityAcceptance': True,
            'physicalReceiptConfirmed': True,
            'receivedQuantity': 1,
        }, headers={'X-Company-Id': '99', 'X-Company-Mode': 'company'})
        self.assertEqual(response.status_code, 403, response.text)
        self.assertNotIn('invoiceId', response.json())

    def test_accountant_and_chief_engineer_cannot_accept(self):
        def receive(*args, **kwargs):
            raise AssertionError('writer must not run')

        for role in ('бухгалтер', 'главный_инженер', 'поставщик'):
            client, _ = client_for(role, receive)
            response = client.put('/supply-deliveries/15/receive', json={
                'quantityAcceptance': True,
                'physicalReceiptConfirmed': True,
                'receivedQuantity': 1,
            })
            self.assertEqual(response.status_code, 403, response.text)
            self.assertIn('Нет права', response.json()['detail'])

    def test_quantity_acceptance_requires_a_confirmed_quantity(self):
        def receive(*args, **kwargs):
            raise AssertionError('writer must not run')

        client, _ = client_for('прораб', receive)
        missing = client.put('/supply-deliveries/15/receive', json={
            'quantityAcceptance': True,
            'receivedQuantity': 1,
        })
        self.assertEqual(missing.status_code, 400, missing.text)
        empty = client.put('/supply-deliveries/15/receive', json={
            'quantityAcceptance': True,
            'physicalReceiptConfirmed': True,
            'receivedQuantity': '',
        })
        self.assertEqual(empty.status_code, 400, empty.text)
        text = client.put('/supply-deliveries/15/receive', json={
            'quantityAcceptance': True,
            'physicalReceiptConfirmed': True,
            'receivedQuantity': 'abc',
            'receivedBy': 'Чужое имя',
        })
        self.assertEqual(text.status_code, 400, text.text)
        self.assertIn('неотрицательн', text.json()['detail'].lower())

    def test_delivery_value_follows_selected_company_role(self):
        from .routes import project_delivery_prices
        records = [dict(companyId=i, pricePerUnit=100, totalPrice=300, shippedQuantity=3) for i in (2,3)]
        foreman, director = project_delivery_prices(records, {2:"прораб", 3:"директор"}, "директор")
        self.assertEqual(foreman, {"companyId":2, "shippedQuantity":3})
        self.assertEqual(director["totalPrice"], 300)

    def test_legacy_receive_still_requires_the_original(self):
        def receive(*args, **kwargs):
            raise AssertionError('writer must not run')

        client, _ = client_for('прораб', receive)
        response = client.put('/supply-deliveries/15/receive', json={
            'receivedQuantity': 1,
            'qualityStatus': 'Принято',
            'physicalReceiptConfirmed': True,
            'originalUrls': [],
        })
        self.assertEqual(response.status_code, 409, response.text)
        detail = response.json()['detail'].lower()
        self.assertIn('оригинал', detail)
        self.assertIn('накладн', detail)


    def test_receiving_keeps_quantities_and_hides_commercial_details_per_company(self):
        from .routes import project_delivery_prices
        data = dict(plannedQuantity=3, receivedQuantity=2, documentUrl='invoice', totalPrice=300,
                    pricePerUnit=100, paymentDeadline='tomorrow', aiCheckResult='price in original')
        keeper, buyer = project_delivery_prices([dict(data, companyId=i) for i in (2,3)],
                                               {2:'кладовщик',3:'снабженец'}, 'директор')
        self.assertEqual(keeper, dict(companyId=2, plannedQuantity=3, receivedQuantity=2))
        self.assertEqual(buyer, dict(data, companyId=3))


if __name__ == '__main__':
    unittest.main()
