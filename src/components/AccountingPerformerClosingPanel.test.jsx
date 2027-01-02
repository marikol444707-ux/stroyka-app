import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AccountingPerformerClosingPanel, { workBusinessDate } from './AccountingPerformerClosingPanel';
import { promptAction } from '../utils/actionDialogs';

jest.mock('../utils/actionDialogs', () => ({
  confirmAction: jest.fn(),
  promptAction: jest.fn(),
}));

test('uses Moscow business date for confirmed ЖПР timestamps near midnight UTC', () => {
  expect(workBusinessDate('2026-12-31T23:36:00Z')).toBe('2027-01-01');
  expect(workBusinessDate('2027-01-01')).toBe('2027-01-01');
});

function show(payments) {
  const month = new Date().toISOString().slice(0, 7);
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} listSearch=""
    matchSearch={() => true} staff={[]} workJournal={[{ id: 1, status: 'Подтверждено',
      date: month + '-01', project: 'Объект', masterName: 'Иван', masterId: 1, masterStaffId: 1, roomName: 'Комната',
      workPackage: 'Основная', executionTotal: 200, quantity: 1 }]}
    projectPayments={payments.map(row => ({ projectName: 'Объект', workPackage: 'Основная', staffId: 1,
      note: 'Выплата исполнителю: Иван · ' + month + ' · Основная', ...row }))} />);
}

test.each([['payment', 100], ['reversal', -100]])('ledger %s never counts as performer payment', (operationKind, amount) => {
  show([{ sourceKind: 'supplier_payment_ledger', operationKind, amount }]);
  expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent(/^0,00 ₽ \/ 200,00 ₽$/);
});

test('legacy performer payment still reduces payable', () => {
  show([{ amount: -100 }]);
  expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent(/^100,00 ₽ \/ 100,00 ₽$/);
});

test.each(['Иван', 'Старое имя'])('advance to one exact employee is not deducted from a namesake (%s)', givenTo => {
  const month = new Date().toISOString().slice(0, 7);
  const work = { status: 'Подтверждено', date: month + '-01', project: 'Объект',
    masterName: 'Иван', roomName: 'Комната', workPackage: 'Основная', executionTotal: 200, quantity: 1 };
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} listSearch=""
    matchSearch={() => true} staff={[{ id: 1, name: 'Иван' }, { id: 2, name: 'Иван' }]}
    workJournal={[{ ...work, id: 1, masterId: 2, masterStaffId: 1 }, { ...work, id: 2, masterId: 1, masterStaffId: 2 }]}
    accountablePayments={[{ id: 9, companyId: 4, projectName: 'Объект', givenToId: 1, givenTo,
      date: month + '-01', amount: 100, paymentKind: 'salary_advance', revision: 1, allocations: [{actId: 10, amount: 100}] }]} projectPayments={[]}
    interimActs={[{id:10,companyId:4,masterId:1,project:'Объект',workPackage:'Основная',periodStart:month+'-01',periodEnd:new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10),advanceAmount:100,paidAmount:0}]} />);
  const balances = screen.getAllByText('Выплачено / остаток').map(node => node.parentElement.querySelector('b').textContent);
  expect(balances).toEqual(['0,00 ₽ / 100,00 ₽', '0,00 ₽ / 200,00 ₽']);
  expect(screen.getByText('Зачтённые зарплатные авансы').parentElement).toHaveTextContent('100,00 ₽');
});

const closingWork = overrides => ({
  id: 1, status: 'Подтверждено', date: new Date().toISOString().slice(0, 7) + '-01',
  project: 'Объект', masterName: 'Иван', masterId: 1, masterStaffId: 1, roomName: 'Комната',
  executionTotal: 200, quantity: 1, ...overrides,
});
const closingPanel = workJournal => <AccountingPerformerClosingPanel C={{}} card={{}} inp={{}}
  projects={[]} staff={[]} listSearch="" workJournal={workJournal} />;

test.each([
  { roomName: 'Без помещения' },
  { roomName: '' },
  { roomName: null },
])('a confirmed line without a room stays in the closing: %j', room => {
  render(closingPanel([closingWork(room)]));
  expect(screen.queryByText(/Не попадут в акт:/)).not.toBeInTheDocument();
  expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent('0,00 ₽ / 200,00 ₽');
});

test('a confirmed line without an execution sum stays out of the act', () => {
  render(closingPanel([closingWork({ executionTotal: 0 })]));
  expect(screen.getByText(/Не попадут в акт:/)).toHaveTextContent('1 подтверждённых строк без исполнительской суммы');
  expect(screen.getByText('Зафиксировать месяц')).toBeDisabled();
});

