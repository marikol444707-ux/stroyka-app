import React from 'react';
import { formatRub } from '../../utils/formatMoney';
import { supplierBalance } from './supplierCustomerProjection';

export default function SupplierBalance({ invoices, compact = false }) {
  const balance = supplierBalance(invoices);
  if (!balance) return null;
  return <span style={{ display:'grid', gap:4, marginBlock:8, fontSize:13 }}>
    {!compact && <span>Выставлено {formatRub(balance.amount)}</span>}
    {balance.credit > 0 && <span>С учётом уменьшения {formatRub(balance.amount - balance.credit)}</span>}
    {balance.pending > 0 && <span>На утверждении {formatRub(balance.pending)}</span>}
    <span>Оплачено {formatRub(balance.paid)}</span>
    <strong>К оплате {formatRub(balance.due)}</strong>
    {balance.overpaid > 0 && <span>Переплата заказчика {formatRub(balance.overpaid)}</span>}
  </span>;
}
