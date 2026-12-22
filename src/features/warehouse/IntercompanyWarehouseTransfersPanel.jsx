import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API } from '../../api';
import { quantityUnits, readResponse, validateList, warehouseRequestId } from './distributionCommands';
import { promptAction } from '../../utils/actionDialogs';

const statusText = { pending: 'Ожидает решения', accepted: 'Принято', rejected: 'Отклонено', cancelled: 'Отменено' };
const emptyForm = { destinationCompanyId: '', sourceLotId: '', quantity: '', reason: '' };
const positiveId = value => Number.isSafeInteger(value) && value > 0;
const validQuantity = value => quantityUnits(value) > 0 && Number(value) < 100000000;
// The API may encode a small NUMERIC(18,6) as a JSON number such as 1e-6.
const units = value => quantityUnits(typeof value === 'number' && value > 0 && value < 0.0001
  && Number(value.toFixed(6)) === value ? value.toFixed(6) : value);

function readPending(key, companyId) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) {
      // Old drafts have no author. Never expose or replay them as the next user.
      return { legacy: Boolean(sessionStorage.getItem(`intercompany-warehouse-transfer.pending.v1.${companyId}`)) };
    }
    const value = JSON.parse(raw);
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value?.requestId)
        || !positiveId(value.sourceLotId) || !positiveId(value.destinationCompanyId)
        || value.destinationCompanyId === companyId || !validQuantity(value.quantity)
        || typeof value.reason !== 'string' || !value.reason.trim() || value.reason.length > 1000) {
      return { problem: 'Данные отправки повреждены. Сверьте историю передач перед новой отправкой.' };
    }
    return { payload: value };
  } catch (_) { return { problem: 'Не удалось прочитать данные отправки. Сверьте историю передач.' }; }
}

function matchesCompany(item, companyId) {
  if (!positiveId(item?.id) || !positiveId(item.counterparty?.companyId) || item.counterparty.companyId === companyId
      || typeof item.status !== 'string' || !Object.prototype.hasOwnProperty.call(statusText, item.status) || !(units(item.quantity) > 0)
      || typeof item.materialName !== 'string' || typeof item.unit !== 'string' || typeof item.reason !== 'string') return false;
  return item.side === 'source'
    ? item.sourceCompanyId === companyId && item.destinationCompanyId === item.counterparty.companyId
    : item.side === 'destination' && item.destinationCompanyId === companyId && item.sourceCompanyId === item.counterparty.companyId;
}

function confirmed(result, companyId, body, item, action) {
  if (!matchesCompany(result, companyId) || result.document?.transferId !== result.id
      || result.document.kind !== (result.side === 'source' ? 'intercompany_dispatch' : 'intercompany_receipt')) return false;
  if (result.status === 'accepted' && (!positiveId(result.movementId)
      || (result.side === 'destination' && !positiveId(result.receiptId)))) return false;
  if (!item) return result.side === 'source' && result.requestId === body.requestId
    && result.destinationCompanyId === body.destinationCompanyId && result.document.sourceReceipt?.lotId === body.sourceLotId
    && units(result.quantity) === units(body.quantity) && result.reason === body.reason;
  return result.id === item.id && result.side === item.side && result.counterparty.companyId === item.counterparty.companyId
    && result.materialName === item.materialName && result.unit === item.unit && units(result.quantity) === units(item.quantity)
    && result.status === { accept: 'accepted', reject: 'rejected', cancel: 'cancelled' }[action]
    && (action === 'accept' || result.decisionReason === body.reason);
}

function IncomingActions({ item, busy, decide }) {
  const [quantity, setQuantity] = useState('');
  const exact = validQuantity(quantity) && units(quantity) === units(item.quantity);
  return <>
    <label>Фактически принято по передаче № {item.id}, {item.unit}
      <input inputMode="decimal" disabled={busy} value={quantity} onChange={event => setQuantity(event.target.value.replace(',', '.'))} />
    </label>
    {quantity && !exact && <p>Можно принять только весь объём. При расхождении сверьте количество с отправителем.</p>}
    <div className="ict-actions">
      <button type="button" disabled={busy || !exact} onClick={() => decide(item, 'accept', quantity)}>Принять на склад</button>
      <button type="button" disabled={busy} onClick={() => decide(item, 'reject')}>Отклонить</button>
    </div>
  </>;
}

export default function IntercompanyWarehouseTransfersPanel(props) {
  if (process.env.REACT_APP_INTERCOMPANY_WAREHOUSE_TRANSFERS_ENABLED !== 'true') return null;
  return <IntercompanyWarehouseTransfersWorkspace key={`${props.userId}:${props.companyId}:${props.editable}`} {...props} />;
}

