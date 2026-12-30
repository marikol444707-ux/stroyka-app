import React, {useCallback, useEffect, useRef, useState} from 'react';

const money = n => n.toLocaleString('ru-RU') + ' ₽';
const titles = {project:'Объект', estimate:'Смета', request:'Заявка', stock:'Склад', act:'Акт', expense:'Финансы'};

function Record({kind, data}) {
  switch (kind) {
    case 'project':
      return <p>{data.client} · Готовность {data.progress}% · Бюджет {money(data.budget)} · Срок {data.deadline.split('-').reverse().join('.')}</p>;
    case 'estimate':
      return <><ul>{data.items.map(item => <li key={item.name}>{item.name} · {item.quantity} {data.unit} × {money(item.price)} = {money(item.amount)}</li>)}</ul>
        <b>Итого {money(data.total)}</b></>;
    case 'request':
      return <p>№ {data.number} · {data.name}, {data.quantity} {data.unit} · {data.status}</p>;
    case 'stock':
      return <p>{data.operation} по заявке {data.request} · {data.name}, {data.quantity} {data.unit} на {money(data.amount)}</p>;
    case 'act':
      return <p>№ {data.number} · {data.name}, {data.quantity} {data.unit} на {money(data.amount)}</p>;
    default:
      return <p>Расход по заявке {data.request} · {data.name} · {money(data.amount)} · {data.date.split('-').reverse().join('.')}</p>;
  }
}

function Training({API, companyId}) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [kind, setKind] = useState('project');
  const pending = useRef(null);

  const load = useCallback(async method => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(false);
    try {
      const response = await fetch(API + '/projects/demo/training', {
        method, signal:controller.signal, cache:'no-store',
        headers:{'X-Company-Id':String(companyId), 'X-Company-Mode':'company'},
      });
      if (!response.ok) throw new Error();
      const next = await response.json();
      if (next.companyId !== companyId || !next.records) throw new Error();
      if (!controller.signal.aborted) {
        setKind('project');
        setState(next);
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }, [API, companyId]);

  useEffect(() => {
    load('GET');
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [load]);

  if (!error && !state?.available) return null;
  const records = state?.records;
  return <section aria-label="Учебный проект" style={{margin:'12px 0',overflowWrap:'anywhere'}}>
    {error && <p role="alert">Не удалось обновить учебный проект. <button type="button" disabled={busy} onClick={()=>load('GET')}>Проверить снова</button></p>}
    {records?.project ? <>
      <strong>Демо · {records.project.name}</strong>
      <p>Учебные записи не входят в рабочие отчёты и остатки.</p>
      <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
        {Object.entries(titles).map(([key, title])=><button key={key} type="button" aria-pressed={kind===key}
          onClick={()=>setKind(key)}>{title}</button>)}
      </div>
      <div aria-live="polite"><Record kind={kind} data={records[kind]}/></div>
      <button type="button" disabled={busy} onClick={()=>load('DELETE')}>Очистить демо-данные</button>
    </> : state?.available && <>
      <p>Посмотрите путь от сметы до оплаты на учебном объекте. Рабочие данные не изменятся.</p>
      <button type="button" disabled={busy} onClick={()=>load('POST')}>Создать демо-проект</button>
    </>}
  </section>;
}

export default function CompanyTraining({user, companyContext: ctx, API=''}) {
  const company = ctx?.selectedCompany;
  const id = Number(ctx?.selectedCompanyId);
  if (!user?.id || user.supportDataSession || ctx?.mode !== 'company' || ctx.loading || ctx.error
      || !Number.isSafeInteger(id) || id <= 0 || Number(company?.companyId) !== id
      || company.role !== 'директор' || company.active === false || company.companyActive === false
      || company.readOnly || ctx.readOnly) return null;
  return <Training key={[user.id,id,API].join(':')} companyId={id} API={API}/>;
}
