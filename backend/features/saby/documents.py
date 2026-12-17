"""Validate the addressed organization and pin the precise document selected for transfer."""
import hashlib
import json
import re
from contextlib import closing
from datetime import date
from decimal import Decimal
from pathlib import Path
from xml.etree import ElementTree as ET

from fastapi import HTTPException

from ..customer_contract_parties.snapshot import contract_snapshot_digest
from .client import INCOMING, LIMIT, identity

TYPES = ('Договор', 'Акт КС-2', 'Акт КС-3')
EXTENSIONS = ('.xml', '.pdf', '.jpg', '.jpeg', '.png', '.docx', '.xlsx')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def stamp(obj):
    return sha(json.dumps(obj, sort_keys=True, ensure_ascii=False).encode())


def filename(value):
    name = str(value or '').replace('\\', '/').split('/')[-1].strip()
    if not name or len(name)>240 or re.search(r'[\x00-\x1f\x7f]', name) or Path(name).suffix.lower() not in EXTENSIONS:
        raise HTTPException(422, 'Поддерживаются XML, PDF, PNG, JPEG, DOCX и XLSX')
    return name


def check_data(name, data):
    if not data or len(data)>LIMIT:
        raise HTTPException(413, 'Проверьте размер файла. Допускается до 10 МБ')
    ext = Path(name).suffix.lower()
    magic = {'.pdf': b'%PDF-', '.png': b'\x89PNG\r\n\x1a\n', '.jpg': b'\xff\xd8',
             '.jpeg': b'\xff\xd8', '.xlsx': b'PK\x03\x04', '.docx': b'PK\x03\x04'}
    if ext in magic and not data.startswith(magic[ext]):
        raise HTTPException(422, 'Содержимое файла не соответствует его типу')
    if ext == '.xml' and (b'\0' in data or b'<!DOCTYPE' in data.upper() or
                          not data.lstrip(b'\xef\xbb\xbf \r\n\t').startswith(b'<')):
        raise HTTPException(422, 'Неподдерживаемый XML')


def addressed(doc, owner):
    org = doc.get('НашаОрганизация') or {}
    return bool(owner) and all(isinstance(org.get(k), dict) and
        all(org[k].get(field)==value for field,value in props.items()) for k,props in owner.items())


def describe(doc, owner):
    if (not addressed(doc, owner) or doc.get('Направление')!='Входящий'
            or doc.get('Тип') not in INCOMING or doc.get('Удален')=='Да' or not doc.get('Идентификатор')):
        raise HTTPException(409, 'Не подтверждены адресат или направление документа')
    partner = doc.get('Контрагент') or {}
    company = partner.get('СвЮЛ') or partner.get('СвФЛ') or {}
    return dict(remoteId=doc['Идентификатор'], number=doc.get('Номер') or '', doc_date=doc.get('Дата') or '',
                amount=doc.get('Сумма') or '', kind=doc.get('Название') or doc['Тип'],
                party=' · '.join(str(company.get(k) or '') for k in ('Название','ИНН') if company.get(k)))


def attachments(doc, owner):
    summary = describe(doc, owner)
    result = []
    for item in doc.get('Вложение') or []:
        file = item.get('Файл') or {}
        if (not item.get('Идентификатор') or item.get('Удален')=='Да'
                or item.get('Служебный')=='Да' or item.get('Зашифрован')=='Да'
                or item.get('Направление')=='Исходящий' or not file.get('Ссылка')):
            continue
        try:
            name = filename(file.get('Имя'))
        except HTTPException:
            continue
        row = dict(summary, filename=name, attachment=item['Идентификатор'], version=(item.get('Редакция') or {}).get('Номер') or '')
        row['stamp'] = stamp(row)
        result.append((row,file))
    return result


