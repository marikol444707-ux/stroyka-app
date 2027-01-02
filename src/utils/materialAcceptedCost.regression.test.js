import { createMaterialRuntime } from '../features/material-control/materialRuntime';
import { projectMaterialCost } from './projectEconomyUtils';
import { buildM29Rows } from './materialDocumentUtils';

const project = { id: 11, companyId: 7, name: 'Тестовый корпус' };
const delivery = (overrides = {}) => ({
  id: 31, companyId: 7, project: project.name,
  materialName: 'Кабель ВВГ', unit: 'м', workPackage: 'Электрика',
  status: 'Проблема', shippedQuantity: 10, receivedQuantity: 4,
  pricePerUnit: 100, totalPrice: 1000,
  ...overrides,
});
const receipt = (overrides = {}, lineOverrides = {}) => ({
  id: 51, companyId: 7, project: project.name, location: project.name,
  sourceType: 'supply_delivery', sourceId: 31, supplyDeliveryId: 31,
  status: 'Принята', totalWithVat: 480, workPackage: 'Электрика',
  items: [{ name: 'Кабель ВВГ', quantity: 4, unit: 'м', price: 100,
    total: 480, deliveryId: 31, workPackage: 'Электрика', ...lineOverrides }],
  ...overrides,
});

// Exercise the real application selector, including invoice classification and
// receipt-item extraction, then follow its result into the economy consumer.
const runtime = (overrides = {}) => createMaterialRuntime({
  activeEstimatesForProject: () => [], estimateWorkNormRequirementRows: () => [],
  canonicalCompanyName: '', companyRequisites: {},
  companyContext: { mode: 'company', selectedCompanyId: 7 }, materialAliasesError: '',
  history: [], invoices: [], materialAliases: [], materialInspections: [],
  materialNormOverrides: [], materialNorms: [], materials: [], materialTransfers: [],
  parseSupplyItems: () => [], projects: [project], supplyDeliveries: [delivery()],
  supplyHistory: [], supplyRequests: [], user: {}, warehouseMain: [],
  warehouseMovements: [], workJournal: [], ...overrides,
});

const assertAccepted = (app, quantity, amount) => {
  const rows = app.materialReconciliationRows(project);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ received: quantity, supplyReceived: quantity, receivedSum: amount });
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(amount);
  expect(projectMaterialCost(project, app.materialControlSummaryForProject)).toBe(amount);
  return rows[0];
};

