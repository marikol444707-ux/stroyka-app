"""Routes moved verbatim from backend/main.py."""

import json
from typing import Optional

import psycopg2
import psycopg2.extras
from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException

try:
    from backend.features.estimates.activation import can_activate_estimate
    from backend.features.estimates.active_version import (
        lock_estimate_project,
        normalize_smeta_type,
        normalize_work_package,
        supersede_other_active_estimates,
    )
    from backend.features.estimates.row_deletion import foreman_removed_estimate_rows
except ModuleNotFoundError:
    from features.estimates.activation import can_activate_estimate
    from features.estimates.active_version import (
        lock_estimate_project,
        normalize_smeta_type,
        normalize_work_package,
        supersede_other_active_estimates,
    )
    from features.estimates.row_deletion import foreman_removed_estimate_rows

def _worker_project_submit_scope(current_user, worker_roles):
    """Return the narrow worker-only exception used by estimate PUT."""
    return (current_user or {}).get("role") in tuple(worker_roles or ())


def register_estimate_hidden_detection_module(app, deps):
    ESTIMATE_WRITE_ROLES = deps['ESTIMATE_WRITE_ROLES']
    HIDDEN_WORKS_DETECTION_INSTRUCTIONS = deps['HIDDEN_WORKS_DETECTION_INSTRUCTIONS']
    YANDEX_API_KEY = deps['YANDEX_API_KEY']
    YANDEX_FOLDER_ID = deps['YANDEX_FOLDER_ID']
    _detect_hidden_by_keywords = deps['_detect_hidden_by_keywords']
    _estimate_item_type_backend = deps['_estimate_item_type_backend']
    _resolve_estimate_mutation_actor = deps['_resolve_estimate_mutation_actor']
    build_hidden_works_detection_prompt = deps['build_hidden_works_detection_prompt']
    generate_hidden_works_detection = deps['generate_hidden_works_detection']
    generate_local_hidden_works = deps['generate_local_hidden_works']
    get_current_user = deps['get_current_user']
    get_db = deps['get_db']
    require_estimate_revision = deps['require_estimate_revision']
    try_local_hidden_works_canary = deps['try_local_hidden_works_canary']
    router = APIRouter()

    @router.post("/estimates/{id}/ai-detect-hidden")
    def ai_detect_hidden_works(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        _current_user: dict = Depends(get_current_user),
    ):
        import json as j, re
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor()
        try:
            actor, estimate = _resolve_estimate_mutation_actor(
                conn, _current_user, id, ESTIMATE_WRITE_ROLES,
                x_company_id=x_company_id, x_company_mode=x_company_mode,
            )
            expected_revision = require_estimate_revision(cur, id, estimate["companyId"], data)
            cur.execute("SELECT sections_json, company_id FROM estimates WHERE id=%s AND company_id=%s", (id, estimate["companyId"]))
            row = cur.fetchone()
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close(); conn.close()
        try:
            sections = j.loads(row[0]) if row[0] else []
        except Exception:
            sections = []
        if not isinstance(sections, list):
            sections = []
        def visible_sections():
            try:
                from backend.features.estimates.calculations import project_sections
            except ModuleNotFoundError:
                from features.estimates.calculations import project_sections
            return project_sections(actor.get("role"), sections)

        # Собираем уникальные названия работ
        names = []
        for sec in sections:
            section_name = sec.get("name") or ""
            for it in (sec.get("items") or []):
                if _estimate_item_type_backend(it, section_name) != "work":
                    continue
                nm = (it.get("name") or "").strip()
                if nm and nm not in names:
                    names.append(nm)
        if not names:
            return {"ok": True, "revision": expected_revision, "count": 0, "sections": visible_sections(), "method": "empty"}

        company_id = row[1]
        hidden_set = set()
        method = "keywords"
        detection_completed = False

        local_result = try_local_hidden_works_canary(
            names=names,
            company_id=company_id,
            generate=lambda: generate_local_hidden_works(names),
        )
        if local_result is not None:
            hidden_set = set(local_result.hidden_names)
            method = local_result.method
            detection_completed = True
        # При выключенном или недоступном локальном canary сохраняем старую цепочку.
        elif YANDEX_API_KEY and YANDEX_FOLDER_ID:
            user_text = build_hidden_works_detection_prompt(names)
            instructions = HIDDEN_WORKS_DETECTION_INSTRUCTIONS
            try:
                text = generate_hidden_works_detection(
                    user_text,
                    instructions,
                    YANDEX_API_KEY,
                    YANDEX_FOLDER_ID,
                )
                text = (text or "").strip()
                m = re.search(r"\{.*\}", text, re.DOTALL)
                if m:
                    parsed = j.loads(m.group(0))
                    arr = parsed.get("hidden") or []
                    if isinstance(arr, list):
                        hidden_set = set((s or "").strip() for s in arr if isinstance(s, str))
                        method = "ai"
            except Exception:
                print(j.dumps({
                    "event": "hidden_works_legacy_model",
                    "outcome": "fallback",
                    "candidateCount": len(names),
                }, separators=(",", ":")))

        if not detection_completed and not hidden_set:
            hidden_set = set(nm for nm in names if _detect_hidden_by_keywords(nm))
            method = "keywords"

        # Проставляем hiddenWork=true найденным (ручные отметки не снимаем)
        count = 0
        for sec in sections:
            section_name = sec.get("name") or ""
            for it in (sec.get("items") or []):
                if _estimate_item_type_backend(it, section_name) != "work":
                    continue
                nm = (it.get("name") or "").strip()
                if nm in hidden_set and not it.get("hiddenWork"):
                    it["hiddenWork"] = True
                    count += 1
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor()
        try:
            actor, estimate = _resolve_estimate_mutation_actor(
                conn, _current_user, id, ESTIMATE_WRITE_ROLES,
                x_company_id=x_company_id, x_company_mode=x_company_mode,
            )
            require_estimate_revision(cur, id, estimate["companyId"], data)
            cur.execute("UPDATE estimates SET sections_json=%s WHERE id=%s AND company_id=%s AND revision=%s RETURNING revision",
                        (j.dumps(sections, ensure_ascii=False), id, estimate["companyId"], expected_revision))
            saved_revision = cur.fetchone()[0]
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            cur.close(); conn.close()
        return {"ok": True, "revision": saved_revision, "count": count, "detected": len(hidden_set), "sections": visible_sections(), "method": method}

    app.include_router(router)
    globals()['ai_detect_hidden_works'] = ai_detect_hidden_works

