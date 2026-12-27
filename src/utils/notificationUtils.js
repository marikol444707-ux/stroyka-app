import { accountableBalance, formatRub } from './formatMoney';
import { customerRemark } from '../features/customer-cabinet/projectSelection';

const NOTIFICATION_PAGE_BY_TYPE = {
  maxReview: 'settings',
  work: 'projects',
  material: 'warehouse',
  stock: 'warehouse',
  supply: 'supply',
  supplyinv: 'supply',
  delivery: 'supply',
  invoice: 'accounting',
  act: 'accounting',
  contract: 'accounting',
  assignment: 'assignments',
  unexpected: 'projects',
  prescription: 'projects',
  project: 'projects',
  documentRework: 'projects',
  crm: 'crm',
};

export const notificationPageForType = (type) => NOTIFICATION_PAGE_BY_TYPE[type] || 'dashboard';

// The feed is rebuilt from authorized data. Persist only event IDs in the
// existing per-user, per-company store, never copies of the server messages.
export const isReadReceipt = row => Boolean(row.eventRead || row.supplyDecisionRead);

export const markNotificationsRead = (stored, visible) => {
  const ids = new Set(visible.map(row => row.id));
  const seen = new Set(stored.map(row => row.id));
  const receipts = [];
  for (const row of visible) {
    if (!row.id || seen.has(row.id) || (!row.supplyDecision && !row.recipientUserId)) continue;
    seen.add(row.id);
    receipts.push(row.supplyDecision
      ? {id: row.id, supplyDecisionRead: true, read: true}
      : {id: row.id, eventRead: true, read: true});
  }
  const history = stored.filter(isReadReceipt);
  const messages = stored.filter(row => !isReadReceipt(row));
  return [
    ...receipts, ...history.slice(0, Math.max(0, 1000 - receipts.length)),
    ...messages.map(row => ids.has(row.id) ? {...row, read: true} : row),
  ];
};

export const notificationsForUser = (notifications = [], user = null) => {
  const rows = notifications || [];
  if (!user) return rows;
  const addressedRows = rows.filter(item => {
    if (item.recipientUserId !== undefined && item.recipientUserId !== null) {
      return String(item.recipientUserId) === String(user.id);
    }
    if (item.recipientName) {
      return String(item.recipientName).trim().toLowerCase() === String(user.name || '').trim().toLowerCase();
    }
    return true;
  });
  if (['директор', 'зам_директора'].includes(user.role)) return addressedRows;
  if (user.role === 'прораб') return addressedRows.filter(item => (item.type === 'documentRework' && item.recipientUserId != null) || ['assignment', 'work', 'material', 'unexpected', 'prescription', 'supply', 'delivery'].includes(item.type));
  if (['мастер', 'субподрядчик', 'бригадир'].includes(user.role)) {
    return addressedRows.filter(item => (
      item.recipientUserId !== undefined
      || item.recipientName
      || (item.text && item.text.includes(user.name))
    ));
  }
  if (user.role === 'бухгалтер') return addressedRows.filter(item => ['assignment', 'invoice', 'act', 'contract', 'pay', 'expreport', 'ownexp', 'supplyinv'].includes(item.type));
  if (['кладовщик', 'снабженец'].includes(user.role)) return addressedRows.filter(item => ['assignment', 'stock', 'supply', 'delivery', 'supplyinv'].includes(item.type));
  return addressedRows;
};

