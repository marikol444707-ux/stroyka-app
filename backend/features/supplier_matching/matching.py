"""Supplier match, alias memory, relations and RFQ notification helpers.

Moved verbatim from backend/main.py. main.py re-exports these names so existing
callers, registrations and tests keep working. Names that still live in main.py
are installed by bind_main_dependencies before any call. Those call wrappers
read main.py's current function, so a test that replaces a helper on main.py is
still the one that runs. This module does not import backend.main.
"""

from fastapi import HTTPException

try:
    from backend.config import (
        APP_PUBLIC_URL,
        SMTP_FROM,
        SMTP_HOST,
        SMTP_PASSWORD,
        SMTP_PORT,
        SMTP_SSL,
        SMTP_TLS,
        SMTP_USER,
    )
except ModuleNotFoundError:
    from config import (
        APP_PUBLIC_URL,
        SMTP_FROM,
        SMTP_HOST,
        SMTP_PASSWORD,
        SMTP_PORT,
        SMTP_SSL,
        SMTP_TLS,
        SMTP_USER,
    )

try:
    from backend.features.supplier_access.document_identity import (
        build_document_supplier_payload,
        has_legal_supplier_identity,
    )
    from backend.features.supplier_access.email_attempts import dispatch_recipient_email
    from backend.features.supplier_access.rfq_requester_snapshot import (
        requester_snapshot_identity,
        validate_rfq_requester_snapshot,
    )
    from backend.features.supplier_duplicates.grouping import build_supplier_relation_metadata
    from backend.features.supplier_matching.identity import (
        _normalize_supplier_name_key,
        _supplier_extract_requisites,
        _supplier_identity_keys,
        _supplier_payload_text,
    )
except ModuleNotFoundError:
    from features.supplier_access.document_identity import (
        build_document_supplier_payload,
        has_legal_supplier_identity,
    )
    from features.supplier_access.email_attempts import dispatch_recipient_email
    from features.supplier_access.rfq_requester_snapshot import (
        requester_snapshot_identity,
        validate_rfq_requester_snapshot,
    )
    from features.supplier_duplicates.grouping import build_supplier_relation_metadata
    from features.supplier_matching.identity import (
        _normalize_supplier_name_key,
        _supplier_extract_requisites,
        _supplier_identity_keys,
        _supplier_payload_text,
    )


# Filled by bind_main_dependencies. The names stay so the moved bodies are unchanged.
_float_or_zero = None
_json_list_or_empty = None
_normalize_supplier_ids = None
_positive_int_or_none = None
_row_get = None
_smtp_configured = None
get_db = None


def bind_main_dependencies(**deps):
    globals().update(deps)


SUPPLIER_MATCH_SELECT = "id,name,phone,email,inn,kpp,ogrn,status"

def _supplier_match_dict(row):
    if not row:
        return None
    return {
        "id": _row_get(row, "id", 0, 0),
        "name": _row_get(row, "name", 1, ""),
        "phone": _row_get(row, "phone", 2, ""),
        "email": _row_get(row, "email", 3, ""),
        "inn": _row_get(row, "inn", 4, ""),
        "kpp": _row_get(row, "kpp", 5, ""),
        "ogrn": _row_get(row, "ogrn", 6, ""),
        "status": _row_get(row, "status", 7, ""),
    }

def _supplier_find_match(
    cur,
    payload: dict,
    allow_name_match: bool = False,
    allow_alias_name_match: bool = True,
    allow_contact_match: bool = True,
):
    req = _supplier_extract_requisites(payload)
    try:
        explicit_id = int(_supplier_payload_text(payload, "supplierId", "supplier_id", "id") or 0)
    except Exception:
        explicit_id = 0
    if explicit_id:
        cur.execute(f"SELECT {SUPPLIER_MATCH_SELECT} FROM suppliers WHERE id=%s LIMIT 1", (explicit_id,))
        row = cur.fetchone()
        if row:
            return _supplier_match_dict(row)
    if req["inn"]:
        cur.execute(f"""SELECT {SUPPLIER_MATCH_SELECT}
                        FROM suppliers
                        WHERE regexp_replace(COALESCE(inn,''), '\\D', '', 'g')=%s
                        ORDER BY id LIMIT 1""", (req["inn"],))
        row = cur.fetchone()
        if row:
            return _supplier_match_dict(row)
        cur.execute(f"""SELECT s.{SUPPLIER_MATCH_SELECT.replace(',', ',s.')}
                        FROM supplier_aliases a
                        JOIN suppliers s ON s.id=a.supplier_id
                        WHERE regexp_replace(COALESCE(a.inn,''), '\\D', '', 'g')=%s
                        ORDER BY s.id LIMIT 1""", (req["inn"],))
        row = cur.fetchone()
        if row:
            return _supplier_match_dict(row)
    if req["ogrn"]:
        cur.execute(f"""SELECT {SUPPLIER_MATCH_SELECT}
                        FROM suppliers
                        WHERE regexp_replace(COALESCE(ogrn,''), '\\D', '', 'g')=%s
                        ORDER BY id LIMIT 1""", (req["ogrn"],))
        row = cur.fetchone()
        if row:
            return _supplier_match_dict(row)
        cur.execute(f"""SELECT s.{SUPPLIER_MATCH_SELECT.replace(',', ',s.')}
                        FROM supplier_aliases a
                        JOIN suppliers s ON s.id=a.supplier_id
                        WHERE regexp_replace(COALESCE(a.ogrn,''), '\\D', '', 'g')=%s
                        ORDER BY s.id LIMIT 1""", (req["ogrn"],))
        row = cur.fetchone()
        if row:
            return _supplier_match_dict(row)
    if allow_contact_match and req["email"]:
        cur.execute(f"""SELECT {SUPPLIER_MATCH_SELECT}
                        FROM suppliers
                        WHERE LOWER(COALESCE(email,''))=LOWER(%s)
                        ORDER BY id LIMIT 1""", (req["email"],))
        row = cur.fetchone()
        if row:
            return _supplier_match_dict(row)
    if allow_contact_match and req["phone"] and len(req["phone"]) >= 7:
        cur.execute(f"""SELECT {SUPPLIER_MATCH_SELECT}
                        FROM suppliers
                        WHERE regexp_replace(COALESCE(phone,''), '\\D', '', 'g')=%s
                        ORDER BY id LIMIT 1""", (req["phone"],))
        row = cur.fetchone()
        if row:
            return _supplier_match_dict(row)
    if req["nameKey"] and allow_name_match:
        cur.execute(f"SELECT {SUPPLIER_MATCH_SELECT} FROM suppliers ORDER BY id")
        for row in cur.fetchall() or []:
            if _normalize_supplier_name_key(_row_get(row, "name", 1, "")) == req["nameKey"]:
                return _supplier_match_dict(row)
    if req["nameKey"] and allow_alias_name_match:
        cur.execute(f"""SELECT s.{SUPPLIER_MATCH_SELECT.replace(',', ',s.')}
                        FROM supplier_aliases a
                        JOIN suppliers s ON s.id=a.supplier_id
                        WHERE a.alias_key=%s
                          AND COALESCE(a.source,'') IN ('manual_supplier_duplicate_link','manual_supplier_user_link')
                        ORDER BY s.id LIMIT 1""", (req["nameKey"],))
        row = cur.fetchone()
        if row:
            return _supplier_match_dict(row)
    return None

