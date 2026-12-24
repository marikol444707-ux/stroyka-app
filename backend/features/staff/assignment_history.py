"""Keep removed project assignments so object cards can show a per-object archive."""
import json


def _as_names(values):
    if isinstance(values, str):
        try:
            values = json.loads(values)
        except ValueError:
            values = [values]
    names = []
    seen = set()
    for value in values or []:
        name = str(value or "").strip()
        if not name or name in seen:
            continue
        seen.add(name)
        names.append(name)
    return names


def _row_value(row, key, index=0):
    if row is None:
        return None
    if isinstance(row, dict):
        return row.get(key)
    if isinstance(row, (list, tuple)) and len(row) > index:
        return row[index]
    return None


def current_staff_assignment_names(cur, company_id, staff_id, staff_project=""):
    names = _as_names([staff_project])
    cur.execute(
        """SELECT assigned_projects
             FROM public.user_company_roles
            WHERE company_id=%s AND staff_id=%s
            ORDER BY COALESCE(active, TRUE) DESC, id DESC
            LIMIT 1""",
        (company_id, staff_id),
    )
    row = cur.fetchone()
    names.extend(_as_names(_row_value(row, "assigned_projects", 0)))
    return _as_names(names)


def remember_removed_project_assignments(
    cur, company_id, staff_id, previous_names, current_names
):
    if not company_id or not staff_id:
        return []
    current = set(_as_names(current_names))
    removed = [name for name in _as_names(previous_names) if name not in current]
    if not removed:
        return []
    cur.execute(
        """UPDATE public.staff
              SET assigned_project_history = (
                    SELECT COALESCE(jsonb_agg(DISTINCT value), '[]'::jsonb)
                      FROM jsonb_array_elements_text(
                             COALESCE(assigned_project_history, '[]'::jsonb) || %s::jsonb
                           ) AS history(value)
                     WHERE BTRIM(value) <> ''
                  )
            WHERE id=%s AND company_id=%s
              AND company_scope_verified IS TRUE""",
        (json.dumps(removed, ensure_ascii=False), staff_id, company_id),
    )
    return removed
