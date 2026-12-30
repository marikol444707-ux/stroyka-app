#!/usr/bin/env python3
"""Reject mismatched work-material modes and missing enabled feature workflows."""
import json
from html.parser import HTMLParser
import sys
from pathlib import Path


class FeatureBuildMetadata(HTMLParser):
    def __init__(self, name):
        super().__init__()
        self.name = name
        self.values = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "meta" and values.get("name") == self.name:
            self.values.append(values.get("content"))


PUBLIC_METRIKA_PAGES = (
    "features.html",
    "project-catalog.html",
    "contacts.html",
    "our-objects.html",
    "our-objects/avtomoyka-kafe.html",
    "privacy.html",
    "soglasie.html",
    "soglasie-erp.html",
    "terms.html",
)


def verify_public_search(build_dir: Path) -> None:
    index = (build_dir / "index.html").read_text(encoding="utf-8")
    if 'name="google-site-verification"' not in index or "SC0SP3cIkU1TjR_1mFCmENZ7Mbzd2NNg5MeSC0DqEIs" not in index:
        raise ValueError("В собранном index.html нет подтверждения Google Search Console")
    if "yandex-metrika.js" not in index:
        raise ValueError("В собранном index.html нет счётчика Яндекс.Метрики")
    if "mc.yandex.ru/watch" in index:
        raise ValueError("В собранном index.html есть пиксель Метрики без проверки маршрута")
    verification = (build_dir / "yandex_bf1e930f40c739ae.html").read_text(encoding="utf-8")
    if "Verification: bf1e930f40c739ae" not in verification:
        raise ValueError("Сборка не содержит файл проверки Яндекса")
    metrika = (build_dir / "yandex-metrika.js").read_text(encoding="utf-8")
    if "tag.js?id=114768413" not in metrika or "stroykaShouldInitMetrika" not in metrika:
        raise ValueError("Сборка не содержит ограничение счётчика Яндекс.Метрики")
    if "Принять" not in metrika or "stroyka_cookie_consent" not in metrika:
        raise ValueError("Сборка включает Яндекс.Метрику без согласия на cookie")
    for name in PUBLIC_METRIKA_PAGES:
        page = (build_dir / name).read_text(encoding="utf-8")
        if "yandex-metrika.js" not in page:
            raise ValueError(f"Публичная страница собрана без Яндекс.Метрики: {name}")
        if "mc.yandex.ru" in page:
            raise ValueError(f"Публичная страница загружает Метрику без согласия: {name}")


