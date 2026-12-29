import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import AccountingActsPanel from './AccountingActsPanel';
import * as ui from '../constants/uiTheme';

const act = {
  id: 1, companyId: 2, project: 'Цех', masterName: 'Мастер', sourceType: 'daily_work',
  masterId: 3, status: 'Подтверждено', workJournalIds: '[13,14]', totalAmount: 150,
};
const work = {
  id: 13, companyId: 2, project: 'Цех', masterId: 3, status: 'Подтверждено',
  estimateId: 45, materialsUsed: null, quantity: 2, unit: 'м',
};
const hint = /в сметной записи не указан расход материалов/i;

function show(works, report = act) {
  const props = {
    ...ui, listSearch: '', newAct: {}, matchSearch: () => true, workJournal: works,
    interimActs: [report], isFinanceRole: true, showPreview: jest.fn(),
    buildActContent: jest.fn(() => 'Документ'), setShowPayActModal: jest.fn(),
  };
  render(<AccountingActsPanel {...props} />);
  return props;
}

test.each([null, [], ' [ ] '].map(value => [value]))('пустой расход %j только подсказывает проверить остаток', materialsUsed => {
  const props = show([{ ...work, materialsUsed }, { ...work, id: 14, materialsUsed: [{name:'Краска',quantity:1}] }]);
  expect(screen.getByText(hint)).toBeVisible();
  expect(screen.getByText(/Дневной отчёт · оплата по отдельному акту/)).toBeVisible();
  expect(screen.getByText('Стоимость работ: 150,00 ₽')).toBeVisible();
  fireEvent.click(screen.getByRole('button', {name: 'Просмотреть документ'}));
  expect(props.buildActContent).toHaveBeenCalledWith(act);
  expect(props.showPreview).toHaveBeenCalledWith('Документ', 'Дневной отчёт');
  expect(props.setShowPayActModal).not.toHaveBeenCalled();
});

test.each([
  { id: 21 }, { companyId: 7 }, { companyId: null }, { status: 'Отклонено' },
  { estimateId: null }, { materialsUsed: undefined }, { materialsUsed: 'не загружено' },
  { materialsUsed: '[{"name":"Краска","quantity":2}]' },
])('не приписывает пустой расход отчёту при %j', change => {
  show([{ ...work, ...change }]);
  expect(screen.queryByText(hint)).not.toBeInTheDocument();
});

test.each([
  { sourceType: 'monthly' }, { workJournalIds: 'ошибка' }, { status: 'Аннулирован' },
])('подсказка только для связанного действующего дневного отчёта %j', change => {
  show([work], { ...act, ...change });
  expect(screen.queryByText(hint)).not.toBeInTheDocument();
});
