import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import DashboardPage from './DashboardPage';
import { projectPaymentSignedAmountValue } from '../../utils/projectPaymentUtils';

const mockTopBar = jest.fn(() => <div data-testid="dashboard-top-bar" />);
const mockStatsGrid = jest.fn(() => null);
jest.mock('../../components/DashboardStatsGrid', () => props => mockStatsGrid(props));
jest.mock('../../app/lazyComponents', () => ({
  DashboardActivityPanel: () => null,
  DashboardDirectorAiPanel: () => null,
  DashboardProductionSummaryPanel: () => null,
  DashboardSupplyPanel: () => null,
}));

jest.mock('../../components/DashboardTopBar', () => (props) => mockTopBar(props));
jest.mock('./useLatestDirectorDailyBrief', () => ({
  useLatestDirectorDailyBrief: () => ({}),
}));
jest.mock('./useDirectorSummary', () => ({
  useDirectorSummary: () => ({
    state: {status: 'idle', data: null, error: ''},
    recordsState: {metric: '', status: 'idle', data: null, error: ''},
    openMetric: () => {},
    closeMetric: () => {},
  }),
}));

test.each(['Аванс', 'Оплата счёта', 'Оплата бригаде'])('dashboard nets ledger reversal regardless of reason %s', note => {
  mockStatsGrid.mockClear();
  render(<DashboardPage ui={{ C: {} }} data={{ initialDataLoaded: true, user: {},
    projectPayments: [{ sourceKind: 'supplier_payment_ledger', operationKind: 'payment', amount: 100, note },
      { sourceKind: 'supplier_payment_ledger', operationKind: 'reversal', amount: -100, note }] }}
    actions={{ projectPaymentSignedAmount: projectPaymentSignedAmountValue }} />);
  expect(mockStatsGrid.mock.calls[0][0].totalExpenses).toBe(0);
});

test('dashboard counts a linked wagon delivery once', () => {
  mockStatsGrid.mockClear();
  render(<DashboardPage ui={{ C: {} }} data={{ initialDataLoaded: true, user: {},
    manualExpenses: [
      { id: 15, amount: 15000, source: 'manual' },
      { id: 16, amount: 15000, source: 'own_expense', ownExpenseId: 4 },
    ],
    projectPayments: [{
      amount: -15000, expenseId: 15, ownExpenseId: 4,
      note: 'Возмещение «Доставка вагона.» — Директор',
    }] }}
    actions={{ projectPaymentSignedAmount: projectPaymentSignedAmountValue }} />);
  expect(mockStatsGrid.mock.calls[0][0].totalExpenses).toBe(15000);
});

test('dashboard keeps legacy brigade and act expenses', () => {
  mockStatsGrid.mockClear();
  render(<DashboardPage ui={{ C: {} }} data={{ initialDataLoaded: true, user: {},
    projectPayments: [{ amount: 20, note: 'Оплата бригаде' }, { amount: 30, note: 'Выплата исполнителю по акту' }] }}
    actions={{ projectPaymentSignedAmount: projectPaymentSignedAmountValue }} />);
  expect(mockStatsGrid.mock.calls[0][0].totalExpenses).toBe(50);
});

describe('DashboardPage notifications wiring', () => {
  beforeEach(() => {
    mockTopBar.mockClear();
  });

  it('passes the notification reader from actions to the top bar', () => {
    const myNotifications = jest.fn(() => [{ id: 'notice-1' }]);

    render(
      <DashboardPage
        actions={{ myNotifications }}
        data={{ initialDataLoaded: false }}
        ui={{}}
      />,
    );

    expect(mockTopBar).toHaveBeenCalled();
    expect(mockTopBar.mock.calls[0][0].myNotifications).toBe(myNotifications);
  });
});

test.each(['менеджер_crm','технадзор','стройконтроль','прораб','главный_инженер','директор','зам_директора','сметчик','бухгалтер'])('financial cards for %s', role => {
  mockStatsGrid.mockClear();
  render(<DashboardPage ui={{C:{}}} data={{initialDataLoaded:true,user:{role}}} actions={{}} />);
  expect(mockStatsGrid.mock.calls[0][0].showMoney).toBe(!['менеджер_crm','технадзор','стройконтроль','прораб','главный_инженер'].includes(role));
});

