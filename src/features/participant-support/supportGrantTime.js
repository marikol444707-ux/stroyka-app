import {moscowTime} from '../../utils/moscowTime';

// Use the same clock and precision as the platform support sessions.
export function supportGrantTime(value) {
  const stamp = moscowTime(value, true);
  return /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$/.test(stamp) ? stamp + ' МСК' : 'нет данных';
}
