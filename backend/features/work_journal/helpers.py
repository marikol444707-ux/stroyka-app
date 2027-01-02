"""Work-journal and material write-off helpers moved verbatim from backend/main.py.

main.py re-exports these names so existing callers, registrations and tests keep
working. Names that still live in main.py are installed by bind_main_dependencies
before any call. Those call wrappers read main.py's current function, so a test
that replaces a helper on main.py is still the one that runs. This module does
not import backend.main.
"""

from ..hidden_works.quantity import require_act_quantity
from ..warehouse_history.clock import movement_timestamp
from ..warehouse_history.movements import insert_movement
from fastapi import HTTPException
import json
import math
import re
from decimal import Decimal
from .estimate_norms import load_position_norms, position_norm
from .performer import journal_period_date_sql, journal_staff_id_sql
from ..money import amount_column, cents
from ..interim_acts.work_claims import lock_act_writers, other_act_holding_journal


# Filled by bind_main_dependencies. The names stay so the moved bodies are unchanged.
BRIGADE_FULL_VIEW_ROLES = None
DAILY_WORK_ACT_SOURCE_TYPE = None
INTERIM_ACT_LOCKED_STATUSES = None
WORKER_EXECUTION_ROLES = None
_convert_norm_material_qty = None
_estimate_item_key_candidates = None
_estimate_scaled_unit = None
_float_or_zero = None
_load_active_norm_rules = None
_material_control_key_resolved = None
_material_name_match_score = None
_material_units_compatible = None
_norm_base_unit = None
_norm_key_text = None
_norm_rule_matches = None
_positive_int_or_none = None
_project_access_helpers = None
_resolve_brigade_contract_actor = None
_resolve_work_company_context = None
_round_norm_qty = None
_row_get = None
_safe_float = None
_sql_norm_unit = None
effective_company_actors = None
has_package_access = None
work_material_access = None
work_material_runtime = None


class _LateAttr:
    """Attribute access reads an object main.py assigns later during import."""

    def __init__(self, getter):
        object.__setattr__(self, "_getter", getter)

    def __getattr__(self, name):
        return getattr(self._getter(), name)


def bind_main_dependencies(**deps):
    globals().update(deps)


def _parse_materials_used(raw):
    import json as _json
    if not raw:
        return []
    if isinstance(raw, list):
        return raw
    try:
        parsed = _json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


def _row_value(row, index: int, key: str, default=None):
    if isinstance(row, dict):
        return row.get(key, default)
    try:
        return row[index]
    except Exception:
        return default


def _stock_row_by_material_key(
    cur,
    *,
    project: str,
    material_name: str,
    unit: str = "",
    work_package: str = "",
    main_warehouse: bool = False,
    company_id=None,
    strict_work_package=False,
    all_rows=False,
    exact_only=None,
):
    target_key = _material_control_key_resolved(cur, project, material_name, unit, company_id=company_id)
    unit_key = _norm_base_unit(unit or "").strip().lower()
    unit_filter = f" AND {_sql_norm_unit('unit')}=%s" if unit_key else ""
    normalized_company_id = _positive_int_or_none(company_id)
    company_filter = " AND company_id=%s" if normalized_company_id else ""
    # Package fallback and material identity are independent concerns.
    # Acceptance explicitly requests exact canonical material matching.
    if exact_only is None:
        exact_only = bool(strict_work_package)
    def _row_matches(row):
        row_name = _row_value(row, 1, "name", "")
        row_unit = _row_value(row, 3, "unit", unit)
        if _material_control_key_resolved(cur, project, row_name, row_unit, company_id=company_id) == target_key:
            return True
        return (not exact_only and _material_units_compatible(unit, row_unit)
                and _material_name_match_score(material_name, row_name) >= 0.55)

    def _select(sql, params):
        cur.execute(sql, tuple(params))
        matches = [row for row in (cur.fetchall() or []) if _row_matches(row)]
        if all_rows:
            return matches
        return matches[0] if matches else None

    if main_warehouse:
        return _select(f"""SELECT id, name, quantity, unit, price
                        FROM warehouse_main
                        WHERE TRUE {company_filter} {unit_filter}
                        ORDER BY id DESC
                        FOR UPDATE""",
                       ([normalized_company_id] if normalized_company_id else []) + ([unit_key] if unit_key else []))
    package_name = (work_package or "Основная").strip() or "Основная"
    matches = _select(f"""SELECT id, name, quantity, unit, price
                        FROM materials
                        WHERE project=%s
                          AND COALESCE(NULLIF(work_package,''),'Основная')=%s
                          {company_filter}
                          {unit_filter}
                        ORDER BY id DESC
                        FOR UPDATE""",
                     [project, package_name] + ([normalized_company_id] if normalized_company_id else []) + ([unit_key] if unit_key else []))
    if matches or strict_work_package:
        return matches
    if package_name != "Основная" and not strict_work_package:
        return _select(f"""SELECT id, name, quantity, unit, price
                            FROM materials
                            WHERE project=%s
                              {company_filter}
                              {unit_filter}
                            ORDER BY CASE WHEN COALESCE(NULLIF(work_package,''),'Основная')='Основная' THEN 0 ELSE 1 END, id DESC
                            FOR UPDATE""",
                       [project] + ([normalized_company_id] if normalized_company_id else []) + ([unit_key] if unit_key else []))
    return None

def _require_unambiguous_legacy_material_person(cur, company_id, person_id, person_name):
    """Do not assign name-only historic material events to a namesake."""
    cur.execute("""SELECT u.id FROM users u
                   WHERE LOWER(TRIM(u.name))=LOWER(TRIM(%s))
                     AND (u.company_id=%s OR EXISTS (
                         SELECT 1 FROM user_company_roles r WHERE r.user_id=u.id AND r.company_id=%s))
                   UNION SELECT to_user_id FROM material_transfers
                   WHERE company_id=%s AND LOWER(TRIM(to_person))=LOWER(TRIM(%s))
                     AND to_user_id IS NOT NULL""",
                (person_name, company_id, company_id, company_id, person_name))
    identities = {_row_value(row, 0, "id") for row in cur.fetchall() or []}
    if len(identities) > 1 or (person_id and identities and identities != {int(person_id)}):
        raise HTTPException(status_code=409, detail="Исторические движения материала записаны только по имени исполнителя. Требуется сверка владельца; остаток не изменён.")


def _personal_material_quantity(value):
    try:
        quantity = float(value or 0)
    except (TypeError, ValueError, OverflowError):
        quantity = float("nan")
    if isinstance(value, bool) or not math.isfinite(quantity) or quantity < 0:
        raise HTTPException(status_code=409, detail="В истории движения материала некорректное количество. Требуется сверка; остаток не изменён.")
    return quantity


def _personal_material_keys_match(left_key, right_key):
    """Match personal stock identity, keeping the sheet alias GKL-only."""
    if not isinstance(left_key, tuple) or not isinstance(right_key, tuple) or not left_key or not right_key:
        return left_key == right_key
    if left_key[0] != right_key[0]:
        return False
    left_unit = _norm_base_unit(left_key[1] or "").strip().lower()
    right_unit = _norm_base_unit(right_key[1] or "").strip().lower()
    if left_unit == right_unit:
        return True
    if {left_unit, right_unit} != {"л", "лист"}:
        return False
    material_name = str(left_key[0] or "").casefold()
    return "гкл" in material_name or "гипсокарт" in material_name

