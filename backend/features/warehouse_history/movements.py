"""Warehouse writes used during the gradual rollout of project ownership."""
from psycopg2.extensions import cursor as PgCursor


def has_project_column(cur, table):
    if not isinstance(cur, PgCursor):
        return True
    with cur.connection.cursor(cursor_factory=PgCursor) as meta:
        meta.execute("""SELECT EXISTS (SELECT 1 FROM pg_attribute
                          WHERE attrelid=%s::regclass AND attname='project_id'
                            AND NOT attisdropped)""", (table,))
        return bool(meta.fetchone()[0])


def insert_movement(cur, *, company_id, project_id, material, movement_type, quantity,
                    unit, date, project, issued_by, work_package, date_time, issued_to=None,
                    source_type=None, source_id=None, source_invoice_id=None,
                    source_invoice_line_index=None, returning_id=False):
    # Column names are fixed by this function, never taken from the request.
    fields = {}
    if has_project_column(cur, "warehouse_history"):
        fields["project_id"] = project_id
    fields.update(material=material, type=movement_type, quantity=quantity, unit=unit,
                  date=date, project=project, issued_by=issued_by, work_package=work_package,
                  date_time=date_time)
    if issued_to is not None:
        fields["issued_to"] = issued_to
    if source_type:
        fields.update(source_type=source_type, source_id=source_id)
    if source_type in ("material_transfer", "supplier_return", "supplier_main_return", "supplier_stock_return") or (source_type in ("material_return_user", "work_material_entry") and source_invoice_id):
        fields.update(source_invoice_id=source_invoice_id, source_invoice_line_index=source_invoice_line_index)
    columns = ",".join(fields)
    placeholders = ",".join(["%s"] * len(fields))
    suffix = " RETURNING id" if returning_id else ""
    cur.execute(
        f"INSERT INTO warehouse_history (company_id,{columns}) VALUES (%s,{placeholders}){suffix}",
        (company_id, *fields.values()),
    )
