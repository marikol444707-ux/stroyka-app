import React, {useState} from 'react';
import {render, screen, fireEvent} from '@testing-library/react';
import {matchSearchFields} from '../utils/appRuntimeUtils';
import CabinetWorkSearch from './CabinetWorkSearch';

const rows = [
  {id:1, description:'Монтаж', masterName:'Тестовый'},
  {id:2, description:'Окраска', master_name:'Другой'},
];

function Search({entries = rows, includeMaster, matchSearch = matchSearchFields}) {
  const [query, setQuery] = useState('');
  return <CabinetWorkSearch {...{entries, includeMaster, query, matchSearch}} C={{}} inp={{}} onChange={setQuery}>
    {row => <span key={row.id}>{row.description}</span>}
  </CabinetWorkSearch>;
}

test.each([false, true])('поиск, отсутствие совпадений и сброс с фокусом, мастер %s', includeMaster => {
  render(<Search includeMaster={includeMaster} />);
  const box = screen.getByRole('textbox', {name:includeMaster ? 'Поиск работы или мастера' : 'Поиск работы'});
  expect(box.placeholder).not.toContain('🔍');
  const search = value => fireEvent.change(box, {target:{value}});
  search('м');
  expect(screen.getByRole('status')).toHaveTextContent('ещё один символ');
  search('  МОН ');
  expect(screen.getByText('Монтаж')).toBeVisible();
  expect(screen.queryByText('Окраска')).toBeNull();
  search('бетон');
  expect(screen.getByRole('status')).toHaveTextContent('Работы не найдены');
  fireEvent.click(screen.getByRole('button', {name:'Очистить поиск работ'}));
  expect(box).toHaveValue('');
  expect(box).toHaveFocus();
  expect(screen.getByText('Монтаж')).toBeVisible();
  expect(screen.getByText('Окраска')).toBeVisible();
});

test('заказчик ищет только описание', () => {
  const match = jest.fn(matchSearchFields);
  render(<Search matchSearch={match} />);
  fireEvent.change(screen.getByRole('textbox'), {target:{value:'Тестовый'}});
  expect(match.mock.calls.every(call => call.length === 2)).toBe(true);
  expect(screen.queryByText('Монтаж')).toBeNull();
});

test.each([['тестовый','Монтаж'], ['другой','Окраска']])('технадзор находит мастера %s', (query, label) => {
  render(<Search includeMaster />);
  fireEvent.change(screen.getByRole('textbox'), {target:{value:query}});
  expect(screen.getByText(label)).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Найдено работ — 1');
});

test('пустой период отличается от пустой выдачи', () => {
  render(<Search entries={[]} />);
  expect(screen.getByRole('status')).toHaveTextContent('За последние 30 дней нет подтверждённых работ.');
});

test('поиск выполняется до ограничения выдачи', () => {
  render(<Search entries={Array.from({length:31}, (_, id) => ({id, description:'Позиция ' + id}))} />);
  expect(screen.getByRole('status')).toHaveTextContent('первые 30 из 31');
  expect(screen.queryByText('Позиция 30')).toBeNull();
  fireEvent.change(screen.getByRole('textbox'), {target:{value:'30'}});
  expect(screen.getByText('Позиция 30')).toBeVisible();
});
