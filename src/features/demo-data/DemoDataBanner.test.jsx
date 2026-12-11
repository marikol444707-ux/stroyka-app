import { render, screen } from '@testing-library/react';

import DemoDataBanner from './DemoDataBanner';

test('shows a quiet demo label only for a sample company', () => {
  const { rerender } = render(
    <DemoDataBanner companyContext={{ selectedCompany: { isDemo: true, name: 'Учебный Образец' } }} />,
  );
  expect(screen.getByRole('status')).toHaveTextContent('Демо-данные');

  rerender(<DemoDataBanner companyContext={{ selectedCompany: { name: 'Клиент' } }} />);
  expect(screen.queryByRole('status')).toBeNull();
});
