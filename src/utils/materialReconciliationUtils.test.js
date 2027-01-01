import { buildEstimateMaterialPlanRows, buildMaterialControlSummary, buildMaterialReconciliationRows } from './materialReconciliationUtils';

const materialItem = (name, quantity, unit = 'шт') => ({
  itemType: 'material',
  name,
  quantity,
  unit,
  priceMaterial: 1,
});

const buildRows = (items, canonicalMaterialMeta = (_projectName, name, unit) => ({
  name,
  unit,
  alias: null,
}), options = {}) => buildMaterialReconciliationRows({
  project: { companyId: 1, projectId: 1, projectName: 'Тестовый объект' },
  invoices: options.invoices || [],
  activeEstimatesForProject: (_project, kind) => kind === 'Заказчик' ? [{
    id: 10,
    name: 'Активная смета',
    status: 'Активная',
    smetaType: 'Заказчик',
    workPackage: 'Общестрой',
    sections: [{ name: 'Раздел 1', items }],
  }] : [],
  canonicalMaterialMeta,
  warehouseInvoiceItems: invoice => ({ items: invoice.items || [] }),
  isSupplyDeliveryInvoice: () => false,
  estimateWorkNormRequirementRows: options.estimateWorkNormRequirementRows || (() => []),
  supplyDeliveries: options.supplyDeliveries || [],
  supplyHistory: options.supplyHistory || [],
  supplyRequests: options.supplyRequests || [],
  materialTransfers: options.materialTransfers || [],
  useWarehouseWriteoffs: options.useWarehouseWriteoffs,
  workJournal: options.workJournal || [],
  history: options.history || [],
  materials: options.materials || [], warehouseMovements:options.warehouseMovements || [],
  parseSupplyItems: options.parseSupplyItems || (() => []),
});

