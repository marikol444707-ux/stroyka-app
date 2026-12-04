"""Remember a text assignment that was bound to one company login.

Manual contract origins stay reserved for brigades without an account.
A named assignment keeps its own receipt so a lost response can be
acknowledged without issuing the work again.
"""
from fastapi import HTTPException


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS linked_assignment_commands (
    company_id INTEGER NOT NULL REFERENCES companies(id),
    request_id UUID NOT NULL,
    command_hash TEXT NOT NULL CHECK (command_hash ~ '^[0-9a-f]{64}$'),
    contract_id INTEGER NOT NULL REFERENCES brigade_contracts(id),
    project_id INTEGER NOT NULL REFERENCES projects(id),
    contractor_id INTEGER NOT NULL REFERENCES users(id),
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (company_id, request_id)
);
CREATE OR REPLACE FUNCTION guard_linked_assignment_command() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Linked assignment command is immutable';
    END IF;
    PERFORM 1 FROM brigade_contracts bc
        JOIN projects p ON p.id=bc.project_id AND p.company_id=bc.company_id
        WHERE bc.id=NEW.contract_id AND bc.company_id=NEW.company_id
          AND bc.project_id=NEW.project_id AND p.company_id=NEW.company_id
          AND bc.contractor_id=NEW.contractor_id AND bc.contractor_id IS NOT NULL
        FOR UPDATE OF bc;
    IF NOT FOUND THEN RAISE EXCEPTION 'Linked assignment scope is unverified'; END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS linked_assignment_command_guard ON linked_assignment_commands;
CREATE TRIGGER linked_assignment_command_guard
    BEFORE INSERT OR UPDATE OR DELETE ON linked_assignment_commands
    FOR EACH ROW EXECUTE FUNCTION guard_linked_assignment_command();
"""


def _row(row, index, name):
    if row is None:
        return None
    if isinstance(row, dict):
        return row[name]
    return row[index]


def find_linked_assignment(cur, company_id, project_id, work_package, request_id, command_hash):
    """Return the contract already saved for this exact command, if any.

    The caller holds the manual-command advisory lock, so a parallel retry
    cannot insert a second receipt for the same request.
    """
    cur.execute('''SELECT c.contract_id,c.command_hash,bc.project_id,
            COALESCE(NULLIF(bc.work_package,''),'Основная') AS package,
            bc.contractor_id,bc.status,c.contractor_id AS recorded_contractor
        FROM linked_assignment_commands c
        JOIN brigade_contracts bc ON bc.id=c.contract_id
        WHERE c.company_id=%s AND c.request_id=%s AND bc.company_id=c.company_id
        FOR UPDATE OF bc''', (company_id, request_id))
    row = cur.fetchone()
    if not row:
        return None
    contract_id = _row(row, 0, 'contract_id')
    recorded_hash = _row(row, 1, 'command_hash')
    recorded_project = _row(row, 2, 'project_id')
    package = _row(row, 3, 'package')
    contractor_id = _row(row, 4, 'contractor_id')
    status = _row(row, 5, 'status')
    recorded_contractor = _row(row, 6, 'recorded_contractor')
    if (recorded_hash != command_hash or recorded_project != project_id or package != work_package
            or contractor_id is None or contractor_id != recorded_contractor
            or status in ('Подписан', 'Аннулирован', 'Удалён', 'Удален')):
        raise HTTPException(409, 'Предыдущая команда создания бригады отличается. Обновите список договоров')
    return contract_id, contractor_id


def record_linked_assignment(cur, contract_id, company_id, project_id, contractor_id, request_id, command_hash, actor_id):
    cur.execute('''INSERT INTO linked_assignment_commands
        (company_id,request_id,command_hash,contract_id,project_id,contractor_id,created_by)
        VALUES(%s,%s,%s,%s,%s,%s,%s)''',
        (company_id, request_id, command_hash, contract_id, project_id, contractor_id, actor_id))
