"""Material name matching helpers moved verbatim from backend/main.py.

main.py re-exports these names so existing callers keep working.
"""

import re


def _norm_key_text(value: str) -> str:
    import re
    return re.sub(r"\s+", " ", re.sub(r"[.,;:()«»\"'`/\\]+", " ", str(value or "").lower())).strip()


def _is_invoice_consumable_material(name: str) -> bool:
    tokens = _material_match_tokens(name or "")
    consumables = {
        "валик", "ролик", "кисть", "шпатель", "нож", "лезвие", "ведро",
        "ванночка", "лоток", "ручка", "держатель", "скребок", "терка",
        "наждачка", "шкурка", "перчатки", "мешок", "пакет", "пленка",
        "скотч", "маркер", "карандаш", "канцелярский", "лопата", "черенок",
        "шнур", "бур", "зубило", "планинг", "сверло", "диск", "круг",
        "бита", "коронка", "полотно", "насадка", "щетка", "шнурка",
    }
    return bool(tokens.intersection(consumables))

_MATERIAL_MATCH_STOPWORDS = {
    "гост", "ту", "сорт", "марка", "тип", "вид", "цвет", "размер", "разм",
    "мм", "см", "м", "шт", "кг", "л", "т", "для", "при", "под", "над", "без",
    "основная", "объект", "материал", "материалы", "позиция", "работы", "работа",
    "комплект", "комплекта", "комплектов", "изделие", "изделия", "серия",
    "упак", "упаковка", "пач", "пачка", "пар", "рул", "рулон", "бухта",
    "белый", "белая", "белое", "черный", "черная", "черное", "серый", "серая",
}