def _personal_material_balance(
    cur,
    project: str,
    person_id,
    person_name: str,
    material_name: str,
    work_package: str = "",
    unit: str = "",
    company_id=None,
    include_identity=False,
):
    if not (material_name or "").strip():
        return {"issued": 0, "used": 0, "available": 0}
    target_key = _material_control_key_resolved(cur, project, material_name, unit, company_id=company_id)
    unit_key = _norm_base_unit(unit or "").strip().lower()
    package_name = (work_package or "Основная").strip() or "Основная"
    package_filter = " AND COALESCE(NULLIF(work_package,''),'Основная')=%s"
    unit_filter = f" AND {_sql_norm_unit('unit')}=%s" if unit_key else ""
    normalized_company_id = _positive_int_or_none(company_id)
    company_filter = " AND company_id=%s" if normalized_company_id else ""
    def _issued_rows(extra_package_filter, extra_package_params, apply_unit_filter=True):
        scoped_unit_filter = unit_filter if apply_unit_filter else ""
        scoped_unit_params = [unit_key] if apply_unit_filter and unit_key else []
        if person_id:
            cur.execute("""SELECT material_name, quantity, unit, to_person, to_user_id
                           FROM material_transfers
                           WHERE project_name=%s
                             """ + company_filter + """
                             AND (to_user_id=%s OR (to_user_id IS NULL AND LOWER(TRIM(to_person))=LOWER(TRIM(%s))))
                             AND signed=TRUE
                             AND COALESCE(status,'Активна') <> 'Аннулирована'
                             """ + extra_package_filter + scoped_unit_filter,
                        tuple([project] + ([normalized_company_id] if normalized_company_id else []) + [person_id, person_name or ""] + extra_package_params + scoped_unit_params))
        else:
            cur.execute("""SELECT material_name, quantity, unit, to_person, to_user_id
                           FROM material_transfers
                           WHERE project_name=%s
                             """ + company_filter + """
                             AND LOWER(TRIM(to_person))=LOWER(TRIM(%s))
                             AND signed=TRUE
                             AND COALESCE(status,'Активна') <> 'Аннулирована'
                             """ + extra_package_filter + scoped_unit_filter,
                        tuple([project] + ([normalized_company_id] if normalized_company_id else []) + [person_name or ""] + extra_package_params + scoped_unit_params))
        return cur.fetchall() or []

    issued_rows = _issued_rows(package_filter, [package_name])
    balance_scope_all_packages = False
    issued = 0
    identity_sources = []
    legacy_names = {person_name or ""}
    def _matching_issued(rows):
        matched = []
        for row in rows:
            row_name = _row_value(row, 0, "material_name", "")
            row_unit = _row_value(row, 2, "unit", unit)
            row_key = _material_control_key_resolved(cur, project, row_name, row_unit, company_id=company_id)
            if _personal_material_keys_match(row_key, target_key):
                matched.append(row)
        return matched

    matching_issued = _matching_issued(issued_rows)
    # Any signed issue for this material/person belongs to one shared project
    # balance. Reload all packages even when the first match is local, so
    # issued quantities from another package are included in the same scope.
    if matching_issued and package_name:
        all_rows = _issued_rows("", [], apply_unit_filter=False)
        all_matching = _matching_issued(all_rows)
        if all_matching:
            matching_issued = all_matching
        balance_scope_all_packages = True
    elif not matching_issued and package_name:
        all_rows = _issued_rows("", [], apply_unit_filter=False)
        all_matching = _matching_issued(all_rows)
        if all_matching:
            matching_issued = all_matching
            balance_scope_all_packages = True
    for row in matching_issued:
        row_name = _row_value(row, 0, "material_name", "")
        row_unit = _row_value(row, 2, "unit", unit)
        transfer_name = _row_value(row, 3, "to_person", person_name) or person_name or ""
        legacy_names.add(transfer_name)
        if not _row_value(row, 4, "to_user_id"):
            _require_unambiguous_legacy_material_person(cur, normalized_company_id, person_id, transfer_name)
        issued += _personal_material_quantity(_row_value(row, 1, "quantity", 0))
        identity_sources.append({"name": row_name, "unit": row_unit})
    # A work journal entry belongs to the package of the work, but a v2
    # material line may keep the package where the material was issued. Read
    # all of this master's rows and scope each material line below; filtering
    # the journal row by its package would make cross-package personal stock
    # appear unused and allow the same issued quantity to be spent twice.
    if person_id:
        cur.execute("""SELECT materials_used,material_accounting_version,status,work_package FROM work_journal
                       WHERE project=%s
                         """ + company_filter + """
                         AND (COALESCE(master_id,0)=%s OR (COALESCE(master_id,0)=0 AND master_name=%s))""",
                    tuple([project] + ([normalized_company_id] if normalized_company_id else []) + [person_id, person_name or ""]))
    else:
        cur.execute("""SELECT materials_used,material_accounting_version,status,work_package FROM work_journal
                       WHERE project=%s
                         """ + company_filter + """
                         AND master_name=%s""",
                    tuple([project] + ([normalized_company_id] if normalized_company_id else []) + [person_name or ""]))
    used = 0
    for row in cur.fetchall() or []:
        version = _row_value(row, 1, "material_accounting_version", 1)
        if version != 2 and _row_value(row, 2, "status", "") in ("Отклонено", "Аннулировано"):
            continue
        raw = row.get("materials_used") if isinstance(row, dict) else row[0]
        journal_package = _row_value(row, 3, "work_package", "") or ""
        for m in _parse_materials_used(raw):
            material_package = (m.get("workPackage") or m.get("work_package") or journal_package or "Основная").strip() or "Основная"
            if not balance_scope_all_packages and material_package != package_name:
                continue
            material_unit = _norm_base_unit(m.get("unit") or "").strip().lower()
            if version == 2:
                identity = m.get("identitySnapshot")
                if not isinstance(identity, dict) or not identity.get("key") or not identity.get("sources"):
                    raise HTTPException(409, "Не определён источник фактического расхода. Требуется сверка")
                material_name_key = tuple(identity["key"])
                for source in identity["sources"]:
                    current_key = _material_control_key_resolved(cur, project, source["name"], source["unit"], company_id=company_id)
                    if not _personal_material_keys_match(current_key, material_name_key):
                        raise HTTPException(409, "Соответствия материалов изменились после расхода. Требуется сверка личного остатка")
            else:
                material_name_key = _material_control_key_resolved(cur, project, m.get("name") or "", material_unit or unit, company_id=company_id)
            if _personal_material_keys_match(material_name_key, target_key):
                used += _personal_material_quantity(m.get("personalQuantity") if version == 2 else m.get("quantity"))
    return_package_filter = "" if balance_scope_all_packages else package_filter
    return_package_params = [] if balance_scope_all_packages else [package_name]
    history_unit_filter = "" if balance_scope_all_packages else unit_filter
    cur.execute("""SELECT material, quantity, unit, source_type, source_id, issued_by
                   FROM warehouse_history
                   WHERE project=%s
                     """ + company_filter + """
                     AND ((source_type='material_return_user' AND source_id=%s)
                          OR (COALESCE(source_type,'')<>'material_return_user' AND issued_by=ANY(%s)))
                     AND type=%s
                   """ + return_package_filter + history_unit_filter,
                tuple([project] + ([normalized_company_id] if normalized_company_id else []) + [person_id, sorted(legacy_names), "возврат от мастера"] + return_package_params + ([unit_key] if history_unit_filter and unit_key else [])))
    returned = 0
    for row in cur.fetchall() or []:
        row_name = _row_value(row, 0, "material", "")
        row_unit = _row_value(row, 2, "unit", unit)
        row_key = _material_control_key_resolved(cur, project, row_name, row_unit, company_id=company_id)
        if _personal_material_keys_match(row_key, target_key):
            if _row_value(row, 3, "source_type") != "material_return_user":
                _require_unambiguous_legacy_material_person(
                    cur, normalized_company_id, person_id, _row_value(row, 5, "issued_by", person_name))
            returned += _personal_material_quantity(_row_value(row, 1, "quantity", 0))
    for total in (issued, used, returned):
        _personal_material_quantity(total)
    result = {"issued": issued, "used": used, "returned": returned, "available": issued - used - returned}
    if include_identity:
        result["identitySources"] = identity_sources
    return result


def _apply_material_work_writeoff(cur, project: str, material: dict, actor: dict, date_value: str, fallback_master_name: str = "", *, project_id=None, allow_object_fallback=False):
    name = material.get("name") or ""
    qty = float(material.get("quantity") or 0)
    unit = _norm_base_unit(material.get("unit") or "шт") or "шт"
    # Estimate exports historically used «л» for a sheet of gypsum board.
    # Normalize this material-specific alias before stock lookup and movement
    # posting; ordinary liquid liters remain «л».
    material_name_key = str(name).strip().casefold()
    if unit == "л" and (
        material_name_key.startswith("гипсокарт")
        or material_name_key.startswith("гкл")
        or material_name_key.startswith("лист")
    ):
        unit = "лист"
    work_package = (material.get("workPackage") or material.get("work_package") or "Основная").strip() or "Основная"
    role = actor.get("role") or ""
    actor_id = actor.get("id")
    actor_name = actor.get("name") or fallback_master_name or ""
    company_id = _positive_int_or_none(actor.get("companyId") or actor.get("company_id"))
    if not name or qty <= 0:
        return
    if role not in WORKER_EXECUTION_ROLES:
        raise HTTPException(status_code=400, detail="Списание материалов через ЖПР выполняет мастер, субподрядчик или бригадир после выдачи материала. Прораб/директор подтверждают работу, но не списывают материал напрямую со склада объекта.")
    if not company_id:
        raise HTTPException(status_code=409, detail="Компания списания материала не определена")
    balance = _personal_material_balance(
        cur, project, actor_id, actor_name, name, work_package, unit, company_id=company_id
    )
    package_part = (" по пакету «" + work_package + "»") if work_package else ""
    to_float = _float_or_zero or (lambda value: float(value or 0))
    if not allow_object_fallback:
        if balance["issued"] <= 0:
            raise HTTPException(status_code=400, detail="Материал «"+name+"» не выдан мастеру «"+actor_name+"»"+package_part+" или получение не подтверждено")
        if balance["available"] < qty:
            raise HTTPException(status_code=400, detail="У мастера «"+actor_name+"»"+package_part+" доступно "+str(round(balance["available"], 3))+" "+unit+" «"+name+"», запрошено "+str(qty)+". Лишний материал нужно выдать или вернуть/уточнить списание")
    original_qty = qty
    personal_qty = min(qty, max(0.0, to_float(balance.get("available"))))
    if personal_qty:
        insert_movement(cur,
            company_id=company_id, project_id=project_id, material=name, movement_type="расход (работа мастера)",
            quantity=personal_qty, unit=unit, date=date_value or None, project=project, issued_to=actor_name,
            issued_by=actor_name, work_package=work_package, date_time=movement_timestamp())
        qty = round(qty - personal_qty, 6)
    if qty <= 0:
        return {
            "unit": unit,
            "personalQuantity": round(personal_qty, 6),
            "warehouseQuantity": 0,
            "warehouseUnitPrice": 0,
            "sourcePrice": 0,
            "warehouseSources": [],
            "quantity": round(original_qty, 6),
        }
    # Acceptance may consume directly from the object warehouse when no
    # personal issue exists (or when the issue is smaller than the norm).
    stock_rows = _stock_row_by_material_key(
        cur, project=project, material_name=name, unit=unit,
        work_package=work_package, company_id=company_id,
        # Keep the legacy in-package lookup behavior for ordinary master
        # submissions; only the acceptance fallback tightens material identity.
        strict_work_package=False,
        all_rows=True,
        exact_only=True if allow_object_fallback else False,
    )
    # Keep compatibility with isolated callers/tests that still return one
    # row from the stock resolver while production asks for all matching rows.
    if isinstance(stock_rows, (tuple, dict)):
        stock_rows = [stock_rows]
    if not stock_rows:
        if allow_object_fallback:
            # Acceptance is not blocked by a missing or incompatible stock row.
            return {
                "unit": unit,
                "personalQuantity": round(personal_qty, 6),
                "warehouseQuantity": 0,
                "warehouseUnitPrice": 0,
                "sourcePrice": 0,
                "warehouseSources": [],
                "quantity": round(original_qty, 6),
                "stockWarning": (
                    "Материал «" + name + "» в единице «" + unit
                    + "» не найден на складе объекта; физическое списание не выполнено."
                ),
            }
        stock_rows = [None]
    remaining = qty
    warehouse_qty = 0.0
    source_price = 0.0
    warehouse_sources = []
    for stock in stock_rows:
        if remaining <= 0:
            break
        stock_id = _row_value(stock, 0, "id") if stock else None
        stock_quantity = max(0.0, to_float(_row_value(stock, 2, "quantity", 0))) if stock else 0.0
        take = min(remaining, stock_quantity)
        if not stock_id or take <= 0:
            continue
        stock_price = to_float(_row_value(stock, 4, "price", 0))
        if not source_price:
            source_price = stock_price
        cur.execute("UPDATE materials SET quantity=COALESCE(quantity,0)-%s WHERE id=%s", (take, stock_id))
        warehouse_sources.append({"id": int(stock_id), "quantity": round(take, 6), "unit": unit, "price": round(stock_price, 6)})
        insert_movement(cur,
            company_id=company_id, project_id=project_id, material=name,
            movement_type="расход (норма приёмки)", quantity=take, unit=unit,
            date=date_value or None, project=project, issued_to=actor_name,
            issued_by=actor_name, work_package=work_package, date_time=movement_timestamp())
        warehouse_qty += take
        remaining = round(remaining - take, 6)
    shortage = max(0.0, remaining)
    warning = ""
    if shortage > 0:
        warning = (
            "Недостача материала «" + name + "»: " + str(round(shortage, 3))
            + " " + unit + " (списано со склада: " + str(round(warehouse_qty, 3)) + ")."
        )
    return {
        "unit": unit,
        "personalQuantity": round(personal_qty, 6),
        "warehouseQuantity": round(warehouse_qty, 6),
        "warehouseUnitPrice": round(source_price, 6),
        "sourcePrice": round(source_price, 6),
        "warehouseSources": warehouse_sources,
        "quantity": round(original_qty, 6),
        **({"stockWarning": warning} if warning else {}),
    }


