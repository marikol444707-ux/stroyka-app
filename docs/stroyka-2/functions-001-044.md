# Карта функций · F001–F044

[К очереди](README.md) · [Экраны](screens.md) · [Замечания](qa.md)

«Исходно» — наблюдение на дату разбора 24.12.2026. Перед правкой сверить с dev. Файлы указаны для навигации, приёмку фиксировать в #618.

## Утро директора и связь

<a id="f001"></a>

### F001 · Открыть сводку дня

- **Исходно** — Главная, показатели, риски, производство, снабжение и сводка директора
- **Оставить** — Сверху поставить то, что ждёт решения, кассу и ближайшие обязательства в пределах прав, затем проблемные объекты. Нажатие ведёт к первичному документу.
- **Проверка** — Сумма на главной раскрывается до тех же операций, что в бухгалтерии за этот период.
- Проверяет — Директор. Раздел 07.1 · стр. 42.
- [DashboardPage.jsx](../../src/features/dashboard/DashboardPage.jsx) · [DashboardRisksPanel.jsx](../../src/components/DashboardRisksPanel.jsx) · [DirectorDailyBriefPanel.jsx](../../src/components/DirectorDailyBriefPanel.jsx)

<a id="f002"></a>

### F002 · Решить, что утвердить или вернуть

- **Исходно** — Заявки в снабжении, работы в журнале, отчёты в поручениях и документы в своих разделах
- **Объединить** — Собрать ссылки в «На согласование». Оставить прежних ответственных, основания и разные кнопки для разных решений. Общая очередь пока предложение.
- **Проверка** — После возврата документа с причиной он исчезает из очереди согласующего и появляется у автора.
- Проверяет — Директор. Раздел 06.1 · стр. 42.
- [SupplyPage.jsx](../../src/components/SupplyPage.jsx) · [WorkAcceptancePanel.jsx](../../src/features/work-acceptance/WorkAcceptancePanel.jsx) · [AssignmentsPage.jsx](../../src/components/AssignmentsPage.jsx) · [ProjectDocumentsRegistryPanel.jsx](../../src/components/ProjectDocumentsRegistryPanel.jsx)

<a id="f003"></a>

### F003 · Дать поручение и принять отчёт

- **Исходно** — Поручения, исполнитель, сроки, статус, отчёт с приложением
- **Оставить** — В один шаг создать из замечания или документа. У исполнителя оставить «Мои задачи», у руководителя — просрочки и отчёты на проверку.
- **Проверка** — Повторное создание из одного замечания открывает действующее поручение.
- Проверяет — Директор. Раздел 06.2 · стр. 42.
- [AssignmentsPage.jsx](../../src/components/AssignmentsPage.jsx) · [AssignmentDailyDraftPreviewPanel.jsx](../../src/features/assignment-daily-drafts/AssignmentDailyDraftPreviewPanel.jsx)

<a id="f004"></a>

### F004 · Проверить отклонения и затраты

- **Исходно** — Аналитика, показатели на главной, экономика, риски и события объекта
- **Объединить** — В «Контроль» свести сравнение объектов. Показать план, факт, разницу и причину. Из суммы открывать её состав, а не ещё один отчёт с такой же цифрой.
- **Проверка** — Разница план–факт расшифровывается по строкам и совпадает с суммой отклонений.
- Проверяет — Директор. Раздел 07.1 · стр. 42.
- [AnalyticsPage.jsx](../../src/components/AnalyticsPage.jsx) · [AnalyticsProjectExpensesPanel.jsx](../../src/components/AnalyticsProjectExpensesPanel.jsx) · [ProjectEconomyPanel.jsx](../../src/components/ProjectEconomyPanel.jsx)

<a id="f005"></a>

### F005 · Обсудить вопрос с командой

- **Исходно** — Чат компании в панели и на телефоне, чат объекта во вкладке «Журналы»
- **Объединить** — Один вход «Чат» с выбором компании и объекта. В каждой переписке свои участники. Сообщение не заменяет поручение или подпись.
- **Проверка** — После 201-го сообщения видна новая запись, у старых сохранена история.
- Проверяет — Директор. Раздел 06.2 · стр. 43.
- [CompanyChatPage.jsx](../../src/components/CompanyChatPage.jsx) · [ProjectChatTab.jsx](../../src/features/projects/ProjectChatTab.jsx) · [MobileBottomNav.jsx](../../src/components/MobileBottomNav.jsx)

