"""Internal transfers between company cash and bank accounts. Totals stay unchanged."""
import hashlib
import json
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException

from .advances import money
from .money_schema import ensure_company_money_schema

MONEY_KINDS = ('account_opening', 'transfer', 'transfer_storno')


def positive(value):
    if type(value) is not int or not 0 < value <= 2147483647:
        raise HTTPException(422, 'Выберите запись в текущей компании')
    return value


def digest_of(body):
    return hashlib.sha256(json.dumps(body, sort_keys=True, default=str).encode()).hexdigest()


def command_key(body):
    try:
        return str(UUID(str(body.get('commandId'))))
    except ValueError:
        raise HTTPException(422, 'Не указан номер операции') from None


def note_of(body):
    note = body.get('note', '')
    if not isinstance(note, str) or len(note) > 500 or not note.strip():
        raise HTTPException(422, 'Укажите основание операции до 500 символов')
    return note.strip()


def cash_state(cur, cid):
    cur.execute("SELECT to_regclass('company_cash_events') AS rel")
    row = cur.fetchone()
    rel = row['rel'] if isinstance(row, dict) else row[0]
    if not rel:
        return Decimal('0'), 0, None
    cur.execute("""SELECT id, balance FROM company_cash_events
        WHERE company_id=%s ORDER BY id DESC LIMIT 1""", (cid,))
    last = cur.fetchone()
    cur.execute("""SELECT id FROM company_cash_shifts
        WHERE company_id=%s AND closed_at IS NULL""", (cid,))
    shift = cur.fetchone()
    cash_now = last['balance'] if last else Decimal('0')
    revision = last['id'] if last else 0
    return cash_now, revision, (shift['id'] if shift else None)


def ensure_accounts(cur, cid):
    cur.execute("""INSERT INTO company_money_accounts(company_id, code, name, kind, balance, opened)
                   VALUES (%s,'cash','Касса','cash',0,FALSE),
                          (%s,'bank','Расчётный счёт','bank',0,FALSE)
                   ON CONFLICT (company_id, code) DO NOTHING""", (cid, cid))


def lock_company(cur, cid):
    cur.execute('SELECT pg_advisory_xact_lock(159001,%s)', (cid,))


def load_accounts(cur, cid, ids, lock=False):
    ordered = sorted(set(ids))
    cur.execute("""SELECT id, code, name, kind, balance, opened, opening_command_id,
                          opening_payload_hash, opening_actor_id
                     FROM company_money_accounts
                    WHERE company_id=%s AND id = ANY(%s)
                    ORDER BY id""" + (' FOR UPDATE' if lock else ''), (cid, ordered))
    rows = {row['id']: row for row in cur.fetchall()}
    if len(rows) != len(ordered):
        raise HTTPException(404, 'Счёт не найден в выбранной компании')
    return rows


def live_balance(account, cash_now):
    return cash_now if account['kind'] == 'cash' else account['balance']


def company_total(cur, cid, cash_now):
    cur.execute("""SELECT COALESCE(SUM(balance),0) AS total
                     FROM company_money_accounts
                    WHERE company_id=%s AND kind <> 'cash'""", (cid,))
    return cash_now + cur.fetchone()['total']


def money_revision(cur, cid):
    cur.execute("SELECT COALESCE(MAX(id),0) AS id FROM company_money_transfers WHERE company_id=%s", (cid,))
    return cur.fetchone()['id']


