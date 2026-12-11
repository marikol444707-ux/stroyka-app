import { useEffect, useMemo, useState } from 'react';
import { ClientUserAccessButton, ClientUserDeleteButton, ClientUserDeleteModal, ClientUserFactLine, ClientUserSelectBox, canDeleteClientUser, formatLastLogin, formatUsageDate, submitClientUserAccess } from './clientUserAccess';

const PLAN_LABELS = {
  demo: 'Демо',
  starter: 'Старт',
  pro: 'Компания',
  group: 'Группа',
  enterprise: 'Enterprise',
};

const COLUMNS = [
  {id: 'name', label: 'Компания'},
  {id: 'usersTotal', label: 'Пользователи'},
  {id: 'lastLoginAt', label: 'Последний вход'},
  {id: 'actions30d', label: 'Действия 30 дней'},
  {id: 'planEndsAt', label: 'Тариф до'},
];

function stamp(value) {
  if (!value) return 0;
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function compareRows(left, right, sort) {
  const direction = sort.direction === 'desc' ? -1 : 1;
  const key = sort.id;
  if (key === 'name') return direction * String(left.name || '').localeCompare(String(right.name || ''), 'ru');
  if (key === 'lastLoginAt' || key === 'planEndsAt') {
    const delta = stamp(left[key]) - stamp(right[key]);
    if (delta === 0) return String(left.name || '').localeCompare(String(right.name || ''), 'ru');
    return direction * delta;
  }
  const delta = Number(left[key] || 0) - Number(right[key] || 0);
  if (delta === 0) return String(left.name || '').localeCompare(String(right.name || ''), 'ru');
  return direction * delta;
}

export default function UsagePanel({
  fetchJson,
  sendJson,
  C,
  card,
  btnG,
  btnO,
  btnR,
  badge,
  canManage,
  currentUser,
  onOpenInDirectory,
}) {
  const [rows, setRows] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [users, setUsers] = useState([]);
  const [sort, setSort] = useState({id: 'lastLoginAt', direction: 'asc'});
  const [error, setError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);
  const [pickedIds, setPickedIds] = useState([]);
  const [deleteTargets, setDeleteTargets] = useState([]);
  const paint = badge || (() => ({}));

  useEffect(() => {
    let cancelled = false;
    fetchJson('/system/usage', []).then((payload) => {
      if (cancelled) return;
      if (!Array.isArray(payload)) {
        setError('Не удалось загрузить использование');
        setRows([]);
        return;
      }
      setError('');
      setRows(payload);
    }).catch(() => {
      if (!cancelled) setError('Не удалось загрузить использование');
    });
    return () => { cancelled = true; };
  }, [fetchJson, reloadToken]);

  useEffect(() => {
    setPickedIds([]);
    if (!selectedId) {
      setDetail(null);
      setUsers([]);
      return undefined;
    }
    let cancelled = false;
    Promise.all([
      fetchJson('/system/usage/' + selectedId, null),
      fetchJson('/system/client-users?companyId=' + selectedId + '&limit=500', []),
    ]).then(([company, people]) => {
      if (cancelled) return;
      setDetail(company && company.id ? company : null);
      setUsers(Array.isArray(people) ? people : []);
    });
    return () => { cancelled = true; };
  }, [fetchJson, reloadToken, selectedId]);

  const sorted = useMemo(() => [...rows].sort((left, right) => compareRows(left, right, sort)), [rows, sort]);
  const selected = rows.find((row) => String(row.id) === String(selectedId)) || null;
  const chart = detail?.activityByDay || [];
  const maxActions = Math.max(1, ...chart.map((day) => Number(day.actions || 0)));
  const listedUsers = [...users].sort((left, right) => (
    Number(right.actions30d || 0) - Number(left.actions30d || 0)
    || stamp(right.lastLoginAt) - stamp(left.lastLoginAt)
    || String(left.name || '').localeCompare(String(right.name || ''), 'ru')
  ));

  const toggleSort = (id) => {
    setSort((current) => (
      current.id === id
        ? {id, direction: current.direction === 'asc' ? 'desc' : 'asc'}
        : {id, direction: id === 'name' ? 'asc' : 'desc'}
    ));
  };

  const changeAccess = async (person) => {
    const result = await submitClientUserAccess(sendJson, person);
    if (result.ok) setReloadToken((value) => value + 1);
  };

  return (
    <div>
      <b style={{color: C.text, fontSize: '15px', display: 'block'}}>Использование программы</b>
      <p style={{color: C.textSec, fontSize: '12px', margin: '4px 0 12px'}}>
        Кто реально работает, кто давно не заходил и у кого скоро кончается тариф. Здесь только числа и даты, без содержимого документов клиента.
      </p>
      <p style={{color: C.textMuted, fontSize: '11px', margin: '0 0 12px'}}>
        «Давно не заходили» — не было входов 14 дней и больше. «Скоро кончается тариф» — до окончания 14 дней или меньше.
      </p>
      {error && <p style={{color: C.danger || '#b00'}}>{error}</p>}
      <div style={{overflowX: 'auto', marginBottom: '14px'}}>
        <table style={{width: '100%', borderCollapse: 'collapse', fontSize: '12px'}}>
          <thead>
            <tr>
              {COLUMNS.map((column) => (
                <th key={column.id} style={{textAlign: 'left', padding: '8px', borderBottom: '1px solid ' + (C.border || '#ddd'), color: C.textSec, whiteSpace: 'nowrap'}}>
                  <button type="button" onClick={() => toggleSort(column.id)} style={{border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontWeight: 700, padding: 0}}>
                    {column.label}{sort.id === column.id ? (sort.direction === 'asc' ? ' ↑' : ' ↓') : ''}
                  </button>
                </th>
              ))}
              <th style={{textAlign: 'left', padding: '8px', borderBottom: '1px solid ' + (C.border || '#ddd'), color: C.textSec}}>Отметки</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => (
              <tr key={row.id}>
                <td style={{padding: '8px', borderBottom: '1px solid ' + (C.border || '#eee'), color: C.text}}>
                  {row.name}
                  {row.isDemo && <span style={{...paint(C.info, C.infoLight || C.bg, C.infoBorder || C.border), marginLeft: '8px'}}>демо</span>}
                </td>
                <td style={{padding: '8px', borderBottom: '1px solid ' + (C.border || '#eee')}}>
                  <button type="button" onClick={() => setSelectedId(row.id)} style={{...btnO, padding: '4px 8px', fontSize: '12px'}}>
                    {Number(row.usersTotal || 0)} / {Number(row.usersActive || 0)}
                  </button>
                </td>
                <td style={{padding: '8px', borderBottom: '1px solid ' + (C.border || '#eee'), color: C.textSec, whiteSpace: 'nowrap'}}>{formatLastLogin(row.lastLoginAt)}</td>
                <td style={{padding: '8px', borderBottom: '1px solid ' + (C.border || '#eee'), color: C.text}}>{Number(row.actions30d || 0)}</td>
                <td style={{padding: '8px', borderBottom: '1px solid ' + (C.border || '#eee'), color: C.textSec, whiteSpace: 'nowrap'}}>
                  {PLAN_LABELS[row.plan] || row.plan || '—'}
                  {' · '}{row.paymentAccess?.label || '—'}
                  <div>{formatUsageDate(row.planEndsAt)}</div>
                </td>
                <td style={{padding: '8px', borderBottom: '1px solid ' + (C.border || '#eee')}}>
                  {row.staleLogin && <span style={paint(C.danger, C.dangerLight || C.bg, C.dangerBorder || C.border)}>Давно не заходили</span>}
                  {row.planEndingSoon && <span style={paint(C.warning, C.warningLight || C.bg, C.warningBorder || C.border)}>Скоро кончается тариф</span>}
                  {row.planEnded && <span style={paint(C.danger, C.dangerLight || C.bg, C.dangerBorder || C.border)}>Тариф закончился</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {sorted.length === 0 && !error && <p style={{color: C.textMuted, fontSize: '12px'}}>Компаний-клиентов пока нет</p>}
      </div>
      {selected && (
        <div style={{...card, padding: '14px'}}>
          <div style={{display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '8px'}}>
            <b style={{color: C.text, fontSize: '14px'}}>{selected.name}{selected.isDemo ? ' · демо' : ''}</b>
            <button type="button" onClick={() => setSelectedId(null)} style={{...btnG, padding: '5px 10px', fontSize: '12px'}}>Закрыть</button>
          </div>
          <p style={{color: C.textSec, fontSize: '12px', margin: '0 0 8px'}}>
            Пользователи: {Number(selected.usersTotal || 0)} всего, {Number(selected.usersActive || 0)} не заблокированы.
            За 7 дней входили или работали {Number(selected.activeUsers7d || 0)}, за 30 дней — {Number(selected.activeUsers30d || 0)}.
            Действий в журнале: {Number(selected.actions7d || 0)} за 7 дней и {Number(selected.actions30d || 0)} за 30 дней.
            Объекты {Number(selected.projectsCount || 0)}, сметы {Number(selected.estimatesCount || 0)}, заявки {Number(selected.requestsCount || 0)}.
          </p>
          <b style={{color: C.text, fontSize: '13px', display: 'block', margin: '8px 0'}}>Активность по дням, 30 дней</b>
          {chart.length === 0 && <p style={{color: C.textMuted, fontSize: '12px'}}>Сводка по дням ещё загружается</p>}
          {chart.length > 0 && chart.every((day) => !Number(day.actions)) && <p style={{color: C.textMuted, fontSize: '12px'}}>За 30 дней действий в журнале нет</p>}
          <div style={{display: 'flex', alignItems: 'flex-end', gap: '2px', height: '72px', marginBottom: '12px'}} aria-label="Активность по дням">
            {chart.map((day) => (
              <div key={day.date} title={formatUsageDate(day.date) + ': ' + day.actions} style={{flex: '1 1 0', height: Math.max(2, Math.round((Number(day.actions || 0) / maxActions) * 68)) + 'px', background: C.accent || '#f60'}} />
            ))}
          </div>
          <div style={{display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '8px'}}>
            <b style={{color: C.text, fontSize: '13px'}}>Все пользователи ({listedUsers.length})</b>
            <span style={{display: 'flex', gap: '8px', flexWrap: 'wrap'}}>
              {currentUser?.role === 'system_owner' && (
                <button
                  type="button"
                  disabled={!listedUsers.some((person) => pickedIds.some((id) => String(id) === String(person.id)) && canDeleteClientUser(person, currentUser))}
                  onClick={() => setDeleteTargets(listedUsers.filter((person) => pickedIds.some((id) => String(id) === String(person.id)) && canDeleteClientUser(person, currentUser)))}
                  style={{...btnR, padding: '5px 10px', fontSize: '12px'}}
                >Удалить выбранных</button>
              )}
              {onOpenInDirectory && <button type="button" onClick={() => onOpenInDirectory(selected.id)} style={{...btnG, padding: '5px 10px', fontSize: '12px'}}>Открыть во вкладке пользователей</button>}
            </span>
          </div>
          {currentUser?.role === 'system_owner' && <p style={{color: C.textMuted, fontSize: '11px', margin: '0 0 8px'}}>Удаление тестового пользователя: пустой пропадёт совсем, с документами — скроется, почта освободится.</p>}
          {listedUsers.length === 0 && <p style={{color: C.textMuted, fontSize: '12px'}}>Зарегистрированных пользователей нет</p>}
          {listedUsers.map((person) => (
            <div key={person.id} style={{padding: '8px 0', borderTop: '1px solid ' + (C.border || '#eee')}}>
              <div style={{display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', alignItems: 'center'}}>
                <div>
                  <b style={{color: C.text, fontSize: '13px'}}>
                    <ClientUserSelectBox
                      item={person}
                      currentUser={currentUser}
                      checked={pickedIds.some((id) => String(id) === String(person.id))}
                      onToggle={(item) => setPickedIds((current) => (
                        current.some((id) => String(id) === String(item.id))
                          ? current.filter((id) => String(id) !== String(item.id))
                          : [...current, item.id]
                      ))}
                    />
                    {person.name || person.email || 'Без имени'}
                  </b>
                  <ClientUserFactLine item={person} C={C} />
                </div>
                <span style={{display: 'flex', gap: '6px', flexWrap: 'wrap'}}>
                  <ClientUserAccessButton item={person} currentUser={currentUser} canManage={canManage} onChange={changeAccess} style={{...(person.active === false ? btnG : btnR), padding: '6px 10px', fontSize: '11px'}} />
                  <ClientUserDeleteButton item={person} currentUser={currentUser} onDelete={(item) => setDeleteTargets([item])} style={{...btnR, padding: '6px 10px', fontSize: '11px'}} />
                </span>
              </div>
            </div>
          ))}
          <ClientUserDeleteModal
            users={deleteTargets}
            companyId={selected.id}
            sendJson={sendJson}
            C={C}
            onClose={() => setDeleteTargets([])}
            onDone={() => setReloadToken((value) => value + 1)}
          />
        </div>
      )}
    </div>
  );
}
