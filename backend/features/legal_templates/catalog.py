"""Catalog of the 13 lawyer-prepared legal templates."""

from pathlib import Path
import json
import re


TEMPLATES_DIR = Path(__file__).resolve().parent / "templates"
PLACEHOLDERS_PATH = TEMPLATES_DIR / "placeholders.json"
COMMENT_RE = re.compile(r"<!--(.*?)-->", re.S)

GROUPS = (
    {
        "id": "contracts",
        "label": "Договоры",
        "files": (
            "01_podryad_b2b.md",
            "02_podryad_b2c.md",
            "03_subpodryad.md",
            "04_postavka_materialov.md",
            "05_arenda_spectehniki.md",
            "06_gph_fizlico.md",
            "07_gph_samozanyaty.md",
        ),
    },
    {
        "id": "appendices",
        "label": "Приложения и акты",
        "files": (
            "08_prilozhenie_tz_smeta_grafik.md",
            "09_akt_peredachi_ploshadki.md",
            "10_akt_priemki_rabot.md",
            "11_dopsoglashenie.md",
        ),
    },
    {
        "id": "letters",
        "label": "Письма и претензии",
        "files": (
            "12_uvedomlenie_priostanovka_dopraboty.md",
            "13_pretenziya.md",
        ),
    },
)

TEMPLATE_META = {
    "01_podryad_b2b.md": {
        "title": "Договор строительного подряда",
        "subtitle": "Заказчик — юрлицо или ИП",
        "docType": "Договор",
        "side": "customer",
        "partyKind": "counterparty",
        "defaultCounterpartyKind": "client",
        "silentProjectClient": True,
    },
    "02_podryad_b2c.md": {
        "title": "Договор подряда с потребителем",
        "subtitle": "Заказчик — физлицо для личных нужд",
        "docType": "Договор",
        "side": "customer",
        "partyKind": "person",
        "defaultCounterpartyKind": "client",
        "silentProjectClient": True,
    },
    "03_subpodryad.md": {
        "title": "Договор субподряда",
        "subtitle": "Наша компания — генподрядчик",
        "docType": "Договор",
        "side": "contractor",
        "partyKind": "counterparty",
        "defaultCounterpartyKind": "executor",
        "silentProjectClient": False,
    },
    "04_postavka_materialov.md": {
        "title": "Договор поставки материалов",
        "subtitle": "Наша компания — покупатель",
        "docType": "Договор",
        "side": "contractor",
        "partyKind": "supplier",
        "defaultCounterpartyKind": "supplier",
        "silentProjectClient": False,
    },
    "05_arenda_spectehniki.md": {
        "title": "Аренда спецтехники с экипажем",
        "subtitle": "Наша компания — арендатор",
        "docType": "Договор",
        "side": "contractor",
        "partyKind": "supplier",
        "defaultCounterpartyKind": "supplier",
        "silentProjectClient": False,
    },
    "06_gph_fizlico.md": {
        "title": "Договор подряда с физлицом",
        "subtitle": "Мастер или специалист без статуса НПД",
        "docType": "Договор",
        "side": "contractor",
        "partyKind": "person",
        "defaultCounterpartyKind": "executor",
        "silentProjectClient": False,
    },
    "07_gph_samozanyaty.md": {
        "title": "Договор с самозанятым",
        "subtitle": "Плательщик НПД",
        "docType": "Договор",
        "side": "contractor",
        "partyKind": "person",
        "defaultCounterpartyKind": "executor",
        "silentProjectClient": False,
    },
    "08_prilozhenie_tz_smeta_grafik.md": {
        "title": "Приложение: ТЗ, смета и график",
        "subtitle": "К договорам подряда и ГПХ",
        "docType": "Другое",
        "side": "customer",
        "partyKind": "counterparty",
        "defaultCounterpartyKind": "client",
        "silentProjectClient": True,
    },
    "09_akt_peredachi_ploshadki.md": {
        "title": "Акт передачи площадки",
        "subtitle": "Стройплощадка или фронт работ",
        "docType": "Другое",
        "side": "customer",
        "partyKind": "counterparty",
        "defaultCounterpartyKind": "client",
        "silentProjectClient": True,
    },
    "10_akt_priemki_rabot.md": {
        "title": "Акт сдачи-приёмки работ",
        "subtitle": "Универсальный акт выполненных работ",
        "docType": "Акт выполненных работ",
        "side": "customer",
        "partyKind": "counterparty",
        "defaultCounterpartyKind": "client",
        "silentProjectClient": True,
    },
    "11_dopsoglashenie.md": {
        "title": "Дополнительное соглашение",
        "subtitle": "Изменение объёмов, цены или сроков",
        "docType": "Доп.соглашение",
        "side": "customer",
        "partyKind": "counterparty",
        "defaultCounterpartyKind": "client",
        "silentProjectClient": True,
    },
    "12_uvedomlenie_priostanovka_dopraboty.md": {
        "title": "Уведомление о доп. работах и приостановке",
        "subtitle": "Ст. 716, 719 и 743 ГК РФ",
        "docType": "Письмо",
        "side": "customer",
        "partyKind": "counterparty",
        "defaultCounterpartyKind": "client",
        "silentProjectClient": True,
        "modules": (
            {"id": "A", "label": "А. Дополнительные работы (п. 3 ст. 743 ГК РФ)"},
            {"id": "B", "label": "Б. Препятствия (ст. 716 ГК РФ)"},
            {"id": "C", "label": "В. Встречные обязанности (ст. 719 ГК РФ)"},
        ),
    },
    "13_pretenziya.md": {
        "title": "Досудебная претензия",
        "subtitle": "Долг, просрочка работ или дефекты",
        "docType": "Письмо",
        "side": "customer",
        "partyKind": "counterparty",
        "defaultCounterpartyKind": "client",
        "silentProjectClient": True,
        "modules": (
            {"id": "A", "label": "А. Задолженность и неустойка"},
            {"id": "B", "label": "Б. Просрочка выполнения работ"},
            {"id": "C", "label": "В. Устранение дефектов"},
        ),
    },
}