<a id="f006"></a>

### F006 · Найти запись и перейти из уведомления

- **Исходно** — Поиск и уведомления в верхней панели
- **В карточку** — Оставить рядом с заголовком. Открывать точную запись и подсвечивать её. При смене организации запрашивать результаты заново.
- **Проверка** — Уведомление открывает нужную версию документа в выбранной компании.
- Проверяет — Директор. Раздел 06.2 · стр. 43.
- [AppHeaderBar.jsx](../../src/components/AppHeaderBar.jsx) · [useCompanySearch.js](../../src/features/navigation/useCompanySearch.js) · [NotificationsDropdown.jsx](../../src/components/NotificationsDropdown.jsx)

<a id="f007"></a>

### F007 · Открывать разделы через меню быстрых действий

- **Исходно** — В быстрых действиях есть «Проекты», «Склад», «Поручения» и «Чат». Часть повторяет основную навигацию
- **Убрать вход** — Убрать повторные переходы там, где кнопка уже рядом. В «+» поставить операции по роли, например «Принять товар» и «Создать поручение».
- **Проверка** — После удаления лишнего входа все его рабочие действия доступны из профильных карточек.
- Проверяет — Директор. Раздел UX-01 · стр. 43.
- [quickActionRegistry.js](../../src/features/quick-actions/quickActionRegistry.js) · [MobileBottomNav.jsx](../../src/components/MobileBottomNav.jsx) · [QuickActionsModal.jsx](../../src/components/QuickActionsModal.jsx)

<a id="f008"></a>

### F008 · Разобрать историю изменений

- **Исходно** — Журнал действий, события объекта и аудит бухгалтерии
- **В карточку** — Общий переход «История» с фильтром по документу. Технический и денежный след сохранять отдельно от журнала производства работ.
- **Проверка** — У изменения видны дата, сотрудник, основание и предыдущая версия.
- Проверяет — Директор. Раздел 07.1 · стр. 43.
- [ActivityLogPage.jsx](../../src/components/ActivityLogPage.jsx) · [ProjectEventsPanel.jsx](../../src/features/projects/ProjectEventsPanel.jsx) · [AccountingAuditPanel.jsx](../../src/components/AccountingAuditPanel.jsx)

## Объекты, запуск и сроки

<a id="f009"></a>

### F009 · Создать или открыть объект

- **Исходно** — Проекты, список, карточка, редактирование и выбор заказчика
- **Оставить** — Вынести «Объекты» на первый уровень. На карточке сразу показать ответственного, ближайший срок и проблему. Один объект не нужно создавать повторно для сметы или склада.
- **Проверка** — Два одноимённых объекта остаются отдельными карточками с разными адресами.
- Проверяет — Руководитель объекта. Раздел 02.2 · стр. 44.
- [ProjectsPage.jsx](../../src/features/projects/ProjectsPage.jsx) · [AppProjectEditModals.jsx](../../src/components/AppProjectEditModals.jsx) · [ProjectCustomerSelect.jsx](../../src/features/projects/ProjectCustomerSelect.jsx)

<a id="f010"></a>

### F010 · Подготовить запуск

- **Исходно** — Объект → Запуск объекта, проверка данных, документов и черновика
- **В карточку** — Показывать список недостающего до старта. После запуска убрать вкладку из обычного вида, историю подготовки оставить.
- **Проверка** — При отсутствии ответственного в обзоре указан пробел и доступно назначение.
- Проверяет — Руководитель объекта. Раздел 02.2 · стр. 44.
- [ProjectLaunchPanel.jsx](../../src/features/project-launch/ProjectLaunchPanel.jsx)

<a id="f011"></a>

### F011 · Посмотреть общие данные и связи

- **Исходно** — Общее, связи объекта, сводка сроков и переходы к сметам и журналам
- **Объединить** — Собрать шапку карточки из тех же данных. Оставить переходы к связанным записям. У каждого показателя один способ расчёта.
- **Проверка** — После замены реквизитов прежний подписанный договор печатается без изменений.
- Проверяет — Руководитель объекта. Раздел 02.2 · стр. 44.
- [ProjectOverviewTab.jsx](../../src/features/projects/ProjectOverviewTab.jsx) · [ProjectObjectLinksPanel.jsx](../../src/components/ProjectObjectLinksPanel.jsx) · [ProjectScheduleSummaryPanel.jsx](../../src/components/ProjectScheduleSummaryPanel.jsx)

