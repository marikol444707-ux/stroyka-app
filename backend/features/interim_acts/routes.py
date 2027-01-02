"""Interim act routes.

Extracted verbatim from backend/main.py (Task 13.1, slice 24):
the five /interim-acts routes keep their URLs, role guards,
confirmed-work ceilings, daily-act protections, payment mirroring
into project_payments and audit logging. The daily-act sync helpers
stay in main.py (the work journal calls them); everything the routes
need arrives through deps. The model moved here — sole user.
"""

from typing import Optional
from decimal import Decimal
from ..work_journal.performer import journal_period_date_sql, journal_staff_id_sql
from ..money import amount_column, cents
from .npd import require_receipt, save_receipt
from .work_claims import journal_ids, require_available_work
from ..accountable_payments import advances
from . import retention
from ..tool_deductions import service as tool_deductions
from ..tool_deductions.routes import register_tool_deductions

import psycopg2.extras
from ..input_validation import internal_error
from fastapi import Depends, Header, HTTPException
from pydantic import BaseModel


class InterimActModel(BaseModel):
    masterId: int
    masterName: str
    project: str
    workPackage: str = ""
    periodStart: str
    periodEnd: str
    totalAmount: Decimal = 0
    paidAmount: Decimal = 0
    contractId: Optional[int] = None
    workJournalIds: list[int] = []