describe('material reconciliation holder identity', () => {
  test('counts automatic acceptance norm writeoffs for warehouse roles', () => {
    const [row] = buildRows([], undefined, {
      useWarehouseWriteoffs: true,
      history: [{project: 'Тестовый объект', projectId: 1, companyId: 1,
        type: 'расход (норма приёмки)', material: 'Кабель', unit: 'м', quantity: 3}],
    });
    expect(row).toMatchObject({used: 3});
  });

  const transfer = (id, quantity, name = 'Иван Петров') => ({
    id, projectName: 'Тестовый объект', toUserId: id, toPerson: name,
    materialName: 'Кабель', unit: 'м', quantity, signed: true,
  });
  const usage = (id, name = 'Иван Петров') => ({
    project: 'Тестовый объект', master_id: id, master_name: name,
    materialsUsed: [{name: 'Кабель', unit: 'м', quantity: 2}],
  });
  const returned = (id, name = 'Иван Петров') => ({
    project: 'Тестовый объект', type: 'возврат от мастера', material: 'Кабель', unit: 'м',
    quantity: 3, issued_by: name,
    ...(id ? {source_type: 'material_return_user', source_id: id} : {}),
  });

  test.each([true, false])('one writeoff across roles, another tenant ignored (history=%s)', useWarehouseWriteoffs => {
    const entry = { project: 'Тестовый объект', type: 'расход (работа мастера)', material: 'Кабель',
      quantity: 7, unit: 'м', issuedBy: 'Иван Петров', companyId: 1 };
    const [row] = buildRows([], undefined, {
      useWarehouseWriteoffs, materialTransfers: [transfer(41, 12)],
      workJournal: [{...usage(41), materialsUsed: [{name: 'Кабель', unit: 'м', quantity: 7}]}],
      history: [entry, {...entry, companyId: 2}, {...entry, projectId: 2}, {...returned(41), quantity: 2}],
    });
    expect(row).toMatchObject({used: 7, returnedFromMasters: 2, masterBalance: 3});
    expect(row.holders[0]).toMatchObject({userId: 41, used: 7, balance: 3});
  });

  test.each([-4, 1])('signed correction %s belongs to the master, not the reviewer', delta => {
    const used = { project:'Тестовый объект', type:'расход (работа мастера)', material:'Кабель',
      quantity:10, unit:'м', issuedBy:'Иван Петров', companyId:1, projectId:1 };
    const change = {...used, type:'корректировка расхода по работе', quantity:delta,
      issuedBy:'Директор', issuedTo:'Иван Петров'};
    const [row] = buildRows([], undefined, {
      useWarehouseWriteoffs:true, materialTransfers:[transfer(41,12)],
      history:[used,change,{...change,companyId:2}],
    });
    expect(row).toMatchObject({used:10 + delta,masterBalance:2 - delta});
    expect(row.holders).toHaveLength(1);
    expect(row.holders[0]).toMatchObject({userId:41,used:10 + delta,balance:2 - delta});
  });

  test('distinct accounts with the same name retain their own balances', () => {
    const [row] = buildRows([], undefined, {
      materialTransfers: [transfer(41, 10), transfer(42, 20)],
      workJournal: [usage(42)], history: [returned(41)],
    });
    expect(row.holders).toHaveLength(2);
    expect(row.holders.find(holder => holder.userId === 41)).toMatchObject({issued: 10, used: 0, returned: 3, balance: 7});
    expect(row.holders.find(holder => holder.userId === 42)).toMatchObject({issued: 20, used: 2, returned: 0, balance: 18});
    expect(row).toMatchObject({issued: 30, used: 2, returnedFromMasters: 3, masterBalance: 25});
  });

  test('renamed account consumption and identified returns stay with its original issue', () => {
    const [row] = buildRows([], undefined, {
      materialTransfers: [transfer(41, 10, 'Прежняя фамилия')],
      workJournal: [usage(41, 'Новая фамилия')], history: [returned(41, 'Другое написание')],
    });
    expect(row.holders).toHaveLength(1);
    expect(row.holders[0]).toMatchObject({userId: 41, issued: 10, used: 2, returned: 3, balance: 5});
    expect(row).toMatchObject({issued: 10, used: 2, returnedFromMasters: 3, masterBalance: 5});
  });

  test('legacy names resolve to an identified holder only when unique', () => {
    const [row] = buildRows([], undefined, {
      materialTransfers: [transfer(41, 10)], workJournal: [usage(null)], history: [returned(null)],
    });
    expect(row.holders).toHaveLength(1);
    expect(row.holders[0]).toMatchObject({userId: 41, issued: 10, used: 2, returned: 3, balance: 5});
  });

  test('ambiguous name-only history stays separate without changing aggregate activity', () => {
    const [row] = buildRows([], undefined, {
      materialTransfers: [transfer(41, 10), transfer(42, 20)],
      workJournal: [usage(null)], history: [returned(null)],
    });
    expect(row.holders).toHaveLength(3);
    expect(row.holders.find(holder => holder.userId === 41)).toMatchObject({issued: 10, used: 0, returned: 0, balance: 10});
    expect(row.holders.find(holder => holder.userId === 42)).toMatchObject({issued: 20, used: 0, returned: 0, balance: 20});
    expect(row.holders.find(holder => !holder.userId)).toMatchObject({issued: 0, used: 2, returned: 3});
    expect(row).toMatchObject({issued: 30, used: 2, returnedFromMasters: 3});
  });
});