def _material_match_tokens(name: str) -> set[str]:
    text = _norm_key_text(name or "")
    tokens: set[str] = set()
    for raw in text.split():
        token = raw.strip()
        if len(token) < 2 or token in _MATERIAL_MATCH_STOPWORDS:
            continue
        if token.isdigit() and len(token) <= 1:
            continue
        if re.fullmatch(r"\d{4,}", token) and token.startswith(("13", "20")):
            continue
        dimension_token = token.replace("х", "x").replace("*", "x")
        if re.fullmatch(r"\d+(?:x\d+){1,3}", dimension_token):
            tokens.add(dimension_token)
            continue
        stem = token
        if stem.startswith("керамогран"):
            tokens.update({"керамогранит", "гранит", "керамическ"})
        elif stem.startswith("gres") or stem.startswith("porcelain"):
            tokens.update({"керамическ", "плитка"})
        elif stem.startswith("livorno") or stem.startswith("ливорн"):
            tokens.update({"livorno", "керамогранит", "плитка"})
        elif stem.startswith("axima") or stem.startswith("аксима"):
            tokens.update({"axima", "керамогранит", "плитка"})
        elif stem.startswith("керамич"):
            tokens.add("керамическ")
        elif stem.startswith("гранит"):
            tokens.add("гранит")
        elif stem.startswith("металлочереп") or stem.startswith("черепиц"):
            tokens.update({"металлочерепица", "черепица", "кровля"})
        elif stem.startswith("монтер") or stem.startswith("monter"):
            tokens.update({"монтеррей", "металлочерепица", "черепица", "кровля"})
        elif stem.startswith("гкл") or stem.startswith("гипсокарт"):
            tokens.update({"гкл", "гипсокартон"})
        elif stem.startswith("гипрок"):
            tokens.update({"гкл", "гипсокартон"})
        elif stem.startswith("гвл") or stem.startswith("гипсовол"):
            tokens.update({"гвл", "гипсоволокно"})
        elif stem.startswith("аквапан"):
            tokens.update({"аквапанель", "лист"})
        elif stem.startswith("цемент"):
            tokens.add("цемент")
        elif "цемент" in stem:
            tokens.add("цемент")
        elif stem.startswith("смес"):
            tokens.add("смесь")
        elif stem.startswith("пескобетон"):
            tokens.update({"пескобетон", "бетон", "смесь"})
        elif stem.startswith("наливн"):
            tokens.update({"наливной", "смесь"})
        elif stem.startswith("ровнител"):
            tokens.update({"ровнитель", "смесь"})
        elif stem.startswith("затир"):
            tokens.update({"затирка", "смесь"})
        elif stem.startswith("ротб"):
            tokens.update({"ротбанд", "штукатурка", "смесь"})
        elif stem.startswith("хабез"):
            tokens.update({"хабез", "штукатурка", "смесь"})
        elif stem.startswith("старт"):
            tokens.update({"старт", "штукатурка", "шпатлевка", "смесь"})
        elif stem.startswith("кнауф") or stem.startswith("knauf"):
            tokens.add("кнауф")
        elif stem.startswith("песк"):
            tokens.add("песок")
        elif stem.startswith("бетон"):
            tokens.add("бетон")
        elif stem.startswith("глаз"):
            tokens.add("глазур")
        elif stem.startswith("матов") or stem.startswith("неполир"):
            tokens.add("матов")
        elif stem.startswith("полир"):
            tokens.add("полир")
        elif stem.startswith("плит"):
            tokens.add("плитка")
        elif stem.startswith("кле"):
            tokens.add("клей")
        elif stem.startswith("грунт"):
            tokens.add("грунтовка")
        elif stem.startswith("штукатур"):
            tokens.add("штукатурка")
        elif stem.startswith("шпатлев") or stem.startswith("шпаклев"):
            tokens.add("шпатлевка")
        elif stem.startswith("профил"):
            tokens.add("профиль")
        elif stem in {"пн", "пп", "пс", "псу", "cd", "ud", "cw", "uw"}:
            tokens.update({"профиль", stem})
        elif stem.startswith("угол"):
            tokens.update({"уголок", "профиль"})
        elif stem.startswith("подвес"):
            tokens.update({"подвес", "профиль"})
        elif stem.startswith("маяк") or stem.startswith("маяч"):
            tokens.update({"маяк", "профиль"})
        elif stem.startswith("рейк"):
            tokens.add("рейка")
        elif stem.startswith("лент"):
            tokens.add("лента")
        elif stem.startswith("серпян"):
            tokens.add("серпянка")
        elif stem.startswith("саморез") or stem.startswith("самонар"):
            tokens.update({"саморез", "крепеж"})
        elif stem.startswith("шуруп"):
            tokens.update({"саморез", "крепеж"})
        elif stem.startswith("прессшайб"):
            tokens.update({"прессшайба", "саморез", "крепеж"})
        elif stem.startswith("анкер"):
            tokens.update({"анкер", "крепеж"})
        elif stem.startswith("болт"):
            tokens.update({"болт", "крепеж"})
        elif stem.startswith("гайк"):
            tokens.update({"гайка", "крепеж"})
        elif stem.startswith("шайб"):
            tokens.update({"шайба", "крепеж"})
        elif stem.startswith("кабел"):
            tokens.add("кабель")
        elif stem.startswith("провод"):
            tokens.add("провод")
        elif stem.startswith("светиль") or stem.startswith("табло"):
            tokens.update({"светильник", "свет"})
        elif stem.startswith("светодиод") or stem in {"led", "лед"}:
            tokens.update({"светильник", "светодиод", "свет"})
        elif stem.startswith("ламп"):
            tokens.update({"лампа", "свет"})
        elif stem.startswith("прожектор"):
            tokens.update({"прожектор", "светильник", "свет"})
        elif stem.startswith("розет"):
            tokens.add("розетка")
        elif stem.startswith("выключ"):
            tokens.add("выключатель")
        elif stem.startswith("автомат") or stem.startswith("узо") or stem.startswith("дифавтомат"):
            tokens.update({"автомат", "электрика"})
        elif stem.startswith("щит"):
            tokens.update({"щит", "электрика"})
        elif stem.startswith("гофр"):
            tokens.update({"гофра", "труба", "электрика"})
        elif stem.startswith("втул"):
            tokens.add("втулка")
        elif stem.startswith("хомут"):
            tokens.update({"хомут", "крепеж"})
        elif stem.startswith("скоб"):
            tokens.update({"скоба", "крепеж"})
        elif stem.startswith("труб"):
            tokens.add("труба")
        elif stem.startswith("ппр") or stem.startswith("ppr") or stem.startswith("полипроп"):
            tokens.update({"труба", "полипропилен"})
        elif stem.startswith("канализ"):
            tokens.update({"труба", "канализация"})
        elif stem.startswith("радиатор"):
            tokens.add("радиатор")
        elif stem.startswith("бимет"):
            tokens.update({"радиатор", "биметалл"})
        elif stem.startswith("фитинг"):
            tokens.update({"фитинг", "инженерия"})
        elif stem.startswith("муфт"):
            tokens.update({"муфта", "фитинг", "инженерия"})
        elif stem.startswith("тройник"):
            tokens.update({"тройник", "фитинг", "инженерия"})
        elif stem.startswith("отвод"):
            tokens.update({"отвод", "фитинг", "инженерия"})
        elif stem.startswith("нипп"):
            tokens.update({"ниппель", "фитинг", "инженерия"})
        elif stem.startswith("переход"):
            tokens.update({"переход", "фитинг", "инженерия"})
        elif stem.startswith("заглуш"):
            tokens.update({"заглушка", "фитинг", "инженерия"})
        elif stem.startswith("коллект"):
            tokens.update({"коллектор", "инженерия"})
        elif stem.startswith("клапан"):
            tokens.update({"клапан", "инженерия"})
        elif stem.startswith("американ"):
            tokens.update({"американка", "фитинг", "инженерия"})
        elif stem.startswith("воздухоотв"):
            tokens.update({"воздухоотводчик", "радиатор", "инженерия"})
        elif stem.startswith("кран"):
            tokens.update({"кран", "инженерия"})
        elif stem.startswith("креп"):
            tokens.add("крепеж")
        elif stem.startswith("скреп"):
            tokens.update({"скрепа", "крепеж"})
        elif stem.startswith("дюб") or "дюб" in stem:
            tokens.update({"дюбель", "крепеж"})
        elif stem.startswith("клин"):
            tokens.update({"клин", "крепеж"})
        elif stem.startswith("кроншт"):
            tokens.update({"кронштейн", "крепеж"})
        elif stem.startswith("направл"):
            tokens.update({"направляющая", "профиль"})
        elif stem.startswith("доск"):
            tokens.add("доска")
        elif stem.startswith("брус"):
            tokens.add("брус")
        elif stem.startswith("фанер"):
            tokens.add("фанера")
        elif stem.startswith("осп") or stem.startswith("osb"):
            tokens.add("осп")
        elif stem.startswith("армат"):
            tokens.add("арматура")
        elif stem.startswith("гвозд"):
            tokens.update({"гвоздь", "крепеж"})
        elif stem.startswith("шпил"):
            tokens.update({"шпилька", "крепеж"})
        elif stem.startswith("перф"):
            tokens.add("перфолента")
        elif stem.startswith("краск") or stem.startswith("окрас"):
            tokens.add("краска")
        elif stem.startswith("эмал"):
            tokens.add("эмаль")
        elif stem.startswith("лак"):
            tokens.add("лак")
        elif stem.startswith("гермет"):
            tokens.add("герметик")
        elif stem.startswith("силикон"):
            tokens.add("силикон")
        elif stem.startswith("пен"):
            tokens.add("пена")
        elif stem.startswith("раствор"):
            tokens.add("раствор")
        elif stem.startswith("алебастр"):
            tokens.add("алебастр")
        elif stem.startswith("гипс"):
            tokens.add("гипс")
        elif stem.startswith("извест"):
            tokens.add("известь")
        elif stem.startswith("валик") or stem.startswith("ролик"):
            tokens.add("валик")
        elif stem.startswith("кист"):
            tokens.add("кисть")
        elif stem.startswith("шпател"):
            tokens.add("шпатель")
        elif stem.startswith("нож"):
            tokens.add("нож")
        elif stem.startswith("лезв"):
            tokens.add("лезвие")
        elif stem.startswith("держ"):
            tokens.add("держатель")
        elif stem.startswith("ванноч") or stem.startswith("лоток"):
            tokens.add("лоток")
        elif stem.startswith("скреб"):
            tokens.add("скребок")
        elif stem.startswith("терк"):
            tokens.add("терка")
        elif stem.startswith("нажда") or stem.startswith("шкур"):
            tokens.add("наждачка")
        elif stem.startswith("перчат"):
            tokens.add("перчатки")
        elif stem.startswith("пленк"):
            tokens.add("пленка")
        elif stem.startswith("скотч"):
            tokens.add("скотч")
        elif stem.startswith("маркер"):
            tokens.add("маркер")
        elif stem.startswith("карандаш"):
            tokens.add("карандаш")
        elif stem.startswith("канцеляр"):
            tokens.add("канцелярский")
        elif stem.startswith("лопат"):
            tokens.add("лопата")
        elif stem.startswith("черен"):
            tokens.add("черенок")
        elif stem.startswith("шнур"):
            tokens.add("шнур")
        elif stem.startswith("бур"):
            tokens.add("бур")
        elif stem.startswith("сверл"):
            tokens.add("сверло")
        elif stem.startswith("диск") or stem.startswith("круг"):
            tokens.add("диск")
        elif stem.startswith("бит"):
            tokens.add("бита")
        elif stem.startswith("корон"):
            tokens.add("коронка")
        elif stem.startswith("полотн"):
            tokens.add("полотно")
        elif stem.startswith("насад"):
            tokens.add("насадка")
        elif stem.startswith("щетк"):
            tokens.add("щетка")
        elif stem.startswith("зубил"):
            tokens.add("зубило")
        elif stem.startswith("планинг"):
            tokens.add("планинг")
        else:
            tokens.add(stem)
    return tokens

