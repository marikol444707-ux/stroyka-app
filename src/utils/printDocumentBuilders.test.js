import {
  buildEstimateDiffDocContent,
  buildEstimateReconciliationDocContent,
  buildMaterialRequirementDocContent,
  buildProjectEstimateDiffSummaryDocContent,
  buildMaterialInspectionDocContent,
  buildCableJournalDocContent,
  buildWorkJournalDocContent,
  buildJPRDocContent,
  buildHiddenActDocContent,
  buildAOSKDocContent,
  buildExecPackageDocContent,
} from './printDocumentBuilders';

describe('quality journal export ownership', () => {
  const project = { id: 11, companyId: 2, name: 'Школа', client: 'Наш заказчик' };
  const other = { id: 12, companyId: 3, name: 'Школа', client: 'Чужой заказчик' };
  test('identical works in two rooms stay distinct in both journals and the reviewed act', () => {
    const workJournal = ['Зал 101', 'Зал <102> & кухня'].map((roomName, i) => ({
      id: i + 1, companyId: 2, projectId: 11, description: 'Проводка', roomName,
      date: '2026-12-16', status: 'Подтверждено', quantity: i + 2, unit: 'м',
    }));
    workJournal.push({...workJournal[0], companyId: 3, roomName: 'Чужая комната'});
    for (const html of [buildJPRDocContent(project, {workJournal}),
      buildWorkJournalDocContent(workJournal, project, '2026-12-01', '2026-12-31')]) {
      expect(html).toContain('Зал 101');
      expect(html).toContain('Зал &lt;102&gt; &amp; кухня');
      expect(html).not.toContain('Чужая комната');
      expect(html).not.toContain('<102>');
    }
    const act = {workName: 'Проводка', quantity: 3, unit: 'м'};
    const html = buildHiddenActDocContent({...act, internalReview: {roomName: workJournal[1].roomName}});
    expect(html).toContain('Зал &lt;102&gt; &amp; кухня');
    expect(html).not.toContain('Зал 101');
    expect(buildHiddenActDocContent(act, {workJournal})).not.toContain('Зал 101');
  });
  const rows = [
    { id: 1, companyId: 2, projectId: 11, projectName: 'Старое имя', materialName: 'OWN', cableBrand: 'OWN' },
    { id: 2, companyId: 3, projectId: 12, projectName: 'Школа', materialName: 'FOREIGN', cableBrand: 'FOREIGN' },
    { id: 3, companyId: 2, projectName: 'Школа', materialName: 'PARTIAL', cableBrand: 'PARTIAL' },
    { id: 4, projectName: 'Школа', materialName: 'LEGACY', cableBrand: 'LEGACY' },
  ];
  test.each([buildMaterialInspectionDocContent, buildCableJournalDocContent])('builder scopes explicit project and preserves identity in header', builder => {
    const html = builder(rows, project, '', '', { projects: [other, project] });
    expect(html).toContain('OWN'); expect(html).toContain('LEGACY');
    expect(html).not.toContain('FOREIGN'); expect(html).not.toContain('PARTIAL');
    expect(html).toContain('Наш заказчик'); expect(html).not.toContain('Чужой заказчик');
    expect(html).not.toContain('[object Object]');
  });
  test.each([buildMaterialInspectionDocContent, buildCableJournalDocContent])('legacy string resolves only unique project; ambiguous export refuses', builder => {
    expect(builder(rows, 'Школа', '', '', { projects: [project] })).toContain('OWN');
    expect(() => builder(rows, 'Школа', '', '', { projects: [project, other] })).toThrow(/неоднознач/i);
    const legacyHtml = builder(rows, 'Школа', '', '');
    expect(legacyHtml).toContain('LEGACY'); expect(legacyHtml).not.toContain('OWN');
    expect(legacyHtml).not.toContain('FOREIGN');
  });
  test('JPR scopes journal sections and rejects ambiguous project names', () => {
    const context = { projects: [other, project], materialInspections: rows, cableJournal: rows };
    const html = buildJPRDocContent(project, context);
    expect(html).toContain('OWN'); expect(html).toContain('LEGACY');
    expect(html).not.toContain('FOREIGN'); expect(html).not.toContain('PARTIAL');
    expect(html).toContain('Журнал кабельной продукции</td><td>2</td>');
    expect(() => buildJPRDocContent('Школа', context)).toThrow(/неоднознач/i);
  });
  test('JPR includes every loaded incoming inspection, including rows after thirty', () => {
    const inspections = Array.from({length: 35}, (_, i) => ({...rows[0], id: i + 1, materialName: `Inspection-${i + 1}-end`}));
    const html = buildJPRDocContent(project, {projects: [project], materialInspections: inspections});
    expect(html).toContain('Inspection-35-end');
  });
  test('executive package counts only selected journal ownership plus legacy', () => {
    const html = buildExecPackageDocContent(project, { materialInspections: rows, cableJournal: rows });
    for (const title of ['Журнал входного контроля материалов', 'Журнал кабельной продукции']) {
      const section = html.slice(html.indexOf(title)).split('</tr>')[0];
      expect(section).toMatch(/<td[^>]*>2<\/td>/);
    }
  });

  test.each([
    ['КС-6а', buildWorkJournalDocContent, [{...rows[0], project: 'Старое имя', description: 'OWN-WORK'}]],
    ['входной контроль', buildMaterialInspectionDocContent, rows],
    ['кабельный журнал', buildCableJournalDocContent, rows],
  ])('%s is a clearly marked company-scoped export', (_name, builder, source) => {
    const html = builder(source, project, '2026-09-01', '2026-09-30', {
      projects: [project, other],
      companyRequisites: {companyId: 2, fullName: 'ООО Стройка', inn: '1234567890'},
      generatedAt: '2026-10-02T12:00:00+03:00',
    });
    expect(html).toContain('Рабочая выгрузка — не подписана');
    expect(html).toContain('ООО Стройка');
    expect(html).toContain('ИНН 1234567890');
    expect(html).toContain('ID объекта: 11');
    expect(html).toContain('Настройки → Документы');
  });

  test('КС-6а includes only the exact selected company and project', () => {
    const html = buildWorkJournalDocContent([
      {id: 1, companyId: 2, projectId: 11, project: 'Школа', description: 'OWN'},
      {id: 2, companyId: 3, projectId: 12, project: 'Школа', description: 'FOREIGN'},
      {id: 3, companyId: 2, project: 'Школа', description: 'PARTIAL'},
      {id: 4, project: 'Школа', description: 'LEGACY'},
    ], project, '', '', {projects: [project, other]});
    expect(html).toContain('Рабочая выгрузка для КС-6а (ОКУД 0322006)');
    expect(html).not.toContain('РД-11-05-2007');
    expect(html).toContain('OWN');
    expect(html).not.toContain('LEGACY');
    expect(html).not.toContain('FOREIGN');
    expect(html).not.toContain('PARTIAL');
  });

  test('journal exports render stored text literally instead of executable markup', () => {
    const attack = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const unsafeProject = {...project, name: attack, client: attack, address: attack};
    const row = {
      id: 9, companyId: 2, projectId: 11, project: attack, projectName: attack,
      status: 'Подтверждено', description: attack, sectionName: attack, masterName: attack,
      responsibleItr: attack, weather: attack, qualityStatus: attack, materialName: attack,
      supplier: attack, remarks: attack, cableBrand: attack, manufacturer: attack,
      installationLocation: attack, installationMethod: attack,
    };
    const documents = [
      buildWorkJournalDocContent([row], unsafeProject, '', '', {projects: [unsafeProject]}),
      buildMaterialInspectionDocContent([row], unsafeProject, '', '', {projects: [unsafeProject]}),
      buildCableJournalDocContent([row], unsafeProject, '', '', {projects: [unsafeProject], cableTypeOf: () => attack}),
      buildJPRDocContent(unsafeProject, {projects: [unsafeProject], workJournal: [row], users: [{role: 'прораб', name: attack}]}),
    ];
    documents.forEach(html => {
      const container = document.createElement('div');
      container.innerHTML = html;
      expect(container.querySelectorAll('img, script, [onerror], [onload]')).toHaveLength(0);
      expect(container.textContent).toContain(attack);
    });
  });
});

