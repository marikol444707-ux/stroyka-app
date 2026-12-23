from fastapi import HTTPException

from ..project_access.service import project_visibility_filter


def _positive_int(value):
    try:
        result = int(value)
    except (TypeError, ValueError):
        return None
    return result if result > 0 else None


# A journal row belongs to the project with the stored id.
# Old rows without an id may use the name only when that name is unique
# inside the same company. A shared name never attaches the row to either object.
WORK_JOURNAL_PROJECT_JOIN_SQL = """
JOIN projects p
  ON p.company_id = wj.company_id
 AND (
      (wj.project_id IS NOT NULL AND p.id = wj.project_id)
      OR (
          wj.project_id IS NULL
          AND p.name = wj.project
          AND NOT EXISTS (
              SELECT 1
                FROM projects same_name
               WHERE same_name.company_id = wj.company_id
                 AND same_name.name = wj.project
                 AND same_name.id <> p.id
          )
      )
 )
""".strip()

# A name-only request stays empty when the company has two objects with that name.
WORK_JOURNAL_UNIQUE_NAME_SQL = """
p.name=%s
AND NOT EXISTS (
    SELECT 1
      FROM projects same_name
     WHERE same_name.company_id = p.company_id
       AND same_name.name = p.name
       AND same_name.id <> p.id
)
""".strip()


def work_journal_project_join_sql():
    return WORK_JOURNAL_PROJECT_JOIN_SQL


def work_journal_project_conditions(project_id=None, project_name=""):
    exact_id = _positive_int(project_id)
    if exact_id:
        return ["p.id=%s"], [exact_id]
    name = str(project_name or "").strip()
    if name:
        return [WORK_JOURNAL_UNIQUE_NAME_SQL], [name]
    return [], []


def work_journal_status_condition(status=""):
    value = str(status or "").strip()
    if not value:
        return [], []
    return ["wj.status=%s"], [value]


def _name_count(row):
    if isinstance(row, dict):
        value = row.get("same_name_count", row.get("count"))
    elif isinstance(row, (list, tuple)) and row:
        value = row[0]
    else:
        value = 0
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def sync_work_journal_project_rename(cur, *, company_id, project_id, old_name, new_name):
    """Keep journal rows on the same object when its name changes.

    Rows that already store the object id are renamed in place.
    Rows without an id are attached only when the previous name was unique
    in this company. Another company's rows are never updated.
    """
    company_id = _positive_int(company_id)
    project_id = _positive_int(project_id)
    previous = "" if old_name is None else str(old_name)
    current = "" if new_name is None else str(new_name)
    if not company_id or not project_id or not current.strip() or current == previous:
        return {"linked": 0, "legacy": 0}
    legacy = 0
    if previous.strip():
        cur.execute(
            "SELECT COUNT(*) AS same_name_count FROM projects WHERE company_id=%s AND name=%s",
            (company_id, previous),
        )
        if _name_count(cur.fetchone()) == 1:
            cur.execute(
                """UPDATE work_journal
                      SET project=%s, project_id=%s
                    WHERE company_id=%s
                      AND project_id IS NULL
                      AND project=%s""",
                (current, project_id, company_id, previous),
            )
            legacy = int(getattr(cur, "rowcount", 0) or 0)
        else:
            # The old name belonged to more than one object. Leave those rows
            # without a guessed owner, and stop the name fallback from attaching
            # them to whichever object keeps the name.
            cur.execute(
                """UPDATE work_journal
                      SET project_id=0
                    WHERE company_id=%s
                      AND project_id IS NULL
                      AND project=%s""",
                (company_id, previous),
            )
    cur.execute(
        """UPDATE work_journal
              SET project=%s
            WHERE company_id=%s
              AND project_id=%s
              AND project IS DISTINCT FROM %s""",
        (current, company_id, project_id, current),
    )
    linked = int(getattr(cur, "rowcount", 0) or 0)
    return {"linked": linked, "legacy": legacy}


