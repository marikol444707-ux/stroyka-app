// No optimistic success on network errors, redirects to login, or rejected commands.
export async function checkedWrite(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    window.alert('Нет подтверждения от сервера. Проверьте соединение и список перед повтором.');
    return null;
  }
  if (response?.ok && !response.redirected && !response.headers?.get?.('content-type')?.includes('text/html')) return response;
  const status = response?.status;
  const message = {
    401: 'Сеанс завершён. Войдите снова.',
    403: 'Недостаточно прав на это действие в выбранной компании.',
    409: 'Данные изменились. Обновите список перед повтором.',
    422: 'Проверьте заполненные поля.',
  }[status] || 'Проверьте состояние записи перед повтором.';
  let detail;
  if (status >= 400 && status < 500) {
    try { detail = (await response.json()).detail; } catch { /* no readable validation message */ }
  }
  window.alert('Операция не подтверждена' + (status ? ' (' + status + ')' : '') + '. ' + message +
    (typeof detail === 'string' && detail.trim() ? '\n' + detail.slice(0, 300) : ''));
  return null;
}
