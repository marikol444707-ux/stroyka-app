"""Securely resolve uploaded recognition files and extract their text."""

from io import BytesIO
import os
import re
import urllib.parse
import zipfile
import xml.etree.ElementTree as ET


TENANT_FILE_RE = re.compile(r"^/tenant-files/([1-9][0-9]{0,17})/content$")
MAX_RECOGNITION_BYTES = 20 * 1024 * 1024
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff", ".gif"}
TEXT_EXTENSIONS = {".txt", ".csv", ".rtf", ".md"}


def _text(value, limit=1000):
    return str(value or "").strip()[:limit]


def tenant_file_id(file_url):
    match = TENANT_FILE_RE.fullmatch(_text(file_url, 1000))
    return int(match.group(1)) if match else None


def local_upload_path(file_url, upload_dir):
    raw = _text(file_url, 1000)
    if not raw.startswith("/uploads/") or not upload_dir:
        return ""
    if "?" in raw or "#" in raw or "\\" in raw or "\x00" in raw:
        return ""
    rel = urllib.parse.unquote(raw[len("/uploads/"):])
    parts = rel.split("/")
    if not rel or any(part in ("", ".", "..") for part in parts):
        return ""
    rel = os.path.normpath(rel).lstrip(os.sep)
    if rel.startswith(".."):
        return ""
    base = os.path.abspath(upload_dir)
    candidate = os.path.abspath(os.path.join(base, rel))
    if not candidate.startswith(base + os.sep):
        return ""
    return candidate if os.path.exists(candidate) else ""


