import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

// An edit can reload the queue independently of the page loader. A fresh
// scope also distinguishes A → B → A from staying in A throughout.
export function useCrmQueue(companyContextKey) {
  const scope = useMemo(() => ({companyContextKey}), [companyContextKey]);
  const current = useRef(scope);
  const [leads, setRows] = useState([]);
  useLayoutEffect(() => {
    current.current = scope;
    setRows([]);
    return () => { current.current = null; };
  }, [scope]);
  const isCrmContextCurrent = useCallback(() => current.current === scope, [scope]);
  const setLeads = useCallback(rows => {
    if (isCrmContextCurrent()) setRows(rows);
  }, [isCrmContextCurrent]);
  return {leads, setLeads, isCrmContextCurrent};
}