describe('accepted material cost through the real application selectors', () => {
  test('10 shipped and 4 accepted at 100 cost 400, not the 1000 shipment face value', () => {
    const source = delivery();
    assertAccepted(runtime({ supplyDeliveries: [source] }), 4, 400);
    expect(source.totalPrice).toBe(1000);
    expect(source.receivedQuantity).toBe(4);
  });

  test('one exact saved receipt gross amount wins without double counting quantity or adding VAT again', () => {
    const invoice = receipt();
    const before = JSON.stringify(invoice);
    const row = assertAccepted(runtime({ invoices: [invoice] }), 4, 480);
    expect(row.invoiceDetails).toEqual([]);
    expect(row.supplyDetails).toHaveLength(1);
    expect(row.supplyDetails[0]).toMatchObject({ id: 31, total: 480, qty: 4 });
    expect(JSON.stringify(invoice)).toBe(before);
  });

  test('sourceType/sourceId linkage works when the older API has no supplyDeliveryId', () => {
    assertAccepted(runtime({ invoices: [receipt({ supplyDeliveryId: undefined })] }), 4, 480);
  });

  test.each([
    ['company', { companyId: 8 }, {}],
    ['project', { project: 'Другой корпус', location: 'Другой корпус' }, {}],
    ['delivery', { sourceId: 99, supplyDeliveryId: 99 }, {}],
    ['conflicting delivery identifiers', { sourceId: 99 }, {}],
    ['cancelled receipt', { status: 'Аннулирована' }, {}],
    ['material', {}, { name: 'Другой кабель' }],
    ['unit', {}, { unit: 'шт' }],
    ['quantity', {}, { quantity: 10 }],
    ['package', {}, { workPackage: 'Общестрой' }],
    ['line delivery', {}, { deliveryId: 99 }],
    ['absent amount', {}, { total: null }],
    ['invalid amount', {}, { total: 'неизвестно' }],
  ])('does not use mismatching %s as receipt amount evidence', (_case, invoiceChanges, lineChanges) => {
    assertAccepted(runtime({ invoices: [receipt(invoiceChanges, lineChanges)] }), 4, 400);
  });

  test('two matching receipt IDs are ambiguous instead of summing or choosing an arbitrary gross amount', () => {
    assertAccepted(runtime({ invoices: [receipt(), receipt({ id: 52 }, { total: 600 })] }), 4, 400);
  });

  test('multi-line receipt totals are not assigned wholesale to one delivery', () => {
    const invoice = receipt();
    invoice.items.push({ name: 'Крепёж', unit: 'шт', quantity: 1, total: 200 });
    assertAccepted(runtime({ invoices: [invoice] }), 4, 400);
  });

  test('an empty saved receipt is not reconstructed from today\'s stock to establish a gross amount', () => {
    assertAccepted(runtime({
      invoices: [receipt({ items: [] })],
      materials: [{ id: 61, project: project.name, name: 'Кабель ВВГ', unit: 'м',
        workPackage: 'Электрика', quantity: 4, price: 999 }],
    }), 4, 400);
  });

  test('recorded zero accepted quantity suppresses older delivered history and stock-value fallback', () => {
    const row = assertAccepted(runtime({
      supplyDeliveries: [delivery({ receivedQuantity: 0 })],
      supplyHistory: [{ id: 71, project: project.name, materialName: 'Кабель ВВГ',
        unit: 'м', workPackage: 'Электрика', status: 'Доставлено', quantity: 10, totalPrice: 1000 }],
      materials: [{ id: 61, project: project.name, name: 'Кабель ВВГ', unit: 'м',
        workPackage: 'Электрика', quantity: 10, price: 100 }],
    }), 0, 0);
    expect(row.stock).toBe(10);
    expect(row.supplyDetails).toHaveLength(1);
    expect(row.supplyDetails[0]).toMatchObject({ id: 31, qty: 0, total: 0 });
  });

  test('a saved zero gross amount remains zero even with a priced stock balance', () => {
    assertAccepted(runtime({
      invoices: [receipt({}, { total: 0 })],
      materials: [{ id: 61, project: project.name, name: 'Кабель ВВГ', unit: 'м',
        workPackage: 'Электрика', quantity: 4, price: 100 }],
    }), 4, 0);
  });

  test.each([null, undefined, '', 'неизвестно', -1, Infinity, true])(
    'invalid or absent accepted quantity %p does not become accepted quantity or money', quantity => {
      const app = runtime({ supplyDeliveries: [delivery({ receivedQuantity: quantity })] });
      expect(app.materialReconciliationRows(project)).toEqual([]);
      expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(0);
    },
  );

  test.each([
    [0.015, 0.01], [0.125, 0.12], [0.375, 0.38], [1.225, 1.23], [2.675, 2.67],
  ])('fallback price %s matches the existing receipt writer round(float, 2) = %s', (price, amount) => {
    assertAccepted(runtime({ supplyDeliveries: [delivery({ receivedQuantity: 1, pricePerUnit: price })] }), 1, amount);
  });

  test('pending delivery does not establish accepted cost from shipment quantity', () => {
    const app = runtime({ supplyDeliveries: [delivery({ status: 'В пути', receivedQuantity: 0 })] });
    const [row] = app.materialReconciliationRows(project);
    expect(row).toMatchObject({ inTransit: 10, received: 0, receivedSum: 0 });
    expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(0);
  });
});

