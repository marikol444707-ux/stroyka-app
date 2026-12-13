const showInlineNotice = (message, role, onClose) => {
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

export function installInlineDialogs() {
  if (typeof window === 'undefined' || window.__stroykaInlineDialogs) return;
  window.__stroykaInlineDialogs = true;
  let armedConfirm = null;
  window.alert = message => {
    showInlineNotice(String(message ?? ''), 'alert');
  };
  window.confirm = message => {
    const text = String(message ?? '');
    if (armedConfirm?.text === text) {
      armedConfirm.dismiss();
      return true;
    }
    armedConfirm?.dismiss();
    const dismiss = showInlineNotice(text + '\nНажмите ещё раз, чтобы подтвердить.', 'alertdialog',
      () => { armedConfirm = null; });
    if (dismiss) armedConfirm = {text, dismiss};
    return false;
  };
}
