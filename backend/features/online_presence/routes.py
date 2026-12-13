"""Online presence routes.

Extracted verbatim from backend/main.py (Task 13.1, slice 1):
POST /online and GET /online keep their URLs and payloads; the
in-memory presence dict lives here because nothing else reads it.
"""

import time
from threading import Lock
from fastapi import Depends

lock = Lock()

online_users = {}


def register_online_presence_module(app, deps):
    get_current_user = deps["get_current_user"]

    @app.post("/online")
    def update_online(data: dict, current_user: dict = Depends(get_current_user)):
        user_id = current_user.get("id")
        company = current_user.get("companyId")
        if user_id and company and current_user.get("role") not in ("заказчик", "поставщик"):
            entry = {
                "userId": user_id,
                "userName": current_user.get("name",""),
                "userRole": current_user.get("role",""),
                "lastSeen": data.get("lastSeen",""),
                "page": data.get("page","")
            }
            with lock:
                online_users[(company, user_id)] = (time.monotonic(), entry)
        return {"ok": True}

    @app.get("/online")
    def get_online(_current_user: dict = Depends(get_current_user)):
        company = _current_user.get("companyId")
        if not company or _current_user.get("role") in ("заказчик", "поставщик"):
            return []
        cutoff = time.monotonic() - 120
        with lock:
            for key in [key for key, (seen, _) in online_users.items() if seen < cutoff]:
                del online_users[key]
            return [entry for (cid, _), (_, entry) in online_users.items() if cid == company]
