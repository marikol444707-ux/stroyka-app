const keyFor = userId => {
  const id = Number(userId);
  return Number.isSafeInteger(id) && id > 0 ? 'stroyka.profileLater.' + id : '';
};

export function profileLaterRemembered(userId, storage = globalThis.localStorage) {
  const key = keyFor(userId);
  if (!key || !storage) return false;
  try {
    return storage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function rememberProfileLater(userId, storage = globalThis.localStorage) {
  const key = keyFor(userId);
  if (!key || !storage) return;
  try {
    storage.setItem(key, '1');
  } catch {
    // Private mode can refuse storage; the form still closes for this visit.
  }
}

export function forgetProfileLater(userId, storage = globalThis.localStorage) {
  const key = keyFor(userId);
  if (!key || !storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage failures after a successful save.
  }
}
