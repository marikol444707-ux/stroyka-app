import React, { useEffect, useState } from 'react';
import { API } from '../../api';
import { formatRub } from '../../utils/formatMoney';
import { customerSettlementPrint } from './settlementPrint';

const cards = settlement => ([
  ['Сумма договора', settlement.contractAmount],
  ['Принято по КС-3', settlement.acceptedAmount],
  ['Оплачено заказчиком', settlement.paidAmount],
  ['Зачёт аванса', settlement.advanceCredited],
  ['Удержания', settlement.retentionAmount],
  ['Остаток долга заказчика', settlement.remainingDebt],
]);

export default function CustomerSettlementPanel({
  project, C, card, btnG, showPreview, compact = false, onLoaded, reloadToken = 0,
}) {
  const [settlement, setSettlement] = useState(null);
  const [issue, setIssue] = useState('');
  const companyId = Number(project?.companyId ?? project?.company_id);
  const projectId = Number(project?.id);
  useEffect(() => {
    if (!Number.isSafeInteger(companyId) || companyId <= 0 || !Number.isSafeInteger(projectId) || projectId <= 0) {
      setIssue('Выберите компанию и объект для окончательного расчёта.');
      setSettlement(null);
      return undefined;
    }
    let cancelled = false;
    setIssue('');
    if (typeof fetch !== 'function') {
      setSettlement(null);
      setIssue('Не удалось загрузить окончательный расчёт.');
      return undefined;
    }
    Promise.resolve(fetch(API + '/projects/' + projectId + '/customer-settlement', {
      credentials: 'include',
      cache: 'no-store',
      headers: { 'X-Company-Id': String(companyId), 'X-Company-Mode': 'company' },
    })).then(async response => {
      if (!response || typeof response.json !== 'function') {
        throw new Error('Не удалось загрузить окончательный расчёт.');
      }
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Не удалось загрузить окончательный расчёт.');
      if (!data || Number(data.companyId) !== companyId || Number(data.projectId) !== projectId) {
        throw new Error('Сервер не подтвердил принадлежность расчёта.');
      }
      if (!cancelled) {
        setSettlement(data);
        if (typeof onLoaded === 'function') onLoaded(data);
      }
    }).catch(error => {
      if (!cancelled) {
        setSettlement(null);
        setIssue(error.message || 'Не удалось загрузить окончательный расчёт.');
      }
    });
    return () => { cancelled = true; };
  }, [companyId, projectId, onLoaded, reloadToken]);

  if (issue) return <p role="status">{issue}</p>;
  if (!settlement) return <p role="status">Загружается окончательный расчёт…</p>;
  return (
    <section aria-label="Окончательный расчёт по договору" style={{ ...(card || {}), padding: compact ? 12 : 16, marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <b>Окончательный расчёт по договору</b>
        {typeof showPreview === 'function' && (
          <button type="button" style={btnG} onClick={() => showPreview(customerSettlementPrint(settlement), 'Окончательный расчёт')}>
            Печать расчёта
          </button>
        )}
      </div>
      <div className="grid-3-mobile-1" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8 }}>
        {cards(settlement).map(([label, amount]) => (
          <div key={label} style={{ padding: 10, backgroundColor: C?.bg, borderRadius: 8 }}>
            <p style={{ margin: '0 0 4px', fontSize: 11, color: C?.textSec }}>{label}</p>
            <b>{formatRub(amount)}</b>
          </div>
        ))}
      </div>
      <p style={{ fontSize: 12, margin: '8px 0 0' }}>
        Поступило денег — {formatRub(settlement.cashReceived)}.
        {' '}Без привязки к КС-3 — {formatRub(settlement.unlinkedAmount)}.
        {' '}Зачёт аванса уменьшает долг без нового поступления.
      </p>
      {(settlement.contracts || []).map(contract => (
        <div key={contract.contractId} style={{ marginTop: 10, fontSize: 13 }}>
          <b>Договор {contract.number ? '№ ' + contract.number : '#' + contract.contractId}</b>
          {' · принято ' + formatRub(contract.acceptedAmount)}
          {' · оплачено ' + formatRub(contract.paidAmount)}
          {' · зачёт ' + formatRub(contract.advanceCredited)}
          {' · остаток ' + formatRub(contract.remainingDebt)}
          {(contract.statements || []).map(row => (
            <div key={row.documentId} style={{ padding: '4px 0', color: C?.textSec }}>
              КС-3 № {row.number || row.documentId} · {formatRub(row.amount)}
              {' · оплачено ' + formatRub(row.paidAmount)}
              {' · зачёт ' + formatRub(row.advanceCredited)}
              {' · ' + (row.confirmed ? 'остаток ' + formatRub(row.remainingDebt) : 'нужна сверка')}
            </div>
          ))}
        </div>
      ))}
      {!settlement.reconciled && (
        <p role="alert" style={{ margin: '8px 0 0' }}>
          Нужна сверка первичных записей{(settlement.issues || []).length ? ': ' + settlement.issues.join('; ') : '.'}
        </p>
      )}
    </section>
  );
}

export function settlementRemaining(settlement, documentId) {
  for (const contract of settlement?.contracts || []) {
    const row = (contract.statements || []).find(item => Number(item.documentId) === Number(documentId));
    if (row) return Number(row.remainingDebt);
  }
  return null;
}