def _estimate_norm_materials_for_acceptance(cur, work_row: dict, quantity):
    """Build material lines from imported resources nested under the estimate work."""
    estimate_id = work_row.get("estimate_id")
    estimate_item_key = work_row.get("estimate_item_key")
    project_id = work_row.get("project_id")
    if not estimate_id or not estimate_item_key or not project_id:
        return []
    norms = load_position_norms(
        cur,
        company_id=work_row.get("company_id"),
        project_id=project_id,
        estimate_id=estimate_id,
        estimate_item_key=estimate_item_key,
        work_name=work_row.get("description") or "",
        section_name=work_row.get("section_name") or "",
        work_qty=quantity,
        work_unit=work_row.get("unit") or "",
        item_keys=_estimate_item_key_candidates,
        unit_key=_norm_base_unit,
    )
    package = (work_row.get("work_package") or "Основная").strip() or "Основная"
    return [
        {"name": name, "unit": unit, "quantity": norm_qty,
         "normQuantity": norm_qty, "normSource": "Ресурс позиции активной сметы",
         "autoNorm": True, "autoNormSource": "acceptance_estimate",
         "workPackage": package}
        for (name, unit), norm_qty in norms.items() if _float_or_zero(norm_qty) > 0
    ]


def _validate_requested_work_material_quantities(raw):
    for material in _parse_materials_used(raw):
        if not isinstance(material, dict):
            continue
        if material.get("name") is not None and not isinstance(material["name"], str):
            raise HTTPException(400, detail="Укажите корректное название материала")
        value = material.get("quantity")
        try:
            quantity = float(value or 0)
        except (TypeError, ValueError, OverflowError):
            quantity = float("nan")
        if isinstance(value, bool) or not math.isfinite(quantity):
            raise HTTPException(status_code=400, detail="Укажите корректное конечное количество списываемого материала")


def _work_material_items(raw, fallback_package: str = ""):
    items = []
    for material in _parse_materials_used(raw):
        if not isinstance(material, dict):
            continue
        name = (material.get("name") or "").strip()
        qty = _float_or_zero(material.get("quantity"))
        if not name or qty <= 0:
            continue
        work_package = (material.get("workPackage") or material.get("work_package") or fallback_package or "Основная").strip() or "Основная"
        items.append({
            **material,
            "name": name,
            "quantity": qty,
            "unit": _norm_base_unit(material.get("unit") or "шт") or "шт",
            "workPackage": work_package,
        })
    return items


def _server_work_material_norm(cur, material: dict, *, company_id=None, project: str = "", estimate_id=None,
                               work_name: str = "", section_name: str = "",
                               work_qty=0, work_unit: str = ""):
    name = (material.get("name") or "").strip()
    if not name:
        return None
    unit_factor, normalized_work_unit = _estimate_scaled_unit(work_unit or "")
    qty = _float_or_zero(work_qty) * (unit_factor if unit_factor > 1 else 1)
    if qty <= 0:
        return None
    material_unit = material.get("unit") or material.get("materialUnit") or "шт"
    try:
        rules = _load_active_norm_rules(cur, project, estimate_id, company_id=company_id)
    except Exception as e:
        print("SERVER MATERIAL NORM LOAD ERROR:", str(e))
        return None
    resolved_name = ""
    try:
        resolved_key = _material_control_key_resolved(cur, project, name, material_unit, company_id=company_id)
        resolved_name = resolved_key[0] if isinstance(resolved_key, tuple) else ""
    except Exception:
        try:
            from backend.features.material_aliases.runtime import owned_aliases_enabled
        except ModuleNotFoundError:
            from features.material_aliases.runtime import owned_aliases_enabled
        if owned_aliases_enabled():
            raise
        resolved_name = ""
    material_name_variants = [name]
    if resolved_name and _norm_key_text(resolved_name) != _norm_key_text(name):
        material_name_variants.append(resolved_name)
    matches = [
        rule for rule in rules
        if any(
            _norm_rule_matches(rule, work_name, section_name, variant, normalized_work_unit or work_unit, material_unit)
            for variant in material_name_variants
        )
    ]
    if not matches:
        return None
    rule = matches[0]
    qty_per_unit = _safe_float(rule.get("qty_per_unit"))
    if qty_per_unit <= 0:
        return None
    norm_qty = qty * qty_per_unit
    label = rule.get("label") or rule.get("name") or rule.get("rule_key") or "Норма расхода"
    thickness_base = _safe_float(rule.get("thickness_base_mm"))
    if thickness_base > 0:
        thickness = (
            _safe_float(material.get("normThicknessMm"))
            or _safe_float(material.get("thicknessMm"))
            or _safe_float(material.get("thickness_mm"))
            or _safe_float(rule.get("default_thickness_mm"))
            or thickness_base
        )
        norm_qty *= thickness / thickness_base
        label += f" · слой {thickness:g} мм"
    rule_unit = _norm_base_unit(rule.get("material_unit") or material_unit)
    target_unit = _norm_base_unit(material_unit or rule_unit)
    if rule_unit and target_unit and rule_unit != target_unit:
        converted = _convert_norm_material_qty(name, norm_qty, rule_unit, target_unit)
        if not converted:
            return None
        norm_qty, note = converted
        label += " · " + note
    norm_qty = _round_norm_qty(norm_qty)
    return {
        "normQuantity": norm_qty,
        "normSource": label,
        "normRuleId": rule.get("override_id") or rule.get("id"),
        "normThicknessMm": material.get("normThicknessMm") or material.get("thicknessMm") or material.get("thickness_mm") or "",
        "autoNorm": True,
    }


def _validate_work_material_norm_reasons(items, cur=None, *, company_id=None, project: str = "", estimate_id=None,
                                         work_name: str = "", section_name: str = "",
                                         work_qty=0, work_unit: str = "", actor_role: str = "",
                                         project_id=None, estimate_item_key="", allow_acceptance_estimate_norm=False):
    position_norms = None
    groups = {}
    for material in items or []:
        name = (material.get("name") or "").strip()
        qty = _float_or_zero(material.get("quantity"))
        server_norm = None
        # Acceptance norms are derived from the active estimate resource
        # block and must be validated against that same source.  Do not
        # replace them with a generic server rule for the same material.
        acceptance_estimate_norm = (
            allow_acceptance_estimate_norm
            and material.get("autoNorm") is True
            and (
                material.get("autoNormSource") == "acceptance_estimate"
                or material.get("normSource") == "Ресурс позиции активной сметы"
            )
        )
        if cur is not None and not acceptance_estimate_norm:
            server_norm = _server_work_material_norm(
                cur,
                material,
                company_id=company_id,
                project=project,
                estimate_id=estimate_id,
                work_name=work_name,
                section_name=section_name,
                work_qty=work_qty,
                work_unit=work_unit,
            )
        if cur is not None and not server_norm and project_id and estimate_item_key:
            if position_norms is None:
                position_norms = load_position_norms(
                    cur, company_id=company_id, project_id=project_id, estimate_id=estimate_id,
                    estimate_item_key=estimate_item_key, work_name=work_name, section_name=section_name,
                    work_qty=work_qty, work_unit=work_unit, item_keys=_estimate_item_key_candidates,
                    unit_key=_norm_base_unit,
                )
            server_norm = position_norm(position_norms, material, _norm_base_unit)
        if server_norm:
            material.update(server_norm)
        elif _float_or_zero(material.get("normQuantity") or material.get("norm_quantity")) > 0:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Норма материала «" + name + "» не подтверждена сервером. "
                    "Сохраните правило нормы в справочнике или оформите материал без нормы как отдельную проверяемую позицию."
                ),
            )
        norm_qty = _float_or_zero(material.get("normQuantity") or material.get("norm_quantity"))
        if not name or qty <= 0 or norm_qty <= 0:
            continue
        # The allowance belongs to the entire journal entry, even when stock
        # is drawn from multiple batches. Never merge the physical movements.
        unit = _norm_base_unit(material.get("unit") or "шт")
        key = (_norm_key_text(name), unit)
        if cur is not None and project and len(items) > 1:
            key = (_material_control_key_resolved(cur, project, name, unit, company_id=company_id), unit)
        group = groups.setdefault(key, {"material": material, "norm": norm_qty, "qty": Decimal(0), "reason": ""})
        if group["norm"] != norm_qty:
            raise HTTPException(status_code=400, detail="Для строк одного материала указаны разные нормы расхода")
        group["qty"] += Decimal(str(qty))
        group["reason"] = group["reason"] or (material.get("overNormReason") or material.get("over_norm_reason") or "").strip()

    for group in groups.values():
        material = group["material"]
        name = material["name"]
        qty, norm_qty = float(group["qty"]), group["norm"]
        tolerance = max(0.001, norm_qty * 0.10)
        if qty <= norm_qty + tolerance:
            continue
        over_qty = round(qty - norm_qty, 3)
        unit = material.get("unit") or "шт"
        if actor_role in WORKER_EXECUTION_ROLES:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Списание материала «" + name + "» выше нормы на "
                    + str(over_qty) + " " + unit
                    + ". Исполнитель не может списывать перерасход напрямую: оформите запрос на перерасход для прораба/директора"
                ),
            )
        if not group["reason"]:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Списание материала «" + name + "» выше нормы на "
                    + str(over_qty) + " " + unit
                    + ". Укажите причину перерасхода перед сохранением ЖПР"
                ),
            )


