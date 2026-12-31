import {
  buildEstimateDiff,
  buildEstimateMaterialSummary,
  estimateImportedPlanMeasure,
  inferEstimateUnit,
  isEstimateMaterialItem,
  isEstimateWorkItem,
  normalizeEstimateWorkingItem,
  normalizeImportedEstimateItem,
  normalizeImportedMeasure,
  estimateItemTotal,
  estimateItemInternalTotal,
  estimateItemInternalUnitPrice,
  estimateInternalTotal,
} from './estimateUtils';

describe('estimate difference rows', () => {
  test('explains imported total adjustments instead of leaving an unexplained total difference', () => {
    const base = {
      sections: [{
        name: 'Отделка',
        items: [{ type: 'work', isImported: true, name: 'Штукатурка', unit: 'м2', quantity: 10, totalWork: 1000, lineTotal: 1000 }],
      }],
    };
    const next = {
      sections: [{
        name: 'Отделка',
        items: [
          { type: 'work', isImported: true, name: 'Штукатурка', unit: 'м2', quantity: 12, totalWork: 1200, lineTotal: 1200 },
          { type: 'adjustment', name: 'Корректировка итога исходного файла', unit: '', quantity: 1, lineTotal: 50, total: 50 },
        ],
      }],
    };

    const diff = buildEstimateDiff(base, next);

    expect(diff.impact).toBe(250);
    expect(diff.changed).toEqual([expect.objectContaining({ impact: 200 })]);
    expect(diff.added).toEqual([expect.objectContaining({
      name: 'Корректировка итога исходного файла',
      impact: 50,
    })]);
    expect([
      ...diff.changed.map(row => row.impact),
      ...diff.added.map(row => row.impact),
      ...diff.removed.map(row => row.impact),
    ].reduce((sum, value) => sum + value, 0)).toBe(diff.impact);
  });
});

describe('estimateUtils imported item typing', () => {
  test('keeps imported work rows with material-like names in the work estimate', () => {
    const rows = [
      {
        isImported: true,
        type: 'work',
        name: 'Светильник в подвесных потолках',
        unit: 'шт',
        quantity: 915,
        totalWork: 120000,
        totalMaterial: 0,
        lineTotal: 120000,
      },
      {
        isImported: true,
        type: 'work',
        name: 'Грунтование водно-дисперсионной грунтовкой',
        unit: 'м2',
        quantity: 1846,
        totalWork: 45000,
        totalMaterial: 0,
        lineTotal: 45000,
      },
    ];

    rows.forEach(row => {
      const normalized = normalizeEstimateWorkingItem(row, 'Тестовый раздел');
      expect(normalized.itemType).toBe('work');
      expect(isEstimateWorkItem(normalized, 'Тестовый раздел')).toBe(true);
      expect(isEstimateMaterialItem(normalized, 'Тестовый раздел')).toBe(false);
    });
  });

  test('keeps imported resource rows in the material estimate', () => {
    const material = normalizeEstimateWorkingItem({
      isImported: true,
      type: 'material',
      name: 'Грунтовка акриловая НОРТЕКС-ГРУНТ',
      unit: 'кг',
      quantity: 180,
      totalWork: 0,
      totalMaterial: 22000,
      lineTotal: 22000,
    }, 'Тестовый раздел');

    expect(material.itemType).toBe('material');
    expect(isEstimateMaterialItem(material, 'Тестовый раздел')).toBe(true);
  });
});

