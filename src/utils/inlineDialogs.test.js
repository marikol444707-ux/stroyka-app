import { installInlineDialogs, showInlineStatus } from './inlineDialogs';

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

test('confirmed status and saved-but-not-refreshed warning are explicit, not guessed from text', () => {
  installInlineDialogs();
  showInlineStatus('Работы выданы: Бригада Не Ошибка');
  const success = document.querySelector('[role="status"]');
  expect(success).toHaveTextContent('Работы выданы');
  expect(success.style.backgroundColor).toBe('rgb(22, 101, 52)');
  showInlineStatus('Работы выданы. Список не обновился.', {warning:true});
  const warning = document.querySelectorAll('[role="status"]')[1];
  expect(warning).toHaveTextContent('Список не обновился');
  expect(warning.style.backgroundColor).toBe('rgb(146, 64, 14)');
  expect(document.querySelector('[role="alert"]')).toBeNull();
});
