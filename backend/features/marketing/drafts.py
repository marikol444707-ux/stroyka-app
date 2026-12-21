"""Private drafts only. No public media route, publication or model calls."""
import base64
import binascii
import io
import os
from contextlib import closing
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Request, Response
from PIL import Image, ImageOps
from psycopg2.extras import Json, RealDictCursor

LIMITS = dict(name=95, title=60, description=115, button=26, conditions=65, advertiser=70)
TOPICS = frozenset("""
    extra_projects extra_users jev_procurement overview tasks estimates supply stock journal
    acts ks finance staff crm analytics partners ai audit storage partner
""".split())


def editor_enabled():
    return os.getenv('MARKETING_EDITOR_ENABLED') == '1'


def _scope(user, request, response):
    if not editor_enabled():
        raise HTTPException(404, 'Редактор отключён')
    author = user.get('id')
    company = user.get('companyId', user.get('company_id'))
    # Platform staff without a tenant have a private workspace of their own.
    # A client-selected company header can never grant access to that workspace.
    selected = request.headers.get('X-Company-Id')
    if (type(author) is not int or author <= 0
            or (company is not None and (type(company) is not int or company <= 0))
            or user.get('company_id', company) != company
            or (selected is not None and (company is None or str(company) != selected))):
        raise HTTPException(403, 'Откройте кабинет платформы без подмены компании')
    response.headers['Cache-Control'] = 'private, no-store'
    return author, company


def _picture(value, logo, *, generated=False):
    if value == '':
        return ''
    if not isinstance(value, str) or len(value) > (7000000 if generated else 140000 if logo else 650000):
        raise HTTPException(422, 'Уменьшите изображение')
    prefix, _, encoded = value.partition(',')
    formats = {'data:image/png;base64': 'PNG', 'data:image/jpeg;base64': 'JPEG',
               'data:image/webp;base64': 'WEBP'}
    try:
        if prefix not in formats:
            raise ValueError
        raw = base64.b64decode(encoded, validate=True)
        with Image.open(io.BytesIO(raw), formats=[formats[prefix]]) as image:
            if max(image.size) > 2048 or image.width * image.height > 2400000 or getattr(image, 'is_animated', False):
                raise ValueError
            if generated and image.size != (1024, 1024):
                raise ValueError
            image = ImageOps.exif_transpose(image).convert('RGBA' if logo else 'RGB')
            image.thumbnail((240, 240) if logo else (1200, 900))
            image.info.clear()
            buffer = io.BytesIO()
            image.save(buffer, format='PNG' if logo else 'JPEG', quality=85)
            if generated and buffer.tell() > 480000:
                image.thumbnail((640, 640))
                buffer = io.BytesIO()
                image.save(buffer, format='JPEG', quality=76)
    except (ValueError, TypeError, binascii.Error, SyntaxError, OSError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, 'Выберите корректное фото или логотип без анимации') from exc
    result = ('data:image/png;base64,' if logo else 'data:image/jpeg;base64,')
    result += base64.b64encode(buffer.getvalue()).decode('ascii')
    if len(result) > (140000 if logo else 650000):
        raise HTTPException(422, 'Уменьшите размер изображения')
    return result


def _validate(data):
    keys = set(LIMITS) | {'theme', 'topic', 'photo', 'logo'}
    if not isinstance(data, dict) or set(data) != keys:
        raise HTTPException(422, 'Проверьте поля черновика')
    if (not isinstance(data['topic'], str) or data['topic'] not in TOPICS
            or data['theme'] not in ('pine', 'clay', 'blue')):
        raise HTTPException(422, 'Выберите тему и оформление')
    result = dict(data)
    for key, limit in LIMITS.items():
        value = result[key]
        if (not isinstance(value, str) or len(value) > limit
                or any(ord(ch) < 32 and ch != '\n' for ch in value)):
            raise HTTPException(422, 'Проверьте длину и символы в тексте')
        result[key] = value.strip()
    if not result['name']:
        raise HTTPException(422, 'Назовите черновик')
    if result['topic'] != 'partner' and result['advertiser']:
        raise HTTPException(422, 'Рекламодатель указывается только для партнёрского баннера')
    return result


