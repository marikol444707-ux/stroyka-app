import { confirmAction } from '../../utils/actionDialogs';
import { createUserForm } from '../personnel/personnelInitialForms';
import { passwordTooShort, SHORT_PASSWORD_MESSAGE } from '../auth/passwordPolicy';

export const createUserAccessActions = ({
  API,
  companyContext,
  editingItem,
  newInviteRole,
  newUser,
  refreshData,
  setEditingItem,
  setGeneratedInviteLink,
  setNewUser,
  setAccessMessage,
  setShowForm,
  supplierInviteForm,
  user,
}) => {
  const scopedFetch = async (url, options = {}) => {
    const companyId = companyContext?.selectedCompanyId;
    if (companyContext?.mode !== 'company' || !companyId) {
      throw new Error('Выберите компанию для управления доступом');
    }
    const response = await fetch(url, {
      ...options,
      headers: {
        ...options.headers,
        'X-Company-Id': String(companyId),
        'X-Company-Mode': 'company',
      },
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const error = new Error(typeof body.detail === 'string' ? body.detail : 'Не удалось сохранить изменения');
      if (body.reasonCode) error.inviteFailure = {message:error.message,reasonCode:body.reasonCode,diagnosticId:body.diagnosticId,companyId};
      throw error;
    }
    return response;
  };
  const report = (message) => {
    if (typeof setAccessMessage === 'function') {
      setAccessMessage(message || '');
      return;
    }
    alert(message);
  };
  const guarded = action => async (...args) => {
    try {
      if (typeof setAccessMessage === 'function') setAccessMessage('');
      return await action(...args);
    }
    catch (error) { report(error.message || 'Не удалось сохранить изменения'); }
  };

  const saveUser = async () => {
    const cleanUser = {
      ...newUser,
      name: (newUser.name || '').trim(),
      email: (newUser.email || '').trim().toLowerCase(),
      password: (newUser.password || '').trim(),
    };
    if (!cleanUser.name || !cleanUser.email) return;
    if (!editingItem && ['снабженец', 'кладовщик'].includes(cleanUser.role) && !(cleanUser.assignedProjects || []).filter(Boolean).length && !cleanUser.projectName) {
      alert('Назначьте хотя бы один объект');
      return;
    }
    if (!editingItem && !cleanUser.password) {
      alert('Укажите пароль');
      return;
    }
    if (cleanUser.password && passwordTooShort(cleanUser.password)) {
      alert(SHORT_PASSWORD_MESSAGE);
      return;
    }
    if (editingItem) {
      const res = await scopedFetch(API + '/users/' + editingItem.id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(cleanUser)});
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        alert(e.detail || 'Не удалось сохранить пользователя');
        return;
      }
    } else {
      const res = await scopedFetch(API + '/users', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(cleanUser)});
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        alert(e.detail || 'Не удалось создать пользователя');
        return;
      }

    }
    await refreshData();
    setNewUser(createUserForm());
    setEditingItem(null);
    setShowForm(false);
  };

  const toggleUserActive = async (u, nextActive, reason) => {
    if (!nextActive && u.id === user.id) {
      alert('Нельзя отключить себя!');
      return;
    }
    if (!nextActive && !reason && !(await confirmAction('Отключить доступ пользователю? История останется в системе.'))) return;
    if (nextActive) {
      await scopedFetch(API + '/users/' + u.id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({
        name: u.name,
        email: u.email,
        password: '',
        role: u.role,
        projectId: u.projectId || '',
        projectName: u.projectName || u.project_name || '',
        assignedProjects: u.assignedProjects || u.assigned_projects || [],
        assignedPackages: u.assignedPackages || u.assigned_packages || [],
        active: true,
      })});
    } else {
      await scopedFetch(API + '/users/' + u.id, {method: 'DELETE',
        ...(reason ? {headers:{'Content-Type':'application/json'},body:JSON.stringify({reason})} : {}),
      });
    }
    await refreshData();
  };

  const deleteUser = async (u, reason) => {
    await toggleUserActive(u, false, reason);
  };

  const resetUserTwoFactor = async (u) => {
    if (!u?.id) return;
    const label = `Сбросить 2FA для ${u.name || u.email}? При следующем входе пользователь настроит код заново.`;
    if (!(await confirmAction(label))) return;
    const res = await scopedFetch(API + '/users/' + u.id + '/2fa-reset', {method: 'POST'});
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      alert(data.detail || data.error || 'Не удалось сбросить 2FA');
      return;
    }
    await refreshData();
    alert('2FA сброшена');
  };

  const createInvite = async (scope = {}) => {
    const body = {role: newInviteRole, projectId: scope.projectId || '', assignedPackages: scope.assignedPackages || []};
    if (Array.isArray(scope.projectIds) && scope.projectIds.length) body.projectIds = scope.projectIds;
    await scopedFetch(API + '/invite-codes', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    await refreshData();
  };

  const createSupplierInvite = async (isCurrent = () => true) => {
    const body = {
      role: 'поставщик',
      presetName: supplierInviteForm.presetName || '',
      presetCategory: supplierInviteForm.presetCategory || '',
      supplierId: supplierInviteForm.supplierId,
      expiresInDays: supplierInviteForm.expiresInDays || 14,
      createdBy: user?.name || '',
    };
    const r = await scopedFetch(API + '/invite-codes', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const data = await r.json();
    if (!isCurrent()) return;
    if (data.code) {
      const link = window.location.origin + '/?invite=' + data.code;
      setGeneratedInviteLink({code: data.code, link, presetName: body.presetName, expiresAt: data.expires_at});
      await refreshData();
    } else {
      alert('Не удалось создать ссылку');
    }
  };

  const deleteInvite = async (id) => {
    await scopedFetch(API + '/invite-codes/' + id, {method: 'DELETE'});
    await refreshData();
  };

  return {
    saveUser: guarded(saveUser),
    toggleUserActive: guarded(toggleUserActive),
    deleteUser: guarded(deleteUser),
    resetUserTwoFactor: guarded(resetUserTwoFactor),
    createInvite: guarded(createInvite),
    createSupplierInvite: guarded(async (isCurrent) => {
      try { return await createSupplierInvite(isCurrent); }
      catch (error) {
        if (error.inviteFailure) return {inviteFailure:error.inviteFailure};
        throw error;
      }
    }),
    deleteInvite: guarded(deleteInvite),
  };
};
