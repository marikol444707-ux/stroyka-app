const showInlineNotice = (message, role, onClose, warning = false) => {
  if (typeof document === 'undefined' || !document.body) return;
  let host = document.querySelector('[data-stroyka-inline-dialog]');
  if (!host) {
    host = document.createElement('div');
    host.setAttribute('data-stroyka-inline-dialog', 'true');
    host.style.cssText = 'position:fixed;right:12px;width:min(400px,calc(100vw - 24px));bottom:calc(84px + env(safe-area-inset-bottom, 0px));pointer-events:none;z-index:10000;display:flex;flex-direction:column;gap:8px;';
    document.body.appendChild(host);
  }
  const box = document.createElement('div');
  box.setAttribute('role', role);
  box.style.cssText = 'pointer-events:auto;box-sizing:border-box;max-height:28vh;overflow:auto;overflow-wrap:anywhere;background:#1e293b;color:#fff;padding:12px 14px;border-radius:10px;font:14px/1.4 sans-serif;display:flex;gap:12px;align-items:flex-start;';
  box.style.backgroundColor = warning ? '#92400e' : role === 'status' ? '#166534' : '#991b1b';
  const text = document.createElement('div');
  text.textContent = message;
  text.style.whiteSpace = 'pre-wrap';
  text.style.flex = '1';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Закрыть';
  close.setAttribute('aria-label', 'Закрыть сообщение');
  close.style.cssText = 'border:none;background:transparent;color:#fff;cursor:pointer;font-weight:700;';
  const dismiss = () => {
    clearTimeout(timer);
    box.remove();
    if (host.childElementCount === 0) host.remove();
    onClose?.();
  };
  const timer = setTimeout(dismiss, 5000);
  close.addEventListener('click', dismiss);
  box.append(text, close);
  host.appendChild(box);
  while (host.childElementCount > 2) host.firstElementChild.querySelector('button').click();
  return dismiss;
};

// For callers with a confirmed operation result; the user's name or message
// wording must not determine whether an already saved operation succeeded.
export function showInlineStatus(message, {warning = false} = {}) {
  return showInlineNotice(String(message ?? ''), 'status', undefined, warning);
}

export function installInlineDialogs() {
  if (typeof window === 'undefined' || window.__stroykaInlineDialogs) return;
  window.__stroykaInlineDialogs = true;
  window.alert = message => {
    const text = String(message ?? '');
    const success = /добавлен|сохран[её]н|создан|принят|отправлен|выполнен|успешно|обновл[её]н|удал[её]н/i.test(text)
      && !/ошиб|не |отказ|невозможно|проверьте|нет |сбой/i.test(text);
    showInlineNotice(text, success ? 'status' : 'alert');
  };
}
