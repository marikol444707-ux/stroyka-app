import base64
import io
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from pypdf import PdfWriter
from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject

from . import scan_helpers


def pdf_document(texts):
    writer = PdfWriter()
    for text in texts:
        page = writer.add_blank_page(width=400, height=500)
        if text:
            font = DictionaryObject({
                NameObject('/Type'): NameObject('/Font'),
                NameObject('/Subtype'): NameObject('/Type1'),
                NameObject('/BaseFont'): NameObject('/Helvetica'),
            })
            page[NameObject('/Resources')] = DictionaryObject({
                NameObject('/Font'): DictionaryObject({NameObject('/F1'): writer._add_object(font)})})
            stream = DecodedStreamObject()
            stream.set_data(('BT /F1 12 Tf 25 450 Td (' + text + ') Tj ET').encode('ascii'))
            page[NameObject('/Contents')] = writer._add_object(stream)
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


class InvoicePdfTextFallbackTests(unittest.TestCase):
    def parts(self, pages):
        data = base64.b64encode(pdf_document(pages)).decode('ascii')
        with patch.object(scan_helpers, '_render_invoice_scan_pdf_pages', return_value=[]):
            return scan_helpers._invoice_scan_ai_content({'mimeType':'application/pdf','data':data}, 1, 1)

    def test_text_pdf_without_renderer_keeps_all_pages_and_masks(self):
        parts = self.parts(['Invoice 42. Cement 2 bags. Account 40817810099910004312',
                            'Sand 5 bags. Total 120.00'])
        self.assertTrue(all(part.kind == 'text' for part in parts))
        text = '\n'.join(part.value for part in parts)
        self.assertIn('Cement 2 bags', text)
        self.assertIn('Sand 5 bags', text)
        self.assertNotIn('40817810099910004312', text)
        self.assertIn('без визуального рендера', text)

    def test_does_not_skip_blank_or_unreadable_pages_or_page_limit(self):
        for pages in (['Invoice', ''], ['Invoice']*7, [''], ['A'*24001]):
            with self.subTest(pages=len(pages)), self.assertRaises(HTTPException) as error:
                self.parts(pages)
            self.assertEqual(error.exception.status_code, 422)
