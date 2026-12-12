const showInlineNotice = (message, role) => {
  if (typeof document === 'undefined' || !document.body) return;
  let host = document.querySelector('[data-stroyka-inline-dialog]');
  if (!host) {
    host = document.createElement('div');
    host.setAttribute('data-stroyka-inline-dialog', 'true');
    host.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:10000;display:flex;flex-direction:column;gap:8px;';
    document.body.appendChild(host);
  }
  const box = document.createElement('div');
  box.setAttribute('role', role);
  box.textContent = message;
  box.style.cssText = 'background:#1e293b;color:#fff;padding:12px 14px;border-radius:10px;font:14px/1.4 sans-serif;white-space:pre-wrap;';
  host.appendChild(box);
  window.setTimeout(() => box.remove(), 8000);
};

export function installInlineDialogs() {
  if (typeof window === 'undefined' || window.__stroykaInlineDialogs) return;
  window.__stroykaInlineDialogs = true;
  let armedConfirm = '';
  window.alert = message => {
    showInlineNotice(String(message ?? ''), 'alert');
  };
  window.confirm = message => {
    const text = String(message ?? '');
    if (armedConfirm === text) {
      armedConfirm = '';
      return true;
    }
    armedConfirm = text;
    showInlineNotice(text + '\nНажмите ещё раз, чтобы подтвердить.', 'alertdialog');
    return false;
  };
}
