"""Functional checks for RFQ access limited to an emailed recipient."""
import json
from datetime import datetime, timedelta, timezone
from unittest import TestCase
from unittest.mock import MagicMock, Mock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

from ..supplier_access.offer_party_snapshot import validate_offer_party_snapshot
from ..route_access.inventory import collect_routes, load_inventory
from ..invite_codes.supplier_relationship import require_guest_quote_invite_email
from . import email_quote as quote


class EmailQuoteTests(TestCase):
    def setUp(self):
        self.cursor = Mock()
        self.offer = {
            "id": 11, "request_id": 13, "company_id": 2, "supplier_id": 5,
            "project": "Учебный объект", "status": "Ожидает ответа", "responded_at": None,
            "buyer_name": "Компания заказчика", "supplier_name": "Поставщик",
            "request_status": "КП запрошены", "recipient_id": 19, "supplier_user_id": 23,
            "generation": "1.25", "recipient_email": "supplier@example.test",
            "company_active": True, "link_status": "Активный",
            "response_due_at": datetime.now(timezone.utc) + timedelta(hours=2),
        }
        self.lines = [
            {"materialName": "Цемент", "quantity": 3, "unit": "кг", "workPackage": "Основная"},
        ]

    def token(self):
        with patch.object(quote, "_find", return_value=self.offer):
            url = quote.issue_email_quote_url(self.cursor, 13, 2, 19, "supplier@example.test")
        self.assertIn("/app?rfq=1#", url)
        self.assertNotIn("supplier@example.test", url)
        return url.split("#", 1)[1]

    def test_scoped_link_returns_only_assigned_lines(self):
        claims = quote._claims(self.token())
        with (patch.object(quote, "_find", return_value=self.offer) as find,
              patch.object(quote, "offer_scope", return_value={"requested": self.lines})):
            issued_offer, scope, lines = quote._open(self.cursor, claims)
        find.assert_called_once_with(self.cursor, 19, 13, 2, lock=False)
        self.assertEqual((issued_offer["id"], scope["requested"], lines), (11, self.lines, self.lines))

    def test_changed_recipient_and_used_offer_reject_old_link(self):
        claims = quote._claims(self.token())
        for change in ({"company_id": 8}, {"supplier_id": 99}, {"id": 50},
                       {"recipient_email": "other@example.test"}, {"generation": "2.50"},
                       {"status": "Получено"}, {"request_status": "Отменена"},
                       {"link_status": "Архивный"}, {"company_active": False},
                       {"response_due_at": datetime.now(timezone.utc) - timedelta(seconds=1)}):
            with self.subTest(change=change), patch.object(quote, "_find", return_value=dict(self.offer, **change)):
                with self.assertRaises(HTTPException) as error:
                    quote._open(self.cursor, claims)
                self.assertEqual(error.exception.status_code, 401)

    def test_guest_quote_is_tied_to_the_unclaimed_card_and_email(self):
        guest = dict(self.offer, supplier_user_id=None, email_notification_status="В очереди email")
        self.cursor.fetchmany.side_effect = [[], [guest], [guest]]
        found = quote._find(self.cursor, 19, 13, 2, lock=True)
        self.assertEqual(found["supplier_user_id"], None)
        sql, params = self.cursor.execute.call_args.args
        self.assertEqual(params, (19, 13, 2))
        self.assertIn("allow_guest_quote", sql)
        self.assertIn("other.id<>l.id", sql)
        recipient = quote.load_guest_email_recipient(self.cursor, 13, 2, 19)
        self.assertEqual(recipient["email"], "supplier@example.test")
        self.assertEqual(recipient["target_supplier_id"], 5)
        with patch.object(quote, "_find", return_value=guest):
            self.assertIsNone(quote.issue_email_quote_url(self.cursor, 13, 2, 19, "other@example.test"))
            url = quote.issue_email_quote_url(self.cursor, 13, 2, 19, "supplier@example.test")
        claims = quote._claims(url.split("#", 1)[1])
        with patch.object(quote, "_find", return_value=self.offer), self.assertRaises(HTTPException):
            quote._open(self.cursor, claims)

    def test_unrelated_token_returns_generic_error_without_database(self):
        get_db = Mock()
        app = FastAPI()
        quote.register_email_quote_routes(app, get_db)
        token = quote._signed_flow_token({"purpose": "2fa_login"})
        with TestClient(app) as client:
            for endpoint, payload in (
                ("access", {"token": token}),
                ("respond", {"token": token, "prices": ["12.51"], "deliveryDays": 2,
                             "paymentTerms": "Постоплата", "vatIncluded": False}),
            ):
                with self.subTest(endpoint=endpoint):
                    response = client.post("/supplier-offers/email-quote/" + endpoint, json=payload)
                    self.assertEqual(response.status_code, 401)
                    self.assertEqual(response.json(), {"detail": quote.INVALID_LINK})
                    self.assertNotIn(token, response.text)
        get_db.assert_not_called()

    def test_price_and_total_use_server_quantity(self):
        data = quote.QuoteResponse(
            token=self.token(), prices=["12.51"], deliveryDays=1, paymentTerms="Постоплата", vatIncluded=False,
        )
        payload = quote._quote_payload(data, self.lines)
        self.assertEqual(payload["totalPrice"], 37.53)
        self.assertEqual(payload["itemsKp"][0]["quantity"], 3)
        self.assertFalse(payload["vatIncluded"])
        for prices in (["NaN"], ["0"], ["1.001"], ["0.01", "2"]):
            with self.subTest(prices=prices), self.assertRaises(HTTPException):
                quote._quote_payload(data.model_copy(update={"prices": prices}), self.lines)

    def test_submit_writes_only_the_recipient_offer_in_the_guarded_transaction(self):
        conn = MagicMock()
        cursor = conn.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"transaction_isolation": "read committed"}
        cursor.fetchall.return_value = [{"id": 31, "company_id": 2}]
        app = FastAPI()
        quote.register_email_quote_routes(app, lambda: conn)
        token = self.token()
        with (TestClient(app) as client,
              patch.object(quote, "_find", return_value=self.offer) as find,
              patch.object(quote, "offer_scope", return_value={"requested": self.lines}),
              patch.object(quote, "ledger_available", return_value=True),
              patch.object(quote, "require_unmanaged_document") as ledger,
              patch.object(quote, "save_response") as save):
            response = client.post("/supplier-offers/email-quote/respond", json={
                "token": token, "prices": ["12.51"], "deliveryDays": 2, "paymentTerms": "Постоплата",
                "vatIncluded": False,
            })
        self.assertEqual(response.json(), {"ok": True})
        self.assertEqual(response.headers["cache-control"], "no-store")
        find.assert_called_once_with(cursor, 19, 13, 2, lock=True)
        ledger.assert_called_once_with(cursor, "invoice", 31)
        self.assertEqual(save.call_args.args[:3], (cursor, 11, 2))
        self.assertEqual(save.call_args.kwargs["recipient_id"], 19)
        conn.commit.assert_called_once()

    def test_first_email_response_persists_a_verified_contact_without_inventing_a_user(self):
        for user_id in (None, 23):
            with self.subTest(user_id=user_id):
                offer = dict(self.offer, supplier_user_id=user_id)
                conn = MagicMock()
                cursor = conn.cursor.return_value.__enter__.return_value
                cursor.fetchone.side_effect = [
                    {"transaction_isolation": "read committed"},
                    {"full_name": "Компания заказчика"},
                    {"name": "Поставщик"},
                ]
                cursor.fetchall.return_value = []
                cursor.rowcount = 1
                app = FastAPI()
                quote.register_email_quote_routes(app, lambda: conn)
                with (TestClient(app) as client,
                      patch.object(quote, "_find", return_value=offer),
                      patch.object(quote, "offer_scope", return_value={"requested": self.lines}),
                      patch.object(quote, "ledger_available", return_value=True)):
                    url = quote.issue_email_quote_url(cursor, 13, 2, 19, "supplier@example.test")
                    response = client.post("/supplier-offers/email-quote/respond", json={
                        "token": url.split("#", 1)[1], "prices": ["12.51"], "deliveryDays": 2,
                        "paymentTerms": "Р" * 100, "vatIncluded": False,
                    })
                self.assertEqual(response.status_code, 200, response.json())
                frozen = next(call.args[1] for call in cursor.execute.call_args_list
                              if "SET party_snapshot_json=" in call.args[0])
                snapshot = validate_offer_party_snapshot(frozen[0], offer_id=11, request_id=13,
                                                         company_id=2, supplier_id=5)
                self.assertEqual(snapshot["version"], 2)
                self.assertEqual(snapshot["supplierContact"]["userId"], user_id)
                self.assertEqual(snapshot["supplierContact"]["source"], "verified_email")
                self.assertEqual(snapshot["supplierContact"]["email"], "supplier@example.test")
                self.assertEqual(json.loads(frozen[0]), snapshot)
                conn.commit.assert_called_once()

    def test_terms_fit_the_offer_column(self):
        with self.assertRaises(ValidationError):
            quote.QuoteResponse(token=self.token(), prices=["12.51"], deliveryDays=1,
                                paymentTerms="Р" * 101, vatIncluded=False)

    def test_registered_route_inventory_matches_email_quote_handlers(self):
        app = FastAPI()
        quote.register_email_quote_routes(app, Mock())
        expected = [entry for entry in load_inventory()["routes"] if "/email-quote/" in entry["path"]]
        self.assertEqual([entry for entry in collect_routes(app) if "/email-quote/" in entry["path"]], expected)

    def test_guest_registration_is_bound_to_the_quote_supplier_and_mailbox(self):
        cursor = Mock()
        invite = {"id": 41, "company_id": 2, "supplier_id": 5, "guest_quote_email": "supplier@example.test"}
        with self.assertRaises(HTTPException) as error:
            require_guest_quote_invite_email(cursor, invite, "other@example.test")
        self.assertEqual(error.exception.status_code, 403)
        cursor.execute.assert_not_called()
        cursor.fetchone.return_value = None
        with self.assertRaises(HTTPException) as error:
            require_guest_quote_invite_email(cursor, invite, "supplier@example.test")
        self.assertEqual(error.exception.status_code, 409)
        sql, params = cursor.execute.call_args.args
        self.assertIn("rr.guest_invite_id=binding.invite_id", sql)
        self.assertEqual(params, (2, 5, 41, "supplier@example.test"))
        cursor.fetchone.return_value = {"code": "ABCDEF1234567890ABCD"}
        guest = dict(self.offer, supplier_user_id=None, guest_invite_id=41)
        self.assertEqual(quote._registration_path(cursor, guest), "/app#supplierInvite=ABCDEF1234567890ABCD")
        self.assertEqual(cursor.execute.call_args.args[1], (41, 2, 5, "supplier@example.test"))