test('cross-package warehouse source valuation is included once', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{
      project: project.name, name: 'Гипсокартон', unit: 'лист',
      quantity: 8, price: 500, workPackage: 'Пакет-остаток',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Гипсокартон', unit: 'лист', quantity: 2,
        workPackage: 'Пакет-работа',
        warehouseSources: [{quantity: 2, unit: 'лист', price: 500}],
      }],
    }],
  });
  const summary = app.materialControlSummaryForProject(project);
  const writeoffRow = summary.rows.find(row => row.workPackage === 'Пакет-работа');
  expect(writeoffRow).toMatchObject({used: 2, writeoffCost: 1000, receivedSum: 1000});
  expect(summary.suppliedSum).toBe(5000);
});

test('cross-package warehouse source valuation is not duplicated after an accepted invoice', () => {
  const app = runtime({
    supplyDeliveries: [],
    invoices: [{
      id: 61, companyId: 7, project: project.name, location: project.name, status: 'Принята',
      items: [{name: 'Гипсокартон', quantity: 10, unit: 'лист', price: 500, total: 5000, workPackage: 'Пакет-остаток'}],
    }],
    materials: [{
      id: 601, project: project.name, name: 'Гипсокартон', unit: 'лист',
      quantity: 8, price: 500, workPackage: 'Пакет-остаток',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Гипсокартон', unit: 'лист', quantity: 2, workPackage: 'Пакет-работа',
        warehouseSources: [{id: 601, quantity: 2, unit: 'лист', price: 500}],
      }],
    }],
  });
  const summary = app.materialControlSummaryForProject(project);
  const sourceRow = summary.rows.find(row => row.workPackage === 'Пакет-остаток');
  const writeoffRow = summary.rows.find(row => row.workPackage === 'Пакет-работа');
  expect(sourceRow).toMatchObject({receivedSum: 5000});
  expect(writeoffRow).toMatchObject({writeoffCost: 0, receivedSum: 0});
  expect(summary.suppliedSum).toBe(5000);
});

test('warehouse source valuation uses only physically written-off quantity on shortage', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{
      id: 602, project: project.name, name: 'Песок', unit: 'кг',
      quantity: 0, price: 15, workPackage: 'Пакет-остаток',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Песок', unit: 'кг', quantity: 5, workPackage: 'Пакет-работа',
        warehouseSources: [{id: 602, quantity: 2, unit: 'кг', price: 15}],
      }],
    }],
  });
  const summary = app.materialControlSummaryForProject(project);
  const writeoffRow = summary.rows.find(row => row.workPackage === 'Пакет-работа');
  expect(writeoffRow).toMatchObject({used: 5, writeoffCost: 30, receivedSum: 30});
  expect(summary.suppliedSum).toBe(30);
});

test('independent package invoice is not reduced by another package source writeoff', () => {
  const app = runtime({
    supplyDeliveries: [],
    invoices: [{
      id: 61, companyId: 7, project: project.name, location: project.name, status: 'Принята',
      items: [{name: 'Гипсокартон', quantity: 10, unit: 'лист', price: 500, total: 5000, workPackage: 'Пакет-остаток'}],
    }, {
      id: 62, companyId: 7, project: project.name, location: project.name, status: 'Принята',
      items: [{name: 'Гипсокартон', quantity: 4, unit: 'лист', price: 500, total: 2000, workPackage: 'Пакет-работа'}],
    }],
    materials: [{
      id: 601, project: project.name, name: 'Гипсокартон', unit: 'лист',
      quantity: 8, price: 500, workPackage: 'Пакет-остаток',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Гипсокартон', unit: 'лист', quantity: 2, workPackage: 'Пакет-работа',
        warehouseSources: [{id: 601, quantity: 2, unit: 'лист', price: 500}],
      }],
    }],
  });
  const summary = app.materialControlSummaryForProject(project);
  const writeoffRow = summary.rows.find(row => row.workPackage === 'Пакет-работа');
  expect(writeoffRow).toMatchObject({receivedSum: 2000});
  expect(summary.suppliedSum).toBe(7000);
});

