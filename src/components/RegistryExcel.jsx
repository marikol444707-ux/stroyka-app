import {roundKopecks} from '../utils/formatMoney';
import React, {useState} from 'react';

export function registryWorkbook(XLSX, title, columns, rows, moneyFrom) {
  const records = rows.map(row => columns.map((_, i) => {
    const value = row[i];
    if (i < moneyFrom) return typeof value === 'number' ? value : String(value ?? '');
    if (value == null || value === '') return null;
    const amount = Number(value);
    if (!Number.isFinite(amount)) throw new Error('Некорректная сумма в реестре');
    return roundKopecks(amount);
  }));
  const sheet = XLSX.utils.aoa_to_sheet([columns, ...records]);
  sheet['!cols'] = columns.map((name, i) => ({wch: Math.min(50, Math.max(16, name.length + 3,
    ...records.slice(0, 200).map(row => String(row[i] ?? '').length + 2)))}));
  for (let r = 1; r <= records.length; r++) {
    for (let c = moneyFrom; c < columns.length; c++) {
      const cell = sheet[XLSX.utils.encode_cell({r, c})];
      if (cell) cell.z = '#,##0.00';
    }
  }
  sheet['!autofilter'] = {ref: sheet['!ref']};
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, title);
  return workbook;
}

export function registryCsv(columns, rows, moneyFrom) {
  const quote = value => '"' + String(value).replace(/"/g,'""') + '"';
  const text = value => {
    const raw=String(value ?? '');
    return quote(/^[\s\uFEFF]*[=+@-]/.test(raw) ? "'"+raw : raw);
  };
  const lines = rows.map(row => columns.map((_,i)=>{
    const value=row[i];
    if (i<moneyFrom || value==null || value==='') return text(value);
    if (!Number.isFinite(Number(value))) throw Error('Некорректная сумма в реестре');
    return quote(roundKopecks(value).toFixed(2).replace('.',','));
  }).join(';'));
  return '\ufeff'+[columns.map(text).join(';'),...lines].join('\r\n');
}

export default function RegistryExcel({title, columns, rows, moneyFrom, style, disabled, csv=false}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const download = async (format) => {
    setBusy(true);
    setError('');
    try {
      if (format==='csv') {
        const contents=registryCsv(columns,await rows(),moneyFrom);
        const url=URL.createObjectURL(new Blob([contents],{type:'text/csv;charset=utf-8'}));
        const link=document.createElement('a');
        link.href=url;
        link.download=title+'.csv';
        try { link.click(); } finally { setTimeout(()=>URL.revokeObjectURL(url),30000); }
        return;
      }
      const XLSX = await import('xlsx');
      const workbook = registryWorkbook(XLSX, title, columns, await rows(), moneyFrom);
      XLSX.writeFile(workbook, title + '.xlsx', {compression:true});
    } catch {
      setError('Не удалось выгрузить реестр. Проверьте суммы и повторите попытку.');
    } finally { setBusy(false); }
  };
  return <>
    <button type="button" disabled={disabled || busy} onClick={()=>download('xlsx')} style={style}>{busy ? 'Подготовка…' : 'Скачать Excel'}</button>
    {csv && <button type="button" disabled={disabled || busy} onClick={()=>download('csv')} style={style}>Скачать CSV</button>}
    {error && <span role="alert">{error}</span>}
  </>;
}
