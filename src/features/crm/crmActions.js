import { buildLeadPayload } from './leadUtils';

export const createCrmActions = ({
  API,
  notify,
  setLeads,
  setProjects,
  user,
}) => {
  const changeLead = async (path, options, fallback) => {
    let response;
    try {
      response = await fetch(API + path, options);
    } catch {
      return {error: 'Нет ответа сервера. Проверьте список заявок перед повтором.'};
    }
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      return {error: typeof data?.detail === 'string' ? data.detail : fallback};
    }
    const rows = await fetch(API + '/crm/lead-summaries')
      .then(r => r.ok ? r.json() : null).catch(() => null);
    if (!Array.isArray(rows)) return {warning: 'Изменения приняты. Обновите страницу, чтобы увидеть актуальный список заявок.'};
    setLeads(rows);
    return {ok: true};
  };

  const saveLead = lead => {
    const body = lead.id ? buildLeadPayload(lead) : buildLeadPayload(lead, {
      createdBy: user.name,
      createdAt: new Date().toISOString().split('T')[0],
      includeCreateMeta: true,
    });
    return changeLead(lead.id ? '/crm/leads/' + lead.id : '/crm/leads', {
      method: lead.id ? 'PUT' : 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    }, 'Не удалось сохранить заявку');
  };

  const deleteLead = id => changeLead('/crm/leads/' + id, {method: 'DELETE'}, 'Не удалось удалить заявку');

  const createProjectFromLead = async (lead, projectName) => {
    if (!lead?.id) return { error: 'Заявка не выбрана' };
    if (lead.projectId) {
      notify('По этой заявке объект уже создан', 'project');
      return { ok: true };
    }
    const cleanName = String(projectName || '').trim();
    if (!cleanName) return { error: 'Укажите название объекта' };
    const res = await fetch(API + '/crm/leads/' + lead.id + '/create-project', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({projectName: cleanName, budget: Number(lead.budget) || 0}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = typeof data.detail === 'string' ? data.detail : 'Не удалось создать объект из заявки';
      return { error: detail };
    }
    const [ls, ps] = await Promise.all([
      fetch(API + '/crm/lead-summaries').then(r => r.json()).catch(() => []),
      fetch(API + '/projects').then(r => r.json()).catch(() => []),
    ]);
    setLeads(Array.isArray(ls) ? ls : []);
    setProjects(Array.isArray(ps) ? ps : []);
    notify((data.alreadyExists ? 'Объект уже был создан: ' : 'Создан объект: ') + (data.project?.name || cleanName), 'project');
    return { ok: true };
  };

  return {
    saveLead,
    deleteLead,
    createProjectFromLead,
  };
};
