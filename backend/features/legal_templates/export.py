"""HTML, PDF and DOCX export for rendered legal templates."""

from html import unescape
from html.parser import HTMLParser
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


class _BlockParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.blocks = []
        self._text = []
        self._table = None
        self._row = None
        self._cell = None
        self._heading = None
        self._skip = False

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in {"script", "style"}:
            self._skip = True
            return
        if tag == "br":
            self._text.append("\n")
            return
        if tag == "table":
            self._flush_text()
            self._table = []
            return
        if tag == "tr" and self._table is not None:
            self._row = []
            return
        if tag in {"td", "th"} and self._row is not None:
            self._cell = []
            return
        if tag in {"h1", "h2", "h3"}:
            self._flush_text()
            self._heading = tag
            return
        if tag in {"p", "div", "li", "ul", "article"}:
            if tag != "article":
                self._flush_text()

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in {"script", "style"}:
            self._skip = False
            return
        if tag in {"td", "th"} and self._cell is not None and self._row is not None:
            self._row.append(re.sub(r"\s+", " ", "".join(self._cell)).strip())
            self._cell = None
            return
        if tag == "tr" and self._row is not None and self._table is not None:
            if any(self._row):
                self._table.append(self._row)
            self._row = None
            return
        if tag == "table" and self._table is not None:
            if self._table:
                self.blocks.append(("table", self._table))
            self._table = None
            return
        if tag in {"h1", "h2", "h3"} and self._heading:
            text = re.sub(r"\s+", " ", "".join(self._text)).strip()
            self._text = []
            if text:
                self.blocks.append(("heading", text))
            self._heading = None
            return
        if tag in {"p", "div", "li", "h1", "h2", "h3"}:
            self._flush_text()

    def handle_data(self, data):
        if self._skip:
            return
        if self._cell is not None:
            self._cell.append(data)
            return
        self._text.append(data)

    def close(self):
        self._flush_text()
        super().close()

    def _flush_text(self):
        text = unescape(re.sub(r"[ \t]+", " ", "".join(self._text))).strip()
        self._text = []
        if text:
            self.blocks.append(("heading" if self._heading else "text", text))


def html_blocks(html):
    parser = _BlockParser()
    parser.feed(html or "")
    parser.close()
    if parser.blocks:
        return parser.blocks
    text = re.sub(r"<[^>]+>", " ", html or "")
    lines = [re.sub(r"\s+", " ", line).strip() for line in unescape(text).splitlines()]
    return [("text", line) for line in lines if line]


def _plain_blocks(html):
    lines = []
    for kind, value in html_blocks(html):
        if kind == "table":
            for row in value:
                lines.append(" | ".join(row))
        else:
            lines.append(value)
    return lines


def _register_fonts():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    regular = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    bold = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    if not os.path.isfile(regular):
        raise RuntimeError("Не найден шрифт для PDF")
    if "LegalTemplateSans" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("LegalTemplateSans", regular))
    if os.path.isfile(bold) and "LegalTemplateSansBold" not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont("LegalTemplateSansBold", bold))
    return "LegalTemplateSans", "LegalTemplateSansBold" if os.path.isfile(bold) else "LegalTemplateSans"


def pdf_bytes(html, title="Документ"):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    regular, bold = _register_fonts()
    buffer = BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=40,
        rightMargin=40,
        topMargin=40,
        bottomMargin=40,
        title=title or "Документ",
    )
    body = ParagraphStyle(
        "LegalBody",
        fontName=regular,
        fontSize=10,
        leading=14,
        textColor=colors.black,
    )
    heading = ParagraphStyle(
        "LegalHeading",
        fontName=bold,
        fontSize=13,
        leading=16,
        spaceAfter=8,
        textColor=colors.black,
    )
    cell = ParagraphStyle(
        "LegalCell",
        fontName=regular,
        fontSize=8,
        leading=11,
        textColor=colors.black,
    )
    story = []
    page_width = A4[0] - 80
    for kind, value in html_blocks(html):
        if kind == "table":
            rows = value or [[""]]
            col_count = max(len(row) for row in rows) or 1
            col_width = page_width / col_count
            data = []
            for row in rows:
                padded = list(row) + [""] * (col_count - len(row))
                data.append([Paragraph(xml_escape(item).replace("\n", "<br/>"), cell) for item in padded])
            table = Table(data, colWidths=[col_width] * col_count, repeatRows=1)
            table.setStyle(TableStyle([
                ("FONTNAME", (0, 0), (-1, -1), regular),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.6, colors.black),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                ("TOPPADDING", (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ("BACKGROUND", (0, 0), (-1, 0), colors.Color(0.93, 0.93, 0.93)),
            ]))
            story.append(table)
            story.append(Spacer(1, 8))
            continue
        style = heading if kind == "heading" else body
        story.append(Paragraph(xml_escape(value).replace("\n", "<br/>"), style))
        story.append(Spacer(1, 4))
    if not story:
        story.append(Paragraph(" ", body))
    document.build(story)
    return buffer.getvalue()


def _docx_paragraph(text, *, bold=False):
    run_props = "<w:rPr><w:b/></w:rPr>" if bold else ""
    return (
        "<w:p><w:r>" + run_props + "<w:t xml:space=\"preserve\">"
        + xml_escape(text or "")
        + "</w:t></w:r></w:p>"
    )


def _docx_table(rows):
    source = rows or [[""]]
    col_count = max(len(row) for row in source) or 1
    width = max(1200, int(9000 / col_count))
    grid = "".join(f'<w:gridCol w:w="{width}"/>' for _ in range(col_count))
    body = []
    for row in source:
        cells = []
        padded = list(row) + [""] * (col_count - len(row))
        for item in padded:
            cells.append(
                "<w:tc><w:tcPr>"
                f'<w:tcW w:w="{width}" w:type="dxa"/>'
                "<w:tcBorders>"
                '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
                '<w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
                '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
                '<w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
                "</w:tcBorders></w:tcPr>"
                + _docx_paragraph(item)
                + "</w:tc>"
            )
        body.append("<w:tr>" + "".join(cells) + "</w:tr>")
    return (
        "<w:tbl><w:tblPr>"
        '<w:tblW w:w="5000" w:type="pct"/>'
        "<w:tblBorders>"
        '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        "</w:tblBorders></w:tblPr>"
        "<w:tblGrid>" + grid + "</w:tblGrid>"
        + "".join(body)
        + "</w:tbl>"
    )


def docx_bytes(html, title="Документ"):
    parts = []
    blocks = html_blocks(html)
    first_heading = next((value for kind, value in blocks if kind == "heading"), "")
    russian_title = (title or "").strip()
    looks_like_slug = bool(re.fullmatch(r"\d{2}_[a-z0-9_]+", russian_title))
    if russian_title and not looks_like_slug and russian_title != first_heading:
        parts.append(_docx_paragraph(russian_title, bold=True))
    for kind, value in blocks:
        if kind == "table":
            parts.append(_docx_table(value))
        else:
            parts.append(_docx_paragraph(value, bold=(kind == "heading")))
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body>" + "".join(parts) + "</w:body></w:document>"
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
