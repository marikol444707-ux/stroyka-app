"""Read-only links from approved amendments to their unchanged, scoped work lines."""
import json
from collections import Counter, defaultdict


def _rows(sections):
    for si, section in enumerate(sections):
        for ii, item in enumerate(section.get("items") or []):
            yield (si, ii), section.get("name"), item


def _terms(item):
    # A different contract rate, measurement, quantity or identifier always needs review.
    return {k: v for k, v in item.items() if k not in ("doneQuantity", "statementParents")}


def _unique(sections):
    keys = Counter()
    for _, _, item in _rows(sections):
        keys.update({str(item[k]) for k in ("id", "workKey") if item.get(k)})
    return keys


def resolve_parents(fetch, company, project, estimate, sections, *, progress=False):
    """Follow only persisted, unambiguous approval edges. Uploaded parent IDs are never trusted."""
    active = {}
    changes = set()
    for pos, name, item in _rows(sections):
        item.pop("statementParents", None)
        if item.get("sourceUnexpectedWorkId"):
            changes.add(str(item["sourceUnexpectedWorkId"]))
        if item.get("id") or item.get("workKey"):
            active[pos] = (name, item)
    if not (changes and active and company and project):
        return
    history = fetch("""
        WITH RECURSIVE parents(child, parent, amendment) AS (
            SELECT u.included_in_estimate_id, u.estimate_id, u.id
              FROM unexpected_works u
             WHERE u.company_id=%s AND u.project_id=%s AND u.included_in_estimate_id=%s
               AND u.status='Включено в новую смету' AND u.estimate_id < u.included_in_estimate_id
            UNION
            SELECT u.included_in_estimate_id, u.estimate_id, u.id
              FROM unexpected_works u JOIN parents p ON p.parent=u.included_in_estimate_id
             WHERE u.company_id=%s AND u.project_id=%s AND u.status='Включено в новую смету'
               AND u.estimate_id < u.included_in_estimate_id
        )
        SELECT p.child, p.parent, p.amendment, old.sections_json AS previous_sections
          FROM parents p JOIN estimates old ON old.id=p.parent
          JOIN estimates current_row ON current_row.id=%s AND current_row.company_id=%s
           AND current_row.project_id=%s AND current_row.status='Активная'
           AND current_row.smeta_type='Заказчик' AND NOT COALESCE(current_row.is_template,false)
         WHERE old.company_id=current_row.company_id AND old.project_id=current_row.project_id
           AND old.status='Архив' AND NOT COALESCE(old.is_template,false)
           AND old.smeta_type=current_row.smeta_type AND old.work_package=current_row.work_package
    """, (company, project, estimate, company, project, estimate, company, project))
    approvals = set()
    edges = defaultdict(dict)
    for row in history:
        child, parent, amendment, raw = ((row[k] for k in ("child", "parent", "amendment", "previous_sections"))
                                          if hasattr(row, "keys") else row)
        # A later amendment to the same item replaces its tag. Only the first
        # edge can be verified against today's items. Earlier edges are scoped
        # by the persisted chain, with uniqueness and terms checked at each hop.
        if child != estimate or str(amendment) in changes:
            edges[child][parent] = raw
            approvals.add((child, parent, str(amendment)))
    current = estimate
    initial = _unique(sections)
    version_items = {pos: item for pos, _, item in _rows(sections)}
    while active and len(edges[current]) == 1:
        old, raw = next(iter(edges[current].items()))
        if old >= current:
            break
        try:
            previous = json.loads(raw) if isinstance(raw, str) else raw
            older = {pos: (name, item) for pos, name, item in _rows(previous)}
            counts = _unique(previous)
        except (TypeError, ValueError, AttributeError):
            break
        for pos, (name, item) in list(active.items()):
            original = older.get(pos)
            aliases = [str(item[k]) for k in ("id", "workKey") if item.get(k)]
            newer = version_items[pos]
            before = _terms(original[1]) if original else {}
            after = _terms(newer)
            # Only progress can follow a confirmed quantity amendment. Never
            # relax the separate payment/statement lineage rules.
            if (progress and (current, old, str(newer.get("sourceUnexpectedWorkId"))) in approvals
                    and newer.get("changeType") in ("Дополнительный объём к строке сметы", "Исключение объёма")):
                for field in ("quantity", "sourceUnexpectedWorkId", "changeType"):
                    before.pop(field, None)
                    after.pop(field, None)
            if (not original or name != original[0] or before != after
                    or any(initial[k] != 1 or counts[k] != 1 for k in aliases)):
                del active[pos]
                continue
            item["statementParents"] = (item.get("statementParents", "") + "," + str(old)).strip(",")
        version_items = {pos: pair[1] for pos, pair in older.items()}
        current = old


def estimate_sections_for_read(cur, row, role, sections, *, progress=False):
    def fetch(sql, params):
        cur.execute(sql, params)
        return cur.fetchall()

    if role in ("директор", "зам_директора", "бухгалтер", "сметчик", "заказчик") and row[9] == "Активная":
        resolve_parents(fetch, row[13], row[1], row[0], sections, progress=progress)
    else:
        for _, _, item in _rows(sections):
            item.pop("statementParents", None)
    return sections