test('warning counts only excluded legacy confirmed works in the closing month, once per work', () => {
  render(closingPanel([
    closingWork({ id: 1, roomName: 'Без помещения', executionTotal: 0 }),
    closingWork({ id: 2, executionTotal: 0 }),
    closingWork({ id: 3, roomName: 'Без помещения', status: 'На проверке' }),
    closingWork({ id: 4, roomName: 'Без помещения', confirmedAt: '2001-01-01' }),
    closingWork({ id: 5, roomName: 'Без помещения', settlementVersion: 2 }),
    closingWork({ id: 6 }),
  ]));
  expect(screen.getByText(/Не попадут в акт:/)).toHaveTextContent('2 подтверждённых строк');
  expect(screen.getAllByText('Выплачено / остаток')).toHaveLength(1);
});

test('one salary advance manually split between two packages is deducted once, including a prior-month issue', () => {
  const month = new Date().toISOString().slice(0,7);
  const end = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
  const works = ['Отделка','Электрика'].map((workPackage,i)=>closingWork({id:i+1,masterId:1,workPackage}));
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={works} accountablePayments={[{id:9,companyId:4,givenToId:1,givenTo:'Иван',projectName:'Объект',
      amount:100,date:'2001-01-01',paymentKind:'salary_advance',revision:2,allocations:[{actId:10,amount:60},{actId:11,amount:40}]}]}
    interimActs={works.map((w,i)=>({id:10+i,companyId:4,masterId:1,project:w.project,workPackage:w.workPackage,
      periodStart:month+'-01',periodEnd:end,totalAmount:200,paidAmount:0,advanceAmount:i?40:60}))} />);
  expect(screen.getByText('Зачтённые зарплатные авансы').parentElement.querySelector('b')).toHaveTextContent(/^100,00 ₽$/);
  expect(screen.getByText('К выплате').parentElement.querySelector('b')).toHaveTextContent(/^300,00 ₽$/);
  expect(screen.getAllByText('Выплачено / остаток').map(n=>n.parentElement.querySelector('b').textContent)).toEqual(['0,00 ₽ / 140,00 ₽','0,00 ₽ / 160,00 ₽']);
});

test.each(['expense','unclassified','salary_advance'])('unallocated %s does not reduce earned wages', paymentKind=>{
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[closingWork({masterId:1})]} accountablePayments={[{id:9,companyId:4,givenToId:1,givenTo:'Иван',projectName:'Объект',
      amount:100,date:new Date().toISOString().slice(0,7)+'-01',paymentKind,revision:0,allocations:[]}]} />);
  expect(screen.getByText('Зачтённые зарплатные авансы').parentElement.querySelector('b')).toHaveTextContent(/^0,00 ₽$/);
  expect(screen.getByText('К выплате').parentElement.querySelector('b')).toHaveTextContent(/^200,00 ₽$/);
});

test('closing preserves cents from a confirmed manual allocation',()=>{
  const month=new Date().toISOString().slice(0,7);
  const end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[closingWork({masterId:1})]} interimActs={[{id:10,companyId:4,masterId:1,project:'Объект',workPackage:'Основная',periodStart:month+'-01',periodEnd:end,totalAmount:200,paidAmount:0,advanceAmount:0.15}]}/>);
  expect(screen.getByText('Зачтённые зарплатные авансы').parentElement.querySelector('b')).toHaveTextContent('0,15 ₽');
  expect(screen.getByText('К выплате').parentElement.querySelector('b')).toHaveTextContent('199,85 ₽');
});

test('paid short-period act settles its own journal rows once, daily reports do not create debt', () => {
  const work = closingWork({id:7, workPackage:'Основная'});
  const act = {masterId:1, project:work.project, workPackage:work.workPackage, workJournalIds:'[7]',
    totalAmount:200, periodStart:work.date, periodEnd:work.date};
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[work]} interimActs={[{...act,id:1,sourceType:'daily_work',paidAmount:0},
      {...act,id:2,status:'Оплачен',paidAmount:200},{...act,id:3,paidAmount:200,workJournalIds:'[8]'}]} />);
  expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent('200,00 ₽ / 0,00 ₽');
  expect(screen.getByText('Выплатить').closest('button')).toBeDisabled();
});