def register_estimate_read_module(app, deps):
    PACKAGE_LIMIT_ROLES = deps['PACKAGE_LIMIT_ROLES']
    WORKER_EXECUTION_ROLES = deps['WORKER_EXECUTION_ROLES']
    _estimate_response_payload_from_row = deps['_estimate_response_payload_from_row']
    _estimate_sections_total_for_summary = deps['_estimate_sections_total_for_summary']
    _normalize_estimate_adjustment_rows = deps['_normalize_estimate_adjustment_rows']
    _resolve_work_company_context = deps['_resolve_work_company_context']
    _sanitize_worker_estimate_sections = deps['_sanitize_worker_estimate_sections']
    _worker_allowed_estimate_items_for_scopes = deps['_worker_allowed_estimate_items_for_scopes']
    effective_company_actors = deps['effective_company_actors']
    get_current_user = deps['get_current_user']
    get_db = deps['get_db']
    router = APIRouter()

    @router.get("/estimates")
    def get_estimates(
        summary: bool = True,
        ids: Optional[str] = None,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
        statement_project_id: Optional[int] = None,
        material_reconciliation: bool = False,
    ):
        try:
            from backend.features.estimate_access.service import estimate_visibility_filter
            from backend.features.estimates.calculations import LIMITED_ROLES, project_sections, project_accounting_material_sections
        except ModuleNotFoundError:
            from features.estimate_access.service import estimate_visibility_filter
            from features.estimates.calculations import LIMITED_ROLES, project_sections, project_accounting_material_sections
        requested_ids = []
        if ids:
            try:
                requested_ids = [int(value) for value in ids.split(",") if value.strip()]
            except ValueError:
                raise HTTPException(status_code=422, detail="ids должен содержать числовые идентификаторы смет")
            if not requested_ids or any(value < 1 for value in requested_ids) or len(requested_ids) > 50:
                raise HTTPException(status_code=422, detail="ids должен содержать от 1 до 50 идентификаторов смет")
            requested_ids = list(dict.fromkeys(requested_ids))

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
        visibility_sql, visibility_params = estimate_visibility_filter(
            company_actors,
            ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
            PACKAGE_LIMIT_ROLES,
            (*WORKER_EXECUTION_ROLES, "прораб"),
            ("заказчик",),
            ("прораб",),
        )
        actors_by_company = {
            int(actor.get("companyId") or actor.get("company_id")): actor
            for actor in company_actors
            if actor.get("companyId") or actor.get("company_id")
        }
        material_reconciliation_company_id = (
            int(x_company_id) if material_reconciliation and x_company_mode == "company"
            and str(x_company_id or "").isdigit() else None
        )
        # Summary responses still hide sections from the JSON payload, but keep
        # the source JSON available internally so workPackages can be collected
        # from row-level metadata. Full requests and other roles retain their
        # existing calculation and visibility paths.
        summary_without_sections = sorted(
            company_id for company_id, actor in actors_by_company.items()
            if summary and (actor.get("role") in LIMITED_ROLES or actor.get("role") == "бухгалтер")
        )
        sections_column = (
            # Keep the CASE marker for the company-scoped summary projection,
            # while retaining the source JSON only for internal package metadata.
            # The mapper still emits sections=[] when sections_loaded is false.
            "CASE WHEN e.company_id = ANY(%s) THEN e.sections_json ELSE e.sections_json END"
            if summary_without_sections else "e.sections_json"
        )
        base_cols = f"""e.id,e.project_id,e.project_name,e.name,e.version,{sections_column},
                       COALESCE(e.smeta_type,'Заказчик'),COALESCE(e.work_package,'Основная'),COALESCE(e.is_template,FALSE),e.status,e.created_at,
                       (SELECT COUNT(*) FROM estimate_versions ev WHERE ev.estimate_id=e.id) as version_count,
                       (SELECT MAX(ev.created_at) FROM estimate_versions ev WHERE ev.estimate_id=e.id) as latest_version_at,
                       e.company_id,e.revision,e.creator_user_id"""
        where_sql = visibility_sql
        query_params = ([summary_without_sections] if summary_without_sections else []) + list(visibility_params)
        if requested_ids:
            where_sql = f"({visibility_sql}) AND e.id = ANY(%s)"
            query_params.append(requested_ids)
        cur.execute(
            f"SELECT {base_cols} FROM estimates e WHERE {where_sql} ORDER BY e.id DESC",
            query_params,
        )
        rows = cur.fetchall()
        summary_without_sections = set(summary_without_sections)
        worker_allowed_items_by_scope = {}
        for company_id, actor in actors_by_company.items():
            if actor.get("role") not in WORKER_EXECUTION_ROLES:
                continue
            scopes = [
                ((r[2] or ""), (r[7] or "Основная"))
                for r in rows
                if int(r[13] or 0) == company_id
            ]
            if scopes:
                allowed = _worker_allowed_estimate_items_for_scopes(cur, actor, scopes)
                worker_allowed_items_by_scope.update(
                    {(company_id, project, package): items for (project, package), items in allowed.items()}
                )
        statement_keys = {}
        if (statement_project_id and statement_project_id > 0 and requested_ids and not summary
                and x_company_mode == 'company' and str(x_company_id).isdigit()):
            from .statement_lines import signed_line_keys
            company_id = int(x_company_id)
            if actors_by_company.get(company_id, {}).get('role') == 'бухгалтер':
                try:
                    statement_keys[company_id] = signed_line_keys(cur, company_id, statement_project_id)
                except Exception:
                    cur.close()
                    conn.close()
                    raise
        import json as j
        try:
            from backend.features.estimates.statement_lineage import estimate_sections_for_read
        except ModuleNotFoundError:
            from features.estimates.statement_lineage import estimate_sections_for_read
        prepared = {}
        try:
            for r in rows:
                if not summary and r[5] and ("sourceUnexpectedWorkId" in r[5] or "statementParents" in r[5]):
                    try:
                        raw = j.loads(r[5])
                    except (TypeError, ValueError):
                        continue
                    scope_role = actors_by_company.get(int(r[13] or 0), {}).get("role")
                    prepared[r[0]] = estimate_sections_for_read(cur, r, scope_role, raw)
        finally:
            cur.close(); conn.close()
        result = []
        for r in rows:
            row_company_id = int(r[13] or 0)
            row_actor = actors_by_company.get(row_company_id, {})
            role = row_actor.get("role") or ""
            try:
                sections = prepared[r[0]] if r[0] in prepared else (j.loads(r[5]) if r[5] else [])
            except:
                sections = []
            if row_company_id in summary_without_sections:
                # The response mapper uses sections only to derive workPackages;
                # sections_loaded=False keeps the actual rows and all prices out
                # of the summary response.
                result.append(_estimate_response_payload_from_row(
                    r, sections, sections_loaded=False, total_override=0,
                ))
                continue
            sections, _ = _normalize_estimate_adjustment_rows(sections)
            if role in WORKER_EXECUTION_ROLES:
                # Исполнитель получает доступ через объект + пакет работ. Старые
                # contract-items могут дополнительно сузить список строк, но их
                # отсутствие не должно скрывать весь пакет: новая логика работает
                # без обязательного ручного наряда.
                allowed_items = worker_allowed_items_by_scope.get(
                    (row_company_id, r[2] or "", r[7] or "Основная")
                )
                sections = _sanitize_worker_estimate_sections(sections, allowed_items if allowed_items else None, estimate_id=r[0])
            if role == "заказчик":
                try:
                    from backend.features.customer_cabinet.estimates import customer_estimate_sections
                except ModuleNotFoundError:
                    from features.customer_cabinet.estimates import customer_estimate_sections
                if (r[6] or "Заказчик") != "Заказчик":
                    sections = []
                else:
                    sections = customer_estimate_sections(sections)
            sections = project_sections(role, sections)
            summary_total = _estimate_sections_total_for_summary(sections)
            sections_loaded = not summary
            if role == "бухгалтер":
                if material_reconciliation_company_id == row_company_id:
                    # Accounting material reconciliation needs complete material
                    # quantities, but never contract or internal prices. Keep this
                    # explicit company-scoped path separate from signed statements.
                    sections = project_accounting_material_sections(sections)
                    sections_loaded = True
                else:
                    sections_loaded = (row_company_id in statement_keys and r[1] == statement_project_id
                                       and r[6] == "Заказчик" and not r[8] and r[9] == "Активная")
                    if sections_loaded:
                        from .statement_lines import statement_sections
                        sections = statement_sections(sections, r[0], statement_keys[row_company_id])
                    else:
                        sections = []
                summary_total = 0
            result.append(_estimate_response_payload_from_row(
                r,
                sections,
                sections_loaded=sections_loaded,
                total_override=summary_total,
            ))
            if role == "сметчик":
                result[-1]["ownEstimate"] = bool(row_actor.get("id") and len(r) > 15 and r[15] == row_actor["id"])
        return result


    @app.get("/estimates-summary")
    def get_estimates_summary(
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        return get_estimates(
            summary=True,
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
            current_user=current_user,
        )


    @app.get("/estimates/{id}")
    def get_estimate_detail(
        id: int,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        try:
            from backend.features.estimate_access.service import (
                estimate_visibility_filter,
                resolve_estimate_parent,
            )
        except ModuleNotFoundError:
            from features.estimate_access.service import (
                estimate_visibility_filter,
                resolve_estimate_parent,
            )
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
        visibility_sql, visibility_params = estimate_visibility_filter(
            company_actors,
            ("директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик"),
            PACKAGE_LIMIT_ROLES,
            (*WORKER_EXECUTION_ROLES, "прораб"),
            ("заказчик",),
            ("прораб",),
        )
        base_cols = """e.id,e.project_id,e.project_name,e.name,e.version,e.sections_json,
                       COALESCE(e.smeta_type,'Заказчик'),COALESCE(e.work_package,'Основная'),COALESCE(e.is_template,FALSE),e.status,e.created_at,
                       (SELECT COUNT(*) FROM estimate_versions ev WHERE ev.estimate_id=e.id) as version_count,
                       (SELECT MAX(ev.created_at) FROM estimate_versions ev WHERE ev.estimate_id=e.id) as latest_version_at,
                       e.company_id,e.revision,e.creator_user_id"""
        cur.execute(
            f"SELECT {base_cols} FROM estimates e WHERE e.id=%s AND {visibility_sql}",
            (id, *visibility_params),
        )
        r = cur.fetchone()
        if not r:
            cur.close(); conn.close()
            raise HTTPException(status_code=404, detail="Смета не найдена")

        actors_by_company = {
            int(actor.get("companyId") or actor.get("company_id")): actor
            for actor in company_actors
            if actor.get("companyId") or actor.get("company_id")
        }
        row_company_id = int(r[13] or 0)
        row_actor = actors_by_company.get(row_company_id)
        if not row_actor:
            cur.close(); conn.close()
            raise HTTPException(status_code=404, detail="Смета не найдена")
        resolve_estimate_parent(cur, row_actor, id, allow_template=True, allow_unbound=True)
        role = row_actor.get("role") or ""

        import json as j
        try:
            sections = j.loads(r[5]) if r[5] else []
        except:
            sections = []
        if r[5] and ("sourceUnexpectedWorkId" in r[5] or "statementParents" in r[5]):
            try:
                from backend.features.estimates.statement_lineage import estimate_sections_for_read
            except ModuleNotFoundError:
                from features.estimates.statement_lineage import estimate_sections_for_read
            try:
                estimate_sections_for_read(cur, r, role, sections)
            except Exception:
                cur.close(); conn.close()
                raise
        sections, _ = _normalize_estimate_adjustment_rows(sections)
        if role in WORKER_EXECUTION_ROLES:
            allowed_by_scope = _worker_allowed_estimate_items_for_scopes(
                cur,
                row_actor,
                [((r[2] or ""), (r[7] or "Основная"))],
            )
            allowed_items = allowed_by_scope.get((r[2] or "", r[7] or "Основная"))
            sections = _sanitize_worker_estimate_sections(sections, allowed_items if allowed_items else None, estimate_id=r[0])
        if role == "заказчик":
            try:
                from backend.features.customer_cabinet.estimates import customer_estimate_sections
            except ModuleNotFoundError:
                from features.customer_cabinet.estimates import customer_estimate_sections
            if (r[6] or "Заказчик") != "Заказчик":
                sections = []
            else:
                sections = customer_estimate_sections(sections)
        try:
            from backend.features.estimates.calculations import project_sections
        except ModuleNotFoundError:
            from features.estimates.calculations import project_sections
        sections = project_sections(role, sections)
        summary_total = _estimate_sections_total_for_summary(sections)
        if role == "бухгалтер":
            sections = []
            summary_total = 0
        cur.close(); conn.close()
        result = _estimate_response_payload_from_row(
            r,
            sections,
            sections_loaded=role != "бухгалтер",
            total_override=summary_total,
        )
        if role == "сметчик":
            result["ownEstimate"] = bool(row_actor.get("id") and len(r) > 15 and r[15] == row_actor["id"])
        return result

    app.include_router(router)
    globals()['get_estimates'] = get_estimates
    globals()['get_estimates_summary'] = get_estimates_summary
    globals()['get_estimate_detail'] = get_estimate_detail

def register_estimate_write_module(app, deps):
    ESTIMATE_WRITE_ROLES = deps['ESTIMATE_WRITE_ROLES']
    HIDDEN_WORK_PHOTO_REQUIRED_DETAIL = deps['HIDDEN_WORK_PHOTO_REQUIRED_DETAIL']
    LEADERSHIP_ROLES = deps['LEADERSHIP_ROLES']
    PACKAGE_LIMIT_ROLES = deps['PACKAGE_LIMIT_ROLES']
    WORKER_EXECUTION_ROLES = deps['WORKER_EXECUTION_ROLES']
    _apply_material_work_writeoff = deps['_apply_material_work_writeoff']
    _float_or_zero = deps['_float_or_zero']
    _force_work_material_package = deps['_force_work_material_package']
    _material_control_key_resolved = deps['_material_control_key_resolved']
    _norm_base_unit = deps['_norm_base_unit']
    _normalize_estimate_adjustment_rows = deps['_normalize_estimate_adjustment_rows']
    _personal_material_balance = deps['_personal_material_balance']
    _positive_int_or_none = deps['_positive_int_or_none']
    _project_has_rooms = deps['_project_has_rooms']
    _raise_work_journal_duplicate = deps['_raise_work_journal_duplicate']
    _recalculate_contract_item_done_from_work_journal = deps['_recalculate_contract_item_done_from_work_journal']
    _recalculate_estimate_item_done_from_work_journal = deps['_recalculate_estimate_item_done_from_work_journal']
    _refresh_open_supply_controls_after_estimate_change = deps['_refresh_open_supply_controls_after_estimate_change']
    _refresh_open_supply_controls_for_estimate = deps['_refresh_open_supply_controls_for_estimate']
    _resolve_estimate_mutation_actor = deps['_resolve_estimate_mutation_actor']
    _resolve_work_company_context = deps['_resolve_work_company_context']
    _run_project_ai_control_safely = deps['_run_project_ai_control_safely']
    _sync_daily_interim_act_from_work_journal = deps['_sync_daily_interim_act_from_work_journal']
    _sync_hidden_work_act_from_journal = deps['_sync_hidden_work_act_from_journal']
    _sync_room_work_from_journal = deps['_sync_room_work_from_journal']
    _validate_contract_item_capacity = deps['_validate_contract_item_capacity']
    _validate_requested_work_material_quantities = deps['_validate_requested_work_material_quantities']
    _validate_work_material_norm_reasons = deps['_validate_work_material_norm_reasons']
    _work_journal_duplicate = deps['_work_journal_duplicate']
    _work_journal_sync_row = deps['_work_journal_sync_row']
    _work_material_map = deps['_work_material_map']
    _worker_allowed_estimate_items_for_scopes = deps['_worker_allowed_estimate_items_for_scopes']
    _worker_contract_item_for_work = deps['_worker_contract_item_for_work']
    effective_company_actors = deps['effective_company_actors']
    ensure_active_estimate_snapshot = deps['ensure_active_estimate_snapshot']
    get_current_user = deps['get_current_user']
    get_db = deps['get_db']
    handoff_estimate_activation_transition = deps['handoff_estimate_activation_transition']
    handoff_estimate_revision_impact_transition = deps['handoff_estimate_revision_impact_transition']
    has_package_access = deps['has_package_access']
    has_work_execution_package_access = deps['has_work_execution_package_access']
    hidden_work_photo_required = deps['hidden_work_photo_required']
    read_estimate_revision = deps['read_estimate_revision']
    require_estimate_revision = deps['require_estimate_revision']
    require_project_access = deps['require_project_access']
    work_material_runtime = deps['work_material_runtime']
    work_material_service = deps['work_material_service']
    router = APIRouter()

    @router.post("/estimates")
    def create_estimate(
        data: dict,
        background_tasks: BackgroundTasks,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        try:
            from backend.features.estimates.manual_rows import validated_sections
        except ModuleNotFoundError:
            from features.estimates.manual_rows import validated_sections
        import json as j
        try:
            from backend.features.project_access.service import (
                require_project_write_actor,
                resolve_project_parent,
            )
        except ModuleNotFoundError:
            from features.project_access.service import (
                require_project_write_actor,
                resolve_project_parent,
            )
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        company_context = _resolve_work_company_context(
            cur,
            current_user,
            data.get("companyId") if "companyId" in data else data.get("company_id"),
            "write",
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
        )
        actor = require_project_write_actor(
            effective_company_actors(current_user, company_context),
            ESTIMATE_WRITE_ROLES,
        )
        if actor["role"] in ("прораб", "главный_инженер"):
            conn.close()
            raise HTTPException(403, "Создавать сметы может сметчик, директор или замдиректора")
        company_id = int(actor.get("companyId"))
        status = data.get("status") or "Активная"
        smeta_type = normalize_smeta_type(data.get("smetaType") or data.get("smeta_type"))
        work_package = normalize_work_package(data.get("workPackage") or data.get("work_package"))
        requested_project_id = data.get("projectId") or data.get("project_id")
        requested_project_name = data.get("projectName") or data.get("project_name") or ""
        if requested_project_id or requested_project_name:
            project = resolve_project_parent(
                cur,
                actor,
                project_id=requested_project_id,
                project_name=requested_project_name,
            )
            project_id = project["id"]
            project_name = project["name"]
            require_project_access(actor, project_name)
        else:
            project_id = None
            project_name = ""
        if status not in ("Активная", "Черновик"):
            cur.close(); conn.close()
            raise HTTPException(status_code=400, detail="Недопустимый статус сметы")
        if actor.get("role") in PACKAGE_LIMIT_ROLES and not has_package_access(actor, work_package):
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Нет доступа к пакету сметы")
        if status == "Активная" and not can_activate_estimate(actor.get("role")):
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Активировать смету может сметчик, директор или замдиректора. Сохраните смету черновиком.")
        try:
            affected_estimates = []
            if status == "Активная" and project_id:
                cur.execute("SELECT pg_advisory_xact_lock(%s, %s)", (company_id, project_id))
                cur.execute("""UPDATE estimates
                               SET status='Архив'
                               WHERE company_id=%s
                                 AND project_id=%s
                                 AND COALESCE(NULLIF(BTRIM(COALESCE(smeta_type, '')), ''), 'Заказчик')=%s
                                 AND COALESCE(NULLIF(BTRIM(COALESCE(work_package, '')), ''), 'Основная')=%s
                                 AND status='Активная' RETURNING id, revision, revision - 1 AS previous_revision""",
                            (company_id, project_id, smeta_type, work_package))
                affected_estimates = [{"id": row["id"], "revision": row["revision"],
                                       "previousRevision": row["previous_revision"], "status": "Архив"}
                                      for row in cur.fetchall()]
            sections, _ = _normalize_estimate_adjustment_rows(validated_sections(data.get("sections", [])))
            cur.execute("""INSERT INTO estimates
                           (company_id,project_id,project_name,name,version,sections_json,smeta_type,work_package,status,creator_user_id)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                (company_id,project_id,project_name,data.get("name",""),data.get("version","1.0"),j.dumps(sections,ensure_ascii=False),smeta_type,work_package,status,actor.get("id") or current_user.get("id")))
            row = cur.fetchone()
            new_estimate_id = row.get("id")
            if status == "Активная" and smeta_type == "Заказчик" and project_id:
                ensure_active_estimate_snapshot(
                    cur,
                    estimate_id=new_estimate_id,
                    company_id=company_id,
                    project_id=project_id,
                    created_by=actor.get("name") or current_user.get("name") or "",
                )
            supply_refresh = {"scanned": 0, "updated": 0, "pending": status == "Активная" and bool(project_name)}
            conn.commit()
        except BaseException as error:
            conn.rollback()
            try:
                from backend.features.estimates.active_version import is_active_estimate_conflict
            except ModuleNotFoundError:
                from features.estimates.active_version import is_active_estimate_conflict
            if is_active_estimate_conflict(error):
                raise HTTPException(
                    status_code=409,
                    detail="У объекта уже есть текущая согласованная версия этой сметы",
                ) from error
            raise
        finally:
            cur.close()
            conn.close()
        agent_dispatch_report = handoff_estimate_activation_transition(
            previous_status=None,
            next_status=status,
            company_id=company_id,
            project_id=project_id,
            estimate_id=new_estimate_id,
            version=data.get("version") or "1.0",
            sections=sections,
        )
        revision_impact_report = handoff_estimate_revision_impact_transition(
            previous_status=None,
            next_status=status,
            company_id=company_id,
            project_id=project_id,
            estimate_id=new_estimate_id,
            version=data.get("version") or "1.0",
            sections=sections,
        )
        if status == "Активная" and project_name:
            background_tasks.add_task(
                _refresh_open_supply_controls_after_estimate_change,
                project_name,
                company_id,
                project_id,
            )
        if project_name:
            background_tasks.add_task(_run_project_ai_control_safely, project_name, "estimate:create", company_id, project_id)
        response = {"id":new_estimate_id,"revision":1,"ok":True,"affectedEstimates":affected_estimates,"supplyControlRefresh":supply_refresh}
        if agent_dispatch_report is not None:
            response[
                "agentDispatchShadow"
                if agent_dispatch_report.get("mode") == "shadow"
                else "agentDispatch"
            ] = agent_dispatch_report
        if revision_impact_report is not None:
            response[
                "revisionImpactShadow"
                if revision_impact_report.get("mode") == "shadow"
                else "revisionImpactQueue"
            ] = revision_impact_report
        return response

    @app.put("/estimates/{id}")
    def update_estimate(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        # One transaction owner also closes failures before the journal sub-handler.
        material_mapping = data.get("_workJournalMaterials", {})
        if not isinstance(material_mapping, dict):
            raise HTTPException(400, "Материалы должны быть сопоставлены со строками работ")
        for materials in material_mapping.values():
            if data.get("materialAccountingVersion") == 2:
                work_material_service.validate_items(materials)
            _validate_requested_work_material_quantities(materials)
        conn = get_db()
        try:
            return _update_estimate_with_connection(conn, id, data, x_company_id, x_company_mode, current_user)
        except BaseException:
            if not conn.closed:
                conn.rollback()
            raise
        finally:
            if not conn.closed:
                conn.close()


    def _update_estimate_with_connection(conn, id, data, x_company_id, x_company_mode, current_user):
        try:
            from backend.features.estimates.manual_rows import validated_sections
        except ModuleNotFoundError:
            from features.estimates.manual_rows import validated_sections
        import json as j
        from datetime import datetime, timezone
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
        conn.autocommit = False
        lock_cur = conn.cursor()
        try:
            lock_estimate_project(lock_cur, id)
        finally:
            lock_cur.close()
        _current_user, estimate_scope = _resolve_estimate_mutation_actor(
            conn,
            current_user,
            id,
            (*ESTIMATE_WRITE_ROLES, *WORKER_EXECUTION_ROLES),
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
            lock_stock=True,
            allow_worker_project_submit=True,
        )
        # The resolver option is not a local variable; derive the same narrow
        # exception explicitly for the worker-only package guard below.
        allow_worker_project_submit = bool(
            (_current_user or {}).get("role") in tuple(WORKER_EXECUTION_ROLES or ())
        )
        cur = conn.cursor()
        use_material_v2 = data.get("materialAccountingVersion") == 2
        material_operation_id = None
        if use_material_v2:
            if not work_material_runtime.enabled():
                raise HTTPException(404, detail="Новый учёт расхода пока недоступен")
            if _current_user.get("role") not in WORKER_EXECUTION_ROLES:
                raise HTTPException(403, detail="Расход по работе отправляет назначенный исполнитель")
            material_operation_id, replay = work_material_runtime.begin_operation(
                cur, _current_user, data.get("requestId"), "estimate-work", {"estimateId": id, "data": data})
            if replay is not None:
                return replay
        elif work_material_runtime.enabled() and _current_user.get("role") in WORKER_EXECUTION_ROLES:
            raise HTTPException(409, detail="Обновите страницу и проверьте источники расхода материалов")
        expected_revision = require_estimate_revision(cur, id, estimate_scope["companyId"], data)
        cur.execute("""SELECT sections_json, name, version, project_name, COALESCE(smeta_type,'Заказчик'), status,
                              COALESCE(work_package,'Основная'), creator_user_id
                         FROM estimates WHERE id=%s AND company_id=%s""",
                    (id, estimate_scope["companyId"]))
        prev = cur.fetchone()
        if not prev:
            cur.close(); conn.close()
            raise HTTPException(status_code=404, detail="Смета не найдена")
        project_name = estimate_scope.get("projectName") or ((prev[3] or "") if prev else "")

        def _num(v):
            try:
                return float(v or 0)
            except Exception:
                return 0

        try:
            from backend.features.estimates.calculations import _estimate_item_total_for_summary as _estimate_item_total
            from backend.features.input_validation import internal_error
        except ModuleNotFoundError:
            from features.estimates.calculations import _estimate_item_total_for_summary as _estimate_item_total
            from features.input_validation import internal_error

        def _estimate_item_unit_price(it):
            qty = _num(it.get("quantity"))
            return (_estimate_item_total(it) / qty) if qty > 0 else (_num(it.get("priceWork")) + _num(it.get("priceMaterial")))

        def _estimate_item_execution_price(it, customer_price):
            for key in ("executionPricePerUnit", "internalPricePerUnit", "masterPricePerUnit", "contractorPricePerUnit", "executorPricePerUnit"):
                value = _num(it.get(key))
                if value > 0:
                    return value, "fixed"
            for key in ("executionCoefficient", "internalCoefficient", "masterCoefficient", "contractorCoefficient", "executorCoefficient"):
                value = _num(it.get(key))
                if value > 0:
                    return customer_price * value, "coefficient:" + key
            return 0, "not_set"

        def _sections_equal_except_done(old_list, new_list):
            if len(old_list or []) != len(new_list or []):
                return False
            for old_section, new_section in zip(old_list or [], new_list or []):
                old_items = old_section.get("items") or []
                new_items = new_section.get("items") or []
                if len(old_items) != len(new_items):
                    return False
                old_section_clean = {k: v for k, v in (old_section or {}).items() if k != "items"}
                new_section_clean = {k: v for k, v in (new_section or {}).items() if k != "items"}
                if old_section_clean != new_section_clean:
                    return False
                for old_item, new_item in zip(old_items, new_items):
                    old_clean = {k: v for k, v in (old_item or {}).items() if k != "doneQuantity"}
                    new_clean = {k: v for k, v in (new_item or {}).items() if k != "doneQuantity"}
                    if old_clean != new_clean:
                        return False
            return True

        try:
            from backend.features.estimates.progress import PROGRESS_ROLES, material_source, progress_sections, save_history, submissions
        except ModuleNotFoundError:
            from features.estimates.progress import PROGRESS_ROLES, material_source, progress_sections, save_history, submissions

        old_sections = j.loads(prev[0] or "[]")
        submitted = None
        restricted = _current_user.get("role") in PROGRESS_ROLES
        if "progressOnly" in data and not restricted:
            raise HTTPException(403, "Обновите страницу после изменения роли")
        if restricted:
            new_sections = progress_sections(old_sections, data, {
                "name": prev[1], "version": prev[2], "projectName": prev[3], "smetaType": prev[4],
                "status": prev[5], "workPackage": prev[6], "work_package": prev[6],
            }, projected=_current_user.get("role") == "прораб")
        else:
            incoming = data.get("sections", old_sections)
            if "sections" in data and _current_user.get("role") not in WORKER_EXECUTION_ROLES:
                validated_sections(incoming)
            new_sections, _ = _normalize_estimate_adjustment_rows(incoming or [])
        for s in ([] if restricted else new_sections):
            for it in (s.get("items") or []):
                try:
                    qty = float(it.get("quantity") or 0)
                    done = float(it.get("doneQuantity") or 0)
                except Exception:
                    continue
                if qty > 0 and done > qty:
                    it["doneQuantity"] = qty
                elif done < 0:
                    it["doneQuantity"] = 0
        new_name = data.get("name") or prev[1] or ""
        new_version = data.get("version") or prev[2] or "1.0"
        new_status = data.get("status") or prev[5] or "Черновик"
        new_smeta_type = normalize_smeta_type(data.get("smetaType") or prev[4])
        new_work_package = normalize_work_package(data.get("workPackage") or data.get("work_package") or prev[6])
        prev_status = prev[5] or "Черновик"
        if (_current_user.get("role") == "сметчик" and new_name != (prev[1] or "")
                and (not _current_user.get("id") or prev[7] != _current_user["id"])):
            cur.close()
            raise HTTPException(403, detail="Сметчик может переименовывать только свои сметы")
        current_work_package = normalize_work_package(prev[6])
        if _current_user.get("role") in WORKER_EXECUTION_ROLES:
            allowed_rows = _worker_allowed_estimate_items_for_scopes(cur, _current_user, [(project_name, current_work_package)]).get((project_name, current_work_package), [])
            allowed_item_keys = set()
            allowed_item_names = set()
            for row in allowed_rows or []:
                row_key = str(row.get("estimate_item_key") or row.get("estimateItemKey") or "").strip()
                if row_key:
                    allowed_item_keys.add(row_key)
                row_section = str(row.get("estimate_section") or row.get("section") or "").strip().lower()
                row_desc = str(row.get("description") or row.get("name") or "").strip().lower()
                if row_desc:
                    allowed_item_names.add((row_section, row_desc))
            if not allowed_item_keys and not allowed_item_names:
                cur.close(); conn.close()
                raise HTTPException(status_code=403, detail="Исполнителю не назначены строки сметы для закрытия работ")

            def _worker_can_touch_estimate_item(section_name, item):
                item_key = str((item or {}).get("estimateItemKey") or (item or {}).get("estimate_item_key") or "").strip()
                if item_key and item_key in allowed_item_keys:
                    return True
                name_key = (str(section_name or "").strip().lower(), str((item or {}).get("name") or "").strip().lower())
                return name_key in allowed_item_names

            def _is_worker_work_item(item):
                kind = str((item or {}).get("itemType") or (item or {}).get("type") or "").strip().lower()
                if kind in ("material", "equipment", "transport", "note", "adjustment"):
                    return False
                if kind == "work":
                    return True
                return not (_num((item or {}).get("priceMaterial")) > 0 and _num((item or {}).get("priceWork")) <= 0)
            if "_submittedQuantities" in data:
                submitted = submissions(id, old_sections, data["_submittedQuantities"],
                    lambda name, item: _is_worker_work_item(item) and _worker_can_touch_estimate_item(name, item))
                new_sections = j.loads(prev[0] or "[]")
            else:
                incoming_done = {}
                unmatched = []
                for section in new_sections or []:
                    section_name = section.get("name", "") if isinstance(section, dict) else ""
                    for item in (section.get("items") or []) if isinstance(section, dict) else []:
                        item_id = item.get("id")
                        item_name = item.get("name", "")
                        keys = []
                        if item_id is not None:
                            keys.append(("id", str(item_id)))
                        item_key = str(item.get("estimateItemKey") or item.get("estimate_item_key") or "").strip()
                        if item_key:
                            keys.append(("estimateItemKey", item_key))
                        keys.append(("name", section_name, item_name))
                        try:
                            done_value = float(item.get("doneQuantity") or 0)
                        except Exception:
                            done_value = 0
                        for key in keys:
                            incoming_done[key] = done_value
                        item_key = str(item.get("estimateItemKey") or item.get("estimate_item_key") or "").strip()
                        unmatched.append((item_id, item_key, section_name, item_name))
                merged_sections = []
                matched = set()
                for section in old_sections or []:
                    merged_section = dict(section)
                    merged_items = []
                    section_name = section.get("name", "")
                    for item in section.get("items") or []:
                        merged_item = dict(item)
                        if not _is_worker_work_item(item):
                            merged_items.append(merged_item)
                            continue
                        item_id = item.get("id")
                        keys = []
                        if item_id is not None:
                            keys.append(("id", str(item_id)))
                        item_key = str(item.get("estimateItemKey") or item.get("estimate_item_key") or "").strip()
                        if item_key:
                            keys.append(("estimateItemKey", item_key))
                        keys.append(("name", section_name, item.get("name", "")))
                        for key in keys:
                            if key in incoming_done:
                                if not _worker_can_touch_estimate_item(section_name, item):
                                    cur.close(); conn.close()
                                    raise HTTPException(status_code=403, detail="Исполнитель может закрывать только назначенные ему строки сметы")
                                done_value = incoming_done[key]
                                try:
                                    qty_value = float(item.get("quantity") or 0)
                                except Exception:
                                    qty_value = 0
                                try:
                                    old_done_value = float(item.get("doneQuantity") or 0)
                                except Exception:
                                    old_done_value = 0
                                if done_value + 0.000001 < old_done_value:
                                    cur.close(); conn.close()
                                    raise HTTPException(status_code=403, detail="Исполнитель не может уменьшать уже закрытый объём. Корректировку делает прораб или директор.")
                                if qty_value > 0:
                                    done_value = min(done_value, qty_value)
                                merged_item["doneQuantity"] = max(0, done_value)
                                matched.add(key)
                                break
                        merged_items.append(merged_item)
                    merged_section["items"] = merged_items
                    merged_sections.append(merged_section)
                for item_id, item_key, section_name, item_name in unmatched:
                    if item_id is not None and ("id", str(item_id)) in matched:
                        continue
                    if item_key and ("estimateItemKey", item_key) in matched:
                        continue
                    if ("name", section_name, item_name) in matched:
                        continue
                    cur.close(); conn.close()
                    raise HTTPException(status_code=403, detail="Исполнитель может закрывать только строки своей сметы")
                new_sections = merged_sections
            new_name = prev[1] or ""
            new_version = prev[2] or "1.0"
            new_status = prev_status
            new_smeta_type = prev[4] or "Заказчик"
            new_work_package = current_work_package
        elif not _sections_equal_except_done(old_sections, new_sections) and _current_user.get("role") in WORKER_EXECUTION_ROLES:
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Исполнитель может менять в смете только выполненный объём")
        if new_status not in ("Активная", "Черновик") and not (new_status == prev_status == "Архив"):
            cur.close(); conn.close()
            raise HTTPException(status_code=400, detail="Недопустимый статус сметы")
        if _current_user.get("role") in PACKAGE_LIMIT_ROLES and (
            not has_package_access(_current_user, current_work_package)
            or not has_package_access(_current_user, new_work_package)
        ) and not (
            allow_worker_project_submit
            and _current_user.get("role") in WORKER_EXECUTION_ROLES
        ):
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Нет доступа к пакету сметы")
        if new_status == "Активная" and new_status != prev_status and not can_activate_estimate(_current_user.get("role")):
            cur.close(); conn.close()
            raise HTTPException(status_code=403, detail="Активировать смету может сметчик, директор или замдиректора")
        # Build lookup of old done qty by (section name, item name)
        old_done = {}
        for s in old_sections:
            for it in (s.get("items") or []):
                key = (s.get("name",""), it.get("name",""))
                old_done[key] = float(it.get("doneQuantity") or 0)

        journal_sections = j.loads(j.dumps(new_sections, ensure_ascii=False))
        if submitted is None and _current_user.get("role") in WORKER_EXECUTION_ROLES:
            for s in new_sections:
                for it in (s.get("items") or []):
                    key = (s.get("name",""), it.get("name",""))
                    old_q = old_done.get(key, 0)
                    try:
                        new_done = float(it.get("doneQuantity") or 0)
                    except Exception:
                        new_done = 0
                    if new_done > old_q:
                        it["doneQuantity"] = old_q

        affected_estimates = []
        if new_status == "Активная" and (
            prev_status != "Активная"
            or new_smeta_type != normalize_smeta_type(prev[4])
            or new_work_package != current_work_package
        ):
            if not estimate_scope.get("projectId"):
                cur.close(); conn.rollback(); conn.close()
                raise HTTPException(
                    status_code=409,
                    detail="Объект сметы не определён; активация остановлена",
                )
            affected_estimates = supersede_other_active_estimates(
                cur,
                company_id=estimate_scope["companyId"],
                project_id=estimate_scope.get("projectId"),
                smeta_type=new_smeta_type,
                work_package=new_work_package,
                keep_id=id,
            )

        cur.execute("""UPDATE estimates
                          SET name=%s,version=%s,sections_json=%s,smeta_type=%s,work_package=%s,status=%s
                        WHERE id=%s AND company_id=%s AND revision=%s RETURNING revision""",
            (new_name,new_version,j.dumps(new_sections,ensure_ascii=False),new_smeta_type,new_work_package,new_status,
             id,estimate_scope["companyId"],expected_revision))
        saved_revision = cur.fetchone()[0]

        today = None
        journal_added = 0
        acts_added = 0
        auto_journal_status = "На проверке"
        auto_confirmed_by = ""
        auto_confirmed_at = None
        work_journal_materials = data.get("_workJournalMaterials") or {}
        work_journal_params = data.get("_workJournalParams") or {}
        try:
            from backend.features.estimate_access.journal_keys import journal_item_keys
        except ModuleNotFoundError:
            from features.estimate_access.journal_keys import journal_item_keys

        def _journal_params_for_delta(section_idx, item_idx, section_name, item_name, item=None):
            keys = journal_item_keys(id, section_idx, item_idx, section_name, item_name, item)
            for k in keys:
                if k in work_journal_params and isinstance(work_journal_params.get(k), dict):
                    params = dict(work_journal_params.get(k) or {})
                    params["_estimateItemKey"] = params.get("estimateItemKey") or k
                    return params
            return {"_estimateItemKey": str(id) + ":" + str(section_idx) + ":" + str(item_idx)}

        matched_material_keys = set()

        def _materials_for_delta(section_idx, item_idx, section_name, item_name, item=None):
            keys = journal_item_keys(id, section_idx, item_idx, section_name, item_name, item)
            matched_material_keys.update(k for k in keys if k in work_journal_materials)
            if use_material_v2:
                provided = [work_journal_materials[k] for k in keys if k in work_journal_materials]
                if provided and any(value != provided[0] for value in provided[1:]):
                    raise HTTPException(409, "Одна строка работы содержит противоречащие друг другу списки расхода")
            raw = []
            for k in keys:
                if k in work_journal_materials:
                    raw = work_journal_materials.get(k) or []
                    break
            used = []
            for m in raw if isinstance(raw, list) else []:
                if use_material_v2:
                    work_material_service.source_quantities(m)
                try:
                    qty = float(m.get("quantity") or 0)
                except Exception:
                    qty = 0
                name = (m.get("name") or "").strip()
                if name and qty > 0:
                    row = {"name": name, "quantity": qty, "unit": m.get("unit") or "шт"}
                    row.update(material_source(m, qty, v2=use_material_v2))
                    try:
                        norm_qty = float(m.get("normQuantity") or 0)
                    except Exception:
                        norm_qty = 0
                    if norm_qty > 0:
                        row["normQuantity"] = norm_qty
                    if m.get("normSource"):
                        row["normSource"] = m.get("normSource")
                    if m.get("normRuleId") or m.get("ruleId"):
                        row["normRuleId"] = m.get("normRuleId") or m.get("ruleId")
                    if m.get("normThicknessMm") or m.get("thicknessMm"):
                        row["normThicknessMm"] = m.get("normThicknessMm") or m.get("thicknessMm")
                    if "autoNorm" in m:
                        row["autoNorm"] = bool(m.get("autoNorm"))
                    if "overNorm" in m:
                        row["overNorm"] = bool(m.get("overNorm"))
                    if m.get("overNormReason"):
                        row["overNormReason"] = m.get("overNormReason")
                    used.append(row)
            return used

        for section_idx, s in enumerate(journal_sections):
            for item_idx, it in enumerate(s.get("items") or []):
                new_done = float(it.get("doneQuantity") or 0)
                key = (s.get("name",""), it.get("name",""))
                old_q = old_done.get(key, 0)
                delta = submitted.get((section_idx,item_idx), 0) if submitted is not None else new_done - old_q
                if delta <= 0:
                    continue
                brigade = (it.get("brigadeName") or "").strip()
                unit = it.get("unit") or "шт"
                customer_price = _estimate_item_unit_price(it)
                execution_price, execution_mode = _estimate_item_execution_price(it, customer_price)
                used_materials = _materials_for_delta(section_idx, item_idx, s.get("name",""), it.get("name",""), it)
                journal_params = _journal_params_for_delta(section_idx, item_idx, s.get("name",""), it.get("name",""), it)
                journal_hidden_work = bool(it.get("hiddenWork") or it.get("hidden_work"))
                journal_photo_url = journal_params.get("photoUrl") or ""
                if hidden_work_photo_required(
                    hidden_work=journal_hidden_work,
                    status=auto_journal_status,
                    photo_url=journal_photo_url,
                ):
                    cur.close(); conn.close()
                    raise HTTPException(status_code=409, detail=HIDDEN_WORK_PHOTO_REQUIRED_DETAIL)
                if submitted is None and _num(journal_params.get("customerPricePerUnit")) > 0:
                    customer_price = _num(journal_params.get("customerPricePerUnit"))
                if _num(journal_params.get("executionPricePerUnit")) > 0:
                    execution_price = _num(journal_params.get("executionPricePerUnit"))
                    execution_mode = journal_params.get("executionPriceMode") or "fixed"
                # Resolve the company clock only for a new journal entry without a date.
                if not journal_params.get("date") and today is None:
                    zone_name = "Europe/Moscow"
                    cur.execute("SELECT to_regclass('companies') IS NOT NULL")
                    if cur.fetchone()[0]:
                        cur.execute("SELECT to_jsonb(c)->>'display_timezone' FROM companies c WHERE id=%s",
                                    (estimate_scope["companyId"],))
                        zone_name = (cur.fetchone() or [None])[0] or zone_name
                    try:
                        zone = ZoneInfo(zone_name)
                    except (ValueError, ZoneInfoNotFoundError):
                        zone = ZoneInfo("Europe/Moscow")
                    today = datetime.now(timezone.utc).astimezone(zone).date().isoformat()
                journal_date = str(journal_params.get("date") or today)[:10]
                journal_comment = (journal_params.get("comment") or it.get("comment") or "").strip()
                if not journal_comment:
                    journal_comment = "Авто-запись при изменении doneQuantity по позиции сметы №" + str(id)
                try:
                    room_id = int(journal_params.get("roomId") or 0) or None
                except Exception:
                    room_id = None
                room_name = journal_params.get("roomName") or ""
                if _current_user.get("role") in WORKER_EXECUTION_ROLES and not room_id and not str(room_name).strip():
                    if _project_has_rooms(cur, project_name, estimate_scope["companyId"], estimate_scope.get("projectId")):
                        cur.close(); conn.close()
                        raise HTTPException(status_code=400, detail="Для закрытия работы нужно выбрать помещение. Так система не даст задвоить объём и свяжет работу с обмерами.")
                    room_name = "Без помещения"
                estimate_item_key = journal_params.get("estimateItemKey") or journal_params.get("_estimateItemKey") or (str(id) + ":" + str(section_idx) + ":" + str(item_idx))
                try:
                    work_package_for_journal = journal_params.get("workPackage") or new_work_package
                    if (_current_user.get("role") in PACKAGE_LIMIT_ROLES
                            and _current_user.get("role") not in WORKER_EXECUTION_ROLES
                            and not has_work_execution_package_access(_current_user, project_name, work_package_for_journal)):
                        raise HTTPException(status_code=403, detail="Нет доступа к пакету работ")
                    contract_item_id = journal_params.get("contractItemId") or journal_params.get("contract_item_id")
                    if _current_user.get("role") in WORKER_EXECUTION_ROLES:
                        assigned_item = _worker_contract_item_for_work(
                            cur,
                            _current_user,
                            project_name,
                            it.get("name",""),
                            contract_item_id,
                            work_package_for_journal,
                            estimate_item_key,
                        )
                        _validate_contract_item_capacity(assigned_item, delta)
                        contract_item_id = assigned_item.get("id")
                        execution_price = _float_or_zero(assigned_item.get("price_brigade"))
                        if execution_price <= 0:
                            raise HTTPException(status_code=400, detail="Для работы не задана цена исполнителя в договорной позиции")
                        execution_mode = "brigade_contract"
                    duplicate_work = _work_journal_duplicate(
                        cur,
                        project_name,
                        room_id=room_id,
                        room_name=room_name,
                        estimate_item_key=estimate_item_key,
                        description=it.get("name",""),
                        work_package=work_package_for_journal,
                        company_id=estimate_scope["companyId"],
                        on_date=journal_date,
                        allow_confirmed_same_day=(
                            _current_user.get("role") in WORKER_EXECUTION_ROLES
                            and not room_id
                            and str(room_name or "").strip() == "Без помещения"
                        ),
                    )
                    if duplicate_work:
                        _raise_work_journal_duplicate(duplicate_work)
                    used_materials = _force_work_material_package(used_materials, work_package_for_journal)
                    for material in used_materials:
                        source = material["workPackage"]
                        if source != normalize_work_package(work_package_for_journal) and not has_package_access(_current_user, source):
                            raise HTTPException(403, "Нет доступа к пакету выдачи материала")
                    material_project = {"id": estimate_scope["projectId"], "companyId": estimate_scope["companyId"], "name": project_name}
                    if use_material_v2:
                        used_materials = work_material_service.prepare(cur, material_project, _current_user, used_materials,
                            material_key=_material_control_key_resolved, personal_balance=_personal_material_balance,
                            norm_unit=_norm_base_unit)
                    _validate_work_material_norm_reasons(
                        used_materials,
                        cur,
                        company_id=estimate_scope["companyId"],
                        project=project_name,
                        estimate_id=id,
                        project_id=estimate_scope["projectId"],
                        estimate_item_key=estimate_item_key,
                        work_name=it.get("name", ""),
                        section_name=s.get("name", ""),
                        work_qty=delta,
                        work_unit=unit,
                        actor_role=_current_user.get("role") or "",
                    )
                    if not use_material_v2:
                        for m in _work_material_map(used_materials, cur, project_name, company_id=estimate_scope["companyId"]).values():
                            _apply_material_work_writeoff(cur, project_name, m, _current_user, journal_date, brigade,
                                                           project_id=estimate_scope["projectId"])
                    materials_json = j.dumps(work_material_service.public_items(used_materials) if use_material_v2 else used_materials, ensure_ascii=False) if used_materials else None
                    cur.execute("""INSERT INTO work_journal
                                   (company_id, master_id, master_name, project, description, unit, quantity, price_per_unit, total, date, status, comment,
                                    photo_url, materials_used, estimate_id, section_name, hidden_work, confirmed_by, confirmed_at,
                                    work_package, room_id, room_name, surface, estimate_item_name, estimate_item_key,
                                    contract_item_id, customer_price_per_unit, customer_total, execution_price_per_unit, execution_total, execution_price_mode,
                                    project_id)
                                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                                   RETURNING id""",
                                (estimate_scope["companyId"], _current_user.get("id"), _current_user.get("name") or brigade or "(из сметы)", project_name, it.get("name",""), unit, delta, execution_price, round(delta*execution_price,2), journal_date,
                                 auto_journal_status,
                                 journal_comment,
                                 journal_photo_url,
                                 materials_json, id, s.get("name",""), journal_hidden_work, auto_confirmed_by, auto_confirmed_at,
                                 work_package_for_journal,
                                 room_id,
                                 room_name,
                                 journal_params.get("surface") or "",
                                 journal_params.get("estimateItemName") or it.get("name",""),
                                 estimate_item_key,
                                 contract_item_id, customer_price, round(delta*customer_price,2), execution_price, round(delta*execution_price,2), execution_mode,
                                 estimate_scope.get("projectId")))
                    work_journal_id = cur.fetchone()[0]
                    if use_material_v2:
                        work_material_service.post(cur, material_project, _current_user, work_journal_id,
                                                   material_operation_id, used_materials, journal_date)
                    work_row = _work_journal_sync_row(cur, work_journal_id)
                    _recalculate_contract_item_done_from_work_journal(cur, contract_item_id)
                    if auto_journal_status == "Подтверждено":
                        _recalculate_estimate_item_done_from_work_journal(cur, work_row)
                        _sync_daily_interim_act_from_work_journal(cur, work_row)
                    _sync_room_work_from_journal(
                        cur,
                        work_row,
                        allow_confirmed_same_day=(
                            _current_user.get("role") in WORKER_EXECUTION_ROLES
                            and not room_id
                            and str(room_name or "").strip() == "Без помещения"
                        ),
                    )
                    acts_added += _sync_hidden_work_act_from_journal(cur, work_row)
                    journal_added += 1
                except HTTPException:
                    conn.rollback()
                    cur.close(); conn.close()
                    raise
                except Exception as e:
                    conn.rollback()
                    cur.close(); conn.close()
                    raise HTTPException(status_code=500, detail=internal_error(e))

                # If item flagged as hidden work — create draft АОСР (Акт освидетельствования скрытых работ)
                if it.get("hiddenWork"):
                    try:
                        # Не плодим дубли: один АОСР на позицию сметы (estimate_id + наименование работы)
                        cur.execute("""SELECT COUNT(*) FROM hidden_works_acts
                                        WHERE company_id=%s AND estimate_id=%s AND work_name=%s""",
                                    (estimate_scope["companyId"], id, it.get("name","")))
                        already = (cur.fetchone()[0] or 0) > 0
                        if not already:
                            cur.execute("""SELECT COUNT(*) FROM hidden_works_acts
                                            WHERE company_id=%s AND project_name=%s""",
                                        (estimate_scope["companyId"], project_name))
                            next_num = (cur.fetchone()[0] or 0) + 1
                            act_number = "АОСР-"+str(next_num)+"/"+str(id)
                            act_work_package = (work_package_for_journal if 'work_package_for_journal' in locals() else new_work_package) or "Основная"
                            cur.execute("""INSERT INTO hidden_works_acts
                                           (company_id, project_name, estimate_id, act_number, work_name, section_name, work_package, brigade,
                                            quantity, unit, price_per_unit, total, work_date, status)
                                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                                (estimate_scope["companyId"], project_name, id, act_number, it.get("name",""), s.get("name",""), act_work_package,
                                 brigade or "", delta, unit, customer_price, round(delta*customer_price,2), journal_date, "Черновик"))
                            acts_added += 1
                    except Exception as e:
                        print("AUTO-ACT ERROR:", str(e))

        # Выполнение договорной позиции меняется только пересчётом подтверждённых
        # записей ЖПР по contract_item_id. Сохранение сметы не меняет выданный объём.
        brigade_synced = 0

        supply_refresh = {"scanned": 0, "updated": 0}
        estimate_materials_changed = not _sections_equal_except_done(old_sections, new_sections)
        estimate_scope_changed = (
            new_status != prev_status
            or new_smeta_type != normalize_smeta_type(prev[4])
            or new_work_package != current_work_package
        )
        try:
            if new_status == "Активная" and project_name and (estimate_materials_changed or estimate_scope_changed):
                supply_refresh = _refresh_open_supply_controls_for_estimate(
                    cur,
                    project_name,
                    estimate_scope["companyId"],
                    estimate_scope.get("projectId"),
                )
            save_history(cur, estimate_scope, _current_user, id, new_version, data.get("versionComment", ""),
                         old_sections, new_sections)
            if (
                new_status == "Активная"
                and new_smeta_type == "Заказчик"
                and estimate_scope.get("projectId")
            ):
                ensure_active_estimate_snapshot(
                    cur,
                    estimate_id=id,
                    company_id=estimate_scope["companyId"],
                    project_id=estimate_scope["projectId"],
                    created_by=_current_user.get("name") or "",
                )
            saved_revision = read_estimate_revision(cur, id, estimate_scope["companyId"])
            if use_material_v2:
                if not journal_added or set(work_journal_materials) - matched_material_keys:
                    raise HTTPException(409, "Расход должен относиться к новым отправляемым строкам работы")
                work_material_runtime.finish_operation(cur, material_operation_id, {
                    "ok": True, "revision": saved_revision, "journalEntries": journal_added, "hiddenWorkActs": acts_added,
                    "brigadeItemsSynced": brigade_synced, "supplyControlRefresh": supply_refresh})
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()
        agent_dispatch_report = handoff_estimate_activation_transition(
            previous_status=prev_status,
            next_status=new_status,
            company_id=estimate_scope["companyId"],
            project_id=estimate_scope.get("projectId"),
            estimate_id=id,
            version=new_version,
            sections=new_sections,
        )
        revision_impact_report = handoff_estimate_revision_impact_transition(
            previous_status=prev_status,
            next_status=new_status,
            company_id=estimate_scope["companyId"],
            project_id=estimate_scope.get("projectId"),
            estimate_id=id,
            version=new_version,
            sections=new_sections,
        )
        _run_project_ai_control_safely(project_name, "estimate:update", estimate_scope["companyId"], estimate_scope.get("projectId"))
        response = {"ok": True, "revision": saved_revision, "journalEntries": journal_added, "hiddenWorkActs": acts_added, "brigadeItemsSynced": brigade_synced, "supplyControlRefresh": supply_refresh, "affectedEstimates": affected_estimates}
        if _current_user.get("role") not in WORKER_EXECUTION_ROLES:
            try:
                from backend.features.estimates.calculations import project_sections
            except ModuleNotFoundError:
                from features.estimates.calculations import project_sections
            response["sections"] = project_sections(_current_user.get("role"), new_sections)
        if agent_dispatch_report is not None:
            response[
                "agentDispatchShadow"
                if agent_dispatch_report.get("mode") == "shadow"
                else "agentDispatch"
            ] = agent_dispatch_report
        if revision_impact_report is not None:
            response[
                "revisionImpactShadow"
                if revision_impact_report.get("mode") == "shadow"
                else "revisionImpactQueue"
            ] = revision_impact_report
        return response

    @app.put("/estimates/{id}/status")
    def update_estimate_status(
        id: int,
        data: dict,
        background_tasks: BackgroundTasks,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        status = data.get("status") or "Черновик"
        if status not in ("Активная", "Черновик", "Архив"):
            raise HTTPException(status_code=400, detail="Недопустимый статус сметы")
        conn = get_db()
        conn.autocommit = False
        try:
            lock_cur = conn.cursor()
            try:
                lock_estimate_project(lock_cur, id)
            finally:
                lock_cur.close()
            actor, estimate = _resolve_estimate_mutation_actor(
                conn,
                current_user,
                id,
                ESTIMATE_WRITE_ROLES,
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
        except BaseException:
            conn.rollback(); conn.close()
            raise
        if not can_activate_estimate(actor.get("role")):
            conn.rollback(); conn.close()
            raise HTTPException(status_code=403, detail="Активировать смету может сметчик, директор или замдиректора")
        cur = conn.cursor()
        try:
            require_estimate_revision(cur, id, estimate["companyId"], data)
        except BaseException:
            cur.close(); conn.rollback(); conn.close()
            raise
        cur.execute("""SELECT project_id, project_name, COALESCE(smeta_type,'Заказчик'),
                              COALESCE(work_package,'Основная'), COALESCE(version,'1.0'),
                              sections_json, COALESCE(status,'Черновик'), creator_user_id
                         FROM estimates WHERE id=%s AND company_id=%s""", (id, estimate["companyId"]))
        row = cur.fetchone()
        if not row:
            cur.close(); conn.close()
            raise HTTPException(status_code=404, detail="Смета не найдена")
        project_id = row[0]
        project_name = row[1] or ""
        smeta_type = normalize_smeta_type(row[2])
        work_package = normalize_work_package(row[3])
        estimate_version = row[4] or "1.0"
        previous_status = row[6] or "Черновик"
        try:
            estimate_sections = json.loads(row[5]) if row[5] else []
        except Exception:
            estimate_sections = None
        affected_estimates = []
        metadata_only = status == "Архив" or "name" in data
        name = data.get("name")
        if metadata_only:
            if actor["role"] == "сметчик" and (not row[7] or actor.get("id") != row[7]):
                cur.close(); conn.rollback(); conn.close()
                raise HTTPException(403, detail="Сметчик может переименовывать и архивировать только свои сметы")
            if status != "Архив" and status != previous_status:
                cur.close(); conn.rollback(); conn.close()
                raise HTTPException(400, detail="Измените статус отдельно от названия")
            if "name" in data:
                if not isinstance(name, str) or not name.strip():
                    cur.close(); conn.rollback(); conn.close()
                    raise HTTPException(400, detail="Укажите название сметы")
                name = name.strip()
        if status == "Активная" and not metadata_only:
            if not _positive_int_or_none(project_id):
                cur.close()
                conn.rollback()
                conn.close()
                raise HTTPException(
                    status_code=409,
                    detail="Объект сметы не определён; активация остановлена",
                )
            cur.execute("SELECT pg_advisory_xact_lock(%s, %s)", (estimate["companyId"], project_id))
            cur.execute("""UPDATE estimates
                           SET status='Архив'
                           WHERE id<>%s
                             AND company_id=%s
                             AND project_id=%s
                             AND COALESCE(NULLIF(BTRIM(COALESCE(smeta_type, '')), ''), 'Заказчик')=%s
                             AND COALESCE(NULLIF(BTRIM(COALESCE(work_package, '')), ''), 'Основная')=%s
                             AND status='Активная' RETURNING id, revision, revision - 1""",
                        (id, estimate["companyId"], project_id, smeta_type, work_package))
            affected_estimates = [{"id": row[0], "revision": row[1], "previousRevision": row[2], "status": "Архив"}
                                  for row in cur.fetchall()]
        cur.execute("UPDATE estimates SET status=%s,name=COALESCE(%s,name) WHERE id=%s AND company_id=%s RETURNING revision",
                    (status, name, id, estimate["companyId"]))
        saved_revision = cur.fetchone()[0]
        affected_estimates.append({"id": id, "revision": saved_revision, "previousRevision": data["expectedRevision"], "status": status})
        supply_refresh = {"scanned": 0, "updated": 0}
        if not metadata_only and status == "Активная" and project_name:
            supply_refresh = _refresh_open_supply_controls_for_estimate(
                cur,
                project_name,
                estimate["companyId"],
                project_id,
            )
        if not metadata_only and status == "Активная" and smeta_type == "Заказчик":
            ensure_active_estimate_snapshot(
                cur,
                estimate_id=id,
                company_id=estimate["companyId"],
                project_id=project_id,
                created_by=actor.get("name") or current_user.get("name") or "",
            )
        try:
            conn.commit()
        except BaseException as error:
            conn.rollback()
            try:
                from backend.features.estimates.active_version import is_active_estimate_conflict
            except ModuleNotFoundError:
                from features.estimates.active_version import is_active_estimate_conflict
            cur.close(); conn.close()
            if is_active_estimate_conflict(error):
                raise HTTPException(
                    status_code=409,
                    detail="У объекта уже есть текущая согласованная версия этой сметы",
                ) from error
            raise
        cur.close(); conn.close()
        if metadata_only:
            if name is not None:
                affected_estimates[-1]["name"] = name
            return {"ok": True, "revision": saved_revision, "status": status, "name": name,
                    "affectedEstimates": affected_estimates, "supplyControlRefresh": supply_refresh}
        agent_dispatch_report = handoff_estimate_activation_transition(
            previous_status=previous_status,
            next_status=status,
            company_id=estimate["companyId"],
            project_id=project_id,
            estimate_id=id,
            version=estimate_version,
            sections=estimate_sections,
        )
        revision_impact_report = handoff_estimate_revision_impact_transition(
            previous_status=previous_status,
            next_status=status,
            company_id=estimate["companyId"],
            project_id=project_id,
            estimate_id=id,
            version=estimate_version,
            sections=estimate_sections,
        )
        if project_name:
            background_tasks.add_task(_run_project_ai_control_safely, project_name, "estimate:status", estimate["companyId"], project_id)
        response = {"ok": True, "revision": saved_revision, "status": status, "affectedEstimates": affected_estimates, "supplyControlRefresh": supply_refresh}
        if agent_dispatch_report is not None:
            response[
                "agentDispatchShadow"
                if agent_dispatch_report.get("mode") == "shadow"
                else "agentDispatch"
            ] = agent_dispatch_report
        if revision_impact_report is not None:
            response[
                "revisionImpactShadow"
                if revision_impact_report.get("mode") == "shadow"
                else "revisionImpactQueue"
            ] = revision_impact_report
        return response


    @app.put("/estimates/{id}/toggle-template")
    def toggle_estimate_template(
        id: int,
        data: dict,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        try:
            _, estimate = _resolve_estimate_mutation_actor(
                conn,
                current_user,
                id,
                (*LEADERSHIP_ROLES, "сметчик", "главный_инженер"),
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
        except BaseException:
            conn.rollback(); conn.close()
            raise
        cur = conn.cursor()
        try:
            require_estimate_revision(cur, id, estimate["companyId"], data)
        except BaseException:
            cur.close(); conn.rollback(); conn.close()
            raise
        cur.execute("""UPDATE estimates SET is_template = NOT COALESCE(is_template,FALSE)
                        WHERE id=%s AND company_id=%s RETURNING is_template,revision""",
                    (id, estimate["companyId"]))
        conn.commit()
        row = cur.fetchone()
        cur.close(); conn.close()
        return {"ok": True, "isTemplate": bool(row[0]), "revision": int(row[1])}

    app.include_router(router)
    globals()['create_estimate'] = create_estimate
    globals()['update_estimate'] = update_estimate
    globals()['_update_estimate_with_connection'] = _update_estimate_with_connection
    globals()['update_estimate_status'] = update_estimate_status
    globals()['toggle_estimate_template'] = toggle_estimate_template

def register_estimate_delete_module(app, deps):
    _resolve_work_company_context = deps['_resolve_work_company_context']
    effective_company_actors = deps['effective_company_actors']
    get_current_user = deps['get_current_user']
    get_db = deps['get_db']
    log_audit = deps['log_audit']
    require_estimate_revision = deps['require_estimate_revision']
    router = APIRouter()

    @router.delete("/estimates/{id}")
    def delete_estimate(
        id: int,
        hard: bool = False,
        expectedRevision: Optional[int] = None,
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        if not hard:
            raise HTTPException(status_code=400, detail="Для удаления сметы требуется явное подтверждение")
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            context = _resolve_work_company_context(
                cur, current_user, None, "write", x_company_id=x_company_id, x_company_mode=x_company_mode,
            )
            actors = list(effective_company_actors(current_user, context))
            actor = next((item for role in ("директор", "сметчик") for item in actors if item.get("role") == role), None)
            if not actor:
                raise HTTPException(status_code=403, detail="Удалить черновик может директор или сметчик, который его создал")
            cur.execute(
                """SELECT id,company_id,project_id,COALESCE(project_name,'') AS project_name,
                          COALESCE(status,'Черновик') AS status, creator_user_id
                     FROM estimates
                    WHERE id=%s AND company_id=%s
                    FOR UPDATE""",
                (id, actor["companyId"]),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Смета не найдена в выбранной компании")
            estimate = {
                "id": int(row["id"]),
                "companyId": int(row["company_id"]),
                "projectId": row.get("project_id"),
                "projectName": row.get("project_name") or "",
            }
            if actor["role"] == "сметчик" and (not actor.get("id") or row.get("creator_user_id") != actor["id"]):
                raise HTTPException(403, detail="Сметчик может удалить только свой черновик")
            require_estimate_revision(cur, id, actor["companyId"], {"expectedRevision": expectedRevision})
            if (row.get("status") or "Черновик") != "Черновик":
                raise HTTPException(status_code=409, detail="Удалять можно только черновик. Активную смету сначала снимите с активности.")
            try:
                from backend.features.estimate_deletion.service import (
                    delete_estimate_technical_records,
                    find_estimate_delete_blockers,
                )
            except ModuleNotFoundError:
                from features.estimate_deletion.service import (
                    delete_estimate_technical_records,
                    find_estimate_delete_blockers,
                )
            blockers = find_estimate_delete_blockers(
                cur,
                estimate_id=estimate["id"],
                company_id=estimate["companyId"],
                project_name=estimate["projectName"],
            )
            if blockers:
                raise HTTPException(
                    status_code=409,
                    detail="Смета уже используется: " + ", ".join(blockers) + ". Оставьте её в архиве, чтобы не потерять историю объекта.",
                )
            delete_estimate_technical_records(cur, estimate_id=estimate["id"],
                                              company_id=estimate["companyId"], project_id=estimate["projectId"])
            cur.execute("DELETE FROM estimates WHERE id=%s AND company_id=%s", (estimate["id"], estimate["companyId"]))
            if cur.rowcount != 1:
                raise HTTPException(status_code=409, detail="Смету не удалось удалить: запись изменилась, обновите список")
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()
        log_audit(
            user_name=actor.get("name") or current_user.get("name") or "",
            user_role=actor["role"],
            action="estimate_delete",
            entity_type="estimate",
            entity_id=id,
            description="Удалён неиспользуемый черновик сметы",
            project_name=estimate.get("projectName") or "",
            user_id=actor.get("id") or current_user.get("id"),
            owner_scope="company",
            company_id=estimate["companyId"],
            project_id=estimate.get("projectId"),
        )
        return {"ok": True, "id": id}

    app.include_router(router)
    globals()['delete_estimate'] = delete_estimate

def register_estimate_distribution_suggest_module(app, deps):
    ESTIMATE_WRITE_ROLES = deps['ESTIMATE_WRITE_ROLES']
    YANDEX_API_KEY = deps['YANDEX_API_KEY']
    YANDEX_FOLDER_ID = deps['YANDEX_FOLDER_ID']
    _estimate_item_type_backend = deps['_estimate_item_type_backend']
    get_db = deps['get_db']
    require_estimate_access = deps['require_estimate_access']
    require_roles = deps['require_roles']
    router = APIRouter()

    @router.post("/estimates/{estimate_id}/ai-distribute-suggest")
    def ai_suggest_distribution(estimate_id: int, data: dict, _current_user: dict = Depends(require_roles(*ESTIMATE_WRITE_ROLES))):
        import json as _json
        try:
            from backend.features.estimate_distribution.model import (
                generate_estimate_distribution,
            )
        except ModuleNotFoundError:
            from features.estimate_distribution.model import generate_estimate_distribution

        brigade_names = data.get("brigadeNames") or []
        if not brigade_names:
            raise HTTPException(status_code=400, detail="Передайте список бригад (brigadeNames)")

        conn = get_db()
        cur = conn.cursor()
        require_estimate_access(cur, estimate_id, _current_user)
        cur.execute("SELECT name, sections_json, project_name FROM estimates WHERE id=%s AND company_id=%s", (estimate_id, _current_user["companyId"]))
        row = cur.fetchone()
        if not row:
            cur.close(); conn.close()
            raise HTTPException(status_code=404, detail="Смета не найдена")
        try:
            sections = _json.loads(row[1]) if row[1] else []
        except Exception:
            sections = []
        cur.close(); conn.close()

        # Flatten items
        items = []
        for s in sections:
            section_name = s.get("name","")
            for it in (s.get("items") or []):
                if _estimate_item_type_backend(it, section_name) != "work":
                    continue
                items.append({"section": section_name, "name": it.get("name",""), "unit": it.get("unit",""), "quantity": it.get("quantity",0)})

        if not items:
            return {"ok": True, "assignments": []}

        instructions = "Ты отвечаешь СТРОГО валидным JSON. Никакого markdown, ```, только сам JSON."
        prompt = ("Распредели позиции сметы между бригадами по специализации.\n\nБРИГАДЫ:\n" +
                  "\n".join("- " + b for b in brigade_names) +
                  "\n\nПОЗИЦИИ:\n" +
                  "\n".join(str(i+1) + ". [" + it["section"] + "] " + it["name"] for i, it in enumerate(items)) +
                  "\n\nОТВЕТЬ JSON формате:\n{\"assignments\": [{\"index\": номер_позиции_с_1, \"brigadeName\": \"имя бригады из списка выше\"}]}\n" +
                  "Привязывай позицию к бригаде по специализации. Если непонятно — выбирай 'Общестроительные' или первую общестроительную бригаду из списка.")

        raw = generate_estimate_distribution(
            prompt,
            instructions,
            YANDEX_API_KEY,
            YANDEX_FOLDER_ID,
        )

        if not raw:
            raise HTTPException(status_code=500, detail="ИИ не ответил")

        import re as _re
        clean = _re.sub(r"^```(?:json)?\s*", "", raw).strip()
        clean = _re.sub(r"\s*```\s*$", "", clean).strip()
        s_idx = clean.find("{"); e_idx = clean.rfind("}")
        parsed = None
        if s_idx >= 0 and e_idx > s_idx:
            try:
                parsed = _json.loads(clean[s_idx:e_idx+1])
            except Exception:
                parsed = None
        if not parsed or not isinstance(parsed.get("assignments"), list):
            raise HTTPException(status_code=500, detail="ИИ вернул не JSON")

        # Map index -> brigade
        result = []
        for a in parsed["assignments"]:
            idx = int(a.get("index", 0)) - 1
            if 0 <= idx < len(items):
                result.append({"itemIndex": idx, "brigadeName": str(a.get("brigadeName") or "")})
        return {"ok": True, "assignments": result, "items": items}

    app.include_router(router)
    globals()['ai_suggest_distribution'] = ai_suggest_distribution