def resolve_work_journal_create_scope(
    cur,
    current_user,
    project_name,
    *,
    x_company_id,
    x_company_mode,
    deps,
    project_id=None,
):
    context = deps["resolve_work_company_context"](
        cur,
        current_user,
        None,
        "create",
        x_company_id=x_company_id,
        x_company_mode=x_company_mode,
    )
    actor = deps["require_project_write_actor"](
        deps["effective_company_actors"](current_user, context),
        deps["journal_write_roles"],
    )
    project = deps["resolve_project_parent"](
        cur,
        actor,
        project_id=project_id,
        project_name=str(project_name or "").strip(),
    )
    deps["require_project_parent_access"](
        cur,
        actor,
        project,
        deps["full_view_roles"],
    )
    company_id = _positive_int(project.get("companyId") or project.get("company_id"))
    project_id = _positive_int(project.get("id"))
    canonical_name = str(project.get("name") or "").strip()
    if not company_id or not project_id or not canonical_name:
        raise HTTPException(status_code=409, detail="Объект не имеет точного владельца")
    return actor, {
        "id": project_id,
        "companyId": company_id,
        "name": canonical_name,
    }


def require_work_journal_parent_owner(parent, project, label):
    if (
        _positive_int((parent or {}).get("companyId") or (parent or {}).get("company_id"))
        != _positive_int((project or {}).get("companyId") or (project or {}).get("company_id"))
        or _positive_int((parent or {}).get("projectId") or (parent or {}).get("project_id"))
        != _positive_int((project or {}).get("id"))
    ):
        raise HTTPException(
            status_code=409,
            detail=label + " относится к другой компании или объекту",
        )


def _values(actor, camel_key, snake_key):
    value = (actor or {}).get(camel_key, (actor or {}).get(snake_key, []))
    if isinstance(value, str):
        try:
            import json
            value = json.loads(value)
        except (TypeError, ValueError):
            value = []
    return sorted({str(item).strip() for item in (value or []) if str(item or "").strip()})


def work_journal_visibility_filter(
    company_actors,
    *,
    full_view_roles,
    scoped_roles,
    worker_roles,
    customer_roles,
    package_limit_roles,
):
    full_roles = set(full_view_roles)
    scoped = set(scoped_roles)
    workers = set(worker_roles)
    customers = set(customer_roles)
    package_roles = set(package_limit_roles)
    clauses, params, visible_actors = [], [], []
    for source_actor in company_actors or []:
        actor = dict(source_actor or {})
        company_id = _positive_int(actor.get("companyId") or actor.get("company_id"))
        role = str(actor.get("role") or "").strip()
        if not company_id or role not in full_roles | scoped | workers | customers:
            continue
        actor["companyId"] = company_id
        actor["role"] = role
        actor_clauses = ["wj.company_id=%s"]
        actor_params = [company_id]
        if role in scoped | customers:
            project_sql, project_params = project_visibility_filter(
                [actor],
                full_view_roles,
                column_prefix="p",
            )
            if project_sql == "FALSE":
                continue
            actor_clauses.append(project_sql)
            actor_params.extend(project_params)
        if role in workers:
            actor_clauses.append(
                "(COALESCE(wj.master_id,0)=%s OR "
                "(COALESCE(wj.master_id,0)=0 AND LOWER(TRIM(wj.master_name))=LOWER(TRIM(%s))))"
            )
            actor_params.extend([actor.get("id"), actor.get("name") or ""])
        # The executor's own journal rows stay visible after the work package
        # on the membership list is different from the issued naryad.
        if role in package_roles and role not in workers and role != "прораб":
            packages = _values(actor, "assignedPackages", "assigned_packages")
            if not packages:
                continue
            actor_clauses.append("COALESCE(NULLIF(wj.work_package,''),'Основная') = ANY(%s)")
            actor_params.append(packages)
        if role in customers:
            actor_clauses.append("wj.status='Подтверждено'")
        clauses.append("(" + " AND ".join(actor_clauses) + ")")
        params.extend(actor_params)
        visible_actors.append(actor)
    if not clauses:
        return "FALSE", [], []
    return "(" + " OR ".join(clauses) + ")", params, visible_actors


def mask_journal_submission(row, role, worker_roles):
    # INSERT RETURNING * also includes generated exact-money columns on newer databases.
    result = dict(row)
    if role in worker_roles or role == "прораб":
        for key in ("customer_price_per_unit", "customer_total", "customer_price_per_unit_money",
                    "customer_total_money", "customerPricePerUnit", "customerTotal"):
            if key in result:
                if role == "прораб":
                    result.pop(key)
                else:
                    result[key] = 0
    return result


