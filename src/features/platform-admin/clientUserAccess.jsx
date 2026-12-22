import { askText } from '../../utils/actionDialogs';
import { confirmAction } from '../../utils/actionDialogs';
import { useEffect, useState } from 'react';

const PLATFORM_ROLES = ['system_owner', 'platform_admin', 'platform_support', 'billing_admin'];
export const DELETE_CONFIRM_WORD = 'УДАЛИТЬ';

export function formatUsageDate(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
  return date.toLocaleDateString('ru-RU');
}

export function formatLastLogin(value) {
  if (!value) return 'входов не было';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
  return date.toLocaleString('ru-RU', {day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit'});
}

export function canBlockClientUser(item, currentUser) {
  if (!item || item.id == null) return false;
  if (String(item.id) === String(currentUser?.id || '')) return false;
  if (Number(item.companyId) === 1) return false;
  if (PLATFORM_ROLES.includes(item.role)) return false;
  const memberships = item.companyMemberships || item.userCompanyRoles || [];
  return !memberships.some((row) => Number(row.companyId || row.company_id) === 1);
}

export async function submitClientUserAccess(sendJson, item) {
  const blocking = item.active !== false;
  const who = item.name || item.email || 'этого пользователя';
  const question = blocking
    ? `Заблокировать ${who}?\n\nЧеловек сразу выйдет из программы и не сможет войти, пока доступ не вернут. Старые ссылки сброса пароля перестанут работать.`
    : `Разблокировать ${who}?\n\nЧеловек снова сможет войти.`;
  if (!(await confirmAction(question))) return {ok: false, cancelled: true};
  const reason = (await askText('Причина (можно оставить пустой и нажать OK):', ''));
  if (reason === null) return {ok: false, cancelled: true};
  const response = await sendJson('/system/client-users/' + item.id + '/access', {
    method: 'POST',
    body: JSON.stringify({action: blocking ? 'block' : 'unblock', reason}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    window.alert(data.detail || 'Не удалось изменить доступ');
    return {ok: false, error: data.detail || ''};
  }
  return {ok: true, data};
}

export function ClientUserFactLine({item, C}) {
  const muted = C?.textMuted || '#667';
  return (
    <p style={{color: muted, fontSize: '11px', margin: '2px 0 0', overflowWrap: 'anywhere'}}>
      {item.email || 'почта не указана'}
      {' · '}{item.roleLabel || item.role || 'роль не указана'}
      {' · зарегистрирован '}{formatUsageDate(item.createdAt)}
      {' · последний вход '}{formatLastLogin(item.lastLoginAt)}
      {' · действий за 30 дней: '}{Number(item.actions30d || 0)}
      {' · '}{item.active === false ? 'заблокирован' : 'активен'}
    </p>
  );
}

export function ClientUserAccessButton({item, currentUser, canManage, onChange, style}) {
  if (!canManage || !canBlockClientUser(item, currentUser)) return null;
  const label = item.active === false ? 'Разблокировать' : 'Заблокировать';
  return (
    <button type="button" onClick={() => onChange(item)} style={style}>{label}</button>
  );
}

export function canDeleteClientUser(item, currentUser) {
  return currentUser?.role === 'system_owner' && canBlockClientUser(item, currentUser);
}

export function confirmationMatches(text, users) {
  const typed = String(text || '').trim();
  if (typed === DELETE_CONFIRM_WORD) return true;
  if (!users || users.length !== 1) return false;
  const email = String(users[0]?.email || '').trim().toLowerCase();
  return Boolean(email) && typed.toLowerCase() === email;
}

function detailText(data) {
  if (!data) return 'Не удалось удалить';
  if (typeof data.detail === 'string' && data.detail) return data.detail;
  if (Array.isArray(data.detail)) {
    return data.detail.map((item) => item?.msg || String(item)).join('; ');
  }
  return 'Не удалось удалить';
}

function resultLine(result, users) {
  const person = (users || []).find((item) => String(item.id) === String(result.userId));
  const name = person?.name || person?.email || ('пользователь ' + result.userId);
  if (!result.ok) return name + ': ' + (result.detail || 'не удалось удалить');
  if (result.mode === 'hard') return name + ' удалён полностью, почта снова свободна.';
  return name + ' скрыт из списков. Почта свободна, заявки и документы остаются с его именем.';
}

export function ClientUserDeleteButton({item, currentUser, onDelete, style}) {
  if (!canDeleteClientUser(item, currentUser)) return null;
  return (
    <button type="button" onClick={() => onDelete(item)} style={style}>Удалить</button>
  );
}

export function ClientUserSelectBox({item, currentUser, checked, onToggle}) {
  if (!canDeleteClientUser(item, currentUser)) return null;
  const label = 'Выбрать ' + (item.name || item.email || 'пользователя');
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={Boolean(checked)}
      onChange={() => onToggle(item)}
      style={{marginRight: '8px'}}
    />
  );
}

export function ClientUserDeleteModal({users, companyId, sendJson, onClose, onDone, C}) {
  const people = Array.isArray(users) ? users.filter((item) => item && item.id != null) : [];
  const many = people.length > 1;
  const [reason, setReason] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = people.map((item) => item.id).join(',');

  useEffect(() => {
    setReason('');
    setConfirmText('');
    setError('');
    setBusy(false);
  }, [key]);

  if (!people.length) return null;
  const ready = reason.trim() && confirmationMatches(confirmText, people) && !busy;
  const text = C?.text || '#111';
  const muted = C?.textSec || '#555';
  const border = C?.border || '#ddd';
  const danger = C?.danger || '#b00';
  const panel = C?.bgWhite || '#fff';

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      const response = await sendJson('/system/client-users/delete', {
        method: 'POST',
        body: JSON.stringify({
          userIds: people.map((item) => item.id),
          reason: reason.trim(),
          confirm: confirmText.trim(),
          companyId: companyId || people[0].companyId || null,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(detailText(data));
        setBusy(false);
        return;
      }
      const results = Array.isArray(data.results) ? data.results : [];
      const lines = results.map((result) => resultLine(result, people));
      window.alert(lines.join('\n') || 'Готово');
      if (onDone) await onDone();
      if (onClose) onClose();
    } catch {
      setError('Не удалось удалить пользователя');
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="client-user-delete-title"
      style={{position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.45)', zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px'}}
    >
      <form
        onSubmit={(event) => { event.preventDefault(); submit(); }}
        style={{background: panel, color: text, border: '1px solid ' + border, borderRadius: '12px', padding: '16px', maxWidth: '460px', width: '100%', boxShadow: '0 12px 40px rgba(0,0,0,0.18)'}}
      >
        <b id="client-user-delete-title" style={{display: 'block', fontSize: '16px', marginBottom: '8px'}}>
          {many ? 'Удалить выбранных пользователей?' : 'Удалить пользователя?'}
        </b>
        <p style={{color: muted, fontSize: '13px', margin: '0 0 8px'}}>
          {people.map((item) => item.name || item.email).join(', ')}
        </p>
        <p style={{color: muted, fontSize: '12px', margin: '0 0 12px'}}>
          Если у человека нет заявок, документов и других записей, учётная запись удалится совсем.
          Если записи уже есть, он исчезнет из списков и не сможет войти, а почта освободится для новой регистрации.
          Заявки и документы останутся с его именем. Открытый сеанс сразу закрывается.
        </p>
        <label htmlFor="client-user-delete-reason" style={{display: 'block', fontSize: '12px', marginBottom: '4px'}}>Почему удаляем</label>
        <textarea
          id="client-user-delete-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={3}
          style={{width: '100%', boxSizing: 'border-box', marginBottom: '10px', border: '1px solid ' + border, borderRadius: '8px', padding: '8px', font: 'inherit'}}
        />
        <label htmlFor="client-user-delete-confirm" style={{display: 'block', fontSize: '12px', marginBottom: '4px'}}>
          {many ? 'Для подтверждения введите слово УДАЛИТЬ' : 'Для подтверждения введите почту или слово УДАЛИТЬ'}
        </label>
        <input
          id="client-user-delete-confirm"
          value={confirmText}
          onChange={(event) => setConfirmText(event.target.value)}
          autoComplete="off"
          style={{width: '100%', boxSizing: 'border-box', marginBottom: '12px', border: '1px solid ' + border, borderRadius: '8px', padding: '8px', font: 'inherit'}}
        />
        {error && <p style={{color: danger, fontSize: '12px', margin: '0 0 10px', whiteSpace: 'pre-wrap'}}>{error}</p>}
        <div style={{alignItems:'center',flexWrap:'wrap',display: 'flex', gap: '8px', justifyContent: 'flex-end'}}>
          <button type="button" onClick={onClose} disabled={busy} style={{padding: '8px 12px'}}>Отмена</button>
          <button type="submit" disabled={!ready} style={{padding: '8px 12px', background: danger, color: '#fff', border: 'none', borderRadius: '8px', opacity: ready ? 1 : 0.55}}>
            {busy ? 'Удаляем…' : 'Удалить пользователя'}
          </button>
        </div>
      </form>
    </div>
  );
}
