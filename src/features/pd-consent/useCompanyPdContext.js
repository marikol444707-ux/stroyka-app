import { useEffect, useState } from 'react';

export function useCompanyPdContext(API) {
  const [context, setContext] = useState({ company: null, aiEnabled: null, hint: '', loaded: false });
  useEffect(() => {
    if (!API || typeof fetch !== 'function' || process.env.NODE_ENV === 'test') return undefined;
    let cancelled = false;
    const load = async (path) => {
      try {
        const response = await fetch(API + path, { credentials: 'include', cache: 'no-store' });
        if (!response.ok || !response.headers?.get('content-type')?.includes('json')) return null;
        return await response.json();
      } catch {
        return null;
      }
    };
    Promise.all([load('/company-requisites'), load('/company/ai-feature')]).then(([company, ai]) => {
      if (cancelled) return;
      setContext({
        company: company && company.fullName ? company : (company || null),
        aiEnabled: ai && typeof ai.enabled === 'boolean' ? ai.enabled : null,
        hint: ai?.hint || (ai ? '' : 'Не удалось получить состояние ИИ.'),
        loaded: true,
      });
    });
    return () => { cancelled = true; };
  }, [API]);
  return context;
}
