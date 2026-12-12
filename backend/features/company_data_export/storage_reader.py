"""Read one file that the export already proved belongs to the company."""
import urllib.parse
from pathlib import Path

from fastapi import HTTPException


def read_local_upload(file_url, upload_dir):
    url = str(file_url or "")
    if not url.startswith("/uploads/"):
        return None, "файл без ключа S3 и без локальной копии"
    relative = urllib.parse.unquote(url[len("/uploads/"):])
    parts = Path(relative).parts
    if not relative or relative.startswith("/") or ".." in parts or not parts:
        return None, "небезопасный путь файла"
    root = Path(upload_dir).resolve()
    path = (root / relative).resolve()
    if path != root and root not in path.parents:
        return None, "небезопасный путь файла"
    if not path.is_file():
        return None, "локальный файл не найден"
    return path.read_bytes(), None


def read_owned_file(row, company_id):
    owner = (row or {}).get("company_id")
    try:
        if int(owner) != int(company_id):
            return None, "файл другой компании пропущен"
    except (TypeError, ValueError):
        return None, "файл другой компании пропущен"
    storage_key = str((row or {}).get("storage_key") or "").strip()
    if storage_key:
        return _read_s3(storage_key)
    try:
        from backend.features.uploads.storage import UPLOAD_DIR
    except ModuleNotFoundError:
        from features.uploads.storage import UPLOAD_DIR
    return read_local_upload((row or {}).get("file_url"), UPLOAD_DIR)


def _read_s3(storage_key):
    try:
        from backend.features.document_access.storage import open_s3_object
        from backend.features.uploads.storage import (
            MAX_UPLOAD_BYTES,
            S3_ACCESS_KEY_ID,
            S3_BUCKET,
            S3_ENDPOINT_URL,
            S3_REGION,
            S3_SECRET_ACCESS_KEY,
            _s3_enabled,
        )
    except ModuleNotFoundError:
        from features.document_access.storage import open_s3_object
        from features.uploads.storage import (
            MAX_UPLOAD_BYTES,
            S3_ACCESS_KEY_ID,
            S3_BUCKET,
            S3_ENDPOINT_URL,
            S3_REGION,
            S3_SECRET_ACCESS_KEY,
            _s3_enabled,
        )
    if not _s3_enabled():
        return None, "S3 не настроен"
    try:
        response, length = open_s3_object(
            key=storage_key,
            endpoint_url=S3_ENDPOINT_URL,
            bucket=S3_BUCKET,
            region=S3_REGION,
            access_key=S3_ACCESS_KEY_ID,
            secret_key=S3_SECRET_ACCESS_KEY,
            max_bytes=MAX_UPLOAD_BYTES,
        )
    except HTTPException as exc:
        return None, str(exc.detail or "не удалось прочитать файл в S3")
    try:
        content = response.read(int(length) + 1)
    finally:
        response.close()
    if len(content) != int(length):
        return None, "S3 вернул неполный файл"
    return content, None
