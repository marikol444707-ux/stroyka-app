"""Compute the settlement status against the amount due after retention.

Keep the identity, cash, and immutable history guards from 0115/0116.
The guard triggers run before UPDATE and override application status.
"""
from alembic import op

revision = "0142_retention_status"
down_revision = "0141_agreement_numbers"
branch_labels = None
depends_on = None

SCHEMA_SQL = """
CREATE OR REPLACE FUNCTION guard_performer_retention_act() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE credited NUMERIC;
BEGIN
 IF TG_OP='DELETE' THEN
   IF OLD.retention_amount>0 THEN RAISE EXCEPTION 'Act has guarantee retention history'; END IF;
   RETURN OLD;
 END IF;
 IF OLD.retention_amount>0 OR NEW.retention_amount>0 THEN
   IF (NEW.company_id,NEW.master_id,NEW.project,NEW.work_package,NEW.total_amount,NEW.work_journal_ids,NEW.source_type)
      IS DISTINCT FROM (OLD.company_id,OLD.master_id,OLD.project,OLD.work_package,OLD.total_amount,OLD.work_journal_ids,OLD.source_type)
      OR NEW.status='Аннулирован' OR NEW.paid_amount IS NULL
      OR NEW.paid_amount<COALESCE(OLD.paid_amount,0)
      OR NEW.retention_released<OLD.retention_released
   THEN RAISE EXCEPTION 'Act is protected by guarantee retention'; END IF;
   SELECT COALESCE(sum(amount),0) INTO credited FROM performer_advance_allocations WHERE act_id=OLD.id;
   IF NEW.paid_amount+credited+NEW.retention_amount-NEW.retention_released>NEW.total_amount
   THEN RAISE EXCEPTION 'Payment exceeds released act balance'; END IF;
   IF NEW.paid_amount+credited+NEW.retention_amount-NEW.retention_released>=NEW.total_amount THEN NEW.status:='Оплачен';
   ELSIF NEW.paid_amount+credited>0 THEN NEW.status:='Частично оплачен';
   ELSIF NEW.status='Оплачен' THEN RAISE EXCEPTION 'Unpaid guarantee is not a completed payment'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION guard_tool_deduction_act() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE tool_amount NUMERIC; gross_tool NUMERIC; advance NUMERIC;
BEGIN
 SELECT COALESCE(sum(amount-refunded),0),COALESCE(sum(amount),0)
 INTO tool_amount,gross_tool FROM tool_deduction_allocations WHERE act_id=OLD.id;
 IF gross_tool>0 THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Act has tool deduction history'; END IF;
  IF (NEW.company_id,NEW.master_id,NEW.project,NEW.work_package,NEW.total_amount,NEW.work_journal_ids,NEW.source_type)
      IS DISTINCT FROM (OLD.company_id,OLD.master_id,OLD.project,OLD.work_package,OLD.total_amount,OLD.work_journal_ids,OLD.source_type)
   OR NEW.status='Аннулирован' OR NEW.paid_amount IS NULL OR NEW.paid_amount<COALESCE(OLD.paid_amount,0)
  THEN RAISE EXCEPTION 'Act identity and cash are protected by tool deductions'; END IF;
  SELECT COALESCE(sum(amount),0) INTO advance FROM performer_advance_allocations WHERE act_id=OLD.id;
  IF NEW.paid_amount+advance+tool_amount+NEW.retention_amount-NEW.retention_released>NEW.total_amount
  THEN RAISE EXCEPTION 'Payment exceeds act balance after tool deductions'; END IF;
  IF NEW.paid_amount+advance+tool_amount+NEW.retention_amount-NEW.retention_released>=NEW.total_amount THEN NEW.status:='Оплачен';
  ELSIF NEW.paid_amount+advance+tool_amount>0 THEN NEW.status:='Частично оплачен'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DO $$ BEGIN
 IF to_regclass('public.interim_acts') IS NOT NULL AND
    to_regclass('public.tool_deduction_allocations') IS NOT NULL AND
    to_regclass('public.performer_advance_allocations') IS NOT NULL AND
    EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public'
            AND table_name='interim_acts' AND column_name='retention_amount') THEN
   UPDATE interim_acts a SET status='Оплачен'
    WHERE status='Частично оплачен' AND retention_amount>retention_released
      AND paid_amount IS NOT NULL
      AND paid_amount+retention_amount-retention_released
          + COALESCE((SELECT sum(amount) FROM performer_advance_allocations WHERE act_id=a.id),0)
          + COALESCE((SELECT sum(amount-refunded) FROM tool_deduction_allocations WHERE act_id=a.id),0)
          = total_amount;
 END IF;
END $$;
"""


def upgrade():
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("SET LOCAL statement_timeout = '60s'")
    op.execute(SCHEMA_SQL)


def downgrade():
    pass
