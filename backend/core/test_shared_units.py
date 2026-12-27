from backend.core import shared
from backend.features.material_matching.names import _norm_key_text


def test_bag_abbreviations_normalize_to_meshok():
    shared.bind_main_dependencies(_norm_key_text=_norm_key_text)
    for unit in ("меш", "меш.", "мешки", "мешков", "мешок"):
        assert shared._norm_base_unit(unit) == "мешок"
