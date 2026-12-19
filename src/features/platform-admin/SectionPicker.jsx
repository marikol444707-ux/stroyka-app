import { useEffect, useState } from 'react';
import './SectionPicker.css';

// The catalogue describes topics for discussion, never permissions. Only codes
// backed by the exact company's live billing response can be offered separately.
const sections = [
  ['extra_projects','Проекты','Дополнительные активные объекты','Архивные объекты не занимают активный лимит.'],
  ['extra_users','Пользователи','Дополнительные места сотрудников','Роли и доступ к объектам назначаются отдельно.'],
  ['jev_procurement','Поиск заказов JEV','Поиск по площадкам и ключевым словам','Проверьте регион, источники и условия поиска.'],
  ['overview','Главная','Сводка по группе компаний и отчёты по расписанию'],
  ['tasks','Поручения','Повторяющиеся задания, напоминания и маршруты согласования'],
  ['estimates','Сметы','Импорт ГрандСметы, сравнение версий и сверка цен'],
  ['supply','Снабжение','Запрос и сравнение КП, контроль отгрузки'],
  ['stock','Склад','Склады компании, партии, инструмент и инвентаризация'],
  ['journal','Погода и ЖПР','Автопогода и подготовка комплекта журналов'],
  ['acts','Исполнительная документация','Подготовка АОСР и контроль согласований','Порядок согласования и доступ заказчика сохраняются.'],
  ['ks','КС-2 и КС-3','Объединение подтверждённых актов и сверка оплат по КС-3'],
  ['finance','Бухгалтерия и расходы','Платёжный календарь, подотчёт и сверка'],
  ['staff','Персонал и бригады','Наряды, табели и расчёт выплат','Просмотр персональных данных требует отдельных прав.'],
  ['crm','CRM и сайт','Воронка продаж, заявки с сайта и отчёты по источникам'],
  ['analytics','Аналитика','Сравнение объектов и план-факт','Финансовые показатели зависят от прав сотрудника.'],
  ['partners','Кабинеты контрагентов','Массовые запросы, сверка и контроль сроков'],
  ['ai','ИИ и распознавание','Страницы OCR и проверки коммерческих предложений','Для использования ИИ требуется согласие директора.'],
  ['audit','Журнал и настройки','Расширенная аналитика, интеграции и API'],
  ['storage','Хранение и уведомления','Дополнительное место для файлов и каналы оповещения'],
];
const stateLabels = {paid:'Оплачено',scheduled:'Оплачено заранее',pending:'Ждём оплату',expired:'Срок истёк'};
const filters = [['all','Все'],['available','К заказу'],['connected','Подключено'],['scheduled','Оплачено заранее'],['pending','Ждём оплату'],['discuss','Обсудить']];
const showDate = value => value.split('-').reverse().join('.');

function sectionInfo([code,name,description,note], catalog, company) {
  const product = catalog?.products.find(p => p.code === code);
  const periods = (catalog?.invoices || []).filter(invoice => invoice.lines.some(line => line.code === code));
  const legacy = code === 'jev_procurement' && company.enabled && !company.invoiceManaged;
  const paused = code === 'jev_procurement' && company.invoiceManaged && !company.enabled;
  const registered = Boolean(product);
  const paid = periods.some(p=>p.state === 'paid');
  const connected = legacy || paid;
  const pending = periods.some(p=>p.state === 'pending');
  const future = periods.some(p=>p.state === 'scheduled');
  const available = registered && !product.unavailable && company.companyActive && !legacy && !pending && !connected && !future;
  let label = 'Обсудить';
  if (legacy) label = 'JEV без ограничения срока';
  else if (paid) label = paused ? 'Оплачено · поиск на паузе' : 'Оплачено на текущий период';
  else if (future) label = 'Оплачено заранее';
  else if (pending) label = 'Ждём оплату';
  else if (product?.unavailable) label = product.unavailable;
  else if (available) label = 'Можно заказать';
  if (!company.companyActive && registered) label = 'Компания отключена';
  return {code,name,description,note,label,periods,available,pending,scheduled:future,connected:company.companyActive && connected && !paused,
    discuss:!registered && !legacy};
}

