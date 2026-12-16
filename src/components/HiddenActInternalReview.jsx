import React from 'react';
import { API } from '../api';

const labels = {
  технадзор: 'Технадзор',
  главный_инженер: 'Главный инженер',
  директор: 'Директор',
  прораб: 'Возвращён прорабу',
};

export default function HiddenActInternalReview({act, userRole, setHiddenActs, C}) {
  const review = act.internalReview;
  const [busy, setBusy] = React.useState(false);
  const [returning, setReturning] = React.useState(false);
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState('');
  if (!review) return null;
  const mine = !review.complete && review.nextRole === userRole;
  const submit = async decision => {
    if (busy || !mine) return;
    setBusy(true);
    setError('');
    try {
      const headers = {'X-Company-Mode': 'company', 'X-Company-Id': String(review.companyId)};
      const response = await fetch(API + '/hidden-works-acts/' + act.id + '/internal-review', {
        method: 'POST', headers: {...headers, 'Content-Type': 'application/json'},
        body: JSON.stringify({decision, version: review.version, reason: decision === 'return' ? reason.trim() : ''}),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'Не удалось согласовать акт');
      setHiddenActs(rows => rows.map(row =>
        row.id === act.id && row.internalReview?.version === review.version
          && row.internalReview?.companyId === review.companyId
          ? {...row, internalReview: body.internalReview} : row));
      setReturning(false);
      setReason('');
    } catch (err) {
      setError(err.message || 'Проверьте подключение и обновите список');
    } finally {
      setBusy(false);
    }
  };
  const style = {padding: '7px 9px', border: '1px solid ' + C.border, backgroundColor: C.bg,
    color: C.text, borderRadius: 7, fontWeight: 600, fontSize: 12, cursor: 'pointer'};
  return (
    <div onClick={e => e.stopPropagation()} style={{marginTop: 8, fontSize: 12, whiteSpace: 'normal', cursor: 'default'}}>
      {review.roomName && <div style={{overflowWrap: 'anywhere'}}>Помещение · {review.roomName}</div>}
      <div style={{color: C.textSec}}>Внутреннее согласование</div>
      <b style={{color: review.complete ? C.success : C.text}}>
        {review.complete ? 'Согласовано директором' : labels[review.nextRole]}
      </b>
      {review.changed && <p>Содержание изменилось. Нужна повторная проверка.</p>}
      {review.reason && <p style={{overflowWrap: 'anywhere'}}>{review.reason}</p>}
      {mine && <div>
        <p style={{margin: '5px 0'}}>Решение не подписывает акт.</p>
        {returning && <textarea aria-label="Причина возврата" value={reason} maxLength={1000}
          placeholder="Что исправить" onChange={e => setReason(e.target.value)}
          style={{...style, boxSizing: 'border-box', width: '100%', cursor: 'text'}} />}
        <div style={{display: 'flex', gap: 6, flexWrap: 'wrap'}}>
          {userRole === 'прораб' ?
            <button type="button" style={style} disabled={busy} onClick={() => submit('resubmit')}>В технадзор повторно</button>
            : <>
              <button type="button" style={{...style, color: returning ? C.danger : C.accent}}
                disabled={busy || (returning && !reason.trim())}
                onClick={() => submit(returning ? 'return' : 'approve')}>
                {returning ? 'Вернуть прорабу' : 'Согласовать'}
              </button>
              <button type="button" style={style} disabled={busy} onClick={() => setReturning(!returning)}>
                {returning ? 'Отмена' : 'На доработку'}
              </button>
            </>}
        </div>
      </div>}
      {error && <p role="alert" style={{color: C.danger}}>{error}</p>}
    </div>
  );
}