const reconciliationRow = (overrides = {}) => ({
  name: 'Смесь штукатурная',
  unit: 'кг',
  planQty: 1000,
  normPlanQty: 0,
  controlPlanQty: 1000,
  requested: 0,
  inTransit: 0,
  invoiceReceived: 0,
  supplyReceived: 0,
  movedNet: 0,
  supplied: 0,
  issued: 0,
  used: 0,
  masterBalance: 0,
  stock: 0,
  expectedStock: 0,
  stockDiff: 0,
  toBuy: 0,
  shortage: 1000,
  coveredWithPipeline: 0,
  usedWithoutIssue: 0,
  usedOverControlQty: 0,
  normOverEstimateQty: 0,
  over: 0,
  planSum: 12000,
  workRefs: ['Штукатурка стен'],
  sections: ['Общестрой / Стены'],
  planDetails: [{
    estimateName: 'Локальная смета 1',
    packageName: 'Общестрой',
    sectionName: 'Стены',
    workName: 'Штукатурка стен',
    materialName: 'Смесь штукатурная',
    sourceQty: 1,
    sourceUnit: '1000 кг',
    normalizedQty: 1000,
    normalizedUnit: 'кг',
    normalizationFactor: 1000,
    conversionApplied: true,
    qty: 1000,
    unit: 'кг',
    sum: 12000,
  }],
  invalidPlanDetails: [],
  reviewRequired: true,
  reviewReasons: ['Конфликт единиц измерения'],
  unitMismatch: true,
  invalidPlanCount: 0,
  normSourceCount: 0,
  ...overrides,
});

