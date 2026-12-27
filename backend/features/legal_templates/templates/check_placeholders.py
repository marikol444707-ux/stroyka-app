#!/usr/bin/env python3
"""Сборка placeholders.json и автопроверка комплекта шаблонов «Стройка»."""
import json, re, sys, glob, os

BASE = os.path.dirname(os.path.abspath(__file__))
TEMPLATES = sorted(os.path.basename(p) for p in glob.glob(os.path.join(BASE, "[01][0-9]_*.md")))
ALL_FILES = [f"{i:02d}" for i in range(1, 14)]

# key: (label, type, group, example)
M = {
"doc_number": ("Номер документа", "string", "doc", "15/2027"),
"doc_date": ("Дата документа", "date", "doc", "01.02.2027"),
"doc_city": ("Место составления (город)", "string", "doc", "Ставрополь"),
"appendix_number": ("Номер приложения", "string", "doc", "1"),
"appendix_3_name": ("Наименование приложения № 3", "string", "doc", "Перечень давальческих материалов"),
"parent_contract_number": ("Номер основного (родительского) договора", "string", "doc", "15/2027"),
"parent_contract_date": ("Дата основного (родительского) договора", "date", "doc", "01.02.2027"),
"parent_contract_requirements": ("Требования основного договора, обязательные для субподрядчика", "text", "doc", "требования к качеству, сроки передачи ИД, гарантийный срок"),
"party1_role": ("Роль стороны 1 (наша компания) в документе", "string", "doc", "Подрядчик"),
"party2_role": ("Роль стороны 2 (контрагента) в документе", "string", "doc", "Заказчик"),
"contract_end_date": ("Дата окончания срока действия договора", "date", "doc", "31.12.2027"),

"company_full_name": ("Сторона 1: полное наименование", "string", "company", "Общество с ограниченной ответственностью «Подрядчик»"),
"company_short_name": ("Сторона 1: краткое наименование", "string", "company", "ООО «Подрядчик»"),
"company_inn": ("Сторона 1: ИНН", "string", "company", "0000000000"),
"company_kpp": ("Сторона 1: КПП (для ИП — прочерк)", "string", "company", "000000000"),
"company_ogrn": ("Сторона 1: ОГРН / ОГРНИП", "string", "company", "0000000000000"),
"company_legal_address": ("Сторона 1: юридический адрес", "string", "company", "адрес из ЕГРЮЛ/ЕГРИП"),
"company_postal_address": ("Сторона 1: почтовый адрес", "string", "company", "почтовый адрес"),
"company_bank_name": ("Сторона 1: банк", "string", "company", "наименование банка"),
"company_bik": ("Сторона 1: БИК", "string", "company", "040000000"),
"company_rs": ("Сторона 1: расчётный счёт", "string", "company", "40702810000000000000"),
"company_ks": ("Сторона 1: корреспондентский счёт", "string", "company", "30101810000000000000"),
"company_signer_position": ("Сторона 1: должность подписанта", "string", "company", "Генеральный директор"),
"company_signer_fio": ("Сторона 1: ФИО подписанта", "string", "company", "Иванов Иван Иванович"),
"company_signer_basis": ("Сторона 1: основание полномочий подписанта", "string", "company", "Устава"),
"company_phone": ("Сторона 1: телефон", "string", "company", "+7 000 000-00-00"),
"company_email": ("Сторона 1: e-mail для юридически значимых сообщений", "string", "company", "office@example.ru"),
"company_sro_info": ("Сторона 1: сведения о членстве в СРО", "string", "company", "член Ассоциации «…», рег. номер …"),
"company_representative": ("Сторона 1: уполномоченный представитель на объекте", "string", "company", "производитель работ Петров П.П., тел. …"),

"counterparty_full_name": ("Сторона 2 (ЮЛ/ИП): полное наименование", "string", "counterparty", "Общество с ограниченной ответственностью «Заказчик»"),
"counterparty_short_name": ("Сторона 2 (ЮЛ/ИП): краткое наименование", "string", "counterparty", "ООО «Заказчик»"),
"counterparty_name": ("Сторона 2 в приложениях/актах/письмах: наименование или ФИО (ЮЛ, ИП или физлицо)", "string", "counterparty", "ООО «Заказчик» / Иванов Иван Иванович"),
"counterparty_inn": ("Сторона 2: ИНН", "string", "counterparty", "0000000000"),
"counterparty_kpp": ("Сторона 2: КПП", "string", "counterparty", "000000000"),
"counterparty_ogrn": ("Сторона 2: ОГРН / ОГРНИП", "string", "counterparty", "0000000000000"),
"counterparty_legal_address": ("Сторона 2: юридический адрес", "string", "counterparty", "адрес из ЕГРЮЛ/ЕГРИП"),
"counterparty_postal_address": ("Сторона 2: почтовый адрес", "string", "counterparty", "почтовый адрес"),
"counterparty_bank_name": ("Сторона 2: банк", "string", "counterparty", "наименование банка"),
"counterparty_bik": ("Сторона 2: БИК", "string", "counterparty", "040000000"),
"counterparty_rs": ("Сторона 2: расчётный счёт", "string", "counterparty", "40702810000000000000"),
"counterparty_ks": ("Сторона 2: корреспондентский счёт", "string", "counterparty", "30101810000000000000"),
"counterparty_signer_position": ("Сторона 2: должность подписанта", "string", "counterparty", "Директор"),
"counterparty_signer_fio": ("Сторона 2: ФИО подписанта (для физлица — ФИО)", "string", "counterparty", "Сидоров Сидор Сидорович"),
"counterparty_signer_basis": ("Сторона 2: основание полномочий подписанта", "string", "counterparty", "Устава"),
"counterparty_phone": ("Сторона 2: телефон", "string", "counterparty", "+7 000 000-00-00"),
"counterparty_email": ("Сторона 2: e-mail", "string", "counterparty", "client@example.ru"),
"counterparty_sro_info": ("Сторона 2: сведения о членстве в СРО", "string", "counterparty", "не требуется / член СРО …"),
"counterparty_representative": ("Сторона 2: уполномоченный представитель", "string", "counterparty", "инженер технадзора …"),
"counterparty_breach_description": ("Описание неисполненных встречных обязанностей контрагента", "text", "counterparty", "не передан аванс, срок 05.02.2027"),

"person_fio": ("Физлицо: ФИО", "string", "person", "Иванов Иван Иванович"),
"person_birth_date": ("Физлицо: дата рождения", "date", "person", "01.01.1980"),
"person_passport_series": ("Физлицо: серия паспорта", "string", "person", "0000"),
"person_passport_number": ("Физлицо: номер паспорта", "string", "person", "000000"),
"person_passport_issued_by": ("Физлицо: кем выдан паспорт", "string", "person", "наименование органа"),
"person_passport_date": ("Физлицо: дата выдачи паспорта", "date", "person", "01.01.2010"),
"person_passport_code": ("Физлицо: код подразделения", "string", "person", "000-000"),
"person_reg_address": ("Физлицо: адрес регистрации", "string", "person", "адрес регистрации"),
"person_inn": ("Физлицо: ИНН", "string", "person", "000000000000"),
"person_snils": ("Физлицо: СНИЛС", "string", "person", "000-000-000 00"),
"person_phone": ("Физлицо: телефон", "string", "person", "+7 000 000-00-00"),
"person_email": ("Физлицо: e-mail", "string", "person", "person@example.ru"),
"person_bank_name": ("Физлицо: банк", "string", "person", "наименование банка"),
"person_bik": ("Физлицо: БИК банка", "string", "person", "040000000"),
"person_rs": ("Физлицо: счёт", "string", "person", "40817810000000000000"),
"person_ks": ("Физлицо: корреспондентский счёт банка", "string", "person", "30101810000000000000"),
"person_npd_cert_date": ("Самозанятый: дата справки о постановке на учёт как плательщика НПД", "date", "person", "01.02.2027"),
"person_ip_status": ("Самозанятый: является ли ИП на НПД", "string", "person", "не является индивидуальным предпринимателем"),

"object_name": ("Наименование объекта", "string", "object", "Жилой дом"),
"object_address": ("Адрес объекта", "string", "object", "адрес объекта"),
"object_cadastral_number": ("Кадастровый номер объекта / участка", "string", "object", "00:00:0000000:000"),
"work_description": ("Описание работ (предмет)", "text", "object", "капитальный ремонт кровли"),
"work_result_description": ("Описание результата работ", "text", "object", "кровля площадью 300 м², принятая по акту"),
"work_start_date": ("Дата начала работ", "date", "object", "10.02.2027"),
"work_end_date": ("Дата окончания работ", "date", "object", "30.04.2027"),
"project_docs_list": ("Перечень проектной/рабочей документации", "text", "object", "рабочая документация, шифр …, листы …"),
"design_docs_list": ("Согласованный образец/эскиз/проект (B2C)", "text", "object", "дизайн-проект от 01.02.2027"),
"technical_docs_provider": ("Кто предоставляет техническую документацию", "string", "object", "Заказчик"),
"technical_docs_deadline": ("Срок предоставления технической документации", "date", "object", "05.02.2027"),
"technical_docs_review_days": ("Срок проверки технической документации, рабочих дней", "number", "terms", "5"),
"technical_requirements": ("Требования к выполнению работ (ТЗ)", "text", "object", "текст требований"),
"materials_requirements": ("Требования к материалам (ТЗ)", "text", "object", "текст требований"),
"quality_requirements": ("Требования к качеству и нормативные документы", "text", "object", "СП …, ГОСТ …"),
"special_conditions": ("Особые условия производства работ", "text", "object", "работы в действующем здании"),
"executive_docs_list": ("Состав исполнительной документации", "text", "object", "АОСР, исполнительные схемы, паспорта, сертификаты"),
"documents_priority": ("Приоритет документов при расхождениях", "text", "object", "договор, затем ТЗ, затем ведомость"),
"site_transfer_date": ("Срок передачи строительной площадки/объекта", "date", "object", "08.02.2027"),
"site_clear_days": ("Срок освобождения площадки после окончания работ, рабочих дней", "number", "terms", "5"),
"customer_permits_list": ("Разрешения и согласования, получаемые заказчиком", "text", "object", "разрешение на строительство …"),
"work_front_description": ("Границы передаваемого фронта работ", "text", "object", "кровля в осях 1–5"),
"access_conditions": ("Условия доступа и режим работ", "text", "object", "будни 8:00–18:00"),
"storage_places": ("Места складирования и размещения", "text", "object", "площадка у въезда"),
"customer_property_list": ("Имущество заказчика, остающееся на объекте", "text", "object", "перечень"),
"transferred_property_list": ("Переданные материалы, ключи, имущество", "text", "object", "ключи — 2 комплекта"),
"inspection_participants": ("Участники осмотра при передаче площадки", "string", "object", "ФИО, должности"),
"photo_fixation_date": ("Дата фотофиксации", "date", "object", "08.02.2027"),
"photo_count": ("Количество фотографий/видеофайлов", "number", "object", "24"),

"total_price": ("Цена договора, руб.", "money", "finance", "1 500 000,00"),
"total_price_words": ("Цена договора прописью", "string", "finance", "Один миллион пятьсот тысяч"),
"price_type": ("Вид цены/сметы", "string", "finance", "твёрдой"),
"vat_clause": ("Оговорка об НДС", "text", "finance", "НДС не облагается в связи с применением УСН / в том числе НДС по ставке … %"),
"advance_percent": ("Аванс, %", "percent", "finance", "30"),
"advance_amount": ("Сумма аванса, руб.", "money", "finance", "450 000,00"),
"advance_days": ("Срок перечисления аванса, рабочих дней", "number", "finance", "5"),
"advance_trigger": ("Событие, с которого исчисляется срок аванса", "string", "finance", "подписания Договора"),
"advance_offset_mode": ("Порядок зачёта аванса", "string", "finance", "пропорционально стоимости принятых работ"),
"advance_clause": ("Условие об авансе (свободный текст)", "text", "finance", "Аванс не предусмотрен."),
"advance_offset_amount": ("Зачтённый аванс по акту, руб.", "money", "finance", "100 000,00"),
"payment_days": ("Срок оплаты, рабочих дней", "number", "finance", "10"),
"payable_amount": ("Сумма к оплате по акту, руб.", "money", "finance", "300 000,00"),
"other_deductions": ("Иные удержания по акту", "text", "finance", "нет"),
"retention_percent": ("Гарантийное удержание, %", "percent", "finance", "5"),
"retention_months": ("Срок гарантийного удержания, месяцев", "number", "finance", "12"),
"retention_return_days": ("Срок возврата гарантийного удержания, рабочих дней", "number", "finance", "10"),
"retention_clause": ("Условие о гарантийном удержании (применяется / не применяется)", "text", "finance", "применяется"),
"retention_amount": ("Гарантийное удержание по акту, руб.", "money", "finance", "15 000,00"),
"section_total": ("Итого по разделу сметы, руб.", "money", "finance", "500 000,00"),
"old_total_price": ("Цена договора до изменения, руб.", "money", "finance", "1 500 000,00"),
"new_total_price": ("Цена договора после изменения, руб.", "money", "finance", "1 650 000,00"),
"new_total_price_words": ("Новая цена прописью", "string", "finance", "Один миллион шестьсот пятьдесят тысяч"),
"additional_works_amount": ("Стоимость дополнительных работ, руб.", "money", "finance", "150 000,00"),
"additional_works_payment_terms": ("Порядок оплаты дополнительных работ", "text", "finance", "в течение 10 рабочих дней после приёмки"),
"downtime_costs": ("Расходы, связанные с простоем, руб.", "money", "finance", "45 000,00"),

"acceptance_days": ("Срок приёмки/рассмотрения, рабочих дней", "number", "terms", "5"),
"acceptance_repeat_days": ("Срок после повторного уведомления о готовности, рабочих дней", "number", "terms", "5"),
"warranty_months": ("Гарантийный срок, месяцев", "number", "terms", "36"),
"penalty_rate_percent": ("Ставка неустойки, % в день", "percent", "terms", "0,1"),
"penalty_cap_percent": ("Предел неустойки, %", "percent", "terms", "10"),
"liability_cap_percent": ("Предел совокупной ответственности, % от цены", "percent", "terms", "20"),
"claim_response_days": ("Срок ответа на претензию, дней", "number", "terms", "10"),
"court_name": ("Суд для разрешения споров (B2B)", "string", "terms", "Арбитражный суд … края"),
"edo_operator": ("Оператор ЭДО", "string", "terms", "наименование оператора"),
"materials_supply_mode": ("Кто обеспечивает материалами", "string", "terms", "Подрядчиком"),
"hidden_works_notice_hours": ("Срок уведомления о скрытых работах, часов", "number", "terms", "24"),
"hidden_works_objection_days": ("Срок возражений на односторонний АОСР, рабочих дней", "number", "terms", "3"),
"additional_works_response_days": ("Срок ответа о дополнительных работах, дней", "number", "terms", "10"),
"suspension_response_days": ("Срок указаний заказчика при приостановке, рабочих дней", "number", "terms", "5"),
"defects_cure_days": ("Срок устранения недостатков, рабочих дней", "number", "terms", "10"),
"defect_inspection_days": ("Срок совместного осмотра недостатков, рабочих дней", "number", "terms", "5"),
"force_majeure_notice_days": ("Срок уведомления о непреодолимой силе, рабочих дней", "number", "terms", "5"),
"force_majeure_max_days": ("Срок действия непреодолимой силы для отказа от договора, дней", "number", "terms", "60"),
"termination_notice_days": ("Срок предупреждения об отказе от договора, дней", "number", "terms", "10"),
"termination_reconciliation_days": ("Срок сверки при прекращении договора, рабочих дней", "number", "terms", "10"),
"customer_payment_delay_days": ("Просрочка оплаты, дающая право отказаться от договора, дней", "number", "terms", "30"),
"weekly_report_day": ("День еженедельного отчёта субподрядчика", "string", "terms", "понедельника"),
"schedule_delay_days": ("Отставание от графика для плана мероприятий, дней", "number", "terms", "5"),
"schedule_delay_critical_days": ("Отставание от графика для отказа от договора, дней", "number", "terms", "15"),
"setoff_hold_days": ("Предельный срок приостановки оплаты спорной суммы, дней", "number", "terms", "30"),
"injury_contributions_clause": ("Взносы на травматизм по ГПХ", "text", "terms", "не начисляются, так как Договор не предусматривает их уплату"),
"subcontracting_allowed": ("Привлечение третьих лиц исполнителем по ГПХ", "string", "terms", "допускается / не допускается"),
"customer_materials_list": ("Материалы, предоставляемые заказчиком (ГПХ)", "text", "terms", "перечень или «не предоставляются»"),
"customer_tools_list": ("Инструмент, передаваемый заказчиком (ГПХ)", "text", "terms", "перечень или «не передаётся»"),
"receipt_correction_days": ("Срок исправления чека НПД, рабочих дней", "number", "terms", "3"),
"old_end_date": ("Срок окончания работ до изменения", "date", "terms", "30.04.2027"),
"new_end_date": ("Новый срок окончания работ", "date", "terms", "20.05.2027"),
"extension_reason": ("Причины продления сроков", "text", "terms", "дополнительные работы"),
"extension_days": ("Продление сроков, дней", "number", "terms", "10"),
"amendment_reason": ("Основание дополнительного соглашения", "text", "terms", "дополнительные работы"),
"other_amendments": ("Иные изменения договора", "text", "terms", "нет"),
"amendment_appendix_list": ("Приложения к дополнительному соглашению", "text", "terms", "скорректированная смета"),
"discovery_date": ("Дата обнаружения обстоятельств/недостатков", "date", "terms", "15.03.2027"),
"obstacle_description": ("Описание препятствий (ст. 716 ГК РФ)", "text", "terms", "описание"),
"evidence_list": ("Подтверждающие доказательства", "text", "terms", "фото, запись в журнале работ"),
"suspension_start_date": ("Дата приостановки работ", "date", "terms", "15.03.2027"),
"suspension_action": ("Действие подрядчика: не приступает / приостанавливает", "string", "terms", "приостанавливает начатые работы"),
"obligation_due_date": ("Срок исполнения обязанности по договору", "date", "terms", "05.02.2027"),
"delay_days": ("Просрочка, дней", "number", "terms", "12"),
"downtime_fixation": ("Способ фиксации простоя", "text", "terms", "акт о простое от 15.03.2027"),
"resume_days": ("Срок возобновления работ, рабочих дней", "number", "terms", "3"),
"delivery_confirmation": ("Отметка о вручении/направлении уведомления", "string", "terms", "получено 16.03.2027, подпись"),
"attachment_list": ("Перечень приложений к письму", "text", "doc", "расчёт, фото"),
"acceptance_remarks": ("Замечания при приёмке", "text", "terms", "замечаний нет"),
"transfer_remarks": ("Замечания передающей стороны", "text", "terms", "замечаний нет"),
"remarks_cure_terms": ("Срок устранения замечаний", "string", "terms", "до 20.03.2027"),
"deadline_compliance": ("Соблюдение срока выполнения работ", "string", "terms", "в срок"),
"refusal_note": ("Отметка об отказе от подписания акта", "text", "terms", "Заказчик от подписания отказался, мотивированный отказ не представлен"),
"ks2_number": ("Номер КС-2", "string", "doc", "1"),
"ks2_date": ("Дата КС-2", "date", "doc", "31.03.2027"),
"ks3_number": ("Номер КС-3", "string", "doc", "1"),
"ks3_date": ("Дата КС-3", "date", "doc", "31.03.2027"),
"npd_receipt_number": ("Номер чека НПД", "string", "doc", "2000abcd"),
"npd_receipt_date": ("Дата чека НПД", "date", "doc", "05.04.2027"),
"act_amount": ("Стоимость по акту, руб.", "money", "finance", "300 000,00"),
"act_amount_words": ("Стоимость по акту прописью", "string", "finance", "Триста тысяч"),
"act_period_start": ("Начало отчётного периода акта", "date", "doc", "01.03.2027"),
"act_period_end": ("Конец отчётного периода акта", "date", "doc", "31.03.2027"),

"works_table": ("Таблица работ (маркер для конструктора: разворачивается в строки)", "table", "object", "таблица"),
"schedule_table": ("Таблица графика (маркер для конструктора)", "table", "object", "таблица"),
"row_number": ("Строка таблицы: номер", "number", "object", "1"),
"row_name": ("Строка таблицы: наименование", "string", "object", "Устройство стяжки"),
"row_unit": ("Строка таблицы: единица измерения", "string", "object", "м²"),
"row_quantity": ("Строка таблицы: количество/объём", "number", "object", "120"),
"row_quantity_contract": ("Строка таблицы: объём по договору", "number", "object", "150"),
"row_price": ("Строка таблицы: цена за единицу, руб.", "money", "object", "650,00"),
"row_amount": ("Строка таблицы: стоимость, руб.", "money", "object", "78 000,00"),
"row_materials_by": ("Строка таблицы: кто предоставляет материалы", "string", "object", "Подрядчик"),
"row_change_type": ("Строка таблицы: исключить / добавить", "string", "object", "добавить"),
"row_reason": ("Строка таблицы: причина дополнительных работ", "text", "object", "скрытый дефект основания"),
"row_condition": ("Строка таблицы: состояние/дефекты", "text", "object", "трещины в стяжке"),
"row_note": ("Строка таблицы: примечание", "string", "object", "фото 3–5"),
"stage_number": ("График: номер этапа", "number", "object", "1"),
"stage_name": ("График: этап", "string", "object", "Демонтаж"),
"stage_start_date": ("График: начало этапа", "date", "object", "10.02.2027"),
"stage_end_date": ("График: окончание этапа", "date", "object", "20.02.2027"),
"stage_amount": ("График: стоимость этапа, руб.", "money", "object", "200 000,00"),
"stage_result": ("График: результат этапа / документ приёмки", "string", "object", "акт КС-2"),
"doc_item_name": ("Перечень документации: наименование", "string", "object", "Рабочая документация"),
"doc_item_code": ("Перечень документации: шифр/номер", "string", "object", "12-АР"),
"doc_item_copies": ("Перечень документации: листов/экземпляров", "string", "object", "1 экз."),
"doc_item_format": ("Перечень документации: формат", "string", "object", "бумажный"),
"power_connection_point": ("Точка подключения электроснабжения", "string", "object", "ВРУ, щит № 1"),
"power_connection_specs": ("Характеристики электроснабжения", "string", "object", "380 В, 15 кВт"),
"power_meter_reading": ("Показания электросчётчика", "string", "object", "012345"),
"water_connection_point": ("Точка подключения водоснабжения", "string", "object", "ввод в здание"),
"water_connection_specs": ("Характеристики водоснабжения", "string", "object", "Ду 25"),
"water_meter_reading": ("Показания водосчётчика", "string", "object", "00123"),
"other_utility_name": ("Иной ресурс", "string", "object", "канализация"),
"other_connection_point": ("Точка подключения иного ресурса", "string", "object", "колодец К-1"),
"other_connection_specs": ("Характеристики иного ресурса", "string", "object", "—"),
"other_meter_reading": ("Показания прибора учёта иного ресурса", "string", "object", "—"),
"utilities_paid_by": ("Кто обеспечивает и оплачивает ресурсы", "string", "object", "Заказчик"),

"delivery_basis": ("Базис поставки", "string", "supply", "доставка на объект"),
"delivery_address": ("Адрес доставки", "string", "supply", "адрес объекта"),
"pickup_address": ("Адрес склада для самовывоза", "string", "supply", "адрес склада поставщика"),
"delivery_days": ("Срок поставки, рабочих дней", "number", "supply", "7"),
"delivery_start_event": ("Событие начала срока поставки", "string", "supply", "оплаты счёта"),
"shipment_notice_hours": ("Срок уведомления об отгрузке, часов", "number", "supply", "24"),
"unloading_party": ("Кто разгружает товар", "string", "supply", "Покупателем"),
"supply_payment_terms": ("Порядок оплаты поставки", "text", "supply", "100 % в течение 10 рабочих дней после приёмки"),
"shelf_life_percent": ("Минимальный остаточный срок годности, %", "percent", "supply", "70"),
"replacement_days": ("Срок допоставки/замены, рабочих дней", "number", "supply", "5"),
"hidden_defect_notice_days": ("Срок уведомления о скрытых недостатках товара, рабочих дней", "number", "supply", "3"),
"supplier_representative_arrival_hours": ("Срок явки представителя поставщика, часов", "number", "supply", "24"),
"supplier_representative_arrival_hours_remote": ("Срок явки иногороднего поставщика, часов", "number", "supply", "72"),
"loading_norm_hours": ("Нормативное время погрузки/разгрузки, часов", "number", "supply", "3"),
"specification_number": ("Номер спецификации", "string", "supply", "1"),
"specification_date": ("Дата спецификации", "date", "supply", "01.02.2027"),
"specification_total": ("Итого по спецификации, руб.", "money", "supply", "250 000,00"),
"goods_name": ("Товар: наименование", "string", "supply", "Смесь сухая"),
"goods_spec": ("Товар: марка/ГОСТ/ТУ", "string", "supply", "ГОСТ …"),
"goods_unit": ("Товар: единица измерения", "string", "supply", "кг"),
"goods_quantity": ("Товар: количество", "number", "supply", "1000"),
"goods_price": ("Товар: цена за единицу, руб.", "money", "supply", "25,00"),
"goods_amount": ("Товар: сумма, руб.", "money", "supply", "25 000,00"),

"machine_name": ("Техника: наименование", "string", "machinery", "Экскаватор-погрузчик"),
"machine_model": ("Техника: марка, модель", "string", "machinery", "модель"),
"machine_reg_number": ("Техника: государственный регистрационный знак", "string", "machinery", "0000 АА 00"),
"machine_attachments": ("Техника: навесное оборудование", "string", "machinery", "гидромолот"),
"machine_rate": ("Ставка аренды, руб.", "money", "machinery", "2 500,00"),
"rate_unit": ("Единица ставки", "string", "machinery", "машино-час"),
"rate_includes": ("Что включено в ставку", "text", "machinery", "работа экипажа, ГСМ"),
"minimum_order_hours": ("Минимальный оплачиваемый объём", "number", "machinery", "4"),
"shift_hours": ("Продолжительность смены, часов", "number", "machinery", "8"),
"fuel_supply_party": ("Кто обеспечивает ГСМ", "string", "machinery", "Арендодатель"),
"delivery_party": ("Кто доставляет технику", "string", "machinery", "Арендодателем"),
"delivery_cost_clause": ("Стоимость доставки/трала", "text", "machinery", "включена в ставку"),
"operator_info": ("Машинист и реквизиты удостоверения", "string", "machinery", "ФИО, удостоверение № …"),
"machine_arrival_datetime": ("Дата и время подачи техники", "string", "machinery", "10.02.2027 08:00"),
"planned_work_volume": ("Планируемый объём работы техники", "number", "machinery", "16"),
"lease_term_description": ("Срок аренды", "string", "machinery", "с 10.02.2027 по 10.03.2027"),
"replacement_hours": ("Срок ремонта/замены техники, часов", "number", "machinery", "24"),
"downtime_rate_percent": ("Оплата простоя по вине арендатора, % от ставки", "percent", "machinery", "50"),
"weather_downtime_clause": ("Порядок оплаты простоя по погоде", "text", "machinery", "не оплачивается"),
"insurance_clause": ("Страхование техники", "text", "machinery", "осуществляется Арендодателем"),
"reporting_period": ("Отчётный период расчётов за технику", "string", "machinery", "календарный месяц"),
"order_number": ("Номер заявки на технику", "string", "machinery", "1"),
"order_date": ("Дата заявки на технику", "date", "machinery", "05.02.2027"),
"order_notice_hours": ("Срок подачи заявки, часов", "number", "machinery", "24"),
"order_confirm_hours": ("Срок подтверждения заявки, часов", "number", "machinery", "4"),

"acceptance_docs_list": ("Документы, подтверждающие сдачу/приёмку", "text", "claim", "акт № 1 от 31.03.2027"),
"debt_amount": ("Сумма задолженности, руб.", "money", "claim", "300 000,00"),
"debt_amount_words": ("Сумма задолженности прописью", "string", "claim", "Триста тысяч"),
"paid_amount": ("Частично оплачено, руб.", "money", "claim", "0,00"),
"penalty_clause_number": ("Пункт договора о неустойке", "string", "claim", "10.2"),
"penalty_period_start": ("Начало периода неустойки", "date", "claim", "11.04.2027"),
"penalty_period_end": ("Конец периода неустойки", "date", "claim", "27.04.2027"),
"penalty_amount": ("Сумма неустойки, руб.", "money", "claim", "5 100,00"),
"interest_395_amount": ("Проценты по ст. 395 ГК РФ, руб.", "money", "claim", "4 800,00"),
"works_status": ("Состояние работ при просрочке", "string", "claim", "не завершены"),
"cure_deadline": ("Срок исполнения требования", "date", "claim", "15.05.2027"),
"defects_description": ("Описание недостатков", "text", "claim", "протечки кровли"),
"warranty_end_date": ("Дата окончания гарантийного срока", "date", "claim", "31.03.2030"),
"inspection_act_date": ("Дата акта осмотра недостатков", "date", "claim", "20.04.2027"),
"defect_costs": ("Расходы на устранение недостатков, руб.", "money", "claim", "40 000,00"),
"claim_demand_1": ("Требование претензии 1", "text", "claim", "оплатить задолженность …"),
"claim_demand_2": ("Требование претензии 2", "text", "claim", "уплатить неустойку …"),
"claim_demand_3": ("Требование претензии 3", "text", "claim", "сообщить о принятом решении"),
}