def _material_family_tags(tokens: set[str]) -> set[str]:
    t = set(tokens or [])
    families: set[str] = set()
    if t.intersection({"клей"}):
        families.add("adhesive")
    if t.intersection({"штукатурка", "ротбанд"}) or ("смесь" in t and t.intersection({"хабез", "старт"})):
        families.add("plaster")
    if t.intersection({"шпатлевка"}) and "штукатурка" not in t:
        families.add("putty")
    if t.intersection({"грунтовка"}):
        families.add("primer")
    if t.intersection({"цемент"}) and not families.intersection({"plaster", "putty", "adhesive"}):
        families.add("cement")
    if t.intersection({"бетон"}):
        families.add("concrete")
    if t.intersection({"песок"}):
        families.add("sand")
    if not t.intersection({"клей"}) and t.intersection({"керамогранит", "плитка", "гранит", "керамическ"}):
        families.add("tile")
    if t.intersection({"гкл", "гипсокартон"}):
        families.add("gkl")
    if t.intersection({"гвл", "гипсоволокно"}):
        families.add("gvl")
    if t.intersection({"профиль", "уголок", "подвес", "маяк", "рейка", "направляющая", "пн", "пп", "пс", "псу", "cd", "ud", "cw", "uw"}):
        families.add("metal_profile")
    if t.intersection({"саморез", "анкер", "болт", "гайка", "шайба", "дюбель", "крепеж", "гвоздь", "шпилька", "скрепа", "прессшайба", "скоба", "хомут", "клин", "кронштейн"}):
        families.add("fastener")
    if t.intersection({"кабель", "провод"}):
        families.add("cable")
    if t.intersection({"труба", "фитинг", "муфта", "клапан", "американка", "кран", "полипропилен", "канализация", "тройник", "отвод", "ниппель", "переход", "заглушка", "коллектор", "инженерия"}):
        families.add("pipe")
    if t.intersection({"светильник", "лампа", "свет", "светодиод", "прожектор"}):
        families.add("light")
    if t.intersection({"розетка", "выключатель", "автомат", "щит", "электрика"}):
        families.add("electrical_device")
    if t.intersection({"радиатор", "биметалл", "воздухоотводчик"}):
        families.add("heating")
    if t.intersection({"металлочерепица", "черепица", "кровля", "монтеррей"}):
        families.add("roofing")
    if t.intersection({"доска", "брус", "фанера", "осп"}):
        families.add("wood_sheet")
    if t.intersection({"арматура"}):
        families.add("rebar")
    if t.intersection({"краска", "эмаль", "лак"}):
        families.add("paint")
    if t.intersection({"герметик", "силикон", "пена"}):
        families.add("sealant")
    if t.intersection({"раствор", "алебастр", "гипс", "известь"}) and not families.intersection({"plaster", "putty"}):
        families.add("binder_mix")
    return families

