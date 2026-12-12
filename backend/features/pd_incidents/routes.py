"""Platform-owner record of a personal-data incident.

Mail is not sent when the incident is recorded. A second request with
confirmSend exactly true sends the draft notice to directors of the
affected companies and writes every step to platform_audit_log.
"""
import json

from fastapi import Depends, HTTPException

from .schema import ensure_pd_incident_schema
from .service import (
    confirmation_accepted,
    directors_for_companies,
    load_company_names,
    notice_email,
    parse_categories,
    parse_company_ids,
    parse_description,
    parse_detected_at,
    public_incident,
    utcnow,
)


def _connection(get_db):
    conn = get_db()
    try:
        conn.autocommit = False
    except Exception:
        pass
    return conn


def _cursor(conn):
    try:
        import psycopg2.extras
        return conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    except Exception:
        return conn.cursor()


def _close(conn, cur):
    try:
        cur.close()
    except Exception:
        pass
    try:
        conn.close()
    except Exception:
        pass


def _row(cur):
    row = cur.fetchone()
    return dict(row) if isinstance(row, dict) else None


def _rows(cur):
    return [dict(row) for row in (cur.fetchall() or []) if isinstance(row, dict)]


def _insert_incident(cur, *, detected_at, company_ids, categories, description, user):
    cur.execute(
        """INSERT INTO platform_pd_incidents
              (detected_at, affected_companies_json, categories_json, description,
               status, created_by_user_id, created_by_name, created_at)
           VALUES (%s,%s,%s,%s,'recorded',%s,%s,%s)
           RETURNING id""",
        (
            detected_at,
            json.dumps(company_ids),
            json.dumps(categories, ensure_ascii=False),
            description,
            user.get("id"),
            user.get("name") or user.get("email") or "",
            utcnow(),
        ),
    )
    row = _row(cur)
    return int(row["id"])


def _load_incident(cur, incident_id):
    cur.execute("SELECT * FROM platform_pd_incidents WHERE id=%s", (int(incident_id),))
    return _row(cur)


def _list_incidents(cur):
    cur.execute("SELECT * FROM platform_pd_incidents ORDER BY detected_at DESC, id DESC")
    return _rows(cur)


def _load_notices(cur, incident_id):
    cur.execute(
        "SELECT * FROM platform_pd_incident_notices WHERE incident_id=%s ORDER BY id",
        (int(incident_id),),
    )
    return _rows(cur)


