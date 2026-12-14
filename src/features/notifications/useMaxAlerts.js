import { useEffect, useState } from 'react';

export function useMaxAlerts(API, user, context) {
  const companyId = context?.mode === 'company' && context.selectedCompanyId;
  const role = context?.selectedCompany?.role || user?.role;
  const userId = user?.id;
  const enabled = ['директор','зам_директора'].includes(role) && !user?.supportDataSession;
  const scope = enabled && companyId && userId ? [companyId,userId,role].join('/') : '';
  const [feed, setFeed] = useState(null);
  useEffect(() => {
    if (!scope) return undefined;
    let active = true;
    let generation = 0;
    async function check() {
      const current = ++generation;
      try {
        const res = await fetch(API + '/messenger-outbox/max-review', {
          method:'GET', headers:{'X-Company-Mode':'company', 'X-Company-Id':String(companyId)},
        });
        const rows = res.ok ? (await res.json()).items : [];
        if (!active || generation !== current) return;
        const alerts = rows.filter(item => item.overdue).map(item => ({
          id:['max',companyId,item.id,item.version].join(':'), type:'maxReview', read:false,
          recipientUserId:userId, text:'MAX · нет подтверждения отправки №' + item.id + ' больше 15 минут. Проверьте чат и откройте настройки.',
        }));
        setFeed({scope,alerts});
      } catch {
        // The next read will refresh the list. This hook never sends messages.
      }
    }
    check();
    const timer = setInterval(check, 60000);
    window.addEventListener('max-review-changed', check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('max-review-changed', check);
    };
  }, [API, scope, companyId, userId]);
  return scope && feed?.scope === scope ? feed.alerts : [];
}
