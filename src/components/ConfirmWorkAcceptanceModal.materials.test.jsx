import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { normalizeMeasure, toNum } from '../utils/measureUtils';
import * as ui from '../constants/uiTheme';
import ConfirmWorkAcceptanceModal from './ConfirmWorkAcceptanceModal';

function show(entry, quantity = '3') {
  const confirmingEntry = {
    masterName: 'Мастер', description: 'Отделка', project: 'Объект', unit: 'м²',
    quantity: 3, estimateId: 12, ...entry,
  };
  const props = {
    ...ui, confirmingEntry, confirmAcceptedQty: quantity, confirmComment: 'Проверено',
    normalizeMeasure, toNum, confirmJ: jest.fn(), setConfirmAcceptedQty: jest.fn(),
    setConfirmComment: jest.fn(), setConfirmingEntry: jest.fn(),
  };
  render(<ConfirmWorkAcceptanceModal {...props} />);
  return props;
}

test.each([null, [], '[]', ' [ ] '].map(value => [value]))(
  'пустой расход по смете (%j) не блокирует приёмку и не доказывает дефицит',
  async materialsUsed => {
    const props = show({ materialsUsed }, '2');
    expect(screen.getByRole('dialog', { name: /Принять работу мастера/ })).toHaveTextContent(/расход материалов не указан/i);
    expect(screen.getByText(/проверьте оприходование и остаток/i)).toBeVisible();
    expect(screen.queryByText(/не оприходован|списаны|не хватает/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Принять и подтвердить' }));
    await waitFor(() => expect(props.confirmJ).toHaveBeenCalledWith(props.confirmingEntry, 2, 'Проверено'));
  }
);

test.each([
  { materialsUsed: [{ name: 'Грунт', quantity: 1 }] },
  { materialsUsed: '[{"name":"Грунт","quantity":1}]' },
  { materialsUsed: null, estimateId: null, workPackage: 'Прайс' },
  { materialsUsed: null, estimateId: 0 },
  { materialsUsed: 'ошибка' },
  { materialsUsed: '{}' },
  {},
])('не выдаёт другие случаи за пустой расход (%j)', entry => {
  show(entry);
  expect(screen.queryByText(/расход материалов не указан/i)).not.toBeInTheDocument();
});

test.each(['0', '4'])('подсказка сохраняет ограничения объёма (%s)', quantity => {
  const props = show({ materialsUsed: null }, quantity);
  expect(screen.getByRole('spinbutton', { name: /Фактически принято/ })).toHaveValue(Number(quantity));
  expect(screen.getByRole('button', { name: 'Принять и подтвердить' })).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox', { name: /Комментарий/ }), { target: { value: 'Замер' } });
  expect(props.setConfirmComment).toHaveBeenCalledWith('Замер');
  fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(props.setConfirmingEntry).toHaveBeenCalledWith(null);
  expect(props.confirmJ).not.toHaveBeenCalled();
});

test.each([['1','176,40 ₽'], ['0.5','88,20 ₽'], ['0.25','44,10 ₽']])(
  'показывает сумму мастеру с копейками за принятый объём %s', (quantity, amount) => {
    show({quantity:1, _ppu:176.40}, quantity);
    expect(screen.getByText('К оплате мастеру:')).toHaveTextContent(amount);
  }
);
