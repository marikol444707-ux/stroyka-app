import { buildDirectorMapContract } from './buildDirectorMapContract';

const project = { id: 8, name: 'Школа', companyId: 2 };
const local = { project: 'Школа', companyId: 2, workPackage: 'Сети' };
const delivery = { ...local, id: 16, plannedQuantity: 20, shippedQuantity: 12, unit: 'м', materialName: 'Кабель' };
const received = { ...delivery, status: 'Принято', receivedQuantity: 12 };
const card = (rows, extra = {}) => buildDirectorMapContract({
  project, stages: [{ ...local, name: 'Монтаж', id: 7 }],
  supplyDeliveries: rows, ...extra,
}).items[0];
const step = (item, key) => item.supplyChain.find(row => row.step === key);
const alerts = item => item.signals.filter(row => row.type === 'material');

test('pending receipt with a default zero has no shortage, even when more stock is needed', () => {
  const transit = { ...delivery, status: 'В пути', receivedQuantity: 0 };
  const item = card([transit]);
  expect(alerts(item)).toEqual([]);
  expect(step(item, 'acceptance')).toMatchObject({ status: 'info', value: 'ожидает приёмки' });
  const need = card([transit], { materialSummary: { toBuyRows: [{...local, toBuy: 50}] } });
  expect(step(need, 'acceptance').value).toBe('ожидает приёмки');
  expect(alerts(need)[0].title).toBe('Есть материальный риск');
});

test('accepting all 12 shipped metres out of a plan of 20 is a complete receipt', () => {
  const item = card([received]);
  expect(alerts(item)).toEqual([]);
  expect(step(item, 'acceptance')).toMatchObject({status: 'ok', value: '12 м'});
});

test('an accepted zero is distinct from an unreported quantity', () => {
  const zero = card([{...received, status: 'Проблема', receivedQuantity: 0}]);
  expect(step(zero, 'acceptance')).toMatchObject({status: 'danger', value: 'недостача 12 м'});
  const unknown = card([{...received, receivedQuantity: null}]);
  expect(step(unknown, 'acceptance').value).toBe('количество не указано');
  expect(alerts(unknown)).toEqual([]);
});

test('a later quality problem or shortage remains visible among multiple shipments', () => {
  const defect = {...received, id: 17, qualityStatus: 'Брак', status: 'Проблема'};
  for (const rows of [[received, defect], [defect, received]]) {
    const item = card(rows);
    expect(step(item, 'acceptance')).toMatchObject({status: 'danger', value: 'с замечаниями 1 из 2'});
    expect(alerts(item)[0].title).toMatch(/замечан/);
  }
  const short = card([received, {...received, id: 18, receivedQuantity: 10, shortageQuantity: 2}]);
  expect(step(short, 'acceptance').status).toBe('danger');
  expect(alerts(short)[0].title).toMatch(/не полностью/);
});

test('stock uses the material unit, never adds unlike goods or shows procurement need as a shortage', () => {
  const stock = {...local, name: 'Переходник', quantity: 3, unit: 'шт'};
  expect(step(card([received], {materials: [stock]}), 'warehouse').value).toBe('3 шт');
  const item = card([], {materials: [stock, {...local, name: 'Кабель', unit: 'м', quantity: 45}]});
  expect(step(item, 'warehouse').value).toBe('позиций с остатком 2');
});

test('waybills match their own delivery or line package, never another shipment in the same stage', () => {
  const bill = {projectId: 8, companyId: 2, number: '112', items: [{workPackage: 'Сети'}]};
  const linked = {...bill, supplyDeliveryId: 16};
  const foreign = {...linked, companyId: 3, number: '999'};
  const unrelated = {...linked, supplyDeliveryId: 17, workPackage: 'Сети', number: '123'};
  const item = card([received], {warehouseInvoices: [foreign, unrelated, linked]});
  expect(step(item, 'primary_document').value).toBe('№ 112');
  expect(step(card([], {warehouseInvoices: [bill]}), 'primary_document').value).toBe('№ 112');
  expect(step(card([received], {warehouseInvoices: [unrelated]}), 'primary_document').status).not.toBe('ok');
});

test('every inspection counts and the step agrees with the pending check signal', () => {
  const checks = [{...local, inspected: true}, {...local, inspected: false}];
  const pending = card([received], {materialInspections: checks});
  expect(step(pending, 'quality_control')).toMatchObject({status: 'warning', value: 'проверено 1 из 2'});
  expect(pending.signals.some(row => row.title.includes('контроль не закрыт'))).toBe(true);
  const closed = card([received], {materialInspections: [{...local, status: 'Принята'}]});
  expect(closed.signals.some(row => row.title.includes('контроль не закрыт'))).toBe(false);
});

test('completed requests remain in the chain while cancellations and refusals do not', () => {
  const requests = ['Отменена', 'Отклонена', 'Отменена с откатом', 'Поставлено'].map(status => ({...local, status}));
  const item = card([{...received, offerId: 31}], {supplyRequests: requests});
  expect(step(item, 'request').value).toBe('заявка Поставлено');
  expect(step(item, 'offer').status).toBe('ok');
});

test('a manually closed hidden works act is still flagged until all four signature fields are filled', () => {
  const act = {...local, status: 'Подписан', signedCustomer: 'Заказчик', signedSupervisor: 'Технадзор',
    signedContractor: 'Подрядчик', signedSubcontractor: 'Субподрядчик'};
  const flagged = a => card([], {hiddenActs:[a]}).signals.some(row => row.title.includes('АОСР'));
  expect(flagged(act)).toBe(false);
  for (const key of ['signedCustomer','signedSupervisor','signedContractor','signedSubcontractor']) {
    expect(flagged({...act, [key]:' '})).toBe(true);
  }
});

test('a linked receipt without a package does not create a second stage', () => {
  const item = buildDirectorMapContract({project, supplyDeliveries:[received],
    warehouseInvoices:[{projectId: 8, companyId: 2, number: '15', supplyDeliveryId: 16}]});
  expect(item.items.map(row => row.workPackage)).toEqual(['Сети']);
  expect(step(item.items[0], 'primary_document').value).toBe('№ 15');
});
