import unittest

from backend.features.document_recognition.requisites import (
    extract_document_date,
    normalize_authority_basis,
    parse_requisites,
)


CARD_LINES = """
Полное наименование: ООО «Строй Комплект»
ИНН: 2632012345
КПП: 263201001
ОГРН: 1232600001122
Юридический адрес: 355000, Ставропольский край, г. Ставрополь, ул. Ленина, 1
Телефон: +7 8652 12-34-56
Email: office@stroykomplekt.ru
Банк: ПАО Сбербанк
БИК: 040702615
р/с: 40702810900000001234
к/с: 30101810900000000615
Должность: Генеральный директор
ФИО: Иванов Иван Иванович
Основание: Устав
"""

TWO_COLUMN = """
ИНН
КПП
ОГРН
Телефон
Email
2632012345
263201001
1232600001122
+7 8652 12-34-56
office@stroykomplekt.ru
"""


class RequisitesParserTests(unittest.TestCase):
    def test_extracts_phone_email_and_genitive_basis(self):
        fields = parse_requisites(CARD_LINES)
        self.assertEqual(fields["inn"], "2632012345")
        self.assertEqual(fields["kpp"], "263201001")
        self.assertEqual(fields["ogrn"], "1232600001122")
        self.assertEqual(fields["phone"], "+7 8652 12-34-56")
        self.assertEqual(fields["email"], "office@stroykomplekt.ru")
        self.assertEqual(fields["signerBasis"], "Устава")
        self.assertIn("Ставрополь", fields["legalAddress"])

    def test_two_column_labels_then_values(self):
        fields = parse_requisites(TWO_COLUMN)
        self.assertEqual(fields["inn"], "2632012345")
        self.assertEqual(fields["kpp"], "263201001")
        self.assertEqual(fields["ogrn"], "1232600001122")
        self.assertEqual(fields["phone"], "+7 8652 12-34-56")
        self.assertEqual(fields["email"], "office@stroykomplekt.ru")

    def test_ogrn_slice_is_not_parsed_as_date(self):
        self.assertEqual(extract_document_date("ОГРН 1232600001122"), "")
        self.assertEqual(extract_document_date("ИНН 2632012345 от 2022-11-00"), "")
        self.assertEqual(extract_document_date("Договор от 30.06.2027"), "2027-06-30")

    def test_ustav_normalizes_to_genitive(self):
        self.assertEqual(normalize_authority_basis("Устав"), "Устава")
        self.assertEqual(normalize_authority_basis("Устава"), "Устава")
        self.assertEqual(normalize_authority_basis("Доверенность"), "Доверенности")
