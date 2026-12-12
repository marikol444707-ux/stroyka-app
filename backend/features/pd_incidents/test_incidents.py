"""Personal-data incident: record first, send only after a second confirmation."""
import datetime as dt
import unittest
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient

from backend.features.pd_incidents.routes import register_pd_incident_routes
from backend.features.pd_incidents.service import deadline_timers
from backend.features.pd_incidents.template import render_pd_incident_email


DETECTED = dt.datetime(2026, 12, 12, 8, 0, 0)
NOW = dt.datetime(2026, 12, 12, 21, 0, 0)


def people():
    return [
        {"user_id": 1, "user_name": "Анна", "email": "anna@example.com", "company_id": 10, "role": "директор", "membership": "active", "active": True, "user_active": True},
        {"user_id": 2, "user_name": "Борис", "email": "boris@example.com", "company_id": 20, "role": "директор", "membership": "active", "active": True, "user_active": True},
        {"user_id": 3, "user_name": "Вера", "email": "vera@example.com", "company_id": 10, "role": "бухгалтер", "membership": "active", "active": True, "user_active": True},
        {"user_id": 4, "user_name": "Глеб", "email": "gleb@example.com", "company_id": 10, "role": "директор", "membership": None, "active": True, "user_active": True},
        {"user_id": 5, "user_name": "Дина", "email": "", "company_id": 10, "role": "директор", "membership": "active", "active": True, "user_active": True},
        {"user_id": 6, "user_name": "Егор", "email": "revoked@example.com", "company_id": 10, "role": "директор", "membership": "revoked", "active": False, "user_active": True},
    ]


class IncidentCursor:
    def __init__(self, store):
        self.store = store
        self._one = None
        self._many = []

    def execute(self, sql, params=None):
        text = " ".join(str(sql).split())
        lowered = text.lower()
        params = tuple(params or ())
        self.store["queries"].append((text, params))
        self._one = None
        self._many = []
        if lowered.startswith("create table") or lowered.startswith("create index"):
            return
        if "from companies where id = any(%s)" in lowered:
            requested = set(params[0])
            self._many = [
                {"id": company_id, "name": name}
                for company_id, name in self.store["companies"].items()
                if company_id in requested
            ]
            return
        if "from companies" in lowered and lowered.startswith("select"):
            self._many = [{"id": company_id, "name": name} for company_id, name in self.store["companies"].items()]
            return
        if "from users u" in lowered:
            rows = [dict(person) for person in self.store["people"]]
            if "not exists" in lowered:
                if "coalesce(m.active, true) = true" in lowered:
                    rows = [person for person in rows if person["membership"] != "active"]
                else:
                    rows = [person for person in rows if not person["membership"]]
            if "u.company_id = any(%s)" in lowered:
                rows = [person for person in rows if person["company_id"] in set(params[0])]
            if "u.role = %s" in lowered:
                rows = [person for person in rows if person["role"] == params[1]]
            self._many = rows
            return
        if "from user_company_roles" in lowered:
            rows = [dict(person) for person in self.store["people"] if person["membership"] == "active"]
            if "m.company_id = any(%s)" in lowered:
                rows = [person for person in rows if person["company_id"] in set(params[0])]
            if "m.role = %s" in lowered:
                rows = [person for person in rows if person["role"] == params[1]]
            if "coalesce(m.active, true) = true" in lowered:
                rows = [person for person in rows if person["active"]]
            if "coalesce(u.active, true) = true" in lowered:
                rows = [person for person in rows if person["user_active"]]
            self._many = rows
            return
        if lowered.startswith("insert into platform_pd_incidents"):
            incident_id = self.store["next_incident"]
            self.store["next_incident"] += 1
            self.store["incidents"].append({
                "id": incident_id,
                "detected_at": params[0],
                "affected_companies_json": params[1],
                "categories_json": params[2],
                "description": params[3],
                "status": "recorded",
                "created_by_user_id": params[4],
                "created_by_name": params[5],
                "created_at": params[6],
            })
            self._one = {"id": incident_id}
            return
        if lowered == "select * from platform_pd_incidents where id=%s":
            self._one = _incident(self.store, params[0])
            return
        if lowered.startswith("select * from platform_pd_incidents"):
            self._many = [dict(row) for row in self.store["incidents"]]
            return
        if lowered.startswith("select * from platform_pd_incident_notices"):
            self._many = [dict(row) for row in self.store["notices"] if row["incident_id"] == params[0]]
            return
        if lowered.startswith("insert into platform_pd_incident_notices"):
            self.store["notices"].append({
                "id": len(self.store["notices"]) + 1,
                "incident_id": params[0],
                "company_id": params[1],
                "director_user_id": params[2],
                "director_name": params[3],
                "director_email": params[4],
                "delivery_status": params[5],
                "error_text": params[6],
                "sent_at": params[7],
            })
            return
        if lowered.startswith("update platform_pd_incidents set status='notified'"):
            incident = _incident(self.store, params[0])
            if incident:
                incident["status"] = "notified"
            return
        raise AssertionError("unexpected incident sql: " + lowered)

    def fetchone(self):
        return dict(self._one) if isinstance(self._one, dict) else self._one

    def fetchall(self):
        return list(self._many)

    def close(self):
        return None


