import { installInlineDialogs } from './inlineDialogs';

let nativeAlert;
let nativeConfirm;

beforeEach(() => {
  nativeAlert = window.alert;
  nativeConfirm = window.confirm;
});

afterEach(() => {
  window.alert = nativeAlert;
  window.confirm = nativeConfirm;
  delete window.__stroykaInlineDialogs;
  document.querySelector('[data-stroyka-inline-dialog]')?.remove();
});

test('positive and failed operations are visually and semantically distinct', () => {
  installInlineDialogs();
  window.alert('Смета сохранена');
  window.alert('Не удалось сохранить смету');
  const success = document.querySelector('[role="status"]');
  const error = document.querySelector('[role="alert"]');
  expect(success.textContent).toContain('Смета сохранена');
  expect(error.textContent).toContain('Не удалось');
  expect(success.style.backgroundColor).not.toBe(error.style.backgroundColor);
  expect(window.confirm).toBe(nativeConfirm);
  error.querySelector('button').click();
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

test('notices expire after five seconds', () => {
  jest.useFakeTimers();
  try {
    installInlineDialogs();
    window.alert('Сохранено');
    const host=document.querySelector('[data-stroyka-inline-dialog]');
    expect(host.style.pointerEvents).toBe('none');
    expect(host.style.bottom).not.toBe('16px');
    jest.advanceTimersByTime(5000);
    expect(document.querySelector('[data-stroyka-inline-dialog]')).toBeNull();
  } finally { jest.useRealTimers(); }
});