def verify(build_dir: Path, build_environment: str) -> None:
    flags = dict(
        line.split("=", 1)
        for line in build_environment.splitlines()
        if "=" in line
    )
    for key, metadata_name, label in (
        ("REACT_APP_COMPANY_MATERIAL_ALIASES_ENABLED", "stroyka-company-material-aliases", "соответствий материалов"),
        ("REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED", "stroyka-work-material-accounting", "учёта материалов"),
        ("REACT_APP_WORK_ACCEPTANCE_ENABLED", "stroyka-work-acceptance", "приёмки работ"),
        ("REACT_APP_PARTICIPANT_SUPPORT_ENABLED", "stroyka-participant-support", "участников организаций"),
        ("REACT_APP_PARTICIPANT_SUPPORT_ACCESS_ENABLED", "stroyka-participant-support-access", "служебного доступа"),
        ("REACT_APP_PARTICIPANT_CONNECTIONS_ENABLED", "stroyka-participant-connections", "подключения кабинетов"),
        ("REACT_APP_PARTICIPANT_HISTORY_PREVIEW_ENABLED", "stroyka-participant-history-preview", "просмотра истории"),
        ("REACT_APP_PARTICIPANT_HISTORY_MERGE_ENABLED", "stroyka-participant-history-merge", "объединения карточек"),
        ("REACT_APP_PARTICIPANT_CORRECTION_PREVIEW_ENABLED", "stroyka-participant-correction-preview", "разбора исправлений"),
        ("REACT_APP_PARTICIPANT_CORRECTIONS_ENABLED", "stroyka-participant-corrections", "исправления связи"),
        ("REACT_APP_PARTICIPANT_RFQ_CORRECTIONS_ENABLED", "stroyka-participant-rfq-corrections", "отзыва заявок"),
        ("REACT_APP_PARTICIPANT_QUOTE_CORRECTIONS_ENABLED", "stroyka-participant-quote-corrections", "отказа от КП"),
        ("REACT_APP_PARTICIPANT_ISSUED_ACCESS_CORRECTIONS_ENABLED", "stroyka-participant-issued-access-corrections", "закрытия выданного доступа"),
        ("REACT_APP_PARTICIPANT_INVOICE_ACCESS_CORRECTIONS_ENABLED", "stroyka-participant-invoice-access-corrections", "доступа к счетам"),
        ("REACT_APP_PARTICIPANT_CONTRACT_ACCESS_CORRECTIONS_ENABLED", "stroyka-participant-contract-access-corrections", "доступа к договорам"),
    ):
        mode = flags.get(key)
        if mode is None:
            continue
        if mode not in {"0", "1"}:
            raise ValueError(f"Некорректный режим {label} в сборке")
        metadata = FeatureBuildMetadata(metadata_name)
        metadata.feed((build_dir / "index.html").read_text(encoding="utf-8"))
        if metadata.values != [mode]:
            raise ValueError(f"Frontend собран с другим режимом {label}")
    contract_mode = flags.get("REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED")
    if contract_mode is not None:
        if contract_mode not in {"true", "false"}:
            raise ValueError("Некорректный режим привязки договоров поставщиков в сборке")
        metadata = FeatureBuildMetadata("stroyka-supplier-document-contract-bindings")
        metadata.feed((build_dir / "index.html").read_text(encoding="utf-8"))
        if metadata.values != [contract_mode]:
            raise ValueError("Frontend собран с другим режимом привязки договоров поставщиков")

    contracts_enabled = contract_mode == "true"
    participant_enabled = any(key.startswith("REACT_APP_PARTICIPANT_") and value == "1" for key, value in flags.items())
    support_access_enabled = flags.get("REACT_APP_PARTICIPANT_SUPPORT_ACCESS_ENABLED") == "1"
    work_enabled = flags.get("REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED") == "1"
    aliases_enabled = flags.get("REACT_APP_COMPANY_MATERIAL_ALIASES_ENABLED") == "1"
    acceptance_enabled = flags.get("REACT_APP_WORK_ACCEPTANCE_ENABLED") == "1"
    warehouse_enabled = (
        flags.get("REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED") == "true"
    )
    capability_enabled = (
        flags.get("REACT_APP_SUPPLIER_MATERIAL_CAPABILITY_RUNTIME_ENABLED")
        == "true"
    )
    intercompany_enabled = (
        flags.get("REACT_APP_INTERCOMPANY_WAREHOUSE_TRANSFERS_ENABLED")
        == "true"
    )
    if not warehouse_enabled and not capability_enabled and not intercompany_enabled and not work_enabled and not acceptance_enabled and not participant_enabled and not support_access_enabled and not aliases_enabled and not contracts_enabled:
        return

    manifest = json.loads(
        (build_dir / "asset-manifest.json").read_text(encoding="utf-8")
    )
    javascript = []
    for relative_path in manifest.get("files", {}).values():
        if isinstance(relative_path, str) and relative_path.endswith(".js"):
            path = build_dir / relative_path.lstrip("/")
            if path.is_file():
                javascript.append(path.read_text(encoding="utf-8"))
    bundle = "\n".join(javascript)

    if contracts_enabled:
        missing = [marker for marker in (
            "supplier-invoice-contract-choice-v1",
            "supplier-offer-contract-preparation-v1",
        ) if marker not in bundle]
        if missing:
            raise ValueError("Frontend собран без привязки договоров поставщиков: " + ", ".join(missing))

    if aliases_enabled and "/company-material-aliases" not in bundle:
        raise ValueError("Frontend собран без справочника соответствий материалов компании")

    if participant_enabled and any(marker not in bundle for marker in ("organization-participants", "participant-tickets")):
        raise ValueError("Frontend собран без раздела участников организаций")
    if flags.get("REACT_APP_PARTICIPANT_CONNECTIONS_ENABLED") == "1" and any(
            marker not in bundle for marker in ("expectedSourceVersion", "/supplier/connection-requests")):
        raise ValueError("Frontend собран без подключения кабинетов администратора и поставщика")
    if flags.get("REACT_APP_PARTICIPANT_HISTORY_PREVIEW_ENABLED") == "1" and "/history-preview" not in bundle:
        raise ValueError("Frontend собран без просмотра истории")
    if flags.get("REACT_APP_PARTICIPANT_HISTORY_MERGE_ENABLED") == "1" and "/history-merge-plans" not in bundle:
        raise ValueError("Frontend собран без объединения карточек")
    if support_access_enabled and "/support-access" not in bundle:
        raise ValueError("Frontend собран без служебного доступа")

    if work_enabled:
        missing = [marker for marker in ("materialAccountingVersion", "stroyka:work-material-batch:v2:")
                   if marker not in bundle]
        if missing:
            raise ValueError("Frontend собран без безопасной отправки работ: " + ", ".join(missing))

    if acceptance_enabled and any(marker not in bundle for marker in ("/acceptance", "/resubmit")):
        raise ValueError("Frontend собран без новой приёмки работ")

    if warehouse_enabled:
        if (
            flags.get("REACT_APP_WAREHOUSE_DISTRIBUTION_TRANSFERS_ENABLED")
            != "true"
        ):
            raise ValueError(
                "Распределение склада включено без двухэтапных перемещений"
            )
        missing = [
            marker
            for marker in ("warehouse-distributions", "/transfers", "two-stage-v1")
            if marker not in bundle
        ]
        if missing:
            raise ValueError(
                "Frontend собран без включённого складского маршрута: "
                + ", ".join(missing)
            )

    if capability_enabled:
        missing = [
            marker
            for marker in (
                "material-capability-proof",
                "material-capability-confirmations",
                "supplier-material-capability-confirmations",
            )
            if marker not in bundle
        ]
        if missing:
            raise ValueError(
                "Frontend собран без включённой проверки материалов: "
                + ", ".join(missing)
            )

    if intercompany_enabled:
        if not warehouse_enabled:
            raise ValueError(
                "Межфирменные перемещения включены без складского рабочего пространства"
            )
        if "/intercompany-warehouse-transfers" not in bundle:
            raise ValueError(
                "Frontend собран без маршрута межфирменных перемещений"
            )


if __name__ == "__main__":
    try:
        build_dir = Path(sys.argv[1])
        verify_public_search(build_dir)
        verify(build_dir, sys.stdin.read())
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)
