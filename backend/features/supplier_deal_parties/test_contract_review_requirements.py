import datetime as dt
import unittest

from .supplier_originals import review_rejection


def snapshot(**party):
    base = {'fullName': 'Компания', 'inn': '7701234567', 'basis': 'Устава', 'ks': '30101810000000000001'}
    base.update(party)
    today = dt.date.today().isoformat()
    return {
        'buyer': dict(base),
        'supplier': dict(base),
        'applicability': {'scope': 'company', 'projectId': None, 'term': 'open_ended',
                          'startsOn': today, 'endsOn': None},
    }


class ReviewRejectionTest(unittest.TestCase):
    def test_empty_basis_and_correspondent_account_are_named_when_the_card_has_them(self):
        saved = snapshot(basis='', ks='')
        card = {'basis': 'Устава', 'ks': '30101810000000000001'}
        message = review_rejection(saved, card, card)
        self.assertIn('Основание полномочий', message)
        self.assertIn('Корреспондентский счёт', message)
        self.assertIn('Покупатель', message)
        self.assertIn('Поставщик', message)
        self.assertIn('не отмечен проверенным', message)

    def test_empty_card_does_not_invent_a_requirement(self):
        saved = snapshot(basis='', ks='')
        self.assertIsNone(review_rejection(saved, {}, {}))

    def test_matching_card_can_be_marked_reviewed(self):
        saved = snapshot()
        card = {'basis': 'Устава', 'ks': '30101810000000000001', 'fullName': 'Компания'}
        self.assertIsNone(review_rejection(saved, card, card))

    def test_future_start_is_a_clear_error(self):
        saved = snapshot()
        saved['applicability'] = {**saved['applicability'], 'startsOn': '2999-01-01'}
        message = review_rejection(saved, {}, {})
        self.assertIn('Дата начала ещё не наступила', message)
