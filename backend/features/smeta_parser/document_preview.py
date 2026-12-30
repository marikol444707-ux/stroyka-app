"""Bounded, read-only extraction. No persistence, model calls or formula evaluation."""
import csv
from itertools import islice
from io import BytesIO, StringIO
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile

MAX_ROWS = 5000
MAX_COLS = 64
MAX_CHARS = 1_000_000
MAX_SOURCE = 30000
MAX_UNPACKED = 48 * 1024 * 1024


class PreviewError(ValueError):
    pass


def _grid(rows, source):
    result = []
    size = 0
    for index, row in enumerate(rows):
        if index >= MAX_ROWS or len(row) > MAX_COLS:
            raise PreviewError('Разделите таблицу на части до 5000 строк и 64 колонок.')
        cells = [str(value if value is not None else '').strip() for value in row]
        while cells and not cells[-1]:
            cells.pop()
        if not cells:
            continue
        size += sum(map(len, cells))
        if size > MAX_CHARS:
            raise PreviewError('Слишком большая таблица. Разделите её на части до 5000 строк и 64 колонок.')
        result.append(cells)
    if not result or max(map(len, result)) < 3:
        raise PreviewError('Не удалось выделить таблицу. Для текстовой ведомости используйте генерацию через ИИ.')
    head = ' '.join(' '.join(row) for row in result[:20]).lower().replace('ё', 'е')
    if 'акт о приемке выполненных работ' in head:
        raise PreviewError('Загружен акт выполненных работ. Выберите исходную смету.')
    return {'rows':result, 'source':source}


def _archive(data):
    archive = ZipFile(BytesIO(data))
    files = archive.infolist()
    if (len(files) > 1000 or sum(f.file_size for f in files) > MAX_UNPACKED
            or any(f.flag_bits & 1 for f in files)):
        archive.close()
        raise PreviewError('Архив защищён или превышает допустимый размер.')
    return archive


class _Tree(ET.TreeBuilder):
    def doctype(self, *_):
        raise PreviewError('DTD в файле сметы не поддерживается.')


def _tag(name):
    return name.rsplit('}', 1)[-1].lower()


def _value(node, *keys):
    if node is None:
        return ''
    attrs = {_tag(k): v.strip() for k,v in node.attrib.items()}
    children = {_tag(child.tag): (child.text or '').strip() for child in node}
    return next((attrs.get(key) or children.get(key) for key in keys
                 if attrs.get(key) or children.get(key)), '')


def _grand(data):
    if len(data) > 12 * 1024 * 1024:
        raise PreviewError('Разделите XML на файлы до 12 МБ.')
    root = ET.fromstring(data, parser=ET.XMLParser(target=_Tree()))
    yield ['Раздел', 'Код', 'Наименование', 'Единица', 'Количество', 'Цена', 'Сумма', 'Тип']

    def walk(node, section, depth):
        if depth > 80:
            raise PreviewError('Слишком много уровней вложенности XML.')
        tag = _tag(node.tag)
        if tag in ('chapter','section','раздел','part'):
            section = _value(node,'caption','name','наименование') or section
        if tag in ('position','item','позиция','cost'):
            # GRAND stores computed Quantity.Result and current direct cost PriceCurr.PZ.
            # Do not count the nested resources of a rate as additional estimate lines.
            child = {_tag(c.tag):c for c in node}
            qty = _value(child.get('quantity'),'result','value') or _value(node,'quantity','qty','volume','количество')
            if not qty:
                fx = _value(child.get('quantity'),'fx')
                if re.fullmatch(r'\d+(?:[.,]\d+)?', fx):
                    qty = fx
            name = _value(node,'caption','name','наименование','title')
            if name or qty:
                yield [section, _value(node,'code','обоснование'), name,
                       _value(node,'units','unit','measure','единица'), qty,
                       _value(child.get('pricecurr'),'pz','value') or _value(node,'price','unitprice','цена'),
                       _value(node,'sum','total','amount','сумма'), _value(node,'type','itemtype','тип')]
                return
        for sub in node:
            yield from walk(sub, section, depth+1)

    yield from walk(root, '', 0)