<a id="f012"></a>

### F012 · Проверить этапы и сроки

- **Исходно** — Карта руководителя. При другом режиме доступны «График» и «Этапы»
- **Объединить** — Сделать одну точку входа «Сроки». С карты открывать исходный этап для правки. Сама карта служит для просмотра.
- **Проверка** — После переноса этапа видны предыдущий срок, новый срок и причина.
- Проверяет — Руководитель объекта. Раздел 02.2 · стр. 44.
- [ProjectDirectorMapPanel.jsx](../../src/features/director-map/ProjectDirectorMapPanel.jsx) · [ProjectScheduleTab.jsx](../../src/features/projects/ProjectScheduleTab.jsx) · [ProjectStagesTab.jsx](../../src/features/projects/ProjectStagesTab.jsx) · [ProjectTabsNav.jsx](../../src/components/ProjectTabsNav.jsx)

<a id="f013"></a>

### F013 · Привязать проект и обмеры

- **Исходно** — Объект → Проект / Обмеры, источники измерений
- **В карточку** — Хранить исходный файл и подтверждённый обмер рядом. Изменение замера показывает затронутые позиции до пересчёта.
- **Проверка** — Принятая версия обмера отражена в объекте сразу после проверки.
- Проверяет — Руководитель объекта. Раздел 03.1 · стр. 45.
- [ProjectMeasurementSourcesTab.jsx](../../src/features/projects/ProjectMeasurementSourcesTab.jsx) · [EstimateMeasurementComparisonPanel.jsx](../../src/components/EstimateMeasurementComparisonPanel.jsx)

<a id="f014"></a>

### F014 · Задать помещения, двери, окна и объёмы

- **Исходно** — Объект → Помещения
- **В карточку** — Открывать детальный расчёт для нужного помещения или вида работ. Общие работы разрешать без фиктивной комнаты.
- **Проверка** — После уточнения размеров одного окна не меняются другие помещения.
- Проверяет — Руководитель объекта. Раздел 03.1 · стр. 45.
- [ProjectRoomsTab.jsx](../../src/features/projects/ProjectRoomsTab.jsx) · [MasterCabinetPage.jsx](../../src/components/MasterCabinetPage.jsx)

<a id="f015"></a>

### F015 · Проверить готовность по чек-листу

- **Исходно** — Работы → Чек-листы
- **В карточку** — Показывать пункты при запуске этапа или сдаче. Просроченный обязательный пункт выводить ответственному.
- **Проверка** — Незакрытый обязательный пункт показывает исполнителя и срок устранения.
- Проверяет — Руководитель объекта. Раздел 03.3 · стр. 45.
- [ProjectChecklistsTab.jsx](../../src/features/projects/ProjectChecklistsTab.jsx)

<a id="f016"></a>

### F016 · Закрыть, архивировать и восстановить объект

- **Исходно** — Проекты, архив и восстановление, сведения об архивных сметах
- **Оставить** — Одна команда должна убирать связанные записи из активных списков, сохраняя документы, долги и поиск по архиву. Отдельно проверять восстановление.
- **Проверка** — Архив скрывает активную смету, прошлые расходы и долг сохраняются.
- Проверяет — Руководитель объекта. Раздел 02.2 · стр. 45.
- [ProjectsPage.jsx](../../src/features/projects/ProjectsPage.jsx) · [RestoreProject.jsx](../../src/features/projects/RestoreProject.jsx) · [ArchivedEstimateDetails.jsx](../../src/features/projects/ArchivedEstimateDetails.jsx)

## Сметы, объёмы и нормы

<a id="f017"></a>

### F017 · Найти смету по объекту или по всей компании

- **Исходно** — Сметы → Сметы и вкладка «Смета» внутри объекта
- **Объединить** — Оставить одну карточку сметы. В объекте открывать её с фильтром, сметчику сохранить общий реестр по объектам и поиск.
- **Проверка** — При фильтре по объекту не появляются сметы его одноимённого соседа.
- Проверяет — Сметчик. Раздел 03.1 · стр. 46.
- [EstimatesPage.jsx](../../src/features/estimates/EstimatesPage.jsx) · [ProjectTabsNav.jsx](../../src/components/ProjectTabsNav.jsx) · [EstimateSearchResults.jsx](../../src/components/EstimateSearchResults.jsx)

