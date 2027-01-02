import SupplyDestinationField, { DESTINATION_ROLES, defaultDestination } from './SupplyDestinationField';
import SubmitButton from '../common/SubmitButton';
import { formatRuDate } from '../../utils/ruDate';
import React from 'react';
import { companyStamp, useCompanyZone } from '../../utils/moscowTime';
import SupplierDocumentButton from '../../features/uploads/SupplierDocumentButton';
import CommercialComparison, { QuoteComparisonHint } from './CommercialComparison';
import OfferLineSelection from './OfferLineSelection';
import SupplierEmailAttempts from './SupplierEmailAttempts';
import useSupplierOfferCheck from '../../features/supply/useSupplierOfferCheck';
import { Bot, Check, X } from 'lucide-react';
import {
  splitSupplierOffersByStatus,
  offerPartyName,
  supplyAuthorLabel,
  supplyDisplayName,
  supplyEstimateControlSnapshotLabel,
  supplierRecipientLinkAction,
  supplierRecipientStatusSummary,
} from '../../utils/supplyUtils';
import { m29DisplayUnit } from '../../utils/materialDocumentUtils';
import { supplierEmailNotificationLabel, supplierMaxNotificationLabel } from '../../utils/supplyNotificationUtils';
import { formatRub } from '../../utils/formatMoney';
import { ruCount } from '../../utils/ruPlural';

const SupplierOfferContractPreparation = React.lazy(() => import('../../features/supply/SupplierOfferContractPreparation'));

