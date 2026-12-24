"""One journal entry may fund only one settlement act, regardless of its period."""
import json

from fastapi import HTTPException

# Current writers store JSON numbers; older acts stored string IDs.
JOURNAL_LINK_MATCH = """EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(
        COALESCE(NULLIF({alias}.work_journal_ids,''),'[]')::jsonb
    ) AS linked(work_id)
    WHERE linked.work_id = {id_expr}
)"""
# Cancelled unpaid drafts release the journal row. Paid cancellation without
# reversal keeps the accepted volume claimed.
ACT_HOLDS_JOURNAL = "(COALESCE({alias}.status,'') <> 'Аннулирован' OR COALESCE({alias}.paid_amount,0) > 0)"


def journal_ids(raw):
    """Read both numeric IDs and the string IDs used by older acts."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw or "[]")
        except ValueError:
            raise HTTPException(409, "Связь акта с работами требует сверки")
    if raw is None:
        return []
    if not isinstance(raw, (list, tuple)) or any(not str(x).isdecimal() for x in raw):
        raise HTTPException(409, "Связь акта с работами требует сверки")
    return [int(x) for x in raw]


def lock_act_writers(cur):
    """Serialize payable acts and daily control packages through commit."""
    # Same key as accountable_payments.advances.lock_ledger.
    cur.execute('SELECT pg_advisory_xact_lock(721014)')


def other_act_holding_journal(cur, company_id, work_id, exclude_act_id=None):
    """Any act in the company that still holds this journal row."""
    cur.execute("""SELECT a.id FROM interim_acts a
                   WHERE a.company_id=%s
                     AND """ + ACT_HOLDS_JOURNAL.format(alias="a") + """
                     AND a.id IS DISTINCT FROM %s
                     AND """ + JOURNAL_LINK_MATCH.format(alias="a", id_expr="%s") + """
                   LIMIT 1""", (company_id, exclude_act_id, str(int(work_id))))
    return cur.fetchone()


def require_available_work(cur, company_id, raw_ids, act_id=None, daily_source="daily_work"):
    # All writers hold the same transaction-level ledger lock through commit.
    ids = journal_ids(raw_ids)
    if not ids:
        return
    if len(ids) != len(set(ids)):
        raise HTTPException(400, "Одна работа ЖПР указана в акте несколько раз")
    # JSONB ?| only matches strings. The current writer stores JSON numbers.
    # A cancellation without reversal must not make paid work available again.
    cur.execute("""SELECT a.id FROM interim_acts a
                   WHERE a.company_id=%s AND a.id IS DISTINCT FROM %s
                     AND """ + ACT_HOLDS_JOURNAL.format(alias="a") + """
                     AND COALESCE(a.source_type,'') <> %s
                     AND EXISTS (
                         SELECT 1 FROM jsonb_array_elements_text(
                             COALESCE(NULLIF(a.work_journal_ids,''),'[]')::jsonb
                         ) AS linked(work_id)
                         WHERE linked.work_id = ANY(%s::text[])
                     )
                   LIMIT 1""", (company_id, act_id, daily_source, [str(x) for x in ids]))
    if cur.fetchone():
        raise HTTPException(400, "Одна или несколько работ ЖПР уже включены в другой акт")