def _read(cur, scope, draft_id, version=None):
    cur.execute("""
        SELECT draft_id AS id, version, content, saved_at AS "savedAt"
        FROM marketing_draft_versions
        WHERE author_id=%s AND company_id IS NOT DISTINCT FROM %s AND draft_id=%s
          AND (%s::integer IS NULL OR version=%s)
        ORDER BY version DESC LIMIT 1
    """, (*scope, str(draft_id), version, version))
    return cur.fetchone()


def register_marketing(app, deps, roles, audit):
    from .partners import register_partners, enabled as partners_enabled
    from .generation import register_generation
    from .yandex import settings
    register_generation(app, deps, roles, audit)
    register_partners(app, deps, audit)
    require_roles, get_db = deps['require_roles'], deps['get_db']

    @app.get('/system/marketing/drafts')
    def drafts(request: Request, response: Response, offset: int = Query(0, ge=0, le=1000000),
               current_user: dict = Depends(require_roles(*roles))):
        scope = _scope(current_user, request, response)
        with closing(get_db()) as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("""
                SELECT * FROM (
                    SELECT DISTINCT ON (draft_id) draft_id AS id, version,
                           content->>'name' AS name, saved_at AS "savedAt",
                           coalesce(content->>'photo','')<>'' AS "hasPhoto",
                           coalesce(content->>'logo','')<>'' AS "hasLogo"
                    FROM marketing_draft_versions
                    WHERE author_id=%s AND company_id IS NOT DISTINCT FROM %s
                    ORDER BY draft_id, version DESC
                ) latest ORDER BY "savedAt" DESC, id LIMIT 26 OFFSET %s
            """, (*scope, offset))
            rows = cur.fetchall()
            return {'items': rows[:25], 'more': len(rows) > 25, 'aiAvailable': bool(settings(scope)),
                    'partnersEnabled': partners_enabled(current_user, request)}

    @app.get('/system/marketing/drafts/{draft_id}')
    def read(draft_id: UUID, request: Request, response: Response,
             version: int | None = Query(None, ge=1, le=2147483647),
             current_user: dict = Depends(require_roles(*roles))):
        scope = _scope(current_user, request, response)
        with closing(get_db()) as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            item = _read(cur, scope, draft_id, version)
            if not item:
                raise HTTPException(404, 'Черновик не найден')
            return item

    @app.put('/system/marketing/drafts/{draft_id}')
    def save(draft_id: UUID, data: dict, request: Request, response: Response,
             current_user: dict = Depends(require_roles(*roles))):
        scope = _scope(current_user, request, response)
        version = data.get('version')
        if (set(data) != {'version', 'content'} or type(version) is not int
                or not 0 <= version < 2147483647):
            raise HTTPException(422, 'Проверьте версию черновика')
        content = _validate(data['content'])
        with closing(get_db()) as conn:
            conn.autocommit = False
            with conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
                latest = _read(cur, scope, draft_id)
                if not latest and version:
                    raise HTTPException(404, 'Черновик не найден')
                if latest and latest['version'] != version:
                    raise HTTPException(409, 'Есть более новая версия. Сохраните копию или загрузите её.')
                for key in ('photo', 'logo'):
                    if not latest or latest['content'][key] != content[key]:
                        content[key] = _picture(content[key], key == 'logo')
                if latest and latest['content'] == content:
                    return latest
                # Two editors may see the same head. Only one can insert its successor.
                cur.execute("""
                    INSERT INTO marketing_draft_versions
                        (author_id, company_id, draft_id, version, content)
                    VALUES (%s, %s, %s, %s, %s)
                    ON CONFLICT (draft_id, version) DO NOTHING
                    RETURNING draft_id AS id, version, content, saved_at AS "savedAt"
                """, (*scope, str(draft_id), version + 1, Json(content)))
                saved = cur.fetchone()
                if not saved:
                    raise HTTPException(409, 'Версия занята. Сохраните копию или загрузите изменения.')
                if latest and latest['content'].get('topic') == 'partner':
                    from .partners import emergency_stop
                    emergency_stop(cur, scope[0], str(draft_id))
                audit(cur, current_user, 'marketing_draft_saved', 'marketing_draft',
                      company_id=scope[1], details={'draftId': str(draft_id), 'version': version + 1})
                return saved
