import unittest

from backend.features.invoice_scan.upd_text import parse_upd_text, read_upd_pdf


TEXT = """Универсальный передаточный документ Статус: 1
Счет-фактура № А-17 от 14 марта 2026 г.
Продавец Тестовый завод (2) ИНН/КПП продавца 0000000000/000000000
Покупатель Учебный объект (6) ИНН/КПП покупателя 1111111111/111111111
10а 11
К-1 1 Грунт для стен - 166 кг 2 50,00 100,00 без акциза 5% 5,00 105,00 - - -
К-2 2 Кисть - 796 шт 1 20,00 20,00 без акциза 5% 1,00 21,00 - - -
Всего к оплате 120,00 Х 6,00 126,00"""


class UpdReviewTest(unittest.TestCase):
    def test_one_document_and_explicit_rate(self):
        draft = parse_upd_text(TEXT)
        self.assertEqual(draft["supplierInn"], "0000000000")
        self.assertEqual(draft["buyerInn"], "1111111111")
        self.assertEqual(draft["date"], "2026-03-14")
        self.assertEqual(draft["number"], "А-17")
        self.assertEqual(draft["vatRate"], 5)
        self.assertEqual(draft["items"][0]["price"], 52.5)
        self.assertEqual(draft["items"][1]["name"], "Кисть")

    def test_no_guessing_missing_or_inconsistent_values(self):
        for text in (TEXT * 2, TEXT.replace("126,00", "126,01"), TEXT.replace("К-2 2", "К-2 3"),
                     TEXT.replace("2 50,00", "3 50,00"), TEXT.replace("14 марта", "31 февраля"),
                     TEXT.replace("1111111111", ""), TEXT.replace("5%", "22%")):
            with self.subTest(text=text):
                self.assertIsNone(parse_upd_text(text))

    def test_images_and_batches_keep_their_existing_path(self):
        self.assertIsNone(read_upd_pdf([{"mimeType": "image/jpeg"}]))
        self.assertIsNone(read_upd_pdf([{"mimeType": "application/pdf"}] * 2))
