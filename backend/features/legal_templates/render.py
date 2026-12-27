"""Render legal Markdown templates into a signable HTML document."""

from html import escape
import re

from .catalog import MODULE_MARK, legal_hint, read_template, resolve_filename


PLACEHOLDER_RE = re.compile(r"\{\{([a-z][a-z0-9_]*)\}\}")
COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
MODULE_RE = re.compile(r"<!--\s*МОДУЛЬ\s+([АБВABC])\.[^>]*-->")
COMMON_RE = re.compile(r"<!--\s*ОБЩАЯ ЧАСТЬ\s*-->")
TABLE_BLOCK_RE = re.compile(
    r"\{\{(works_table|schedule_table)\}\}\s*(?:\n\|[^\n]*\|(?:\n\|[^\n]*\|)*)?",
)
DASH = "—"

WORKS_COLUMNS_08 = (
    ("row_number", "№"),
    ("row_name", "Наименование работ (материалов)"),
    ("row_unit", "Ед. изм."),
    ("row_quantity", "Количество"),
    ("row_price", "Цена за ед., руб."),
    ("row_amount", "Стоимость, руб."),
    ("row_materials_by", "Материалы предоставляет"),
)
WORKS_COLUMNS_12 = (
    ("row_number", "№"),
    ("row_name", "Наименование дополнительных работ"),
    ("row_reason", "Причина необходимости"),
    ("row_unit", "Ед. изм."),
    ("row_quantity", "Количество"),
    ("row_price", "Цена за ед., руб."),
    ("row_amount", "Стоимость, руб."),
)
SCHEDULE_COLUMNS = (
    ("stage_number", "№"),
    ("stage_name", "Этап (вид работ)"),
    ("stage_start_date", "Дата начала"),
    ("stage_end_date", "Дата окончания"),
    ("stage_amount", "Стоимость этапа, руб."),
    ("stage_result", "Результат этапа / документ приёмки"),
)


def _text(value):
    if value is None:
        return ""
    return str(value).strip()


def fill_value(value):
    text = _text(value)
    return text if text else DASH


def strip_comments(text):
    return COMMENT_RE.sub("", text or "")


def extract_hint(text):
    return legal_hint(text)


def apply_modules(text, modules):
    source = text or ""
    if not MODULE_RE.search(source):
        return source
    selected = {MODULE_MARK.get(str(item), str(item)) for item in (modules or [])}
    if not selected:
        selected = {"А", "Б", "В"}
    matches = list(MODULE_RE.finditer(source))
    common = COMMON_RE.search(source)
    preamble_end = matches[0].start()
    parts = [source[:preamble_end]]
    for index, match in enumerate(matches):
        letter = MODULE_MARK.get(match.group(1), match.group(1))
        start = match.start()
        if index + 1 < len(matches):
            end = matches[index + 1].start()
        elif common:
            end = common.start()
        else:
            end = len(source)
        if letter in selected:
            parts.append(source[start:end])
    if common:
        parts.append(source[common.start():])
    return "".join(parts)


def _html_table(columns, rows, totals=None):
    head = "".join(f"<th>{escape(label)}</th>" for _, label in columns)
    body = []
    source_rows = rows or [{}]
    for index, row in enumerate(source_rows, start=1):
        cells = []
        for key, _label in columns:
            value = row.get(key)
            if key.endswith("_number") and not _text(value):
                value = str(index)
            cells.append(f"<td>{escape(fill_value(value))}</td>")
        body.append("<tr>" + "".join(cells) + "</tr>")
    foot = ""
    if totals:
        foot = "<tr>" + "".join(f"<td>{escape(fill_value(item))}</td>" for item in totals) + "</tr>"
    return (
        '<div class="contract-work-scroll"><table class="contract-work-table"><thead><tr>'
        + head
        + "</tr></thead><tbody>"
        + "".join(body)
        + foot
        + "</tbody></table></div>"
    )


def expand_tables(text, filename, works_rows=None, schedule_rows=None, values=None):
    values = values or {}
    source = text or ""

    def replace(match):
        marker = match.group(1)
        if marker == "schedule_table":
            return _html_table(SCHEDULE_COLUMNS, schedule_rows)
        columns = WORKS_COLUMNS_12 if filename.startswith("12_") else WORKS_COLUMNS_08
        totals = None
        if filename.startswith("08_"):
            totals = ["", "Всего", "", "", "", fill_value(values.get("total_price")), ""]
        elif filename.startswith("12_"):
            totals = ["", "Итого", "", "", "", "", fill_value(values.get("additional_works_amount"))]
        return _html_table(columns, works_rows, totals)

    return TABLE_BLOCK_RE.sub(replace, source)


