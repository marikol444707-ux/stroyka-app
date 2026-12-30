import unittest
from io import BytesIO
from zipfile import ZipFile

import openpyxl
from .routes import register_smeta_parser_module
from .test_routes import FakeApp, FakeUpload
from .document_preview import _pdf_rows


class DocumentPreviewTests(unittest.TestCase):
    def setUp(self):
        app = FakeApp()
        register_smeta_parser_module(app, {'get_current_user': lambda: {}})
        self.parse = app.routes[('POST', '/parse-smeta')]

    def test_project_pdf_text_and_columns(self):
        from reportlab.pdfgen.canvas import Canvas
        buf = BytesIO()
        pdf = Canvas(buf)
        pdf.drawString(50, 700, 'Cable tray | m | 3.15 | 20')
        pdf.save()
        file = lambda: FakeUpload('estimate.PDF', buf.getvalue())
        self.assertIn('Cable tray', self.parse(file(), preview='source')['text'])
        result = self.parse(file(), preview='columns')
        self.assertEqual(result['rows'], [['Cable tray', 'm', '3.15', '20']])
        self.assertNotIn('id', result)
        self.assertEqual(list(_pdf_rows('1. Кабель силовой м 1,25 20 25')), [['Кабель силовой','м','1,25','20','25']])

    def test_unsupported_sources_do_not_invent_lines(self):
        from pypdf import PdfWriter
        pdf = PdfWriter()
        pdf.add_blank_page(width=100, height=100)
        for password in ('', 'test-only'):
            buf = BytesIO()
            if password:
                pdf.encrypt(password)
            pdf.write(buf)
            self.assertIn('error', self.parse(FakeUpload('scan.pdf', buf.getvalue()), preview='source'))
        self.assertIn('error', self.parse(FakeUpload('table.csv', b'a;b;c'), preview='source'))

    def test_grand_xml_and_gsfx_do_not_duplicate_resources(self):
        xml = """<Doc xmlns="urn:test"><Chapter Caption="Электрика">
          <Position Caption="Монтаж" Code="А1" Units="100 м">
           <Quantity Result="1,5"/><PriceCurr PZ="900"/>
           <Resources><Position Caption="Вложенная" Qty="5"/></Resources>
          </Position></Chapter></Doc>""".encode()
        buf = BytesIO()
        with ZipFile(buf, 'w') as archive:
            archive.writestr('Data.xml', xml)
            archive.writestr('Metadata.xml', b'<Meta/>')
        for name, data in [('file.xml', xml), ('file.gsfx', buf.getvalue())]:
            result = self.parse(FakeUpload(name,data), preview='columns')
            self.assertEqual(result['rows'][1:], [['Электрика','А1','Монтаж','100 м','1,5','900']])

    def test_spreadsheet_and_legacy_csv(self):
        book = openpyxl.Workbook()
        book.active.append(['Работа','м',0.25,'=3*5'])
        buf = BytesIO()
        book.save(buf)
        for name, data in [('a.xlsx', buf.getvalue()), ('b.csv','Работа;м;0.25'.encode('cp1251'))]:
            self.assertEqual(self.parse(FakeUpload(name,data),preview='columns')['rows'], [['Работа','м','0.25']])

    def test_reject_invalid_or_ambiguous_files_without_partial_results(self):
        buf = BytesIO()
        with ZipFile(buf, 'w') as archive:
            for name in ('one.xml', 'two.xml'):
                archive.writestr(name, b'<Doc/>')
        for name, data in [('x.gsfx',buf.getvalue()), ('a.xml',b'<!DOCTYPE Doc><Doc/>'),
                           ('a.csv', b'a;b;c\n'*5001), ('a.pdf',b'bad'),
                           ('a.csv','Акт о приёмке выполненных работ;1;2'.encode())]:
            result = self.parse(FakeUpload(name,data),preview='columns')
            self.assertEqual(set(result), {'error'})

    def test_csv_titles_and_decimal_commas_do_not_choose_the_separator(self):
        for sep in (';', '\t', ','):
            table = 'Проект, корпус 1\nСмета\n' + sep.join(['Наименование','Единица','Количество']) + '\n'
            table += sep.join(['"Монтаж, кабель"','100 м','"2,5"'])
            data = self.parse(FakeUpload('sm.csv',table.encode()),preview='columns')
            self.assertEqual(data['rows'][-1], ['Монтаж, кабель','100 м','2,5'])

    def test_pdf_preserves_unit_multiplier_and_does_not_consume_model_number(self):
        for unit in ('100 м', '10 шт.', '1000м²'):
            line = f'1. Монтаж кабеля {unit} 2,5 137,35 343,38'
            self.assertEqual(list(_pdf_rows(line)), [['Монтаж кабеля',unit,'2,5','137,35','343,38']])
        self.assertEqual(list(_pdf_rows('Провод 220 м 1 2 2'))[0][:2], ['Провод 220','м'])
