"""Typed evidence belongs to a verified receipt line, separate from the waybill."""
import re

from fastapi import HTTPException
from psycopg2.extras import Json


KINDS = frozenset({"certificate", "quality_passport"})
MIME_TYPES = frozenset({"application/pdf", "image/jpeg", "image/png", "image/webp"})
QUALITY_UPLOAD_CONTEXT = "receipt-quality"
FILE_URL = re.compile(r"/tenant-files/([1-9][0-9]{0,18})/content")


def normalize_quality_documents(value):
    if not isinstance(value, list) or len(value) > 10:
        raise HTTPException(422, "Можно приложить до 10 документов качества к строке приёмки")
    documents = {}
    for item in value:
        if not isinstance(item, dict) or set(item) != {"kind", "url"}:
            raise HTTPException(422, "Укажите вид и загруженный файл документа качества")
        kind, url = item["kind"], item["url"]
        if not isinstance(kind, str) or kind not in KINDS or not isinstance(url, str):
            raise HTTPException(422, "Документ качества должен быть сертификатом или паспортом")
        match = FILE_URL.fullmatch(url)
        if not match or int(match[1]) > 9223372036854775807 or url in documents:
            raise HTTPException(422, "Приложите разные файлы из защищённого хранилища")
        documents[url] = {"kind": kind, "url": url}
    return sorted(documents.values(), key=lambda item: int(FILE_URL.fullmatch(item["url"])[1]))


def persist_quality_documents(cur, delivery_id, company_id, project_id, documents, originals):
    if any(item["url"] in originals for item in documents):
        raise HTTPException(422, "Документы качества загружаются отдельно от накладной")
    for item in documents:
        file_id = int(FILE_URL.fullmatch(item["url"])[1])
        cur.execute(
            """SELECT content_type FROM file_ownership WHERE id=%s AND company_id=%s
               AND project_id IS NOT DISTINCT FROM %s::int AND context=%s
               AND COALESCE(deletion_status,'active')='active' FOR UPDATE""",
            (file_id, company_id, project_id, QUALITY_UPLOAD_CONTEXT),
        )
        file = cur.fetchone()
        if not file or file["content_type"] not in MIME_TYPES:
            raise HTTPException(409, "Файл качества недоступен для этой приёмки. Загрузите его заново.")
        cur.execute(
            """UPDATE file_ownership SET retained_at=COALESCE(retained_at,NOW())
               WHERE id=%s AND company_id=%s""",
            (file_id, company_id),
        )
        if cur.rowcount != 1:
            raise HTTPException(409, "Не удалось закрепить документ качества")
    cur.execute(
        """UPDATE supply_deliveries SET receipt_quality_documents=%s
           WHERE id=%s AND company_id=%s AND receipt_quality_documents IS NULL""",
        (Json(documents), delivery_id, company_id),
    )
    if cur.rowcount != 1:
        raise HTTPException(409, "Документы качества уже сохранены или поставка недоступна")
