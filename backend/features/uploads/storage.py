"""Upload and S3 storage helpers moved verbatim from backend/main.py.

main.py re-exports these names so existing callers keep working.
"""

from ..input_validation import internal_error
import datetime as dt
import hashlib
import hmac
import mimetypes
import os
import urllib.parse
import urllib.request
import uuid

from fastapi import HTTPException, UploadFile

UPLOAD_DIR = "uploads"

STORAGE_BACKEND = os.getenv("STORAGE_BACKEND", "local").strip().lower()
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES", str(50 * 1024 * 1024)))
S3_ENDPOINT_URL = (os.getenv("S3_ENDPOINT_URL") or os.getenv("S3_ENDPOINT") or "").rstrip("/")
S3_BUCKET = os.getenv("S3_BUCKET", "").strip()
S3_REGION = os.getenv("S3_REGION", "ru-central1").strip() or "ru-central1"
S3_ACCESS_KEY_ID = (os.getenv("S3_ACCESS_KEY_ID") or os.getenv("AWS_ACCESS_KEY_ID") or "").strip()
S3_SECRET_ACCESS_KEY = (os.getenv("S3_SECRET_ACCESS_KEY") or os.getenv("AWS_SECRET_ACCESS_KEY") or "").strip()
S3_PUBLIC_URL = os.getenv("S3_PUBLIC_URL", "").rstrip("/")
S3_LEGACY_PUBLIC_URLS = tuple(
    value.strip().rstrip("/")
    for value in os.getenv("S3_LEGACY_PUBLIC_URLS", "").split(",")
    if value.strip()
)
S3_PREFIX = os.getenv("S3_PREFIX", "uploads").strip("/")
S3_LEGACY_PREFIXES = tuple(
    value.strip().strip("/")
    for value in os.getenv("S3_LEGACY_PREFIXES", "").split(",")
    if value.strip().strip("/")
)
S3_ACL = os.getenv("S3_ACL", "public-read").strip()

def _s3_enabled() -> bool:
    return STORAGE_BACKEND == "s3" and not _s3_missing_config_keys()

def _s3_missing_config_keys() -> list[str]:
    if STORAGE_BACKEND != "s3":
        return []
    required = [
        ("S3_ENDPOINT_URL", S3_ENDPOINT_URL),
        ("S3_BUCKET", S3_BUCKET),
        ("S3_ACCESS_KEY_ID", S3_ACCESS_KEY_ID),
        ("S3_SECRET_ACCESS_KEY", S3_SECRET_ACCESS_KEY),
    ]
    return [name for name, value in required if not value]

def _s3_signing_key(secret: str, date_stamp: str, region: str) -> bytes:
    k_date = hmac.new(("AWS4" + secret).encode("utf-8"), date_stamp.encode("utf-8"), hashlib.sha256).digest()
    k_region = hmac.new(k_date, region.encode("utf-8"), hashlib.sha256).digest()
    k_service = hmac.new(k_region, b"s3", hashlib.sha256).digest()
    return hmac.new(k_service, b"aws4_request", hashlib.sha256).digest()

def _s3_object_url(key: str) -> str:
    quoted_key = urllib.parse.quote(key, safe="/")
    if S3_PUBLIC_URL:
        return S3_PUBLIC_URL + "/" + quoted_key
    return S3_ENDPOINT_URL + "/" + urllib.parse.quote(S3_BUCKET, safe="") + "/" + quoted_key

def _s3_allowed_object_urls(key: str) -> tuple[str, ...]:
    quoted_key = urllib.parse.quote(key, safe="/")
    urls = [_s3_object_url(key)]
    urls.extend(public_base + "/" + quoted_key for public_base in S3_LEGACY_PUBLIC_URLS)
    return tuple(dict.fromkeys(urls))