def snapshot(cur, cid):
    cur.execute("SELECT to_regclass('company_money_accounts') AS rel")
    row = cur.fetchone()
    rel = row['rel'] if isinstance(row, dict) else row[0]
    cash_now, revision, shift = cash_state(cur, cid)
    if not rel:
        return dict(accounts=[], transfers=[], companyTotal=cash_now, moneyRevision=0)
    cur.execute("""SELECT id, code, name, kind, balance, opened
                     FROM company_money_accounts WHERE company_id=%s ORDER BY id""", (cid,))
    stored = cur.fetchall()
    if not stored:
        stored = [
            dict(id=0, code='cash', name='Касса', kind='cash', balance=cash_now, opened=bool(revision)),
            dict(id=0, code='bank', name='Расчётный счёт', kind='bank', balance=Decimal('0'), opened=False),
        ]
    accounts = []
    for item in stored:
        account = dict(item)
        account['balance'] = live_balance(account, cash_now)
        accounts.append(account)
    transfers = []
    cur.execute("SELECT to_regclass('company_money_transfers') AS rel")
    row = cur.fetchone()
    if row['rel'] if isinstance(row, dict) else row[0]:
        cur.execute("""SELECT t.id, t.from_account_id AS "fromAccountId", t.to_account_id AS "toAccountId",
                              t.amount, t.from_balance AS "fromBalance", t.to_balance AS "toBalance",
                              t.company_total AS "companyTotal", t.note, t.reverses_id AS "reversesId",
                              t.actor_name AS "actorName", t.occurred_at AS "occurredAt",
                              src.name AS "fromName", dst.name AS "toName",
                              EXISTS(SELECT 1 FROM company_money_transfers s
                                      WHERE s.company_id=t.company_id AND s.reverses_id=t.id) AS reversed
                         FROM company_money_transfers t
                         JOIN company_money_accounts src
                           ON src.company_id=t.company_id AND src.id=t.from_account_id
                         JOIN company_money_accounts dst
                           ON dst.company_id=t.company_id AND dst.id=t.to_account_id
                        WHERE t.company_id=%s ORDER BY t.id DESC LIMIT 50""", (cid,))
        transfers = cur.fetchall()
    total = cash_now + sum((a['balance'] for a in accounts if a['kind'] != 'cash'), Decimal('0'))
    return dict(accounts=accounts, transfers=transfers, companyTotal=total,
                moneyRevision=money_revision(cur, cid) if transfers or stored else 0)


def find_transfer_command(cur, cid, key):
    cur.execute("""SELECT id, actor_id, payload_hash FROM company_money_transfers
                    WHERE company_id=%s AND command_id=%s""", (cid, key))
    return cur.fetchone()


def find_opening_command(cur, cid, key):
    cur.execute("""SELECT id, opening_actor_id, opening_payload_hash, balance
                     FROM company_money_accounts
                    WHERE company_id=%s AND opening_command_id=%s""", (cid, key))
    return cur.fetchone()


def require_revision(body, current, field):
    if type(body.get(field)) is not int or body[field] != current:
        raise HTTPException(409, 'Остатки изменились. Обновите журнал и сверьте суммы')


def write_cash_event(cur, actor, cid, key, digest, kind, amount, shift, note):
    cash_now, _, active = cash_state(cur, cid)
    if not active or active != shift:
        raise HTTPException(409, 'Смена закрыта или сменилась. Обновите журнал')
    if kind == 'transfer_out' and amount > cash_now:
        raise HTTPException(409, 'В кассе недостаточно денег')
    balance = cash_now - amount if kind == 'transfer_out' else cash_now + amount
    if balance >= Decimal('1000000000000'):
        raise HTTPException(422, 'Превышен допустимый остаток кассы')
    cur.execute("""INSERT INTO company_cash_events(company_id,shift_id,command_id,payload_hash,actor_id,
        actor_name,kind,amount,balance,payment_id,note)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,NULL,%s) RETURNING id""",
        (cid, shift, key, digest, actor['id'], actor.get('name') or '', kind, amount, balance, note))
    return cur.fetchone()['id'], balance


def replay_or_conflict(old, actor, digest):
    actor_id = old.get('actor_id', old.get('opening_actor_id'))
    payload = old.get('payload_hash', old.get('opening_payload_hash'))
    if actor_id != actor['id'] or payload != digest:
        raise HTTPException(409, 'Под этим номером уже проведена другая операция')
    return {'id': old['id'], 'duplicate': True}