test('mixed personal and warehouse writeoff values both parts', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{
      id: 603, project: project.name, name: 'Кабель', unit: 'м',
      quantity: 0, price: 100, workPackage: 'Пакет-работа',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Кабель', unit: 'м', quantity: 5, personalQuantity: 3, warehouseQuantity: 2,
        warehouseSources: [{id: 603, quantity: 2, unit: 'м', price: 100}],
      }],
    }],
  });
  const summary = app.materialControlSummaryForProject(project);
  const writeoffRow = summary.rows.find(row => row.workPackage === 'Пакет-работа');
  expect(writeoffRow).toMatchObject({used: 5, writeoffCost: 500, receivedSum: 500});
  expect(summary.suppliedSum).toBe(500);
});

test('direct and warehouse writeoffs both remain valued once', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{
      id: 604, project: project.name, name: 'Кабель', unit: 'м',
      quantity: 3, price: 100, workPackage: 'Пакет-работа',
    }],
    history: [{
      id: 6041, project: project.name, material: 'Кабель', unit: 'м',
      quantity: 2, sourceType: 'project_writeoff', workPackage: 'Пакет-работа',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Кабель', unit: 'м', quantity: 2,
        warehouseSources: [{id: 604, quantity: 2, unit: 'м', price: 100}],
      }],
    }],
  });
  const [row] = app.materialReconciliationRows(project);
  expect(row).toMatchObject({used: 4, writeoffCost: 400, receivedSum: 700});
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(700);
});

test('warehouse source price does not value an incompatible unit', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{
      id: 605, project: project.name, name: 'Кабель', unit: 'м',
      quantity: 3, price: 100, workPackage: 'Пакет-работа',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Кабель', unit: 'м', quantity: 2,
        warehouseSources: [{id: 605, quantity: 2, unit: 'м', price: 100}],
      }, {
        name: 'Кабель', unit: 'шт', quantity: 2,
      }],
    }],
  });
  const [row] = app.materialReconciliationRows(project);
  expect(row).toMatchObject({used: 4, writeoffCost: 200, receivedSum: 500});
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(500);
});

test('warehouse source price is not averaged with incoming movement value', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{
      id: 607, project: project.name, name: 'Гипсокартон', unit: 'лист',
      quantity: 0, price: 500, workPackage: 'Пакет-остаток',
    }, {
      id: 608, project: project.name, name: 'Гипсокартон', unit: 'лист',
      quantity: 100, price: 100, workPackage: 'Пакет-работа',
    }],
    warehouseMovements: [{
      companyId: 7, fromLocation: 'Основной склад', toLocation: project.name,
      materialName: 'Гипсокартон', unit: 'лист', quantity: 100,
      total: 10000, pricePerUnit: 100, workPackage: 'Пакет-работа',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Гипсокартон', unit: 'лист', quantity: 2,
        warehouseSources: [{id: 607, quantity: 2, unit: 'лист', price: 500}],
      }],
    }],
  });
  const summary = app.materialControlSummaryForProject(project);
  const writeoffRow = summary.rows.find(row => row.workPackage === 'Пакет-работа');
  expect(writeoffRow).toMatchObject({writeoffCost: 1000, receivedSum: 11000});
  expect(summary.suppliedSum).toBe(11000);
});

