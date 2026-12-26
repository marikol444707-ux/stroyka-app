import { useEffect, useState } from 'react';
import { AI_LABELS, PAGE_SIZE, accountKey, billingLabel, getPortfolio, isCommercial } from './portfolio';
import { OWNER_SECTIONS } from './ownerSections';
import { formatRub } from '../../utils/formatMoney';

export function OwnerNavigation({ tabs, tab, select }) {
  const [expanded, setExpanded] = useState(false);
  const current = tabs.find(item => item.id === tab);
  return <nav aria-label="Разделы кабинета платформы" className="owner-navigation">
    <button className="owner-toggle" aria-expanded={expanded} aria-controls="owner-menu"
      onClick={() => setExpanded(!expanded)}>
      <span>{current?.label || 'Разделы'}</span><b>{expanded ? 'Закрыть ×' : 'Все разделы ▾'}</b>
    </button>
    <div className="owner-groups" id="owner-menu" data-expanded={expanded}>
      {OWNER_SECTIONS.map(([title, ids]) => {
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

// All account information is derived from the existing company registry.
// Role counters are home-company counters, not a report of effective memberships.
function ClientLifecycle({company, companies, choose, catalog, actions}) {
  const key = accountKey(company);
  if (!isCommercial(company) || key === 'unassigned') return null;
  const peers = companies.filter(c => isCommercial(c) && accountKey(c) === key);
  const plan = company.platform_account_plan;
  const tariff = catalog.find(t => t.id === plan);
  const roleCount = (rows, role) => {
    if (!rows.every(c => Array.isArray(c.users_by_role))) return 'нет сведений';
    const active = rows.reduce((sum,c) => sum + c.users_by_role
      .filter(item => item.role === role).reduce((n,item) => n + Number(item.active || 0),0),0);
    const total = rows.reduce((sum,c) => sum + c.users_by_role
      .filter(item => item.role === role).reduce((n,item) => n + Number(item.total || 0),0),0);
    return active + ' активных / ' + total + ' всего';
  };
  const status = {active:'Активен', suspended:'Приостановлен', inactive:'Неактивен'};
  return <section className="client-lifecycle" aria-label="Карточка клиентского аккаунта">
    <h3>{company.platform_account_name || 'Клиентский аккаунт'} · ID {key}</h3>
    <dl>
      <div><dt>Тариф аккаунта</dt><dd>{tariff?.name || plan || 'Нет сведений'}</dd></div>
      <div><dt>Состояние аккаунта</dt><dd>{status[company.platform_account_status] || 'Уточнить'}</dd></div>
      <div><dt>Организации клиента</dt><dd>{peers.length}</dd></div>
      <div><dt>Владельцы аккаунта</dt><dd>{roleCount(peers,'account_owner')}</dd></div>
      <div><dt>Администраторы аккаунта</dt><dd>{roleCount(peers,'account_admin')}</dd></div>
    </dl>
    <small>Роли — учётные записи по основной компании, не перечень всех назначенных полномочий.</small>
    <div className="lifecycle-companies" aria-label="Организации аккаунта">
      {peers.map(c => <button type="button" key={c.id} aria-pressed={c.id === company.id} onClick={() => choose(c.id)}>
        <strong>{c.name} · ID {c.id}</strong>
        <small>{billingLabel(c)} · Директоры: {roleCount([c],'директор')}</small>
      </button>)}
    </div>
    <div className="lifecycle-features">
      <b>Возможности по тарифу аккаунта</b>
      {Array.isArray(tariff?.features) && tariff.features.length
        ? <ul>{tariff.features.map((item,i) => <li key={i}>{item}</li>)}</ul>
        : <small>Нет сведений в каталоге тарифов.</small>}
      <small>Фактическое состояние подключений — в карточке выбранной организации.</small>
    </div>
    <div className="owner-actions">
      {actions.addCompany && <button type="button" onClick={() => actions.addCompany(company)}>Добавить компанию в этот аккаунт</button>}
    </div>
  </section>;
}

export function CompanyFinder({ companies, available=true, selectedId, choose, tariffById, jev, catalog=[], actions }) {
  const [query, setQuery] = useState('');
  const [account, setAccount] = useState('all');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const portfolio = getPortfolio(companies, {query, account, filter});
  const canSeePortfolio = Boolean(actions.features);
  const text = query.trim();
  const matches = canSeePortfolio ? portfolio.matches.filter(isCommercial) : portfolio.matches;
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const reset = () => { choose(null); setPage(0); };
  const c = companies.find(row => row.id === selectedId);
  const feature = jev?.find(item => String(item.companyId) === String(selectedId));
  const tariff = tariffById[c?.plan];
  const commercial = c && Number(c.id) !== 1 && !c.is_demo;
  if (!available) return <section className="owner-finder" aria-label="Быстрый поиск клиента">
    <small role="status">Реестр компаний пока недоступен</small>
  </section>;
  return <section className="owner-finder" aria-label="Быстрый поиск клиента">
    {canSeePortfolio && <>
      <div className="portfolio-heading">
        <h2>Клиенты платформы</h2>
        <small>Клиентские аккаунты и организации. Системная и учебные компании исключены из итогов.</small>
      </div>
      <div className="portfolio-totals" aria-label="Сводка клиентов">
        <div><small>Клиенты с компаниями</small><strong>{portfolio.totals.clients}</strong></div>
        <div><small>Компании</small><strong>{portfolio.totals.companies}</strong></div>
        <div><small>Требуют внимания</small><strong>{portfolio.totals.attention}</strong></div>
        <div><small>ИИ разрешён</small><strong>{portfolio.totals.aiEnabled}</strong>
          {portfolio.totals.aiUnknown > 0 && <small>Нет сведений · {portfolio.totals.aiUnknown}</small>}</div>
      </div>
      <div className="portfolio-filters">
        <label>Клиентский аккаунт<select value={account} onChange={e => {setAccount(e.target.value); reset();}}>
          <option value="all">Все аккаунты</option>
          {portfolio.accounts.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select></label>
        <label>Состояние<select value={filter} onChange={e => {setFilter(e.target.value); reset();}}>
          <option value="all">Все компании</option><option value="attention">Требуют внимания</option>
          <option value="ai_enabled">ИИ разрешён</option><option value="ai_off">ИИ отключён или нет сведений</option>
        </select></label>
      </div>
    </>}
    <label>Найти клиента
      <input type="search" value={query} placeholder="Название, ИНН, группа или ID"
        onChange={event => { setQuery(event.target.value); reset(); }} />
    </label>
    {!c && (text || canSeePortfolio) && <div className="owner-matches">
      <small role="status">{matches.length ? 'Найдено организаций · ' + matches.length : 'Компании не найдены'}</small>
      {matches.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map(item => <button key={item.id} onClick={() => { choose(item.id); setQuery(''); }}>
        <b>{item.name}</b> · ИНН {item.inn || 'не указан'} · ID {item.id}
        <small>{item.platform_account_name || 'Без клиентского аккаунта'} · {tariffById[item.plan]?.name || item.plan || 'Без тарифа'} · {billingLabel(item)}</small>
      </button>)}
      {pages > 1 && <div className="owner-actions portfolio-pages">
        <button disabled={currentPage===0} onClick={() => setPage(currentPage-1)}>Назад</button>
        <small>{currentPage+1} из {pages}</small>
        <button disabled={currentPage+1===pages} onClick={() => setPage(currentPage+1)}>Далее</button>
      </div>}
    </div>}
    {c && <div className="owner-summary">
      {canSeePortfolio && <ClientLifecycle company={c} companies={companies} choose={choose} catalog={catalog} actions={actions}/>}
      <h3 className="lifecycle-selected">Выбранная организация</h3>
      <div className="owner-actions"><b>{c.name} · ID {c.id}</b>
        <button onClick={() => choose(null)}>Закрыть карточку</button></div>
      <small>{c.platform_account_name || 'Без группы'} · ИНН {c.inn || 'не указан'}</small>
      <dl>
        <div><dt>Тариф</dt><dd>{tariff?.name || c.plan || 'Не задан'}</dd>
          {commercial && actions.invoice && c.monthly_fee != null && <small>{formatRub(c.monthly_fee)} в месяц</small>}</div>
        <div><dt>Доступ</dt><dd>{billingLabel(c)}</dd>
          <small>{c.plan === 'demo' ? c.trial_until : c.plan_expires_at}</small></div>
        <div><dt>Пользователи</dt><dd>{c.users_active_count ?? '—'} активных</dd>
          <small>Базовый лимит · {c.max_users || 'без ограничений'}</small></div>
        {canSeePortfolio && <div><dt>ИИ компании</dt><dd>{AI_LABELS[c.ai_feature_state] || AI_LABELS.unknown}</dd>
          <small>Настройка компании. Изменяет директор. Подключение L-Core отдельно.</small></div>}
        {actions.features && <div><dt>Поиск заказов JEV</dt><dd>{!feature ? 'Нет сведений' : (feature.available ?? feature.enabled) ? 'Включён' : 'Отключён'}</dd>
          {commercial && feature?.invoiceManaged && <small>По сроку оплаты услуги</small>}
          {commercial && !feature?.invoiceManaged && feature?.enabled && <small>{formatRub(feature.monthlyFee)} в месяц</small>}</div>}
      </dl>
      <div className="owner-actions">
        <button onClick={() => actions.directory(c)}>Открыть карточку компании</button>
        {actions.features && <button onClick={() => actions.features(c)}>Управлять подключениями</button>}
        {commercial && actions.invoice && <button onClick={() => actions.invoice(c)}>Счёт за тариф</button>}
        {commercial && accountKey(c) !== 'unassigned' && actions.inviteDirector && <button onClick={() => actions.inviteDirector(c)}>Пригласить директора</button>}
        {actions.people && <button onClick={() => actions.people(c)}>Сотрудники</button>}
        {actions.task && <button onClick={() => actions.task(c)}>Назначить задачу</button>}
        <button onClick={() => actions.history(c)}>История действий</button>
      </div>
    </div>}
  </section>;
}

export function ServiceHealth({ API, fetchJson }) {
  const [revision, setRevision] = useState(0);
  const [health, setHealth] = useState(null);
  const [service, setService] = useState(null);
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
    const loadService = fetchJson
      ? fetchJson('/system/service', null)
      : fetch(API + '/system/service', {cache:'no-store', credentials:'include', signal:abort.signal})
        .then(response => response.ok ? response.json() : null);
    Promise.resolve(loadService).then(data => {
      if (live) setService(data && data.ok ? data : false);
    }).catch(() => { if (live) setService(false); });
    return () => { live = false; clearTimeout(timeout); abort.abort(); };
  }, [API, fetchJson, revision]);
  const jobs = service && service.jobs;
  const restore = service && service.restore;
  return <section className="owner-finder" aria-label="Состояние сервиса">
    <div className="owner-actions"><b role="status">{health === null ? 'Проверяем связь…' : !health ?
      'Не удалось проверить сервис' : health.ok && health.db?.ok ? 'Сервис и база доступны' : 'Сервис работает с ограничениями'}</b>
      <button disabled={health === null} onClick={() => { setHealth(null); setService(null); setRevision(revision+1); }}>Проверить ещё раз</button></div>
    {health && <dl>
      <div><dt>Установленная версия</dt><dd>{health.version || 'Не определена'}</dd></div>
      <div><dt>Ответ базы данных</dt><dd>{health.db?.ok ? (health.db.latencyMs ?? '—') + ' мс' : 'Нет ответа'}</dd></div>
      <div><dt>Время проверки</dt><dd>{health.time ? new Date(health.time).toLocaleString('ru-RU') : '—'}</dd></div>
    </dl>}
    <div className="owner-service-extra">
      <b>Задания</b>
      {service === null && <p role="status">Сверяем очередь заданий…</p>}
      {service === false && <p>Состояние заданий сейчас недоступно</p>}
      {jobs && !jobs.available && <p>Очередь заданий ещё не подключена</p>}
      {jobs && jobs.available && <dl>
        <div><dt>В очереди</dt><dd>{jobs.queued}</dd></div>
        <div><dt>Выполняются</dt><dd>{jobs.running}</dd></div>
        <div><dt>Ошибки</dt><dd>{jobs.failed}</dd></div>
        <div><dt>Завершены</dt><dd>{jobs.succeeded}</dd></div>
      </dl>}
      <b>Последнее проверенное восстановление</b>
      {service === null && <p role="status">Сверяем результат восстановления…</p>}
      {service === false && <p>Результат восстановления сейчас недоступен</p>}
      {service && restore && restore.checked ? <dl>
        <div><dt>Итог</dt><dd>{restore.ok ? 'Проверка пройдена' : 'Проверка не пройдена'}</dd></div>
        <div><dt>Результат</dt><dd>{restore.result}</dd></div>
        <div><dt>Копия</dt><dd>{restore.dumpName || 'не указана'}</dd></div>
        <div><dt>Время проверки</dt><dd>{restore.checkedAt ? new Date(restore.checkedAt).toLocaleString('ru-RU') : '—'}</dd></div>
      </dl> : service && restore && restore.checked === false && <p>Проверенного восстановления пока нет</p>}
    </div>
  </section>;
}
