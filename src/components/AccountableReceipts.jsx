import React, {useEffect, useState} from 'react';
import ExpenseReceiptPhoto from './ExpenseReceiptPhoto';
import {accountableBalance, formatRub} from '../utils/formatMoney';

export default function AccountableReceipts({API, reviewer, setReportingPayment, fileSrc, onOpen, card, btnO, C}) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reasons, setReasons] = useState({});
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    const refresh = () => setReload(value => value + 1);
    window.addEventListener('accountable-receipts-changed', refresh);
    (async () => {
      try {
        const response = await fetch(API + (reviewer ? '/accountable-payments/receipts' : '/accountable-payments/mine'));
        const data = await response.json();
        if (!response.ok || !Array.isArray(data)) throw new Error('Не удалось загрузить подотчёт');
        if (live) { setRows(data); setError(''); }
      } catch {
        if (live) { setRows([]); setError('Не удалось загрузить подотчёт. Обновите список.'); }
      }
    })();
    return () => { live = false; window.removeEventListener('accountable-receipts-changed', refresh); };
  }, [API, reviewer, reload]);

  async function review(id, state) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await fetch(API + '/accountable-payments/receipts/' + id + '/review', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({state, reason:state === 'returned' ? reasons[id] : ''})
      });
      const data = await result.json();
      if (!result.ok || !data.ok) throw new Error(data.detail || 'Проверьте статус отчёта');
      setRows(items => items.filter(item => item.id !== id));
      setError('');
      setReload(value => value + 1);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  if (!rows.length && !error) return null;
  return <section style={{...card, padding:14, marginBottom:14, overflowWrap:'anywhere'}}>
    <b>{reviewer ? 'Подотчётные чеки на проверке' : 'Подотчётные — нужно отчитаться'}</b>
    {error && <p role="alert">{error} <button style={btnO} onClick={()=>setReload(n=>n+1)}>Обновить</button></p>}
    {rows.map(row => <div key={row.id} style={{padding:'12px 0',borderTop:'1px solid '+C.border,marginTop:10}}>
      <b>{row.projectName} · выдача №{row.paymentId || row.id}</b>
      {reviewer ? <>
        <p>{row.givenTo} · {formatRub(row.amount)}{row.ownAmount > 0 ? ' · своими ' + formatRub(row.ownAmount) : ''} · {row.description}</p>
        {row.photoUrl.split(',').map(url=><ExpenseReceiptPhoto key={url} url={url} fileSrc={fileSrc} onOpen={onOpen}
          style={{width:94,height:94,objectFit:'contain',cursor:'pointer'}}/>)}
        <div style={{display:'flex',gap:10,flexWrap:'wrap',marginTop:8}}>
          <button style={btnO} disabled={busy} onClick={()=>review(row.id,'approved')}>Подтвердить расход</button>
          <input placeholder="Причина возврата" aria-label="Причина возврата" maxLength={1000}
            value={reasons[row.id] || ''} onChange={e=>setReasons({...reasons,[row.id]:e.target.value})}/>
          <button style={btnO} disabled={busy || !reasons[row.id]?.trim()} onClick={()=>review(row.id,'returned')}>Вернуть чек</button>
        </div>
      </> : <>
        <p>{row.purpose} · Выдано {formatRub(row.amount)} · Остаток {formatRub(accountableBalance(row))}</p>
        {row.state === 'pending' ? <b>На проверке · {formatRub(row.reportAmount)}</b> : <>
          {row.state === 'returned' && <p>Вернули на доработку. {row.reason}</p>}
          <button style={btnO} onClick={()=>setReportingPayment({...row,personalReceipt:true})}>Отчитаться</button>
        </>}
      </>}
    </div>)}
  </section>;
}
