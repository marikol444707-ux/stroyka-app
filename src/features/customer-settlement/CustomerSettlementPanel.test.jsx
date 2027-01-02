import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import CustomerSettlementPanel from './CustomerSettlementPanel';
import { customerSettlementPrint } from './settlementPrint';

const settlement = {
  companyId: 7, projectId: 17, projectName: 'Школа',
  contractAmount: '500.00', acceptedAmount: '300.10', paidAmount: '200.05',
  advanceCredited: '0.00', retentionAmount: '0.00', cashReceived: '200.05',
  unlinkedAmount: '0.00', remainingDebt: '100.05', reconciled: true, issues: [],
  contracts: [{
    contractId: 4, number: '15', contractAmount: '500.00', acceptedAmount: '300.10',
    paidAmount: '200.05', advanceCredited: '0.00', retentionAmount: '0.00', remainingDebt: '100.05',
    statements: [{ documentId: 9, number: '3', amount: '300.10', paidAmount: '200.05',
      advanceCredited: '0.00', remainingDebt: '100.05', confirmed: true, issues: [] }],
  }],
};

afterEach(() => jest.restoreAllMocks());

test('shows the server breakdown and rejects a foreign company payload', async () => {
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => settlement })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...settlement, companyId: 3 }) });
  const view = render(<CustomerSettlementPanel project={{ id: 17, companyId: 7 }} C={{}} card={{}} />);
  expect(await screen.findByText('Остаток долга заказчика')).toBeTruthy();
  expect(screen.getByLabelText('Окончательный расчёт по договору')).toHaveTextContent('100,05 ₽');
  expect(screen.getByText(/КС-3 № 3/)).toHaveTextContent('остаток 100,05 ₽');
  view.rerender(<CustomerSettlementPanel project={{ id: 17, companyId: 8 }} C={{}} card={{}} />);
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('принадлежность'));
});

test('print uses the same settlement totals', () => {
  const html = customerSettlementPrint(settlement);
  expect(html).toContain('Окончательный расчёт по договору');
  expect(html).toContain('100,05 ₽');
  expect(html).toContain('Принято по актам КС-3');
});

test('print labels an unconfirmed KS-3 as needing reconciliation', () => {
  const html = customerSettlementPrint({
    ...settlement,
    acceptedAmount: '0.00', remainingDebt: '0.00', reconciled: false, issues: ['КС-3 требует подтверждения директора и состава КС-2'],
    contracts: [{ ...settlement.contracts[0], acceptedAmount: '0.00', remainingDebt: '0.00',
      statements: [{ ...settlement.contracts[0].statements[0], confirmed: false, remainingDebt: '300.10' }] }],
  });
  expect(html).toContain('нужна сверка');
  expect(html).not.toContain('<td>300,10 ₽</td></tr>');
});

test('reloads the settlement when the finance journal refreshes', async () => {
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => settlement })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...settlement, remainingDebt: '0.00', paidAmount: '300.10' }) });
  const view = render(<CustomerSettlementPanel project={{ id: 17, companyId: 7 }} C={{}} card={{}} reloadToken={0} />);
  expect(await screen.findByLabelText('Окончательный расчёт по договору')).toHaveTextContent('100,05 ₽');
  view.rerender(<CustomerSettlementPanel project={{ id: 17, companyId: 7 }} C={{}} card={{}} reloadToken={1} />);
  await waitFor(() => expect(screen.getByLabelText('Окончательный расчёт по договору')).toHaveTextContent('0,00 ₽'));
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(global.fetch.mock.calls[1][1]).toEqual(expect.objectContaining({ cache: 'no-store' }));
});
