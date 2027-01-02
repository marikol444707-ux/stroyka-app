import { forgetProfileLater, profileLaterRemembered, rememberProfileLater } from './profileLater';

const memory = () => {
  const data = new Map();
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  };
};

test('later choice is stored per user and cleared after the profile is saved', () => {
  const storage = memory();
  expect(profileLaterRemembered(7, storage)).toBe(false);
  rememberProfileLater(7, storage);
  expect(profileLaterRemembered(7, storage)).toBe(true);
  expect(profileLaterRemembered(8, storage)).toBe(false);
  forgetProfileLater(7, storage);
  expect(profileLaterRemembered(7, storage)).toBe(false);
});

test('invalid user id is not remembered', () => {
  const storage = memory();
  rememberProfileLater(0, storage);
  expect(profileLaterRemembered(0, storage)).toBe(false);
});
