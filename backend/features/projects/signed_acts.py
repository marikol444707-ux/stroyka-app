"""Signed face amounts. Daily work controls, payments and deductions are not acts."""


def signed_act_rows(fetch, company_id, *, work_links=False):
    """Use the same company scope on the project card and in the director report."""
    # The settlement ledger was added separately from the original interim acts.
    # Persisted, signed work remains in reports even if the entry UI is disabled.
    meta = fetch("""SELECT to_regclass('public.work_contract_acts') IS NOT NULL AS ledger,
            EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.interim_acts'::regclass
              AND attname='total_amount_money' AND NOT attisdropped) AS exact_money""", ())
    schema = meta[0] if meta else {}
    total = 'round(total_amount::numeric,2)'
    if schema.get('exact_money'):
        total = f'COALESCE(total_amount_money,{total})'
    details = """,period_start::text,period_end::text,work_journal_ids::text AS work_ids,
                  work_package,status""" if work_links else ""
    rows = f"""SELECT id,btrim(project) AS project,NULL::integer AS project_id,
                       {total} AS amount, false AS brigade{details}
                  FROM interim_acts WHERE company_id=%s
                   AND COALESCE(source_type,'')<>'daily_work'
                   AND status IN ('Подписан','Оплачен','Частично оплачен','Оплачен частично')"""
    params = (company_id,)
    if schema.get('ledger'):
        details = """,a.snapshot->>'periodFrom',a.snapshot->>'periodTo',
                      (SELECT json_agg(i.journal_id ORDER BY i.journal_id)::text
                         FROM work_contract_act_items i
                        WHERE i.company_id=a.company_id AND i.act_id=a.act_id),
                      b.work_package,'Подписан'""" if work_links else ""
        rows += f"""
             UNION ALL
                SELECT a.act_id,btrim(p.name),p.id,a.gross_amount,true{details}
                  FROM work_contract_acts a
                  JOIN work_contract_act_signatures s ON s.company_id=a.company_id AND s.act_id=a.act_id
                  JOIN brigade_contracts b ON b.company_id=a.company_id AND b.id=a.contract_id
                  JOIN projects p ON p.company_id=b.company_id AND p.id=b.project_id
                 WHERE a.company_id=%s"""
        params += (company_id,)
    return rows, params


def statement_acts(cur, company_id, project_id):
    """Read just the signed amounts and journal links for one unambiguous project."""
    import json
    from fastapi import HTTPException

    def fetch(sql, params):
        cur.execute(sql, params)
        return cur.fetchall()

    rows, params = signed_act_rows(fetch, company_id, work_links=True)
    records = fetch(f"""
        SELECT a.id, a.project_id, a.brigade, a.amount, a.period_start, a.period_end,
               a.work_ids, a.work_package, a.status
          FROM ({rows}) a
          JOIN projects p ON p.company_id=%s AND p.id=%s AND btrim(p.name)=a.project
           AND (a.project_id IS NULL OR a.project_id=p.id)
         WHERE btrim(p.name)<>'' AND NOT EXISTS (
               SELECT 1 FROM projects other WHERE other.company_id=p.company_id
               AND other.id<>p.id AND btrim(other.name)=btrim(p.name))
         ORDER BY a.brigade,a.id""", (*params, company_id, project_id))
    result = []
    for row in records:
        try:
            links = json.loads(row['work_ids'] or '[]')
        except (ValueError, TypeError):
            links = []
        if row['amount'] is None:
            raise HTTPException(409, 'Проверьте сумму подписанного акта')
        result.append(dict(id=row['id'], projectId=project_id, companyId=company_id,
                           sourceType='brigade_contract' if row['brigade'] else 'interim',
                           totalAmount=row['amount'], status=row['status'],
                           periodStart=row['period_start'], periodEnd=row['period_end'],
                           workPackage=row['work_package'] or 'Основная',
                           workJournalIds=links if isinstance(links, list) else []))
    return result
