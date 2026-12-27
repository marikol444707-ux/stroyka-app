"""POST /auth/delete-account — the signed-in user deletes their own login."""

from fastapi import Depends, HTTPException, Request, Response
from pydantic import BaseModel

try:
    import psycopg2.extras
except ImportError:  # pragma: no cover
    psycopg2 = None

from .service import delete_own_account


class DeleteAccountModel(BaseModel):
    password: str = ""
    confirm: str = ""
    confirmation: str = ""
    confirmSoleOwner: bool = False


def register_account_deletion_module(app, deps):
    get_current_user = deps["get_current_user"]
    get_db = deps["get_db"]
    log_audit = deps["log_audit"]
    verify_password = deps["verify_password"]
    clear_session_cookie = deps["clear_session_cookie"]
    cursor_factory = deps.get("cursor_factory")
    if cursor_factory is None and psycopg2 is not None:
        cursor_factory = psycopg2.extras.RealDictCursor

    @app.post("/auth/delete-account")
    def delete_account(
        data: DeleteAccountModel,
        response: Response,
        request: Request,
        current_user: dict = Depends(get_current_user),
    ):
        conn = get_db()
        conn.autocommit = False
        cur = conn.cursor(cursor_factory=cursor_factory) if cursor_factory else conn.cursor()
        try:
            result = delete_own_account(
                cur,
                current_user,
                data.model_dump() if hasattr(data, "model_dump") else data.dict(),
                verify_password,
            )
            conn.commit()
        except HTTPException:
            conn.rollback()
            raise
        except Exception:
            conn.rollback()
            raise HTTPException(status_code=500, detail="Не удалось удалить аккаунт")
        finally:
            cur.close()
            conn.close()

        clear_session_cookie(response)
        log_audit(
            user_name="—",
            user_role=_safe_role(current_user),
            action="account_self_delete",
            entity_type="user",
            entity_id=result["userId"],
            description="Пользователь удалил свой аккаунт: вход закрыт, персональные данные профиля обезличены.",
            user_id=result["userId"],
            company_id=result.get("companyId"),
        )
        return {
            "ok": True,
            "deleted": True,
            "sessionsRevoked": result["sessionsRevoked"],
            "message": "Аккаунт удалён. Вход закрыт, персональные данные профиля обезличены.",
        }


def _safe_role(user):
    role = str((user or {}).get("role") or "").strip()
    return role or "—"