def _force_work_material_package(items, work_package: str):
    target_package = (work_package or "Основная").strip() or "Основная"
    for material in items or []:
        current_package = (material.get("workPackage") or material.get("work_package") or "").strip()
        personal_quantity = _float_or_zero(material.get("personalQuantity"))
        warehouse_quantity = _float_or_zero(material.get("warehouseQuantity"))
        # Personal stock is issued to a master under the package where it was
        # received. The master may consume it while closing another assigned
        # work package; object stock remains strictly tied to the work package.
        if current_package and current_package != target_package:
            if personal_quantity > 0 and warehouse_quantity <= 0:
                material["workPackage"] = current_package
                material.pop("work_package", None)
                continue
            raise HTTPException(
                status_code=400,
                detail=(
                    "Материал «" + ((material.get("name") or "").strip() or "(без названия)")
                    + "» относится к пакету «" + current_package
                    + "», а работа закрывается по пакету «" + (target_package or "Без пакета") + "»"
                ),
            )
        material["workPackage"] = target_package
        material.pop("work_package", None)
    return items


def _worker_execution_price_from_estimate(cur, estimate_id, estimate_item_key: str = "", description: str = ""):
    if not estimate_id:
        return 0, "no_estimate"
    cur.execute("SELECT sections_json FROM estimates WHERE id=%s", (estimate_id,))
    row = cur.fetchone()
    if not row:
        return 0, "estimate_not_found"
    raw_sections = row.get("sections_json") if isinstance(row, dict) else row[0]
    try:
        sections = json.loads(raw_sections) if isinstance(raw_sections, str) else (raw_sections or [])
    except Exception:
        sections = []
    target_key = str(estimate_item_key or "").strip().lower()
    target_name = (description or "").strip().lower()
    for section in sections or []:
        for item in (section.get("items") or []):
            if not isinstance(item, dict):
                continue
            item_type = str(item.get("type") or item.get("itemType") or "work").lower()
            if any(t in item_type for t in ("material", "материал", "equipment", "оборуд", "delivery", "доставка")):
                continue
            item_name = (item.get("name") or item.get("description") or "").strip().lower()
            item_keys = [
                item.get("id"),
                item.get("key"),
                item.get("itemKey"),
                item.get("estimateItemKey"),
                item.get("code"),
            ]
            key_match = target_key and any(str(k or "").strip().lower() == target_key for k in item_keys)
            name_match = target_name and item_name == target_name
            if not key_match and not name_match:
                continue
            for field in ("executionPricePerUnit", "priceBrigade", "masterPricePerUnit", "internalPricePerUnit"):
                price = _float_or_zero(item.get(field))
                if price > 0:
                    return price, "estimate:" + field
            return 0, "estimate_no_execution_price"
    return 0, "estimate_item_not_found"


def _worker_contract_item_for_work(
    cur,
    user: dict,
    project: str,
    description: str,
    contract_item_id=None,
    work_package: str = "",
    estimate_item_key: str = "",
):
    """Find the exact assigned contract line for a worker-submitted estimate work."""
    if user.get("role") not in WORKER_EXECUTION_ROLES:
        return None
    project = (project or "").strip()
    description = (description or "").strip()
    work_package = (work_package or "").strip() or "Основная"
    user_id = user.get("id")
    company_id = _positive_int_or_none(user.get("companyId") or user.get("company_id"))
    if not project or not description:
        raise HTTPException(status_code=400, detail="Для закрытия сметной работы нужен объект и наименование работы")
    if not company_id:
        raise HTTPException(status_code=409, detail="Компания договорной позиции не определена")
    if not contract_item_id and not (estimate_item_key or "").strip():
        raise HTTPException(
            status_code=400,
            detail="Для закрытия работы выберите точную договорную позицию",
        )

    base_sql = f"""SELECT bci.id, bci.contract_id, bci.description, bci.unit, bci.quantity,
                         {amount_column("bci", "price_brigade", cur)} AS price_brigade,
                         bci.done_quantity, bc.project_name, bc.brigade_name,
                         COALESCE(bci.work_package,'') AS work_package,
                         {amount_column("bci", "price_smeta", cur)} AS price_smeta,
                         to_jsonb(bci)->>'source_type' AS issued_source
                  FROM brigade_contract_items bci
                  JOIN brigade_contracts bc ON bc.id=bci.contract_id
                  WHERE bc.company_id=%s
                    AND bc.project_name=%s
                    AND COALESCE(NULLIF(bci.work_package,''),'Основная')=%s
                    AND COALESCE(bc.status,'') NOT IN ('Аннулирован','Удалён','Удален')
                    AND (bc.contractor_id=%s OR EXISTS (
                        SELECT 1 FROM user_company_roles legacy_link
                         WHERE legacy_link.company_id=bc.company_id
                           AND legacy_link.user_id=%s
                           AND legacy_link.staff_id=bc.contractor_id
                           AND COALESCE(legacy_link.active, TRUE) IS TRUE
                           -- Never reinterpret a canonical user id as a staff
                           -- id when the numeric identifiers happen to collide.
                           AND NOT EXISTS (
                               SELECT 1 FROM users canonical_user
                                WHERE canonical_user.id=bc.contractor_id
                           )
                    ))"""
    # Keep the canonical user-id match and add a same-company active staff
    # bridge for contracts created before contractor_id was normalized.
    params = [company_id, project, work_package, user_id, user_id]
    if contract_item_id:
        base_sql += " AND bci.id=%s"
        params.append(contract_item_id)
    else:
        base_sql += " AND COALESCE(bci.estimate_item_key,'')=%s"
        params.append((estimate_item_key or "").strip())
    cur.execute(base_sql + " LIMIT 2", tuple(params))
    row = cur.fetchone()
    if row and not contract_item_id and cur.fetchone():
        raise HTTPException(409, "Найдено несколько назначений. Выберите конкретную позицию договора.")
    if not row:
        raise HTTPException(
            status_code=403,
            detail="Эта работа не назначена исполнителю в договорных позициях. Назначьте работу через договор/распределение перед закрытием ЖПР.",
        )
    return dict(row) if isinstance(row, dict) else {
        "id": row[0],
        "contract_id": row[1],
        "description": row[2],
        "unit": row[3],
        "quantity": row[4],
        "price_brigade": row[5],
        "done_quantity": row[6],
        "project_name": row[7],
        "brigade_name": row[8],
        "work_package": row[9],
        "price_smeta": row[10],
        "issued_source": row[11],
    }


def _validate_contract_item_capacity(contract_item: dict, requested_qty: float, current_qty: float = 0):
    plan_qty = _float_or_zero(contract_item.get("quantity"))
    done_qty = _float_or_zero(contract_item.get("done_quantity"))
    requested_qty = _float_or_zero(requested_qty)
    current_qty = _float_or_zero(current_qty)
    if plan_qty <= 0:
        raise HTTPException(status_code=400, detail="В договорной позиции нет планового объёма. Сначала исправьте договорную позицию.")
    available = max(0, plan_qty - done_qty + current_qty)
    if requested_qty > available + 0.000001:
        raise HTTPException(
            status_code=400,
            detail=f"Нельзя закрыть больше назначенного объёма: доступно {available:g}, отправлено {requested_qty:g}",
        )


def _sync_contract_item_done(cur, contract_item_id, delta_qty: float):
    if not contract_item_id or abs(_float_or_zero(delta_qty)) < 0.000001:
        return
    cur.execute("""UPDATE brigade_contract_items
                   SET done_quantity = GREATEST(0, LEAST(COALESCE(quantity,0), COALESCE(done_quantity,0)+%s))
                   WHERE id=%s""", (_float_or_zero(delta_qty), contract_item_id))


def _recalculate_contract_item_done_from_work_journal(cur, contract_item_id):
    if not contract_item_id:
        return
    cur.execute("""SELECT COALESCE(SUM(COALESCE(quantity,0)),0) AS qty
                   FROM work_journal
                   WHERE contract_item_id=%s AND COALESCE(status,'')='Подтверждено'""",
                (contract_item_id,))
    row = cur.fetchone()
    confirmed_qty = _float_or_zero((row.get("qty") if isinstance(row, dict) else row[0]) if row else 0)
    cur.execute("""UPDATE brigade_contract_items
                   SET done_quantity = GREATEST(0, LEAST(COALESCE(quantity,0), %s))
                   WHERE id=%s""", (confirmed_qty, contract_item_id))


