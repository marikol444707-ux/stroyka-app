"""Routes moved verbatim from backend/main.py."""

from fastapi import APIRouter, Depends, HTTPException


def register_pricelist_from_estimate_module(app, deps):
    PRICELIST_MANAGE_ROLES = deps["PRICELIST_MANAGE_ROLES"]
    _estimate_imported_quantity = deps["_estimate_imported_quantity"]
    _estimate_item_type_backend = deps["_estimate_item_type_backend"]
    _estimate_scaled_unit = deps["_estimate_scaled_unit"]
    get_db = deps["get_db"]
    require_estimate_access = deps["require_estimate_access"]
    require_roles = deps["require_roles"]
    router = APIRouter()

    @router.post("/pricelists/from-estimate")
    def pricelist_from_estimate(data: dict, _current_user: dict = Depends(require_roles(*PRICELIST_MANAGE_ROLES))):
        import json as _json
        estimate_id = data.get("estimateId")
        name = (data.get("name") or "").strip()
        for_who = (data.get("forWho") or "").strip()
        def _safe_float(value, default=0.0):
            try:
                if value is None or value == "":
                    return default
                return float(str(value).replace("\xa0", "").replace(" ", "").replace(",", "."))
            except Exception:
                return default
        coefficient = _safe_float(data.get("coefficient"), 1.0)
        if not estimate_id:
            raise HTTPException(status_code=400, detail="Выберите смету")

        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor()
        try:
            require_estimate_access(cur, int(estimate_id), _current_user)
            cur.execute("SELECT name, sections_json FROM estimates WHERE id=%s AND company_id=%s", (int(estimate_id), _current_user["companyId"]))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Смета не найдена")
            estimate_name = row[0] or ""
            try:
                sections = _json.loads(row[1]) if row[1] else []
            except Exception:
                sections = []
            if not isinstance(sections, list):
                sections = []

            final_name = name or ("Прайс из сметы — " + estimate_name)
            cur.execute("INSERT INTO pricelists (company_id, name, description, for_who, coefficient) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                        (_current_user["companyId"], final_name, "Создан из сметы: " + estimate_name, for_who, coefficient))
            pricelist_id = cur.fetchone()[0]

            inserted = 0
            skipped = 0
            seen = set()
            for s in sections:
                category = str(s.get("name") or "")
                for it in (s.get("items") or []):
                    nm = str(it.get("name") or "").strip()
                    if not nm:
                        skipped += 1
                        continue
                    kind = _estimate_item_type_backend(it, category)
                    if kind != "work":
                        skipped += 1
                        continue
                    key = (nm.lower(), category.lower())
                    if key in seen:
                        skipped += 1
                        continue
                    seen.add(key)
                    raw_unit = str(it.get("unit") or "шт")
                    unit_factor, normalized_unit = _estimate_scaled_unit(raw_unit)
                    unit = normalized_unit or raw_unit
                    price_work = _safe_float(it.get("priceWork"))
                    qty = _estimate_imported_quantity(it)
                    if qty <= 0:
                        qty = _safe_float(it.get("quantity"))
                    imported_total = _safe_float(
                        it.get("totalWork")
                        or it.get("workTotal")
                        or it.get("lineTotal")
                        or it.get("currentTotal")
                        or it.get("total")
                    )
                    if qty > 0 and imported_total > 0:
                        if price_work <= 0 or abs(price_work - imported_total) <= max(1, abs(imported_total) * 0.001):
                            price = imported_total / qty
                        else:
                            price = price_work
                    else:
                        price = price_work / unit_factor if unit_factor > 1 else price_work
                    price = round(price, 2)
                    if price <= 0:
                        skipped += 1
                        continue
                    cur.execute("INSERT INTO pricelist_items (pricelist_id, name, unit, price, category, specialization, item_type) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                                (pricelist_id, nm, unit, price, category, for_who, "work"))
                    inserted += 1

            if inserted <= 0:
                raise HTTPException(status_code=400, detail="В выбранной смете не найдено рабочих строк с ценой для прайс-листа. Сначала нажмите «Нормализовать импорт» в смете.")
            conn.commit()
            return {"ok": True, "id": pricelist_id, "name": final_name, "itemsCount": inserted, "skippedCount": skipped}
        except HTTPException:
            conn.rollback()
            raise
        except Exception as e:
            conn.rollback()
            print("PRICELIST FROM ESTIMATE ERROR:", str(e))
            raise HTTPException(status_code=500, detail="Не удалось создать прайс из сметы: " + str(e))
        finally:
            cur.close(); conn.close()

    app.include_router(router)
