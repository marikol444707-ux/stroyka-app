"""Password limits per address, address/account pair and account across addresses."""
from datetime import datetime, timedelta
from math import ceil
from fastapi import HTTPException

ACCOUNT_BUCKET = "_account_"
ACCOUNT_FAILURE_LIMIT = 10
PAIR_FAILURE_LIMIT = 5
PAIR_BLOCK_MINUTES = 15
IP_ATTEMPT_LIMIT = 60
IP_WINDOW_MINUTES = 15
IP_ACCOUNT_KEY = "ip"

LOGIN_ATTEMPT_BUCKETS_SQL = """
CREATE TABLE IF NOT EXISTS login_attempt_buckets (
    ip_address VARCHAR(80) NOT NULL,
    account_key TEXT NOT NULL,
    failed_count INTEGER NOT NULL DEFAULT 0,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    window_started_at TIMESTAMP NOT NULL,
    blocked_until TIMESTAMP,
    PRIMARY KEY (ip_address, account_key)
)
"""


def client_ip(request) -> str:
    """Use the address the proxy appended, not a prefix the caller can invent.

    Nginx adds the real peer at the end of X-Forwarded-For. A caller can
    prepend other addresses, so the first value is not a limit key.
    """
    forwarded = ""
    if request is not None:
        forwarded = request.headers.get("x-forwarded-for") or ""
    parts = [part.strip() for part in forwarded.split(",") if part.strip()]
    if parts:
        return parts[-1][:80]
    host = ""
    if request is not None and getattr(request, "client", None) is not None:
        host = request.client.host or ""
    return (host.strip() or "unknown")[:80]


def account_key(email: str) -> str:
    return "user:" + (email or "").strip().lower()[:320]


def _state(row):
    if not row:
        return None
    if isinstance(row, dict):
        failed_count = row.get("failed_count")
        attempt_count = row.get("attempt_count")
        started = row.get("window_started_at")
        blocked = row.get("blocked_until")
    else:
        failed_count, attempt_count, started, blocked = row[0], row[1], row[2], row[3]
    return {
        "failed_count": int(failed_count or 0),
        "attempt_count": int(attempt_count or 0),
        "window_started_at": started,
        "blocked_until": blocked,
    }


def _blocked(state, now: datetime) -> bool:
    until = state.get("blocked_until") if state else None
    return bool(until and until > now)


def _window_open(state, now: datetime, minutes: int) -> bool:
    started = state.get("window_started_at") if state else None
    return bool(started and started + timedelta(minutes=minutes) > now)


def pair_is_blocked(state, now: datetime) -> bool:
    return _blocked(_state(state), now)


def next_ip_state(state, now: datetime):
    current = _state(state)
    if current and _blocked(current, now):
        return True, current
    if not current or not _window_open(current, now, IP_WINDOW_MINUTES):
        count = 1
        started = now
        failed_count = 0
    else:
        count = current["attempt_count"] + 1
        started = current["window_started_at"]
        failed_count = current["failed_count"]
    blocked = count > IP_ATTEMPT_LIMIT
    return blocked, {
        "failed_count": failed_count,
        "attempt_count": count,
        "window_started_at": started,
        "blocked_until": now + timedelta(minutes=IP_WINDOW_MINUTES) if blocked else None,
    }


def next_failure_state(state, now: datetime, limit=PAIR_FAILURE_LIMIT):
    current = _state(state)
    if current and _blocked(current, now):
        return True, current
    if not current or not _window_open(current, now, PAIR_BLOCK_MINUTES):
        count = 1
        started = now
    else:
        count = current["failed_count"] + 1
        started = current["window_started_at"]
    blocked = count >= limit
    return blocked, {
        "failed_count": count,
        "attempt_count": 0,
        "window_started_at": started,
        "blocked_until": now + timedelta(minutes=PAIR_BLOCK_MINUTES) if blocked else None,
    }


