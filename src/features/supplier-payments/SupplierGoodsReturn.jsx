import { confirmedReturn, confirmedSettlement, settlementLabel, validReturnNote, readReturnResponse, validReturnSource } from './returnConfirmation';
import React, { useRef, useState } from 'react';
import { commandUuid } from '../../utils/commandUuid';
import { formatRub } from '../../utils/formatMoney';

const quantity = value => Number(value).toLocaleString('ru-RU', {maximumFractionDigits: 6});
const money = value => formatRub(Number(value));
const day = value => value.split('-').reverse().join('.');

export function MainWarehouseReturn({invoice, ...props}) {
  const [chosen, setChosen] = useState('');
  const lines = invoice.mainReturnLines;
  const pending = lines.reduce((sum, line) => sum + line.pending, 0);
  const selected = lines.length === 1 ? lines[0] : lines.find(line => String(line.index) === chosen);
  return <div style={{margin:'10px 0', fontSize:13}}>
    {pending > 0 && <p>Ожидают корректировки по возвратам — {pending}</p>}
    {lines.length > 1 && <label>Строка для возврата поставщику
      <select style={{...props.inp,display:'block',width:'100%',maxWidth:420}} value={chosen}
        onChange={e=>setChosen(e.target.value)}>
        <option value="">Выберите материал</option>
        {lines.map(line=><option key={line.index} value={line.index}>
          № {line.index + 1} · {line.name} · {line.unit}{line.pending ? ' · ожидает корректировки' : ''}
        </option>)}
      </select>
    </label>}
    {selected && <SupplierGoodsReturn {...props} key={selected.index}
      companyId={invoice.companyId} receiptId={invoice.id} lineIndex={selected.index}/>}
  </div>;
}

export default function SupplierGoodsReturn(props) {
  const {companyId,deliveryId,receiptId,lineIndex} = props;
  return <ReturnEditor key={[companyId,deliveryId,receiptId,lineIndex].join(':')} {...props}/>;
}

