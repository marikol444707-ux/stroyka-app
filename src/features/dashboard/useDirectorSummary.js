import React, {useCallback, useEffect, useState} from 'react';

const EMPTY = {status: 'idle', data: null, error: ''};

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
} = {}) {
  const [state, setState] = useState(EMPTY);
  const [recordsState, setRecordsState] = useState({metric: '', status: 'idle', data: null, error: ''});
  const contextLoading = Boolean(companyContext?.loading);
  const mode = companyContext?.mode || 'company';
  const companyId = companyIdOf(companyContext, fallbackCompanyId);
  const recordsRequest = React.useRef({id: 0, controller: null});

  useEffect(() => {
    if (!enabled) {
      setState(EMPTY);
      setRecordsState({metric: '', status: 'idle', data: null, error: ''});
      return undefined;
    }
    if (contextLoading) {
      setState({status: 'loading', data: null, error: ''});
      return undefined;
    }
    if (mode !== 'company' || !Number.isInteger(companyId) || companyId <= 0) {
      setState({status: 'select-company', data: null, error: ''});
      return undefined;
    }
    const controller = new AbortController();
    let active = true;
    setState({status: 'loading', data: null, error: ''});
    setRecordsState({metric: '', status: 'idle', data: null, error: ''});
    recordsRequest.current.controller?.abort();
    recordsRequest.current = {id: recordsRequest.current.id + 1, controller: null};
    readJson((API || '') + '/director-summary', controller.signal, companyId)
      .then((payload) => {
        if (!active) return;
        if (!payload || payload.available !== true || !Array.isArray(payload.metrics)) {
          throw new Error('Некорректный ответ сервера');
        }
        setState({status: 'ready', data: payload, error: ''});
      })
      .catch((error) => {
        if (!active || error?.name === 'AbortError') return;
        setState({status: 'error', data: null, error: error?.message || 'Не удалось загрузить сводку'});
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [API, companyId, contextLoading, enabled, mode]);

  const openMetric = useCallback(async (metric) => {
    if (!metric || mode !== 'company' || companyId <= 0) return;
    recordsRequest.current.controller?.abort();
    const controller = new AbortController();
    const requestId = recordsRequest.current.id + 1;
    recordsRequest.current = {id: requestId, controller};
    setRecordsState({metric, status: 'loading', data: null, error: ''});
    try {
      const payload = await readJson(
        (API || '') + '/director-summary/records?metric=' + encodeURIComponent(metric),
        controller.signal,
        companyId,
      );
      if (recordsRequest.current.id !== requestId) return;
      if (payload?.metric !== metric || !Array.isArray(payload.records) || Number(payload.companyId) !== companyId) {
        throw new Error('Некорректный ответ сервера');
      }
      setRecordsState({metric, status: payload.records.length ? 'ready' : 'empty', data: payload, error: ''});
    } catch (error) {
      if (error?.name === 'AbortError' || recordsRequest.current.id !== requestId) return;
      setRecordsState({
        metric,
        status: 'error',
        data: null,
        error: error?.message || 'Не удалось раскрыть показатель',
      });
    }
  }, [API, companyId, mode]);

  const closeMetric = useCallback(() => {
    recordsRequest.current.controller?.abort();
    recordsRequest.current = {id: recordsRequest.current.id + 1, controller: null};
    setRecordsState({metric: '', status: 'idle', data: null, error: ''});
  }, []);

  return {state, recordsState, openMetric, closeMetric};
}
