import psycopg2.extras
from fastapi import Depends

from .service import build_company_context_response
from ..marketing.pilot_config import targets
from ..marketing.portal_config import settings as portal_settings, editor as marketing_editor


def register_company_context_module(app, deps):
    get_db = deps["get_db"]
    get_current_user = deps["get_current_user"]
    platform_staff_roles = tuple(deps.get("platform_staff_roles") or ())
    client_account_roles = tuple(deps.get("client_account_roles") or ())

    def company_context_payload(current_user: dict):
        conn = get_db()
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        try:
            payload = build_company_context_response(
                cur,
                current_user,
                platform_staff_roles=platform_staff_roles,
                client_account_roles=client_account_roles,
            )
            allowed = targets()
            advertisers, panel = portal_settings()
            for company in payload.get("companies", []):
                if company.get("isDemo") and company.get("companyId") in allowed and not current_user.get("supportDataSession"):
                    company["marketingPilot"] = True
                if (company.get('isDemo') and company.get('companyId') in advertisers
                        and marketing_editor(company.get('companyId'), current_user.get('id'), company.get('role'))
                        and not current_user.get('supportDataSession') and not current_user.get('platformRole')):
                    company['marketingAdvertiser'] = True
                    company['marketingEditorOnly'] = True
                if (company.get('isDemo') and company.get('role') == 'директор'
                        and not current_user.get('supportDataSession') and not current_user.get('platformRole')):
                    if company.get('companyId') in advertisers:
                        company['marketingAdvertiser'] = True
                    elif company.get('companyId') in panel:
                        company['marketingSample'] = True
            return payload
        finally:
            cur.close()
            conn.close()

    @app.get("/company-context")
    def get_company_context(current_user: dict = Depends(get_current_user)):
        """Доступные компании пользователя. Read-only слой для безопасной SaaS-миграции."""
        return company_context_payload(current_user)

    @app.get("/users/company-context")
    def get_company_context_proxy_alias(current_user: dict = Depends(get_current_user)):
        """Alias под уже проксируемый nginx prefix /users."""
        return company_context_payload(current_user)