test('already acted journal rows stay visible and are not posted into a second act', async () => {
  const month = new Date().toISOString().slice(0, 7);
  const work = closingWork({ id: 7, masterId: 1, workPackage: 'Основная' });
  const extra = closingWork({ id: 8, masterId: 1, workPackage: 'Основная', executionTotal: 50 });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[work, extra]} interimActs={[{
      id: 4, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Подписан',
      workJournalIds: [7], periodStart: month + '-01', periodEnd: month + '-01',
    }]} />);
  fireEvent.click(screen.getByText('Иван', { selector: 'b' }));
  expect(screen.getByText('В акте №4')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Сохранить'));
  await screen.findByText('Сохранить');
  expect(global.fetch).toHaveBeenCalled();
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body.workJournalIds).toEqual([8]);
  expect(body.totalAmount).toBe(50);
});

test('backend refusal about a repeated journal claim is shown in Russian', async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: false,
    json: async () => ({ detail: 'Одна или несколько работ ЖПР уже включены в другой акт' }),
  });
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[closingWork({ masterId: 1 })]} />);
  fireEvent.click(screen.getByText('Сохранить'));
  expect(await screen.findByText(/уже включены в другой акт/)).toBeInTheDocument();
});

test('two advances and two payments leave one remainder from an 80000 accrual', () => {
  const month = new Date().toISOString().slice(0, 7);
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[closingWork({masterId: 1, executionTotal: 80000})]}
    interimActs={[{id: 10, companyId: 4, masterId: 1, project: 'Объект', workPackage: 'Основная',
      periodStart: month + '-01', periodEnd: end, status: 'Подписан', totalAmount: 80000,
      paidAmount: 30000, advanceAmount: 20000, workJournalIds: [1]}]} />);
  expect(screen.getByText('К выплате').parentElement.querySelector('b')).toHaveTextContent('30 000,00 ₽');
});

test('a namesake payment without the same staff id is ignored', () => {
  const month = new Date().toISOString().slice(0, 7);
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} listSearch=""
    staff={[{id: 1, name: 'Иван'}, {id: 2, name: 'Иван'}]}
    workJournal={[closingWork({masterId: 1, masterStaffId: 1, executionTotal: 50000})]}
    projectPayments={[{amount: -20000, staffId: 2, projectName: 'Объект', workPackage: 'Основная',
      note: 'Выплата исполнителю: Иван · ' + month + ' · Основная'}]} />);
  expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent('0,00 ₽ / 50 000,00 ₽');
});

test('closing shows only the reimbursement linked to this employee, company and project', () => {
  const work = closingWork({masterStaffId: 31, masterId: 8, projectId: 15, companyId: 2});
  const base = {date: work.date, projectName: 'Объект', companyId: 2, projectId: 15,
    employeeId: 31, employeeName: 'Иван', status: 'Возмещено', amount: 20};
  render(<AccountingPerformerClosingPanel C={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[work]} ownExpenses={[
      {...base, employeeName:'Прежнее имя', amount: 13.45}, {...base, employeeId: 8},
      {...base, projectName:'', projectId:null}, {...base, projectId:16}, {...base, companyId:3},
      {...base, status:'Отклонено'},
    ]} />);
  fireEvent.click(screen.getByText('Иван', {selector: 'b'}));
  expect(screen.getByText(/Возмещенные траты за период/)).toHaveTextContent('13,45 ₽');
  expect(screen.getByText('Выплачено / остаток').parentElement).toHaveTextContent('0,00 ₽ / 200,00 ₽');
});

test('unlinked performer preserves accrual but cannot submit a zero staff id or borrow another account', () => {
  global.fetch = jest.fn();
  render(closingPanel([closingWork({masterId:31,masterStaffId:null,executionTotal:1764})]));
  expect(screen.getByText('К выплате').parentElement).toHaveTextContent('1 764,00 ₽');
  expect(screen.getByText(/групп без связанной карточки/)).toBeInTheDocument();
  expect(screen.getByText('Нет связи с сотрудником')).toBeInTheDocument();
  expect(screen.getByText('Сохранить')).toBeDisabled();
  expect(screen.getByText('Выплатить')).toBeDisabled();
  expect(screen.getByText('Зафиксировать месяц')).toBeDisabled();
  fireEvent.click(screen.getByText('Сохранить'));
  expect(global.fetch).not.toHaveBeenCalled();
  expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent('0,00 ₽ / 1 764,00 ₽');
});

test('registry preview and the expanded work table have separate accessible scroll regions', () => {
  const showPreview=jest.fn();
  render(<AccountingPerformerClosingPanel C={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[closingWork({executionTotal:1764})]} showPreview={showPreview}/>);
  const balance=screen.getByText('Выплачено / остаток').parentElement.querySelector('b');
  expect(balance.querySelectorAll('.performer-closing-money')).toHaveLength(2);
  fireEvent.click(screen.getByText('Иван',{selector:'b'}));
  expect(screen.getByRole('region',{name:'Работы исполнителя — горизонтальная прокрутка'})).toHaveAttribute('tabindex','0');
  fireEvent.click(screen.getByText('Печать реестра'));
  const root=document.createElement('div');
  root.innerHTML=showPreview.mock.calls[0][0];
  expect(root.querySelector('.performer-closing-scroll[tabindex="0"] .performer-closing-table')).not.toBeNull();
  expect(root.querySelectorAll('th')).toHaveLength(10);
});


