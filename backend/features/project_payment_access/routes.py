"""Project payment routes.

Extracted verbatim from backend/main.py (Task 13.1, slice 23):
GET/POST /project-payments and DELETE /project-payments/{id} keep
their URLs, company-scoped visibility, duplicate guard and the
reversal (storno) flow. The visibility filter comes from this
feature's service; company actor resolution from company_context.
"""

from typing import Optional

from ..input_validation import number
from ..customer_contract_parties import advances
from .receipt_reversals import (
    act_receipt_reversals, brigade_reversals, payout_label, receipt_reversals, reject_cancelled_duplicate, reject_nested_reversal, reversal_note,
)
import psycopg2.extras
from fastapi import Depends, Header, HTTPException

try:
    from backend.features.project_payment_access.service import (
        UNIQUE_PROJECT_COMPANY_SQL,
        project_payment_visibility_filter,
        resolved_payment_company_sql,
        reversal_company_id,
    )
    from backend.features.company_context.service import resolve_resource_company_actor
    from backend.features.supplier_payments.access import build_payment_access
except ModuleNotFoundError:
    from features.project_payment_access.service import (
        UNIQUE_PROJECT_COMPANY_SQL,
        project_payment_visibility_filter,
        resolved_payment_company_sql,
        reversal_company_id,
    )
    from features.company_context.service import resolve_resource_company_actor
    from features.supplier_payments.access import build_payment_access


def _payment_basis(row, finance_companies):
    """Only expose an unambiguous reference in its original financial scope."""
    company = row.get("company_id")
    if not company or company != row.get("stored_company_id") or company not in finance_companies:
        return {}
    if row.get("operation_id") is not None:
        kind, key = row.get("ledger_doc_kind"), row.get("ledger_doc_id")
        if (row.get("operation_kind") != "payment" or kind not in ("invoice", "warehouse")
                or row.get("brigade_basis_id") is not None):
            return {}
    else:
        kind, key = "brigade_contract", row.get("brigade_basis_id")
    if type(key) is not int or key <= 0:
        return {}
    return {"paymentBasis": {"kind": kind, "id": key}}


