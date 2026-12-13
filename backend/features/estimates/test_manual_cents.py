import unittest
from .calculations import _estimate_sections_total_for_summary as total

class ManualRows(unittest.TestCase):
    def test_sum_rounded_rows_and_ignore_invalid_manual_signs(self):
        row = dict(quantity=2.5,priceWork=333.33)
        self.assertEqual(total([{'items':[row,row]}]), 833.33 + 833.33)
        self.assertEqual(total([{'items':[dict(quantity=-1,priceWork=-1)]}]),0)
