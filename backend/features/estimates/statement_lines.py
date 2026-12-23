"""Contractual lines needed to prepare a statement without opening the estimate."""
import json
from collections import Counter

from ..estimate_access.journal_keys import statement_keys

from ..customer_cabinet.estimates import ITEM_FIELDS
from ..work_journal.service import work_journal_project_join_sql


def signed_line_keys(cur, company_id, project_id):
    # Settlement acts still use a name. Never resolve duplicate project names.
    cur.execute("""
        SELECT a.work_journal_ids FROM interim_acts a
        JOIN projects p ON p.company_id=a.company_id AND p.name=a.project
        WHERE p.company_id=%s AND p.id=%s
          AND NOT EXISTS (SELECT 1 FROM projects other
                          WHERE other.company_id=p.company_id AND other.name=p.name AND other.id<>p.id)
          AND COALESCE(a.source_type,'')<>'daily_work'
          AND a.status IN ('Подписан','Оплачен','Частично оплачен','Оплачен частично')
    """, (company_id, project_id))
    ids = set()
    for (raw,) in cur.fetchall():
        try:
            values = json.loads(raw) if isinstance(raw, str) else raw
        except ValueError:
            continue
        if isinstance(values, list):
            ids.update(int(v) for v in values if str(v).isascii() and str(v).isdigit() and len(str(v)) <= 18)
    if not ids:
        return set()
    cur.execute("""
        SELECT wj.estimate_id, wj.estimate_item_key FROM work_journal wj
        """ + work_journal_project_join_sql() + """
        WHERE wj.company_id=%s AND p.id=%s AND wj.id=ANY(%s)
          AND wj.status='Подтверждено' AND wj.unexpected_work_id IS NULL
    """, (company_id, project_id, sorted(ids)))
    return {(estimate_id, str(key)) for estimate_id, key in cur.fetchall() if key}


def statement_sections(sections, estimate_id, keys):
    # Do not expose a second line to accounting when an alias is ambiguous.
    matches = {}
    counts = Counter()
    for si, section in enumerate(sections):
        for ii, item in enumerate(section.get('items') or []):
            parents = [int(v) for v in item.get('statementParents', '').split(',') if v]
            matched = {(owner, value) for owner in [estimate_id, *parents]
                       for value in statement_keys(owner, si, ii, item) if (owner, value) in keys}
            matches[si, ii] = matched
            counts.update(matched)
    result = []
    for si, section in enumerate(sections):
        items = []
        for ii, item in enumerate(section.get('items') or []):
            position = f'{estimate_id}:{si}:{ii}'
            if (None, position) in keys or any(counts[key] == 1 for key in matches[si, ii]):
                items.append({k: v for k, v in item.items() if k in ITEM_FIELDS
                              and isinstance(v, (str, int, float, bool))})
            else:
                # Keep old positional keys stable without disclosing the omitted line.
                items.append({'type': 'note'})
        if any('type' not in row or row['type'] != 'note' for row in items):
            name = section.get('name')
            result.append({'name': name if isinstance(name, str) else '', 'items': items})
        else:
            result.append({'items': []})
    return result