describe('buildMaterialRequirementDocContent', () => {
  test('prints estimate conversion, review reason and norm formula trace', () => {
    const html = buildMaterialRequirementDocContent({
      projectName: 'Тестовый объект',
      activeEstimates: [{id: 1}],
      rows: [reconciliationRow()],
      normRows: [{
        name: 'Грунтовка',
        unit: 'кг',
        planQty: 20,
        normSources: ['0.2 кг/м2'],
        works: [{
          estimateName: 'Локальная смета 1',
          packageName: 'Общестрой',
          section: 'Стены',
          name: 'Грунтование стен',
          quantity: 100,
          unit: 'м2',
          requiredQty: 20,
          requiredUnit: 'кг',
          ruleId: 'primer-walls',
          ruleScope: 'base',
          formula: {
            workQty: 100,
            workUnit: 'м2',
            qtyPerUnit: 0.2,
            materialUnit: 'кг',
            requiredQty: 20,
            requiredUnit: 'кг',
          },
        }],
      }],
      normCtrl: {overRows: [], withoutNormRows: []},
    });

    expect(html).toContain('Расшифровка строк сметы');
    expect(html).toContain('1 1000 кг');
    expect(html).toMatch(/1\s*000 кг \(преобразовано x 1\s*000\)/);
    expect(html).toContain('проверить: Конфликт единиц измерения');
    expect(html).toContain('Расшифровка нормативного расчёта');
    expect(html).toContain('100 м2 x 0,2 кг/м2 = 20 кг');
    expect(html).toContain('Нормативная подсказка, не закупать автоматически');
  });
});

