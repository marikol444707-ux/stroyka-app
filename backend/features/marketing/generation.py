"""Private suggestions. Commit the reservation before the single outbound call."""
import hashlib
import json
from contextlib import closing, contextmanager
from uuid import UUID

import httpx
from fastapi import Depends, HTTPException, Request, Response
from psycopg2.extras import Json, RealDictCursor

from ..model_gateway import marketing as gateway
from ..platform_admin.company_ai import company_ai_is_enabled
from . import yandex
from .drafts import _scope

ROOT = '/system/marketing/ai'
OWNER = 'author_id=%s AND company_id IS NOT DISTINCT FROM %s'
PUBLIC = """id, kind, status, reserved_kop AS "reserveKop", estimated_kop AS "estimateKop",
            created_at AS "createdAt", result"""
INVALID = (ValueError, TypeError, KeyError, IndexError, OverflowError, RecursionError)


@contextmanager
def _transaction(get_db, scope):
    with closing(get_db()) as conn:
        conn.autocommit = False
        with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            if scope[1] is not None and not company_ai_is_enabled(cur, scope[1]):
                raise HTTPException(403, 'ИИ выключен для этой компании')
            yield cur


def _reserve(cur, scope, job, kind, fingerprint, reserve, prices):
    # One shared provider budget, including staff with no company. No network under lock.
    cur.execute("SELECT pg_advisory_xact_lock(165, 205)")
    cur.execute(f"SELECT {PUBLIC}, fingerprint FROM marketing_ai_jobs WHERE id=%s AND {OWNER}",
                (job, *scope))
    previous = cur.fetchone()
    if previous:
        if previous.pop('fingerprint') != fingerprint:
            raise HTTPException(409, 'Номер операции уже использован с другим заданием')
        return previous
    if reserve != prices.reserve(kind):
        raise HTTPException(409, 'Размер резерва изменился. Обновите условия.')
    cur.execute(f"""SELECT 1 FROM marketing_ai_jobs WHERE {OWNER}
                    AND status IN ('pending','unknown') LIMIT 1""", scope)
    if cur.fetchone():
        raise HTTPException(409, 'Проверьте предыдущую операцию перед новым запросом')
    cur.execute("""
        WITH period AS (SELECT clock_timestamp() AT TIME ZONE 'Europe/Moscow' AS local_now)
        SELECT COALESCE(sum(cost),0) AS month,
               COALESCE(sum(cost) FILTER (WHERE local_date=today),0) AS day
        FROM (
            SELECT COALESCE(estimated_kop,reserved_kop) AS cost,
                   (created_at AT TIME ZONE 'Europe/Moscow')::date AS local_date,
                   local_now::date AS today
            FROM marketing_ai_jobs CROSS JOIN period
            WHERE created_at >= date_trunc('month',local_now) AT TIME ZONE 'Europe/Moscow'
        ) AS spending
    """)
    used = cur.fetchone()
    if reserve > prices.task or reserve + used['day'] > prices.day or reserve + used['month'] > prices.month:
        raise HTTPException(429, 'Недостаточно лимита на запрос, сутки или месяц')
    cur.execute("""INSERT INTO marketing_ai_jobs
                   (id, author_id, company_id, kind, fingerprint, model, reserved_kop, status)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,'pending') ON CONFLICT DO NOTHING""",
                (job, *scope, kind, fingerprint, gateway.MODELS[kind], reserve))
    if not cur.rowcount:
        raise HTTPException(409, 'Недоступный номер операции')


def _call(kind, text, tone, prices):
    try:
        answer = gateway.generate(kind, text, tone)
        usage, cost = yandex.usage(kind, answer, prices)
    except (httpx.HTTPError, *INVALID):
        # Neither an interrupted stream nor missing usage is proof of a free request.
        return 'unknown', None, None, None
    try:
        result = yandex.validate(kind, answer)
    except (HTTPException, *INVALID):
        return 'rejected', usage, cost, None
    return 'ready', usage, cost, result


def register_generation(app, deps, roles, audit):
    require_roles, get_db = deps['require_roles'], deps['get_db']

    def access(user, request, response):
        scope = _scope(user, request, response)
        prices = yandex.settings(scope)
        if not prices:
            raise HTTPException(404, 'Генерация отключена')
        return scope, prices

    @app.get(ROOT)
    def options(request: Request, response: Response, current_user: dict = Depends(require_roles(*roles))):
        scope, prices = access(current_user, request, response)
        with _transaction(get_db, scope) as cur:
            cur.execute(f"""SELECT id, kind, status, created_at AS "createdAt"
                            FROM marketing_ai_jobs WHERE {OWNER} ORDER BY created_at DESC LIMIT 1""", scope)
            return {'last': cur.fetchone(), 'copy': prices.reserve('copy'), 'image': prices.image,
                    'task': prices.task, 'tones': yandex.TONES}

    @app.get(ROOT + '/{operation_id}')
    def status(operation_id: UUID, request: Request, response: Response,
               current_user: dict = Depends(require_roles(*roles))):
        scope, _ = access(current_user, request, response)
        with _transaction(get_db, scope) as cur:
            cur.execute(f"SELECT {PUBLIC} FROM marketing_ai_jobs WHERE id=%s AND {OWNER}",
                        (str(operation_id), *scope))
            item = cur.fetchone()
            if not item:
                raise HTTPException(404, 'Операция не найдена')
            return item

    @app.put(ROOT + '/{operation_id}')
    def suggest(operation_id: UUID, data: dict, request: Request, response: Response,
                current_user: dict = Depends(require_roles(*roles))):
        scope, prices = access(current_user, request, response)
        text = yandex.brief(data)
        kind, tone, job = data['kind'], data['tone'], str(operation_id)
        fingerprint = hashlib.sha256(json.dumps([kind, text, tone]).encode()).hexdigest()
        details = {'operationId': job, 'kind': kind, 'reserveKop': data['reserveKop']}
        with _transaction(get_db, scope) as cur:
            previous = _reserve(cur, scope, job, kind, fingerprint, data['reserveKop'], prices)
            if previous:
                return previous
            audit(cur, current_user, 'marketing_ai_reserved', 'marketing_ai',
                  company_id=scope[1], details=details)

        state, usage, cost, result = _call(kind, text, tone, prices)
        # Persist even if company consent was revoked during the request. Withhold
        # the response in that case. A failed commit leaves the original hold intact.
        with closing(get_db()) as conn:
            conn.autocommit = False
            with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(f"""UPDATE marketing_ai_jobs SET status=%s, usage=%s, estimated_kop=%s,
                                result=%s, finished_at=clock_timestamp()
                                WHERE id=%s AND {OWNER} AND status='pending' RETURNING {PUBLIC}""",
                            (state, Json(usage) if usage else None, cost,
                             Json(result) if result else None, job, *scope))
                item = cur.fetchone()
                if not item:
                    raise HTTPException(409, 'Сверьте состояние операции')
                audit(cur, current_user, 'marketing_ai_finished', 'marketing_ai',
                      company_id=scope[1], details={**details, 'status': state, 'estimateKop': cost})
                allowed = scope[1] is None or company_ai_is_enabled(cur, scope[1])
        if not allowed:
            raise HTTPException(403, 'ИИ выключен для этой компании')
        return item
