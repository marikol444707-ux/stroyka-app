import { render, screen } from '@testing-library/react';

import PaymentReadOnlyBanner from './PaymentReadOnlyBanner';

const readOnlyCompany = {
  companyId: 2,
  companyName: 'Клиент',
  paymentAccess: {
    status: 'read_only',
    suspendOn: '2026-12-25',
    graceDays: 14,
  },
};

test('shows the unpaid view-only warning with the shutdown date', () => {
  render(<PaymentReadOnlyBanner companyContext={{ selectedCompany: readOnlyCompany, companies: [readOnlyCompany] }} />);
  expect(screen.getByRole('status')).toHaveTextContent(
    'Подписка не оплачена: доступен только просмотр. Доступ будет отключён 25.12.2026',
  );
});

test('stays hidden while the company is paid', () => {
  const { container } = render(
    <PaymentReadOnlyBanner companyContext={{ selectedCompany: { paymentAccess: { status: 'active' } }, companies: [] }} />,
  );
  expect(container).toBeEmptyDOMElement();
});

test('follows the selected company and still warns when every company is in view', () => {
  const { rerender } = render(
    <PaymentReadOnlyBanner
      companyContext={{
        selectedCompany: { paymentAccess: { status: 'active' } },
        companies: [readOnlyCompany],
      }}
    />,
  );
  expect(screen.queryByRole('status')).toBeNull();

  rerender(<PaymentReadOnlyBanner companyContext={{ selectedCompany: null, companies: [readOnlyCompany] }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Доступ будет отключён 25.12.2026');
});
