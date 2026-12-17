"""Bounded, local rendering data. Never follow links or run macros in uploaded files."""
from base64 import b64encode
from contextlib import closing
from io import BytesIO
from pathlib import Path
from urllib.parse import unquote
from xml.etree import ElementTree
from zipfile import ZipFile

from fastapi import HTTPException

MAX_BYTES = 16 * 1024 * 1024


def office_rows(data, ext):
    with ZipFile(BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 512 or sum(e.file_size for e in entries) > MAX_BYTES:
            raise ValueError()
        for entry in entries:
            if entry.filename.lower().endswith(('.xml', '.rels')):
                xml = archive.read(entry)
                if b'<!DOCTYPE' in xml.upper() or b'\x00' in xml:
                    raise ValueError()
        if ext == '.docx':
            root = ElementTree.fromstring(archive.read('word/document.xml'))
            ns = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
            def content(node):
                return ''.join(x.text or '' for x in node.iter(ns+'t'))
            for item in root.find(ns+'body'):
                if item.tag == ns+'p':
                    yield [content(item)]
                elif item.tag == ns+'tbl':
                    for row in item.findall(ns+'tr'):
                        yield [content(cell) for cell in row.findall(ns+'tc')]
            return
    from openpyxl import load_workbook
    with closing(load_workbook(BytesIO(data), read_only=True, data_only=True, keep_links=False)) as book:
        for sheet in book.worksheets:
            if sheet.sheet_state != 'visible':
                continue
            if not sheet.max_row or sheet.max_row > 1500 or not sheet.max_column or sheet.max_column > 32:
                raise ValueError()
            yield [sheet.title]
            for row in sheet.iter_rows(values_only=True):
                yield [str(cell) if cell is not None else '' for cell in row]


def packet_file(response, doc_id, remaining):
    with closing(response._owned_stream) as stream:
        size = int(response.headers['content-length'])
        if not 0 < size <= remaining:
            raise HTTPException(413, 'Разделите пакет на части до 16 МБ')
        name = unquote(response.headers['content-disposition'].split("UTF-8''", 1)[1])
        ext = Path(name).suffix.lower()
        if ext not in ('.png', '.jpg', '.jpeg', '.pdf', '.docx', '.xlsx'):
            raise HTTPException(422, 'Для пакета выберите PDF, PNG, JPEG, DOCX или XLSX')
        data = stream.read(size + 1)
        if len(data) != size:
            raise HTTPException(409, 'Не удалось прочитать оригинал полностью')
    rows = []
    try:
        if ext in ('.xlsx', '.docx'):
            length = 0
            for cells in office_rows(data, ext):
                length += sum(map(len, cells))
                if len(rows) >= 1500 or len(cells) > 32 or length > 250000:
                    raise ValueError()
                rows.append(cells)
            if not any(any(row) for row in rows):
                raise ValueError()
        elif ext == '.pdf':
            if b'%PDF-' not in data[:1024]:
                raise ValueError()
        else:
            from PIL import Image
            with Image.open(BytesIO(data)) as picture:
                if picture.format not in ('PNG', 'JPEG') or picture.width * picture.height > 24000000:
                    raise ValueError()
                picture.verify()
    except Exception:
        raise HTTPException(422, f'Не удалось подготовить документ №{doc_id}. Скачайте его отдельно') from None
    return dict(documentId=doc_id, name=name, rows=rows, content=b64encode(data).decode('ascii')), remaining-size
