import { customerPaymentBody } from './customerPaymentRequest';

test('customer payment sends the object id and keeps the comment as a comment', () => {
  const body = customerPaymentBody({
    project: { id: 17, name: ' Школа ', companyId: 7 },
    projectName: ' Школа ',
    amount: 500000,
    note: '12',
    date: '2026-12-07',
    addedBy: 'Директор',
  });
  expect(body).toEqual({
    projectId: 17,
    projectName: ' Школа ',
    amount: 500000,
    note: '12',
    date: '2026-12-07',
    addedBy: 'Директор',
  });
  expect(body.projectId).not.toBe(12);
});

test('a missing object id is not sent as zero', () => {
  const body = customerPaymentBody({
    project: { name: 'Школа' },
    projectName: 'Школа',
    amount: 10,
    note: '',
    date: '2026-12-07',
    addedBy: '',
  });
  expect(body).not.toHaveProperty('projectId');
});
