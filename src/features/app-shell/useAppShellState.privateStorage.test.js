import { renderHook } from '@testing-library/react';
import { useAuthenticatedAppBootstrapEffect } from './useAppShellState';

beforeEach(() => {
  global.Notification = {
    permission: 'default',
    requestPermission: jest.fn(async () => 'denied'),
  };
});

const props = (user, storageScope) => ({
  API: '/api',
  user,
  storageScope,
  mobileLoadedScopesRef: { current: new Set() },
  mobileApiRequestsRef: { current: new Map() },
  loadMobileInitial: jest.fn(async () => {}),
  setInitialDataLoaded: jest.fn(),
  setActivePage: jest.fn(),
  setCompanyName: jest.fn(),
  setPushEnabled: jest.fn(),
  storageSetters: {
    activityLog: jest.fn(),
    weatherLog: jest.fn(),
    notifications: jest.fn(),
    tbJournal: jest.fn(),
  },
});

afterEach(() => localStorage.clear());

test('a second user on the same browser does not receive the first company local data', () => {
  localStorage.setItem('activityLog', JSON.stringify([{ action: 'Чужая лента', user: 'Директор QA-02' }]));
  localStorage.setItem('companyName', 'QA-02');
  localStorage.setItem('tbJournal', JSON.stringify([{ projectName: 'Чужой инструктаж' }]));
  localStorage.setItem('stroyka.private.v1.2.7.weatherLog', JSON.stringify([{ projectName: 'Склад QA-01' }]));
  localStorage.setItem('stroyka.private.v1.2.7.notifications', JSON.stringify([{ text: 'Только QA-01' }]));
  localStorage.setItem('stroyka.private.v1.6.11.weatherLog', JSON.stringify([{ projectName: 'Склад QA-06' }]));

  const first = props({ id: 7, name: 'Инженер', role: 'главный_инженер' }, { userId: 7, companyId: 2, companyMode: 'company' });
  const { unmount } = renderHook(() => useAuthenticatedAppBootstrapEffect(first));
  expect(first.storageSetters.activityLog).toHaveBeenCalledWith([]);
  expect(first.storageSetters.tbJournal).toHaveBeenCalledWith([]);
  expect(first.storageSetters.weatherLog).toHaveBeenCalledWith([{ projectName: 'Склад QA-01' }]);
  expect(first.storageSetters.notifications).toHaveBeenCalledWith([{ text: 'Только QA-01' }]);
  expect(first.setCompanyName).not.toHaveBeenCalled();
  expect(JSON.stringify(first.storageSetters.weatherLog.mock.calls)).not.toContain('QA-06');
  expect(JSON.stringify(first.storageSetters.activityLog.mock.calls)).not.toContain('QA-02');
  unmount();

  const second = props({ id: 11, name: 'Другой', role: 'директор' }, { userId: 11, companyId: 6, companyMode: 'company' });
  const next = renderHook(() => useAuthenticatedAppBootstrapEffect(second));
  expect(second.storageSetters.weatherLog).toHaveBeenCalledWith([{ projectName: 'Склад QA-06' }]);
  expect(JSON.stringify(second.storageSetters.notifications.mock.calls)).not.toContain('QA-01');
  expect(JSON.stringify(second.storageSetters.tbJournal.mock.calls)).not.toContain('Чужой');
  next.unmount();
});
