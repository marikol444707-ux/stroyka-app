import { useEffect, useRef, useState } from 'react';
import { formatRub } from '../../utils/formatMoney';
import './CompanyPlans.css';

const showDate = value => value ? value.split('-').reverse().join('.') : 'не задана';
const planLabel = (id, tariffs) => tariffs.find(item => item.id === id)?.name || id;
const toMonth = () => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0');
};
const moneyText = value => String(value).trim().replace(',', '.');

function Capacity({ name, value, change }) {
  return <div>
    <label>{name}<input type="number" min="1" step="1" required disabled={value === null}
      value={value ?? ''} onChange={e => change(e.target.value)}/></label>
    <label className="plan-check"><input type="checkbox" checked={value === null}
      onChange={e => change(e.target.checked ? null : '')}/>Без ограничения</label>
  </div>;
}

function Terms({ company, pricing, tariffs, sendJson, reload, draftInvoice }) {
  const initial = {...pricing, plan:company.plan, trialDays:0, maxUsers:company.maxUsers > 0 ? company.maxUsers : null,
    maxProjects:company.maxProjects > 0 ? company.maxProjects : null};
  const [draft, setDraft] = useState(initial);
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef(null);
  useEffect(() => {
    if (quote) heading.current?.focus();
  }, [quote]);
  const demo = draft.plan === 'demo';
  const update = patch => { setDraft({...draft, ...patch}); setError(''); };
  const choose = id => {
    const template = tariffs.find(t => t.id === id);
    if (!template) return;
    update(id === company.plan ? initial : {plan:id, price:String(template.monthlyFee), discount:'0',
      maxProjects:template.maxProjects ?? null, maxUsers:template.maxUsers ?? null, trialDays:0});
  };
  const run = async apply => {
    if (busy || (apply && (!quote || quote.blocked))) return;
    setBusy(true);
    setError('');
    const terms = {plan:draft.plan, price:moneyText(draft.price), discount:moneyText(draft.discount),
      maxUsers:draft.maxUsers === null ? null : Number(draft.maxUsers),
      maxProjects:draft.maxProjects === null ? null : Number(draft.maxProjects), trialDays:Number(draft.trialDays)};
    try {
      const path = '/system/tariffs/' + company.companyId + (apply ? '' : '/preview');
      const response = await sendJson(path, {method:apply ? 'PUT' : 'POST',
        body:JSON.stringify({accountId:company.accountId, terms, ...(apply ? {confirmation:quote} : {})})});
      const payload = await response.json();
      if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Проверьте данные.');
      const target = apply ? payload.current : payload.after;
      if (target?.companyId !== company.companyId || target.accountId !== company.accountId) {
        throw new Error('Не удалось сверить организацию. Обновите страницу.');
      }
      if (apply) await reload(target);
      else setQuote(payload);
    } catch (err) {
      setError(err.message || 'Не удалось получить ответ. Проверьте условия компании перед повтором.');
      setQuote(null);
    } finally { setBusy(false); }
  };
  const annualTemplate = quote && tariffs.find(t => t.id===quote.after.plan && t.annualFee>0 && Number(quote.after.monthlyFee)===t.monthlyFee);
  const comparison = quote && [
    ['Тариф',c => planLabel(c.plan, tariffs)],
    ['Цена в месяц',c => formatRub(c.monthlyFee)],
    ['Объекты · занято '+quote.usage.maxProjects,c => c.maxProjects > 0 ? c.maxProjects : 'Без лимита'],
    ['Пользователи с входом · занято '+quote.usage.maxUsers,c => c.maxUsers > 0 ? c.maxUsers : 'Без лимита'],
    ...(quote.before.plan === 'demo' ? [['Демо до',c => c.plan === 'demo' ? showDate(c.trialUntil) : '—']] : []),
  ];
  return <div className="plan-edit">
    {!quote ? <form onSubmit={e => { e.preventDefault(); run(false); }}>
      <fieldset disabled={busy}>
        <legend>Настроить условия</legend>
        <label>Тариф компании<select value={draft.plan} onChange={e => choose(e.target.value)}>
          {tariffs.filter(t => (!t.retired || t.id===company.plan) && (company.plan === 'demo' || t.id !== 'demo')).map(t =>
            <option key={t.id} value={t.id}>{t.name} · {formatRub(t.monthlyFee)}/мес.</option>)}
        </select></label>
        {demo ? <div>
          <label>Добавить дней демо<input required type="number" min="0" max="3650" step="1" value={draft.trialDays}
            onChange={e => update({trialDays:e.target.value})}/></label>
          <div className="plan-actions">{[7,14,30].map(n => <button type="button" key={n}
            aria-pressed={Number(draft.trialDays) === n} onClick={() => update({trialDays:n})}>+{n} дн.</button>)}</div>
          <small>Дни прибавятся к действующему сроку. Если он истёк, отсчёт начнётся сегодня.</small>
        </div> : <div className="plan-pair">
          <label>Цена до скидки, ₽/мес.<input inputMode="decimal" required value={draft.price}
            onChange={e => update({price:e.target.value})}/></label>
          <label>Скидка, %<input inputMode="decimal" required value={draft.discount}
            onChange={e => update({discount:e.target.value})}/></label>
        </div>}
        <div className="plan-pair">
          <Capacity name="Лимит объектов" value={draft.maxProjects} change={maxProjects=>update({maxProjects})}/>
          <Capacity name="Лимит сотрудников" value={draft.maxUsers} change={maxUsers=>update({maxUsers})}/>
        </div>
        <small>Указаны базовые лимиты. Лимит включает только активные учётные записи с входом. Оплаченные дополнения учитываются отдельно.</small>
        <button className="plan-primary" type="submit">{busy ? 'Сверяем…' : 'Сравнить условия'}</button>
      </fieldset>
    </form> : <div>
      <h3 tabIndex={-1} ref={heading}>Проверьте изменения · {quote.before.companyName}</h3>
      <table><thead><tr><th>Условия</th><th>Сейчас</th><th>После</th></tr></thead>
        <tbody>{comparison.map(([name,read]) => <tr key={name}><th>{name}</th>
          <td>{read(quote.before)}</td><td>{read(quote.after)}</td></tr>)}</tbody>
      </table>
      {!demo && <p>Цена до скидки {formatRub(quote.price)}. Скидка {Number(quote.discount).toLocaleString('ru-RU')}% · экономия {formatRub(quote.savings)} в месяц.</p>}
      <p>Изменения коснутся только этой компании. Оплаченный срок, договоры и выставленные счета сохранятся. Списаний нет.</p>
      {quote.blocked && <p role="alert">{quote.blocked}</p>}
      <div className="plan-actions">
        <button disabled={busy} onClick={() => setQuote(null)}>Изменить</button>
        {!quote.blocked && <button className="plan-primary" disabled={busy} onClick={() => run(true)}>
          {busy ? 'Сохраняем…' : 'Применить к компании №' + company.companyId}</button>}
        {!demo && <button disabled={busy} onClick={() => draftInvoice(quote)}>Подготовить счёт на месяц</button>}
        {annualTemplate && <button disabled={busy} onClick={() => draftInvoice(quote,12)}>Подготовить счёт на год · {formatRub(annualTemplate.annualFee)}</button>}
        {!demo && <small>Откроется черновик счёта. Он не изменит тариф и не отправится клиенту автоматически.</small>}
      </div>
    </div>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

function CompanySheet({ company, API, tariffs, canEdit, sendJson, onReload, draftInvoice }) {
  const [month, setMonth] = useState(toMonth);
  const [report, setReport] = useState(null);
  const [current, setCurrent] = useState(null);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    setReport(null);
    if (!month) return;
    fetch(API + '/system/tariffs/'+company.id+'/receipts?month='+encodeURIComponent(month), {cache:'no-store'})
      .then(async response => {
        const data = await response.json();
        if (!response.ok || data.companyId !== company.id || data.current?.companyId !== company.id
          || data.current.accountId !== company.platform_account_id || data.month !== month || !Array.isArray(data.rows)) {
          throw new Error();
        }
        if (active) {
          setReport(data);
          setCurrent(prev => prev || data);
        }
      }).catch(() => { if (active) setReport(false); });
    return () => { active = false; };
  }, [company.id, company.platform_account_id, API, month, revision]);
  const reload = async target => {
    setNotice('Сохранено для компании №'+target.companyId+' · '+planLabel(target.plan, tariffs)+' · '+
      (target.plan === 'demo' ? 'до '+showDate(target.trialUntil) : formatRub(target.monthlyFee)+'/мес.'));
    if (!month) setMonth(toMonth());
    setCurrent(null);
    setRevision(n=>n+1);
    await onReload();
  };
  return <>
    {notice && <p role="status">{notice}</p>}
    {current && <p><b>{current.current.companyName} · ИНН {current.current.inn || 'не указан'} · ID {company.id}</b>
      <br/>{planLabel(current.current.plan,tariffs)} · {current.current.plan === 'demo'
        ? 'Демо до '+showDate(current.current.trialUntil) : formatRub(current.current.monthlyFee)+'/мес. · '+(current.current.paidUntil ? 'Оплачено до '+showDate(current.current.paidUntil) : 'Дата окончания оплаты не задана')}</p>}
    <div className="plan-columns">
      {current && canEdit && <Terms company={current.current} pricing={current.pricing} tariffs={tariffs}
        sendJson={sendJson} reload={reload} draftInvoice={draftInvoice}/>}
      <section className="plan-report">
        <h3>Поступления за месяц</h3>
        <label>Месяц оплаты<input type="month" required value={month} onChange={e => {setReport(null);setMonth(e.target.value);}}/></label>
        {!month ? <p>Выберите месяц</p> : report === false
          ? <button onClick={() => setRevision(n=>n+1)}>Не удалось сверить данные. Повторить</button>
          : !report ? <p>Загружаем…</p> : <>
            <strong>{formatRub(report.total)}</strong>
            <p>Подтверждённых платежей · {report.count}</p>
            {report.rows.map(row => <div className="plan-row" key={row.name}><span>{row.name}</span><b>{formatRub(row.amount)}</b></div>)}
            <small>По дате поступления. Счета без оплаты сюда не входят.</small>
            {!report.services && <p>Разбивка по услугам появится после обновления модуля счетов.</p>}
          </>}
      </section>
    </div>
  </>;
}

export default function CompanyPlans({ companies, selected, select, ...props }) {
  const eligible = companies.filter(c => c.id !== 1 && !c.is_demo && c.platform_account_id);
  const company = eligible.find(c => c.id === selected);
  return <section className="company-plans" aria-label="Индивидуальные условия">
    <h2>{props.canEdit ? 'Индивидуальный тариф и поступления' : 'Поступления компании'}</h2>
    <label>Организация<select value={company?.id || ''} onChange={e=>select(Number(e.target.value))}>
      <option value="">Выберите компанию</option>
      {eligible.map(c=><option key={c.id} value={c.id}>{c.name} · ИНН {c.inn || '—'} · ID {c.id}</option>)}
    </select></label>
    {company && <CompanySheet key={company.id+':'+company.platform_account_id} company={company} {...props}/>}
  </section>;
}