def _supplier_has_strong_identity_match(cur, supplier_id: int, payload: dict, supplier_row: dict = None) -> bool:
    req = _supplier_extract_requisites(payload)
    supplier_req = _supplier_extract_requisites(supplier_row or {})
    if req["inn"] and supplier_req["inn"] and req["inn"] == supplier_req["inn"]:
        return True
    if req["ogrn"] and supplier_req["ogrn"] and req["ogrn"] == supplier_req["ogrn"]:
        return True
    if req["email"] and supplier_req["email"] and req["email"].lower() == supplier_req["email"].lower():
        return True
    if req["phone"] and supplier_req["phone"] and len(req["phone"]) >= 7 and req["phone"] == supplier_req["phone"]:
        return True
    if not supplier_id or not (req["inn"] or req["ogrn"]):
        return False
    cur.execute(
        """
        SELECT id
          FROM supplier_aliases
         WHERE supplier_id=%s
           AND (
             (%s<>'' AND regexp_replace(COALESCE(inn,''), '\\D', '', 'g')=%s)
             OR (%s<>'' AND regexp_replace(COALESCE(ogrn,''), '\\D', '', 'g')=%s)
           )
         LIMIT 1
        """,
        (supplier_id, req["inn"], req["inn"], req["ogrn"], req["ogrn"]),
    )
    return bool(cur.fetchone())

def _supplier_backfill_review_state(cur, warehouse_invoice: dict, supplier_payload: dict, supplier_id=None, matched_supplier: dict = None, created_supplier: bool = False) -> dict:
    reasons = []
    amount = _float_or_zero(
        (warehouse_invoice or {}).get("total_with_vat")
        or (warehouse_invoice or {}).get("total_base")
        or (supplier_payload or {}).get("amount")
        or 0
    )
    if amount <= 0:
        reasons.append("в накладной нет суммы для сверки")
    explicit_supplier_id = _positive_int_or_none((warehouse_invoice or {}).get("supplier_id")) or _positive_int_or_none((supplier_payload or {}).get("supplierId") or (supplier_payload or {}).get("supplier_id"))
    if created_supplier:
        reasons.append("поставщик создан из старой накладной и не подтвержден")
    elif not supplier_id:
        reasons.append("поставщик не определен")
    elif explicit_supplier_id and not matched_supplier:
        reasons.append("явная карточка поставщика из накладной не найдена")
    elif not explicit_supplier_id and not _supplier_has_strong_identity_match(cur, supplier_id, supplier_payload, matched_supplier):
        reasons.append("поставщик сопоставлен только по названию, без ИНН/ОГРН/email/телефона")
    needs_review = bool(reasons)
    return {
        "needsReview": needs_review,
        "reviewReason": "; ".join(reasons),
        "accountingStatus": "Нужно уточнение" if needs_review else "На проверке",
        "supplierInvoiceStatus": "Нужно уточнение" if needs_review else "На утверждении",
    }

def _supplier_backfill_preview_review_state(row: dict) -> dict:
    reasons = []
    amount = _float_or_zero((row or {}).get("total_with_vat") or (row or {}).get("total_base") or 0)
    if amount <= 0:
        reasons.append("в накладной нет суммы для сверки")
    if not _positive_int_or_none((row or {}).get("supplier_id")):
        reasons.append("поставщик будет сопоставляться без явной supplier_id")
    needs_review = bool(reasons)
    return {
        "needsReview": needs_review,
        "reviewReason": "; ".join(reasons),
        "accountingStatus": "Нужно уточнение" if needs_review else "На проверке",
    }

