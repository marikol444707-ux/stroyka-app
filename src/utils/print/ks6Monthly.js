import { docEsc } from '../documentFormatUtils';
import { formatMoney, formatQuantity } from '../formatMoney';
import { paymentKopecks } from '../paymentMoney';

const validDay = raw => {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(value + 'T00:00:00Z');
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0,10) !== value ? '' : value;
};
const quantity = value => {
  if ((typeof value !== 'number' && typeof value !== 'string') || !String(value).trim()) return null;
  if (!/^\d+(?:\.\d+)?$/.test(String(value).trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const total = row => {
  const cents = paymentKopecks(row.customerTotal);
  // A legacy/default zero is not proof of an agreed customer price.
  return cents === 0 && !(Number(row.customerPricePerUnit) > 0) ? null : cents;
};
const subtotal = (rows, getter, format, integer = false) => {
  if (!rows.length) return '—';
  const values = rows.map(getter);
  const sum = values.reduce((a,b)=>a+(b ?? 0),0);
  return values.some(v=>v === null) || !Number.isFinite(sum) || (integer && !Number.isSafeInteger(sum))
    ? 'не подтверждено' : format(sum);
};
const quantityText = rows => subtotal(rows, r=>quantity(r.quantity), formatQuantity);
const amountText = rows => subtotal(rows, total, n=>formatMoney(n/100), true);

export function buildKS6MonthlyBreakdown(records, dateFrom, dateTo, showCustomerAmounts = false) {
  const confirmed = records.filter(row => row.status === 'Подтверждено');
  const dated = confirmed.filter(row => {
    const day = validDay(row.date);
    return day && (!dateFrom || day >= dateFrom) && (!dateTo || day <= dateTo);
  });
  const monthOf = row => validDay(row.date).slice(0,7);
  const months = [...new Set(dated.map(monthOf))].sort();
  let html = '<h3>Помесячная сверка подтверждённых записей</h3>'
    + '<p class="wj-foot">Показаны только месяцы и строки из выбранной выгрузки ЖПР. Накопительный итог относится к этой выгрузке, не ко всему договору. Подтверждение записи ЖПР не заменяет акт приёмки.</p>';
  if(showCustomerAmounts) html += '<p class="wj-foot">Стоимость — только сохранённая сумма заказчика, без подстановки оплаты исполнителя.</p>';
  if(confirmed.length !== dated.length) html += '<p class="wj-foot">Записи без проверенной даты или вне указанного периода не включены в помесячную сверку.</p>';
  if(!months.length) return html+'<p>Нет подтверждённых записей с проверенной датой.</p>';
  const groups = new Map();
  dated.forEach((row,index)=>{
    const estimateId=Number(row.estimateId);
    const itemKey=String(row.estimateItemKey ?? '').trim();
    const label=String(row.estimateItemName || row.description || 'Работа не указана');
    const unit=String(row.unit || '');
    // Names alone never establish an estimate position.
    const linked=Number.isSafeInteger(estimateId) && estimateId>0 && itemKey && unit;
    const key=linked?JSON.stringify([estimateId,itemKey,label,unit]):JSON.stringify(['individual',index]);
    if(!groups.has(key)) groups.set(key,{label,unit,linked,rows:[]});
    groups.get(key).rows.push(row);
  });
  const cols=showCustomerAmounts?2:1;
  const amountHeader=showCustomerAmounts?'<th>Сумма заказчика, ₽</th>':'';
  // Four months per table keep the document legible at ordinary print width.
  for(let offset=0;offset<months.length;offset+=4){
    const block=months.slice(offset,offset+4);
    html += '<table class="wj-tbl"><thead><tr><th rowspan="2">Работа / позиция</th><th rowspan="2">Ед.</th>'
      +block.map(month=>'<th colspan="'+cols+'">'+docEsc(month)+'</th>').join('')
      +'<th colspan="'+cols+'">Накопительно по выгрузке</th></tr><tr>'
      +[...block,'total'].map(()=>'<th>Кол-во</th>'+amountHeader).join('')
      +'</tr></thead><tbody>';
    for(const {label,unit,linked,rows} of groups.values()){
      if(!rows.some(row=>monthOf(row)<=block[block.length-1])) continue;
      const cells = block.map(month=>rows.filter(row=>monthOf(row)===month));
      const accumulated = rows.filter(row=>monthOf(row)<=block[block.length-1]);
      html += '<tr><td>'+docEsc(label)+(linked?'':'<br>Без однозначной сметной позиции')+'</td><td>'+docEsc(unit)+'</td>'
        +[...cells,accumulated].map(part=>'<td class="num">'+quantityText(part)+'</td>'+(showCustomerAmounts?'<td class="num">'+amountText(part)+'</td>':'')).join('')
        +'</tr>';
    }
    html += '</tbody></table>';
  }
  return html;
}
