"""Separately priced service periods. The invoice is the immutable grant source."""
from contextlib import closing
from datetime import date
from calendar import monthrange
from decimal import Decimal

import psycopg2.extras
from fastapi import Depends, HTTPException

from .payment_commands import money, optional_date
from .tariffs import AI_MODULE_CODE, AI_MODULE_MONTHLY_FEE, STARTER_PLAN


CATALOG = {
    "jev_procurement": ("Поиск заказов JEV", "подключение", 1),
    "extra_projects": ("Дополнительные объекты", "объект", 1000),
    "extra_users": ("Дополнительные сотрудники", "место", 1000),
    AI_MODULE_CODE: ("12 ИИ-помощников", "подключение", 1),
}
PREFIX = "MOD-"


def line_items(raw, amount):
    if not isinstance(raw, list) or not 1 <= len(raw) <= len(CATALOG):
        raise HTTPException(422, "Выберите услуги")
    lines = []
    seen = set()
    total = Decimal(0)
    for item in raw:
        code = item.get("code") if isinstance(item, dict) else None
        if not isinstance(code, str) or code not in CATALOG or code in seen:
            raise HTTPException(422, "Неизвестная или повторная услуга")
        seen.add(code)
        name, _, maximum = CATALOG[code]
        quantity = item.get("quantity")
        if type(quantity) is not int or not 1 <= quantity <= maximum:
            raise HTTPException(422, "Проверьте количество для услуги «" + name + "»")
        price = money(item.get("price"))
        subtotal = money(price * quantity)
        total += subtotal
        lines.append(dict(code=code, name=name, quantity=quantity, price=str(price), amount=str(subtotal)))
    if total != money(amount):
        raise HTTPException(422, "Итог счёта не совпадает с суммой позиций")
    return lines


def ai_module_period_fee(start, end):
    """Fixed monthly price for complete calendar months, inclusive endpoints."""
    first, last = date.fromisoformat(str(start)), date.fromisoformat(str(end))
    months = (last.year - first.year) * 12 + last.month - first.month + 1
    if first.day != 1 or last.day != monthrange(last.year,last.month)[1] or not 1 <= months <= 12:
        raise HTTPException(422, "Для 12 ИИ-помощников выберите от 1 до 12 полных календарных месяцев")
    return money(Decimal(AI_MODULE_MONTHLY_FEE) * months)


def ai_module_paid(cur, company_id):
    cur.execute("""SELECT EXISTS (
        SELECT 1 FROM platform_billing_documents d
        JOIN companies c ON c.id=d.company_id AND c.platform_account_id=d.platform_account_id
        WHERE d.company_id=%s AND d.status='closed' AND d.module_payment_id IS NOT NULL
          AND CURRENT_DATE BETWEEN d.period_start AND d.period_end
          AND d.module_lines @> '[{"code":"ai_assistants_12","quantity":1}]'
    ) AS paid""", (company_id,))
    row = cur.fetchone()
    return bool(row and (row.get("paid") if isinstance(row, dict) else row[0]))


def register_module_catalog(app, deps, roles):
    @app.get("/system/companies/{company_id}/module-catalog")
    def module_catalog(company_id: int, current_user: dict = Depends(deps["require_roles"](*roles))):
        with closing(deps["get_db"]()) as conn, conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            company = _company(cur, company_id)
            cur.execute("""SELECT id, number, module_lines AS lines, amount, status,
                               period_start AS start, period_end AS finish,
                               CASE WHEN module_payment_id IS NULL THEN 'pending'
                                    WHEN period_start>CURRENT_DATE THEN 'scheduled'
                                    WHEN period_end<CURRENT_DATE THEN 'expired' ELSE 'paid' END AS state
                           FROM platform_billing_documents
                           WHERE company_id=%s AND platform_account_id=%s
                             AND module_lines IS NOT NULL AND status<>'cancelled'
                           ORDER BY period_end DESC, id DESC""", (company_id, company['platform_account_id']))
            invoices = [dict(row) for row in cur.fetchall()]
            cur.execute("""SELECT enabled,settings FROM platform_company_features
                           WHERE company_id=%s AND feature_code='jev_procurement'""",(company_id,))
            feature = cur.fetchone()
            company['legacy_jev'] = feature and feature['enabled'] and not (feature['settings'] or {}).get('invoiceManaged')
            return {"companyId": company_id, "invoices": invoices, "products": [
                dict(code=k, name=v[0], unit=v[1], maximum=v[2], unavailable=_unavailable(company,k),
                     **({"monthlyFee": AI_MODULE_MONTHLY_FEE, "calendarMonths": True, "vatLabel":"Без НДС"} if k == AI_MODULE_CODE else {}))
                for k, v in CATALOG.items()]}