def _remember_supplier_alias(cur, supplier_id: int, payload: dict, source: str = "", confidence: float = 1.0, *, requisites=None):
    if not supplier_id:
        return
    req = _supplier_extract_requisites(payload) if requisites is None else requisites
    if not req["nameKey"] and not req["inn"] and not req["ogrn"]:
        return
    cur.execute("""SELECT id FROM supplier_aliases
                   WHERE supplier_id=%s
                     AND (
                       (%s<>'' AND alias_key=%s)
                       OR (%s<>'' AND regexp_replace(COALESCE(inn,''), '\\D', '', 'g')=%s)
                       OR (%s<>'' AND regexp_replace(COALESCE(ogrn,''), '\\D', '', 'g')=%s)
                     )
                   LIMIT 1""", (
        supplier_id,
        req["nameKey"], req["nameKey"],
        req["inn"], req["inn"],
        req["ogrn"], req["ogrn"],
    ))
    if cur.fetchone():
        return
    cur.execute("""INSERT INTO supplier_aliases
                      (supplier_id, alias_name, alias_key, inn, kpp, ogrn, source, confidence)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""", (
        supplier_id, req["name"], req["nameKey"], req["inn"], req["kpp"], req["ogrn"],
        (source or "")[:100], confidence,
    ))


def _remember_supplier_duplicate_alias(cur, supplier_id: int, related_supplier_id: int, payload: dict):
    """Persist an explicit director-approved name link even if a weaker alias exists."""
    if not supplier_id or not related_supplier_id:
        return
    req = _supplier_extract_requisites(payload or {})
    cur.execute(
        """
        SELECT id
          FROM supplier_aliases
         WHERE supplier_id=%s
           AND (
             related_supplier_id=%s
             OR (%s<>'' AND alias_key=%s)
           )
         ORDER BY id
         LIMIT 1
        """,
        (supplier_id, related_supplier_id, req["nameKey"], req["nameKey"]),
    )
    existing = cur.fetchone()
    if existing:
        cur.execute(
            """
            UPDATE supplier_aliases
               SET alias_name=%s,
                   inn=CASE WHEN COALESCE(inn,'')='' THEN %s ELSE inn END,
                   kpp=CASE WHEN COALESCE(kpp,'')='' THEN %s ELSE kpp END,
                   ogrn=CASE WHEN COALESCE(ogrn,'')='' THEN %s ELSE ogrn END,
                   related_supplier_id=%s,
                   source='manual_supplier_duplicate_link',
                   confidence=GREATEST(COALESCE(confidence,0),0.99)
             WHERE id=%s
            """,
            (
                req["name"],
                req["inn"],
                req["kpp"],
                req["ogrn"],
                related_supplier_id,
                _row_get(existing, "id", 0, 0),
            ),
        )
        return
    cur.execute(
        """
        INSERT INTO supplier_aliases
            (supplier_id,related_supplier_id,alias_name,alias_key,inn,kpp,ogrn,source,confidence)
        VALUES (%s,%s,%s,%s,%s,%s,%s,'manual_supplier_duplicate_link',0.99)
        """,
        (
            supplier_id,
            related_supplier_id,
            req["name"],
            req["nameKey"],
            req["inn"],
            req["kpp"],
            req["ogrn"],
        ),
    )

def _update_supplier_missing_fields(cur, supplier_id: int, payload: dict, user_id=None):
    payload = payload or {}
    req = _supplier_extract_requisites(payload)
    values = {
        "name": req["name"],
        "phone": _supplier_payload_text(payload, "phone", "supplierPhone", "supplier_phone"),
        "email": _supplier_payload_text(payload, "email", "supplierEmail", "supplier_email"),
        "specialization": _supplier_payload_text(payload, "specialization", "workType", "work_type"),
        "category": _supplier_payload_text(payload, "category", "counterpartyType", "counterparty_type"),
        "status": _supplier_payload_text(payload, "status") or "Активный",
        "inn": req["inn"],
        "kpp": req["kpp"],
        "ogrn": req["ogrn"],
        "legal_address": _supplier_payload_text(payload, "legalAddress", "legal_address"),
        "actual_address": _supplier_payload_text(payload, "actualAddress", "actual_address", "address"),
        "bank": _supplier_payload_text(payload, "bank"),
        "bik": _supplier_payload_text(payload, "bik"),
        "account": _supplier_payload_text(payload, "account", "bankAccount", "bank_account"),
        "kor_account": _supplier_payload_text(payload, "korAccount", "kor_account", "corrAccount", "corr_account"),
        "director_name": _supplier_payload_text(payload, "directorName", "director_name", "signerName", "signer_name"),
        "director_position": _supplier_payload_text(payload, "directorPosition", "director_position", "signerBasis", "signer_basis"),
        "contract_url": _supplier_payload_text(payload, "contractUrl", "contract_url"),
        "contract_number": _supplier_payload_text(payload, "contractNumber", "contract_number"),
        "license_url": _supplier_payload_text(payload, "licenseUrl", "license_url"),
        "price_url": _supplier_payload_text(payload, "priceUrl", "price_url"),
        "website": _supplier_payload_text(payload, "website"),
        "notes": _supplier_payload_text(payload, "notes"),
        "source_type": _supplier_payload_text(payload, "sourceType", "source_type"),
        "source_detail": _supplier_payload_text(payload, "sourceDetail", "source_detail"),
    }
    cur.execute("""
        UPDATE suppliers SET
          name=CASE WHEN COALESCE(name,'')='' THEN %s ELSE name END,
          phone=CASE WHEN COALESCE(phone,'')='' THEN %s ELSE phone END,
          email=CASE WHEN COALESCE(email,'')='' THEN %s ELSE email END,
          specialization=CASE WHEN COALESCE(specialization,'')='' THEN %s ELSE specialization END,
          category=CASE WHEN COALESCE(category,'')='' THEN %s ELSE category END,
          status=CASE WHEN COALESCE(status,'')='' THEN %s ELSE status END,
          inn=CASE WHEN COALESCE(inn,'')='' THEN %s ELSE inn END,
          kpp=CASE WHEN COALESCE(kpp,'')='' THEN %s ELSE kpp END,
          ogrn=CASE WHEN COALESCE(ogrn,'')='' THEN %s ELSE ogrn END,
          legal_address=CASE WHEN COALESCE(legal_address,'')='' THEN %s ELSE legal_address END,
          actual_address=CASE WHEN COALESCE(actual_address,'')='' THEN %s ELSE actual_address END,
          bank=CASE WHEN COALESCE(bank,'')='' THEN %s ELSE bank END,
          bik=CASE WHEN COALESCE(bik,'')='' THEN %s ELSE bik END,
          account=CASE WHEN COALESCE(account,'')='' THEN %s ELSE account END,
          kor_account=CASE WHEN COALESCE(kor_account,'')='' THEN %s ELSE kor_account END,
          director_name=CASE WHEN COALESCE(director_name,'')='' THEN %s ELSE director_name END,
          director_position=CASE WHEN COALESCE(director_position,'')='' THEN %s ELSE director_position END,
          contract_url=CASE WHEN COALESCE(contract_url,'')='' THEN %s ELSE contract_url END,
          contract_number=CASE WHEN COALESCE(contract_number,'')='' THEN %s ELSE contract_number END,
          license_url=CASE WHEN COALESCE(license_url,'')='' THEN %s ELSE license_url END,
          price_url=CASE WHEN COALESCE(price_url,'')='' THEN %s ELSE price_url END,
          website=CASE WHEN COALESCE(website,'')='' THEN %s ELSE website END,
          notes=CASE WHEN COALESCE(notes,'')='' THEN %s ELSE notes END,
          source_type=CASE WHEN COALESCE(source_type,'')='' THEN %s ELSE source_type END,
          source_detail=CASE WHEN COALESCE(source_detail,'')='' THEN %s ELSE source_detail END
          """ + (", user_id=COALESCE(user_id,%s), registered_at=COALESCE(registered_at,NOW())" if user_id else "") + """
        WHERE id=%s
        RETURNING *
    """, (
        values["name"], values["phone"], values["email"], values["specialization"],
        values["category"], values["status"], values["inn"], values["kpp"], values["ogrn"],
        values["legal_address"], values["actual_address"], values["bank"], values["bik"],
        values["account"], values["kor_account"], values["director_name"], values["director_position"],
        values["contract_url"], values["contract_number"], values["license_url"], values["price_url"],
        values["website"], values["notes"], values["source_type"], values["source_detail"],
        *(([user_id] if user_id else [])),
        supplier_id,
    ))
    return cur.fetchone()


