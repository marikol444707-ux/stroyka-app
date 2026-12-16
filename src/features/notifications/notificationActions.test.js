import {act} from '@testing-library/react';
import {createNotificationActions} from './notificationActions';

afterEach(() => localStorage.clear());


describe('notification actions', () => {
  it('includes persistent hidden-work photo warnings in the worker bell', () => {
    const actions = createNotificationActions({
      hiddenWorkPhotoNotifications: [{
        id: 'hidden-work-photo:journal:88',
        type: 'work',
        text: 'Фото обязательно',
        recipientUserId: 12,
        read: false,
      }],
      notifications: [],
      user: {id: 12, name: 'Иванов', role: 'субподрядчик'},
    });

    expect(actions.myNotifications([]).map(item => item.id)).toEqual([
      'hidden-work-photo:journal:88',
    ]);
  });

  it('puts a new prescription into the foreman bell', () => {
    const actions = createNotificationActions({
      notifications: [],
      prescriptionsList: [{ id: 4, projectName: 'Общее', status: 'Открыто', violation: 'Нет ограждения' }],
      projects: [{ name: 'Общее', responsible: 'Пётр' }],
      user: { id: 8, role: 'прораб', name: 'Пётр', assignedProjects: ['Общее'] },
    });
    expect(actions.myNotifications([]).map(item => item.text)).toEqual(['Общее: Нет ограждения']);
  });

  it('records a notification for this user only and does not keep a shared activity feed', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 4, role: 'директор', email: 'director@example.test', name: 'Директор' }));
    localStorage.setItem('stroyka.companyContext.v1.4', JSON.stringify({ mode: 'company', companyId: 9 }));
    localStorage.setItem('activityLog', JSON.stringify([{ action: 'Старая лента', user: 'Чужой' }]));
    const loadAuditLog = jest.fn();
    window.fetch = jest.fn().mockResolvedValue({ ok: true });
    const actions = createNotificationActions({
      API: '',
      activePage: 'dashboard',
      loadAuditLog,
      notifications: [],
      setNotifications: (update) => update([]),
      user: { id: 4, name: 'Директор', role: 'директор' },
    });
    actions.notify('Только эта компания', 'info');
    actions.addActivity('Открыл главную');
    expect(localStorage.getItem('activityLog')).toContain('Старая лента');
    expect(localStorage.getItem('notifications')).toBeNull();
    expect(localStorage.getItem('stroyka.private.v1.9.4.notifications')).toContain('Только эта компания');
    expect(window.fetch).toHaveBeenCalledWith('/audit-log', expect.objectContaining({ method: 'POST' }));
    await act(async () => { await Promise.resolve(); });
    expect(loadAuditLog).toHaveBeenCalled();
  });
});

it('remembers only the exact read decision and drops it when the request is no longer visible', () => {
  const user = {id: 17, companyId: 4, role: 'прораб'};
  const task = {id: 'supply-decision:4:17:89:Утверждена', recipientUserId: 17, type: 'supply',
    supplyRequestId: 89, supplyDecision: true, text: 'Учебный объект', read: false};
  const setNotifications = jest.fn();
  const actions = createNotificationActions({user, notifications: [], setNotifications, supplyTasks: [task]});
  expect(actions.myNotifications([])).toEqual([task]);
  actions.markMyNotificationsRead();
  const receipts = setNotifications.mock.calls[0][0];
  expect(receipts).toEqual([{id: task.id, supplyDecisionRead: true, read: true}]);
  expect(actions.myNotifications(receipts)).toEqual([{...task, read: true}]);
  expect(createNotificationActions({user, supplyTasks: []}).myNotifications(receipts)).toEqual([]);
  const next = {...task, id: 'supply-decision:4:17:89:КП запрошены', text: 'КП запрошены'};
  expect(createNotificationActions({user, supplyTasks: [next]}).myNotifications(receipts)).toEqual([next]);
});
