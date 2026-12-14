import {
  buildComputedNotifications,
  notificationPageForType,
  notificationsForUser,
} from '../../utils/notificationUtils';
import { workflowNotifications } from './workflowNotifications';
import { writePrivateJson } from '../app-shell/privateBrowserStorage';

export const createNotificationActions = ({
  API,
  activePage,
  hiddenWorkPhotoNotifications = [],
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
    const merged = [
      ...workflowNotifications(user, tasks, unexpectedWorksList,interimActs,leads),
      ...prescriptionNotes,
      ...hiddenWorkPhotoNotifications,
      ...pendingMasterReportNotifications,
      ...supplyTasks,
      ...(notifs || []),
    ];
    const seen = new Set();
    return notificationsForUser(merged, user).filter(item => {
      const key = String(item.id ?? item.text ?? '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const toggleNotifications = (e) => {
    e?.stopPropagation?.();
    setShowNotifications((v) => !v);
  };

  const closeNotifications = () => setShowNotifications(false);

  const markMyNotificationsRead = () => {
    const visibleIds = new Set(myNotifications(notifications).map((n) => n.id));
    const updated = notifications.map((n) => (visibleIds.has(n.id) ? { ...n, read: true } : n));
    setNotifications(updated);
    writePrivateJson('notifications', updated);
  };

  const notify = (text, type) => {
    const n = {
      id: Date.now(),
      text,
      type,
      time: new Date().toLocaleString('ru-RU'),
      read: false,
    };
    setNotifications((prev) => {
      const updated = [n, ...prev].slice(0, 50);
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