class IncidentConnection:
    def __init__(self, store):
        self.store = store
        self.autocommit = True

    def cursor(self, cursor_factory=None):
        return IncidentCursor(self.store)

    def commit(self):
        return None

    def rollback(self):
        return None

    def close(self):
        return None


def _incident(store, incident_id):
    for row in store["incidents"]:
        if row["id"] == incident_id:
            return row
    return None


class DeadlineTests(unittest.TestCase):
    def test_timers_count_12_24_and_72_hours_from_detection(self):
        timers = deadline_timers(DETECTED, NOW)
        self.assertEqual([item["hours"] for item in timers], [12, 24, 72])
        self.assertEqual(timers[0]["remainingSeconds"], -3600)
        self.assertTrue(timers[0]["overdue"])
        self.assertEqual(timers[1]["remainingSeconds"], 11 * 3600)
        self.assertFalse(timers[1]["overdue"])
        self.assertEqual(timers[2]["remainingSeconds"], 59 * 3600)

    def test_email_template_is_marked_as_a_draft(self):
        source = Path(__file__).with_name("template.py").read_text(encoding="utf-8")
        self.assertIn("DRAFT TEMPLATE", source)
        body = render_pd_incident_email(
            company_name="Альфа",
            detected_at="2026-12-12 08:00:00Z",
            categories=["Сведения о сотрудниках"],
            description="Пропали контакты",
        )
        self.assertIn("Черновик", body)
        self.assertIn("Альфа", body)
        self.assertNotIn("Бета", body)