def _company(cur, company_id, lock=False):
    cur.execute("""SELECT id,platform_account_id,active,is_demo,max_users,max_projects,plan
                   FROM companies WHERE id=%s""" + (" FOR UPDATE" if lock else ""), (company_id,))
    company = cur.fetchone()
    if not company:
        raise HTTPException(404, "Компания не найдена")
    if company['id'] == 1 or company['is_demo'] or not company['platform_account_id']:
        raise HTTPException(409, "Платные подключения доступны только клиентским организациям")
    return company


def _unavailable(company, code):
    if not company['active']:
        return "Компания отключена"
    if code == AI_MODULE_CODE and company.get("plan") != STARTER_PLAN:
        return "Дополнение доступно для нового тарифа «Старт»; в Бизнес/Профи ИИ включён в тариф"
    if code == 'jev_procurement' and company.get('legacy_jev'):
        return "Уже подключено без ограничения срока"
    key = {"extra_users":"max_users", "extra_projects":"max_projects"}.get(code)
    if key and (company[key] or 0) <= 0:
        return "Уже без ограничений"
    return ""


def prepare(cur, data, company_id, account_id, amount, actor):
    if "module_lines" in data:
        raise HTTPException(422, "Укажите услуги в moduleLines")
    if "moduleLines" not in data:
        if str(data.get('number') or '').strip().upper().startswith(PREFIX):
            raise HTTPException(422, "Номер с префиксом MOD- зарезервирован для услуг")
        return None
    if actor.get('role') not in ('system_owner', 'platform_admin'):
        raise HTTPException(403, "Условия подключения задаёт владелец или администратор платформы")
    if (data.get('documentType', data.get('document_type', 'invoice')) != 'invoice'
            or data.get('status') != 'issued' or data.get('currency', 'RUB') != 'RUB'
            or data.get('number') or data.get('fileUrl') or data.get('file_url')):
        raise HTTPException(422, "Для услуг нужен отдельный выставленный счёт в рублях")
    start, end = optional_date(data.get('periodStart')), optional_date(data.get('periodEnd'))
    if not start or not end or end < start or end < date.today().isoformat():
        raise HTTPException(422, "Укажите действующий или будущий период подключения")
    lines = line_items(data['moduleLines'], amount)
    company = _company(cur, company_id, lock=True)
    if company['platform_account_id'] != account_id:
        raise HTTPException(409, "Изменился аккаунт компании")
    for line in lines:
        reason = _unavailable(company, line['code'])
        if reason:
            raise HTTPException(409, reason)
        if line["code"] == AI_MODULE_CODE and money(line["price"]) != ai_module_period_fee(start, end):
            raise HTTPException(422, "Цена 12 ИИ-помощников должна соответствовать 3000 ₽ за календарный месяц")
    codes = [line['code'] for line in lines]
    if 'jev_procurement' in codes:
        cur.execute("""SELECT enabled, settings FROM platform_company_features
                       WHERE company_id=%s AND feature_code='jev_procurement' FOR UPDATE""", (company_id,))
        feature = cur.fetchone()
        if feature and feature['enabled'] and not (feature['settings'] or {}).get('invoiceManaged'):
            raise HTTPException(409, "JEV уже подключён без ограничения срока. Проверьте условия клиента.")
    cur.execute("""SELECT d.number FROM platform_billing_documents d
                   WHERE d.company_id=%s AND d.platform_account_id=%s AND d.module_lines IS NOT NULL
                     AND d.status<>'cancelled' AND d.period_start<=%s AND d.period_end>=%s
                     AND EXISTS (SELECT 1 FROM jsonb_array_elements(d.module_lines) item
                                 WHERE item->>'code'=ANY(%s)) LIMIT 1""",
                (company_id, account_id, end, start, codes))
    existing = cur.fetchone()
    if existing:
        raise HTTPException(409, "На этот период уже есть счёт " + existing['number'])
    return lines