def _read_stream(stream, max_bytes):
    chunks = []
    total = 0
    try:
        while True:
            chunk = stream.read(64 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise ValueError("file too large")
            chunks.append(chunk)
    finally:
        try:
            stream.close()
        except Exception:
            pass
    return b"".join(chunks)


def _row_value(row, key, index=None):
    if isinstance(row, dict):
        return row.get(key)
    if index is None:
        return None
    return row[index] if len(row) > index else None


def load_tenant_file_bytes(
    file_url,
    *,
    company_id,
    cursor,
    open_local_file=None,
    open_s3_object=None,
    s3_enabled=None,
    max_bytes=MAX_RECOGNITION_BYTES,
):
    file_id = tenant_file_id(file_url)
    if not file_id or not company_id or cursor is None:
        return None, "", "", "Файл недоступен в выбранной компании"
    cursor.execute(
        """SELECT id,company_id,file_url,storage_key,original_name,content_type,
                  COALESCE(deletion_status,'active') AS deletion_status
             FROM file_ownership
            WHERE id=%s AND company_id=%s""",
        (file_id, int(company_id)),
    )
    row = cursor.fetchone()
    if not row:
        return None, "", "", "Файл недоступен в выбранной компании"
    status = str(_row_value(row, "deletion_status", 6) or "active").strip().lower()
    if status != "active":
        return None, "", "", "Файл удаляется или недоступен"
    original_name = _text(_row_value(row, "original_name", 4), 255)
    content_type = _text(_row_value(row, "content_type", 5), 120)
    storage_key = _text(_row_value(row, "storage_key", 3), 500)
    stored_url = _text(_row_value(row, "file_url", 2), 1000)
    try:
        if storage_key:
            if not callable(s3_enabled) or not s3_enabled() or not callable(open_s3_object):
                return None, original_name, content_type, "Защищённое хранилище временно недоступно"
            stream, _length = open_s3_object(storage_key)
            return _read_stream(stream, max_bytes), original_name, content_type, ""
        if callable(open_local_file):
            stream, _length = open_local_file(stored_url)
            return _read_stream(stream, max_bytes), original_name, content_type, ""
        return None, original_name, content_type, "Не удалось открыть файл компании"
    except Exception:
        return None, original_name, content_type, "Не удалось прочитать файл компании"


def load_legacy_upload_bytes(file_url, upload_dir, max_bytes=MAX_RECOGNITION_BYTES):
    path = local_upload_path(file_url, upload_dir)
    if not path:
        return None, "", "", ""
    try:
        size = os.path.getsize(path)
        if size > max_bytes:
            return None, os.path.basename(path), "", "Файл превышает допустимый размер"
        with open(path, "rb") as handle:
            content = handle.read(max_bytes + 1)
        if len(content) > max_bytes:
            return None, os.path.basename(path), "", "Файл превышает допустимый размер"
        return content, os.path.basename(path), "", ""
    except Exception as exc:
        return None, os.path.basename(path), "", "Не удалось прочитать файл: " + str(exc)


def decode_text_bytes(content, limit=40000):
    raw = content[:limit] if content else b""
    for encoding in ("utf-8", "cp1251", "latin-1"):
        try:
            return raw.decode(encoding)
        except Exception:
            continue
    return raw.decode("utf-8", errors="ignore")


def strip_rtf(text):
    cleaned = re.sub(r"\\'[0-9a-fA-F]{2}", " ", text or "")
    cleaned = re.sub(r"\\[a-zA-Z]+-?\d* ?", " ", cleaned)
    cleaned = cleaned.replace("{", " ").replace("}", " ")
    return re.sub(r"[ \t]+", " ", cleaned)


def extract_docx_text(content):
    with zipfile.ZipFile(BytesIO(content)) as archive:
        xml = archive.read("word/document.xml")
    root = ET.fromstring(xml)
    paragraphs = []
    for node in root.iter():
        if not str(node.tag).endswith("}p"):
            continue
        parts = []
        for child in node.iter():
            if str(child.tag).endswith("}t") and child.text:
                parts.append(child.text)
            if str(child.tag).endswith("}tab"):
                parts.append("\t")
        line = "".join(parts).strip()
        if line:
            paragraphs.append(line)
    return "\n".join(paragraphs)


def extract_pdf_text(content):
    reader_cls = None
    try:
        from pypdf import PdfReader
        reader_cls = PdfReader
    except Exception:
        try:
            from PyPDF2 import PdfReader
            reader_cls = PdfReader
        except Exception:
            reader_cls = None
    if not reader_cls:
        return "", "PDF загружен, но библиотека чтения PDF недоступна на сервере"
    reader = reader_cls(BytesIO(content))
    pages = []
    for page in reader.pages[:20]:
        try:
            pages.append(page.extract_text() or "")
        except Exception:
            continue
    return "\n".join(pages).strip(), ""


def filename_extension(filename, content_type=""):
    name = (filename or "").lower()
    ext = os.path.splitext(name)[1]
    if ext:
        return ext
    mime = (content_type or "").lower()
    if mime == "application/pdf":
        return ".pdf"
    if "wordprocessingml" in mime:
        return ".docx"
    if mime.startswith("image/"):
        return ".png" if "png" in mime else ".jpg"
    if mime.startswith("text/"):
        return ".txt"
    return ""


def extract_bytes_text(content, filename="", content_type=""):
    if not content:
        return "", ""
    ext = filename_extension(filename, content_type)
    try:
        if ext == ".pdf" or content.startswith(b"%PDF"):
            return extract_pdf_text(content)
        if ext == ".docx" or content[:2] == b"PK":
            try:
                return extract_docx_text(content), ""
            except Exception:
                if ext == ".docx":
                    raise
        if ext in TEXT_EXTENSIONS or (content_type or "").startswith("text/"):
            text = decode_text_bytes(content)
            if ext == ".rtf" or text.lstrip().startswith("{\\rtf"):
                text = strip_rtf(text)
            return text, ""
        if ext == ".doc":
            decoded = decode_text_bytes(content, 64000)
            chunks = re.findall(r"[A-Za-zА-Яа-яЁё0-9@+().,;:_/\-\s]{4,}", decoded)
            text = "\n".join(re.sub(r"\s+", " ", chunk).strip() for chunk in chunks)
            return text[:12000], "" if text.strip() else "Старый формат DOC: загрузите DOCX, PDF или изображение."
        if ext in IMAGE_EXTENSIONS or (content_type or "").startswith("image/"):
            return "", ""
    except Exception as exc:
        return "", "Не удалось извлечь текст из файла: " + str(exc)
    return "", "Файл прикреплен, но для этого формата нужен OCR или вставленный текст"


def needs_ocr(filename, content_type, extracted_text):
    if (extracted_text or "").strip():
        return False
    ext = filename_extension(filename, content_type)
    return ext in IMAGE_EXTENSIONS or ext == ".pdf" or (content_type or "").startswith("image/")


def ocr_file_bytes(content, filename, content_type, api_key, folder_id):
    if not (content and api_key and folder_id):
        return "", ""
    try:
        from backend.features.model_gateway.vision_ocr import recognize_text_with_vision
    except ModuleNotFoundError:
        from features.model_gateway.vision_ocr import recognize_text_with_vision
    return recognize_text_with_vision(content, filename, content_type, api_key, folder_id)
