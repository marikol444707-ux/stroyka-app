import React, { useCallback, useEffect, useState } from 'react';
import { PartnerTotals } from '../referral-partners/PartnerPages';
import { formatRub } from '../../utils/formatMoney';

async function request(sendJson, path, options = {}) {
  const response = await sendJson(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Повторите попытку');
  return data;
}

const root = '/system/referral-partners';
const json = (body, method = 'POST') => ({ method, body: JSON.stringify(body) });

function PartnerSummary({ partner, sendJson }) {
  const [ledger, setLedger] = useState(null);
  const [privateUrl, setPrivateUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const endpoint = root + '/' + partner.id;
  const referralUrl = window.location.origin + '/app?newCompany=1&ref=' + encodeURIComponent(partner.code);
  const loadLedger = useCallback(async (before = null, signal) => {
    setError('');
    try {
      const next = await request(sendJson, endpoint + '/accruals' + (before ? '?before=' + before : ''), { signal });
      if (!signal?.aborted) setLedger(old => before ? { ...next, rows: [...old.rows, ...next.rows] } : next);
    } catch (error) {
      if (!signal?.aborted) setError(error.message);
    }
  }, [endpoint, sendJson]);

  useEffect(() => {
    const controller = new AbortController();
    void loadLedger(null, controller.signal);
    return () => controller.abort();
  }, [loadLedger]);

  async function renewLink() {
    setBusy(true);
    setError('');
    try {
      const data = await request(sendJson, endpoint + '/portal', json({}));
      setPrivateUrl(window.location.origin + '/app?partnerCabinet=1#' + data.portalToken);
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  async function markPaid(event, row) {
    event.preventDefault();
    const reference = new FormData(event.currentTarget).get('reference');
    setBusy(true);
    setError('');
    try {
      await request(sendJson, endpoint + '/accruals/' + row.id + '/paid', json({ reference }));
      await loadLedger();
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  return <section aria-label="Данные партнёра">
    <h3>{partner.name}</h3>
    <p>{partner.contacts} · {partner.requisites} · {partner.rate}% · промокод <b>{partner.code}</b></p>
    <label>Реферальная ссылка <input className="referral-url" readOnly value={referralUrl} onFocus={event => event.target.select()} /></label>
    <div className="referral-actions">
      <button type="button" disabled={busy} onClick={renewLink}>
        {partner.portal_enabled || privateUrl ? 'Заменить приватную ссылку кабинета' : 'Выпустить приватную ссылку кабинета'}
      </button>
      {privateUrl && <label>Ссылка партнёра <input className="referral-url" readOnly value={privateUrl} onFocus={event => event.target.select()} /></label>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!ledger && !error && <p role="status">Загружаем начисления…</p>}
    {ledger && <>
      <PartnerTotals stats={ledger.stats} />
      <h4>Журнал начислений</h4>
      {!ledger.rows.length && <p>Начислений пока нет.</p>}
      <ul className="referral-records">
        {ledger.rows.map(row => <li key={row.id}>
          <div><b>{row.company_name}</b> · платёж №{row.payment_id} · {String(row.accrued_at).slice(0, 10)}</div>
          <div>{formatRub(row.payment_amount)} × {row.rate}% = {formatRub(row.amount)}</div>
          {row.paid_at ? <p>Выплачено {String(row.paid_at).slice(0, 10)} · {row.payout_reference}</p> :
            <form className="referral-actions" onSubmit={event => markPaid(event, row)}>
              <label>Документ выплаты <input name="reference" required maxLength={200} /></label>
              <button type="submit" disabled={busy}>Отметить выплату</button>
            </form>}
        </li>)}
      </ul>
      {ledger.next && <button type="button" onClick={() => loadLedger(ledger.next)}>Предыдущие начисления</button>}
    </>}
  </section>;
}

export default function ReferralPartnersPanel({ sendJson }) {
  const [partners, setPartners] = useState([]);
  const [next, setNext] = useState(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async (after = 0, signal) => {
    try {
      const data = await request(sendJson, root + '?after=' + after, { signal });
      if (!signal?.aborted) {
        setPartners(old => after ? [...old, ...data.partners.filter(partner => !old.some(item => item.id === partner.id))] : data.partners);
        setNext(data.next);
      }
    } catch (error) {
      if (!signal?.aborted) setError(error.message);
    }
  }, [sendJson]);

  useEffect(() => {
    const controller = new AbortController();
    void load(0, controller.signal);
    return () => controller.abort();
  }, [load]);

  async function create(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    try {
      const created = await request(sendJson, root, json(values));
      form.reset();
      setPartners(old => [...old, created]);
      setSelected(String(created.id));
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }

  const partner = partners.find(row => String(row.id) === selected);
  return <section className="referral-console">
    <h2>Партнёрская программа</h2>
    <details>
      <summary>Добавить партнёра</summary>
      <form className="referral-form" onSubmit={create}>
        <label>Имя или организация<input name="name" required maxLength={160} /></label>
        <label>Контакты<input name="contacts" required maxLength={500} /></label>
        <label>Реквизиты<textarea name="requisites" required maxLength={2000} /></label>
        <label>Ставка, %<input name="rate" inputMode="decimal" required /></label>
        <button type="submit" disabled={busy}>Создать партнёра</button>
      </form>
    </details>
    {error && <p role="alert">{error}</p>}
    <div className="referral-actions">
      <label>Партнёр <select value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Выберите партнёра</option>
        {partners.map(p => <option key={p.id} value={p.id}>{p.name} · {p.code}</option>)}
      </select></label>
      {next && <button type="button" onClick={() => load(next)}>Ещё партнёры</button>}
    </div>
    {partner && <PartnerSummary key={partner.id} partner={partner} sendJson={sendJson} />}
  </section>;
}
