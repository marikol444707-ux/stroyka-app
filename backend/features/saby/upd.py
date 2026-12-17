"""Read-only comparison of one seller XML against current authorized project data."""
from collections import defaultdict
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP, localcontext
import re

from fastapi import HTTPException

try:
    from backend.core.shared import _norm_base_unit
except ModuleNotFoundError:
    from core.shared import _norm_base_unit
from ..ai_control.project_control import (_estimate_sections, _estimate_import_line_total_backend,
    _estimate_item_sum_backend, _estimate_material_sum_backend)
from ..estimate_material_plan.service import is_resource_adjustment, material_plan_contribution
from ..estimates.calculations import (_estimate_imported_quantity, _estimate_item_type_backend,
    _estimate_material_plan_issue_backend)
from ..warehouse_history.movements import has_project_column
from .documents import seller_xml, sha, stamp

UNITS = {'006':'м', '055':'м2', '113':'м3', '112':'л', '166':'кг', '168':'т',
         '796':'шт', '839':'компл', '778':'упак', '003':'мм', '004':'см'}
ZERO = Decimal(0)


def number(value):
    text = str(value or '').strip().replace(',', '.')
    if re.fullmatch(r'[0-9]{1,17}(?:\.[0-9]{1,11})?', text):
        return Decimal(text)
    return None


def money(value):
    return str(value.quantize(Decimal('.01'), rounding=ROUND_HALF_UP))


def title(value):
    # Keep punctuation in dimensions (e.g. 1.5 vs 15) and model identifiers.
    return ' '.join((value or '').casefold().replace('ё','е').split())


def unpack(name, data, owner):
    doc, row = seller_xml(name, data, owner)
    nodes = doc.findall('ТаблСчФакт/СведТов')
    if (not nodes or len(nodes)>1000 or len(doc.findall('ТаблСчФакт'))!=1
            or len(doc.findall('СвСчФакт'))!=1 or len(doc.findall('СвСчФакт/СвПрод'))!=1):
        raise HTTPException(422,'Для сверки нужен один УПД продавца с 1–1000 строками')
    lines = []
    total = ZERO
    complete = True
    for i, node in enumerate(nodes,1):
        extra = node.find('ДопСведТов')
        label = node.get('НаимЕдИзм') or (extra.get('НаимЕдИзм') if extra is not None else '')
        code = node.get('ОКЕИ_Тов','')
        unit = UNITS.get(code) or label or ''
        qty, price, net, gross = (number(node.get(field)) for field in
            ('КолТов','ЦенаТов','СтТовБезНДС','СтТовУчНал'))
        vat = number(node.findtext('СумНал/СумНал'))
        reason = ''
        if extra is not None and (extra.get('ПрТовРаб') or extra.get('ПрТовРабУсл')) in ('2','3','4','5'):
            reason = 'Позиция не отнесена к товарам'
        elif not node.get('НаимТов','').strip() or not unit or not qty:
            reason = 'Уточните наименование, количество или единицу'
        elif re.match(r'^\d',unit):
            reason = 'Проверьте кратность единицы в УПД'
        elif code in UNITS and label and _norm_base_unit(unit)!=_norm_base_unit(label):
            reason = 'Код ОКЕИ и единица в документе расходятся'
        elif gross is None or net is None or gross<net or (vat is not None and gross!=net+vat):
            reason = 'Проверьте сумму строки и НДС'
        if gross is None:
            complete = False
        else:
            total += gross
        lines.append(dict(index=i,name=node.get('НаимТов',''),unit=unit,quantity=qty,
                          price=price,net=net,gross=gross,tax=node.get('НалСт',''),vat=vat,reason=reason))
    denom = doc.find('СвСчФакт/ДенИзм')
    currency = (denom if denom is not None else doc.find('СвСчФакт')).get('КодОКВ','')
    return dict(row, lines=lines, currency=currency,
                balanced=complete and number(row['amount'])==total,
                correction=doc.find('СвСчФакт/ИспрСчФ') is not None)


