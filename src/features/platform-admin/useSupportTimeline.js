import { useEffect, useReducer } from 'react';

// Display only. The server remains responsible for ending access and recording events.
export function useSupportTimeline(payload) {
  const [, refreshClock] = useReducer(value => value + 1, 0);
  const now = Date.now();
  const active = [];
  const ended = [];
  const history = Array.isArray(payload?.history) ? payload.history : [];
  const seen = new Set(history.map(item => String(item.id)));
  let nextDeadline = Infinity;
  for (const session of Array.isArray(payload?.active) ? payload.active : []) {
    const id = String(session.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const deadline = Date.parse(session.expiresAt);
    if (session.status === 'closed' || session.status === 'expired') {
      ended.push(session);
    } else if (deadline <= now) {
      ended.push({...session, status: 'expired'});
    } else {
      active.push(session);
      if (Number.isFinite(deadline)) nextDeadline = Math.min(nextDeadline, deadline);
    }
  }

  useEffect(() => {
    if (!Number.isFinite(nextDeadline)) return undefined;
    const update = () => refreshClock();
    let timer;
    const checkDeadline = () => {
      const remaining = nextDeadline - Date.now();
      if (remaining <= 0) update();
      else timer = window.setTimeout(checkDeadline, Math.min(remaining, 2147483647));
    };
    checkDeadline();
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [nextDeadline]);

  return {active, history: [...ended, ...history]};
}
