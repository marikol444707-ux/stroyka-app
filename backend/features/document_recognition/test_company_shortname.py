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


    def test_expanded_bank_is_not_recipient(self):
        for bank_line in ('Банк получателя\nАкционерное общество «АЛЬФА-БАНК»',
                          'Наименование банка: Акционерное общество «АЛЬФА-БАНК»',
                          'Банк: АО «АЛЬФА-БАНК»'):
            with self.subTest(bank_line=bank_line):
                card = bank_line + '\nБИК: 044525593\nИНН: 1111111111\nПолучатель\nООО «Учебный подряд»\nИНН: 1234567890'
                for fields in (parse_requisites(card), _heuristic_extract(card)):
                    form = requisites_to_form(fields)
                    self.assertEqual(form['fullName'], 'ООО «Учебный подряд»')
                    self.assertEqual(form['shortName'], 'ООО «Учебный подряд»')
                    self.assertEqual(form['inn'], '1234567890')
                    self.assertEqual(form['bik'], '044525593')

    def test_inline_recipient_and_buyer_block(self):
        for separator in (': ', ' ', '\n'):
            with self.subTest(separator=separator):
                card = ('Банк получателя: АО «Банк»\nБИК: 044525593\nПолучатель' + separator +
                        'Общество с ограниченной ответственностью «Подряд»\nИНН: 1234567890\n'
                        'Покупатель: ООО «Другой»\nИНН: 1111111111')
                form = requisites_to_form(_heuristic_extract(card))
                self.assertEqual(form['fullName'], 'Общество с ограниченной ответственностью «Подряд»')
                self.assertEqual(form['shortName'], 'ООО «Подряд»')
                self.assertEqual(form['inn'], '1234567890')

    def test_company_card_label_value_columns_keep_alignment(self):
        card = ('Полное наименование\nКраткое наименование\nБанк\nИНН\n'
                'Общество с ограниченной ответственностью «Учебное»\nООО «УЧ»\n'
                'АО «Банк»\n1234567890')
        form = requisites_to_form(parse_requisites(card))
        self.assertEqual(form['fullName'], 'Общество с ограниченной ответственностью «Учебное»')
        self.assertEqual(form['shortName'], 'ООО «УЧ»')
        self.assertEqual(form['inn'], '1234567890')

    def test_bank_heading_without_recipient_does_not_invent_company(self):
        card = 'Банк получателя\nАО «Учебный банк»\nБИК: 044525593'
        self.assertEqual(requisites_to_form(_heuristic_extract(card))['fullName'], '')

    def test_recipient_identifiers_can_precede_name_without_crossing_bank_or_payer(self):
        for card in (
            'ИНН: 1234567890\nКПП: 123456789\nПолучатель: ООО «Подряд»',
            'Банк получателя: АО «Банк»\nИНН банка: 1111111111\n'
            'ИНН получателя: 1234567890 КПП получателя: 123456789\nПолучатель: ООО «Подряд»',
            'Плательщик: ООО «Другой»\nИНН: 1111111111\n'
            'Получатель: ООО «Подряд»\nИНН: 1234567890\nКПП: 123456789',
        ):
            with self.subTest(card=card):
                for fields in (parse_requisites(card), _heuristic_extract(card)):
                    self.assertEqual(fields['inn'], '1234567890')
                    self.assertEqual(fields['kpp'], '123456789')
                    self.assertEqual(fields['counterpartyName'], 'ООО «Подряд»')

    def test_name_is_matched_in_document_order_not_quote_priority(self):
        for expected in ('ИП Иванов Иван Иванович','ООО Восток','ООО «Восток»'):
            with self.subTest(expected=expected):
                card = expected + '\nИНН: 123456789012\nПокупатель: ООО «Заказчик»'
                for fields in (parse_requisites(card), _heuristic_extract(card)):
                    self.assertEqual(fields['counterpartyName'], expected)
                    self.assertEqual(fields['inn'], '123456789012')

    def test_delivery_recipient_is_not_payment_counterparty(self):
        for heading in ('Получатель груза', 'Получатель товара', 'Грузополучатель', 'Получатель доставки'):
            for with_inn in (True, False):
                with self.subTest(heading=heading, with_inn=with_inn):
                    card = ('Полное наименование: ООО «Продавец»\n' +
                            ('ИНН: 1234567890\n' if with_inn else '') +
                            heading + ': ООО «Склад»\nИНН: 9876543210\nКПП: 987654321')
                    for fields in (parse_requisites(card), _heuristic_extract(card)):
                        self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
                        self.assertEqual(fields['inn'], '1234567890' if with_inn else '')
                        self.assertEqual(fields['kpp'], '')

    def test_delivery_block_before_true_payment_recipient_is_excluded(self):
        card = ('Грузополучатель: ООО «Склад»\nИНН: 9876543210\nКПП: 987654321\n'
                'Банк получателя: АО «Банк»\nБИК: 044525593\n'
                'Получатель платежа: ООО «Подряд»\nИНН: 1234567890')
        for fields in (parse_requisites(card), _heuristic_extract(card)):
            self.assertEqual(fields['counterpartyName'], 'ООО «Подряд»')
            self.assertEqual(fields['inn'], '1234567890')
            self.assertEqual(fields['kpp'], '')
            self.assertEqual(fields['bik'], '044525593')

    def test_delivery_only_has_no_counterparty_identity(self):
        card = 'Получатель груза\nООО «Склад»\nИНН: 9876543210'
        for fields in (parse_requisites(card), _heuristic_extract(card)):
            self.assertEqual(fields['counterpartyName'], '')
            self.assertEqual(fields['inn'], '')

    def test_explicit_supplier_after_delivery_is_preserved(self):
        card = ('Грузополучатель: ООО «Склад»\nИНН: 9876543210\n'
                'Поставщик: ООО «Продавец»\nИНН: 1234567890\n'
                'Покупатель: ООО «Покупатель»\nИНН: 5555555555')
        fields = _heuristic_extract(card)
        self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
        self.assertEqual(fields['inn'], '1234567890')

    def test_seller_and_standalone_supplier_end_delivery_section(self):
        for heading in ('Продавец: ООО «Продавец»', 'Поставщик\nООО «Продавец»',
                        'Продавец ООО «Продавец»', 'Продавец\nООО «Продавец»'):
            with self.subTest(heading=heading):
                card = ('Грузополучатель: он же\n' + heading +
                        '\nИНН: 1234567890\nКПП: 123456789')
                for fields in (parse_requisites(card), _heuristic_extract(card)):
                    self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
                    self.assertEqual(fields['inn'], '1234567890')
                    self.assertEqual(fields['kpp'], '123456789')

    def test_supplier_bank_section_after_delivery_is_preserved(self):
        for heading in ('Банковские реквизиты поставщика', 'Банковские реквизиты',
                        'Реквизиты продавца:', 'Платёжные реквизиты исполнителя'):
            with self.subTest(heading=heading):
                card = ('Полное наименование: ООО «Продавец»\nИНН: 1234567890\n'
                        'Грузополучатель: он же\n' + heading +
                        '\nР/с: 40702810900000000001\nК/с: 30101810400000000225\nБИК: 044525225')
                for fields in (parse_requisites(card), _heuristic_extract(card)):
                    self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
                    self.assertEqual(fields['inn'], '1234567890')
                    self.assertEqual(fields['bankAccount'], '40702810900000000001')
                    self.assertEqual(fields['corrAccount'], '30101810400000000225')
                    self.assertEqual(fields['bik'], '044525225')

    def test_explicit_delivery_bank_requisites_are_not_supplier_bank(self):
        card = ('Полное наименование: ООО «Продавец»\nИНН: 1234567890\n'
                'Грузополучатель: ООО «Склад»\nБанк грузополучателя: АО «Банк»\n'
                'Банковские реквизиты получателя груза\nР/с: 40702810900000000001\nБИК: 044525225')
        for fields in (parse_requisites(card), _heuristic_extract(card)):
            self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
            self.assertEqual(fields['bankAccount'], '')
            self.assertEqual(fields['bik'], '')

    def test_supplier_and_payment_recipient_before_standalone_buyer(self):
        for heading in ('Покупатель', 'Покупатель ООО «Покупатель»', 'Заказчик',
                        'Плательщик', 'Покупатель: ООО «Покупатель»'):
            with self.subTest(heading=heading):
                card = ('Получатель: ООО «Продавец»\nИНН: 1234567890\nКПП: 123456789\n'
                        'Продавец\nООО «Продавец»\n' + heading +
                        '\nООО «Покупатель»\nИНН: 5555555555\nКПП: 555555555')
                for fields in (parse_requisites(card), _heuristic_extract(card)):
                    self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
                    self.assertEqual(fields['inn'], '1234567890')
                    self.assertEqual(fields['kpp'], '123456789')

    def test_repeated_seller_does_not_restore_bank_identity(self):
        for recipient_id in ('ИНН: 1234567890\nКПП: 123456789\n', ''):
            with self.subTest(recipient_id=recipient_id):
                card = ('Банк получателя: АО «Банк»\nБИК: 044525593\n'
                        'ИНН: 1111111111\nКПП: 111111111\n'
                        'Получатель: ООО «Продавец»\n' + recipient_id +
                        'Продавец: ООО «Продавец»')
                for fields in (parse_requisites(card), _heuristic_extract(card)):
                    self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
                    self.assertEqual(fields['inn'], '1234567890' if recipient_id else '')
                    self.assertEqual(fields['kpp'], '123456789' if recipient_id else '')
                    self.assertEqual(fields['bik'], '044525593')

    def test_different_payment_recipient_cannot_supply_seller_identifiers(self):
        card = ('Банк получателя: АО «Банк»\nИНН: 1111111111\n'
                'Получатель: ООО «Другое»\nИНН: 9876543210\nКПП: 987654321\n'
                'Продавец: ООО «Продавец»\nПокупатель\nООО «Покупатель»\nИНН: 5555555555')
        for fields in (parse_requisites(card), _heuristic_extract(card)):
            self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
            self.assertEqual(fields['inn'], '')
            self.assertEqual(fields['kpp'], '')

    def test_seller_identifiers_have_priority_over_repeated_recipient(self):
        card = ('Получатель: ООО «Продавец»\nИНН: 9876543210\nКПП: 987654321\n'
                'Продавец: ООО «Продавец»\nИНН: 1234567890\nКПП: 123456789\n'
                'Покупатель\nООО «Покупатель»\nИНН: 5555555555')
        for fields in (parse_requisites(card), _heuristic_extract(card)):
            self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
            self.assertEqual(fields['inn'], '1234567890')
            self.assertEqual(fields['kpp'], '123456789')

    def test_explicit_party_identifiers_after_bank_are_preserved(self):
        for heading,owner in (('Получатель: ООО «Продавец»','получателя'),
                              ('Получатель платежа: ООО «Продавец»','получателя платежа'),
                              ('Поставщик: ООО «Продавец»','поставщика'),
                              ('Продавец: ООО «Продавец»','продавца')):
            with self.subTest(heading=heading):
                card = (heading + '\nБанк: АО «Банк»\nБИК: 044525593\n'
                        'ИНН банка: 1111111111\nКПП: 111111111\n'
                        'ИНН ' + owner + ': 1234567890\nКПП ' + owner + ': 123456789\n'
                        'Покупатель\nООО «Покупатель»\nИНН: 5555555555')
                for fields in (parse_requisites(card), _heuristic_extract(card)):
                    self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
                    self.assertEqual(fields['inn'], '1234567890')
                    self.assertEqual(fields['kpp'], '123456789')
                    self.assertEqual(fields['bik'], '044525593')

    def test_other_party_qualified_identifiers_do_not_leak_into_selected_identity(self):
        card = ('Продавец: ООО «Продавец»\nИНН банка: 1111111111\n'
                'КПП покупателя: 555555555\nБанк: АО «Банк»\nИНН: 9999999999\n'
                'Покупатель: ООО «Покупатель»\nИНН поставщика: 7777777777')
        for fields in (parse_requisites(card), _heuristic_extract(card)):
            self.assertEqual(fields['counterpartyName'], 'ООО «Продавец»')
            self.assertEqual(fields['inn'], '')
            self.assertEqual(fields['kpp'], '')

    def test_explicit_supplier_columnar_card_preserves_full_and_short_name(self):
        for heading in ('Поставщик:', 'Продавец', 'Получатель'):
            with self.subTest(heading=heading):
                card = (heading + '\nПолное наименование\nКраткое наименование\nБанк\nИНН\n'
                        'Общество с ограниченной ответственностью «Учебное»\n'
                        'ООО «УЧ»\nАО «Банк»\n1234567890\n'
                        'Покупатель\nООО «Другой»\nИНН: 5555555555')
                for fields in (parse_requisites(card), _heuristic_extract(card)):
                    self.assertEqual(fields['counterpartyName'], 'Общество с ограниченной ответственностью «Учебное»')
                    self.assertEqual(fields['counterpartyShortName'], 'ООО «УЧ»')
                    self.assertEqual(fields['inn'], '1234567890')
                    self.assertEqual(fields['bank'], 'АО «Банк»')

    def test_incomplete_supplier_columns_do_not_borrow_buyer_values(self):
        card = ('Поставщик:\nПолное наименование\nКраткое наименование\nБанк\nИНН\n'
                'Покупатель\nООО «Другой»\nИНН: 5555555555')
        for fields in (parse_requisites(card), _heuristic_extract(card)):
            self.assertEqual(fields['inn'], '')
            self.assertNotEqual(fields['counterpartyName'], 'ООО «Другой»')

    def test_explicit_supplier_name_preserves_punctuation_and_one_letter(self):
        for heading in ('Поставщик: ', 'Продавец ', 'Исполнитель:\n', 'Подрядчик: '):
            for name in ('ООО «Я»', 'ООО "Я"', 'ООО Рога, Копыта', 'ООО «Новый адрес»'):
                with self.subTest(heading=heading, name=name):
                    card = (heading + name + ' ИНН 1234567890\n'
                            'Покупатель: ООО «Другой»\nИНН: 5555555555')
                    for fields in (parse_requisites(card), _heuristic_extract(card)):
                        self.assertEqual(fields['counterpartyName'], name)
                        self.assertEqual(fields['inn'], '1234567890')

    def test_explicit_full_name_field_remains_preferred_over_short_heading(self):
        card = ('Поставщик: ООО «Я»\nПолное наименование: Общество с ограниченной '
                'ответственностью «Я»\nКраткое наименование: ООО «Я»\nИНН: 1234567890')
        for fields in (parse_requisites(card), _heuristic_extract(card)):
            self.assertEqual(fields['counterpartyName'], 'Общество с ограниченной ответственностью «Я»')
            self.assertEqual(fields['counterpartyShortName'], 'ООО «Я»')

    def test_seller_identifiers_before_heading(self):
        for heading in ('Продавец: ', 'Поставщик ', 'Исполнитель:\n'):
            card = ('ИНН: 1234567890\nКПП: 123456789\nОГРН: 1234567890123\n'
                    + heading + 'ООО «Продавец»')
            for fields in (parse_requisites(card), _heuristic_extract(card)):
                self.assertEqual(fields['inn'], '1234567890')
                self.assertEqual(fields['kpp'], '123456789')
                self.assertEqual(fields['ogrn'], '1234567890123')

    def test_seller_heading_does_not_restore_competing_prefix(self):
        for prefix in ('Банк: АО «Банк»', 'Покупатель: ООО «Другой»',
                       'Получатель: ООО «Другой»', 'ИНН покупателя: 5555555555'):
            card = (prefix + '\nИНН: 5555555555\nКПП: 555555555\n'
                    'ОГРН продавца: 1234567890123\nПродавец: ООО «Продавец»')
            for fields in (parse_requisites(card), _heuristic_extract(card)):
                self.assertEqual(fields['inn'], '')
                self.assertEqual(fields['kpp'], '')
                self.assertEqual(fields['ogrn'], '1234567890123')

    def test_seller_heading_prioritizes_own_ids_and_rejects_ambiguous_prefix(self):
        card = ('ИНН: 1111111111\nИНН: 2222222222\nКПП: 111111111\n'
                'Поставщик: ООО «Продавец»\nКПП: 123456789')
        for fields in (parse_requisites(card), _heuristic_extract(card)):
            self.assertEqual(fields['inn'], '')
            self.assertEqual(fields['kpp'], '123456789')
