import { act, renderHook, waitFor } from '@testing-library/react';
import useCrmDueTodayCount from './useCrmDueTodayCount';
import { businessDate } from '../../utils/moscowTime';

test('loads due-today inquiries from a same-origin API prefix', async () => {
  const today = businessDate();
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => [{ nextContactAt: today, stage: 'Новый' }],
  });

  const { result } = renderHook(() => useCrmDueTodayCount({ API: '', enabled: true }));

  await waitFor(() => expect(result.current).toBe(1));
  expect(global.fetch).toHaveBeenCalledWith('/crm/lead-summaries');
});

test('local dashboard count rolls over with the same business day as the CRM queue', () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-29T20:59:50Z'));
  const {result, unmount} = renderHook(() => useCrmDueTodayCount({
    enabled: true, leads: [{nextContactAt:'2026-12-30',stage:'Новый'}],
  }));
  try {
    expect(result.current).toBe(0);
    act(() => jest.advanceTimersByTime(30000));
    expect(result.current).toBe(1);
  } finally {
    unmount();
    jest.useRealTimers();
  }
});
