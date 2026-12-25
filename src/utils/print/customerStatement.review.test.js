import {customerStatement} from './customerStatement';

const project = {id: 17, companyId: 3, name: 'Лицей', client: 'ООО Заказчик', contractNumber: '15'};
const settings = {
  number: '3', date: '2026-12-16', contract: '15', customer: 'ООО Заказчик',
  sender: 'Иванов', receiver: 'Петров',
};
const selection = {acts: [], allActs: [], start: '2026-12-01', end: '2026-12-16', workIds: () => [], today: '2026-12-16'};
const context = extra => ({
  workJournal: [], customerEstimates: [], offers: [], companyRequisites: {name: 'ООО Подрядчик'},
  companyName: 'ООО Подрядчик', projectDocuments: extra,
});
const ks2 = (id, amount, contractId, version, number) => ({
  id, amount, number: String(id), companyId: 3, projectId: 17, side: 'customer', docType: 'Акт КС-2',
  signStatus: 'Подписан', basisContractDocumentId: contractId, partySnapshotHash: 'h' + id,
  partySnapshot: {bothSignaturesVerified: true, frozenBy: {role: 'директор'},
    contractBasis: {documentId: contractId, version, number}},
});

test('KS-3 preview keeps requisites and separates unused KS-2 by contract version', () => {
  const documents = [ks2(1, 600, 40, 1, '15'), ks2(2, 400, 41, 2, '16')];
  const html = customerStatement('КС-3', project, context(documents), {...settings, contract: ''}, selection);
  expect(html).toContain('КС-3 № 3 от 16.12.2026');
  expect(html).toContain('Период с 01.12.2026 по 16.12.2026');
  expect(html).toContain('Заказчик — ООО Заказчик');
  expect(html).toContain('Сдал — Иванов');
  expect(html).toContain('Принял — Петров');
  expect(html).toContain('Договор 15 · версия 1');
  expect(html).toContain('Договор 16 · версия 2');
  expect(html).toContain('600,00 ₽');
  expect(html).toContain('400,00 ₽');
  expect(html).not.toContain('1 000,00 ₽');
  const scoped = customerStatement('КС-3', project, context(documents), settings, selection);
  expect(scoped).toContain('Договор — 15');
  expect(scoped).toContain('600,00 ₽');
  expect(scoped).not.toContain('400,00 ₽');
});

test('remaining KS-2 volume keeps the cumulative kopeck after an earlier occupied row', () => {
  const estimates = [{id: 8, companyId: 3, projectId: 17, sectionsLoaded: true, sections: [
    {name: 'Работы', items: [{id: 'work-1', name: 'Кладка', unit: 'м', quantity: 2, isImported: true, type: 'work', lineTotal: 100.01}]},
  ]}];
  const journal = [1, 2].map(id => ({
    id, companyId: 3, projectId: 17, status: 'Подтверждено', quantity: 1, unit: 'м',
    estimateId: 8, estimateItemKey: 'work-1', description: 'Кладка',
  }));
  const acts = journal.map(row => ({id: 10 + row.id, periodStart: '2026-12-10', periodEnd: '2026-12-10', workJournalIds: [row.id]}));
  const html = customerStatement('КС-2', project, {
    ...context([{id: 44, companyId: 3, projectId: 17, side: 'customer', docType: 'Акт КС-2',
      signStatus: 'На подписи', ks2Volumes: [{journalId: 1, quantity: 1}]}]),
    workJournal: journal, customerEstimates: estimates,
  }, settings, {
    acts, allActs: acts, start: '2026-12-01', end: '2026-12-16',
    workIds: act => act.workJournalIds, today: '2026-12-16',
  });
  expect(html).toContain('<td>1</td><td>Кладка</td><td>м</td><td>1</td><td>50,01 ₽</td><td>50,00 ₽</td>');
  expect(html).toContain('<b>50,00 ₽</b>');
});
