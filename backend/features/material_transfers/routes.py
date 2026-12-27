"""Routes moved verbatim from backend/main.py."""

from ..request_capacity import stock_write_slot
from ..warehouse_history.clock import movement_timestamp
from ..warehouse_history.movements import insert_movement
import math
from typing import Optional

import psycopg2
from ..input_validation import internal_error
from fastapi import APIRouter, Depends, Header, HTTPException


def register_material_transfers_module(app, deps):
    PACKAGE_LIMIT_ROLES = deps["PACKAGE_LIMIT_ROLES"]
    SUPPLY_INTERNAL_ROLES = deps["SUPPLY_INTERNAL_ROLES"]
    WAREHOUSE_ROLES = deps["WAREHOUSE_ROLES"]
    WORKER_EXECUTION_ROLES = deps["WORKER_EXECUTION_ROLES"]
    _attach_supply_estimate_control = deps["_attach_supply_estimate_control"]
    _enforce_supply_estimate_control = deps["_enforce_supply_estimate_control"]
    _material_control_key_resolved = deps["_material_control_key_resolved"]
    _norm_base_unit = deps["_norm_base_unit"]
    _personal_material_balance = deps["_personal_material_balance"]
    _resolve_work_company_context = deps["_resolve_work_company_context"]
    _row_value = deps["_row_value"]
    _run_project_ai_control_safely = deps["_run_project_ai_control_safely"]
    _safe_project_list = deps["_safe_project_list"]
    _sql_norm_unit = deps["_sql_norm_unit"]
    _stock_row_by_material_key = deps["_stock_row_by_material_key"]
    _supply_work_package = deps["_supply_work_package"]
    effective_company_actors = deps["effective_company_actors"]
    get_current_user = deps["get_current_user"]
    get_db = deps["get_db"]
    has_package_access = deps["has_package_access"]
    require_project_or_warehouse_access = deps["require_project_or_warehouse_access"]
    router = APIRouter()

    @router.get("/material-transfers")
    def get_material_transfers(
        project_name: str = None,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        try:
            from backend.features.material_transfer_access.service import material_transfer_visibility_filter
        except ModuleNotFoundError:
            from features.material_transfer_access.service import material_transfer_visibility_filter
        conn = get_db()
        context_cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        company_context = _resolve_work_company_context(
            context_cur,
            current_user,
            None,
            "read",
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
        )
        company_actors = effective_company_actors(current_user, company_context)
        context_cur.close()
        cur = conn.cursor()
        active_filter = "COALESCE(status,'Активна') <> 'Аннулирована'"
        visibility_sql, visibility_params = material_transfer_visibility_filter(
            company_actors,
            SUPPLY_INTERNAL_ROLES,
            WORKER_EXECUTION_ROLES,
            PACKAGE_LIMIT_ROLES,
            ("прораб",),
        )
        base_select = """SELECT id,project_name,from_location,to_person,to_person_role,work_package,
                            material_name,quantity,unit,transfer_date,signed,signed_at,notes,created_by,created_at,
                            to_user_id,invoice_id,invoice_line_key,invoice_line_index,invoice_number,company_id,project_id,
                            issue_party_snapshot_json,issue_party_snapshot_hash,issue_party_snapshot_frozen_at,
                            receipt_party_snapshot_json,receipt_party_snapshot_hash,receipt_party_snapshot_frozen_at
                       FROM material_transfers mt"""
        conditions = [active_filter, visibility_sql]
        params = list(visibility_params)
        if project_name:
            conditions.append("mt.project_name=%s")
            params.append(project_name)
        cur.execute(base_select + " WHERE " + " AND ".join(conditions) + " ORDER BY mt.id DESC", tuple(params))
        rows = cur.fetchall()
        cur.close(); conn.close()
        return [{"id":r[0],"projectName":r[1],"fromLocation":r[2],"toPerson":r[3],"toPersonRole":r[4],"workPackage":r[5] or "","materialName":r[6],"quantity":float(r[7] or 0),"unit":r[8],"transferDate":str(r[9]) if r[9] else "","signed":r[10],"signedAt":str(r[11]) if r[11] else "","notes":r[12] or "","createdBy":r[13] or "","createdAt":str(r[14]),"toUserId":r[15],"invoiceId":r[16],"invoiceLineKey":r[17] or "","invoiceLineIndex":r[18],"invoiceNumber":r[19] or "","companyId":r[20],"projectId":r[21],"issuePartySnapshot":r[22],"issuePartySnapshotHash":r[23] or "","issuePartySnapshotFrozenAt":str(r[24]) if r[24] else "","receiptPartySnapshot":r[25],"receiptPartySnapshotHash":r[26] or "","receiptPartySnapshotFrozenAt":str(r[27]) if r[27] else ""} for r in rows]

    @router.get("/material-transfers/recipients")
    def material_transfer_recipients(
        project_id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        """Only identities that can receive stock, never payroll or staff records."""
        from ..project_access.service import require_project_write_actor, resolve_project_parent
        conn = get_db()
        try:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                context = _resolve_work_company_context(
                    cur, current_user, None, "write",
                    x_company_id=x_company_id, x_company_mode=x_company_mode,
                )
                actor = require_project_write_actor(effective_company_actors(current_user, context), WAREHOUSE_ROLES)
                project = resolve_project_parent(cur, actor, project_id=project_id)
                require_project_or_warehouse_access(actor, project["name"])
                cur.execute("""SELECT u.id, u.name, m.role, m.assigned_projects, m.assigned_packages
                               FROM user_company_roles m JOIN users u ON u.id=m.user_id
                               WHERE m.company_id=%s AND COALESCE(u.active,TRUE)
                                 AND COALESCE(m.active,TRUE)
                                 AND m.role IN ('мастер','бригадир','субподрядчик')
                               ORDER BY u.name,u.id""", (actor["companyId"],))
                return [{"userId": r["id"], "name": r["name"], "role": r["role"]}
                        for r in cur.fetchall()
                        if project["name"] in _safe_project_list(r["assigned_projects"])
                        and _safe_project_list(r["assigned_packages"])]
        finally:
            conn.close()

    @router.post("/material-transfers")
    def create_material_transfer(
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
        _slot=Depends(stock_write_slot),
    ):
        from_location = (data.get("fromLocation") or "").strip() or "Основной склад"
        material_name = data.get("materialName", "")
        try:
            if isinstance(data.get("quantity"), bool):
                raise ValueError("Boolean is not a quantity")
            qty = float(data.get("quantity", 0) or 0)
        except (TypeError, ValueError, OverflowError):
            raise HTTPException(status_code=400, detail="Укажите корректное количество материала")
        unit = _norm_base_unit(data.get("unit") or "шт") or "шт"
        project_name = (data.get("projectName") or "").strip()
        work_package = (data.get("workPackage") or data.get("work_package") or "").strip()
        to_person_role = (data.get("toPersonRole") or data.get("to_person_role") or "").strip().lower()
        # Older clients only support the original M-15 flow.
        issue_form = data.get("issueForm", "M15")
        if issue_form not in ("M11", "M15"):
            raise HTTPException(400, "Выберите внутреннюю выдачу или отпуск на сторону")
        transfer_receiver_roles = ("мастер", "субподрядчик", "бригадир")
        if not material_name or not math.isfinite(qty) or qty <= 0:
            raise HTTPException(status_code=400, detail="Укажите материал и количество больше 0")
        if to_person_role == "бригада":
            raise HTTPException(status_code=400, detail="Выдача материала абстрактной бригаде закрыта. Выберите конкретного активного бригадира, мастера или субподрядчика с доступом к объекту и пакету.")
        if to_person_role not in transfer_receiver_roles:
            raise HTTPException(status_code=400, detail="Материал можно выдать только мастеру, субподрядчику или бригадиру. Прораб управляет выдачей, но не является получателем списания.")
        if project_name:
            if from_location == "Основной склад":
                raise HTTPException(status_code=400, detail="Передача исполнителю идёт только со склада объекта. Сначала переместите материал с основного склада на объект.")
            if from_location != project_name:
                raise HTTPException(status_code=400, detail="Источник передачи должен совпадать с объектом: " + project_name)
        if not project_name:
            raise HTTPException(status_code=400, detail="Для выдачи материала исполнителю укажите объект")
        if not work_package:
            raise HTTPException(status_code=400, detail="Для выдачи материала исполнителю укажите пакет работ")
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            try:
                from backend.features.project_access.service import require_project_write_actor, resolve_project_parent
            except ModuleNotFoundError:
                from features.project_access.service import require_project_write_actor, resolve_project_parent
            company_context = _resolve_work_company_context(
                cur,
                current_user,
                data.get("companyId") if "companyId" in data else data.get("company_id"),
                "write",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            actor = require_project_write_actor(effective_company_actors(current_user, company_context), WAREHOUSE_ROLES)
            try:
                from backend.features.material_traceability.guards import lock_distribution_compatible_stock
            except ModuleNotFoundError:
                from features.material_traceability.guards import lock_distribution_compatible_stock
            lock_distribution_compatible_stock(cur)
            company_id = int(actor.get("companyId"))
            project = resolve_project_parent(
                cur,
                actor,
                project_id=data.get("projectId") or data.get("project_id"),
                project_name=project_name,
            )
            project_id = project["id"]
            project_name = project["name"]
            from_location = project_name
            require_project_or_warehouse_access(actor, project_name)
            if actor.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(actor, work_package or "Основная"):
                raise HTTPException(status_code=403, detail="Нет доступа к пакету материалов")
            to_person = (data.get("toPerson") or "").strip()
            to_user_id = data.get("toUserId") or data.get("to_user_id")
            invoice_id = data.get("invoiceId") or data.get("invoice_id")
            try:
                invoice_id = int(invoice_id) if str(invoice_id or "").strip() else None
            except Exception:
                raise HTTPException(status_code=400, detail="Неверная ссылка на накладную")
            invoice_line_index = data.get("invoiceLineIndex")
            if invoice_line_index is None:
                invoice_line_index = data.get("invoice_line_index")
            try:
                invoice_line_index = int(invoice_line_index) if invoice_line_index is not None and str(invoice_line_index).strip() else None
            except Exception:
                raise HTTPException(status_code=400, detail="Неверная ссылка на строку накладной")
            try:
                to_user_id = int(to_user_id) if str(to_user_id or "").strip() else None
            except Exception:
                to_user_id = None
            if not to_person:
                raise HTTPException(status_code=400, detail="Укажите получателя материала")
            if invoice_id or invoice_line_index is not None:
                cur.execute("""SELECT id, number, project, location, items
                           FROM warehouse_invoices
                           WHERE id=%s AND company_id=%s
                             AND COALESCE(status,'Принята') <> 'Аннулирована' FOR UPDATE""", (invoice_id, company_id))
                invoice_row = cur.fetchone()
                try:
                    from backend.features.material_traceability.service import resolve_invoice_line_source
                except ModuleNotFoundError:
                    from features.material_traceability.service import resolve_invoice_line_source
                try:
                    invoice_source = resolve_invoice_line_source(invoice_id, invoice_line_index, invoice_row)
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail=str(exc))
                if not invoice_row:
                    raise HTTPException(status_code=400, detail="Накладная для выдачи не найдена или аннулирована")
                try:
                    from backend.features.supplier_payments.receipt_exceptions import assert_stock_source
                except ModuleNotFoundError:
                    from features.supplier_payments.receipt_exceptions import assert_stock_source
                assert_stock_source(cur, company_id=company_id, warehouse_id=invoice_id)
                invoice_project = (invoice_row.get("project") or "").strip() or (
                    (invoice_row.get("location") or "").strip()
                    if (invoice_row.get("location") or "") != "Основной склад"
                    else ""
                )
                if invoice_project and invoice_project != project_name:
                    raise HTTPException(status_code=400, detail="Накладная относится к другому объекту: " + invoice_project)
                from ..material_traceability.guards import require_remaining_after_return
                require_remaining_after_return(cur, company_id, invoice_id, qty)
                invoice_id = invoice_source["invoiceId"]
                invoice_line_index = invoice_source["invoiceLineIndex"]
                invoice_line_key = invoice_source["invoiceLineKey"]
                invoice_number = invoice_source["invoiceNumber"]
            else:
                invoice_line_key = ""
                invoice_number = ""
            if to_person_role in ("мастер", "субподрядчик", "бригадир"):
                # toUserId is a users.id, never a staff.id. Name-only legacy clients
                # remain supported only when the company has one eligible recipient.
                cur.execute("""SELECT u.id,u.name,m.role,'' AS project_name,m.assigned_projects,m.assigned_packages
                           FROM users u
                           JOIN user_company_roles m ON m.user_id=u.id
                           WHERE m.company_id=%s
                             AND ((%s IS NOT NULL AND u.id=%s) OR (%s IS NULL AND LOWER(TRIM(u.name))=LOWER(TRIM(%s))))
                             AND m.role IN ('мастер','субподрядчик','бригадир')
                             AND COALESCE(u.active,TRUE)=TRUE AND COALESCE(m.active,TRUE)=TRUE
                           ORDER BY u.id LIMIT 2""",
                            (company_id, to_user_id, to_user_id, to_user_id, to_person))
                receivers = cur.fetchall() or []
                if len(receivers) > 1:
                    raise HTTPException(status_code=409, detail="Найдено несколько исполнителей с таким именем. Выберите получателя с привязанным доступом в программу.")
                receiver = receivers[0] if receivers else None
                if not receiver:
                    raise HTTPException(status_code=400, detail="Получатель материала должен быть активным пользователем с ролью мастер, субподрядчик или бригадир")
                if to_user_id and (receiver["role"] != to_person_role or
                                   (to_person and receiver["name"].strip() != to_person)):
                    raise HTTPException(409, "Получатель изменился. Откройте выдачу заново и выберите исполнителя.")
                to_user_id = receiver.get("id")
                to_person = receiver.get("name") or to_person
                to_person_role = receiver.get("role") or to_person_role
                receiver_projects = set(_safe_project_list(receiver.get("assigned_projects")))
                if receiver.get("project_name"):
                    receiver_projects.add(receiver.get("project_name"))
                if project_name not in receiver_projects:
                    raise HTTPException(status_code=403, detail="Получатель материала не привязан к объекту «" + project_name + "»")
                if work_package == "Основная":
                    preview_control_items = [{
                        "materialName": material_name,
                        "quantity": qty,
                        "unit": unit,
                        "workPackage": work_package,
                    }]
                    _attach_supply_estimate_control(
                        cur,
                        project_name,
                        preview_control_items,
                        company_id=company_id,
                        project_id=project_id,
                    )
                    work_package = _supply_work_package(preview_control_items[0].get("workPackage") or work_package)
                receiver_packages = set(_safe_project_list(receiver.get("assigned_packages")))
                if not receiver_packages or (work_package or "Основная") not in receiver_packages:
                    raise HTTPException(status_code=403, detail="Получатель материала не имеет доступа к пакету «" + (work_package or "Основная") + "»")
            if from_location == "Основной склад":
                row = _stock_row_by_material_key(cur, project=project_name, material_name=material_name, unit=unit, main_warehouse=True, company_id=company_id)
                if not row:
                    raise HTTPException(status_code=400, detail="Материал «"+material_name+"» не найден на основном складе")
                stock_id = _row_value(row, 0, "id")
                stock_qty = float(_row_value(row, 2, "quantity", 0) or 0)
                stock_name = _row_value(row, 1, "name", material_name)
                if stock_qty < qty:
                    raise HTTPException(status_code=400, detail="На основном складе только "+str(stock_qty)+", запрошено "+str(qty))
                cur.execute("UPDATE warehouse_main SET quantity=quantity-%s WHERE id=%s", (qty, stock_id))
                material_name = stock_name or material_name
            else:
                row = _stock_row_by_material_key(cur, project=from_location, material_name=material_name, unit=unit, work_package=work_package, company_id=company_id)
                if not row:
                    raise HTTPException(status_code=400, detail="Материал «"+material_name+"» не найден на складе объекта «"+from_location+"»" + (" по пакету «" + work_package + "»" if work_package else ""))
                stock_id = _row_value(row, 0, "id")
                stock_qty = float(_row_value(row, 2, "quantity", 0) or 0)
                stock_name = _row_value(row, 1, "name", material_name)
                if stock_qty < qty:
                    raise HTTPException(status_code=400, detail="На складе «"+from_location+"» только "+str(stock_qty)+", запрошено "+str(qty))
                transfer_control_items = [{
                    "materialName": stock_name or material_name,
                    "quantity": qty,
                    "unit": unit,
                    "workPackage": work_package,
                }]
                control_key = _material_control_key_resolved(cur, project_name, stock_name or material_name, unit, company_id=company_id)
                _attach_supply_estimate_control(
                    cur,
                    project_name,
                    transfer_control_items,
                    exclude_stock_by_key={control_key: qty},
                    company_id=company_id,
                    project_id=project_id,
                )
                from ..supply_requests.outside_delivery import allow_invoice_issue
                if not allow_invoice_issue(cur, company_id=company_id, project_id=project_id,
                                           invoice_id=invoice_id, line_index=invoice_line_index,
                                           line=transfer_control_items[0]):
                    _enforce_supply_estimate_control(transfer_control_items, source="выдача исполнителю")
                work_package = _supply_work_package(transfer_control_items[0].get("workPackage") or work_package)
                try:
                    from backend.features.quality_journals.admission import assert_admitted_for_consumption
                except ModuleNotFoundError:
                    from features.quality_journals.admission import assert_admitted_for_consumption
                assert_admitted_for_consumption(
                    cur, company_id=company_id, project_id=project_id,
                    material_name=stock_name or material_name, unit=unit,
                    work_package=work_package, stock_qty=stock_qty, quantity=qty, action="выдача",
                )
                cur.execute("UPDATE materials SET quantity=quantity-%s WHERE id=%s", (qty, stock_id))
                material_name = stock_name or material_name

            created_by = actor.get("name", "") or data.get("createdBy", "")
            cur.execute("""INSERT INTO material_transfers
                       (company_id,project_id,project_name,from_location,to_user_id,to_person,to_person_role,
                        work_package,material_name,quantity,unit,transfer_date,notes,created_by,
                        invoice_id,invoice_line_key,invoice_line_index,invoice_number)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (company_id, project_id, project_name, from_location, to_user_id, to_person, to_person_role,
                 work_package, material_name, qty, unit, data.get("transferDate") or None, data.get("notes",""),
                 created_by, invoice_id, invoice_line_key, invoice_line_index, invoice_number))
            new_id = cur.fetchone().get("id")

            try:
                from backend.features.material_transfer_documents.storage import freeze_material_transfer_issue
            except ModuleNotFoundError:
                from features.material_transfer_documents.storage import freeze_material_transfer_issue
            issue = freeze_material_transfer_issue(cur, new_id, actor, issue_form)

            insert_movement(cur,
                company_id=company_id, project_id=project_id, material=material_name, movement_type="расход",
                quantity=qty, unit=unit, date=data.get("transferDate") or None, project=from_location,
                issued_by=created_by, work_package=work_package, date_time=movement_timestamp(),
                source_type="material_transfer", source_id=new_id, source_invoice_id=invoice_id,
                source_invoice_line_index=invoice_line_index)

            conn.commit()
            _run_project_ai_control_safely(project_name, "material_transfer:create", company_id, project_id)
            return {"id": new_id, "ok": True, "issuePartySnapshot": issue}
        except HTTPException:
            conn.rollback()
            raise
        except Exception as e:
            conn.rollback()
            raise HTTPException(status_code=500, detail=internal_error(e))
        finally:
            cur.close()
            conn.close()

    @router.put("/material-transfers/{id}/sign")
    def sign_material_transfer(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        try:
            from backend.features.material_transfer_access.service import resolve_material_transfer_parent
            from backend.features.project_access.service import require_project_write_actor
        except ModuleNotFoundError:
            from features.material_transfer_access.service import resolve_material_transfer_parent
            from features.project_access.service import require_project_write_actor
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_context = _resolve_work_company_context(
                cur, current_user, None, "write", x_company_id=x_company_id, x_company_mode=x_company_mode
            )
            actor = require_project_write_actor(
                effective_company_actors(current_user, company_context),
                (*SUPPLY_INTERNAL_ROLES, *WORKER_EXECUTION_ROLES),
            )
            transfer = resolve_material_transfer_parent(cur, actor, id, for_update=True)
            if actor.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(actor, transfer["workPackage"]):
                raise HTTPException(status_code=403, detail="Нет доступа к пакету материалов")
            if transfer["status"] == "Аннулирована":
                raise HTTPException(status_code=400, detail="Аннулированную передачу нельзя подписать")
            is_target_receiver = (
                transfer["toUserId"] and str(transfer["toUserId"]) == str(actor.get("id"))
            ) or (
                not transfer["toUserId"] and transfer["toPerson"] == (actor.get("name") or "")
            )
            if not is_target_receiver:
                raise HTTPException(status_code=403, detail="Подписать передачу материала может только получатель")
            receipt = None
            if not transfer["signed"]:
                cur.execute("SELECT issue_party_snapshot_json FROM material_transfers WHERE id=%s AND company_id=%s",
                            (id, transfer["companyId"]))
                has_issue_snapshot = cur.fetchone().get("issue_party_snapshot_json") is not None
                if has_issue_snapshot:
                    try:
                        from backend.features.material_transfer_documents.storage import freeze_material_transfer_receipt
                    except ModuleNotFoundError:
                        from features.material_transfer_documents.storage import freeze_material_transfer_receipt
                    receipt = freeze_material_transfer_receipt(cur, id, actor)
                else:
                    cur.execute("""UPDATE material_transfers SET signed=TRUE,signed_at=NOW()
                                WHERE id=%s AND company_id=%s""", (id, transfer["companyId"]))
                conn.commit()
            else:
                conn.rollback()
            _run_project_ai_control_safely(transfer["projectName"], "material_transfer:sign", transfer["companyId"], transfer.get("projectId"))
            return {"ok": True, "receiptPartySnapshot": receipt} if receipt else {"ok": True}
        except HTTPException:
            conn.rollback()
            raise
        finally:
            cur.close(); conn.close()

    @router.post("/material-transfers/return")
    def return_material_from_master(
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
        _slot=Depends(stock_write_slot),
    ):
        preview = data.get("previewOnly") is True
        project_name = data.get("projectName", "")
        material_name = data.get("materialName", "")
        try:
            if isinstance(data.get("quantity"), bool):
                raise ValueError("Boolean is not a quantity")
            qty = float(data.get("quantity", 0) or 0)
        except (TypeError, ValueError, OverflowError):
            raise HTTPException(status_code=400, detail="Укажите корректное количество материала")
        unit = _norm_base_unit(data.get("unit") or "шт") or "шт"
        work_package = (data.get("workPackage") or data.get("work_package") or "Основная").strip() or "Основная"
        if not project_name or not material_name or not math.isfinite(qty) or (not preview and qty <= 0):
            raise HTTPException(status_code=400, detail="Укажите объект, материал и количество больше 0")
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            try:
                from backend.features.project_access.service import require_project_write_actor, resolve_project_parent
            except ModuleNotFoundError:
                from features.project_access.service import require_project_write_actor, resolve_project_parent
            company_context = _resolve_work_company_context(
                cur, current_user, None, "write", x_company_id=x_company_id, x_company_mode=x_company_mode
            )
            actor = require_project_write_actor(
                effective_company_actors(current_user, company_context),
                (*SUPPLY_INTERNAL_ROLES, *WORKER_EXECUTION_ROLES),
            )
            try:
                from backend.features.material_traceability.guards import lock_distribution_compatible_stock
            except ModuleNotFoundError:
                from features.material_traceability.guards import lock_distribution_compatible_stock
            lock_distribution_compatible_stock(cur)
            project = resolve_project_parent(
                cur,
                actor,
                project_id=data.get("projectId") or data.get("project_id"),
                project_name=project_name,
            )
            company_id = int(actor.get("companyId"))
            project_name = project["name"]
            role = actor.get("role") or ""
            if role in PACKAGE_LIMIT_ROLES and not has_package_access(actor, work_package):
                raise HTTPException(status_code=403, detail="Нет доступа к пакету материалов")
            if role in WORKER_EXECUTION_ROLES:
                person_name = actor.get("name", "")
                person_id = actor.get("id")
            else:
                person_name = data.get("fromPerson") or actor.get("name", "")
                person_id = data.get("fromPersonId")
            if person_id:
                cur.execute("""SELECT u.id,u.name FROM users u WHERE u.id=%s
                           AND (u.company_id=%s OR EXISTS (
                               SELECT 1 FROM user_company_roles r WHERE r.user_id=u.id AND r.company_id=%s)
                               OR EXISTS (SELECT 1 FROM material_transfers mt
                                          WHERE mt.to_user_id=u.id AND mt.company_id=%s))""",
                            (person_id, company_id, company_id, company_id))
            else:
                cur.execute("""SELECT DISTINCT u.id,u.name FROM users u
                           WHERE LOWER(TRIM(u.name))=LOWER(TRIM(%s))
                           AND (u.company_id=%s OR EXISTS (
                               SELECT 1 FROM user_company_roles r WHERE r.user_id=u.id AND r.company_id=%s)
                               OR EXISTS (SELECT 1 FROM material_transfers mt
                                          WHERE mt.to_user_id=u.id AND mt.company_id=%s))""",
                            (person_name, company_id, company_id, company_id))
            people = cur.fetchall() or []
            if len(people) != 1:
                raise HTTPException(status_code=409, detail="Для возврата выберите точного исполнителя. По имени владелец материала не определён однозначно.")
            person_id, person_name = people[0]["id"], people[0]["name"]
            if not preview:
                # Older installations may not yet have the distribution table lock.
                cur.execute("SELECT id FROM users WHERE id=%s FOR UPDATE", (person_id,))
            balance = _personal_material_balance(
                cur, project_name, person_id, person_name, material_name, work_package, unit, company_id=company_id
            )
            if "expectedPersonalReturned" in data and (
                    data["expectedPersonalReturned"] != str(balance["returned"])
                    or data.get("companyId") != company_id or data.get("confirmed") is not True):
                raise HTTPException(409, "Возвраты изменились. Проверьте компанию и обновите остатки")
            from ..supply_requests.outside_delivery import return_options, return_source, selected_returns
            scope = dict(company_id=company_id, project_id=project["id"], project=project_name,
                         person_id=person_id, name=material_name, unit=unit, package=work_package,
                         issued=balance.get("issued"))
            if preview or "returnSources" in data:
                options = return_options(cur, available=balance["available"], **scope)
                if preview:
                    return {"sources": options, "available": balance["available"], "returned": str(balance["returned"]),
                            "projectId": project["id"], "companyId": company_id}
                splits = selected_returns(data, options, qty)
            else:
                splits = [(return_source(cur, **scope), qty)]
            if balance["available"] < qty and not math.isclose(balance["available"], qty, rel_tol=1e-14):
                raise HTTPException(status_code=400, detail="У мастера «"+person_name+"» доступно к возврату "+str(round(balance["available"], 3))+" "+unit+" «"+material_name+"», запрошено "+str(qty))

            stock_row = _stock_row_by_material_key(
                cur, project=project_name, material_name=material_name, unit=unit,
                work_package=work_package, company_id=company_id
            )
            if stock_row:
                stock_id = _row_value(stock_row, 0, "id")
                stock_name = _row_value(stock_row, 1, "name", material_name)
                cur.execute("UPDATE materials SET quantity=quantity+%s WHERE id=%s", (qty, stock_id))
                material_name = stock_name or material_name
            else:
                cur.execute("""INSERT INTO materials
                           (company_id,name,unit,quantity,price,min_quantity,project,category,work_package)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (company_id, material_name, unit or "шт", qty, 0, 0, project_name, "Возврат от мастера", work_package))

            history_ids = []
            for invoice, amount in splits:
                insert_movement(cur,
                    company_id=company_id, project_id=project["id"], material=material_name,
                    movement_type="возврат от мастера", quantity=amount, unit=unit, date=data.get("date") or None,
                    project=project_name, issued_to="Склад объекта", issued_by=person_name,
                    work_package=work_package, date_time=movement_timestamp(),
                    source_type="material_return_user", source_id=person_id, returning_id=True,
                    source_invoice_id=invoice, source_invoice_line_index=0 if invoice else None)
                history_ids.append(cur.fetchone()["id"])
            conn.commit()
            _run_project_ai_control_safely(project_name, "material_transfer:return", company_id, project["id"])
            return {"ok": True, "id": history_ids[0], "historyIds": history_ids}
        except HTTPException:
            conn.rollback()
            raise
        except Exception as e:
            conn.rollback()
            raise HTTPException(status_code=500, detail=internal_error(e))
        finally:
            cur.close(); conn.close()

    @router.delete("/material-transfers/{id}")
    def delete_material_transfer(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
        _slot=Depends(stock_write_slot),
    ):
        try:
            from backend.features.material_transfer_access.service import resolve_material_transfer_parent
            from backend.features.project_access.service import require_project_write_actor
        except ModuleNotFoundError:
            from features.material_transfer_access.service import resolve_material_transfer_parent
            from features.project_access.service import require_project_write_actor
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_context = _resolve_work_company_context(
                cur, current_user, None, "write", x_company_id=x_company_id, x_company_mode=x_company_mode
            )
            actor = require_project_write_actor(effective_company_actors(current_user, company_context), WAREHOUSE_ROLES)
            try:
                from backend.features.material_traceability.guards import lock_distribution_compatible_stock
            except ModuleNotFoundError:
                from features.material_traceability.guards import lock_distribution_compatible_stock
            lock_distribution_compatible_stock(cur)
            transfer = resolve_material_transfer_parent(cur, actor, id, for_update=True)
            cur.execute("""SELECT project_name,from_location,to_person,material_name,quantity,unit,signed,
                              COALESCE(status,'Активна') AS status,work_package
                       FROM material_transfers WHERE id=%s AND company_id=%s FOR UPDATE""", (id, transfer["companyId"]))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Передача материала не найдена")

            project_name, from_location, to_person, material_name, qty, unit, signed, status, work_package = [
                row.get(key) for key in ("project_name","from_location","to_person","material_name","quantity","unit","signed","status","work_package")
            ]
            work_package = (work_package or "Основная").strip() or "Основная"
            if not has_package_access(actor, work_package):
                raise HTTPException(status_code=403, detail="Нет доступа к пакету передачи материала")
            qty = float(qty or 0)
            if status == "Аннулирована":
                conn.rollback()
                return {"ok": True}
            if signed:
                raise HTTPException(status_code=400, detail="Подписанную передачу нельзя удалить. Оформите возврат материала отдельной операцией.")

            if (from_location or "") == "Основной склад":
                cur.execute(f"""UPDATE warehouse_main SET quantity=quantity+%s
                            WHERE company_id=%s AND name=%s AND {_sql_norm_unit('unit')}=%s""",
                            (qty, transfer["companyId"], material_name, _norm_base_unit(unit or "шт") or "шт"))
                if cur.rowcount == 0:
                    cur.execute("""INSERT INTO warehouse_main
                               (company_id,name,unit,quantity,price,min_quantity,category)
                               VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                        (transfer["companyId"], material_name, unit or "шт", qty, 0, 0, "Возврат передачи"))
            else:
                cur.execute(f"""UPDATE materials SET quantity=quantity+%s
                            WHERE company_id=%s AND name=%s AND project=%s
                              AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                              AND {_sql_norm_unit('unit')}=%s""",
                            (qty, transfer["companyId"], material_name, from_location, work_package,
                             _norm_base_unit(unit or "шт") or "шт"))
                if cur.rowcount == 0:
                    cur.execute("""INSERT INTO materials
                               (company_id,name,unit,quantity,price,min_quantity,project,category,work_package)
                               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                        (transfer["companyId"], material_name, unit or "шт", qty, 0, 0,
                         from_location or project_name or "", "Возврат передачи", work_package))

            cur.execute(
                """UPDATE material_transfers SET status=%s,cancelled_at=NOW(),cancelled_by=%s,cancel_reason=%s
                WHERE id=%s AND company_id=%s""",
                ("Аннулирована", actor.get("name",""), "Отмена неподписанной передачи", id, transfer["companyId"]),
            )
            insert_movement(cur,
                company_id=transfer["companyId"], project_id=transfer.get("projectId"),
                material=material_name, movement_type="отмена передачи", quantity=qty, unit=unit or "шт",
                date=None, project=from_location or project_name or "", issued_to=to_person or "",
                issued_by=actor.get("name",""), work_package=work_package, date_time=movement_timestamp())
            conn.commit()
            _run_project_ai_control_safely(project_name or "", "material_transfer:delete", transfer["companyId"], transfer.get("projectId"))
            return {"ok": True}
        except HTTPException:
            conn.rollback()
            raise
        except Exception as e:
            conn.rollback()
            raise HTTPException(status_code=500, detail=internal_error(e))
        finally:
            cur.close(); conn.close()

    app.include_router(router)
