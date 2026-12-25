import { useState } from 'react';
import { CreditCard } from 'lucide-react';
import { formatRub } from '../../utils/formatMoney';

const PAGE = 8;
const DASHBOARD_LIMIT = 50; // /account/dashboard returns the latest platform documents.
const companyKey = item => String(item.companyId ?? 'group');
const companyLabel = item => item.companyId == null
  ? 'Вся группа'
  : `${item.companyName || 'Компания'} №${item.companyId}`;
const typeKey = item => item.documentType || 'other';
const money = value => value == null || !String(value).trim() || !Number.isFinite(Number(value))
  ? '—' : formatRub(value);

export default function SubscriptionDocuments({ documents, C, btnG, sectionTitle, muted, chip, formatDate }) {
  const [company, setCompany] = useState('');
  const [type, setType] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const companies = new Map(documents.map(item => [companyKey(item), companyLabel(item)]));
  const types = new Map(documents.map(item => [typeKey(item), item.documentTypeLabel || item.documentType || 'Прочее']));
  const filtered = documents.filter(item => (!company || company === companyKey(item)) && (!type || type === typeKey(item)));
  const remaining = filtered.length - limit;
  const filter = (label, all, options, value, change) => (options.size > 1 || value) && (
    <label style={{...muted, display:'grid', gap:4, minWidth:0, flex:'1 1 155px'}}>
      {label}
      <select value={value} onChange={event => { change(event.target.value); setLimit(PAGE); }}
        style={{...btnG, width:'100%', minWidth:0, minHeight:40, color:C.text, background:C.bg}}>
        <option value="">{all}</option>
        {value && !options.has(value) && <option value={value} disabled>Нет в новом списке</option>}
        {Array.from(options, ([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
  );

  return (
    <section aria-label="Документы подписки" style={{display:'grid', gridTemplateColumns:'minmax(0,1fr)', gap:10, overflowWrap:'anywhere'}}>
      <h2 style={{...sectionTitle, display:'flex', alignItems:'center', gap:8, margin:0}}>
        <CreditCard size={18}/> Документы подписки
      </h2>
      <p style={{...muted, margin:0}}>
        Здесь только документы за пользование сервисом. Расходы по объектам учитываются отдельно.
        Для работы с финансами компании нужны отдельные права.
      </p>
      {documents.length >= DASHBOARD_LIMIT && <div style={muted}>Загружены последние {DASHBOARD_LIMIT} документов. Фильтры действуют в этом списке.</div>}
      {(companies.size > 1 || types.size > 1 || Boolean(company || type)) && (
        <div style={{display:'flex', flexWrap:'wrap', gap:8}}>
          {filter('Компания', 'Все компании и группа', companies, company, setCompany)}
          {filter('Вид документа', 'Все виды', types, type, setType)}
        </div>
      )}
      <div role="status" style={muted}>
        {!documents.length ? 'Документов по подписке пока нет.' : !filtered.length
          ? 'Нет документов по выбранным условиям.'
          : `Показано ${Math.min(limit, filtered.length)} из ${filtered.length}`}
      </div>
      {filtered.slice(0, limit).map(item => (
        <article key={item.id} style={{border:'1px solid '+C.border, borderRadius:8, padding:10, minWidth:0}}>
          <div style={{display:'flex', justifyContent:'space-between', flexWrap:'wrap', gap:8, alignItems:'center', marginBottom:6}}>
            <b style={{color:C.text}}>{item.documentTypeLabel} {item.number || '#'+item.id}</b>
            {item.status && chip(item.statusLabel || item.status, item.status === 'closed' ? 'success' : item.status === 'cancelled' ? 'danger' : 'warning')}
          </div>
          <div style={muted}>{companyLabel(item)} · {money(item.amount)}{item.dueDate && ' · срок '+formatDate(item.dueDate)}</div>
          {item.moduleLines?.length > 0 && <div>
            <b>Дополнительные услуги · {formatDate(item.periodStart)} — {formatDate(item.periodEnd)}</b>
            {item.moduleLines.map(line => <div key={line.code}>{line.name} · {line.quantity} × {money(line.price)} = {money(line.amount)}</div>)}
          </div>}
        </article>
      ))}
      {remaining > 0 && <button type="button" style={btnG} onClick={() => setLimit(limit + PAGE)}>
        Показать ещё {Math.min(PAGE, remaining)}
      </button>}
    </section>
  );
}
