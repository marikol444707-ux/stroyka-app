"""Database connection and SQL paging helpers."""

from typing import Optional
import os
import threading
import time

import psycopg2
from psycopg2.pool import PoolError, ThreadedConnectionPool

try:
    from backend import config  # Loads backend/.env before DB_CONFIG is built.
except ModuleNotFoundError:
    import config  # type: ignore  # Supports uvicorn main:app from backend/.


DB_CONFIG = {
    "dbname": os.getenv("DB_NAME", "stroyka"),
    "user": os.getenv("DB_USER", "nikolas"),
    "password": os.getenv("DB_PASSWORD", "password"),
    "host": os.getenv("DB_HOST", "localhost"),
    "port": os.getenv("DB_PORT", "5432"),
}

# Four workers × this cap stays under PostgreSQL's default max_connections=100
# even when each worker has many request threads.
_DEFAULT_POOL_MAX = 8
_POOL_MAX_CEILING = 20

_pool = None
_pool_lock = threading.Lock()
_pool_guard = threading.Lock()


def _pool_bounds():
    def read(name, default):
        raw = os.getenv(name)
        if raw is None or str(raw).strip() == "":
            return default
        try:
            return int(raw)
        except (TypeError, ValueError):
            return default

    maximum = read("DB_POOL_MAX", _DEFAULT_POOL_MAX)
    minimum = read("DB_POOL_MIN", 1)
    if maximum < 1:
        maximum = _DEFAULT_POOL_MAX
    maximum = min(maximum, _POOL_MAX_CEILING)
    if minimum < 1:
        minimum = 1
    if minimum > maximum:
        minimum = maximum
    return minimum, maximum


def _discard(pool, conn):
    try:
        pool.putconn(conn, close=True)
    except Exception:
        try:
            conn.close()
        except Exception:
            pass


def _is_closed(conn):
    closed = getattr(conn, "closed", 0)
    try:
        return int(closed) != 0
    except (TypeError, ValueError):
        return bool(closed)


def _healthy(conn):
    if conn is None or _is_closed(conn):
        return False
    try:
        if not conn.autocommit:
            conn.rollback()
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
        return True
    except Exception:
        return False


def _get_pool():
    global _pool
    if _pool is not None:
        return _pool
    with _pool_guard:
        if _pool is None:
            minimum, maximum = _pool_bounds()
            _pool = ThreadedConnectionPool(minimum, maximum, **DB_CONFIG)
        return _pool


def close_pool():
    """Close every pooled connection. Used by tests and process shutdown."""
    global _pool
    with _pool_guard:
        pool = _pool
        _pool = None
    if pool is not None:
        try:
            pool.closeall()
        except Exception:
            pass


class PooledConnection:
    """Connection proxy. close() returns the socket to the pool."""

    def __init__(self, pool, conn):
        object.__setattr__(self, "_pool", pool)
        object.__setattr__(self, "_conn", conn)
        object.__setattr__(self, "_returned", False)

    def _raw(self):
        conn = object.__getattribute__(self, "_conn")
        if conn is None:
            raise psycopg2.InterfaceError("connection already returned to the pool")
        return conn

    def close(self):
        with _pool_lock:
            if object.__getattribute__(self, "_returned"):
                return
            object.__setattr__(self, "_returned", True)
            pool = object.__getattribute__(self, "_pool")
            conn = object.__getattribute__(self, "_conn")
            object.__setattr__(self, "_conn", None)
        if conn is None:
            return
        try:
            if _is_closed(conn):
                _discard(pool, conn)
                return
            if not conn.autocommit:
                try:
                    conn.rollback()
                except Exception:
                    _discard(pool, conn)
                    return
            pool.putconn(conn)
        except Exception:
            _discard(pool, conn)

    @property
    def closed(self):
        # Handlers check conn.closed after close(); a returned wrapper must
        # look closed even though the socket is back in the pool.
        if object.__getattribute__(self, "_returned"):
            return 1
        return getattr(self._raw(), "closed", 0)

    def __getattr__(self, name):
        return getattr(self._raw(), name)

    def __setattr__(self, name, value):
        if name in {"_pool", "_conn", "_returned"}:
            object.__setattr__(self, name, value)
            return
        setattr(self._raw(), name, value)

    def __enter__(self):
        # psycopg2 uses the connection context manager for a transaction, not close().
        self._raw().__enter__()
        return self

    def __exit__(self, exc_type, exc, tb):
        return self._raw().__exit__(exc_type, exc, tb)


def _checkout(pool):
    deadline = time.monotonic() + float(os.getenv("DB_POOL_TIMEOUT", "8") or 8)
    last_error = None
    while True:
        try:
            conn = pool.getconn()
        except PoolError as error:
            last_error = error
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.01)
            continue
        if _healthy(conn):
            return conn
        last_error = psycopg2.OperationalError("pooled connection is closed")
        _discard(pool, conn)
        if time.monotonic() >= deadline:
            raise last_error


def get_db():
    pool = _get_pool()
    conn = _checkout(pool)
    conn.autocommit = True
    return PooledConnection(pool, conn)


def limit_offset_sql(limit: Optional[int] = None, offset: int = 0):
    if limit is None:
        return "", []
    try:
        limit_value = int(limit)
    except Exception:
        limit_value = 100
    try:
        offset_value = int(offset or 0)
    except Exception:
        offset_value = 0
    limit_value = max(1, min(limit_value, 500))
    offset_value = max(0, min(offset_value, 100000))
    return " LIMIT %s OFFSET %s", [limit_value, offset_value]