def ensure_login_attempt_table(cur) -> None:
    cur.execute(LOGIN_ATTEMPT_BUCKETS_SQL)


def _lock(cur, name: str) -> None:
    cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (name[:500],))


def _load(cur, ip: str, key: str):
    cur.execute(
        """SELECT failed_count, attempt_count, window_started_at, blocked_until
             FROM login_attempt_buckets
            WHERE ip_address=%s AND account_key=%s""",
        (ip, key),
    )
    return _state(cur.fetchone())


def _save(cur, ip: str, key: str, state: dict) -> None:
    cur.execute(
        """INSERT INTO login_attempt_buckets
               (ip_address, account_key, failed_count, attempt_count, window_started_at, blocked_until)
           VALUES (%s,%s,%s,%s,%s,%s)
           ON CONFLICT (ip_address, account_key) DO UPDATE SET
               failed_count=EXCLUDED.failed_count,
               attempt_count=EXCLUDED.attempt_count,
               window_started_at=EXCLUDED.window_started_at,
               blocked_until=EXCLUDED.blocked_until""",
        (
            ip,
            key,
            state["failed_count"],
            state["attempt_count"],
            state["window_started_at"],
            state["blocked_until"],
        ),
    )


def _transaction(conn):
    previous = conn.autocommit
    conn.autocommit = False
    return previous


def reserve_ip_attempt(conn, cur, ip: str, now: datetime) -> bool:
    ensure_login_attempt_table(cur)
    previous = _transaction(conn)
    try:
        _lock(cur, "login-ip:" + ip)
        blocked, state = next_ip_state(_load(cur, ip, IP_ACCOUNT_KEY), now)
        _save(cur, ip, IP_ACCOUNT_KEY, state)
        conn.commit()
        return blocked
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.autocommit = previous


def pair_is_waiting(cur, ip: str, email: str, now: datetime) -> bool:
    ensure_login_attempt_table(cur)
    key = account_key(email)
    return any(_blocked(_load(cur, address, key), now) for address in (ip, ACCOUNT_BUCKET))


def login_rate_error(cur, ip, email, now):
    key = account_key(email)
    states = (_load(cur, ip, IP_ACCOUNT_KEY), _load(cur, ip, key), _load(cur, ACCOUNT_BUCKET, key))
    wait = max((ceil((state["blocked_until"] - now).total_seconds())
                for state in states if _blocked(state, now)), default=1)
    return HTTPException(429, f"Слишком много попыток входа. Повторите через {ceil(wait / 60)} мин.",
                         headers={"Retry-After": str(wait)})


def record_account_failure(conn, cur, ip: str, email: str, now: datetime) -> bool:
    ensure_login_attempt_table(cur)
    previous = _transaction(conn)
    try:
        key = account_key(email)
        _lock(cur, "login-account:" + key)
        account_blocked, account_state = next_failure_state(
            _load(cur, ACCOUNT_BUCKET, key), now, ACCOUNT_FAILURE_LIMIT)
        _save(cur, ACCOUNT_BUCKET, key, account_state)
        _lock(cur, "login-pair:" + ip + ":" + key)
        blocked, state = next_failure_state(_load(cur, ip, key), now)
        _save(cur, ip, key, state)
        conn.commit()
        return blocked or account_blocked
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.autocommit = previous


def clear_account_failures(cur, ip: str, email: str) -> None:
    for address in (ip, ACCOUNT_BUCKET):
        cur.execute(
            "DELETE FROM login_attempt_buckets WHERE ip_address=%s AND account_key=%s",
            (address, account_key(email)),
        )


def clear_login_blocks(cur, email):
    """Clear password pauses for one verified identity. Never change IP or 2FA counters."""
    key = account_key(email)
    _lock(cur, "login-account:" + key)
    cur.execute("DELETE FROM login_attempt_buckets WHERE account_key=%s", (key,))
