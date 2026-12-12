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

test('alert and confirm stay on the page until the user closes them', () => {
  installInlineDialogs();
  window.alert('Смета сохранена');
  const alertBox = document.querySelector('[role="alert"]');
  expect(alertBox.textContent).toContain('Смета сохранена');
  alertBox.querySelector('button').click();
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(window.confirm('Удалить строку?')).toBe(false);
  const confirmBox = document.querySelector('[role="alertdialog"]');
  expect(confirmBox.textContent).toContain('Нажмите ещё раз');
  expect(window.confirm('Удалить строку?')).toBe(true);
});