describe('estimate material summary', () => {
  test('groups repeated positive materials without changing source rows', () => {
    const estimate = {
      id: 25,
      workPackage: 'Электрика',
      sections: [
        {
          name: 'Первый этаж',
          items: [
            {type: 'material', name: 'Краска акриловая', unit: 'кг', quantity: 10, priceMaterial: 100},
            {type: 'work', name: 'Окраска стен', unit: 'м2', quantity: 20, priceWork: 300},
          ],
        },
        {
          name: 'Второй этаж',
          items: [
            {type: 'material', name: 'краска акриловая.', unit: 'кг', quantity: 5, priceMaterial: 100},
            {type: 'material', name: 'Краска акриловая', unit: 'л', quantity: 2, priceMaterial: 120},
            {type: 'material', name: 'Краска акриловая', unit: 'кг', quantity: -1, priceMaterial: 100},
          ],
        },
      ],
    };

    const summary = buildEstimateMaterialSummary(estimate);
    const duplicate = summary.groups.find(group => group.sourceCount === 2);

    expect(summary.duplicateGroups).toBe(1);
    expect(duplicate).toMatchObject({
      name: 'Краска акриловая',
      unit: 'кг',
      quantity: 15,
      materialSum: 1500,
      sourceCount: 2,
    });
    expect(estimate.sections[0].items[0].quantity).toBe(10);
    expect(summary.totalSourceRows).toBe(3);
  });
});

test('imported single-unit measures keep canonical units when raw text starts with 1', () => {
  expect(normalizeImportedEstimateItem({
    isImported: true, type: 'work', name: 'Облицовка', unit: 'м2', rawUnit: '1 м2',
    quantity: 12.5, rawQuantity: 12.5, unitFactor: 1, lineTotal: 1000, totalWork: 1000,
  }).unit).toBe('м2');
  expect(normalizeImportedEstimateItem({
    isImported: true, type: 'work', name: 'Монтаж', unit: 'т', rawUnit: '1 т',
    quantity: 0.8, rawQuantity: 0.8, unitFactor: 1, lineTotal: 1000, totalWork: 1000,
  }).unit).toBe('т');
  expect(normalizeImportedEstimateItem({
    isImported: true, type: 'work', name: 'Монтаж конструкций', unit: 'т', rawUnit: '1 т конструкций',
    quantity: 0.535, rawQuantity: 0.535, unitFactor: 1, lineTotal: 1000, totalWork: 1000,
  }).unit).toBe('т');
});

test('a new plaster line uses square meters, and a chosen bag unit is kept', () => {
  expect(inferEstimateUnit({ name: 'Штукатурка стен', itemType: 'work', unit: '' }, 'Отделка')).toBe('м2');
  expect(inferEstimateUnit({ name: 'Штукатурная смесь', itemType: 'material', unit: 'мешок' }, 'Отделка')).toBe('мешок');
});

test('opening a manual estimate keeps the server rate even with a stale cached total', () => {
  const item={name:'Плитка',unit:'шт',type:'material',quantity:20,priceMaterial:100,lineTotal:200};
  expect(estimateItemTotal(normalizeEstimateWorkingItem(item))).toBe(2000);
  for(const imported of [{...item,isImported:true},{...item,rawUnit:'шт'},{...item,priceMaterial:undefined}]){
    expect(estimateItemTotal(normalizeEstimateWorkingItem(imported))).toBe(200);
  }
});

test('explicit workbook VAT adds to the estimate without creating procurement or work', () => {
  const tax = normalizeEstimateWorkingItem({
    name: 'НДС по смете', sourceCode: 'НДС', itemType: 'overhead', importKind: 'vat', isImported:true,
    unit: 'компл', quantity: 1, lineTotal: 66, currentTotal: 66, totalWork: 0, totalMaterial: 0,
    lineTotalSource: 'workbook_vat',
  }, 'Налоги и обязательные платежи');
  expect(estimateItemTotal(tax)).toBe(66);
  expect(isEstimateWorkItem(tax)).toBe(false);
  expect(isEstimateMaterialItem(tax)).toBe(false);
  expect(tax.priceWork).toBe('');
  expect(tax.priceMaterial).toBe('');
});

test('aggregate materials keep their cost even when the parent name mentions installation', () => {
  const row = normalizeEstimateWorkingItem({
    name:'Материалы по позиции: Монтаж стен и облицовка каркаса', itemType:'material',
    isImported:true, importKind:'aggregate_material', resourceRole:'material', parentWorkKey:'w-1',
    sourceCode:'4', quantity:1, unit:'компл', totalMaterial:123.45, totalWork:0, lineTotal:123.45,
  });
  expect(row).toMatchObject({itemType:'material', priceMaterial:123.45, priceWork:'', parentWorkKey:'w-1'});
  expect(isEstimateWorkItem(row)).toBe(false);
  expect(isEstimateMaterialItem(row)).toBe(true);
  expect(estimateItemTotal(row)).toBe(123.45);
});