describe('buildMaterialReconciliationRows material identity', () => {
  test('keeps different fasteners as separate procurement rows', () => {
    const rows = buildRows([
      materialItem('Дюбель распорный полипропиленовый 8х60 мм', 100),
      materialItem('Шуруп самонарезающий TN 3,5х35 мм', 200),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows.map(row => row.name)).toEqual(expect.arrayContaining([
      'Дюбель распорный полипропиленовый 8х60 мм',
      'Шуруп самонарезающий TN 3,5х35 мм',
    ]));
  });

  test.each([
    [
      'profiles',
      'Профиль направляющий ПН 50х40 мм',
      'Профиль маячковый 10 мм',
      'м',
    ],
    [
      'cables',
      'Кабель ВВГнг-LS 3х1,5 мм2',
      'Кабель ВВГнг-LS 3х2,5 мм2',
      'м',
    ],
  ])('keeps different %s as separate procurement rows', (_family, first, second, unit) => {
    const rows = buildRows([
      materialItem(first, 100, unit),
      materialItem(second, 200, unit),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows.map(row => row.name)).toEqual(expect.arrayContaining([first, second]));
  });

  test('sums exact repeated material rows inside one package', () => {
    const rows = buildRows([
      materialItem('Смесь штукатурная Ротбанд', 120, 'кг'),
      materialItem('Смесь штукатурная Ротбанд', 80, 'кг'),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Смесь штукатурная Ротбанд',
      planQty: 200,
      planSourceCount: 2,
    });
  });

  test('subtracts a negative resource correction from the material plan', () => {
    const rows = buildRows([
      {
        ...materialItem('Доски необрезные хвойных пород 32-40 мм, III сорта', 41.4, 'м3'),
        isImported: true,
        sourceCode: '102-0053',
      },
      {
        itemType: 'adjustment',
        name: 'Доски необрезные хвойных пород 32-40 мм, III сорта',
        quantity: -41.4,
        unit: 'м3',
        isImported: true,
        sourceCode: '102-0053',
        lineTotal: -1000,
      },
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      planQty: 0,
      toBuy: 0,
    });
    expect(rows[0].planDetails).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceType: 'estimate_adjustment', normalizedQty: -41.4 }),
    ]));

    const planRows = buildEstimateMaterialPlanRows({
      project: { companyId: 1, projectId: 1, projectName: 'Тестовый объект' },
      activeEstimatesForProject: (_project, kind) => kind === 'Заказчик' ? [{
        id: 10,
        name: 'Активная смета',
        status: 'Активная',
        smetaType: 'Заказчик',
        workPackage: 'Общестрой',
        sections: [{ name: 'Раздел 1', items: [
          {
            ...materialItem('Доски необрезные хвойных пород 32-40 мм, III сорта', 41.4, 'м3'),
            isImported: true,
            sourceCode: '102-0053',
          },
          {
            itemType: 'adjustment',
            name: 'Доски необрезные хвойных пород 32-40 мм, III сорта',
            quantity: -41.4,
            unit: 'м3',
            isImported: true,
            sourceCode: '102-0053',
            lineTotal: -1000,
          },
        ] }],
      }] : [],
    });

    expect(planRows).toHaveLength(1);
    expect(planRows[0].planQty).toBe(0);
  });

  test('merges different source names only through a confirmed alias', () => {
    const canonicalMaterialMeta = (_projectName, name, unit) => name === 'Гипрок влагостойкий 12,5 мм'
      ? { name: 'Лист гипсокартонный влагостойкий 12,5 мм', unit, alias: { id: 7 } }
      : { name, unit, alias: null };
    const rows = buildRows([
      materialItem('Лист гипсокартонный влагостойкий 12,5 мм', 10, 'м2'),
      materialItem('Гипрок влагостойкий 12,5 мм', 5, 'м2'),
    ], canonicalMaterialMeta);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Лист гипсокартонный влагостойкий 12,5 мм',
      planQty: 15,
      planSourceCount: 2,
    });
    expect(rows[0].aliasIds).toContain(7);
    expect(rows[0]).toMatchObject({
      identityStatus: 'confirmed_alias',
      procurementEligible: true,
      reviewRequired: false,
    });
  });

  test('links an unassigned warehouse invoice to one exact estimate material', () => {
    const rows = buildRows([
      materialItem('Смесь штукатурная Ротбанд', 10, 'кг'),
    ], undefined, {
      invoices: [{
        id: 20,
        project: 'Тестовый объект',
        number: 'ТЕСТ-20',
        items: [materialItem('Смесь штукатурная Ротбанд', 4, 'кг')],
      }],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      planQty: 10,
      received: 4,
      toBuy: 6,
    });
  });

  test('keeps a structured trace of estimate quantity conversion', () => {
    const [row] = buildRows([
      materialItem('Смесь сухая строительная', 1, '1000 кг'),
    ]);

    expect(row.planDetails[0]).toMatchObject({
      sourceType: 'estimate_material',
      includedInProcurement: true,
      sourceQty: 1,
      sourceUnit: '1000 кг',
      normalizedQty: 1000,
      normalizedUnit: 'кг',
      conversionApplied: true,
      estimateId: 10,
      sectionIndex: 0,
      itemIndex: 0,
    });
  });

  test('routes unit conflicts to review and blocks procurement', () => {
    const rows = buildRows([
      materialItem('Смесь штукатурная Ротбанд', 10, 'кг'),
    ], undefined, {
      invoices: [{
        id: 21,
        project: 'Тестовый объект',
        number: 'ТЕСТ-21',
        items: [materialItem('Смесь штукатурная Ротбанд', 4, 'шт')],
      }],
    });
    const summary = buildMaterialControlSummary(rows);

    expect(rows[0]).toMatchObject({
      unitMismatch: true,
      reviewRequired: true,
      procurementEligible: false,
      toBuy: 0,
    });
    expect(rows[0].reviewReasons).toContain('Конфликт единиц измерения');
    expect(summary.reviewRows).toEqual([rows[0]]);
  });

  test('keeps norm-only demand as a non-procurement hint', () => {
    const [row] = buildRows([], undefined, {
      estimateWorkNormRequirementRows: () => [{
        key: 'plaster_mix|штукатурная смесь|кг',
        name: 'Штукатурная смесь',
        unit: 'кг',
        planQty: 85,
        works: [],
        sections: ['Общестрой / Стены'],
        normSources: ['8.5 кг/м2'],
        packageNames: ['Общестрой'],
      }],
    });

    expect(row).toMatchObject({
      estimatePlanQty: 0,
      normPlanQty: 85,
      planningSource: 'norm_hint',
      procurementEligible: false,
      toBuy: 0,
    });
  });

  test('does not turn imported work rows into procurement materials', () => {
    const rows = buildRows([
      {
        isImported: true,
        itemType: 'material',
        name: 'Установка сплит-систем с внутренним блоком напольного типа',
        unit: 'компл.',
        quantity: 8,
        totalWork: 120000,
        totalMaterial: 0,
        lineTotal: 120000,
      },
      materialItem('Труба медная для кондиционера 1/4', 30, 'м'),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Труба медная для кондиционера 1/4',
      planningSource: 'estimate',
      procurementEligible: true,
    });
    expect(rows[0].planDetails).toEqual(expect.arrayContaining([
      expect.objectContaining({sourceType: 'estimate_material', includedInProcurement: true}),
    ]));
  });

  test('moves only ledger-allocated request balance to the exact target row', () => {
    const rows = buildRows([
      materialItem('Новая смесь', 20, 'кг'),
    ], undefined, {
      supplyRequests: [{
        id: 61,
        project: 'Тестовый объект',
        status: 'Новая',
        items: [{materialName: 'Старая смесь', quantity: 10, unit: 'кг', workPackage: 'Общестрой'}],
        supplyTransferAllocations: [{
          entryId: 8,
          requestItemIndex: 0,
          state: 'ready',
          quantity: '3',
          remainingQuantity: '7',
          targetEstimateId: 10,
          targetSectionIndex: 0,
          targetItemIndex: 0,
          targetMaterialName: 'Новая смесь',
          targetUnit: 'кг',
          targetWorkPackage: 'Общестрой',
        }],
      }],
      parseSupplyItems: request => request.items,
    });

    expect(rows.find(row => row.name === 'Старая смесь')).toMatchObject({
      requested: 7,
      reviewRequired: false,
    });
    expect(rows.find(row => row.name === 'Новая смесь')).toMatchObject({
      requested: 3,
      reviewRequired: false,
    });
  });

  test('keeps received history and only the ledger remainder on the original row', () => {
    const rows = buildRows([
      materialItem('Новая смесь', 20, 'кг'),
    ], undefined, {
      supplyRequests: [{
        id: 61,
        project: 'Тестовый объект',
        status: 'Новая',
        items: [{materialName: 'Старая смесь', quantity: 10, unit: 'кг', workPackage: 'Общестрой'}],
        supplyTransferAllocations: [{
          entryId: 8,
          requestItemIndex: 0,
          state: 'ready',
          quantity: '3',
          remainingQuantity: '5',
          targetEstimateId: 10,
          targetSectionIndex: 0,
          targetItemIndex: 0,
          targetMaterialName: 'Новая смесь',
          targetUnit: 'кг',
          targetWorkPackage: 'Общестрой',
        }],
      }],
      supplyDeliveries: [{
        id: 81,
        requestId: 61,
        project: 'Тестовый объект',
        workPackage: 'Общестрой',
        materialName: 'Старая смесь',
        unit: 'кг',
        status: 'Принято',
        receivedQuantity: 2,
      }],
      parseSupplyItems: request => request.items,
    });

    expect(rows.find(row => row.name === 'Старая смесь')).toMatchObject({
      received: 2,
      requested: 5,
      reviewRequired: false,
    });
    expect(rows.find(row => row.name === 'Новая смесь')).toMatchObject({
      requested: 3,
      reviewRequired: false,
    });
  });

  test('keeps full request on original identity when allocation cannot resolve exactly', () => {
    const rows = buildRows([
      materialItem('Новая смесь', 20, 'кг'),
    ], undefined, {
      supplyRequests: [{
        id: 61,
        project: 'Тестовый объект',
        status: 'Новая',
        items: [{materialName: 'Старая смесь', quantity: 10, unit: 'кг', workPackage: 'Общестрой'}],
        supplyTransferAllocations: [{
          entryId: 8,
          requestItemIndex: 0,
          state: 'needs_review',
          reasonCode: 'request_item_snapshot_drift',
          quantity: '3',
          targetEstimateId: 10,
          targetSectionIndex: 0,
          targetItemIndex: 0,
          targetMaterialName: 'Новая смесь',
          targetUnit: 'кг',
          targetWorkPackage: 'Общестрой',
        }],
      }],
      parseSupplyItems: request => request.items,
    });

    expect(rows.find(row => row.name === 'Старая смесь')).toMatchObject({
      requested: 10,
      reviewRequired: true,
      procurementEligible: false,
    });
    expect(rows.find(row => row.name === 'Новая смесь').requested).toBe(0);
  });
});

