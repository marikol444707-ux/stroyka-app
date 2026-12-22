import { confirmAction } from '../../utils/actionDialogs';
import { moscowTime, useCompanyZone } from '../../utils/moscowTime';
import React, { useState } from 'react';

export default function MaxDeliveryReview({ API, companyId, readOnly, C, card, btnO, btnG }) {
  const zone=useCompanyZone();
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const url = API + '/messenger-outbox/max-review';
  const headers = { 'X-Company-Id': String(companyId), 'X-Company-Mode': 'company' };

  async function review(item, decision) {
    if (busy) return;
    const retry = decision === 'retry';
    if (item && !(await confirmAction(retry
      ? 'Вы проверили чат MAX и убедились, что сообщение №' + item.id + ' не получено? Повтор может создать дубль.'
      : 'Вы проверили чат MAX и видите доставленное сообщение №' + item.id + '? Повторной отправки не будет.'))) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (item) {
        const response = await fetch(url + '/' + item.id, {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision, confirmed: true, version: item.version }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.detail || 'Не удалось сохранить решение. Обновите список.');
        }
        window.dispatchEvent(new Event('max-review-changed'));
        setItems(previous => previous.filter(row => row.id !== item.id));
        setNotice(retry ? 'Сообщение поставлено в очередь MAX повторно.' : 'Доставка подтверждена.');
      } else {
        const response = await fetch(url, { headers });
        if (!response.ok) throw new Error('Не удалось получить очередь MAX.');
        const data = await response.json();
        setItems(data.items);
      }
    } catch (e) {
      setError(e.message || 'Ошибка соединения. Обновите список.');
    } finally {
      setBusy(false);
    }
  }

  return <section style={{ ...card, padding: 16, marginBottom: 16 }}>
    <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:8 }}>
      <strong style={{color:C.text}}>MAX · отправки без подтверждения</strong>
      <button type="button" disabled={busy || !companyId} style={btnO} onClick={() => review()}>
        {busy ? 'Проверяем…' : items ? 'Обновить список' : 'Проверить отправки'}
      </button>
    </div>
    {!companyId && <p>Выберите одну компанию.</p>}
    {error && <p role="alert" style={{color:C.danger}}>{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {items?.length === 0 && <p>Нет отправок без подтверждения.</p>}
    {items?.length > 0 && <p style={{color:C.textSec}}>
      {readOnly ? 'Доступен только просмотр.' : 'Сверьте доставку в чате MAX. Через 10 минут после начала отправки обновите список и отметьте результат.'}
    </p>}
    {items?.map(item => <article key={item.id} style={{padding:'12px 0',borderTop:'1px solid '+C.border,overflowWrap:'anywhere'}}>
      <strong>№{item.id} · {item.title || (item.eventType === 'supplier_kp_requested' ? 'Запрос КП' : 'Сообщение MAX')}</strong>
      <p>{item.recipient || 'Получатель не указан'}{item.entityId ? ' · Запись №' + item.entityId : ''} · {moscowTime(item.version,false,zone)} {zone==='Europe/Moscow'?'МСК':zone}</p>
      {!item.ready && <span>Отправка началась менее 10 минут назад.</span>}
      {item.ready && !readOnly && <div style={{display:'flex', flexWrap:'wrap', gap:8}}>
        <button type="button" disabled={busy} style={btnG} onClick={() => review(item,'delivered')}>Доставлено</button>
        {item.canRetry
          ? <button type="button" disabled={busy} style={btnO} onClick={() => review(item,'retry')}>Отправить повторно</button>
          : <span>Повтор недоступен. Проверьте заявку и получателя.</span>}
      </div>}
    </article>)}
  </section>;
}