def _resolve_or_create_document_supplier(cur, data: dict, fallback_name: str = "", source_detail: str = ""):
    """Resolve a supplier by legal identity, or create one without trusting a name-only OCR match."""
    payload = build_document_supplier_payload(data, fallback_name=fallback_name)
    supplier_name = str(payload.get("supplierName") or "").strip()
    if not supplier_name:
        raise HTTPException(status_code=422, detail="В документе не распознано название поставщика")
    if not has_legal_supplier_identity(payload):
        raise HTTPException(
            status_code=422,
            detail="Не удалось надёжно определить нового поставщика: распознайте ИНН или ОГРН",
        )

    payload["sourceType"] = "accounting_document_recognition"
    payload["sourceDetail"] = source_detail or "Определено по реквизитам бухгалтерского документа"
    requisites = _supplier_extract_requisites(payload)
    for identity in sorted({requisites.get(key, "") for key in ("inn", "ogrn")} - {""}):
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", ("supplier-legal:" + identity,))

    matched = _supplier_find_match(
        cur,
        payload,
        allow_name_match=False,
        allow_alias_name_match=False,
        allow_contact_match=False,
    )
    if matched:
        matched_requisites = _supplier_extract_requisites(matched)
        if requisites["inn"] and matched_requisites["inn"] and requisites["inn"] != matched_requisites["inn"]:
            raise HTTPException(status_code=409, detail="ИНН документа противоречит карточке поставщика")
        if requisites["ogrn"] and matched_requisites["ogrn"] and requisites["ogrn"] != matched_requisites["ogrn"]:
            raise HTTPException(status_code=409, detail="ОГРН документа противоречит карточке поставщика")
        updated = _update_supplier_missing_fields(cur, matched["id"], payload) or matched
        _remember_supplier_alias(cur, matched["id"], payload, source="accounting_document_recognition")
        return {
            "id": matched["id"],
            "name": _row_get(updated, "name", 1, "") or matched["name"] or supplier_name,
            "created": False,
        }

    cur.execute(
        """
        INSERT INTO suppliers
            (name,phone,email,specialization,category,rating,status,
             inn,kpp,ogrn,notes,source_type,source_detail)
        VALUES (%s,'','','','Материалы',5.0,'На проверке',%s,%s,%s,%s,%s,%s)
        RETURNING id,name
        """,
        (
            supplier_name,
            requisites["inn"],
            requisites["kpp"],
            requisites["ogrn"],
            payload["sourceDetail"],
            payload["sourceType"],
            payload["sourceDetail"],
        ),
    )
    created = cur.fetchone()
    supplier_id = _row_get(created, "id", 0, 0)
    updated = _update_supplier_missing_fields(cur, supplier_id, payload) or created
    _remember_supplier_alias(cur, supplier_id, payload, source="accounting_document_recognition")
    return {
        "id": supplier_id,
        "name": _row_get(updated, "name", 1, "") or supplier_name,
        "created": True,
    }