function Panel({ company, API }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState([]);
  const [catalog, setCatalog] = useState(null);
  const [revision, setRevision] = useState(0);
  const [copyState, setCopyState] = useState('');
  const id = company.companyId;
  const hasBilling = typeof company.invoiceManaged === 'boolean';
  useEffect(()=>{
    if (!hasBilling) return;
    let active = true;
    setCatalog(null);
    fetch(API+'/system/companies/'+id+'/module-catalog',{cache:'no-store'}).then(async res=>{
      const data = await res.json();
      if (!res.ok || data.companyId !== id || !Array.isArray(data.products) || !Array.isArray(data.invoices)
        || !data.products.every(p=>p && typeof p.code === 'string')
        || !data.invoices.every(i=>i && Array.isArray(i.lines) && i.lines.every(l=>l && typeof l.code === 'string')
          && Object.hasOwn(stateLabels,i.state) && typeof i.start === 'string' && typeof i.finish === 'string')) {
        throw new Error();
      }
      if (active) setCatalog(data);
    }).catch(()=>{if (active) setCatalog(false);});
    return ()=>{active = false;};
  },[id, company, API, hasBilling, revision]);
  const all = sections.map(item=>sectionInfo(item,catalog || null,company));
  const search = query.trim().toLowerCase();
  const visible = all.filter(s => (filter === 'all' || s[filter]) &&
    (s.name+' '+s.description).toLowerCase().includes(search));
  const chosen = all.filter(s=>selected.includes(s.code));
  const summary = ['Для обсуждения с '+company.companyName+' · ИНН '+(company.inn || 'не указан'),
    ...chosen.map(s=>'• '+s.name+' — '+s.description),
    'Состав, сроки и стоимость требуют согласования.'].join('\n');
  const copy = async () => {
    try { await navigator.clipboard.writeText(summary); setCopyState('Список скопирован'); }
    catch { setCopyState('Выделите и скопируйте список вручную'); }
  };
  if (hasBilling && !catalog) return catalog === null ? <p>Сверяем подключения…</p> :
    <button type="button" onClick={()=>setRevision(v=>v+1)}>Не удалось сверить услуги. Повторить</button>;
  return <div className="section-picker-body">
    <p>Выберите темы для разговора с клиентом. При закрытии подбора список очистится. Выбор не меняет доступ и не создаёт счёт.</p>
    {hasBilling ? <p>Для заказа или продления откройте «Услуги и счета» этой организации. Даты указаны включительно.</p>
      : <p>Счета за отдельные услуги пока недоступны. Можно подготовить список для обсуждения.</p>}
    <label>Найти раздел или функцию<input type="search" value={query} placeholder="Например, АОСР или склад"
      onChange={event=>setQuery(event.target.value)}/></label>
    <div className="section-filters" role="group" aria-label="Статус подключения">
      {filters.map(([key,title])=><button type="button" key={key} aria-pressed={key===filter} onClick={()=>setFilter(key)}>
        {title} · {key==='all' ? all.length : all.filter(s=>s[key]).length}</button>)}
    </div>
    {chosen.length > 0 && <section aria-label="Список для обсуждения">
      <textarea readOnly aria-label="Выбранные темы" rows={Math.min(chosen.length+3,8)} value={summary}/>
      <button type="button" onClick={copy}>Скопировать список ({chosen.length})</button>
      <button type="button" onClick={()=>{setSelected([]);setCopyState('');}}>Очистить выбор</button>
      {copyState && <span role="status">{copyState}</span>}
    </section>}
    {!visible.length && <p>Ничего не найдено. <button type="button" onClick={()=>{setFilter('all');setQuery('');}}>Сбросить фильтры</button></p>}
    <div className="section-results">{visible.map(s=><div key={s.code} className="section-entry">
      <label><input type="checkbox" checked={selected.includes(s.code)} onChange={event=>{
        setSelected(event.target.checked ? [...selected,s.code] : selected.filter(code=>code!==s.code));
        setCopyState('');
      }}/>{s.name}</label>
      <span className={s.available ? 'section-ready' : ''}>{s.label}</span>
      <p>{s.description}</p>
      {s.note && <small>{s.note}</small>}
      {s.periods.map(row=><small key={row.id}>
        {row.number} · {stateLabels[row.state] || 'Проверьте статус'} · {showDate(row.start)} — {showDate(row.finish)}
        {' · '}{row.lines.find(line=>line.code===s.code).quantity} ед.
      </small>)}
    </div>)}</div>
  </div>;
}

export default function SectionPicker({company, API=''}) {
  const [open, setOpen] = useState(false);
  if (company.companyId===1 || company.isPlatformOwner || company.isDemo || !company.platformAccountId) return null;
  return <div className="section-picker">
    <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>
      {open ? 'Свернуть подбор' : 'Подобрать услуги по разделам'}
    </button>
    {open && <Panel key={company.companyId+':'+company.platformAccountId} company={company} API={API}/>}
  </div>;
}
