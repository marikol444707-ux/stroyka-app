"""Avoid PostgreSQL table locks from no-op compatibility DDL on normal requests."""

from collections.abc import Mapping


DELIVERY_FIELDS = (
    "show_supplier_delivery", "delivery_window", "supplier_delivery_visibility_actor_name",
    "supplier_delivery_visibility_actor_role", "supplier_delivery_visibility_changed_at",
)

SUPPLY_COLUMNS = {
    "supply_requests": ("company_id", "project_id", "work_package", "delivery_address", "delivery_warehouse_target",
                        "requester_snapshot_json", *DELIVERY_FIELDS),
    "supplier_offers": ("company_id", "party_snapshot_json"),
    "supplier_invoices": ("company_id",),
    "supply_deliveries": ("company_id", "work_package", "delivery_warehouse_target"),
    "supply_claims": ("work_package",),
    "supply_history": ("company_id", "work_package", "request_id", "delivery_id"),
    "warehouse_invoices": ("company_id",),
    "warehouse_history": ("company_id",),
}

RECIPIENT_COLUMNS = {
    "supply_request_recipients": (
        "company_id", "request_id", "supplier_id", "target_supplier_id", "supplier_user_id",
        "supplier_group_ids", "visible_to_supplier", "problem_reason", "status",
        "email_notification_status", "email_sent_at", "max_notification_status",
        "max_outbox_id", "max_queued_at", "requested_at", "responded_at",
    ),
}

RECIPIENT_INDEXES = (
    "idx_supply_request_recipients_request_target", "idx_supply_request_recipients_company",
    "idx_supply_request_recipients_supplier", "idx_supply_request_recipients_visible",
)


def schema_ready(cur, columns, indexes=()):
    # Resolve relations using the same search path as the legacy writers.
    # Never cache across databases, migrations or transaction rollbacks.
    pairs = [(table, column) for table, names in columns.items() for column in names]
    cur.execute(
        """SELECT NOT EXISTS (
               SELECT 1 FROM unnest(%s::text[], %s::text[]) AS needed(rel, col)
                WHERE NOT EXISTS (
                    SELECT 1 FROM pg_catalog.pg_attribute a
                     WHERE a.attrelid = to_regclass(needed.rel)
                       AND a.attname = needed.col::name AND NOT a.attisdropped
                )
           ) AND NOT EXISTS (
               SELECT 1 FROM unnest(%s::text[]) AS idx(rel)
                WHERE to_regclass(idx.rel) IS NULL
           ) AS ready""",
        ([r for r, _ in pairs], [c for _, c in pairs], list(indexes)),
    )
    row = cur.fetchone()
    return (row.get("ready") if isinstance(row, Mapping) else row[0]) is True
