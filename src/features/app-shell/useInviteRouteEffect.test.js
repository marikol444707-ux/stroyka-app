import {act, renderHook} from '@testing-library/react';
import {useInviteCodeCheckEffect, useInviteRouteEffect} from './useAppShellState';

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

test('a guest opens a CRM invitation once and a refresh leaves no code in the address', () => {
  const setRegCode = jest.fn();
  const setPage = jest.fn();
  window.history.pushState({}, '', '/app?invite=crm42abc');
  const renderRoute = () => renderHook(() => useInviteRouteEffect({setRegCode, setPage}));
  renderRoute().unmount();
  expect(window.location.pathname).toBe('/app');
  expect(window.location.search).toBe('');
  expect(setRegCode).toHaveBeenCalledWith('CRM42ABC');
  expect(setPage).toHaveBeenCalledWith('register');
  renderRoute();
  expect(setRegCode).toHaveBeenCalledTimes(1);
  expect(setPage).toHaveBeenCalledTimes(1);
});

test('switching the invitation clears its old role and cancels the pending lookup', () => {
  jest.useFakeTimers();
  try {
    const checkInviteCode = jest.fn();
    const setRegInviteInfo = jest.fn();
    const view = renderHook(({regCode}) => useInviteCodeCheckEffect({
      checkInviteCode, regCode, setRegInviteInfo,
    }), {initialProps: {regCode: 'FIRST'}});
    act(() => { jest.advanceTimersByTime(401); });
    const signal = checkInviteCode.mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    view.rerender({regCode: 'SECOND'});
    expect(signal.aborted).toBe(true);
    expect(setRegInviteInfo).toHaveBeenLastCalledWith({checking: true});
    view.rerender({regCode: ''});
    act(() => { jest.advanceTimersByTime(401); });
    expect(checkInviteCode).toHaveBeenCalledTimes(1);
    expect(setRegInviteInfo).toHaveBeenLastCalledWith(null);
    view.unmount();
  } finally {
    jest.useRealTimers();
  }
});