def _resolve_or_create_linked_invoice_supplier(
    cur,
    supplier_invoice: dict,
    fallback_name: str = "",
    warehouse_invoice_id: int = 0,
):
    """Resolve a linked bill supplier by name, or create a provisional review card.

    This is deliberately narrower than document recognition: it is called only after
    the accounting route has locked and validated a linked supplier invoice belonging
    to the same company and project as the warehouse invoice.
    """
    supplier_name = str(
        (supplier_invoice or {}).get("supplier_name")
        or fallback_name
        or ""
    ).strip()[:255]
    supplier_name_key = _normalize_supplier_name_key(supplier_name)
    if not supplier_name_key:
        raise HTTPException(
            status_code=422,
            detail="В связанном счёте не указано название поставщика",
        )

    payload = {
        "supplierName": supplier_name,
        "sourceType": "linked_supplier_invoice",
        "sourceDetail": "Создано из связанного счёта для складской накладной #"
        + str(warehouse_invoice_id),
    }
    # Serialize name-only creation and re-check after acquiring the lock so two
    # simultaneous clicks cannot create duplicate provisional supplier cards.
    cur.execute(
        "SELECT pg_advisory_xact_lock(hashtext(%s))",
        ("linked_supplier:" + supplier_name_key,),
    )
    matched = _supplier_find_match(
        cur,
        payload,
        allow_name_match=True,
        allow_alias_name_match=True,
        allow_contact_match=False,
    )
    if matched:
        _remember_supplier_alias(
            cur,
            matched["id"],
            payload,
            source="linked_supplier_invoice",
        )
        return {
            "id": matched["id"],
            "name": matched.get("name") or supplier_name,
            "created": False,
            "needsReview": False,
        }

    cur.execute(
        """
        INSERT INTO suppliers
            (name,phone,email,specialization,category,rating,status,
             notes,source_type,source_detail)
        VALUES (%s,'','','','Материалы',5.0,'На проверке',%s,%s,%s)
        RETURNING id,name
        """,
        (
            supplier_name,
            "Реквизиты требуют проверки перед фактической оплатой",
            payload["sourceType"],
            payload["sourceDetail"],
        ),
    )
    created = cur.fetchone()
    supplier_id = _row_get(created, "id", 0, 0)
    _remember_supplier_alias(
        cur,
        supplier_id,
        payload,
        source="linked_supplier_invoice",
    )
    return {
        "id": supplier_id,
        "name": _row_get(created, "name", 1, "") or supplier_name,
        "created": True,
        "needsReview": True,
    }


def _linked_supplier_invoice_status_after_accounting(
    current_status,
    next_accounting_status,
    resolved_automatically: bool = False,
):
    """Return the linked bill status change justified by this accounting action."""
    if str(next_accounting_status or "").strip() != "К оплате":
        return None
    current = str(current_status or "").strip()
    if current in ("", "На утверждении"):
        return "Утверждён"
    if resolved_automatically and current == "Нужно уточнение":
        return "Утверждён"
    return None


def _remove_resolved_supplier_clarification(comment) -> str:
    """Remove only the obsolete missing-supplier line from an accounting comment."""
    obsolete = {
        "поставщик не определен",
        "нужно уточнение: поставщик не определен",
        "поставщик не указан",
        "нужно уточнение: поставщик не указан",
    }
    kept = []
    for line in str(comment or "").splitlines():
        normalized = " ".join(
            line.lower().replace("ё", "е").strip(" .:;").split()
        )
        if normalized not in obsolete and line.strip():
            kept.append(line.strip())
    return "\n".join(kept)

def current_supplier_ids(cur, user: dict):
    # Similar names, contacts and duplicate-group metadata are directory hints,
    # never proof of authority to act for a supplier.
    cur.execute("""SELECT s.id FROM suppliers s JOIN users u ON u.id=s.user_id
                   WHERE s.user_id=%s AND u.role='поставщик' AND COALESCE(u.active,TRUE)
                   ORDER BY EXISTS(SELECT 1 FROM company_supplier_links l WHERE l.supplier_id=s.id
                       AND to_jsonb(l)->'profile' ? 'mergedIntoSupplierId'),s.id""", (user.get('id'),))
    return [int(row['id'] if isinstance(row, dict) else row[0]) for row in cur.fetchall()]


def current_supplier_access_ids(cur, user: dict):
    from backend.features.supplier_team.policy import enabled, access_ids
    return access_ids(cur, user) if enabled() else current_supplier_ids(cur, user)


def current_supplier_id(cur, user: dict):
    supplier_ids = current_supplier_ids(cur, user)
    return supplier_ids[0] if supplier_ids else None


def supplier_related_ids(cur, supplier_id: int):
    try:
        supplier_id = int(supplier_id or 0)
    except (TypeError, ValueError):
        return []
    if not supplier_id:
        return []

    metadata = _load_supplier_relation_metadata(cur)
    return metadata.get(supplier_id, {}).get("relatedSupplierIds") or [supplier_id]


def _supplier_relation_identity_keys(row):
    row = row or {}
    return _supplier_identity_keys({
        "name": row.get("name") or "",
        "phone": row.get("phone") or "",
        "email": row.get("email") or "",
        "inn": row.get("inn") or "",
        "kpp": row.get("kpp") or "",
        "ogrn": row.get("ogrn") or "",
    })


def _relation_rows_as_dicts(rows, columns):
    return [
        dict(row) if isinstance(row, dict) else dict(zip(columns, row))
        for row in (rows or [])
    ]


def _load_supplier_relation_metadata(cur):
    columns = [
        "id", "name", "phone", "email", "inn", "kpp", "ogrn", "user_id",
        "registered_at", "status", "legal_address", "actual_address", "website",
        "specialization",
    ]
    cur.execute(
        """
        SELECT id,name,phone,email,inn,kpp,ogrn,user_id,registered_at,status,
               legal_address,actual_address,website,specialization
          FROM suppliers
         ORDER BY id
        """
    )
    supplier_rows = _relation_rows_as_dicts(cur.fetchall() or [], columns)
    return _supplier_relation_metadata(cur, supplier_rows)


