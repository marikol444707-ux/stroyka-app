"""Split a unit that Excel glued to the following word."""
import re

_PREFIXES = (
    ("100м2", "м2"),
    ("100м3", "м3"),
    ("м2", "м2"),
    ("м3", "м3"),
    ("шт", "шт"),
    ("кг", "кг"),
    ("м", "м"),
    ("т", "т"),
    ("л", "л"),
)


def unglue_estimate_unit(value):
    text = str(value or "").strip().replace("\xa0", " ")
    compact = re.sub(r"\s+", "", text.lower()).replace(".", "")
    compact = compact.replace("м²", "м2").replace("м³", "м3")
    # GRAND uses "1т груза" for loading and freight rates, not pieces.
    if compact in ("1тгруза", "1тгрузов", "1тоннагруза", "1тоннагрузов"):
        return "т"
    if re.match(r"^1[а-яё]{2,}$", compact):
        return "шт"
    if len(compact) < 8:
        return None
    for prefix, normalized in _PREFIXES:
        if (
            compact.startswith(prefix)
            and len(compact) > len(prefix)
            and compact[len(prefix)].isalpha()
        ):
            return normalized
    return None