test('movement floor is preserved when a cross-package source is already valued elsewhere', () => {
  const app = runtime({
    supplyDeliveries: [],
    invoices: [{
      id: 71, companyId: 7, project: project.name, location: project.name,
      status: 'Принята',
      items: [{
        name: 'Гипсокартон', quantity: 10, unit: 'лист', price: 500,
        total: 5000, workPackage: 'Пакет-остаток', invoiceLineIndex: 0,
      }],
    }],
    materials: [{
      id: 609, project: project.name, name: 'Гипсокартон', unit: 'лист',
      quantity: 10, price: 500, workPackage: 'Пакет-остаток',
    }, {
      id: 610, project: project.name, name: 'Гипсокартон', unit: 'лист',
      quantity: 100, price: 0, workPackage: 'Пакет-перемещение',
    }],
    warehouseMovements: [{
      companyId: 7, fromLocation: 'Основной склад', toLocation: project.name,
      materialName: 'Гипсокартон', unit: 'лист', quantity: 100,
      total: 10000, pricePerUnit: 100, workPackage: 'Пакет-перемещение',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-перемещение',
      materialsUsed: [{
        name: 'Гипсокартон', unit: 'лист', quantity: 2,
        warehouseSources: [{id: 609, quantity: 2, unit: 'лист', price: 500}],
      }],
    }],
  });
  const summary = app.materialControlSummaryForProject(project);
  const movementRow = summary.rows.find(row => row.workPackage === 'Пакет-перемещение');
  expect(movementRow).toMatchObject({writeoffCost: 1000, receivedSum: 10000});
  expect(summary.suppliedSum).toBe(15000);
});

test('partial incoming movement does not mark all source stock as already valued', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{
      id: 702, project: project.name, name: 'Кабель', unit: 'м',
      quantity: 8, price: 500, workPackage: 'Пакет-источник',
    }],
    warehouseMovements: [{
      companyId: 7, fromLocation: 'Основной склад', toLocation: project.name,
      materialName: 'Кабель', unit: 'м', quantity: 1,
      total: 500, pricePerUnit: 500, workPackage: 'Пакет-источник',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-получатель',
      materialsUsed: [{
        name: 'Кабель', unit: 'м', quantity: 2,
        warehouseSources: [{id: 702, quantity: 2, unit: 'м', price: 500}],
      }],
    }],
  });
  const summary = app.materialControlSummaryForProject(project);
  expect(summary.suppliedSum).toBe(5000);
});

test('legacy journal quantity remains valued beside a newer sourced writeoff', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{
      id: 703, project: project.name, name: 'Кабель', unit: 'м',
      quantity: 3, price: 100, workPackage: 'Пакет-работа',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{name: 'Кабель', unit: 'м', quantity: 2}],
    }, {
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Кабель', unit: 'м', quantity: 2,
        warehouseSources: [{id: 703, quantity: 2, unit: 'м', price: 100}],
      }],
    }],
  });
  const [row] = app.materialReconciliationRows(project);
  expect(row).toMatchObject({used: 4, writeoffCost: 400, receivedSum: 700});
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(700);
});

test('version-2 warehouse quantity is valued without a source bucket', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{
      id: 704, project: project.name, name: 'Кабель', unit: 'м',
      quantity: 3, price: 100, workPackage: 'Пакет-работа',
    }],
    workJournal: [{
      project: project.name, workPackage: 'Пакет-работа',
      materialsUsed: [{
        name: 'Кабель', unit: 'м', quantity: 2,
        personalQuantity: 0, warehouseQuantity: 2, warehouseMaterialId: 704,
      }],
    }],
  });
  const [row] = app.materialReconciliationRows(project);
  expect(row).toMatchObject({used: 2, writeoffCost: 200, receivedSum: 500});
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(500);
});

test('object transfer cost stays after write-off and movements count as supplied', () => {
  const cement = { project: project.name, name: 'Цемент', unit: 'мешок', quantity: 3, price: 520 };
  const sand = { project: project.name, name: 'Песок', unit: 'мешок', quantity: 5, price: 150 };
  const movements = [
    { companyId: 7, fromLocation: 'Основной склад', toLocation: project.name, materialName: 'Цемент', unit: 'мешок', quantity: 4 },
    { companyId: 7, fromLocation: 'Основной склад', toLocation: project.name, materialName: 'Песок', unit: 'мешок', quantity: 5 },
  ];
  const afterTransfer = runtime({
    supplyDeliveries: [],
    materials: [{ ...cement, quantity: 4 }, sand],
    warehouseMovements: movements,
  });
  expect(afterTransfer.materialControlSummaryForProject(project).suppliedSum).toBe(2830);
  expect(afterTransfer.materialControlSummaryForProject(project).movedRows).toHaveLength(2);
  expect(afterTransfer.materialControlSummaryForProject(project).suppliedRows).toHaveLength(2);
  expect(afterTransfer.materialReconciliationRows(project).every(row => !row.stockMismatch)).toBe(true);

  const afterWriteoff = runtime({
    supplyDeliveries: [],
    materials: [cement, sand],
    warehouseMovements: movements,
    history: [{ id: 91, project: project.name, material: 'Цемент', unit: 'мешок', quantity: 1, sourceType: 'project_writeoff' }],
  });
  expect(afterWriteoff.materialControlSummaryForProject(project).suppliedSum).toBe(2830);
  expect(projectMaterialCost(project, afterWriteoff.materialControlSummaryForProject)).toBe(2830);
});

