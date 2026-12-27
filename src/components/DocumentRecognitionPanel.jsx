import React from 'react';
import { Check, FileText, Upload, Wand2 } from 'lucide-react';
import { API as DEFAULT_API } from '../api';

const FIELDS = [
  ['docType', 'Тип документа'],
  ['number', 'Номер'],
  ['docDate', 'Дата'],
  ['counterpartyName', 'Контрагент'],
  ['legalForm', 'Тип'],
  ['phone', 'Телефон'],
  ['email', 'Email'],
  ['inn', 'ИНН'],
  ['kpp', 'КПП'],
  ['ogrn', 'ОГРН'],
  ['bank', 'Банк'],
  ['bik', 'БИК'],
  ['bankAccount', 'Расчетный счет'],
  ['corrAccount', 'Корр. счет'],
  ['signerName', 'Подписант'],
  ['signerBasis', 'Основание'],
  ['amount', 'Сумма'],
  ['workType', 'Вид работ'],
  ['contractSubject', 'Предмет договора'],
];

const cleanPatch = (patch) => Object.fromEntries(
  Object.entries(patch || {}).filter(([, value]) => value !== undefined && value !== null && value !== '')
);

export default function DocumentRecognitionPanel({
  API = DEFAULT_API,
  C,
  card,
  inp,
  btnG,
  btnO,
  btnB,
  uploadPhoto,
  fileSrc,
  projectId,
  projectName = '',
  context = 'document-recognition',
  entityType = '',
  currentFields = {},
  onApplyLead,
  onApplyProjectDocument,
  onCreateCrmDocument,
  onApplyExtracted,
  applyExtractedLabel = 'Применить распознанное',
  onCreateRecognizedDocument,
  createRecognizedDocumentLabel = 'Добавить документ',
}) {
  const [fileUrl, setFileUrl] = React.useState('');
  const [text, setText] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [result, setResult] = React.useState(null);

  const extracted = result?.extracted || {};
  const visibleFields = FIELDS.filter(([key]) => extracted[key]);
  const hasActions = result && result.source !== 'empty' && !loading && (onApplyLead || onApplyProjectDocument || onCreateCrmDocument || onApplyExtracted || onCreateRecognizedDocument);

  const uploadDocument = async (file) => {
    if (!file || !uploadPhoto || loading) return;
    setLoading(true);
    setResult(null);
    setFileUrl('');
    try {
      const url = await uploadPhoto(file, {
        projectId, projectName: projectName || currentFields?.name || 'Документы', context,
      });
      if (url) setFileUrl(url);
    } catch {
      alert('Не удалось загрузить документ. Повторите загрузку.');
    } finally {
      setLoading(false);
    }
  };

  const analyze = async () => {
    if (loading) return;
    if (!fileUrl && !text.trim()) {
      alert('Загрузите файл или вставьте текст документа');
      return;
    }
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch(API + '/document-recognition/analyze', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({context, entityType, projectName, fileUrl, text, currentFields}),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        alert(data?.detail || data?.error || 'Не удалось распознать документ');
        return;
      }
      setResult(data);
    } catch {
      alert('Не удалось получить результат распознавания. Повторите попытку.');
    } finally {
      setLoading(false);
    }
  };

  const createOnce = async (handler, patch) => {
    if (!handler || !Object.keys(patch).length) return;
    setLoading(true);
    setResult(null);
    try {
      await handler(patch, result);
    } catch {
      alert('Не удалось подтвердить создание. Проверьте список документов перед повтором.');
    } finally {
      setLoading(false);
    }
  };

  const applyLead = () => {
    const patch = cleanPatch(result?.suggestedLeadPatch);
    if (Object.keys(patch).length && onApplyLead) onApplyLead(patch);
  };

  const applyProjectDocument = () => {
    const patch = cleanPatch(result?.suggestedProjectDocument);
    if (Object.keys(patch).length && onApplyProjectDocument) onApplyProjectDocument(patch);
  };

  const createCrmDocument = () => {
    const patch = cleanPatch(result?.suggestedCrmDocument);
    return createOnce(onCreateCrmDocument, patch);
  };

  const applyExtracted = () => {
    if (onApplyExtracted) onApplyExtracted(result);
  };

  const createRecognizedDocument = () => {
    const patch = cleanPatch(result?.suggestedCrmDocument || result?.suggestedProjectDocument);
    return createOnce(onCreateRecognizedDocument, patch);
  };

  return (
    <div style={{...card, padding: '14px', marginTop: '12px', border: '1.5px solid ' + C.accentBorder, backgroundColor: C.card}}>
      <div style={{display: 'flex', justifyContent: 'space-between', gap: '10px', alignItems: 'flex-start', flexWrap: 'wrap'}}>
        <div>
          <b style={{color: C.text, fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px'}}>
            <Wand2 size={15}/>Распознавание документа
          </b>
          <p style={{color: C.textMuted, fontSize: '12px', margin: '4px 0 0', lineHeight: 1.45}}>
            Реквизиты, паспортные данные, договоры и приложения попадут в черновик полей перед сохранением.
          </p>
        </div>
        <span style={{fontSize: '11px', color: C.textMuted}}>
          {result?.source === 'ai' ? 'ИИ' : result?.source === 'heuristic' ? 'Правила' : 'Черновик'}
        </span>
      </div>

      <div style={{display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px', alignItems: 'center'}}>
        <label style={{...btnG, cursor: 'pointer', margin: 0}}>
          <Upload size={14}/>{fileUrl ? 'Файл загружен' : 'Загрузить документ'}
          <input disabled={loading} type="file" accept=".pdf,.doc,.docx,.txt,.rtf,image/*" style={{display: 'none'}} onChange={e => { uploadDocument(e.target.files?.[0]); e.target.value = ''; }}/>
        </label>
        {fileUrl && fileSrc && (
          <a href={fileSrc(fileUrl)} target="_blank" rel="noreferrer" style={{...btnB, textDecoration: 'none'}}>
            <FileText size={14}/>Открыть
          </a>
        )}
        <button type="button" onClick={analyze} disabled={loading} style={btnO}>
          <Wand2 size={14}/>{loading ? 'Распознаем...' : 'Распознать'}
        </button>
      </div>

      <textarea
        placeholder="Если файл сканированный, вставьте сюда распознанный текст или текст договора/реквизитов"
        value={text}
        disabled={loading}
        onChange={e => { setResult(null); setText(e.target.value); }}
        style={{...inp, marginTop: '10px', minHeight: '72px', resize: 'vertical'}}
      />

      {result?.warnings?.length > 0 && (
        <div style={{marginTop: '8px', padding: '8px 10px', borderRadius: '8px', backgroundColor: C.warningLight, border: '1px solid ' + C.warningBorder}}>
          {result.warnings.map((warning, idx) => (
            <p key={idx} style={{margin: idx ? '4px 0 0' : 0, color: C.warning, fontSize: '11px', lineHeight: 1.35}}>{warning}</p>
          ))}
        </div>
      )}

      {visibleFields.length > 0 && (
        <div style={{marginTop: '10px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: '8px'}}>
          {visibleFields.map(([key, label]) => (
            <div key={key} style={{padding: '8px', border: '1px solid ' + C.border, borderRadius: '8px', minWidth: 0}}>
              <span style={{fontSize: '10px', color: C.textMuted, display: 'block', marginBottom: '3px'}}>{label}</span>
              <b style={{fontSize: '12px', color: C.text, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap'}}>{String(extracted[key])}</b>
            </div>
          ))}
        </div>
      )}

      {hasActions && (
        <div style={{display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px'}}>
          {onApplyLead && <button type="button" onClick={applyLead} style={btnG}><Check size={14}/>Заполнить карточку</button>}
          {onCreateCrmDocument && <button type="button" onClick={createCrmDocument} style={btnG}><FileText size={14}/>Добавить в документы CRM</button>}
          {onApplyProjectDocument && <button type="button" onClick={applyProjectDocument} style={btnG}><Check size={14}/>Заполнить документ объекта</button>}
          {onApplyExtracted && <button type="button" onClick={applyExtracted} style={btnG}><Check size={14}/>{applyExtractedLabel}</button>}
          {onCreateRecognizedDocument && <button type="button" onClick={createRecognizedDocument} style={btnG}><FileText size={14}/>{createRecognizedDocumentLabel}</button>}
        </div>
      )}
    </div>
  );
}
