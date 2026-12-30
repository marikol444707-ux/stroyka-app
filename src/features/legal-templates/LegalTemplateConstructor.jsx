import React, {useEffect, useMemo, useState} from 'react';
import {API} from '../../api';
import {sanitizeDocumentHtml} from '../../utils/safeHtml';
import CompanyCardUpload from '../requisites/CompanyCardUpload';
import {applyRecognizedForm, counterpartyValuesFromRecognition} from '../requisites/applyRecognizedForm';
import './LegalTemplateConstructor.css';

const CONSTRUCTOR_ROLES = ['директор', 'зам_директора', 'бухгалтер', 'прораб', 'главный_инженер', 'сметчик'];
const WRITE_ROLES = CONSTRUCTOR_ROLES;
const TABLE_KEYS = new Set(['works_table', 'schedule_table', 'row_number', 'row_name', 'row_unit', 'row_quantity', 'row_price', 'row_amount', 'row_materials_by', 'row_reason', 'stage_number', 'stage_name', 'stage_start_date', 'stage_end_date', 'stage_amount', 'stage_result']);

const emptyWork = () => ({row_name: '', row_unit: '', row_quantity: '', row_price: '', row_amount: '', row_materials_by: '', row_reason: ''});
const emptyStage = () => ({stage_name: '', stage_start_date: '', stage_end_date: '', stage_amount: '', stage_result: ''});

async function readJson(response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Не удалось выполнить запрос конструктора');
  }
  return payload;
}

