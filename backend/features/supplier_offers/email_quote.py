"""One response to the exact RFQ offer delivered to a supplier's email."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal, DecimalException
from hashlib import sha256
import hmac
import json

from fastapi import HTTPException, Response
from psycopg2.extras import RealDictCursor
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr

try:
    from backend.auth import _signed_flow_token, _verify_signed_flow_token
    from backend.config import APP_PUBLIC_URL, AUTH_SECRET
except ModuleNotFoundError:
    from auth import _signed_flow_token, _verify_signed_flow_token
    from config import APP_PUBLIC_URL, AUTH_SECRET
from ..supplier_access.guest_quote_scope import GUEST_CARD, guest_email
from ..supplier_payments.guards import ledger_available, require_unmanaged_document
from .item_scopes import offer_scope, request_lines, rows, validate_response_items
from .response_submission import save_response


PURPOSE = "supplier_email_quote"
INVALID_LINK = "Ссылка недействительна или срок ответа истёк. Запросите новое приглашение."
MAX_LINES = 300

_SCOPE = """
    SELECT o.id,o.request_id,o.company_id,o.supplier_id,o.status,o.responded_at,
           to_jsonb(o)->'party_snapshot_json' AS party_snapshot_json,o.response_due_at,r.status AS request_status,
           r.items_json,r.material_name,r.quantity,r.unit,r.work_package,
           r.project,c.name AS buyer_name,s.name AS supplier_name,
           c.active AS company_active, l.status AS link_status,
           extract(epoch FROM o.requested_at)::text AS generation,
           rr.id AS recipient_id,rr.supplier_user_id,rr.email_notification_status,
           to_jsonb(rr)->>'guest_invite_id' AS guest_invite_id,
           {email} AS recipient_email
      FROM supply_request_recipients rr
      JOIN supply_requests r ON r.id=rr.request_id AND r.company_id=rr.company_id
      JOIN supplier_offers o ON o.request_id=r.id AND o.company_id=r.company_id
                           AND o.supplier_id=rr.target_supplier_id
      JOIN companies c ON c.id=r.company_id
      JOIN company_supplier_links l ON l.company_id=c.id AND l.platform_account_id=c.platform_account_id
                                    AND l.supplier_id=o.supplier_id
      JOIN suppliers s ON s.id=o.supplier_id
      {user_join}
     WHERE rr.id=%s AND rr.request_id=%s AND rr.company_id=%s
       AND rr.supplier_id=rr.target_supplier_id AND ({eligible})
       AND COALESCE(s.status,'Активный') IN ('Активный','')
       AND COALESCE(to_jsonb(l)->'profile'->>'portalInviteRequired','false')='false'
       AND COALESCE(to_jsonb(l)->'profile'->>'mergedIntoSupplierId','')=''
       AND r.prorab_confirmed_at IS NOT NULL AND r.director_approved_at IS NOT NULL
