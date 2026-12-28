import unittest

from .requisites import parse_requisites, requisites_to_form
from .routes import _heuristic_extract, _merge_fields


class CompanyShortNameTests(unittest.TestCase):
    def test_known_legal_forms_keep_suffix_and_full_name(self):
        for full, short in (
            ('Общество с ограниченной ответственностью «Учебный подряд»', 'ООО «Учебный подряд»'),
            ('Акционерное общество "Учебное"', 'АО "Учебное"'),
            ('Публичное акционерное общество «Учебное»', 'ПАО «Учебное»'),
            ('Индивидуальный предприниматель Иванов Иван Иванович', 'ИП Иванов Иван Иванович'),
            ('Открытое акционерное общество Учебное', 'ОАО Учебное'),
            ('ООО «Учебное»', 'ООО «Учебное»'),
            ('Производственный кооператив Учебный', 'Производственный кооператив Учебный'),
        ):
            with self.subTest(full=full):
                fields = _heuristic_extract('Полное наименование организации: ' + full + '\nИНН: 1234567890')
                form = requisites_to_form(_merge_fields({}, fields))
                self.assertEqual(form['fullName'], full)
                self.assertEqual(form['shortName'], short)
                self.assertEqual(form['inn'], '1234567890')

    def test_explicit_abbreviation_wins_regardless_of_line_order(self):
        full = 'Общество с ограниченной ответственностью «Учебный подряд Юг»'
        for card in (
            'Сокращенное фирменное наименование: ООО «УПЮ»\nПолное фирменное наименование: ' + full,
            'Полное наименование\nКраткое наименование\n' + full + '\nООО «УПЮ»',
        ):
            fields = _heuristic_extract(card)
            form = requisites_to_form(_merge_fields({}, fields))
            self.assertEqual(form['fullName'], full)
            self.assertEqual(form['shortName'], 'ООО «УПЮ»')

    def test_unlabeled_full_name_and_existing_manual_value(self):
        full = 'Общество с ограниченной ответственностью «Учебное»'
        form = requisites_to_form(parse_requisites(full+'\nИНН: 1234567890'))
        self.assertEqual(form['shortName'], 'ООО «Учебное»')
        self.assertEqual(form['fullName'], full)
        self.assertEqual(requisites_to_form({'fullName':full,'shortName':'Моё сокращение'})['shortName'], 'Моё сокращение')

    def test_ai_cannot_mix_short_name_from_different_party(self):
        fields = _heuristic_extract('Полное наименование: Общество с ограниченной ответственностью «Учебное»\n'
                                    'Краткое наименование: ООО «УЧ»')
        merged = _merge_fields({'counterpartyName':'ООО «Другое»'}, fields)
        self.assertEqual(requisites_to_form(merged)['shortName'], 'ООО «Другое»')
        same_party = _merge_fields({'counterpartyName':'ООО «УЧ»'}, fields)
        self.assertEqual(requisites_to_form(same_party)['fullName'], fields['counterpartyName'])
        merged = _merge_fields({'counterpartyName':fields['counterpartyName']}, fields)
        self.assertEqual(requisites_to_form(merged)['shortName'], 'ООО «УЧ»')

    def test_empty_or_bare_legal_form_not_invented(self):
        self.assertEqual(requisites_to_form({})['shortName'], '')
        self.assertEqual(requisites_to_form({'counterpartyName':'Общество с ограниченной ответственностью'})['shortName'],
                         'Общество с ограниченной ответственностью')