def _insert_notice(cur, incident_id, person, status, error_text=None):
    cur.execute(
        """INSERT INTO platform_pd_incident_notices
              (incident_id, company_id, director_user_id, director_name, director_email,
               delivery_status, error_text, sent_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
        (
            int(incident_id),
            int(person["companyId"]),
            person.get("userId"),
            person.get("name") or "",
            person.get("email") or "",
            status,
            error_text,
            utcnow() if status == "sent" else None,
        ),
    )


def _mark_notified(cur, incident_id):
    cur.execute(
        "UPDATE platform_pd_incidents SET status='notified' WHERE id=%s",
        (int(incident_id),),
    )


def register_pd_incident_routes(app, deps):
    get_db = deps["get_db"]
    require_roles = deps["require_roles"]
    write_audit = deps["write_audit"]
    send_email = deps["send_email"]
    now_provider = deps.get("now") or utcnow

    def audit(cur, user, action, incident_id, company_id, details):
        write_audit(
            cur,
            user,
            action,
            "pd_incident",
            incident_id,
            "Инцидент ПДн",
            None,
            company_id,
            details or {},
        )

    def open_db():
        conn = _connection(get_db)
        cur = _cursor(conn)
        try:
            ensure_pd_incident_schema(cur)
            return conn, cur
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            _close(conn, cur)
            raise

    @app.get("/system/pd-incidents")
    def list_pd_incidents(_user: dict = Depends(require_roles("system_owner"))):
        conn, cur = open_db()
        try:
            now = now_provider()
            items = []
            for row in _list_incidents(cur):
                items.append(public_incident(row, _load_notices(cur, row["id"]), now))
            return {"items": items}
        finally:
            _close(conn, cur)

    @app.post("/system/pd-incidents")
    def record_pd_incident(data: dict, user: dict = Depends(require_roles("system_owner"))):
        # Recording never sends mail, even if the body asks for it.
        now = now_provider()
        detected_at = parse_detected_at((data or {}).get("detectedAt"), now)
        company_ids = parse_company_ids((data or {}).get("companyIds"))
        categories = parse_categories((data or {}).get("categories"))
        description = parse_description((data or {}).get("description"))
        conn, cur = open_db()
        try:
            names = load_company_names(cur, company_ids)
            incident_id = _insert_incident(
                cur,
                detected_at=detected_at,
                company_ids=company_ids,
                categories=categories,
                description=description,
                user=user,
            )
            audit(cur, user, "pd_incident_recorded", incident_id, None, {
                "detectedAt": detected_at.isoformat(sep=" ", timespec="seconds"),
                "companyIds": company_ids,
                "companyNames": [names[company_id] for company_id in company_ids],
                "categories": categories,
            })
            conn.commit()
            row = _load_incident(cur, incident_id)
            return public_incident(row, [], now)
        except Exception:
            conn.rollback()
            raise
        finally:
            _close(conn, cur)

    @app.post("/system/pd-incidents/{incident_id}/notify")
    def notify_pd_incident(
        incident_id: int,
        data: dict,
        user: dict = Depends(require_roles("system_owner")),
    ):
        conn, cur = open_db()
        try:
            incident = _load_incident(cur, incident_id)
            if not incident:
                raise HTTPException(status_code=404, detail="Инцидент не найден")
            if not confirmation_accepted(data):
                audit(cur, user, "pd_incident_notify_rejected", incident_id, None, {
                    "reason": "no_second_confirmation",
                })
                conn.commit()
                raise HTTPException(
                    status_code=400,
                    detail="Чтобы отправить письма, подтвердите отправку ещё раз",
                )
            notices = _load_notices(cur, incident_id)
            finished = {"sent", "skipped_no_email"}
            company_ids = [int(item) for item in json.loads(incident["affected_companies_json"])]
            names = load_company_names(cur, company_ids)
            already = {
                (int(item["company_id"]), str(item.get("director_email") or "").strip().lower())
                for item in notices
                if item.get("delivery_status") in finished
            }
            pending = [
                person for person in directors_for_companies(cur, company_ids)
                if (int(person["companyId"]), person["email"].lower()) not in already
            ]
            if not pending:
                audit(cur, user, "pd_incident_notify_repeated", incident_id, None, {
                    "alreadySent": True,
                })
                conn.commit()
                return public_incident(incident, notices, now_provider())
            audit(cur, user, "pd_incident_notify_confirmed", incident_id, None, {
                "companyIds": company_ids,
            })
            conn.commit()
            for person in pending:
                email = person["email"]
                key = (int(person["companyId"]), email.lower())
                if key in already:
                    continue
                company_name = names.get(int(person["companyId"])) or ""
                if not email:
                    status, error = "skipped_no_email", "У директора не указана почта"
                else:
                    subject, body = notice_email(company_name, incident)
                    try:
                        delivered = bool(send_email(email, subject, body))
                    except Exception:
                        delivered = False
                    status = "sent" if delivered else "failed"
                    error = None if delivered else "Письмо не отправлено"
                _insert_notice(cur, incident_id, person, status, error)
                audit(cur, user, "pd_incident_notice", incident_id, int(person["companyId"]), {
                    "directorUserId": person.get("userId"),
                    "deliveryStatus": status,
                    "email": email,
                })
                conn.commit()
            _mark_notified(cur, incident_id)
            conn.commit()
            fresh = _load_incident(cur, incident_id) or incident
            return public_incident(fresh, _load_notices(cur, incident_id), now_provider())
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise
        finally:
            _close(conn, cur)
