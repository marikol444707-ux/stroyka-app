import {
  buildComputedNotifications,
  isReadReceipt,
  markNotificationsRead,
  notificationPageForType,
  notificationsForUser,
} from '../../utils/notificationUtils';
import { workflowNotifications } from './workflowNotifications';
import { writePrivateJson } from '../app-shell/privateBrowserStorage';

export const createNotificationActions = ({
  API,
  activePage,
  hiddenWorkPhotoNotifications = [],
  reviewAlerts = [],
  pendingMasterReportNotifications = [],
  supplyTasks = [],
  tasks = [], interimActs=[], leads=[],
  unexpectedWorksList = [],
  loadAuditLog,
  notifications,
  prescriptionsList = [],
  projects = [],
  pushEnabled,
  sendPushNotification,
  setNotifications,
  setShowNotifications,
  user,
}) => {
  const getNotifPage = (type) => notificationPageForType(type);

  const myNotifications = (notifs) => {
    const prescriptionNotes = buildComputedNotifications({
      user,
      prescriptionsList,
      projects,
    }).filter(item => item.type === 'prescription');
    const read = new Set((notifs || []).filter(isReadReceipt).map(row => row.id));
    const merged = [
      ...workflowNotifications(user, tasks, unexpectedWorksList,interimActs,leads),
      ...reviewAlerts,
      ...prescriptionNotes,
      ...hiddenWorkPhotoNotifications,
      ...pendingMasterReportNotifications,
      ...supplyTasks,
      ...(notifs || []).filter(row => !isReadReceipt(row)),
    ];
    const seen = new Set();
    return notificationsForUser(merged, user).filter(item => {
      const key = String(item.id ?? item.text ?? '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(row => read.has(row.id) ? {...row, read: true} : row);
  };

  const toggleNotifications = (e) => {
    e?.stopPropagation?.();
    setShowNotifications((v) => !v);
  };

  const closeNotifications = () => setShowNotifications(false);

  const markMyNotificationsRead = () => {
    const updated = markNotificationsRead(notifications, myNotifications(notifications));
    setNotifications(updated);
    writePrivateJson('notifications', updated);
  };

  const notify = (text, type, extra = {}) => {
    const n = {
      id: extra.id || Date.now(),
      text,
      type,
      time: new Date().toLocaleString('ru-RU'),
      read: false,
      companyId: extra.companyId || user?.companyId,
      ...extra,
    };
    setNotifications((prev) => {
      if (prev.some(row => String(row.id) === String(n.id))) return prev;
      const updated = [
        ...[n, ...prev.filter(row => !isReadReceipt(row))].slice(0, 50),
        ...prev.filter(isReadReceipt),
      ];
      writePrivateJson('notifications', updated);
      return updated;
    });
    if (pushEnabled) sendPushNotification('СтройКа', text);
  };

  const addActivity = (action) => {
    try {
      if (user) {
        fetch(API + '/audit-log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, entityType: 'ui', description: action }),
        })
          .then((res) => {
            if (res.ok && (activePage === 'activitylog' || activePage === 'dashboard')) loadAuditLog();
          })
          .catch(() => {});
      }
    } catch {}
  };

  return {
    addActivity,
    closeNotifications,
    getNotifPage,
    markMyNotificationsRead,
    myNotifications,
    notify,
    toggleNotifications,
  };
};
