import React, {useState} from 'react';
import { API } from '../../api';

export default function RestoreProject({project, companyId, onRestored, style}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const restore = async () => {
    if (!confirm || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(API + '/projects/' + project.id + '/restore', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({confirmed:true, companyId, name:project.name, archivedAt:project.archivedAt ?? null})
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error(typeof result.detail === 'string' ? result.detail : 'Не удалось вернуть объект в работу');
      }
      onRestored();
    } catch (err) {
      setError(err.message || 'Обновите список и проверьте состояние объекта');
      setBusy(false);
    }
  };
  return <div style={{padding:'0 16px 14px'}}>
    {!confirm ? <button type="button" style={style} onClick={()=>setConfirm(true)}>Вернуть в работу</button> :
      <section aria-label="Возврат из архива">
        <p>Вернуть объект «{project.name}» в работу? Объект и его сметы снова появятся в активных списках. Действие попадёт в журнал.</p>
        <div style={{alignItems:'center',display:'flex',gap:8,flexWrap:'wrap'}}>
          <button type="button" style={style} disabled={busy} onClick={()=>{setConfirm(false);setError('');}}>Отмена</button>
          <button type="button" style={style} disabled={busy} onClick={restore}>{busy?'Возвращаем…':'Да, вернуть в работу'}</button>
        </div>
        {error && <p role="alert">{error}</p>}
      </section>}
  </div>;
}