test('приёмка работы из другого пакета отражает лист в М-29 без повторного расхода по М-11', () => {
  const source = {workPackage: 'Пакет-3', unit: 'лист', quantity: 1};
  const materialName = 'Гипсокартон';
  const issue = {...source, companyId: 7, projectId: 11, projectName: project.name,
    materialName, signed: true, transferDate: '2026-12-30'};
  const movement = {...source, companyId: 7, fromLocation: 'Основной склад', toLocation: project.name,
    materialName, pricePerUnit: 320, total: 320};
  for (const status of ['На проверке', 'Подтверждено']) {
    const journal = {id: 42, companyId: 7, projectId: 11, project: project.name, status,
      description: 'Покраска', workPackage: 'Пакет-1', date: '2026-12-31', quantity: 1, unit: 'м²',
      materialsUsed: JSON.stringify([{...source, name: materialName, personalQuantity: 1}])};
    const rows = {workJournal: [journal], materialTransfers: [issue]};
    const report = buildM29Rows({...rows, project, projects: [project], periodFrom: '2026-12-01', periodTo: '2026-12-31'});
    expect(report).toHaveLength(1);
    expect(report[0]).toMatchObject({issued: 1, fact: status === 'Подтверждено' ? 1 : null});
    const app = runtime({...rows, supplyDeliveries: [], warehouseMovements: [movement]});
    expect(projectMaterialCost(project, app.materialControlSummaryForProject)).toBe(320);
  }
});

test('stored movement valuation feeds object fact once without double counting stock price', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{ project: project.name, name: 'Кабель', unit: 'м', quantity: 0, price: 0 }],
    warehouseMovements: [{ companyId: 7, fromLocation: 'Основной склад', toLocation: project.name,
      materialName: 'Кабель', unit: 'м', quantity: 2, pricePerUnit: 500, total: 1000 }],
  });
  const [row] = app.materialReconciliationRows(project);
  expect(row.receivedSum).toBe(1000);
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(1000);
});

test('linked main-warehouse invoice values a package-specific personal transfer', () => {
  const app = runtime({
    supplyDeliveries: [],
    invoices: [{
      id: 316, companyId: 7, project: 'Основной склад', location: 'Основной склад',
      warehouseTarget: 'main', status: 'Принята',
      items: [{name: 'Гипсокартон', quantity: 2, unit: 'лист', price: 500, total: 1000, workPackage: 'Пакет-3', invoiceLineIndex: 0}],
    }],
    materials: [{project: project.name, name: 'Гипсокартон', unit: 'лист', quantity: 0, price: 0, workPackage: 'Пакет-3'}],
    materialTransfers: [{
      id: 3, companyId: 7, projectId: project.id, projectName: project.name,
      fromLocation: project.name, toPerson: 'Мастер', workPackage: 'Пакет-3',
      materialName: 'Гипсокартон', quantity: 2, unit: 'лист', signed: true,
      invoiceId: 316, invoiceLineIndex: 0,
    }],
  });
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(1000);
  expect(projectMaterialCost(project, app.materialControlSummaryForProject)).toBe(1000);
});

