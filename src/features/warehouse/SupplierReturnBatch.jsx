import { confirmedBatch, readReturnResponse, validReturnSource } from '../supplier-payments/returnConfirmation';
import SubmitButton from '../../components/common/SubmitButton';
import React, { useRef, useState } from 'react';
import { commandUuid } from '../../utils/commandUuid';

const qty = value => Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 6 });

export default function SupplierReturnBatch({ API, companyId, invoices, deliveries, suppliers, inp, btnB, refreshData }) {
  const [chosen, setChosen] = useState({});
  const [recipient, setRecipient] = useState('');
  const [number, setNumber] = useState('');
  const [date, setDate] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const attempt = useRef(null);
  const inFlight = useRef(false);
  const root = API + '/companies/' + companyId + '/supplier-returns/';
  const headers = { 'X-Company-Id': String(companyId), 'X-Company-Mode': 'company', 'Content-Type': 'application/json' };
  const directory = (suppliers || []).filter(s => Number(s.companyId) === companyId &&
    (!s.canonicalSupplierId || s.canonicalSupplierId === s.id) && !['Неактивный', 'Заблокирован'].includes(s.status));
  const lines = invoices.flatMap(inv => [
    ...(inv.mainReturnLines || []), ...(inv.stockReturnLines || []).map(line => ({ ...line, stockOnly: true })),
  ].map(line => ({
    ...line, receipt: inv.id, supplier: inv.supplierId, path: 'main/' + inv.id + '/' + line.index,
    label: '№ ' + (inv.number || inv.id) + ' · строка ' + (line.index + 1) + ' · ' + line.name,
  }))).concat(deliveries.map(d => ({
    delivery: d.id, supplier: d.supplierId, path: 'delivery/' + d.id,
    label: 'Поставка № ' + d.id + ' · ' + d.materialName + ' · ' + d.project,
  })));
  const selected = lines.filter(line => chosen[line.path]);
  const ready = selected.length > 0 && selected.length <= 100 && selected.length === Object.keys(chosen).length &&
    directory.some(s => String(s.id) === recipient) && selected.every(line => {
      const { quantity, card } = chosen[line.path];
      const value = Number(quantity.replace(',', '.'));
      return (!line.supplier || String(line.supplier) === recipient) && /^\d+([.,]\d{1,4})?$/.test(quantity)
        && value > 0 && value <= Number(card.available);
    });

  function edit() {
    setConfirmed(false);
    setError('');
    setMessage('');
  }

  async function request(path, body) {
    const response = await fetch(root + path, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
    return readReturnResponse(response);
  }

  async function toggle(line) {
    if (busy) return;
    edit();
    if (chosen[line.path]) {
      const next = { ...chosen };
      delete next[line.path];
      setChosen(next);
      return;
    }
    setBusy(true);
    try {
      const card = line.stockOnly ? line : await request(line.path);
      if (!line.stockOnly && !validReturnSource(card)) throw new Error('Проверьте накладную и остаток.');
      if (!line.stockOnly && card.canReturn !== true) throw new Error('Нет права на возврат этой строки');
      if (!line.delivery && (!card.lotId || (!line.stockOnly &&
          (card.warehouseInvoiceId !== line.receipt || card.invoiceLineIndex !== line.index)))) {
        throw new Error('Партия изменилась. Обновите склад.');
      }
      if (!(Number(card.available) > 0)) throw new Error('Нет свободного остатка по этой строке');
      if (line.supplier) setRecipient(String(line.supplier));
      setChosen({ ...chosen, [line.path]: { card, quantity: '' } });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function save() {
    if (inFlight.current || !confirmed || !ready || !number.trim() || !date) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const rows = selected.map(line => {
        const { card, quantity } = chosen[line.path];
        return { warehouseInvoiceId: line.receipt || card.warehouseInvoiceId,
          ...(line.delivery ? { deliveryId: line.delivery } : { lineIndex: line.index, lotId: card.lotId }),
          ...(line.stockOnly ? { stockOnly: true } : {}), quantity, expectedReturned: card.returned };
      });
      const body = { rows, supplierId: Number(recipient), documentNumber: number.trim(), documentDate: date, confirmed: true };
      const signature = JSON.stringify(body);
      if (attempt.current?.signature !== signature) attempt.current = { signature, id: commandUuid() };
      const result = await request('batch', { ...body, requestId: attempt.current.id });
      if (!confirmedBatch(result, rows)) throw new Error('Подтверждены не все строки. Сверьте акт перед повтором.');
      attempt.current = null;
      setChosen({});
      setConfirmed(false);
      setNumber('');
      setDate('');
      setRecipient('');
      setMessage('Акт проведён. Списано строк — ' + rows.length + '. Долг и оплаты не изменились.');
      try { await refreshData?.('warehouse', { afterWrite: true }); }
      catch { setMessage('Акт проведён. Обновите склад для сверки остатков.'); }
    } catch (e) {
      setError(e instanceof TypeError ? 'Нет ответа. Повторите с теми же данными для проверки акта.' : e.message);
    } finally { setBusy(false); inFlight.current = false; }
  }

  if (!lines.length) return null;
  const field = { ...inp, maxWidth: '100%', boxSizing: 'border-box' };
  return <fieldset disabled={busy} style={{ margin: '12px 0', minWidth: 0, border: 0, padding: 0 }}>
    <legend><b>Один акт по одной или нескольким накладным</b></legend>
    <label>Поставщик из справочника
      <select style={{ ...field, display: 'block' }} value={recipient} disabled={selected.some(line => line.supplier)}
        onChange={e => { edit(); setRecipient(e.target.value); }}>
        <option value="">Выберите поставщика</option>
        {directory.map(s => <option key={s.id} value={s.id}>{s.name} {s.inn && '· ИНН ' + s.inn}</option>)}
      </select>
    </label>
    {!directory.length && <p>Нет доступных поставщиков в справочнике компании.</p>}
    {lines.map(line => {
      const entry = chosen[line.path];
      const otherSupplier = line.supplier && recipient && String(line.supplier) !== recipient;
      return <div key={line.path} style={{ marginTop: 10, overflowWrap: 'anywhere' }}>
        <label><input type="checkbox" checked={Boolean(entry)} disabled={Boolean(!entry && otherSupplier)}
          onChange={() => toggle(line)} /> {line.label}</label>
        {line.stockOnly && <small> · без счёта · доступно {qty(line.available)} {line.unit}</small>}
        {entry && <label style={{ display: 'block' }}>Количество до {qty(entry.card.available)} {entry.card.unit}
          <input style={field} inputMode="decimal" value={entry.quantity}
            onChange={e => { edit(); setChosen({ ...chosen, [line.path]: { ...entry, quantity: e.target.value } }); }} />
        </label>}
      </div>;
    })}
    {selected.length > 100 && <p role="alert">В одном акте можно вернуть до 100 строк.</p>}
    {Object.keys(chosen).length > 0 && <>
      <div style={{ display:'flex', flexWrap:'wrap', gap:10, margin:'12px 0' }}>
        <label>Номер акта<input style={field} maxLength={80} value={number} onChange={e => { edit(); setNumber(e.target.value); }} /></label>
        <label>Дата передачи<input style={field} type="date" value={date} onChange={e => { edit(); setDate(e.target.value); }} /></label>
      </div>
      <label style={{ display:'block', marginBottom:10 }}><input type="checkbox" checked={confirmed}
        disabled={!ready || !number.trim() || !date} onChange={e => setConfirmed(e.target.checked)} />
        Подтверждаю передачу выбранному поставщику. Списать только со склада, без изменения долга.</label>
      <SubmitButton type="button" style={btnB} disabled={!confirmed || !ready} onClick={save}>Провести акт · строк {selected.length}</SubmitButton>
    </>}
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
  </fieldset>;
}