test.each([false,true])('warehouse writeoff and reversal %s',undo=>{
 const project='Тестовый объект',unit='шт',name='Пробный материал';
 const h={id:1,material:name,unit,quantity:1,sourceType:'project_writeoff',project};
 const qty=undo?3:2;
 const [row]=buildRows([],undefined,{materials:[{project,name,unit,quantity:qty}],
   warehouseMovements:[{fromLocation:'Основной склад',toLocation:project,materialName:name,quantity:3,unit}],
   history:undo?[h,{...h,id:2,sourceType:'project_writeoff_reversal',sourceId:1}]:[h]});
 expect([row.used,row.expectedStock,row.stockDiff]).toEqual([undo?0:1,qty,0]);
});

describe('outstanding order quantities after split shipments', () => {
  const project = 'Тестовый объект', workPackage = 'Общестрой';
  const line = {materialName: 'ГКЛ', unit: 'м²', workPackage};
  const request = {id: 71, project, status: 'Частично поставлено', items: [
    {...line, quantity: 6}, {...line, quantity: 4},
    {...line, materialName: 'ГКЛВ', quantity: 3},
  ]};
  const batch = {...line, project, requestId: 71, plannedQuantity: 10, status: 'Принято', receivedQuantity: 4};
  const transit = {...batch, status: 'В пути', shippedQuantity: 2, receivedQuantity: null};
  const rows = (requests, deliveries, extra = {}) => buildRows([
    materialItem('ГКЛ', 12, 'м²'), materialItem('ГКЛВ', 4, 'м²'),
  ], undefined, {
    supplyRequests: requests, supplyDeliveries: deliveries,
    parseSupplyItems: req => req.items, ...extra,
  });
  const board = result => result.find(r => r.name === 'ГКЛ' && r.workPackage === workPackage);

  test.each([
    ['Новая', [], 0, 0, 10],
    ['Утверждено', [], 0, 0, 10],
    ['В пути', [transit], 0, 2, 8],
    ['Частично поставлено', [batch], 4, 0, 6],
    ['Частично поставлено', [batch, transit], 4, 2, 4],
    ['Частично поставлено', [batch, {...batch, receivedQuantity: 2}], 6, 0, 4],
    ['Поставлено', [batch, {...batch, receivedQuantity: 6}], 10, 0, 0],
  ])('%s with %j counts every ordered unit once', (status, deliveries, supplied, inTransit, requested) => {
    const result = rows([{...request, status}], deliveries);
    expect(board(result)).toMatchObject({supplied, inTransit, requested, toBuy: 2, coveredWithPipeline: 10});
    if (status !== 'Поставлено') {
      expect(result.find(r => r.name === 'ГКЛВ')).toMatchObject({requested: 3, toBuy: 1});
    }
  });

  test('two open requests, a return to site stock, a cancelled request and unrelated batches', () => {
    const other = {...request, id: 72, status: 'Утверждена', items: [{...line, quantity: 2}]};
    const result = rows([
      request, other, {...other, id: 73, status: 'Отменена'}, {...other, id: 74, companyId: 2},
    ], [
      batch, transit, {...batch, companyId: 2}, {...transit, projectId: 42}, {...batch, workPackage: 'Потолок'},
    ], {
      materialTransfers: [{...line, projectName: project, signed: true, toPerson: 'Мастер', quantity: 2}],
      history: [{project, workPackage, type: 'возврат от мастера', material: line.materialName, issuedBy: 'Мастер', quantity: 1}],
      materials: [{project, name: line.materialName, unit: line.unit, workPackage, quantity: 3}],
    });
    expect(board(result)).toMatchObject({
      supplied: 4, inTransit: 2, requested: 6, toBuy: 0, masterBalance: 1, expectedStock: 3, stockDiff: 0,
    });
    expect(result.find(r => r.workPackage === 'Потолок')).toMatchObject({supplied: 4});
  });

  test('a receipt on one request does not offset a second request for the same item', () => {
    const other = {...request, id: 72, items: [{...line, quantity: 2}]};
    expect(board(rows([request, other], [{...batch, requestId: 72, receivedQuantity: 3}]))).toMatchObject({
      requested: 10, supplied: 3, reviewRequired: true, procurementEligible: false,
    });
  });

  test('open delivery dispute is not an instruction to buy again', () => {
    const result = rows([{...request, status: 'Проблема поставки'}], [{...batch, status: 'Проблема'}]);
    expect(board(result)).toMatchObject({supplied: 4, requested: 6, reviewRequired: true, procurementEligible: false});
  });
});