def _recalculate_estimate_item_done_from_work_journal(cur, work_row: dict, *, strict_key=False):
    if not work_row:
        return False
    company_id = work_row.get("company_id")
    if type(company_id) is not int or company_id <= 0:
        return False
    estimate_id = work_row.get("estimate_id") or work_row.get("estimateId")
    if not estimate_id:
        return False
    target_key = str(work_row.get("estimate_item_key") or work_row.get("estimateItemKey") or "").strip()
    target_section = str(work_row.get("section_name") or work_row.get("sectionName") or "").strip()
    target_name = str(work_row.get("estimate_item_name") or work_row.get("estimateItemName") or work_row.get("description") or "").strip()
    cur.execute("SELECT sections_json FROM estimates WHERE id=%s AND company_id=%s FOR UPDATE", (estimate_id, company_id))
    est_row = cur.fetchone()
    if not est_row:
        return False
    raw_sections = est_row.get("sections_json") if isinstance(est_row, dict) else est_row[0]
    try:
        sections = json.loads(raw_sections) if isinstance(raw_sections, str) else (raw_sections or [])
    except Exception:
        return False

    target = None
    fallback = None
    section_key = target_section.lower()
    name_key = target_name.lower()
    for section_idx, section in enumerate(sections or []):
        if not isinstance(section, dict):
            continue
        section_name = str(section.get("name") or "").strip()
        for item_idx, item in enumerate(section.get("items") or []):
            if not isinstance(item, dict):
                continue
            item_name = str(item.get("name") or item.get("description") or "").strip()
            keys = _estimate_item_key_candidates(item, estimate_id, section_idx, item_idx)
            if target_key and target_key in keys:
                target = (section, item, section_name, item_name, target_key)
                break
            if not (strict_key and target_key) and name_key and item_name.lower() == name_key:
                if not section_key or section_name.lower() == section_key:
                    target = (section, item, section_name, item_name, keys[0] if keys else "")
                    break
                fallback = fallback or (section, item, section_name, item_name, keys[0] if keys else "")
        if target:
            break
    if not target:
        target = fallback
    if not target:
        return False

    _section, item, section_name, item_name, canonical_key = target
    if canonical_key:
        cur.execute("""SELECT COALESCE(SUM(COALESCE(quantity,0)),0) AS qty
                       FROM work_journal
                       WHERE estimate_id=%s AND company_id=%s
                         AND COALESCE(status,'')='Подтверждено'
                         AND COALESCE(estimate_item_key,'')=%s""",
                    (estimate_id, company_id, canonical_key))
    else:
        cur.execute("""SELECT COALESCE(SUM(COALESCE(quantity,0)),0) AS qty
                       FROM work_journal
                       WHERE estimate_id=%s AND company_id=%s
                         AND COALESCE(status,'')='Подтверждено'
                         AND COALESCE(section_name,'')=%s
                         AND COALESCE(NULLIF(estimate_item_name,''), description, '')=%s""",
                    (estimate_id, company_id, section_name, item_name))
    row = cur.fetchone()
    confirmed_qty = _float_or_zero((row.get("qty") if isinstance(row, dict) else row[0]) if row else 0)
    plan_qty = _safe_float(item.get("quantity"))
    if plan_qty > 0:
        confirmed_qty = min(confirmed_qty, plan_qty)
    if abs(_safe_float(item.get("doneQuantity")) - confirmed_qty) < 0.000001:
        return False
    item["doneQuantity"] = confirmed_qty
    cur.execute("UPDATE estimates SET sections_json=%s WHERE id=%s AND company_id=%s",
                (json.dumps(sections, ensure_ascii=False), estimate_id, company_id))
    return True


def _work_material_key(material: dict, cur=None, project: str = "", *, company_id=None):
    name = (material.get("name") or "").strip()
    unit = (material.get("unit") or "").strip()
    package = (material.get("workPackage") or material.get("work_package") or "").strip().lower()
    if cur is not None and project:
        return (
            _material_control_key_resolved(cur, project, name, unit, company_id=company_id),
            package,
        )
    return (
        name.lower(),
        unit.lower(),
        package,
    )


def _work_material_map(items, cur=None, project: str = "", *, company_id=None):
    mapped = {}
    for material in items or []:
        key = _work_material_key(material, cur, project, company_id=company_id)
        if not key[0]:
            continue
        current = mapped.get(key)
        if current:
            current["quantity"] = _float_or_zero(current.get("quantity")) + _float_or_zero(material.get("quantity"))
        else:
            mapped[key] = {**material, "quantity": _float_or_zero(material.get("quantity"))}
    return mapped


def _scale_work_materials(items, ratio: float):
    scaled = []
    for material in items or []:
        qty = _float_or_zero(material.get("quantity"))
        if qty <= 0:
            continue
        item = {**material, "quantity": round(qty * ratio, 6)}
        for field in ("personalQuantity", "warehouseQuantity"):
            if field in material:
                item[field] = round(_float_or_zero(material.get(field)) * ratio, 6)
        sources = material.get("warehouseSources")
        if isinstance(sources, list):
            item["warehouseSources"] = [
                {**source, "quantity": round(_float_or_zero(source.get("quantity")) * ratio, 6)}
                for source in sources if isinstance(source, dict) and _float_or_zero(source.get("quantity")) > 0
            ]
        scaled.append(item)
    return scaled