def register_project_payments_module(app, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    finance_roles = tuple(deps.get("finance_roles") or ())
    platform_staff_roles = tuple(deps.get("platform_staff_roles") or ())
    client_account_roles = tuple(deps.get("client_account_roles") or ())
    resolve_work_company_context = deps["resolve_work_company_context"]
    effective_company_actors = deps["effective_company_actors"]
    resolve_project_payment_actor = deps["resolve_project_payment_actor"]
    positive_int_or_none = deps["positive_int_or_none"]
    require_project_access = deps["require_project_access"]
    has_package_access = deps["has_package_access"]
    ledger_read_access = build_payment_access({**deps,
        'resolve_resource_company_actor': resolve_resource_company_actor}, operation='read')

    @app.get("/project-payments")
    def get_project_payments(
        project_name: str = "",
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_context = resolve_work_company_context(
                cur,
                current_user,
                None,
                "read",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            actors = effective_company_actors(current_user, company_context)
            if any(actor.get('role') == 'заказчик' for actor in actors):
                actors = [actor for actor in actors if actor.get('role') != 'заказчик']
                if not actors:
                    raise HTTPException(status_code=403, detail='Для заказчика используйте опубликованные поступления')
            visibility_sql, params = project_payment_visibility_filter(
                actors,
                finance_roles,
            )
            if visibility_sql == "FALSE":
                return []
            where = [visibility_sql]
            if project_name:
                where.append("pp.project_name=%s")
                params.append(project_name)
            cur.execute("SELECT to_regclass('public.supplier_payment_operations') IS NOT NULL AS ledger_exists, "
                        "to_regclass('public.supplier_mixed_opening_bindings') IS NOT NULL AS mixed_exists, "
                        "to_regclass('public.tool_deduction_events') IS NOT NULL AS tool_exists, "
                        "to_regclass('public.customer_act_payments') IS NOT NULL AS ks_ready, "
                        "EXISTS (SELECT 1 FROM information_schema.columns "
                        " WHERE table_schema='public' AND table_name='project_payments' "
                        " AND column_name='own_expense_id') AS own_expense_link, "
                        "EXISTS (SELECT 1 FROM information_schema.columns "
                        " WHERE table_schema='public' AND table_name='project_payments' "
                        " AND column_name='expense_id') AS expense_link")
            schema = cur.fetchone()
            ledger_exists = schema['ledger_exists']
            mixed_exists = schema.get('mixed_exists', False)
            # This internal view uses the same non-customer memberships with
            # or without the supplier ledger. Ledger access is checked below.
            ledger_join = ("LEFT JOIN supplier_payment_operations ledger ON ledger.project_payment_id=pp.id "
                           "AND ledger.company_id=pp.company_id") if ledger_exists else ""
            tool_exists = schema.get('tool_exists', False)
            tool_join = ("LEFT JOIN tool_deduction_events tool_event ON tool_event.project_payment_id=pp.id "
                         "AND tool_event.company_id=pp.company_id "
                         "LEFT JOIN tool_deduction_sources tool_source ON tool_source.id=tool_event.source_id "
                         "AND tool_source.company_id=pp.company_id") if tool_exists else ""
            tool_project = "tool_source.project_id" if tool_exists else "NULL::integer"
            tool_event = "tool_event.id" if tool_exists else "NULL::bigint"
            # Equal ledger instalments are distinct events, unlike the old
            # display-only deduplication of unlinked project expenses.
            ledger_identity = "ledger.id," if ledger_exists else ""
            # Separate confirmed tool refunds remain separate even with equal date/amount/note.
            ledger_identity += "tool_event.id," if tool_exists else ""
            # Each brigade posting has its own id, even after its legacy link
            # is removed on reversal. Preserve candidate pairs before matching.
            ledger_identity += ("CASE WHEN bp.id IS NOT NULL OR starts_with(pp.note, 'Оплата бригаде ') "
                                "OR (starts_with(pp.note, 'Сторно платежа #') AND "
                                "strpos(pp.note, ': Оплата бригаде ') > 0) THEN pp.id END,")
            # A blank memo deliberately bypasses the POST duplicate check.
            ledger_identity += ("CASE WHEN pp.company_scope_verified AND pp.company_id IS NOT NULL "
                                "AND pp.amount>0 AND COALESCE(pp.note,'')='' THEN pp.id END,")
            ks_ready = schema.get("ks_ready", False)
            ks_join = ("LEFT JOIN customer_act_payments kap ON kap.payment_id=pp.id "
                       "AND kap.company_id=pp.company_id") if ks_ready else ""
            ks_columns = ("kap.document_id AS ks_id,kap.project_id AS ks_project_id,"
                          "kap.reverses_id AS ks_cancelled_id" if ks_ready else
                          "NULL::bigint AS ks_id,NULL::bigint AS ks_project_id,NULL::bigint AS ks_cancelled_id")
            if ks_ready:
                ledger_identity += "kap.payment_id,"
            resolved_company = resolved_payment_company_sql("pp")
            ledger_columns = ("ledger.id AS operation_id,ledger.kind AS operation_kind,"
                              "ledger.document_kind AS ledger_doc_kind,ledger.document_id AS ledger_doc_id,"
                              "ledger.reverses_id,ledger.payer_company_id") if ledger_exists else (
                              "NULL::bigint AS operation_id,NULL::text AS operation_kind,"
                              "NULL::text AS ledger_doc_kind,NULL::bigint AS ledger_doc_id,"
                              "NULL::bigint AS reverses_id,NULL::integer AS payer_company_id")
            if schema.get("own_expense_link") and schema.get("expense_link"):
                reimbursement_columns = "pp.own_expense_id,pp.expense_id"
                ledger_identity += "pp.own_expense_id,pp.expense_id,"
            else:
                reimbursement_columns = "NULL::integer AS own_expense_id,NULL::integer AS expense_id"
            cur.execute(f"""SELECT id,company_id,project_name,amount,note,date,added_by,
                                   operation_id,operation_kind,reverses_id,payer_company_id,tool_project_id,
                                   verified_owner,tool_event_id,stored_company_id,ledger_doc_kind,ledger_doc_id,brigade_basis_id,
                                   COALESCE(work_package,'') AS work_package,
                                   own_expense_id,expense_id,npd_receipt,ks_id,ks_project_id,ks_cancelled_id
                            FROM (
                                SELECT DISTINCT ON (
                                    {ledger_identity}
                                    {resolved_company}, pp.project_name, COALESCE(pp.work_package,''),
                                    pp.amount, COALESCE(pp.note,''), pp.date, COALESCE(pp.added_by,'')
                                )
                                    pp.id,{resolved_company} AS company_id,pp.project_name,pp.amount,pp.note,pp.date,
                                    pp.company_id AS stored_company_id,
                                    CASE WHEN bp.id IS NOT NULL AND NOT EXISTS (
                                        SELECT 1 FROM brigade_payments other_bp
                                        WHERE other_bp.project_payment_id=pp.id AND other_bp.company_id=pp.company_id
                                          AND other_bp.id<>bp.id
                                    ) THEN bp.contract_id END AS brigade_basis_id,
                                    pp.added_by,pp.work_package,{ledger_columns},{tool_project} AS tool_project_id,
                                    (pp.company_id IS NOT NULL AND pp.company_scope_verified) AS verified_owner,
                                    {tool_event} AS tool_event_id,
                                    {reimbursement_columns},{ks_columns},to_jsonb(pp)->'npd_receipt' AS npd_receipt
                                FROM project_payments pp
                                LEFT JOIN brigade_payments bp ON bp.project_payment_id=pp.id
                                    AND bp.company_id=pp.company_id
                                {ledger_join}
                                {tool_join}
                                {ks_join}
                                WHERE {' AND '.join(where)}
                                ORDER BY {ledger_identity} {resolved_company}, pp.project_name, COALESCE(pp.work_package,''),
                                         pp.amount, COALESCE(pp.note,''), pp.date,
                                         COALESCE(pp.added_by,''), pp.id DESC
                            ) p
                            ORDER BY id DESC""", tuple(params))
            rows = cur.fetchall()
            mixed_scopes = {}
            if mixed_exists:
                operation_ids = [row['operation_id'] for row in rows if row.get('operation_id') is not None]
                if operation_ids:
                    cur.execute('''SELECT DISTINCT impact.operation_id,r.id,r.package_scope,
                        r.invoice_snapshot->>'project_name' AS project,d.payer_company_id,b.company_id
                        FROM supplier_payment_impacts impact
                        JOIN supplier_mixed_opening_bindings b ON b.company_id=impact.company_id
                            AND impact.document_record_id IN (b.invoice_record_id,b.warehouse_record_id)
                        JOIN supplier_mixed_scope_reviews r ON r.id=b.review_id
                        JOIN supplier_payment_documents d ON d.id=b.invoice_record_id AND d.company_id=b.company_id
                        WHERE impact.operation_id=ANY(%s::bigint[])''',(operation_ids,))
                    for evidence in cur.fetchall():
                        mixed_scopes.setdefault(evidence['operation_id'], []).append(evidence)
            # Ledger expenses require current financial authority in both legal
            # entities. Cache only within this transaction while auth locks live.
            allowed_scopes = {}
            visible = []
            deputies = {a.get('companyId') or a.get('company_id') for a in actors if a.get('role') == 'зам_директора'}
            # The deputy's view excludes unclassified negative entries. Omit
            # both sides of linked reversals here to keep the same net receipts
            # without granting access to previously hidden negative rows.
            cancelled = {row["ks_cancelled_id"] for row in rows
                         if row.get("ks_cancelled_id") and row.get("company_id") in deputies}
            reversals = receipt_reversals(rows)
            brigade_pairs = brigade_reversals(rows)
            brigade_originals = {rev: original for original, rev in brigade_pairs.items()}
            for row in rows:
                if row.get("id") in cancelled:
                    continue
                # An act can have a free-form note. Never infer a safe expense from its text.
                if row.get('company_id') in deputies and row.get('operation_id') is None:
                    if row.get('id') in brigade_pairs or row.get('id') in reversals or row.get('npd_receipt') or (float(row.get('amount') or 0) < 0 and not
                            (row.get('expense_id') or row.get('own_expense_id'))):
                        continue
                if row.get('operation_id') is not None:
                    scope = (row['company_id'], row['project_name'], row.get('work_package') or '',
                             row['payer_company_id'])
                    if scope not in allowed_scopes:
                        try:
                            ledger_read_access(cur, current_user['id'], *scope)
                            allowed_scopes[scope] = True
                        except HTTPException as exc:
                            if exc.status_code != 403:
                                raise
                            allowed_scopes[scope] = False
                    if not allowed_scopes[scope]:
                        continue
                    try:
                        for evidence in mixed_scopes.get(row['operation_id'], []):
                            for package in evidence['package_scope']['requiredPackages']:
                                ledger_read_access(cur,current_user['id'],evidence['company_id'],
                                    evidence['project'],package,evidence['payer_company_id'])
                    except HTTPException as exc:
                        if exc.status_code != 403:
                            raise
                        continue
                visible.append(row)
            reversals.update(act_receipt_reversals(visible))
            originals = {rev: original for original, rev in reversals.items()}
            credits=advances.visible_entries(cur,visible) if ks_ready and advances.installed(cur) else {}
            finance_companies = {actor.get("companyId") for actor in actors if actor.get("role") in finance_roles}
            return [{
                **_payment_basis(row, finance_companies),
                **({"reversedBrigadePaymentId": brigade_originals[row["id"]]}
                   if row.get("id") in brigade_originals else {}),
                **({"customerReceiptReversalId":reversals[row["id"]]} if row.get("id") in reversals else {}),
                **({"reversedCustomerReceiptId":originals[row["id"]]} if row.get("id") in originals else {}),
                **({"advanceCredits":credits[(row.get("company_id"),row.get("id"))]}
                   if (row.get("company_id"),row.get("id")) in credits and any(
                       a.get('role') in finance_roles and a.get('companyId')==row.get('company_id')
                       for a in actors) else {}),
                "id": row.get("id"),
                "companyId": row.get("company_id"),
                "projectId": row.get("ks_project_id") or row.get("tool_project_id"),
                **({"customerActDocumentId":row["ks_id"]} if row.get("ks_id") and any(
                    a.get("role") in finance_roles and a.get("companyId")==row.get("company_id")
                    for a in actors) else {}),
                "projectName": row.get("project_name") or "",
                "amount": float(row.get("amount") or 0),
                "note": row.get("note") or "",
                **({"npdReceipt":row["npd_receipt"]} if row.get("npd_receipt") and any(
                    a.get("role") in finance_roles and a.get("companyId")==row.get("company_id") for a in actors) else {}),
                "date": str(row.get("date")) if row.get("date") else "",
                "addedBy": row.get("added_by") or "",
                "workPackage": row.get("work_package") or "",
                "sourceKind": 'supplier_payment_ledger' if row.get('operation_id') is not None else None,
                "operationId": row.get('operation_id'),
                "operationKind": row.get('operation_kind'),
                "reversesId": row.get('reverses_id'),
                "ownExpenseId": row.get("own_expense_id"),
                "expenseId": row.get("expense_id"),
            } for row in visible]
        finally:
            conn.rollback()
            cur.close(); conn.close()

    @app.post("/project-payments/one-c")
    def one_c_payments(data: dict, x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
                       x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
                       current: dict = Depends(get_current_user)):
        from .one_c import exchange
        conn = get_db()
        try:
            conn.autocommit = False
            with conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                return exchange(cur, data, current, x_company_id, x_company_mode, resolve_project_payment_actor)
        finally:
            conn.close()

    @app.post("/project-payments/advance-credit")
    def credit_advance(data: dict, x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
                       x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
                       current: dict = Depends(get_current_user)):
        conn=get_db()
        try:
            conn.autocommit=False
            with conn,conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                return advances.credit(cur,data,current,x_company_id,x_company_mode,resolve_project_payment_actor)
        finally:
            conn.close()

    @app.post("/project-payments")
    def create_project_payment(
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            project_name = str(data.get("projectName") or data.get("project_name") or "").strip()
            amount = data.get("amount")
            number(amount, "Сумма платежа", positive=True)
            note = data.get("note", "")
            work_package = (data.get("workPackage") or data.get("work_package") or "").strip()
            pay_date = data.get("date") or None
            claimed_company_id = data.get("companyId") if "companyId" in data else data.get("company_id")
            project_id = data.get("projectId") if "projectId" in data else data.get("project_id")
            company_id, actor = resolve_project_payment_actor(
                cur,
                _current_user,
                project_name,
                work_package,
                project_id=project_id,
                claimed_company_id=claimed_company_id,
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            added_by = actor.get("name") or _current_user.get("name") or ""
            project_name = str(actor.get("resolvedProjectName") or project_name)
            if any(k in data for k in ("customerActDocumentId","customerActSnapshotHash","customerActPaymentKey")):
                from ..customer_contract_parties.act_payments import record_receipt
                result = record_receipt(cur, data, actor, company_id, project_id, project_name, work_package,
                                        amount, pay_date, note, added_by)
                if not result.get("duplicate"):
                    from .customer_receipt_money import credit_customer_receipt
                    credit_customer_receipt(
                        cur, company_id, result["id"], amount, data.get("moneyAccount"),
                        added_by, note or "Поступление от заказчика", actor.get("id"),
                    )
                conn.commit()
                return result
            from ..customer_contract_parties.act_payments import receipt_amount
            amount = receipt_amount(amount)
            if note:
                # Serialize the existing duplicate check and INSERT within the
                # authorized company; release automatically on commit/rollback.
                cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
                            (f"project-payments:{company_id}",))
                def matching_payment(memo):
                    cur.execute("""SELECT id FROM project_payments
                                   WHERE company_id=%s AND project_name=%s
                                     AND COALESCE(work_package,'')=%s AND amount=%s
                                     AND COALESCE(note,'')=%s AND date IS NOT DISTINCT FROM %s
                                     AND COALESCE(added_by,'')=%s
                                   ORDER BY id DESC LIMIT 1""",
                                (company_id, project_name, work_package, amount, memo, pay_date, added_by))
                    return cur.fetchone()

                # Legacy payouts also have positive amounts. Never let a free-form
                # receipt memo classify new money as an expense or replay old cash.
                if payout_label(note):
                    if matching_payment(note):
                        raise HTTPException(409, "Есть старая операция с такими данными. Сверьте её в журнале перед вводом поступления.")
                    note = f"Поступление от заказчика · {note}"
                existing = matching_payment(note)
                if existing:
                    reject_cancelled_duplicate(cur, company_id, project_name, work_package, existing["id"], amount, note)
                    return {"id": existing.get("id"), "companyId": company_id, "ok": True, "duplicate": True}
            cur.execute("""INSERT INTO project_payments
                               (company_id,project_name,work_package,amount,note,date,added_by)
                           VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                        (company_id, project_name, work_package, amount, note, pay_date, added_by))
            row = cur.fetchone()
            from .customer_receipt_money import credit_customer_receipt
            credit_customer_receipt(
                cur, company_id, row.get("id"), amount, data.get("moneyAccount"),
                added_by, note or "Поступление от заказчика", actor.get("id"),
            )
            conn.commit()
            return {"id": row.get("id"), "companyId": company_id, "ok": True}
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close(); conn.close()

    @app.delete("/project-payments/{id}")
    def delete_project_payment(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        from datetime import date
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            if deps.get('lock_settlement'):
                deps['lock_settlement'](cur)
            cur.execute("""SELECT company_id,project_name,COALESCE(work_package,'') AS work_package,
                                  amount,note,date,added_by,
                                  to_jsonb(project_payments)->>'expense_id' AS expense_id,
                                  to_jsonb(project_payments)->>'own_expense_id' AS own_expense_id
                           FROM project_payments WHERE id=%s FOR UPDATE""", (id,))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Платеж по объекту не найден")
            if row.get("company_id") is not None:
                selection = resolve_work_company_context(
                    cur, _current_user, None, "delete",
                    x_company_id=x_company_id, x_company_mode=x_company_mode,
                )
                if (selection.get("mode") != "company" or
                        positive_int_or_none(selection.get("companyId")) != row["company_id"]):
                    raise HTTPException(403, "Нет доступа к платежу в выбранной компании")
            project_name = row.get("project_name") or ""
            cur.execute(UNIQUE_PROJECT_COMPANY_SQL, (project_name, project_name))
            project_owner = cur.fetchone() or {}
            company_id = reversal_company_id(
                row.get("company_id"),
                project_owner.get("company_id"),
                project_owner.get("named_count"),
            )
            _company_context, actor = resolve_resource_company_actor(
                cur,
                _current_user,
                company_id,
                "delete",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
                allowed_roles=finance_roles,
                forbidden_detail="Роль в выбранной компании не позволяет сторнировать платеж",
                platform_staff_roles=platform_staff_roles,
                client_account_roles=client_account_roles,
            )
            if (actor.get('role') == 'зам_директора' and float(row.get('amount') or 0) < 0
                    and not (row.get('expense_id') or row.get('own_expense_id'))):
                raise HTTPException(403, "Нет доступа к сторно этой выплаты")
            work_package = row.get("work_package") or ""
            require_project_access(actor, project_name)
            if not has_package_access(actor, work_package or "Основная"):
                raise HTTPException(status_code=403, detail="Нет доступа к пакету платежа")
            if row.get('own_expense_id') or row.get('expense_id'):
                raise HTTPException(409, "Платёж связан с расходом. Для отмены нужна сверка с возмещением сотруднику.")
            if deps.get('require_legacy_project_payment'):
                deps['require_legacy_project_payment'](cur, id)
            cur.execute("SELECT to_regclass('public.tool_deduction_events') IS NOT NULL AS tool_exists")
            if cur.fetchone()['tool_exists']:
                cur.execute('SELECT id FROM tool_deduction_events WHERE project_payment_id=%s AND company_id=%s', (id, company_id))
                if cur.fetchone():
                    raise HTTPException(409, 'Платёж подтверждает возврат удержания за инструмент. Отдельное сторно нарушит историю удержаний; требуется сверка бухгалтера.')
            # Pre-0017 installations keep their existing flow. Once a payment
            # belongs to the ledger, a standalone negative expense would leave
            # its invoice balances unchanged. Never infer ownership from notes.
            cur.execute("SELECT to_regclass('public.supplier_payment_operations') IS NOT NULL AS ledger_exists")
            if cur.fetchone()['ledger_exists']:
                cur.execute('''SELECT id FROM supplier_payment_operations
                               WHERE project_payment_id=%s AND company_id=%s''', (id, company_id))
                if cur.fetchone():
                    raise HTTPException(409, 'Платёж связан с журналом оплат поставщика. Используйте сторно исходной операции.')
            from ..customer_contract_parties.act_payments import original_link, attach_reversal
            ks_link = original_link(cur, company_id, id)
            advances.guard_reversal(cur,company_id,id)
            amount = row.get("amount") or 0
            note = row.get("note") or ""
            reject_nested_reversal(cur, company_id, project_name, work_package, id, amount, note)
            memo = reversal_note(id, note)
            cur.execute("""SELECT id FROM project_payments
                           WHERE company_id=%s AND project_name=%s
                             AND COALESCE(work_package,'')=%s AND amount=%s
                             AND COALESCE(note,'')=%s
                           ORDER BY id DESC LIMIT 1""",
                        (company_id, project_name, work_package, -amount, memo))
            existing = cur.fetchone()
            if existing:
                conn.rollback()
                return {
                    "ok": True,
                    "reversed": True,
                    "alreadyReversed": True,
                    "reversalId": existing.get("id"),
                }
            actor_name = actor.get("name") or row.get("added_by") or ""
            cur.execute("""INSERT INTO project_payments
                               (company_id,project_name,work_package,amount,note,date,added_by)
                           VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                        (company_id, project_name, work_package, -amount, memo,
                         date.today().isoformat(), actor_name))
            reversal = cur.fetchone()
            if ks_link:
                attach_reversal(cur, company_id, actor, ks_link, id, reversal["id"])
            if float(amount or 0) > 0:
                from .customer_receipt_money import reverse_customer_receipt
                reverse_customer_receipt(cur, company_id, id, amount, actor_name, actor.get("id"))
            conn.commit()
            return {
                "ok": True,
                "companyId": company_id,
                "reversed": True,
                "reversalId": reversal.get("id"),
            }
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close(); conn.close()
