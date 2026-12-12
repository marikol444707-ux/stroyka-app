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

test('alert and confirm stay on the page instead of a browser popup', () => {
  installInlineDialogs();
  window.alert('Смета сохранена');
  expect(document.querySelector('[role="alert"]').textContent).toBe('Смета сохранена');
  expect(window.confirm('Удалить строку?')).toBe(false);
  expect(document.querySelector('[role="alertdialog"]').textContent).toContain('Нажмите ещё раз');
  expect(window.confirm('Удалить строку?')).toBe(true);
});
