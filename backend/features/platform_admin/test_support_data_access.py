import json
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import HTTPException

from backend.features.company_context.service import (
    _assert_platform_account_boundary,
    support_company_context,
    user_company_memberships,
)
from backend.features.platform_admin.support_data_access import (
    EXPIRED_DETAIL,
    OTHER_COMPANY_DETAIL,
    READ_ONLY_DETAIL,
    WRITE_ROLE_DETAIL,
    apply_support_data_access,
    audit_path,
    close_support_session,
    director_notice,
    notice_for_user,
    open_support_session,
    redact_text,
)


class QueueCursor:
    def __init__(self, ones=()):
        self.ones = list(ones)
        self.calls = []

    def execute(self, sql, params=()):
        self.calls.append((" ".join(str(sql).split()), tuple(params or ())))

    def fetchone(self):
        if not self.ones:
            return None
        return self.ones.pop(0)

    def fetchall(self):
        return []

    def close(self):
        return None


class CompanyCursor:
    def __init__(self, company):
        self.company = company
        self.calls = []
        self._one = None

    def execute(self, sql, params=()):
        text = " ".join(str(sql).split())
        self.calls.append((text, tuple(params or ())))
        if "user_company_roles" in text:
            raise AssertionError("support access must not read the employee's memberships")
        if "WHERE c.id=%s" in text:
            company_id = int(params[0])
            self._one = dict(self.company) if int(self.company["company_id"]) == company_id else None
            return
        raise AssertionError(text)

    def fetchone(self):
        return self._one

    def fetchall(self):
        return []

    def close(self):
        return None


class NoticeCursor:
    def __init__(self, memberships, sessions):
        self.memberships = memberships
        self.sessions = sessions
        self.calls = []
        self._one = None
        self._all = []

    def execute(self, sql, params=()):
        text = " ".join(str(sql).split())
        self.calls.append((text, tuple(params or ())))
        self._one = None
        self._all = []
        if "FROM user_company_roles" in text:
            user_id = int(params[0])
            self._all = [row for row in self.memberships if int(row["user_id"]) == user_id]
            return
        if text.startswith("UPDATE support_data_access_sessions"):
            return
        if "FROM support_data_access_sessions" in text:
            company_id = params[0]
            self._all = [
                row for row in self.sessions
                if company_id is None or int(row["company_id"]) == int(company_id)
            ]
            return
        raise AssertionError(text)

    def fetchone(self):
        return self._one

    def fetchall(self):
        return list(self._all)

    def close(self):
        return None


class Conn:
    def __init__(self, cursor):
        self.cursor_value = cursor
        self.autocommit = True

    def cursor(self, cursor_factory=None):
        return self.cursor_value

    def close(self):
        return None


class Request:
    def __init__(self, method, path, headers=None):
        self.method = method
        self.url = type("Url", (), {"path": path})()
        self.headers = {str(key): value for key, value in (headers or {}).items()}
        self.state = type("State", (), {})()


def staff(**overrides):
    user = {"id": 15, "role": "platform_support", "name": "Ирина", "email": "irina@example.test"}
    user.update(overrides)
    return user


def company_row(company_id=2, name="Ромашка"):
    return {"id": company_id, "platform_account_id": 9, "name": name}


def inserted_session(**overrides):
    row = {
        "id": 8,
        "company_id": 2,
        "platform_account_id": 9,
        "actor_user_id": 15,
        "actor_name": "Ирина",
        "actor_role": "platform_support",
        "reason": "не открывается смета",
        "access_mode": "read",
        "status": "active",
        "expires_at": datetime.now() + timedelta(hours=2),
        "opened_at": datetime(2026, 12, 11, 17, 0, 0),
        "closed_at": None,
        "closed_by_user_id": None,
        "closed_by_name": None,
        "company_name": "Ромашка",
        "still_valid": True,
    }
    row.update(overrides)
    return row