def _supplier_relation_metadata(cur, supplier_rows):
    alias_columns = [
        "supplier_id", "related_supplier_id", "name", "alias_key", "inn", "kpp",
        "ogrn", "source",
    ]
    cur.execute(
        """
        SELECT supplier_id,related_supplier_id,alias_name AS name,alias_key,inn,kpp,ogrn,source
          FROM supplier_aliases
         ORDER BY id
        """
    )
    aliases = _relation_rows_as_dicts(cur.fetchall() or [], alias_columns)
    return build_supplier_relation_metadata(
        supplier_rows,
        aliases,
        identity_keys=_supplier_relation_identity_keys,
        normalize_name_key=_normalize_supplier_name_key,
    )

def supplier_group_scope_ids(cur, supplier_ids) -> list:
    ids = []
    seen = set()
    relation_metadata = _load_supplier_relation_metadata(cur)
    for supplier_id in _normalize_supplier_ids(supplier_ids):
        related_ids = relation_metadata.get(supplier_id, {}).get("relatedSupplierIds") or [supplier_id]
        for related_id in related_ids:
            try:
                related_id = int(related_id or 0)
            except (TypeError, ValueError):
                continue
            if related_id > 0 and related_id not in seen:
                seen.add(related_id)
                ids.append(related_id)
    return ids

def supplier_offer_targets_for_groups(cur, supplier_ids, ai_ids=None) -> list:
    ai_ids = {int(x) for x in (ai_ids or []) if int(x) > 0}
    targets = []
    seen = set()
    relation_metadata = _load_supplier_relation_metadata(cur)
    for supplier_id in _normalize_supplier_ids(supplier_ids):
        scope_ids = relation_metadata.get(supplier_id, {}).get("relatedSupplierIds") or [supplier_id]
        scope_ids = [int(x) for x in scope_ids if int(x or 0) > 0]
        if not scope_ids or any(sid in seen for sid in scope_ids):
            continue
        seen.update(scope_ids)
        target_id = int(
            relation_metadata.get(supplier_id, {}).get("canonicalSupplierId")
            or supplier_id
        )
        targets.append({
            "requested_id": supplier_id,
            "target_id": target_id,
            "scope_ids": scope_ids,
            "ai_recommended": bool(ai_ids.intersection(scope_ids) or target_id in ai_ids),
        })
    return targets

def _ensure_supply_request_recipients_table(cur):
    from ..supply_runtime_schema import RECIPIENT_COLUMNS, RECIPIENT_INDEXES, schema_ready
    if schema_ready(cur, RECIPIENT_COLUMNS, RECIPIENT_INDEXES):
        return
    cur.execute("""
        CREATE TABLE IF NOT EXISTS supply_request_recipients (
            id SERIAL PRIMARY KEY,
            company_id INT,
            request_id INT NOT NULL,
            supplier_id INT NOT NULL,
            target_supplier_id INT NOT NULL,
            supplier_user_id INT,
            supplier_group_ids INT[] DEFAULT '{}',
            visible_to_supplier BOOLEAN DEFAULT FALSE,
            problem_reason TEXT DEFAULT '',
            status VARCHAR(100) DEFAULT 'Ожидает ответа',
            email_notification_status VARCHAR(100) DEFAULT '',
            email_sent_at TIMESTAMP,
            max_notification_status VARCHAR(100) DEFAULT '',
            max_outbox_id INT,
            max_queued_at TIMESTAMP,
            requested_at TIMESTAMP DEFAULT NOW(),
            responded_at TIMESTAMP
        )
    """)
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS request_id INT")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS supplier_id INT")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS target_supplier_id INT")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS supplier_user_id INT")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS supplier_group_ids INT[] DEFAULT '{}'")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS visible_to_supplier BOOLEAN DEFAULT FALSE")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS problem_reason TEXT DEFAULT ''")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS status VARCHAR(100) DEFAULT 'Ожидает ответа'")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS email_notification_status VARCHAR(100) DEFAULT ''")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMP")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS max_notification_status VARCHAR(100) DEFAULT ''")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS max_outbox_id INT")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS max_queued_at TIMESTAMP")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS requested_at TIMESTAMP DEFAULT NOW()")
    cur.execute("ALTER TABLE supply_request_recipients ADD COLUMN IF NOT EXISTS responded_at TIMESTAMP")
    cur.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_supply_request_recipients_request_target ON supply_request_recipients(request_id, target_supplier_id)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_supply_request_recipients_company ON supply_request_recipients(company_id)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_supply_request_recipients_supplier ON supply_request_recipients(target_supplier_id)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_supply_request_recipients_visible ON supply_request_recipients(visible_to_supplier)")