def _s3_put_object(key: str, content: bytes, content_type: str, acl=None) -> str:
    quoted_bucket = urllib.parse.quote(S3_BUCKET, safe="")
    quoted_key = urllib.parse.quote(key, safe="/")
    url = S3_ENDPOINT_URL + "/" + quoted_bucket + "/" + quoted_key
    parsed = urllib.parse.urlparse(url)
    payload_hash = hashlib.sha256(content).hexdigest()
    now = dt.datetime.utcnow()
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")
    headers = {
        "host": parsed.netloc,
        "content-type": content_type,
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
    }
    object_acl = S3_ACL if acl is None else str(acl or "").strip()
    if object_acl:
        headers["x-amz-acl"] = object_acl
    signed_header_names = sorted(headers.keys())
    canonical_headers = "".join(f"{name}:{headers[name]}\n" for name in signed_header_names)
    signed_headers = ";".join(signed_header_names)
    canonical_request = "\n".join([
        "PUT",
        parsed.path or "/",
        "",
        canonical_headers,
        signed_headers,
        payload_hash,
    ])
    credential_scope = f"{date_stamp}/{S3_REGION}/s3/aws4_request"
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_date,
        credential_scope,
        hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
    ])
    signature = hmac.new(_s3_signing_key(S3_SECRET_ACCESS_KEY, date_stamp, S3_REGION), string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
    headers["Authorization"] = (
        "AWS4-HMAC-SHA256 "
        f"Credential={S3_ACCESS_KEY_ID}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, "
        f"Signature={signature}"
    )
    req = urllib.request.Request(url, data=content, headers=headers, method="PUT")
    with urllib.request.urlopen(req, timeout=30):
        pass
    return _s3_object_url(key)

def _safe_upload_ext(filename: str) -> str:
    ext = os.path.splitext(filename or "")[1].lower()
    if not ext or len(ext) > 16:
        return ""
    safe = "".join(ch for ch in ext if ch.isalnum() or ch == ".")
    return safe if safe.startswith(".") else ""

def _upload_content_type(filename: str, provided: str = "") -> str:
    return provided or mimetypes.guess_type(filename or "")[0] or "application/octet-stream"

def _safe_storage_segment(value: str, fallback: str) -> str:
    raw = str(value or "").strip().replace("\\", " ").replace("/", " ")
    if not raw:
        return fallback
    out = []
    prev_dash = False
    for ch in raw:
        if ch.isalnum() or ch in ("-", "_", "."):
            out.append(ch)
            prev_dash = False
        else:
            if not prev_dash:
                out.append("-")
                prev_dash = True
    segment = "".join(out).strip("-.")[:80]
    return segment or fallback

def save_upload_bytes(
    content: bytes,
    original_name: str,
    project_name: str = "",
    context: str = "",
    content_type: str = "",
    storage_acl=None,
) -> dict:
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Файл слишком большой")
    original_name = original_name or "file"
    ext = _safe_upload_ext(original_name)
    filename = str(uuid.uuid4()) + ext
    content_type = _upload_content_type(original_name, content_type or "")
    project_segment = _safe_storage_segment(project_name, "_common")
    context_segment = _safe_storage_segment(context, "general")
    today = dt.datetime.utcnow().strftime("%Y/%m/%d")
    if _s3_enabled():
        key = "/".join(x for x in [S3_PREFIX, project_segment, context_segment, today, filename] if x)
        try:
            url = _s3_put_object(key, content, content_type, acl=storage_acl)
        except Exception as e:
            raise HTTPException(status_code=502, detail=internal_error(e))
        return {"url": url, "storage": "s3", "key": key, "project": project_segment, "context": context_segment, "filename": original_name}
    rel_parts = [project_segment, context_segment, *today.split("/"), filename]
    rel_path = os.path.join(*rel_parts)
    filepath = os.path.join(UPLOAD_DIR, rel_path)
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    with open(filepath, "wb") as f:
        f.write(content)
    return {
        "url": "/uploads/" + urllib.parse.quote("/".join(rel_parts), safe="/"),
        "storage": "local",
        "project": project_segment,
        "context": context_segment,
        "filename": original_name,
    }

def save_upload_file(file: UploadFile, project_name: str = "", context: str = "") -> dict:
    original_name = file.filename or "file"
    content = file.file.read(MAX_UPLOAD_BYTES + 1)
    if not content:
        raise HTTPException(status_code=400, detail="Файл пуст. Выберите другой файл и повторите загрузку.")
    return save_upload_bytes(content, original_name, project_name, context, file.content_type or "")
