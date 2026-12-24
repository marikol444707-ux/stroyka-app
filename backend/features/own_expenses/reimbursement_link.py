"""Tie a reimbursement payment to the expense it settles.

A reimbursement pays the employee back. It is not a second object cost when
the original spend is already stored as an expense. New payments keep
own_expense_id and expense_id. Older payments are linked only when one
company, one object, one amount and the program's own payment caption agree,
or when one direct expense shares the object id, amount, date and employee.
Descriptions are never compared.
"""

from collections.abc import Mapping


def reimbursement_payment_note(description, employee_name) -> str:
    return f"Возмещение «{description}» — {employee_name}"


LINK_COLUMNS_READY_SQL = """
SELECT (
    EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='project_payments'
           AND column_name='own_expense_id'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='project_payments'
           AND column_name='expense_id'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='project_payments'
           AND column_name='company_scope_verified'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='own_expenses'
           AND column_name='company_id'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='own_expenses'
           AND column_name='project_id'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='own_expenses'
           AND column_name='company_scope_verified'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='own_expenses'
           AND column_name='linked_expense_id'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='own_expenses'
           AND column_name='linked_warehouse_invoice_id'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='expenses'
           AND column_name='company_id'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='expenses'
           AND column_name='project_id'
    )
    AND EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name='expenses'
           AND column_name='company_scope_verified'
    )
) AS ready
"""

# The caption is the one reimbursement_payment_note writes. It is not a
# search across similar wording such as "Доставка вагона" versus
# "Доставка лесов и вагона".
EXACT_NOTE_LINK_SQL = """
WITH candidates AS (
    SELECT pp.id AS payment_id,
           oe.id AS own_expense_id,
           CASE
               WHEN (
                   SELECT COUNT(*)
                     FROM expenses mirror
                    WHERE mirror.own_expense_id=oe.id
                      AND mirror.company_id=oe.company_id
                      AND mirror.company_scope_verified IS TRUE
               ) = 1
               THEN (
                   SELECT mirror.id
                     FROM expenses mirror
                    WHERE mirror.own_expense_id=oe.id
                      AND mirror.company_id=oe.company_id
                      AND mirror.company_scope_verified IS TRUE
                    LIMIT 1
               )
               ELSE NULL
           END AS mirror_expense_id,
           COUNT(*) OVER (PARTITION BY pp.id) AS own_candidates,
           COUNT(*) OVER (PARTITION BY oe.id) AS payment_candidates
      FROM project_payments pp
      JOIN own_expenses oe
        ON oe.company_id=pp.company_id
       AND oe.company_scope_verified IS TRUE
       AND pp.company_scope_verified IS TRUE
       AND oe.status='Возмещено'
       AND pp.own_expense_id IS NULL
       AND pp.company_id IS NOT NULL
       AND oe.project_id IS NOT NULL
       AND oe.amount>0
       AND pp.amount=-oe.amount
       AND BTRIM(COALESCE(oe.description,''))<>''
       AND BTRIM(COALESCE(oe.employee_name,''))<>''
       AND COALESCE(pp.note,'')=
           'Возмещение «' || oe.description || '» — ' || oe.employee_name
       AND (
           BTRIM(COALESCE(pp.project_name,''))=BTRIM(COALESCE(oe.project_name,''))
           OR EXISTS (
               SELECT 1
                 FROM projects object_row
                WHERE object_row.id=oe.project_id
                  AND object_row.company_id=pp.company_id
                  AND BTRIM(object_row.name)=BTRIM(COALESCE(pp.project_name,''))
           )
       )
     WHERE NOT EXISTS (
         SELECT 1
           FROM project_payments taken
          WHERE taken.own_expense_id=oe.id
     )
)
UPDATE project_payments pp
   SET own_expense_id=candidates.own_expense_id,
       expense_id=CASE
           WHEN candidates.mirror_expense_id IS NULL THEN pp.expense_id
           WHEN EXISTS (
               SELECT 1
                 FROM project_payments taken
                WHERE taken.expense_id=candidates.mirror_expense_id
           ) THEN pp.expense_id
           ELSE candidates.mirror_expense_id
       END
  FROM candidates
 WHERE pp.id=candidates.payment_id
   AND pp.own_expense_id IS NULL
   AND candidates.own_candidates=1
   AND candidates.payment_candidates=1
"""

# A direct expense already on the object is the cost. Point the payment at it
# only when company, object id, amount, date and employee are unique.
DIRECT_EXPENSE_RETARGET_SQL = """
WITH candidates AS (
    SELECT pp.id AS payment_id,
           direct.id AS direct_expense_id,
           COUNT(*) OVER (PARTITION BY pp.id) AS direct_candidates,
           COUNT(*) OVER (PARTITION BY direct.id) AS payment_candidates
      FROM project_payments pp
      JOIN own_expenses oe
        ON oe.id=pp.own_expense_id
       AND oe.company_id=pp.company_id
       AND oe.company_scope_verified IS TRUE
       AND pp.company_scope_verified IS TRUE
      JOIN expenses direct
        ON direct.company_id=oe.company_id
       AND direct.company_scope_verified IS TRUE
       AND direct.project_id=oe.project_id
       AND direct.project_id IS NOT NULL
       AND oe.project_id IS NOT NULL
       AND direct.own_expense_id IS NULL
       AND COALESCE(direct.source,'')<>'own_expense'
       AND direct.amount=oe.amount
       AND direct.amount>0
       AND NULLIF(BTRIM(COALESCE(direct.date::text,'')),'') IS NOT NULL
       AND BTRIM(direct.date::text)=BTRIM(COALESCE(oe.date::text,''))
       AND NULLIF(BTRIM(COALESCE(direct.added_by,'')),'') IS NOT NULL
       AND BTRIM(direct.added_by)=BTRIM(COALESCE(oe.employee_name,''))
     WHERE pp.own_expense_id IS NOT NULL
       AND oe.linked_expense_id IS NULL
       AND oe.linked_warehouse_invoice_id IS NULL
       AND (%s::int IS NULL OR pp.id=%s)
       AND (
           pp.expense_id IS NULL
           OR pp.expense_id IS NOT DISTINCT FROM oe.expense_id
           OR EXISTS (
               SELECT 1
                 FROM expenses mirror
                WHERE mirror.id=pp.expense_id
                  AND mirror.own_expense_id=oe.id
                  AND mirror.company_id=oe.company_id
           )
       )
)
UPDATE project_payments pp
   SET expense_id=candidates.direct_expense_id
  FROM candidates
 WHERE pp.id=candidates.payment_id
   AND candidates.direct_candidates=1
   AND candidates.payment_candidates=1
   AND NOT EXISTS (
       SELECT 1
         FROM project_payments taken
        WHERE taken.id<>pp.id
          AND taken.expense_id=candidates.direct_expense_id
   )
"""


def _ready(row) -> bool:
    if row is None:
        return False
    if isinstance(row, Mapping):
        return bool(row.get("ready"))
    return bool(row[0])


def apply_reimbursement_links(cur) -> bool:
    cur.execute(LINK_COLUMNS_READY_SQL)
    if not _ready(cur.fetchone()):
        return False
    cur.execute(EXACT_NOTE_LINK_SQL)
    cur.execute(DIRECT_EXPENSE_RETARGET_SQL, (None, None))
    return True


def retarget_reimbursement_payment(cur, payment_id) -> None:
    if payment_id is None:
        return
    cur.execute(DIRECT_EXPENSE_RETARGET_SQL, (payment_id, payment_id))