class IncidentRouteTests(unittest.TestCase):
    def setUp(self):
        self.store = {
            "companies": {10: "Альфа", 20: "Бета"},
            "people": people(),
            "incidents": [],
            "notices": [],
            "queries": [],
            "next_incident": 1,
        }
        self.sent = []
        self.audits = []
        self.user = {"id": 1, "name": "Владелец", "role": "system_owner"}

        def get_current_user():
            return self.user

        def require_roles(*roles):
            allowed = set(roles)

            def _dep(current=Depends(get_current_user)):
                if current.get("role") not in allowed:
                    raise HTTPException(status_code=403, detail="Недостаточно прав")
                return current

            return _dep

        def send_email(email, subject, body):
            self.sent.append((email, subject, body))
            return True

        def write_audit(cur, user, action, entity_type, entity_id, entity_name, platform_account_id, company_id, details):
            self.audits.append({
                "action": action,
                "entity_id": entity_id,
                "company_id": company_id,
                "details": details,
                "user_id": user.get("id"),
            })

        app = FastAPI()
        register_pd_incident_routes(app, {
            "get_db": lambda: IncidentConnection(self.store),
            "require_roles": require_roles,
            "write_audit": write_audit,
            "send_email": send_email,
            "now": lambda: NOW,
        })
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()

    def payload(self, **overrides):
        body = {
            "detectedAt": "2026-12-12T08:00:00",
            "companyIds": [10],
            "categories": ["Сведения о сотрудниках"],
            "description": "Пропали контакты сотрудников",
        }
        body.update(overrides)
        return body

    def test_create_does_not_send_even_if_confirmation_is_included(self):
        response = self.client.post("/system/pd-incidents", json={**self.payload(), "confirmSend": True})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.sent, [])
        self.assertEqual(response.json()["timers"][0]["remainingSeconds"], -3600)
        self.assertEqual(self.audits[0]["action"], "pd_incident_recorded")

    def test_mail_needs_a_second_confirmation_and_stays_inside_the_company(self):
        created = self.client.post("/system/pd-incidents", json=self.payload())
        incident_id = created.json()["id"]
        rejected = self.client.post(f"/system/pd-incidents/{incident_id}/notify", json={"confirmSend": "true"})
        self.assertEqual(rejected.status_code, 400)
        self.assertEqual(self.sent, [])
        self.assertIn("pd_incident_notify_rejected", [item["action"] for item in self.audits])
        accepted = self.client.post(f"/system/pd-incidents/{incident_id}/notify", json={"confirmSend": True})
        self.assertEqual(accepted.status_code, 200, accepted.text)
        self.assertEqual(sorted(email for email, _subject, _body in self.sent), ["anna@example.com", "gleb@example.com"])
        self.assertNotIn("revoked@example.com", [email for email, _subject, _body in self.sent])
        for _email, subject, body in self.sent:
            self.assertIn("ЧЕРНОВИК", subject)
            self.assertIn("Альфа", body)
            self.assertNotIn("Бета", body)
            self.assertNotIn("Борис", body)
            self.assertNotIn("Вера", body)
        self.assertTrue(any(item["deliveryStatus"] == "skipped_no_email" for item in accepted.json()["notices"]))
        again = self.client.post(f"/system/pd-incidents/{incident_id}/notify", json={"confirmSend": True})
        self.assertEqual(again.status_code, 200, again.text)
        self.assertEqual(len(self.sent), 2)
        actions = [item["action"] for item in self.audits]
        self.assertIn("pd_incident_notify_confirmed", actions)
        self.assertIn("pd_incident_notice", actions)
        self.assertIn("pd_incident_notify_repeated", actions)

    def test_retry_reaches_directors_who_were_not_notified_yet(self):
        created = self.client.post("/system/pd-incidents", json=self.payload())
        incident_id = created.json()["id"]
        self.store["notices"].append({
            "id": 1,
            "incident_id": incident_id,
            "company_id": 10,
            "director_user_id": 1,
            "director_name": "Анна",
            "director_email": "anna@example.com",
            "delivery_status": "sent",
            "error_text": None,
            "sent_at": None,
        })
        accepted = self.client.post(f"/system/pd-incidents/{incident_id}/notify", json={"confirmSend": True})
        self.assertEqual(accepted.status_code, 200, accepted.text)
        emails = [email for email, _subject, _body in self.sent]
        self.assertIn("gleb@example.com", emails)
        self.assertNotIn("anna@example.com", emails)
        self.assertNotIn("revoked@example.com", emails)

    def test_unknown_company_and_other_platform_roles_do_not_send(self):
        missing = self.client.post("/system/pd-incidents", json=self.payload(companyIds=[99]))
        self.assertEqual(missing.status_code, 422)
        self.user = {"id": 2, "name": "Админ", "role": "platform_admin"}
        forbidden = self.client.post("/system/pd-incidents", json=self.payload())
        self.assertEqual(forbidden.status_code, 403)
        self.assertEqual(self.sent, [])
        self.assertEqual(self.audits, [])


if __name__ == "__main__":
    unittest.main()
