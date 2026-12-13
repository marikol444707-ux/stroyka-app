import {roundKopecks} from '../formatMoney';
import {normalizeDocDate} from '../documentFormatUtils';

export const actDate = value => {
  const day = normalizeDocDate(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.split('-').reverse().join('.') : '';
};

export const actUnit = value => String(value || '').trim()
  .replace(/^(\d+)(?=[а-яё])/i, '$1 ')
  .replace(/^(\d+ )?(м[23²³]|шт|кг|м)(?=(?:труб|кабел|прово|железобет|бетон|стен|кладк|пол[ао]|покрыт|задвиж|оборуд|площад|изоляц|конструкц))/i, '$1$2 ');

export const actQuantity = value => Number(value).toLocaleString('ru-RU', {maximumFractionDigits: 6});

export const cents = amount => Math.round(roundKopecks(amount) * 100);
export const lineCents = (quantity, price) => cents(Number(quantity || 0) * Number(price || 0));

export const brigadeAmounts = (items, field='doneQuantity') => {
  let payable = 0;
  let estimate = 0;
  for (const item of items) {
    payable += lineCents(item[field], item.priceBrigade);
    estimate += lineCents(item[field], item.priceSmeta);
  }
  return {payable:payable/100, estimate:estimate/100, savings:(estimate-payable)/100};
};