describe('estimate comparison documents', () => {
  const changed = {
    base: { section: 'Отделка', name: 'Штукатурка', unit: 'м2', qty: 10, unitPrice: 100, sum: 1000 },
    next: { section: 'Отделка', name: 'Штукатурка', unit: 'м2', qty: 12, unitPrice: 100, sum: 1200 },
    impact: 200,
  };

  test('shows plus, minus, reasons and the explained row balance in the comparison statement', () => {
    const html = buildEstimateDiffDocContent({
      diff: {
        baseTotal: 1500,
        nextTotal: 1600,
        impact: 100,
        changed: [changed],
        added: [],
        removed: [{ section: 'Отделка', name: 'Грунтовка', unit: 'л', qty: 1, unitPrice: 100, sum: 100, impact: -100 }],
      },
    });

    expect(html).toContain('Почему изменилась сумма');
    expect(html).toContain('Плюсовые изменения');
    expect(html).toContain('+200,00 ₽');
    expect(html).toContain('Минусовые изменения');
    expect(html).toContain('-100,00 ₽');
    expect(html).toContain('Изменился объём');
    expect(html).toContain('Позиция исключена');
    expect(html).toContain('Разница полностью объяснена позициями');
  });

  test('warns when the reconciliation total cannot be explained by its rows', () => {
    const html = buildEstimateReconciliationDocContent({
      baseTotal: 1000,
      nextTotal: 1200,
      impact: 200,
      items: [{
        itemType: 'changed', sectionName: 'Отделка', itemName: 'Штукатурка', unit: 'м2',
        baseQuantity: 10, nextQuantity: 11, baseUnitPrice: 100, nextUnitPrice: 100,
        baseTotal: 1000, nextTotal: 1100, impact: 100, decision: 'Сопоставлено',
      }],
    });

    expect(html).toContain('Почему изменилась сумма');
    expect(html).toContain('Не распределено по позициям');
    expect(html).toContain('+100,00 ₽');
    expect(html).toContain('Проверьте итоговые строки');
  });

  test('omits zero technical rows but keeps a changed volume with zero financial impact', () => {
    const html = buildEstimateDiffDocContent({
      diff: {
        baseTotal: 1000,
        nextTotal: 1000,
        impact: 0,
        changed: [{
          base: { section: 'Отделка', name: 'Работа с новой ценой', unit: 'м2', qty: 10, unitPrice: 100, sum: 1000 },
          next: { section: 'Отделка', name: 'Работа с новой ценой', unit: 'м2', qty: 20, unitPrice: 50, sum: 1000 },
          impact: 0,
        }],
        added: [{ section: 'Итоги', name: 'Пустая техническая строка', unit: '', qty: 0, unitPrice: 0, sum: 0, impact: 0 }],
        removed: [],
      },
    });

    expect(html).toContain('Работа с новой ценой');
    expect(html).toContain('Изменились объём и цена');
    expect(html).not.toContain('Пустая техническая строка');
    expect(html).not.toContain('Добавлено в новую смету');
    expect(html).not.toContain('Исключено из новой сметы');
  });

  test('prints one compact project table with the estimate package on each changed row', () => {
    const html = buildProjectEstimateDiffSummaryDocContent({
      projectName: 'Лицей',
      packageCount: 2,
      changedPackageCount: 1,
      baseTotal: 100000,
      nextTotal: 110000,
      impact: 10000,
      rows: [{
        kind: 'changed', workPackage: 'Отделка', section: 'Стены', name: 'Штукатурка', unit: 'м2',
        baseQty: 80, nextQty: 90, baseUnitPrice: 1000, nextUnitPrice: 1000,
        baseSum: 80000, nextSum: 90000, impact: 10000,
      }],
    });

    expect(html).toContain('СВОД ИЗМЕНЕНИЙ СМЕТ ПО ОБЪЕКТУ');
    expect(html).toContain('Отделка');
    expect(html).toContain('Штукатурка');
    expect(html).toContain('80 м2');
    expect(html).toContain('90 м2');
    expect(html).toContain('80 000,00 ₽');
    expect(html).toContain('90 000,00 ₽');
  });
});

describe('N63 document preview after HTML sanitization', () => {
  const {sanitizeDocumentHtml} = require('./safeHtml');
  const sample = {companyId: 4, id: 6, name: 'Контур'};
  test.each([['wj', buildWorkJournalDocContent], ['mic', buildMaterialInspectionDocContent]])(
    '%s retains a structured header and grid lines', (prefix, build) => {
      const fragment = document.createElement('div');
      fragment.innerHTML = sanitizeDocumentHtml(build([{projectId:6, companyId:4, total:0}], sample, '', ''));
      const css = fragment.querySelector('style')?.textContent || '';
      expect(css).toContain('.' + prefix + '-info{display:grid');
      expect(css).toContain('.' + prefix + '-tbl td{border:');
      expect(css).toContain('overflow-wrap:anywhere');
      if (prefix === 'wj') expect(fragment.textContent).toContain('Нулевая сумма');
    });
});

