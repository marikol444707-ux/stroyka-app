import { useEffect, useState } from 'react';

import { clearSupportDataView, formatSupportWhen, readSupportDataView } from './supportDataAccess';
import { useSupportTimeline } from './useSupportTimeline';

const LEADERSHIP = ['директор', 'зам_директора'];

export default function SupportDataAccessNotice({user, API = '', companyContext}) {
  const view = user?.supportView ? readSupportDataView() : null;
  const [notice, setNotice] = useState(null);
  const scope = JSON.stringify([API, user?.id, user?.role, companyContext?.mode, companyContext?.selectedCompanyId]);
  const {active, history} = useSupportTimeline(notice?.scope === scope ? notice.data : null);

  useEffect(() => {
    if (!user || view?.id || !LEADERSHIP.includes(user.role)) {
      setNotice(null);
      return undefined;
    }
    const headers = {Accept: 'application/json'};
    if (companyContext?.mode === 'company' && companyContext.selectedCompanyId) {
      headers['X-Company-Id'] = String(companyContext.selectedCompanyId);
      headers['X-Company-Mode'] = 'company';
    }
    let cancelled = false;
    const load = () => {
      fetch(String(API || '') + '/company/support-data-access', {credentials: 'include', headers})
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (!cancelled) setNotice(data && typeof data === 'object' ? {scope, data} : null);
        })
        .catch(() => {
          if (!cancelled) setNotice(null);
        });
    };
    load();
    const timer = window.setInterval(load, 30000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [API, scope, companyContext?.mode, companyContext?.selectedCompanyId, user, view?.id]);

  if (view) {
    const until = formatSupportWhen(view.expiresAt);
    return (
      <div role="status" style={{background: '#111827', color: '#e5e7eb', padding: '10px 16px', display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', alignItems: 'center'}}>
        <span>
          Вы просматриваете данные компании «{view.companyName || view.companyId}» до {until}.
          {' '}
          {view.accessMode === 'write' ? 'Изменения разрешены.' : 'Изменения запрещены.'}
        </span>
        <button
          type="button"
          onClick={() => {
            clearSupportDataView();
            window.location.reload();
          }}
          style={{border: '1px solid #f97316', background: '#f97316', color: '#fff', borderRadius: '8px', padding: '8px 12px', fontWeight: 700}}
        >
          Вернуться в кабинет
        </button>
      </div>
    );
  }

  if (!active.length && !history.length) return null;

  return (
    <div style={{background: '#fff7ed', color: '#7c2d12', borderBottom: '2px solid #d97706'}}>
      {active.map((session) => (
        <p key={session.id} role="status" style={{margin: 0, padding: '10px 16px', fontWeight: 700}}>
          Поддержка · {session.actorName || 'Сотрудник платформы'} · {session.accessMode === 'write' ? 'с изменениями' : 'только просмотр'} до {formatSupportWhen(session.expiresAt)}
        </p>
      ))}
      {history.length > 0 && (
        <section aria-label="Прошлые входы поддержки" style={{padding: '4px 16px 12px'}}>
          <b>Прошлые входы поддержки</b>
          <ul style={{margin: '6px 0 0', paddingLeft: '18px'}}>
            {history.map((session) => (
              <li key={session.id}>
                {session.actorName || 'Сотрудник поддержки'} · {formatSupportWhen(session.openedAt)} · {session.reason}
                {session.status === 'expired' && ' · срок истёк ' + formatSupportWhen(session.expiresAt)}
                {session.status === 'closed' && session.closedAt && ' · закрыта ' + formatSupportWhen(session.closedAt)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