def _supplier_visibility_for_scope(cur, scope_ids) -> dict:
    ids = _normalize_supplier_ids(scope_ids)
    if not ids:
        return {"visible": False, "user_id": None, "reason": "Поставщик не найден"}
    cur.execute("""
        SELECT id, name, email, phone, user_id
          FROM suppliers
         WHERE id = ANY(%s)
         ORDER BY CASE WHEN user_id IS NOT NULL THEN 0 ELSE 1 END, id
    """, (ids,))
    suppliers = cur.fetchall() or []
    if not suppliers:
        return {"visible": False, "user_id": None, "reason": "Карточка поставщика не найдена: выберите существующего поставщика"}
    for supplier in suppliers:
        user_id = _row_get(supplier, "user_id", 4, None)
        if user_id:
            cur.execute(
                """
                SELECT id
                  FROM users
                 WHERE id=%s
                   AND COALESCE(role,'')=%s
                   AND COALESCE(active, TRUE)=TRUE
                 LIMIT 1
                """,
                (user_id, "поставщик"),
            )
            supplier_user = cur.fetchone()
            if supplier_user:
                return {"visible": True, "user_id": _row_get(supplier_user, "id", 0, user_id), "reason": ""}
    emails = [
        str(_row_get(supplier, "email", 2, "") or "").strip().lower()
        for supplier in suppliers
        if str(_row_get(supplier, "email", 2, "") or "").strip()
    ]
    for email in emails:
        cur.execute(
            """
            SELECT id
              FROM users
             WHERE LOWER(COALESCE(email,''))=LOWER(%s)
               AND COALESCE(role,'')=%s
               AND COALESCE(active, TRUE)=TRUE
             ORDER BY id
             LIMIT 1
            """,
            (email, "поставщик"),
        )
        user_row = cur.fetchone()
        if user_row:
            return {"visible": True, "user_id": _row_get(user_row, "id", 0, None), "reason": ""}
    return {
        "visible": False,
        "user_id": None,
        "reason": "Карточка поставщика не связана с пользователем: поставщик не увидит запрос в кабинете",
    }


def _should_skip_supplier_notification_email(email: str) -> bool:
    normalized = (email or "").strip().lower()
    return not normalized or normalized.endswith(".local") or normalized.endswith("@stroyka.local")

def _supply_kp_public_url(request_id: int) -> str:
    base_url = (APP_PUBLIC_URL or "https://stroyka26.pro").rstrip("/")
    return base_url + "/app?from=supply-notification&supplyRequestId=" + str(request_id)

def _ensure_supply_notification_messenger_tables(cur):
    cur.execute("""
        CREATE TABLE IF NOT EXISTS messenger_accounts (
            id SERIAL PRIMARY KEY,
            provider VARCHAR(40) NOT NULL,
            user_id INT,
            staff_id INT,
            external_user_id VARCHAR(120),
            chat_id VARCHAR(120),
            display_name VARCHAR(255),
            phone_hash VARCHAR(255),
            verified_at TIMESTAMP DEFAULT NOW(),
            enabled BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW()
        )
    """)
    cur.execute("ALTER TABLE messenger_accounts ADD COLUMN IF NOT EXISTS provider VARCHAR(40)")
    cur.execute("ALTER TABLE messenger_accounts ADD COLUMN IF NOT EXISTS user_id INT")
    cur.execute("ALTER TABLE messenger_accounts ADD COLUMN IF NOT EXISTS external_user_id VARCHAR(120)")
    cur.execute("ALTER TABLE messenger_accounts ADD COLUMN IF NOT EXISTS chat_id VARCHAR(120)")
    cur.execute("ALTER TABLE messenger_accounts ADD COLUMN IF NOT EXISTS display_name VARCHAR(255)")
    cur.execute("ALTER TABLE messenger_accounts ADD COLUMN IF NOT EXISTS enabled BOOLEAN DEFAULT TRUE")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_messenger_accounts_user ON messenger_accounts(user_id)")
    cur.execute("""
        CREATE TABLE IF NOT EXISTS messenger_outbox (
            id SERIAL PRIMARY KEY,
            owner_scope VARCHAR(20),
            company_id INT,
            project_id INT,
            provider VARCHAR(40) NOT NULL,
            messenger_account_id INT,
            user_id INT,
            staff_id INT,
            external_user_id VARCHAR(120),
            chat_id VARCHAR(120),
            event_type VARCHAR(120) NOT NULL,
            entity_type VARCHAR(120),
            entity_id INT,
            title TEXT NOT NULL DEFAULT '',
            body TEXT NOT NULL DEFAULT '',
            payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            actions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            status VARCHAR(40) NOT NULL DEFAULT 'queued',
            priority INT NOT NULL DEFAULT 5,
            attempts INT NOT NULL DEFAULT 0,
            provider_message_id VARCHAR(255),
            last_error TEXT,
            next_attempt_at TIMESTAMP,
            sent_at TIMESTAMP,
            failed_at TIMESTAMP,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW()
        )
    """)
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS owner_scope VARCHAR(20)")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS company_id INT")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS project_id INT")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS provider VARCHAR(40)")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS messenger_account_id INT")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS user_id INT")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS external_user_id VARCHAR(120)")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS chat_id VARCHAR(120)")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS event_type VARCHAR(120)")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS entity_type VARCHAR(120)")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS entity_id INT")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS title TEXT DEFAULT ''")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS body TEXT DEFAULT ''")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS payload_json JSONB DEFAULT '{}'::jsonb")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS actions_json JSONB DEFAULT '[]'::jsonb")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS status VARCHAR(40) DEFAULT 'queued'")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS priority INT DEFAULT 5")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT NOW()")
    cur.execute("ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT NOW()")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_messenger_outbox_provider_status ON messenger_outbox(provider, status, priority, id)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_messenger_outbox_account ON messenger_outbox(messenger_account_id)")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_messenger_outbox_entity ON messenger_outbox(entity_type, entity_id)")

