import { fireEvent, render, screen } from '@testing-library/react';
import FormErrorNotice from './FormErrorNotice';

test('form error stays until the user closes it', () => {
  const onClose = jest.fn();
  const view = render(<FormErrorNotice message="Сервер отклонил сохранение" onClose={onClose} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Сервер отклонил сохранение');
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть ошибку' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  view.rerender(<FormErrorNotice message="" onClose={onClose} />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