test.each([
  [[{progress:5}], 5, 'Ручная оценка'],
  [[{progress:5,estimateSummary:{source:'confirmed',percent:0}}], 0, 'По подтверждённым записям ЖПР (журнала производства работ)'],
  [[{progress:5},{estimateSummary:{source:'confirmed',percent:1}}], 3, 'По журналу и ручным оценкам'],
  [[{progress:5,estimateSummary:{source:'unlinked',percent:null}}], null, 'Не все объекты рассчитаны'],
])('dashboard identifies the source of the percentage %j', (items, avgProg, progressLabel) => {
  mockStatsGrid.mockClear();
  const projects = items.map((item,i) => ({id:i+1, name:'Объект '+i, status:'В работе', ...item}));
  const {getAllByText} = render(<DashboardPage ui={{C:{}}} data={{initialDataLoaded:true,user:{role:'прораб'},projects}}
    actions={{projectPlanDone: p => ({source:'manual', percent:p.progress})}}/>);
  expect(mockStatsGrid.mock.calls[0][0]).toMatchObject({avgProg,progressLabel});
  if (items[0].progress && !items[0].estimateSummary) expect(getAllByText('Ручная оценка').length).toBeGreaterThan(0);
});


test('dashboard does not confuse missing progress with low progress', () => {
  const {rerender} = render(<DashboardPage ui={{C:{},isMobile:true}} data={{initialDataLoaded:true,user:{role:'директор'},projects:[{id:1,name:'Не рассчитан',status:'В работе',estimateSummary:{source:'unlinked',percent:null}}]}} actions={{}}/>);
  expect(screen.queryByText(/AI: низкий темп/)).toBeNull();
  rerender(<DashboardPage ui={{C:{},isMobile:true}} data={{initialDataLoaded:true,user:{role:'директор'},projects:[{id:1,name:'Рассчитан',status:'В работе',estimateSummary:{source:'confirmed',percent:0}}]}} actions={{}}/>);
  expect(screen.getByText(/AI: низкий темп/)).toBeInTheDocument();
});

test('opening one of two identically named sites selects its ID after navigation clears the old card', () => {
  const setExpandedProject = jest.fn();
  const navigateTo = jest.fn(() => setExpandedProject(null));
  render(<DashboardPage ui={{C:{}}} data={{initialDataLoaded:true, user:{role:'директор'}, projects:[
    {id:17, name:'Корпус', client:'Заказчик 1', status:'В работе'},
    {id:48, name:'Корпус', client:'Заказчик 2', status:'В работе'},
  ]}} actions={{navigateTo, setExpandedProject}}/>);

  fireEvent.click(screen.getByText(/Заказчик 2/));
  expect(navigateTo).toHaveBeenCalledWith('projects');
  expect(setExpandedProject.mock.calls).toEqual([[null], [48]]);
});

test.each([['директор', false], ['зам_директора', true]])('leadership %s opens the five existing pages directly', (role, isMobile) => {
  const navigateTo = jest.fn();
  render(<DashboardPage ui={{C:{}, isMobile}} data={{initialDataLoaded:true, user:{role}}}
    actions={{navigateTo, canAccess: () => true}}/>);
  const links = within(screen.getByRole('navigation', {name:'Разделы компании'}));
  const sections = [['Снабжение', 'supply'], ['Склад', 'warehouse'], ['CRM', 'crm'], ['Сайт', 'site'], ['Мои траты', 'myexpenses']];
  expect(links.getAllByRole('button')).toHaveLength(sections.length);
  sections.forEach(([label, page]) => {
    fireEvent.click(links.getByRole('button', {name:label}));
    expect(navigateTo).toHaveBeenLastCalledWith(page);
  });
});

test('direct links follow the established menu filter and disappear outside leadership context', () => {
  const actions = {navigateTo: jest.fn(), canAccess: page => ['warehouse','myexpenses'].includes(page)};
  const view = (role, companyContext) => <DashboardPage ui={{C:{}}} data={{initialDataLoaded:true, user:{role}, companyContext}} actions={actions}/>;
  const {rerender} = render(view('директор'));
  const links = within(screen.getByRole('navigation', {name:'Разделы компании'}));
  expect(links.getAllByRole('button').map(button => button.textContent)).toEqual(['Склад', 'Мои траты']);
  rerender(view('директор', {loading:true}));
  expect(screen.queryByRole('navigation', {name:'Разделы компании'})).not.toBeInTheDocument();
  rerender(view('директор', {selectedCompany:{role:'бухгалтер'}}));
  expect(screen.queryByRole('navigation', {name:'Разделы компании'})).not.toBeInTheDocument();
  rerender(view('главный_инженер'));
  expect(screen.queryByRole('navigation', {name:'Разделы компании'})).not.toBeInTheDocument();
});

test('dashboard contains the real assignments entry only for permitted pages',()=>{
  const navigateTo=jest.fn();
  const data={initialDataLoaded:true,user:{id:7,role:'директор',companyId:12},aiTasks:[]};
  const view=allowed=><DashboardPage ui={{C:{}}} data={data}
    actions={{navigateTo,canAccess:page=>allowed && page==='assignments'}}/>;
  const {rerender}=render(view(true));
  fireEvent.click(screen.getByRole('button',{name:'Реестр поручений'}));
  expect(navigateTo).toHaveBeenCalledWith('assignments');
  rerender(view(false));
  expect(screen.queryByRole('region',{name:'Поручения на главной'})).not.toBeInTheDocument();
});