export function IntercompanyWarehouseTransfersWorkspace({ companyId, userId, companies = [], editable = false, stockRevision = 0, onChanged, style }) {
  const headers = useMemo(() => ({ 'X-Company-Id': String(companyId), 'X-Company-Mode': 'company' }), [companyId]);
  const destinations = companies.filter(company => Number(company.companyId) !== Number(companyId)
    && company.active !== false && company.companyActive !== false);
  const [items, setItems] = useState([]);
  const [lots, setLots] = useState([]);
  const key = `intercompany-warehouse-transfer.pending.v2.${userId}.${companyId}`;
  const [{ payload: restored, problem, legacy }] = useState(() => editable ? readPending(key, companyId) : {});
  const [reviewed, setReviewed] = useState(false);
  const [pendingCreate, setPendingCreate] = useState(restored);
  const [form, setForm] = useState(restored || emptyForm);
  const generation = useRef(0);
  const sending = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const alive = useRef(true);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true); setError('');
    try {
      const [data, sources] = await Promise.all([
        fetch(`${API}/intercompany-warehouse-transfers`, { credentials: 'include', headers }).then(readResponse),
        editable ? fetch(`${API}/warehouse-distributions/sources?limit=200`, { credentials: 'include', headers }).then(readResponse)
          : { items: [] },
      ]);
      if (!alive.current || current !== generation.current) return;
      if (data?.companyId !== companyId || !Array.isArray(data.items) || !data.items.every(item => matchesCompany(item, companyId))
          || validateList(sources, true).items.some(row => row.companyId != null && row.companyId !== companyId)) {
        throw new Error('Проверьте выбранную компанию и обновите список передач.');
      }
      setItems(data.items); setLots(sources.items); setLoaded(true);
    } catch (e) {
      if (alive.current && current === generation.current) { setItems([]); setLots([]); setLoaded(false); setError(e.message || 'Не удалось загрузить межфирменные перемещения.'); }
    } finally { if (alive.current && current === generation.current) setLoading(false); }
  }, [headers, companyId, editable]);
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, [load, stockRevision]);

  const stock = lots.find(item => Number(item.lotId) === Number(form.sourceLotId));
  const valid = destinations.some(item => Number(item.companyId) === Number(form.destinationCompanyId))
    && stock && validQuantity(form.quantity) && Number(form.quantity) <= Number(stock.availableQuantity) && form.reason.trim();

  const blocked = !loaded || loading || busy || !positiveId(userId);
  const locked = blocked || Boolean(pendingCreate || problem);
  const canSend = !blocked && !problem && (!legacy || reviewed) && (pendingCreate
    ? destinations.some(item => Number(item.companyId) === pendingCreate.destinationCompanyId) : valid);

  function clearPending() {
    sessionStorage.removeItem(key);
    setPendingCreate(null);
  }

  async function send(item, action, decision) {
    if (!alive.current || sending.current || blocked || (!item && !canSend)) return;
    sending.current = true;
    setBusy(true); setError(''); setNotice('');
    try {
      let body = decision;
      if (!item) {
        body = pendingCreate || { destinationCompanyId: Number(form.destinationCompanyId), sourceLotId: Number(form.sourceLotId),
          quantity: form.quantity, requestId: warehouseRequestId(), reason: form.reason.trim() };
        if (!pendingCreate) {
          sessionStorage.setItem(key, JSON.stringify(body));
          setPendingCreate(body);
        }
      }
      const suffix = item ? `/${item.id}/${action}` : '';
      const result = await fetch(`${API}/intercompany-warehouse-transfers${suffix}`, {
        method: 'POST', credentials: 'include', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).then(readResponse);
      if (!alive.current) return;
      if (!confirmed(result, companyId, body, item, action)) {
        throw new Error('Результат передачи не подтверждён. Обновите список и сверьте заявку.');
      }
      if (!item) {
        clearPending();
        setForm(emptyForm);
      }
      const messages = { accepted: 'Передача уже принята.', rejected: 'Передача уже отклонена.',
        cancelled: 'Передача уже отменена.', pending: 'Передача отправлена на подтверждение.' };
      const labels = { accept: 'Материал принят на склад.', reject: 'Передача отклонена.', cancel: 'Передача отменена.' };
      setNotice(item ? labels[action] : messages[result.status]);
      await load();
      if (alive.current) {
        try { await onChanged?.(); } catch (_) { setError('Решение сохранено. Обновите остатки склада.'); }
      }
    } catch (e) {
      if (!alive.current) return;
      // A retry error cannot tell us whether the original request succeeded.
      if (!item && !pendingCreate && [400, 403, 404, 409, 422].includes(e.status)) {
        try { clearPending(); } catch (_) { /* Keep the retry locked if storage is unavailable. */ }
      }
      setError(e.message || 'Операция не выполнена.');
    } finally { sending.current = false; if (alive.current) setBusy(false); }
  }

  async function decide(item, action, quantity) {
    if (action === 'accept') return send(item, action, { quantity });
    const answer = await promptAction({
      title: action === 'reject' ? 'Отклонить передачу' : 'Отменить передачу',
      submitLabel: action === 'reject' ? 'Отклонить' : 'Отменить передачу',
      fields: [{
        name: 'reason',
        label: action === 'reject' ? 'Почему вы отклоняете передачу?' : 'Почему передача отменяется?',
        required: true,
      }],
    });
    if (!answer?.reason?.trim()) return;
    return send(item, action, { reason: answer.reason.trim() });
  }

  return <section className="intercompany-transfers" aria-label="Между компаниями" style={style}>
    <div className="wd-heading"><div><h3>Передача между компаниями</h3><p>Отправитель оформляет передачу. Остатки изменятся после подтверждения получателем.</p></div><button type="button" disabled={busy || loading} onClick={load}>Обновить</button></div>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{loading && <p role="status">Загрузка передач…</p>}
    {editable && <form className="ict-form" onSubmit={event => { event.preventDefault(); send(); }}>
      <label>Компания-получатель<select disabled={locked} aria-label="Компания-получатель" value={form.destinationCompanyId} onChange={event => setForm({ ...form, destinationCompanyId: event.target.value })}><option value="">Выберите компанию</option>{destinations.map(company => <option key={company.companyId} value={company.companyId}>{company.companyName || company.shortName || `Компания #${company.companyId}`}</option>)}</select></label>
      <label>Партия материала<select disabled={locked} aria-label="Партия материала" value={form.sourceLotId} onChange={event => setForm({ ...form, sourceLotId: event.target.value, quantity: '' })}><option value="">Выберите принятую партию</option>{lots.map(item => <option key={item.lotId} value={item.lotId}>{item.materialName} · накладная {item.invoiceNumber || `#${item.warehouseInvoiceId}`} · доступно {item.availableQuantity} {item.unit}</option>)}</select></label>
      <label>Количество<input disabled={locked} aria-label="Количество" inputMode="decimal" value={form.quantity} onChange={event => setForm({ ...form, quantity: event.target.value.replace(',', '.') })} /></label>
      <label>Основание передачи<textarea disabled={locked} aria-label="Основание передачи" maxLength={1000} value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} /></label>
      {legacy && !reviewed && <p>В этой вкладке осталась отправка старой версии без указания пользователя. Сначала сверьте список передач.
        <button type="button" disabled={blocked || Boolean(error)} onClick={() => setReviewed(true)}>Список проверен, нужна новая передача</button></p>}
      {problem && <p role="alert">{problem}</p>}
      {form.quantity && !validQuantity(form.quantity) && <p>Введите положительное количество, до шести знаков после запятой.</p>}
      {!destinations.length && <p>Для передачи нужен доступ к карточке второй компании в вашем кабинете.</p>}
      {pendingCreate && !busy && <p role="status">Предыдущая отправка не подтверждена сервером. Повтор использует тот же номер и не создаст дубль.
        {' '}Партия № {pendingCreate.sourceLotId}, компания № {pendingCreate.destinationCompanyId}, количество {pendingCreate.quantity}.</p>}
      <button type="submit" disabled={!canSend}>{pendingCreate ? 'Повторить отправку' : 'Отправить на подтверждение'}</button>
    </form>}
    <h4>Заявки на передачу</h4>
    {!loading && !error && !items.length && <p>Межфирменных передач пока нет.</p>}
    <div className="ict-list">{items.map(item => <article key={item.id}>
      <div><strong>№ {item.id} · {item.materialName}</strong><span className={`ict-status ict-${item.status}`}>{statusText[item.status] || item.status}</span></div>
      <p>{item.quantity} {item.unit} · {item.side === 'source' ? 'получатель' : 'отправитель'}: {item.counterparty?.name || `Компания #${item.counterparty?.companyId}`}</p>
      <p>{item.reason}</p>
      {item.decisionReason && <p>Причина решения — {item.decisionReason}</p>}
      {editable && item.status === 'pending' && item.side === 'destination' && <IncomingActions item={item} busy={blocked} decide={decide} />}
      {editable && item.status === 'pending' && item.side === 'source' && <button type="button" disabled={blocked} onClick={() => decide(item, 'cancel')}>Отменить передачу</button>}
    </article>)}</div>
  </section>;
}
