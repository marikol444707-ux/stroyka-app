"""Persistent per-flow, per-account and per-peer limits inside the session transaction."""
import hashlib
import math
from datetime import datetime, timedelta

from fastapi import HTTPException

from .attempt_limits import _load, _lock, _save, client_ip

RESTART = "Слишком много неверных кодов. Войдите заново."
WINDOW = timedelta(minutes=15)


def verify_factor(conn, cur, request, user, token, code, match_step, audit):
    # The caller holds the user row until both replay protection and session
    # creation commit. Serialize the peer bucket across distinct accounts too.
    peer = client_ip(request)
    uid = str(user["id"])
    _lock(cur, "2fa-ip:" + peer)
    now = datetime.utcnow()
    account = ("2fa", "account:" + uid)
    address = (peer, "2fa:peer")
    challenge = ("2fa", "flow:" + hashlib.sha256(token.encode()).hexdigest())
    replay = ("2fa", "step:" + uid)
    states = {key: _load(cur, *key) for key in (address, account, challenge, replay)}

    def reject(detail, wait=None, event=False):
        conn.commit()
        conn.close()
        if event:
            audit(user_name=user.get("name", ""), user_role=user.get("role", ""),
                  action="2fa_blocked", entity_type="user", entity_id=user["id"],
                  description="Приостановлена проверка второго фактора")
        if wait:
            seconds = max(1, math.ceil((wait - now).total_seconds()))
            raise HTTPException(429, f"Повторите через {math.ceil(seconds / 60)} мин.",
                                headers={"Retry-After": str(seconds)})
        raise HTTPException(401, detail)

    for key in (address, account):
        until = (states[key] or {}).get("blocked_until")
        if until and until > now:
            reject("", until)
    if (states[challenge] or {}).get("blocked_until"):
        reject(RESTART)
    step = match_step(user["two_factor_secret"], code)
    if step is not None and step > (states[replay] or {}).get("attempt_count", 0):
        _save(cur, *replay, dict(failed_count=0, attempt_count=step, window_started_at=now, blocked_until=None))
        cur.execute("DELETE FROM login_attempt_buckets WHERE ip_address='2fa' AND account_key=%s", (account[1],))
        # Consume the signed challenge even after the accepted TOTP expires.
        _save(cur, *challenge, dict(failed_count=0, attempt_count=0, window_started_at=now, blocked_until=now + WINDOW))
        return
    blocked = {}
    for key, limit in ((challenge, 5), (account, 10), (address, 10)):
        state = states[key] or {}
        if not state or (key != challenge and now - state["window_started_at"] >= WINDOW):
            state = dict(failed_count=0, attempt_count=0, window_started_at=now, blocked_until=None)
        state["failed_count"] += 1
        if state["failed_count"] >= limit:
            state["blocked_until"] = blocked[key] = now + WINDOW
        _save(cur, *key, state)
    reject(RESTART if challenge in blocked else "Неверный код 2FA",
           blocked.get(account) or blocked.get(address), bool(blocked))
