import React, {useEffect, useRef, useState} from 'react';
import {readResponse, transferQuantity, validateList, warehouseRequestId} from './distributionCommands';

const positiveId = value => Number.isSafeInteger(value) && value > 0;

function matchesProjectReturn(result, body) {
  if (result?.ok !== true || result.error || result.detail || result.requestId !== body.requestId ||
      !Array.isArray(result.items) || result.items.length !== body.rows.length) return false;
  validateList(result);
  // The API appends one event per submitted allocation in input order, including replays.
  return result.items.every((item, index) => {
    const row = body.rows[index];
    const event = item.returns?.[item.returns.length - 1];
    return item.companyId === body.companyId && item.projectId === body.projectId && item.id === row.allocationId &&
      positiveId(event?.id) && positiveId(event.movementId) && transferQuantity(String(event.quantity)) &&
      Number(event.quantity) === Number(row.quantity);
  });
}

export default function ProjectStockReturn({companyContext: ctx, user, ...props}) {
  const companyId = Number(ctx?.selectedCompanyId);
  const member = ctx?.companies?.find(c => Number(c.companyId) === companyId) || ctx?.selectedCompany;
  if (!(props.enabled ?? (process.env.REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED === 'true')) || !user?.id || user.supportDataSession || !positiveId(companyId) ||
      ctx?.mode !== 'company' || ctx.loading || ctx.error || ctx.readOnly || !member || member.readOnly ||
      member.active === false || member.companyActive === false || Number(member.companyId) !== companyId ||
      !['директор','зам_директора','кладовщик','снабженец'].includes(member.role)) return null;
  const scope = 'project-return:' + user.id + ':' + companyId;
  return <ReturnForm key={scope} scope={scope} companyId={companyId} {...props}/>;
}

