import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ProjectMaterialsStockPanel from './ProjectMaterialsStockPanel';

const material = { project: 'Объект А', quantity: 12, unit: 'шт', workPackage: 'Монтаж' };
const renderStock = (materials, isMobile = true) => render(
  <ProjectMaterialsStockPanel projectName={material.project} C={{}} card={{ overflow: 'hidden' }}
    materials={materials} isMobile={isMobile} />
);

test('long stock identifiers wrap as a whole searchable value inside the card', () => {
  const name = 'КабельВВГнгLSLTxFRHF' + '0'.repeat(35) + '4х10';
  const workPackage = 'ЩитРаспределительный' + '1'.repeat(25);
  renderStock([
    { ...material, id: 1, name, workPackage, category: 'Проводники' },
    { ...material, id: 2, name: 'Труба' },
    { ...material, id: 3, name: 'Чужая позиция', project: 'Объект Б' },
  ]);
  expect(screen.queryByText('Чужая позиция')).toBeNull();
  const search = screen.getByRole('textbox', { name: 'Поиск по остаткам на объекте' });
  fireEvent.change(search, { target: { value: '4х10' } });
  expect(screen.queryByText('Труба')).toBeNull();
  const card = screen.getByText(name).parentElement;
  expect(card).toHaveStyle({ overflowWrap: 'anywhere' });
  expect(card).toHaveTextContent(workPackage);
  expect(card).toHaveTextContent('На объекте: 12 шт');
  fireEvent.change(search, { target: { value: '' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Пакет работ' }), { target: { value: workPackage } });
  expect(screen.getByText(name)).toBeInTheDocument();
  expect(screen.queryByText('Труба')).toBeNull();
});

test.each([[true, 48, 1, 'материал'], [true, 48, 3, 'материала'], [false, 120, 11, 'материалов']])(
  'additional stock rows and the zero balance filter, mobile=%s limit=%i extra=%i',
  (mobile, limit, extra, label) => {
    const count = limit + extra;
    const rows = Array.from({ length: count }, (_, i) => ({ ...material, id: i + 1, name: 'Позиция ' + (i + 1) }));
    renderStock([...rows, { ...material, id: 999, name: 'Без остатка', quantity: 0 }], mobile);
    expect(screen.queryByText('Позиция ' + count)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё ' + extra + ' ' + label }));
    expect(screen.getByText('Позиция ' + count)).toBeInTheDocument();
    expect(screen.getAllByText(/^Позиция /)).toHaveLength(count);
    expect(screen.queryByText('Без остатка')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Только положительные' }));
    fireEvent.click(screen.getByRole('button', { name: /Показать ещё/ }));
    expect(screen.getByText('Без остатка')).toBeInTheDocument();
  }
);

test.each([true, false])('нулевой минимум не добавляет отдельный ноль в карточку, mobile=%s', mobile => {
  renderStock([
    { ...material, id: 1, name: 'Крепёж', quantity: 8, minQuantity: 0 },
    { ...material, id: 2, name: 'Краска', quantity: 0, minQuantity: 0 },
    { ...material, id: 3, name: 'Плита', quantity: 2, minQuantity: '3' },
    { ...material, id: 4, name: 'Профиль', quantity: 4, minQuantity: 4 },
  ], mobile);
  expect(screen.getByText('На объекте: 8 шт')).toBeVisible();
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.getByText(/Ниже минимума 3/)).toBeVisible();
  expect(screen.queryByText(/Ниже минимума 4/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Только положительные' }));
  expect(screen.getByText('На объекте: 0 шт')).toBeVisible();
  expect(screen.queryByText('0')).toBeNull();
  expect(screen.queryByText(/Ниже минимума 0/)).toBeNull();
});

test.each([48, 120])('после раскрытия фокус на первом новом остатке, шаг %i', step => {
  const rows = Array.from({ length: 2 * step + 1 }, (_, index) => ({
    ...material, id:index + 1, name:'Материал ' + (index + 1),
  }));
  renderStock(rows, step === 48);
  for (const first of [step + 1, 2 * step + 1]) {
    const button = screen.getByRole('button', {name:/Показать ещё/});
    button.focus();
    fireEvent.click(button);
    const row = screen.getByText('Материал ' + first).parentElement;
    expect(row).toHaveFocus();
    expect(row).toHaveAttribute('tabindex','-1');
  }
  expect(screen.queryByRole('button', {name:/Показать ещё/})).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Показано ' + rows.length + ' из ' + rows.length);
  const search = screen.getByRole('textbox');
  search.focus();
  fireEvent.change(search,{target:{value:'Материал 1'}});
  expect(search).toHaveFocus();
  fireEvent.change(search,{target:{value:''}});
  expect(search).toHaveFocus();
  expect(screen.queryByText('Материал ' + (step + 1))).toBeNull();
});

test('после отсева нулевых остатков фокус учитывает отфильтрованный порядок', () => {
  const rows = Array.from({length:99}, (_, i)=>({...material,id:i+1,name:'Крепёж ' + (i+1),quantity:i%2}));
  renderStock(rows);
  fireEvent.click(screen.getByRole('button',{name:'Показать ещё 1 материал'}));
  expect(screen.getByText('Крепёж 98').parentElement).toHaveFocus();
  const filter = screen.getByRole('button',{name:'Только положительные'});
  filter.focus();
  fireEvent.click(filter);
  expect(filter).toHaveFocus();
  expect(screen.getByText('Крепёж 1')).toBeInTheDocument();
});