test('uses the saved invoice line identity after package filtering', () => {
  const app = runtime({
    supplyDeliveries: [],
    invoices: [{
      id: 317, companyId: 7, project: 'Основной склад', location: 'Основной склад', warehouseTarget: 'main',
      items: [
        { name: 'Скрытая строка', quantity: 1, unit: 'лист', price: 900, total: 900, workPackage: 'Пакет-1', invoiceLineIndex: 0 },
        { name: 'Гипсокартон', quantity: 2, unit: 'лист', price: 500, total: 1000, workPackage: 'Пакет-3', invoiceLineIndex: 1 },
      ],
    }],
    materials: [{ project: project.name, name: 'Гипсокартон', unit: 'лист', quantity: 0, price: 0, workPackage: 'Пакет-3' }],
    materialTransfers: [{
      id: 4, companyId: 7, projectId: project.id, projectName: project.name, fromLocation: project.name,
      toPerson: 'Мастер', workPackage: 'Пакет-3', materialName: 'Гипсокартон', quantity: 2, unit: 'лист',
      signed: true, invoiceId: 317, invoiceLineIndex: 1,
    }],
  });
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(1000);
});

test('does not charge returned material twice when it is issued again', () => {
  const app = runtime({
    supplyDeliveries: [],
    invoices: [{
      id: 318, companyId: 7, project: 'Основной склад', location: 'Основной склад', warehouseTarget: 'main',
      items: [{ name: 'Гипсокартон', quantity: 2, unit: 'лист', price: 500, total: 1000, workPackage: 'Пакет-3', invoiceLineIndex: 0 }],
    }],
    materials: [{ project: project.name, name: 'Гипсокартон', unit: 'лист', quantity: 0, price: 0, workPackage: 'Пакет-3' }],
    materialTransfers: [
      { id: 5, companyId: 7, projectId: project.id, projectName: project.name, fromLocation: project.name, toPerson: 'Мастер', workPackage: 'Пакет-3', materialName: 'Гипсокартон', quantity: 2, unit: 'лист', signed: true, invoiceId: 318, invoiceLineIndex: 0 },
      { id: 6, companyId: 7, projectId: project.id, projectName: project.name, fromLocation: project.name, toPerson: 'Мастер', workPackage: 'Пакет-3', materialName: 'Гипсокартон', quantity: 2, unit: 'лист', signed: true, invoiceId: 318, invoiceLineIndex: 0 },
    ],
    history: [{
      id: 7, companyId: 7, project: project.name, type: 'возврат от мастера', material: 'Гипсокартон',
      quantity: 2, unit: 'лист', workPackage: 'Пакет-3', sourceInvoiceId: 318, sourceInvoiceLineIndex: 0,
    }],
  });
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(1000);
});

test('outgoing movement back to main warehouse removes linked transfer fallback cost', () => {
  const app = runtime({
    supplyDeliveries: [],
    invoices: [{
      id: 320, companyId: 7, project: 'Основной склад', location: 'Основной склад', warehouseTarget: 'main',
      items: [{ name: 'Гипсокартон', quantity: 2, unit: 'лист', price: 500, total: 1000, workPackage: 'Пакет-3', invoiceLineIndex: 0 }],
    }],
    materials: [{ project: project.name, name: 'Гипсокартон', unit: 'лист', quantity: 0, price: 0, workPackage: 'Пакет-3' }],
    materialTransfers: [{
      id: 9, companyId: 7, projectId: project.id, projectName: project.name, fromLocation: project.name,
      toPerson: 'Мастер', workPackage: 'Пакет-3', materialName: 'Гипсокартон', quantity: 2, unit: 'лист', signed: true, invoiceId: 320, invoiceLineIndex: 0,
    }],
    warehouseMovements: [{
      id: 10, companyId: 7, fromLocation: project.name, toLocation: 'Основной склад',
      materialName: 'Гипсокартон', unit: 'лист', quantity: 2, total: 1000, pricePerUnit: 500,
    }],
  });
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(0);
});

