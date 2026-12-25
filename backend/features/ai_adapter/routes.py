"""Read-only HTTP access to the classified AI adapter dataset."""
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
import psycopg2

from .collect import collect_groups, collect_ledger, current_decision_version
from .contract import AdapterContractError, classify_dataset

try:
    from backend.features.company_context.service import effective_company_user
except ModuleNotFoundError:
    from features.company_context.service import effective_company_user

FULL_PROJECT_ROLES = frozenset({
    "директор", "зам_директора", "бухгалтер", "главный_инженер", "сметчик",
})


def register_ai_adapter_module(app, deps):
    get_current_user = deps["get_current_user"]
    get_db = deps["get_db"]
    resolve_company_context = deps["_resolve_work_company_context"]
    router = APIRouter()

    @router.get("/ai-adapter/dataset")
    def ai_adapter_dataset(
        projectId: int = Query(..., ge=1),
        requestId: Optional[int] = Query(default=None, ge=1),
        previousDecisionVersion: Optional[str] = Query(default=None),
        x_company_id: Optional[str] = Header(default=None, alias="X-Company-Id"),
        x_company_mode: Optional[str] = Header(default=None, alias="X-Company-Mode"),
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            company_context = resolve_company_context(
                cur,
                current_user,
                None,
                "read",
                x_company_id=x_company_id,
                x_company_mode=x_company_mode,
            )
            company_ids = company_context.get("companyIds") or []
            if company_context.get("mode") != "company" or len(company_ids) != 1:
                raise HTTPException(409, "Для переходника выберите одну компанию")
            company_id = int(company_ids[0])
            actor = effective_company_user(current_user, company_context)
            role = actor.get("role") or company_context.get("effectiveRole") or current_user.get("role")
            cur.execute(
                "SELECT id, company_id, name FROM projects WHERE id=%s AND company_id=%s",
                (projectId, company_id),
            )
            project = cur.fetchone()
            if not project:
                raise HTTPException(404, "Объект не найден")
            if role not in FULL_PROJECT_ROLES:
                assigned = actor.get("assignedProjects") or actor.get("assigned_projects") or []
                if project.get("name") not in assigned:
                    raise HTTPException(403, "Нет доступа к объекту")
            as_of = date.today().isoformat()
            groups = collect_groups(
                cur,
                company_id=company_id,
                project_id=projectId,
                role=role,
                as_of=as_of,
                request_id=requestId,
            )
            snapshot = {
                "company_id": company_id,
                "project_id": projectId,
                "groups": groups,
                "ledger": collect_ledger(groups),
                "decision_version": current_decision_version(groups),
            }
            if previousDecisionVersion:
                snapshot["previous_conclusion"] = {
                    "decisionVersion": previousDecisionVersion,
                }
            try:
                classified = classify_dataset(
                    snapshot,
                    company_id=company_id,
                    project_id=projectId,
                    role=role,
                )
            except AdapterContractError as error:
                raise HTTPException(400, str(error)) from error
            classified["asOf"] = as_of
            classified["projectName"] = project.get("name")
            return classified
        finally:
            cur.close()
            conn.close()

    app.include_router(router)