def seller_xml(name, data, owner):
    if not name.lower().endswith('.xml') or len(data)>2*1024*1024:
        raise HTTPException(422, 'Для ручной загрузки выберите XML УПД до 2 МБ')
    check_data(name, data)
    try:
        # Only passive XML. Both common encodings are supported. No DTD or external references.
        text = data.decode('cp1251' if re.search(br'windows-1251|cp1251', data[:130], re.I) else 'utf-8-sig')
        parser = ET.XMLPullParser(events=('start','end'))
        depth = count = 0
        doc = None
        for offset in range(0,len(text),8192):
            parser.feed(text[offset:offset+8192])
            for event,elem in parser.read_events():
                if event=='start':
                    depth+=1
                    count+=1
                    if depth>40 or count>40000:
                        raise ValueError()
                    elem.tag=elem.tag.split('}')[-1]
                    if depth==1:
                        doc=elem
                else:
                    depth-=1
        parser.close()
        if doc is None or doc.tag!='Файл' or len(doc.findall('Документ'))!=1:
            raise ValueError()
        info=doc.find('Документ/СвСчФакт')
        buyer=info.findall('СвПокуп/ИдСв')
        if len(buyer)!=1 or len(buyer[0])!=1:
            raise ValueError()
        buyer=buyer[0][0].attrib
        recipient=identity(buyer.get('ИННЮЛ') or buyer.get('ИННФЛ'),buyer.get('КПП'))
        if not owner or recipient!=owner:
            raise HTTPException(409, 'ИНН или КПП покупателя не совпадает с выбранной компанией')
        seller=info.find('СвПрод/ИдСв')[0].attrib
        party=seller.get('ИННЮЛ') or seller.get('ИННФЛ')
        if not party or not info.get('НомерСчФ') or not info.get('ДатаСчФ'):
            raise ValueError()
        total=doc.find('Документ/ТаблСчФакт/ВсегоОпл')
        return doc.find("Документ"), dict(filename=name, kind='УПД / счёт-фактура XML', number=info.get('НомерСчФ'),
                    doc_date=info.get('ДатаСчФ'), party=' · '.join(filter(None,[seller.get('НаимОрг'),party])),
                    amount=total.get('СтТовУчНалВсего','') if total is not None else '', stamp=sha(data))
    except (ValueError, ET.ParseError, UnicodeError, AttributeError, IndexError, TypeError):
        raise HTTPException(422, 'Нужен XML продавца с реквизитами УПД или счёта-фактуры') from None


def xml_preview(name, data, owner):
    return seller_xml(name, data, owner)[1]


def outgoing(row, owner):
    snap = row['party_snapshot_json'] or {}
    source = snap.get('source') or {}
    customer = snap.get('customer') or {}
    executor = snap.get('executor') or {}
    kind = row['doc_type']
    detail = snap.get('contract' if kind=='Договор' else 'document') or {}
    if (kind not in TYPES or row['party_snapshot_hash']!=contract_snapshot_digest(snap)
            or (snap.get('project') or {}).get('id')!=row['project_id']
            or executor.get('companyId')!=row['company_id']
            or not row['client_id'] or row['client_id']!=customer.get('clientId')
            or row['customer_client_id']!=row['client_id']
            or not source.get('fileId') or source.get('fileUrl')!=row['scan_url']
            or row['scan_url']!=f"/tenant-files/{source['fileId']}/content"
            or detail.get('documentType')!=kind or not detail.get('date')
            or (kind!='Договор' and (detail.get('id')!=row['id'] or snap.get('bothSignaturesVerified') is not True))
            or identity(executor.get('inn'),executor.get('kpp'))!=owner):
        raise HTTPException(409, 'Исходный документ или реквизиты компании изменились')
    partner = identity(customer.get('inn'),customer.get('kpp'))
    record=dict(documentId=row['id'], stamp=row['party_snapshot_hash'], fileId=source['fileId'],
                kind=kind, number=detail.get('number',''), doc_date=date.fromisoformat(detail['date']).strftime('%d.%m.%Y'),
                amount=format(Decimal(detail['amount']),'.2f') if detail.get('amount') else '',
                party=customer.get('fullName','')+' · '+customer['inn'])
    return record,partner


def original(response):
    with closing(response._owned_stream) as stream:
        size=int(response.headers['content-length'])
        if not 0<size<=LIMIT:
            raise HTTPException(413, 'Размер оригинала должен быть до 10 МБ')
        data=stream.read(size+1)
        if len(data)!=size:
            raise HTTPException(409,'Не удалось прочитать оригинал полностью')
        return data
