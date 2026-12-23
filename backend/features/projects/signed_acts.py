"""Signed face amounts. Daily work controls, payments and deductions are not acts."""


def signed_act_rows(fetch, company_id):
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
    rows = f"""SELECT id,btrim(project) AS project,NULL::integer AS project_id,
                       {total} AS amount, false AS brigade
                  FROM interim_acts WHERE company_id=%s
                   AND COALESCE(source_type,'')<>'daily_work'
                   AND status IN ('Подписан','Оплачен','Частично оплачен','Оплачен частично')"""
    params = (company_id,)
    if schema.get('ledger'):
        rows += """
             UNION ALL
                SELECT a.act_id,btrim(p.name),p.id,a.gross_amount,true
                  FROM work_contract_acts a
                  JOIN work_contract_act_signatures s ON s.company_id=a.company_id AND s.act_id=a.act_id
                  JOIN brigade_contracts b ON b.company_id=a.company_id AND b.id=a.contract_id
                  JOIN projects p ON p.company_id=b.company_id AND p.id=b.project_id
                 WHERE a.company_id=%s"""
        params += (company_id,)
    return rows, params