export default function LegalTemplateConstructor({
  API: apiBase = API,
  projectId,
  projectName,
  projects = [],
  user,
  C = {},
  card = {},
  inp = {},
  btnO = {},
  btnG = {},
  btnB = {},
  doPrint,
  uploadPhoto,
  loadAll,
  onSaved,
  startOpen = true,
}) {
  const [open, setOpen] = useState(startOpen);
  const canUse = CONSTRUCTOR_ROLES.includes(user?.role);
  const canWrite = WRITE_ROLES.includes(user?.role);
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [fields, setFields] = useState([]);
  const [values, setValues] = useState({});
  const [modules, setModules] = useState(['A', 'B', 'C']);
  const [worksRows, setWorksRows] = useState([emptyWork()]);
  const [scheduleRows, setScheduleRows] = useState([emptyStage()]);
  const [previewHtml, setPreviewHtml] = useState('');
  const [hintOpen, setHintOpen] = useState(true);
  const [pickedProjectId, setPickedProjectId] = useState(projectId || '');
  const [counterparties, setCounterparties] = useState({clients: [], suppliers: [], executors: []});
  const [counterpartyKind, setCounterpartyKind] = useState('client');
  const [counterpartyId, setCounterpartyId] = useState('');
  const activeProjectId = projectId || pickedProjectId;
  const activeProject = (projects || []).find(item => Number(item.id) === Number(activeProjectId));
  const activeProjectName = projectName || activeProject?.name || '';

  const selected = useMemo(() => {
    if (!catalog) return null;
    return catalog.groups.flatMap(group => group.templates).find(item => item.id === selectedId) || null;
  }, [catalog, selectedId]);

  useEffect(() => {
    if (!open || !canUse) return undefined;
    let cancelled = false;
    fetch(apiBase + '/legal-templates')
      .then(readJson)
      .then(payload => { if (!cancelled) setCatalog(payload); })
      .catch(err => { if (!cancelled) setError(err.message); });
    fetch(apiBase + '/legal-templates/counterparties')
      .then(readJson)
      .then(payload => { if (!cancelled) setCounterparties(payload); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [apiBase, open, canUse]);

  const groupedFields = useMemo(() => {
    const groups = [];
    const index = {};
    fields.filter(field => !TABLE_KEYS.has(field.key)).forEach(field => {
      const key = field.group || 'doc';
      if (!index[key]) {
        index[key] = {key, label: field.groupLabel || key, fields: []};
        groups.push(index[key]);
      }
      index[key].fields.push(field);
    });
    return groups;
  }, [fields]);

  const openTemplate = async (template) => {
    setBusy(true);
    setError('');
    setPreviewHtml('');
    try {
      const detail = await readJson(await fetch(apiBase + '/legal-templates/' + template.id));
      const nextKind = template.defaultCounterpartyKind || 'client';
      setCounterpartyKind(nextKind);
      setCounterpartyId('');
      const autofill = await readJson(await fetch(apiBase + '/legal-templates/' + template.id + '/autofill', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          projectId: activeProjectId || undefined,
          counterpartyKind: template.silentProjectClient === false ? 'manual' : nextKind,
        }),
      }));
      setSelectedId(template.id);
      setFields(detail.fields || autofill.fields || []);
      setValues(autofill.values || {});
      setWorksRows((autofill.worksRows && autofill.worksRows.length) ? autofill.worksRows : [emptyWork()]);
      setScheduleRows((autofill.scheduleRows && autofill.scheduleRows.length) ? autofill.scheduleRows : [emptyStage()]);
      setModules((template.modules || []).map(item => item.id));
      setPreviewHtml('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const payload = () => ({
    projectId: activeProjectId || undefined,
    values,
    modules,
    worksRows,
    scheduleRows,
    autofill: false,
    counterpartyKind,
    clientId: counterpartyKind === 'client' && counterpartyId ? Number(counterpartyId) : undefined,
    supplierId: counterpartyKind === 'supplier' && counterpartyId ? Number(counterpartyId) : undefined,
    personUserId: counterpartyKind === 'executor' && counterpartyId ? Number(counterpartyId) : undefined,
  });

  const applyCounterparty = async (kind, id) => {
    if (!selected) return;
    const applySelection = incoming => {
      setCounterpartyKind(kind);
      setCounterpartyId(id);
      setPreviewHtml('');
      setValues(current => {
        // Change the visible details and the registry name together after a successful lookup.
        const base = selected.id === '03_subpodryad' && counterpartyId && counterpartyId !== id
          ? Object.fromEntries(Object.entries(current)
            .filter(([key]) => !/^(counterparty_|person_|party2_)/.test(key)))
          : current;
        return applyRecognizedForm(base, incoming, {overwrite: false});
      });
    };
    if (!id || kind === 'manual') {
      applySelection({});
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = {
        projectId: activeProjectId || undefined,
        counterpartyKind: kind,
        clientId: kind === 'client' ? Number(id) : undefined,
        supplierId: kind === 'supplier' ? Number(id) : undefined,
        personUserId: kind === 'executor' ? Number(id) : undefined,
      };
      const autofill = await readJson(await fetch(apiBase + '/legal-templates/' + selected.id + '/autofill', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body),
      }));
      applySelection(autofill.values || {});
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const applyCard = (result) => {
    setCounterpartyKind('manual');
    setCounterpartyId('');
    setValues(current => applyRecognizedForm(current, counterpartyValuesFromRecognition(result)));
  };

  const pickerOptions = counterpartyKind === 'supplier'
    ? (counterparties.suppliers || [])
    : counterpartyKind === 'executor'
      ? (counterparties.executors || [])
      : (counterparties.clients || []);

  const preview = async () => {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const result = await readJson(await fetch(apiBase + '/legal-templates/' + selected.id + '/preview', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload()),
      }));
      const html = sanitizeDocumentHtml(result.html || '');
      setPreviewHtml(html);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const exportFile = async (format) => {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(apiBase + '/legal-templates/' + selected.id + '/export', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...payload(), format}),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.detail || 'Не удалось выгрузить документ');
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = selected.id + '.' + format;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 30000);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const saveToRegistry = async () => {
    if (!selected || !canWrite) return;
    if (!activeProjectId) {
      setError('Выберите объект, чтобы сохранить документ в реестр');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const previewResult = await readJson(await fetch(apiBase + '/legal-templates/' + selected.id + '/preview', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload()),
      }));
      let scanUrl = '';
      if (typeof uploadPhoto === 'function') {
        const file = new File([previewResult.html || ''], selected.id + '.html', {type: 'text/html'});
        scanUrl = await uploadPhoto(file, {
          projectId: activeProjectId,
          projectName: activeProjectName,
          context: 'project-documents',
          preferProtectedUrl: true,
        }) || '';
      }
      const saved = await readJson(await fetch(apiBase + '/legal-templates/' + selected.id + '/save', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...payload(), scanUrl}),
      }));
      if (typeof loadAll === 'function') await loadAll();
      if (typeof onSaved === 'function') onSaved(saved);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!canUse) return null;

  return (
    <section className="legal-template-constructor" style={{...card, padding: 16, marginBottom: 12, color: C.text, background: C.card, border: '1px solid ' + (C.border || '#e5e7eb')}}>
      <div className="legal-template-constructor__header">
        <div>
          <h3 style={{margin: 0}}>Конструктор договоров и документов</h3>
          <p style={{margin: '6px 0 0', color: C.textSec, fontSize: 13}}>
            13 типовых форм юриста. Реквизиты подставляются из карточки компании, объекта и контрагента. Перед подписанием проверьте текст под конкретную сделку.
          </p>
        </div>
        <button type="button" style={btnG} onClick={() => setOpen(current => !current)}>
          {open ? 'Скрыть конструктор' : 'Открыть конструктор'}
        </button>
      </div>
      {open && error && <p role="alert" style={{color: C.warning || '#b45309'}}>{error}</p>}
      {open && !catalog && !error && <p>Загружаем шаблоны…</p>}
      {open && !projectId && Array.isArray(projects) && projects.length > 0 && (
        <label style={{display: 'block', marginBottom: 12, fontSize: 13}}>
          Объект для автозаполнения и реестра
          <select aria-label="Объект для конструктора" value={pickedProjectId} onChange={event => setPickedProjectId(event.target.value)} style={{...inp, marginTop: 4}}>
            <option value="">Не выбран</option>
            {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
      )}
      {open && catalog && catalog.groups.map(group => (
        <div key={group.id} className="legal-template-constructor__group">
          <h4>{group.label}</h4>
          <div className="legal-template-constructor__cards">
            {group.templates.map(template => (
              <button
                key={template.id}
                type="button"
                className={'legal-template-constructor__card' + (selectedId === template.id ? ' is-active' : '')}
                style={{borderColor: selectedId === template.id ? (C.accent || '#2563eb') : (C.border || '#e5e7eb')}}
                onClick={() => openTemplate(template)}
                disabled={busy}
              >
                <b>{template.title}</b>
                <span>{template.subtitle}</span>
              </button>
            ))}
          </div>
        </div>
      ))}

      {open && selected && (
        <div className="legal-template-constructor__editor">
          <h4>{selected.title}</h4>
          {selected.legalHint && (
            <details open={hintOpen} onToggle={event => setHintOpen(event.target.open)} className="legal-template-constructor__hint" style={{background: C.accentLight, borderColor: C.accentBorder}}>
              <summary>Юридическая памятка</summary>
              <p>{selected.legalHint}</p>
            </details>
          )}
          {!!selected.modules?.length && (
            <fieldset className="legal-template-constructor__modules">
              <legend>Модули документа</legend>
              {selected.modules.map(module => (
                <label key={module.id}>
                  <input
                    type="checkbox"
                    checked={modules.includes(module.id)}
                    onChange={event => {
                      setPreviewHtml('');
                      setModules(current => event.target.checked
                        ? [...current, module.id]
                        : current.filter(item => item !== module.id));
                    }}
                  />
                  {module.label}
                </label>
              ))}
            </fieldset>
          )}
          <fieldset className="legal-template-constructor__fields">
            <legend>Контрагент</legend>
            <div className="grid-2-mobile-1 legal-template-constructor__grid">
              <label>
                Тип контрагента
                <select
                  aria-label="Тип контрагента"
                  value={counterpartyKind}
                  disabled={busy}
                  onChange={event => applyCounterparty(event.target.value, '')}
                  style={inp}
                >
                  <option value="client">Заказчики</option>
                  <option value="supplier">Поставщики</option>
                  <option value="executor">Субподрядчики / Исполнители</option>
                  <option value="manual">Ввести вручную / из карточки</option>
                </select>
              </label>
              {counterpartyKind !== 'manual' && (
                <label>
                  Контрагент компании
                  <select
                    aria-label="Контрагент компании"
                    value={counterpartyId}
                    disabled={busy}
                    onChange={event => applyCounterparty(counterpartyKind, event.target.value)}
                    style={inp}
                  >
                    <option value="">Не выбран</option>
                    {pickerOptions.map(item => (
                      <option key={item.kind + '-' + item.id} value={item.id}>
                        {item.name}{item.inn ? ' · ИНН ' + item.inn : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <CompanyCardUpload
              API={apiBase}
              C={C}
              inp={inp}
              btnG={btnG}
              btnO={btnO}
              uploadPhoto={uploadPhoto}
              context="legal-template-card"
              projectName={activeProjectName || 'Карточка предприятия'}
              onParsed={applyCard}
            />
          </fieldset>
          {groupedFields.map(group => (
            <fieldset key={group.key} className="legal-template-constructor__fields">
              <legend>{group.label}</legend>
              <div className="grid-2-mobile-1 legal-template-constructor__grid">
                {group.fields.map(field => (
                  <label key={field.key}>
                    {field.label}
                    {field.type === 'text' ? (
                      <textarea
                        aria-label={field.label}
                        value={values[field.key] || ''}
                        onChange={event => setValues(current => ({...current, [field.key]: event.target.value}))}
                        style={{...inp, minHeight: 72}}
                      />
                    ) : (
                      <input
                        aria-label={field.label}
                        value={values[field.key] || ''}
                        onChange={event => setValues(current => ({...current, [field.key]: event.target.value}))}
                        style={inp}
                      />
                    )}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {fields.some(field => field.key === 'works_table') && (
            <fieldset className="legal-template-constructor__fields">
              <legend>Ведомость работ</legend>
              {worksRows.map((row, index) => (
                <div key={index} className="grid-2-mobile-1 legal-template-constructor__grid">
                  <input aria-label={'Работа ' + (index + 1)} placeholder="Наименование" value={row.row_name || ''} onChange={event => setWorksRows(current => current.map((item, itemIndex) => itemIndex === index ? {...item, row_name: event.target.value} : item))} style={inp}/>
                  <input aria-label={'Количество ' + (index + 1)} placeholder="Количество" value={row.row_quantity || ''} onChange={event => setWorksRows(current => current.map((item, itemIndex) => itemIndex === index ? {...item, row_quantity: event.target.value} : item))} style={inp}/>
                  <input aria-label={'Цена ' + (index + 1)} placeholder="Цена" value={row.row_price || ''} onChange={event => setWorksRows(current => current.map((item, itemIndex) => itemIndex === index ? {...item, row_price: event.target.value} : item))} style={inp}/>
                  <input aria-label={'Сумма ' + (index + 1)} placeholder="Стоимость" value={row.row_amount || ''} onChange={event => setWorksRows(current => current.map((item, itemIndex) => itemIndex === index ? {...item, row_amount: event.target.value} : item))} style={inp}/>
                </div>
              ))}
              <button type="button" style={btnG} onClick={() => setWorksRows(current => [...current, emptyWork()])}>Добавить строку работ</button>
            </fieldset>
          )}
          {fields.some(field => field.key === 'schedule_table') && (
            <fieldset className="legal-template-constructor__fields">
              <legend>График производства работ</legend>
              {scheduleRows.map((row, index) => (
                <div key={index} className="grid-2-mobile-1 legal-template-constructor__grid">
                  <input aria-label={'Этап ' + (index + 1)} placeholder="Этап" value={row.stage_name || ''} onChange={event => setScheduleRows(current => current.map((item, itemIndex) => itemIndex === index ? {...item, stage_name: event.target.value} : item))} style={inp}/>
                  <input aria-label={'Начало этапа ' + (index + 1)} placeholder="Начало" value={row.stage_start_date || ''} onChange={event => setScheduleRows(current => current.map((item, itemIndex) => itemIndex === index ? {...item, stage_start_date: event.target.value} : item))} style={inp}/>
                  <input aria-label={'Окончание этапа ' + (index + 1)} placeholder="Окончание" value={row.stage_end_date || ''} onChange={event => setScheduleRows(current => current.map((item, itemIndex) => itemIndex === index ? {...item, stage_end_date: event.target.value} : item))} style={inp}/>
                  <input aria-label={'Стоимость этапа ' + (index + 1)} placeholder="Стоимость" value={row.stage_amount || ''} onChange={event => setScheduleRows(current => current.map((item, itemIndex) => itemIndex === index ? {...item, stage_amount: event.target.value} : item))} style={inp}/>
                </div>
              ))}
              <button type="button" style={btnG} onClick={() => setScheduleRows(current => [...current, emptyStage()])}>Добавить этап</button>
            </fieldset>
          )}
          <div className="legal-template-constructor__actions">
            <button type="button" style={btnO} disabled={busy} onClick={preview}>Предпросмотр</button>
            <button type="button" style={btnG} disabled={busy || !previewHtml} onClick={() => typeof doPrint === 'function' && doPrint(previewHtml)}>Печать</button>
            <button type="button" style={btnB} disabled={busy} onClick={() => exportFile('html')}>HTML</button>
            <button type="button" style={btnB} disabled={busy} onClick={() => exportFile('pdf')}>PDF</button>
            <button type="button" style={btnB} disabled={busy} onClick={() => exportFile('docx')}>DOCX</button>
            {canWrite && <button type="button" style={btnO} disabled={busy} onClick={saveToRegistry}>Сохранить в реестр</button>}
          </div>
          {previewHtml && (
            <div className="legal-template-constructor__preview" dangerouslySetInnerHTML={{__html: previewHtml}} />
          )}
        </div>
      )}
    </section>
  );
}