<a id="f018"></a>

### F018 · Создать смету или загрузить из ГРАНД-Сметы

- **Исходно** — Сметы, создание, шаблоны, импорт с проверкой
- **Оставить** — Одна команда «Добавить смету» с выбором источника. До принятия показать ошибки строк, единицы и контрольный итог.
- **Проверка** — После импорта сверены единицы, разделы, объёмы, цены и общий итог исходной сметы.
- Проверяет — Сметчик. Раздел 03.1 · стр. 46.
- [EstimateCreateActions.jsx](../../src/components/EstimateCreateActions.jsx) · [EstimateImportView.jsx](../../src/components/EstimateImportView.jsx) · [EstimateTemplatesList.jsx](../../src/components/EstimateTemplatesList.jsx)

<a id="f019"></a>

### F019 · Уточнить позиции и расценки

- **Исходно** — Редактор разделов, работ, цен и итогов, подсказки похожих позиций
- **Оставить** — Оставить редактор сметчику. Повтор названия считать поводом проверить раздел, единицу и объём. Автоматически строки не удалять.
- **Проверка** — У двух одинаково названных работ меняется только выбранная строка.
- Проверяет — Сметчик. Раздел 03.1 · стр. 46.
- [EstimateSectionsEditor.jsx](../../src/components/EstimateSectionsEditor.jsx) · [EstimateTotalCard.jsx](../../src/components/EstimateTotalCard.jsx) · [EstimateDuplicateWorkSummaryPanel.jsx](../../src/components/EstimateDuplicateWorkSummaryPanel.jsx)

<a id="f020"></a>

### F020 · Вести внутренние расценки исполнителей

- **Исходно** — Смета, цены исполнения, расчёт с бригадой
- **По роли** — Прорабу показывать объёмы и разрешённые цены исполнителя. Цены заказчика, маржу и бюджет ограничить отдельно, в том числе в выгрузках.
- **Проверка** — Смена расценки заказчика не изменяет принятую ставку исполнителя.
- Проверяет — Сметчик. Раздел 03.2 · стр. 46.
- [EstimateExecutionPricingPanel.jsx](../../src/components/EstimateExecutionPricingPanel.jsx) · [ProjectBrigadeBulkPricePanel.jsx](../../src/components/ProjectBrigadeBulkPricePanel.jsx) · [estimateAccess.js](../../src/features/estimates/estimateAccess.js)

<a id="f021"></a>

### F021 · Утвердить версию или вернуться к истории

- **Исходно** — Статус сметы, история версий и архив
- **В карточку** — Для работы брать действующую версию. Перед заменой показать затронутые объёмы, акты и закупки. Старые основания сохранять.
- **Проверка** — В старой версии доступны её суммы и связанные с ней акты.
- Проверяет — Сметчик. Раздел 03.1 · стр. 47.
- [EstimateSelectedStatusActions.jsx](../../src/components/EstimateSelectedStatusActions.jsx) · [EstimateVersionHistoryModal.jsx](../../src/components/EstimateVersionHistoryModal.jsx) · [ArchivedEstimateDetails.jsx](../../src/features/projects/ArchivedEstimateDetails.jsx)

<a id="f022"></a>

### F022 · Использовать прайсы и шаблоны

- **Исходно** — Сметы → Прайс-листы, создание прайса по смете
- **В карточку** — Встроить подбор в редактор. Общий справочник оставить тем, кто его ведёт. Изменение прайса не должно менять подписанные цены.
- **Проверка** — Прайс можно выбрать в новом проекте без предварительного посещения раздела смет.
- Проверяет — Сметчик. Раздел 03.1 · стр. 47.
- [EstimatesTabsNav.jsx](../../src/components/EstimatesTabsNav.jsx) · [PricelistsPage.jsx](../../src/components/PricelistsPage.jsx) · [PricelistFromEstimateModal.jsx](../../src/components/PricelistFromEstimateModal.jsx)

<a id="f023"></a>

### F023 · Сравнить сметы, обмеры и выполненные объёмы

