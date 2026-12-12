import { render, screen } from '@testing-library/react';
import ProjectFinanceTab from './ProjectFinanceTab';

test('a role without finance access sees an explanation instead of an empty tab', () => {
  render(<ProjectFinanceTab C={{}} isFinanceRole={false} project={{ name: 'Объект' }} />);
  expect(screen.getByRole('status')).toHaveTextContent('Финансы объекта доступны руководителю и бухгалтеру.');
});
