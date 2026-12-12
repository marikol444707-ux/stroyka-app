import React, { useEffect, useState } from 'react';

export default function CompanyExportButton({API, companyId, companyName, btnG}) {
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!job || !['queued', 'running'].includes(job.status)) return undefined;
    const jobId = job.id;
    const timer = setInterval(async () => {
      try {
        const response = await fetch(API + '/system/companies/' + companyId + '/data-export/' + jobId);
        if (!response.ok) return;
        const next = await response.json();
        if (next && next.id === jobId) setJob(next);
      } catch (_error) {}
    }, 2000);
    return () => clearInterval(timer);
  }, [API, companyId, job]);

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(API + '/system/companies/' + companyId + '/data-export', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: '{}',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || 'Не удалось выгрузить данные');
      setJob(data);
    } catch (startError) {
      setError(startError.message);
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (!job || !job.downloadUrl) return;
    const response = await fetch(API + job.downloadUrl);
    if (!response.ok) {
      setError('Архив ещё готовится');
      return;
    }
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'dannye-kompanii.zip';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  };

  return (
    <span style={{display:'inline-flex', gap:'6px', alignItems:'center', flexWrap:'wrap'}}>
      <button type="button" onClick={start} disabled={busy} style={{...btnG, padding:'4px 10px', fontSize:'11px'}}>
        {'Выгрузить данные ' + (companyName || 'компании')}
      </button>
      {job && job.status === 'ready' && job.downloadUrl && (
        <button type="button" onClick={download} style={{...btnG, padding:'4px 10px', fontSize:'11px'}}>Скачать архив</button>
      )}
      {job && ['queued', 'running'].includes(job.status) && <span style={{fontSize:'11px'}}>Готовим архив</span>}
      {error && <span role="alert" style={{fontSize:'11px'}}>{error}</span>}
    </span>
  );
}
