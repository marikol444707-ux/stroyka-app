import React, { useCallback, useEffect, useState } from 'react';

const CATEGORIES = [
  'ФИО и паспортные данные',
  'Контакты (телефон, почта, адрес)',
  'Сведения о сотрудниках',
  'Платёжные и банковские данные',
  'Данные клиентов и договоров',
  'Иные сведения',
];

function formatRemaining(seconds) {
  if (seconds < 0) return 'срок прошёл';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `осталось ${hours} ч ${minutes} мин`;
}

function detectedInputValue(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function detectedAtPayload(value) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

function needsSend(item) {
  if (!item) return false;
  const notices = item.notices || [];
  if (item.status !== 'notified') return true;
  return notices.some(notice => notice.deliveryStatus === 'failed');
}

function noticeText(notice) {
  const who = notice.directorName || notice.directorEmail || 'директор';
  if (notice.deliveryStatus === 'sent') return who + ': письмо отправлено';
  if (notice.deliveryStatus === 'skipped_no_email') return who + ': у директора не указана почта';
  return who + ': ' + (notice.error || 'письмо не отправлено');
}

export default function PdIncidentPanel({API, C, card, inp, btnO, btnG, btnR, companies, sendJson, fetchJson}) {
  const [detectedAt, setDetectedAt] = useState(() => detectedInputValue(new Date()));
  const [companyIds, setCompanyIds] = useState([]);
  const [categories, setCategories] = useState([]);
  const [extraCategory, setExtraCategory] = useState('');
  const [description, setDescription] = useState('');
  const [incident, setIncident] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState([]);

  const reload = useCallback(async () => {
    const data = await fetchJson('/system/pd-incidents', {items: []});
    setItems(data.items || []);
  }, [fetchJson]);

  useEffect(() => { reload(); }, [reload]);

  const toggle = (list, value, setter) => {
    setter(list.includes(value) ? list.filter(item => item !== value) : [...list, value]);
  };

  const record = async () => {
    const chosen = extraCategory.trim() ? [...categories, extraCategory.trim()] : categories;
    setBusy(true);
    setError('');
    try {
      const response = await sendJson('/system/pd-incidents', {
        method: 'POST',
        body: JSON.stringify({
          detectedAt: detectedAtPayload(detectedAt),
          companyIds: companyIds.map(Number),
          categories: chosen,
          description,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || 'Не удалось записать инцидент');
      setIncident(data);
      setConfirmId(null);
      await reload();
    } catch (recordError) {
      setError(recordError.message);
    } finally {
      setBusy(false);
    }
  };

  const notify = async (item) => {
    if (!item || confirmId !== item.id || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await sendJson('/system/pd-incidents/' + item.id + '/notify', {
        method: 'POST',
        body: JSON.stringify({confirmSend: true}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || 'Письма не отправлены');
      setIncident(data);
      setConfirmId(null);
      await reload();
    } catch (notifyError) {
      setError(notifyError.message);
    } finally {
      setBusy(false);
    }
  };

  const shown = incident ? [incident, ...items.filter(item => item.id !== incident.id)] : items;
  return (
    <div>
      <div style={{...card, padding:'16px', marginBottom:'16px'}}>
        <b style={{color:C.text, display:'block', marginBottom:'8px'}}>Инцидент ПДн</b>
        <p style={{color:C.textSec, fontSize:'13px', marginTop:0}}>
          Текст письма — черновик. Его нужно заменить после согласования с юристом. Письма директорам уходят только после отдельного подтверждения.
        </p>
        <label style={{color:C.textSec, fontSize:'12px', display:'block', marginBottom:'8px'}}>
          Время обнаружения
          <input aria-label="Время обнаружения" type="datetime-local" value={detectedAt} onChange={event => setDetectedAt(event.target.value)} style={{...inp, display:'block', marginTop:'4px'}} />
        </label>
        <div style={{marginBottom:'8px'}}>
          <b style={{color:C.text, fontSize:'13px'}}>Компании</b>
          {(companies || []).map(company => (
            <label key={company.id} style={{display:'block', color:C.text, fontSize:'13px', marginTop:'4px'}}>
              <input
                type="checkbox"
                checked={companyIds.includes(company.id)}
                onChange={() => toggle(companyIds, company.id, setCompanyIds)}
              /> {company.name}
            </label>
          ))}
        </div>
        <div style={{marginBottom:'8px'}}>
          <b style={{color:C.text, fontSize:'13px'}}>Категории данных</b>
          {CATEGORIES.map(category => (
            <label key={category} style={{display:'block', color:C.text, fontSize:'13px', marginTop:'4px'}}>
              <input
                type="checkbox"
                checked={categories.includes(category)}
                onChange={() => toggle(categories, category, setCategories)}
              /> {category}
            </label>
          ))}
          <input aria-label="Своя категория" value={extraCategory} onChange={event => setExtraCategory(event.target.value)} placeholder="Своя категория" style={{...inp, marginTop:'6px'}} />
        </div>
        <textarea aria-label="Описание инцидента" value={description} onChange={event => setDescription(event.target.value)} placeholder="Что произошло" style={{...inp, minHeight:'80px'}} />
        <button type="button" onClick={record} disabled={busy} style={btnO}>Записать инцидент</button>
        {error && <p role="alert">{error}</p>}
      </div>
      {shown.map(item => (
        <div key={item.id} style={{...card, padding:'16px', marginBottom:'12px'}}>
          <b style={{color:C.text}}>Инцидент №{item.id}</b>
          <p style={{color:C.textSec, fontSize:'13px'}}>Обнаружен: {item.detectedAt}</p>
          {(item.timers || []).map(timer => (
            <p key={timer.hours} style={{color: timer.overdue ? (C.danger || '#a00') : C.text, fontSize:'13px', margin:'4px 0'}}>
              {timer.label}: {formatRemaining(timer.remainingSeconds)}
            </p>
          ))}
          {(item.notices || []).map((notice, index) => (
            <p key={index} role={notice.deliveryStatus === 'sent' ? undefined : 'alert'} style={{color: notice.deliveryStatus === 'sent' ? C.textSec : (C.danger || '#a00'), fontSize:'13px', margin:'4px 0'}}>
              {noticeText(notice)}
            </p>
          ))}
          {needsSend(item) && (
            <div style={{marginTop:'10px'}}>
              <label style={{color:C.text, fontSize:'13px', display:'block', marginBottom:'8px'}}>
                <input
                  type="checkbox"
                  checked={confirmId === item.id}
                  onChange={event => setConfirmId(event.target.checked ? item.id : null)}
                /> Подтверждаю отправку писем директорам выбранных компаний
              </label>
              <button type="button" onClick={() => notify(item)} disabled={confirmId !== item.id || busy} style={btnR || btnG}>Отправить письма директорам</button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
