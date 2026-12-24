# Протокол приёмки · QA-01–41

[К очереди](README.md) · [Живой журнал #612](https://github.com/marikol444707-ux/stroyka-app/issues/612) · [Сверки бухгалтерии](finance.md)

Срез на 25.12.2026 по QA-41 включительно. Первые 32 строки из плана, следующие девять из журнала. 22 первоочередных P1 и 19 P2. Уровень важности сохраняется и у регрессионной проверки. Номер ведёт к первому описанию, столбец F указывает основную связанную функцию. Цифры в рублях, если не указана другая единица.

По QA-01–17 в прежних отчётах есть отметки об исправлении или повторной проверке. Их повторяем на новой версии. Для QA-18–41 нужно сверить актуальную версию, воспроизвести замечание или уточнить правило. Утверждение о 41 открытой ошибке из этого списка не следует.

## Повтор после прежних исправлений

| Протокол | Приоритет | Карта | Что проверить |
|---|---|---|---|
| [QA-01](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8009725961) | P1 | [F019](functions-001-044.md#f019) | Из двух одноимённых строк сметы изменить только выбранную. Неоднозначный выбор отправить на сверку |
| [QA-02](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8009746012) | P1 | [F021](functions-001-044.md#f021) | После изменения сметы сохранить принятый объём и пересчитать прогресс. 2 500,20 из 3 100,24 дают 81% при округлении |
| [QA-03](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8009868268) | P2 | [F063](functions-045-087.md#f063) | Отклонить отрицательное количество при складской операции без движения остатка |
| [QA-04](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8013621172) | P2 | [F107](functions-088-122.md#f107) | Отображать передачу сделки в работу только при подтверждённой связи с объектом |
| [QA-05](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8017011463) | P1 | [F045](functions-045-087.md#f045) | При открытии документа и его файла учитывать одинаковые права |
| [QA-06](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8014917881) | P2 | [F003](functions-001-044.md#f003) | После приёмки поручения сохранить последний отчёт в истории |
| [QA-07](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8017038255) | P1 | [F101](functions-088-122.md#f101) | При повторном приглашении поставщика по ИНН показать существующую связь |
| [QA-08](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8017887758) | P1 | [F095](functions-088-122.md#f095) | Регистрация мастера, прораба и субподрядчика приводит к положенному кабинету |
| [QA-09](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8018002981) | P1 | [F089](functions-088-122.md#f089) | Прораб видит положенный ему табель по назначению |
| [QA-10](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8019614662) | P2 | [F042](functions-001-044.md#f042) | Критичность предписания сохраняется после перезагрузки |
| [QA-11](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8019614662) | P1 | [F042](functions-001-044.md#f042) | Технадзор может вернуть замечание на доработку и затем закрыть с подтверждением |
| [QA-12](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8019614662) | P2 | [F038](functions-001-044.md#f038) | Действия входного контроля видны на экране 1280×900 и телефоне |
| [QA-13](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8020974496) | P2 | [F022](functions-001-044.md#f022) | Прайс сразу доступен на новом объекте |
| [QA-14](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8022430830) | P2 | [F013](functions-001-044.md#f013) | После сохранения обмеров обновить зависимые значения без ручной перезагрузки |
| [QA-15](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8025438289) | P1 | [F030](functions-001-044.md#f030) | На коммерческом объекте мастер сдаёт 3,25 с фото. Сверить раздельно 391,95 и 489,94 для исполнителя и заказчика |
| [QA-16](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8026013709) | P1 | [F005](functions-001-044.md#f005) | Сообщение №201 видно в чате, история доступна |
| [QA-17](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8028139626) | P2 | [F076](functions-045-087.md#f076) | Сотрудник видит свою выдачу 800,05 на карту в «Моих тратах». Два проверенных чека 300,03 и 500,02 закрывают остаток |

## Сверка исходных замечаний

| Протокол | Приоритет | Карта | Что проверить |
|---|---|---|---|
| [QA-18](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8027170225) | P2 | [F065](functions-045-087.md#f065) | Повторно распечатать М-11 без второго движения |
| [QA-19](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8028177627) | P1 | [F077](functions-045-087.md#f077) | Из 500,05 подтвердить 300,03 один раз. Под отчётом остаётся 200,02 |
| [QA-20](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8028541514) | P1 | [F082](functions-045-087.md#f082) | Оклад 10 000 не меняется при открытии табеля |
| [QA-21](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8031942479) | P1 | [F068](functions-045-087.md#f068) | Возврат 2 единиц из 10 корректирует стоимость товара. Отдельно сверить долг и фактическое движение денег |
| [QA-22](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8032573501) | P2 | [F082](functions-045-087.md#f082) | Различить аванс по оплате труда 150,02 и подотчёт. Проверить зачёт по основанию |
| [QA-23](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8033311950) | P2 | [F035](functions-001-044.md#f035) | После выплаты 30,01 сверить долг бригаде и отдельную запись движения денег |
| [QA-24](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8036790901) | P1 | [F080](functions-045-087.md#f080) | Отмена 400,01 оставляет чистую оплату 600,02. Восстановить долг без поступления от покупателя |
| [QA-25](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8036790901) | P2 | [F087](functions-045-087.md#f087) | Для чека самозанятого запрашивать только нужные реквизиты |
| [QA-26](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8036790901) | P2 | [F087](functions-045-087.md#f087) | Привязать чек к конкретному акту и показать отсутствие нужного чека |
| [QA-27](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8038312503) | P1 | [F082](functions-045-087.md#f082) | При несовместимых основаниях расчёта выявить одновременное начисление зарплаты и выплаты самозанятому |
| [QA-28](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8038312503) | P2 | [F087](functions-045-087.md#f087) | При отмене начисления сохранить связь с чеком и историю корректировки |
| [QA-29](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8038856196) | P1 | [F081](functions-045-087.md#f081) | При расхождении 10,03 остановить утверждение до сверки. 300,04 минус 100,01 дают 200,03 |
| [QA-30](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8038856196) | P2 | [F084](functions-045-087.md#f084) | В истории показать понятные значения до и после изменения |
| [QA-31](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8041576682) | P1 | [F074](functions-045-087.md#f074) | Сохранить 150,03 архивного объекта в историческом итоге компании. Активные объекты фильтровать явно |
| [QA-32](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8041576682) | P2 | [F016](functions-001-044.md#f016) | Показать долг поставщику 200,03 перед архивированием и оставить его на контроле |

## Дополнения после сборки плана

| Протокол | Приоритет | Карта | Что проверить |
|---|---|---|---|
| [QA-33](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8042949117) | P1 | [F024](functions-001-044.md#f024) | При приёмке дополнительной работы сохранить копейки |
| [QA-34](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8042949117) | P1 | [F074](functions-045-087.md#f074) | Включить подтверждённые дополнительные работы в расчёт результата вместе с относящимися к ним затратами |
| [QA-35](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8042949117) | P2 | [F024](functions-001-044.md#f024) | Сверить плановые 250,03 допсоглашения с ЖПР до начала работ |
| [QA-36](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8044472234) | P1 | [F029](functions-001-044.md#f029) | Перейти от согласованного допсоглашения к выполнению без повторного ввода |
| [QA-37](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8044472234) | P1 | [F031](functions-001-044.md#f031) | Связать принятое выполнение с карточкой исполнителя для акта и расчёта |
| [QA-38](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8045974475) | P2 | [F107](functions-088-122.md#f107) | При создании нескольких документов сделки не переносить весь бюджет в каждый |
| [QA-39](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8045974475) | P1 | [F107](functions-088-122.md#f107) | Показывать договор подписанным после подтверждения подписания |
| [QA-40](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8047148946) | P2 | [F080](functions-045-087.md#f080) | Разделить ожидающие утверждения 200,02 и подлежащие оплате суммы |
| [QA-41](https://github.com/marikol444707-ux/stroyka-app/issues/612#issuecomment-8047148946) | P1 | [F080](functions-045-087.md#f080) | Обработать вручную введённый счёт без объекта по полномочиям. Утвердить или аннулировать без фиктивного объекта |

Результат разработчика в #618 — код QA, SHA, роль, тестовые условия, ожидание, факт и ссылка на PR. Новые результаты живых испытаний брать из #612 с сохранением номеров. Если одну причину проверяют несколько сценариев, связать их с одним исправлением.