- **Исходно** — Сверки смет, сравнение обмеров, Сверка ЖПР
- **Объединить** — Общий экран «Расхождения» с указанием обеих сравниваемых величин. Переход к строке и источнику. Для разных сверок оставить свои правила.
- **Проверка** — Нажатие на расхождение показывает обе строки и принятый объём.
- Проверяет — Сметчик. Раздел 03.1 · стр. 47.
- [EstimateReconciliationsPanel.jsx](../../src/components/EstimateReconciliationsPanel.jsx) · [EstimateMeasurementComparisonPanel.jsx](../../src/components/EstimateMeasurementComparisonPanel.jsx) · [WorkJournalEstimateReconciliationPanel.jsx](../../src/components/WorkJournalEstimateReconciliationPanel.jsx)

<a id="f024"></a>

### F024 · Оформить изменение и работу вне сметы

- **Исходно** — Работы → Изменения к смете, создание, согласование, отмена
- **Оставить** — Из записи мастера создать один запрос с основанием и фото. Изменять действующий объём и сумму только после нужных согласований.
- **Проверка** — До решения по допработе она не увеличивает доступный лимит основного наряда.
- Проверяет — Сметчик. Раздел 03.1 · стр. 48.
- [ProjectEstimateChangesTab.jsx](../../src/features/projects/ProjectEstimateChangesTab.jsx) · [MasterCabinetPage.jsx](../../src/components/MasterCabinetPage.jsx) · [EstimateChangeReconcileTask.jsx](../../src/features/ai-control/EstimateChangeReconcileTask.jsx)

<a id="f025"></a>

### F025 · Настроить расход материала на единицу работы

- **Исходно** — Сметы → Нормы материалов, покрытие, предложения и исключения
- **По роли** — Норму и единицу утверждает специалист. При пробеле показывать «нет нормы», не подставлять нулевую потребность.
- **Проверка** — У каждой нормы видна единица, источник и дата действия.
- Проверяет — Сметчик. Раздел 03.1 · стр. 48.
- [MaterialNormCoveragePanel.jsx](../../src/components/MaterialNormCoveragePanel.jsx) · [MaterialNormSuggestionsPanel.jsx](../../src/components/MaterialNormSuggestionsPanel.jsx) · [MaterialNormOverridesPanel.jsx](../../src/components/MaterialNormOverridesPanel.jsx)

<a id="f026"></a>

### F026 · Посчитать потребность и нехватку

- **Исходно** — Контроль материалов в объекте, просмотр расчёта норм и сверка
- **В карточку** — Считать программно по утверждённым данным. Раздельно показывать потребность, выданное, пригодный остаток и поставки в пути. Не создавать заявку дважды.
- **Проверка** — Две единицы в пути не попадают одновременно в склад назначения и в новый заказ.
- Проверяет — Сметчик. Раздел 04.1 · стр. 48.
- [ProjectMaterialsControlPanel.jsx](../../src/components/ProjectMaterialsControlPanel.jsx) · [MaterialProjectionDryRunPanel.jsx](../../src/components/MaterialProjectionDryRunPanel.jsx) · [MaterialReconciliationPanel.jsx](../../src/components/MaterialReconciliationPanel.jsx)

<a id="f027"></a>

### F027 · Попросить ИИ подготовить смету или прайс

- **Исходно** — В коде есть генерация сметы и прайса, чат по смете
- **По выбору** — Оставить как дополнительный черновик внутри редактора. Без подтверждённых цен и проверки специалистом в расчёты не переносить.
- **Проверка** — Черновик сметы не меняет утверждённую версию без решения сметчика.
- Проверяет — Сметчик. Раздел 08.2 · стр. 48.
- [GenerateEstimateModal.jsx](../../src/components/GenerateEstimateModal.jsx) · [GeneratePricelistModal.jsx](../../src/components/GeneratePricelistModal.jsx) · [EstimateChatModal.jsx](../../src/components/EstimateChatModal.jsx)

## Бригады, выполнение и фото

<a id="f028"></a>

### F028 · Закрепить бригаду и договорные цены

- **Исходно** — Работы → Расчёт с бригадой, состав работ и цены
- **По роли** — Оставить руководителю работ. Подтягивать разрешённые позиции, отдельно фиксировать согласованную цену исполнителя.
- **Проверка** — При смене бригады принятые метры остаются у первоначального исполнителя.
- Проверяет — Прораб и бригадир. Раздел 05.3 · стр. 49.
- [ProjectBrigadeCalculationTab.jsx](../../src/components/ProjectBrigadeCalculationTab.jsx) · [ProjectBrigadeCreateForm.jsx](../../src/components/ProjectBrigadeCreateForm.jsx) · [ProjectBrigadeCalculationTable.jsx](../../src/components/ProjectBrigadeCalculationTable.jsx)

