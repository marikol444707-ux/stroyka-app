import React, { useEffect, useState } from 'react';

const FALLBACK_ACK = 'Ознакомлен: данные передаются ООО „Яндекс.Облако“ (РФ) по поручению';

export default function CompanyAiSettings({ API, C, btnO, btnG, card, companyId, user }) {
  const [state, setState] = useState(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const director = user?.role === 'директор';

  useEffect(() => {
    if (typeof fetch !== 'function') {
      setError('Не удалось получить состояние ИИ. Обновите страницу.');
      return undefined;
    }
    let cancelled = false;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => { if (controller) controller.abort(); }, 12000);
    const headers = companyId ? { 'X-Company-Id': String(companyId) } : {};
    setState(null);
    setError('');
    setAcknowledged(false);
    fetch((API || '') + '/company/ai-feature', {
      credentials: 'include',
      headers,
      cache: 'no-store',
      signal: controller ? controller.signal : undefined,
    })
      .then(async response => {
        if (!response.ok || (response.headers && !response.headers.get('content-type')?.includes('json'))) throw new Error();
        const data = await response.json();
        if (typeof data?.enabled !== 'boolean') throw new Error();
        if (!cancelled) setState(data);
      })
      .catch(() => { if (!cancelled) setError('Не удалось получить состояние ИИ. Обновите страницу.'); })
      .finally(() => clearTimeout(timer));
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (controller) controller.abort();
    };
  }, [API, companyId]);

  const save = async (enabled) => {
    if (!director || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(API + '/company/ai-feature', {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(companyId ? { 'X-Company-Id': String(companyId) } : {}),
        },
        body: JSON.stringify({ enabled, acknowledged: enabled ? acknowledged : false }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Не удалось сохранить');
      setState(data);
      setAcknowledged(false);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  };

  if (!state) return <div style={card} role={error ? 'alert' : 'status'}>{error || 'Проверяем состояние ИИ…'}</div>;
  const enabled = state.consentEnabled ?? state.enabled;
  const available = state.commerciallyAvailable !== false;
  const ackText = state?.acknowledgementText || FALLBACK_ACK;
  const hint = state?.hint || 'Функция ИИ выключена. Включить её может только директор в разделе «Настройки».';

  return (
    <div style={{ ...card, padding: '20px', marginTop: '16px' }}>
      <h3 style={{ color: C.text, margin: '0 0 8px', fontSize: '16px' }}>ИИ для компании</h3>
      <p style={{ color: C.textSec, fontSize: '13px', margin: '0 0 12px' }}>
        {enabled && available ? 'ИИ включён: распознавание документов и помощник доступны этой компании.' : hint}
      </p>
      {state?.autoMigrated && enabled && (
        <p style={{ color: C.textMuted, fontSize: '12px', margin: '0 0 12px' }}>
          Для уже работавшей компании функция оставлена включённой при обновлении. Это отмечено в журнале.
        </p>
      )}
      {director && !enabled && (
        <label style={{ display: 'grid', gridTemplateColumns: '20px minmax(0, 1fr)', gap: '10px', alignItems: 'start', color: C.text, fontSize: '13px' }}>
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
            aria-label={ackText}
          />
          <span>{ackText}</span>
        </label>
      )}
      {director && (
        <button
          type="button"
          disabled={busy || (!enabled && !acknowledged)}
          onClick={() => save(!enabled)}
          style={{ ...(enabled ? btnG : btnO), marginTop: '12px' }}
        >
          {enabled ? 'Выключить ИИ' : available ? 'Включить ИИ' : 'Подтвердить согласие на ИИ'}
        </button>
      )}
      {!director && !enabled && (
        <p style={{ color: C.textSec, fontSize: '12px', margin: '8px 0 0' }}>Включить может только директор, в этом же разделе «Настройки».</p>
      )}
      {error && <p style={{ color: C.danger, fontSize: '13px' }}>{error}</p>}
    </div>
  );
}
