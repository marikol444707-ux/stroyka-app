"""Read-only platform service snapshot: job counts and last restore check."""
from __future__ import annotations

import json
import os
from pathlib import Path


def restore_result_path():
    configured = os.getenv("BACKUP_VERIFY_RESULT", "").strip()
    if configured:
        return Path(configured)
    backup_dir = os.getenv("BACKUP_DIR", "/var/backups/stroyka").strip() or "/var/backups/stroyka"
    return Path(backup_dir).resolve().parent / "stroyka-last-restore-check.json"


def read_restore_check(path=None):
    target = Path(path) if path else restore_result_path()
    empty = {
        "checked": False,
        "ok": False,
        "checkedAt": "",
        "dumpName": "",
        "result": "Проверенного восстановления пока нет",
    }
    try:
        payload = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return empty
    if not isinstance(payload, dict):
        return empty
    return {
        "checked": True,
        "ok": payload.get("ok") is True,
        "checkedAt": str(payload.get("checkedAt") or ""),
        "dumpName": str(payload.get("dumpName") or ""),
        "result": str(payload.get("result") or ("Проверка пройдена" if payload.get("ok") is True else "Проверка не пройдена")),
    }


def job_counts(cur):
    empty = {"available": False, "queued": 0, "running": 0, "failed": 0, "succeeded": 0}
    try:
        cur.execute("SELECT to_regclass(%s)", ("agent_jobs",))
        row = cur.fetchone()
        present = row[0] if not isinstance(row, dict) else next(iter(row.values()), None)
        if not present:
            return empty
        cur.execute(
            """SELECT COUNT(*) FILTER (WHERE status='queued') AS queued,
                      COUNT(*) FILTER (WHERE status='running') AS running,
                      COUNT(*) FILTER (WHERE status='failed') AS failed,
                      COUNT(*) FILTER (WHERE status='succeeded') AS succeeded
               FROM agent_jobs"""
        )
        counts = cur.fetchone() or {}
        if not isinstance(counts, dict):
            counts = {
                "queued": counts[0],
                "running": counts[1],
                "failed": counts[2],
                "succeeded": counts[3],
            }
        return {
            "available": True,
            "queued": int(counts.get("queued") or 0),
            "running": int(counts.get("running") or 0),
            "failed": int(counts.get("failed") or 0),
            "succeeded": int(counts.get("succeeded") or 0),
        }
    except Exception:
        return empty


def build_service_status(cur, restore_path=None):
    return {
        "ok": True,
        "jobs": job_counts(cur),
        "restore": read_restore_check(restore_path),
    }