test('an imported resource keeps its material code even if the name sounds like work', () => {
  const item = {isImported: true, itemType: 'material', resourceRole: 'material',
    sourceCode: '101-1667', importKind: 'resource', quantity: 2, unit: 'т',
    name: 'Шпатлевка масляно-клеевая', totalMaterial: 210, lineTotal: 210};
  expect(normalizeEstimateWorkingItem(item).itemType).toBe('material');
  expect(normalizeEstimateWorkingItem({...item, quantity: -2}).itemType).toBe('adjustment');
});

test('internal executor totals stay independent from contractual estimate totals', () => {
  const work = {type:'work', quantity:10, priceWork:500, priceMaterial:0, executionPricePerUnit:200};
  expect(estimateItemTotal(work)).toBe(5000);
  expect(estimateItemInternalUnitPrice(work)).toBe(200);
  expect(estimateItemInternalTotal(work)).toBe(2000);
  expect(estimateInternalTotal({sections:[{items:[work, {type:'material', quantity:4, priceMaterial:80, purchasePrice:30}]}]})).toBe(2120);
});

test.each([
  'executionCoefficient',
  'internalCoefficient',
  'masterCoefficient',
  'contractorCoefficient',
  'executorCoefficient',
])('coefficient field %s prices the internal executor rate from the contractual unit price', field => {
  const work = {type:'work', quantity:10, priceWork:500, priceMaterial:0, [field]:0.4};
  expect(estimateItemTotal(work)).toBe(5000);
  expect(estimateItemInternalUnitPrice(work)).toBe(200);
  expect(estimateItemInternalTotal(work)).toBe(2000);
});

test('a fixed executor rate wins over a coefficient and a missing rate stays zero', () => {
  expect(estimateItemInternalTotal({
    type:'work', quantity:10, priceWork:500, executionPricePerUnit:180, executionCoefficient:0.4,
  })).toBe(1800);
  expect(estimateItemInternalTotal({type:'work', quantity:10, priceWork:500})).toBe(0);
});

test('a negative group index is a cost component, never a stock deduction', () => {
  const item = normalizeEstimateWorkingItem({isImported: true, itemType: 'overhead',
    name: 'Сводный индекс — материалы', lineTotalSource: 'workbook_summary_index',
    importKind: 'summary_index', unit: 'компл', quantity: 1, lineTotal: -0.19});
  expect(item.itemType).toBe('overhead');
  expect(item.importKind).toBe('summary_index');
  expect(estimateItemTotal(item)).toBe(-0.19);
});

describe('accounting material reconciliation projection', () => {
  test('keeps an explicit material row with an action-like name as material', () => {
    const item = normalizeEstimateWorkingItem({
      isImported: true,
      _materialReconciliationView: true,
      itemType: 'material',
      name: 'Укладка керамогранита на пол',
      unit: 'м2',
      quantity: 107,
      priceMaterial: 1500,
      priceWork: 0,
      totalMaterial: 160500,
    }, 'Фасад');
    expect(item.itemType).toBe('material');
    expect(item.quantity).toBe(107);
    expect(item.unit).toBe('м2');
  });

  test('uses material price signal for an action-like row in reconciliation view', () => {
    const item = normalizeEstimateWorkingItem({
      isImported: true,
      _materialReconciliationView: true,
      itemType: 'work',
      name: 'Укладка керамогранита на пол',
      unit: 'м2',
      quantity: 107,
      priceMaterial: 1500,
      priceWork: 0,
      totalMaterial: 160500,
      totalWork: 0,
    }, 'Фасад');
    expect(item.itemType).toBe('material');
  });

  test('preserves API quantity and unit instead of stale imported raw metadata', () => {
    const item = normalizeEstimateWorkingItem({
      isImported: true,
      _materialReconciliationView: true,
      itemType: 'material',
      name: 'Цемент',
      unit: 'шт',
      rawUnit: 'кг',
      quantity: 48,
      rawQuantity: 48,
      unitFactor: 1,
      priceMaterial: 900,
    }, 'Материалы');
    expect(item).toMatchObject({itemType: 'material', quantity: 48, unit: 'шт'});
  });
});

