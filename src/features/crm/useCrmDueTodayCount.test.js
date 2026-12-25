import { renderHook, waitFor } from '@testing-library/react';
import useCrmDueTodayCount from './useCrmDueTodayCount';

test('loads due-today inquiries from a same-origin API prefix', async () => {
  const today = new Date().toISOString().slice(0, 10);
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => [{ nextContactAt: today, stage: 'Новый' }],
  });

  const { result } = renderHook(() => useCrmDueTodayCount({ API: '', enabled: true }));

  await waitFor(() => expect(result.current).toBe(1));
  expect(global.fetch).toHaveBeenCalledWith('/crm/lead-summaries');
});
