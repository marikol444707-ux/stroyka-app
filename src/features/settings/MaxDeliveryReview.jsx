import { confirmAction } from '../../utils/actionDialogs';
import { moscowTime, useCompanyZone } from '../../utils/moscowTime';
import React, { useState } from 'react';

const statusLabel = {
  sending: 'Статус доставки неизвестен',
  queued: 'Поставлено в очередь повторно',
  sent: 'Доставка подтверждена',
  failed: 'Доставка не удалась',
};

export default function MaxDeliveryReview({ API, companyId, readOnly, C, card, btnO, btnG }) {
  const zone=useCompanyZone();
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const url = API + '/messenger-outbox/max-review';
  const headers = { 'X-Company-Id': String(companyId), 'X-Company-Mode': 'company' };

  async function readJson(response, fallback) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || fallback);
    return data;
  }

  async function currentStatus(id) {
    const response = await fetch(url + '/' + id, { headers });
    return readJson(response, 'Не удалось проверить текущий статус доставки.');
  }

  async function review(item, decision) {
    if (busy) return;
    const retry = decision === 'retry';
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (item) {
        const latest = await currentStatus(item.id);
        if (latest.status !== 'sending') {
          setResult(latest);
          setItems(previous => (previous || []).filter(row => row.id !== item.id));
          setNotice(latest.status === 'sent'
            ? 'Доставка уже подтверждена. Повтор не создаёт вторую задачу.'
            : 'Статус изменился. Сначала сверьте текущий результат.');
          return;
        }
        if (retry && !latest.canRetry) {
          setResult(latest);
          throw new Error('Повтор пока недоступен. Обновите список и сверьте статус.');
        }
        if (!(await confirmAction(retry
          ? 'Вы проверили чат MAX и убедились, что сообщение №' + item.id + ' не получено? Повтор может создать дубль.'
          : 'Вы проверили чат MAX и видите доставленное сообщение №' + item.id + '? Повторной отправки не будет.'))) return;
        const response = await fetch(url + '/' + item.id, {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision, confirmed: true, version: latest.version || item.version }),
        });
        const saved = await readJson(response, 'Не удалось сохранить решение. Обновите список.');
        window.dispatchEvent(new Event('max-review-changed'));
        const after = await currentStatus(item.id);
        setItems(previous => (previous || []).filter(row => row.id !== item.id));
        setResult({...after, ...saved, history: after.history || saved.history || []});
        setNotice(retry
          ? 'Повтор выполнен. Задача остаётся одна. Ниже видны результат и история попыток.'
          : 'Доставка подтверждена.');
      } else {
        const response = await fetch(url, { headers });
        const data = await readJson(response, 'Не удалось получить очередь MAX.');
        setItems(data.items);
        setResult(null);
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
      {readOnly ? 'Доступен только просмотр.' : 'Перед повтором спорной доставки проверяется текущий статус. Сверьте доставку в чате MAX. Через 10 минут после начала отправки обновите список и отметьте результат.'}
    </p>}
    {items?.map(item => <article key={item.id} style={{padding:'12px 0',borderTop:'1px solid '+C.border,overflowWrap:'anywhere'}}>
      <strong>№{item.id} · {item.title || (item.eventType === 'supplier_kp_requested' ? 'Запрос КП' : 'Сообщение MAX')}</strong>
      <p>{item.recipient || 'Получатель не указан'}{item.entityId ? ' · Запись №' + item.entityId : ''} · {moscowTime(item.version,false,zone)} {zone==='Europe/Moscow'?'МСК':zone}</p>
      <p>Попыток: {item.attempts || 0}. {statusLabel[item.status] || 'Статус доставки неизвестен'}.</p>
      {!item.ready && <span>Отправка началась менее 10 минут назад.</span>}
      {item.ready && !readOnly && <div style={{display:'flex', flexWrap:'wrap', gap:8}}>
        <button type="button" disabled={busy} style={btnG} onClick={() => review(item,'delivered')}>Доставлено</button>
        {item.canRetry
          ? <button type="button" disabled={busy} style={btnO} onClick={() => review(item,'retry')}>Отправить повторно</button>
          : <span>Повтор недоступен. Проверьте заявку и получателя.</span>}
      </div>}
    </article>)}
    {result && <article style={{padding:'12px 0',borderTop:'1px solid '+C.border}}>
      <strong>Результат · №{result.id}</strong>
      <p>{statusLabel[result.status] || result.status} · попыток {result.attempts || 0}
        {result.entityId ? ' · задача/запись №' + result.entityId : ''}</p>
      <p>История попыток доставки</p>
      {(result.history || []).length === 0 && <p>Записей проверки пока нет.</p>}
      {(result.history || []).map((row, index) => <p key={index}>{row.description || row.action}</p>)}
    </article>}
  </section>;
}
