"""Read-only director summary routes with company and role checks."""
from typing import Optional

import psycopg2.extras
from fastapi import Depends, Header, HTTPException, Query

from .query import METRIC_KEYS, build_summary, records_for_metric


SUMMARY_ROLES = ("директор", "зам_директора", "бухгалтер")


def _positive_int(value):
    if isinstance(value, bool):
        return None
    try:
        normalized = int(value)
    except (TypeError, ValueError):
        return None
    return normalized if normalized > 0 else None


def register_director_summary_module(app, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    resolve_work_company_context = deps["resolve_work_company_context"]
    effective_company_actors = deps["effective_company_actors"]
    allowed_roles = {
        str(role or "").strip()
        for role in (deps.get("finance_roles") or SUMMARY_ROLES)
    }

    def selected_actor(cur, current_user, x_company_id, x_company_mode):
        context = resolve_work_company_context(
            cur,
            current_user,
            None,
            "read",
            x_company_id=x_company_id,
            x_company_mode=x_company_mode,
        )
        if (context or {}).get("mode") != "company":
            raise HTTPException(
                status_code=409,
                detail="Для сводки директора выберите одну конкретную компанию",
            )
        context_company_id = _positive_int(
            (context or {}).get("companyId") or (context or {}).get("company_id")
        )
        if context_company_id is None:
            raise HTTPException(status_code=409, detail="Компания сводки не определена")
        actors = [
            dict(actor or {})
            for actor in effective_company_actors(current_user, context)
            if str((actor or {}).get("role") or "").strip() in allowed_roles
        ]
        if not actors:
            raise HTTPException(
                status_code=403,
                detail="Роль в выбранной компании не позволяет смотреть финансовую сводку",
            )
        if len(actors) != 1:
            raise HTTPException(
                status_code=409,
                detail="Для сводки директора выберите одну конкретную компанию",
            )
        actor = actors[0]
        actor_company_id = _positive_int(actor.get("companyId") or actor.get("company_id"))
        if actor_company_id != context_company_id:
            raise HTTPException(status_code=403, detail="Недостаточно прав")
        actor["companyId"] = context_company_id
        return actor

    def _include_archived(value) -> bool:
        if value in (True, "1", "true", "True", "yes"):
            return True
        return False

    @app.get("/director-summary")
    def director_summary(
        includeArchived: Optional[str] = Query(default=None),
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = selected_actor(cur, current_user, x_company_id, x_company_mode)
            payload = build_summary(
                cur,
                actor["companyId"],
                include_archived=_include_archived(includeArchived),
            )
            if payload.get("available") is False:
                raise HTTPException(status_code=404, detail="Компания не найдена")
            payload.pop("_unusedCashSum", None)
            return payload
        finally:
            cur.close()
            conn.close()

    @app.get("/director-summary/records")
    def director_summary_records(
        metric: str = Query(...),
        includeArchived: Optional[str] = Query(default=None),
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        if metric not in METRIC_KEYS and metric != "history":
            raise HTTPException(status_code=422, detail="Неизвестный показатель сводки")
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            actor = selected_actor(cur, current_user, x_company_id, x_company_mode)
            return records_for_metric(
                cur,
                actor["companyId"],
                metric,
                include_archived=_include_archived(includeArchived),
            )
        except ValueError:
            raise HTTPException(status_code=422, detail="Неизвестный показатель сводки")
        finally:
            cur.close()
            conn.close()