export const buildComputedNotifications = ({
  user,
  expenseReports = [],
  ownExpenses = [],
  supplierInvoices = [],
  unexpectedWorksList = [],
  hiddenActs = [],
  prescriptionsList = [],
  cabinetProject,
  projects = [],
  accountablePayments = [],
  today = new Date().toISOString().split('T')[0],
} = {}) => {
  if (!user) return [];
  const out = [];
  (hiddenActs || []).filter(act => act.internalReview?.nextRole === user.role && user.role).forEach(act => {
    out.push({type: 'aosr', title: user.role === 'прораб' ? 'Вернули АОСР на доработку' : 'АОСР ждёт согласования',
      text: [act.projectName, act.actNumber, act.workName].filter(Boolean).join(' · '), icon: '📋', color: '#f97316'});
  });

  if (user.role === 'бухгалтер' || user.role === 'директор' || user.role === 'зам_директора') {
    (expenseReports || []).filter(report => report.status === 'На утверждении' || report.status === 'Подано' || !report.status).slice(0, 5).forEach(report => {
      out.push({
        type: 'expreport',
        title: 'Авансовый отчёт на утверждение',
        text: (report.employeeName || '—') + ' · ' + formatRub(Number(report.totalAmount || 0)),
        icon: '💼',
        color: '#f59e0b',
      });
    });

    (ownExpenses || []).filter(expense => expense.status === 'Ожидает').slice(0, 5).forEach(expense => {
      out.push({
        type: 'ownexp',
        title: 'Возмещение «Мои траты»',
        text: (expense.employeeName || '—') + ' · ' + expense.description + ' · ' + formatRub(Number(expense.amount || 0)),
        icon: '💸',
        color: '#3b82f6',
      });
    });

    (supplierInvoices || []).filter(invoice => (
      invoice.status === 'На утверждении'
      || invoice.status === 'Утверждён'
      || invoice.status === 'Частично оплачен'
      || !invoice.status
    )).slice(0, 5).forEach(invoice => {
      const amount = Number(invoice.amount || invoice.totalAmount || 0);
      out.push({
        type: 'supplyinv',
        title: invoice.status === 'На утверждении' ? 'Счёт поставщика на утверждение' : 'Счёт поставщика к оплате',
        text: (invoice.supplierName || '—') + ' · ' + formatRub(amount),
        target: 'supply',
        icon: '📥',
        color: '#8b5cf6',
      });
    });
  }

  if (user.role === 'снабженец' || user.role === 'кладовщик') {
    (supplierInvoices || []).filter(invoice => invoice.status === 'На утверждении' || !invoice.status).slice(0, 5).forEach(invoice => {
      const amount = Number(invoice.amount || invoice.totalAmount || 0);
      out.push({
        type: 'supplyinv',
        title: 'Новый счёт от поставщика',
        text: (invoice.supplierName || '—') + (user.role === 'кладовщик' ? '' : ' · ' + formatRub(amount)) + ' — ждёт утверждения бухгалтером',
        target: 'supply',
        icon: '📥',
        color: '#8b5cf6',
      });
    });
  }

  if (user.role === 'заказчик') {
    (unexpectedWorksList || [])
      .filter(item => item.projectName === (user.project_name || user.projectName) && item.status === 'Ожидает согласования')
      .forEach(item => {
        out.push({
          type: 'unx',
          title: 'Изменение к смете на согласование',
          text: (item.changeType || 'Работа вне сметы') + ' · ' + item.description + ' · ' +formatRub((item.total || 0)),
          icon: '🆕',
          color: '#fbbf24',
        });
      });
    (hiddenActs || []).filter(act => act.projectName === (user.project_name || user.projectName) && !act.signedCustomer).forEach(act => {
      out.push({ type: 'aosr', title: 'АОСР ждёт моей подписи', text: act.actNumber + ' · ' + act.workName, icon: '🔒', color: '#f97316' });
    });
  }

  if (user.role === 'технадзор') {
    (hiddenActs || []).filter(act => act.projectName === (user.project_name || user.projectName) && !act.signedSupervisor && (!act.internalReview || act.internalReview.complete)).forEach(act => {
      out.push({ type: 'aosr', title: 'АОСР ждёт моей подписи', text: act.actNumber + ' · ' + act.workName, icon: '🔒', color: '#f97316' });
    });
  }

  const assigned = user.assignedProjects || user.assigned_projects || [];
  const names = new Set((Array.isArray(assigned) ? assigned : []).map(name => String(name || '').trim()).filter(Boolean));
  const sameName = (left, right) => String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase();
  (prescriptionsList || [])
    .filter(prescription => prescription.status === 'Открыто' || prescription.status === 'На проверке')
    .filter(prescription => {
      const projectName = String(prescription.projectName || '').trim();
      const project = (projects || []).find(item => (
        projectName && String(item?.name || '').trim() === projectName
      ));
      if (prescription.companyId && user.companyId && Number(prescription.companyId) !== Number(user.companyId)) return false;
      // Customer remarks have an author, but the API leaves responsible empty.
      if (user.role === 'заказчик' && cabinetProject && prescription.status === 'На проверке') {
        return customerRemark(prescription, cabinetProject, user);
      }
      if (user.role === 'директор' && prescription.issuedByRole === 'Заказчик') return true;
      const named = Boolean(user.name) && (sameName(prescription.responsible, user.name) || sameName(project?.responsible || project?.foreman, user.name));
      const onObject = !names.size || names.has(projectName);
      if (user.role === 'прораб') return onObject || named;
      return named;
    })
    .forEach(prescription => {
        out.push({
          id: ['prescription', prescription.companyId || user.companyId, prescription.id, prescription.status, prescription.updatedAt].join(':'),
          type: 'prescription',
          ...(cabinetProject && user.role === 'заказчик' ? { prescriptionId: prescription.id } : {}),
          recipientUserId: user.id,
          title: 'Предписание по объекту',
          text: (prescription.projectName ? prescription.projectName + ': ' : '') + (prescription.violation || prescription.description || '').slice(0, 120),
          icon: '⚠️',
          color: '#ef4444',
          read: false,
        });
      });

  (accountablePayments || [])
    .filter(payment => payment.givenTo === user.name && payment.paymentKind !== 'salary_advance' && accountableBalance(payment) > 0)
    .forEach(payment => {
      const remaining = accountableBalance(payment);
      out.push({
        type: 'accreport',
        title: 'Отчитайся за подотчёт',
        text: 'Осталось отчитаться: ' + formatRub(remaining) + ' · ' + (payment.projectName || '') + (payment.purpose ? ' · ' + payment.purpose : ''),
        icon: '💵',
        color: '#f59e0b',
        accountableId: payment.id,
      });
    });

  return out;
};