MODULE_MARK = {"A": "А", "B": "Б", "C": "В", "А": "А", "Б": "Б", "В": "В"}
GROUP_LABELS = {
    "doc": "Документ",
    "company": "Наша компания",
    "counterparty": "Контрагент",
    "person": "Физическое лицо",
    "object": "Объект и работы",
    "finance": "Цена и расчёты",
    "terms": "Сроки и условия",
    "supply": "Поставка",
    "machinery": "Спецтехника",
    "claim": "Претензия и уведомление",
}


def template_files():
    return [name for group in GROUPS for name in group["files"]]


def template_id(filename):
    return filename[:-3] if filename.endswith(".md") else filename


def resolve_filename(template_id_value):
    raw = str(template_id_value or "").strip()
    if raw.endswith(".md"):
        raw = raw[:-3]
    if not raw:
        return None
    for filename in template_files():
        if template_id(filename) == raw:
            return filename
    if raw.isdigit() and len(raw) <= 2:
        prefix = raw.zfill(2) + "_"
        for filename in template_files():
            if filename.startswith(prefix):
                return filename
    return None


def load_placeholders():
    data = json.loads(PLACEHOLDERS_PATH.read_text(encoding="utf-8"))
    items = data.get("placeholders") or []
    return items


def placeholder_map():
    return {item["key"]: item for item in load_placeholders()}


def read_template(filename):
    path = TEMPLATES_DIR / filename
    if not path.is_file():
        raise FileNotFoundError(filename)
    return path.read_text(encoding="utf-8")


def legal_hint(text):
    match = COMMENT_RE.search(text or "")
    if not match:
        return ""
    hint = match.group(1).strip()
    hint = re.sub(r"^Служебный комментарий\.\s*В документ для подписания не выводится\.\s*", "", hint)
    return hint.strip()


def catalog_payload():
    groups = []
    for group in GROUPS:
        items = []
        for filename in group["files"]:
            meta = TEMPLATE_META[filename]
            text = read_template(filename)
            items.append({
                "id": template_id(filename),
                "file": filename,
                "title": meta["title"],
                "subtitle": meta["subtitle"],
                "docType": meta["docType"],
                "side": meta["side"],
                "partyKind": meta["partyKind"],
                "defaultCounterpartyKind": meta.get("defaultCounterpartyKind") or "client",
                "silentProjectClient": bool(meta.get("silentProjectClient", True)),
                "group": group["id"],
                "groupLabel": group["label"],
                "modules": list(meta.get("modules") or ()),
                "legalHint": legal_hint(text),
            })
        groups.append({"id": group["id"], "label": group["label"], "templates": items})
    placeholders = load_placeholders()
    return {
        "groups": groups,
        "placeholders": placeholders,
        "groupLabels": GROUP_LABELS,
        "placeholderCount": len(placeholders),
        "templateCount": len(template_files()),
    }


def fields_for_template(filename, modules=None):
    registry = placeholder_map()
    text = read_template(filename)
    keys = []
    seen = set()
    for key in re.findall(r"\{\{([a-z][a-z0-9_]*)\}\}", text):
        if key in seen:
            continue
        seen.add(key)
        keys.append(key)
    selected = None
    if modules is not None:
        selected = {MODULE_MARK.get(str(item), str(item)) for item in modules}
    fields = []
    for key in keys:
        meta = registry.get(key) or {"key": key, "label": key, "type": "string", "group": "doc", "example": ""}
        fields.append({
            "key": key,
            "label": meta.get("label") or key,
            "type": meta.get("type") or "string",
            "group": meta.get("group") or "doc",
            "groupLabel": GROUP_LABELS.get(meta.get("group") or "doc", meta.get("group") or "doc"),
            "example": meta.get("example") or "",
            "requiredIn": meta.get("required_in") or [],
        })
    return fields
