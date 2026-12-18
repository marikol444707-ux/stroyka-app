import React, {useEffect, useState} from 'react';
import {asCompanyId} from '../company-context/companyContextStorage';

export default function ProjectCustomerSelect({API, companyContext, project, onChange, style}) {
  const {mode, selectedCompany, selectedCompanyId, loading, error} = companyContext || {};
  const companyId = asCompanyId(selectedCompanyId);
  const owner = project.companyId ?? project.company_id;
  const enabled = Boolean(companyId && mode === 'company' && !loading && !error
    && asCompanyId(selectedCompany?.companyId) === companyId
    && !selectedCompany.readOnly && selectedCompany.active !== false && selectedCompany.companyActive !== false
    && ['директор', 'зам_директора'].includes(selectedCompany.role)
    && (owner == null || asCompanyId(owner) === companyId));
  const [directory, setDirectory] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setDirectory(null);
    if (!enabled) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(API + '/clients', {
          headers: {'X-Company-Mode': 'company', 'X-Company-Id': String(companyId)},
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new Error();
        const clients = rows.filter(row => asCompanyId(row?.companyId) === companyId && row.status !== 'Архив');
        if (!controller.signal.aborted) setDirectory({companyId, clients});
      } catch {
        if (!controller.signal.aborted) setDirectory({companyId, failed: true});
      }
    }
    load();
    return () => controller.abort();
  }, [API, companyId, enabled, retry]);

  if (!enabled) return <span>{loading ? 'Загрузка компании…' : 'Для выбора заказчика откройте компанию объекта'}</span>;
  const current = directory?.companyId === companyId ? directory : null;
  if (current?.failed) return <div role="alert">Не удалось загрузить заказчиков.{' '}
    <button type="button" onClick={() => setRetry(n => n + 1)}>Повторить</button>
  </div>;
  const clients = current?.clients || [];
  const missing = project.clientId && !clients.some(row => Number(row.id) === Number(project.clientId));
  return <select aria-label="Заказчик объекта" value={project.clientId || ''} disabled={!current}
    style={style} onChange={event => {
      const client = clients.find(row => String(row.id) === event.target.value);
      onChange({...project, clientId: client?.id ?? null, client: client?.name || ''});
    }}>
    <option value="">{current ? 'Заказчик не выбран' : 'Загрузка заказчиков…'}</option>
    {missing && <option value={project.clientId} disabled>{current ? 'Текущий заказчик недоступен' : 'Загрузка заказчиков…'}</option>}
    {clients.map(row => <option key={row.id} value={row.id}>{row.name}{row.inn ? ' · ИНН ' + row.inn : ''}</option>)}
  </select>;
}
