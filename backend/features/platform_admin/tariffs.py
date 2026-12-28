"""Versioned tariff templates: existing contracts keep their original identifiers and terms."""
_OLD_TARIFFS = [
    {
        "id": "demo",
        "name": "Демо",
        "monthlyFee": 0,
        "includedCompanies": 1,
        "maxProjects": 1,
        "maxUsers": 5,
        "ocrPages": 50,
        "storageGb": 2,
        "trialDays": 14,
        "audience": "Проверка системы на одном объекте.",
        "features": ["Базовая ERP", "Сметы", "Склад объекта", "Ограниченный OCR"],
    },
    {
        "id": "starter",
        "name": "Старт",
        "monthlyFee": 19900,
        "includedCompanies": 1,
        "maxProjects": 3,
        "maxUsers": 15,
        "ocrPages": 200,
        "storageGb": 10,
        "trialDays": 0,
        "audience": "Одна небольшая строительная компания.",
        "features": ["Объекты", "Сметы", "Склад", "Финансы", "Документы"],
    },
    {
        "id": "pro",
        "name": "Компания",
        "monthlyFee": 49900,
        "includedCompanies": 2,
        "maxProjects": 10,
        "maxUsers": 40,
        "ocrPages": 1000,
        "storageGb": 50,
        "trialDays": 0,
        "audience": "Рабочая стройкомпания с бухгалтерией и снабжением.",
        "features": ["Бухгалтерия", "Снабжение", "OCR накладных", "Роли", "Сводки"],
    },
    {
        "id": "group",
        "name": "Группа",
        "monthlyFee": 99000,
        "includedCompanies": 5,
        "maxProjects": 30,
        "maxUsers": 100,
        "ocrPages": 3000,
        "storageGb": 150,
        "trialDays": 0,
        "audience": "Несколько юрлиц или строительных компаний в одном окне.",
        "features": ["Общий кабинет группы", "Переключатель компаний", "Расширенный аудит", "Лимиты по аккаунту"],
    },
    {
        "id": "enterprise",
        "name": "Enterprise",
        "monthlyFee": 150000,
        "includedCompanies": None,
        "maxProjects": None,
        "maxUsers": None,
        "ocrPages": None,
        "storageGb": None,
        "trialDays": 0,
        "audience": "Крупный клиент с индивидуальными условиями.",
        "features": ["Индивидуальные лимиты", "Домен", "API", "SLA", "Интеграции"],
    },
]

STARTER_PLAN = "starter_v2"
AI_MODULE_CODE = "ai_assistants_12"
AI_MODULE_MONTHLY_FEE = 3000

def _paid(plan_id, name, fee, users, *, projects, companies, ocr, storage, features, audience):
    annual_month = fee * 80 // 100
    return dict(id=plan_id, name=name, monthlyFee=fee, maxUsers=users, maxProjects=projects,
                includedCompanies=companies, ocrPages=ocr, storageGb=storage, trialDays=0,
                annualDiscountPercent=20, annualMonthlyFee=annual_month,
                annualFee=annual_month * 12, vatLabel="Без НДС",
                features=features, audience=audience)

SYSTEM_TARIFFS = [
    dict(_OLD_TARIFFS[0], vatLabel="Без НДС"),
    _paid(STARTER_PLAN, "Старт", 6900, 5, projects=3, companies=1, ocr=200, storage=10,
          features=["Объекты", "Сметы", "Склад", "Финансы", "Документы",
                    f"12 ИИ-помощников — дополнительно +{AI_MODULE_MONTHLY_FEE:,} ₽/мес.".replace(",", " ")],
          audience="Небольшая строительная компания."),
    _paid("business", "Бизнес", 14900, 20, projects=None, companies=2, ocr=1000, storage=50,
          features=["Объекты без лимита", "ИИ", "Кабинеты поставщика, заказчика и технадзора",
                    "Бухгалтерия", "Снабжение", "Документы"],
          audience="Рабочая строительная компания."),
    _paid("professional", "Профи", 29900, 50, projects=None, companies=5, ocr=3000, storage=150,
          features=["Возможности Бизнеса", "Общий кабинет группы", "Расширенный аудит"],
          audience="Крупная компания или группа."),
]
# Keep legacy IDs, labels, prices and limits addressable; never reinterpret an existing plan.
LEGACY_TARIFFS = [dict(t, retired=True) for t in _OLD_TARIFFS[1:]]
ALL_TARIFFS = SYSTEM_TARIFFS + LEGACY_TARIFFS

def get_platform_tariff(plan):
    key = (plan or "demo").strip()
    return next((t for t in ALL_TARIFFS if t["id"] == key), SYSTEM_TARIFFS[0])
