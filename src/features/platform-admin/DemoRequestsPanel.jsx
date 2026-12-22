import SubmitButton from '../../components/common/SubmitButton';
import { confirmAction } from '../../utils/actionDialogs';
import { useState } from 'react';

import { buildCompanyOnboardingResult } from './companyOnboarding';

function errorText(data, fallback) {
  const detail = data?.detail;
  if (typeof detail === 'string' && detail) return detail;
  if (detail && typeof detail.message === 'string') return detail.message;
  return fallback;
}

function trialDaysOf(tariffs) {
  const demo = (tariffs || []).find((item) => item.id === 'demo');
  const days = Number(demo?.trialDays);
  return Number.isFinite(days) && days > 0 ? days : 14;
}

export default function DemoRequestsPanel({
  requests = [],
  demoCompany = { company: null, users: [] },
  tariffs = [],
  sendJson,
  onReload,
  C = {},
  card = {},
  btnO = {},
  btnG = {},
  btnGr = {},
  btnR = {},
  inp = {},
  badge = () => ({}),
}) {
  const [draftRequestId, setDraftRequestId] = useState(null);
  const [draft, setDraft] = useState({});
  const [invite, setInvite] = useState(null);
  const [accessLink, setAccessLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const sample = demoCompany?.company || null;
  const users = Array.isArray(demoCompany?.users) ? demoCompany.users : [];
  const contents = demoCompany?.contents || null;

  const openDraft = (request) => {
    setInvite(null);
    setDraftRequestId(request.id);
    setDraft({
      name: request.company_name || '',
      inn: request.inn || '',
      contactName: request.contact_name || '',
      contactPhone: request.phone || '',
      contactEmail: request.email || '',
      trialDays: String(trialDaysOf(tariffs)),
    });
  };

  const createCompany = async () => {
    setBusy(true);
    try {
      const response = await sendJson('/demo-requests/' + draftRequestId + '/create-company', {
        method: 'POST',
        body: JSON.stringify({
          name: draft.name,
          inn: draft.inn,
          contactName: draft.contactName,
          contactPhone: draft.contactPhone,
          contactEmail: draft.contactEmail,
          trialDays: Number(draft.trialDays),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        alert(errorText(data, 'Не удалось создать компанию'));
        return;
      }
      const onboarding = buildCompanyOnboardingResult(data, draft, window.location.origin);
      setInvite({
        ...onboarding,
        alreadyCreated: Boolean(data.alreadyCreated),
        inviteUsed: Boolean(data.inviteUsed),
      });
      if (onReload) await onReload();
    } finally {
      setBusy(false);
    }
  };

  const toggleSample = async () => {
    if (sample) {
      const accepted = (await confirmAction(
        'Пересоздать учебную демо-компанию? Будут удалены только её примеры. Клиентские компании не изменятся.',
      ));
      if (!accepted) return;
    }
    setBusy(true);
    setAccessLink(null);
    try {
      const path = sample ? '/system/demo-company/recreate' : '/system/demo-company';
      const response = await sendJson(path, {
        method: 'POST',
        body: sample ? JSON.stringify({ confirm: true }) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        alert(errorText(data, 'Не удалось подготовить демо-компанию'));
        return;
      }
      if (onReload) await onReload();
    } finally {
      setBusy(false);
    }
  };

  const issueAccess = async (user) => {
    setBusy(true);
    try {
      const response = await sendJson('/system/demo-company/users/' + user.id + '/access-link', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        alert(errorText(data, 'Не удалось выпустить ссылку'));
        return;
      }
      setAccessLink({
        userId: user.id,
        email: data.email || user.email,
        link: data.resetLink || '',
        expiresAt: data.expiresAt || '',
      });
    } finally {
      setBusy(false);
    }
  };

  const copy = async (value) => {
    if (!value || !navigator.clipboard?.writeText) return;
    await navigator.clipboard.writeText(value);
    alert('Ссылка скопирована');
  };

  return (
    <div>
      <div style={{ ...card, padding: '14px', marginBottom: '14px' }}>
        <b style={{ color: C.text, fontSize: '15px', display: 'block' }}>Учебная демо-компания</b>
        <p style={{ color: C.textSec, fontSize: '12px', margin: '4px 0 10px' }}>
          Отдельная компания с вымышленными примерами. В статистику клиентов не входит и за неоплату не блокируется.
          Пароли нигде не показываются: для входа выпускается одноразовая ссылка.
        </p>
        <button type="button" onClick={toggleSample} disabled={busy} style={btnO}>
          Создать/пересоздать демо-компанию
        </button>
        {sample && (
          <div style={{ marginTop: '12px' }}>
            <p style={{ color: C.text, fontSize: '13px', margin: '0 0 6px' }}>
              <b>{sample.name}</b>
              <span style={{ ...badge(C.info, C.infoLight, C.infoBorder), marginLeft: '8px' }}>демо</span>
            </p>
            {contents && (
              <p style={{ color: C.textMuted, fontSize: '12px', margin: '0 0 8px' }}>
                Объекты: {(contents.projects || []).join(', ') || '—'}. Смета: {contents.estimate || '—'}.
                Заявка: {contents.supplyRequest || '—'}. КП: {contents.supplierOffer || '—'}.
              </p>
            )}
            {users.map((user) => (
              <div key={user.id} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '6px' }}>
                <span style={{ color: C.text, fontSize: '12px' }}>{user.roleLabel || user.role}: {user.email}</span>
                <button type="button" onClick={() => issueAccess(user)} disabled={busy} style={{ ...btnG, padding: '4px 10px', fontSize: '11px' }}>
                  Выдать ссылку входа
                </button>
              </div>
            ))}
            {accessLink?.link && (
              <div style={{ marginTop: '10px' }}>
                <div style={{ padding: '8px', background: C.bgWhite, border: '1px solid ' + (C.border || '#ccc'), borderRadius: '6px', fontSize: '12px', wordBreak: 'break-all' }}>
                  {accessLink.link}
                </div>
                <p style={{ color: C.textMuted, fontSize: '11px', margin: '4px 0' }}>Действует до {accessLink.expiresAt}. Пароль в ссылке не записан.</p>
                <button type="button" onClick={() => copy(accessLink.link)} style={{ ...btnO, padding: '5px 10px', fontSize: '11px' }}>Скопировать ссылку</button>
              </div>
            )}
          </div>
        )}
      </div>

      <b style={{ color: C.text, fontSize: '15px', display: 'block', marginBottom: '12px' }}>Заявки на демо ({requests.length})</b>
      {requests.length === 0 && (
        <div style={{ ...card, padding: '30px', textAlign: 'center', color: C.textMuted }}>Заявок пока нет. Они будут приходить с лендинга.</div>
      )}
      {requests.map((request) => (
        <div key={request.id} style={{ ...card, padding: '12px', marginBottom: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: '200px' }}>
              <b style={{ color: C.text, fontSize: '13px' }}>{request.company_name || '—'}</b>
              <p style={{ color: C.textSec, margin: '2px 0', fontSize: '12px' }}>
                {(request.contact_name || '—') + ' · ' + (request.phone || '') + (request.email ? ' · ' + request.email : '')}
              </p>
              {request.comment && <p style={{ color: C.textMuted, margin: 0, fontSize: '11px', fontStyle: 'italic' }}>«{request.comment}»</p>}
              {request.assigned_company_id && (
                <p style={{ color: C.textMuted, margin: '4px 0 0', fontSize: '11px' }}>Компания №{request.assigned_company_id}</p>
              )}
            </div>
            <span style={badge(
              request.status === 'Новая' ? C.warning : C.success,
              request.status === 'Новая' ? C.warningLight : C.successLight,
              request.status === 'Новая' ? C.warningBorder : C.successBorder,
            )}>{request.status}</span>
          </div>
          <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => openDraft(request)} style={{ ...btnO, padding: '4px 10px', fontSize: '11px' }}>Создать компанию</button>
            {request.status === 'Новая' && (
              <SubmitButton type="button" onClick={async () => { await sendJson('/demo-requests/' + request.id, { method: 'PUT', body: JSON.stringify({ status: 'Обработана' }) }); if (onReload) onReload(); }} style={{ ...btnGr, padding: '4px 10px', fontSize: '11px' }}>✓ Обработана</SubmitButton>
            )}
            {request.status === 'Новая' && (
              <SubmitButton type="button" onClick={async () => { await sendJson('/demo-requests/' + request.id, { method: 'PUT', body: JSON.stringify({ status: 'Отклонена' }) }); if (onReload) onReload(); }} style={{ ...btnR, padding: '4px 10px', fontSize: '11px' }}>✕ Отклонить</SubmitButton>
            )}
          </div>
          {draftRequestId === request.id && (
            <div style={{ marginTop: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '8px' }}>
                <input aria-label="Название компании" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} style={inp} />
                <input aria-label="ИНН" value={draft.inn} onChange={(event) => setDraft({ ...draft, inn: event.target.value })} style={inp} />
                <input aria-label="Контакт" value={draft.contactName} onChange={(event) => setDraft({ ...draft, contactName: event.target.value })} style={inp} />
                <input aria-label="Телефон" value={draft.contactPhone} onChange={(event) => setDraft({ ...draft, contactPhone: event.target.value })} style={inp} />
                <input aria-label="Email директора" value={draft.contactEmail} onChange={(event) => setDraft({ ...draft, contactEmail: event.target.value })} style={inp} />
                <input aria-label="Дней пробного тарифа" type="number" min="1" max="365" value={draft.trialDays} onChange={(event) => setDraft({ ...draft, trialDays: event.target.value })} style={inp} />
              </div>
              <button type="button" onClick={createCompany} disabled={busy} style={{ ...btnO, marginTop: '8px' }}>Создать и выдать приглашение</button>
            </div>
          )}
          {invite && draftRequestId === request.id && (
            <div style={{ marginTop: '10px' }}>
              {invite.alreadyCreated && <p style={{ color: C.textSec, fontSize: '12px' }}>Компания уже создана, повторно она не добавляется.</p>}
              {invite.inviteUsed && <p style={{ color: C.textSec, fontSize: '12px' }}>Приглашение директора уже использовано.</p>}
              {invite.inviteLink && (
                <>
                  <div style={{ padding: '8px', background: C.bgWhite, border: '1px solid ' + (C.border || '#ccc'), borderRadius: '6px', fontSize: '12px', wordBreak: 'break-all' }}>{invite.inviteLink}</div>
                  <button type="button" onClick={() => copy(invite.inviteLink)} style={{ ...btnO, padding: '5px 10px', fontSize: '11px', marginTop: '8px' }}>Скопировать ссылку</button>
                </>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
