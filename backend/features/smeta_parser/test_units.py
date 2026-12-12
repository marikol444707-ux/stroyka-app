import unittest

from backend.features.smeta_parser.units import unglue_estimate_unit


class UnglueEstimateUnitTest(unittest.TestCase):
    def test_splits_a_unit_glued_to_the_next_word(self):
        self.assertEqual(unglue_estimate_unit("мтрубопроводасфасоннымичастями"), "м")
        self.assertEqual(unglue_estimate_unit("1задвижка"), "шт")
        self.assertEqual(unglue_estimate_unit("1кран"), "шт")

    def test_leaves_a_real_unit_alone(self):
        self.assertIsNone(unglue_estimate_unit("м2"))
        self.assertIsNone(unglue_estimate_unit("шт"))
        self.assertIsNone(unglue_estimate_unit("100 м2"))


if __name__ == "__main__":
    unittest.main()
