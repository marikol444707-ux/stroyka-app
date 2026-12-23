import { hasProblem, hasReceipt, receiptShortage } from '../../utils/deliveryReceipt';

const quantity = (amount, unit) => [amount, unit].filter(value => value != null && value !== '').join(' ');
export const inspectionClosed = row => row.inspected === true || ['Закрыта', 'Принята'].includes(row.status);

export function deliverySteps(rows) {
  const count = rows.length;
  const problems = rows.filter(hasProblem).length;
  const done = rows.filter(hasReceipt).length;
  const row = rows[0] || {};
  const shipped = row.shippedQuantity ?? row.shipped_quantity;
  const received = row.receivedQuantity ?? row.received_quantity;
  const shortage = receiptShortage(row);
  const issue = row.qualityStatus || row.quality_status;
  let acceptance = 'нет данных';
  if (count > 1) {
    acceptance = problems ? `с замечаниями ${problems} из ${count}` : `принято ${done} из ${count}`;
  } else if (count) {
    if (!done) acceptance = 'ожидает приёмки';
    else if (shortage) acceptance = 'недостача ' + quantity(shortage, row.unit);
    else if (problems) acceptance = issue && issue !== 'Принято' ? issue : 'есть замечания';
    else if (received == null || received === '') acceptance = 'количество не указано';
    else acceptance = quantity(received, row.unit);
  }
  const shippedCount = rows.filter(r => Number(r.shippedQuantity ?? r.shipped_quantity) > 0).length;
  return [
    {step: 'shipment', title: 'Отгрузка', status: count && shippedCount === count ? 'ok' : 'info',
      value: count > 1 ? `отгружено ${shippedCount} из ${count}` : shippedCount ? quantity(shipped, row.unit) : 'нет данных'},
    {step: 'acceptance', title: 'Приемка',
      status: problems ? 'danger' : !count || done < count ? 'info'
        : rows.some(r => (r.receivedQuantity ?? r.received_quantity ?? '') === '') ? 'warning' : 'ok',
      value: acceptance, description: count > 1 && problems ? `Принято поставок ${done} из ${count}` : ''},
  ];
}

export function warehouseSteps(bills, inspections, materials) {
  const checked = inspections.filter(inspectionClosed).length;
  const complete = checked > 0 && checked === inspections.length;
  const stocked = materials.filter(row => Number(row.quantity) > 0);
  return [
    {step: 'primary_document', title: 'Накладная', status: bills.length ? 'ok' : 'info',
      value: bills.length === 1 && bills[0].number ? `№ ${bills[0].number}` : bills.length ? `накладных ${bills.length}` : 'нет связи'},
    {step: 'quality_control', title: 'Входной контроль', status: complete ? 'ok' : inspections.length ? 'warning' : 'info',
      value: !inspections.length ? 'нет данных' : complete ? 'проверен' : `проверено ${checked} из ${inspections.length}`},
    {step: 'warehouse', title: 'Склад', status: 'info',
      value: stocked.length > 1 ? `позиций с остатком ${stocked.length}`
        : stocked.length ? quantity(stocked[0].quantity, stocked[0].unit) : materials.length ? 'остатка нет' : 'нет данных'},
  ];
}
