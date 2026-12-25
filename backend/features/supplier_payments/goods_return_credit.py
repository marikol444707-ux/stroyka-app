"""Bind the existing noncash adjustment to one actual supplier handover."""
from fastapi import HTTPException
from psycopg2 import DatabaseError
from psycopg2.extras import RealDictCursor

from .engine import execute_in_transaction
from .goods_return_settlement import assert_credit_allowed, record_credit
from .mixed_payments import validate_dispatch
from ..warehouse_receipts.goods_returns import document, require_schema


def confirm_locked(cur, deps, authorize, user, company, row, key, number, day):
    identity = row['id']
    actor = deps['authorize_write'](cur, user['id'], company, row['project'], row['work_package'])
    if actor['role'] not in ('директор', 'бухгалтер'):
        raise HTTPException(403, 'Подтвердить корректировку может директор или бухгалтер')
    if day < row['handed_on']:
        raise HTTPException(400, 'Корректировка не может быть раньше передачи поставщику')
    assert_credit_allowed(cur, company, 'delivery', identity)
    command = dict(requestId=key, documentKind='invoice', documentId=row['supplier_invoice_id'],
                   kind='credit', amount=str(row['amount']), paidAt=day.isoformat(),
                   reason=f"Корректировка № {number} по возврату #{identity}, акт № {row['document_number']}")

    def link(cursor, operation):
        if operation['supplier_id'] != row['supplier_id'] or operation['project_payment_id'] is not None:
            raise HTTPException(409, 'Поставщик или вид корректировки изменился')
        cursor.execute("""SELECT 1 FROM supplier_goods_return_credits c
            JOIN supplier_goods_returns t ON t.id=c.return_id AND t.company_id=c.company_id
            WHERE c.company_id=%s AND (c.return_id=%s OR
                (t.supplier_invoice_id=%s AND c.document_number=%s))
              AND NOT EXISTS (SELECT 1 FROM supplier_payment_operations rev
                  WHERE rev.company_id=c.company_id AND rev.reverses_id=c.operation_id)""",
            (company, identity, row['supplier_invoice_id'], number))
        if cursor.fetchone():
            raise HTTPException(409, 'Возврат или документ корректировки уже учтён')
        cursor.execute("""INSERT INTO supplier_goods_return_credits
            (operation_id,company_id,return_id,document_number) VALUES(%s,%s,%s,%s)""",
            (operation['id'], company, identity, number))

    result = execute_in_transaction(cur, authorize, user['id'], company, command,
                                    validate_new=validate_dispatch, before_impacts=link)
    cur.execute("""SELECT 1 FROM supplier_goods_return_credits c
        WHERE company_id=%s AND return_id=%s AND operation_id=%s AND document_number=%s
          AND NOT EXISTS (SELECT 1 FROM supplier_payment_operations rev
            WHERE rev.company_id=c.company_id AND rev.reverses_id=c.operation_id)""",
        (company, identity, result['operationId'], number))
    if not cur.fetchone():
        raise HTTPException(409, 'Проверьте связь с возвратом и сторно корректировки')
    record_credit(cur, company, 'delivery', identity, actor['id'], key, number, day,
                  result.get('operationId'))
    return result


def confirm(deps, authorize, user, company, identity, data):
    key, number, day = document(data)
    conn = deps['get_db']()
    try:
        conn.autocommit = False
        with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("SET LOCAL lock_timeout='5s'")
            # Serialize the note check and recording with the payment engine, including reversals.
            cur.execute('SELECT pg_advisory_xact_lock(%s,%s)', (1735289201, company))
            require_schema(cur)
            cur.execute("""SELECT t.*,p.name AS project,d.work_package
                FROM supplier_goods_returns t
                JOIN projects p ON p.company_id=t.company_id AND p.id=t.project_id
                JOIN supply_deliveries d ON d.id=t.delivery_id AND d.company_id=t.company_id
                    AND d.project_id=p.id AND d.project=p.name AND d.supplier_id=t.supplier_id
                    AND d.source_supplier_invoice_id=t.supplier_invoice_id
                WHERE t.company_id=%s AND t.id=%s FOR UPDATE OF t""", (company, identity))
            row = cur.fetchone()
            if not row:
                raise HTTPException(404, 'Возврат не найден')
            return confirm_locked(cur, deps, authorize, user, company, row, key, number, day)
    except DatabaseError as error:
        if error.pgcode in ('23514', '23505', '55P03', '40P01'):
            raise HTTPException(409, 'Проверьте корректировки и остатки по счёту') from None
        raise HTTPException(503, 'Результат не подтверждён. Обновите возвраты перед повтором') from None
    finally:
        conn.close()