test('uses the stored unit price after a shortage changes accepted quantity', () => {
  const app = runtime({
    supplyDeliveries: [],
    invoices: [{
      id: 319, companyId: 7, project: 'Основной склад', location: 'Основной склад', warehouseTarget: 'main',
      items: [{ name: 'Кабель', quantity: 5, documentQuantity: 10, unit: 'м', price: 100, total: 1000, workPackage: 'Пакет-3', invoiceLineIndex: 0 }],
    }],
    materials: [{ project: project.name, name: 'Кабель', unit: 'м', quantity: 0, price: 0, workPackage: 'Пакет-3' }],
    materialTransfers: [{
      id: 8, companyId: 7, projectId: project.id, projectName: project.name, fromLocation: project.name,
      toPerson: 'Мастер', workPackage: 'Пакет-3', materialName: 'Кабель', quantity: 2, unit: 'м', signed: true, invoiceId: 319, invoiceLineIndex: 0,
    }],
  });
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(200);
});

test('warehouse control and project card add rounded active estimate lines only once',()=>{
  const {buildProjectEconomy}=require('./projectEconomyUtils');
  const activeEstimatesForProject=(_owner,kind)=>kind==='Заказчик'?[{
    id:88,companyId:7,projectId:11,status:'Активная',smetaType:kind,workPackage:'Основная',
    sections:[{name:'Материалы',items:[1,2].map(n=>({name:'Тест '+n,itemType:'material',quantity:0.5,unit:'м',priceMaterial:2.01}))}]
  }]:[];
  const app=runtime({activeEstimatesForProject,supplyDeliveries:[]});
  const warehouse=app.materialControlSummaryForProject(project);
  const economy=buildProjectEconomy({project,activeEstimatesForProject,materialControlSummaryForProject:app.materialControlSummaryForProject});
  expect(warehouse.planSum).toBe(2.02);
  expect(economy.materialPlan).toBe(warehouse.planSum);
});


test('acceptance writeoff cost uses source unit price once', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{ project: project.name, name: 'Кабель', unit: 'м', quantity: 3, price: 100 }],
    workJournal: [{ project: project.name, masterId: 41, masterName: 'Иван Петров',
      materialsUsed: [{ name: 'Кабель', unit: 'м', quantity: 2 }] }],
  });
  const [row] = app.materialReconciliationRows(project);
  expect(row).toMatchObject({ stock: 3, used: 2, writeoffCost: 200, receivedSum: 500 });
  expect(app.materialControlSummaryForProject(project).suppliedSum).toBe(500);
});

test('retains priced stock held by a master in the project cost', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{ project: project.name, name: 'Кабель', unit: 'м', quantity: 3, price: 100 }],
    materialTransfers: [{ projectName: project.name, materialName: 'Кабель', unit: 'м',
      quantity: 2, signed: true, toPerson: 'Иван Петров', toUserId: 41 }],
  });
  const [row] = app.materialReconciliationRows(project);
  expect(row).toMatchObject({stock: 3, issued: 2, receivedSum: 500, writeoffCost: 0});
});

test('retains priced stock when writeoff uses an incompatible unit', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{ project: project.name, name: 'Гипсокартон', unit: 'лист', quantity: 3, price: 100 }],
    workJournal: [{ project: project.name, masterId: 41, masterName: 'Иван Петров',
      materialsUsed: [{ name: 'Гипсокартон', unit: 'м²', quantity: 2 }] }],
  });
  const [row] = app.materialReconciliationRows(project);
  expect(row).toMatchObject({stock: 3, used: 2, receivedSum: 300, writeoffCost: 0});
});

test('canonical unit aliases preserve priced stock and writeoff cost', () => {
  const app = runtime({
    supplyDeliveries: [],
    materials: [{ project: project.name, name: 'Плитка', unit: 'м2', quantity: 3, price: 100 }],
    history: [{
      id: 401, project: project.name, material: 'Плитка', unit: 'м²',
      quantity: 2, sourceType: 'project_writeoff',
    }],
  });
  const [row] = app.materialReconciliationRows(project);
  expect(row).toMatchObject({ stock: 3, used: 2, receivedSum: 500, writeoffCost: 200 });
});
