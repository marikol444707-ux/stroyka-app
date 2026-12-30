import React from 'react';
import './CompanyContextSwitcher.css';
import { Building2, RefreshCw, X } from 'lucide-react';
import { C as DEFAULT_C } from '../../constants/uiTheme';

const asCompanyId = (value) => {
  const id = Number(value);
  return Number.isFinite(id) && id > 0 ? id : null;
};

export default function CompanyContextSwitcher({
  C,
  companyContext,
  dashboard = false,
  isMobile = false,
}) {
  const theme = C || DEFAULT_C;
  const ctx = companyContext || {};
  const companies = Array.isArray(ctx.companies) ? ctx.companies : [];

  const phoneLike = Boolean(isMobile);
  const canUseAll = Boolean(ctx.canUseAllCompanies);
  const currentValue = ctx.mode === 'all_companies'
    ? 'all'
    : String(ctx.selectedCompanyId || asCompanyId(ctx.selectedCompany?.companyId) || '');
  const selectedCompanyName = ctx.mode === 'all_companies'
    ? 'Все компании'
    : (ctx.selectedCompany?.companyName || ctx.selectedCompany?.shortName ||
      (currentValue ? `Компания #${currentValue}` : 'Компания'));
  const bg = dashboard ? 'var(--day-card, rgba(30,41,59,.78))' : theme.bgGray;
  const border = dashboard ? '1px solid var(--day-line, rgba(148,163,184,.18))' : '1.5px solid ' + theme.border;
  const color = dashboard ? 'var(--day-muted, #cbd5e1)' : theme.textSec;
  const textColor = dashboard ? 'var(--day-ink, #f8fafc)' : theme.text;
  const selectBg = dashboard ? 'var(--day-paper, rgba(15,23,42,.82))' : theme.bgWhite;
  const disabled = ctx.loading || typeof ctx.setSelectedCompanyId !== 'function';

  const notice = ctx.selectionChanged && (
    <div role="status" style={{
      order: 1, flex: '1 0 100%', display: 'flex', alignItems: 'center',
      gap: 8, color: textColor, fontSize: 13, overflowWrap: 'anywhere',
      backgroundColor: dashboard ? 'var(--day-paper, #0b1120)' : theme.bgWhite,
    }}>
      <span>
        {!companies.length ? 'Нет доступных компаний.' : ctx.mode === 'all_companies'
          ? 'Прежняя компания недоступна. Открыт обзор всех компаний.'
          : `Прежний выбор недоступен. Вы работаете в «${selectedCompanyName}».`}
      </span>
      <button type="button" aria-label="Скрыть уведомление о смене компании"
        onClick={ctx.dismissSelectionNotice}
        style={{background: 'none', border: 0, color: 'inherit', cursor: 'pointer', minWidth: 44, minHeight: 44}}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
  if (!companies.length && !ctx.loading && !ctx.error) return notice || null;

  const switcher = (
    <div
      className="company-context-switcher"
      style={{
        display:'flex',
        alignItems:'center',
        gap:'8px',
        flex:'0 1 auto',
        minWidth:0,
        maxWidth:phoneLike?'100%':'320px',
        padding:phoneLike?'0 9px':'0 10px',
        background:bg,
        border,
        borderRadius:'12px',
        color,
      }}
      title={ctx.error || selectedCompanyName}
    >
      <Building2 size={17} color={dashboard ? 'var(--day-green, #fdba74)' : color} style={{flex:'0 0 auto'}}/>
      <span style={{fontSize:'12px',fontWeight:800,color:textColor,whiteSpace:'nowrap',display:phoneLike?'none':'inline'}}>
        Компания
      </span>
      <select
        aria-label="Выбор компании"
        value={currentValue}
        disabled={disabled}
        onChange={(event) => ctx.setSelectedCompanyId?.(event.target.value)}
        style={{
          border:'none',
          minHeight:'44px',
          boxSizing:'border-box',
          background:selectBg,
          color:textColor,
          fontSize:'12px',
          fontWeight:800,
          minWidth:phoneLike?'128px':'150px',
          maxWidth:phoneLike?'calc(100vw - 150px)':'210px',
          overflow:'hidden',
          textOverflow:'ellipsis',
          borderRadius:'8px',
          padding:'6px 8px',
          cursor:disabled?'default':'pointer',
        }}
      >
        {!companies.length && <option value="">{ctx.loading ? 'Загрузка' : 'Компания'}</option>}
        {canUseAll && <option value="all">Все компании</option>}
        {companies.map((company) => {
          const id = asCompanyId(company.companyId);
          if (!id) return null;
          const name = company.shortName || company.companyName || `Компания #${id}`;
          return <option key={id} value={String(id)}>{name}</option>;
        })}
      </select>
      {ctx.loading && <RefreshCw size={14} style={{flex:'0 0 auto',opacity:.75}}/>}
      {ctx.error && <span style={{fontSize:'12px',fontWeight:800,color:dashboard ? 'var(--day-danger, #ffaf90)' : theme.danger}}>!</span>}
    </div>
  );
  return <>{switcher}{notice}</>;
}
