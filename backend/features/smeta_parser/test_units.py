import unittest

from backend.features.smeta_parser.units import unglue_estimate_unit


class UnglueEstimateUnitTest(unittest.TestCase):
    def test_splits_a_unit_glued_to_the_next_word(self):
        self.assertEqual(unglue_estimate_unit("мтрубопроводасфасоннымичастями"), "м")
        self.assertEqual(unglue_estimate_unit("1задвижка"), "шт")
        self.assertEqual(unglue_estimate_unit("1кран"), "шт")
        self.assertEqual(unglue_estimate_unit("1труба"), "шт")
        self.assertEqual(unglue_estimate_unit("1 точка"), "шт")
        self.assertEqual(unglue_estimate_unit("1 теплообменник"), "шт")
        self.assertEqual(unglue_estimate_unit("1 термостат"), "шт")
        self.assertEqual(unglue_estimate_unit("1 табличка"), "шт")

    def test_leaves_a_real_unit_alone(self):
        self.assertIsNone(unglue_estimate_unit("м2"))
        self.assertIsNone(unglue_estimate_unit("шт"))
        self.assertIsNone(unglue_estimate_unit("100 м2"))

    def test_keeps_gesn_multipliers_when_the_measure_has_a_note(self):
        for unit in (
            "100 м2 оштукатуриваемой поверхности",
            "100 м2 стяжки",
            "100 м2 покрытия",
            "100 м2 окрашиваемой поверхности",
            "100 м2 поверхности облицовки",
            "100 м2 поверхности воздуховодов",
            "100м2стяжки",
            "100 м3 грунта",
            "10 м2 покрытия",
            "1000 м2 покрытия",
            "10000 м2 покрытия",
            "100 м трубопровода",
            "1000 шт изделий",
            "100 кг смеси",
            "10 м3 кладки",
        ):
            with self.subTest(unit=unit):
                self.assertIsNone(unglue_estimate_unit(unit))

    def test_tonne_measures_with_a_note_are_not_pieces(self):
        for unit in (
            "1 т конструкций",
            "1 т оборудования",
            "1 т арматуры",
            "1 т металла",
            "1т конструкций",
            "1 т. груза",
            "1т груза",
            "1 тонна конструкций",
            "1тконструкций",
            "1тоборудования",
        ):
            with self.subTest(unit=unit):
                self.assertEqual(unglue_estimate_unit(unit), "т")


if __name__ == "__main__":
    unittest.main()
