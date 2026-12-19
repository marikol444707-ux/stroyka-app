import React from 'react';
import { offerItemRows, offerLineKey } from '../../features/supply/offerItemScopes';
import { formatRub } from '../../utils/formatMoney';

export default function OfferLineSelection({offer, offers, onSelect, C, buttonStyle, supplierName}) {
  const occupied = new Set(offers.flatMap(other => offerItemRows(other.awardedItemsJson).map(line => line.requestPosition)));
  const requested = offerItemRows(offer.requestedItemsJson);
  const prices = new Map(offerItemRows(offer.itemsKpJson).map(line => [offerLineKey(line), line]));
  const [excluded, setExcluded] = React.useState([]);
  const submitting = React.useRef(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState('');
  const selected = requested.filter(line => !occupied.has(line.requestPosition) && !excluded.includes(line.requestPosition));
  const total = selected.reduce((sum, line) => sum + Number(prices.get(offerLineKey(line))?.totalPrice || 0), 0);
  const submit = async () => {
    if (!selected.length || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError('');
    try {
      if (await onSelect(offer.id, selected.map(line => line.requestPosition)) !== true) {
        submitting.current = false;
        setPending(false);
      }
    } catch (err) {
      submitting.current = false;
      setPending(false);
      setError(err?.message || 'Не удалось утвердить позиции. Обновите КП и повторите.');
    }
  };
  return <fieldset disabled={pending} style={{border:`1px solid ${C.border}`,borderRadius:6,padding:8,minWidth:220,maxWidth:'100%'}}>
    <legend>Заказ у поставщика {supplierName || offer.supplierName}</legend>
    <p>Доставка — {offer.deliveryDays != null ? offer.deliveryDays + ' дн.' : 'срок не указан'} · {offer.paymentTerms || 'Условия оплаты не указаны'}</p>
    {requested.map(line => <label key={line.requestPosition} style={{display:'flex',gap:8,alignItems:'start',marginBottom:6}}>
      <input type="checkbox" aria-label={`Заказать ${line.materialName}`} disabled={occupied.has(line.requestPosition)} checked={selected.includes(line)} onChange={() => setExcluded(prev => prev.includes(line.requestPosition) ? prev.filter(p => p !== line.requestPosition) : [...prev,line.requestPosition])}/>
      <span>{line.materialName} · {line.quantity} {line.unit} · {formatRub(Number(prices.get(offerLineKey(line))?.pricePerUnit || 0))}/ед.
        {occupied.has(line.requestPosition) && <small style={{display:'block'}}>Уже заказано</small>}
      </span>
    </label>)}
    <p>Выбрано: {selected.length} · {formatRub(total)}</p>
    <button type="button" style={buttonStyle} disabled={!selected.length || pending} onClick={submit}>
      {pending ? 'Подтверждение…' : 'Подтвердить заказ'}
    </button>
    {error && <p role="alert" style={{color:C.danger}}>{error}</p>}
  </fieldset>;
}
