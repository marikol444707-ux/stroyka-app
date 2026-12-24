"""Idempotent custody schema repairs applied at process start, never on a request."""
import re

ACTIONS = (
    'issue', 'return', 'repair', 'recover', 'write_off', 'archive', 'reconcile',
    'transfer', 'send_repair',
)
CONSTRAINT = 'tool_custody_events_action_check'
_IDENT = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*$')


def _value(row, key, index=0):
    if row is None:
        return None
    if isinstance(row, dict):
        return row.get(key, next(iter(row.values()), None))
    return row[index]


def ensure_tool_custody_schema(cur):
    """Allow transfer and send-to-repair events on catalogs that already have 0029."""
    cur.execute("SELECT to_regclass('public.tool_custody_events') AS present")
    if not _value(cur.fetchone(), 'present'):
        return
    cur.execute('''SELECT c.conname, pg_get_constraintdef(c.oid) AS definition
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname='public' AND t.relname='tool_custody_events' AND c.contype='c' ''')
    current = None
    for raw in cur.fetchall():
        name = _value(raw, 'conname', 0)
        definition = _value(raw, 'definition', 1) or ''
        if 'action' in definition and 'issue' in definition:
            current = (name, definition)
            break
    wanted = all(action in (current[1] if current else '') for action in ('transfer', 'send_repair'))
    if current and wanted and current[0] == CONSTRAINT:
        return
    if current:
        name = current[0]
        if not _IDENT.match(name or ''):
            raise RuntimeError('Unexpected tool custody action constraint name')
        cur.execute('ALTER TABLE tool_custody_events DROP CONSTRAINT ' + name)
    checks = ','.join("'" + action + "'" for action in ACTIONS)
    cur.execute(
        'ALTER TABLE tool_custody_events ADD CONSTRAINT ' + CONSTRAINT
        + ' CHECK (action IN (' + checks + '))'
    )