<a id="f029"></a>

### F029 · Выдать наряд и проверить его статус

- **Исходно** — Назначение работ и список заданий исполнителя
- **Оставить** — У мастера первым делом показывать свой наряд, объект, объём и срок. У руководителя — остаток по наряду.
- **Проверка** — Из 100 м выданы 60 м. Доступный объём другого участка равен 40 м.
- Проверяет — Прораб и бригадир. Раздел 03.3 · стр. 49.
- [WorkAssignmentModal.jsx](../../src/features/work-assignment/WorkAssignmentModal.jsx) · [WorkAssignmentStatusPanel.jsx](../../src/features/work-assignment/WorkAssignmentStatusPanel.jsx) · [MasterCabinetPage.jsx](../../src/components/MasterCabinetPage.jsx)

<a id="f030"></a>

### F030 · Сдать объём работ с фото

- **Исходно** — Кабинет мастера, работы, фото, отправка и сверка наряда с действующей строкой сметы
- **Оставить** — Одна форма с объектом из наряда. Добавленные фото прикреплять к конкретной работе. Повторную отправку одной записи учитывать только один раз.
- **Проверка** — Повторная отправка одной смены не меняет суммарный объём или число фотографий.
- Проверяет — Прораб и бригадир. Раздел 03.3 · стр. 49.
- [MasterCabinetPage.jsx](../../src/components/MasterCabinetPage.jsx) · [MasterWorkJournalPhotoField.jsx](../../src/components/MasterWorkJournalPhotoField.jsx) · [WorkSubmitButton.jsx](../../src/features/work-journal/WorkSubmitButton.jsx) · [WorkSubmissionRecovery.jsx](../../src/features/work-material-accounting/WorkSubmissionRecovery.jsx) · [assigned_estimate.py](../../backend/features/work_journal/assigned_estimate.py)

<a id="f031"></a>

### F031 · Принять объём или вернуть на доработку

- **Исходно** — Проверка работы, подтверждение количества, отклонение и комментарий
- **Оставить** — Рядом показать заявлено, принято ранее и осталось. Сохранить возможность принять часть и вернуть остаток с причиной.
- **Проверка** — Из сданных 30 м принять 25 и вернуть 5. После доработки получить ровно 30 м.
- Проверяет — Прораб и бригадир. Раздел 03.3 · стр. 49.
- [WorkAcceptancePanel.jsx](../../src/features/work-acceptance/WorkAcceptancePanel.jsx) · [ConfirmWorkAcceptanceModal.jsx](../../src/components/ConfirmWorkAcceptanceModal.jsx) · [RejectEntryModal.jsx](../../src/components/RejectEntryModal.jsx)

<a id="f032"></a>

### F032 · Указать материалы по выполненной работе

- **Исходно** — Материалы мастера, дополнительные материалы, учёт при приёмке работ
- **Объединить** — Из карточки работы уточнять фактический расход и источник. Привязывать складскую операцию, не списывать то же повторно из журнала.
- **Проверка** — При повторной сдаче без новых материалов остаток склада не меняется.
- Проверяет — Прораб и бригадир. Раздел 04.4 · стр. 50.
- [MasterMaterialsPage.jsx](../../src/components/MasterMaterialsPage.jsx) · [AdditionalMaterials.jsx](../../src/features/work-acceptance/AdditionalMaterials.jsx) · [WorkMaterialAccountingPanel.jsx](../../src/features/work-material-accounting/WorkMaterialAccountingPanel.jsx)

<a id="f033"></a>

### F033 · Вести журнал производства работ и КС-6а

- **Исходно** — Производство работ, фото, таблица КС-6а и переходы из обзора
- **Объединить** — Показывать один подтверждённый объём во всех представлениях. Таблица и печать строятся на записях, правка должна быть прослеживаемой.
- **Проверка** — В печати к закрытию 2 400 ₽ подтверждены, ожидающие 600 ₽ видны отдельно.
- Проверяет — Прораб и бригадир. Раздел 03.3 · стр. 50.
- [ProjectWorkJournalPanel.jsx](../../src/components/ProjectWorkJournalPanel.jsx) · [ProjectWorkJournalTableModal.jsx](../../src/components/ProjectWorkJournalTableModal.jsx) · [WorkJournalPhotos.jsx](../../src/components/WorkJournalPhotos.jsx) · [ProjectOverviewTab.jsx](../../src/features/projects/ProjectOverviewTab.jsx)