test('a closing month requires a complete valid Russian period and preserves the previous confirmed filter',()=>{
 show([]);
 expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent('200,00 ₽');
 const field=screen.getByLabelText('Месяц закрытия');
 const current=field.value;
 fireEvent.change(field,{target:{value:''}});
 expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent('200,00 ₽');
 expect(screen.getByText('Введите мм.гггг. Применённый период: '+current+'.')).toBeInTheDocument();
 fireEvent.change(field,{target:{value:'01.2000'}});
 expect(screen.queryByText('Выплачено / остаток')).toBeNull();
 fireEvent.change(field,{target:{value:current}});
 expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent('200,00 ₽');
});

const monthBounds = () => {
  const month = new Date().toISOString().slice(0, 7);
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { month, start: month + '-01', end };
};

test('works accepted after a paid monthly act get a separate act and are not paid against the closed act', async () => {
  const { month, start, end } = monthBounds();
  const paidWork = closingWork({ id: 11, executionTotal: 2678, issuedSource: 'estimate' });
  const laterWork = closingWork({ id: 24, executionTotal: 433.88, issuedSource: 'manual', description: 'Разовая уборка' });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 30 }) });
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[paidWork, laterWork]} interimActs={[{
      id: 11, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Оплачен',
      periodStart: start, periodEnd: end, totalAmount: 2678, paidAmount: 2678, scanUrl: '/act-11.pdf',
      workJournalIds: [11],
    }]} />);
  expect(screen.getByText('Выплачено / остаток').parentElement.querySelector('b')).toHaveTextContent('2 678,00 ₽ / 433,88 ₽');
  fireEvent.click(screen.getByText('Выплатить'));
  expect(await screen.findByText(/Сначала сформируйте отдельный акт/)).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Сохранить'));
  await screen.findByText('Сохранить');
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch.mock.calls[0][0]).toContain('/interim-acts');
  expect(global.fetch.mock.calls[0][1].method).toBe('POST');
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body.workJournalIds).toEqual([24]);
  expect(body.totalAmount).toBe(433.88);
  expect(body.periodStart).toBe(start);
  expect(body.periodEnd).toBe(end);
  expect(month).toBeTruthy();
});

test('payment uses the signed follow-up act and ignores the already paid act', async () => {
  const { start, end } = monthBounds();
  promptAction.mockResolvedValue({ amount: '433.88' });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    refreshData={jest.fn()}
    workJournal={[
      closingWork({ id: 11, executionTotal: 2678 }),
      closingWork({ id: 24, executionTotal: 433.88, issuedSource: 'manual' }),
    ]} interimActs={[
      { id: 11, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Оплачен',
        periodStart: start, periodEnd: end, totalAmount: 2678, paidAmount: 2678, scanUrl: '/act-11.pdf', workJournalIds: [11] },
      { id: 30, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Подписан',
        periodStart: start, periodEnd: end, totalAmount: 433.88, paidAmount: 0, scanUrl: '/act-30.pdf', workJournalIds: [24] },
    ]} />);
  expect(screen.getByText('акт №11, акт №30')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Выплатить'));
  await screen.findByText('Выплатить');
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch.mock.calls[0][0]).toContain('/interim-acts/30/pay');
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).amount).toBe(433.88);
});

test('unsigned follow-up act cannot be paid and a paid act is not reused', async () => {
  const { start, end } = monthBounds();
  global.fetch = jest.fn();
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[
      closingWork({ id: 11, executionTotal: 2678 }),
      closingWork({ id: 24, executionTotal: 433.88 }),
    ]} interimActs={[
      { id: 11, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Оплачен',
        periodStart: start, periodEnd: end, totalAmount: 2678, paidAmount: 2678, scanUrl: '/act-11.pdf', workJournalIds: [11] },
      { id: 30, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Новый',
        periodStart: start, periodEnd: end, totalAmount: 433.88, paidAmount: 0, workJournalIds: [24] },
    ]} />);
  fireEvent.click(screen.getByText('Выплатить'));
  expect(await screen.findByText(/подпишите акт №30/)).toBeInTheDocument();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('a draft monthly act can still be amended with later confirmed work', async () => {
  const { start, end } = monthBounds();
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[closingWork({ id: 1 }), closingWork({ id: 2, executionTotal: 50 })]}
    interimActs={[{
      id: 8, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Новый',
      periodStart: start, periodEnd: end, totalAmount: 200, paidAmount: 0, workJournalIds: [1],
    }]} />);
  fireEvent.click(screen.getByText('Дополнить'));
  await screen.findByText('Дополнить');
  expect(global.fetch.mock.calls[0][0]).toContain('/interim-acts/8');
  expect(global.fetch.mock.calls[0][1].method).toBe('PUT');
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).workJournalIds).toEqual([1, 2]);
});


