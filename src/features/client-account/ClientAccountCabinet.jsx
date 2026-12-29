import './accountDay.css';
import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  FileText,
  Headphones,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import ClientContractsReadOnlyPanel from './ClientContractsReadOnlyPanel';
import SubscriptionDocuments from './SubscriptionDocuments';
import { formatRub } from '../../utils/formatMoney';
import { AccountAccessButton } from '../account/AccountProfileModal';

function ClientAccountCabinet(props) {
  const {user} = props;
  const scope = [user?.id,user?.role,user?.accountId ?? user?.account_id].join(':');
  return <AccountWorkspace key={scope} {...props}/>;
}

function focusSection(id) {
  const section = document.getElementById(id);
  section?.scrollIntoView?.({block:'start'});
  section?.focus({preventScroll:true});
}

function supportSessionInfo({ status, closedAt, expiresAt }) {
  const closed = status === 'closed';
  const active = status === 'active';
  const expired = status === 'expired';
  if (!closed && !active && !expired) return { label: 'Статус не указан', tone: 'info' };

  const value = closed ? closedAt : expiresAt;
  const date = typeof value === 'string' && value ? new Date(value) : null;
  const when = date && Number.isFinite(date.getTime())
    ? date.toLocaleString('ru-RU', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' })
    : 'нет данных';
  return {
    label: closed ? 'Закрыт' : active ? 'Действует' : 'Срок истёк',
    tone: active ? 'success' : expired ? 'warning' : 'info',
    detail: (closed ? 'Дата закрытия' : 'Срок действия') + ' · ' + when,
  };
}

function SupportGroup({id, title, items, preview, maximum, btnG, children}) {
  const [expanded, setExpanded] = useState(false);
  if (!items?.length) return null;
  const remaining = items.length - preview;
  const toggleLabel = expanded ? 'Свернуть' : 'Показать ещё ' + remaining;
  return (
    <div className="account-support-group">
      <div className="account-support-heading">
        <h3>{title} · {items.length}</h3>
        {remaining > 0 && (
          <button type="button" aria-controls={id} aria-expanded={expanded}
            aria-label={toggleLabel + ' · ' + title} style={{...btnG,minHeight:44}}
            onClick={()=>setExpanded(value=>!value)}>
            {toggleLabel}
          </button>
        )}
      </div>
      {items.length >= maximum && <p>Список ограничен. Загружено записей — {items.length}.</p>}
      <div id={id} role="list" aria-label={title} className="account-support-rows">
        {(expanded ? items : items.slice(0,preview)).map(children)}
      </div>
    </div>
  );
}

function AccountWorkspace({user, setUser, C, card, btnG, API, handleLogout}) {
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const authHeaders = useCallback((headers={}) => {
    return headers;
  }, []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(API + '/account/dashboard', {headers:authHeaders()});
      if (!response.ok) setDashboard(null);
      if (response.status === 401) {
        localStorage.removeItem('authToken');
        setUser(null);
        setError('Сессия истекла. Войдите заново.');
        return;
      }
      if (!response.ok) {
        let message = 'Не удалось загрузить кабинет аккаунта.';
        try {
          const body = await response.json();
          message = body?.detail || message;
        } catch (_) {}
        setError(message);
        return;
      }
      setDashboard(await response.json());
    } catch (_) {
      setDashboard(null);
      setError('Сервер недоступен. Проверьте соединение и повторите загрузку.');
    } finally {
      setLoading(false);
    }
  }, [API, authHeaders, setUser]);

  useEffect(()=>{ loadDashboard(); }, [loadDashboard]);

  const formatDate = value => {
    if (!value) return '-';
    try {
      return new Date(value).toLocaleDateString('ru-RU');
    } catch (_) {
      return String(value).slice(0, 10);
    }
  };
  const statusTone = level => {
    if (level === 'danger') return {backgroundColor:C.dangerLight || '#fee2e2', color:C.danger || '#dc2626', borderColor:C.dangerBorder || '#fecaca'};
    if (level === 'warning') return {backgroundColor:C.warningLight || '#fef3c7', color:C.warning || '#b45309', borderColor:C.warningBorder || '#fde68a'};
    if (level === 'info') return {backgroundColor:C.infoLight || '#dbeafe', color:C.info || '#2563eb', borderColor:C.infoBorder || '#bfdbfe'};
    return {backgroundColor:C.successLight || '#dcfce7', color:C.success || '#16a34a', borderColor:C.successBorder || '#bbf7d0'};
  };
  const chip = (text, level='success') => (
    <span style={{
      ...statusTone(level),
      border:'1px solid',
      borderRadius:'999px',
      padding:'3px 8px',
      fontSize:'11px',
      fontWeight:800,
      whiteSpace:'nowrap',
      display:'inline-flex',
      alignItems:'center',
      gap:'4px',
    }}>{text}</span>
  );
  const usage = dashboard?.usage || {};
  const account = dashboard?.account || {};
  const tariff = dashboard?.tariff || {};
  const admin = user?.role === 'account_admin';
  const companies = {id:'account-companies', label:'Компании', value:usage.companies, hint:'Активных — ' + (usage.activeCompanies ?? '—'), Icon:Building2};
  const users = {id:'account-users', label:'Пользователи', value:usage.activeUsers, hint:'Всего — ' + (usage.totalUsers ?? '—'), Icon:Users};
  const documents = {id:'account-documents', label:'Документы подписки', value:dashboard?.billingDocuments?.length, hint:'Счета и договоры', Icon:FileText};
  const stats = [
    ...(admin ? [users, companies, documents] : [companies, documents, users]),
    {id:'account-support', label:'Контакты', value:usage.openFollowups, hint:'Открытые задачи', Icon:Headphones},
  ];
  const search = query.trim().toLowerCase();
  const visibleUsers = (dashboard?.users || []).filter(item => !search ||
    [item.name,item.email,item.companyName,item.roleLabel,item.role].some(value => String(value || '').toLowerCase().includes(search)));

  const pageStyle = {minHeight:'100vh',background:C.bg,'--safe-pad-top':'clamp(14px,3vw,28px)','--safe-pad-x':'clamp(14px,3vw,28px)','--safe-pad-bottom':'clamp(14px,3vw,28px)'};
  const shellStyle = {maxWidth:'1180px',margin:'0 auto'};
  const sectionTitle = {color:C.text,fontSize:'18px',margin:'0 0 12px',fontWeight:900};
  const muted = {color:C.textSec,fontSize:'13px',lineHeight:1.45};
  const tableWrap = {overflowX:'auto',border:'1px solid '+C.border,borderRadius:'8px'};
  const th = {padding:'10px 12px',color:C.textSec,fontSize:'12px',fontWeight:800,textAlign:'left',borderBottom:'1px solid '+C.border,backgroundColor:C.bg,whiteSpace:'nowrap'};
  const td = {padding:'10px 12px',color:C.text,fontSize:'13px',borderBottom:'1px solid '+C.border,verticalAlign:'top'};

  if (loading && !dashboard) {
    return (
      <div className="safe-page account-cabinet" style={pageStyle}>
        <div style={shellStyle}>
          <div style={{...card,padding:'18px',display:'flex',alignItems:'center',gap:'10px'}}>
            <RefreshCw size={18} />
            <div>
              <div style={{color:C.text,fontWeight:900}}>Загружаю кабинет аккаунта</div>
              <div style={muted}>Собираю компании, пользователей, счета и задачи платформы.</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="safe-page account-cabinet" style={pageStyle}>
      <div style={shellStyle}>
        <header style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'14px',flexWrap:'wrap',marginBottom:'18px'}}>
          <div>
            <div style={{display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap',marginBottom:'8px'}}>
              {dashboard && chip(account.active === false ? 'Аккаунт отключен' : account.status || 'Аккаунт активен', account.active === false ? 'danger' : 'success')}
              {dashboard && chip(account.planLabel || tariff.name || 'Тариф', 'info')}
            </div>
            <h1 style={{color:C.text,fontSize:'clamp(22px,4vw,34px)',lineHeight:1.1,margin:'0 0 6px'}}>
              {account.name || 'Клиентский аккаунт'}
            </h1>
            <p style={{...muted,margin:0}}>
              {dashboard?.user?.name || user?.name || user?.email} · {dashboard?.user?.roleLabel || user?.role}
            </p>
          </div>
          <div style={{alignItems:'center',display:'flex',gap:'8px',flexWrap:'wrap'}}>
            <button onClick={loadDashboard} disabled={loading} style={{...btnG,display:'inline-flex',alignItems:'center',gap:'6px'}}>
              <RefreshCw size={16} /> Обновить
            </button>
            <AccountAccessButton API={API} user={user} onDeleted={handleLogout} C={C} btnG={btnG} />
            <button onClick={handleLogout} style={btnG}>Выйти</button>
          </div>
        </header>

        {error && (
          <div style={{...card,padding:'14px',borderColor:C.dangerBorder || '#fecaca',backgroundColor:C.dangerLight || '#fee2e2',marginBottom:'14px'}}>
            <div role="alert" style={{display:'flex',alignItems:'center',gap:'8px',color:C.danger || '#dc2626',fontWeight:900}}>
              <AlertTriangle size={18} /> {error}
            </div>
          </div>
        )}

        {dashboard && <>
        <section className="account-day" id="account-menu" tabIndex={-1}>
          <h2>{admin ? 'Команда и доступ' : 'Компании группы'}</h2>
          <p><ShieldCheck size={18} aria-hidden="true"/>Объектов в группе — {usage.projects ?? '—'}</p>
          <nav aria-label="Разделы аккаунта">
            {stats.map(({id,label,Icon,value,hint})=>(
              <button type="button" key={id} aria-controls={id} onClick={()=>focusSection(id)}>
                <Icon size={20} aria-hidden="true"/><strong>{value ?? '—'}</strong>
                <b>{label}</b><span>{hint}</span>
              </button>
            ))}
          </nav>
        </section>

        {!!dashboard?.limitWarnings?.length && (
          <section style={{...card,padding:'14px',marginBottom:'14px',backgroundColor:C.warningLight || '#fef3c7',borderColor:C.warningBorder || '#fde68a'}}>
            <h2 style={{...sectionTitle,fontSize:'15px',display:'flex',alignItems:'center',gap:'8px',marginBottom:'8px'}}>
              <AlertTriangle size={18} /> Лимиты тарифа
            </h2>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(220px,100%),1fr))',gap:'8px'}}>
              {dashboard.limitWarnings.map((item, idx) => (
                <div key={idx} style={{...muted,color:C.text}}>{item.message}</div>
              ))}
            </div>
          </section>
        )}

        <section id="account-companies" tabIndex={-1} style={{...card,padding:'16px',marginBottom:'14px'}}>
          <div style={{display:'flex',justifyContent:'space-between',gap:'12px',alignItems:'flex-start',flexWrap:'wrap',marginBottom:'12px'}}>
            <div>
              <h2 style={sectionTitle}>Компании аккаунта</h2>
              <p style={{...muted,margin:0}}>Видны только юрлица вашей группы и агрегаты по объектам, без перехода в рабочую ERP.</p>
            </div>
            {tariff.includedCompanies ? chip(`Лимит компаний: ${tariff.includedCompanies}`, 'info') : chip('Компании без лимита', 'info')}
          </div>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(240px,100%),1fr))',gap:'10px'}}>
            {(dashboard?.companies || []).map(company => (
              <article key={company.id} style={{border:'1px solid '+C.border,borderRadius:'8px',padding:'12px',backgroundColor:C.bgWhite || 'var(--c-bg-white)'}}>
                <div style={{display:'flex',justifyContent:'space-between',gap:'8px',alignItems:'flex-start',marginBottom:'8px'}}>
                  <div>
                    <div style={{color:C.text,fontWeight:900,fontSize:'15px'}}>{company.shortName || company.name}</div>
                    <div style={{...muted,fontSize:'12px'}}>{company.inn ? 'ИНН '+company.inn : 'ИНН не указан'}</div>
                  </div>
                  {chip(company.billingState?.label || (company.active ? 'Активна' : 'Отключена'), company.billingState?.level || (company.active ? 'success' : 'danger'))}
                </div>
                <div className="grid-2-mobile-1" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginTop:'10px'}}>
                  <div style={{...muted}}>Объекты<br/><b style={{color:C.text,fontSize:'16px'}}>{company.projectsCount}</b></div>
                  <div style={{...muted}}>Пользователи<br/><b style={{color:C.text,fontSize:'16px'}}>{company.activeUsersCount}/{company.usersCount}</b></div>
                </div>
                <div style={{...muted,fontSize:'12px',marginTop:'10px'}}>
                  {company.contactName || 'Контакт не указан'}
                  {company.contactPhone ? ' · '+company.contactPhone : ''}
                  {company.contactEmail ? ' · '+company.contactEmail : ''}
                </div>
              </article>
            ))}
            {!dashboard?.companies?.length && <p style={{...muted,margin:0}}>Компании еще не подключены к аккаунту.</p>}
          </div>
        </section>

        <section id="account-users" tabIndex={-1} style={{...card,padding:'16px',marginBottom:'14px'}}>
          <h2 style={sectionTitle}>Пользователи</h2>
          <div className="account-search">
            <input type="search" aria-label="Поиск пользователей" placeholder="Имя, роль или компания"
              value={query} onChange={event=>setQuery(event.target.value)}/>
            {query && <button type="button" style={btnG} onClick={()=>setQuery('')}>Сбросить</button>}
            <span role="status">Найдено — {visibleUsers.length}</span>
          </div>
          <div style={tableWrap}>
            <table style={{width:'100%',borderCollapse:'collapse',minWidth:'680px'}}>
              <thead>
                <tr>
                  <th style={th}>Пользователь</th>
                  <th style={th}>Роль</th>
                  <th style={th}>Компания</th>
                  <th style={th}>Статус</th>
                  <th style={th}>2FA</th>
                </tr>
              </thead>
              <tbody>
                {visibleUsers.map(item => (
                  <tr key={item.id}>
                    <td data-label="Пользователь" style={td}><b>{item.name || item.email}</b><br/><span style={muted}>{item.email}</span></td>
                    <td data-label="Роль" style={td}>{item.roleLabel || item.role}</td>
                    <td data-label="Компания" style={td}>{item.companyName || 'Уровень аккаунта'}</td>
                    <td data-label="Статус" style={td}>{chip(item.active ? 'Активен' : 'Отключен', item.active ? 'success' : 'danger')}</td>
                    <td data-label="2FA" style={td}>{item.twoFactorEnabled ? chip('Включена', 'success') : item.twoFactorRequired ? chip('Требуется', 'warning') : chip('Не требуется', 'info')}</td>
                  </tr>
                ))}
                {!visibleUsers.length && (
                  <tr><td style={td} colSpan={5}>Пользователи не найдены.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(300px,100%),1fr))',gap:'14px'}}>
          {dashboard?.tariffCatalog?.length > 0 && <section style={{...card,padding:'16px',marginBottom:'14px'}} aria-label="Новые тарифы">
            <h2 style={sectionTitle}>Тарифная сетка</h2>
            <p style={muted}>Новые предложения. Действующие договоры, оплаченные периоды и выставленные счета не меняются.</p>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(220px,100%),1fr))',gap:'10px'}}>
              {dashboard.tariffCatalog.map(t => <article key={t.id} style={{border:'1px solid '+C.border,borderRadius:'8px',padding:'12px'}}>
                <h3 style={{margin:'0 0 8px',color:C.text}}>{t.name}</h3>
                <strong>{formatRub(t.monthlyFee)}{t.id==='demo'?' / '+t.trialDays+' дней':' / мес.'}</strong>
                {t.annualFee > 0 && <p style={muted}>{formatRub(t.annualFee)} за 12 месяцев ({formatRub(t.annualMonthlyFee)}/мес., −20%)</p>}
                <p style={muted}>{t.vatLabel} · до {t.maxUsers} пользователей с входом · {t.maxProjects == null ? 'Объекты без лимита' : 'Объекты: '+t.maxProjects}</p>
                <ul style={{...muted,paddingLeft:'18px'}}>{(t.features||[]).map(f=><li key={f}>{f}</li>)}</ul>
              </article>)}
            </div>
          </section>}
          <section id="account-documents" tabIndex={-1} style={{...card,padding:'16px'}}>
            {dashboard && <SubscriptionDocuments key={account.id} documents={dashboard.billingDocuments || []}
              C={C} btnG={btnG} sectionTitle={sectionTitle} muted={muted} chip={chip} formatDate={formatDate} />}
            <ClientContractsReadOnlyPanel API={API} C={C} card={card} btnG={btnG} embedded />
          </section>

          <section id="account-support" tabIndex={-1} style={{...card,padding:'16px'}}>
            <h2 style={{...sectionTitle,display:'flex',alignItems:'center',gap:'8px'}}><Headphones size={18}/> Поддержка и контакты</h2>
            <div style={{display:'grid',gap:'8px'}}>
              <SupportGroup id="account-followups" title="Задачи поддержки"
                items={dashboard?.followups} preview={6} maximum={50}
                btnG={btnG}>
                {item => (
                  <div role="listitem" key={'f'+item.id} style={{border:'1px solid '+C.border,borderRadius:'8px',padding:'10px'}}>
                    <div className="account-support-heading">
                      <b style={{color:C.text}}>{item.title || item.sourceLabel}</b>
                      {chip(item.statusLabel || item.status, item.status === 'waiting' ? 'warning' : 'info')}
                    </div>
                    <div style={muted}>{item.companyName || 'Аккаунт'} · {item.responsibleName || 'без ответственного'} · {formatDate(item.dueDate)}</div>
                  </div>
                )}
              </SupportGroup>
              <SupportGroup id="account-sessions" title="Сеансы поддержки"
                items={dashboard?.supportSessions} preview={4} maximum={30}
                btnG={btnG}>
                {item => {
                  const session = supportSessionInfo(item);
                  return (
                    <div role="listitem" key={'s'+item.id} style={{border:'1px solid '+C.border,borderRadius:'8px',padding:'10px'}}>
                      <div className="account-support-heading">
                        <b style={{color:C.text}}>{item.reason || item.scopeLabel}</b>
                        {chip(session.label, session.tone)}
                      </div>
                      <div style={muted}>
                        {item.companyName || 'Аккаунт'}{session.detail && ' · ' + session.detail}
                      </div>
                    </div>
                  );
                }}
              </SupportGroup>
              {!dashboard?.followups?.length && !dashboard?.supportSessions?.length && (
                <p style={{...muted,margin:0}}>Открытых задач поддержки сейчас нет.</p>
              )}
            </div>
          </section>
        </div>
        <button type="button" style={{...btnG,marginTop:16,minHeight:44}} onClick={()=>focusSection('account-menu')}>К разделам аккаунта</button>
        </>}
      </div>
    </div>
  );
}

export default ClientAccountCabinet;
