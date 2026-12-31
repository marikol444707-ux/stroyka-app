import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { normalizeMeasure, toNum } from '../utils/measureUtils';
import * as ui from '../constants/uiTheme';
import ConfirmWorkAcceptanceModal from './ConfirmWorkAcceptanceModal';

function show(entry, quantity = '3', comment = 'Проверено') {
  const confirmingEntry = {
    masterName: 'Мастер', description: 'Отделка', project: 'Объект', unit: 'м²',
    quantity: 3, estimateId: 12, ...entry,
  };
  const props = {
    ...ui, confirmingEntry, confirmAcceptedQty: quantity, confirmComment: comment,
    normalizeMeasure, toNum, confirmJ: jest.fn(), setConfirmAcceptedQty: jest.fn(),
    setConfirmComment: jest.fn(), setConfirmingEntry: jest.fn(),
  };
  render(<ConfirmWorkAcceptanceModal {...props} />);
  return props;
}

test.each([[0.09999999999999964, 0.1], [0.129999999999999, 0.13]])(
  'v1 accepts the full stored quantity %s without a floating tail', async (quantity, expected) => {
    const props = show({quantity}, String(quantity), '');
    expect(screen.getByRole('spinbutton')).toHaveValue(expected);
    fireEvent.click(screen.getByRole('button', {name:'Принять и подтвердить'}));
    await waitFor(() => expect(props.confirmJ).toHaveBeenCalledWith(props.confirmingEntry, expected, ''));
  });

test('v1 requires a nonblank reason for 0.08 of 0.1', () => {
  show({quantity:0.09999999999999964}, '0.08', ' ');
  expect(screen.getByRole('textbox')).toBeRequired();
  expect(screen.getByRole('button', {name:'Принять и подтвердить'})).toBeDisabled();
});

test('v1 submits 0.08 and the reason with a 0.02 remainder', async () => {
  const props = show({quantity:0.09999999999999964}, '0.08', 'Завершить завтра');
  expect(screen.getByRole('dialog')).toHaveTextContent(/Недоделано: 0,02/);
  fireEvent.click(screen.getByRole('button', {name:'Принять и подтвердить'}));
  await waitFor(() => expect(props.confirmJ).toHaveBeenCalledWith(props.confirmingEntry, 0.08, 'Завершить завтра'));
});

test.each([null, [], '[]', ' [ ] '].map(value => [value]))(
  'пустой расход по смете (%j) не блокирует приёмку и не доказывает дефицит',
  async materialsUsed => {
    const props = show({ materialsUsed }, '2');
    expect(screen.getByRole('dialog', { name: /Принять работу мастера/ })).toHaveTextContent(/Норма расхода материалов не найдена/i);
    expect(screen.getByText(/выберите складскую единицу перед приёмкой/i)).toBeVisible();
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
  expect(screen.queryByText(/Норма расхода материалов не найдена/i)).not.toBeInTheDocument();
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

test('масштабирует предложенный расход при частичной приёмке, сохраняя ручную правку', async () => {
  const props = show({quantity:4, _proposedMaterials:[{name:'ГКЛ',unit:'лист',quantity:4}]}, '4');
  const accepted = screen.getByRole('spinbutton', {name:'Фактически принято'});
  fireEvent.change(accepted, {target:{value:'2'}});
  await waitFor(() => expect(screen.getByRole('spinbutton', {name:'Количество ГКЛ'})).toHaveValue(2));
  fireEvent.change(screen.getByRole('spinbutton', {name:'Количество ГКЛ'}), {target:{value:'1.5'}});
  fireEvent.change(accepted, {target:{value:'3'}});
  await waitFor(() => expect(screen.getByRole('spinbutton', {name:'Количество ГКЛ'})).toHaveValue(1.5));
  fireEvent.click(screen.getByRole('button', {name:'Принять и подтвердить'}));
  await waitFor(() => expect(props.confirmJ).toHaveBeenCalledWith(
    props.confirmingEntry, 3, 'Проверено',
    [{name:'ГКЛ',unit:'лист',quantity:1.5}],
  ));
});

test('предлагает расход по норме и передаёт отредактированную единицу и количество', async () => {
  const props = show({_proposedMaterials:[{name:'ГКЛ',unit:'лист',quantity:2.259}]});
  fireEvent.change(screen.getByRole('spinbutton', {name:'Количество ГКЛ'}), {target:{value:'2'}});
  fireEvent.change(screen.getByRole('textbox', {name:'Единица ГКЛ'}), {target:{value:'м2'}});
  fireEvent.click(screen.getByRole('button', {name:'Принять и подтвердить'}));
  await waitFor(() => expect(props.confirmJ).toHaveBeenCalledWith(
    props.confirmingEntry, 3, 'Проверено',
    [{name:'ГКЛ',unit:'м2',quantity:2}],
  ));
});
