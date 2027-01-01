import { customerProgress } from './progress';

const project = { id: 3, companyId: 2, progress: 40, budget: 100000 };
const estimates = [{ id: 7, sectionsLoaded: true, sections: [{ name: 'Works', items: [{ name: 'Wall', quantity: 10, priceWork: 100 }] }] }];
const entry = { projectId: 3, companyId: 2, status: 'Подтверждено', estimateItemKey: '7:0:0', quantity: 3 };
test('progress uses confirmed quantities, not estimate done or internal spending', () => {
  const result = customerProgress(project, estimates, [entry, { ...entry, status: 'На проверке', quantity: 7 }, { ...entry, companyId: 9 }]);
  expect(result).toMatchObject({ percent: 30, plan: 1000, done: 300, source: 'confirmed' });
});
test.each(['estimateItemKey', 'estimate_item_key'])('assignment key %s links confirmed partial work without matching by name', field => {
  const row = {...estimates[0].sections[0].items[0], [field]: 'issued-1'};
  const single = [{...estimates[0], sections:[{name:'Works',items:[row]}]}];
  const work = {...entry, estimateId:7, estimateItemKey:'issued-1'};
  expect(customerProgress(project, single, [work])).toMatchObject({source:'confirmed', done:300});
  expect(customerProgress(project, single, [{...work, estimateId:8}]).source).toBe('unlinked');
  single[0].sections[0].items.push({...row, [field]:'issued-2', workKey:'issued-1'});
  expect(customerProgress(project, single, [work]).source).toBe('unlinked');
});
test('completion cannot exceed the planned quantity', () => {
  expect(customerProgress(project, estimates, [{ ...entry, quantity: 30 }]).percent).toBe(100);
});
test('only unlinked confirmed works keep progress unavailable', () => {
  expect(customerProgress(project, estimates, [{ ...entry, estimateItemKey: '' }])).toMatchObject({ percent: null, done: null, source: 'unlinked', unmatchedCount: 1 });
  expect(customerProgress(project, estimates, [entry, { ...entry, unexpectedWorkId: 9 }])).toMatchObject({ percent: 30, done: 300, source: 'partial', unmatchedCount: 1 });
});
test('an unlinked server summary is replaced by linked partial progress', () => {
  const result = customerProgress(
    { ...project, estimateSummary: { source: 'unlinked', plan: 1000, done: null, percent: null } },
    estimates,
    [entry, { ...entry, id: 2, estimateItemKey: '' }],
  );
  expect(result).toMatchObject({ source: 'partial', plan: 1000, done: 300, percent: 30, unmatchedCount: 1 });
});

test('summary or partial estimates never produce a manual or partial percentage', () => {
  expect(customerProgress(project, [{ id: 8, sectionsLoaded: false }], []).percent).toBeNull();
  expect(customerProgress(project, [...estimates, { id: 8, sectionsLoaded: false, workPackage: 'Other' }], [entry]).percent).toBeNull();
});
test('multiple active estimates for one package cannot produce a percentage', () => {
  expect(customerProgress(project, [...estimates, { ...estimates[0], id: 8 }], [entry]).percent).toBeNull();
});
test('the plan matches the whole active estimate, including material lines', () => {
  const withMaterial = [{
    id: 7,
    sectionsLoaded: true,
    sections: [{
      name: 'Works',
      items: [
        { name: 'Wall', type: 'work', quantity: 10, priceWork: 100 },
        { name: 'Mix', type: 'material', quantity: 4, priceMaterial: 50 },
      ],
    }],
  }];
  expect(customerProgress(project, withMaterial, [])).toMatchObject({ plan: 1200, source: 'confirmed' });
});
test('without a priced plan the stored assessment is explicitly manual', () => {
  expect(customerProgress(project, [], [])).toMatchObject({ percent: 40, source: 'manual' });
  expect(customerProgress({ ...project, progress: null }, [], []).percent).toBeNull();
});

const stableEstimates = (field, key) => [{ ...estimates[0], sections: [{ name: 'Works', items: [
  { ...estimates[0].sections[0].items[0], [field]: key },
] }] }];

test.each(['id', 'workKey'])('confirmed master work resolves item.%s within its estimate', field => {
  const scoped = { ...entry, estimateId: 7, estimateItemKey: 'master-work-1' };
  expect(customerProgress(project, stableEstimates(field, 'master-work-1'), [scoped]))
    .toMatchObject({ percent: 30, plan: 1000, done: 300, source: 'confirmed' });
});

test.each(['id', 'workKey'])('stable item.%s requires the exact estimateId', field => {
  for (const estimateId of [undefined, null, '', 0, 8]) {
    const result = customerProgress(project, stableEstimates(field, 'master-work-1'), [
      { ...entry, estimateId, estimateItemKey: 'master-work-1' },
    ]);
    expect(result).toMatchObject({ percent: null, done: null, source: 'unlinked' });
  }
});

test.each(['id', 'workKey'])('repeated item.%s in one estimate is ambiguous', field => {
  const ambiguous = stableEstimates(field, 'master-work-1');
  ambiguous[0].sections[0].items.push({ ...ambiguous[0].sections[0].items[0], priceWork: 900 });
  expect(customerProgress(project, ambiguous, [{ ...entry, estimateId: 7, estimateItemKey: 'master-work-1' }]))
    .toMatchObject({ percent: null, done: null, source: 'unlinked' });
});

