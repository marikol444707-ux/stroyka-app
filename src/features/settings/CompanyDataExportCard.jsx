import { confirmAction } from '../../utils/actionDialogs';
import React, { useEffect, useRef, useState } from 'react';

function companyHeaders(companyId) {
  return {
    'Content-Type': 'application/json',
    'X-Company-Id': String(companyId),
    'X-Company-Mode': 'company',
  };
}

async function readError(response) {
  const data = await response.json().catch(() => ({}));
  return data.detail || 'Не удалось выгрузить данные компании';
}

export default function CompanyDataExportCard({API, companyId, C, card, btnO, btnG}) {
  const [history,setHistory]=useState([]);
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const scope = useRef(companyId);
  scope.current = companyId;

  useEffect(() => {
    scope.current = companyId;
    setJob(null);
    setHistory([]);
    setError('');
    setBusy(false);
    if (!companyId) return undefined;
    let stopped = false;
    const owner = companyId;
    fetch(API + '/account/export', {headers: companyHeaders(owner)})
      .then(async response => {
        if (!response.ok || scope.current !== owner) return null;
        return response.json();
      })
      .then(data => {
        if (stopped || scope.current !== owner || !data) return;
        const latest = (data.items || [])[0];
        if (latest) setJob(latest);
        setHistory(data.items || []);
      })
      .catch(() => {});
    return () => { stopped = true; };
  }, [API, companyId]);

  useEffect(() => {
    if (!companyId || !job || !['queued', 'running'].includes(job.status)) return undefined;
    const owner = companyId;
    const jobId = job.id;
    const timer = setInterval(async () => {
      if (scope.current !== owner) return;
      try {
        const response = await fetch(API + '/account/export/' + jobId, {headers: companyHeaders(owner)});
        if (!response.ok || scope.current !== owner) return;
        const next = await response.json();
        if (scope.current === owner && next && next.id === jobId) setJob(next);
      } catch (_error) {}
    }, 2000);
    return () => clearInterval(timer);
  }, [API, companyId, job]);

  const start = async () => {
    if (!companyId || busy) return;
    const owner = companyId;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(API + '/account/export', {
        method: 'POST',
        headers: companyHeaders(owner),
        body: '{}',
      });
      const data = await response.json().catch(() => ({}));
      if (scope.current !== owner) return;
      if (!response.ok) throw new Error(data.detail || 'Не удалось выгрузить данные компании');
      setHistory(old=>job ? [job,...old.filter(r=>r.id!==job.id)] : old);
      setJob(data);
    } catch (startError) {
      if (scope.current === owner) setError(startError.message);
    } finally {
      if (scope.current === owner) setBusy(false);
    }
  };

  const download = async () => {
    if (!job || !job.downloadUrl || !companyId) return;
    const owner = companyId;
    setError('');
    const response = await fetch(API + job.downloadUrl, {headers: companyHeaders(owner)});
    if (!response.ok) {
      if (scope.current === owner) setError(await readError(response));
      return;
    }
    const blob = await response.blob();
    if (scope.current !== owner) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'dannye-kompanii.zip';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  };

  const remove = async item => {
    if (!companyId || busy || !(await confirmAction('Удалить задание и архив №'+item.id+'? Данные компании сохранятся.'))) return;
    const owner=companyId;
    setBusy(true);
    setError('');
    try {
      const response=await fetch(API+'/account/export/'+item.id,{method:'DELETE',headers:companyHeaders(owner)});
      if (!response.ok) throw new Error(await readError(response));
      if (scope.current!==owner) return;
      const rest=history.filter(r=>r.id!==item.id);
      setHistory(rest);
      if (item.id===job?.id) setJob(rest[0] || null);
    } catch (e) { if (scope.current===owner) setError(e.message); }
    finally { if (scope.current===owner) setBusy(false); }
  };
  const preparing = job && ['queued', 'running'].includes(job.status);
  return (
    <div style={{...card, padding:'16px', marginBottom:'16px'}}>
      <b style={{color:C.text, display:'block', marginBottom:'6px'}}>Данные компании</b>
      <p style={{color:C.textSec, fontSize:'13px', margin:'0 0 12px'}}>
        Архив со строками этой компании, её файлами и журналом действий. Данные других компаний в него не попадают.
      </p>
      {!companyId && <p role="status">Выберите компанию, чтобы выгрузить её данные.</p>}
      <button type="button" onClick={start} disabled={!companyId || busy || preparing} style={btnO}>
        Выгрузить все данные компании
      </button>
      {[job,...history.filter(r=>r.id!==job?.id)].filter(r=>r && Number(r.companyId)===Number(companyId)
        && !['queued','running'].includes(r.status) && r.canDelete).map(r=>
        <div key={r.id}>Выгрузка №{r.id} · {r.createdAt} <button type="button" style={btnG}
          disabled={busy} onClick={()=>remove(r)}>Удалить архив</button></div>)}
      {preparing && <p role="status" style={{color:C.textSec, fontSize:'13px'}}>Готовим архив. Ссылка на скачивание появится здесь.</p>}
      {job && job.status === 'ready' && job.downloadUrl && (
        <button type="button" onClick={download} style={{...btnG, marginLeft:'8px'}}>Скачать архив</button>
      )}
      {job && job.status === 'failed' && <p role="alert">{job.error || 'Не удалось собрать архив'}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
