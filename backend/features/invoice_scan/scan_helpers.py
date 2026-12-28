"""Invoice-scan PDF and JSON helpers moved verbatim from backend/main.py.

main.py re-exports these names so existing callers keep working.
"""

import base64
import io
import json
import os
import re
import shutil
import subprocess
import tempfile

from fastapi import HTTPException

try:
    from backend.features.model_gateway.contract import ModelInputPart
except ModuleNotFoundError:
    from features.model_gateway.contract import ModelInputPart


def _invoice_scan_pdf_bytes(entry: dict) -> bytes:
    try:
        pdf_bytes = base64.b64decode(str(entry.get("data") or ""), validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="PDF счета поврежден или не читается как base64.") from exc
    if not pdf_bytes.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="Файл выбран как PDF, но внутри не похож на PDF-документ.")
    return pdf_bytes

def _extract_invoice_scan_pdf_text(pdf_bytes: bytes) -> str:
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
    if reader_cls is None:
        return ""
    try:
        reader = reader_cls(io.BytesIO(pdf_bytes))
        texts = []
        for page_idx, page in enumerate(reader.pages[:8], start=1):
            text = page.extract_text() or ""
            if text.strip():
                texts.append(f"--- Страница {page_idx} ---\n{text.strip()}")
        return "\n\n".join(texts).strip()
    except Exception:
        return ""

def _complete_invoice_scan_pdf_text(pdf_bytes: bytes) -> str:
    """Only use text without images when every bounded page has a text layer.

    This cannot establish completeness of individual visual tables; the
    extracted lines remain a draft for comparison with the saved original.
    """
    try:
        try:
            from pypdf import PdfReader
        except ImportError:
            from PyPDF2 import PdfReader
        reader = PdfReader(io.BytesIO(pdf_bytes))
        if reader.is_encrypted or not 1 <= len(reader.pages) <= 6:
            return ""
        pages = []
        for index, page in enumerate(reader.pages, 1):
            text = (page.extract_text() or "").strip()
            if not text:
                return ""
            pages.append(f"--- Страница {index} ---\n{text}")
        full_text = "\n\n".join(pages)
        # Never use a truncated text-only document.
        return full_text if len(full_text) <= 24000 else ""
    except Exception:
        return ""