def _restore_material_work_writeoff(cur, project: str, material: dict, work_row: dict, date_value: str, actor_name: str = ""):
    name = material.get("name") or ""
    qty = _float_or_zero(material.get("quantity"))
    unit = material.get("unit") or "шт"
    work_package = (material.get("workPackage") or material.get("work_package") or work_row.get("work_package") or "").strip()
    master_name = work_row.get("master_name") or ""
    master_id = work_row.get("master_id")
    company_id = _positive_int_or_none(work_row.get("company_id"))
    if not company_id:
        raise HTTPException(status_code=409, detail="Компания ЖПР не определена")
    if not name or qty <= 0:
        return
    split_personal = _float_or_zero(material.get("personalQuantity"))
    split_warehouse = _float_or_zero(material.get("warehouseQuantity"))
    has_split = "personalQuantity" in material or "warehouseQuantity" in material
    sources = material.get("warehouseSources")
    if isinstance(sources, list):
        if split_personal > 0:
            insert_movement(cur,
                company_id=company_id, project_id=work_row.get("project_id"), material=name,
                movement_type="корректировка списания мастера", quantity=split_personal, unit=unit, date=date_value or None,
                project=project, issued_to=master_name, issued_by=actor_name or master_name,
                work_package=work_package, date_time=movement_timestamp())
        for source in sources:
            if not isinstance(source, dict):
                continue
            source_qty = _float_or_zero(source.get("quantity"))
            if source_qty <= 0:
                continue
            source_id = _positive_int_or_none(source.get("id"))
            source_unit = source.get("unit") or unit
            source_price = _float_or_zero(source.get("price"))
            source_row = None
            if source_id:
                cur.execute(
                    """SELECT id FROM materials
                       WHERE id=%s AND company_id=%s AND project=%s
                         AND COALESCE(work_package,'')=%s
                       FOR UPDATE""",
                    (source_id, company_id, project, work_package),
                )
                source_row = cur.fetchone()
            if source_row:
                cur.execute("UPDATE materials SET quantity=COALESCE(quantity,0)+%s WHERE id=%s", (source_qty, source_row["id"]))
            else:
                cur.execute(
                    """INSERT INTO materials
                       (company_id,name,unit,quantity,price,min_quantity,project,category,work_package)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (company_id, name, source_unit, source_qty, source_price, 0,
                     project, "Возврат", work_package),
                )
            insert_movement(cur,
                company_id=company_id, project_id=work_row.get("project_id"), material=name,
                movement_type="возврат (корректировка работы)", quantity=source_qty, unit=source_unit,
                date=date_value or None, project=project, issued_by=actor_name or master_name,
                work_package=work_package, date_time=movement_timestamp())
        return
    if has_split:
        if split_personal > 0:
            insert_movement(cur,
                company_id=company_id, project_id=work_row.get("project_id"), material=name,
                movement_type="корректировка списания мастера", quantity=split_personal, unit=unit, date=date_value or None,
                project=project, issued_to=master_name, issued_by=actor_name or master_name,
                work_package=work_package, date_time=movement_timestamp())
        if split_warehouse > 0:
            mat = _stock_row_by_material_key(
                cur,
                project=project,
                material_name=name,
                unit=unit,
                work_package=work_package,
                company_id=company_id,
            )
            if mat:
                mat_id = mat.get("id") if isinstance(mat, dict) else mat[0]
                cur.execute("UPDATE materials SET quantity=COALESCE(quantity,0)+%s, unit=COALESCE(NULLIF(unit,''),%s) WHERE id=%s", (split_warehouse, unit, mat_id))
            else:
                cur.execute("INSERT INTO materials (company_id,name,unit,quantity,price,min_quantity,project,category,work_package) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                            (company_id, name, unit, split_warehouse, _float_or_zero(material.get("warehouseUnitPrice") or material.get("sourcePrice")), 0, project, "Возврат", work_package))
            insert_movement(cur,
                company_id=company_id, project_id=work_row.get("project_id"), material=name,
                movement_type="возврат (корректировка работы)", quantity=split_warehouse, unit=unit, date=date_value or None,
                project=project, issued_by=actor_name or master_name, work_package=work_package,
                date_time=movement_timestamp())
        return

    # Legacy rows did not persist the split. Preserve their historical
    # behaviour, but use the scoped balance only as a fallback for those rows.
    personal_balance = _personal_material_balance(
        cur, project, master_id, master_name, name, work_package, unit, company_id=company_id
    )
    if personal_balance["issued"] > 0:
        insert_movement(cur,
            company_id=company_id, project_id=work_row.get("project_id"), material=name,
            movement_type="корректировка списания мастера", quantity=qty, unit=unit, date=date_value or None,
            project=project, issued_to=master_name, issued_by=actor_name or master_name,
            work_package=work_package, date_time=movement_timestamp())
        return
    mat = _stock_row_by_material_key(
        cur,
        project=project,
        material_name=name,
        unit=unit,
        work_package=work_package,
        company_id=company_id,
    )
    if mat:
        mat_id = mat.get("id") if isinstance(mat, dict) else mat[0]
        cur.execute("UPDATE materials SET quantity=COALESCE(quantity,0)+%s, unit=COALESCE(NULLIF(unit,''),%s) WHERE id=%s", (qty, unit, mat_id))
    else:
        cur.execute("INSERT INTO materials (company_id,name,unit,quantity,price,min_quantity,project,category,work_package) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                    (company_id, name, unit, qty, 0, 0, project, "Возврат", work_package))
    insert_movement(cur,
        company_id=company_id, project_id=work_row.get("project_id"), material=name,
        movement_type="возврат (корректировка работы)", quantity=qty, unit=unit, date=date_value or None,
        project=project, issued_by=actor_name or master_name, work_package=work_package,
        date_time=movement_timestamp())


def _apply_work_material_delta(cur, work_row: dict, old_items, new_items, current_user: dict, date_value: str):
    project = work_row.get("project") or ""
    if not project:
        return
    old_map = _work_material_map(old_items, cur, project, company_id=work_row.get("company_id"))
    new_map = _work_material_map(new_items, cur, project, company_id=work_row.get("company_id"))
    changes = []
    for key in set(old_map.keys()) | set(new_map.keys()):
        old_material = old_map.get(key) or {}
        new_material = new_map.get(key) or {}
        delta = round(_float_or_zero(new_material.get("quantity")) - _float_or_zero(old_material.get("quantity")), 6)
        if abs(delta) < 0.000001:
            continue
        changes.append((delta, old_material, new_material))
    if not changes:
        return
    is_worker = (current_user.get("role") or "") in WORKER_EXECUTION_ROLES
    for delta, old_material, new_material in changes:
        base = new_material or old_material
        material = {**base, "quantity": abs(delta)}
        if delta < 0:
            old_sources = old_material.get("warehouseSources")
            new_sources = new_material.get("warehouseSources")
            if isinstance(old_sources, list):
                new_by_id = {
                    _positive_int_or_none(source.get("id")): source
                    for source in (new_sources or [])
                    if isinstance(source, dict) and _positive_int_or_none(source.get("id"))
                }
                source_diffs = []
                for source in old_sources:
                    if not isinstance(source, dict):
                        continue
                    source_id = _positive_int_or_none(source.get("id"))
                    if not source_id:
                        continue
                    old_qty = _float_or_zero(source.get("quantity"))
                    new_qty = _float_or_zero((new_by_id.get(source_id) or {}).get("quantity"))
                    difference = round(old_qty - new_qty, 6)
                    if difference > 0:
                        source_diffs.append({**source, "quantity": difference})
                material["warehouseSources"] = source_diffs
            if "personalQuantity" in old_material or "personalQuantity" in new_material:
                material["personalQuantity"] = max(0, round(_float_or_zero(old_material.get("personalQuantity")) - _float_or_zero(new_material.get("personalQuantity")), 6))
            if "warehouseQuantity" in old_material or "warehouseQuantity" in new_material:
                material["warehouseQuantity"] = max(0, round(_float_or_zero(old_material.get("warehouseQuantity")) - _float_or_zero(new_material.get("warehouseQuantity")), 6))
        if delta > 0:
            if not is_worker:
                raise HTTPException(
                    status_code=403,
                    detail="Увеличивать списание материалов в ЖПР может только исполнитель: мастер, субподрядчик или бригадир.",
                )
            master_name = work_row.get("master_name") or ""
            master_id = work_row.get("master_id")
            work_package = material.get("workPackage") or material.get("work_package") or work_row.get("work_package") or ""
            if master_id and str(master_id) != str(current_user.get("id") or ""):
                raise HTTPException(status_code=403, detail="Нельзя списывать материалы за другого исполнителя")
            if master_name and master_name != (current_user.get("name") or ""):
                raise HTTPException(status_code=403, detail="Нельзя списывать материалы за другого исполнителя")
            _apply_material_work_writeoff(cur, project, material, current_user, date_value, master_name, project_id=work_row.get("project_id"))
        else:
            _restore_material_work_writeoff(cur, project, material, work_row, date_value, current_user.get("name") or "")


def _work_journal_duplicate(cur, project, room_id=None, room_name="", estimate_item_key="", description="", work_package="", exclude_id=None, company_id=None, on_date=None, allow_confirmed_same_day=False):
    project = (project or "").strip()
    room_name = (room_name or "").strip()
    estimate_item_key = (estimate_item_key or "").strip()
    description = (description or "").strip()
    work_package = (work_package or "").strip()
    on_date = str(on_date or "").strip()[:10]
    # The same-day exception is only valid for an explicitly unassigned report.
    # A real room_id must keep the normal duplicate guard even when the label says "Без помещения".
    allow_confirmed_same_day = bool(
        allow_confirmed_same_day and not room_id and room_name == "Без помещения"
    )
    if not project or (not room_id and not room_name) or (not estimate_item_key and not description):
        return None

    exclude_sql = " AND id<>%s" if exclude_id else ""
    exclude_params = [exclude_id] if exclude_id else []
    package_sql = " AND COALESCE(work_package,'')=%s" if work_package else ""
    package_params = [work_package] if work_package else []
    company_sql = " AND company_id=%s" if company_id else ""
    company_params = [company_id] if company_id else []
    # A confirmed report from another day is the next volume. A report still
    # waiting for review, and a confirmed report of this same day, stay duplicates.
    open_sql = " AND COALESCE(status,'') NOT IN ('Отклонено','Аннулировано')"
    open_params = []
    if on_date:
        if allow_confirmed_same_day:
            open_sql += " AND COALESCE(status,'') <> 'Подтверждено'"
        else:
            open_sql += " AND NOT (COALESCE(status,'')='Подтверждено' AND LEFT(COALESCE(date,''),10)<>%s)"
            open_params.append(on_date)

    target_sql = "COALESCE(estimate_item_key,'')=%s" if estimate_item_key else "LOWER(TRIM(description))=LOWER(TRIM(%s))"
    target_value = estimate_item_key if estimate_item_key else description

    if room_id:
        cur.execute(f"""SELECT id, master_name, status, room_name, work_package, master_id FROM work_journal
                       WHERE project=%s AND room_id=%s AND {target_sql}
                         {open_sql}{company_sql}{package_sql}{exclude_sql}
                       LIMIT 1""", [project, room_id, target_value] + open_params + company_params + package_params + exclude_params)
        duplicate = cur.fetchone()
        if duplicate:
            return duplicate

    if room_name:
        cur.execute(f"""SELECT id, master_name, status, room_name, work_package, master_id FROM work_journal
                       WHERE project=%s AND LOWER(TRIM(COALESCE(room_name,'')))=LOWER(TRIM(%s)) AND {target_sql}
                         {open_sql}{company_sql}{package_sql}{exclude_sql}
                       LIMIT 1""", [project, room_name, target_value] + open_params + company_params + package_params + exclude_params)
        duplicate = cur.fetchone()
        if duplicate:
            return duplicate

    return None


def _project_has_rooms(cur, project_name: str, company_id=None, project_id=None) -> bool:
    company_id = _positive_int_or_none(company_id)
    project_id = _positive_int_or_none(project_id)
    if not company_id:
        return False
    if project_id:
        cur.execute(
            "SELECT COUNT(*) FROM rooms WHERE company_id=%s AND project_id=%s",
            (company_id, project_id),
        )
    else:
        cur.execute(
            """SELECT COUNT(*) FROM rooms r
               JOIN projects p ON p.id=r.project_id AND p.company_id=r.company_id
               WHERE r.company_id=%s AND p.name=%s""",
            (company_id, project_name or ""),
        )
    row = cur.fetchone()
    if isinstance(row, dict):
        count = row.get("count")
    else:
        count = row[0] if row else 0
    return int(count or 0) > 0


def _raise_work_journal_duplicate(duplicate):
    if not duplicate:
        return
    row_id = _row_get(duplicate, "id", 0)
    master_name = _row_get(duplicate, "master_name", 1, "") or "исполнитель"
    status = str(_row_get(duplicate, "status", 2, "") or "").strip()
    room_name = _row_get(duplicate, "room_name", 3, "") or ""
    room_part = (" в помещении «" + str(room_name) + "»") if room_name else " по выбранному помещению"
    marker = ". Запись №" + str(row_id) + " (" + str(master_name) + ")"
    if status in ("", "Новый", "Черновик", "На проверке"):
        detail = "Эта работа уже отправлена и ждёт проверки" + room_part + ". Дождитесь решения прораба или директора" + marker
    elif status == "Подтверждено":
        detail = "За этот день работа уже принята" + room_part + ". Следующий объём можно сдать в другой день" + marker
    else:
        detail = "Эта работа уже заведена" + room_part + marker
    raise HTTPException(status_code=409, detail=detail)


def _room_work_duplicate(cur, project, room_id=None, room_name="", estimate_item_key="", description="", work_package="", exclude_work_journal_id=None, family_journal_ids=None, *, company_id, on_date=None, allow_confirmed_same_day=False):
    project = (project or "").strip()
    room_name = (room_name or "").strip()
    estimate_item_key = (estimate_item_key or "").strip()
    description = (description or "").strip()
    work_package = (work_package or "").strip()
    on_date = str(on_date or "").strip()[:10]
    if not project or (not room_id and not room_name) or (not estimate_item_key and not description):
        return None

    target_sql = "COALESCE(estimate_item_key,'')=%s" if estimate_item_key else "LOWER(TRIM(description))=LOWER(TRIM(%s))"
    target_value = estimate_item_key if estimate_item_key else description
    package_sql = " AND COALESCE(work_package,'')=%s" if work_package else ""
    package_params = [work_package] if work_package else []
    exclude_sql = " AND COALESCE(work_journal_id,0)<>%s" if exclude_work_journal_id else ""
    exclude_params = [exclude_work_journal_id] if exclude_work_journal_id else []
    open_sql = " AND COALESCE(status,'') NOT IN ('Отклонено','Аннулировано')"
    open_params = []
    if on_date:
        if allow_confirmed_same_day:
            open_sql += " AND COALESCE(status,'') <> 'Подтверждено'"
        else:
            open_sql += " AND NOT (COALESCE(status,'')='Подтверждено' AND LEFT(COALESCE(date,''),10)<>%s)"
            open_params.append(on_date)

    if family_journal_ids:
        exclude_sql += " AND COALESCE(work_journal_id,0)<>ALL(%s)"
        exclude_params.append(family_journal_ids)

    owner_company_id = _positive_int_or_none(company_id)
    if not owner_company_id:
        raise HTTPException(status_code=409, detail="Компания работы не определена")

    if room_id:
        cur.execute(f"""SELECT id, master_name, status, room_name, work_package FROM room_works
                        WHERE project=%s AND company_id=%s AND room_id=%s AND {target_sql}
                          {open_sql}{package_sql}{exclude_sql}
                        LIMIT 1""", [project, owner_company_id, room_id, target_value] + open_params + package_params + exclude_params)
        duplicate = cur.fetchone()
        if duplicate:
            return duplicate

    if room_name:
        cur.execute(f"""SELECT id, master_name, status, room_name, work_package FROM room_works
                        WHERE project=%s AND company_id=%s AND LOWER(TRIM(COALESCE(room_name,'')))=LOWER(TRIM(%s)) AND {target_sql}
                          {open_sql}{package_sql}{exclude_sql}
                        LIMIT 1""", [project, owner_company_id, room_name, target_value] + open_params + package_params + exclude_params)
        duplicate = cur.fetchone()
        if duplicate:
            return duplicate
    return None


def _sync_room_work_from_journal(cur, work_row: dict, *, family_journal_ids=None, allow_confirmed_same_day=False):
    if not work_row:
        return
    work_journal_id = work_row.get("id")
    room_id = work_row.get("room_id")
    room_name = (work_row.get("room_name") or "").strip()
    project = (work_row.get("project") or "").strip()
    description = (work_row.get("description") or "").strip()
    estimate_item_key = (work_row.get("estimate_item_key") or "").strip()
    work_package = (work_row.get("work_package") or "").strip()

    if not room_id and not room_name:
        if work_journal_id:
            cur.execute("DELETE FROM room_works WHERE work_journal_id=%s", (work_journal_id,))
        return

    try:
        from backend.features.room_ownership.access import resolve_stored_project_owner
    except ModuleNotFoundError:
        from features.room_ownership.access import resolve_stored_project_owner
    owner = resolve_stored_project_owner(
        cur, work_row.get("company_id"), project, work_row.get("project_id"),
    )
    duplicate = _room_work_duplicate(
        cur,
        project,
        room_id=room_id,
        room_name=room_name,
        estimate_item_key=estimate_item_key,
        description=description,
        work_package=work_package,
        exclude_work_journal_id=work_journal_id,
        family_journal_ids=family_journal_ids,
        company_id=owner["companyId"],
        on_date=str(work_row.get("date") or "")[:10],
        allow_confirmed_same_day=allow_confirmed_same_day,
    )
    if duplicate:
        _raise_work_journal_duplicate(duplicate)

    cur.execute("SELECT id FROM room_works WHERE work_journal_id=%s", (work_journal_id,))
    existing = cur.fetchone()
    payload = (
        room_id,
        project,
        room_name,
        work_row.get("master_id"),
        work_row.get("master_name"),
        description,
        work_row.get("surface") or "",
        work_row.get("unit") or "",
        work_row.get("quantity") or 0,
        work_row.get("price_per_unit") or 0,
        work_row.get("total") or 0,
        work_row.get("date") or "",
        work_row.get("status") or "На проверке",
        work_row.get("photo_url") or "",
        work_row.get("confirmed_by") or "",
        work_journal_id,
        work_package,
        estimate_item_key,
        owner["companyId"],
        owner["id"],
    )
    if existing:
        cur.execute("""UPDATE room_works
                       SET room_id=%s, project=%s, room_name=%s, master_id=%s, master_name=%s,
                           description=%s, surface=%s, unit=%s, quantity=%s, price_per_unit=%s,
                           total=%s, date=%s, status=%s, photo_url=%s, confirmed_by=%s,
                           work_journal_id=%s, work_package=%s, estimate_item_key=%s,
                           company_id=%s, project_id=%s
                       WHERE work_journal_id=%s""", payload + (work_journal_id,))
    else:
        cur.execute("""INSERT INTO room_works
                       (room_id,project,room_name,master_id,master_name,description,surface,unit,quantity,price_per_unit,total,date,status,photo_url,confirmed_by,work_journal_id,work_package,estimate_item_key,company_id,project_id)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""", payload)


def _work_journal_sync_row(cur, work_journal_id: int):
    if not work_journal_id:
        return None
    cur.execute("""SELECT id, master_id, master_name, project, description, surface, unit, quantity,
                          price_per_unit, total, date, status, photo_url, confirmed_by,
                          room_id, room_name, work_package, estimate_item_key, contract_item_id, estimate_id,
                          section_name, estimate_item_name, hidden_work, materials_used, project_docs,
                          customer_price_per_unit, customer_total, company_id
                   FROM work_journal WHERE id=%s""", (work_journal_id,))
    row = cur.fetchone()
    if not row:
        return None
    if isinstance(row, dict):
        return dict(row)
    cols = [d[0] for d in cur.description]
    return dict(zip(cols, row))


def _confirmed_hidden_work_photo(cur, work_row):
    """Only carry a protected journal photo from the same company and site."""
    photo = str(work_row.get("photo_url") or "").strip()
    match = re.fullmatch(r"/tenant-files/([1-9][0-9]{0,17})/content", photo)
    if not match or work_row.get("status") != "Подтверждено" or not work_row.get("id"):
        return ""
    cur.execute("""SELECT 1 FROM work_journal w JOIN file_ownership f
                      ON f.company_id=w.company_id AND f.project_id=w.project_id
                    WHERE w.id=%s AND w.company_id=%s AND w.photo_url=%s
                      AND f.id=%s AND f.context='work-journal' AND f.deletion_status='active'
                      AND f.content_type LIKE 'image/%%'""",
                (work_row["id"], work_row["company_id"], photo, int(match[1])))
    return photo if cur.fetchone() else ""


def _sync_hidden_work_act_from_journal(cur, work_row: dict, *, exact_journal_only=False):
    if not work_row or not work_row.get("hidden_work"):
        return 0
    work_journal_id = work_row.get("id")
    company_id = _positive_int_or_none(work_row.get("company_id") or work_row.get("companyId"))
    project_name = (work_row.get("project") or "").strip()
    work_name = (work_row.get("description") or "").strip()
    if not company_id or not project_name or not work_name:
        return 0

    existing = None
    if work_journal_id:
        cur.execute("""SELECT id, COALESCE(status,'Черновик') FROM hidden_works_acts
                        WHERE company_id=%s AND work_journal_id=%s LIMIT 1""", (company_id, work_journal_id))
        existing = cur.fetchone()
    # One estimate item can be performed in several rooms. A linked act belongs
    # to its own journal entry even when work, date and brigade all coincide.
    if not existing and not work_journal_id and not exact_journal_only and work_row.get("estimate_id"):
        cur.execute("""SELECT id, COALESCE(status,'Черновик') FROM hidden_works_acts
                       WHERE company_id=%s AND estimate_id=%s AND work_name=%s AND work_journal_id IS NULL LIMIT 1""",
                    (company_id, work_row.get("estimate_id"), work_name))
        existing = cur.fetchone()
    if not existing and not work_journal_id and not exact_journal_only:
        cur.execute("""SELECT id, COALESCE(status,'Черновик') FROM hidden_works_acts
                       WHERE company_id=%s AND project_name=%s AND work_name=%s AND COALESCE(brigade,'')=%s
                         AND work_date IS NOT DISTINCT FROM %s AND work_journal_id IS NULL LIMIT 1""",
                    (company_id, project_name, work_name, work_row.get("master_name") or "", work_row.get("date") or None))
        existing = cur.fetchone()
    quantity = work_row.get("quantity") or 0
    unit = work_row.get("unit") or ""
    price_per_unit = work_row.get("customer_price_per_unit") or work_row.get("price_per_unit") or 0
    total = work_row.get("customer_total") or work_row.get("total") or 0
    work_date = work_row.get("date") or None
    section_name = work_row.get("section_name") or work_row.get("work_package") or ""
    work_package = (work_row.get("work_package") or "Основная").strip() or "Основная"
    brigade = work_row.get("master_name") or ""
    materials_used = work_row.get("materials_used") or ""
    project_docs = work_row.get("project_docs") or ""
    estimate_id = work_row.get("estimate_id")
    photo = _confirmed_hidden_work_photo(cur, work_row)

    if existing:
        act_id = existing.get("id") if isinstance(existing, dict) else existing[0]
        status = existing.get("status") if isinstance(existing, dict) else existing[1]
        if status not in ("Подписан", "Аннулирован"):
            require_act_quantity(quantity)
            cur.execute("""UPDATE hidden_works_acts
                           SET project_name=%s, estimate_id=%s, work_name=%s, section_name=%s, work_package=%s,
                               brigade=%s, quantity=%s, unit=%s, price_per_unit=%s, total=%s,
                               work_date=%s, materials_used=%s, project_docs=%s, work_journal_id=%s,
                               photos=CASE WHEN COALESCE(photos,'')='' AND COALESCE(status,'Черновик')='Черновик'
                                    AND COALESCE(signed_customer,'')='' AND COALESCE(signed_supervisor,'')=''
                                    AND COALESCE(signed_contractor,'')='' AND COALESCE(signed_subcontractor,'')=''
                                    THEN COALESCE(NULLIF(%s,''),photos) ELSE photos END
                           WHERE id=%s AND company_id=%s""",
                        (project_name, estimate_id, work_name, section_name, work_package, brigade, quantity, unit,
                         price_per_unit, total, work_date, materials_used, project_docs, work_journal_id, photo, act_id, company_id))
        return 0

    require_act_quantity(quantity)
    cur.execute("SELECT COUNT(*) AS count FROM hidden_works_acts WHERE company_id=%s AND project_name=%s", (company_id, project_name))
    count_row = cur.fetchone()
    existing_count = count_row.get("count") if isinstance(count_row, dict) else count_row[0]
    next_num = (existing_count or 0) + 1
    act_number = "АОСР-" + str(next_num) + (("/" + str(estimate_id)) if estimate_id else "")
    cur.execute("""INSERT INTO hidden_works_acts
                   (company_id, project_name, estimate_id, act_number, work_name, section_name, brigade,
                    work_package, quantity, unit, price_per_unit, total, work_date, materials_used, project_docs,
                    photos, status, work_journal_id)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (company_id, project_name, estimate_id, act_number, work_name, section_name, brigade,
                 work_package, quantity, unit, price_per_unit, total, work_date, materials_used, project_docs,
                 photo, "Черновик", work_journal_id))
    return 1


