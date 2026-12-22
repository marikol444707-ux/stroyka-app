import React from 'react';
import FormErrorNotice from './FormErrorNotice';
import { finishActionDialog, registerActionDialogHost, unregisterActionDialogHost } from '../../utils/actionDialogs';

const fieldValue = (field, values) => values[field.name] ?? '';

export default function ActionDialogHost() {
  const [task, setTask] = React.useState(null);
  const [values, setValues] = React.useState({});
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  // A second click can arrive before React renders the disabled button or the next task.
  const available = React.useRef(null);
  React.useEffect(() => {
    const api = {
      open(next) {
        available.current = next;
        const initial = {};
        (next.fields || []).forEach(field => { initial[field.name] = field.defaultValue ?? ''; });
        setValues(initial);
        setError('');
        setBusy(false);
        setTask(next);
      },
    };
    registerActionDialogHost(api);
    return () => unregisterActionDialogHost(api);
  }, []);

  if (!task) return null;

  const close = (result) => {
    if (available.current !== task) return;
    available.current = null;
    setValues({});
    setTask(null);
    setError('');
    finishActionDialog(result);
  };

  const submit = async () => {
    if (available.current !== task) return;
    if (task.kind === 'confirm') {
      close(true);
      return;
    }
    const missing = (task.fields || []).find(field => field.required && !String(fieldValue(field, values)).trim());
    if (missing) {
      setError(`Заполните поле «${missing.label}»`);
      return;
    }
    available.current = null;
    if (typeof task.onSubmit === 'function') {
      setBusy(true);
      try {
        const failure = await task.onSubmit(values);
        if (failure) {
          available.current = task;
          setError(String(failure));
          setBusy(false);
          return;
        }
      } catch (submitError) {
        available.current = task;
        setError(submitError?.message || 'Не удалось выполнить действие');
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    setValues({});
    setTask(null);
    setError('');
    finishActionDialog(values);
  };

  const title = task.title || (task.kind === 'confirm' ? 'Подтверждение' : 'Ввод');
  return (
    <div
      role="presentation"
      onClick={() => close(task.kind === 'confirm' ? false : null)}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', zIndex: 20000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
    >
      <div
        role={task.kind === 'confirm' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-label={title}
        onClick={event => event.stopPropagation()}
        style={{ width: 'min(440px, 100%)', maxHeight:'90dvh',overflowY:'auto',boxSizing:'border-box', background: '#fff', color: '#111', borderRadius: '12px', padding: '18px', boxShadow: '0 12px 40px rgba(0,0,0,.25)' }}
      >
        <b style={{ display: 'block', fontSize: '16px', marginBottom: '8px' }}>{title}</b>
        {task.message ? <p style={{ margin: '0 0 12px', whiteSpace: 'pre-wrap', fontSize: '14px' }}>{task.message}</p> : null}
        {(task.fields || []).map(field => (
          <label key={field.name} style={{ display: 'block', marginBottom: '10px', fontSize: '13px' }}>
            {field.label}
            {field.options ? <select disabled={busy} aria-label={field.label} required={field.required} value={fieldValue(field, values)}
              onChange={event=>{const next=event.target.value;setValues(prev=>({...prev,[field.name]:next}));setError('');}}
              style={{display:'block',width:'100%',padding:8}}>
              <option value="">Выберите из списка</option>
              {field.options.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}
            </select> : <input
              disabled={busy}
              aria-label={field.label}
              type={field.type || 'text'}
              autoComplete={field.autoComplete || (field.type === 'password' ? 'new-password' : 'off')}
              value={fieldValue(field, values)}
              onChange={event => {
                const next = event.target.value;
                setValues(previous => ({ ...previous, [field.name]: next }));
                setError('');
              }}
              style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: '4px', padding: '8px' }}
            />}
          </label>
        ))}
        <FormErrorNotice message={error} onClose={() => setError('')} />
        <div style={{alignItems:'center',flexWrap:'wrap', display: 'flex', gap: '8px', marginTop: '12px' }}>
          <button type="button" onClick={submit} disabled={busy}>{task.submitLabel || (task.kind === 'confirm' ? 'Да' : 'Сохранить')}</button>
          <button type="button" onClick={() => close(task.kind === 'confirm' ? false : null)} disabled={busy}>Отмена</button>
        </div>
      </div>
    </div>
  );
}
