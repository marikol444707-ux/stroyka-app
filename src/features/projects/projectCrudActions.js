import { confirmAction } from '../../utils/actionDialogs';
import { checkedWrite } from '../../utils/checkedWrite';
import {
  projectSitePublicationDraft,
  projectSitePublicationPayload,
} from '../../utils/projectSitePublicationUtils';
import { createClientForm, createProjectForm } from './projectInitialForms';

export const createProjectCrudActions = ({
  API,
  editingItem,
  newClient,
  newProject,
  newTask,
  notify,
  projects,
  readApiResult,
  refreshData,
  setEditingItem,
  setNewClient,
  setNewProject,
  setNewTask,
  setShowForm,
  setSitePublicationDrafts,
  sitePublicationDrafts,
  addActivity,
}) => {
  const saveProject = async () => {
    if (!newProject.name) {
      alert('Введите название');
      return;
    }
    const data = {...newProject, budget: Number(newProject.budget)};
    if (editingItem && editingItem.budget === undefined) delete data.budget;
    ['archived', 'archivedAt', 'archived_at', 'id', 'clientEmail', 'clientPassword'].forEach(key => delete data[key]);
    try {
      if (editingItem) {
        await readApiResult(await fetch(API + '/projects/' + editingItem.id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)}));
      } else {
        await readApiResult(await fetch(API + '/projects', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)}));
        notify('Создан проект: ' + newProject.name, 'project');
      }
      await refreshData();
      addActivity((editingItem ? 'Обновил' : 'Создал') + ' проект: ' + newProject.name);
      setNewProject(createProjectForm());
      setEditingItem(null);
      setShowForm(false);
    } catch (err) {
      alert('Не удалось сохранить проект: ' + (err.message || err));
    }
  };

  const editProject = (p) => {
    setEditingItem(p);
    setNewProject({...p});
    setShowForm(true);
  };

  const projectSiteDraft = (p) => projectSitePublicationDraft(p, sitePublicationDrafts);

  const updateProjectSiteDraft = (projectId, patch) => {
    setSitePublicationDrafts(prev => ({
      ...prev,
      [projectId]: {
        ...projectSiteDraft(projects.find(pr => pr.id === projectId) || {id: projectId}),
        ...patch,
      },
    }));
  };

  const saveProjectSitePublication = async (p) => {
    const d = projectSiteDraft(p);
    try {
      await readApiResult(await fetch(API + '/projects/' + p.id + '/site-publication', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(projectSitePublicationPayload(p, {
          ...d,
          previewConfirmed: d.publicShowOnSite ? Boolean(d.previewConfirmed) : false,
        })),
      }));
      setSitePublicationDrafts(prev => {
        const next = {...prev};
        delete next[p.id];
        return next;
      });
      await refreshData();
      notify('Публикация объекта обновлена: ' + p.name, 'project');
    } catch (err) {
      alert('Не удалось сохранить публикацию: ' + (err.message || err));
    }
  };

  const addTask = async (p) => {
    if (!newTask) return;
    if (!await checkedWrite(API + '/projects/' + p.id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...p, tasks: [...(p.tasks || []), newTask]})})) return false;
    await refreshData();
    setNewTask('');
  };

  const removeTask = async (p, i) => {
    if (!await checkedWrite(API + '/projects/' + p.id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...p, tasks: p.tasks.filter((_, idx) => idx !== i)})})) return false;
    await refreshData();
  };

  const saveClient = async () => {
    if (!newClient.name) return;
    const data={...newClient};
    ['id','companyId','company_id','createdAt','created_at'].forEach(key=>delete data[key]);
    const response=editingItem
      ? await fetch(API + '/clients/' + editingItem.id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)})
      : await fetch(API + '/clients', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});
    if (typeof readApiResult==='function') await readApiResult(response);
    await refreshData();
    setNewClient(createClientForm());
    setEditingItem(null);
    setShowForm(false);
  };

  const deleteClient = async (id) => {
    if ((await confirmAction('Удалить?'))) {
      if (!await checkedWrite(API + '/clients/' + id, {method: 'DELETE'})) return false;
      await refreshData();
    }
  };

  return {
    saveProject,
    editProject,
    projectSiteDraft,
    updateProjectSiteDraft,
    saveProjectSitePublication,
    addTask,
    removeTask,
    saveClient,
    deleteClient,
  };
};
