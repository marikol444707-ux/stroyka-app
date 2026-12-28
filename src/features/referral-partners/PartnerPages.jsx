import React, { useEffect, useState } from 'react';
import { formatRub } from '../../utils/formatMoney';
import './referrals.css';

export function PartnerTotals({ stats }) {
  return <dl className="referral-totals">
    <div><dt>Приведено компаний</dt><dd>{stats.referred}</dd></div>
    <div><dt>Активных клиентов</dt><dd>{stats.active}</dd></div>
    <div><dt>Начислено</dt><dd>{formatRub(stats.accrued)}</dd></div>
    <div><dt>Выплачено</dt><dd>{formatRub(stats.paid)}</dd></div>
    <div><dt>К выплате</dt><dd>{formatRub(stats.outstanding)}</dd></div>
  </dl>;
}

async function submitJson(API, path, body, signal) {
  const response = await fetch(API + path, {
    method: 'POST', credentials: 'omit', cache: 'no-store', signal,
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Повторите попытку');
  return result;
}

export function PartnerStatisticsPage({ API, token }) {
  const [view, setView] = useState({ loading: true });
  useEffect(() => {
    const controller = new AbortController();
    submitJson(API, '/site/referral-statistics', { token }, controller.signal)
      .then(data => setView({ data }))
      .catch(error => {
        if (!controller.signal.aborted) setView({ error: error.message });
      });
    return () => controller.abort();
  }, [API, token]);

  return <main className="referral-page">
    <a href="/app">Стройка</a>
    <h1>Кабинет партнёра</h1>
    {view.loading && <p role="status">Загружаем статистику…</p>}
    {view.error && <p role="alert">{view.error}</p>}
    {view.data && <>
      <h2>{view.data.name}</h2>
      <PartnerTotals stats={view.data.stats} />
    </>}
  </main>;
}

export function ReferralCompanyPage({ API, initialCode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      await submitJson(API, '/demo-request', { ...data, referralCode: data.referralCode.trim(), contactConsent: data.contactConsent === 'yes' });
      setDone(true);
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="referral-page">
    <a href="/app">Стройка</a>
    <h1>Подключить компанию</h1>
    {done ? <p role="status">Заявка принята. Мы свяжемся с вами для подключения и отправим приглашение директору.</p> :
      <form className="referral-form" onSubmit={submit}>
        <label>Организация<input name="companyName" required maxLength={255} autoComplete="organization" /></label>
        <label>Контактное лицо<input name="contactName" required maxLength={255} autoComplete="name" /></label>
        <label>Электронная почта<input name="email" type="email" required maxLength={255} autoComplete="email" /></label>
        <label>Телефон<input name="phone" type="tel" maxLength={40} autoComplete="tel" /></label>
        <label>Промокод партнёра<input name="referralCode" defaultValue={initialCode} maxLength={10} pattern="[A-Za-z0-9]{10}" /></label>
        <label className="referral-consent">
          <input required type="checkbox" name="contactConsent" value="yes" />
          <span>Согласен на <a href="/soglasie-erp.html" target="_blank" rel="noreferrer">обработку персональных данных</a> для ответа на заявку.</span>
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? 'Отправляем…' : 'Подать заявку'}</button>
      </form>}
  </main>;
}