describe('imported estimate measure normalization', () => {
  const eomCable = {
    isImported: true,
    type: 'work',
    name: 'Прокладка кабеля',
    sourceCode: '02-01-06',
    unit: 'м',
    rawUnit: '100 м',
    rawQuantity: 155.5,
    quantity: 15550,
    unitFactor: 100,
    lineTotal: 1000,
    totalWork: 1000,
  };

  test('does not divide a parser quantity again when rawQuantity is already above the 100 m factor', () => {
    const normalized = normalizeImportedEstimateItem(eomCable);
    expect(normalized.quantity).toBe(15550);
    expect(normalized.unit).toBe('м');
    expect(normalized.rawQuantity).toBe(155.5);
    expect(normalized.unitFactor).toBe(100);
    expect(normalizeImportedMeasure(eomCable, '100 м')).toEqual({qty: 15550, unit: 'м', factor: 100});
    expect(estimateImportedPlanMeasure(eomCable)).toEqual({qty: 15550, unit: 'м', factor: 100});
    expect(normalizeImportedEstimateItem(normalized).quantity).toBe(15550);
  });

  test('does not divide a parser quantity again when rawQuantity is already above the 10 m2 factor', () => {
    const row = {
      isImported: true,
      type: 'work',
      name: 'Покрытие пола',
      unit: 'м2',
      rawUnit: '10 м2 покрытия',
      rawQuantity: 12.5,
      quantity: 125,
      unitFactor: 10,
      lineTotal: 1000,
      totalWork: 1000,
    };
    const normalized = normalizeImportedEstimateItem(row);
    expect(normalized.quantity).toBe(125);
    expect(normalized.unit).toBe('м2');
    expect(estimateImportedPlanMeasure(row).qty).toBe(125);
  });

  test('still expands an unscaled GESN quantity and keeps a twice-multiplied old import recoverable', () => {
    expect(normalizeImportedEstimateItem({
      isImported: true, type: 'work', name: 'Облицовка', unit: '100 м2',
      rawUnit: '100 м2', rawQuantity: 0.23, quantity: 0.23, unitFactor: 100,
      lineTotal: 1000, totalWork: 1000,
    }).quantity).toBe(23);

    expect(normalizeImportedEstimateItem({
      isImported: true, type: 'material', name: 'Кабель', unit: 'м',
      rawUnit: '100 м', rawQuantity: 1.555, quantity: 15550, unitFactor: 100,
      lineTotal: 1000, totalMaterial: 1000,
    }).quantity).toBeCloseTo(155.5);

    expect(normalizeImportedEstimateItem({
      isImported: true, type: 'work', name: 'Прокладка кабеля', unit: 'м',
      rawUnit: '100 м', rawQuantity: 155.5, quantity: 1555000, unitFactor: 100,
      lineTotal: 1000, totalWork: 1000,
    }).quantity).toBe(15550);
  });

  test('keeps descriptive imported units readable and preserves кВт spelling', () => {
    expect(normalizeImportedEstimateItem({
      isImported: true, type: 'work', name: 'Заполнение проемов', unit: '1 м2 проема',
      rawUnit: '1 м2 проема', rawQuantity: 3, quantity: 3, unitFactor: 1,
      lineTotal: 1000, totalWork: 1000,
    }).unit).toBe('1 м2 проема');

    expect(normalizeImportedEstimateItem({
      isImported: true, type: 'equipment', name: 'Щит управления', unit: 'кВт',
      rawUnit: 'кВт', rawQuantity: 5, quantity: 5, unitFactor: 1,
      lineTotal: 1000, totalMaterial: 1000,
    }).unit).toBe('кВт');
  });
});
