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
