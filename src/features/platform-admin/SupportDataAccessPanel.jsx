import { useCallback, useEffect, useState } from 'react';

import { formatSupportWhen, startSupportDataView } from './supportDataAccess';
import { useSupportTimeline } from './useSupportTimeline';

const EMPTY = {active: [], history: [], actors: [], requests: []};

export default function SupportDataAccessPanel({
  C = {},
  card = {},
  btnO = {},
  btnG = {},
  inp = {},
  badge = () => ({}),
  companies = [],
  user,
  canAllowWrite = false,
  fetchJson,
  sendJson,
}) {
  const [payload, setPayload] = useState(EMPTY);
  const {active, history} = useSupportTimeline(payload);
  const [formCompanyId, setFormCompanyId] = useState('');
  const [filterCompanyId, setFilterCompanyId] = useState('');
  const [actorUserId, setActorUserId] = useState('');
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [allowWrite, setAllowWrite] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (filterCompanyId) params.set('companyId', filterCompanyId);
    if (actorUserId) params.set('actorUserId', actorUserId);
    const query = params.toString();
    const data = await fetchJson('/system/support-data-access' + (query ? '?' + query : ''), EMPTY);
    setPayload({
      active: Array.isArray(data?.active) ? data.active : [],
      history: Array.isArray(data?.history) ? data.history : [],
      actors: Array.isArray(data?.actors) ? data.actors : [],
      requests: Array.isArray(data?.requests) ? data.requests : [],
    });
  }, [actorUserId, filterCompanyId, fetchJson]);

  useEffect(() => {
    load().catch(() => setMessage('Не удалось загрузить доступ поддержки'));
  }, [load]);

  const openAccess = async () => {
    setBusy(true);
    setMessage('');
    try {
      const response = await sendJson('/system/support-data-access', {
        method: 'POST',
        body: JSON.stringify({
          companyId: Number(formCompanyId),
          reason,
          expiresInMinutes: Number(minutes) || 60,
          allowWrite: canAllowWrite && allowWrite,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setMessage(typeof data.detail === 'string' ? data.detail : 'Не удалось открыть доступ');
        return;
      }
      setReason('');
      setAllowWrite(false);
      setMinutes(60);
      setMessage('Доступ открыт. Запись добавлена в журнал.');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const closeAccess = async (sessionId) => {
    setBusy(true);
    setMessage('');
    try {
      const response = await sendJson('/system/support-data-access/' + sessionId + '/close', {method: 'POST', body: '{}'});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setMessage(typeof data.detail === 'string' ? data.detail : 'Не удалось завершить сессию');
        return;
      }
      await load();
    } finally {
      setBusy(false);
    }
  };

  const watch = (session) => {
    if (startSupportDataView(user, session)) window.location.reload();
  };

  return (
    <section aria-label="Доступ поддержки">
      <b style={{color: C.text, fontSize: '15px', display: 'block'}}>Доступ поддержки к данным клиента</b>
      <p style={{color: C.textSec, fontSize: '12px', margin: '4px 0 14px'}}>
        Сессия открывает одну компанию так, как её видит директор. По умолчанию только просмотр, не дольше 8 часов.
        Каждый запрос попадает в журнал. Чужие компании остаются закрытыми.
      </p>
      {message && <p role="status" style={{color: C.text, fontSize: '13px'}}>{message}</p>}
      <div style={{...card, padding: '14px', marginBottom: '14px'}}>
        <label htmlFor="support-company">Компания</label>
        <select id="support-company" value={formCompanyId} onChange={(event) => setFormCompanyId(event.target.value)} style={{...inp, marginBottom: '8px'}}>
          <option value="">Выберите компанию</option>
          {companies.map((company) => (
            <option key={company.id} value={company.id}>{company.name}</option>
          ))}
        </select>
        <label htmlFor="support-reason">Причина</label>
        <textarea id="support-reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Зачем нужен доступ" style={{...inp, height: '58px'}} />
        <label htmlFor="support-minutes">Срок, минуты (от 1 до 480, по умолчанию 60)</label>
        <input id="support-minutes" type="number" min="1" max="480" value={minutes} onChange={(event) => setMinutes(event.target.value)} style={inp} />
        {canAllowWrite && (
          <label style={{display: 'flex', gap: '8px', alignItems: 'center', color: C.text, fontSize: '13px', margin: '8px 0'}}>
            <input type="checkbox" checked={allowWrite} onChange={(event) => setAllowWrite(event.target.checked)} />
            Разрешить изменения данных
          </label>
        )}
        <button type="button" disabled={busy} onClick={openAccess} style={btnO}>Открыть доступ</button>
      </div>

      <div style={{display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px'}}>
        <label>
          Фильтр по компании
          <select aria-label="Фильтр по компании" value={filterCompanyId} onChange={(event) => setFilterCompanyId(event.target.value)} style={{...inp, marginLeft: '8px'}}>
            <option value="">Все компании</option>
            {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
          </select>
        </label>
        <label>
          Фильтр по сотруднику
          <select aria-label="Фильтр по сотруднику" value={actorUserId} onChange={(event) => setActorUserId(event.target.value)} style={{...inp, marginLeft: '8px'}}>
            <option value="">Все сотрудники</option>
            {payload.actors.map((actor) => (
              <option key={actor.actorUserId} value={actor.actorUserId}>{actor.actorName || ('Сотрудник ' + actor.actorUserId)}</option>
            ))}
          </select>
        </label>
      </div>

      <b style={{color: C.text, fontSize: '14px'}}>Активные сессии ({active.length})</b>
      {active.length === 0 && <p style={{color: C.textMuted || C.textSec}}>Активных сессий нет.</p>}
      {active.map((session) => (
        <article key={session.id} style={{...card, padding: '12px', marginBottom: '8px'}}>
          <b style={{color: C.text}}>{session.companyName || ('Компания ' + session.companyId)}</b>
          <p style={{color: C.textSec, margin: '4px 0'}}>{session.reason}</p>
          <p style={{color: C.textMuted || C.textSec, fontSize: '12px', margin: 0}}>
            {session.actorName} · {session.accessMode === 'write' ? 'с изменениями' : 'только просмотр'} · до {formatSupportWhen(session.expiresAt)}
          </p>
          <div style={{display: 'flex', gap: '8px', marginTop: '8px'}}>
            {Number(session.actorUserId) === Number(user?.id) && (
              <button type="button" onClick={() => watch(session)} style={btnO}>Смотреть данные</button>
            )}
            <button type="button" onClick={() => closeAccess(session.id)} style={btnG}>Завершить</button>
          </div>
        </article>
      ))}

      <b style={{color: C.text, fontSize: '14px', display: 'block', marginTop: '16px'}}>История</b>
      {history.length === 0 && <p style={{color: C.textMuted || C.textSec}}>Закрытых сессий по этому фильтру нет.</p>}
      <ul>
        {history.map((session) => (
          <li key={session.id} style={{color: C.textSec, marginBottom: '6px'}}>
            {session.companyName || session.companyId} · {session.actorName} · {formatSupportWhen(session.openedAt)} · {session.reason}
            {' '}
            <span style={badge(C.textMuted || C.textSec, C.bg, C.border)}>{session.status === 'expired' ? 'срок истёк' : 'закрыта'}</span>
            {' '}{formatSupportWhen(session.status === 'expired' ? session.expiresAt : session.closedAt)}
          </li>
        ))}
      </ul>

      <b style={{color: C.text, fontSize: '14px', display: 'block', marginTop: '16px'}}>Журнал запросов</b>
      {payload.requests.length === 0 && <p style={{color: C.textMuted || C.textSec}}>Запросов по этому фильтру нет.</p>}
      <ul>
        {payload.requests.map((entry) => (
          <li key={entry.id} style={{color: C.textSec, marginBottom: '6px'}}>
            {formatSupportWhen(entry.at)} · {entry.actorName} · компания {entry.companyId} · {entry.method} {entry.path}
            {entry.reason ? ' · ' + entry.reason : ''}
          </li>
        ))}
      </ul>
    </section>
  );
}