def _material_family_match_score(left_tokens: set[str], right_tokens: set[str]) -> float:
    common_families = _material_family_tags(left_tokens).intersection(_material_family_tags(right_tokens))
    if not common_families:
        return 0.0
    high_confidence = {
        "plaster", "putty", "primer", "cement", "tile", "gkl", "gvl",
        "metal_profile", "fastener", "cable", "pipe", "roofing",
        "paint", "sealant", "adhesive", "light", "heating", "electrical_device",
    }
    if common_families.intersection(high_confidence):
        return 0.82
    return 0.76

def _material_name_match_score(left: str, right: str) -> float:
    left_key = _norm_key_text(left or "")
    right_key = _norm_key_text(right or "")
    if not left_key or not right_key:
        return 0.0
    if left_key == right_key:
        return 1.0
    if len(left_key) >= 10 and len(right_key) >= 10 and (left_key in right_key or right_key in left_key):
        return 0.92
    left_tokens = _material_match_tokens(left_key)
    right_tokens = _material_match_tokens(right_key)
    if not left_tokens or not right_tokens:
        return 0.0
    common = left_tokens.intersection(right_tokens)
    family_score = _material_family_match_score(left_tokens, right_tokens)
    if not common:
        safe_family_only = {
            "tile", "plaster", "putty", "primer", "cement", "concrete",
            "gkl", "gvl", "metal_profile", "fastener", "cable", "pipe",
            "roofing", "paint", "sealant", "adhesive", "light", "heating",
            "electrical_device",
        }
        common_families = _material_family_tags(left_tokens).intersection(_material_family_tags(right_tokens))
        return family_score if common_families.intersection(safe_family_only) else 0.0
    # Типовые накладные часто называют один и тот же материал иначе, чем ГРАНД:
    # "керамогранит" против "гранит керамический", "ГКЛ" против "лист гипсокартонный".
    strong_families = {
        "керамогранит", "гранит", "керамическ", "гкл", "гипсокартон", "гвл",
        "гипсоволокно", "грунтовка", "штукатурка", "шпатлевка", "профиль",
        "кабель", "провод", "труба", "радиатор", "скрепа", "дюбель",
        "кронштейн", "направляющая", "цемент", "бетон", "песок",
        "саморез", "анкер", "болт", "гайка", "шайба", "прессшайба", "светильник",
        "свет", "светодиод", "прожектор", "розетка", "выключатель", "автомат",
        "щит", "электрика", "втулка", "хомут", "скоба", "крепеж",
        "кран", "клей", "плитка", "металлочерепица", "черепица", "кровля",
        "монтеррей", "livorno", "axima", "смесь", "ротбанд", "кнауф",
        "пескобетон", "наливной", "ровнитель", "затирка", "уголок", "подвес",
        "маяк", "рейка", "лента", "серпянка", "пн", "пп", "пс", "псу",
        "cd", "ud", "cw", "uw", "лампа", "фитинг", "муфта", "тройник",
        "отвод", "ниппель", "переход", "заглушка", "коллектор", "клапан",
        "американка", "воздухоотводчик", "полипропилен", "канализация",
        "доска", "брус", "фанера", "осп", "арматура", "гвоздь", "шпилька",
        "перфолента", "краска", "эмаль", "лак", "герметик", "силикон",
        "пена", "раствор", "алебастр", "гипс", "известь",
    }
    if {"металлочерепица", "черепица"}.intersection(left_tokens) and {"металлочерепица", "черепица"}.intersection(right_tokens):
        return 0.84
    if {"керамогранит", "плитка"}.intersection(left_tokens) and {"керамогранит", "плитка"}.intersection(right_tokens) and {"livorno", "axima", "гранит", "керамическ", "матов", "глазур"}.intersection(common):
        return 0.86
    if {"ротбанд", "кнауф", "смесь", "хабез", "старт"}.intersection(left_tokens) and {"ротбанд", "кнауф", "смесь", "хабез", "старт"}.intersection(right_tokens) and {"штукатурка", "шпатлевка", "смесь", "ротбанд", "кнауф"}.intersection(common):
        return 0.84
    if {"гранит", "керамическ"}.issubset(common):
        return 0.86
    if {"гкл", "гипсокартон"}.intersection(left_tokens) and {"гкл", "гипсокартон"}.intersection(right_tokens):
        return 0.84
    if {"гвл", "гипсоволокно"}.intersection(left_tokens) and {"гвл", "гипсоволокно"}.intersection(right_tokens):
        return 0.84
    if family_score:
        return max(family_score, 0.78)
    strong_common = common.intersection(strong_families)
    score = len(common) / max(1, min(len(left_tokens), len(right_tokens)))
    long_common = [t for t in common if len(t) >= 6]
    if strong_common and len(common) >= 2:
        return min(0.82, max(score + 0.2, 0.62))
    if len(common) >= 3 and score >= 0.45:
        return min(0.9, score + 0.15)
    if len(common) >= 2 and long_common and score >= 0.4:
        return min(0.82, score + 0.1)
    if len(long_common) >= 1 and score >= 0.65:
        return min(0.72, score)
    return score if score >= 0.7 else 0.0