def substitute(text, values):
    def replace(match):
        key = match.group(1)
        if key in {"works_table", "schedule_table"}:
            return ""
        return escape(fill_value((values or {}).get(key)))

    return PLACEHOLDER_RE.sub(replace, text or "")


def _inline(text):
    escaped = text
    escaped = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escaped)
    return escaped


def markdown_to_html(text):
    lines = (text or "").replace("\r\n", "\n").split("\n")
    html = []
    index = 0
    paragraph = []

    def flush_paragraph():
        if paragraph:
            html.append("<p>" + _inline(" ".join(paragraph)) + "</p>")
            paragraph.clear()

    while index < len(lines):
        line = lines[index]
        stripped = line.strip()
        if not stripped:
            flush_paragraph()
            index += 1
            continue
        if stripped.startswith("<div") or stripped.startswith("<table"):
            flush_paragraph()
            block = [line]
            index += 1
            while index < len(lines) and "</div>" not in "".join(block) and "</table>" not in "".join(block):
                block.append(lines[index])
                index += 1
            html.append("\n".join(block))
            continue
        heading = re.match(r"^(#{1,3})\s+(.*)$", stripped)
        if heading:
            flush_paragraph()
            level = len(heading.group(1))
            html.append(f"<h{level}>{_inline(heading.group(2))}</h{level}>")
            index += 1
            continue
        if stripped.startswith("|") and stripped.endswith("|"):
            flush_paragraph()
            rows = []
            while index < len(lines) and lines[index].strip().startswith("|"):
                rows.append(lines[index].strip())
                index += 1
            html.append(_markdown_table(rows))
            continue
        if stripped.startswith("- "):
            flush_paragraph()
            items = []
            while index < len(lines) and lines[index].strip().startswith("- "):
                items.append("<li>" + _inline(lines[index].strip()[2:]) + "</li>")
                index += 1
            html.append("<ul>" + "".join(items) + "</ul>")
            continue
        paragraph.append(stripped)
        index += 1
    flush_paragraph()
    return "\n".join(html)


def _markdown_table(rows):
    parsed = []
    for row in rows:
        cells = [cell.strip() for cell in row.strip("|").split("|")]
        if cells and all(re.fullmatch(r":?-{3,}:?", cell or "") for cell in cells):
            continue
        parsed.append(cells)
    if not parsed:
        return ""
    head, body = parsed[0], parsed[1:]
    thead = "<tr>" + "".join(f"<th>{_inline(cell)}</th>" for cell in head) + "</tr>"
    tbody = "".join("<tr>" + "".join(f"<td>{_inline(cell)}</td>" for cell in row) + "</tr>" for row in body)
    return (
        '<div class="contract-work-scroll"><table class="contract-work-table"><thead>'
        + thead
        + "</thead><tbody>"
        + tbody
        + "</tbody></table></div>"
    )


def leftover_placeholders(text):
    found = sorted(set(PLACEHOLDER_RE.findall(text or "")))
    if "{{" in (text or "") or "}}" in (text or ""):
        return found or ["{{"]
    return found


def render_document(template_id, values=None, modules=None, works_rows=None, schedule_rows=None):
    filename = resolve_filename(template_id)
    if not filename:
        raise KeyError(template_id)
    raw = read_template(filename)
    hint = extract_hint(raw)
    prepared = apply_modules(raw, modules)
    prepared = strip_comments(prepared)
    prepared = expand_tables(prepared, filename, works_rows, schedule_rows, values)
    filled = substitute(prepared, values or {})
    html_body = markdown_to_html(filled)
    wrapped = (
        '<article class="legal-template-document" style="font-family:Arial,sans-serif;'
        'font-size:13px;line-height:1.45;color:#111">'
        + html_body
        + "</article>"
    )
    leftovers = leftover_placeholders(wrapped)
    return {
        "filename": filename,
        "legalHint": hint,
        "markdown": filled,
        "html": wrapped,
        "plainText": re.sub(r"<[^>]+>", " ", html_body),
        "leftoverPlaceholders": leftovers,
        "hasComments": "<!--" in wrapped or "-->" in wrapped,
    }
