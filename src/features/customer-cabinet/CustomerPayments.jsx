import React, { useState } from 'react';
import { companyStamp, useCompanyZone } from '../../utils/moscowTime';
import { formatRub } from '../../utils/formatMoney';
import { paymentKopecks } from '../../utils/paymentMoney';
import { customerPaymentTotal } from './paymentTotal';

const previewSize = 8;

export default function CustomerPayments({ C, issue, payments, budget, budgetLabel }) {
  const zone = useCompanyZone();
  const [expanded, setExpanded] = useState(false);
  if (issue) return <p role="status">{issue}</p>;
  const paid = customerPaymentTotal(payments);
  if (paid === null) return <p role="status">Не удалось сверить платежи. Обновите данные.</p>;
  const difference = budget == null ? '—' : formatRub((Math.round(budget * 100) - paid) / 100);
  const cards = [
    ['Бюджет', budgetLabel, C.bg, C.text],
    ['Зарегистрировано оплат', formatRub(paid / 100), C.successLight, C.success],
    ['Разница с бюджетом', difference, C.warningLight, C.warning],
  ];
  return (
    <div>
      <div className="grid-3-mobile-1" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '8px', marginBottom: '10px' }}>
        {cards.map(([label, amount, backgroundColor, color]) => (
          <div key={label} style={{ padding: '10px', backgroundColor, borderRadius: '8px', overflowWrap: 'anywhere' }}>
            <p style={{ color, fontSize: '10px', margin: '0 0 4px' }}>{label}</p>
            <b style={{ color, fontSize: '13px' }}>{amount}</b>
          </div>
        ))}
      </div>
      {(expanded ? payments : payments.slice(0, previewSize)).map(payment => (
        <div key={payment.id} style={{ padding: '6px 10px', backgroundColor: C.bg, borderRadius: '6px',
          marginTop: '4px', display: 'flex', flexWrap: 'wrap', gap: '4px 10px', justifyContent: 'space-between', fontSize: '11px' }}>
          <span>{payment.date ? companyStamp(payment.date, zone) : 'без даты'}</span>
          <b style={{ color: C.success }}>{formatRub(paymentKopecks(payment.amount) / 100)}</b>
        </div>
      ))}
      {payments.length > previewSize && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
          style={{ marginTop: '8px', padding: '10px', backgroundColor: C.bg, color: C.text, borderRadius: '8px', border: 0, cursor: 'pointer' }}>
          {expanded ? 'Свернуть платежи' : 'Показать все платежи (' + payments.length + ')'}
        </button>
      )}
      {!payments.length && <p style={{ color: C.textMuted, fontSize: '11px', textAlign: 'center', padding: '8px' }}>Платежей пока нет</p>}
    </div>
  );
}
