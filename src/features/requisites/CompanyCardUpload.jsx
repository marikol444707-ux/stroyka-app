import React, {useState} from 'react';
import {API as DEFAULT_API} from '../../api';

export default function CompanyCardUpload({
  API = DEFAULT_API,
  C = {},
  inp = {},
  btnG = {},
  btnO = {},
  uploadPhoto,
  context = 'company-card',
  projectName = 'Карточка предприятия',
  onParsed,
  title = 'Загрузить карточку предприятия',
}) {
  const [fileUrl, setFileUrl] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState([]);

  const parseCard = async (nextUrl = fileUrl, nextText = text) => {
    if (!nextUrl && !String(nextText || '').trim()) {
      setError('Загрузите файл или вставьте текст карточки');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(API + '/company-requisites/parse', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({fileUrl: nextUrl, text: nextText, context}),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok === false) {
        throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Не удалось распознать карточку');
      }
      setWarnings(payload.warnings || []);
      if (typeof onParsed === 'function') onParsed(payload);
    } catch (err) {
      setError(err.message || 'Не удалось распознать карточку');
    } finally {
      setBusy(false);
    }
  };

  const uploadCard = async (file) => {
    if (!file || typeof uploadPhoto !== 'function') {
      setError('Загрузка файлов недоступна');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const url = await uploadPhoto(file, {projectName, context, preferProtectedUrl: true});
      if (!url) throw new Error('Не удалось сохранить файл карточки');
      setFileUrl(url);
      await parseCard(url, text);
    } catch (err) {
      setError(err.message || 'Не удалось загрузить карточку');
      setBusy(false);
    }
  };

  return (
    <div className="company-card-upload" style={{border: '1px solid ' + (C.border || '#e5e7eb'), borderRadius: 10, padding: 12, margin: '12px 0'}}>
      <b style={{display: 'block', marginBottom: 6, color: C.text}}>{title}</b>
      <p style={{margin: '0 0 8px', color: C.textSec, fontSize: 12, lineHeight: 1.45}}>
        PDF, DOCX или скан/фото. Распознанные реквизиты подставляются в пустые поля, ручные правки сохраняются.
      </p>
      <div style={{display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center'}}>
        <label style={{...btnG, cursor: 'pointer', margin: 0}}>
          {fileUrl ? 'Карточка загружена' : 'Выбрать файл'}
          <input
            aria-label="Файл карточки предприятия"
            type="file"
            accept=".pdf,.doc,.docx,.txt,.rtf,image/*"
            style={{display: 'none'}}
            onChange={event => uploadCard(event.target.files?.[0])}
          />
        </label>
        <button type="button" style={btnO} disabled={busy} onClick={() => parseCard()}>
          {busy ? 'Распознаём…' : 'Распознать карточку'}
        </button>
      </div>
      <textarea
        aria-label="Текст карточки предприятия"
        placeholder="Или вставьте текст карточки предприятия"
        value={text}
        onChange={event => setText(event.target.value)}
        style={{...inp, marginTop: 8, minHeight: 72, resize: 'vertical'}}
      />
      {error && <p role="alert" style={{color: C.warning || '#b45309', margin: '8px 0 0'}}>{error}</p>}
      {warnings.length > 0 && (
        <div style={{marginTop: 8}}>
          {warnings.map((warning, index) => (
            <p key={index} style={{margin: index ? '4px 0 0' : 0, color: C.warning || '#b45309', fontSize: 12}}>{warning}</p>
          ))}
        </div>
      )}
    </div>
  );
}
