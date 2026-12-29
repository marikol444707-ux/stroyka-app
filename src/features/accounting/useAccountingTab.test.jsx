import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AccountingTabsNav from '../../components/AccountingTabsNav';
import { ACCOUNTING_TAB_PREFIX, useAccountingTab } from './useAccountingTab';

const user = {id: 7, role:'директор'};
const contextFor = (companyId, role = 'директор', extra = {}) => ({
  mode:'company', context:{companies:[]}, selectedCompanyId:companyId,
  selectedCompany:{companyId, role, active:true, companyActive:true}, ...extra,
});
const key = (uid, companyId, role) => ACCOUNTING_TAB_PREFIX + [uid, companyId, role].join(':');
const click = name => fireEvent.click(screen.getByRole('button',{name}));
const selected = name => expect(screen.getByRole('button',{name})).toHaveAttribute('aria-pressed','true');

function Page({actor = user, context, onAudit = () => {}}) {
  const [tab,setTab] = useAccountingTab(actor,context);
  const role = context?.selectedCompany?.role || actor.role;
  return <>
    <output data-testid="tab">{tab}</output>
    <AccountingTabsNav role={role} accountingTab={tab} setAccountingTab={setTab}
      setShowForm={() => {}} loadAuditLog={onAudit} isLeadership={role !== 'бухгалтер'} />
    <button onClick={() => setTab('supplierDocs')}>Прямая ссылка</button>
  </>;
}

beforeEach(() => {
  for (const k of Object.keys(localStorage)) if (k.startsWith(ACCOUNTING_TAB_PREFIX)) localStorage.removeItem(k);
});
afterEach(() => {
  for (const k of Object.keys(localStorage)) if (k.startsWith(ACCOUNTING_TAB_PREFIX)) localStorage.removeItem(k);
});

test.each(['директор','бухгалтер'])('closing restores from same membership after remount (%s)', role => {
  const context = contextFor(2,role);
  const first = render(<Page context={context}/>);
  selected('Сводка');
  click('Расчёты с людьми');
  selected('Закрытие');
  expect(localStorage.getItem(key(7,2,role))).toBe('performerClosing');
  first.unmount();
  render(<Page context={context}/>);
  selected('Расчёты с людьми');
  selected('Закрытие');
  click('Прямая ссылка');
  selected('Документы поставщиков');
  expect(localStorage.getItem(key(7,2,role))).toBe('supplierDocs');
});

test('different company, user and role never restore another selection; return restores own tab', () => {
  const a = contextFor(2);
  const b = contextFor(3);
  const {rerender} = render(<Page context={a}/>);
  click('Расчёты с людьми');
  selected('Закрытие');
  rerender(<Page context={b}/>);
  selected('Сводка');
  click('Деньги');
  click('Касса');
  selected('Касса');
  rerender(<Page context={a} actor={{...user,id:8}}/>);
  selected('Сводка');
  rerender(<Page context={contextFor(2,'зам_директора')}/>);
  selected('Сводка');
  click('Расчёты с людьми');
  selected('Авансовые отчёты');
  rerender(<Page context={a}/>);
  selected('Закрытие');
  rerender(<Page context={b}/>);
  selected('Касса');
});

test.each([
  ['performerClosing','зам_директора'],
  ['salary','зам_директора'],
  ['cash','зам_директора'],
  ['audit','директор'],
  ['missing-tab','директор'],
])('only permitted ordinary saved tabs are restored (%s / %s)', (stored, role) => {
  localStorage.setItem(key(7,2,role),stored);
  render(<Page context={contextFor(2,role)}/>);
  selected('Сводка');
});

test('loading, inactive, mismatch, error and aggregate views never restore the company preference', () => {
  localStorage.setItem(key(7,2,'директор'),'performerClosing');
  const a = contextFor(2);
  const {rerender} = render(<Page context={contextFor(2,'директор',{loading:true})}/>);
  selected('Сводка');
  rerender(<Page context={a}/>);
  selected('Закрытие');
  for (const context of [
    contextFor(2,'директор',{selectedCompany:{companyId:2,role:'директор',active:false}}),
    contextFor(2,'директор',{selectedCompany:{companyId:3,role:'директор'}}),
    contextFor(2,'директор',{context:null}),
    contextFor(2,'директор',{error:'not available'}),
    contextFor(2,'директор',{mode:'all_companies',selectedCompany:null,selectedCompanyId:null}),
  ]) {
    rerender(<Page context={context}/>);
    selected('Сводка');
  }
  click('Деньги');
  selected('Платежи');
  expect(localStorage.getItem(key(7,2,'директор'))).toBe('performerClosing');
  rerender(<Page context={a}/>);
  selected('Закрытие');
});

test('audit opens with its ordinary explicit action but starts on summary after reload', () => {
  const onAudit = jest.fn(), context = contextFor(2);
  const first = render(<Page context={context} onAudit={onAudit}/>);
  click('Контроль');
  click('Аудит');
  expect(onAudit).toHaveBeenCalledTimes(1);
  selected('Аудит');
  expect(localStorage.getItem(key(7,2,'директор'))).toBe('summary');
  first.unmount();
  render(<Page context={context} onAudit={onAudit}/>);
  selected('Сводка');
  expect(onAudit).toHaveBeenCalledTimes(1);
});

test('browser with denied localStorage still navigates', () => {
  const get = jest.spyOn(Storage.prototype,'getItem').mockImplementation(() => { throw Error('denied'); });
  const put = jest.spyOn(Storage.prototype,'setItem').mockImplementation(() => { throw Error('denied'); });
  try {
    render(<Page context={contextFor(2)}/>);
    selected('Сводка');
    click('Расчёты с людьми');
    selected('Закрытие');
  } finally { get.mockRestore(); put.mockRestore(); }
});
