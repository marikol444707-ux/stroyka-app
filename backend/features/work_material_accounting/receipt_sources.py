"""Prove the personal part of work consumption against signed, project-owned receipts."""
from decimal import Decimal

from fastapi import HTTPException
from psycopg2.extras import RealDictCursor

from ..supply_requests.outside_delivery import checked_parts, return_options
from ..warehouse_history.clock import movement_timestamp
from ..warehouse_history.movements import insert_movement


def _options(cur, project, actor_id, name, unit, package, balance):
    # The estimate handler uses a tuple cursor. Reuse its transaction and stock lock.
    with cur.connection.cursor(cursor_factory=RealDictCursor) as reader:
        return return_options(reader, company_id=project['companyId'], project_id=project['id'],
                              project=project['name'], person_id=actor_id, name=name, unit=unit,
                              package=package, issued=balance['issued'], available=balance['available'])


def confirmed_parts(cur, project, actor_id, item, balance, parts, confirmed):
    options = _options(cur, project, actor_id, item['name'], item['unit'], item['workPackage'], balance)
    selected = checked_parts(parts, confirmed, options, item['personalQuantity'])
    numbers = {opt['invoiceId']: opt['number'] for opt in options}
    return [(amount, dict(invoiceId=invoice, number=numbers[invoice], lineIndex=0))
            for invoice, amount in selected]


def check_increase(cur, project, actor_id, entry, balance, delta):
    receipt = entry['identity_snapshot'].get('receipt')
    if not receipt:
        return
    options = _options(cur, project, actor_id, entry['material_name'], entry['unit'], entry['work_package'], balance)
    if not any(row['invoiceId'] == receipt['invoiceId'] and Decimal(row['available']) >= delta for row in options):
        raise HTTPException(409, 'Недостаточно материала по исходной накладной для исправления расхода')


def history(cur, project, entry_id, receipt, **values):
    insert_movement(cur, company_id=project['companyId'], project_id=project['id'], project=project['name'],
                    source_type='work_material_entry', source_id=entry_id, date_time=movement_timestamp(),
                    source_invoice_id=receipt['invoiceId'] if receipt else None,
                    source_invoice_line_index=receipt['lineIndex'] if receipt else None, **values)
