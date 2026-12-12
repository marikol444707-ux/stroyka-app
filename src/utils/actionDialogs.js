let host = null;
let active = null;
const waiters = [];

export function registerActionDialogHost(nextHost) {
  host = nextHost;
  pump();
}

export function unregisterActionDialogHost(nextHost) {
  if (host === nextHost) host = null;
}

function pump() {
  if (active || !host || !waiters.length) return;
  active = waiters.shift();
  host.open(active);
}

function enqueue(task) {
  return new Promise(resolve => {
    waiters.push({ ...task, resolve });
    pump();
  });
}

export function finishActionDialog(result) {
  const current = active;
  active = null;
  current?.resolve(result);
  pump();
}

export function confirmAction(message) {
  return enqueue({ kind: 'confirm', message: String(message ?? '') });
}

export function promptAction(request) {
  return enqueue({ kind: 'prompt', ...request });
}
