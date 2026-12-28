"""Admission for explicitly confirmed standalone documents inside their writer."""
from fastapi import HTTPException
from .resolver import resolve_receipt
from .document_lock import lock_physical_document
from .originals import retain_originals
from .inventory_document import DUPLICATE_INVENTORY_ACT_MESSAGE


def require_standalone_receipt(cur, data, user, headers, deps):
    if data.get('physicalReceiptConfirmed') is not True or data.get('newDocumentConfirmed') is not True:
        raise HTTPException(400, 'Для приёмки подтвердите количество. Откройте «Принять товар» → «Вручную» и нажмите «Подтвердить приёмку». Черновик не проведён.')
    document = data.get('receiptDocument')
    if not isinstance(document, dict):
        raise HTTPException(400, 'Сначала проверьте оригинал накладной')
    if document.get('documentType') not in ('waybill', 'delivery_note', 'upd', 'inventory_act'):
        raise HTTPException(409, 'Для приёмки требуется накладная или УПД, счёт на оплату не подтверждает поставку')
    # Recheck edited header/lines rather than a stale successful OCR preview.
    document = {**document,
                'waybillNumber': data.get('number'), 'waybillDate': data.get('date'),
                'supplierInn': data.get('supplierInn') or document.get('supplierInn'),
                'lines': [{'materialName': item.get('name'), 'unit': item.get('unit'),
                           'quantity': item.get('quantity')} for item in data.get('items', [])]}
    lock_physical_document(cur, data.get('companyId'), document)
    target_project = data.get('project') or (data.get('location') if data.get('location') != 'Основной склад' else '') or ''
    urls = data.get('originalUrls') or []
    manual_quantity = data.get('manualQuantityConfirmed') is True
    if document.get('documentType') != 'inventory_act':
        if urls:
            retain_originals(cur, urls, data.get('companyId'), target_project=target_project)
        elif not manual_quantity:
            raise HTTPException(400, 'Загрузите оригинал или откройте «Принять товар» → «Вручную» и подтвердите количество. Черновик не проведён.')
    preview = resolve_receipt(cur, {**data, 'document': document,
        'originalUrls': data.get('originalUrls'), 'companyId': data.get('companyId'),
        'project': data.get('project') or (data.get('location') if data.get('location') != 'Основной склад' else '') or '',
        'projectId': data.get('projectId')}, user, headers, deps)
    if (document.get('documentType') == 'inventory_act'
            and preview.get('status') == 'review'
            and preview.get('reason') == DUPLICATE_INVENTORY_ACT_MESSAGE):
        raise HTTPException(409, DUPLICATE_INVENTORY_ACT_MESSAGE)
    if preview.get('status') != 'no_match' or preview.get('requiresWaybill'):
        raise HTTPException(409, 'Документ связан с поставкой или требует сверки. Вернитесь к проверке оригинала')
    if document.get('documentType') == 'inventory_act':
        # The existing explicit manual quantity flow creates an internal stock
        # act, not a supplier document. The resolver has already validated
        # the director-only policy, main warehouse, lines and unique act.
        # An attached original must still be retained; missing/malformed
        # original metadata is not interpreted as an explicit empty list.
        if not (manual_quantity and data.get('originalUrls') == []):
            retain_originals(cur, data.get('originalUrls'), data.get('companyId'), target_project=target_project)
    return {**preview, 'originalUrls': list(dict.fromkeys(urls))}