def _mark_room_work_rejected(cur, work_journal_id: int, confirmed_by: str = ""):
    if not work_journal_id:
        return
    cur.execute("UPDATE room_works SET status='Отклонено', confirmed_by=%s WHERE work_journal_id=%s", (confirmed_by or "", work_journal_id))


def _lock_legacy_work_settlement(cur):
    try:
        from backend.features.material_traceability.guards import lock_distribution_compatible_stock
    except ModuleNotFoundError:
        from features.material_traceability.guards import lock_distribution_compatible_stock
    lock_distribution_compatible_stock(cur)


def _lock_brigade_settlement_actor(cur, user, contract_id, roles, company, mode):
    cur.execute('SELECT company_id FROM brigade_contracts WHERE id=%s', (_positive_int_or_none(contract_id),))
    owner = cur.fetchone()
    if owner and company and _positive_int_or_none(company) != _row_get(owner, 'company_id', 0):
        raise HTTPException(404, 'Договор не найден')
    if owner:
        cur.execute('SELECT 1 FROM user_company_roles WHERE user_id=%s AND company_id=%s AND COALESCE(active,TRUE)',
                    (user.get('id'), _row_get(owner, 'company_id', 0)))
        if not cur.fetchone():
            raise HTTPException(404, 'Договор не найден')
    contract, actor, _ = _resolve_brigade_contract_actor(cur, user, contract_id, roles,
        x_company_id=company, x_company_mode=mode, for_update=False)
    if not has_package_access(actor, contract['workPackage']):
        raise HTTPException(403, 'Нет доступа к пакету договора')
    work_material_access.lock_actor(cur, actor)
    try:
        from backend.features.material_traceability.guards import lock_distribution_compatible_stock
    except ModuleNotFoundError:
        from features.material_traceability.guards import lock_distribution_compatible_stock
    lock_distribution_compatible_stock(cur)


