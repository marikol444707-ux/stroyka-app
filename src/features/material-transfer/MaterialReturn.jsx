import React, {useRef, useState} from 'react';

const format = n => Number(n).toLocaleString('ru-RU', {maximumFractionDigits: 6});

export default function MaterialReturn({row, action, button, submit}) {
  const [card, setCard] = useState(null);
  const [amounts, setAmounts] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const sources = card?.sources.length ? card.sources : [{available:card?.available, invoiceId:0}];
  const parts = sources.filter(s => amounts[s.invoiceId]?.trim()).map(s => ({
    invoiceId:s.invoiceId, expectedReturned:s.returned, quantity:amounts[s.invoiceId].trim().replace(',', '.')
  }));
  const total = Number(parts.reduce((sum, p) => sum + Number(p.quantity), 0).toFixed(6));
  const valid = total > 0 && total <= Number(card?.available) && parts.every(p =>
    /^\d+(?:\.\d{1,6})?$/.test(p.quantity) && Number(p.quantity) > 0 &&
    Number(p.quantity) <= Number(sources.find(s => s.invoiceId === p.invoiceId).available));

  function close() {
    setCard(null);
    setAmounts({});
    setError('');
  }

  async function run(save) {
    if (pending.current || (save && !valid)) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (save) {
        await action(row, {quantity:total, companyId:card.companyId, projectId:card.projectId,
          expectedPersonalReturned:card.returned, confirmed:true,
          ...(card.sources.length ? {returnSources:parts} : {})});
        close();
      } else {
        const result = await action(row, {previewOnly:true});
        if (!Array.isArray(result?.sources) || !(result.available > 0)) {
          throw new Error('Нет доступного остатка. Обновите «Мой склад».');
        }
        setCard(result);
        setAmounts({});
      }
    } catch (e) {
      setError(e.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <div style={{fontSize:13, marginBottom:8}}>
    {!card && <button type="button" disabled={busy} style={button} onClick={()=>run(false)}>
      {busy ? 'Сверяем остатки…' : 'Вернуть остаток на склад'}</button>}
    {card && <fieldset disabled={busy} style={{padding:0, border:0, margin:0, minWidth:0}}>
      <legend>Можно вернуть всего до {format(card.available)} {row.unit}</legend>
      {card.sources.length > 1 && <p>Укажите количество по каждой накладной. Остальные поля оставьте пустыми.</p>}
      {!card.sources.length && <p>Не удалось подтвердить партию для возврата. Материал вернётся в общий остаток без привязки к накладной. Для возврата по конкретной партии отмените операцию и сверьте документы со складом.</p>}
      {sources.map(s => <label key={s.invoiceId} style={{display:'block', margin:'8px 0', overflowWrap:'anywhere'}}>
        {s.invoiceId ? <><b>Накладная № {s.number || s.invoiceId}</b> · {s.supplier} {s.date?.split('-').reverse().join('.')} · ID {s.invoiceId}</> : 'Общий остаток'}
        {' · до ' + format(s.available) + ' ' + row.unit}
        <input inputMode="decimal" autoComplete="off" placeholder="0" value={amounts[s.invoiceId] || ''}
          onChange={e=>{setAmounts({...amounts, [s.invoiceId]:e.target.value});setError('');}}
          style={{display:'block', width:'100%', boxSizing:'border-box', fontSize:16, padding:8, marginTop:4}}/>
      </label>)}
      {!!parts.length && !valid && <p role="alert">Проверьте количество по каждой партии и общий остаток.</p>}
      <div style={{alignItems:'center',display:'flex', flexWrap:'wrap', gap:6}}>
        <button type="button" disabled={!valid} style={submit} onClick={()=>run(true)}>
          {valid ? 'Подтвердить возврат ' + format(total) + ' ' + row.unit : 'Подтвердить возврат'}</button>
        <button type="button" onClick={close} style={button}>Отмена</button>
      </div>
    </fieldset>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
