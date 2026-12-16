import psycopg2.extras


def run_project_ai_control_safely(
    get_db,
    resolve_project_owner,
    run_project_ai_control,
    system_actor_for_project,
    project_name,
    reason="event",
    *,
    company_id=None,
    project_id=None,
    log_error=print,
):
    if not str(project_name or "").strip():
        return {}
    conn = None
    cur = None
    try:
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        owner = {}
        if company_id is not None or project_id is not None:
            if not str(company_id).isdigit() or int(company_id) <= 0:
                raise ValueError("Компания объекта не определена")
            owner["company_id"] = int(company_id)
            if project_id is not None:
                if not str(project_id).isdigit() or int(project_id) <= 0:
                    raise ValueError("Объект не определён")
                owner["project_id"] = int(project_id)
        project = resolve_project_owner(cur, project_name, for_update=True, **owner)
        result = run_project_ai_control(
            cur,
            project["name"],
            system_actor_for_project(project),
            reason=reason,
            project_owner=project,
        )
        conn.commit()
        return result
    except Exception as exc:
        if conn:
            conn.rollback()
        log_error("AI CONTROL AUTO-RUN ERROR:", project_name, reason, str(exc))
        return {}
    finally:
        if cur:
            cur.close()
        if conn:
            conn.close()