function QuoteChoiceJournal({API, offerId, color}) {
  const [actor, setActor] = React.useState('');
  React.useEffect(() => {
    let cancelled = false;
    fetch((API || '') + '/supplier-offers/' + offerId + '/history', {cache: 'no-store'})
      .then(response => (response.ok ? response.json() : []))
      .then(rows => {
        if (cancelled || !Array.isArray(rows)) return;
        const selected = [...rows].reverse().find(row => row.eventType === 'selected' && row.actorName);
        setActor(selected ? selected.actorName + (selected.actorRole ? ', ' + selected.actorRole : '') : '');
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [API, offerId]);
  if (!actor) return null;
  return <p style={{color, margin: '4px 0 0', fontSize: '12px'}}>Утвердил: {actor}</p>;
}

export function SupplyRequestsEmpty({ C, card }) {
  return <div style={{ ...card, padding: '40px', textAlign: 'center', color: C.textMuted }}>Заявок нет</div>;
}

export function SupplyRequestsProjectHeader({
  C,
  card,
  badge,
  project,
  groupLabel,
  groupBucket,
  requests,
  collapsed,
  onToggle,
}) {
  const pendingCount = requests.filter(r => r.status === 'Новая' || r.status === 'Подтверждена прорабом').length;
  const urgentCount = requests.filter(r => r.urgency === 'срочная').length;
  const groupColor = groupBucket === 'estimate'
    ? (C.info || C.accent)
    : groupBucket === 'review'
      ? C.warning
      : C.textSec;
  const groupBg = groupBucket === 'estimate'
    ? (C.infoLight || C.accentLight || C.bg)
    : groupBucket === 'review'
      ? C.warningLight
      : C.bg;
  const groupBorder = groupBucket === 'estimate'
    ? (C.infoBorder || C.accentBorder || C.border)
    : groupBucket === 'review'
      ? C.warningBorder
      : C.border;

  return (
    <div
      onClick={onToggle}
      style={{
        ...card,
        padding: '12px 16px',
        cursor: 'pointer',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '4px',
        backgroundColor: pendingCount > 0 ? C.warningLight : C.bg,
        border: '1.5px solid ' + (pendingCount > 0 ? C.warningBorder : C.border),
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: 0, flexWrap: 'wrap', overflowWrap: 'anywhere' }}>
        <span style={{ fontSize: '14px' }}>{collapsed ? '▶' : '▼'}</span>
        <b style={{ color: C.text, fontSize: '14px' }}>🏗 {project}</b>
        {groupLabel && (
          <span style={{ ...badge(groupColor, groupBg, groupBorder), maxWidth: '100%', whiteSpace: 'normal' }}>
            {groupBucket === 'estimate' ? '📁 ' : groupBucket === 'review' ? '⚠️ ' : '✍️ '}
            {groupLabel}
          </span>
        )}
        <span style={{ fontSize: '12px', color: C.textSec }}>{ruCount(requests.length, 'заявка', 'заявки', 'заявок')}</span>
        {pendingCount > 0 && <span style={badge(C.warning, C.warningLight, C.warningBorder)}>⏳ {pendingCount}</span>}
        {urgentCount > 0 && <span style={badge(C.danger, C.dangerLight, C.dangerBorder)}>🔴 {urgentCount}</span>}
      </div>
    </div>
  );
}

function StockCheckBlock({
  C,
  btnGr,
  request,
  supplyStockCheck,
  askSupplyAi,
  supplyAiLoading,
  supplyAiText,
}) {
  return (
    <div style={{ borderTop: '1.5px solid ' + C.border, paddingTop: '14px', marginTop: '12px' }}>
      {!supplyStockCheck && <p style={{ color: C.textMuted, fontSize: '12px' }}>⏳ Проверяю склад...</p>}
      {supplyStockCheck && supplyStockCheck.error && <p style={{ color: C.danger, fontSize: '12px' }}>Ошибка: {supplyStockCheck.error}</p>}
      {supplyStockCheck && !supplyStockCheck.error && (
        <div>
          {supplyStockCheck.itemChecks?.map((item, index) => (
            <div key={index} style={{overflowWrap:'anywhere'}}>
              <b>{item.materialName} · {item.workPackage}</b>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: '8px', marginBottom: '10px' }}>
                <div style={{ padding: '10px', backgroundColor: C.bg, borderRadius: '8px', border: '1.5px solid ' + C.border }}>
                  <p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 3px' }}>Нужно</p>
                  <b style={{ color: C.text, fontSize: '14px' }}>{item.needed + ' ' + item.unit}</b>
                </div>
                <div style={{ padding: '10px', backgroundColor: item.available > 0 ? C.successLight : C.warningLight, borderRadius: '8px', border: '1.5px solid ' + (item.available > 0 ? C.successBorder : C.warningBorder) }}>
                  <p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 3px' }}>Доступно</p>
                  <b style={{ color: item.available > 0 ? C.success : C.warning, fontSize: '14px' }}>{Math.round(item.available * 100) / 100 + ' ' + item.unit}</b>
                </div>
                <div style={{ padding: '10px', backgroundColor: item.shortage > 0 ? C.dangerLight : C.successLight, borderRadius: '8px', border: '1.5px solid ' + (item.shortage > 0 ? C.dangerBorder : C.successBorder) }}>
                  <p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 3px' }}>Дефицит</p>
                  <b style={{ color: item.shortage > 0 ? C.danger : C.success, fontSize: '14px' }}>{Math.round(item.shortage * 100) / 100 + ' ' + item.unit}</b>
                </div>
              </div>
            </div>
          ))}
          {!supplyStockCheck.itemChecks?.length && <p>Нет данных по позициям. Обновите проверку склада.</p>}
            {supplyStockCheck.projectBudget > 0 && (
              <div style={{ padding: '10px', backgroundColor: (supplyStockCheck.budgetRiskPercent > 80) ? C.dangerLight : C.bg, borderRadius: '8px', border: '1.5px solid ' + ((supplyStockCheck.budgetRiskPercent > 80) ? C.dangerBorder : C.border) }}>
                <p style={{ color: C.textSec, fontSize: '10px', margin: '0 0 3px' }}>Бюджет занят</p>
                <b style={{ color: (supplyStockCheck.budgetRiskPercent > 80) ? C.danger : C.text, fontSize: '14px' }}>{Math.round(supplyStockCheck.budgetRiskPercent || 0) + '%'}</b>
              </div>
            )}

          {supplyStockCheck.stockMatches && supplyStockCheck.stockMatches.length > 0 && (
            <div style={{ marginBottom: '10px' }}>
              <b style={{ color: C.text, fontSize: '12px', display: 'block', marginBottom: '6px' }}>📦 Совпадения по названию и единице:</b>
              {supplyStockCheck.stockMatches.map((m, i) => (
                <div key={i} style={{ padding: '6px 10px', backgroundColor: C.bg, borderRadius: '6px', marginBottom: '4px', fontSize: '12px', color: C.text, border: '1px solid ' + C.border }}>
                  {m.name + ' — ' + m.quantity + ' ' + m.unit + (m.price ? ' · ' + formatRub(m.price) + '/ед' : '')}
                </div>
              ))}
            </div>
          )}
          {supplyStockCheck.stockMatches && supplyStockCheck.stockMatches.length === 0 && <p style={{ color: C.warning, fontSize: '12px', marginBottom: '8px' }}>⚠️ Точных совпадений нет. Проверьте аналоги и единицы перед закупкой.</p>}
          {supplyStockCheck.budgetRiskPercent > 80 && (
            <div style={{ padding: '10px 12px', backgroundColor: C.dangerLight, border: '1.5px solid ' + C.dangerBorder, borderRadius: '8px', marginBottom: '10px', fontSize: '12px', color: C.danger }}>
              ⚠️ Внимание: бюджет проекта почти исчерпан ({Math.round(supplyStockCheck.budgetRiskPercent)}%). Подумайте перед утверждением.
            </div>
          )}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px' }}>
            <button onClick={() => askSupplyAi(request, supplyStockCheck)} disabled={supplyAiLoading || !supplyStockCheck.itemChecks?.length} style={{ ...btnGr, fontSize: '12px', padding: '6px 12px', opacity: supplyAiLoading ? 0.6 : 1 }}>
              <Bot size={12} />{supplyAiLoading ? 'AI думает...' : '🤖 Совет AI'}
            </button>
          </div>
          {supplyAiText && (
            <div style={{ padding: '12px', backgroundColor: C.successLight, border: '1.5px solid ' + C.successBorder, borderRadius: '8px', fontSize: '12px', color: C.text }}>
              <b style={{ color: C.success, fontSize: '11px', display: 'block', marginBottom: '6px' }}>🤖 Рекомендация AI:</b>
              {supplyAiText}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function OfferItemsDetails({ C, offer, parseOfferItems }) {
  const items = parseOfferItems(offer);
  if (items.length < 2) return null;

  return (
    <details style={{ marginTop: '6px' }}>
      <summary style={{ cursor: 'pointer', fontSize: '11px', color: C.accent, fontWeight: '600' }}>📋 Разбивка по позициям ({items.length})</summary>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px', marginTop: '6px' }}>
        <thead>
          <tr style={{ backgroundColor: C.bg }}>
            <th style={{ padding: '4px 6px', textAlign: 'left', color: C.textSec, fontWeight: '600' }}>Материал</th>
            <th style={{ padding: '4px 6px', textAlign: 'center', color: C.textSec, fontWeight: '600' }}>Кол-во</th>
            <th style={{ padding: '4px 6px', textAlign: 'right', color: C.textSec, fontWeight: '600' }}>Цена/ед</th>
            <th style={{ padding: '4px 6px', textAlign: 'right', color: C.textSec, fontWeight: '600' }}>Сумма</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={i}>
              <td style={{ padding: '3px 6px', color: C.text }}>{supplyDisplayName(it.materialName)}</td>
              <td style={{ padding: '3px 6px', color: C.text, textAlign: 'center' }}>{fmtQty(it.quantity)} {m29DisplayUnit(it.materialName, it.unit)}</td>
              <td style={{ padding: '3px 6px', color: C.text, textAlign: 'right' }}>{formatRub(Number(it.pricePerUnit || 0))}</td>
              <td style={{ padding: '3px 6px', color: C.text, textAlign: 'right', fontWeight: '600' }}>{formatRub(Number(it.totalPrice || it.pricePerUnit * it.quantity || 0))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

const fmtQty = (value) => {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('ru-RU', { maximumFractionDigits: 4 });
};

const materialTitleWork = (item) => String(item.materialName || item.name || '')
  .replace(/^Материалы по позиции:\s*/i, '').trim();

function SupplyEstimateControlBlock({ C, items, role }) {
  const zone = useCompanyZone();
  const rows = (items || [])
    .map((item, itemIndex) => ({ item, itemIndex, control: item?.estimateControl || item?.estimate_control || null }))
    .filter(row => row.control);
  if (!rows.length) return null;

  const statusText = (status) => {
    if (status === 'no_active_estimate') return 'Нет активной сметы';
    if (status === 'no_estimate_material') return 'Вне сметы';
    if (status === 'consumable_outside_estimate') return 'Расходник вне сметы';
    if (status === 'over_estimate_need') return 'Сверх сметы';
    if (status === 'composite_work_material') return 'Комплектация работы';
    if (status === 'covered') return 'Закрыто';
    return 'В потребности';
  };
  const statusStyle = (status) => {
    if (status === 'no_estimate_material' || status === 'over_estimate_need') return [C.danger, C.dangerLight, C.dangerBorder];
    if (status === 'consumable_outside_estimate') return [C.info, C.infoLight, C.infoBorder];
    if (status === 'no_active_estimate') return [C.warning, C.warningLight, C.warningBorder];
    if (status === 'composite_work_material') return [C.info, C.infoLight, C.infoBorder];
    if (status === 'covered') return [C.textMuted, C.bg, C.border];
    return [C.success, C.successLight, C.successBorder];
  };

  return (
    <div style={{ marginTop: '10px', padding: '10px', borderRadius: '8px', border: '1.5px solid ' + C.border, backgroundColor: C.bg }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
        <b style={{ color: C.text, fontSize: '12px' }}>📐 Контроль по смете</b>
        <span style={{ color: C.textMuted, fontSize: '10px' }}>
          {supplyEstimateControlSnapshotLabel(rows[0].control, zone)}
        </span>
      </div>
      <div style={{ display: 'grid', gap: '6px' }}>
        {rows.map(({ item, itemIndex, control }) => {
          if (item.outsideEstimate || ['no_estimate_material','consumable_outside_estimate'].includes(control.status) ||
              control.canonicalMatchType==='fuzzy' || (control.matchedWithDifferentUnit>0 && !control.matchedRows)) {
            return <p key={itemIndex}>{item.materialName} · вне сметы{control.matchedWithDifferentUnit>0 && ' · Единица измерения отличается от сметы'}</p>;
          }
          const [color, bg, border] = statusStyle(control.status);
          const unit = item.unit || control.unit || '';
          const showWork = control.status === 'composite_work_material' && control.workName
            && String(control.workName).trim() !== materialTitleWork(item);
          return (
            <div key={itemIndex} style={{ padding: '8px', borderRadius: '7px', border: '1px solid ' + border, backgroundColor: bg }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                {items.length > 1 && <b style={{ color: C.text, fontSize: '12px' }}>Позиция {itemIndex + 1}</b>}
                <span style={{ color, fontSize: '11px', fontWeight: 700 }}>{statusText(control.status)}</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: '6px', fontSize: '11px', color: C.textSec }}>
                <span>План: <b style={{ color: C.text }}>{fmtQty(control.plannedQty)} {unit}</b></span>
                <span>На объекте: <b style={{ color: C.text }}>{fmtQty(control.stockQty)} {unit}</b></span>
                <span>В заявках: <b style={{ color: C.text }}>{fmtQty(control.requestedQty)} {unit}</b></span>
                <span>Остаток: <b style={{ color }}>{fmtQty(control.remainingQty)} {unit}</b></span>
                <span>После заявки: <b style={{ color }}>{fmtQty(control.remainingAfterRequest)} {unit}</b></span>
                {!['прораб','кладовщик'].includes(role) && control.plannedSum > 0 && <span>По смете: <b style={{ color: C.text }}>{formatRub(Number(control.plannedSum))}</b></span>}
                {showWork && <span>Работа: <b style={{ color: C.text }}>{control.workName}</b></span>}
                {control.status === 'composite_work_material' && control.sectionName && <span>Раздел: <b style={{ color: C.text }}>{control.sectionName}</b></span>}
              </div>
              {control.controlMessage && <p style={{ margin: '6px 0 0', color: C.textSec, fontSize: '11px', lineHeight: 1.35 }}>{control.controlMessage}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}


export function RecipientDiagnosticsPanel({ C, badge, btnB, rows, onOpenSupplierLink, API, onRefresh, canRetry }) {
  const zone = useCompanyZone();
  if (!rows) return null;
  if (rows.length === 0) {
    return (
      <div style={{ padding: '8px 10px', backgroundColor: C.warningLight, borderRadius: '6px', border: '1px solid ' + C.warningBorder, marginBottom: '8px', fontSize: '11px', color: C.text }}>
        Получатели КП не зафиксированы. Запрос мог быть создан до диагностики или КП ещё не запрашивалось.
      </div>
    );
  }

  return (
    <div style={{ padding: '8px 10px', backgroundColor: C.bg, borderRadius: '6px', border: '1px solid ' + C.border, marginBottom: '8px' }}>
      <b style={{ color: C.text, fontSize: '11px', display: 'block', marginBottom: '6px' }}>Доступ и уведомления поставщиков</b>
      <p style={{ color: C.textMuted, fontSize: '10px', margin: '0 0 6px' }}>Связанный кабинет, передача SMTP и очередь MAX — разные этапы. Доставка и прочтение не подтверждены.</p>
      {rows.map(row => {
        const visible = Boolean(row.visibleToSupplier);
        const accessConfirmed = visible && row.approvalComplete === true;
        const accountLinked = Boolean(row.supplierUserId || visible);
        const guestQuote = !accountLinked && row.guestQuote === true;
        const supplierName = row.targetSupplierName || row.supplierName || 'Поставщик без названия';
        const groupIds = Array.isArray(row.supplierGroupIds) ? row.supplierGroupIds.filter(Boolean) : [];
        const offerStatuses = Array.isArray(row.offerStatuses) ? row.offerStatuses : [];
        const statusSummary = supplierRecipientStatusSummary(offerStatuses);
        const linkAction = supplierRecipientLinkAction(row);
        return (
          <div key={row.id || supplierName} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px', padding: '5px 0', borderTop: '1px solid ' + C.border }}>
            <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <p style={{ color: C.text, margin: 0, fontSize: '11px', fontWeight: 700 }}>{supplierName}</p>
              <p style={{ color: accountLinked || guestQuote ? C.textMuted : C.danger, margin: '2px 0 0', fontSize: '10px' }}>
                {accountLinked
                  ? 'Кабинет найден' + (row.supplierUserId ? ' · пользователь #' + row.supplierUserId : '')
                  : (guestQuote ? 'Кабинет не требуется для ответа' : (row.problemReason || 'Кабинет поставщика не связан'))}
                {groupIds.length > 1 ? ' · группа карточек: ' + groupIds.join(', ') : ''}
              </p>
              {row.approvalComplete === false && (
                <p style={{ color: C.warning, margin: '3px 0 0', fontSize: '11px' }}>{row.approvalBlockReason || 'Заявка ещё не утверждена. Доступ к запросу закрыт.'}</p>
              )}
              <p style={{ color: C.textSec, margin: '3px 0 0', fontSize: '11px' }}>Доступ к запросу: {guestQuote && row.approvalComplete === true ? 'по ссылке из письма' : accessConfirmed ? 'разрешён' : 'не подтверждён'}</p>
              <p style={{ color: C.textSec, margin: '3px 0 0', fontSize: '11px' }}>Email: {supplierEmailNotificationLabel(row)}</p>
              <SupplierEmailAttempts key={String(row.companyId) + ':' + row.id} row={row} API={API} onRefresh={onRefresh} canRetry={canRetry} />
              {row.emailSentAt && <p style={{ color: C.textMuted, margin: '2px 0 0', fontSize: '10px' }}>{row.emailNotificationStatus === 'Отправлено' ? 'Дата передачи SMTP' : 'Сохранённая отметка email'}: <time dateTime={row.emailSentAt}>{companyStamp(row.emailSentAt,zone)}</time></p>}
              <p style={{ color: C.textSec, margin: '3px 0 0', fontSize: '11px' }}>MAX: {supplierMaxNotificationLabel(row)}</p>
              {row.maxOutboxId && <p style={{ color: C.textMuted, margin: '2px 0 0', fontSize: '10px' }}>{row.maxQueueEvidence === 'unconfirmed' ? 'Сохранённый номер очереди MAX' : 'Запись очереди MAX'} #{row.maxOutboxId}</p>}
              {row.maxQueueEvidence === 'unconfirmed' && <p style={{color:C.warning,fontSize:'11px'}}>Запись очереди MAX не подтверждена. Эта проверка не отправляет сообщения повторно.</p>}
              {row.maxQueueEvidence === 'matched' && <>
                {Number.isInteger(row.maxFailedAttempts) && <p style={{color:C.textMuted,fontSize:'10px'}}>Неудачных попыток MAX: {row.maxFailedAttempts}</p>}
                {[[row.maxQueueCreatedAt, 'Поставлено в очередь MAX'], [row.maxFailedAt, 'Последняя ошибка MAX'], [row.maxSentAt, 'Передано MAX'], [row.maxQueueUpdatedAt, 'Статус MAX обновлён']].filter(([value]) => value).map(([value, label]) => <p key={label} style={{color:C.textMuted,fontSize:'10px'}}>{label}: <time dateTime={value}>{companyStamp(value,zone)}</time></p>)}
              </>}
              {row.maxQueuedAt && row.maxQueueEvidence !== 'matched' && <p style={{color:C.textMuted,fontSize:'10px'}}>Историческая отметка очереди: <time dateTime={row.maxQueuedAt}>{companyStamp(row.maxQueuedAt,zone)}</time></p>}
              {statusSummary && (
                <p style={{ color: C.textMuted, margin: '2px 0 0', fontSize: '10px' }}>КП: {statusSummary}</p>
              )}
              {!accountLinked && !guestQuote && (
                <p style={{ color: C.warning, margin: '3px 0 0', fontSize: '10px', lineHeight: 1.35 }}>
                  Нужно связать карточку поставщика #{row.targetSupplierId || row.supplierId} с пользователем роли поставщик в разделе «Поставщики».
                </p>
              )}
              {!accountLinked && !guestQuote && linkAction && typeof onOpenSupplierLink === 'function' && (
                <button
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenSupplierLink(linkAction);
                  }}
                  style={{ ...btnB, padding: '4px 8px', fontSize: '10px', marginTop: '5px' }}
                >
                  Связать кабинет
                </button>
              )}
            </div>
            <span style={badge(accountLinked ? C.success : C.danger, accountLinked ? C.successLight : C.dangerLight, accountLinked ? C.successBorder : C.dangerBorder)}>
              {accountLinked ? 'Кабинет связан' : 'Кабинет не связан'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function DispatchEvidence({offer,rows,zone}) {
  const target = Number(offer.supplierId);
  const matches = (rows||[]).filter(r=>target>0 && [r.supplierId,r.targetSupplierId,...(r.supplierGroupIds||[])].some(id=>Number(id)===target));
  if(matches.length!==1) return <span> · Каналы не подтверждены. Обновите КП и уведомления.</span>;
  const row=matches[0];
  const email=row.emailNotificationStatus || '';
  const state=row.actualMaxQueueStatus;
  const unlinked = !state && !row.maxOutboxId && row.maxNotificationStatus === 'MAX не привязан';
  const failed = /ошиб|отклон|не настроен/i.test(email) || state==='failed';
  const smtp = email==='Отправлено' ? 'отправлено' : /ошиб|отклон|не настроен/i.test(email) ? 'ошибка' :
    /не подтверждён/.test(email) ? 'ждёт проверки' : email;
  const max = {sent:'отправлено',sending:'ждёт проверки',failed:'ошибка',queued:'в очереди',cancelled:'отменено'}[state];
  return <span>
    {email && <span> · Почта — {smtp}{row.emailSentAt && ' '+companyStamp(row.emailSentAt,zone)}</span>}
    {(state || row.maxOutboxId || row.maxNotificationStatus) && <span> · MAX — {unlinked ? 'не привязан' : max || 'ждёт проверки'}
      {(row.maxSentAt || row.maxFailedAt) && ' '+companyStamp(row.maxSentAt || row.maxFailedAt,zone)}</span>}
    {!email && !state && !row.maxOutboxId && !row.maxNotificationStatus && ' · Нет сведений об отправке'}
    {failed && ' · Свяжитесь другим способом или повторите вручную после подтверждённого отказа.'}
    {(state==='sent' || email==='Отправлено') && ' · Доставка адресату не подтверждена.'}
  </span>;
}

export function OffersBlock({
  user,
  API,
  C,
  btnG,
  btnB,
  btnGr,
  btnR,
  badge,
  request,
  companyContext,
  supplierOffers,
  compareResultByReq,
  compareLoadingReqId,
  runCompareKp,
  suppliers,
  fileSrc,
  parseOfferItems,
  selectSupplierOffer,
  rejectSupplierOffer,
  withdrawSupplierOffer,
  canApprove,
  canChooseOffer = canApprove,
  onOpenSupplierLink,
}) {
  const zone = useCompanyZone();
  const scope = JSON.stringify([API, user?.id, user?.role, request.id, request.companyId,
    companyContext?.mode, companyContext?.selectedCompanyId, companyContext?.selectedCompany?.companyId,
    companyContext?.selectedCompany?.role]);
  const recipientCheck = useSupplierOfferCheck({ API, scope, requestId: request.id, supplierOffers });
  const restricted = ['прораб','кладовщик','технадзор','стройконтроль'].includes(companyContext?.selectedCompany?.role || user?.role);
  const offers = restricted ? recipientCheck.offers.map(({id,requestId,supplierId,status,requestedAt,respondedAt})=>
    ({id,requestId,supplierId,status,requestedAt,respondedAt})) : recipientCheck.offers;
  const { active: activeOffers, history: historyOffers } = splitSupplierOffersByStatus(offers);
  if (offers.length === 0 && recipientCheck.status === 'idle') return null;

  const winner = activeOffers.find(o => o.status === 'Утверждено');
  const receivedOffers = activeOffers.filter(o => o.status === 'Получено' || o.status === 'Утверждено');
  const compareResult = restricted ? null : compareResultByReq[request.id];
  const compareLoading = compareLoadingReqId === request.id;
  const selectableOffers = canChooseOffer && !restricted && !winner
    ? receivedOffers.filter(offer => offer.status === 'Получено')
    : [];

  function showOffer(offerId) {
    const card = document.getElementById(`request-${request.id}-offer-${offerId}`);
    card?.scrollIntoView?.({ block: 'center' });
    card?.focus({ preventScroll: true });
  }

  function chooseComparedOffer(offerId) {
    const offer = selectableOffers.find(candidate => candidate.id === offerId);
    if (!offer) return;
    if (offer.requestedItemsJson) {
      // Preserve the review of individual positions and their existing confirmation.
      showOffer(offer.id);
      return;
    }
    void selectSupplierOffer(offer.id);
  }
  const offerCounterText = ['loading', 'error'].includes(recipientCheck.status) ? '—' : activeOffers.length + ' активн.' + (historyOffers.length ? ' · история ' + historyOffers.length : '');

  const renderOffer = (o, compact = false) => {
    const isWin = o.status === 'Утверждено';
    const isRecommended = !compareResult?.error && compareResult?.bestOfferId === o.id && o.status === 'Получено';
    const isWait = o.status === 'Ожидает ответа';
    const isRej = o.status === 'Отклонено';
    const isWithdrawn = o.status === 'Отозвано';
    const stC = isWin ? C.success : isRej ? C.danger : isWithdrawn ? C.textMuted : isWait ? C.warning : C.info;
    const stBg = isWin ? C.successLight : isRej ? C.dangerLight : isWithdrawn ? C.bg : isWait ? C.warningLight : C.infoLight;
    const stBd = isWin ? C.successBorder : isRej ? C.dangerBorder : isWithdrawn ? C.border : isWait ? C.warningBorder : C.infoBorder;

    return (
      <div id={`request-${request.id}-offer-${o.id}`} role="group" aria-label={`КП №${o.id}`} tabIndex={-1} key={o.id} style={{ padding: compact ? '8px' : '10px', backgroundColor: stBg, borderRadius: '6px', marginBottom: '6px', border: '1.5px solid ' + stBd, opacity: compact ? 0.92 : 1 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: '200px' }}>
            <b style={{ fontSize: compact ? '12px' : '13px', color: C.text }}>{offerPartyName(o, suppliers)}{isRecommended && <span style={{ marginLeft: '6px', fontSize: '12px', color: C.success }}>Лучшее по сравнению</span>}</b>
            {o.pricePerUnit || o.totalPrice ? (
              <p style={{ color: C.textSec, margin: '2px 0', fontSize: '12px' }}>
                {o.pricePerUnit ? formatRub(Number(o.pricePerUnit)) + '/ед' : ''}
                {o.totalPrice ? ' · итого ' + formatRub(Number(o.totalPrice)) : ''}
                {o.deliveryDays ? ' · ' + o.deliveryDays + ' дн.' : ''}
              </p>
            ) : isWait && <p style={{ color: C.textMuted, margin: '2px 0', fontSize: '12px', fontStyle: 'italic' }}>Поставщик ещё не ответил...</p>}
            {o.paymentTerms && <p style={{ color: C.textMuted, margin: 0, fontSize: '11px' }}>💳 {o.paymentTerms}{o.vatIncluded === false ? ' · без НДС' : ' · с НДС'}{o.validUntil ? ' · до ' + formatRuDate(o.validUntil) : ''}</p>}
            {o.supplierMessage && <p style={{ color: C.textSec, margin: '4px 0 0', fontSize: '11px', fontStyle: 'italic' }}>💬 «{o.supplierMessage}»</p>}
            {o.pdfUrl && <SupplierDocumentButton url={o.pdfUrl} fileSrc={fileSrc} label="Открыть предложение"/>}
            <OfferItemsDetails C={C} offer={o} parseOfferItems={parseOfferItems} />
          </div>
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={badge(stC, stBg, stBd)}>{o.status}</span>
            {isWin && <p style={{ color: C.success, margin: '4px 0 0', fontSize: '12px' }}>Заказ поставщику уже создан</p>}
            {o.status === 'Получено' && canChooseOffer && !compact && (
              <>
                {o.requestedItemsJson ? <OfferLineSelection supplierName={offerPartyName(o, suppliers)} offer={o} offers={activeOffers} onSelect={selectSupplierOffer} C={C} buttonStyle={btnGr}/>
                  : <SubmitButton pendingLabel="Выбираем…" onClick={() => selectSupplierOffer(o.id)} style={{ ...btnGr, padding: '3px 8px', fontSize: '11px' }}><Check size={11} />Выбрать</SubmitButton>}
                <SubmitButton aria-label="Отклонить" title="Отклонить" onClick={() => rejectSupplierOffer(o.id)} style={{ ...btnR, padding: '3px 8px', fontSize: '11px' }}><X size={11} /></SubmitButton>
              </>
            )}
            {o.status === 'Ожидает ответа' && canChooseOffer && !compact && (
              <button onClick={() => withdrawSupplierOffer(o.id, 'Отозвать запрос КП у поставщика?')} style={{ ...btnG, padding: '3px 8px', fontSize: '11px' }}><X size={11} />Отозвать</button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div style={{ borderTop: '1.5px dashed ' + C.border, paddingTop: '10px', marginTop: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px', flexWrap: 'wrap' }}>
        <div>
          <b style={{ color: C.text, fontSize: '12px' }}>📊 КП от поставщиков ({offerCounterText}){winner ? ' · ✅ выбрано' : ''}</b>
          {winner && <QuoteChoiceJournal API={API} offerId={winner.id} color={C.textSec} />}
        </div>
        {!restricted && canChooseOffer && !winner && (
          <button onClick={() => runCompareKp(request.id)} disabled={compareLoading || receivedOffers.length < 2} style={{ ...btnGr, padding: '4px 10px', fontSize: '11px', opacity: compareLoading ? 0.6 : 1 }}>
            <Bot size={11} />{compareLoading ? 'Сравниваем предложения…' : 'Сравнить предложения'}
          </button>
        )}
        {canChooseOffer && (
          <button onClick={recipientCheck.reload} disabled={recipientCheck.status === 'loading'} style={{ ...btnG, padding: '4px 10px', fontSize: '11px', opacity: recipientCheck.status === 'loading' ? 0.6 : 1 }}>
            {recipientCheck.status === 'loading' ? 'Обновляю…' : 'Обновить КП и уведомления'}
          </button>
        )}
      </div>
      {!restricted && canChooseOffer && !winner && <QuoteComparisonHint C={C} count={receivedOffers.length}/>}
      <CommercialComparison C={C} compareResult={compareResult} hasSelectedOffer={Boolean(winner)}
        onShowOffer={showOffer} selectableOfferIds={selectableOffers.map(offer => offer.id)} onChooseOffer={chooseComparedOffer} />
      {recipientCheck.status === 'loading' && <p role='status'>Обновляем КП и сведения об уведомлениях…</p>}
      {recipientCheck.error && (
        <div role='alert' style={{ padding: '8px 10px', backgroundColor: C.dangerLight, borderRadius: '6px', border: '1px solid ' + C.dangerBorder, marginBottom: '8px', fontSize: '11px', color: C.danger }}>
          {recipientCheck.error}
        </div>
      )}
      <RecipientDiagnosticsPanel C={C} badge={badge} btnB={btnB} rows={recipientCheck.rows} onOpenSupplierLink={onOpenSupplierLink} API={API} onRefresh={recipientCheck.reload} canRetry={canApprove} />
      {activeOffers.length === 0 && historyOffers.length > 0 && (
        <div style={{ padding: '8px 10px', backgroundColor: C.warningLight, borderRadius: '6px', border: '1px solid ' + C.warningBorder, marginBottom: '8px', fontSize: '11px', color: C.text }}>
          Активных КП нет. Последние отозванные и отклоненные предложения сохранены ниже в истории.
        </div>
      )}
      {canChooseOffer && offers.length > 0 && <section aria-label="Кому ушёл запрос">
        <b>Кому ушёл запрос</b>
        {offers.map(o => <p key={o.id} style={{fontSize:12,overflowWrap:'anywhere'}}>
          {offerPartyName(o, suppliers)}
          <DispatchEvidence offer={o} rows={recipientCheck.rows || request.dispatchEvidence} zone={zone}/>
          {' · '}{companyStamp(o.requestedAt,zone)}{' · '}{o.status}
          {o.respondedAt && ' · ответ ' + companyStamp(o.respondedAt,zone)}
        </p>)}
      </section>}
      {activeOffers.map(o => renderOffer(o))}
      {winner && <React.Suspense fallback={null}><SupplierOfferContractPreparation API={API} user={user} companyContext={companyContext} request={request} offer={winner}/></React.Suspense>}
      {historyOffers.length > 0 && (
        <details style={{ marginTop: activeOffers.length ? '6px' : '0' }}>
          <summary style={{ cursor: 'pointer', color: C.textSec, fontSize: '11px', fontWeight: 700, padding: '6px 0' }}>
            История КП: отозванные и отклоненные ({historyOffers.length})
          </summary>
          <div style={{ marginTop: '4px' }}>
            {historyOffers.map(o => renderOffer(o, true))}
          </div>
        </details>
      )}
    </div>
  );
}

function RejectReasonBlock({
  C,
  inp,
  btnR,
  btnG,
  request,
  supplyRejectReason,
  setSupplyRejectReason,
  rejectSupply,
  setSupplyRejectId,
}) {
  return (
    <div style={{ borderTop: '1.5px solid ' + C.dangerBorder, paddingTop: '12px', marginTop: '10px' }}>
      <b style={{ color: C.danger, fontSize: '12px', display: 'block', marginBottom: '6px' }}>Причина отказа:</b>
      <textarea value={supplyRejectReason} onChange={e => setSupplyRejectReason(e.target.value)} placeholder="Например: уже есть на складе" style={{ ...inp, height: '50px', resize: 'vertical' }} />
      <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px' }}>
        <SubmitButton onClick={() => rejectSupply(request.id)} style={{ ...btnR, fontSize: '12px', padding: '5px 12px' }}><X size={12} />Отклонить заявку</SubmitButton>
        <button onClick={() => { setSupplyRejectId(null); setSupplyRejectReason(''); }} style={{ ...btnG, fontSize: '12px', padding: '5px 12px' }}>Отмена</button>
      </div>
    </div>
  );
}

export function SupplyRequestCard(props) {
  const {
    API,
    C,
    card,
    inp,
    btnO,
    btnG,
    btnB,
    btnGr,
    btnR,
    badge,
    request,
    user,
    companyContext,
    projects,
    technicalComparisonEnabled,
    technicalComparisonAllowedCompanyIds,
    statusColors,
    parseSupplyItems,
    renderSupplyRequestOrigin,
    supplyRequestOrigin,
    supplyExpandedId,
    setSupplyExpandedId,
    canConfirmProrab,
    canApprove,
    refreshData,
    confirmSupplyAsProrab,
    approveSupplyAsDirector,
    openRequestKpModal,
    loadSupplyStockCheck,
    setSupplyRejectId,
    supplyRejectId,
    supplyRejectReason,
    setSupplyRejectReason,
    rejectSupply,
    cancelSupply,
    supplyStockCheck,
    askSupplyAi,
    supplyAiLoading,
    supplyAiText,
    supplierOffers,
    compareResultByReq,
    compareLoadingReqId,
    runCompareKp,
    suppliers,
    fileSrc,
    parseOfferItems,
    selectSupplierOffer,
    rejectSupplierOffer,
    withdrawSupplierOffer,
    onOpenSupplierLink,
  } = props;

  const zone = useCompanyZone();
  const director = (companyContext?.selectedCompany?.role || user?.role)==='директор';
  const mayApprove = !request.outsideEstimate || director;
  const [reason,setReason]=React.useState(null);
  const [cancelling,setCancelling]=React.useState(false);
  const [savingDestination,setSavingDestination]=React.useState(false);
  const [destinationError,setDestinationError]=React.useState('');
  const [stC, stBg, stBd] = statusColors(request.status);
  const isMine = request.createdBy === user.name || request.requestedById === user.id;
  const expanded = supplyExpandedId === request.id;
  const urgC = request.urgency === 'срочная' ? C.danger : request.urgency === 'низкая' ? C.textMuted : C.warning;
  const urgBg = request.urgency === 'срочная' ? C.dangerLight : request.urgency === 'низкая' ? C.bg : C.warningLight;
  const urgBd = request.urgency === 'срочная' ? C.dangerBorder : request.urgency === 'низкая' ? C.border : C.warningBorder;
  const items = parseSupplyItems(request);
  const displayedWorkNames = items.flatMap(item => {
    const control = item.estimateControl || item.estimate_control;
    if (control?.status !== 'composite_work_material') return [];
    return [materialTitleWork(item), String(control.workName || '').trim()].filter(Boolean);
  });
  const supplierOffersForRequest = (supplierOffers || []).filter(o =>
    o.requestId === request.id && !['Отклонено', 'Отозвано'].includes(o.status)
  );
  const selectedSupplierCount = Array.isArray(request.selectedSuppliers)
    ? request.selectedSuppliers.filter(Boolean).length
    : (String(request.selectedSuppliers || '').match(/\d+/g) || []).length;
  const chosen = ['КП запрошены','Утверждена'].includes(request.status)
    && supplierOffersForRequest.some(o => o.status === 'Утверждено');
  const effectiveRole = companyContext?.selectedCompany?.role || user?.role;
  const canDispatchKp = !['Отклонена','Отменена'].includes(request.status)
    && ['директор', 'зам_директора', 'снабженец'].includes(effectiveRole);
  const needsSupplierDispatch = ['Утверждена', 'КП запрошены'].includes(request.status) && supplierOffersForRequest.length === 0;
  const canEditDestination = Number(companyContext?.selectedCompanyId || companyContext?.selectedCompany?.companyId || 0) === Number(request.companyId)
    && Number(request.companyId) > 0 && companyContext?.mode !== 'all_companies'
    && DESTINATION_ROLES.includes(effectiveRole) && request.project !== 'Основной склад'
    && !['Отклонена','Отменена','Получено','Принято'].includes(request.status);
  const setDestination = async target => {
    if (!canEditDestination || savingDestination || target === (request.deliveryWarehouseTarget || defaultDestination(request.project))) return;
    setSavingDestination(true); setDestinationError('');
    try {
      const response = await fetch((API || '') + '/supply-requests/' + request.id, {
        method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_delivery_target', companyId: request.companyId, deliveryWarehouseTarget: target }),
      });
      const data = await response.json();
      if (!response.ok || String(data?.id) !== String(request.id)) {
        throw new Error(typeof data?.detail === 'string' ? data.detail : 'Изменение не подтверждено. Обновите заявку.');
      }
      await refreshData?.('supply');
    } catch (error) {
      setDestinationError(error.message || 'Не удалось изменить склад назначения');
    } finally {
      setSavingDestination(false);
    }
  };

  return (
    <article id={'supply-request-' + request.id} aria-label={'Заявка #' + request.id} style={{ ...card, padding: '14px', marginBottom: '8px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 280px' }}>
          {items.length <= 1 ? (() => {
            const it = items[0] || { materialName: request.materialName, quantity: request.quantity, unit: request.unit };
            return (
              <>
                <b style={{ color: C.text, fontSize: '14px' }}>{supplyDisplayName(it.materialName || it.name) || 'Материал'}</b>
                <p style={{ color: C.textSec, margin: '3px 0', fontSize: '12px' }}>{fmtQty(it.quantity) + ' ' + m29DisplayUnit(it.materialName || it.name, it.unit) + ' · 🏗 ' + (request.project || '—')}</p>
              </>
            );
          })() : (
            <>
              <b style={{ color: C.text, fontSize: '14px' }}>📋 Заявка из {items.length} позиций <span style={{ color: C.textSec, fontSize: '12px', fontWeight: '400' }}>· 🏗 {request.project || '—'}</span></b>
              <ol style={{ margin: '4px 0 6px', paddingLeft: '20px', color: C.text, fontSize: '12px' }}>
                {items.map((it, i) => <li key={i} style={{ marginBottom: '2px' }}>{supplyDisplayName(it.materialName || it.name) || 'Материал'} <span style={{ color: C.textSec }}>— {fmtQty(it.quantity)} {m29DisplayUnit(it.materialName || it.name, it.unit)}</span></li>)}
              </ol>
            </>
          )}
          <p style={{ color: C.textMuted, margin: '0', fontSize: '11px' }}><span>Заявка #{request.id}</span>{' · ' + companyStamp(request.createdAt || request.date,zone) + (supplyAuthorLabel(request.createdBy, request.requestedByRole) ? ' · ' + supplyAuthorLabel(request.createdBy, request.requestedByRole) : '')}</p>
          <SupplyDestinationField project={request.project} role={effectiveRole} value={request.deliveryWarehouseTarget}
            onChange={canEditDestination ? setDestination : undefined} disabled={savingDestination} style={inp}/>
          {destinationError && <p role="alert">{destinationError}</p>}
          {renderSupplyRequestOrigin(request, { omitWorkNames: displayedWorkNames })}
          {request.notes && !supplyRequestOrigin(request) && <p style={{ color: C.textSec, margin: '4px 0 0', fontSize: '11px', fontStyle: 'italic' }}>«{request.notes}»</p>}
          {request.outsideEstimate && <p><b>Вне сметы</b>
            {['Новая','Подтверждена прорабом'].includes(request.status) && ' · ждёт решения директора'}</p>}
          {request.dispatchFailed && canDispatchKp && <p role="alert">Заявка утверждена. Рассылка не создана. Запросите КП вручную.</p>}
          {request.status === 'Отменена' && request.rejectReason && <p>{request.rejectReason}</p>}
          {request.category?.trim() && ['Новая', 'Подтверждена прорабом'].includes(request.status) && (
            <p style={{ color: C.textSec, fontSize: '12px' }}>
              После утверждения запрос КП получат все активные поставщики категории «{request.category}».
            </p>
          )}
          {request.status === 'Утверждена' && needsSupplierDispatch && !canDispatchKp && (
            <p role="status">Заявка утверждена. Запрос поставщикам отправит снабженец, заместитель или директор.</p>
          )}
          {needsSupplierDispatch && canDispatchKp && (
            <p style={{ color: C.warning, backgroundColor: C.warningLight, border: '1px solid ' + C.warningBorder, borderRadius: '6px', padding: '6px 8px', margin: '6px 0 0', fontSize: '11px' }}>
              {!request.dispatchFailed && (request.dispatchReason || (request.category?.trim() ? 'Для категории нет доступных поставщиков' : 'Не указана категория поставщиков'))} · Поставщикам не отправлено{selectedSupplierCount > 0 ? ': выбрано ' + selectedSupplierCount + ', но КП-запросы не созданы' : ''}. Нажмите «Запросить КП».
            </p>
          )}
          {request.status === 'Отклонена' && request.rejectReason && <p style={{ color: C.danger, margin: '4px 0 0', fontSize: '11px' }}>❌ Причина: {request.rejectReason}</p>}
          {request.prorabName && <p style={{ color: C.textMuted, margin: '2px 0 0', fontSize: '10px' }}>✅ Подтвердил заявку: {request.prorabName}</p>}
          {request.directorName && <p style={{ color: C.textMuted, margin: '2px 0 0', fontSize: '10px' }}>👑 Директор: {request.directorName}</p>}
          {!['Отклонена','Отменена'].includes(request.status) && <SupplyEstimateControlBlock C={C} items={items} role={effectiveRole} />}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', alignItems: 'flex-end' }}>
          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
            {request.urgency && request.urgency !== 'обычная' && <span style={badge(urgC, urgBg, urgBd)}>{request.urgency === 'срочная' ? '🔴 Срочно' : '🟢 Не срочно'}</span>}
            <span style={badge(stC, stBg, stBd)}>{chosen ? 'КП выбрано / к заказу' : request.status}</span>
          </div>
          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {request.status === 'Новая' && mayApprove && canConfirmProrab && (
              <SubmitButton onClick={() => confirmSupplyAsProrab(request.id)} style={{ ...btnGr, padding: '4px 10px', fontSize: '11px' }}>
                <Check size={11} />
                Утвердить
              </SubmitButton>
            )}
            {request.status === 'Подтверждена прорабом' && mayApprove && canApprove && (
              <SubmitButton onClick={() => approveSupplyAsDirector(request.id)} style={{ ...btnGr, padding: '4px 10px', fontSize: '11px' }}><Check size={11} />Утвердить</SubmitButton>
            )}
            {(request.status === 'Утверждена' || request.status === 'КП запрошены') && canDispatchKp && (
              <button onClick={() => openRequestKpModal(request.id)} style={{ ...btnO, padding: '4px 10px', fontSize: '11px' }}>📨 Запросить КП</button>
            )}
            {(request.status === 'Новая' || request.status === 'Подтверждена прорабом') && (canConfirmProrab || canApprove) && (
              <button onClick={async () => {
                if (expanded) {
                  setSupplyExpandedId(null);
                  return;
                }
                setSupplyExpandedId(request.id);
                await loadSupplyStockCheck(request.id);
              }} style={{ ...btnB, padding: '4px 10px', fontSize: '11px' }}><Bot size={11} />Склад / AI</button>
            )}
            {(request.status === 'Новая' || request.status === 'Подтверждена прорабом') && (canConfirmProrab || canApprove) && (
              <button onClick={() => setSupplyRejectId(request.id)} style={{ ...btnR, padding: '4px 10px', fontSize: '11px' }}><X size={11} />Отклонить</button>
            )}
            {director && ['Утверждена','КП запрошены'].includes(request.status) && (
              reason === null ? <button type="button" style={btnR} onClick={()=>setReason('')}>Отменить заявку</button> :
              <form onSubmit={async event=>{
                event.preventDefault();
                if (!reason.trim() || cancelling) return;
                setCancelling(true);
                try { if (await cancelSupply(request.id,reason.trim())) setReason(null); }
                finally { setCancelling(false); }
              }}>
                <label>Причина отмены<input required maxLength={500} style={inp} value={reason} onChange={e=>setReason(e.target.value)}/></label>
                <button type="submit" style={btnR} disabled={!reason.trim()||cancelling}>Подтвердить отмену</button>
                <button type="button" style={btnG} disabled={cancelling} onClick={()=>setReason(null)}>Назад</button>
              </form>
            )}
            {isMine && user?.role !== 'главный_инженер' && (request.status === 'Новая' || request.status === 'Подтверждена прорабом') && (
              <SubmitButton pendingLabel="Отменяем…" onClick={() => cancelSupply(request.id)} style={{ ...btnG, padding: '4px 10px', fontSize: '11px' }}>Отменить</SubmitButton>
            )}
            {canDispatchKp && (
              <label style={{display:'inline-flex', alignItems:'center', gap:'6px', fontSize:'11px', color:C.text}}>
                <input
                  type="checkbox"
                  aria-label="Показать поставщику данные доставки"
                  checked={Boolean(request.showSupplierDelivery)}
                  onChange={async (event) => {
                    const enabled = event.target.checked;
                    const response = await fetch((API || '') + '/supply-requests/' + request.id + '/supplier-delivery-visibility', {
                      method: 'PUT',
                      credentials: 'include',
                      headers: {'Content-Type': 'application/json'},
                      body: JSON.stringify({enabled}),
                    });
                    const data = await response.json().catch(() => ({}));
                    if (!response.ok) {
                      alert(typeof data.detail === 'string' ? data.detail : 'Не удалось изменить видимость доставки');
                      return;
                    }
                    if (typeof refreshData === 'function') refreshData();
                  }}
                />
                Показать поставщику данные доставки
              </label>
            )}
            {canDispatchKp && (!String(request.deliveryAddress || request.address || '').trim() || !String(request.deliveryWindow || '').trim()) && (
              <p style={{flexBasis:'100%', margin:'4px 0 0', fontSize:'11px', color:C.warning || '#b45309'}}>Заполните адрес и окно приёмки, иначе поставщик их не увидит</p>
            )}
          </div>
        </div>
      </div>
      {supplyRejectId === request.id && (
        <RejectReasonBlock
          C={C}
          inp={inp}
          btnR={btnR}
          btnG={btnG}
          request={request}
          supplyRejectReason={supplyRejectReason}
          setSupplyRejectReason={setSupplyRejectReason}
          rejectSupply={rejectSupply}
          setSupplyRejectId={setSupplyRejectId}
        />
      )}
      {expanded && (
        <StockCheckBlock
          C={C}
          btnGr={btnGr}
          request={request}
          supplyStockCheck={supplyStockCheck}
          askSupplyAi={askSupplyAi}
          supplyAiLoading={supplyAiLoading}
          supplyAiText={supplyAiText}
        />
      )}
      <OffersBlock
        user={user}
        API={API}
        C={C}
        btnG={btnG}
        btnB={btnB}
        btnGr={btnGr}
        btnR={btnR}
        badge={badge}
        request={request}
        companyContext={companyContext}
        projects={projects}
        technicalComparisonEnabled={technicalComparisonEnabled}
        technicalComparisonAllowedCompanyIds={technicalComparisonAllowedCompanyIds}
        supplierOffers={supplierOffers}
        compareResultByReq={compareResultByReq}
        compareLoadingReqId={compareLoadingReqId}
        runCompareKp={runCompareKp}
        suppliers={suppliers}
        fileSrc={fileSrc}
        parseOfferItems={parseOfferItems}
        selectSupplierOffer={selectSupplierOffer}
        rejectSupplierOffer={rejectSupplierOffer}
        withdrawSupplierOffer={withdrawSupplierOffer}
        canApprove={canApprove}
        canChooseOffer={props.canChooseOffer}
        onOpenSupplierLink={onOpenSupplierLink}
      />
    </article>
  );
}
