import {render, screen} from '@testing-library/react';
import EstimateTotalCard from './EstimateTotalCard';

test('shows contractual and internal totals as separate amounts', () => {
  render(<EstimateTotalCard C={{}} card={{}} total={5000} internalTotal={2000} />);
  expect(screen.getByText('Договорная стоимость:')).toBeInTheDocument();
  expect(screen.getByText('Внутренняя стоимость:')).toBeInTheDocument();
  expect(screen.getByText('5 000,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('2 000,00 ₽')).toBeInTheDocument();
});

test('keeps a single contractual total when internal amounts are hidden', () => {
  render(<EstimateTotalCard C={{}} card={{}} total={5000} />);
  expect(screen.getByText('ИТОГО по смете:')).toBeInTheDocument();
  expect(screen.queryByText('Внутренняя стоимость:')).toBeNull();
});
