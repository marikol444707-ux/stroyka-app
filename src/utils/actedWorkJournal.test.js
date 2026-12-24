import {
  journalActClaims,
  journalActLabel,
  parseActWorkIds,
  readActWriteError,
  settlementClaimedWorkIds,
} from './actedWorkJournal';

test('reads numeric and string journal ids from acts', () => {
  expect(parseActWorkIds([7, '8'])).toEqual([7, 8]);
  expect(parseActWorkIds('[7,8]')).toEqual([7, 8]);
  expect(parseActWorkIds('["7"]')).toEqual([7]);
});

test('cancelled unpaid acts release journal rows, paid cancelled acts stay claimed', () => {
  const claims = journalActClaims([
    { id: 1, status: 'Аннулирован', workJournalIds: [11] },
    { id: 2, status: 'Аннулирован', paidAmount: 10, workJournalIds: [12] },
    { id: 3, status: 'Новый', sourceType: 'daily_work', workJournalIds: [13] },
    { id: 4, status: 'Подписан', workJournalIds: '[14]' },
  ]);
  expect(claims.has(11)).toBe(false);
  expect(claims.get(12)).toMatchObject({ actId: 2, daily: false });
  expect(claims.get(13)).toMatchObject({ actId: 3, daily: true });
  expect(settlementClaimedWorkIds([
    { id: 3, status: 'Новый', sourceType: 'daily_work', workJournalIds: [13] },
    { id: 4, status: 'Подписан', workJournalIds: [14] },
  ])).toEqual(new Set([14]));
  expect(journalActLabel(claims.get(13))).toBe('В дневном акте №3');
  expect(journalActLabel(claims.get(14))).toBe('В акте №4');
});

test('backend refusal is shown as the original Russian detail', async () => {
  const response = { json: async () => ({ detail: 'Одна или несколько работ ЖПР уже включены в другой акт' }) };
  await expect(readActWriteError(response)).resolves.toBe('Одна или несколько работ ЖПР уже включены в другой акт');
});
