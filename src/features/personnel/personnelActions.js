import { checkedWrite } from '../../utils/checkedWrite';
import { emptyStaffForm } from '../../utils/staffUtils';
import {
  createContractForm,
  createInterimActForm,
  createPieceworkForm,
  createStaffDocumentForm,
} from './personnelInitialForms';
import { writePrivateJson } from '../app-shell/privateBrowserStorage';
import {
  findUserForStaff as findUserForStaffRow,
  resolveContractPerformer as resolveContractPerformerRow,
} from '../../utils/performerUtils';
import { formatRub, roundKopecks } from '../../utils/formatMoney';
import { settlementClaimedWorkIds } from '../../utils/actedWorkJournal';
import { confirmAction, promptAction } from '../../utils/actionDialogs';
import { isIsoTimesheetDay } from '../../utils/appRuntimeUtils';
import { businessDate } from '../../utils/moscowTime';

export const canEditTimesheet = (companyContext) => companyContext?.mode !== 'all_companies';

export const createPersonnelActions = ({
  API,
  ROLE_LABELS,
  companyContext,
  businessZone = 'Europe/Moscow',
  contracts,
  editingItem,
  expandedStaffId,
  interimActs,
  masterRatings,
  masterProfiles,
  newAct,
  newContract,
  newPiecework,
  newStaff,
  newStaffDoc,
  notify,
  readApiResult,
  refreshData,
  setEditingItem,
  setExpandedStaffId,
  setNewAct,
  setNewContract,
  setNewPiecework,
  setNewStaff,
  setNewStaffDoc,
  setMasterRatings,
  saveCompanyRecord,
  setSalaryPayments,
  setShowForm,
  setShowStaffDocForm,
  setStaffProfile,
  setStaffProfileLoading,
  setTimesheet,
  projects,
  staff,
  user,
  users,
  workJournal,
}) => {
  const staffAccessRoles = Object.keys(ROLE_LABELS).filter(r => ![
    'заказчик',
    'поставщик',
    'system_owner',
    'platform_admin',
    'platform_support',
    'billing_admin',
    'account_owner',
    'account_admin',
  ].includes(r));
  const staffProjectRequiredRoles = ['прораб','технадзор','стройконтроль','мастер','субподрядчик','бригадир','снабженец','кладовщик'];
  const staffPackageRequiredRoles = ['мастер','субподрядчик','бригадир'];

  const findUserForStaff = (st) => findUserForStaffRow(st, users);
  const linkedAccessForStaff = (row = {}) => {
    if (row.accessUserId) return findUserForStaff(row);
    const emails = [row.emailWork, row.emailPersonal, row.email].map(value => String(value || '').trim().toLowerCase()).filter(Boolean);
    return (users || []).find(account => emails.includes(String(account.email || '').trim().toLowerCase()));
  };

  const linkCurrentUserToStaff = async () => {
    const result = await readApiResult(await fetch(API + '/staff/current-user-link', {
      method: 'POST',
    }));
    await refreshData();
    notify(
      result?.created
        ? 'Основной аккаунт добавлен в персонал'
        : 'Основной аккаунт связан с сотрудником',
      'staff',
    );
    return result;
  };

  const linkExistingUserToStaff = async (staffRow, account) => {
    if (!staffRow?.id || !account?.id) throw new Error('Выберите сотрудника и аккаунт компании');
    const result = await readApiResult(await fetch(API + '/staff/' + staffRow.id + '/link-account', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({userId: Number(account.id)}),
    }));
    await refreshData();
    notify('Аккаунт связан с карточкой сотрудника', 'staff');
    return result;
  };

  const selectExistingUserToStaff = async (staffRow) => {
    const performerRoles = ['мастер', 'субподрядчик', 'бригадир'];
    const candidates = (users || []).filter(account => (
      account?.id && account.active !== false && performerRoles.includes(String(account.role || ''))
    ));
    if (!candidates.length) {
      alert('В выбранной компании нет активных аккаунтов мастеров, бригадиров или субподрядчиков');
      return null;
    }
    return promptAction({
      title: 'Связать аккаунт с карточкой сотрудника',
      message: 'Выберите аккаунт исполнителя по имени/email. Сопоставление выполняется по ID, не по ФИО.',
      submitLabel: 'Связать',
      fields: [{
        name: 'userId',
        label: 'Аккаунт исполнителя',
        required: true,
        options: candidates.map(account => ({
          value: String(account.id),
          label: [account.name || 'Без имени', account.email || 'без email', account.role || ''].filter(Boolean).join(' · '),
        })),
      }],
      onSubmit: async ({userId}) => {
        const account = candidates.find(item => String(item.id) === String(userId));
        if (!account) return 'Выберите аккаунт исполнителя';
        try {
          await linkExistingUserToStaff(staffRow, account);
          return '';
        } catch (error) {
          return error?.message || 'Не удалось связать аккаунт';
        }
      },
    });
  };

  const upsertStaffAccess = async ({staffRow={}, fullName, email, password, role, projectName, assignedProjects=[], assignedPackages=[]}) => {
    const cleanEmail = String(email||'').trim().toLowerCase();
    const cleanPassword = String(password||'').trim();
    if (!cleanEmail || !role) throw new Error('Нужны системная роль и email');
    if (!staffAccessRoles.includes(role)) throw new Error('Недопустимая системная роль: '+role);
    const linked = linkedAccessForStaff(staffRow);
    const emailOwner = (users||[]).find(u=>String(u.email||'').trim().toLowerCase()===cleanEmail);
    if (linked?.id && emailOwner?.id && String(linked.id) !== String(emailOwner.id)) {
      throw new Error('Email уже используется другим сотрудником');
    }
    const existing = linked || emailOwner;
    if (!existing && !cleanPassword) throw new Error('Для нового пользователя нужен пароль');
    if (cleanPassword && cleanPassword.length < 8) throw new Error('Пароль должен быть не короче 8 символов');
    const project = projectName || staffRow.project || existing?.projectName || existing?.project_name || '';
    const projectRow = (projects||[]).find(p=>String(p.name||'')===String(project||''));
    const payload = {
      name: fullName || staffRow.name || existing?.name || cleanEmail,
      email: cleanEmail,
      password: cleanPassword,
      role,
      projectId: existing?.projectId || existing?.project_id || projectRow?.id || '',
      projectName: project,
      assignedProjects: Array.isArray(assignedProjects) ? assignedProjects : [],
      assignedPackages: Array.isArray(assignedPackages) ? assignedPackages : [],
      active: true
    };
    if (!cleanPassword) delete payload.password;
    let accessUser = existing || null;
    if (existing?.id) {
      await readApiResult(await fetch(API+'/users/'+existing.id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}));
      accessUser = {...existing, ...payload};
    } else {
      accessUser = await readApiResult(await fetch(API+'/users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}));
    }
    const ap = Array.isArray(assignedProjects) ? assignedProjects : [];
    const apk = Array.isArray(assignedPackages) ? assignedPackages : [];
    if (accessUser?.id && (ap.length>0 || apk.length>0 || ['прораб','технадзор','стройконтроль','мастер','субподрядчик','бригадир','снабженец','кладовщик'].includes(role))) {
      await readApiResult(await fetch(API+'/users/'+accessUser.id+'/assigned-projects',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({assignedProjects:ap,assignedPackages:apk})}));
    }
    return {accessUser, updatedExisting: !!existing};
  };

  const resolveContractPerformer = (contract={}, preferredProfile=null) => resolveContractPerformerRow({
    contract,
    preferredProfile,
    staffRows: staff,
    users,
    masterProfiles,
  });

  const openStaffProfile = async (s) => {
    if (expandedStaffId === s.id) {
      setExpandedStaffId(null);
      setStaffProfile(null);
      return;
    }
    setExpandedStaffId(s.id);
    setStaffProfileLoading(true);
    try {
      const data = await fetch(API + '/staff/' + s.id + '/profile').then(r => r.json());
      setStaffProfile(data);
    } catch (e) {
      setStaffProfile(null);
    }
    setStaffProfileLoading(false);
  };

  const addStaffDoc = async (staffId) => {
    if (!newStaffDoc.title) return alert('Укажите название документа');
    if (!await checkedWrite(API + '/staff/' + staffId + '/documents', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({...newStaffDoc, createdBy: user?.name || ''}),
    })) return false;
    const data = await fetch(API + '/staff/' + staffId + '/profile').then(r => r.json());
    setStaffProfile(data);
    setNewStaffDoc(createStaffDocumentForm());
    setShowStaffDocForm(false);
  };

  const paySalary = async (row, monthStr) => {
    const net = roundKopecks(row.net);
    if (net < 0 || (net === 0 && !Number(row.toolHold))) {
      alert('Нечего выплачивать (сумма на руки 0)');
      return;
    }
    if (!(await confirmAction('Записать выплату ' + formatRub(net) + ' → ' + row.name + ' за ' + monthStr + '?'))) return;
    if (!row.expectedToolState) { alert('Сначала загрузите и сверьте удержания за инструмент для этого месяца'); return false; }
    let recorded = false;
    try {
      const headers = {'Content-Type': 'application/json', ...(row.companyId ? {'X-Company-Id': String(row.companyId), 'X-Company-Mode':'company'} : {})};
      const response = await fetch(API + '/salary-payments', {
        method: 'POST', headers,
        body: JSON.stringify({staffId: row.id, month: monthStr, amount: net, npdReceipt: row.npdReceipt,
          expectedToolState: row.expectedToolState, toolDeductionAmount: row.toolHold || 0}),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        alert(typeof result.detail === 'string' ? result.detail : 'Выплата не записана'); return false;
      }
      recorded = true;
      const updated = await fetch(API + '/salary-payments', {headers});
      if (!updated.ok) throw Error('Не удалось обновить список выплат');
      const sp = await updated.json();
      if (!Array.isArray(sp)) throw Error('Некорректный список выплат');
      setSalaryPayments(sp);
      alert('💰 Выплата зафиксирована'); return true;
    } catch (error) {
      alert(recorded ? 'Выплата записана, но список не обновился. Обновите данные перед следующим действием.' : 'Ответ о выплате не получен. Проверьте список выплат перед повтором; автоматического повтора нет.');
      return false;
    }
  };

  const ratemaster = (masterId, rating) => {
    const updated = {...masterRatings, [masterId]: rating};
    setMasterRatings(updated);
    writePrivateJson('masterRatings', updated);
  };

  const setSalaryEdit = (month, staffId, field, value, revision) =>
    saveCompanyRecord({kind:field,month,staffId,value,revision});

  const setPayrollExtra = (month, items, revision) =>
    saveCompanyRecord({kind:'extras',month,items,revision});

  const saveStaff = async () => {
    if (!newStaff.name && !newStaff.lastName && !newStaff.firstName) {
      alert('Заполните хотя бы фамилию и имя');
      return;
    }
    const fullName = newStaff.name || [newStaff.lastName, newStaff.firstName, newStaff.middleName].filter(Boolean).join(' ');
    const accessEmail = (newStaff.email || '').trim().toLowerCase();
    const accessPassword = (newStaff.password || '').trim();
    const hasEmail = !!accessEmail;
    const hasPassword = !!accessPassword;
    const hasRole = !!newStaff.systemRole;
    const linkedAccess = linkedAccessForStaff(editingItem || newStaff);
    const emailOwner = (users || []).find(u => String(u.email || '').trim().toLowerCase() === accessEmail);
    if (linkedAccess?.id && emailOwner?.id && String(linkedAccess.id) !== String(emailOwner.id)) {
      alert('Email уже используется другим сотрудником');
      return;
    }
    const existingAccess = linkedAccess || emailOwner;
    if ((hasEmail || hasPassword || hasRole) && !(hasEmail && hasRole && (hasPassword || existingAccess?.id))) {
      alert('Для нового доступа нужны системная роль + email + пароль. Для уже созданного доступа пароль можно оставить пустым.');
      return;
    }
    if (hasRole && !staffAccessRoles.includes(newStaff.systemRole)) {
      alert('Недопустимая системная роль: ' + newStaff.systemRole);
      return;
    }
    if (hasRole && staffProjectRequiredRoles.includes(newStaff.systemRole) && !existingAccess?.id) {
      const assignedProjects = Array.isArray(newStaff.assignedProjects) ? newStaff.assignedProjects.filter(Boolean) : [];
      if (!newStaff.project && assignedProjects.length === 0) {
        alert('Для роли ' + (ROLE_LABELS[newStaff.systemRole] || newStaff.systemRole) + ' нужно назначить объект.');
        return;
      }
    }
    if (hasRole && staffPackageRequiredRoles.includes(newStaff.systemRole)) {
      const assignedPackages = Array.isArray(newStaff.assignedPackages) ? newStaff.assignedPackages.filter(Boolean) : [];
      if (assignedPackages.length === 0) {
        alert('Для мастера, субподрядчика или бригадира нужно выбрать пакет работ/сметы. Так он увидит только свои работы.');
        return;
      }
    }
    const data = {...newStaff, name: fullName, salary: Number(newStaff.salary) || 0, role: newStaff.role || newStaff.systemRole || ''};
    const response = editingItem
      ? await readApiResult(await fetch(API + '/staff/' + editingItem.id, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)}))
      : await readApiResult(await fetch(API + '/staff', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)}));
    if (response?.access?.action === 'password_updated') alert('Сотрудник сохранён. Пароль и доступ обновлены: ' + response.access.email);
    else if (response?.access?.action === 'updated') alert('Сотрудник сохранён. Доступ обновлён: ' + response.access.email);
    else if (response?.access?.action === 'created') alert('Сотрудник сохранён. Доступ выдан: ' + response.access.email);
    await refreshData();
    setNewStaff(emptyStaffForm());
    setEditingItem(null);
    setShowForm(false);
  };

  const resetStaffAccessPassword = async (accessUser, staffRow) => {
    await promptAction({
      title: 'Новый пароль',
      message: 'Новый пароль для ' + (accessUser.email || staffRow.name),
      submitLabel: 'Сохранить пароль',
      fields: [{ name: 'password', label: 'Пароль', type: 'password', required: true, autoComplete: 'new-password' }],
      onSubmit: async ({ password }) => {
        const cleanPassword = String(password || '').trim();
        if (!cleanPassword) return 'Введите пароль';
        try {
          await upsertStaffAccess({
            staffRow,
            fullName: accessUser.name || staffRow.name,
            email: accessUser.email,
            password: cleanPassword,
            role: accessUser.role || 'мастер',
            projectName: accessUser.projectName || accessUser.project_name || staffRow.project || '',
            assignedProjects: accessUser.assignedProjects || accessUser.assigned_projects || [],
            assignedPackages: accessUser.assignedPackages || accessUser.assigned_packages || [],
          });
          await refreshData();
          alert('Пароль обновлён: ' + (accessUser.email || staffRow.name));
          return '';
        } catch (e) {
          return 'Не удалось обновить пароль: ' + (e.message || e);
        }
      },
    });
  };

  const createStaffAccessFromPrompt = async (staffRow) => {
    await promptAction({
      title: 'Доступ сотрудника',
      submitLabel: 'Выдать доступ',
      fields: [
        { name: 'email', label: 'Email для входа', type: 'email', required: true, autoComplete: 'off' },
        { name: 'password', label: 'Пароль', type: 'password', required: true, autoComplete: 'new-password' },
        { name: 'role', label: 'Системная роль', defaultValue: 'мастер', required: true },
      ],
      onSubmit: async ({ email, password, role }) => {
        const cleanEmail = String(email || '').trim().toLowerCase();
        const cleanPassword = String(password || '').trim();
        const cleanRole = String(role || '').trim();
        if (!staffAccessRoles.includes(cleanRole)) {
          return 'Недопустимая роль. Используйте одну из: ' + staffAccessRoles.join(', ');
        }
        const assignedProjects = Array.isArray(staffRow.assignedProjects) ? staffRow.assignedProjects : [];
        const assignedPackages = Array.isArray(staffRow.assignedPackages) ? staffRow.assignedPackages : [];
        if (['прораб', 'главный_инженер', 'технадзор', 'стройконтроль', 'мастер', 'субподрядчик', 'бригадир', 'снабженец', 'кладовщик'].includes(cleanRole) && !staffRow.project && assignedProjects.length === 0) {
          return 'Сначала откройте сотрудника через карандаш и назначьте объект. Без объекта доступ не выдаётся.';
        }
        if (['мастер', 'субподрядчик', 'бригадир'].includes(cleanRole) && assignedPackages.length === 0) {
          return 'Сначала откройте сотрудника через карандаш и выберите разделы сметы/виды работ. Без разделов мастер или субподрядчик увидит лишнее.';
        }
        try {
          const result = await upsertStaffAccess({
            staffRow,
            fullName: staffRow.name,
            email: cleanEmail,
            password: cleanPassword,
            role: cleanRole,
            projectName: staffRow.project || '',
            assignedProjects,
            assignedPackages,
          });
          await refreshData();
          alert(result.updatedExisting ? 'Доступ обновлён: ' + cleanEmail : 'Доступ выдан: ' + cleanEmail);
          return '';
        } catch (e) {
          return 'Не удалось выдать доступ: ' + (e.message || e);
        }
      },
    });
  };

  const deleteStaff = async (id) => {
    await readApiResult(await fetch(API + '/staff/' + id, {method: 'DELETE'}));
    await refreshData();
  };

  const disableStaffLogin = async (id) => {
    await readApiResult(await fetch(API + '/staff/' + id + '/disable-login', {method: 'POST'}));
    await refreshData();
  };

  const restoreStaff = async (id) => {
    await readApiResult(await fetch(API + '/staff/' + id + '/restore', {method: 'POST'}));
    await refreshData();
  };

  const addPiecework = async () => {
    if (!newPiecework.staffId || !newPiecework.description || !newPiecework.quantity || !newPiecework.pricePerUnit) return;
    if (!await checkedWrite(API + '/piecework', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({...newPiecework, total: Number(newPiecework.quantity) * Number(newPiecework.pricePerUnit), date: new Date().toISOString().split('T')[0]}),
    })) return false;
    await refreshData();
    setNewPiecework(createPieceworkForm());
  };

  const deletePiecework = async (id) => {
    if (!(await confirmAction('Удалить?'))) return;
    if (!await checkedWrite(API + '/piecework/' + id, {method: 'DELETE'})) return false;
    await refreshData();
  };

  const deleteContract = async (id) => {
    if (!(await confirmAction('Удалить?'))) return;
    if (!await checkedWrite(API + '/contracts/' + id, {method: 'DELETE'})) return false;
    await refreshData();
  };

  const deleteInterimAct = async (id) => {
    if (!(await confirmAction('Удалить?'))) return;
    if (!await checkedWrite(API + '/interim-acts/' + id, {method: 'DELETE'})) return false;
    await refreshData();
  };

  const toggleDay = async (staffId, day) => {
    if (!canEditTimesheet(companyContext)) {
      notify?.('Чтобы отметить день, выберите одну компанию', 'staff');
      return;
    }
    if (!isIsoTimesheetDay(day)) {
      notify?.('День табеля должен быть датой выбранного месяца', 'staff');
      return;
    }
    try {
      const response = await fetch(API + '/timesheet', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({staffId, day}),
      });
      if (typeof readApiResult === 'function') {
        await readApiResult(response);
      } else if (!response?.ok) {
        throw new Error('Не удалось изменить табель');
      }
      setTimesheet(prev => ({...(prev || {}), [staffId + '-' + day]: !prev?.[staffId + '-' + day]}));
    } catch (error) {
      notify?.(error?.message || 'Не удалось изменить табель', 'staff');
    }
  };

  const createContract = async () => {
    if (!newContract.masterId || !newContract.contractNumber || !newContract.project) return;
    const performer = resolveContractPerformer(newContract);
    const payload = {
      ...newContract,
      masterId: Number(newContract.masterId),
      masterName: performer.fullName || newContract.masterName,
      contractType: newContract.contractType || performer.contractType || 'ГПХ',
    };
    if (!await checkedWrite(API + '/contracts', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)})) return false;
    await refreshData();
    setNewContract(createContractForm());
    setShowForm(false);
  };

  const createInterimAct = async () => {
    const allPeriod = Boolean(newAct.allPeriod);
    if (!newAct.masterId || !newAct.project || (!allPeriod && (!newAct.periodStart || !newAct.periodEnd))) return;
    const workDate = work => {
      const journalDay = businessDate(work?.date || work?.workDate, businessZone);
      const rawConfirmed = String(work?.confirmedAt ?? work?.confirmed_at ?? '').trim();
      const hasTimestamp = /^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ]\d{2}:\d{2}/.test(rawConfirmed);
      if (!hasTimestamp) return journalDay || businessDate(rawConfirmed, businessZone);
      const confirmedDay = businessDate(rawConfirmed, businessZone);
      if (!confirmedDay) return journalDay;
      if (!journalDay) return confirmedDay;
      const diffDays = Math.abs(
        Date.parse(confirmedDay + 'T00:00:00Z') - Date.parse(journalDay + 'T00:00:00Z')
      ) / 86400000;
      return diffDays <= 1 ? confirmedDay : journalDay;
    };
    const inActPeriod = work => {
      const day = workDate(work);
      return Boolean(day && day >= newAct.periodStart && day <= newAct.periodEnd);
    };
    const selectedPackage = String(newAct.workPackage || '').trim();
    const alreadyActedWorkIds = settlementClaimedWorkIds(interimActs);
    const workAmount = (work) => Number(work.executionTotal ?? work.execution_total ?? work.total ?? 0);
    const selectedStaff = (staff || []).find(row => Number(row.id) === Number(newAct.masterId));
    const selectedAccess = selectedStaff ? findUserForStaff(selectedStaff) : null;
    const matchesSelectedPerformer = work => {
      const rowStaffId = work.masterStaffId ?? work.master_staff_id;
      if (rowStaffId !== null && rowStaffId !== undefined && rowStaffId !== '') {
        return Number(rowStaffId) === Number(newAct.masterId);
      }
      const rowUserId = work.masterId ?? work.master_id;
      if (selectedAccess?.id && rowUserId !== null && rowUserId !== undefined
          && Number(rowUserId) === Number(selectedAccess.id)) {
        return true;
      }
      // Do not attribute a journal entry to a staff card by display name.
      // Names can be reordered, duplicated, or changed; only the explicit
      // staff id or the company-scoped account link is authoritative.
      return false;
    };
    const hasUnlinkedAccountWork = workJournal.some(work => {
      const rowStaffId = work.masterStaffId ?? work.master_staff_id;
      const rowUserId = work.masterId ?? work.master_id;
      return (rowStaffId === null || rowStaffId === undefined || rowStaffId === '')
        && rowUserId !== null && rowUserId !== undefined && rowUserId !== ''
        && work.project === newAct.project
        && work.status === 'Подтверждено'
        && (allPeriod || inActPeriod(work))
        && workAmount(work) > 0
        && !alreadyActedWorkIds.has(Number(work.id))
        && (!selectedPackage || String(work.workPackage || work.work_package || 'Основная').trim() === selectedPackage);
    });
    const missingStaffLinkMessage = 'Не удалось создать акт: аккаунт исполнителя не связан с карточкой сотрудника. Сначала свяжите его через «Люди → Сотрудники», затем повторите создание акта.';
    const mw = workJournal.filter(j => (
      matchesSelectedPerformer(j)
      && j.project === newAct.project
      && j.status === 'Подтверждено'
      && (allPeriod || inActPeriod(j))
      && workAmount(j) > 0
      && !alreadyActedWorkIds.has(Number(j.id))
      && (!selectedPackage || String(j.workPackage || j.work_package || 'Основная').trim() === selectedPackage)
    ));
    const workDates = mw.map(workDate).filter(Boolean).sort();
    const periodStart = allPeriod ? workDates[0] : newAct.periodStart;
    const periodEnd = allPeriod ? workDates[workDates.length - 1] : newAct.periodEnd;
    if (!periodStart || !periodEnd) {
      alert(!selectedAccess && hasUnlinkedAccountWork ? missingStaffLinkMessage : 'Нет подтверждённых работ без акта для выбранного подрядчика');
      return;
    }
    const contract = contracts.find(c => c.masterId === Number(newAct.masterId) && c.project === newAct.project);
    const groupsRaw = selectedPackage
      ? [[selectedPackage, mw]]
      : Object.entries(mw.reduce((acc, work) => {
        const pkg = String(work.workPackage || work.work_package || 'Основная').trim() || 'Основная';
        if (!acc[pkg]) acc[pkg] = [];
        acc[pkg].push(work);
        return acc;
      }, {}));
    const groups = groupsRaw.filter(([, works]) => works.length > 0);
    if (!groups.length) {
      alert(!selectedAccess && hasUnlinkedAccountWork ? missingStaffLinkMessage : 'Нет подтверждённых работ без акта за выбранный период');
      return;
    }
    let createdCount = 0;
    for (const [packageName, works] of groups) {
      const total = works.reduce((s, w) => s + workAmount(w), 0);
      const workJournalIds = works.map(w => w.id).filter(Boolean);
      if (!workJournalIds.length || total <= 0) continue;
      const { allPeriod: _allPeriod, ...actPayload } = newAct;
      const res = await fetch(API + '/interim-acts', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...actPayload, workPackage: packageName, periodStart, periodEnd, masterId: Number(newAct.masterId), contractId: contract ? contract.id : null, totalAmount: total, paidAmount: 0, workJournalIds}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.detail || data.error) {
        alert('Не удалось создать акт по разделу ' + packageName + ': ' + (data.detail || data.error || 'акт не создан'));
        return;
      }
      createdCount += 1;
    }
    if (!createdCount) {
      alert('Нет работ с суммой для акта');
      return;
    }
    notify('Акт подрядчику создан: ' + newAct.masterName + ' · ' + periodStart + ' — ' + periodEnd + (createdCount > 1 ? ' · разделов ' + createdCount : ''), 'act');
    // Creating from the personnel screen must invalidate the accounting scope too;
    // otherwise the new interim act only appears after a full page reload.
    await refreshData('accounting', {afterWrite: true});
    setNewAct(createInterimActForm());
    setShowForm(false);
  };

  const reportStaffError = action => async (...args) => {
    try { return await action(...args); }
    catch (error) { alert('Не удалось сохранить изменения: ' + (error.message || error)); }
  };

  return {
    addPiecework,
    addStaffDoc,
    createContract,
    createInterimAct,
    createStaffAccessFromPrompt,
    deleteContract,
    deleteInterimAct,
    deletePiecework,
    deleteStaff: reportStaffError(deleteStaff),
    disableStaffLogin: reportStaffError(disableStaffLogin),
    restoreStaff: reportStaffError(restoreStaff),
    findUserForStaff,
    linkCurrentUserToStaff,
    linkExistingUserToStaff: reportStaffError(linkExistingUserToStaff),
    selectExistingUserToStaff,
    openStaffProfile,
    paySalary,
    ratemaster,
    resetStaffAccessPassword,
    resolveContractPerformer,
    saveStaff: reportStaffError(saveStaff),
    setPayrollExtra,
    setSalaryEdit,
    toggleDay,
  };
};
