"""HTML, PDF and DOCX export for rendered legal templates."""

from html import unescape
from io import BytesIO
import os
import re
import zipfile
from xml.sax.saxutils import escape as xml_escape


def html_bytes(html):
    document = (
        "<!DOCTYPE html><html lang=\"ru\"><head><meta charset=\"utf-8\">"
        "<title>Документ</title>"
        "<style>body{font-family:Arial,sans-serif;padding:24px;color:#111}"
        "table{width:100%;border-collapse:collapse;margin:12px 0}"
        "td,th{border:1px solid #333;padding:6px;text-align:left}"
        "h1,h2,h3{margin:12px 0 8px}</style></head><body>"
        + (html or "")
        + "</body></html>"
    )
    return document.encode("utf-8")


def _plain_blocks(html):
    text = html or ""
    text = re.sub(r"(?i)<br\s*/?>", "\n", text)
    text = re.sub(r"(?i)</(p|h1|h2|h3|li|tr|div)>", "\n", text)
    text = re.sub(r"(?i)</t[dh]>", " | ", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = unescape(text)
    lines = [re.sub(r"[ \t]+", " ", line).strip(" |") for line in text.splitlines()]
    return [line for line in lines if line]


def pdf_bytes(html, title="Документ"):
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen import canvas

    regular = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    bold = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    if not os.path.isfile(regular):
        raise RuntimeError("Не найден шрифт для PDF")
    if "LegalTemplateSans" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("LegalTemplateSans", regular))
    if os.path.isfile(bold) and "LegalTemplateSansBold" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("LegalTemplateSansBold", bold))
    buffer = BytesIO()
    page = canvas.Canvas(buffer, pagesize=A4)
    width, height = A4
    y = height - 40
    page.setTitle(title)
    page.setFont("LegalTemplateSans", 10)
    for line in _plain_blocks(html):
        chunks = _wrap(line, 95)
        for chunk in chunks:
            if y < 40:
                page.showPage()
                page.setFont("LegalTemplateSans", 10)
                y = height - 40
            page.drawString(40, y, chunk)
            y -= 14
    page.save()
    return buffer.getvalue()


def docx_bytes(html, title="Документ"):
    paragraphs = "".join(
        "<w:p><w:r><w:t xml:space=\"preserve\">" + xml_escape(line) + "</w:t></w:r></w:p>"
        for line in ([title] + _plain_blocks(html))
    )
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body>" + paragraphs + "</w:body></w:document>"
    )
    content_types = """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"""
    rels = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", rels)
        archive.writestr("word/document.xml", document)
    return buffer.getvalue()


def _wrap(text, width):
    words = str(text or "").split()
    if not words:
        return [""]
    lines = []
    current = words[0]
    for word in words[1:]:
        if len(current) + 1 + len(word) <= width:
            current += " " + word
        else:
            lines.append(current)
            current = word
    lines.append(current)
    return lines
