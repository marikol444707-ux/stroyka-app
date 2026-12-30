import { formatRuDate } from '../utils/ruDate';
import { confirmAction } from '../utils/actionDialogs';
import React from 'react';
import HiddenActInternalReview from './HiddenActInternalReview';
import { API } from '../api';
import { formatQuantity } from '../utils/formatMoney';

export default function ProjectHiddenWorksActsPanel({
  projectName,
  projectId,
  companyId,
  userRole,
  workJournal = [],
  hiddenActs = [],
  setEditingAct,
  setHiddenActs,
  showPreview,
  buildHiddenActContent,
  showDelete = false,
  C,
  card,
  tbl,
  tblH,
  tblC,
  btnB,
  btnG,
  btnR,
}) {
  const actsHere = hiddenActs.filter(act => act.projectName === projectName);

  const [journalId, choose] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const mounted = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const canCreate = companyId && projectId && ['директор','зам_директора','главный_инженер','сметчик','прораб'].includes(userRole);
  const linked = new Set(actsHere.map(act => Number(act.workJournalId)));
  const available = (workJournal || []).filter(row => Number(row.companyId) === Number(companyId)
    && Number(row.projectId) === Number(projectId) && row.status === 'Подтверждено'
    && row.description?.trim() && Number(row.quantity) > 0 && !linked.has(Number(row.id)));
  const selected = available.find(row => String(row.id) === journalId);
  const createDraft = async () => {
    if (busy || !selected) return;
    setBusy(true);
    setError('');
    const headers = {'X-Company-Mode':'company','X-Company-Id':String(companyId)};
    try {
      const response = await fetch(API + '/hidden-works-acts', {
        method:'POST',headers:{...headers,'Content-Type':'application/json'},
        body:JSON.stringify({projectId:Number(projectId),workJournalId:Number(selected.id)}),
      });
      const body = await response.json();
      if (!mounted.current) return;
      if (!response.ok) {
        setError(typeof body.detail === 'string' ? body.detail : 'Проверьте запись журнала');
        return;
      }
      const list = await fetch(API + '/hidden-works-acts', {headers});
      const rows = list.ok ? await list.json() : [];
      if (!mounted.current) return;
      const saved = rows.find(row => row.id === body.id && row.projectName === projectName);
      choose('');
      if (!saved) {
        setError('Акт создан. Обновите список, чтобы открыть его.');
        return;
      }
      setHiddenActs(previous => [saved,...previous.filter(row => row.id !== saved.id)]);
      setEditingAct(saved);
    } catch {
      if (mounted.current) setError('Проверьте список актов перед повтором.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const deleteAct = async (act) => {
    if (!(await confirmAction('Удалить акт ' + act.actNumber + '?'))) return;
    const res = await fetch(API + '/hidden-works-acts/' + act.id, {method: 'DELETE'});
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.detail || data.error || 'Не удалось удалить акт');
      return;
    }
    setHiddenActs(prev => prev.filter(item => item.id !== act.id));
  };

  return (
    <div>
      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', flexWrap: 'wrap', gap: '10px'}}>
        <b style={{color: C.text, fontSize: '15px', fontWeight: '700'}}>АОСР к журналу работ</b>
        <span style={{fontSize: '11px', color: C.textMuted}}>Печатные формы по позициям сметы, отмеченным 🔒</span>
      </div>

      {canCreate && <div style={{...card,padding:14,marginBottom:12}}>
        <label style={{display:'grid',gap:6}}>Подтверждённая работа для АОСР
          <select value={journalId} onChange={e=>choose(e.target.value)} disabled={busy || !available.length}
            style={{width:'100%',minWidth:0,padding:8,marginBottom:8}}>
            <option value="">{available.length?'Выберите запись ЖПР':'Нет загруженных работ без акта'}</option>
            {available.map(row=><option key={row.id} value={row.id}>
              {['№'+row.id,formatRuDate(row.date),row.roomName,row.description,formatQuantity(row.quantity)+' '+(row.unit||'')].filter(Boolean).join(' · ')}
            </option>)}
          </select>
        </label>
        <button type="button" style={btnB} disabled={busy || !selected} onClick={createDraft}>
          {busy?'Создаём…':'Создать АОСР'}
        </button>
        {error && <p role="alert" style={{color:C.danger}}>{error}</p>}
      </div>}

      {actsHere.length === 0 ? (
        <div style={{...card, padding: '22px', textAlign: 'center', color: C.textMuted}}>
          <p style={{margin: '0 0 8px', fontWeight: '600'}}>Печатных форм АОСР пока нет</p>
          <p style={{fontSize: '12px', margin: 0, lineHeight: 1.6}}>
            Отметьте в смете позиции 🔒 и заполните «Сделано» — запись появится в журнале работ, а форма АОСР создастся автоматически.
          </p>
        </div>
      ) : (
        <div>
          <p style={{fontSize: '12px', color: C.textSec, margin: '0 0 10px'}}>
            Найдено форм: {actsHere.length}. Используйте строку журнала работ или кнопку печати для подготовки документа.
          </p>
          <div style={{...card, padding: 0, overflow: 'auto'}}>
            <table style={tbl}>
              <thead>
                <tr>
                  <th style={tblH}>№ акта</th>
                  <th style={tblH}>Раздел</th>
                  <th style={tblH}>Работа</th>
                  <th style={tblH}>Бригада</th>
                  <th style={tblH}>Объём</th>
                  <th style={tblH}>Дата</th>
                  <th style={tblH}>Статус</th>
                  <th style={tblH}></th>
                </tr>
              </thead>
              <tbody>
                {actsHere.map(act => (
                  <tr key={act.id} style={{cursor: 'pointer'}} onClick={() => setEditingAct(act)}>
                    <td style={tblC}><b style={{color: C.accent}}>{act.actNumber}</b></td>
                    <td style={tblC}>
                      <div style={{fontWeight: 700}}>{act.workPackage || 'Основная'}</div>
                      <div style={{fontSize: '11px', color: C.textMuted}}>{act.sectionName || '—'}</div>
                    </td>
                    <td style={{...tblC, maxWidth: '280px', whiteSpace: 'normal'}}>{act.workName}</td>
                    <td style={tblC}>{act.brigade || '—'}</td>
                    <td style={tblC}>{formatQuantity(act.quantity ?? NaN) + ' ' + (act.unit || '')}</td>
                    <td style={tblC}>{formatRuDate(act.workDate) || '—'}</td>
                    <td style={tblC}>
                      <span style={{
                        padding: '2px 8px',
                        borderRadius: '10px',
                        fontSize: '11px',
                        fontWeight: '600',
                        backgroundColor: act.status === 'Подписан' ? C.successLight : C.warningLight,
                        color: act.status === 'Подписан' ? C.success : C.warning,
                      }}>
                        {act.status || 'Черновик'}
                      </span>
                      <HiddenActInternalReview key={act.internalReview?.version} act={act}
                        userRole={userRole} setHiddenActs={setHiddenActs} C={C} />
                    </td>
                    <td style={tblC} onClick={event => event.stopPropagation()}>
                      <div style={{alignItems:'center',flexWrap:'wrap',display: 'flex', gap: '8px'}}>
                        <button aria-label="Открыть карточку" onClick={() => setEditingAct(act)} title="Открыть карточку" style={{...btnB, padding: '3px 7px'}}>✏️</button>
                        <button aria-label="Печать черновика АОСР" onClick={() => showPreview(profile => buildHiddenActContent(act, profile), 'АОСР № ' + act.actNumber, act)} title="Рабочая форма по приказу № 344/пр" style={{...btnG, padding: '3px 7px'}}>🖨️</button>
                        {showDelete && (
                          <button aria-label="Удалить" onClick={() => deleteAct(act)} title="Удалить" style={{...btnR, padding: '3px 7px'}}>🗑️</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
