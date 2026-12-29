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

function show(works, report = act, options = {}) {
  const props = {
    ...ui, listSearch: '', newAct: {}, matchSearch: () => true, workJournal: works,
    interimActs: [report], isFinanceRole: true, showPreview: jest.fn(),
    buildActContent: jest.fn(() => 'Документ'), setShowPayActModal: jest.fn(), ...options,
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

test.each([
  ['2026-12-31', '2027-01-03', '31.12.2026 — 03.01.2027'],
  ['2028-02-29', '29.02.2028', '29.02.2028'],
  ['2026-12-31', null, 'с 31.12.2026'],
  [null, '2027-01-03', 'по 03.01.2027'],
  [undefined, null, 'период не указан'],
])('период отчёта %s — %s не меняет данные документа', (periodStart, periodEnd, label) => {
  const report = {...act, periodStart, periodEnd};
  const props = show([], report);
  expect(screen.getByText('Цех · Все разделы · ' + label)).toBeVisible();
  fireEvent.click(screen.getByRole('button', {name:'Просмотреть документ'}));
  expect(props.buildActContent).toHaveBeenCalledWith({...act, periodStart, periodEnd});
});

test('в списке работ дата читается по-русски, ключ раскрытия и порядок остаются исходными', () => {
  const props = show([
    {...work, date:'2026-12-31'},
    {...work, id:14, confirmedAt:'2027-01-02T00:10:00+03:00'},
  ], act, {expandedProject:'act-Цех', setExpandedActDate:jest.fn(), setExpandedProject:jest.fn()});
  const days = screen.getAllByRole('button', {name:/^(02\.01\.2027|31\.12\.2026)/});
  expect(days).toHaveLength(2);
  expect(days[0]).toHaveTextContent('02.01.2027');
  expect(days[0]).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(days[0]);
  expect(props.setExpandedActDate).toHaveBeenCalledWith('Цех_2027-01-02');
  const project = screen.getByRole('button', {name:/Цех/, expanded:true});
  fireEvent.click(project);
  expect(props.setExpandedProject).toHaveBeenCalledWith(null);
});

test('для работы без даты не показывается вымышленное число', () => {
  show([work], act, {expandedProject:'act-Цех'});
  expect(screen.getByRole('button', {name:/Без даты/})).toBeVisible();
});
