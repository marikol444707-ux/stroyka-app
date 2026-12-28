import React, { useEffect, useRef, useState } from 'react';
import { API } from '../../api';
import './EmailQuotePage.css';

async function quoteRequest(action, data, signal) {
  const response = await fetch(API + '/supplier-offers/email-quote/' + action, {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(data),
    signal,
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(typeof result.detail === 'string' ? result.detail : 'Проверьте поля и повторите отправку.');
  }
  return result;
}

export default function EmailQuotePage({ token }) {
  const [quote, setQuote] = useState(null);
  const [prices, setPrices] = useState([]);
  const [deliveryDays, setDeliveryDays] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('');
  const [supplierMessage, setSupplierMessage] = useState('');
  const [vatIncluded, setVatIncluded] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [registrationPath, setRegistrationPath] = useState('');
  const submitting = useRef(false);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    quoteRequest('access', {token}, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setQuote(result);
      setPrices(result.lines.map(() => ''));
    }).catch(err => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [token]);

  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await quoteRequest('respond', {
        token, prices: prices.map(price => price.trim().replace(',', '.')),
        deliveryDays: Number(deliveryDays), paymentTerms, supplierMessage, vatIncluded,
      });
      if (typeof result.registrationPath === 'string' && /^\/app#supplierInvite=[A-F0-9]{20}$/.test(result.registrationPath)) {
        setRegistrationPath(result.registrationPath);
      }
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <main className="email-quote">
    {!token ? <p role="alert">Откройте ссылку из письма с запросом КП.</p> :
      sent ? <>
        <h1>Предложение отправлено</h1>
        <p>Заказчик увидит цены, срок и условия оплаты в своей заявке.</p>
        {registrationPath
          ? <a href={registrationPath}>Зарегистрировать кабинет поставщика</a>
          : <a href="/app">Войти в кабинет поставщика</a>}
      </> :
      <>
        <h1>{quote ? `Запрос КП №${quote.number}` : 'Запрос коммерческого предложения'}</h1>
        {error && <p role="alert">{error}</p>}
        {!quote && !error && <p role="status">Загружаем запрос…</p>}
        {quote && <form onSubmit={submit}>
          <p>{quote.buyer}{quote.project ? ` · ${quote.project}` : ''}</p>
          <fieldset disabled={busy}>
            <legend>Цены за единицу, ₽</legend>
            {quote.lines.map((line, index) => <label key={index}>
              <span>{line.materialName} · {line.quantity} {line.unit}</span>
              <input aria-label={`Цена за единицу: ${line.materialName}`} type="text"
                inputMode="decimal" maxLength={24} required pattern="[0-9]+([.,][0-9]{1,2})?"
                value={prices[index] || ''} onChange={event => {
                  const value = event.target.value;
                  setPrices(previous => previous.map((price, i) => i === index ? value : price));
                }} />
            </label>)}
            <label>Срок поставки, дней
              <input type="number" value={deliveryDays} onChange={e => setDeliveryDays(e.target.value)}
                min="0" max="3650" required />
            </label>
            <label>Условия оплаты
              <input value={paymentTerms} onChange={e => setPaymentTerms(e.target.value)}
                maxLength={200} required />
            </label>
            <label className="email-quote-vat">
              <input type="checkbox" checked={vatIncluded} onChange={e => setVatIncluded(e.target.checked)} />
              Цена включает НДС
            </label>
            <label>Комментарий
              <textarea value={supplierMessage} onChange={e => setSupplierMessage(e.target.value)} maxLength={2000} />
            </label>
            <button type="submit">{busy ? 'Отправляем…' : 'Отправить КП'}</button>
          </fieldset>
        </form>}
      </>}
  </main>;
}