<a id="f034"></a>

### F034 · Найти историю работ, документы и снимки

- **Исходно** — История и документы мастера, фото в журнале и кабинете контроля
- **В карточку** — Сделать выборку по дате, помещению и исполнителю. Фото без связи направлять на привязку. Хранить оригинал один раз с проверкой доступа.
- **Проверка** — Из сверки открываются исходный наряд, фото и решение о приёмке именно этой работы.
- Проверяет — Прораб и бригадир. Раздел 03.3 · стр. 50.
- [MasterHistoryPage.jsx](../../src/components/MasterHistoryPage.jsx) · [MasterDocumentsPage.jsx](../../src/components/MasterDocumentsPage.jsx) · [WorkJournalPhotos.jsx](../../src/components/WorkJournalPhotos.jsx) · [ConstructionControlCabinetPage.jsx](../../src/components/ConstructionControlCabinetPage.jsx)

<a id="f035"></a>

### F035 · Рассчитаться с бригадой за принятые работы

- **Исходно** — Расчёт с бригадой, акты и выплаты, состояние расчётов по договору
- **По роли** — Одна сверка по договору с раздельными строками «принято», «начислено», «оплачено», «остаток». Доступ к выплатам проверять отдельно.
- **Проверка** — Выплата уменьшает долг, но не создаёт второе начисление за принятый объём.
- Проверяет — Прораб и бригадир. Раздел 05.3 · стр. 50.
- [ProjectBrigadeActPaymentPanel.jsx](../../src/components/ProjectBrigadeActPaymentPanel.jsx) · [ContractSettlementPanel.jsx](../../src/features/work-material-accounting/ContractSettlementPanel.jsx) · [BrigadePaymentModal.jsx](../../src/components/BrigadePaymentModal.jsx)

## Журналы и качество

<a id="f036"></a>

### F036 · Открывать «Главный» внутри журналов

- **Исходно** — Журналы → Главный, ссылки на журналы и состояние записей
- **Убрать вход** — Включить счётчики и переходы в первый экран «Работы». Убрать дополнительный выбор между обзором объекта и обзором журналов.
- **Проверка** — После удаления вкладки количество работ на проверке видно в разделе «Работы».
- Проверяет — ПТО и технадзор. Раздел UX-04 · стр. 51.
- [ProjectJournalsHubTab.jsx](../../src/features/projects/ProjectJournalsHubTab.jsx) · [ProjectTabsNav.jsx](../../src/components/ProjectTabsNav.jsx)

<a id="f037"></a>

### F037 · Искать журнал работ в разделе погоды

- **Исходно** — Погода / ЖПР → Журнал погоды, ЖПР. Обзор работ есть и в объекте
- **Убрать вход** — Убрать второй путь к просмотру работ из погодного раздела. Погоду оставить в записи за смену с датой, объектом и отдельной историей наблюдений.
- **Проверка** — В погоде двух одноимённых объектов отдельно показываются 8 и 12 м.
- Проверяет — ПТО и технадзор. Раздел UX-04 · стр. 51.
- [WeatherPage.jsx](../../src/components/WeatherPage.jsx) · [WeatherTabsNav.jsx](../../src/components/WeatherTabsNav.jsx) · [ProjectWeatherTab.jsx](../../src/features/projects/ProjectWeatherTab.jsx)

<a id="f038"></a>

### F038 · Проверить качество поставленного материала

- **Исходно** — Журналы → Входной контроль и данные складской приёмки
- **Оставить** — Из одной поставки открывать проверку качества и документов. Количество на складе и допуск к использованию остаются разными результатами.
- **Проверка** — Партия в ожидании проверки не выдаётся как пригодный материал.
- Проверяет — ПТО и технадзор. Раздел 06.3 · стр. 51.
- [ProjectMaterialInspectionTab.jsx](../../src/features/projects/ProjectMaterialInspectionTab.jsx) · [ProjectJournalsHubTab.jsx](../../src/features/projects/ProjectJournalsHubTab.jsx) · [ReceiveMaterialDialog.jsx](../../src/components/ReceiveMaterialDialog.jsx)