def _pdf_text(data, source):
    from pypdf import PdfReader
    reader = PdfReader(BytesIO(data), strict=False)
    if reader.is_encrypted:
        raise PreviewError('Снимите защиту с PDF и повторите загрузку.')
    if len(reader.pages) > 80:
        raise PreviewError('Разделите PDF на части до 80 страниц.')
    pages = []
    limit = MAX_SOURCE if source else MAX_CHARS
    for index, page in enumerate(reader.pages, 1):
        text = page.extract_text(extraction_mode='plain' if source else 'layout') or ''
        text = text.replace('\x00', '').strip()
        if not text:
            raise PreviewError(f'На странице {index} нет текста. Распознайте скан перед загрузкой.')
        limit -= len(text) + (2 if pages else 0)
        if limit < 0:
            raise PreviewError('Слишком много текста в PDF. Выберите нужные страницы ведомости.')
        pages.append(text)
    if not pages:
        raise PreviewError('В PDF нет страниц.')
    return '\n\n'.join(pages)


def _pdf_rows(text):
    # A plain text PDF may have just single spaces between fields.
    number = r'\d+(?:[.,]\d+)?'
    line_pattern = re.compile(
        rf'^(?:\d+[.)]?\s+)?(.+?)\s+((?:10{{1,4}}\s*)?(?:м[²³23]?|шт\.?|кг|т|л|компл\.?|пог\.м|чел-ч))\s+'
        rf'({number})(?:\s+({number}))?(?:\s+({number}))?$', re.I)
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        fields = re.split(r'\s*[;|\t]\s*| {2,}', line)
        if len(fields) < 3:
            match = line_pattern.fullmatch(line)
            if match:
                fields = list(match.groups(''))
        yield fields


def extract_preview(data, ext, preview):
    try:
        if preview == 'source':
            if ext != '.pdf':
                raise PreviewError('Для генерации выберите PDF с текстовым слоем.')
            return {'text': _pdf_text(data, True)}
        if ext == '.pdf':
            return _grid(_pdf_rows(_pdf_text(data, False)), 'PDF')
        if ext in ('.xml','.gsfx'):
            if ext == '.gsfx':
                with _archive(data) as archive:
                    files = [f for f in archive.infolist() if f.filename.lower().endswith('.xml')]
                    matches = [f for f in files if f.filename.rsplit('/',1)[-1].lower()=='data.xml'] or files
                    if len(matches) != 1 or matches[0].file_size > 12 * 1024 * 1024:
                        raise PreviewError('Нужна одна локальная смета в GSFX. Экспортируйте её отдельно в XML.')
                    data = archive.read(matches[0])
            result = _grid(_grand(data), ext[1:].upper())
            if len(result['rows']) < 2:
                raise PreviewError('В XML нет позиций локальной сметы.')
            return result
        if ext == '.csv':
            try:
                text = data.decode('utf-8-sig')
            except UnicodeDecodeError:
                text = data.decode('cp1251')
            # Score parsed records, not title lines or decimal commas inside quoted cells.
            def score(delimiter):
                reader = csv.reader(StringIO(text), delimiter=delimiter)
                return sum(len(row) >= 3 for row in islice(reader, 50))
            separator = max((';', '\t', ','), key=score)
            return _grid(csv.reader(StringIO(text), delimiter=separator), 'CSV')
        if ext in ('.xlsx','.xlsm'):
            import openpyxl
            with _archive(data):
                pass
            wb = openpyxl.load_workbook(BytesIO(data), read_only=True, data_only=True, keep_links=False)
            try:
                sheet = wb.active
                sheet.reset_dimensions()
                return _grid(sheet.iter_rows(values_only=True), 'Excel')
            finally:
                wb.close()
        raise PreviewError('Выберите PDF, XML, GSFX, CSV, XLSX или XLSM.')
    except PreviewError as exc:
        return {'error': str(exc)}
    except Exception:
        return {'error':'Не удалось прочитать смету. Проверьте формат и целостность файла.'}
