import React, { useState } from 'react';

const CONFIRM_WORD = 'УДАЛИТЬ';

export default function AccountProfileModal({
  API = '',
  user,
  open,
  onClose,
  closeButtonRef,
  onDeleted,
  C = {},
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [soleOwner, setSoleOwner] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!open || !user) return null;
  const theme = {
    text: C.text || '#111827',
    textSec: C.textSec || '#4b5563',
    bgWhite: C.bgWhite || '#fff',
    border: C.border || '#e5e7eb',
    danger: C.danger || '#dc2626',
    bg: C.bg || '#f9fafb',
  };
  const close = () => {
    if (busy) return;
    setConfirmOpen(false);
    setPassword('');
    setConfirm('');
    setAccepted(false);
    setSoleOwner(false);
    setError('');
    if (typeof onClose === 'function') onClose();
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch((API || '') + '/auth/delete-account', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password,
          confirm: confirm.trim(),
          confirmSoleOwner: soleOwner,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof data.detail === 'string' ? data.detail : 'Не удалось удалить аккаунт');
      }
      try {
        sessionStorage.setItem('accountDeletedNotice', '1');
      } catch (_e) {}
      if (typeof onDeleted === 'function') onDeleted();
      if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
        window.location.reload();
      }
    } catch (submitError) {
      setError(submitError.message || 'Не удалось удалить аккаунт');
    } finally {
      setBusy(false);
    }
  };
  const canSubmit = accepted && confirm.trim() === CONFIRM_WORD && password && !busy;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-profile-title"
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 1200,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
      }}
    >
      <div style={{
        width: 'min(440px, 100%)', maxHeight: '90vh', overflowY: 'auto',
        background: theme.bgWhite, color: theme.text, borderRadius: '14px',
        border: '1px solid ' + theme.border, padding: '18px',
      }}>
        <h2 id="account-profile-title" style={{ margin: '0 0 8px', fontSize: '18px' }}>Аккаунт</h2>
        <p style={{ margin: '0 0 4px', fontSize: '14px' }}>{user.name || 'Пользователь'}</p>
        <p style={{ margin: '0 0 16px', fontSize: '12px', color: theme.textSec }}>{user.email || ''}</p>

        {!confirmOpen ? (
          <>
            {user.role !== 'system_owner' && (
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                style={{
                  width: '100%', minHeight: 44, borderRadius: 10, cursor: 'pointer',
                  border: '1px solid ' + theme.danger, background: '#fef2f2',
                  color: theme.danger, fontWeight: 700,
                }}
              >
                Удалить аккаунт
              </button>
            )}
            {user.role === 'system_owner' && (
              <p role="note" style={{ fontSize: '13px', color: theme.textSec }}>
                Владелец платформы не может удалить свой аккаунт этой кнопкой.
              </p>
            )}
            <button ref={closeButtonRef} type="button" onClick={close} style={{
              width: '100%', minHeight: 44, marginTop: 10, borderRadius: 10, cursor: 'pointer',
              border: '1px solid ' + theme.border, background: theme.bg, color: theme.text,
            }}>
              Закрыть
            </button>
          </>
        ) : (
          <>
            <p style={{ fontSize: '13px', lineHeight: 1.45, marginTop: 0 }}>
              После удаления вход в программу закрывается сразу. Имя, почта, телефон,
              сессии и другие данные профиля обезличиваются или удаляются по 152-ФЗ.
              Бухгалтерские и договорные записи сохраняются в архиве без доступа к вашему профилю.
            </p>
            <label style={{ display: 'block', fontSize: '12px', marginBottom: 8 }}>
              Пароль
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                style={{ display: 'block', width: '100%', marginTop: 4, minHeight: 40, boxSizing: 'border-box' }}
              />
            </label>
            <label style={{ display: 'block', fontSize: '12px', marginBottom: 8 }}>
              Введите слово УДАЛИТЬ
              <input
                type="text"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                style={{ display: 'block', width: '100%', marginTop: 4, minHeight: 40, boxSizing: 'border-box' }}
              />
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: '13px', marginBottom: 8 }}>
              <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} />
              <span>Я понимаю, что вход будет закрыт, а данные профиля удалены.</span>
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: '13px', marginBottom: 8 }}>
              <input type="checkbox" checked={soleOwner} onChange={(event) => setSoleOwner(event.target.checked)} />
              <span>Если я единственный пользователь компании, подтверждаю удаление аккаунта. Компания останется без активных пользователей.</span>
            </label>
            {error && <p role="alert" style={{ color: theme.danger, fontSize: '13px' }}>{error}</p>}
            <button
              type="button"
              disabled={!canSubmit}
              onClick={submit}
              style={{
                width: '100%', minHeight: 44, borderRadius: 10, cursor: canSubmit ? 'pointer' : 'not-allowed',
                border: '1px solid ' + theme.danger, background: theme.danger, color: '#fff', fontWeight: 700,
              }}
            >
              {busy ? 'Удаляем…' : 'Удалить аккаунт навсегда'}
            </button>
            <button type="button" onClick={() => { setConfirmOpen(false); setError(''); }} style={{
              width: '100%', minHeight: 44, marginTop: 10, borderRadius: 10, cursor: 'pointer',
              border: '1px solid ' + theme.border, background: theme.bg, color: theme.text,
            }}>
              Отмена
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function AccountAccessButton({ API, user, onDeleted, C, btnG, label = 'Аккаунт', restoreFocusOnClose = false }) {
  const trigger = React.useRef(null);
  const [open, setOpen] = useState(false);
  if (!user) return null;
  return (
    <>
      <button ref={trigger} type="button" onClick={() => setOpen(true)} style={{ ...(btnG || {}), fontSize: '12px' }}>
        {label}
      </button>
      <AccountProfileModal
        API={API}
        user={user}
        open={open}
        onClose={() => {
          setOpen(false);
          if (restoreFocusOnClose) trigger.current?.focus();
        }}
        onDeleted={onDeleted}
        C={C}
      />
    </>
  );
}
