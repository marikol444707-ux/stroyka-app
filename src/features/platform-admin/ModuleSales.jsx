import React, { useEffect, useState } from 'react';
import { formatRub } from '../../utils/formatMoney';
import './ModuleSales.css';

function cents(raw) {
  const price = String(raw || '').replace(',', '.').trim();
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(price)) return 0;
  const [whole, fraction = ''] = price.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function calendarMonths(start, end) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 0;
  const [sy,sm,sd] = start.split('-').map(Number);
  const [ey,em,ed] = end.split('-').map(Number);
  if (sm<1 || sm>12 || em<1 || em>12 || sd!==1 || ed!==new Date(Date.UTC(ey,em,0)).getUTCDate()) return 0;
  const count = (ey-sy)*12+em-sm+1;
  return count>=1 && count<=12 ? count : 0;
}

async function command(send, path, body, method='POST') {
  const res = await send(path, {method, body: JSON.stringify(body)});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Проверьте данные и повторите попытку');
  return data;
}

export function ModuleBuilder({ company, contracts = [], API, sendJson, onReload }) {
  const [catalog, setCatalog] = useState(null);
  const [draft, setDraft] = useState({});
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [contract, setContract] = useState('');
  const [review, setReview] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const id = company.companyId;
  useEffect(() => {
    let active = true;
    setCatalog(null);
    fetch(API + '/system/companies/' + id + '/module-catalog', {cache:'no-store'})
      .then(async response => {
        const data = await response.json();
        if (!response.ok || data.companyId !== id || !Array.isArray(data.products)) throw new Error();
        if (active) setCatalog(data);
      }).catch(() => { if (active) setCatalog(false); });
    return () => { active = false; };
  }, [API, id, revision]);

  const availableContracts = contracts.filter(row => String(row.company_id) === String(id)
    && String(row.platform_account_id) === String(company.platformAccountId));
  const lines = (catalog?.products || []).filter(p => draft[p.code] && !p.unavailable).map(p => {
    const d = draft[p.code];
    return {code:p.code, name:p.name, quantity:Number(d.quantity), price:p.calendarMonths ? 100*Number(p.monthlyFee)*calendarMonths(start,end) : cents(d.price), maximum:p.maximum};
  });
  const total = lines.reduce((sum, line) => sum + line.quantity * line.price, 0);
  const ready = start && end && start <= end && lines.length > 0 && total <= 9999999999
    && lines.every(l => Number.isInteger(l.quantity) && l.quantity > 0 && l.quantity <= l.maximum && l.price > 0)
    && (!contract || availableContracts.some(item => String(item.id) === contract));
  const submit = async () => {
    if (!ready || busy || !review) return;
    setBusy(true);
    setError('');
    try {
      const result = await command(sendJson, '/system/billing-documents', {
        companyId:id, clientContractId:contract ? Number(contract) : null, status:'issued', documentType:'invoice',
        amount:(total/100).toFixed(2), periodStart:start, periodEnd:end,
        moduleLines:lines.map(({code, quantity, price}) => ({code, quantity, price:(price/100).toFixed(2)})),
      });
      setNotice('Счёт ' + result.document.number + ' выставлен. PDF и подтверждение поступления доступны в «Платежах».');
      setReview(false);
      setDraft({});
      setRevision(v => v+1);
      await onReload?.();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  const statuses = {pending:'Ожидает оплаты', scheduled:'Оплачено заранее', expired:'Период завершён', paid:'Период оплачен'};
  return <section className="module-sales" aria-label="Платные подключения">
    <h3>Услуги для {company.companyName} · ID {id}</h3>
    {notice && <p role="status">{notice}</p>}
    {catalog === null && <p>Проверяем условия…</p>}
    {catalog === false && <button onClick={() => setRevision(v => v+1)}>Не удалось загрузить услуги. Повторить</button>}
    {catalog && <>
      {catalog.invoices.map(row => <div className="module-line" key={row.id}>
        <b>{row.number} · {statuses[row.state]}</b>
        <div>{row.lines.map(line => line.name + ' × ' + line.quantity).join(', ')}</div>
        <small>{row.start} — {row.finish} · {formatRub(row.amount)}</small>
      </div>)}
      <p>Цена за единицу на весь выбранный период. Основной тариф оплачивается отдельно. Автосписаний нет.</p>
      {!review ? <>
        {catalog.products.map(p => {
          const d = draft[p.code];
          const update = patch => setDraft({...draft, [p.code]:{...d,...patch}});
          return <div className="module-line" key={p.code}>
            <label><input type="checkbox" checked={Boolean(d)} disabled={Boolean(p.unavailable)}
              onChange={event => setDraft({...draft, [p.code]:event.target.checked ? {quantity:1, price:''} : null})}/>
              {p.name}</label>
            {p.unavailable && <small>{p.unavailable}</small>}
            {d && <div className="module-fields">
              {p.maximum > 1 && <label>Количество · {p.unit}<input type="number" min="1" max={p.maximum} value={d.quantity}
                onChange={event => update({quantity:event.target.value})}/></label>}
              {p.calendarMonths ? <p>{formatRub(p.monthlyFee)} / месяц · {p.vatLabel}. Выберите 1–12 полных календарных месяцев.
                {calendarMonths(start,end)>0 && <> За период: {formatRub(p.monthlyFee*calendarMonths(start,end))}.</>}
                 После оплаты подключение действует в оплаченный период; согласие директора на ИИ отдельно.</p>
              : <label>Цена за единицу, ₽<input inputMode="decimal" placeholder="0,00" value={d.price}
                onChange={event => update({price:event.target.value})}/></label>}
            </div>}
          </div>;
        })}
        <div className="module-fields">
          <label>Начало периода<input type="date" value={start} onChange={e => setStart(e.target.value)}/></label>
          <label>Конец включительно<input type="date" value={end} min={start} onChange={e => setEnd(e.target.value)}/></label>
          <label>Договор услуги<select value={contract} onChange={e => setContract(e.target.value)}>
            <option value="">Без привязки</option>
            {availableContracts.map(c => <option key={c.id} value={c.id}>{c.number}</option>)}
          </select></label>
        </div>
        {lines.length > 0 && !ready && <p>Проверьте даты, целое количество и цену с точностью до копейки.</p>}
      </> : <>
        <p>ИНН {company.inn || 'не указан'} · {start} — {end} · {availableContracts.find(c=>String(c.id)===contract)?.number || 'Без договора'}</p>
        {lines.map(line => <p key={line.code}>{line.name} · {line.quantity} × {formatRub(line.price/100)} = {formatRub(line.quantity * line.price/100)}</p>)}
        <p>После подтверждения счёт увидит клиент. Доступ начнётся в оплаченный период после зачисления денег.</p>
        <button disabled={busy} onClick={() => {setError(''); setReview(false);}}>Изменить</button>
      </>}
      <p><b>За дополнения · {formatRub(total/100)}</b></p>
      {error && <p role="alert">{error}</p>}
      {review ? <button className="module-submit" disabled={busy || !ready} onClick={submit}>Выставить счёт</button>
        : <button className="module-submit" disabled={!ready} onClick={() => {setReview(true);setNotice('');}}>Проверить счёт</button>}
    </>}
  </section>;
}

export function ModuleReceipt({ doc, sendJson, reload }) {
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState('');
  const [requestId, setRequestId] = useState('');
  const apply = async () => {
    if (busy || !confirm) return;
    setBusy(true);
    setError('');
    try {
      if (confirm === 'pay') {
        const key = requestId || crypto.randomUUID();
        setRequestId(key);
        await command(sendJson, '/system/payments', {companyId:doc.company_id, clientContractId:doc.client_contract_id,
          invoiceNumber:doc.number, paymentDate:date, amount:doc.amount, method:'transfer', requestId:key});
      } else {
        await command(sendJson, '/system/billing-documents/' + doc.id, {status:'cancelled'}, 'PUT');
      }
      setConfirm('');
      await reload();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return <div className="module-sales">
    {doc.module_lines.map(line => <div key={line.code}>{line.name} · {line.quantity} × {formatRub(line.price)}</div>)}
    {doc.module_payment_id ? <b>Услуги оплачены · платёж №{doc.module_payment_id}</b> :
      doc.status !== 'cancelled' && <>
        {!confirm ? <>
          <button onClick={() => setConfirm('pay')}>Отметить поступление по счёту</button>
          <button onClick={() => setConfirm('cancel')}>Аннулировать счёт</button>
        </> : <>
          <p>{doc.company_name} · ID {doc.company_id} · {doc.number} · {formatRub(doc.amount)}</p>
          {confirm === 'pay' ? <>
            <p>Сверьте поступление по выписке. Будут подключены только указанные услуги. Срок тарифа не изменится.</p>
            <label>Дата поступления<input type="date" value={date} onChange={e => setDate(e.target.value)} disabled={busy || !!requestId}/></label>
          </> : <p>Клиент не получит услуги по этому счёту. Повторно открыть его нельзя.</p>}
          <button disabled={busy} onClick={() => {setConfirm('');setError('');setRequestId('');}}>Назад</button>
          <button className="module-submit" disabled={busy || (confirm === 'pay' && !date)} onClick={apply}>
            {confirm === 'pay' ? 'Деньги поступили полностью' : 'Подтвердить аннулирование'}
          </button>
        </>}
        {error && <p role="alert">{error}</p>}
      </>}
  </div>;
}
