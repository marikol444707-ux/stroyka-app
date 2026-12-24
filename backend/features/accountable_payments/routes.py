"""Company-scoped accountable payment and expense routes."""

from collections.abc import Mapping
from decimal import Decimal
from typing import Optional

import psycopg2.extras
from fastapi import Depends, Header, HTTPException
from . import advances

PERSONAL_ACCOUNTABLE_ROLES = {
    "прораб",
    "мастер",
    "снабженец",
    "кладовщик",
    "бригадир",
    "главный_инженер",
    "сметчик",
    "субподрядчик",
}


def _positive_int(value):
    return value if type(value) is int and value > 0 else None


def _as_money(value):
    if value is None or value == "":
        return Decimal("0")
    return Decimal(str(value))


def _positive_amount(value):
    try:
        amount = advances.money(value)
    except HTTPException:
        return None
    if amount <= 0:
        return None
    return amount


def _row_value(row, key, index):
    if isinstance(row, Mapping):
        return row.get(key)
    if isinstance(row, (list, tuple)) and len(row) > index:
        return row[index]
    return None


def register_accountable_payments_module(app, deps):
    from . import cash_book
    cash_enabled = deps.get('cash_book', False)
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    resolve_work_company_context = deps["resolve_work_company_context"]
    effective_company_actors = deps["effective_company_actors"]
    finance_roles = {
        str(role or "").strip() for role in (deps.get("finance_roles") or ())
    }

    def selected_actor(cur, current_user, action_mode, x_company_id, x_company_mode, *, personal=False):
        context = resolve_work_company_context(
            cur,
            current_user,
            None,
            action_mode,
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
        )
        if (context or {}).get("mode") != "company":
            raise HTTPException(
                status_code=409,
                detail="Для подотчёта выберите одну конкретную компанию",
            )
        context_company_id = _positive_int(
            (context or {}).get("companyId") or (context or {}).get("company_id")
        )
        if context_company_id is None:
            raise HTTPException(status_code=409, detail="Компания подотчёта не определена")
        actors = [
            dict(actor or {})
            for actor in effective_company_actors(current_user, context)
            if str((actor or {}).get("role") or "").strip() in (PERSONAL_ACCOUNTABLE_ROLES if personal else finance_roles)
        ]
        if not actors:
            raise HTTPException(
                status_code=403,
                detail="Роль в выбранной компании не позволяет работать с подотчётом",
            )
        if len(actors) != 1:
            raise HTTPException(
                status_code=409,
                detail="Для подотчёта выберите одну конкретную компанию",
            )
        actor = actors[0]
        actor_company_id = _positive_int(
            actor.get("companyId") or actor.get("company_id")
        )
        if actor_company_id != context_company_id:
            raise HTTPException(
                status_code=409,
                detail="Компания подотчёта не совпадает с выбранной компанией",
            )
        actor["companyId"] = actor_company_id
        actor["company_id"] = actor_company_id
        return actor

    def exact_project(
        cur, company_id, project_id=None, project_name=None, *, lock=False,
    ):
        lock_clause = " FOR SHARE" if lock else ""
        if project_id is not None:
            if _positive_int(project_id) is None:
                raise HTTPException(status_code=400, detail="projectId required")
            cur.execute(
                "SELECT id,name FROM public.projects WHERE id=%s AND company_id=%s"
                + lock_clause,
                (project_id, company_id),
            )
        else:
            if not str(project_name or "").strip():
                raise HTTPException(status_code=400, detail="projectName required")
            cur.execute(
                """SELECT id,name
                     FROM public.projects
                    WHERE company_id=%s AND BTRIM(name)=BTRIM(%s)
                    ORDER BY id LIMIT 2""" + lock_clause,
                (company_id, project_name),
            )
        rows = list(cur.fetchall() or [])
        if not rows:
            raise HTTPException(status_code=404, detail="Объект не найден в выбранной компании")
        if len(rows) != 1:
            raise HTTPException(status_code=409, detail="Объект в выбранной компании неоднозначен")
        row = rows[0]
        resolved_id = _positive_int(_row_value(row, "id", 0))
        resolved_name = str(_row_value(row, "name", 1) or "").strip()
        if resolved_id is None or not resolved_name:
            raise HTTPException(status_code=409, detail="Владелец объекта не определён")
        return {"id": resolved_id, "name": resolved_name}

    def exact_staff(cur, company_id, staff_id):
        if _positive_int(staff_id) is None:
            raise HTTPException(status_code=400, detail="givenToId required")
        cur.execute(
            """SELECT id,name
                 FROM public.staff
                WHERE id=%s AND company_id=%s
                  AND company_scope_verified IS TRUE
                FOR SHARE""",
            (staff_id, company_id),
        )
        row = cur.fetchone()
        resolved_id = _positive_int(_row_value(row, "id", 0))
        resolved_name = str(_row_value(row, "name", 1) or "").strip()
        if resolved_id is None or not resolved_name:
            raise HTTPException(status_code=404, detail="Сотрудник не найден в выбранной компании")
        return {"id": resolved_id, "name": resolved_name}

    def verified_payment(cur, company_id, payment_id, *, lock=False):
        if _positive_int(payment_id) is None:
            raise HTTPException(status_code=400, detail="paymentId required")
        cur.execute(
            """SELECT id,company_id,project_id,project_name,payment_kind,
                      amount,spent_amount
                 FROM public.accountable_payments
                WHERE id=%s AND company_id=%s
                  AND company_scope_verified IS TRUE"""
            + (" FOR UPDATE" if lock else ""),
            (payment_id, company_id),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Подотчётная выдача не найдена")
        if lock and _row_value(row, 'payment_kind', 4) != 'expense':
            raise HTTPException(409, 'Отчёт о расходах доступен только для подотчёта. Сначала бухгалтер должен проверить тип выдачи')
        issued = _as_money(_row_value(row, "amount", 5))
        spent = _as_money(_row_value(row, "spent_amount", 6))
        result = {
            "id": _positive_int(_row_value(row, "id", 0)),
            "companyId": _positive_int(_row_value(row, "company_id", 1)),
            "projectId": _positive_int(_row_value(row, "project_id", 2)),
            "projectName": str(_row_value(row, "project_name", 3) or "").strip(),
            "amount": issued,
            "spentAmount": spent,
            "unreported": issued - spent,
        }
        if (
            result["id"] is None
            or result["companyId"] != company_id
            or result["projectId"] is None
        ):
            raise HTTPException(status_code=409, detail="Владелец подотчётной выдачи не определён")
        return result

    def actor_name(actor):
        return str(actor.get("name") or actor.get("email") or actor.get("id") or "").strip()

    @app.get("/accountable-payments")
    def get_accountable_payments(
        project_name: str = "",
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = selected_actor(cur, current_user, "read", x_company_id, x_company_mode)
            params = [actor["companyId"]]
            project_clause = ""
            if str(project_name or "").strip():
                project = exact_project(
                    cur, actor["companyId"], project_name=project_name
                )
                project_clause = " AND project_id=%s"
                params.append(project["id"])
            returns = """(SELECT COALESCE(sum(e.amount),0) FROM company_cash_events e
                         WHERE e.company_id=ap.company_id AND e.payment_id=ap.id AND e.kind='return')""" if cash_enabled else "0"
            cur.execute(
                f"""SELECT id,project_name,project_id,given_to,amount,
                          payment_method,purpose,date,added_by,status,spent_amount,
                          given_to_id,company_id,payment_kind,revision,
                          COALESCE((SELECT jsonb_agg(jsonb_build_object('actId',al.act_id,'amount',al.amount))
                            FROM performer_advance_allocations al WHERE al.payment_id=ap.id AND al.company_id=ap.company_id AND al.amount>0),'[]'::jsonb) AS allocations, {returns} AS returned_amount
                     FROM public.accountable_payments ap
                    WHERE company_id=%s
                      AND company_scope_verified IS TRUE"""
                + project_clause
                + " ORDER BY id DESC",
                tuple(params),
            )
            return [
                {
                    "id": _row_value(row, "id", 0),
                    "projectName": _row_value(row, "project_name", 1) or "",
                    "projectId": _row_value(row, "project_id", 2),
                    "givenTo": _row_value(row, "given_to", 3) or "",
                    "amount": float(_as_money(_row_value(row, "amount", 4))),
                    "paymentMethod": _row_value(row, "payment_method", 5) or "Наличные",
                    "purpose": _row_value(row, "purpose", 6) or "",
                    "date": str(_row_value(row, "date", 7)) if _row_value(row, "date", 7) else "",
                    "addedBy": _row_value(row, "added_by", 8) or "",
                    "status": _row_value(row, "status", 9) or "Открыт",
                    "spentAmount": float(_as_money(_row_value(row, "spent_amount", 10))),
                    "givenToId": _row_value(row, "given_to_id", 11),
                    "companyId": _row_value(row, "company_id", 12),
                    "paymentKind": _row_value(row, "payment_kind", 13),
                    "revision": _row_value(row, "revision", 14),
                    "allocations": _row_value(row, "allocations", 15) or [],
                    "returnedAmount": float(_as_money(_row_value(row, "returned_amount", 16))),
                }
                for row in (cur.fetchall() or [])
                if actor.get("role") != "зам_директора" or _row_value(row, "payment_kind", 13) == "expense"
            ]
        finally:
            cur.close()
            conn.close()

    @app.post("/accountable-payments")
    def create_accountable_payment(
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = selected_actor(cur, current_user, "write", x_company_id, x_company_mode)
            if cash_enabled and data.get('paymentMethod') not in ('Перевод на карту','Корпоративная карта'):
                raise HTTPException(409 if actor['role']=='бухгалтер' else 403,
                                    'Наличные выдаёт бухгалтер в разделе «Касса»')
            kind = (data or {}).get('paymentKind')
            if actor.get('role') == 'зам_директора' and kind != 'expense':
                raise HTTPException(403, 'Доступен только подотчёт на расходы')
            if not isinstance(kind, str) or kind not in advances.KINDS:
                raise HTTPException(409, 'Укажите тип выдачи: подотчёт или зарплатный аванс. Обновите форму; выдача не создана')
            project = exact_project(
                cur,
                actor["companyId"],
                project_id=(data or {}).get("projectId"),
                lock=True,
            )
            staff = exact_staff(cur, actor["companyId"], (data or {}).get("givenToId"))
            amount = _positive_amount((data or {}).get("amount"))
            if amount is None:
                raise HTTPException(status_code=400, detail="amount must be positive")
            cur.execute(
                """INSERT INTO public.accountable_payments
                       (company_id,project_id,company_scope_verified,
                        project_name,given_to,given_to_id,amount,payment_method,
                        purpose,date,added_by,payment_kind)
                     VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                     RETURNING id""",
                (
                    actor["companyId"], project["id"], True,
                    project["name"], staff["name"], staff["id"], amount,
                    (data or {}).get("paymentMethod") or "Наличные",
                    (data or {}).get("purpose") or "",
                    (data or {}).get("date") or None,
                    actor_name(actor),
                    kind,
                ),
            )
            row = cur.fetchone()
            payment_id = _positive_int(_row_value(row, "id", 0))
            if payment_id is None:
                raise HTTPException(status_code=409, detail="Подотчётная выдача не создана")
            conn.commit()
            return {"id": payment_id, "ok": True, "revision": 0, "paymentKind": kind}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.get("/accountable-expenses")
    def get_accountable_expenses(
        payment_id: int = 0,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = selected_actor(cur, current_user, "read", x_company_id, x_company_mode)
            params = [actor["companyId"]]
            payment_clause = ""
            if payment_id:
                parent = verified_payment(cur, actor["companyId"], payment_id)
                payment_clause = " AND payment_id=%s AND project_id=%s"
                params.extend((parent["id"], parent["projectId"]))
            # The report does not store a payment kind. Only its verified parent can
            # establish visibility for a deputy, including on an unfiltered list.
            if actor.get("role") == "зам_директора":
                payment_clause += """ AND EXISTS (
                    SELECT 1 FROM public.accountable_payments p
                    WHERE p.id=e.payment_id AND p.company_id=e.company_id AND p.project_id=e.project_id
                      AND p.company_scope_verified IS TRUE AND p.payment_kind='expense'
                )"""
            cur.execute(
                """SELECT id,payment_id,project_name,project_id,description,
                          amount,photo_url,date,added_by
                     FROM public.accountable_expenses e
                    WHERE company_id=%s
                      AND company_scope_verified IS TRUE"""
                + payment_clause
                + " ORDER BY id DESC",
                tuple(params),
            )
            return [
                {
                    "id": _row_value(row, "id", 0),
                    "paymentId": _row_value(row, "payment_id", 1),
                    "projectName": _row_value(row, "project_name", 2) or "",
                    "projectId": _row_value(row, "project_id", 3),
                    "description": _row_value(row, "description", 4) or "",
                    "amount": float(_as_money(_row_value(row, "amount", 5))),
                    "photoUrl": _row_value(row, "photo_url", 6) or "",
                    "date": str(_row_value(row, "date", 7)) if _row_value(row, "date", 7) else "",
                    "addedBy": _row_value(row, "added_by", 8) or "",
                }
                for row in (cur.fetchall() or [])
            ]
        finally:
            cur.close()
            conn.close()

    def post_expense(cur, actor, parent, data):
        project = exact_project(
            cur,
            actor["companyId"],
            project_id=parent["projectId"],
            lock=True,
        )
        if project["name"] != parent["projectName"]:
            raise HTTPException(status_code=409, detail="Объект подотчётной выдачи изменился")
        amount = _positive_amount((data or {}).get("amount"))
        if amount is None:
            raise HTTPException(status_code=400, detail="amount must be positive")
        # Card issues have no cash event. Check the locked issue balance for
        # every payment, then subtract any recorded cash returns below.
        if parent["unreported"] is None or amount > parent["unreported"]:
            raise HTTPException(409, 'Сумма отчёта превышает остаток по выдаче. Проверьте уже внесённые расходы.')
        if cash_enabled:
            due = cash_book.outstanding(cur, actor["companyId"], parent["id"])
            if due is not None and amount > _as_money(due):
                raise HTTPException(409, 'Расход превышает остаток после возврата в кассу')
        cur.execute(
            """INSERT INTO public.accountable_expenses
                   (payment_id,company_id,project_id,company_scope_verified,
                    project_name,description,amount,photo_url,date,added_by)
                 VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                 RETURNING id""",
            (
                parent["id"], actor["companyId"], project["id"], True,
                project["name"], (data or {}).get("description") or "",
                amount, (data or {}).get("photoUrl") or "",
                (data or {}).get("date") or None, actor_name(actor),
            ),
        )
        row = cur.fetchone()
        if _positive_int(_row_value(row, "id", 0)) is None:
            raise HTTPException(status_code=409, detail="Авансовый расход не создан")
        expense_id = _row_value(row, "id", 0)
        _store_spent_amount(cur, actor["companyId"], parent["id"], project["id"])
        return expense_id

    def _store_spent_amount(cur, company_id, payment_id, project_id):
        cur.execute(
            """SELECT COALESCE(SUM(amount),0) AS spent
                 FROM public.accountable_expenses
                WHERE payment_id=%s AND company_id=%s
                  AND company_scope_verified IS TRUE""",
            (payment_id, company_id),
        )
        spent = _as_money(_row_value(cur.fetchone(), "spent", 0))
        cur.execute(
            """UPDATE public.accountable_payments
                  SET spent_amount=%s,revision=revision+1
                WHERE id=%s AND company_id=%s AND project_id=%s
                  AND company_scope_verified IS TRUE""",
            (spent, payment_id, company_id, project_id),
        )
        if cur.rowcount != 1:
            raise HTTPException(status_code=409, detail="Подотчётная выдача изменилась")
        return spent

    @app.post("/accountable-expenses")
    def create_accountable_expense(
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            advances.lock_ledger(cur)
            actor = selected_actor(cur, current_user, "write", x_company_id, x_company_mode)
            parent = verified_payment(
                cur, actor["companyId"], (data or {}).get("paymentId"), lock=True
            )
            if deps.get("receipt_project_access"):
                cur.execute("""SELECT id FROM accountable_receipt_reviews WHERE company_id=%s
                               AND payment_id=%s AND state='pending'""", (actor["companyId"], parent["id"]))
                if cur.fetchone():
                    raise HTTPException(409, "Сначала проверьте чек сотрудника в разделе «Мои траты»")
            post_expense(cur, actor, parent, data)
            conn.commit()
            return {"ok": True}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.delete("/accountable-expenses/{expense_id}")
    def delete_accountable_expense(
        expense_id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            advances.lock_ledger(cur)
            actor = selected_actor(cur, current_user, "write", x_company_id, x_company_mode)
            if _positive_int(expense_id) is None:
                raise HTTPException(400, "expenseId required")
            cur.execute(
                """SELECT id,payment_id,project_id
                     FROM public.accountable_expenses
                    WHERE id=%s AND company_id=%s
                      AND company_scope_verified IS TRUE
                    FOR UPDATE""",
                (expense_id, actor["companyId"]),
            )
            row = cur.fetchone()
            payment_id = _positive_int(_row_value(row, "payment_id", 1))
            project_id = _positive_int(_row_value(row, "project_id", 2))
            if _positive_int(_row_value(row, "id", 0)) is None or payment_id is None:
                raise HTTPException(404, "Подотчётный расход не найден")
            parent = verified_payment(cur, actor["companyId"], payment_id, lock=True)
            if project_id != parent["projectId"]:
                raise HTTPException(409, "Объект подотчётного расхода изменился")
            cur.execute(
                """DELETE FROM public.accountable_expenses
                    WHERE id=%s AND company_id=%s
                      AND company_scope_verified IS TRUE""",
                (expense_id, actor["companyId"]),
            )
            cur.execute(
                """UPDATE public.accountable_receipt_reviews
                      SET state='returned',
                          reason=COALESCE(NULLIF(reason,''),'Расход отменён'),
                          expense_id=NULL
                    WHERE company_id=%s AND expense_id=%s AND state='approved'""",
                (actor["companyId"], expense_id),
            )
            _store_spent_amount(cur, actor["companyId"], parent["id"], parent["projectId"])
            conn.commit()
            return {"ok": True}
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    def change_advance(payment_id, data, current_user, company, mode, operation):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = selected_actor(cur, current_user, 'write', company, mode)
            if actor.get('role') == 'зам_директора':
                raise HTTPException(403, 'Нет доступа к зарплатным авансам')
            if operation == 'kind':
                if cash_enabled and cash_book.outstanding(cur, actor['companyId'], payment_id) is not None:
                    raise HTTPException(409, 'Нельзя изменить назначение проведённой кассовой выдачи')
                result = advances.classify(cur, actor['companyId'], payment_id, data, actor)
            else:
                result = advances.allocate(cur, actor['companyId'], payment_id, data, actor,
                    deps['require_legacy_interim'], deps['has_package_access'])
            conn.commit()
            return result
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()

    @app.put('/accountable-payments/{payment_id}/kind')
    def classify_payment(payment_id: int, data: dict,
        x_company_id: Optional[str] = Header(default=None, alias='X-Company-Id'),
        x_company_mode: Optional[str] = Header(default=None, alias='X-Company-Mode'),
        current_user: dict = Depends(get_current_user)):
        return change_advance(payment_id, data, current_user, x_company_id, x_company_mode, 'kind')

    @app.put('/accountable-payments/{payment_id}/allocations')
    def allocate_payment(payment_id: int, data: dict,
        x_company_id: Optional[str] = Header(default=None, alias='X-Company-Id'),
        x_company_mode: Optional[str] = Header(default=None, alias='X-Company-Mode'),
        current_user: dict = Depends(get_current_user)):
        return change_advance(payment_id, data, current_user, x_company_id, x_company_mode, 'allocation')

    if cash_enabled:
        cash_book.register(app,deps,selected_actor,exact_project,exact_staff,verified_payment)

    if deps.get("receipt_project_access"):
        from . import receipts
        receipts.register(app, deps, selected_actor, verified_payment, post_expense)
