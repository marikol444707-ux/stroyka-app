"""Split a unit that Excel glued to the following word."""
import re

_PREFIXES = (
    ("м2", "м2"),
    ("м3", "м3"),
    ("шт", "шт"),
    ("кг", "кг"),
    ("м", "м"),
    ("т", "т"),
    ("л", "л"),
)
_TONNE_GLUED_NOTE = re.compile(
    r"^1(?:"
    r"т(?:конструкц|оборудован|арматур|металл|груз|стал|издел|материал|"
    r"бетон|раствор|щебн|песк|грунт|мусор|отход|сыпуч|трубопровод)"
    r"|тонн(?:а|ы|у)?[а-яё]{3,}"
    r")"
)
_SCALED_UNIT_WITH_NOTE = re.compile(
    r"^(?:10|100|1000|10000)(?:м2|м3|маш-ч|чел-ч|шт|кг|т|л|м)[а-яё]"
)


def unglue_estimate_unit(value):
    text = str(value or "").strip().replace("\xa0", " ")
    compact = re.sub(r"\s+", "", text.lower()).replace(".", "")
    compact = compact.replace("м²", "м2").replace("м³", "м3")
    spaced = re.sub(r"[\s.]+", " ", text.lower()).strip()
    # GRAND uses "1т груза" for loading and freight rates, not pieces.
    if compact in ("1тгруза", "1тгрузов", "1тоннагруза", "1тоннагрузов"):
        return "т"
    # "1 т конструкций" / "1т оборудования" are tonnes, not pieces.
    if (
        re.match(r"^1\s*т\s+[а-яё]", spaced)
        or re.match(r"^1\s*тонн(?:а|ы|у)?\s+[а-яё]", spaced)
        or _TONNE_GLUED_NOTE.match(compact)
    ):
        return "т"
    # Keep GESN multipliers: "100 м2 стяжки" must stay scalable, not collapse to "м2".
    if _SCALED_UNIT_WITH_NOTE.match(compact):
        return None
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
