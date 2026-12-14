"""Read-only delivery evidence for the internal recipient diagnostics UI."""

from .supply_request_workflow import supply_request_approval_block_reason


def attach_recipient_delivery_diagnostics(cur, request, rows):
    reason = supply_request_approval_block_reason(request)
    for row in rows:
        # Preserve the historical account-link flag; it is not an acknowledgement.
        row['approvalComplete'] = not bool(reason)
        row['approvalBlockReason'] = reason
        has_queue_claim = bool(row.get('maxOutboxId') or row.get('maxNotificationStatus') in ('В очереди MAX', 'Отправлено MAX'))
        row['actualMaxQueueStatus'] = 'unknown' if has_queue_claim else None
        row['maxQueueEvidence'] = 'unconfirmed' if has_queue_claim else 'not_requested'
        for key in ('maxFailedAttempts', 'maxFailedAt', 'maxSentAt', 'maxQueueUpdatedAt', 'maxQueueCreatedAt'):
            row[key] = None

    recipient_ids = [row['id'] for row in rows
                     if row.get('maxOutboxId') and int(row.get('id') or 0) > 0]
    if not recipient_ids:
        return rows
    # Diagnostics must also work before MAX has ever been configured.
    cur.execute("SELECT to_regclass('public.messenger_outbox') AS table_name")
    if not (cur.fetchone() or {}).get('table_name'):
        return rows
    cur.execute("""
        SELECT r.id AS recipient_id, o.status, o.attempts, o.failed_at,
               o.sent_at, o.updated_at, o.created_at
          FROM supply_request_recipients r
          JOIN messenger_outbox o
            ON o.id=r.max_outbox_id
           AND o.company_id=r.company_id
           AND o.user_id=r.supplier_user_id
           AND o.provider='max'
           AND o.owner_scope='company'
           AND o.event_type='supplier_kp_requested'
           AND o.entity_type='supply_request'
           AND o.entity_id=r.request_id
         WHERE r.request_id=%s AND r.company_id=%s AND r.id=ANY(%s)
    """, (request['id'], request['company_id'], recipient_ids))
    evidence = {row['recipient_id']: row for row in cur.fetchall()}
    for row in rows:
        matched = evidence.get(row['id'])
        if matched:
            row['actualMaxQueueStatus'] = matched.get('status') or 'unknown'
            row['maxQueueEvidence'] = 'matched'
            # The dispatcher increments attempts on failure, not on success.
            row['maxFailedAttempts'] = matched.get('attempts')
            row['maxFailedAt'] = matched.get('failed_at')
            row['maxSentAt'] = matched.get('sent_at')
            row['maxQueueUpdatedAt'] = matched.get('updated_at')
            row['maxQueueCreatedAt'] = matched.get('created_at')
    return rows


def attach_dispatch_evidence(cur, requests):
    """One read across already authorized requests, without addresses or message bodies."""
    targets = {(r['companyId'], r['id']): r for r in requests
               if r.get('status') in ('КП запрошены', 'Утверждена') and r.get('companyId')}
    if not targets:
        return
    cur.execute("""
        SELECT r.request_id, r.company_id, r.supplier_id AS "supplierId",
               r.target_supplier_id AS "targetSupplierId", r.supplier_group_ids AS "supplierGroupIds",
               r.email_notification_status AS "emailNotificationStatus", r.email_sent_at AS "emailSentAt",
               r.max_notification_status AS "maxNotificationStatus", o.sent_at AS "maxSentAt",
               o.failed_at AS "maxFailedAt", o.status AS "actualMaxQueueStatus"
          FROM supply_request_recipients r
          JOIN supply_requests q ON q.id=r.request_id AND q.company_id=r.company_id
          LEFT JOIN messenger_outbox o
            ON o.id=r.max_outbox_id AND o.company_id=r.company_id AND o.user_id=r.supplier_user_id
           AND o.provider='max' AND o.owner_scope='company' AND o.event_type='supplier_kp_requested'
           AND o.entity_type='supply_request' AND o.entity_id=r.request_id
         WHERE r.request_id=ANY(%s) AND r.company_id=ANY(%s)
    """, ([rid for _,rid in targets], list({cid for cid,_ in targets})))
    for record in cur.fetchall():
        item = dict(record)
        target = targets.get((item.pop('company_id'), item.pop('request_id')))
        if target is not None:
            target.setdefault('dispatchEvidence', []).append(item)