def apply_opening(cur, actor, body):
    cid, uid = actor['companyId'], actor['id']
    amount = money(body.get('amount'))
    note_of(body)
    key = command_key(body)
    digest = digest_of(body)
    lock_company(cur, cid)
    old_transfer = find_transfer_command(cur, cid, key)
    if old_transfer:
        return replay_or_conflict(old_transfer, actor, digest)
    old = find_opening_command(cur, cid, key)
    if old:
        return replay_or_conflict(old, actor, digest)
    ensure_accounts(cur, cid)
    account_id = positive(body.get('accountId'))
    account = load_accounts(cur, cid, [account_id], lock=True)[account_id]
    if account['kind'] == 'cash':
        raise HTTPException(422, 'Остаток кассы задаётся открытием смены')
    if account['opened']:
        raise HTTPException(409, 'Начальный остаток счёта уже задан')
    _, cash_revision, _ = cash_state(cur, cid)
    require_revision(body, cash_revision, 'revision')
    require_revision(body, money_revision(cur, cid), 'moneyRevision')
    cur.execute("""UPDATE company_money_accounts
                      SET balance=%s, opened=TRUE, opening_command_id=%s,
                          opening_payload_hash=%s, opening_actor_id=%s
                    WHERE company_id=%s AND id=%s""",
                (amount, key, digest, uid, cid, account_id))
    cash_now, _, _ = cash_state(cur, cid)
    return {'id': account_id, 'accountId': account_id, 'balance': amount,
            'companyTotal': company_total(cur, cid, cash_now), 'duplicate': False}


