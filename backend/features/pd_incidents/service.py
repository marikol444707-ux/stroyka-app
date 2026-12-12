"""Personal-data incident record, deadline timers and director notices.

Sending mail is a separate step and runs only after confirmSend is exactly true.
"""
import datetime as dt
import json

from fastapi import HTTPException

from .template import PD_INCIDENT_EMAIL_SUBJECT, render_pd_incident_email


DIRECTOR_ROLE = "директор"
DEADLINE_HOURS = (12, 24, 72)

MEMBERSHIP_DIRECTORS_SQL = """
SELECT u.id AS user_id, u.name AS user_name, u.email AS email, m.company_id AS company_id
  FROM user_company_roles m
  JOIN users u ON u.id = m.user_id
 WHERE m.company_id = ANY(%s)
   AND m.role = %s
   AND COALESCE(m.active, TRUE) = TRUE
   AND COALESCE(u.active, TRUE) = TRUE
"""

HOME_DIRECTORS_SQL = """
SELECT u.id AS user_id, u.name AS user_name, u.email AS email, u.company_id AS company_id
  FROM users u
 WHERE u.company_id = ANY(%s)
   AND u.role = %s
   AND COALESCE(u.active, TRUE) = TRUE
   AND NOT EXISTS (
        SELECT 1 FROM user_company_roles m
         WHERE m.user_id = u.id
           AND m.company_id = u.company_id
           AND COALESCE(m.active, TRUE) = TRUE
   )
"""


def utcnow():
    return dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)


def _naive(value):
    if isinstance(value, dt.datetime):
        if value.tzinfo is not None:
            return value.astimezone(dt.timezone.utc).replace(tzinfo=None)
        return value
    if isinstance(value, dt.date):
        return dt.datetime(value.year, value.month, value.day)
    text = str(value or "").strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = dt.datetime.fromisoformat(text)
    if parsed.tzinfo is not None:
        return parsed.astimezone(dt.timezone.utc).replace(tzinfo=None)
    return parsed


def parse_detected_at(value, now=None):
    now = now or utcnow()
    if value in (None, ""):
        return now
    try:
        detected = _naive(value)
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="Укажите время обнаружения")
    if detected - now > dt.timedelta(minutes=5):
        raise HTTPException(status_code=422, detail="Время обнаружения не может быть в будущем")
    return detected


def parse_company_ids(value):
    if not isinstance(value, list) or not value:
        raise HTTPException(status_code=422, detail="Укажите компании, которых коснулся инцидент")
    found = []
    for item in value:
        try:
            company_id = int(item)
        except (TypeError, ValueError):
            raise HTTPException(status_code=422, detail="Укажите компании, которых коснулся инцидент")
        if company_id <= 0 or company_id in found:
            raise HTTPException(status_code=422, detail="Укажите компании, которых коснулся инцидент")
        found.append(company_id)
    if len(found) > 500:
        raise HTTPException(status_code=422, detail="Слишком много компаний в одном инциденте")
    return found


def parse_categories(value):
    if not isinstance(value, list) or not value:
        raise HTTPException(status_code=422, detail="Укажите категории данных")
    found = []
    for item in value:
        text = str(item or "").strip()
        if not text or len(text) > 200:
            raise HTTPException(status_code=422, detail="Укажите категории данных")
        if text not in found:
            found.append(text)
    if not found or len(found) > 12:
        raise HTTPException(status_code=422, detail="Укажите категории данных")
    return found


def parse_description(value):
    text = str(value or "").strip()
    if not text or len(text) > 5000:
        raise HTTPException(status_code=422, detail="Опишите, что произошло")
    return text


def confirmation_accepted(body):
    return isinstance(body, dict) and body.get("confirmSend") is True


def _hours_word(hours):
    if hours % 10 == 1 and hours % 100 != 11:
        return "час"
    if hours % 10 in (2, 3, 4) and hours % 100 not in (12, 13, 14):
        return "часа"
    return "часов"


def deadline_timers(detected_at, now=None):
    detected = _naive(detected_at)
    now = _naive(now or utcnow())
    timers = []
    for hours in DEADLINE_HOURS:
        due = detected + dt.timedelta(hours=hours)
        remaining = int((due - now).total_seconds())
        timers.append({
            "hours": hours,
            "dueAt": due.isoformat(sep=" ", timespec="seconds") + "Z",
            "remainingSeconds": remaining,
            "overdue": remaining < 0,
            "label": f"{hours} {_hours_word(hours)} с момента обнаружения",
        })
    return timers


def _loads(value, fallback):
    if isinstance(value, list):
        return value
    try:
        parsed = json.loads(value or "")
    except (TypeError, ValueError):
        return fallback
    return parsed if isinstance(parsed, list) else fallback


def _iso(value):
    if isinstance(value, dt.datetime):
        return value.isoformat(sep=" ", timespec="seconds") + "Z"
    return str(value or "")


def public_incident(row, notices, now=None):
    company_ids = [int(item) for item in _loads(row.get("affected_companies_json"), [])]
    categories = [str(item) for item in _loads(row.get("categories_json"), [])]
    return {
        "id": row.get("id"),
        "detectedAt": _iso(row.get("detected_at")),
        "companyIds": company_ids,
        "categories": categories,
        "description": row.get("description") or "",
        "status": row.get("status") or "recorded",
        "createdAt": _iso(row.get("created_at")),
        "timers": deadline_timers(row.get("detected_at"), now),
        "notices": [
            {
                "companyId": item.get("company_id"),
                "directorUserId": item.get("director_user_id"),
                "directorName": item.get("director_name") or "",
                "directorEmail": item.get("director_email") or "",
                "deliveryStatus": item.get("delivery_status"),
                "error": item.get("error_text") or None,
            }
            for item in notices
        ],
    }


def load_company_names(cur, company_ids):
    cur.execute(
        "SELECT id, name FROM companies WHERE id = ANY(%s)",
        (list(company_ids),),
    )
    found = {}
    for row in cur.fetchall() or []:
        if isinstance(row, dict) and row.get("id") is not None:
            found[int(row["id"])] = row.get("name") or f"Компания {row['id']}"
    missing = [company_id for company_id in company_ids if company_id not in found]
    if missing:
        raise HTTPException(status_code=422, detail="Укажите существующие компании")
    return found


def directors_for_companies(cur, company_ids):
    params = (list(company_ids), DIRECTOR_ROLE)
    people = []
    seen = set()
    for sql in (MEMBERSHIP_DIRECTORS_SQL, HOME_DIRECTORS_SQL):
        cur.execute(sql, params)
        for row in cur.fetchall() or []:
            if not isinstance(row, dict):
                continue
            company_id = int(row["company_id"])
            email = str(row.get("email") or "").strip()
            key = (company_id, int(row["user_id"]), email.lower())
            if key in seen:
                continue
            seen.add(key)
            people.append({
                "userId": row.get("user_id"),
                "name": row.get("user_name") or "",
                "email": email,
                "companyId": company_id,
            })
    return people


def notice_email(company_name, incident):
    categories = [str(item) for item in _loads(incident.get("categories_json"), [])]
    return PD_INCIDENT_EMAIL_SUBJECT, render_pd_incident_email(
        company_name=company_name,
        detected_at=_iso(incident.get("detected_at")),
        categories=categories,
        description=incident.get("description") or "",
    )
