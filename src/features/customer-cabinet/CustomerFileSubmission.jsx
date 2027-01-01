import React, { useEffect, useRef, useState } from 'react';
import { API } from '../../api';

const titleLimit = 255;
const suffix = ' — исправлено';

function correctionTitle(original) {
  if (!original) return '';
  const title = (original.subject || 'Документ').trim();
  const base = title.endsWith(suffix) ? title.slice(0, -suffix.length) : title;
  return Array.from(base).slice(0, titleLimit - suffix.length).join('') + suffix;
}

// One mounted form belongs to one project and one original letter.
export default function CustomerFileSubmission({ project, C, btnG, correction, correctionIssue, blocked, onSubmit, onClose,
  prompt, submitLabel }) {
  const [subject, setSubject] = useState(() => correctionTitle(correction));
  const [body, setBody] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const owner = useRef({ active: true, busy: false });
  const fileInput = useRef(null);
  const companyId = project.companyId ?? project.company_id;
  const disabled = busy || blocked || Boolean(correctionIssue);
  useEffect(() => {
    const current = owner.current;
    current.active = true;
    if (correction) fileInput.current?.focus();
    return () => { current.active = false; current.controller?.abort(); };
  }, [correction]);

  async function upload(selected) {
    if (!selected || owner.current.busy || disabled) return;
    setError('');
    if (!correction && file && subject === file.name) setSubject('');
    setFile(null);
    if (selected.size > 50 * 1024 * 1024) {
      setError('Файл должен быть не больше 50 МБ.');
      fileInput.current.value = '';
      return;
    }
    const current = owner.current;
    current.busy = true;
    setBusy(true);
    const controller = new AbortController();
    current.controller = controller;
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      const form = new FormData();
      form.append('file', selected);
      form.append('projectId', String(project.id));
      form.append('context', 'customer-request');
      const response = await fetch(API + '/upload-photo', {
        method: 'POST', body: form, credentials: 'include', signal: controller.signal,
        headers: { 'X-Company-Id': String(companyId), 'X-Company-Mode': 'company' },
      });
      const data = await response.json();
      const match = /^\/tenant-files\/([1-9]\d*)\/content$/.exec(data.contentUrl || '');
      if (!response.ok || !match || !Number.isSafeInteger(Number(match[1]))
          || Number(data.companyId) !== Number(companyId) || Number(data.projectId) !== Number(project.id)) {
        throw new Error('Upload rejected');
      }
      if (current.active) {
        setFile({ id: Number(match[1]), name: selected.name });
        setSubject(value => value || Array.from(selected.name).slice(0, titleLimit).join(''));
      }
    } catch (_) {
      if (current.active) {
        setError('Файл не загружен. Попробуйте ещё раз.');
        if (fileInput.current) fileInput.current.value = '';
      }
    } finally {
      clearTimeout(timeout);
      current.busy = false;
      if (current.active) setBusy(false);
    }
  }

  function send(event) {
    event.preventDefault();
    if (disabled || owner.current.busy || !file || !subject.trim()) return;
    const data = { projectId: project.id, fileId: file.id, subject: subject.trim(), body: body.trim() };
    if (correction) data.replacesLetterId = correction.id;
    onSubmit(data);
  }

  const input = { boxSizing: 'border-box', display: 'block', width: '100%', margin: '8px 0 12px',
    padding: 10, borderRadius: 8, border: '1px solid ' + C.border, background: C.bg, color: C.text };
  return <form onSubmit={send} style={{ margin: '16px 0', overflowWrap: 'anywhere' }}>
    {correction ? <>
      <b>Исправление письма № {correction.id} · {correction.subject}</b>
      <p>Причина возврата: {correction.correctionReason}</p>
    </> : <p>{prompt || 'Файл получит компания, ведущая этот объект.'}</p>}
    {correctionIssue && <p role="status">{correctionIssue}</p>}
    <label>{correction ? 'Исправленный файл (до 50 МБ)' : 'Файл (до 50 МБ)'}
      <input ref={fileInput} type="file" disabled={disabled} style={{ display: 'block', maxWidth: '100%', margin: '8px 0 12px' }}
        onChange={event => upload(event.target.files?.[0])}/></label>
    {busy && <p role="status">Загрузка файла…</p>}
    {file && <p>{file.name}</p>}
    {error && <p role="alert">{error}</p>}
    <label>Название<input required maxLength={titleLimit} disabled={disabled} value={subject}
      onChange={event => setSubject(event.target.value)} style={input}/></label>
    <label>Комментарий (необязательно)<textarea maxLength={10000} disabled={disabled} value={body}
      onChange={event => setBody(event.target.value)} style={input}/></label>
    <button type="submit" style={btnG} disabled={disabled || !file || !subject.trim()}>
      {submitLabel || (correction ? 'Отправить исправленную версию' : 'Отправить')}
    </button>{' '}
    <button type="button" style={btnG} disabled={busy || blocked} onClick={onClose}>Закрыть</button>
  </form>;
}
