"""Actionable in-cabinet reminders, derived from current states across all list pages."""

MESSAGES = {
    'amount': 'Проверьте сумму и основание по акту',
    'dispute': 'Рекламодатель вернул расчёт. Проверьте причину',
    'agreed': 'Сумма согласована. Сверьте возврат и оформите акт',
    'blocked': 'Размещения приостановлены площадкой',
    'pending': 'Проверьте новую заявку',
    'late': 'Срок старта прошёл, верните заявку для изменения дат',
    'returned': 'Заявка возвращена на доработку',
    'review': 'Нужна сверка заказа',
    'close': 'Период завершён, проверьте расчёты и оформите акт',
    'cancelled': 'Заказ отменён, проверьте возврат и закрытие',
    'expired': 'Бронь истекла, проверьте расчёты',
    'price': 'Подтвердите стоимость и срок',
    'hold': 'До окончания брони нужна полная учебная оплата',
    'sign': 'Согласуйте макет после маркировки',
    'shift': 'Пропущено начало, проверьте перенос',
    'start': 'Проверьте готовность к запуску',
    'ending': 'Последний день размещения',
    'refused': 'Рекламодатель отказался, проверьте заказ',
    'version': 'Изменилась версия макета, проверьте заказ',
}


def collect(cur, where, args, owner, today):
    # 'where' comes exclusively from portal.visibility. All values are bound parameters.
    cur.execute("""
        WITH visible AS (
            SELECT id,trial_id,creative->>'title' AS title,decided_at,rejection,starts AS requested,submitted_at,
                   (SELECT m.blocked FROM marketing_moderation m
                    WHERE m.owner_id=marketing_proposals.owner_id
                      AND coalesce(m.workspace,0)=coalesce(marketing_proposals.workspace,0)
                      AND m.advertiser_id=marketing_proposals.advertiser_id
                    ORDER BY m.revision DESC LIMIT 1) AS blocked
            FROM marketing_proposals WHERE """ + where + """
        ), alerts AS (
            SELECT p.id,p.trial_id,p.title,p.submitted_at,t.ends,t.state->>'holdUntil' AS deadline,
              CASE
                WHEN p.decided_at IS NULL AND p.blocked THEN 'blocked'
                WHEN p.decided_at IS NULL AND operator THEN
                  CASE WHEN p.requested<day THEN 'late' ELSE 'pending' END
                WHEN p.rejection IS NOT NULL AND NOT operator AND p.rejection<>'Заявка отозвана'
                  AND p.decided_at>now()-interval '7 days' THEN 'returned'
                WHEN t.id IS NULL OR t.state ? 'closed' THEN NULL
                WHEN t.state->>'review' IS NOT NULL THEN 'review'
                WHEN t.state#>>'{settlementOffer,status}'='pending' THEN CASE WHEN NOT operator THEN 'amount' END
                WHEN t.state#>>'{settlementOffer,status}'='returned' THEN CASE WHEN operator THEN 'dispute' END
                WHEN t.state#>>'{settlementOffer,status}'='accepted' THEN CASE WHEN operator THEN 'agreed' END
                WHEN t.state ? 'cancelled' THEN CASE WHEN operator THEN 'cancelled' END
                WHEN t.ends<day THEN CASE WHEN operator THEN 'close' END
                WHEN (t.state->>'holdUntil')::timestamptz<=now() THEN 'expired'
                WHEN p.blocked THEN 'blocked'
                WHEN t.state#>>'{portal,refused}'='true' THEN CASE WHEN operator THEN 'refused' END
                WHEN EXISTS (SELECT 1 FROM marketing_draft_versions n WHERE n.draft_id=t.draft_id
                             AND n.version>t.version) THEN 'version'
                WHEN t.starts<day AND (t.state->>'started') IS DISTINCT FROM 'true' THEN
                  CASE WHEN operator THEN 'shift' END
                WHEN t.state#>>'{portal,priceAccepted}'='false' THEN CASE WHEN NOT operator THEN 'price' END
                WHEN NOT operator AND t.state->>'receipt' IS NOT NULL
                  AND t.state#>>'{portal,agreed}' IS DISTINCT FROM 'true' THEN 'sign'
                WHEN t.state->>'holdUntil' IS NOT NULL THEN 'hold'
                WHEN operator AND t.state->>'active'='false' THEN 'start'
                WHEN t.ends=day AND t.state->>'active'='true' THEN 'ending'
              END AS reason
            FROM visible p LEFT JOIN marketing_partner_trials t ON t.id=p.trial_id
            CROSS JOIN (SELECT %s AS operator,%s::date AS day) flags
        )
        SELECT id,trial_id,title,reason,deadline FROM alerts WHERE reason IS NOT NULL
        ORDER BY (reason='review') DESC,deadline::timestamptz NULLS LAST,ends,submitted_at DESC,id LIMIT 21
    """, (*args,owner,today))
    rows=cur.fetchall()
    items=[]
    for row in rows[:20]:
        order=owner and row['trial_id'] is not None
        items.append(dict(id=row['trial_id'] if order else row['id'],order=order,title=row['title'],
                          message=MESSAGES[row['reason']],
                          until=row['deadline'] if row['reason'] in ('price','hold','sign') else None))
    return dict(alerts=items,moreAlerts=len(rows)>20)