def _require_work_journal_stock_actor(cur, actors, allowed_roles, require_membership=False):
    # Authorize first, then use the same lock order as returns/distributions,
    # before mutation scope takes any project or work-journal row locks.
    _, _, require_project_write_actor = _project_access_helpers()
    actor = require_project_write_actor(actors, allowed_roles)
    if work_material_runtime.enabled() or require_membership:
        work_material_access.lock_actor(cur, actor)
    # Same order as interim-act writers: ledger lock before stock tables.
    lock_act_writers(cur)
    try:
        from backend.features.material_traceability.guards import lock_distribution_compatible_stock
    except ModuleNotFoundError:
        from features.material_traceability.guards import lock_distribution_compatible_stock
    lock_distribution_compatible_stock(cur)
    return actor


def _resolve_work_journal_mutation(cur, current_user, journal_id, action_mode, x_company_id, x_company_mode, allowed_roles, require_membership=False):
    try:
        from backend.features.work_journal.service import resolve_work_journal_mutation_scope
        from backend.features.project_access.service import (
            require_project_parent_access,
            resolve_project_parent,
        )
    except ModuleNotFoundError:
        from features.work_journal.service import resolve_work_journal_mutation_scope
        from features.project_access.service import (
            require_project_parent_access,
            resolve_project_parent,
        )
    _, _, require_project_write_actor = _project_access_helpers()
    return resolve_work_journal_mutation_scope(
        cur,
        current_user,
        journal_id,
        action_mode=action_mode,
        x_company_id=x_company_id,
        x_company_mode=x_company_mode,
        allowed_roles=allowed_roles,
        deps={
            "resolve_work_company_context": _resolve_work_company_context,
            "effective_company_actors": effective_company_actors,
            "require_project_write_actor": lambda actors, roles: _require_work_journal_stock_actor(cur, actors, roles, require_membership),
            "resolve_project_parent": resolve_project_parent,
            "require_project_parent_access": require_project_parent_access,
            "full_view_roles": BRIGADE_FULL_VIEW_ROLES,
        },
    )


# Ключевые слова скрытых работ (резерв, если ИИ недоступен) — СНиП 12-01-2004
HIDDEN_WORK_KEYWORDS = [
    "арматур","армиров","бетонир","фундамент","основани","гидроизол","пароизол","теплоизол",
    "утеплен","стяжк","засыпк","обратн","грунт","свая","сваи","ростверк","монолит","опалубк",
    "закладн","заземлен","молниезащит","кабел","проводк","электропроводк","трубопровод","разводк",
    "канализац","водопровод","дренаж","вентиляц","воздуховод","штроб","закрыт","скрыт",
    "мембран","рулонн","праймер","битум","сеткa","сетк","каркас","анкер","дюбел","примыкан",
]


def _detect_hidden_by_keywords(name):
    n = (name or "").lower()
    return any(k in n for k in HIDDEN_WORK_KEYWORDS)


def _confirmed_execution_total_for_act(cur, master_id, master_name, project, work_package, period_start, period_end, company_id):
    def scalar(row, key="total"):
        if not row:
            return 0
        return row.get(key, 0) if isinstance(row, dict) else row[0]

    package = (work_package or "Основная").strip() or "Основная"
    cur.execute(
        f"""SELECT COALESCE(SUM({amount_column("work_journal", "execution_total", cur)}),0) AS total
           FROM work_journal
           WHERE company_id=%s AND project=%s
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
        (company_id, project, package, period_start, period_end, master_id, master_name),
    )
    confirmed_total = cents(scalar(cur.fetchone()) or 0)
    cur.execute(
        f"""SELECT COALESCE(SUM({amount_column("interim_acts", "total_amount", cur)}),0) AS total
           FROM interim_acts
           WHERE company_id=%s AND project=%s
             AND COALESCE(NULLIF(work_package,''),'Основная')=%s
             AND period_start=%s
             AND period_end=%s
             AND COALESCE(status,'') <> 'Аннулирован'
             AND COALESCE(source_type,'') <> %s
             AND %s::int IS NOT NULL AND master_id=%s""",
        (company_id, project, package, period_start, period_end, DAILY_WORK_ACT_SOURCE_TYPE, master_id, master_id),
    )
    already_acted = cents(scalar(cur.fetchone()) or 0)
    return max(0, confirmed_total - already_acted)


def _sync_daily_interim_act_group(cur, *, project, company_id=None, master_id=None, master_name="", work_package="", work_date=""):
    project = (project or "").strip()
    work_date = str(work_date or "").strip()
    package = (work_package or "Основная").strip() or "Основная"
    master_name_key = (master_name or "").strip().lower()
    company_id = _positive_int_or_none(company_id)
    try:
        master_id_value = int(master_id) if master_id not in (None, "", 0, "0") else None
    except Exception:
        master_id_value = None
    if not company_id or not project or not work_date or (not master_id_value and not master_name_key):
        return None

    lock_act_writers(cur)
    master_filter = "master_id=%s" if master_id_value else "LOWER(TRIM(COALESCE(master_name,'')))=%s"
    master_param = master_id_value if master_id_value else master_name_key
    cur.execute(
        f"""SELECT id, COALESCE(status,'Новый') AS status
            FROM interim_acts
            WHERE company_id=%s
              AND project=%s
              AND COALESCE(NULLIF(work_package,''),'Основная')=%s
              AND period_start=%s
              AND period_end=%s
              AND COALESCE(source_type,'')=%s
              AND COALESCE(status,'') <> 'Аннулирован'
              AND {master_filter}
            ORDER BY id DESC LIMIT 1
            FOR UPDATE""",
        (company_id, project, package, work_date, work_date, DAILY_WORK_ACT_SOURCE_TYPE, master_param),
    )
    daily_act = cur.fetchone()
    daily_act_id = _row_get(daily_act, "id", 0) if daily_act else None
    daily_act_status = _row_get(daily_act, "status", 1, "") if daily_act else ""
    if daily_act_id and daily_act_status in INTERIM_ACT_LOCKED_STATUSES:
        return daily_act_id

    cur.execute(
        f"""SELECT id, COALESCE({amount_column("work_journal", "execution_total", cur)},0) AS execution_total, COALESCE(photo_url,'') AS photo_url
            FROM work_journal
            WHERE company_id=%s
              AND project=%s
              AND COALESCE(NULLIF(work_package,''),'Основная')=%s
              AND date=%s
              AND status='Подтверждено'
              AND (room_id IS NOT NULL OR COALESCE(NULLIF(room_name,''),'') <> '')
              AND {master_filter}
            ORDER BY id""",
        (company_id, project, package, work_date, master_param),
    )
    rows = cur.fetchall() or []
    work_ids = []
    photo_urls = []
    total_amount = Decimal(0)
    for row in rows:
        work_id = int(_row_get(row, "id", 0) or 0)
        if not work_id:
            continue
        if other_act_holding_journal(cur, company_id, work_id, daily_act_id or 0):
            continue
        work_ids.append(work_id)
        total_amount += cents(_row_get(row, "execution_total", 1, 0) or 0)
        photo_url = str(_row_get(row, "photo_url", 2, "") or "").strip()
        if photo_url and photo_url not in photo_urls:
            photo_urls.append(photo_url)

    if not work_ids:
        if daily_act_id:
            cur.execute(
                "UPDATE interim_acts SET status='Аннулирован', total_amount=0, work_journal_ids='[]', photo_urls='[]' WHERE id=%s AND company_id=%s",
                (daily_act_id, company_id),
            )
        return daily_act_id

    work_ids_json = json.dumps(work_ids, ensure_ascii=False)
    photos_json = json.dumps(photo_urls, ensure_ascii=False)
    if daily_act_id:
        cur.execute(
            """UPDATE interim_acts
               SET total_amount=%s, work_journal_ids=%s, photo_urls=%s
               WHERE id=%s AND company_id=%s""",
            (round(total_amount, 2), work_ids_json, photos_json, daily_act_id, company_id),
        )
        return daily_act_id

    cur.execute(
        """INSERT INTO interim_acts
           (company_id, master_id, master_name, project, work_package, period_start, period_end,
            total_amount, paid_amount, status, work_journal_ids, source_type, photo_urls)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
           RETURNING id""",
        (
            company_id,
            master_id_value,
            master_name or "",
            project,
            package,
            work_date,
            work_date,
            round(total_amount, 2),
            0,
            "Новый",
            work_ids_json,
            DAILY_WORK_ACT_SOURCE_TYPE,
            photos_json,
        ),
    )
    row = cur.fetchone()
    return _row_get(row, "id", 0)


def _sync_daily_interim_act_from_work_journal(cur, work_row: dict):
    if not work_row or str(work_row.get("status") or "").strip() != "Подтверждено":
        return None
    return _sync_daily_interim_act_group(
        cur,
        project=work_row.get("project") or "",
        company_id=work_row.get("company_id"),
        master_id=work_row.get("master_id"),
        master_name=work_row.get("master_name") or "",
        work_package=work_row.get("work_package") or "Основная",
        work_date=work_row.get("date") or "",
    )