"""Contract plan and accepted progress for the project list, never persisted into manual fields."""
import json
from collections import defaultdict
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from ..estimates.calculations import _estimate_item_total_for_summary, _estimate_item_type_backend
from ..work_journal.service import work_journal_project_join_sql
from ..estimate_access.journal_keys import statement_keys

SUMMARY_ROLES = {'директор', 'зам_директора', 'бухгалтер', 'главный_инженер', 'сметчик', 'заказчик', 'технадзор', 'стройконтроль', 'прораб'}
CENT = Decimal('0.01')


def summarize(project, estimates, entries, fetch=None):
    stored = Decimal(str(project.get('budget') or 0))
    groups = {row['package'] for row in estimates}
    if len(groups) != len(estimates):
        return {'source': 'conflict', 'plan': None, 'done': None, 'percent': None,
                'budget': float(stored) if stored > 0 else None}
    plan = Decimal(0)
    lines, aliases = {}, {}
    for estimate in estimates:
        eid = estimate['estimate_id']
        sections = json.loads(estimate['sections'] or '[]')
        if fetch:
            from ..estimates.statement_lineage import resolve_parents
            resolve_parents(fetch, estimate.get('company_id'), estimate.get('project_id'), eid, sections, progress=True)
        for si, section in enumerate(sections):
            for index, item in enumerate(section.get('items') or []):
                total = Decimal(str(_estimate_item_total_for_summary(item))).quantize(CENT, rounding=ROUND_HALF_UP)
                plan += total
                if total <= 0 or _estimate_item_type_backend(item, section.get('name') or '') != 'work':
                    continue
                qty = Decimal(str(item.get('quantity') or 0))
                if not qty.is_finite() or qty <= 0:
                    continue
                position = f'{eid}:{si}:{index}'
                lines[position] = (qty, total)
                parents = [int(v) for v in item.get('statementParents', '').split(',') if v] if fetch else []
                for owner in [eid, *parents]:
                    for key in statement_keys(owner, si, index, item):
                        alias = (owner, key)
                        aliases[alias] = position if aliases.get(alias, position) == position else None
    if plan <= 0:
        return None
    result = {'source': 'confirmed', 'plan': float(plan), 'budget': float(stored if stored > 0 else plan),
              'done': None, 'percent': None}
    # Contract budget includes supplies. Only priced work can be accepted in the journal.
    work_plan = sum((total for _, total in lines.values()), Decimal(0))
    done_by_line = defaultdict(Decimal)
    matched = 0
    unmatched = 0
    for row in entries:
        key = str(row['line_key'] or '')
        eid = row['estimate_id']
        position = aliases.get((eid, key)) if eid else (key if key in lines else None)
        qty = Decimal(str(row['quantity'] or 0))
        if not position or not qty.is_finite() or qty < 0:
            unmatched += 1
            continue
        matched += 1
        done_by_line[position] += qty
    if unmatched and not matched:
        return dict(result, source='unlinked')
    done = sum((min(done_by_line[key], qty) * total / qty).quantize(CENT, rounding=ROUND_HALF_UP)
               for key, (qty, total) in lines.items())
    percent = None
    if work_plan:
        complete = all(done_by_line[key] >= qty for key, (qty, _) in lines.items())
        percent = 100 if complete else min(99, int((done * 100 / work_plan).quantize(Decimal(1), rounding=ROUND_HALF_UP)))
    source = 'partial' if unmatched else 'confirmed'
    return dict(result, source=source, done=float(done), percent=percent)


def attach_summaries(cur, projects, actors):
    visible = {(p['companyId'], p['id']): p for p in projects
               if actors.get(p['companyId'], {}).get('role') in SUMMARY_ROLES}
    if not visible:
        return
    def fetch(sql, params):
        cur.execute(sql, params)
        return cur.fetchall()
    calculate_visible_projects(fetch, visible)
    for (company_id, _), project in visible.items():
        if actors[company_id].get('role') in ('главный_инженер','технадзор','стройконтроль','прораб') and 'estimateSummary' in project:
            summary = project['estimateSummary']
            project['estimateSummary'] = {k: summary[k] for k in ('source', 'percent') if k in summary}