def _supply_request_notification_context(cur, request_id: int, supplier_id=None) -> dict:
    cur.execute("""
        SELECT id, material_name, quantity, unit, project, work_package, notes, items_json, company_id,
               COALESCE(delivery_address,'') AS delivery_address, requester_snapshot_json
          FROM supply_requests
         WHERE id=%s
         LIMIT 1
    """, (request_id,))
    row = cur.fetchone()
    if not row:
        return {}
    items = _json_list_or_empty(_row_get(row, "items_json", 7, None))
    scoped_items = None
    if supplier_id:
        cur.execute("""SELECT to_jsonb(o)->>'requested_items_json' AS requested,
                              o.response_due_at
            FROM supplier_offers o WHERE request_id=%s AND supplier_id=%s AND company_id=%s ORDER BY id DESC LIMIT 1""",
            (request_id, supplier_id, _row_get(row, 'company_id', 8, None)))
        offer = cur.fetchone()
        if offer and _row_get(offer, 'requested', 0, None):
            scoped_items = _json_list_or_empty(_row_get(offer, 'requested', 0, None))
            items = scoped_items
        response_due_at = _row_get(offer, 'response_due_at', 1, None) if offer else None
    else:
        response_due_at = None
    item_lines = []
    for item in items[:5]:
        if not isinstance(item, dict):
            continue
        name = (item.get("materialName") or item.get("material_name") or item.get("name") or "").strip()
        qty = item.get("quantity") or item.get("qty") or ""
        unit = (item.get("unit") or "").strip()
        if name:
            item_lines.append(f"- {name}: {qty} {unit}".strip())
    if len(items) > 5:
        item_lines.append("- и ещё " + str(len(items) - 5) + " поз.")
    material = _row_get(row, "material_name", 1, "") or ""
    quantity = _row_get(row, "quantity", 2, "") or ""
    unit = _row_get(row, "unit", 3, "") or ""
    if scoped_items:
        material = scoped_items[0]['materialName'] if len(scoped_items) == 1 else f'{len(scoped_items)} позиций'
        quantity = scoped_items[0]['quantity'] if len(scoped_items) == 1 else len(scoped_items)
        unit = scoped_items[0]['unit'] if len(scoped_items) == 1 else 'поз.'
    project = _row_get(row, "project", 4, "") or ""
    company_id = _row_get(row, "company_id", 8, None)
    requester_snapshot = _row_get(row, "requester_snapshot_json", 10, None)
    delivery_address = _row_get(row, "delivery_address", 9, "") or ""
    identity = {}
    if requester_snapshot:
        snapshot = validate_rfq_requester_snapshot(
            requester_snapshot,
            request_id=_row_get(row, "id", 0, request_id),
            company_id=company_id,
            project_name=project,
        )
        identity = requester_snapshot_identity(snapshot)
        company = {
            "company_name": identity["companyName"],
            "company_email": identity["companyEmail"],
        }
        project = identity["project"]
        delivery_address = identity["deliveryAddress"]
    else:
        cur.execute("""SELECT
                COALESCE(NULLIF(BTRIM(r.short_name),''),NULLIF(BTRIM(r.full_name),''),
                         NULLIF(BTRIM(c.short_name),''),NULLIF(BTRIM(c.name),''),'Компания-заказчик') AS company_name,
                COALESCE(NULLIF(BTRIM(r.email),''),NULLIF(BTRIM(c.contact_email),''),
                         NULLIF(BTRIM(c.email),''),'') AS company_email
            FROM companies c LEFT JOIN company_requisites r ON r.company_id=c.id
            WHERE c.id=%s""", (company_id,))
        company = cur.fetchone() or {}
    project_id = None
    if company_id and project and project != "Основной склад":
        cur.execute(
            "SELECT id FROM projects WHERE company_id=%s AND BTRIM(name)=BTRIM(%s) "
            "AND COALESCE(archived,FALSE)=FALSE ORDER BY id",
            (company_id, project),
        )
        projects = list(cur.fetchall() or [])
        if len(projects) != 1:
            raise HTTPException(status_code=409, detail="Объект заявки КП определяется неоднозначно")
        project_id = _row_get(projects[0], "id", 0, None)
    if not item_lines and material:
        item_lines.append(f"- {material}: {quantity} {unit}".strip())
    return {
        "id": int(_row_get(row, "id", 0, request_id) or request_id),
        "companyId": company_id,
        "companyName": _row_get(company, "company_name", 0, "") or "Компания-заказчик",
        "companyEmail": _row_get(company, "company_email", 1, "") or "",
        "contactName": identity.get("contactName", ""),
        "contactEmail": identity.get("contactEmail", ""),
        "contactPhone": identity.get("contactPhone", ""),
        "projectId": project_id,
        "project": project,
        "deliveryAddress": delivery_address,
        "workPackage": _row_get(row, "work_package", 5, "") or "",
        "materialName": material,
        "quantity": quantity,
        "unit": unit,
        "notes": _row_get(row, "notes", 6, "") or "",
        "itemLines": item_lines,
        "responseDueAt": response_due_at,
    }

def _supply_request_notification_text(request_context: dict, supplier_name: str = "") -> tuple:
    from backend.features.supplier_access.rfq_email_content import build_rfq_email
    context = {**(request_context or {})}
    context.setdefault("publicUrl", _supply_kp_public_url(int(context.get("id") or 0)))
    return build_rfq_email(context, supplier_name)


def _send_rfq_email(to_email, subject, text, sender_name='', reply_to=''):
    from backend.features.supplier_access.smtp_delivery import send_rfq_email
    return send_rfq_email(to_email, subject, text, host=SMTP_HOST, port=SMTP_PORT,
        sender=SMTP_FROM, username=SMTP_USER, password=SMTP_PASSWORD, ssl=SMTP_SSL,
        tls=SMTP_TLS, sender_name=sender_name, reply_to=reply_to)

def _dispatch_supply_recipient_email(request_id, company_id, recipient_id):
    from ..supplier_offers.email_quote import issue_email_quote_url, load_guest_email_recipient

    dispatch_recipient_email(
        get_db, request_id, company_id, recipient_id,
        configured=_smtp_configured, skip_email=_should_skip_supplier_notification_email,
        context=_supply_request_notification_context, text=_supply_request_notification_text,
        send=_send_rfq_email, quote_url=issue_email_quote_url, guest_contact=load_guest_email_recipient,
    )