def post_transfer(cur, actor, body, *, reverse_of=None, key=None, digest=None):
    cid, uid = actor['companyId'], actor['id']
    if reverse_of is None:
        amount = money(body.get('amount'))
        if amount <= 0:
            raise HTTPException(422, 'Сумма должна быть положительной')
        from_id = positive(body.get('fromAccountId'))
        to_id = positive(body.get('toAccountId'))
    else:
        amount = reverse_of['amount']
        from_id, to_id = reverse_of['to_account_id'], reverse_of['from_account_id']
    note = note_of(body)
    key = key or command_key(body)
    digest = digest or digest_of(body)
    lock_company(cur, cid)
    old = find_transfer_command(cur, cid, key)
    if old:
        return replay_or_conflict(old, actor, digest)
    if find_opening_command(cur, cid, key):
        raise HTTPException(409, 'Под этим номером уже проведена другая операция')
    ensure_accounts(cur, cid)
    if from_id == to_id:
        raise HTTPException(422, 'Нельзя перевести деньги на тот же счёт')
    rows = load_accounts(cur, cid, [from_id, to_id], lock=True)
    source, dest = rows[from_id], rows[to_id]
    cash_now, cash_revision, shift = cash_state(cur, cid)
    require_revision(body, cash_revision, 'revision')
    require_revision(body, money_revision(cur, cid), 'moneyRevision')
    involves_cash = source['kind'] == 'cash' or dest['kind'] == 'cash'
    if involves_cash:
        if type(body.get('shiftId')) is not int or body.get('shiftId') != shift:
            raise HTTPException(409, 'Смена закрыта или сменилась. Обновите журнал')
        cur.execute("""SELECT id FROM company_cash_shifts
                        WHERE company_id=%s AND closed_at IS NULL FOR UPDATE""", (cid,))
        if not cur.fetchone():
            raise HTTPException(409, 'Смена закрыта или сменилась. Обновите журнал')
    source_before = live_balance(source, cash_now)
    dest_before = live_balance(dest, cash_now)
    if source['kind'] != 'cash' and not source['opened']:
        raise HTTPException(409, 'Сначала задайте остаток счёта-источника')
    if dest['kind'] != 'cash' and not dest['opened']:
        raise HTTPException(409, 'Сначала задайте остаток счёта-получателя')
    if amount > source_before:
        raise HTTPException(409, 'На счёте-источнике недостаточно денег')
    total_before = company_total(cur, cid, cash_now)
    cash_event_id = None
    if source['kind'] == 'cash':
        cash_event_id, cash_now = write_cash_event(
            cur, actor, cid, key, digest, 'transfer_out', amount, shift, note)
    elif dest['kind'] == 'cash':
        cash_event_id, cash_now = write_cash_event(
            cur, actor, cid, key, digest, 'transfer_in', amount, shift, note)
    source_after = source_before - amount
    dest_after = dest_before + amount
    if source['kind'] != 'cash':
        cur.execute("""UPDATE company_money_accounts SET balance=%s
                        WHERE company_id=%s AND id=%s""", (source_after, cid, from_id))
    if dest['kind'] != 'cash':
        if dest_after >= Decimal('1000000000000'):
            raise HTTPException(422, 'Превышен допустимый остаток счёта')
        cur.execute("""UPDATE company_money_accounts SET balance=%s
                        WHERE company_id=%s AND id=%s""", (dest_after, cid, to_id))
    total_after = company_total(cur, cid, cash_now)
    if total_after != total_before:
        raise HTTPException(409, 'Внутренний перевод изменил бы общий остаток компании')
    cur.execute("""INSERT INTO company_money_transfers(company_id,command_id,payload_hash,actor_id,actor_name,
        from_account_id,to_account_id,amount,from_balance,to_balance,company_total,note,reverses_id,cash_event_id)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (cid, key, digest, uid, actor.get('name') or '', from_id, to_id, amount,
         source_after, dest_after, total_after, note, reverse_of['id'] if reverse_of else None, cash_event_id))
    return {'id': cur.fetchone()['id'], 'fromAccountId': from_id, 'toAccountId': to_id, 'amount': amount,
            'fromBalance': source_after, 'toBalance': dest_after, 'companyTotal': total_after,
            'duplicate': False}


def apply_storno(cur, actor, body):
    cid = actor['companyId']
    key = command_key(body)
    digest = digest_of(body)
    note_of(body)
    lock_company(cur, cid)
    old = find_transfer_command(cur, cid, key)
    if old:
        return replay_or_conflict(old, actor, digest)
    transfer_id = positive(body.get('transferId'))
    cur.execute("""SELECT * FROM company_money_transfers
                    WHERE company_id=%s AND id=%s FOR UPDATE""", (cid, transfer_id))
    original = cur.fetchone()
    if not original:
        raise HTTPException(404, 'Перевод не найден в выбранной компании')
    if original['reverses_id'] is not None:
        raise HTTPException(409, 'Сторно нельзя отменить повторным сторно')
    cur.execute("""SELECT id FROM company_money_transfers
                    WHERE company_id=%s AND reverses_id=%s""", (cid, transfer_id))
    if cur.fetchone():
        raise HTTPException(409, 'Перевод уже сторнирован')
    return post_transfer(cur, actor, body, reverse_of=original, key=key, digest=digest)


def apply_money(cur, actor, body):
    ensure_company_money_schema(cur)
    action = body.get('kind')
    if action == 'account_opening':
        return apply_opening(cur, actor, body)
    if action == 'transfer':
        amount = body.get('amount')
        if amount in (0, '0', '0.0', '0.00', None) or (isinstance(amount, str) and amount.strip() in ('', '0', '0,00')):
            raise HTTPException(422, 'Сумма должна быть положительной')
        try:
            if money(amount) <= 0:
                raise HTTPException(422, 'Сумма должна быть положительной')
        except HTTPException as exc:
            if exc.status_code == 400:
                raise HTTPException(422, 'Сумма должна быть положительной') from None
            raise
        amount = money(body.get('amount'))
        if amount <= 0:
            raise HTTPException(422, 'Сумма должна быть положительной')
        return post_transfer(cur, actor, body)
    if action == 'transfer_storno':
        return apply_storno(cur, actor, body)
    raise HTTPException(422, 'Выберите кассовую операцию')