def mask_work_journal_money(row, actor, worker_roles):
    item = dict(row or {})
    role = str((actor or {}).get("role") or "")
    if role in ('главный_инженер', 'зам_директора'):
        for key in ('executionPricePerUnit', 'executionTotal', 'executionPriceMode',
                    'execution_price_per_unit', 'execution_total', 'execution_price_mode'):
            item.pop(key, None)
        item['pricePerUnit'] = item.get('customerPricePerUnit') or 0
        item['total'] = item.get('customerTotal') or 0
        return item
    if role == 'прораб':
        for key in ('customerPricePerUnit', 'customerTotal', 'customer_price_per_unit', 'customer_total'):
            item.pop(key, None)
        item['pricePerUnit'] = item.get('executionPricePerUnit') or 0
        item['total'] = item.get('executionTotal') or 0
        return item
    if role == 'заказчик':
        from ..customer_cabinet.projections import customer_journal_entry
        item = customer_journal_entry(item)
    if role in ("заказчик", "технадзор", "стройконтроль", "кладовщик", "снабженец"):
        for key in (
            "pricePerUnit", "total", "executionPricePerUnit", "executionTotal",
            "customerPricePerUnit", "customerTotal",
        ):
            if role == "стройконтроль":
                item.pop(key, None)
                item.pop("executionPriceMode", None)
            else:
                item[key] = 0
    elif role in set(worker_roles):
        item["customerPricePerUnit"] = 0
        item["customerTotal"] = 0
        item["pricePerUnit"] = item.get("executionPricePerUnit") or 0
        item["total"] = item.get("executionTotal") or 0
    return item


def resolve_work_journal_mutation_scope(
    cur,
    current_user,
    journal_id,
    *,
    action_mode,
    x_company_id,
    x_company_mode,
    allowed_roles,
    deps,
):
    context = deps["resolve_work_company_context"](
        cur, current_user, None, action_mode,
        x_company_id=x_company_id,
        x_company_mode=x_company_mode,
    )
    actor = deps["require_project_write_actor"](
        deps["effective_company_actors"](current_user, context),
        allowed_roles,
    )
    cur.execute(
        """SELECT id,company_id,project,project_id,
                  COALESCE(NULLIF(work_package,''),'Основная') AS work_package,
                  master_id,master_name
             FROM work_journal WHERE id=%s FOR UPDATE""",
        (journal_id,),
    )
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Запись журнала не найдена")
    stored_company = _positive_int(row.get("company_id"))
    if not stored_company:
        raise HTTPException(status_code=409, detail="Компания записи ЖПР не определена")
    actor_company = _positive_int(actor.get("companyId") or actor.get("company_id"))
    if actor_company != stored_company:
        raise HTTPException(status_code=404, detail="Запись журнала не найдена")
    raw_project_id = row.get("project_id")
    stored_project_id = _positive_int(raw_project_id)
    if raw_project_id is not None and not stored_project_id:
        raise HTTPException(
            status_code=409,
            detail="Запись журнала не привязана к объекту: название было неоднозначным",
        )
    project = deps["resolve_project_parent"](
        cur,
        actor,
        project_id=stored_project_id,
        project_name="" if stored_project_id else str(row.get("project") or "").strip(),
        for_update=True,
    )
    deps["require_project_parent_access"](
        cur, actor, project, deps["full_view_roles"],
    )
    if _positive_int(project.get("companyId")) != stored_company:
        raise HTTPException(status_code=409, detail="Владелец ЖПР не совпадает с объектом")
    return actor, project, row

def confirmation_fields(payload, previous_status, actor):
    from datetime import datetime, timezone
    data = {key: value for key, value in payload.items() if key not in ("confirmedBy", "confirmedAt")}
    if data.get("status") == "Подтверждено" and previous_status != "Подтверждено":
        data["confirmedBy"] = actor.get("name") or str(actor["id"])
        data["confirmedAt"] = datetime.now(timezone.utc).isoformat()
    return data
