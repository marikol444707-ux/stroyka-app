"""Opt-in real PostgreSQL + authenticated HTTP supply chain, no real suppliers.

See docs/supply-request-current-chain.md for isolated database setup. This test
does not run against a production URL or substitute authorization dependencies.
"""
from backend.features.warehouse_receipts.test_http_support import confirm_test_receipt

import datetime as dt
import os
import unittest


def install_receipt_ownership(main):
    # This case confirms a physical receipt. Keep the common fixture
    # pre-0023 for the separate tests of the ownership migration itself.
    from types import SimpleNamespace
    from unittest.mock import patch
    from backend.features.quality_journals.test_owner_migration import load_migration
    migration = load_migration()
    conn = main.get_db()
    try:
        with conn, conn.cursor() as cur, patch.object(migration, 'op', SimpleNamespace(execute=cur.execute)):
            migration.upgrade()
    finally:
        conn.close()


@unittest.skipUnless(os.environ.get("SUPPLY_CHAIN_RUN_POSTGRES") == "1",
                     "Requires an explicitly provisioned isolated PostgreSQL database")
class PostgresSupplyChainTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from backend.features.supplier_access.test_postgres_chain_support import build_fixture
        from fastapi.testclient import TestClient

        cls.main, cls.fixture, cls.cleanup = build_fixture()
        cls.addClassCleanup(cls.cleanup)
        cls.client = TestClient(cls.main.app)
        cls.addClassCleanup(cls.client.close)

    def api(self, actor, method, path, payload=None, expected=200, **extra_headers):
        token = self.main.create_auth_token(self.fixture["users"][actor], two_factor_passed=True)
        response = self.client.request(method, path, json=payload, headers={
            "Authorization": "Bearer " + token, **extra_headers,
        })
        self.assertEqual(response.status_code, expected,
                         (actor, method, path, response.status_code, response.text))
        return response.json()

    def sql(self, sql, params=()):
        conn = self.main.get_db()
        try:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                return cur.fetchall() if cur.description else []
        finally:
            conn.close()

    def setUp(self):
        # The class shares one empty database. Other suites reuse setUpClass
        # and must still start on the pre-0023 schema.
        if not self.sql("SELECT 1 WHERE to_regclass('quality_owner_bootstraps') IS NOT NULL"):
            install_receipt_ownership(self.main)
        self.sql("INSERT INTO company_requisites(company_id,full_name,inn) SELECT 2,'Synthetic buyer','7702222222' WHERE NOT EXISTS (SELECT 1 FROM company_requisites WHERE company_id=2)")

    def test_addressed_supplier_to_paid_invoice_and_exact_company_stock(self):
        f = self.fixture
        item = {key: f[key] for key in ("materialName", "quantity", "unit", "workPackage")}
        request = self.api("director", "POST", "/supply-requests", {
            "project": f["project"], "companyId": f["companyId"],
            "workPackage": f["workPackage"], "items": [item],
            "notes": "Isolated local chain; external network disabled",
        })
        request_id = request["id"]
        request_path = f"/supply-requests/{request_id}"
        self.assertEqual(self.sql(
            "SELECT status,prorab_confirmed_at,director_approved_at FROM supply_requests WHERE id=%s",
            (request_id,),
        ), [("Новая", None, None)])
        self.api("director", "POST", request_path + "/request-kp",
                 {"supplierIds": [f["supplierId"]]}, expected=400)
        self.assertEqual(self.sql("SELECT COUNT(*) FROM supplier_offers WHERE request_id=%s", (request_id,)), [(0,)])
        self.assertEqual(self.api("foreman", "PUT", request_path, {"action": "confirm_prorab"})["status"], "Утверждена")
        self.api("director", "POST", request_path + "/request-kp", {"supplierIds": [f["supplierId"]]})

        offers = self.api("supplier", "GET", "/supplier-offers")
        addressed = [row for row in offers if row["requestId"] == request_id]
        self.assertEqual(len(addressed), 1)
        offer_id = addressed[0]["id"]
        offer_path = f"/supplier-offers/{offer_id}"
        self.assertIn(request_id, [row["id"] for row in self.api("supplier", "GET", "/supply-requests")])
        self.assertNotIn(offer_id, [row["id"] for row in self.api("stranger", "GET", "/supplier-offers")])
        self.api("stranger", "PUT", offer_path, {"action": "respond", "totalPrice": 200}, expected=403)
        self.api("stranger_supplier", "PUT", offer_path,
                 {"action": "respond", "totalPrice": 200}, expected=403)

        # The supplier is not an employee of the customer. Billing must follow
        # the authorized offer, even when a different company header is sent.
        self.sql("UPDATE companies SET plan='business', plan_expires_at=%s, payment_status='active' WHERE id=%s",
                 (dt.date.today() - dt.timedelta(days=1), f["companyId"]))
        try:
            blocked = self.api("supplier", "PUT", offer_path, {"action": "respond"},
                               expected=403, **{"X-Company-Id": "1"})
            self.assertEqual(blocked["code"], "subscription_read_only")
            self.assertIn(offer_id, [row["id"] for row in self.api("supplier", "GET", "/supplier-offers")])
        finally:
            self.sql("UPDATE companies SET plan_expires_at=%s WHERE id=%s",
                     (dt.date.today() + dt.timedelta(days=30), f["companyId"]))

        self.api("supplier", "PUT", offer_path, {
            "action": "respond", "pricePerUnit": 100, "totalPrice": 200,
            "deliveryDays": 1, "paymentTerms": "Предоплата 100%", "vatIncluded": False,
            "itemsKp": [{**item, "pricePerUnit": 100, "totalPrice": 200, "deliveryDays": 1}],
        })
        self.api("director", "PUT", offer_path, {"action": "select"})
        invoice_payload = {"invoiceNumber": f"LOCAL-{request_id}", "invoiceDate": dt.date.today().isoformat(),
                           "amount": 200, "vatAmount": 0}
        invoice_id = self.api("supplier", "POST", offer_path + "/create-invoice", invoice_payload)["id"]
        replay = self.api("supplier", "POST", offer_path + "/create-invoice", invoice_payload)
        self.assertEqual(replay["id"], invoice_id)
        self.assertTrue(replay["alreadyExists"])
        ship = {"shippedQuantity": 2, "waybillNumber": f"LOCAL-{request_id}", "waybillDate": dt.date.today().isoformat()}
        # Credit shipment is allowed; this scenario pays the invoice before shipment.
        self.api("accountant", "PUT", f"/supplier-invoices/{invoice_id}",
                 {"status": "Утверждён", "approvedBy": "Local finance"})
        self.api("accountant", "PUT", f"/supplier-invoices/{invoice_id}", {
            "status": "Оплачен", "paidAmount": 200, "paidAt": dt.date.today().isoformat(), "paidBy": "Local finance",
        })
        # Mirror the current finance UI's separate ledger request. This proves
        # its happy path, not atomicity across the two HTTP requests.
        payment = self.api("accountant", "POST", "/project-payments", {
            "projectName": f["project"], "workPackage": f["workPackage"], "amount": 200,
            "note": f"Оплата счёта LOCAL №LOCAL-{request_id}",
            "date": dt.date.today().isoformat(), "paidBy": "Local finance",
        })
        self.assertEqual(self.sql("SELECT company_id,amount FROM project_payments WHERE id=%s", (payment["id"],)),
                         [(f["companyId"], 200)])
        shipment = self.api("supplier", "POST", offer_path + "/ship", ship)
        delivery_id = shipment["id"]  # Single-line API returns the delivery itself.
        receipt = {"receivedQuantity": 2, "qualityStatus": "Принято", "receivedBy": "Local foreman"}
        received = confirm_test_receipt(self, "foreman", delivery_id, receipt)
        self.assertTrue(received["invoiceId"])
        replay = confirm_test_receipt(self, "foreman", delivery_id, receipt)
        self.assertEqual(self.sql("SELECT company_id,project_id FROM material_inspection_journal WHERE delivery_id=%s",
                                  (delivery_id,)), [(f["companyId"], f["projectId"])])
        self.assertTrue(replay["alreadyReceived"])
        self.assertEqual(replay["invoiceId"], received["invoiceId"])
        self.assertEqual(self.sql("SELECT company_id,quantity FROM materials WHERE project=%s AND name=%s",
                                  (f["project"], f["materialName"])), [(f["companyId"], 2)])
        self.assertEqual(self.sql("SELECT company_id,status FROM supply_requests WHERE id=%s", (request_id,)),
                         [(f["companyId"], "Поставлено")])
        self.assertEqual(self.sql("SELECT company_id,status,paid_amount FROM supplier_invoices WHERE id=%s", (invoice_id,)),
                         [(f["companyId"], "Оплачен", 200)])
        self.assertEqual(self.sql("SELECT company_id,vat FROM warehouse_invoices WHERE supply_delivery_id=%s", (delivery_id,)),
                         [(f["companyId"], "Без НДС")])
        self.assertEqual(self.sql("SELECT company_id,quantity FROM warehouse_history WHERE source_type='supply_delivery' AND source_id=%s",
                                  (str(delivery_id),)), [(f["companyId"], 2)])

    def approved_extra_item(self, name, supplier="supplier"):
        f = self.fixture
        if not self.sql("""SELECT 1 FROM information_schema.columns WHERE table_schema='public'
                           AND table_name='warehouse_history' AND column_name='project_id'"""):
            install_receipt_ownership(self.main)
        self.sql("INSERT INTO company_requisites(company_id,full_name,inn) SELECT 2,'Synthetic buyer','7702222222' WHERE NOT EXISTS (SELECT 1 FROM company_requisites WHERE company_id=2)")
        item = dict(materialName=name, quantity=2, unit="шт", workPackage=f["workPackage"])
        request = self.api("foreman", "POST", "/supply-requests", dict(
            project=f["project"], projectId=f["projectId"], companyId=2,
            workPackage=f["workPackage"], items=[item]))
        rid = request["id"]
        path = f"/supply-requests/{rid}"
        self.assertTrue(request["outsideEstimate"])
        self.api("foreman", "PUT", path, dict(action="confirm_prorab"), expected=403)
        self.api("director", "PUT", path, dict(action="approve_director"))
        supplier_id = self.sql("SELECT id FROM suppliers WHERE user_id=%s", (f["users"][supplier]["id"],))[0][0]
        self.api("director", "POST", path + "/request-kp", dict(supplierIds=[supplier_id]))
        offer = next(row for row in self.api(supplier, "GET", "/supplier-offers")
                     if row["requestId"] == rid)
        url = "/supplier-offers/" + str(offer["id"])
        self.api(supplier, "PUT", url, dict(
            action="respond", pricePerUnit=100, totalPrice=200, deliveryDays=1,
            paymentTerms="Постоплата", vatIncluded=False,
            itemsKp=[dict(item, pricePerUnit=100, totalPrice=200, deliveryDays=1)]))
        self.api("director", "PUT", url, dict(action="select"))
        today = dt.date.today().isoformat()
        invoice = self.api(supplier, "POST", url + "/create-invoice", dict(
            invoiceNumber=f"OUT-{rid}", invoiceDate=today, amount=200, vatAmount=0))
        self.api("accountant", "PUT", f"/supplier-invoices/{invoice['id']}", dict(
            status="Утверждён", approvedBy="Local finance"))
        return rid, url, today, item

    def appointed_master(self):
        from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
        f = self.fixture
        if "мастер" in f["users"]:
            return f["users"]["мастер"]
        CompanyBoundaries.add_role(self, "мастер")
        master = f["users"]["мастер"]
        for table in ("users", "user_company_roles"):
            column = "id" if table == "users" else "user_id"
            self.sql(f"UPDATE {table} SET assigned_packages=(SELECT assigned_packages FROM {table} "
                     f"WHERE {column}=%s AND company_id=2) WHERE {column}=%s AND company_id=2",
                     (f["users"]["foreman"]["id"], master["id"]))
        return master

    def test_warehouse_receivers_only_include_active_users_of_the_selected_project(self):
        from ..company_context.test_december_boundaries_postgres import CompanyBoundaries
        CompanyBoundaries.add_role(self, "кладовщик")
        master = self.appointed_master()
        path = "/material-transfers/recipients?project_id=" + str(self.fixture["projectId"])
        for role in ("director", "кладовщик"):
            self.assertIn(dict(userId=master["id"], name=master["name"], role="мастер"),
                          self.api(role, "GET", path))
        self.api("stranger", "GET", path, expected=404)
        self.api("мастер", "GET", path, expected=403)
        self.sql("UPDATE user_company_roles SET active=false WHERE user_id=%s", (master["id"],))
        try:
            self.assertNotIn(master["id"], [r["userId"] for r in self.api("кладовщик", "GET", path)])
        finally:
            self.sql("UPDATE user_company_roles SET active=true WHERE user_id=%s", (master["id"],))

    def test_director_outside_estimate_through_actual_receipt(self):
        from unittest.mock import patch
        f = self.fixture
        name = "Тестовая вставка Р6"
        rid, url, today, item = self.approved_extra_item(name)
        delivery = self.api("supplier", "POST", url + "/ship", dict(
            shippedQuantity=2, waybillNumber=f"OUT-{rid}", waybillDate=today))
        did = delivery["id"]
        receipt = dict(receivedQuantity=2, qualityStatus="Принято")
        with patch.dict(os.environ, OWNED_DELIVERY_SOURCES_ENABLED="1", OWNED_DELIVERY_QUALITY_ENABLED="1"):
            accepted = confirm_test_receipt(self, "foreman", did, receipt)
            retry = confirm_test_receipt(self, "foreman", did, receipt)
        self.assertTrue(retry["alreadyReceived"])
        self.assertEqual(retry["invoiceId"], accepted["invoiceId"])
        self.assertEqual(self.sql("SELECT company_id,project_id,supply_request_id FROM warehouse_invoices "
                                  "WHERE supply_delivery_id=%s", (did,)), [(2, f["projectId"], rid)])
        self.assertEqual(self.sql("SELECT company_id,quantity FROM materials WHERE name=%s", (name,)), [(2, 2)])
        self.assertEqual(self.sql("SELECT company_id,project_id,quantity FROM warehouse_history "
                                  "WHERE source_type='supply_delivery' AND source_id=%s", (did,)),
                         [(2, f["projectId"], 2)])
        self.assertEqual(self.sql("SELECT status FROM supply_requests WHERE id=%s", (rid,)), [("Поставлено",)])
        self.assertEqual(self.sql("SELECT company_id,project_id FROM material_inspection_journal "
                                  "WHERE delivery_id=%s", (did,)), [(2, f["projectId"])])

        from ..warehouse_invoices.routes import receipt_quantities
        public = next(r for r in self.api("foreman", "GET", "/warehouse-invoices")
                      if r["id"] == accepted["invoiceId"])
        self.assertFalse({"total", "price", "estimateControl"} & set(public["items"][0]))
        self.assertEqual(self.api("foreman", "GET", "/supplier-invoices"), [])
        view = receipt_quantities(public)
        self.assertEqual((view["companyId"],view["projectId"],view["supplyDeliveryId"]), (2,f["projectId"],did))
        self.assertTrue(view["items"][0]["outsideEstimate"])
        self.assertEqual(view["items"][0]["invoiceLineIndex"], 0)
        self.assertFalse({"total","price","estimateControl"} & set(view["items"][0]))
        master = self.appointed_master()
        issue = dict(**item, fromLocation=f["project"], projectName=f["project"],
                     projectId=f["projectId"], companyId=2, toPerson=master["name"],
                     toUserId=master["id"], toPersonRole="мастер")
        self.api("foreman", "POST", "/material-transfers", issue, expected=400)
        issue.update(invoiceId=accepted["invoiceId"], invoiceLineIndex=0)
        transfer = self.api("foreman", "POST", "/material-transfers", issue)
        self.api("мастер", "PUT", f"/material-transfers/{transfer['id']}/sign")
        self.assertEqual(self.sql("SELECT company_id,project_id,signed,invoice_id FROM material_transfers "
                                  "WHERE id=%s", (transfer["id"],)), [(2, f["projectId"], True, accepted["invoiceId"])])
        self.assertEqual(self.sql("SELECT quantity FROM materials WHERE company_id=2 AND name=%s", (name,)), [(0,)])
        back = dict(issue, quantity=0.5)
        returned = self.api("мастер", "POST", "/material-transfers/return", dict(back, invoiceId=999999))
        self.assertEqual(self.sql("SELECT source_invoice_id,source_invoice_line_index FROM warehouse_history "
                                  "WHERE company_id=2 AND id=%s", (returned["id"],)), [(accepted["invoiceId"], 0)])
        self.assertEqual(self.sql("SELECT quantity FROM materials WHERE company_id=2 AND name=%s", (name,)), [(0.5,)])
        again = self.api("foreman", "POST", "/material-transfers", back)
        self.api("мастер", "PUT", f"/material-transfers/{again['id']}/sign")
        self.assertEqual(self.sql("SELECT quantity FROM materials WHERE company_id=2 AND name=%s", (name,)), [(0,)])

        contract = self.sql("""INSERT INTO brigade_contracts(company_id,project_id,project_name,
                brigade_name,contractor_id,status) VALUES(2,%s,%s,%s,%s,'Подписан') RETURNING id""",
                (f['projectId'], f['project'], master['name'], master['id']))[0][0]
        task = self.sql("""INSERT INTO brigade_contract_items(contract_id,description,unit,quantity,
                price_brigade,work_package) VALUES(%s,'Установка вставки','шт',2,10,%s) RETURNING id""",
                (contract, f["workPackage"]))[0][0]
        report = dict(masterId=master["id"], masterName=master["name"], project=f["project"],
                      description="Установка вставки", unit="шт", quantity=2, date=today,
                      workPackage=f["workPackage"], contractItemId=task,
                      materialsUsed=[dict(name=name, unit="шт", quantity=2)])
        journal = self.api("мастер", "POST", "/work-journal", report)
        self.api("foreman", "PUT", "/work-journal/"+str(journal["id"]),
                 dict(status="Подтверждено", confirmedBy=f["users"]["foreman"]["name"]))
        self.api("мастер", "POST", "/material-transfers/return", back, expected=400)
        self.assertEqual(self.sql("SELECT status,quantity FROM work_journal WHERE company_id=2 AND id=%s",
                                  (journal["id"],)), [("Подтверждено",2)])
        self.assertEqual(self.sql("SELECT quantity FROM warehouse_history WHERE company_id=2 AND project_id=%s "
                                  "AND type='расход (работа мастера)' AND material=%s",
                                  (f["projectId"],name)), [(2,)])
        self.assertEqual(self.sql("SELECT quantity FROM materials WHERE company_id=2 AND name=%s", (name,)), [(0,)])


    def test_two_outside_lots_do_not_share_limits_or_guess_an_ambiguous_return(self):
        from unittest.mock import patch
        f = self.fixture
        name = "Тестовая вставка Р7"
        rid, url, today, item = self.approved_extra_item(name)
        invoices = []
        for batch, state in ((1, "Частично поставлено"), (2, "Поставлено")):
            shipment = dict(shippedQuantity=1, waybillNumber=f"BATCH-{rid}-{batch}", waybillDate=today)
            did = self.api("supplier", "POST", url + "/ship", shipment)["id"]
            self.assertEqual(self.api("supplier", "POST", url + "/ship", shipment)["id"], did)
            with patch.dict(os.environ, OWNED_DELIVERY_SOURCES_ENABLED="1", OWNED_DELIVERY_QUALITY_ENABLED="1"):
                accepted = confirm_test_receipt(self, "foreman", did)
                replay = confirm_test_receipt(self, "foreman", did)
            self.assertTrue(replay["alreadyReceived"])
            self.assertEqual(accepted["invoiceId"], replay["invoiceId"])
            invoices.append(accepted["invoiceId"])
            self.assertEqual(self.sql("SELECT status FROM supply_requests WHERE company_id=2 AND id=%s", (rid,)),
                             [(state,)])
            self.assertEqual(self.sql("SELECT quantity FROM materials WHERE company_id=2 AND name=%s", (name,)),
                             [(batch,)])
        self.assertNotEqual(*invoices)
        self.api("supplier", "POST", url + "/ship",
                 dict(shippedQuantity=1, waybillNumber=f"BATCH-{rid}-3", waybillDate=today), expected=409)
        self.assertEqual(self.sql("SELECT count(*) FROM warehouse_invoices WHERE company_id=2 "
                                  "AND supply_request_id=%s", (rid,)), [(2,)])
        master = self.appointed_master()
        transfer = dict(item, fromLocation=f["project"], projectName=f["project"],
                        projectId=f["projectId"], companyId=2, toPerson=master["name"],
                        toUserId=master["id"], toPersonRole="мастер", invoiceLineIndex=0)
        # There are two units on hand but only one on the first receipt.
        self.api("foreman", "POST", "/material-transfers",
                 dict(transfer, invoiceId=invoices[0], quantity=1.5), expected=409)
        for invoice in invoices:
            issued = self.api("foreman", "POST", "/material-transfers",
                              dict(transfer, invoiceId=invoice, quantity=1))
            self.api("мастер", "PUT", f"/material-transfers/{issued['id']}/sign")
        # A caller cannot reopen a chosen lot by sending its id on a pooled personal return.
        back = self.api("мастер", "POST", "/material-transfers/return",
                        dict(transfer, invoiceId=invoices[0], quantity=0.5))
        self.assertEqual(self.sql("SELECT source_invoice_id,source_invoice_line_index FROM warehouse_history "
                                  "WHERE company_id=2 AND id=%s", (back["id"],)), [(None,None)])
        for invoice in invoices:
            self.api("foreman", "POST", "/material-transfers",
                     dict(transfer, invoiceId=invoice, quantity=0.5), expected=409)
        self.assertEqual(self.sql("SELECT quantity FROM materials WHERE company_id=2 AND name=%s", (name,)),
                         [(0.5,)])
        self.assertEqual(self.sql("SELECT invoice_id,sum(quantity) FROM material_transfers "
                                  "WHERE company_id=2 AND material_name=%s GROUP BY invoice_id ORDER BY invoice_id",
                                  (name,)), [(invoices[0],1),(invoices[1],1)])


    def test_same_item_two_suppliers_return_and_reissue_by_exact_receipt(self):
        from unittest.mock import patch
        f = self.fixture
        name = "Учебная вставка 2 поставщика"
        second = self.sql("SELECT id FROM suppliers WHERE user_id=%s",
                          (f["users"]["stranger_supplier"]["id"],))[0][0]
        self.sql("""INSERT INTO company_supplier_links(company_id,supplier_id,platform_account_id)
                    VALUES (2,%s,1) ON CONFLICT DO NOTHING""", (second,))
        invoices = []
        requests = []
        for supplier, other in (("supplier","stranger_supplier"),("stranger_supplier","supplier")):
            rid, url, today, item = self.approved_extra_item(name, supplier)
            requests.append(rid)
            batch = dict(shippedQuantity=2, waybillNumber=f"TWO-{rid}", waybillDate=today)
            shipment = self.api(supplier,"POST",url+"/ship",batch)["id"]
            self.assertNotIn(shipment,[r["id"] for r in self.api(other,"GET","/supply-deliveries")])
            with patch.dict(os.environ, OWNED_DELIVERY_SOURCES_ENABLED="1", OWNED_DELIVERY_QUALITY_ENABLED="1"):
                accepted = confirm_test_receipt(self,"foreman",shipment,{"receivedQuantity":2})
                repeat = confirm_test_receipt(self,"foreman",shipment,{"receivedQuantity":2})
            self.assertTrue(repeat["alreadyReceived"])
            self.assertEqual(accepted["invoiceId"],repeat["invoiceId"])
            invoices.append(accepted["invoiceId"])
        self.assertNotEqual(*invoices)

        def balances():
            return self.sql("""SELECT request_id, supplier_id, amount, COALESCE(paid_amount,0), status
                               FROM supplier_invoices WHERE company_id=2 AND request_id=ANY(%s)
                               ORDER BY request_id""", (requests,))

        before = balances()
        self.assertEqual([row[:4] for row in before],
                         [(requests[0], f["supplierId"], 200, 0), (requests[1], second, 200, 0)])

        def stock():
            return self.sql("SELECT sum(quantity) FROM materials WHERE company_id=2 AND name=%s",(name,))[0][0]
        self.assertEqual(stock(),4)
        master = self.appointed_master()
        body = dict(item, fromLocation=f["project"],projectName=f["project"],projectId=f["projectId"],
                    companyId=2,toPerson=master["name"],toUserId=master["id"],toPersonRole="мастер",invoiceLineIndex=0)

        def issue(invoice,qty,expected=200):
            posted = self.api("foreman","POST","/material-transfers",dict(body,invoiceId=invoice,quantity=qty),
                              expected=expected)
            if expected == 200:
                self.api("мастер","PUT",f"/material-transfers/{posted['id']}/sign")

        issue(invoices[0],2)
        issue(invoices[0],0.5,409)
        # The only possible source is the first supplier even if the caller names another one.
        returned = self.api("мастер","POST","/material-transfers/return",
                            dict(body,invoiceId=invoices[1],quantity=0.5))
        self.assertEqual(self.sql("SELECT source_invoice_id FROM warehouse_history WHERE id=%s",
                                  (returned["id"],)),[(invoices[0],)])
        self.assertEqual(stock(),2.5)
        issue(invoices[0],0.51,409)
        issue(invoices[0],0.5)
        issue(invoices[1],2)
        self.assertEqual(stock(),0)
        endpoint = "/material-transfers/return"
        def preview():
            return self.api("мастер", "POST", endpoint, dict(body, previewOnly=True))["sources"]
        options = preview()
        self.assertEqual([r["invoiceId"] for r in options], invoices)
        self.assertEqual([float(r["available"]) for r in options], [2, 2])
        self.assertEqual([r["number"] for r in options], [f"TWO-{rid}" for rid in requests])
        self.assertFalse(any("price" in r or "amount" in r for r in options))
        def part(index, amount):
            return dict(invoiceId=invoices[index], quantity=amount, expectedReturned=options[index]["returned"])
        def back(parts, amount, expected=200, confirmed=True):
            return self.api("мастер","POST",endpoint,dict(body, quantity=amount, returnSources=parts,
                            confirmed=confirmed), expected=expected)
        back([part(0, 1)], 1, 400, confirmed=False)
        back([part(0, 1), dict(part(1, 1), invoiceId=999999)], 2, 409)
        back([part(0, 1), part(0, 1)], 2, 409)
        back([part(1, 2.1)], 2.1, 409)
        back([part(0, 1)], 0.5, 400)
        self.assertEqual(stock(), 0)
        parts = [part(0, "0.25"), part(1, "0.75")]
        split = back(parts, 1)
        self.assertEqual(stock(), 1)
        self.assertEqual(self.sql("""SELECT source_invoice_id,source_invoice_line_index,quantity
            FROM warehouse_history WHERE company_id=2 AND id=ANY(%s) ORDER BY id""", (split["historyIds"],)),
            [(invoices[0],0,0.25),(invoices[1],0,0.75)])
        back(parts, 1, 409)
        self.assertEqual([float(r["available"]) for r in preview()], [1.75, 1.25])
        issue(invoices[0], 0.26, 409)
        issue(invoices[1], 0.76, 409)
        self.assertEqual(stock(), 1)
        issue(invoices[1], 0.75)
        issue(invoices[0], 0.25)
        self.assertEqual(stock(), 0)
        self.assertEqual(balances(), before)
        pooled = self.api("мастер","POST","/material-transfers/return",dict(body,quantity=0.5))
        self.assertEqual(self.sql("SELECT source_invoice_id FROM warehouse_history WHERE id=%s",
                                  (pooled["id"],)),[(None,)])
        for invoice in invoices:
            issue(invoice, 0.5, 409)
            self.assertEqual(stock(), 0.5)
            self.assertEqual(balances(), before)

        self.check_mixed_consumption(body, invoices, preview, stock)
        self.assertEqual(balances(), before)

    def check_mixed_consumption(self, body, invoices, preview, stock):
        from unittest.mock import patch
        from uuid import uuid4
        from backend.features.supplier_payments.test_cancellations_postgres import migration

        conn = self.main.get_db()
        try:
            with conn, conn.cursor() as cur:
                migration(cur, '0024_company_material_aliases.py')
                migration(cur, '0027_work_material_accounting.py')
        finally:
            conn.close()
        f = self.fixture
        master = f['users']['мастер']
        contract = self.sql("""INSERT INTO brigade_contracts(company_id,project_id,project_name,
                brigade_name,contractor_id,status) VALUES(2,%s,%s,%s,%s,'Подписан') RETURNING id""",
                (f['projectId'], f['project'], master['name'], master['id']))[0][0]
        task = self.sql("""INSERT INTO brigade_contract_items(contract_id,description,unit,quantity,
                price_brigade,work_package) VALUES(%s,'Монтаж вставок','шт',3,10,%s) RETURNING id""",
                (contract, f['workPackage']))[0][0]
        options = preview()
        parts = [dict(invoiceId=r['invoiceId'], quantity=q, expectedReturned=r['returned'])
                 for r, q in zip(options, ['2', '1'])]
        def post(sources, expected=200, confirmed=True):
            material = dict(name=body['materialName'], unit='шт', workPackage=f['workPackage'],
                            quantity=3, personalQuantity=3, warehouseQuantity=0,
                            receiptsConfirmed=confirmed, personalReceipts=sources)
            payload = dict(project=f['project'], projectId=f['projectId'], masterId=master['id'],
                           masterName=master['name'], description='Монтаж вставок', unit='шт', quantity=3,
                           date=dt.date.today().isoformat(), workPackage=f['workPackage'], contractItemId=task,
                           materialAccountingVersion=2, requestId=str(uuid4()), materialsUsed=[material])
            result = self.api('мастер', 'POST', '/work-journal', payload, expected=expected)
            if expected == 200:
                self.assertEqual(self.api('мастер', 'POST', '/work-journal', payload)['id'], result['id'])
                return '/work-journal/' + str(result['id'])

        with patch.dict(os.environ, WORK_MATERIAL_ACCOUNTING_ENABLED='1'):
            post(parts, 400, confirmed=False)
            post([dict(parts[0], invoiceId=999999), parts[1]], 409)
            post([parts[0], dict(parts[1], invoiceId=invoices[0])], 409)
            post([parts[0], dict(parts[1], quantity='0.5')], 400)
            path = post(parts)
            self.api('foreman','PUT',path,dict(status='Подтверждено',confirmedBy=f['users']['foreman']['name']))
            rows = self.api('мастер','GET',path + '/material-accounting')['entries']
            self.assertEqual([(r['receipt']['invoiceId'],r['quantity']) for r in rows],
                             [(invoices[0],2),(invoices[1],1)])
            self.assertEqual([(s['invoiceId'],float(s['available'])) for s in preview()], [(invoices[1],0.5)])
            self.api('мастер','POST','/material-transfers/return',dict(body,confirmed=True,quantity=0.25,
                     returnSources=[dict(parts[0],quantity='0.25')]),expected=409)

            def correct(n, old, new, expected=200):
                data = dict(requestId=str(uuid4()), entryId=rows[n]['id'], quantity=new,
                            expectedQuantity=old, reason='Уточнение расхода тестовой партии')
                return self.api('director','POST',path + '/material-corrections',data,expected=expected)
            correct(0,2,2.25,409)
            correct(0,2,1.75)
            self.assertEqual([float(r['available']) for r in preview()], [0.25,0.75])
            correct(0,1.75,2)
            correct(1,1,1.5)
            self.assertEqual(preview(), [])
            self.assertEqual(stock(),0.5)
            self.assertEqual(self.sql("""SELECT source_invoice_id,source_invoice_line_index,sum(quantity)
                FROM warehouse_history WHERE company_id=2 AND project_id=%s AND material=%s
                AND source_type='work_material_entry' GROUP BY 1,2 ORDER BY 1""",
                (f['projectId'],body['materialName'])),[(invoices[0],0,2),(invoices[1],0,1.5)])


if __name__ == "__main__":
    unittest.main()
