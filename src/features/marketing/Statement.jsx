import {useState} from 'react';

export function parseEntry(line){
  const parts=line.trim().split(';').map(x=>x.trim());
  if(parts.length!==5 || !/^\d{4}-\d{2}-\d{2}$/.test(parts[0]) ||
    !/^[A-Za-z0-9-]{1,50}$/.test(parts[1]) || !/^DEMO-[a-z0-9-]+$/i.test(parts[2]) ||
    !['supply','concrete'].includes(parts[3]) || !/^\d{1,10}([,.]\d{1,2})?$/.test(parts[4]))return null;
  const [booked,reference,invoice,payer,amount]=parts;
  return {booked,reference,invoice,payer,amount};
}

export default function Statement({row,submit}){
  const [line,setLine]=useState('');
  const entry=parseEntry(line);
  const d=row.snapshot;
  const valid=entry && entry.invoice===d.number && entry.payer===d.partner;
  return <details>
    <summary>Сверить строку учебной выписки</summary>
    <p>Только вымышленные данные. Дата, номер операции, счёт, код плательщика и сумма через точку с запятой.</p>
    <p>Пример · {d.issued};BANK-123;{d.number};{d.partner};{(d.price/100).toFixed(2)}</p>
    <label>Строка выписки<input value={line} maxLength={200} onChange={e=>setLine(e.target.value)}/></label>
    {line && <p>{valid?entry.booked+' · '+entry.reference+' · '+d.buyer.name+' · '+entry.amount+' ₽':
      'Проверьте формат, счёт и плательщика.'}</p>}
    <button type="button" disabled={!valid || row.state.portal?.priceAccepted===false}
      onClick={()=>submit('statement',entry,'Зачесть '+entry.amount+' ₽ по учебной выписке за '+entry.booked+'?',row)}>
      Подтвердить строку выписки</button>
  </details>;
}
