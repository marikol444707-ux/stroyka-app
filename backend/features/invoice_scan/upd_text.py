"""Read one text-layer УПД into the same review form as a photo scan."""
from datetime import date
from decimal import Decimal
import io
import re

from .scan_helpers import _invoice_scan_pdf_bytes

_MONTHS = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()
_MONEY = r"(?:\d{1,3}(?: \d{3}){1,4}|\d{1,15})[.,]\d{2}"
_TAX = rf"(?:без НДС|{_MONEY})"
_FOOTER = re.compile(rf"Всего к оплате ({_MONEY}) [ХX] ({_TAX}) ({_MONEY})\b", re.I)
_LINE = re.compile(
    rf" - \d{{3}} (\S{{1,15}}) (\d{{1,12}}(?:[.,]\d{{1,6}})?) ({_MONEY}) ({_MONEY}) "
    rf"без акциза (без НДС|\d{{1,2}}%) ({_TAX}) ({_MONEY})\b", re.I)
_HEADER = re.compile(r"Сч[её]т-фактура № *(\S+) от (\d{1,2}) (\w+) (20\d\d)\b", re.I)


def _amount(text):
    return Decimal(0) if text.lower() == "без ндс" else Decimal(text.replace(" ", "").replace(",", "."))


def parse_upd_text(text):
    """Decline ambiguous layouts, incomplete pages and inconsistent arithmetic."""
    text = " ".join(text.split())
    if (not text.lower().startswith("универсальный передаточный документ")
            or len(_HEADER.findall(text)) != 1
            or text.lower().count("всего к оплате") != 1 or text.count("10а 11 ") != 1):
        return None
    header, table = text.split("10а 11 ")
    doc = _HEADER.search(header)
    seller = re.search(r"Продавец:? (.{1,400}?) \(2\)", header)
    buyer = re.search(r"Покупатель:? (.{1,400}?) \(6\)", header)
    seller_id = re.search(r"ИНН/КПП продавца:? (\d{12}|\d{10})\b(?:/(\d{9}))?", header)
    buyer_id = re.search(r"ИНН/КПП покупателя:? (\d{12}|\d{10})\b(?:/(\d{9}))?", header)
    total = _FOOTER.search(table)
    if not all((doc, seller, buyer, seller_id, buyer_id, total)):
        return None
    try:
        issued = date(int(doc[4]), _MONTHS.index(doc[3].lower()) + 1, int(doc[2]))
    except ValueError:
        return None
    lines = table[:total.start()]
    expected = lines.lower().count("без акциза")
    if not 1 <= expected <= 500:
        return None
    items, rates = [], set()
    last = 0
    base_sum = vat_sum = gross_sum = Decimal(0)
    for index, row in enumerate(_LINE.finditer(lines), 1):
        # The previous row may end with country and customs declaration fields.
        prefix = lines[last:row.start()].strip()
        title = re.search(rf"(?:^| )(\S{{1,64}}(?:- \S{{1,24}})?) {index} (.+)$", prefix)
        if not title or len(title[2]) > 700:
            return None
        last = row.end()
        qty, price, base = map(_amount, row.group(2, 3, 4))
        rate = 0 if row[5].lower() == "без ндс" else int(row[5][:-1])
        tax, gross = map(_amount, row.group(6, 7))
        if (qty <= 0 or base + tax != gross
                or abs(qty * price - base) > qty * Decimal(".005") + Decimal(".01")
                or abs(base * rate / 100 - tax) > Decimal(".02")):
            return None
        rates.add(rate)
        base_sum += base
        vat_sum += tax
        gross_sum += gross
        items.append({
            "article": title[1].replace("- ", "-"), "name": title[2],
            "quantity": float(qty), "unit": row[1], "vatRate": rate,
            "price": float(round(gross / qty, 6)), "priceWithVat": float(round(gross / qty, 6)),
            "lineTotal": float(gross), "lineTotalWithVat": float(gross),
        })
    if len(items) != expected or len(rates) != 1 or (
            base_sum, vat_sum, gross_sum) != tuple(map(_amount, total.groups())):
        return None
    rate = rates.pop()
    return {
        "documentType": "universal_transfer_document", "number": doc[1], "date": issued.isoformat(),
        "supplier": seller[1], "supplierInn": seller_id[1], "supplierKpp": seller_id[2] or "",
        "buyer": buyer[1], "buyerInn": buyer_id[1], "buyerKpp": buyer_id[2] or "",
        "vat": f"С НДС {rate}%" if rate else "Без НДС", "vatRate": rate,
        "totalBase": float(base_sum), "totalVat": float(vat_sum), "totalWithVat": float(gross_sum),
        "items": items,
    }


def read_upd_pdf(images):
    if len(images) != 1 or images[0].get("mimeType") != "application/pdf":
        return None
    raw = _invoice_scan_pdf_bytes(images[0])
    try:
        from pypdf import PdfReader
        pdf = PdfReader(io.BytesIO(raw))
        if pdf.is_encrypted or not 1 <= len(pdf.pages) <= 6:
            return None
        pages = [(page.extract_text() or "").strip() for page in pdf.pages]
    except Exception:
        # Keep the normal image recognition path for unsupported PDFs.
        return None
    if not all(pages) or sum(map(len, pages)) > 180000:
        return None
    result = parse_upd_text(" ".join(pages))
    if result:
        result["pagesCount"] = len(pages)
    return result