def context_company(company_id, name):
    return {
        "company_id": company_id,
        "platform_account_id": 9 if company_id != 1 else 1,
        "company_name": name,
        "short_name": name,
        "company_active": True,
        "plan": "start",
        "trial_until": None,
        "plan_expires_at": None,
        "payment_status": "active",
        "suspended_at": None,
        "payment_access_status": "active",
        "payment_read_only_since": None,
        "payment_grace_days": 7,
        "payment_suspend_on": None,
    }


def audit_payload(cursor):
    call = next(item for item in cursor.calls if item[0].startswith("INSERT INTO platform_audit_log"))
    return json.loads(call[1][-1])


class SupportDataAccessTests(unittest.TestCase):
    def test_reason_is_required_and_duration_defaults_to_one_hour(self):
        with self.assertRaises(HTTPException) as caught:
            open_support_session(QueueCursor(), staff(), {"companyId": 2, "reason": "  "})
        self.assertEqual(caught.exception.status_code, 400)
        self.assertIn("причину", caught.exception.detail)

        cursor = QueueCursor([company_row(), inserted_session()])
        opened = open_support_session(cursor, staff(), {"companyId": 2, "reason": "не открывается смета"})
        insert = next(item for item in cursor.calls if item[0].startswith("INSERT INTO support_data_access_sessions"))
        self.assertEqual(insert[1][0], 2)
        self.assertEqual(insert[1][6], "read")
        self.assertEqual(insert[1][7], 60)
        self.assertEqual(opened["session"]["accessMode"], "read")
        self.assertEqual(opened["session"]["companyId"], 2)

        with self.assertRaises(HTTPException) as too_long:
            open_support_session(QueueCursor(), staff(), {
                "companyId": 2, "reason": "проверка срока", "expiresInMinutes": 481,
            })
        self.assertEqual(too_long.exception.status_code, 400)
        self.assertIn("8 часов", too_long.exception.detail)

    def test_write_mode_requires_owner_or_admin_and_an_explicit_flag(self):
        with self.assertRaises(HTTPException) as denied:
            open_support_session(QueueCursor(), staff(), {
                "companyId": 2, "reason": "нужно поправить карточку", "allowWrite": True,
            })
        self.assertEqual(denied.exception.status_code, 403)
        self.assertEqual(denied.exception.detail, WRITE_ROLE_DETAIL)

        with self.assertRaises(HTTPException) as billing:
            open_support_session(QueueCursor(), staff(role="billing_admin"), {
                "companyId": 2, "reason": "биллинг не открывает данные",
            })
        self.assertEqual(billing.exception.status_code, 403)

        cursor = QueueCursor([
            company_row(1, "АльянсСтрой"),
            inserted_session(company_id=1, company_name="АльянсСтрой", access_mode="write", actor_role="system_owner"),
        ])
        opened = open_support_session(cursor, staff(role="system_owner", name="Владелец"), {
            "companyId": 1, "reason": "исправляем карточку АльянсСтрой", "allowWrite": True, "expiresInMinutes": 480,
        })
        insert = next(item for item in cursor.calls if item[0].startswith("INSERT INTO support_data_access_sessions"))
        self.assertEqual(insert[1][0], 1)
        self.assertEqual(insert[1][6], "write")
        self.assertEqual(insert[1][7], 480)
        self.assertEqual(opened["session"]["companyId"], 1)
        combined = "\n".join(call[0] for call in cursor.calls)
        self.assertNotIn("<> 1", combined)
        self.assertNotIn("!= 1", combined)

    def test_secrets_are_not_stored_in_the_journal(self):
        secret = "password=hunter2 token=abcdefghijklmnopqrstuvwxyz invite=INVITE-777"
        cursor = QueueCursor([
            company_row(),
            inserted_session(reason=redact_text(secret)),
        ])
        open_support_session(cursor, staff(), {"companyId": 2, "reason": secret})
        stored_reason = next(item for item in cursor.calls if item[0].startswith("INSERT INTO support_data_access_sessions"))[1][5]
        details = audit_payload(cursor)
        blob = stored_reason + json.dumps(details, ensure_ascii=False)
        self.assertNotIn("hunter2", blob)
        self.assertNotIn("abcdefghijklmnopqrstuvwxyz", blob)
        self.assertNotIn("INVITE-777", blob)
        self.assertIn("[скрыто]", blob)
        self.assertEqual(audit_path("/invite-codes/INVITE-777?token=abcdefghijklmnopqrstuvwxyz"), "/invite-codes/[скрыто]")
        self.assertEqual(redact_text("не открывается смета"), "не открывается смета")

    def test_close_is_manual_and_support_cannot_close_someone_else(self):
        own = inserted_session()
        cursor = QueueCursor([own, inserted_session(status="closed")])
        closed = close_support_session(cursor, staff(), 8)
        self.assertEqual(closed["session"]["status"], "closed")
        self.assertTrue(any(call[0].startswith("UPDATE support_data_access_sessions") for call in cursor.calls))

        foreign = QueueCursor([inserted_session(actor_user_id=99)])
        with self.assertRaises(HTTPException) as denied:
            close_support_session(foreign, staff(), 8)
        self.assertEqual(denied.exception.status_code, 403)
        self.assertFalse(any(call[0].startswith("UPDATE") for call in foreign.calls))

        owner_cursor = QueueCursor([inserted_session(actor_user_id=99), inserted_session(status="closed", actor_user_id=99)])
        closed_by_owner = close_support_session(owner_cursor, staff(id=1, role="system_owner", name="Владелец"), 8)
        self.assertEqual(closed_by_owner["session"]["status"], "closed")

    def test_read_only_blocks_writes_and_other_companies_stay_closed(self):
        active = inserted_session()
        cursor = QueueCursor([dict(active)])
        request = Request("POST", "/projects", {"X-Support-Data-Session": "8"})
        with self.assertRaises(HTTPException) as blocked:
            apply_support_data_access(staff(), request, lambda: Conn(cursor))
        self.assertEqual(blocked.exception.status_code, 403)
        self.assertEqual(blocked.exception.detail, READ_ONLY_DETAIL)
        self.assertEqual(blocked.exception.headers.get("X-Support-Access"), "read-only")
        details = audit_payload(cursor)
        self.assertEqual(details["method"], "POST")
        self.assertEqual(details["path"], "/projects")
        self.assertEqual(details["sessionId"], 8)
        self.assertNotIn("password", json.dumps(details).lower())

        other = QueueCursor([dict(active)])
        other_request = Request("GET", "/estimates", {
            "X-Support-Data-Session": "8",
            "X-Company-Id": "1",
        })
        with self.assertRaises(HTTPException) as foreign:
            apply_support_data_access(staff(), other_request, lambda: Conn(other))
        self.assertEqual(foreign.exception.status_code, 403)
        self.assertEqual(foreign.exception.detail, OTHER_COMPANY_DETAIL)
        self.assertFalse(hasattr(other_request.state, "support_data_user"))

        same = QueueCursor([inserted_session(company_id=1, company_name="АльянсСтрой", platform_account_id=1)])
        allowed = apply_support_data_access(
            staff(),
            Request("GET", "/projects", {"X-Support-Data-Session": "8", "X-Company-Id": "1"}),
            lambda: Conn(same),
        )
        self.assertEqual(allowed["role"], "директор")
        self.assertEqual(allowed["company_id"], 1)
        self.assertEqual(allowed["platformRole"], "platform_support")
        self.assertNotIn("authToken", allowed)

        viewed = QueueCursor([dict(active)])
        director_view = apply_support_data_access(
            staff(),
            Request("GET", "/warehouse", {"X-Support-Data-Session": "8"}),
            lambda: Conn(viewed),
        )
        self.assertEqual(director_view["companyId"], 2)
        self.assertEqual(director_view["company_id"], 2)
        self.assertNotEqual(director_view["company_id"], 1)

        downgraded = QueueCursor([inserted_session(access_mode="write", actor_role="platform_admin")])
        with self.assertRaises(HTTPException) as lost_write:
            apply_support_data_access(
                staff(role="platform_support"),
                Request("POST", "/projects", {"X-Support-Data-Session": "8"}),
                lambda: Conn(downgraded),
            )
        self.assertEqual(lost_write.exception.detail, READ_ONLY_DETAIL)

    def test_expired_session_turns_itself_off(self):
        cursor = QueueCursor([inserted_session(still_valid=False)])
        request = Request("GET", "/projects", {"X-Support-Data-Session": "8"})
        with self.assertRaises(HTTPException) as expired:
            apply_support_data_access(staff(), request, lambda: Conn(cursor))
        self.assertEqual(expired.exception.detail, EXPIRED_DETAIL)
        self.assertEqual(expired.exception.headers.get("X-Support-Session-Status"), "inactive")
        self.assertTrue(any("SET status='expired'" in call[0] for call in cursor.calls))
        self.assertFalse(any(call[0].startswith("INSERT INTO platform_audit_log") for call in cursor.calls))

    def test_company_context_uses_only_the_session_company_including_company_one(self):
        cursor = CompanyCursor(context_company(2, "Ромашка"))
        user = {
            "id": 15,
            "role": "директор",
            "companyId": 1,
            "company_id": 1,
            "platformAccountId": 1,
            "supportDataSession": {"id": 4, "companyId": 2, "accessMode": "read"},
        }
        with self.assertRaises(HTTPException) as other:
            support_company_context(cursor, user, 1, "read")
        self.assertEqual(other.exception.status_code, 403)
        self.assertEqual(cursor.calls, [])

        context = support_company_context(cursor, user, None, "read")
        self.assertEqual(context["companyId"], 2)
        self.assertEqual(context["role"], "директор")
        self.assertTrue(context["readOnly"])
        self.assertEqual(context["source"], "support_data_access")
        self.assertEqual(cursor.calls[0][1], (2,))

        with self.assertRaises(HTTPException) as write_blocked:
            support_company_context(cursor, user, 2, "update")
        self.assertEqual(write_blocked.exception.detail, READ_ONLY_DETAIL)

        cursor.company = context_company(1, "АльянсСтрой")
        user["supportDataSession"] = {"id": 5, "companyId": 1, "accessMode": "write"}
        alliance = support_company_context(cursor, user, 1, "update")
        self.assertEqual(alliance["companyId"], 1)
        self.assertFalse(alliance["readOnly"])
        self.assertEqual(alliance["role"], "директор")

        only_session = user_company_memberships(cursor, {
            "id": 15,
            "role": "директор",
            "companyId": 1,
            "company_id": 1,
            "platformAccountId": 1,
            "supportDataSession": {"id": 5, "companyId": 1, "accessMode": "read"},
        })
        self.assertEqual([item["companyId"] for item in only_session], [1])
        self.assertFalse(any("user_company_roles" in call[0] for call in cursor.calls))

        _assert_platform_account_boundary(
            {"platformAccountId": 1, "supportDataSession": {"companyId": 2}},
            {"mode": "company", "companyId": 2, "platformAccountId": 9},
        )
        with self.assertRaises(HTTPException):
            _assert_platform_account_boundary(
                {"platformAccountId": 1, "supportDataSession": {"companyId": 2}},
                {"mode": "company", "companyId": 1, "platformAccountId": 1},
            )

    def test_director_sees_only_their_company_history(self):
        membership = {
            "membership_id": 3,
            "user_id": 7,
            "company_id": 1,
            "platform_account_id": 1,
            "role": "директор",
            "assigned_projects": [],
            "assigned_packages": [],
            "active": True,
            "is_default": True,
            "company_name": "АльянсСтрой",
            "short_name": "Альянс",
            "company_active": True,
            "plan": "start",
            "trial_until": None,
            "plan_expires_at": None,
            "payment_status": "active",
            "suspended_at": None,
            "payment_access_status": "active",
            "payment_read_only_since": None,
            "payment_grace_days": 7,
            "payment_suspend_on": None,
        }
        sessions = [
            inserted_session(id=1, company_id=1, company_name="АльянсСтрой", reason="смотрели смету"),
            inserted_session(id=2, company_id=2, company_name="Ромашка", reason="чужая компания"),
        ]
        cursor = NoticeCursor([membership], sessions)
        notice = director_notice(cursor, 1)
        self.assertEqual(notice["companyId"], 1)
        self.assertEqual([item["companyId"] for item in notice["active"]], [1])
        self.assertEqual(notice["active"][0]["reason"], "смотрели смету")
        self.assertNotIn("чужая компания", json.dumps(notice, ensure_ascii=False))
        listed = next(call for call in cursor.calls if "FROM support_data_access_sessions" in call[0])
        self.assertEqual(listed[1][0], 1)

        with self.assertRaises(HTTPException):
            director_notice(NoticeCursor([membership], sessions), None)

        denied = NoticeCursor([membership], sessions)
        with self.assertRaises(HTTPException) as other_company:
            notice_for_user(
                denied,
                {"id": 7, "role": "директор", "name": "Директор", "companyId": 1, "company_id": 1},
                "2",
                "company",
            )
        self.assertEqual(other_company.exception.status_code, 403)
        self.assertFalse(any("FROM support_data_access_sessions" in call[0] for call in denied.calls))

        own = NoticeCursor([membership], sessions)
        visible = notice_for_user(
            own,
            {"id": 7, "role": "директор", "name": "Директор", "companyId": 1, "company_id": 1},
            "1",
            "company",
        )
        self.assertEqual(visible["companyId"], 1)
        self.assertEqual([item["reason"] for item in visible["active"]], ["смотрели смету"])

    def test_notice_preserves_expiry_offset_and_distinguishes_early_close(self):
        zone = timezone(timedelta(hours=3))
        end = datetime(2025, 4, 10, 12, 0, tzinfo=zone)
        opened = end - timedelta(hours=1)
        closed = end - timedelta(minutes=20)
        cur = NoticeCursor([], [
            inserted_session(id=7, expires_at=end, opened_at=opened, still_valid=False),
            inserted_session(id=8, expires_at=end, opened_at=opened, status="closed",
                             closed_at=closed, still_valid=False),
        ])
        result = director_notice(cur, 2)
        self.assertEqual(result["active"], [])
        expired, stopped = result["history"]
        self.assertEqual(expired["status"], "expired")
        self.assertEqual(expired["expiresAt"], "2025-04-10T12:00:00+03:00")
        self.assertEqual(stopped["status"], "closed")
        self.assertEqual(stopped["closedAt"], closed.isoformat())
        self.assertEqual(stopped["openedAt"], opened.isoformat())

    def test_migration_is_the_single_head_after_demo_company(self):
        from alembic.config import Config
        from alembic.script import ScriptDirectory

        root = Path(__file__).resolve().parents[3]
        config = Config(str(root / "alembic.ini"))
        config.set_main_option("script_location", str(root / "migrations"))
        graph = ScriptDirectory.from_config(config)
        self.assertEqual(graph.get_heads(), ["0189_supply_delivery_destination"])

        revision = graph.get_revision("0134_support_data_access")
        self.assertEqual(revision.down_revision, "0133_company_is_demo")
        deleted = graph.get_revision("0135_user_deleted_at")
        self.assertEqual(deleted.down_revision, "0134_support_data_access")
        norms = graph.get_revision("0136_norm_suggestion_company")
        self.assertEqual(norms.down_revision, "0135_user_deleted_at")
        address = graph.get_revision("0137_project_address")
        self.assertEqual(address.down_revision, "0136_norm_suggestion_company")
        self.assertLessEqual(len(address.revision), 32)
        legal = graph.get_revision("0138_pd_legal_review")
        self.assertEqual(legal.down_revision, "0137_project_address")
        self.assertLessEqual(len(legal.revision), 32)


if __name__ == "__main__":
    unittest.main()