"""


_LINKED_SCOPE = _SCOPE.format(
    email="COALESCE(NULLIF(s.email,''),NULLIF(u.email,''),'')",
    user_join="JOIN users u ON u.id=rr.supplier_user_id AND u.id=s.user_id "
              "AND u.role='поставщик' AND COALESCE(u.active,TRUE)",
    eligible="rr.visible_to_supplier=TRUE",
)
_GUEST_SCOPE = _SCOPE.format(
    email="COALESCE(s.email,'')",
    user_join="",
    eligible="to_jsonb(rr)->>'allow_guest_quote'='true' AND rr.supplier_user_id IS NULL "
             "AND rr.visible_to_supplier=FALSE AND " + GUEST_CARD,
)


class LinkAccess(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: StrictStr = Field(min_length=12, max_length=2048)


class QuoteResponse(LinkAccess):
    prices: list[StrictStr] = Field(min_length=1, max_length=MAX_LINES)
    deliveryDays: StrictInt = Field(ge=0, le=3650)
    paymentTerms: StrictStr = Field(min_length=1, max_length=100)
    supplierMessage: StrictStr = Field(default="", max_length=2000)
    vatIncluded: StrictBool


def _identity(offer):
    email = offer["recipient_email"].strip().lower()
    return {
        "offer": offer["id"],
        "supplier": offer["supplier_id"],
        "recipient": offer["recipient_id"],
        "request": offer["request_id"],
        "company": offer["company_id"],
        "user": offer["supplier_user_id"],
        "generation": offer["generation"],
        "address": hmac.new(AUTH_SECRET.encode(), ("rfq-address:" + email).encode(), sha256).hexdigest(),
    }


def _find(cursor, recipient, request, company, *, lock=False):
    for scope, lock_user in ((_LINKED_SCOPE, ",u"), (_GUEST_SCOPE, "")):
        cursor.execute(scope + (" FOR UPDATE OF o,r,rr FOR SHARE OF c,l,s" + lock_user if lock else ""),
                       (recipient, request, company))
        candidates = cursor.fetchmany(2)
        if candidates:
            return dict(candidates[0]) if len(candidates) == 1 else None
    return None


def load_guest_email_recipient(cursor, request, company, recipient):
    cursor.execute(_GUEST_SCOPE + " FOR SHARE OF c,l,s", (recipient, request, company))
    candidates = cursor.fetchmany(2)
    if len(candidates) != 1:
        return None
    offer = candidates[0]
    email = guest_email(offer["recipient_email"])
    if not email or not _active(offer, datetime.now(timezone.utc)):
        return None
    return {
        "email": email, "supplier_name": offer["supplier_name"], "target_supplier_id": offer["supplier_id"],
        "email_notification_status": offer["email_notification_status"],
    }


def _utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def _active(offer, now):
    if (not offer or offer["company_active"] is False or offer["link_status"] != "Активный"
            or offer["request_status"] not in ("Утверждена", "КП запрошены")
            or offer["status"] != "Ожидает ответа"
            or not offer["generation"] or not guest_email(offer["recipient_email"])):
        return False
    due = offer["response_due_at"]
    return not due or _utc(due) > now


def issue_email_quote_url(cursor, request, company, recipient, email):
    offer = _find(cursor, recipient, request, company)
    now = datetime.now(timezone.utc)
    if not _active(offer, now) or offer["recipient_email"].strip().lower() != email.strip().lower():
        return None
    expires = now + timedelta(days=7)
    if offer["response_due_at"]:
        expires = min(expires, _utc(offer["response_due_at"]))
    token = _signed_flow_token(dict(_identity(offer), purpose=PURPOSE, exp=int(expires.timestamp())))
    return APP_PUBLIC_URL.rstrip("/") + "/app?rfq=1#" + token


def _claims(token):
    try:
        claims = _verify_signed_flow_token(token, PURPOSE)
        recipient, request, company = (claims[key] for key in ("recipient", "request", "company"))
        if any(type(value) is not int or not 1 <= value <= 2147483647 for value in (recipient, request, company)):
            raise ValueError()
    except (HTTPException, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(401, INVALID_LINK) from exc
    return claims


def _open(cursor, claims, *, lock=False):
    recipient, request, company = (claims[key] for key in ("recipient", "request", "company"))
    if lock:
        cursor.execute("SELECT pg_advisory_xact_lock(%s,%s)", (1735289201, company))
        cursor.execute("SHOW transaction_isolation")
        if cursor.fetchone()["transaction_isolation"] != "read committed" or not ledger_available(cursor):
            raise HTTPException(409, "Сервис ответа на КП временно недоступен")
    offer = _find(cursor, recipient, request, company, lock=lock)
    now = datetime.now(timezone.utc)
    if not _active(offer, now) or claims["exp"] <= int(now.timestamp()):
        raise HTTPException(401, INVALID_LINK)
    if any(claims.get(key) != value for key, value in _identity(offer).items()):
        raise HTTPException(401, INVALID_LINK)
    scope = offer_scope(cursor, offer["id"])
    if scope.get("awarded"):
        raise HTTPException(401, INVALID_LINK)
    lines = rows(scope["requested"]) if scope.get("requested") else request_lines(offer)
    if not 0 < len(lines) <= MAX_LINES:
        raise HTTPException(409, "Состав заявки требует проверки заказчиком")
    return offer, scope, lines


def _quote_payload(data, lines):
    terms = data.paymentTerms.strip()
    if not terms or len(data.prices) != len(lines):
        raise HTTPException(422, "Укажите цены по всем позициям и условия оплаты")
    parsed_lines = []
    total = Decimal(0)
    for line, raw in zip(lines, data.prices):
        try:
            if len(raw) > 24 or not raw or any(c not in "0123456789." for c in raw):
                raise ValueError()
            price, quantity = Decimal(raw), Decimal(str(line["quantity"]))
            amount = price * quantity
            if (not quantity.is_finite() or quantity <= 0 or price <= 0
                    or price != price.quantize(Decimal("0.01")) or amount >= Decimal("1e12")):
                raise ValueError()
            total += round(amount, 2)
        except (ValueError, KeyError, TypeError, DecimalException) as exc:
            raise HTTPException(422, "Проверьте цену и количество по каждой позиции") from exc
        parsed_lines.append(dict(line, pricePerUnit=float(price)))
    if not 0 < total < Decimal("1e12"):
        raise HTTPException(422, "Проверьте итоговую сумму КП")
    return {
        "action": "respond", "expectedRespondedAt": None, "itemsKp": parsed_lines,
        "pricePerUnit": parsed_lines[0]["pricePerUnit"] if len(lines) == 1 else 0,
        "totalPrice": float(total), "deliveryDays": data.deliveryDays,
        "paymentTerms": terms, "supplierMessage": data.supplierMessage.strip(),
        "vatIncluded": data.vatIncluded,
    }


def _registration_path(cursor, offer):
    invite_id = offer.get("guest_invite_id")
    if not invite_id or offer["supplier_user_id"] is not None:
        return None
    cursor.execute("""SELECT i.code FROM invite_codes i JOIN supplier_invite_companies binding ON binding.invite_id=i.id
        WHERE i.id=%s AND i.company_id=%s AND i.supplier_id=%s
          AND binding.company_id=i.company_id AND binding.platform_account_id=i.platform_account_id
          AND i.role='поставщик' AND i.used IS FALSE AND i.expires_at>NOW()
          AND i.guest_quote_email=%s""",
        (invite_id, offer["company_id"], offer["supplier_id"], guest_email(offer["recipient_email"])))
    invite = cursor.fetchone()
    return "/app#supplierInvite=" + invite["code"] if invite else None


def register_email_quote_routes(app, get_db):
    @app.post("/supplier-offers/email-quote/access")
    def read_email_quote(data: LinkAccess, response: Response):
        response.headers["Cache-Control"] = "no-store"
        claims = _claims(data.token)
        conn = get_db()
        try:
            conn.autocommit = False
            with conn.cursor(cursor_factory=RealDictCursor) as cursor:
                cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
                offer, _, lines = _open(cursor, claims)
                return {
                    "number": offer["request_id"], "buyer": offer["buyer_name"],
                    "project": offer["project"], "dueAt": offer["response_due_at"],
                    "lines": [{field: line.get(field) for field in ("materialName", "quantity", "unit")}
                              for line in lines],
                }
        finally:
            conn.close()

    @app.post("/supplier-offers/email-quote/respond")
    def respond_to_email_quote(data: QuoteResponse, response: Response):
        response.headers["Cache-Control"] = "no-store"
        claims = _claims(data.token)
        conn = get_db()
        try:
            conn.autocommit = False
            with conn.cursor(cursor_factory=RealDictCursor) as cursor:
                offer, scope, lines = _open(cursor, claims, lock=True)
                payload = _quote_payload(data, lines)
                cursor.execute("""SELECT id,company_id FROM supplier_invoices
                    WHERE request_id=%s OR offer_id IN (SELECT id FROM supplier_offers WHERE request_id=%s)
                    ORDER BY id FOR UPDATE""", (offer["request_id"], offer["request_id"]))
                for invoice in cursor.fetchall():
                    if invoice["company_id"] != offer["company_id"]:
                        raise HTTPException(409, "Счета заявки требуют сверки")
                    require_unmanaged_document(cursor, "invoice", invoice["id"])
                actor = {
                    "source": "verified_email", "id": offer["supplier_user_id"],
                    "name": offer["supplier_name"], "email": offer["recipient_email"],
                    "role": "поставщик по ссылке",
                }
                # For older full-request offers the server lines still supply canonical quantities.
                validate_response_items(scope.get("requested") or lines, payload["itemsKp"])
                save_response(
                    cursor, offer["id"], offer["company_id"], offer, scope, offer, payload, actor, None,
                    json_list_or_empty=json.loads, float_or_zero=float, recipient_id=offer["recipient_id"],
                )
                registration = _registration_path(cursor, offer)
            conn.commit()
            return {"ok": True, **({"registrationPath": registration} if registration else {})}
        finally:
            conn.close()