def lock_manual_invoice(cur, values):
    number = values['invoiceNumber']
    if not number.upper().startswith(PREFIX):
        return None
    cur.execute("""SELECT * FROM platform_billing_documents WHERE number=%s AND company_id=%s
                   AND module_lines IS NOT NULL FOR UPDATE""", (number.upper(), values['companyId']))
    doc = cur.fetchone()
    if not doc or doc['status'] not in ('issued','payment_expected') or doc['module_payment_id']:
        raise HTTPException(409, "Проверьте организацию и статус счёта за услуги")
    if not values['paymentDate'] or values['paymentDate'] > date.today().isoformat():
        raise HTTPException(422, "Укажите дату поступления не позднее сегодняшнего дня")
    if (money(doc['amount']) != money(values['amount']) or doc['currency'] != 'RUB'
            or doc['client_contract_id'] != values['clientContractId']):
        raise HTTPException(409, "Сумма или договор не соответствуют счёту")
    for field, key in [('periodStart','period_start'),('periodEnd','period_end')]:
        if values[field] and values[field] != str(doc[key]):
            raise HTTPException(409, "Период услуги зафиксирован в счёте")
        values[field] = str(doc[key])
    values['invoiceNumber'] = doc['number']
    return doc


def settle(cur, doc_id, company_id, account_id, payment_id, actor):
    cur.execute("""UPDATE platform_billing_documents SET status='closed',module_payment_id=%s,updated_at=NOW()
                   WHERE id=%s AND company_id=%s AND platform_account_id=%s
                     AND status IN ('issued','payment_expected') AND module_payment_id IS NULL
                     AND module_lines IS NOT NULL
                   RETURNING module_lines""", (payment_id, doc_id, company_id, account_id))
    doc = cur.fetchone()
    if not doc:
        raise HTTPException(409, "Проверьте владельца и статус счёта")
    if any(line['code'] == 'jev_procurement' for line in doc['module_lines']):
        # Preserve existing search filters. Renewal must not override a manual pause.
        cur.execute("""INSERT INTO platform_company_features AS f
                       (company_id,feature_code,enabled,settings,changed_by)
                       VALUES (%s,'jev_procurement',TRUE,'{"invoiceManaged":true}',%s)
                       ON CONFLICT (company_id,feature_code) DO UPDATE SET
                         enabled=CASE WHEN f.settings @> '{"invoiceManaged":true}' THEN f.enabled ELSE TRUE END,
                         settings=f.settings || EXCLUDED.settings,changed_by=EXCLUDED.changed_by,updated_at=NOW()
                       WHERE NOT f.enabled OR f.settings @> '{"invoiceManaged":true}'
                       RETURNING company_id""", (company_id, actor.get('name') or str(actor['id'])))
        if not cur.fetchone():
            raise HTTPException(409, "JEV уже подключён бессрочно. Сверьте условия перед оплатой.")


# Alias f is always the selected company's feature row. Legacy grants keep their own switch.
JEV_AVAILABLE = """f.enabled=TRUE AND (NOT (f.settings @> '{"invoiceManaged":true}') OR EXISTS (
    SELECT 1 FROM platform_billing_documents d JOIN companies owner ON owner.id=d.company_id
    WHERE d.company_id=f.company_id AND d.platform_account_id=owner.platform_account_id
      AND d.status='closed' AND d.module_payment_id IS NOT NULL
      AND CURRENT_DATE BETWEEN d.period_start AND d.period_end
      AND d.module_lines @> '[{"code":"jev_procurement"}]'
))"""
