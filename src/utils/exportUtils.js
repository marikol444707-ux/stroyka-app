import { roundKopecks } from './formatMoney';

export function exportWorkbook(XLSX, data) {
  const keys = [...new Set(data.flatMap(row => Object.keys(row)))];
  const money = keys.map(key => /цена|сумма|руб|₽|итог|стоимость|оплат|бюджет|расход|прибыль|тариф/i.test(key));
  const rows = data.map(row => keys.map((key, index) => {
    const value = row[key];
    if (value == null) return '';
    if (typeof value === 'number') return money[index] ? roundKopecks(value) : value;
    return String(value);
  }));
  const sheet = XLSX.utils.aoa_to_sheet([keys, ...rows]);
  rows.forEach((row, i) => row.forEach((value, j) => {
    if (money[j] && typeof value === 'number') sheet[XLSX.utils.encode_cell({r:i+1,c:j})].z='0.00';
  }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Выгрузка');
  return workbook;
}

export async function exportToExcelFile(data = [], filename = 'export') {
  const XLSX = await import('xlsx');
  XLSX.writeFile(exportWorkbook(XLSX, data), filename + '.xlsx', {compression:true});
}