function ReturnEditor({ API, companyId, deliveryId, receiptId, lineIndex, refresh, inp, btn, submit }) {
  const [card, setCard] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const inFlight = useRef(false);
  const active = useRef(true);
  React.useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const root = API + '/companies/' + companyId + '/supplier-returns/';
  const main = receiptId != null;
  const delivery = root + (main ? 'main/' + receiptId + '/' + lineIndex : 'delivery/' + deliveryId);
  const note = form?.item;
  const qty = Number(form?.quantity?.replace(',', '.'));
  const validQuantity = note || (/^\d+(?:[.,]\d{1,4})?$/.test(form?.quantity || '') &&
    qty > 0 && qty <= Number(card?.available));

  async function request(url, body) {
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {'X-Company-Id': String(companyId), 'X-Company-Mode': 'company', 'Content-Type':'application/json'},
      ...(body ? {body:JSON.stringify(body)} : {}),
    });
    return readReturnResponse(response);
  }

  async function load(save = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setResult('');
    let saved = false;
    try {
      if (save) {
        if (!form?.confirmed || !validQuantity || !form.number.trim() || !form.date) return;
        const payload = {requestId:form.id, documentNumber:form.number.trim(), documentDate:form.date, confirmed:true};
        const confirmation = note
          ? (form.kind && form.kind !== 'credit'
            ? await request((main ? delivery + '/' : root) + note.id + '/settlement', {...payload, kind:form.kind})
            : await request((main ? delivery + '/' : root) + note.id + '/credit', payload))
          : await request(delivery, {...payload, quantity:form.quantity, expectedReturned:card.returned,
              warehouseInvoiceId:card.warehouseInvoiceId, ...(main ? {lotId:card.lotId} : {})});
        if (!active.current) return;
        const settled = note && form.kind && form.kind !== 'credit';
        if (settled ? !confirmedSettlement(confirmation, note, form.kind) : !confirmedReturn(confirmation, note, main)) {
          throw new Error('Нет подтверждения операции. Сверьте возвраты перед повтором.');
        }
        saved = true;
        setResult(!note ? 'Материал списан со склада. Долг пока не изменился.' :
          form.kind === 'replace' ? 'Замена согласована. Долг и остаток не изменились.' :
          form.kind === 'replace_receive' ? 'Замена принята на склад. Второй долг не создан.' :
          form.kind === 'refund' ? 'Требование вернуть деньги записано. Остаток склада не менялся.' :
          form.kind === 'refund_cash' ? 'Возврат денег подтверждён. Остаток склада не менялся.' :
          'Корректировка учтена. Оплаты не изменились.');
        setForm(null);
        setCard(null);
      }
      const current = await request(delivery);
      if (!active.current) return;
      if (!validReturnSource(current) || !Array.isArray(current.items) ||
          current.items.some(item => !validReturnNote(item, current.canAdjust)) ||
          (saved && current.warehouseInvoiceId !== card.warehouseInvoiceId)) {
        throw new Error('Не удалось сверить накладную и остаток. Обновите возвраты.');
      }
      if (main && (current?.warehouseInvoiceId !== receiptId || current?.invoiceLineIndex !== lineIndex ||
          !Number.isSafeInteger(current?.lotId) || current.lotId <= 0)) {
        throw new Error('Проверьте выбранную накладную и строку.');
      }
      setCard(current);
      setForm(null);
    } catch (e) {
      setError(saved ? 'Операция проведена. Обновите список возвратов.' :
        e instanceof TypeError ? 'Нет ответа сервера. Обновите список или повторите с теми же данными.' : e.message);
    } finally {
      if (saved && active.current) {
        try { await refresh?.(); }
        catch { setError('Операция проведена. Обновите данные склада и расчётов.'); }
      }
      inFlight.current = false;
      setBusy(false);
    }
  }

  function begin(item, kind = 'credit') {
    setError('');
    setResult('');
    try {
      setForm({id:commandUuid(), number:'', date:'', quantity:'', item, kind, confirmed:false});
    } catch (e) { setError(e.message); }
  }
  function change(values) {
    setError('');
    setForm({...form, confirmed:false, ...values});
  }
  const field = {...inp, display:'block', width:'100%', boxSizing:'border-box', marginTop:4, minWidth:0};
  const line = {display:'flex', flexWrap:'wrap', gap:8, alignItems:'center'};
  return <div style={{marginTop:9, fontSize:13, overflowWrap:'anywhere'}}>
    <div style={line}>
      <button type="button" disabled={busy} style={btn} onClick={()=>{
        if (card) { setCard(null); setForm(null); setError(''); setResult(''); }
        else load();
      }}>{card ? 'Скрыть возвраты' : 'Возврат поставщику'}</button>
      {card && <button type="button" disabled={busy || !!form} style={btn} onClick={()=>load()}>Обновить возвраты</button>}
    </div>
    {result && <p role="status">{result}</p>}
    {error && <p role="alert">{error}</p>}
    {card && <>
      {main && <p><b>Основной склад · {card.material} · строка № {lineIndex + 1}</b></p>}
      <p>Накладная № {card.number} · Возвращено {quantity(card.returned)} {card.unit} ·
        Доступно к возврату {quantity(card.available)} {card.unit}</p>
      {card.items.map(item=><div key={item.id} style={{marginBottom:10}}>
        <b>Акт № {item.documentNumber} от {day(item.documentDate)} · {quantity(item.quantity)} {card.unit}</b>
        {item.amount != null && <span> · {money(item.amount)}</span>}
        <p style={{margin:'4px 0'}}>Движение товара: передано поставщику, остаток уменьшен</p>
        <p style={{margin:'4px 0'}}>Денежный расчёт / замена: {settlementLabel(item)}</p>
        {item.settlementDocument && <p style={{margin:'4px 0'}}>Документ решения: № {item.settlementDocument}
          {item.settlementDocumentDate ? ' от ' + day(item.settlementDocumentDate) : ''}</p>}
        {item.confirmationDocument && <p style={{margin:'4px 0'}}>Документ подтверждения: № {item.confirmationDocument}
          {item.confirmationDocumentDate ? ' от ' + day(item.confirmationDocumentDate) : ''}</p>}
        <p style={{margin:'4px 0'}}>{item.adjusted ?
          'Корректировка учтена' + (item.adjustment ? ' № ' + item.adjustment : '') :
          item.settlementStatus === 'replaced' ? 'Замена закрыта без второго долга.' :
          item.settlementStatus === 'awaiting_replacement' ? 'Ожидает приёмки замены. Долг не увеличен.' :
          item.settlementStatus === 'awaiting_cash' ? 'Ожидает подтверждения возврата денег. Остаток склада уже уменьшен.' :
          item.settlementStatus === 'refunded' ? 'Деньги возвращены. Остаток склада не менялся повторно.' :
          'Ожидает корректировки. Долг по возврату не уменьшен.'}</p>
        {!form && !item.adjusted && !item.settled && (!item.settlementStatus || item.settlementStatus === 'pending') && card.canAdjust === true && <>
          <button type="button" style={btn} disabled={busy} onClick={()=>begin(item)}>Внести корректировку</button>
          {' '}
          <button type="button" style={btn} disabled={busy} onClick={()=>begin(item, 'refund')}>Оформить возврат денег</button>
          {' '}
          <button type="button" style={btn} disabled={busy} onClick={()=>begin(item, 'replace')}>Замена / допоставка</button>
        </>}
        {!form && item.settlementStatus === 'awaiting_cash' && card.canAdjust === true &&
          <button type="button" style={btn} disabled={busy} onClick={()=>begin(item, 'refund_cash')}>Подтвердить возврат денег</button>}
        {!form && item.settlementStatus === 'awaiting_replacement' && card.canReturn === true &&
          <button type="button" style={btn} disabled={busy} onClick={()=>begin(item, 'replace_receive')}>Принять замену</button>}
        {!item.adjusted && !item.settled && (!item.settlementStatus || item.settlementStatus === 'pending') && !card.canAdjust && item.amount != null && <span>Корректировки отключены.</span>}
      </div>)}
      {!form && card.canReturn === true && Number(card.available)>0 &&
        <button type="button" style={btn} disabled={busy} onClick={()=>begin(null)}>Оформить передачу поставщику</button>}
    </>}
    {form && card && <fieldset disabled={busy} style={{border:0, padding:0, margin:'8px 0', minWidth:0}}>
      <legend><b>{!note ? 'Передача годного материала поставщику' :
        form.kind === 'refund' ? 'Возврат денег по акту № ' + note.documentNumber + ' на ' + money(note.amount) :
        form.kind === 'refund_cash' ? 'Подтверждение возврата денег по акту № ' + note.documentNumber :
        form.kind === 'replace' ? 'Замена по акту № ' + note.documentNumber :
        form.kind === 'replace_receive' ? 'Приём замены по акту № ' + note.documentNumber :
        'Корректировка по акту № ' + note.documentNumber + ' на ' + money(note.amount)}</b></legend>
      <div style={{...line, margin:'10px 0'}}>
        {!note && <label style={{flex:'1 1 125px'}}>Количество, {card.unit}
          <input style={field} inputMode="decimal" value={form.quantity} onChange={e=>change({quantity:e.target.value})}/>
        </label>}
        <label style={{flex:'1 1 158px'}}>{!note ? 'Номер акта возврата' :
          form.kind === 'refund' || form.kind === 'refund_cash' ? 'Номер возврата денег' :
          form.kind === 'replace' || form.kind === 'replace_receive' ? 'Номер документа замены' :
          'Номер корректировки'}
          <input style={field} maxLength={80} value={form.number} onChange={e=>change({number:e.target.value})}/>
        </label>
        <label style={{flex:'1 1 148px'}}>{!note ? 'Дата передачи' :
          form.kind === 'refund' || form.kind === 'refund_cash' ? 'Дата возврата денег' :
          form.kind === 'replace' || form.kind === 'replace_receive' ? 'Дата замены' :
          'Дата корректировки'}
          <input style={field} type="date" min={note?.documentDate} value={form.date} onChange={e=>change({date:e.target.value})}/>
        </label>
      </div>
      {form.quantity && !validQuantity && <p role="alert">Введите количество до {quantity(card.available)} {card.unit}, не более четырёх знаков после запятой.</p>}
      <label><input type="checkbox" checked={form.confirmed} onChange={e=>change({confirmed:e.target.checked})}/>{' '}
        {!note ? 'Материал фактически передан поставщику. Списать со склада без изменения долга.' :
          form.kind === 'refund' ? 'Подтверждаю требование вернуть ' + money(note.amount) + ' без повторного списания склада.' :
          form.kind === 'refund_cash' ? 'Возврат денег фактически получен. Склад повторно не списывать.' :
          form.kind === 'replace' ? 'Поставщик заменит товар. Долг за тот же материал не создавать.' :
          form.kind === 'replace_receive' ? 'Замена фактически принята. Вернуть количество на склад без нового долга.' :
          'Документ поставщика сверил. Подтверждаю уменьшение суммы счёта на ' + money(note.amount) + '.'}</label>
      <div style={{...line,marginTop:10}}>
        <button type="button" style={submit} disabled={busy || !form.confirmed || !validQuantity || !form.number.trim() ||
          !form.date || (note && form.date<note.documentDate)} onClick={()=>load(true)}>
          {!note ? 'Подтвердить передачу' :
            form.kind === 'refund' ? 'Подтвердить требование возврата денег' :
            form.kind === 'refund_cash' ? 'Подтвердить возврат денег' :
            form.kind === 'replace' ? 'Подтвердить замену' :
            form.kind === 'replace_receive' ? 'Подтвердить приём замены' :
            'Подтвердить корректировку'}</button>
        <button type="button" style={btn} onClick={()=>{setForm(null);setError('');}}>Отмена</button>
      </div>
    </fieldset>}
  </div>;
}
