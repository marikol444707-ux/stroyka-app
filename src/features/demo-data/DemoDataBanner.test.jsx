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

test('explains the summary scope and clears it on company changes', () => {
  const demo = { companyId: 8, is_demo: true };
  const work = { companyId: 7, plan: 'demo', isDemo: false };
  const overview = companies => (
    <DemoDataBanner companyContext={{ mode: 'all_companies', companies }} />
  );
  const { rerender } = render(overview([work, demo]));
  expect(screen.getByRole('status')).toHaveTextContent('Демокомпании исключены из общего обзора');
  rerender(overview([demo]));
  expect(screen.getByRole('status')).toHaveTextContent('Выберите демокомпанию отдельно');
  rerender(overview([work]));
  expect(screen.queryByRole('status')).toBeNull();
  rerender(<DemoDataBanner companyContext={{ selectedCompany: demo }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Демо-данные');
  rerender(<DemoDataBanner companyContext={{ selectedCompany: work }} />);
  expect(screen.queryByRole('status')).toBeNull();
});
