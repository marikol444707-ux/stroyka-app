import { looksMasked, profileForDocument, profileNeedsReveal } from './personalDataAccess';

test('masked passport and account are detected, ordinary text is not', () => {
  expect(looksMasked('45 ** ****12')).toBe(true);
  expect(looksMasked('40802…1234')).toBe(true);
  expect(looksMasked('7707******12')).toBe(true);
  expect(looksMasked('Иванов Иван')).toBe(false);
  expect(profileNeedsReveal({passport: '45 ** ****12', inn: '7707083893'})).toBe(true);
  expect(profileNeedsReveal({inn: '7707083893', bankAccount: '40702810900000000001'})).toBe(false);
});

test('a contract profile is loaded in full only when the card is masked', async () => {
  const plain = {userId: 7, fullName: 'Иванов', passport: '4510 123456', inn: '770708389312'};
  expect(await profileForDocument('/api', plain, 'contract')).toBe(plain);

  const masked = {userId: 7, fullName: 'Иванов', passport: '45 ** ****56', inn: '7707******12'};
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({userId: 7, fullName: 'Иванов', passport: '4510 123456', inn: '770708389312'}),
  }));
  const full = await profileForDocument('/api', masked, 'contract');
  expect(full.passport).toBe('4510 123456');
  expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/master-profile/7/reveal?'));
  expect(global.fetch.mock.calls[0][0]).toContain('purpose=contract');
  expect(decodeURIComponent(global.fetch.mock.calls[0][0].replace(/\+/g, ' '))).toContain('Формирование договора');
});