describe('site movements, returns and procurement balance', () => {
  const project = 'Тестовый объект';
  const workPackage = 'Общестрой';
  const site = {companyId: 1, projectId: 1, project, workPackage};
  const item = materialItem('Кабель', 12, 'м');
  const issue = {...site, projectName: project, toUserId: 41, toPerson: 'Иван', signed: true,
    materialName: item.name, quantity: 3, unit: 'м'};
  const back = {...site, type: 'возврат от мастера', material: item.name, unit: 'м', quantity: 1,
    sourceType: 'material_return_user', sourceId: 41, issuedBy: 'Иван'};
  const receipt = {...site, id: 8, items: [{...item, quantity: 4, workPackage}]};
  const stock = {...site, name: item.name, quantity: 2, unit: 'м'};
  const writeoff = {...site, material: item.name, id: 61, sourceType: 'project_writeoff', unit: 'м', quantity: 1};

  test.each([{companyId: 2}, {projectId: 2}, {companyId: undefined, company_id: 2},
    {projectId: undefined, project_id: 2}])('other owner %j does not change totals at a namesake site', other => {
    const [row] = buildRows([item], undefined, {
      invoices: [receipt, {...receipt, ...other, id: 9}],
      materials: [stock, {...stock, ...other}],
      materialTransfers: [issue, {...issue, ...other, toUserId: 42}],
      workJournal: [{...site, ...other, materialsUsed: [item]}],
      history: [back, {...back, ...other}, {...writeoff, ...other}],
    });
    expect(row).toMatchObject({received: 4, issued: 3, stock: 2, returnedFromMasters: 1, used: 0,
      masterBalance: 2, expectedStock: 2, stockDiff: 0, toBuy: 8});
    expect(row.holders).toHaveLength(1);
  });

  test('wrong unit is flagged and never deducted from the holder or added to expected stock', () => {
    const [row] = buildRows([item], undefined, {
      invoices: [receipt], materialTransfers: [issue], history: [{...back, unit: 'шт'}],
    });
    expect(row).toMatchObject({returnedFromMasters: 0, masterBalance: 3, expectedStock: 1,
      unitMismatch: true, reviewRequired: true, procurementEligible: false});
  });

  test('a legacy return with a scaled unit is converted exactly once for stock and holder', () => {
    const [row] = buildRows([item], undefined, {
      invoices: [receipt], materialTransfers: [issue], history: [{...back, unit: '100 м', quantity: 0.01}],
    });
    expect(row).toMatchObject({returnedFromMasters: 1, masterBalance: 2, expectedStock: 2});
  });

  test('only a reversal of the same owner cancels a posted site write-off', () => {
    const undo = {...site, sourceType: 'project_writeoff_reversal', sourceId: '61'};
    const build = reversal => buildRows([item], undefined, {
      invoices: [receipt], history: [writeoff, reversal],
    })[0];
    expect(build({...undo, companyId: 3, sourceId: 61})).toMatchObject({used: 1, expectedStock: 3});
    expect(build(undo)).toMatchObject({used: 0, directWriteoff: 0, expectedStock: 4});
  });
  test('a transfer to a different project with the same name does not replenish this stock', () => {
    const move = {companyId: 1, toLocation: project, toProjectId: 1, fromLocation: 'Склад', workPackage,
      materialName: item.name, unit: 'м', quantity: 3};
    const [row] = buildRows([item], undefined, {warehouseMovements: [
      move, {...move, toProjectId: 2}, {...move, companyId: 2},
      {...move, toLocation: 'Склад', fromLocation: project, fromProjectId: 2},
    ]});
    expect(row).toMatchObject({movedIn: 3, movedOut: 0, toBuy: 9});
  });
});