test('a short-period draft is not amended with work outside its period', async () => {
  const { month, start, end } = monthBounds();
  const dayTen = month + '-10';
  const dayTwenty = month + '-20';
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 31 }) });
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[
      closingWork({ id: 1, date: dayTen, executionTotal: 200 }),
      closingWork({ id: 2, date: dayTwenty, executionTotal: 50 }),
    ]} interimActs={[{
      id: 8, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Новый',
      periodStart: start, periodEnd: dayTen, totalAmount: 200, paidAmount: 0, workJournalIds: [1],
    }]} />);
  expect(screen.getByText('Сохранить')).toBeInTheDocument();
  expect(screen.queryByText('Дополнить')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Сохранить'));
  await screen.findByText('Сохранить');
  expect(global.fetch.mock.calls[0][0]).toContain('/interim-acts');
  expect(global.fetch.mock.calls[0][1].method).toBe('POST');
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).workJournalIds).toEqual([2]);
  expect(end).toBeTruthy();
});

test('all work in paid and follow-up acts does not keep a non-functional amend action', () => {
  const { start, end } = monthBounds();
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    workJournal={[
      closingWork({ id: 11, executionTotal: 2678 }),
      closingWork({ id: 24, executionTotal: 433.88 }),
    ]} interimActs={[
      { id: 11, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Оплачен',
        periodStart: start, periodEnd: end, totalAmount: 2678, paidAmount: 2678, scanUrl: '/act-11.pdf', workJournalIds: [11] },
      { id: 30, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Новый',
        periodStart: start, periodEnd: end, totalAmount: 433.88, paidAmount: 0, workJournalIds: [24] },
    ]} />);
  expect(screen.getByText('акт №11, акт №30')).toBeInTheDocument();
  expect(screen.queryByText('Дополнить')).not.toBeInTheDocument();
});

test('legacy signed act without journal links can pay its remaining balance', async () => {
  const { start, end } = monthBounds();
  promptAction.mockResolvedValue({ amount: '100' });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    refreshData={jest.fn()}
    workJournal={[closingWork({ id: 1, executionTotal: 500 })]}
    interimActs={[{
      id: 40, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Оплачен',
      periodStart: start, periodEnd: end, totalAmount: 500, paidAmount: 400, scanUrl: '/legacy.pdf',
      workJournalIds: [],
    }]} />);
  fireEvent.click(screen.getByText('Выплатить'));
  await screen.findByText('Выплатить');
  expect(global.fetch.mock.calls[0][0]).toContain('/interim-acts/40/pay');
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).amount).toBe(100);
});

test('creating and paying a closing act refreshes accounting totals immediately', async () => {
  const { start, end } = monthBounds();
  const refreshData = jest.fn().mockResolvedValue(undefined);
  promptAction.mockResolvedValue({ amount: '200' });
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 51 }) });
  const view = render(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    refreshData={refreshData}
    workJournal={[closingWork({ id: 1, executionTotal: 200 })]}
    interimActs={[]} />);
  fireEvent.click(screen.getByText('Сохранить'));
  await screen.findByText('Сохранить');
  expect(refreshData).toHaveBeenCalledWith('accounting', {afterWrite: true});
  refreshData.mockClear();
  view.rerender(<AccountingPerformerClosingPanel C={{}} card={{}} inp={{}} projects={[]} staff={[]} listSearch=""
    refreshData={refreshData}
    workJournal={[closingWork({ id: 1, executionTotal: 200 })]}
    interimActs={[{
      id: 51, masterId: 1, project: 'Объект', workPackage: 'Основная', status: 'Подписан',
      periodStart: start, periodEnd: end, totalAmount: 200, paidAmount: 0, scanUrl: '/act-51.pdf',
      workJournalIds: [1], confirmedRemainingAmount: 200,
    }]} />);
  fireEvent.click(screen.getByText('Выплатить'));
  await screen.findByText('Выплатить');
  expect(refreshData).toHaveBeenCalledWith('accounting', {afterWrite: true});
});
