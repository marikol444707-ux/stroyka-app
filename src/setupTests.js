// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';
import { TextEncoder } from 'util';

if (typeof global.TextEncoder === 'undefined') {
  global.TextEncoder = TextEncoder;
}

afterEach(() => {
  // Cabinet navigation persists in the browser, while each test starts fresh.
  const storage = window.localStorage;
  for (const key of Object.keys(storage)) {
    if (key.startsWith('stroyka.platformTab:') || key.startsWith('stroyka.accountingTab:')) storage.removeItem(key);
  }
});
