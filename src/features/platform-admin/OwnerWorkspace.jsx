import { useEffect, useState } from 'react';
import { formatRub } from '../../utils/formatMoney';

const groups = [
  ['Управление', ['dashboard', 'usage', 'system']],
  ['Клиенты и продажи', ['companies', 'clientUsers', 'demos', 'followups', 'marketing']],
  ['Продукты и деньги', ['tariffs', 'features', 'payments']],
  ['Помощь', ['support', 'dataSupport']],
  ['Контроль', ['team', 'audit', 'pdIncident']],
];

export function OwnerNavigation({ tabs, tab, select }) {
  const [expanded, setExpanded] = useState(false);
  const current = tabs.find(item => item.id === tab);
  return <nav aria-label="Разделы кабинета платформы" className="owner-navigation">
    <button className="owner-toggle" aria-expanded={expanded} aria-controls="owner-menu"
      onClick={() => setExpanded(!expanded)}>
      <span>{current?.label || 'Разделы'}</span><b>{expanded ? 'Закрыть ×' : 'Все разделы ▾'}</b>
    </button>
    <div className="owner-groups" id="owner-menu" data-expanded={expanded}>
      {groups.map(([title, ids]) => {
        const items = ids.map(id => tabs.find(t => t.id === id)).filter(Boolean);
        return items.length > 0 && <div key={title} role="group" aria-label={title}>
          <strong>{title}</strong>
          {items.map(t => <button key={t.id} type="button" aria-pressed={tab === t.id}
            onClick={() => { setExpanded(false); select(t.id); }}>{t.label}</button>)}
        </div>;
      })}
    </div>
  </nav>;
}

export function CompanyFinder({ companies, selectedId, choose, tariffById, jev, actions }) {
  const [query, setQuery] = useState('');
  const text = query.trim().toLowerCase();
  const matches = text ? companies.filter(c => [c.name, c.short_name, c.inn, c.platform_account_name]
    .some(value => String(value || '').toLowerCase().includes(text)) || String(c.id) === text) : [];
  const c = companies.find(row => row.id === selectedId);
  const feature = jev?.find(item => String(item.companyId) === String(selectedId));
  const tariff = tariffById[c?.plan];
  const commercial = c && Number(c.id) !== 1 && !c.is_demo;
  return <section className="owner-finder" aria-label="Быстрый поиск клиента">
    <label>Найти клиента
      <input type="search" value={query} placeholder="Название, ИНН, группа или ID"
        onChange={event => { setQuery(event.target.value); choose(null); }} />
    </label>
    {text && <div className="owner-matches">
      <small role="status">{matches.length ? 'Найдено организаций · ' + matches.length : 'Компании не найдены'}</small>
      {matches.map(item => <button key={item.id} onClick={() => { choose(item.id); setQuery(''); }}>
        <b>{item.name}</b> · ИНН {item.inn || 'не указан'} · ID {item.id}
        <small>{item.platform_account_name}</small>
      </button>)}
    </div>}
    {c && <div className="owner-summary">
      <div className="owner-actions"><b>{c.name} · ID {c.id}</b>
        <button onClick={() => choose(null)}>Закрыть карточку</button></div>
      <small>{c.platform_account_name || 'Без группы'} · ИНН {c.inn || 'не указан'}</small>
      <dl>
        <div><dt>Тариф</dt><dd>{tariff?.name || c.plan || 'Не задан'}</dd>
          {commercial && actions.invoice && c.monthly_fee != null && <small>{formatRub(c.monthly_fee)} в месяц</small>}</div>
        <div><dt>Доступ</dt><dd>{c.active === false ? 'Отключена' : c.billing_state?.label || 'Уточнить'}</dd>
          <small>{c.plan === 'demo' ? c.trial_until : c.plan_expires_at}</small></div>
        <div><dt>Пользователи</dt><dd>{c.users_active_count ?? '—'} активных</dd>
          <small>Базовый лимит · {c.max_users || 'без ограничений'}</small></div>
        {actions.features && <div><dt>Поиск заказов JEV</dt><dd>{!feature ? 'Нет сведений' : (feature.available ?? feature.enabled) ? 'Включён' : 'Отключён'}</dd>
          {commercial && feature?.invoiceManaged && <small>По сроку оплаты услуги</small>}
          {commercial && !feature?.invoiceManaged && feature?.enabled && <small>{formatRub(feature.monthlyFee)} в месяц</small>}</div>}
      </dl>
      <div className="owner-actions">
        <button onClick={() => actions.directory(c)}>Открыть карточку компании</button>
        {actions.features && <button onClick={() => actions.features(c)}>Управлять подключениями</button>}
        {commercial && actions.invoice && <button onClick={() => actions.invoice(c)}>Счёт за тариф</button>}
        {actions.people && <button onClick={() => actions.people(c)}>Сотрудники</button>}
        {actions.task && <button onClick={() => actions.task(c)}>Назначить задачу</button>}
        <button onClick={() => actions.history(c)}>История действий</button>
      </div>
    </div>}
  </section>;
}

export function ServiceHealth({ API }) {
  const [revision, setRevision] = useState(0);
  const [health, setHealth] = useState(null);
  useEffect(() => {
    const abort = new AbortController();
    let live = true;
    const timeout = setTimeout(() => abort.abort(), 10000);
    fetch(API + '/health', {cache:'no-store', signal:abort.signal}).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    }).then(data => {
      if (live) setHealth(data?.service === 'stroyka-backend' ? data : false);
    }).catch(() => { if (live) setHealth(false); }).finally(() => clearTimeout(timeout));
    return () => { live = false; clearTimeout(timeout); abort.abort(); };
  }, [API, revision]);
  return <section className="owner-finder" aria-label="Состояние сервиса">
    <div className="owner-actions"><b role="status">{health === null ? 'Проверяем связь…' : !health ?
      'Не удалось проверить сервис' : health.ok && health.db?.ok ? 'Сервис и база доступны' : 'Сервис работает с ограничениями'}</b>
      <button disabled={health === null} onClick={() => { setHealth(null); setRevision(revision+1); }}>Проверить ещё раз</button></div>
    {health && <dl>
      <div><dt>Установленная версия</dt><dd>{health.version || 'Не определена'}</dd></div>
      <div><dt>Ответ базы данных</dt><dd>{health.db?.ok ? (health.db.latencyMs ?? '—') + ' мс' : 'Нет ответа'}</dd></div>
      <div><dt>Время проверки</dt><dd>{health.time ? new Date(health.time).toLocaleString('ru-RU') : '—'}</dd></div>
    </dl>}
  </section>;
}
