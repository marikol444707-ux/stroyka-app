"""Journal authors use user ids. Settlement ledgers use company staff ids."""


def journal_staff_id_sql(table="work_journal"):
    if table not in {"work_journal", "wj"}:
        raise ValueError("Unknown journal alias")
    # Multiple roles can point at a single staff card. Never match an ambiguous
    # assignment by display name or fall back to an unrelated numeric user id.
    # Older, staff-only entries predate company memberships.
    return f"""(SELECT CASE
        WHEN COUNT(link.staff_id)=0 AND (
            SELECT COUNT(DISTINCT historical.staff_id)
            FROM user_company_roles historical
            WHERE historical.company_id={table}.company_id
              AND historical.user_id={table}.master_id
              AND historical.staff_id IS NOT NULL
        )=1 THEN (
            SELECT MIN(historical.staff_id)
            FROM user_company_roles historical
            WHERE historical.company_id={table}.company_id
              AND historical.user_id={table}.master_id
              AND historical.staff_id IS NOT NULL
        )
        WHEN COUNT(*)=0 AND NOT EXISTS (
            SELECT 1 FROM user_company_roles assigned
             WHERE assigned.company_id={table}.company_id
               AND assigned.staff_id={table}.master_id
               AND COALESCE(assigned.active, TRUE) IS TRUE
        ) AND NOT EXISTS (
            SELECT 1 FROM user_company_roles historical_membership
             WHERE historical_membership.company_id={table}.company_id
               AND historical_membership.user_id={table}.master_id
        ) THEN {table}.master_id
        WHEN COUNT(*)>0 AND COUNT(link.staff_id)=0 AND (
            SELECT COUNT(*) FROM staff candidate
            JOIN users performer ON performer.id={table}.master_id
            WHERE candidate.company_id={table}.company_id
              AND COALESCE(candidate.company_scope_verified, TRUE) IS TRUE
              AND NULLIF(LOWER(BTRIM(candidate.email_work)), '') IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM user_company_roles occupied
                   WHERE occupied.company_id=candidate.company_id
                     AND occupied.staff_id=candidate.id
                     AND COALESCE(occupied.active, TRUE) IS TRUE
                     AND occupied.user_id <> {table}.master_id
              )
              AND NULLIF(LOWER(BTRIM(performer.email)), '') = LOWER(BTRIM(candidate.email_work))
        )=1 THEN (
            SELECT MIN(candidate.id) FROM staff candidate
            JOIN users performer ON performer.id={table}.master_id
            WHERE candidate.company_id={table}.company_id
              AND COALESCE(candidate.company_scope_verified, TRUE) IS TRUE
              AND NULLIF(LOWER(BTRIM(candidate.email_work)), '') IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM user_company_roles occupied
                   WHERE occupied.company_id=candidate.company_id
                     AND occupied.staff_id=candidate.id
                     AND COALESCE(occupied.active, TRUE) IS TRUE
                     AND occupied.user_id <> {table}.master_id
              )
              AND NULLIF(LOWER(BTRIM(performer.email)), '') = LOWER(BTRIM(candidate.email_work))
        )
        WHEN COUNT(*)>0 AND COUNT(link.staff_id)=0 AND (
            SELECT COUNT(*) FROM staff candidate
            JOIN users performer ON performer.id={table}.master_id
            WHERE candidate.company_id={table}.company_id
              AND COALESCE(candidate.company_scope_verified, TRUE) IS TRUE
              AND COALESCE(candidate.status, 'Активен')='Активен'
              AND LOWER(BTRIM(COALESCE(candidate.name, ''))) = LOWER(BTRIM(COALESCE(performer.name, '')))
              AND LOWER(BTRIM(COALESCE(candidate.role, ''))) = LOWER(BTRIM(COALESCE(performer.role, '')))
              AND NULLIF(LOWER(BTRIM(COALESCE(performer.email, ''))), '') IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM user_company_roles occupied
                   WHERE occupied.company_id=candidate.company_id
                     AND occupied.staff_id=candidate.id
                     AND COALESCE(occupied.active, TRUE) IS TRUE
              )
        )=1 THEN (
            SELECT MIN(candidate.id) FROM staff candidate
            JOIN users performer ON performer.id={table}.master_id
            WHERE candidate.company_id={table}.company_id
              AND COALESCE(candidate.company_scope_verified, TRUE) IS TRUE
              AND COALESCE(candidate.status, 'Активен')='Активен'
              AND LOWER(BTRIM(COALESCE(candidate.name, ''))) = LOWER(BTRIM(COALESCE(performer.name, '')))
              AND LOWER(BTRIM(COALESCE(candidate.role, ''))) = LOWER(BTRIM(COALESCE(performer.role, '')))
              AND NULLIF(LOWER(BTRIM(COALESCE(performer.email, ''))), '') IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM user_company_roles occupied
                   WHERE occupied.company_id=candidate.company_id
                     AND occupied.staff_id=candidate.id
                     AND COALESCE(occupied.active, TRUE) IS TRUE
              )
        )
        WHEN COUNT(DISTINCT link.staff_id)=1 THEN MIN(link.staff_id)
        END FROM user_company_roles link
        WHERE link.company_id={table}.company_id AND link.user_id={table}.master_id
          AND COALESCE(link.active, TRUE) IS TRUE)"""


def linked_journal_staff_id_sql(table="work_journal"):
    """Return only an explicit company membership -> staff-card link."""
    if table not in {"work_journal", "wj"}:
        raise ValueError("Unknown journal alias")
    return f"""(SELECT CASE
        WHEN COUNT(DISTINCT link.staff_id)=1 THEN MIN(link.staff_id)
        -- Preserve legacy rows where the journal used the staff id directly
        -- and the company has no membership row for that account at all.
        WHEN COUNT(*)=0 AND NOT EXISTS (
            SELECT 1 FROM user_company_roles assigned
             WHERE assigned.company_id={table}.company_id
               AND assigned.staff_id={table}.master_id
               AND COALESCE(assigned.active, TRUE) IS TRUE
        ) AND NOT EXISTS (
            SELECT 1 FROM user_company_roles historical
             WHERE historical.company_id={table}.company_id
               AND historical.user_id={table}.master_id
        ) THEN {table}.master_id
        END
        FROM user_company_roles link
        WHERE link.company_id={table}.company_id
          AND link.user_id={table}.master_id
          AND link.staff_id IS NOT NULL)"""


def journal_period_date_sql(table="work_journal"):
    if table not in {"work_journal", "wj"}:
        raise ValueError("Unknown journal alias")
    # Some legacy PostgreSQL fixtures predate confirmed_at. Read optional
    # columns through the row JSON so the shared query remains compatible;
    # timestamps are converted to the company business date, while date-only
    # confirmations use the journal date fallback.
    confirmed = f"(to_jsonb({table})->>'confirmed_at')"
    journal_date = f"(to_jsonb({table})->>'date')"
    return f"""COALESCE(
        CASE
            WHEN {confirmed} ~ '^[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}[T ]'
                 AND (
                     {journal_date} !~ '^[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}'
                     OR ABS(
                         ({confirmed}::timestamptz AT TIME ZONE 'Europe/Moscow')::date
                         - {journal_date}::date
                     ) <= 1
                 )
                THEN ({confirmed}::timestamptz AT TIME ZONE 'Europe/Moscow')::date
            -- Date-only confirmedAt values are already business dates; use the
            -- journal date fallback below. Only timestamps need timezone conversion.
        END,
        CASE
            WHEN {journal_date} ~ '^[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}'
                THEN {journal_date}::date
        END
    )"""