function ReturnForm({API, scope, companyId, projects, refreshData, btnO, btnG, card, inp}) {
  const [open, setOpen] = useState(false);
  const [project, setProject] = useState('');
  const [items, setItems] = useState([]);
  const [values, setValues] = useState({});
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(null);
  const [unreadable, setUnreadable] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const submitting = useRef(false);
  const active = useRef(true);
  const url = API + '/warehouse-distributions';
  const projectsHere = (projects || []).filter(p => Number(p.companyId ?? p.company_id) === companyId);
  useEffect(() => {
    active.current = true;
    try {
      const body = JSON.parse(sessionStorage.getItem(scope));
      if (body !== null) {
        if (body.companyId !== companyId || !positiveId(body.projectId) || !/^[0-9a-f-]{36}$/i.test(body.requestId) ||
            !Array.isArray(body.rows) || !body.rows.length || body.rows.length > 50 ||
            body.rows.some(row => !positiveId(row?.allocationId) || !transferQuantity(row.quantity)) ||
            new Set(body.rows.map(row => row.allocationId)).size !== body.rows.length) {
          throw new Error('Повреждены данные возврата');
        }
        setOpen(true);
        setProject(String(body.projectId));
        setPending(body);
        setValues(Object.fromEntries(body.rows.map(row => [row.allocationId, row.quantity])));
      }
    } catch { setUnreadable(true); setMessage('Не удалось прочитать прошлую операцию. Сверьте историю склада.'); }
    return () => { active.current = false; };
  }, [scope, companyId]);

  useEffect(() => {
    if (!open || !project) return;
    const controller = new AbortController();
    const {signal} = controller;
    setBusy(true);
    setItems([]);
    (async () => {
      const rows = [];
      let cursor = null;
      do {
        const params = new URLSearchParams({projectId: project, companyId, limit: 200});
        if (cursor) params.set('beforeId', cursor);
        const data = await fetch(url + '?' + params, {credentials: 'include', signal,
          headers: {'X-Company-Id': String(companyId), 'X-Company-Mode': 'company'}}).then(readResponse);
        validateList(data, false, cursor);
        rows.push(...data.items.filter(row => row.companyId === companyId && String(row.projectId) === project && Number(row.netQuantity) > 0));
        cursor = data.nextCursor;
      } while (cursor && !signal.aborted);
      if (!signal.aborted) setItems(rows);
    })().catch(e => { if (!signal.aborted) setMessage(e.message); })
      .finally(() => { if (!signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [open, project, companyId, url, revision]);

  const selected = items.filter(row => values[row.id]?.trim());
  const quantity = row => values[row.id]?.trim().replace(',', '.');
  const invalid = row => !/^\d+(\.\d{1,6})?$/.test(quantity(row)) || Number(quantity(row)) <= 0 || Number(quantity(row)) > Number(row.netQuantity);
  const canSubmit = selected.length > 0 && selected.length <= 50 && !selected.some(invalid);
  const submit = async () => {
    if (submitting.current || busy || (!pending && !canSubmit)) return;
    submitting.current = true;
    setBusy(true);
    setMessage('');
    try {
      const body = pending || {companyId, projectId: Number(project), requestId: warehouseRequestId(),
        reason:'Возврат остатков с объекта', rows: selected.map(row => ({allocationId: row.id, quantity: quantity(row)}))};
      sessionStorage.setItem(scope, JSON.stringify(body));
      setPending(body);
      const result = await fetch(url + '/project-returns', {method:'POST', credentials:'include',
        headers: {'Content-Type':'application/json','X-Company-Id':String(companyId),'X-Company-Mode':'company'},
        body: JSON.stringify(body)}).then(readResponse);
      if (!matchesProjectReturn(result, body)) {
        throw new Error('Ответ склада не подтверждён.');
      }
      sessionStorage.removeItem(scope);
      if (!active.current) return;
      setPending(null);
      setValues({});
      setRevision(v => v + 1);
      setMessage('Принято на основной склад. Позиций — ' + body.rows.length);
      try { await refreshData?.('warehouse'); }
      catch { if (active.current) setMessage('Возврат проведён. Обновите список остатков.'); }
    } catch (e) {
      if (!active.current) return;
      if ([400, 404, 409, 422].includes(e.status)) {
        sessionStorage.removeItem(scope);
        setPending(null);
      }
      setMessage(e.message);
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
    }
  };
  return <div style={{...card, padding: 12, marginBottom: 12}}>
    <button type="button" style={btnG} aria-expanded={open} disabled={busy || !!pending || unreadable}
      onClick={() => setOpen(!open)}>Возврат остатков с объекта</button>
    {unreadable && <p role="alert">{message}</p>}
    {open && <div>
      <label>Объект отправления
        <select style={inp} disabled={busy || !!pending} value={project} onChange={e => {
          setProject(e.target.value); setItems([]); setValues({}); setMessage(''); setQuery('');
        }}>
          <option value="">Выберите объект</option>
          {projectsHere.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {busy && <p role="status">Обработка…</p>}
      {!busy && project && !items.length && !pending && !message && <p>По этому объекту нет доступных к возврату партий.</p>}
      {!!items.length && <input style={inp} placeholder="Найти материал" value={query} onChange={e => setQuery(e.target.value)}/>}
      <div style={{maxHeight: '45vh', overflow: 'auto'}}>
        {items.filter(r => values[r.id] || r.materialName.toLowerCase().includes(query.trim().toLowerCase())).map(row =>
          <label key={row.id} style={{display:'block',marginBottom:8}}>
            {row.materialName} · партия №{row.lotId} · доступно {row.netQuantity} {row.unit}
            <input style={inp} inputMode="decimal" disabled={busy || !!pending} placeholder="Количество"
              value={values[row.id] || ''} onChange={e => setValues({...values, [row.id]:e.target.value})}/>
            {values[row.id]?.trim() && invalid(row) && <span role="alert">Укажите количество больше нуля, не более {row.netQuantity} {row.unit} (до 6 знаков после запятой).</span>}
          </label>)}
      </div>
      {selected.length > 50 && <p role="alert">За один раз можно вернуть до 50 партий.</p>}
      {message && <p role="status">{message}</p>}
      {pending && !busy && <p>Проверьте результат прошлой операции. Повтор с тем же номером не удвоит возврат.</p>}
      <button type="button" style={btnO} disabled={busy || (!pending && !canSubmit)} onClick={submit}>
        {pending ? 'Проверить возврат' : 'Принять на основной склад'}
      </button>
    </div>}
  </div>;
}