def calculate_visible_projects(fetch, visible):
    """Share the same scope, plan and journal calculation with restricted readers."""
    if not visible:
        return
    # One snapshot and a paired company/project scope, including for multi-company requests.
    companies, ids = zip(*visible)
    rows = fetch(f"""SELECT * FROM (
        WITH visible AS (SELECT * FROM unnest(%s::int[],%s::int[]) AS scope(company_id,project_id))
        SELECT e.company_id,e.project_id,e.id AS estimate_id,
               COALESCE(NULLIF(e.work_package,''),'Основная') AS package,e.sections_json::text AS sections,
               NULL::text AS line_key,NULL::numeric AS quantity
          FROM visible v JOIN estimates e ON e.company_id=v.company_id AND e.project_id=v.project_id
         WHERE e.status='Активная' AND COALESCE(e.smeta_type,'Заказчик')='Заказчик'
           AND NOT COALESCE(e.is_template,false)
        UNION ALL
        SELECT p.company_id,p.id,wj.estimate_id,NULL,NULL,wj.estimate_item_key,wj.quantity::numeric
          FROM work_journal wj {work_journal_project_join_sql()}
          JOIN visible v ON v.company_id=p.company_id AND v.project_id=p.id
         WHERE wj.status='Подтверждено' AND wj.unexpected_work_id IS NULL
        ) AS project_data""", (list(companies), list(ids)))
    estimates, entries = defaultdict(list), defaultdict(list)
    for row in rows:
        key = (row.get('company_id'), row.get('project_id'))
        if key in visible:
            (estimates if row.get('package') else entries)[key].append(row)
    for key, active in estimates.items():
        try:
            result = summarize(visible[key], active, entries[key], fetch)
        except (ValueError, TypeError, AttributeError, InvalidOperation):
            # One damaged historical import must not hide the other projects.
            result = {'source': 'invalid', 'plan': None, 'done': None, 'percent': None, 'budget': None}
        if result:
            visible[key]['estimateSummary'] = result


def attach_signed_totals(cur, projects, actors, context):
    """Mirror the finance-only project view in one grouped query, with no name guessing."""
    if (context or {}).get('mode') != 'company':
        return
    cid = context.get('companyId') or context.get('company_id')
    if actors.get(cid, {}).get('role') not in {'директор', 'бухгалтер'}:
        return
    visible = {p['id']: p for p in projects if p['companyId'] == cid}
    if not visible:
        return
    from .signed_acts import signed_act_rows

    def fetch(sql, params):
        cur.execute(sql, params)
        return cur.fetchall()

    rows, params = signed_act_rows(fetch, cid)
    cur.execute(f"""
        WITH unique_names AS (
            SELECT btrim(name) AS name, min(id) AS id
              FROM projects WHERE company_id=%s AND btrim(name)<>''
             GROUP BY btrim(name) HAVING count(*)=1
        )
        SELECT p.id, count(a.id) AS number, coalesce(sum(a.amount),0) AS closed,
               count(a.id) FILTER (WHERE a.amount IS NULL) AS missing
          FROM unique_names p
          LEFT JOIN ({rows}) a ON a.project=p.name AND (a.project_id IS NULL OR a.project_id=p.id)
         WHERE p.id=ANY(%s)
         GROUP BY p.id""", (cid, *params, list(visible)))
    for p in visible.values():
        p['signedActSummary'] = None
    for row in cur.fetchall():
        if row.get('id') in visible and not row.get('missing') and row.get('number') is not None:
            closed = Decimal(str(row['closed']))
            if closed.is_finite():
                visible[row['id']]['signedActSummary'] = {'count': row['number'], 'total': float(closed)}