test('delivery received at main warehouse is not received twice on the project after transfer', () => {
  const warehouseMovement = {id: 20, companyId: 1, fromLocation:'Основной склад',
    toLocation:'Тестовый объект', toProjectId:1, materialName:'Лист гипсовый', unit:'лист', quantity:2,
    workPackage:'Общестрой', total:200};
  const delivery = {id:11, requestId:12, companyId:1, project:'Тестовый объект', workPackage:'Общестрой',
    materialName:'Лист гипсовый',unit:'лист',status:'Принято',receivedQuantity:2, pricePerUnit:100,
    deliveryWarehouseTarget:'main'};
  const rows = buildRows([materialItem('Лист гипсовый',10,'лист')],undefined,{
    supplyDeliveries:[delivery],
    supplyHistory:[{id:31,project:'Тестовый объект',companyId:1,workPackage:'Общестрой',
      materialName:'Лист гипсовый',unit:'лист',quantity:2,status:'Принято',totalPrice:200}],
    supplyRequests:[{id:12,project:'Тестовый объект',companyId:1,status:'Новая',items:[{
      materialName:'Лист гипсовый',unit:'лист',quantity:2,workPackage:'Общестрой'}]}],parseSupplyItems:req=>req.items,
    warehouseMovements:[warehouseMovement],
    materials:[{name:'Лист гипсовый',unit:'лист',quantity:2,project:'Тестовый объект',workPackage:'Общестрой'}],
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({planQty:10,supplyReceived:0,movedIn:2,supplied:2,requested:0,toBuy:8,
    stock:2,expectedStock:2,stockDiff:0,receivedSum:200});
});

test('a manual main warehouse invoice retaining the procurement project is not a project receipt', () => {
  const rows = buildRows([materialItem('Лист гипсовый',10,'лист')],undefined,{
    invoices:[{id:1,companyId:1,project:'Тестовый объект',location:'Основной склад',warehouseTarget:'main',
      items:[materialItem('Лист гипсовый',2,'лист')]}],
  });
  expect(rows[0]).toMatchObject({invoiceReceived:0,supplied:0,toBuy:10});
});


describe('warehouse sheet unit display normalization', () => {
  test('maps an unambiguous sheet material from litres to лист without a mismatch warning', () => {
    const [row] = buildRows([materialItem('Гипсокартон листовой', 10, 'лист')], undefined, {
      materials: [{
        companyId: 1,
        projectId: 1,
        project: 'Тестовый объект',
        name: 'Гипсокартон листовой',
        unit: 'л',
        quantity: 3,
      }],
    });
    expect(row).toMatchObject({unit: 'лист', displayUnit: 'лист', stock: 3, unitMismatch: false});
  });

  test('keeps liquid products in litres', () => {
    const [row] = buildRows([materialItem('Грунтовка для плитки', 10, 'л')], undefined, {
      materials: [{
        companyId: 1,
        projectId: 1,
        project: 'Тестовый объект',
        name: 'Грунтовка для плитки',
        unit: 'л',
        quantity: 3,
      }],
    });
    expect(row).toMatchObject({unit: 'л', displayUnit: 'л', stock: 3, unitMismatch: false});
  });
});




test('keeps the stored litre unit for a stock-only sheet row while exposing лист for display', () => {
  const [row] = buildRows([], undefined, {
    materials: [{
      companyId: 1,
      projectId: 1,
      project: 'Тестовый объект',
      name: 'Гипсокартон листовой',
      unit: 'л',
      quantity: 3,
    }],
  });
  expect(row).toMatchObject({unit: 'л', displayUnit: 'лист', stock: 3, unitMismatch: false});
});

test('keeps a liquid product mentioning gypsum board in litres', () => {
  const [row] = buildRows([materialItem('Грунтовка для гипсокартона', 10, 'л')], undefined, {
    materials: [{
      companyId: 1,
      projectId: 1,
      project: 'Тестовый объект',
      name: 'Грунтовка для гипсокартона',
      unit: 'л',
      quantity: 3,
    }],
  });
  expect(row).toMatchObject({unit: 'л', displayUnit: 'л', stock: 3, unitMismatch: false});
});

test('retains a non-equivalent request unit when sheet rows are normalized for display', () => {
  const [row] = buildRows([materialItem('Гипсокартон листовой', 10, 'лист')], undefined, {
    supplyRequests: [{
      id: 91,
      project: 'Тестовый объект',
      companyId: 1,
      status: 'Новая',
      items: [{materialName: 'Гипсокартон листовой', quantity: 5, unit: 'м2', workPackage: 'Общестрой'}],
    }],
    parseSupplyItems: request => request.items,
  });
  expect(row).toMatchObject({unit: 'лист', requested: 5, unitMismatch: true, reviewRequired: true, procurementEligible: false});
});
