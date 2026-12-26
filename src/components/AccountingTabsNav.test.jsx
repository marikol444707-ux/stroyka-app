import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import AccountingTabsNav from './AccountingTabsNav';

const button = name => screen.getByRole('button', { name });
const click = name => fireEvent.click(button(name));
function setup(role, initial = 'summary') {
  const onSelect = jest.fn();
  const setShowForm = jest.fn();
  const loadAuditLog = jest.fn();
  function Page() {
    const [tab, setTab] = React.useState(initial);
    return <AccountingTabsNav role={role} accountingTab={tab}
      setAccountingTab={next => { onSelect(next); setTab(next); }}
      setShowForm={setShowForm} loadAuditLog={loadAuditLog}
      isLeadership={role !== 'бухгалтер'} />;
  }
  render(<Page/>);
  return { onSelect, setShowForm, loadAuditLog };
}

test('six sections reach all original director registers and reconciliation', () => {
  const { onSelect, setShowForm, loadAuditLog } = setup('директор');
  const sections = screen.getByRole('group', { name: 'Разделы бухгалтерии' });
  expect(sections).toHaveClass('accounting-tabs-nav');
  expect(within(sections).getAllByRole('button').map(b => b.textContent)).toEqual([
    'Сводка', 'Документы', 'Деньги', 'Расчёты с людьми', 'По объектам', 'Контроль',
  ]);
  expect(screen.getAllByRole('button')).toHaveLength(6);
  const route = [
    ['Документы','incoming'], ['Документы поставщиков','supplierDocs'], ['Договоры','contracts'],
    ['Акты','acts'], ['СБИС','saby'], ['Деньги','payments'], ['Касса','cash'], ['Обмен с 1С','exchange'],
    ['Расчёты с людьми','performerClosing'], ['Зарплата','salary'], ['Авансовые отчёты','expenses'],
    ['По объектам','documents'], ['Контроль','reconciliation'], ['Аудит','audit'], ['Сводка','summary'],
  ];
  for (const [label, tab] of route) {
    click(label);
    expect(onSelect).toHaveBeenLastCalledWith(tab);
    expect(setShowForm).toHaveBeenLastCalledWith(false);
    expect(button(label)).toHaveAttribute('aria-pressed', 'true');
    expect(button(label)).toHaveAttribute('type', 'button');
    if (tab === 'reconciliation') expect(loadAuditLog).not.toHaveBeenCalled();
  }
  expect(loadAuditLog).toHaveBeenCalledTimes(1);
  expect(setShowForm).toHaveBeenCalledTimes(route.length);
});

test('deputy enters the first permitted register in each section', () => {
  const { onSelect } = setup('зам_директора');
  for (const [section, allowed, blocked] of [
    ['Документы','Входящие',/Акты|СБИС/], ['Деньги','Платежи',/Касса|Обмен с 1С/],
    ['Расчёты с людьми','Авансовые отчёты',/Закрытие|Зарплата/],
  ]) {
    click(section);
    expect(button(allowed)).toHaveAttribute('aria-pressed','true');
    expect(screen.queryByRole('button', { name: blocked })).toBeNull();
  }
  expect(onSelect).toHaveBeenLastCalledWith('expenses');
});

test('direct entry selects the group without resetting the form or loading audit', () => {
  const { onSelect, setShowForm, loadAuditLog } = setup('бухгалтер', 'exchange');
  expect(button('Деньги')).toHaveAttribute('aria-pressed','true');
  click('Деньги');
  click('Обмен с 1С');
  expect(onSelect).not.toHaveBeenCalled();
  expect(setShowForm).not.toHaveBeenCalled();
  click('Контроль');
  expect(screen.queryByText('Аудит')).toBeNull();
  expect(loadAuditLog).not.toHaveBeenCalled();
});
