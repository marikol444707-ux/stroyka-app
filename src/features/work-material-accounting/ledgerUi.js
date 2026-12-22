import { useCallback, useEffect, useRef, useState } from 'react';
import { clearWorkBatch, sendWorkBatch, workBatchScope } from './workCommands';
import { formatRub } from '../../utils/formatMoney';

export const formatMoney = value => formatRub(Number(value || 0));

export function useLedger({ API, path, companyContext, user, onChanged, onRecovered }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const companyId = companyContext?.selectedCompanyId;
  const scopeKey = JSON.stringify([API, path, companyId, user?.id]);
  const active = useRef({ key: scopeKey, request: 0 });
  if (active.current.key !== scopeKey) active.current = { key: scopeKey, request: 0 };
  const scope = active.current;
  const assertActive = useCallback(() => {
    if (active.current !== scope || !scope.alive) throw new DOMException('Запрос устарел', 'AbortError');
  }, [scope]);
  const reload = useCallback(async (signal) => {
    assertActive();
    const request = ++scope.request;
    const current = () => active.current === scope && scope.alive && scope.request === request && !signal?.aborted;
    try {
      const response = await fetch(API + path, { signal, credentials: 'include', headers: {
        'X-Company-Mode': 'company', 'X-Company-Id': String(companyId),
      } });
      const contentType = response.headers?.get?.('content-type') || '';
      if (contentType.includes('text/html')) {
        throw new Error('Сервер вернул страницу вместо данных. Проверьте, что адрес каталога проксируется на API.');
      }
      let result;
      try {
        result = await response.json();
      } catch (parseError) {
        throw new Error('Сервер вернул не JSON. Каталог не загрузился.');
      }
      if (!current()) throw new DOMException('Запрос устарел', 'AbortError');
      if (!response.ok) throw new Error(typeof result?.detail === 'string' ? result.detail : 'Не удалось загрузить учёт.');
      setData(result);
      return result;
    } catch (error) {
      if (!current()) throw new DOMException('Запрос устарел', 'AbortError');
      throw error;
    }
  }, [API, path, companyId, scope, assertActive]);
  useEffect(() => {
    const controller = new AbortController();
    scope.alive = true;
    setData(null); setError(''); setBusy(false);
    let timedOut = false;
    const timer = String(path || '').includes('/warehouses')
      ? setTimeout(() => { timedOut = true; controller.abort(); }, 20000)
      : null;
    reload(controller.signal).catch(e => {
      if (!scope.alive) return;
      if (timedOut) setError('Каталог складов не ответил. Обновите каталог.');
      else if (e.name !== 'AbortError') setError(e.message || 'Не удалось загрузить учёт.');
    }).finally(() => { if (timer) clearTimeout(timer); });
    return () => { scope.alive = false; if (timer) clearTimeout(timer); controller.abort(); scope.request += 1; };
  }, [path, reload, scope]);
  const recovered = async batch => {
    await reload(); assertActive();
    await onChanged?.(); assertActive();
    await onRecovered?.(batch); assertActive();
    setError('');
  };
  const submit = async (commandPath, payload) => {
    if (busy || active.current !== scope || !scope.alive) return false;
    setBusy(true); setError('');
    try {
      const scope = workBatchScope(companyContext, user);
      const completed = await sendWorkBatch({ API, scope, commands: [{ path: commandPath, method: 'POST', payload }] });
      await recovered(completed);
      clearWorkBatch(scope);
      return true;
    } catch (e) {
      if (active.current === scope && scope.alive && e.name !== 'AbortError') setError(e.message === 'Failed to fetch'
        ? 'Связь прервалась. Повторите сохранённую отправку, чтобы проверить результат без повторного проведения.'
        : e.message || 'Не удалось подтвердить операцию.');
      return false;
    }
    finally { if (active.current === scope && scope.alive) setBusy(false); }
  };
  return { data, error, busy, submit, recovered, setError, reload };
}
