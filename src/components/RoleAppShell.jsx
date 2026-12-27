import React from 'react';
import { menuForRole } from '../features/app-shell/roleMenus';
import { AccountAccessButton } from '../features/account/AccountProfileModal';

export default function RoleAppShell({
  title,
  subtitle,
  items,
  activeId,
  onSelect,
  onLogout,
  user,
  API,
  navigation,
  children,
}) {
  const menu = Array.isArray(items) && items.length ? items : menuForRole();
  const logout = typeof onLogout === 'function' ? onLogout : () => {};
  const select = typeof onSelect === 'function' ? onSelect : () => {};

  return (
    <div className="safe-page role-app-shell" style={{ minHeight: '100vh', backgroundColor: 'var(--c-bg)', '--safe-pad-top': '20px', '--safe-pad-x': '20px', '--safe-pad-bottom': '20px' }}>
      <div style={{ maxWidth: '800px', margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', overflowWrap:'anywhere', gap: '12px', marginBottom: '16px' }}>
          <div>
            <b style={{ display: 'block', fontSize: '18px' }}>{title || 'Кабинет'}</b>
            {subtitle ? <p style={{ margin: 0, fontSize: '13px' }}>{subtitle}</p> : null}
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <AccountAccessButton API={API} user={user} onDeleted={logout} btnG={{minHeight:44, padding:'8px 12px', borderRadius:10, border:'1px solid var(--c-border)', background:'var(--c-bg-white)', color:'var(--c-text)', cursor:'pointer'}} />
            <button className="role-app-logout" type="button" onClick={() => logout()}>Выйти</button>
          </div>
        </div>
        {navigation ?? <nav aria-label="Меню" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
          {menu.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={item.id === activeId ? 'page' : undefined}
              onClick={() => select(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>}
        {children}
      </div>
    </div>
  );
}