test('an id matching another line workKey cannot silently choose a progress line', () => {
  const ambiguous = stableEstimates('id', 'master-work-1');
  ambiguous[0].sections[0].items.push({ name: 'Other', quantity: 10, priceWork: 900, workKey: 'master-work-1' });
  expect(customerProgress(project, ambiguous, [{ ...entry, estimateId: 7, estimateItemKey: 'master-work-1' }]).percent).toBeNull();
});

test('same stable key in different estimates uses the journal estimate scope', () => {
  const scoped = stableEstimates('id', 'master-work-1');
  scoped.push({ ...scoped[0], id: 8, workPackage: 'Other', sections: [{ name: 'Works', items: [
    { id: 'master-work-1', name: 'Other', quantity: 10, priceWork: 300 },
  ] }] });
  expect(customerProgress(project, scoped, [{ ...entry, estimateId: 8, estimateItemKey: 'master-work-1' }]))
    .toMatchObject({ plan: 4000, done: 900, percent: 23, source: 'confirmed' });
});

test('confirmed work from a previous estimate version survives an approved quantity amendment', () => {
  const revised = [{ ...estimates[0], sections: [{ name: 'Works', items: [{
    ...estimates[0].sections[0].items[0],
    quantity: 12,
    sourceUnexpectedWorkId: 9,
    changeType: 'Дополнительный объём к строке сметы',
    statementParents: '6',
  }] }] }];
  const previous = { ...entry, estimateId: 6, estimateItemKey: '6:0:0', quantity: 10 };
  const current = { ...entry, id: 2, estimateId: 7, estimateItemKey: '7:0:0', quantity: 1 };
  expect(customerProgress(project, revised, [previous, current]))
    .toMatchObject({ plan: 1200, done: 1100, percent: 92, source: 'confirmed' });
});

test('legacy position and stable aliases contribute once to the same planned line', () => {
  const scoped = stableEstimates('id', 'master-work-1');
  scoped[0].sections[0].items[0].workKey = 'normalized-work-1';
  expect(customerProgress(project, scoped, [
    { ...entry, quantity: 1 },
    { ...entry, estimateId: 7, estimateItemKey: 'master-work-1', quantity: 1 },
    { ...entry, estimateId: 7, estimateItemKey: 'normalized-work-1', quantity: 1 },
  ])).toMatchObject({ plan: 1000, done: 300, percent: 30, source: 'confirmed' });
});

test('согласованный сервером результат доступен до подгрузки строк', () => {
  const estimateSummary = {source:'confirmed', plan:833.33, done:333.33, percent:40};
  expect(customerProgress({estimateSummary}, [{sectionsLoaded:false}], [])).toEqual(estimateSummary);
});

test('links only server-verified copied rows and adds the volumes once', () => {
  const active = stableEstimates('id', 'work-1');
  active[0].sections[0].items[0].statementParents = '4,1';
  const old = { ...entry, estimateId:1, estimateItemKey:'work-1' };
  const current = { ...entry, estimateId:7, estimateItemKey:'work-1' };
  expect(customerProgress(project, active, [old, current])).toMatchObject({done:600, percent:60});
  expect(customerProgress(project, active, [{...old, estimateId:3}])).toMatchObject({source:'unlinked'});
});

test('each accepted line is rounded before summing, as in the act', () => {
  const item = { name: 'Окраска', type: 'work', isImported: true, lineTotal: 100.01, quantity: 2, priceWork: 50 };
  const pair = [{ ...estimates[0], sections: [{ name: 'Работы', items: [item, item] }] }];
  const journal = [0, 1].map(i => ({ ...entry, id: i+1, estimateItemKey: '7:0:' + i, quantity: 1 }));
  expect(customerProgress(project, pair, journal)).toMatchObject({ plan: 200.02, done: 100.02, percent: 50 });
});

test('a contractual discount cannot raise completion above 100%', () => {
  const adjustment = { name: 'Скидка', type: 'adjustment', itemType: 'adjustment', isImported: true, lineTotal: -200 };
  const source = [{ ...estimates[0], sections: [{ name: 'Works', items: [
    estimates[0].sections[0].items[0], adjustment,
  ] }] }];
  expect(customerProgress(project, source, [{ ...entry, quantity: 10 }]))
    .toMatchObject({ plan: 800, done: 1000, percent: 100 });
});

test('a repeated journal id cannot inflate accepted progress', () => {
  const row = { ...entry, id: 8 };
  expect(customerProgress(project, estimates, [row, { ...row, id: '8' }]))
    .toMatchObject({ source: 'unlinked', done: null, percent: null });
  expect(customerProgress(project, estimates, [row, { ...row, companyId: 7 }, { ...row, id: 9 }]).done).toBe(600);
});

test('accepted work reaches 100% without counting materials twice or rounding up partial completion', () => {
  const rows = [{ ...estimates[0], sections: [{ name: 'Монтаж', items: [
    { name:'Монтаж', type:'work', quantity:10, priceWork:3000 },
    { name:'Радиатор', type:'material', quantity:10, priceMaterial:9000 },
  ] }] }];
  expect(customerProgress(project, rows, [{ ...entry, quantity:10 }])).toMatchObject({plan:120000, done:30000, percent:100});
  expect(customerProgress(project, rows, [{ ...entry, quantity:9.99 }]).percent).toBe(99);
});
