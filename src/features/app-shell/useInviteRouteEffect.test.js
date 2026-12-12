import {renderHook} from '@testing-library/react';
import {useInviteRouteEffect} from './useAppShellState';

test('a signed-in supplier keeps an invite link for the cabinet instead of registration', () => {
  localStorage.setItem('user', JSON.stringify({id: 3, role: 'поставщик', name: 'Эверест'}));
  window.history.pushState({}, '', '/?invite=abc123');
  const setRegCode = jest.fn();
  const setPage = jest.fn();
  renderHook(() => useInviteRouteEffect({setRegCode, setPage}));
  expect(sessionStorage.getItem('stroyka.supplierInviteCode')).toBe('ABC123');
  expect(setPage).not.toHaveBeenCalled();
  expect(window.location.search).toBe('');
  localStorage.clear();
  sessionStorage.clear();
});
