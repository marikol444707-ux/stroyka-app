"""Canonical format for the warehouse_history.date_time text column."""
from datetime import datetime, timezone


def movement_timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