<a id="f039"></a>

### F039 · Оформить акт скрытых работ

- **Исходно** — Журналы → АОСР, формы, внутренняя проверка, подписи и кабинет заказчика
- **По роли** — Готовить проект акта по работам и фото. Сохранять цепочку проверки. Заказчику открывать на нужном этапе после технадзора.
- **Проверка** — Заказчик получает доступ после технадзора. Внутренний маршрут продолжается.
- Проверяет — ПТО и технадзор. Раздел 06.1 · стр. 51.
- [ProjectHiddenWorksActsPanel.jsx](../../src/components/ProjectHiddenWorksActsPanel.jsx) · [HiddenActInternalReview.jsx](../../src/components/HiddenActInternalReview.jsx) · [ProjectHiddenWorksActSignatureModal.jsx](../../src/components/ProjectHiddenWorksActSignatureModal.jsx) · [CustomerHiddenActs.jsx](../../src/features/customer-cabinet/CustomerHiddenActs.jsx)

<a id="f040"></a>

### F040 · Вести кабельный журнал

- **Исходно** — Кабельная продукция и ввод из кабинета мастера
- **По роли** — Показывать при кабельных работах. Запись мастера использовать при проверке и печати, без переписывания специалистом.
- **Проверка** — Запись по кабелю ведёт к нужной партии, участку и подтверждающему документу.
- Проверяет — ПТО и технадзор. Раздел 06.3 · стр. 52.
- [ProjectCableJournalTab.jsx](../../src/features/projects/ProjectCableJournalTab.jsx) · [MasterCablePage.jsx](../../src/components/MasterCablePage.jsx)

<a id="f041"></a>

### F041 · Вести журнал техники безопасности

- **Исходно** — Журналы → Журнал ТБ, записи и аннулирование
- **По роли** — Показывать ответственному. Сохранить самостоятельный журнал и основание каждой отмены.
- **Проверка** — В печати совпадают дата, мероприятие, участники и состояние подписей.
- Проверяет — ПТО и технадзор. Раздел 06.3 · стр. 52.
- [ProjectSafetyJournalPanel.jsx](../../src/components/ProjectSafetyJournalPanel.jsx)

<a id="f042"></a>

### F042 · Устранить предписание или замечание надзора

- **Исходно** — Журналы → Предписания и Документы → Замечания ГСН
- **Объединить** — Один список сроков и ответственных. В каждой записи сохранить источник, порядок ответа, подтверждение и историю устранения.
- **Проверка** — При возврате на исправление сохраняются приоритет, ответственный и срок.
- Проверяет — ПТО и технадзор. Раздел 06.3 · стр. 52.
- [ProjectPrescriptionsPanel.jsx](../../src/components/ProjectPrescriptionsPanel.jsx) · [ProjectInspectionOrdersTab.jsx](../../src/features/projects/ProjectInspectionOrdersTab.jsx) · [SupervisorCabinetPage.jsx](../../src/components/SupervisorCabinetPage.jsx)

<a id="f043"></a>

### F043 · Подготовить и проверить акт технадзора

- **Исходно** — Документы → Акты технадзора и кабинет технадзора
- **По роли** — Связать акт с проверкой и исходной работой. Не считать внутреннюю приёмку мастера подписью технадзора.
- **Проверка** — Пользователь видит решение проверяющего именно по текущей редакции акта.
- Проверяет — ПТО и технадзор. Раздел 06.3 · стр. 52.
- [ProjectSupervisorActsTab.jsx](../../src/features/projects/ProjectSupervisorActsTab.jsx) · [SupervisorCabinetPage.jsx](../../src/components/SupervisorCabinetPage.jsx)

<a id="f044"></a>

### F044 · Принять гарантийное обращение

- **Исходно** — Документы → Гарантия, обращения заказчика
- **В карточку** — После сдачи оставить срок гарантии, дефект, исполнителя и подтверждение устранения. Открытые случаи выводить даже для архивного объекта.
- **Проверка** — Закрытое обращение содержит причину, результат устранения и подтверждающий файл.
- Проверяет — ПТО и технадзор. Раздел 06.3 · стр. 52.
- [ProjectWarrantyTab.jsx](../../src/features/projects/ProjectWarrantyTab.jsx) · [CustomerWarranty.jsx](../../src/features/customer-cabinet/CustomerWarranty.jsx)
