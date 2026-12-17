"""Saby EDI JSON-RPC. Never sign, route, approve or send documents."""
import base64
import json
import os
import re
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

from fastapi import HTTPException

ORIGIN = 'https://online.sbis.ru'
LIMIT = 10 * 1024 * 1024
INCOMING = ('ДокОтгрВх', 'ДоговорДок')
ALLOWED = {'СБИС.СписокДокументов', 'СБИС.ПрочитатьДокумент', 'СБИС.ЗаписатьДокумент'}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def identity(inn, kpp=''):
    inn, kpp = str(inn or '').strip(), str(kpp or '').strip()
    if re.fullmatch('[0-9]{12}', inn):
        return {'СвФЛ': {'ИНН': inn}}
    if re.fullmatch('[0-9]{10}', inn) and re.fullmatch('[0-9]{9}', kpp):
        return {'СвЮЛ': {'ИНН': inn, 'КПП': kpp}}
    raise HTTPException(409, 'Проверьте ИНН и КПП организации в реквизитах')


def credentials(company_id, owner):
    # A configured app is pinned to one local tenant and exact tax identity.
    prefix = f'SABY_{company_id}_'
    def read(key):
        return os.environ.get(prefix + key, '').strip()
    keys = {key: read(key.upper()) for key in ('app_client_id', 'app_secret', 'secret_key')}
    if not all(keys.values()) or not owner:
        return None
    try:
        if identity(read('INN'), read('KPP')) == owner:
            return keys
    except HTTPException:
        pass
    return None


def unavailable():
    return HTTPException(502, 'Нет подтверждения от СБИС. Проверьте подключение и доступ к ЭДО')


def transport(url, data=None, token=None, limit=4*1024*1024):
    # Never follow a file redirect or send credentials to a URL supplied by the browser.
    try:
        parts = urlsplit(url)
        if parts.scheme != 'https' or parts.netloc != 'online.sbis.ru' or parts.fragment:
            raise ValueError()
        headers = {'Accept-Encoding': 'identity'}
        payload = None
        if data is not None:
            payload = json.dumps(data, ensure_ascii=False).encode()
            headers['Content-Type'] = 'application/json; charset=utf-8'
        if token:
            headers['X-SBISAccessToken'] = token
        req = Request(url, data=payload, headers=headers)
        with build_opener(NoRedirect()).open(req, timeout=20) as res:
            content = res.read(limit+1)
            if res.status != 200 or not content or len(content) > limit:
                raise ValueError()
            if data is None:
                if res.headers.get_content_type() in ('text/html', 'application/json'):
                    raise ValueError()
                return content
            obj = json.loads(content)
            if not isinstance(obj, dict):
                raise ValueError()
            return obj
    except Exception:
        # Remote exceptions can contain signed download URLs or authentication details.
        raise unavailable() from None


class Saby:
    def __init__(self, keys):
        if not keys:
            raise HTTPException(409, 'Не настроено подключение СБИС для выбранной компании')
        auth = transport(ORIGIN+'/oauth/service/', keys)
        self.token = auth.get('token') or auth.get('access_token')
        if not isinstance(self.token, str) or not self.token:
            raise unavailable()

    def call(self, method, params):
        if method not in ALLOWED:
            raise ValueError('Unsupported EDI operation')
        result = transport(ORIGIN+'/service/?srv=1', {
            'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params
        }, self.token)
        if result.get('error') or not isinstance(result.get('result'), dict):
            raise unavailable()
        return result['result']

    def incoming(self, owner, kind, start, end, position):
        nav = {'РазмерСтраницы': '25'}
        if position:
            nav['Позиция'] = position
        return self.call('СБИС.СписокДокументов', {'Фильтр': {
            'Тип': kind, 'Направление': 'Входящий', 'НашаОрганизация': owner,
            'ДатаС': start.strftime('%d.%m.%Y'), 'ДатаПо': end.strftime('%d.%m.%Y'), 'Навигация': nav,
        }})

    def read(self, remote):
        return self.call('СБИС.ПрочитатьДокумент', {'Документ': {'Идентификатор': remote}})

    def download(self, file):
        return transport(file.get('Ссылка') or '', token=self.token, limit=LIMIT)

    def draft(self, record, owner, customer, data, marker):
        doc = {'Тип': 'ДоговорДок' if record['kind']=='Договор' else 'ДокОтгрИсх',
               'НашаОрганизация': owner, 'Контрагент': customer, 'Номер': record['number'],
               'Дата': record['doc_date'], 'Примечание': marker,
               'Вложение': [{'Файл': {'Имя': record['filename'],
                                       'ДвоичныеДанные': base64.b64encode(data).decode('ascii')}}]}
        if record['amount']:
            doc['Сумма'] = record['amount']
        return self.call('СБИС.ЗаписатьДокумент', {'Документ': doc})