def register_interim_acts_module(app, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    require_roles = deps["require_roles"]
    contract_roles = tuple(deps.get("contract_roles") or ())
    finance_roles = tuple(deps.get("finance_roles") or ())
    delete_roles = tuple(deps.get("delete_roles") or ())
    worker_execution_roles = tuple(deps.get("worker_execution_roles") or ())
    visible_project_names = deps["visible_project_names"]
    package_access_filter = deps["package_access_filter"]
    require_project_access = deps["require_project_access"]
    has_package_access = deps["has_package_access"]
    require_row_project_access = deps["require_row_project_access"]
    confirmed_execution_total_for_act = deps["confirmed_execution_total_for_act"]
    resolve_project_payment_actor = deps["resolve_project_payment_actor"]
    daily_work_act_source_type = deps["daily_work_act_source_type"]
    interim_act_locked_statuses = deps["interim_act_locked_statuses"]
    log_audit = deps["log_audit"]

    def company_actor(cur, user, mode, company, company_mode, roles):
        context = deps['resolve_work_company_context'](cur, user, None, mode,
            x_company_id=company, x_company_mode=company_mode)
        company_id = (context or {}).get('companyId') or (context or {}).get('company_id')
        if (context or {}).get('mode') != 'company' or type(company_id) is not int or company_id <= 0:
            raise HTTPException(409, 'Для расчётов по актам выберите одну конкретную компанию')
        actors = [a for a in deps['effective_company_actors'](user, context) if a.get('role') in roles and a.get('role') != 'зам_директора'
                  and (a.get('companyId') or a.get('company_id')) == company_id]
        if len(actors) != 1:
            raise HTTPException(403, 'Нет доступа к актам выбранной компании')
        return company_id, actors[0]

    def require_owned_act(cur, act_id, company_id):
        cur.execute('SELECT id FROM interim_acts WHERE id=%s AND company_id=%s', (act_id, company_id))
        if not cur.fetchone():
            raise HTTPException(404, 'Акт не найден в выбранной компании')

    register_tool_deductions(app, deps, company_actor)

    @app.get("/interim-acts")
    def get_interim_acts(_current_user: dict = Depends(require_roles(*contract_roles)),
        x_company_id: Optional[str] = Header(default=None, alias='X-Company-Id'),
        x_company_mode: Optional[str] = Header(default=None, alias='X-Company-Mode'),
        statement_project_id: Optional[int] = None):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_id, _current_user = company_actor(cur, _current_user, 'read', x_company_id, x_company_mode, contract_roles)
            if _current_user.get('role') == 'главный_инженер':
                raise HTTPException(403, 'Нет доступа к расчётам с исполнителями')
        except BaseException:
            cur.close(); conn.close(); raise
        if statement_project_id is not None:
            # Statement sources must never enter the editable or payable list.
            from ..projects.signed_acts import statement_acts
            try:
                if _current_user.get('role') not in ('директор', 'сметчик', 'бухгалтер'):
                    raise HTTPException(403, 'Нет доступа к формированию КС')
                cur.execute("""SELECT p.name, EXISTS (
                    SELECT 1 FROM projects x WHERE x.company_id=p.company_id AND x.id<>p.id
                      AND btrim(x.name)=btrim(p.name)) AS ambiguous
                    FROM projects p WHERE p.company_id=%s AND p.id=%s""", (company_id, statement_project_id))
                project = cur.fetchone()
                if not project:
                    raise HTTPException(404, 'Объект не найден')
                require_project_access(_current_user, project['name'])
                if project['ambiguous'] or not (project['name'] or '').strip():
                    raise HTTPException(409, 'Уточните объект для сверки актов')
                records = statement_acts(cur, company_id, statement_project_id)
                return [r for r in records if has_package_access(_current_user, r['workPackage'])]
            finally:
                cur.close()
                conn.close()
        allowed_projects = visible_project_names(_current_user)
        if allowed_projects is not None and not allowed_projects:
            conn.close()
            return []
        where, params = ['company_id=%s'], [company_id]
        if allowed_projects is not None:
            where.append("project = ANY(%s)")
            params.append(allowed_projects)
        if _current_user.get("role") in worker_execution_roles:
            # Day sheets use journal user ids. Payable acts use the verified
            # company staff card, even if another user's id has the same value.
            user_id = _current_user.get('id')
            staff_id = _current_user.get('staffId') or _current_user.get('staff_id')
            if type(user_id) is not int or user_id <= 0 or type(staff_id) is not int or staff_id <= 0:
                cur.close(); conn.close()
                raise HTTPException(403, 'Для просмотра актов нужна подтверждённая связь с сотрудником компании')
            where.append("""(
                (source_type=%s AND master_id=%s)
                OR (COALESCE(source_type,'')<>%s AND master_id=%s)
            )""")
            params.extend([daily_work_act_source_type, user_id, daily_work_act_source_type, staff_id])
        else:
            package_sql, package_params = package_access_filter(_current_user)
            if package_sql:
                where.append("1=1" + package_sql)
                params.extend(package_params)
        q = f"SELECT id,company_id as \"companyId\",master_id as \"masterId\",master_name as \"masterName\",project,COALESCE(work_package,'') as \"workPackage\",period_start as \"periodStart\",period_end as \"periodEnd\",{amount_column('interim_acts', 'total_amount', cur)} as \"totalAmount\",{amount_column('interim_acts', 'paid_amount', cur)} as \"paidAmount\",contract_id as \"contractId\",status,scan_url as \"scanUrl\",COALESCE(work_journal_ids,'[]') as \"workJournalIds\",COALESCE(source_type,'') as \"sourceType\",COALESCE(photo_urls,'[]') as \"photoUrls\",COALESCE((SELECT sum(al.amount) FROM performer_advance_allocations al WHERE al.act_id=interim_acts.id AND al.company_id=interim_acts.company_id),0) as \"advanceAmount\",retention_amount as \"retentionAmount\",retention_released as \"retentionReleased\",retention_revision as \"retentionRevision\",retention_basis as \"retentionBasis\",COALESCE((SELECT sum(td.amount-td.refunded) FROM tool_deduction_allocations td WHERE td.act_id=interim_acts.id AND td.company_id=interim_acts.company_id),0) as \"toolDeductionAmount\" FROM interim_acts"
        if where:
            q += " WHERE " + " AND ".join(where)
        q += " ORDER BY id DESC"
        cur.execute(q, tuple(params))
        rows = cur.fetchall()
        conn.close()
        result = [dict(r) for r in rows]
        for row in result:
            row['advanceAmount'] = float(row.get('advanceAmount') or 0)
            row['retentionOutstanding'] = float(advances.money(row.get('retentionAmount') or 0)-advances.money(row.get('retentionReleased') or 0))
            row['remainingAmount'] = float(max(0, advances.money(row['totalAmount'] or 0)-advances.money(row['paidAmount'] or 0)-advances.money(row['advanceAmount'])-advances.money(row['retentionOutstanding'])-advances.money(row.get('toolDeductionAmount') or 0)))
            if row.get('sourceType') == daily_work_act_source_type or row.get('status') == 'Аннулирован':
                row['remainingAmount'] = 0
            confirmed = str(row.get('status') or '') in ('Подписан', 'Оплачен', 'Частично оплачен', 'Оплачен частично')
            row['planAmount'] = 0 if confirmed or row.get('sourceType') == daily_work_act_source_type or row.get('status') == 'Аннулирован' else float(row.get('totalAmount') or 0)
            row['confirmedRemainingAmount'] = float(row['remainingAmount']) if confirmed else 0
        return result

    @app.post("/interim-acts")
    def create_interim_act(a: InterimActModel, _current_user: dict = Depends(require_roles(*finance_roles)),
        x_company_id: Optional[str] = Header(default=None, alias='X-Company-Id'),
        x_company_mode: Optional[str] = Header(default=None, alias='X-Company-Mode')):
        require_project_access(_current_user, a.project)
        if not has_package_access(_current_user, a.workPackage or ""):
            raise HTTPException(status_code=403, detail="Нет доступа к этому пакету работ")
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            advances.lock_ledger(cur)
            company_id, _current_user = company_actor(cur, _current_user, 'write', x_company_id, x_company_mode, finance_roles)
            cur.execute('SELECT id FROM projects WHERE company_id=%s AND name=%s ORDER BY id LIMIT 2', (company_id, a.project))
            if len(cur.fetchall()) != 1:
                raise HTTPException(409, 'Объект акта не определён однозначно в выбранной компании')
            cur.execute('SELECT id, name FROM staff WHERE id=%s AND company_id=%s AND company_scope_verified IS TRUE', (a.masterId, company_id))
            staff_row = cur.fetchone()
            if not staff_row:
                raise HTTPException(404, 'Сотрудник не найден в выбранной компании')
            staff_name = (staff_row.get('name') if isinstance(staff_row, dict) else (staff_row[1] if len(staff_row) > 1 else None)) or a.masterName or ''
            staff_name = str(staff_name).strip()
            if deps.get('lock_settlement'):
                deps['lock_settlement'](cur)
                deps['require_legacy_work'](cur, a.workJournalIds, a.contractId)
            total_amount = cents(a.totalAmount or 0)
            paid_amount = cents(a.paidAmount or 0)
            if _current_user.get("role") not in finance_roles and paid_amount > 0:
                cur.close(); conn.close()
                raise HTTPException(status_code=403, detail="Оплату по акту указывает только директор, замдиректора или бухгалтер")
            available_total = confirmed_execution_total_for_act(cur, a.masterId, staff_name, a.project, a.workPackage, a.periodStart, a.periodEnd, company_id)
            if total_amount <= 0:
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail="Сумма акта должна быть больше нуля")
            if total_amount > cents(available_total):
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail=f"Сумма акта превышает подтверждённые работы за период. Доступно к акту: {available_total:.2f} ₽")
            if paid_amount != 0:
                raise HTTPException(409, "Сначала создайте акт, затем проведите оплату отдельным платежом")
            import json as _json
            work_journal_ids = journal_ids(a.workJournalIds)
            if not work_journal_ids:
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail="Акт должен быть привязан к конкретным подтверждённым работам ЖПР")
            package = (a.workPackage or "Основная").strip() or "Основная"
            if type(a.masterId) is not int or a.masterId <= 0:
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail="Акт сверяется только по идентификатору исполнителя")
            cur.execute(f"""SELECT id, COALESCE({amount_column('work_journal','execution_total', cur)},0) AS execution_total
                           FROM work_journal
                           WHERE id = ANY(%s)
                             AND company_id=%s AND project=%s
                             AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                             AND status='Подтверждено'
                             AND {journal_period_date_sql()} BETWEEN %s::date AND %s::date
                             AND (
                                 {journal_staff_id_sql()}=%s
                                 OR (
                                     LOWER(TRIM(COALESCE(master_name,'')))=LOWER(TRIM(%s))
                                     AND NOT EXISTS (
                                         SELECT 1 FROM staff bound
                                         WHERE bound.company_id=work_journal.company_id
                                           AND bound.id={journal_staff_id_sql()}
                                           AND COALESCE(bound.company_scope_verified, TRUE) IS TRUE
                                     )
                                 )
                             )""",
                        (work_journal_ids, company_id, a.project, package, a.periodStart, a.periodEnd, a.masterId, staff_name))
            selected_rows = cur.fetchall() or []
            selected_ids = {int(r["id"]) for r in selected_rows}
            missing_ids = sorted(set(work_journal_ids) - selected_ids)
            if missing_ids:
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail="В акт попали работы не этого исполнителя, пакета или периода: " + ", ".join(map(str, missing_ids[:10])))
            require_available_work(cur, company_id, work_journal_ids, daily_source=daily_work_act_source_type)
            selected_total = sum((cents(r["execution_total"] or 0) for r in selected_rows), Decimal(0))
            if total_amount != selected_total:
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail=f"Сумма акта должна равняться выбранным подтверждённым ЖПР: {selected_total:.2f} ₽. Удержания и частичную оплату фиксируйте отдельными полями.")
            cur.execute("""INSERT INTO interim_acts
                           (company_id,master_id,master_name,project,work_package,period_start,period_end,total_amount,paid_amount,contract_id,work_journal_ids)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
                        (company_id,a.masterId,staff_name,a.project,a.workPackage or "",a.periodStart,a.periodEnd,total_amount,paid_amount,a.contractId,_json.dumps(work_journal_ids, ensure_ascii=False)))
            row = cur.fetchone()
            conn.commit()
            conn.close()
            return dict(row)
        finally:
            if not conn.closed:
                conn.rollback()
                conn.close()

    @app.put("/interim-acts/{id}")
    def update_interim_act(id: int, data: dict, _current_user: dict = Depends(require_roles(*finance_roles)),
        x_company_id: Optional[str] = Header(default=None, alias='X-Company-Id'),
        x_company_mode: Optional[str] = Header(default=None, alias='X-Company-Mode')):
        import json as _json
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor()
        try:
            advances.lock_ledger(cur)
            company_id, _current_user = company_actor(cur, _current_user, 'write', x_company_id, x_company_mode, finance_roles)
            require_owned_act(cur, id, company_id)
            if deps.get('lock_settlement'):
                deps['lock_settlement'](cur)
                deps['require_legacy_interim'](cur, id)
                if 'workJournalIds' in data:
                    deps['require_legacy_work'](cur, data['workJournalIds'])
            require_row_project_access(cur, "interim_acts", id, _current_user, "project")
            advances.guard_act_edit(cur, id, data)
            retention.guard_edit(cur, id, data)
            tool_deductions.guard_act_edit(cur, id, data)
            cur.execute(f"""SELECT master_id, master_name, project, COALESCE(NULLIF(work_package,''),'Основная'),
                                  period_start, period_end, {amount_column('interim_acts', 'total_amount', cur)},
                                  {amount_column('interim_acts', 'paid_amount', cur)},
                                  COALESCE(status,''), COALESCE(scan_url,''), COALESCE(work_journal_ids,'[]'),
                                  COALESCE(source_type,'')
                           FROM interim_acts WHERE id=%s""", (id,))
            act_row = cur.fetchone()
            if not act_row:
                cur.close(); conn.close()
                raise HTTPException(status_code=404, detail="Акт не найден")
            master_id, master_name, project, work_package, period_start, period_end, total_amount, current_paid, current_status, scan_url, current_work_ids, source_type = act_row
            if not has_package_access(_current_user, work_package or "Основная"):
                cur.close(); conn.close()
                raise HTTPException(status_code=403, detail="Нет доступа к разделу сметы акта")
            total_amount = cents(total_amount or 0)
            current_paid = cents(current_paid or 0)
            new_paid = cents(data.get("paidAmount", current_paid) or 0)
            new_total = cents(data.get("totalAmount", total_amount) or 0)
            finance_update_keys = {"paidAmount", "totalAmount", "workJournalIds"}
            finance_statuses = interim_act_locked_statuses
            if str(source_type or "") == daily_work_act_source_type and (
                any(k in data for k in finance_update_keys) or str(data.get("status") or "") in finance_statuses
            ):
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail="Дневной акт является контрольным пакетом. Для оплаты сформируйте акт подрядчику за месяц, период или всё время работ.")
            if _current_user.get("role") not in finance_roles and (
                any(k in data for k in finance_update_keys) or str(data.get("status") or "") in finance_statuses
            ):
                cur.close(); conn.close()
                raise HTTPException(status_code=403, detail="Финансовые поля и оплату акта меняет только директор, замдиректора или бухгалтер")
            incoming_scan = data["scanUrl"] if "scanUrl" in data else scan_url
            signable_statuses = ("", "Новый", "Проверен", "На проверке")
            if (
                "scanUrl" in data
                and str(incoming_scan or "").strip()
                and str(current_status or "") in signable_statuses
                and "status" not in data
                and str(source_type or "") != daily_work_act_source_type
            ):
                data = {**data, "status": "Подписан"}
            next_status = data.get("status", current_status)
            if str(next_status or "") == "Подписан" and str(current_status or "") != "Подписан":
                if str(source_type or "") == daily_work_act_source_type:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Дневной акт является контрольным пакетом и не подписывается как долг")
                if str(current_status or "") in ("Оплачен", "Частично оплачен", "Оплачен частично", "Аннулирован"):
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Этот акт уже нельзя перевести в статус «Подписан»")
                if str(current_status or "") not in signable_statuses and str(current_status or "") != "Подписан":
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Подписать можно только новый или проверенный акт")
                if not str(incoming_scan or "").strip():
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Чтобы признать долг, сначала загрузите скан подписанного акта")
            # Only /pay updates both the act and the project ledger. A direct
            # reset would leave the expense in place and allow a second payout.
            if new_paid != current_paid:
                raise HTTPException(409, "Сумму оплаты нельзя менять в акте. Проведите отдельный платёж или корректировку")
            if "workJournalIds" in data or "totalAmount" in data:
                if current_paid > 0 or current_status in ("Подписан", "Оплачен", "Частично оплачен", "Оплачен частично"):
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Подписанный или оплаченный акт нельзя менять. Создайте новый акт корректировки.")
                work_journal_ids = journal_ids(data.get("workJournalIds"))
                if not work_journal_ids:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="Акт должен быть привязан к конкретным подтверждённым работам ЖПР")
                master_name_key = (master_name or "").strip().lower()
                cur.execute(f"""SELECT id, COALESCE({amount_column('work_journal','execution_total', cur)},0) AS execution_total
                               FROM work_journal
                               WHERE id = ANY(%s)
                                 AND company_id=%s AND project=%s
                                 AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                                 AND status='Подтверждено'
                                     AND {journal_period_date_sql()} BETWEEN %s::date AND %s::date
                                 AND (
                                     {journal_staff_id_sql()}=%s
                                     OR (
                                         LOWER(TRIM(COALESCE(master_name,'')))=%s
                                         AND NOT EXISTS (
                                             SELECT 1 FROM staff bound
                                             WHERE bound.company_id=work_journal.company_id
                                               AND bound.id={journal_staff_id_sql()}
                                               AND COALESCE(bound.company_scope_verified, TRUE) IS TRUE
                                         )
                                     )
                                 )""",
                            (work_journal_ids, company_id, project, work_package, period_start, period_end, master_id, master_name_key))
                selected_rows = cur.fetchall() or []
                selected_ids = {int(r[0]) for r in selected_rows}
                missing_ids = sorted(set(work_journal_ids) - selected_ids)
                if missing_ids:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail="В акт попали работы не этого исполнителя, пакета или периода: " + ", ".join(map(str, missing_ids[:10])))
                require_available_work(cur, company_id, work_journal_ids, id, daily_work_act_source_type)
                selected_total = sum((cents(r[1] or 0) for r in selected_rows), Decimal(0))
                if new_total != selected_total:
                    cur.close(); conn.close()
                    raise HTTPException(status_code=400, detail=f"Сумма акта должна равняться выбранным подтверждённым ЖПР: {selected_total:.2f} ₽")
                cur.execute("UPDATE interim_acts SET total_amount=%s, work_journal_ids=%s WHERE id=%s",
                            (new_total, _json.dumps(work_journal_ids, ensure_ascii=False), id))
                total_amount = new_total
            elif (source_type != daily_work_act_source_type and next_status != "Аннулирован"
                  and next_status != current_status):
                require_available_work(cur, company_id, current_work_ids, id, daily_work_act_source_type)
            if new_paid < 0 or new_paid > total_amount:
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail="Оплата по акту не может быть меньше 0 или больше суммы акта")
            if data.get("status") == "Оплачен" and new_paid <= 0:
                cur.close(); conn.close()
                raise HTTPException(status_code=400, detail="Нельзя отметить акт оплаченным без суммы оплаты")
            if 'status' in data:
                cur.execute("UPDATE interim_acts SET status=%s WHERE id=%s", (data['status'],id))
            if 'scanUrl' in data:
                cur.execute("UPDATE interim_acts SET scan_url=%s WHERE id=%s", (data['scanUrl'],id))
            conn.commit()
            log_audit(
                _current_user.get("name", ""),
                _current_user.get("role", ""),
                str(data.get("status") or "update"),
                "interim_act",
                id,
                ("Акт исполнителя обновлен: " + str(master_name or "") + ", статус " + str(data.get("status") or current_status or ""))[:250],
                project or "",
            )
            conn.close()
            return {"ok": True}
        finally:
            if not conn.closed:
                conn.rollback()
                conn.close()

    @app.post("/interim-acts/{id}/pay")
    def pay_interim_act(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor()
        try:
            advances.lock_ledger(cur)
            company_id, _current_user = company_actor(cur, _current_user, 'write', x_company_id, x_company_mode, finance_roles)
            require_owned_act(cur, id, company_id)
            if deps.get('lock_settlement'):
                deps['lock_settlement'](cur)
                deps['require_legacy_interim'](cur, id)
            cur.execute(f"""SELECT {amount_column('interim_acts', 'total_amount', cur)}, {amount_column('interim_acts', 'paid_amount', cur)}, project, COALESCE(work_package,''), master_name, COALESCE(source_type,''), retention_amount-retention_released,master_id,contract_id,
                                  work_journal_ids, status
                           FROM interim_acts WHERE id=%s AND company_id=%s FOR UPDATE""", (id, company_id))
            act = cur.fetchone()
            if not act:
                conn.rollback()
                raise HTTPException(status_code=404, detail="Акт не найден")
            project = act[2] or ""
            work_package = act[3] or "Основная"
            source_type = act[5] or ""
            if source_type == daily_work_act_source_type:
                conn.rollback()
                raise HTTPException(status_code=400, detail="Дневной акт является контрольным пакетом. Для оплаты сформируйте акт подрядчику за месяц, период или всё время работ.")
            claimed_company_id = data.get("companyId") if "companyId" in data else data.get("company_id")
            if claimed_company_id not in (None, "") and str(claimed_company_id).strip() != str(company_id):
                raise HTTPException(409, "Компания платежа не совпадает с компанией акта")
            payment_company_id, actor = resolve_project_payment_actor(
                cur,
                _current_user,
                project,
                work_package,
                claimed_company_id=company_id,
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            # Unlike a legacy payment identified only by project name, this
            # locked act and its project share a verified company.
            if payment_company_id != company_id:
                raise HTTPException(409, "Компания платежа не совпадает с компанией акта")
            project = actor.get("resolvedProjectName") or project
            _current_user = actor
            total_amount = advances.money(act[0] or 0)
            current_paid = advances.money(act[1] or 0)
            amount = advances.money(data.get("amount"))
            if amount <= 0:
                conn.rollback()
                raise HTTPException(status_code=400, detail="Сумма оплаты должна быть больше нуля")
            if act[10] == "Аннулирован":
                raise HTTPException(400, "Нельзя оплатить аннулированный акт")
            require_available_work(cur, company_id, act[9], id, daily_work_act_source_type)
            receipt = require_receipt(conn,company_id,act[7],actor,data,project,act[8])
            credited = advances.act_advance(cur, id)
            retained = advances.money(act[6] if len(act)>6 else 0)
            tool_amount = tool_deductions.act_amount(cur, id)
            next_paid = current_paid + amount
            if next_paid + credited + retained + tool_amount > total_amount:
                conn.rollback()
                raise HTTPException(status_code=400, detail=f"Оплата превышает сумму акта. Остаток к оплате: {max(0, total_amount-current_paid-credited-retained-tool_amount):.2f} ₽")
            status = "Оплачен" if next_paid + credited + retained + tool_amount >= total_amount else "Частично оплачен"
            cur.execute("UPDATE interim_acts SET paid_amount=%s, status=%s WHERE id=%s", (next_paid, status, id))
            paid_by = data.get("paidBy") or _current_user.get("name") or ""
            paid_date = data.get("paidDate") or None
            note = data.get("note") or ("Оплата исполнителю " + (act[4] or "") + " · акт #" + str(id))
            cur.execute("""INSERT INTO project_payments
                               (company_id,project_name,amount,note,date,added_by,work_package)
                           VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                        (company_id, project, -amount, note, paid_date, paid_by, work_package))
            payment_id = cur.fetchone()[0]
            save_receipt(cur,'project_payments',company_id,payment_id,receipt)
            conn.commit()
            log_audit(
                _current_user.get("name", ""),
                _current_user.get("role", ""),
                "pay",
                "interim_act",
                id,
                ("Оплата акта исполнителя: " + str(amount) + " ₽, статус " + str(status))[:250],
                project,
            )
            return {"ok": True, "paidAmount": next_paid, "status": status, "projectPaymentId": payment_id, "advanceAmount": credited, "retentionOutstanding": retained, "toolDeductionAmount": tool_amount, "remainingAmount": max(0,total_amount-next_paid-credited-retained-tool_amount)}
        except HTTPException:
            conn.rollback()
            raise
        except Exception as e:
            conn.rollback()
            raise HTTPException(status_code=500, detail=internal_error(e))
        finally:
            cur.close()
            conn.close()

    @app.delete("/interim-acts/{id}")
    def delete_interim_act(id: int, _current_user: dict = Depends(require_roles(*delete_roles)),
        x_company_id: Optional[str] = Header(default=None, alias='X-Company-Id'),
        x_company_mode: Optional[str] = Header(default=None, alias='X-Company-Mode')):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor()
        try:
            advances.lock_ledger(cur)
            company_id, _current_user = company_actor(cur, _current_user, 'write', x_company_id, x_company_mode, delete_roles)
            require_owned_act(cur, id, company_id)
            if deps.get('lock_settlement'):
                deps['lock_settlement'](cur)
                deps['require_legacy_interim'](cur, id)
            require_row_project_access(cur, "interim_acts", id, _current_user, "project")
            advances.guard_act_edit(cur, id, {"status": "Аннулирован"})
            retention.guard_edit(cur, id, {"status": "Аннулирован"})
            tool_deductions.guard_act_edit(cur, id, {"status": "Аннулирован"})
            cur.execute("SELECT COALESCE(work_package,''), COALESCE(project,''), COALESCE(master_name,'') FROM interim_acts WHERE id=%s", (id,))
            act_row = cur.fetchone()
            if act_row and not has_package_access(_current_user, act_row[0] or "Основная"):
                cur.close(); conn.close()
                raise HTTPException(status_code=403, detail="Нет доступа к разделу сметы акта")
            cur.execute("UPDATE interim_acts SET status='Аннулирован' WHERE id=%s", (id,))
            conn.commit()
            log_audit(
                _current_user.get("name", ""),
                _current_user.get("role", ""),
                "cancel",
                "interim_act",
                id,
                ("Акт исполнителя аннулирован: " + str(act_row[2] if act_row else ""))[:250],
                (act_row[1] if act_row else "") or "",
            )
            conn.close()
            return {"ok": True}
        finally:
            if not conn.closed:
                conn.rollback()
                conn.close()

    def change_retention(id, data, user, company, mode, release):
        conn=get_db();conn.autocommit=False
        cur=conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            advances.lock_ledger(cur)
            company_id,actor=company_actor(cur,user,'write',company,mode,finance_roles)
            require_owned_act(cur,id,company_id)
            if deps.get('lock_settlement'):deps['lock_settlement'](cur)
            deps['require_legacy_interim'](cur,id)
            require_row_project_access(cur,'interim_acts',id,actor,'project')
            cur.execute("SELECT COALESCE(work_package,'Основная') AS package FROM interim_acts WHERE id=%s",(id,))
            if not has_package_access(actor,cur.fetchone()['package']):raise HTTPException(403,'Нет доступа к пакету работ')
            result=retention.change(cur,id,company_id,data,actor,release)
            conn.commit();return result
        except BaseException:
            conn.rollback();raise
        finally:cur.close();conn.close()

    @app.put('/interim-acts/{id}/retention')
    def set_retention(id:int,data:dict,_current_user:dict=Depends(get_current_user),
        x_company_id:Optional[str]=Header(default=None,alias='X-Company-Id'),
        x_company_mode:Optional[str]=Header(default=None,alias='X-Company-Mode')):
        return change_retention(id,data,_current_user,x_company_id,x_company_mode,False)

    @app.post('/interim-acts/{id}/retention-release')
    def release_retention(id:int,data:dict,_current_user:dict=Depends(get_current_user),
        x_company_id:Optional[str]=Header(default=None,alias='X-Company-Id'),
        x_company_mode:Optional[str]=Header(default=None,alias='X-Company-Mode')):
        return change_retention(id,data,_current_user,x_company_id,x_company_mode,True)
