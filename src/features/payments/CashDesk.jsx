import React, {useCallback, useEffect, useRef, useState} from 'react';
import {formatRub} from '../../utils/formatMoney';
import {commandUuid} from '../../utils/commandUuid';
import './CashDesk.css';

const labels = {open:'Открытие',deposit:'Внесение',issue:'Выдача',return:'Возврат',close:'Закрытие',
  transfer_in:'Перевод в кассу',transfer_out:'Перевод из кассы'};
const buttons = {open:'Открыть смену',deposit:'Внести деньги',issue:'Выдать наличные',return:'Принять возврат',close:'Закрыть смену'};
const when = value => new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'});
const visible = cid => item => item.id>0 && (!item.companyId || Number(item.companyId)===cid);

async function request(url, signal, body) {
  const res = await fetch(url,{cache:'no-store',signal,...(body && {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  })});
  const data = await res.json();
  if (!res.ok) throw new Error(typeof data.detail==='string' ? data.detail : 'Проверьте данные операции');
  return data;
}

export default function CashDesk({API,companyId,role,projects=[],staff=[],refreshData}) {
  const url = API+'/accountable-payments/cash';
  const [book,setBook] = useState(null);
  const [kind,choose] = useState('deposit');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const refresh = useRef(refreshData);
  refresh.current = refreshData;
  const running = useRef(null);
  const retry = useRef(null);
  const run = useCallback(async (shift, operation)=>{
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    const {signal} = controller;
    setError('');
    setBusy(true);
    let saved = false;
    try {
      if (operation) {
        const signature = JSON.stringify(operation);
        if (retry.current?.signature!==signature) retry.current = {signature,commandId:commandUuid()};
        const result = await request(url,signal,{...operation,commandId:retry.current.commandId});
        if (!result?.id) throw new Error('Обновите журнал перед повтором');
        saved = true;
        retry.current = null;
        if (!signal.aborted) {
          setBook(null);
          choose('deposit');
          Promise.resolve().then(()=>refresh.current?.('accountable-payments',{afterWrite:true})).catch(()=>{});
        }
      }
      const data = await request(url+'?companyId='+companyId+(shift?'&shiftId='+shift:''),signal);
      if (data?.companyId!==companyId || !Array.isArray(data.events)) throw new Error('Проверьте выбранную компанию');
      if (!signal.aborted) setBook(data);
    } catch (e) {
      if (!signal.aborted) setError(saved?'Операция проведена. Обновите журнал.':e.message || 'Проверьте журнал перед повтором');
    } finally {
      if (!signal.aborted) {running.current=null;setBusy(false);}
    }
  },[companyId,url]);
  useEffect(()=>{
    run();
    return ()=>{running.current?.abort();running.current=null;};
  },[run]);
  const action = book?.activeShiftId ? kind : 'open';
  const accounts = Array.isArray(book?.accounts) ? book.accounts.filter(item=>item.id>0) : [];
  const bank = accounts.find(item=>item.kind==='bank');
  function moneyBody(values, extra) {
    return {...values,amount:String(values.amount||'').trim().replace(',','.'),companyId,
      shiftId:book.activeShiftId,revision:book.revision,moneyRevision:book.moneyRevision||0,...extra};
  }
  function submit(e) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    for (const key of ['projectId','staffId','paymentId']) if (values[key]) values[key]=Number(values[key]);
    if (action==='return') {
      if (values.received!=='on' || !values.paymentId) return;
      values.received=true;
    }
    run(null,{...values,amount:values.amount.trim().replace(',','.'),companyId,
      kind:action,shiftId:book.activeShiftId,revision:book.revision});
  }
  function submitOpening(e) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    if (!bank) return;
    run(null, moneyBody(values,{kind:'account_opening',accountId:bank.id}));
  }
  function submitTransfer(e) {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget));
    const fromAccountId = Number(values.fromAccountId);
    const toAccountId = Number(values.toAccountId);
    if (!fromAccountId || !toAccountId) return;
    run(null, moneyBody(values,{kind:'transfer',fromAccountId,toAccountId}));
  }
  function storno(transferId) {
    run(null, moneyBody({amount:'0',note:'Сторно внутреннего перевода'},
      {kind:'transfer_storno',transferId}));
  }
  return <section className="finance-desk" aria-label="Касса">
    <header><h2>Касса</h2><button type="button" disabled={busy} onClick={()=>run()}>Обновить журнал</button></header>
    {error && <p role="alert">{error}</p>}
    {book && <>
      <header><strong>Сейчас в кассе {formatRub(book.balance)}</strong>
        <span>{book.activeShiftId?'Открыта смена №'+book.activeShiftId:'Смена закрыта'}</span></header>
      {accounts.length>0 && <header>
        <strong>Общий остаток {formatRub(book.companyTotal)}</strong>
        <span>{accounts.map(item=>item.name+' '+formatRub(item.balance)).join(' · ')}</span>
      </header>}
      {role==='директор' && <p>Режим контроля. Кассовые операции проводит бухгалтер.</p>}
      {book.shifts.length>0 && <label>Журнал смены по Москве
        <select value={book.shiftId} disabled={busy} onChange={e=>run(e.target.value)}>
          {book.shifts.map(s=><option key={s.id} value={s.id}>№{s.id} · {when(s.openedAt)} · {s.closedAt?'закрыта на '+formatRub(s.closing):'открыта'}</option>)}
        </select>
      </label>}
      {role==='бухгалтер' && bank && !bank.opened &&
        <form onSubmit={submitOpening}>
          <fieldset disabled={busy}>
            <label>Начальный остаток банка, ₽
              <input name="amount" inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" required placeholder="0,00"/></label>
            <label>Основание *<input name="note" maxLength={500} required/></label>
            <button type="submit">Задать остаток банка</button>
          </fieldset>
        </form>}
      {role==='бухгалтер' && accounts.length>1 &&
        <form onSubmit={submitTransfer}>
          <fieldset disabled={busy}>
            <label>Со счёта<select name="fromAccountId" required defaultValue="">
              <option value="">Выберите счёт</option>
              {accounts.map(item=><option key={item.id} value={item.id}>{item.name} · {formatRub(item.balance)}</option>)}
            </select></label>
            <label>На счёт<select name="toAccountId" required defaultValue="">
              <option value="">Выберите счёт</option>
              {accounts.map(item=><option key={'to'+item.id} value={item.id}>{item.name} · {formatRub(item.balance)}</option>)}
            </select></label>
            <label>Сумма перевода, ₽
              <input name="amount" inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" required placeholder="0,00"/></label>
            <label>Основание *<input name="note" maxLength={500} required/></label>
            <button type="submit">Перевести между счетами</button>
          </fieldset>
        </form>}
      {role==='бухгалтер' && book.shiftId===(book.shifts[0]?.id ?? null) &&
        <form key={action+':'+book.revision} onSubmit={submit}>
          <fieldset disabled={busy}>
            {book.activeShiftId && <label>Операция<select value={kind} onChange={e=>{choose(e.target.value);setError('');}}>
              {['deposit','issue','return','close'].map(k=><option key={k} value={k}>{labels[k]}</option>)}
            </select></label>}
            {action==='issue' && <>
              <label>Назначение<select name="paymentKind"><option value="expense">Под отчёт</option><option value="salary_advance">Аванс по зарплате</option></select></label>
              <label>Объект<select name="projectId" required defaultValue=""><option value="">Выберите объект</option>
                {projects.filter(visible(companyId)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label>Получатель<select name="staffId" required defaultValue=""><option value="">Выберите сотрудника</option>
                {staff.filter(visible(companyId)).filter(p=>['прораб','мастер','снабженец','кладовщик'].includes(p.role))
                  .map(p=><option key={p.id} value={p.id}>{p.name} · {p.role} №{p.id}</option>)}</select></label>
            </>}
            {action==='return' && <label>Выдача под отчёт<select name="paymentId" required defaultValue="">
              <option value="">{book.unsettled.length?'Выберите выдачу':'Нет открытых выдач'}</option>
              {book.unsettled.map(p=><option key={p.id} value={p.id}>№{p.id} · {p.recipient} · {p.project} · до {formatRub(p.due)}</option>)}
            </select></label>}
            <label>{action==='open'||action==='close'?'Фактический остаток, ₽':'Сумма, ₽'}
              <input name="amount" inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" required placeholder="0,00"/></label>
            <label>Основание{['issue','deposit'].includes(action)?' *':''}<input name="note" maxLength={500} required={['issue','deposit'].includes(action)}/></label>
            {action==='return' && <label><input type="checkbox" name="received" required/> Наличные получены и пересчитаны</label>}
            <button type="submit">{buttons[action]}</button>
          </fieldset>
        </form>}
      {(book.transfers||[]).map(item=><article key={'t'+item.id}>
        <header><b>Внутренний перевод · {formatRub(item.amount)}</b><span>Общий остаток {formatRub(item.companyTotal)}</span></header>
        <div>{[item.fromName+' → '+item.toName, item.note, item.reversed && 'сторнирован', item.reversesId && 'сторно №'+item.reversesId].filter(Boolean).join(' · ')}</div>
        <small>{when(item.occurredAt)} · {item.actorName} · №{item.id}</small>
        {role==='бухгалтер' && !item.reversed && !item.reversesId &&
          <button type="button" disabled={busy} onClick={()=>storno(item.id)}>Сторнировать перевод</button>}
      </article>)}
      {book.events.map(e=><article key={e.id}>
        <header><b>{labels[e.kind] || e.kind} · {formatRub(e.amount)}</b><span>Остаток {formatRub(e.balance)}</span></header>
        <div>{[e.recipient,e.project,e.paymentId && 'Выдача №'+e.paymentId,e.paymentKind==='salary_advance' && 'Аванс по зарплате',e.note].filter(Boolean).join(' · ')}</div>
        <small>{when(e.occurredAt)} · {e.actorName} · №{e.id}</small>
      </article>)}
    </>}
  </section>;
}