TOKEN = re.compile(r"\{\{(.*?)\}\}", re.S)
KEY_RE = re.compile(r"^[a-z][a-z0-9_]*$")

def scan():
    used = {}
    problems = []
    for f in TEMPLATES:
        t = open(os.path.join(BASE, f), encoding="utf8").read()
        if t.count("{{") != t.count("}}"):
            problems.append(f"{f}: число открывающих и закрывающих скобок не совпадает")
        stripped = TOKEN.sub("", t)
        if "{{" in stripped or "}}" in stripped or "{" in stripped.replace("}", "") and re.search(r"(?<!\{)\{(?!\{)|(?<!\})\}(?!\})", stripped):
            problems.append(f"{f}: битый или одиночный синтаксис скобок")
        for k in TOKEN.findall(t):
            if not KEY_RE.match(k):
                problems.append(f"{f}: некорректный ключ {{{{{k}}}}}")
            used.setdefault(k, set()).add(f)
    return used, problems

def build():
    used, _ = scan()
    missing_meta = sorted(set(used) - set(M))
    if missing_meta:
        print("Нет описания для ключей:", missing_meta)
        sys.exit(2)
    items = []
    for k in sorted(used):
        label, typ, group, example = M[k]
        items.append({"key": k, "label": label, "type": typ, "group": group, "example": example,
                      "required_in": sorted(used[k])})
    out = {"version": "1.0", "syntax": "{{snake_case}}", "generated_for": "Стройка (stroyka26.pro)",
           "placeholders": items}
    with open(os.path.join(BASE, "placeholders.json"), "w", encoding="utf8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print(f"placeholders.json: {len(items)} ключей")

def check():
    ok = True
    expected = [f"{i:02d}_" for i in range(1, 14)]
    files = sorted(os.listdir(BASE))
    for pref in expected:
        m = [f for f in files if f.startswith(pref) and f.endswith(".md")]
        if not m or os.path.getsize(os.path.join(BASE, m[0])) == 0:
            print("НЕТ ИЛИ ПУСТ:", pref); ok = False
    for f in ["placeholders.json", "README.md"]:
        p = os.path.join(BASE, f)
        if not os.path.exists(p) or os.path.getsize(p) == 0:
            print("НЕТ ИЛИ ПУСТ:", f); ok = False
    used, problems = scan()
    for p in problems:
        print("СИНТАКСИС:", p); ok = False
    data = json.load(open(os.path.join(BASE, "placeholders.json"), encoding="utf8"))
    reg = {x["key"]: x for x in data["placeholders"]}
    undefined = sorted(set(used) - set(reg))
    dead = sorted(set(reg) - set(used))
    bad_req = sorted(k for k in set(used) & set(reg) if sorted(used[k]) != sorted(reg[k]["required_in"]))
    print(f"Файлов шаблонов: {len(TEMPLATES)}; ключей в шаблонах: {len(used)}; ключей в JSON: {len(reg)}")
    print("Не описаны в JSON:", undefined or 0)
    print("Мёртвые в JSON:", dead or 0)
    print("Неверный required_in:", bad_req or 0)
    if undefined or dead or bad_req:
        ok = False
    banned = ["Буцыкин", "Альянс", "261103507630", "2611008712", "Николай", "Красногвардейск"]
    for f in files:
        if f.endswith((".md", ".json")):
            t = open(os.path.join(BASE, f), encoding="utf8").read()
            for b in banned:
                if b.lower() in t.lower():
                    print(f"РЕКВИЗИТЫ: {f} содержит «{b}»"); ok = False
            if f == "README.md":
                continue
    print("ИТОГ:", "OK" if ok else "ЕСТЬ ОШИБКИ")
    return ok

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "build":
        build()
    else:
        sys.exit(0 if check() else 1)
