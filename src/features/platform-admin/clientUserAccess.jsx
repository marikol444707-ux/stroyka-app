const PLATFORM_ROLES = ['system_owner', 'platform_admin', 'platform_support', 'billing_admin'];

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
  if (!window.confirm(question)) return {ok: false, cancelled: true};
  const reason = window.prompt('Причина (можно оставить пустой и нажать OK):', '');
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