def _invoice_scan_pdftoppm_bin() -> str:
    configured = os.environ.get("PDFTOPPM_BIN", "").strip()
    candidates = [
        configured,
        shutil.which("pdftoppm") or "",
        "/usr/bin/pdftoppm",
        "/usr/local/bin/pdftoppm",
    ]
    for candidate in candidates:
        if candidate and os.path.exists(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return ""

def _render_invoice_scan_pdf_pages(pdf_bytes: bytes, max_pages: int = 6) -> list:
    pdftoppm_bin = _invoice_scan_pdftoppm_bin()
    if not pdftoppm_bin:
        return []
    tmp_dir = ""
    try:
        tmp_dir = tempfile.mkdtemp(prefix="stroyka-invoice-pdf-")
        pdf_path = os.path.join(tmp_dir, "invoice.pdf")
        prefix = os.path.join(tmp_dir, "page")
        with open(pdf_path, "wb") as f:
            f.write(pdf_bytes)
        subprocess.run(
            [
                pdftoppm_bin,
                "-png",
                "-r",
                "160",
                "-f",
                "1",
                "-l",
                str(max(1, int(max_pages or 1))),
                pdf_path,
                prefix,
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=35,
        )
        pages = []
        for name in sorted(os.listdir(tmp_dir)):
            if not name.startswith("page-") or not name.endswith(".png"):
                continue
            path = os.path.join(tmp_dir, name)
            with open(path, "rb") as img:
                pages.append(base64.b64encode(img.read()).decode("utf-8"))
        return pages
    except Exception as exc:
        print("SCAN PDF RENDER ERROR:", str(exc))
        return []
    finally:
        if tmp_dir:
            try:
                for name in os.listdir(tmp_dir):
                    try:
                        os.unlink(os.path.join(tmp_dir, name))
                    except Exception:
                        pass
                os.rmdir(tmp_dir)
            except Exception:
                pass

def _invoice_scan_ai_content(entry: dict, index: int, total: int) -> list:
    mime_type = str(entry.get("mimeType") or "image/jpeg").lower()
    label = "PDF-документ" if mime_type == "application/pdf" else "Страница документа"
    content = [ModelInputPart(kind="text", value=f"{label} {index} из {total}")]
    if mime_type == "application/pdf":
        pdf_bytes = _invoice_scan_pdf_bytes(entry)
        pdf_text = _extract_invoice_scan_pdf_text(pdf_bytes)
        try:
            from backend.features.personal_data.masking import mask_personal_text
        except ModuleNotFoundError:
            from features.personal_data.masking import mask_personal_text
        pdf_text = mask_personal_text(pdf_text)
        rendered_pages = _render_invoice_scan_pdf_pages(pdf_bytes, max_pages=7)
        if not rendered_pages:
            full_text = _complete_invoice_scan_pdf_text(pdf_bytes) if pdf_text else ""
            if not full_text:
                raise HTTPException(status_code=422, detail="Не удалось преобразовать PDF в изображения или прочитать текст всех страниц. Загрузите фотографии страниц или другой PDF.")
            content.append(ModelInputPart(
                kind="text",
                value=("Текст PDF без визуального рендера. Это черновик для ручной сверки "
                       "с оригиналом: не додумывай отсутствующие строки или реквизиты.\n\n"
                       + mask_personal_text(full_text)),
            ))
            return content
        if len(rendered_pages) > 6:
            raise HTTPException(status_code=422, detail="В PDF больше 6 страниц. Разделите документ на файлы до 6 страниц и проверьте позиции перед приёмкой.")

        if pdf_text:
            content.append(ModelInputPart(
                kind="text",
                value=(
                    "Текст, извлеченный из PDF. Используй его для номера, даты, поставщика, покупателя, "
                    "таблицы товаров, НДС и итогов. Не выдумывай отсутствующие строки.\n\n"
                    + pdf_text[:24000]
                ),
            ))
        if rendered_pages:
            content.append(ModelInputPart(
                kind="text",
                value="Ниже визуальный рендер страниц PDF. Распознай счет также по изображениям.",
            ))
            for page_idx, page_base64 in enumerate(rendered_pages, start=1):
                content.append(ModelInputPart(kind="text", value=f"Рендер PDF страницы {page_idx}"))
                content.append(ModelInputPart(
                    kind="image_data_url",
                    value="data:image/png;base64," + page_base64,
                ))
    else:
        content.append(ModelInputPart(
            kind="image_data_url",
            value=f"data:{entry['mimeType']};base64,{entry['data']}",
        ))
    return content


def _compact_ai_json_text(text: str) -> str:
    clean = (text or "").replace("\ufeff", "").strip()
    if not clean:
        return ""
    if "```" in clean:
        parts = clean.split("```")
        if len(parts) >= 3:
            clean = parts[1]
            clean = re.sub(r"^\s*(json|JSON)\s*", "", clean).strip()
    clean = clean.replace("```json", "").replace("```JSON", "").replace("```", "").strip()
    return clean

def _close_json_prefix(candidate: str) -> str:
    out = []
    stack = []
    in_string = False
    escape = False
    for ch in candidate or "":
        if in_string and ch in "\r\n":
            out.append("\\n")
            continue
        out.append(ch)
        if in_string:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            stack.append("}")
        elif ch == "[":
            stack.append("]")
        elif ch in "}]":
            if stack and stack[-1] == ch:
                stack.pop()
    if in_string:
        out.append('"')
    out.extend(reversed(stack))
    repaired = "".join(out)
    previous = None
    while previous != repaired:
        previous = repaired
        repaired = re.sub(r",\s*([}\]])", r"\1", repaired)
    return repaired

def _parse_ai_json_object(text: str):
    clean = _compact_ai_json_text(text)
    if not clean:
        return None, "empty"
    candidates = [clean]
    start = clean.find("{")
    if start >= 0:
        end = clean.rfind("}")
        candidates.append(clean[start:end + 1] if end > start else clean[start:])
    seen_candidates = set()
    seen_attempts = set()
    last_error = ""
    for candidate in candidates:
        candidate = (candidate or "").strip()
        if not candidate or candidate in seen_candidates:
            continue
        seen_candidates.add(candidate)
        for attempt in (candidate, _close_json_prefix(candidate)):
            if not attempt or attempt in seen_attempts:
                continue
            seen_attempts.add(attempt)
            try:
                parsed = json.loads(attempt, strict=False)
                if isinstance(parsed, dict):
                    return parsed, ""
                if isinstance(parsed, list):
                    return {"items": parsed}, ""
            except Exception as exc:
                last_error = str(exc)

        positions = []
        in_string = False
        escape = False
        for idx, ch in enumerate(candidate):
            if in_string:
                if escape:
                    escape = False
                elif ch == "\\":
                    escape = True
                elif ch == '"':
                    in_string = False
            elif ch == '"':
                in_string = True
            elif ch in "}]":
                positions.append(idx)
        for idx in reversed(positions[-120:]):
            attempt = _close_json_prefix(candidate[:idx + 1])
            if not attempt or attempt in seen_attempts:
                continue
            seen_attempts.add(attempt)
            try:
                parsed = json.loads(attempt, strict=False)
                if isinstance(parsed, dict):
                    return parsed, ""
                if isinstance(parsed, list):
                    return {"items": parsed}, ""
            except Exception as exc:
                last_error = str(exc)
    return None, last_error or "invalid json"

def _invoice_scan_json_format() -> str:
    return (
        "{"
        "\"documentType\":\"warehouse_invoice|supplier_invoice|payment_invoice|universal_transfer_document|waybill|receipt|other\","
        "\"confidence\":0..1,"
        "\"pagesCount\":число_страниц,"
        "\"documentTitle\":строка,"
        "\"number\":строка,"
        "\"date\":\"YYYY-MM-DD или исходная дата\","
        "\"supplier\":строка,"
        "\"supplierInn\":строка,"
        "\"supplierKpp\":строка,"
        "\"supplierOgrn\":строка,"
        "\"buyer\":строка,"
        "\"buyerInn\":строка_ИНН_покупателя_без_догадок,"
        "\"vat\":\"Без НДС|С НДС 20%|С НДС 22%\","
        "\"vatRate\":0|20|22,"
        "\"totalBase\":число_без_НДС,"
        "\"totalVat\":сумма_НДС,"
        "\"totalWithVat\":итого_с_НДС,"
        "\"items\":[{"
        "\"page\":номер_страницы,"
        "\"sourceText\":короткий_исходный_фрагмент,"
        "\"article\":артикул_если_есть,"
        "\"name\":строка,"
        "\"quantity\":число,"
        "\"unit\":строка,"
        "\"vatRate\":0|20|22,"
        "\"price\":цена_за_единицу_с_НДС_если_НДС_есть_иначе_цена_как_в_документе,"
        "\"priceWithVat\":цена_за_единицу_с_НДС,"
        "\"lineTotal\":сумма_строки,"
        "\"lineTotalWithVat\":сумма_строки_с_НДС"
        "}]"
        "}"
    )
