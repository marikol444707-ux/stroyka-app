import { groupUnusedKs2ByContract, remainingJournalRows, unusedConfirmedKs2 } from './ks2Volumes';

const project = { id: 17, companyId: 3, name: 'Лицей' };

test('first KS-2 occupying 20 of 25 accepted meters leaves 5', () => {
  const journal = [{ id: 8, companyId: 3, projectId: 17, status: 'Подтверждено', quantity: 25, customerTotal: 250 }];
  const documents = [{ id: 1, companyId: 3, projectId: 17, side: 'customer', docType: 'Акт КС-2',
    signStatus: 'На подписи', ks2Volumes: [{ journalId: 8, quantity: '20' }] }];
  expect(remainingJournalRows(journal, documents, project)[0]).toMatchObject({
    remainingQuantity: 5, occupiedQuantity: 20, acceptedQuantity: 25,
  });
});

test('cancelling a draft frees the occupied volume and foreign rows stay hidden', () => {
  const journal = [
    { id: 8, companyId: 3, projectId: 17, status: 'Подтверждено', quantity: 25 },
    { id: 9, companyId: 9, projectId: 17, status: 'Подтверждено', quantity: 25 },
  ];
  const documents = [{ id: 1, companyId: 3, projectId: 17, side: 'customer', docType: 'Акт КС-2',
    signStatus: 'Аннулирован', ks2Volumes: [{ journalId: 8, quantity: '20' }] }];
  expect(remainingJournalRows(journal, documents, project).map(row => row.remainingQuantity)).toEqual([25]);
});

test('KS-3 uses unused confirmed KS-2 without adding their amounts twice', () => {
  const ks2 = (id, amount) => ({
    id, amount, companyId: 3, projectId: 17, side: 'customer', docType: 'Акт КС-2', signStatus: 'Подписан',
    partySnapshotHash: 'h' + id, partySnapshot: { bothSignaturesVerified: true, frozenBy: { role: 'директор' } },
  });
  const documents = [ks2(1, 600), ks2(2, 400), {
    id: 3, companyId: 3, projectId: 17, side: 'customer', docType: 'Акт КС-3',
    partySnapshot: { includedKs2: [{ documentId: 1 }] },
  }];
  expect(unusedConfirmedKs2(documents, project).map(doc => doc.amount)).toEqual([400]);
});

test('KS-3 preview keeps unused KS-2 on one exact contract version', () => {
  const ks2 = (id, amount, contractId, version, number) => ({
    id, amount, companyId: 3, projectId: 17, side: 'customer', docType: 'Акт КС-2', signStatus: 'Подписан',
    basisContractDocumentId: contractId, partySnapshotHash: 'h' + id,
    partySnapshot: { bothSignaturesVerified: true, frozenBy: { role: 'директор' },
      contractBasis: { documentId: contractId, version, number } },
  });
  const documents = [ks2(1, 600, 40, 1, '15'), ks2(2, 400, 41, 2, '16')];
  expect(groupUnusedKs2ByContract(documents, project).map(group => group.map(doc => doc.amount)))
    .toEqual([[600], [400]]);
  expect(unusedConfirmedKs2(documents, project, '15').map(doc => doc.amount)).toEqual([600]);
});