describe('DOC-04 executive draft forms', () => {
  const project = {id: 11, companyId: 2, name: 'Школа', client: 'Заказчик'};
  const profile = {companyId: 2, fullName: 'Наша организация', inn: '1234567890'};
  const own = {companyId: 2, projectId: 11, actNumber: 'OWN-ACT', workName: 'Арматура',
    workDate: '2026-12-01', status: 'Подписан'};
  const foreign = {...own, companyId: 3, projectId: 12, actNumber: 'FOREIGN-ACT'};
  const legacy = {projectName: 'Школа', actNumber: 'LEGACY-ACT'};
  const annulled = {...own, actNumber: 'ANNULLED-ACT', status: 'Аннулирован'};
  const context = {companyRequisites: profile, projects: [project, {...project, id: 12, companyId: 3}],
    hiddenActs: [own, foreign, legacy, annulled]};
  test('АОСР preserves data but does not invent an act date or permission', () => {
    const html = buildHiddenActDocContent({...own, signedContractor: 'Сохранённое ФИО',
      signedSupervisor: 'Технадзор', materialsUsed: 'Бетон <B>', photos: 'a,b'}, context);
    expect(html).toContain('приложению № 3');
    expect(html).toContain('Наша организация');
    expect(html).toContain('Рабочая выгрузка — не подписана');
    expect(html).toContain('Бетон &lt;B&gt;');
    expect(html).toContain('Дата работ из карточки');
    expect(html).toContain('Сохранённое ФИО');
    expect(html).toContain('сторона не уточнена');
    expect(html).not.toContain('Разрешается производство');
    expect(html).not.toContain('Работы выполнены в соответствии');
    expect(html).not.toContain('СНиП 12-01-2004');
  });
  test('АОСК is a separate unsigned form; AOSR records are candidates by exact ownership', () => {
    const html = buildAOSKDocContent(project, context);
    expect(html).toContain('приложению № 4');
    expect(html).toContain('OWN-ACT');
    for (const str of ['FOREIGN-ACT', 'LEGACY-ACT', 'ANNULLED-ACT', 'Разрешается производство', 'СНиП 12-01-2004']) {
      expect(html).not.toContain(str);
    }
    expect(html).toContain('Результаты испытаний конструкций');
    expect(html).toContain('Перечень не подтверждает связь');
    expect(() => buildAOSKDocContent('Школа', context)).toThrow(/неоднознач/i);
  });
  test('ЖПР печатает календарные даты и сохраняет порядок, погоду и номера документов', () => {
    const scope = { companyId: 2, projectId: 11 };
    const work = { ...scope, status: 'Подтверждено', masterName: 'Мастер', quantity: 2, unit: 'м' };
    const html = buildJPRDocContent({ ...project, startDate: '2026-12-26', deadline: '2027-06-30' }, {
      ...context,
      generatedAt: '2027-01-02T21:10:00Z',
      workJournal: [
        { ...work, date: '2027-01-01', description: 'Окраска' },
        { ...work, date: '2026-12-31', description: 'Монтаж' },
      ],
      weatherLog: [{ ...scope, date: '2026-12-31', condition: 'Облачно', temperature: 3 }],
      hiddenActs: [{ ...own, actNumber: 'А-2026-11-10', actDate: '2026-12-30' }],
      materialInspections: [{ ...scope, materialName: 'Кабель', receivedAt: '2026-12-27' }],
      prescriptionsList: [{ ...scope, issuedAt: '2026-12-28T11:25:00Z', deadline: '04.01.2027' }],
    });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const text = doc.body.textContent;
    expect(text).toContain('26.12.2026 — 30.06.2027');
    expect(text).toContain('31.12.2026 · 🌤 Облачно');
    expect(text).toContain('01.01.2027');
    expect(text.indexOf('31.12.2026')).toBeLessThan(text.indexOf('01.01.2027'));
    expect(text).toContain('А-2026-11-10');
    expect(text).toContain('03.01.2027');
    const cells = [...doc.querySelectorAll('td')].map(cell => cell.textContent);
    expect(cells).toEqual(expect.arrayContaining(['30.12.2026', '27.12.2026', '28.12.2026 14:25:00 МСК', '04.01.2027']));
  });

  test('ЖПР переводит только даты с явной зоной и сохраняет локальное время', () => {
    const html = buildJPRDocContent(project, {
      ...context,
      materialInspections: [{ ...own, materialName: 'Кабель', receivedAt: '2027-01-01T00:05:00+05:00' }],
      prescriptionsList: [
        { ...own, issuedAt: '2026-12-31T22:30:00Z', deadline: '2027-01-01' },
        { ...own, issuedAt: '2026-12-30T12:45' },
      ],
    });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const cells = [...doc.querySelectorAll('td')].map(cell => cell.textContent);
    expect(cells).toEqual(expect.arrayContaining([
      '31.12.2026 22:05:00 МСК', '01.01.2027 01:30:00 МСК', '01.01.2027', '30.12.2026 12:45',
    ]));
  });

  test('ЖПР has seven sections and reports only confirmed ownership of acts and prescriptions', () => {
    const html = buildJPRDocContent(project, {...context, prescriptionsList: [
      {...own, issuedBy: 'OWN-PRESC', deadline: '2026-12-29'},
      {...foreign, issuedBy: 'FOREIGN-PRESC'},
      {projectName: 'Школа', issuedBy: 'LEGACY-PRESC'},
    ]});
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const sections = [...doc.querySelectorAll('h3')].filter(el=>el.textContent.startsWith('Раздел'));
    expect(sections).toHaveLength(7);
    expect(sections[1].textContent).toContain('специальных журналов');
    expect(sections[3].textContent).toContain('застройщика');
    expect(sections[4].textContent).toContain('осуществляющего строительство');
    expect(sections[5].textContent).toContain('исполнительной документации');
    expect(sections[6].textContent).toContain('государственном строительном надзоре');
    expect(html).toContain('OWN-ACT');
    expect(html).toContain('OWN-PRESC');
    for (const str of ['FOREIGN-ACT', 'LEGACY-ACT', 'ANNULLED-ACT', 'FOREIGN-PRESC', 'LEGACY-PRESC']) expect(html).not.toContain(str);
    const presc = [...doc.querySelectorAll('tr')].find(row=>row.textContent.includes('OWN-PRESC'));
    expect(presc.cells[1].textContent).toBe('');
    expect(presc.cells[4].textContent).toBe('29.12.2026');
  });
  test('executive package is a unified print packet with registries and safe attachments', () => {
    const html = buildExecPackageDocContent(project, {
      ...context,
      generatedAt: '2026-12-30',
      hiddenActs: [{ ...own, photos: 'photo-1.jpg', certificates: [{name: 'cert-1.pdf'}] }],
    });
    expect(html).toContain('ЕДИНЫЙ ПАКЕТ ИСПОЛНИТЕЛЬНОЙ ДОКУМЕНТАЦИИ');
    expect(html).toContain('Реестр АОСР');
    expect(html).toContain('АОСК');
    expect(html).toContain('ИГД');
    expect(html).toContain('photo-1.jpg');
    expect(html).toContain('cert-1.pdf');
    expect(html).toContain('2026-12-30');
    expect(html).toContain('Подписанные оригиналы и электронные подписи не создаются');
    expect(html).not.toContain('<img src="photo-1.jpg"');
  });
  test('packet warns about 21 unlinked acts without printing their records or attachments', () => {
    const orphan = {...legacy, companyId:2, projectId:null, photos:['legacy-secret.jpg']};
    const linked = Array.from({length:5}, (_, i) => ({...own, actNumber:'LINKED-' + i}));
    const html = buildExecPackageDocContent(project, {...context, hiddenActs:[
      ...linked, ...Array.from({length:21}, (_, i) => ({...orphan, id:i+5})),
      {...orphan, companyId:3}, {...orphan, status:'Аннулирован'}, {...orphan, projectName:'Другое'},
      {...orphan, project_id:12}, {...orphan, company_id:3}, legacy,
    ]});
    expect(html).toContain('Не включены АОСР без привязки к объекту (21)');
    expect(html).toContain('5 (5 подписан)');
    expect(html).not.toContain('legacy-secret.jpg');
    expect(html).not.toContain('LEGACY-ACT');
    expect(buildExecPackageDocContent(project, context)).not.toContain('Не включены АОСР');
  });
  test('unified packet closes registry tables and escapes IGD identity', () => {
    const html = buildExecPackageDocContent({...project, name: '<unsafe-project>'}, {
      ...context,
      companyRequisites: {...profile, fullName: '<unsafe-company>'},
    });
    expect(html).toContain('</table><p style="font-size:11px;color:#666">Реестр не заменяет');
    expect(html).toContain('</table><p style="font-size:11px;color:#666">Файлы и подписанные оригиналы');
    expect(html).toContain('&lt;unsafe-project&gt;');
    expect(html).toContain('&lt;unsafe-company&gt;');
  });

  test.each([buildJPRDocContent, buildAOSKDocContent, buildExecPackageDocContent])('wrong company profile blocks printing', builder => {
    const html = builder(project, {...context, companyRequisites: {...profile, companyId:3}});
    expect(html).toContain('role="alert"');
    expect(html).not.toContain(profile.fullName);
    expect(html).not.toContain(own.actNumber);
  });
  test('АОСР with mismatched owner blocks printing and stored strings are literal', () => {
    expect(buildHiddenActDocContent(foreign, context)).toContain('role="alert"');
    const text = '<b>Текст</b>';
    const htmls = [
      buildHiddenActDocContent({...own, workName:text, conclusion:text, comments:text, signedCustomer:text}, context),
      buildAOSKDocContent(project, {...context, hiddenActs:[{...own, workName:text}]}),
    ];
    for (const html of htmls) {
      expect(html).toContain('&lt;b&gt;Текст&lt;/b&gt;');
      expect(html).not.toContain(text);
    }
  });
});
