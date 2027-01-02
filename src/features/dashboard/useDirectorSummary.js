import React, {useCallback, useEffect, useState} from 'react';

const EMPTY = {status: 'idle', data: null, error: ''};
const EMPTY_RECORDS = {metric: '', status: 'idle', data: null, error: ''};

const companyIdOf = (companyContext = {}, fallbackCompanyId = null) => Number(
  companyContext?.selectedCompanyId
  || companyContext?.selectedCompany?.companyId
  || companyContext?.defaultCompanyId
  || fallbackCompanyId
  || 0
);

async function readJson(url, signal, companyId) {
  const response = await fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    signal,
    headers: companyId ? {'X-Company-Id': String(companyId), 'X-Company-Mode': 'company'} : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Не удалось загрузить сводку');
  }
  return payload;
}

export function useDirectorSummary({
  API = '',
  enabled = false,
  companyContext = {},
  fallbackCompanyId = null,
  archivePreference,
} = {}) {
  const [state, setState] = useState(EMPTY);
  const [recordsState, setRecordsState] = useState(EMPTY_RECORDS);
  // A company total includes historical obligations by default. Active-only
  // is an explicit, reversible filter, never a silent exclusion from the total.
  const [localArchive, setLocalArchive] = useState(true);
  const includeArchived = archivePreference?.includeArchived ?? localArchive;
  const setIncludeArchived = archivePreference?.setIncludeArchived ?? setLocalArchive;
  const contextLoading = Boolean(companyContext?.loading);
  const mode = companyContext?.mode || 'company';
  const companyId = companyIdOf(companyContext, fallbackCompanyId);
  const scopeStatus = !enabled ? 'idle' : contextLoading ? 'loading'
    : mode !== 'company' || !Number.isInteger(companyId) || companyId <= 0 ? 'select-company' : 'loading';
  const canRequest = enabled && !contextLoading && mode === 'company' && Number.isInteger(companyId) && companyId > 0;
  const scopeKey = JSON.stringify([API, enabled, contextLoading, mode, companyId, includeArchived, archivePreference?.scope]);
  const archiveQuery = 'includeArchived=' + (includeArchived ? 'true' : 'false');
  const recordsRequest = React.useRef({id: 0, controller: null});
  const cancelRecords = useCallback(() => {
    recordsRequest.current.controller?.abort();
    recordsRequest.current = {id: recordsRequest.current.id + 1, controller: null};
  }, []);

  useEffect(() => {
    cancelRecords();
    setRecordsState(EMPTY_RECORDS);
    setState({status: scopeStatus, data: null, error: '', scopeKey});
    if (!canRequest) return undefined;

    const controller = new AbortController();
    let active = true;
    const timer = setTimeout(() => controller.abort(), 20000);
    readJson((API || '') + '/director-summary?' + archiveQuery, controller.signal, companyId)
      .then((payload) => {
        if (!active) return;
        if (!payload || payload.available !== true || !Array.isArray(payload.metrics)
          || Number(payload.companyId) !== companyId || payload.includeArchived !== includeArchived) {
          throw new Error('Некорректный ответ сервера');
        }
        setState({status: 'ready', data: payload, error: '', scopeKey});
      })
      .catch((error) => {
        if (!active) return;
        if (error?.name === 'AbortError') {
          setState({status: 'error', data: null, error: 'Сводка не ответила. Обновите страницу.', scopeKey});
          return;
        }
        setState({status: 'error', data: null, error: error?.message || 'Не удалось загрузить сводку', scopeKey});
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
      cancelRecords();
    };
  }, [API, companyId, includeArchived, archiveQuery, scopeKey, scopeStatus, canRequest, cancelRecords]);

  const openMetric = useCallback(async (metric) => {
    if (!metric || !canRequest || state.status !== 'ready' || state.scopeKey !== scopeKey) return;
    cancelRecords();
    const controller = new AbortController();
    const requestId = recordsRequest.current.id + 1;
    recordsRequest.current = {id: requestId, controller};
    setRecordsState({metric, status: 'loading', data: null, error: '', scopeKey});
    try {
      const payload = await readJson(
        (API || '') + '/director-summary/records?metric=' + encodeURIComponent(metric) + '&' + archiveQuery,
        controller.signal,
        companyId,
      );
      if (recordsRequest.current.id !== requestId) return;
      if (payload?.metric !== metric || !Array.isArray(payload.records) || Number(payload.companyId) !== companyId
        || payload.includeArchived !== includeArchived) {
        throw new Error('Некорректный ответ сервера');
      }
      setRecordsState({metric, status: payload.records.length ? 'ready' : 'empty', data: payload, error: '', scopeKey});
    } catch (error) {
      if (error?.name === 'AbortError' || recordsRequest.current.id !== requestId) return;
      setRecordsState({
        metric, status: 'error', data: null, scopeKey,
        error: error?.message || 'Не удалось раскрыть показатель',
      });
    }
  }, [API, companyId, canRequest, state.status, state.scopeKey, scopeKey, includeArchived, archiveQuery, cancelRecords]);

  const closeMetric = useCallback(() => {
    cancelRecords();
    setRecordsState(EMPTY_RECORDS);
  }, [cancelRecords]);

  return {
    // Hide old totals/details on the same render as a scope change, not only
    // after the effect fires. A late response cannot replace the new scope.
    state: state.scopeKey === scopeKey ? state : {...EMPTY, status: scopeStatus},
    recordsState: recordsState.scopeKey === scopeKey ? recordsState : EMPTY_RECORDS,
    includeArchived, setIncludeArchived, openMetric, closeMetric,
  };
}
