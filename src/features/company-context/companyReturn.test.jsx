import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import CompanyContextSwitcher from './CompanyContextSwitcher';
import { useCompanyContext } from './useCompanyContext';
import { readStoredCompanySelection, writeStoredCompanySelection } from './companyContextStorage';

const first = { id: 71, role: 'директор' };
const second = { id: 72, role: 'директор' };
const alpha = { companyId: 11, companyName: 'Альфа', role: 'директор' };
const beta = { companyId: 22, companyName: 'Бета', role: 'мастер' };
const both = { companies: [alpha, beta], defaultCompanyId: 11, canUseAllCompanies: true };
const originalFetch = global.fetch;
const reply = data => ({ ok: true, json: async () => data });

function Header({ user }) {
  const context = useCompanyContext({ API: '/api', user });
  return <>
    <CompanyContextSwitcher companyContext={context} isMobile />
    <span>{context.selectedCompany?.role}</span>
    <button onClick={context.refresh}>Обновить</button>
  </>;
}

const choose = value => fireEvent.change(screen.getByRole('combobox'), { target: { value } });
const refresh = async () => act(async () => { fireEvent.click(screen.getByText('Обновить')); });

beforeEach(() => {
  localStorage.clear();
  global.fetch = jest.fn().mockResolvedValue(reply(both));
});
afterEach(() => {
  global.fetch = originalFetch;
  localStorage.clear();
});

test('повторный вход возвращает выбор только его владельцу и показывает актуальную роль', async () => {
  const { rerender } = render(<Header user={first} />);
  await screen.findByText('директор');
  choose('22');
  expect(screen.getByText('мастер')).toBeTruthy();
  rerender(<Header user={null} />);
  rerender(<Header user={second} />);
  await screen.findByText('директор');
  expect(screen.getByRole('combobox').value).toBe('11');
  global.fetch.mockResolvedValueOnce(reply({ ...both, companies: [alpha, { ...beta, role: 'прораб' }] }));
  rerender(<Header user={first} />);
  await screen.findByText('прораб');
  expect(screen.getByRole('combobox').value).toBe('22');
  expect(screen.queryByRole('status')).toBeNull();
  expect(readStoredCompanySelection(first)).toEqual({ mode: 'company', companyId: 22 });
});

test('утрата компании видна до подтверждения, без названия старой компании и повторов', async () => {
  writeStoredCompanySelection(first, { mode: 'company', companyId: 33 });
  const { rerender } = render(<Header user={first} />);
  const notice = await screen.findByRole('status');
  expect(notice.textContent).toContain('Альфа');
  expect(notice.textContent).not.toContain('33');
  expect(readStoredCompanySelection(first)).toEqual({ mode: 'company', companyId: 11 });
  await refresh();
  expect(screen.getAllByRole('status')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Скрыть уведомление о смене компании' }));
  await refresh();
  expect(screen.queryByRole('status')).toBeNull();
  rerender(<Header user={second} />);
  await screen.findByText('директор');
  expect(screen.queryByRole('status')).toBeNull();
});

test('отмена общего обзора и ручной выбор другой разрешённой компании', async () => {
  writeStoredCompanySelection(first, { mode: 'all_companies', companyId: null });
  global.fetch.mockResolvedValue(reply({ ...both, canUseAllCompanies: false }));
  render(<Header user={first} />);
  expect((await screen.findByRole('status')).textContent).toContain('Альфа');
  expect(screen.queryByText('Все компании')).toBeNull();
  choose('22');
  expect(screen.queryByRole('status')).toBeNull();
  expect(readStoredCompanySelection(first).companyId).toBe(22);
});

test('пустой список после отзыва назначения не показывает прежнюю компанию', async () => {
  writeStoredCompanySelection(first, { mode: 'company', companyId: 22 });
  global.fetch.mockResolvedValueOnce(reply({ companies: [] }));
  render(<Header user={first} />);
  expect((await screen.findByRole('status')).textContent).toContain('Нет доступных компаний');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(readStoredCompanySelection(first).companyId).toBeNull();
  await refresh();
  expect(screen.queryByRole('status')).toBeNull();
});

test('неполный ответ не стирает выбор, повторная загрузка возвращает его', async () => {
  writeStoredCompanySelection(first, { mode: 'company', companyId: 22 });
  global.fetch.mockResolvedValueOnce(reply({ ok: false }));
  render(<Header user={first} />);
  await act(async () => {});
  expect(readStoredCompanySelection(first).companyId).toBe(22);
  await refresh();
  expect(screen.getByRole('combobox').value).toBe('22');
  expect(screen.queryByRole('status')).toBeNull();
});

test('смена пользователя сразу убирает предупреждение предыдущего сотрудника', async () => {
  writeStoredCompanySelection(first, { mode: 'company', companyId: 44 });
  global.fetch.mockResolvedValueOnce(reply({ ...both, defaultCompanyId: null }));
  const { rerender } = render(<Header user={first} />);
  expect((await screen.findByRole('status')).textContent).toContain('обзор всех компаний');
  expect(screen.getByRole('combobox').value).toBe('all');
  rerender(<Header user={second} />);
  expect(screen.queryByRole('status')).toBeNull();
  await screen.findByText('директор');
  expect(screen.queryByRole('status')).toBeNull();
});

test('для компании без названия не подставляется имя другой компании', async () => {
  writeStoredCompanySelection(first, { mode: 'company', companyId: 33 });
  global.fetch.mockResolvedValueOnce(reply({ companies: [alpha, { companyId: 22 }], defaultCompanyId: 22 }));
  render(<Header user={first} />);
  const notice = await screen.findByRole('status');
  expect(notice.textContent).toContain('Компания #22');
  expect(notice.textContent).not.toContain('Альфа');
});