def material_index(cur,cid,pid):
    aliases = {}
    cur.execute("SELECT to_regclass('company_material_aliases') AS registry")
    if cur.fetchone()['registry']:
        cur.execute("""SELECT alias_name,canonical_name,canonical_unit FROM company_material_aliases
                       WHERE company_id=%s AND active AND (project_id IS NULL OR project_id=%s)
                       ORDER BY project_id NULLS FIRST, id""",(cid,pid))
        for alias in cur.fetchall():
            aliases[title(alias['alias_name'])] = alias

    def key(name, unit):
        key_name, key_unit = title(name), _norm_base_unit(unit or '')
        alias = aliases.get(key_name)
        if alias and (not alias['canonical_unit'] or _norm_base_unit(alias['canonical_unit'])==key_unit):
            key_name = title(alias['canonical_name'])
        return key_name, key_unit

    cur.execute("""SELECT id,name,work_package,sections_json FROM estimates
        WHERE company_id=%s AND project_id=%s AND status='Активная' AND NOT COALESCE(is_template,false)
        AND COALESCE(smeta_type,'Заказчик') IN ('Заказчик','Материалы') ORDER BY id""",(cid,pid))
    plans = defaultdict(dict)
    for est in cur.fetchall():
        for section in _estimate_sections(est['sections_json']):
            label = section.get('name') or ''
            for item in section.get('items') or []:
                qty = _estimate_imported_quantity(item)
                part = material_plan_contribution(
                    is_material=_estimate_item_type_backend(item,label)=='material',
                    is_adjustment=is_resource_adjustment(item,imported_quantity=qty,
                        line_total=_estimate_import_line_total_backend(item)),
                    imported_quantity=qty, material_sum=_estimate_material_sum_backend(item),
                    item_sum=_estimate_item_sum_backend(item),plan_issue=_estimate_material_plan_issue_backend(item,label))
                if not part:
                    continue
                if not item.get('isImported') and re.match(r'^\d',str(item.get('unit') or '').strip()):
                    continue
                k = key(item.get('name'),item.get('unit'))
                group = plans[k].setdefault(est['id'],dict(estimateId=est['id'],estimate=est['name'],
                    package=est['work_package'] or 'Основная',name=item.get('name'),quantity=ZERO,amount=ZERO))
                group['quantity'] += Decimal(str(part[0]))
                group['amount'] += Decimal(str(part[1]))

    requests = defaultdict(list)
    if has_project_column(cur,'supply_requests'):
        cur.execute("""SELECT id,status,items_json,material_name,unit,quantity FROM supply_requests
            WHERE company_id=%s AND project_id=%s AND status NOT IN
            ('Отклонена','Отменена','Отменена с откатом','Поставлено') ORDER BY id DESC""",(cid,pid))
        for r in cur.fetchall():
            for item in _estimate_sections(r['items_json']) or [r]:
                if not isinstance(item,dict):
                    continue
                k = key(item.get('materialName') or item.get('name') or item.get('material_name'),item.get('unit') or r['unit'])
                requests[k].append(dict(id=r['id'],quantity=number(item.get('quantity')),status=r['status']))
    return key,plans,requests


def compare(report,key,plans,requests,basis):
    name_set = {k[0] for k in plans}
    qtys = defaultdict(Decimal)
    for line in report['lines']:
        if not line['reason']:
            qtys[key(line['name'],line['unit'])] += line['quantity']
    over = ZERO
    compared = 0
    for line in report['lines']:
        k = key(line['name'],line['unit'])
        candidates = list(plans.get(k,{}).values())
        line.update(requests=requests.get(k,[])[:20],matches=len(candidates))
        if line['reason']:
            continue
        if not candidates:
            line['reason'] = 'Другая единица сметы' if k[0] in name_set else 'Нет точного соответствия в смете'
        elif len(candidates)>1:
            line['reason'] = 'Несколько смет, требуется выбор'
        else:
            plan = candidates[0]
            line.update(plan=plan,aboveQuantity=qtys[k]>plan['quantity'])
            if not report['balanced'] or report['currency']!='643' or report['correction']:
                line['reason'] = 'Проверьте итог, валюту или исправление УПД'
            elif plan['amount']<=0 or plan['quantity']<=0:
                line['reason'] = 'Нет положительной сметной цены'
            else:
                per_unit = plan['amount']/plan['quantity']
                diff = Decimal(money(line[basis] - per_unit*line['quantity']))
                line.update(planPrice=money(per_unit),actualPrice=money(line[basis]/line['quantity']),delta=money(diff))
                over += max(diff,ZERO)
                compared += 1
    return dict(report,basis=basis,over=money(over),compared=compared)


def review(cur,ctx,item_id,basis,*,pending=False):
    cid,pid,_,owner = ctx
    if basis not in ('gross','net'):
        raise HTTPException(422,'Укажите базу сравнения цен')
    if pending:
        cur.execute("""SELECT filename,original,digest FROM saby_inbox WHERE company_id=%s AND owner_key=%s
                        AND id=%s""",(cid,stamp(owner),item_id))
    else:
        cur.execute("""SELECT filename,original,digest FROM saby_exchange
            WHERE company_id=%s AND project_id=%s AND id=%s AND direction='in' AND state='received'""",(cid,pid,item_id))
    row = cur.fetchone()
    if not row or sha(row['original'])!=row['digest']:
        raise HTTPException(404,'УПД недоступен')
    with localcontext() as precision:
        precision.prec = 48
        data = unpack(row['filename'],bytes(row['original']),owner)
        result = compare(data,*material_index(cur,cid,pid),basis)
    result['receipts'] = []
    if has_project_column(cur,'warehouse_invoices'):
        try:
            iso = datetime.strptime(data['doc_date'],'%d.%m.%Y').date().isoformat()
        except ValueError:
            iso = data['doc_date']
        cur.execute("""SELECT id,supplier_name AS supplier,total_with_vat AS amount FROM warehouse_invoices
            WHERE company_id=%s AND project_id=%s AND TRIM(number)=%s AND date::text IN (%s,%s)
            ORDER BY id DESC LIMIT 10""",(cid,pid,data['number'].strip(),iso,data['doc_date']))
        result['receipts'] = cur.fetchall()
    return result
