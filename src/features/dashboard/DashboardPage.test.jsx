import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import DashboardPage from './DashboardPage';
import {CompanyTimeZone} from '../../utils/moscowTime';
import { projectPaymentSignedAmountValue } from '../../utils/projectPaymentUtils';
import { selectableActiveProjectsForUser } from '../../utils/accessUtils';

const mockTopBar = jest.fn(() => <div data-testid="dashboard-top-bar" />);
const mockStatsGrid = jest.fn(() => null);
const mockSupplyPanel = jest.fn(() => null);
const mockUseDirectorSummary = jest.fn();
jest.mock('../../components/DashboardStatsGrid', () => props => mockStatsGrid(props));
jest.mock('../../app/lazyComponents', () => ({
  DashboardActivityPanel: () => null,
  DashboardDirectorAiPanel: () => null,
  DashboardProductionSummaryPanel: () => null,
  DashboardSupplyPanel: props => mockSupplyPanel(props),
}));

jest.mock('../../components/DashboardTopBar', () => (props) => mockTopBar(props));
jest.mock('./useLatestDirectorDailyBrief', () => ({
  useLatestDirectorDailyBrief: () => ({}),
}));
jest.mock('./useDirectorSummary', () => ({
  useDirectorSummary: (...args) => mockUseDirectorSummary(...args),
}));

beforeEach(() => {
  mockUseDirectorSummary.mockReset();
  mockUseDirectorSummary.mockReturnValue({
    state: {status: 'idle', data: null, error: ''},
    recordsState: {metric: '', status: 'idle', data: null, error: ''},
    openMetric: () => {},
    closeMetric: () => {},
  });
});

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


test.each([
  [null, undefined, '—'],
  [0, '2027-01-02', '02.01.2027'],
  [50, '2027-01-02T20:00:00Z', '03.01.2027 01:00'],
  [95, '2027-12-10', '10.12.2027'],
])('director shows measured progress %s and local deadline without inferring pace', (percent,deadline,formatted) => {
  const project = {id:1,name:'Корпус',status:'В работе',deadline,
    estimateSummary:{source:percent === null ? 'unlinked' : 'confirmed',percent}};
  render(<CompanyTimeZone.Provider value="Asia/Yekaterinburg">
    <DashboardPage ui={{C:{},isMobile:true}} data={{initialDataLoaded:true,user:{role:'директор'},projects:[project]}} actions={{}}/>
  </CompanyTimeZone.Provider>);
  expect(screen.getByText('Срок · '+formatted)).toBeVisible();
  expect(screen.queryByText(/AI:|низкий темп|темп в норме|близко к сдаче/)).toBeNull();
  const bar = screen.queryByLabelText('Готовность объекта Корпус');
  if (percent === null) expect(bar).toBeNull();
  else expect(bar).toHaveAttribute('value',String(percent));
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

test.each(['главный_инженер','прораб'])('площадка %s — сроки, приёмка по ID и переходы без экономики', role => {
  const selectedCompany = {companyId:12,role};
  const user = {id:8,companyId:12,role,assignedProjects:[3,4,5,6,7]};
  const companyContext = {mode:'company',selectedCompanyId:12,selectedCompany};
  const projects = [
    {id:3,companyId:12,name:'Корпус',client:'А',deadline:'2027-02-03',budget:9876543},
    {id:4,company_id:12,name:'Корпус',client:'Б',deadline:'2027-03-07',progress:45},
    {id:5,companyId:13,name:'Чужая компания',deadline:'2020-01-01'},
    {id:6,companyId:12,name:'Завершённый',status:'Закрыт'},
    {id:7,companyId:12,name:'Без срока'},
    {id:8,companyId:12,name:'Не назначен'},
  ];
  const workJournal = [
    {projectId:4,status:'На проверке'}, {project_id:4,status:'Автоматически из сметы'},
    {projectId:4,status:'Подтверждено'}, {projectId:4,companyId:13,status:'На проверке'},
    {projectName:'Корпус',status:'На проверке'},
  ];
  let allowed=true;
  const navigateTo=jest.fn(), setExpandedProject=jest.fn(), setActiveTabGroup=jest.fn(), setActiveProjectTab=jest.fn(), setSupplyTab=jest.fn();
  const actions={canAccess:p=>allowed && ['supply','projects'].includes(p), setExpandedProject,
    setActiveTabGroup, setActiveProjectTab, navigateTo, setSupplyTab};
  const view=(changes={})=><DashboardPage data={{initialDataLoaded:true,projects,user,workJournal,
    companyContext:{...companyContext,...changes}}} ui={{C:{},isMobile:role==='прораб'}} actions={actions}/>;
  const {container,rerender}=render(view());
  const site=screen.getByRole('region',{name:'Работа на площадке'});
  const chief=role==='главный_инженер';
  expect(within(site).getByRole('heading',{name:chief?'Готовность к работам':'Сегодня на площадке'})).toBeInTheDocument();
  expect(container.textContent).not.toMatch(/Чужая компания|Не назначен|Завершённый|Экономика объекта|Бюджет|Прибыль|₽/);
  expect(within(site).getByText('Срок не указан')).toBeInTheDocument();
  expect(within(site).getByText('Работы к приёмке · 2')).toBeInTheDocument();
  const groups=within(site).getAllByRole('group',{name:'Работа на объекте: Корпус'});
  expect(groups).toHaveLength(2);
  const first=within(groups[0]).getAllByRole('button')[0];
  expect(first.textContent).toMatch(chief?/График|Карта руководителя/:/Журнал работ/);
  fireEvent.click(first);
  expect(setExpandedProject).toHaveBeenCalledWith(chief?3:4);
  expect(setActiveTabGroup).toHaveBeenCalledWith(chief?'object':'work');
  expect(setActiveProjectTab).toHaveBeenCalledWith(chief?first.textContent:'Производство работ');
  fireEvent.click(within(groups[1]).getByRole('button',{name:'Входной контроль'}));
  expect(setExpandedProject).toHaveBeenLastCalledWith(chief?4:3);
  expect(setActiveTabGroup).toHaveBeenLastCalledWith('materials');
  fireEvent.click(screen.getByRole('button',{name:'Поставки'}));
  const supply = within(screen.getByRole('navigation',{name:'Снабжение по объектам'}));
  expect(supply.queryByRole('button',{name:'Счета поставщиков'})).toBeNull();
  expect(supply.getAllByRole('button').map(b=>b.textContent)).toEqual(chief
    ? ['Заявки','Поставки'] : ['Заявки','Поставки','На подтверждение','Поставщики']);
  if (!chief) {
    fireEvent.click(supply.getByRole('button',{name:'На подтверждение'}));
    expect(setSupplyTab).toHaveBeenLastCalledWith('inbox');
    fireEvent.click(supply.getByRole('button',{name:'Поставщики'}));
    expect(setSupplyTab).toHaveBeenLastCalledWith('suppliers');
  }
  expect(setSupplyTab).toHaveBeenCalledWith('deliveries');
  allowed=false;
  fireEvent.click(first);
  fireEvent.click(screen.getByRole('button',{name:'Заявки'}));
  fireEvent.click(screen.getByRole('button',{name:'Все объекты (3)'}));
  expect(navigateTo).toHaveBeenCalledTimes(chief ? 3 : 5);
  allowed=true;
  for (const change of [{loading:true},{error:true},{mode:'all_companies'},{selectedCompanyId:13},
    {selectedCompany:{...selectedCompany,active:false}},{selectedCompany:{companyId:12,role:'сметчик'}}]) {
    rerender(view(change));
    expect(screen.queryByRole('region',{name:'Работа на площадке'})).toBeNull();
  }
});

test.each(['главный_инженер','прораб'])('поиск на площадке — объекты за первой группой и выбор по номеру (%s)', role => {
  const projects = [
    ...Array.from({length:6}, (_, i) => ({id:i+1, companyId:12, name:'Ангар ' + (i+1)})),
    {id:7, companyId:12, name:'Цех ёмкостей'}, {id:8, companyId:12, name:'Цех ёмкостей'},
    {id:9, companyId:12, name:'Цех закрытый', status:'Закрыт'},
    {id:10, companyId:13, name:'Цех другой компании'}, {id:11, companyId:12, name:'Цех вне назначения'},
  ];
  const isMobile = role === 'прораб';
  let allowed = true;
  const actions = {canAccess:p=>allowed && p==='projects', navigateTo:jest.fn(), setExpandedProject:jest.fn(),
    setActiveTabGroup:jest.fn(), setActiveProjectTab:jest.fn()};
  const view = (id=4,companyId=12) => <DashboardPage ui={{C:{},isMobile}} actions={actions}
    data={{initialDataLoaded:true, projects, user:{id,companyId,role,assignedProjects:[1,2,3,4,5,6,7,8,9,10]},
      companyContext:{mode:'company',selectedCompanyId:companyId,selectedCompany:{companyId,role}}}}/>;
  const {rerender} = render(view());
  const site = () => within(screen.getByRole('region',{name:'Работа на площадке'}));
  const search = value => fireEvent.change(site().getByRole('searchbox'),{target:{value}});
  expect(site().getAllByRole('group')).toHaveLength(isMobile ? 3 : 5);
  fireEvent.click(site().getByRole('button',{name:/Показать ещё/}));
  expect(site().getAllByRole('group')).toHaveLength(isMobile ? 6 : 8);
  expect(document.activeElement).toHaveTextContent(isMobile ? 'Ангар 4' : 'Ангар 6');
  search('ангар');
  expect(site().getAllByRole('group')).toHaveLength(isMobile ? 3 : 5);
  search('  ЦЕХ  емкостей ');
  expect(site().getByRole('status')).toHaveTextContent('Найдено 2 из 8');
  search('№ 8');
  const controls = within(site().getByRole('group'));
  const first = controls.getAllByRole('button')[0];
  fireEvent.click(first);
  expect(actions.setExpandedProject).toHaveBeenCalledWith(8);
  expect(actions.setActiveTabGroup).toHaveBeenCalledWith(isMobile ? 'work' : 'object');
  expect(actions.setActiveProjectTab).toHaveBeenCalledWith(isMobile ? 'Производство работ' : first.textContent);
  allowed = false;
  fireEvent.click(controls.getByRole('button',{name:'Входной контроль'}));
  expect(actions.setExpandedProject).toHaveBeenCalledTimes(1);
  allowed = true;
  for (const value of ['№9','№10','№11']) {
    search(value);
    expect(site().getByRole('status')).toHaveTextContent('Объект не найден');
    expect(site().queryByRole('group')).toBeNull();
  }
  fireEvent.click(site().getByRole('button',{name:'Очистить поиск'}));
  expect(site().getByRole('searchbox')).toHaveFocus();
  search('ангар');
  rerender(view(5));
  expect(site().getByRole('searchbox')).toHaveValue('');
  search('ангар');
  rerender(view(5,13));
  expect(site().queryByRole('searchbox')).toBeNull();
  expect(site().getByText('Цех другой компании')).toBeInTheDocument();
});

test.each([['главный_инженер', false], ['прораб', true]])('site role %s opens the work and inspection tabs of the exact object', (role, isMobile) => {
  const setExpandedProject = jest.fn();
  const setActiveProjectTab = jest.fn();
  const setActiveTabGroup = jest.fn();
  const navigateTo = jest.fn(() => {
    setExpandedProject(null);
    setActiveProjectTab('Общее');
    setActiveTabGroup('object');
  });
  render(<DashboardPage ui={{C:{}, isMobile}} data={{initialDataLoaded:true, user:{role}, projects:[
    {id:17, name:'Корпус', client:'Тестовый заказчик 1', status:'В работе'},
    {id:48, name:'Корпус', client:'Тестовый заказчик 2', status:'В работе'},
    {id:61, name:'Архив', archived:true, status:'Завершён'},
  ]}} actions={{navigateTo, setExpandedProject, setActiveProjectTab, setActiveTabGroup, canAccess: page=>page==='projects'}}/>);
  const groups = screen.getAllByRole('group', {name:'Работа на объекте: Корпус'});
  expect(groups).toHaveLength(2);
  expect(screen.queryByRole('group', {name:'Работа на объекте: Архив'})).not.toBeInTheDocument();
  fireEvent.click(within(groups[1]).getByRole('button', {name:'Журнал работ'}));
  expect(navigateTo.mock.calls).toEqual([['projects']]);
  expect(setExpandedProject.mock.calls).toEqual([[null], [48]]);
  expect(setActiveProjectTab.mock.calls).toEqual([['Общее'], ['Производство работ']]);
  expect(setActiveTabGroup.mock.calls).toEqual([['object'], ['work']]);
  fireEvent.click(within(groups[0]).getByRole('button', {name:'Входной контроль'}));
  expect(navigateTo.mock.calls).toEqual([['projects'], ['projects']]);
  expect(setExpandedProject.mock.calls.slice(-2)).toEqual([[null], [17]]);
  expect(setActiveProjectTab.mock.calls.slice(-2)).toEqual([['Общее'], ['Входной контроль']]);
  expect(setActiveTabGroup.mock.calls.slice(-2)).toEqual([['object'], ['materials']]);
  expect(mockStatsGrid.mock.calls.slice(-1)[0][0].showMoney).toBe(false);
});

test.each(['главный_инженер','прораб'])('site role %s opens the existing supply queues without extra panels on mobile', role => {
  const actions = {navigateTo:jest.fn(), setSupplyTab:jest.fn(), setShowSupplyForm:jest.fn(),
    setShowForm:jest.fn(), canAccess: page=>page==='supply'};
  render(<DashboardPage ui={{C:{},isMobile:true}} data={{initialDataLoaded:true,user:{role}}} actions={actions}/>);
  const links = within(screen.getByRole('navigation',{name:'Снабжение по объектам'}));
  fireEvent.click(links.getByRole('button',{name:'Заявки'}));
  fireEvent.click(links.getByRole('button',{name:'Поставки'}));
  expect(actions.navigateTo.mock.calls).toEqual([['supply'],['supply']]);
  expect(actions.setSupplyTab.mock.calls).toEqual([['all'],['deliveries']]);
  expect(actions.setShowSupplyForm.mock.calls).toEqual([[false],[false]]);
  expect(actions.setShowForm.mock.calls).toEqual([[false],[false]]);
  expect(screen.queryByRole('button',{name:'Журнал работ'})).not.toBeInTheDocument();
});

test('site shortcuts obey the selected company, loading state, known role and existing page permissions', () => {
  const actions = {navigateTo:jest.fn(), setExpandedProject:jest.fn(), setActiveProjectTab:jest.fn(),
    setActiveTabGroup:jest.fn(), setSupplyTab:jest.fn(), canAccess:jest.fn(()=>true)};
  const projects = [{id:5,name:'Тестовый объект',status:'В работе'}];
  const view = (role,companyContext) => <DashboardPage ui={{C:{}}} data={{initialDataLoaded:true,user:{role},companyContext,projects}} actions={actions}/>;
  const {rerender} = render(view('директор',{mode:'company',selectedCompany:{role:'прораб'}}));
  expect(screen.getByRole('button',{name:'Журнал работ'})).toBeInTheDocument();
  expect(screen.getByRole('navigation',{name:'Снабжение по объектам'})).toBeInTheDocument();
  actions.canAccess.mockImplementation(page=>page==='supply');
  rerender(view('прораб'));
  expect(screen.queryByRole('button',{name:'Журнал работ'})).not.toBeInTheDocument();
  expect(screen.getByRole('navigation',{name:'Снабжение по объектам'})).toBeInTheDocument();
  actions.canAccess.mockImplementation(page=>page==='projects');
  rerender(view('прораб'));
  expect(screen.getByRole('button',{name:'Журнал работ'})).toBeInTheDocument();
  expect(screen.queryByRole('navigation',{name:'Снабжение по объектам'})).not.toBeInTheDocument();
  actions.canAccess.mockReturnValue(true);
  for (const [role,context] of [
    ['прораб',{loading:true}], ['прораб',{mode:'all_companies'}],
    ['прораб',{mode:'company',selectedCompany:{role:'бухгалтер'}}], ['сметчик',undefined],
  ]) {
    rerender(view(role,context));
    expect(screen.queryByRole('button',{name:'Журнал работ'})).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation',{name:'Снабжение по объектам'})).not.toBeInTheDocument();
  }
});

test('foreman shortcuts are limited to the objects from the existing active-project selector', () => {
  const user = {role:'прораб', assignedProjects:['Назначенный объект','Закрытый объект']};
  const projects = [
    {id:12,name:'Назначенный объект',status:'В работе'},
    {id:13,name:'Другой объект',status:'В работе'},
    {id:14,name:'Закрытый объект',status:'Завершён'},
  ];
  const setExpandedProject = jest.fn();
  render(<DashboardPage ui={{C:{},isMobile:true}} data={{initialDataLoaded:true,user,projects}}
    actions={{canAccess:page=>page==='projects', navigateTo:jest.fn(), setExpandedProject,
      setActiveProjectTab:jest.fn(), setActiveTabGroup:jest.fn(),
      visibleActiveProjects:rows=>selectableActiveProjectsForUser(rows,user)}}/>);
  expect(screen.getAllByRole('group',{name:/Работа на объекте:/})).toHaveLength(1);
  const group = screen.getByRole('group',{name:'Работа на объекте: Назначенный объект'});
  fireEvent.click(within(group).getByRole('button',{name:'Журнал работ'}));
  expect(setExpandedProject.mock.calls).toEqual([[12]]);
});

test.each([true,false])('сметчик — версии своей компании и реестр по ID, есть черновик %s', dirty => {
  const user={role:'сметчик',companyId:12,id:9};
  const companyContext={mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,role:user.role}};
  const projects=[{id:4,name:'Корпус',companyId:12},{id:8,name:'Корпус',companyId:12},
    {id:7,name:'Архив',companyId:12,archived:true},{id:10,name:'Чужой объект',companyId:55,deadline:'2020-01-01'}];
  const active={id:17,projectId:8,projectName:'Корпус',companyId:12,status:'Активная',version:'v3'};
  const estimatesList=[active,{...active,id:18,version:'v4',status:'Черновик'},
    {...active,id:19,version:'v5',companyId:55},{...active,id:20,version:'v6',projectId:undefined},
    {...active,id:21,version:'v2',status:'Архив'},{...active,id:22,version:'v7',isTemplate:true}];
  let allowed=true;
  const actions={navigateTo:jest.fn(),canAccess:page=>allowed && ['estimates','projects'].includes(page),
    setEstimatesTab:jest.fn(),setExpandedProject:jest.fn(),setActiveProjectTab:jest.fn(),setActiveTabGroup:jest.fn(),
    setEstimateProjectFilter:jest.fn(),setSelectedEstimate:jest.fn(),setEstimateSearch:jest.fn(),
    hasUnsavedEstimateChanges:dirty};
  const view=change=><DashboardPage data={{initialDataLoaded:true,user,projects,estimatesList,
    companyContext:{...companyContext,...change}}} ui={{C:{},isMobile:true}} actions={actions}/>;
  const {container,rerender}=render(view({}));
  expect(screen.getByText('Версии смет · 2')).toBeInTheDocument();
  expect(screen.getByText('v3 · Активная')).toBeInTheDocument();
  expect(screen.getByText('v4 · Черновик')).toBeInTheDocument();
  expect(container.textContent).not.toMatch(/v2|v5|v6|v7|Чужой объект|Архив/);
  const card=screen.getByRole('group',{name:'Сметы объекта: Корпус · объект №8'});
  fireEvent.click(within(card).getByRole('button',{name:'Сверка ЖПР'}));
  expect(actions.setExpandedProject).toHaveBeenCalledWith(8);
  expect(actions.setActiveProjectTab).toHaveBeenCalledWith('Сверка ЖПР');
  const open=screen.getAllByRole('button',{name:'Сметы по объекту'})[1];
  fireEvent.click(open);
  expect(actions.navigateTo).toHaveBeenLastCalledWith('estimates');
  expect(actions.setEstimatesTab).toHaveBeenCalledWith('list');
  if (dirty) {
    expect(actions.setEstimateProjectFilter).not.toHaveBeenCalled();
    expect(actions.setSelectedEstimate).not.toHaveBeenCalled();
    expect(actions.setEstimateSearch).not.toHaveBeenCalled();
  } else {
    expect(actions.setEstimateProjectFilter).toHaveBeenCalledWith('project:12:8');
  }
  allowed=false;
  fireEvent.click(open);
  expect(actions.navigateTo).toHaveBeenCalledTimes(2);
  allowed=true;
  for (const change of [{mode:'all_companies'},{loading:true},{error:true},{selectedCompanyId:55}]) {
    rerender(view(change));
    expect(screen.queryByRole('region',{name:'Сверка объёмов'})).toBeNull();
  }
});

test.each([false,true])('estimator opens the existing estimate workspace and exact project tabs (mobile: %s)', isMobile => {
  const setExpandedProject = jest.fn();
  const setActiveProjectTab = jest.fn();
  const setActiveTabGroup = jest.fn();
  const setEstimatesTab = jest.fn();
  const setSelectedEstimate = jest.fn();
  const navigateTo = jest.fn(page => {
    if (page === 'projects') {
      setExpandedProject(null);
      setActiveTabGroup('object');
      setActiveProjectTab('Общее');
    }
  });
  render(<DashboardPage ui={{C:{},isMobile}} data={{initialDataLoaded:true,user:{role:'сметчик'},projects:[
    {id:17,name:'Корпус',status:'В работе'},
    {id:48,name:'Корпус',status:'В работе'},
    {id:61,name:'Архив',archived:true,status:'Завершён'},
  ]}} actions={{navigateTo,setExpandedProject,setActiveProjectTab,setActiveTabGroup,setEstimatesTab,setSelectedEstimate,
    canAccess:page=>['estimates','projects'].includes(page)}}/>);

  const registry = within(screen.getByRole('navigation',{name:'Рабочие разделы сметчика'}));
  fireEvent.click(registry.getByRole('button',{name:'Сметы'}));
  expect(navigateTo.mock.calls).toEqual([['estimates']]);
  expect(setEstimatesTab.mock.calls).toEqual([['list']]);
  expect(setSelectedEstimate).not.toHaveBeenCalled();

  const groups = screen.getAllByRole('group',{name:'Сметы объекта: Корпус'});
  expect(groups).toHaveLength(2);
  expect(screen.queryByRole('group',{name:'Сметы объекта: Архив'})).not.toBeInTheDocument();
  expect(within(groups[0]).getAllByRole('button').map(button=>button.textContent))
    .toEqual(['Обмеры','Сверки смет','Сверка ЖПР']);
  for (const [group, label, id, tab, tabGroup] of [
    [groups[1], 'Обмеры', 48, 'Проект / Обмеры', 'work'],
    [groups[0], 'Сверки смет', 17, 'Сверки смет', 'work'],
    [groups[1], 'Сверка ЖПР', 48, 'Сверка ЖПР', 'work'],
  ]) {
    const previousNavigationCount = navigateTo.mock.calls.length;
    fireEvent.click(within(group).getByRole('button',{name:label}));
    expect(navigateTo.mock.calls.slice(previousNavigationCount)).toEqual([['projects']]);
    expect(setExpandedProject.mock.calls.slice(-2)).toEqual([[null],[id]]);
    expect(setActiveProjectTab.mock.calls.slice(-2)).toEqual([['Общее'],[tab]]);
    expect(setActiveTabGroup.mock.calls.slice(-2)).toEqual([['object'],[tabGroup]]);
  }
  expect(screen.queryByRole('navigation',{name:'Снабжение по объектам'})).not.toBeInTheDocument();
});

test('estimator shortcuts follow the current company role and existing page permissions independently', () => {
  const actions = {navigateTo:jest.fn(),setExpandedProject:jest.fn(),setActiveProjectTab:jest.fn(),
    setActiveTabGroup:jest.fn(),setEstimatesTab:jest.fn(),canAccess:jest.fn(()=>true)};
  const view = (role,companyContext) => <DashboardPage ui={{C:{}}}
    data={{initialDataLoaded:true,user:{role},companyContext,projects:[{id:5,name:'Тестовый объект',status:'В работе'}]}}
    actions={actions}/>;
  const {rerender} = render(view('директор',{mode:'company',selectedCompany:{role:'сметчик'}}));
  const nav = () => screen.queryByRole('navigation',{name:'Рабочие разделы сметчика'});
  const group = () => screen.queryByRole('group',{name:'Сметы объекта: Тестовый объект'});
  expect(nav()).toBeInTheDocument();
  expect(group()).toBeInTheDocument();

  actions.canAccess.mockImplementation(page=>page==='estimates');
  rerender(view('сметчик'));
  expect(nav()).toBeInTheDocument();
  expect(group()).not.toBeInTheDocument();
  actions.canAccess.mockImplementation(page=>page==='projects');
  rerender(view('сметчик'));
  expect(nav()).not.toBeInTheDocument();
  expect(group()).toBeInTheDocument();

  actions.canAccess.mockReturnValue(true);
  for (const [role,context] of [
    ['сметчик',{loading:true}], ['сметчик',{mode:'all_companies'}],
    ['сметчик',{mode:'company',selectedCompany:{role:'бухгалтер'}}], ['прораб',undefined],
    ['директор',undefined],
  ]) {
    rerender(view(role,context));
    expect(nav()).not.toBeInTheDocument();
    expect(group()).not.toBeInTheDocument();
  }
});

test.each(['снабженец','кладовщик'])('рабочая смена %s не смешивает счётчики и не выполняет операции', role => {
  const companyContext={mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,role}};
  const user={role,companyId:12,id:4};
  let pages=['warehouse','supply'];
  const actions={canAccess:p=>pages.includes(p),setWarehouseTab:jest.fn(),setSupplyTab:jest.fn(),
    navigateTo:jest.fn(),setShowSupplyForm:jest.fn(),setShowForm:jest.fn()};
  const supplyRequests=[{companyId:12,status:'Утверждена'},{companyId:55,status:'Утверждена'},{status:'Утверждена'}];
  const view=(requests=supplyRequests,changes={})=><DashboardPage ui={{C:{},isMobile:true}}
    data={{user,companyContext:{...companyContext,...changes},initialDataLoaded:true,supplyRequests:requests,
      supplierOffers:[{company_id:12,status:'Получено'},{companyId:55,status:'Получено'}],
      supplierInvoices:[{companyId:12,status:'Частично оплачен',amount:654321},{companyId:55,status:'Утверждён'}]}}
    actions={actions}/>;
  const {container,rerender}=render(view());
  const buyer=role==='снабженец';
  const title=buyer?'Заявки и поставки':'Движение за смену';
  const section=within(screen.getByRole('region',{name:title}));
  expect(container.textContent).not.toMatch(/654321|Оплата и история|Утвердить счёт|₽/);
  const buttons=section.getAllByRole('button');
  expect(buttons).toHaveLength(buyer?5:8);
  expect(section.getByText(buyer?'В работе: 1 · Получено КП: 1':'Утверждённые заявки · 1')).toBeInTheDocument();
  if (buyer) expect(section.getByText('Не закрыто: 1')).toBeInTheDocument();
  else expect(section.queryByText(/КП|Счета/)).toBeNull();
  buttons.forEach(button=>fireEvent.click(button));
  expect(actions.setWarehouseTab.mock.calls.flat()).toEqual(buyer?[]:['invoices','main','move','tools','inventory','warehouses']);
  expect(actions.setSupplyTab.mock.calls.flat()).toEqual(buyer?['all','approved','catalog','deliveries','invoices']:['approved','deliveries']);
  expect(actions.setShowSupplyForm.mock.calls.flat()).not.toContain(true);
  for (const source of [[],[{companyId:66,status:'Утверждена'}],[{status:'Утверждена'}]]) {
    rerender(view(source));
    expect(container.textContent).not.toMatch(/В работе:|Утверждённые заявки ·/);
  }
  pages=[];
  buttons.forEach(button=>fireEvent.click(button));
  expect(actions.navigateTo).toHaveBeenCalledTimes(buttons.length);
  pages=['supply','warehouse'];
  for (const change of [{loading:true},{mode:'all_companies'},{selectedCompanyId:13},
    {selectedCompany:{companyId:12,role,active:false}}]) {
    rerender(view(supplyRequests,change));
    expect(screen.queryByRole('region',{name:title})).toBeNull();
    expect(screen.queryByRole('navigation',{name:/Рабочие разделы (снабженца|кладовщика)/})).toBeNull();
  }
});

test.each(['снабженец','кладовщик'])('переход к заявкам с главной сбрасывает поиск и свёрнутые группы (%s)',role=>{
  const companyContext={mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,role}};
  let allowed=true;
  const actions={canAccess:page=>allowed && page==='supply',navigateTo:jest.fn(),setSupplyTab:jest.fn(),
    setListSearch:jest.fn(),setSupplyCollapsedProjects:jest.fn(),setSupplyExpandedId:jest.fn()};
  render(<DashboardPage ui={{C:{},isMobile:true}} actions={actions}
    data={{user:{id:7,companyId:12,role},companyContext,initialDataLoaded:true}}/>);
  const nav=within(screen.getByRole('navigation',{name:role==='снабженец'
    ? 'Рабочие разделы снабженца' : 'Заявки и поставки кладовщика'}));
  const approved=nav.getByRole('button',{name:/Утверждённые заявки/});
  fireEvent.click(nav.getByRole('button',{name:/^Поставки/}));
  expect(actions.setListSearch).not.toHaveBeenCalled();
  fireEvent.click(approved);
  expect(actions.setSupplyTab).toHaveBeenLastCalledWith('approved');
  expect(actions.setListSearch).toHaveBeenCalledWith('');
  expect(actions.setSupplyCollapsedProjects).toHaveBeenCalledWith({});
  expect(actions.setSupplyExpandedId).toHaveBeenCalledWith(null);
  if (role==='снабженец') fireEvent.click(nav.getByRole('button',{name:/Заявки и КП/}));
  allowed=false;
  fireEvent.click(approved);
  for (const reset of [actions.setListSearch,actions.setSupplyCollapsedProjects,actions.setSupplyExpandedId]) {
    expect(reset).toHaveBeenCalledTimes(role==='снабженец' ? 2 : 1);
  }
});

test.each([false,true])('снабженец открывает только утверждённые заявки выбранной компании (телефон %s)', isMobile => {
  const role = 'снабженец';
  const companyContext = {mode:'company',selectedCompanyId:12,selectedCompany:{role,companyId:12}};
  const actions = {navigateTo:jest.fn(),setSupplyTab:jest.fn(),setShowSupplyForm:jest.fn(),
    setShowForm:jest.fn(),canAccess:page=>page==='supply'};
  const view = supplyRequests => <DashboardPage ui={{C:{},isMobile}} actions={actions}
    data={{initialDataLoaded:true, user:{id:7,companyId:12,role}, companyContext, supplyRequests}}/>;
  const approved = {status:'Утверждена',company_id:12};
  const quoted = {status:'КП запрошены',companyId:12};
  const fresh = {status:'Новая',companyId:12};
  const {rerender} = render(view([approved,quoted,fresh,{...approved,company_id:55},{status:'Утверждена'}]));
  const nav = within(screen.getByRole('navigation',{name:'Рабочие разделы снабженца'}));
  expect(nav.getByText('В работе: 3')).toBeVisible();
  fireEvent.click(nav.getByRole('button',{name:'Утверждённые заявки · 1'}));
  expect(actions.navigateTo).toHaveBeenCalledWith('supply');
  expect(actions.setSupplyTab).toHaveBeenCalledWith('approved');
  expect(actions.setShowSupplyForm).toHaveBeenCalledWith(false);
  expect(actions.setShowForm).toHaveBeenCalledWith(false);
  rerender(view([quoted]));
  expect(nav.getByText('Утверждённые заявки · 0')).toBeVisible();
  rerender(view(undefined));
  expect(nav.getByRole('button',{name:'Утверждённые заявки'})).toBeVisible();
});

test.each([false,true])('supply specialist has existing workspaces on the first screen (mobile: %s)', isMobile => {
  mockSupplyPanel.mockClear();
  const actions = {navigateTo:jest.fn(), setSupplyTab:jest.fn(), setShowSupplyForm:jest.fn(),
    setShowForm:jest.fn(), setActivePage:jest.fn(), canAccess:page=>page==='supply'};
  const data = {initialDataLoaded:true,user:{role:'снабженец'},
    companyContext:{mode:'company',selectedCompany:{role:'снабженец'}},
    supplyRequests:[{status:'Утверждена'},{status:'КП запрошены'},{status:'Отклонена'}],
    supplierOffers:[{status:'Получено'},{status:'Отклонено'}],
    supplierInvoices:[{status:'На утверждении'},{status:'Частично оплачен'},{status:'Оплачен'}]};
  render(<DashboardPage ui={{C:{},isMobile}} data={data} actions={actions}/>);
  const nav = within(screen.getByRole('navigation',{name:'Рабочие разделы снабженца'}));
  const links = [[/^Заявки и КП/,'all'],[/^Каталоги и цены/,'catalog'],[/^Поставки/,'deliveries'],[/^Счета/,'invoices']];
  expect(nav.getAllByRole('button')).toHaveLength(4);
  for (const [label,tab] of links) {
    fireEvent.click(nav.getByRole('button',{name:label}));
    expect(actions.navigateTo).toHaveBeenLastCalledWith('supply');
    expect(actions.setSupplyTab).toHaveBeenLastCalledWith(tab);
  }
  expect(actions.navigateTo.mock.calls).toEqual(Array(4).fill(['supply']));
  expect(actions.setShowSupplyForm.mock.calls).toEqual(Array(4).fill([false]));
  expect(actions.setShowForm.mock.calls).toEqual(Array(4).fill([false]));
  expect(actions.setActivePage).not.toHaveBeenCalled();
  expect(mockSupplyPanel).not.toHaveBeenCalled();
  expect(screen.queryByRole('button',{name:'Утвердить счёт'})).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Оплата и история'})).not.toBeInTheDocument();
  if (!isMobile) {
    expect(nav.getByText('В работе: 2 · Получено КП: 1')).toBeInTheDocument();
    expect(nav.getByText('Не закрыто: 2')).toBeInTheDocument();
  } else {
    expect(nav.queryByText(/В работе:/)).not.toBeInTheDocument();
  }
});

test('supply specialist shortcuts require the existing page access and a consistent company role', () => {
  const actions = {navigateTo:jest.fn(),setSupplyTab:jest.fn(),canAccess:jest.fn(()=>true)};
  const view = (role,companyContext) => <DashboardPage ui={{C:{}}}
    data={{initialDataLoaded:true,user:{role},companyContext}} actions={actions}/>;
  const context = {mode:'company',selectedCompany:{role:'снабженец'}};
  const {rerender} = render(view('снабженец',context));
  const nav = () => screen.queryByRole('navigation',{name:'Рабочие разделы снабженца'});
  expect(nav()).toBeInTheDocument();
  actions.canAccess.mockReturnValue(false);
  rerender(view('снабженец',context));
  expect(nav()).not.toBeInTheDocument();
  actions.canAccess.mockReturnValue(true);
  for (const [role,companyContext] of [
    ['снабженец',{...context,loading:true}], ['снабженец',{...context,error:'Недоступно'}],
    ['снабженец',{mode:'all_companies'}], ['снабженец',{mode:'company'}],
    ['снабженец',{mode:'company',selectedCompany:{role:'кладовщик'}}],
    ['прораб',context], ['кладовщик',undefined], ['директор',undefined],
  ]) {
    rerender(view(role,companyContext));
    expect(nav()).not.toBeInTheDocument();
  }
  rerender(view('снабженец',context));
  expect(nav()).toBeInTheDocument();
  actions.canAccess.mockReturnValue(false);
  fireEvent.click(within(nav()).getByRole('button',{name:/Заявки и КП/}));
  expect(actions.navigateTo).not.toHaveBeenCalled();
  expect(actions.setSupplyTab).not.toHaveBeenCalled();
});

test.each([false,true])('storekeeper opens the existing warehouse and supply workspaces (mobile: %s)', isMobile => {
  mockSupplyPanel.mockClear();
  const actions = {navigateTo:jest.fn(),setWarehouseTab:jest.fn(),setSupplyTab:jest.fn(),
    setShowForm:jest.fn(),setShowSupplyForm:jest.fn(),setActivePage:jest.fn(),
    canAccess:page=>['warehouse','supply'].includes(page)};
  render(<DashboardPage ui={{C:{},isMobile}}
    data={{initialDataLoaded:true,user:{role:'кладовщик'},companyContext:{mode:'company',selectedCompany:{role:'кладовщик'}},
      supplyRequests:[{status:'Утверждена'},{status:'Новая'}]}}
    actions={actions}/>);
  const nav = within(screen.getByRole('navigation',{name:'Рабочие разделы кладовщика'}));
  const links = [
    ['Приёмка по накладной','invoices'],['Остатки склада','main'],['Выдача и возврат','move'],
    ['Инструмент','tools'],['Инвентаризация','inventory'],['Склады','warehouses'],
  ];
  expect(nav.getAllByRole('button')).toHaveLength(links.length);
  links.forEach(([label,tab])=>{
    fireEvent.click(nav.getByRole('button',{name:label}));
    expect(actions.navigateTo).toHaveBeenLastCalledWith('warehouse');
    expect(actions.setWarehouseTab).toHaveBeenLastCalledWith(tab);
  });
  expect(actions.navigateTo.mock.calls).toEqual(Array(6).fill(['warehouse']));
  expect(actions.setShowForm.mock.calls).toEqual(Array(6).fill([false]));
  expect(actions.setSupplyTab).not.toHaveBeenCalled();
  expect(actions.setShowSupplyForm).not.toHaveBeenCalled();

  const supply = within(screen.getByRole('navigation',{name:'Заявки и поставки кладовщика'}));
  expect(supply.getAllByRole('button')).toHaveLength(2);
  fireEvent.click(supply.getByRole('button',{name:isMobile?'Утверждённые заявки':'Утверждённые заявки · 1'}));
  fireEvent.click(supply.getByRole('button',{name:'Поставки по заявкам'}));
  expect(actions.navigateTo.mock.calls.slice(-2)).toEqual([['supply'],['supply']]);
  expect(actions.setSupplyTab.mock.calls).toEqual([['approved'],['deliveries']]);
  expect(actions.setShowSupplyForm.mock.calls).toEqual([[false],[false]]);
  expect(actions.setActivePage).not.toHaveBeenCalled();
  expect(mockSupplyPanel).not.toHaveBeenCalled();
  expect(screen.queryByRole('button',{name:'Счета'})).not.toBeInTheDocument();
  expect(mockStatsGrid.mock.calls.slice(-1)[0][0].showMoney).toBe(false);
});

test('storekeeper shortcuts use the confirmed role and independent page permissions, not a new warehouse selection', () => {
  const actions = {navigateTo:jest.fn(),setWarehouseTab:jest.fn(),setSupplyTab:jest.fn(),
    setSelectedWarehouseProject:jest.fn(),canAccess:jest.fn(()=>true)};
  const view = (role,companyContext) => <DashboardPage ui={{C:{}}}
    data={{initialDataLoaded:true,user:{role},companyContext}} actions={actions}/>;
  const context = {mode:'company',selectedCompany:{role:'кладовщик'}};
  const {rerender} = render(view('кладовщик',context));
  const warehouse = () => screen.queryByRole('navigation',{name:'Рабочие разделы кладовщика'});
  const supply = () => screen.queryByRole('navigation',{name:'Заявки и поставки кладовщика'});
  expect(warehouse()).toBeInTheDocument();
  expect(supply()).toBeInTheDocument();

  actions.canAccess.mockImplementation(page=>page==='warehouse');
  rerender(view('кладовщик',context));
  expect(warehouse()).toBeInTheDocument();
  expect(supply()).not.toBeInTheDocument();
  actions.canAccess.mockImplementation(page=>page==='supply');
  rerender(view('кладовщик',context));
  expect(warehouse()).not.toBeInTheDocument();
  expect(supply()).toBeInTheDocument();

  actions.canAccess.mockReturnValue(true);
  for (const [role,companyContext] of [
    ['кладовщик',{...context,loading:true}],['кладовщик',{...context,error:'Недоступно'}],
    ['кладовщик',{mode:'all_companies'}],['кладовщик',{mode:'company'}],
    ['кладовщик',{mode:'company',selectedCompany:{role:'снабженец'}}],['прораб',context],
    ['снабженец',undefined],['директор',undefined],
  ]) {
    rerender(view(role,companyContext));
    expect(warehouse()).not.toBeInTheDocument();
    expect(supply()).not.toBeInTheDocument();
  }
  rerender(view('кладовщик',context));
  actions.canAccess.mockReturnValue(false);
  fireEvent.click(within(warehouse()).getByRole('button',{name:'Склады'}));
  fireEvent.click(within(supply()).getByRole('button',{name:'Поставки по заявкам'}));
  expect(actions.navigateTo).not.toHaveBeenCalled();
  expect(actions.setWarehouseTab).not.toHaveBeenCalled();
  expect(actions.setSupplyTab).not.toHaveBeenCalled();
  expect(actions.setSelectedWarehouseProject).not.toHaveBeenCalled();
});

test.each([false,true])('accountant opens the existing accounting registers from the first screen (mobile: %s)', isMobile => {
  const actions = {navigateTo:jest.fn(),setAccountingTab:jest.fn(),setSupplyTab:jest.fn(),
    setShowForm:jest.fn(),setShowSupplyForm:jest.fn(),setActivePage:jest.fn(),
    canAccess:page=>['accounting','supply'].includes(page)};
  render(<DashboardPage ui={{C:{},isMobile}}
    data={{initialDataLoaded:true,user:{role:'бухгалтер'},companyContext:{
      mode:'company',selectedCompanyId:4,selectedCompany:{companyId:4,role:'бухгалтер'}
    }}} actions={actions}/>);
  const navElement = screen.getByRole('navigation',{name:'Рабочие разделы бухгалтера'});
  expect(navElement.style.gridTemplateColumns).toBe(isMobile?'repeat(2,minmax(0,1fr))':'repeat(3,minmax(0,1fr))');
  const nav = within(navElement);
  const links = [
    ['Входящие документы','incoming'],['Документы поставщиков','supplierDocs'],
    ['Платежи','payments'],['Касса','cash'],['Расчёты с исполнителями','performerClosing'],
    ['Зарплата','salary'],['Авансовые отчёты','expenses'],['Сводка и сверки','summary'],
  ];
  expect(nav.getAllByRole('button')).toHaveLength(links.length+1);
  links.forEach(([label,tab])=>{
    fireEvent.click(nav.getByRole('button',{name:label}));
    expect(actions.navigateTo).toHaveBeenLastCalledWith('accounting');
    expect(actions.setAccountingTab).toHaveBeenLastCalledWith(tab);
  });
  expect(actions.navigateTo.mock.calls).toEqual(Array(8).fill(['accounting']));
  expect(actions.setShowForm.mock.calls).toEqual(Array(8).fill([false]));
  fireEvent.click(nav.getByRole('button',{name:'Счета поставщиков'}));
  expect(actions.navigateTo).toHaveBeenLastCalledWith('supply');
  expect(actions.setSupplyTab.mock.calls).toEqual([['invoices']]);
  expect(actions.setShowSupplyForm.mock.calls).toEqual([[false]]);
  expect(actions.setAccountingTab).toHaveBeenCalledTimes(8);
  expect(actions.setActivePage).not.toHaveBeenCalled();
  expect(nav.queryByText(/₽|Оплатить|Создать/)).not.toBeInTheDocument();
});

test.each([true,false])('контроль снабжения бухгалтера не зависит от раскрытия подробностей, mobile=%s',isMobile=>{
  const user={id:40,role:'бухгалтер',companyId:12};
  const companyContext={mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,role:user.role}};
  const supplyControlIssues=jest.fn(()=>[{id:1},{id:2}]);
  const setActivePage=jest.fn();
  const view=allowed=><DashboardPage ui={{C:{},isMobile}} data={{user,companyContext,initialDataLoaded:true}}
    actions={{canAccess:page=>page==='accounting'||(allowed && page==='supply'),
      setAccountingTab:jest.fn(),setSupplyTab:jest.fn(),supplyControlIssues,setActivePage}}/>;
  const {rerender}=render(view(true));
  const control=within(screen.getByRole('region',{name:'Контроль бухгалтера'}));
  expect(control.queryByText('Нет текущих предупреждений')).not.toBeInTheDocument();
  fireEvent.click(control.getByRole('button',{name:'Снабжение требует внимания: 2 замеч.'}));
  expect(setActivePage).toHaveBeenCalledWith('supply');
  supplyControlIssues.mockClear();
  rerender(view(false));
  expect(supplyControlIssues).not.toHaveBeenCalled();
  expect(control.queryByText(/Снабжение требует внимания/)).not.toBeInTheDocument();
  supplyControlIssues.mockReturnValue([]);
  rerender(view(true));
  expect(control.getByText('Нет текущих предупреждений')).toBeVisible();
});

test('бухгалтерия показывает свои реестры, не выполняет платежей и не дублирует предупреждения',()=>{
  const user={id:40,role:'бухгалтер',companyId:12};
  const companyContext={mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,role:user.role}};
  let access=['accounting','supply','warehouse'];
  const actions={canAccess:page=>access.includes(page),navigateTo:jest.fn(),setAccountingTab:jest.fn(),
    setSupplyTab:jest.fn(),setShowForm:jest.fn(),setShowSupplyForm:jest.fn(),setSelectedCompanyId:jest.fn()};
  const view=(change={})=><DashboardPage ui={{C:{},darkMode:true,isMobile:true}} actions={actions}
    data={{user,companyContext:{...companyContext,...change},initialDataLoaded:true,
      lowMainStock:[{name:'Краска'}],ownExpenses:[{status:'Ожидает',amount:34567}]}}/>;
  const {rerender}=render(view());
  const heading=screen.getByRole('heading',{name:'Платежи и сверки'});
  expect(heading.closest('.director-day')).toHaveAttribute('data-tone','dark');
  expect(mockTopBar.mock.calls.at(-1)[0].dayTitle).toBe('Бухгалтерия');
  expect(screen.getAllByText(/Мало на складе/)).toHaveLength(1);
  const control=screen.getByRole('region',{name:'Контроль бухгалтера'});
  expect(control.textContent).toContain('К возмещению');
  const payments=screen.getByRole('button',{name:'Платежи'});
  fireEvent.click(payments);
  expect(actions.setAccountingTab.mock.calls).toEqual([['payments']]);
  expect(actions.setShowForm.mock.calls).toEqual([[false]]);
  access=['supply'];
  fireEvent.click(payments);
  expect(actions.navigateTo.mock.calls).toEqual([['accounting']]);
  rerender(view());
  expect(screen.queryByText(/К возмещению|Мало на складе/)).toBeNull();
  expect(screen.queryByRole('button',{name:'Платежи'})).toBeNull();
  expect(screen.getByRole('button',{name:'Счета поставщиков'})).toBeInTheDocument();
  for (const change of [{active:false},{companyActive:false}]) {
    rerender(view({selectedCompany:{...companyContext.selectedCompany,...change}}));
    expect(screen.queryByRole('heading',{name:'Платежи и сверки'})).toBeNull();
  }
  expect(actions.setSelectedCompanyId).not.toHaveBeenCalled();
});

test('accountant links require independent page access and a resolved company; do not change it', () => {
  const actions = {navigateTo:jest.fn(),setAccountingTab:jest.fn(),setSupplyTab:jest.fn(),
    setShowForm:jest.fn(),setSelectedCompanyId:jest.fn(),canAccess:jest.fn(()=>true)};
  const context = {mode:'company',selectedCompanyId:4,selectedCompany:{companyId:4,role:'бухгалтер'}};
  const view = (role,companyContext) => <DashboardPage ui={{C:{}}}
    data={{initialDataLoaded:true,user:{role},companyContext}} actions={actions}/>;
  const {rerender} = render(view('бухгалтер',context));
  const nav = () => screen.queryByRole('navigation',{name:'Рабочие разделы бухгалтера'});
  expect(nav()).toBeInTheDocument();

  actions.canAccess.mockImplementation(page=>page==='accounting');
  rerender(view('бухгалтер',context));
  expect(within(nav()).getAllByRole('button')).toHaveLength(8);
  expect(within(nav()).queryByRole('button',{name:'Счета поставщиков'})).not.toBeInTheDocument();
  actions.canAccess.mockImplementation(page=>page==='supply');
  rerender(view('бухгалтер',context));
  expect(within(nav()).getAllByRole('button')).toHaveLength(1);
  expect(within(nav()).getByRole('button',{name:'Счета поставщиков'})).toBeInTheDocument();
  actions.canAccess.mockReturnValue(false);
  rerender(view('бухгалтер',context));
  expect(nav()).not.toBeInTheDocument();

  actions.canAccess.mockReturnValue(true);
  for (const [role,companyContext] of [
    ['бухгалтер',{...context,loading:true}],['бухгалтер',{...context,error:'Недоступно'}],
    ['бухгалтер',{...context,mode:'all_companies'}],['бухгалтер',{mode:'company'}],
    ['бухгалтер',{...context,selectedCompanyId:null}],['бухгалтер',{...context,selectedCompanyId:5}],
    ['бухгалтер',{...context,selectedCompany:{companyId:4,role:'прораб'}}],
    ['бухгалтер',undefined],['прораб',context],['директор',context],
  ]) {
    rerender(view(role,companyContext));
    expect(nav()).not.toBeInTheDocument();
  }
  rerender(view('бухгалтер',context));
  actions.canAccess.mockReturnValue(false);
  fireEvent.click(within(nav()).getByRole('button',{name:'Касса'}));
  fireEvent.click(within(nav()).getByRole('button',{name:'Счета поставщиков'}));
  expect(actions.navigateTo).not.toHaveBeenCalled();
  expect(actions.setAccountingTab).not.toHaveBeenCalled();
  expect(actions.setSupplyTab).not.toHaveBeenCalled();
  expect(actions.setSelectedCompanyId).not.toHaveBeenCalled();
});

test('documents waiting for a decision link to the exact existing project registry record',()=>{
  const user={id:7,companyId:12,role:'директор'};
  const companyContext={mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,role:'директор'}};
  const projects=[{id:2,companyId:12,name:'Объект'},{id:3,companyId:12,name:'Объект'}];
  const doc={id:11,companyId:12,projectId:2,docType:'Акт',number:'А-1',side:'customer',
    contentVersion:2,reviewStatus:'На согласовании'};
  const next={...doc,id:12,projectId:3,number:'А-2'};
  const navigateTo=jest.fn();
  const view=(documents, ctx=companyContext, allowed=true)=><DashboardPage ui={{C:{},isMobile:true}}
    data={{user,companyContext:ctx,projects,projectDocuments:documents,initialDataLoaded:true}}
    actions={{canAccess:page=>page==='projects'&&allowed,navigateTo}}/>;
  const {rerender}=render(view([doc,next]));
  const panel=screen.getByRole('region',{name:'Документы на согласование'});
  expect(within(panel).getByText('Документы на согласование · 2')).toBeInTheDocument();
  const button=within(panel).getByRole('button',{name:/Акт · № А-2/});
  fireEvent.click(button);
  fireEvent.click(button);
  expect(navigateTo.mock.calls).toHaveLength(2);
  expect(navigateTo.mock.calls[0]).toEqual(['projects',expect.objectContaining({
    recordType:'document',documentId:12,projectId:3,companyId:12,recipientUserId:7})]);
  expect(navigateTo.mock.calls[1]).toEqual(navigateTo.mock.calls[0]);
  rerender(view([{...doc,reviewStatus:'Согласован'},{...next,reviewStatus:'Возвращён'}]));
  expect(screen.queryByRole('region',{name:'Документы на согласование'})).toBeNull();
  rerender(view([doc],{...companyContext,mode:'all_companies'}));
  expect(screen.queryByRole('region',{name:'Документы на согласование'})).toBeNull();
  rerender(view([doc],companyContext,false));
  expect(screen.queryByRole('region',{name:'Документы на согласование'})).toBeNull();
});

test('employee main screen shows the returned record reason and due date and links without creating another task',()=>{
  const user={id:8,companyId:12,role:'прораб'};
  const companyContext={mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,role:'прораб'}};
  const projects=[{id:2,companyId:12,name:'Объект'}];
  const doc={id:11,companyId:12,projectId:2,docType:'Акт',number:'А-1',side:'customer',
    contentVersion:2,reviewStatus:'Возвращён',reviewAssigneeId:8,createdByUserId:7,
    reviewReason:'Уточнить объём',reviewDueAt:'2026-12-30'};
  const navigateTo=jest.fn();
  const view=(documents,allowed=true)=><DashboardPage ui={{C:{},isMobile:true}}
    data={{user,companyContext,projects,projectDocuments:documents,initialDataLoaded:true}}
    actions={{canAccess:page=>page==='projects'&&allowed,navigateTo}}/>;
  const {rerender}=render(view([doc,{...doc,id:12,reviewAssigneeId:9,createdByUserId:8}]));
  const panel=screen.getByRole('region',{name:'Мои доработки документов'});
  expect(within(panel).getByText('Мои доработки документов · 1')).toBeInTheDocument();
  expect(within(panel).getByText('Причина: Уточнить объём')).toBeInTheDocument();
  expect(within(panel).getByText('Срок: 30.12.2026')).toBeInTheDocument();
  fireEvent.click(within(panel).getByRole('button',{name:/Акт · № А-1/}));
  expect(navigateTo).toHaveBeenCalledWith('projects',expect.objectContaining({
    recordType:'document',documentId:11,projectId:2,companyId:12,recipientUserId:8,dueAt:'2026-12-30'}));
  for (const [reviewDueAt,expected] of [['2028-02-29','29.02.2028'],['2027-02-29','2027-02-29'],['уточняется','уточняется']]) {
    rerender(view([{...doc,reviewDueAt}]));
    expect(within(panel).getByText('Срок: '+expected)).toBeInTheDocument();
  }
  rerender(view([{...doc,reviewStatus:'На согласовании'}]));
  expect(screen.queryByRole('region',{name:'Мои доработки документов'})).toBeNull();
  rerender(view([doc],false));
  expect(screen.queryByRole('region',{name:'Мои доработки документов'})).toBeNull();
});

test.each(['директор','зам_директора','бухгалтер'])('ready company summary mounts the existing project widget exactly once for %s',role=>{
  mockUseDirectorSummary.mockReturnValue({
    state:{status:'ready',data:{companyId:12,metrics:[
      {key:'moneyTotal',group:'balances',label:'Общий остаток',amount:'123.00',count:2,unit:'RUB'},
    ]}},
    recordsState:{metric:'',status:'idle'},openMetric:jest.fn(),closeMetric:jest.fn(),
  });
  mockStatsGrid.mockClear();
  mockStatsGrid.mockImplementationOnce(()=><div data-testid="existing-project-summary"/>);
  render(<DashboardPage ui={{C:{}}} data={{initialDataLoaded:true,
    user:{role,companyId:12},companyContext:{mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,role}},
    projects:[{id:5,name:'Учебный объект',status:'В работе'}]}}/>);
  const title=role==='бухгалтер'?'Финансовая сводка':'Сводка директора';
  const summary=screen.getByRole('region',{name:title});
  expect(within(summary).getByRole('heading',{name:title})).toBeVisible();
  const projectWidget=screen.getByTestId('existing-project-summary');
  expect(mockStatsGrid).toHaveBeenCalledTimes(1);
  expect(mockStatsGrid.mock.calls[0][0].dashboardProjects).toHaveLength(1);
  if(role==='бухгалтер'){
    expect(summary).not.toContainElement(projectWidget);
    expect(within(summary).getByRole('heading',{name:'Остатки'})).toBeVisible();
  } else {
    expect(within(summary).getByRole('region',{name:'Объекты'})).toContainElement(projectWidget);
    expect(within(summary).getByRole('heading',{name:'Деньги'})).toBeVisible();
  }
});

test('director dashboard wires the existing archive filter to the summary hook',()=>{
  const setIncludeArchived=jest.fn();
  mockUseDirectorSummary.mockReturnValue({
    state:{status:'ready',data:{companyId:12,includeArchived:true,metrics:[]}},
    recordsState:{metric:'',status:'idle'},includeArchived:true,setIncludeArchived,
  });
  render(<DashboardPage ui={{C:{}}} data={{initialDataLoaded:true,user:{role:'директор',companyId:12}}}/>);
  const selector=screen.getByLabelText('Объекты в финансовой сводке');
  expect(selector).toHaveValue('all');
  fireEvent.change(selector,{target:{value:'active'}});
  expect(setIncludeArchived).toHaveBeenCalledWith(false);
});

test('dashboard forwards the authenticated shell archive preference to the summary hook', () => {
  const directorArchivePreference = {scope:'[7,12,"директор"]', includeArchived:false, setIncludeArchived:jest.fn()};
  mockUseDirectorSummary.mockReturnValue({
    state:{status:'ready',data:{companyId:12,includeArchived:false,metrics:[]}},
    recordsState:{metric:'',status:'idle'},includeArchived:false,setIncludeArchived:directorArchivePreference.setIncludeArchived,
  });
  render(<DashboardPage ui={{C:{}}} data={{initialDataLoaded:true,user:{id:7,role:'директор',companyId:12}}}
    directorArchivePreference={directorArchivePreference}/>);
  expect(mockUseDirectorSummary).toHaveBeenLastCalledWith(expect.objectContaining({archivePreference:directorArchivePreference}));
  expect(screen.getByLabelText('Объекты в финансовой сводке')).toHaveValue('active');
});

describe('director working day', () => {
  const user = {id:7, role:'директор', companyId:12};
  const view = (context = {}, darkMode = false, actions = {}) => (
    <DashboardPage ui={{C:{},darkMode}} actions={actions} data={{initialDataLoaded:true,user,
      companyContext:{mode:'company',selectedCompanyId:12,...context},
      projects:[{id:31,name:'Север',status:'В работе',progress:67},{id:32,name:'Старый',archived:true}],
      lowMainStock:[{name:'Учебный материал'}]}}/>
  );

  test('only the selected director sees the new home and can switch themes', () => {
    const {container,rerender} = render(view());
    expect(container.firstChild).toHaveAttribute('data-tone','light');
    rerender(view({},true));
    expect(container.firstChild).toHaveAttribute('data-tone','dark');
    for (const ctx of [{loading:true},{mode:'all_companies'},{selectedCompany:{role:'бухгалтер'}}]) {
      rerender(view(ctx));
      expect(screen.queryByRole('region',{name:'Финансовый баланс'})).toBeNull();
    }
  });

  test('authoritative money links open their exact metrics and unknown is not zero', () => {
    const openMetric = jest.fn();
    mockUseDirectorSummary.mockReturnValue({
      state:{status:'ready', data:{metrics:[
        {key:'moneyTotal', amount:'8420000.11'}, {key:'receivables', amount:0}, {key:'payables', amount:null},
      ]}}, recordsState:{}, includeArchived:false, openMetric,
    });
    render(view());
    const card = within(screen.getByRole('region',{name:'Финансовый баланс'}));
    fireEvent.click(card.getByRole('button',{name:/Общий остаток.*8 420 000,11/}));
    fireEvent.click(card.getByRole('button',{name:/Нам должны.*0,00/}));
    expect(openMetric.mock.calls).toEqual([['moneyTotal'],['receivables']]);
    expect(card.getByRole('button',{name:/Мы должны.*—/})).toBeDisabled();
    expect(card.getByText(/Долги без архивных объектов/)).toBeVisible();
    expect(card.getByText(/Остаток по всей компании/)).toBeVisible();
  });

  test.each(['loading','select-company','error'])('no stale snapshot when %s', status => {
    mockUseDirectorSummary.mockReturnValue({state:{status,data:{metrics:[{key:'moneyTotal',amount:'11111'}]}}, recordsState:{}});
    render(view());
    const card = within(screen.getByRole('region',{name:'Финансовый баланс'}));
    expect(card.queryByRole('button')).toBeNull();
    expect(card.getByRole('status')).toBeVisible();
  });

  test('project selection, warehouse warning and filtered shortcuts remain actionable', () => {
    const actions = {navigateTo:jest.fn(),setActivePage:jest.fn(),setWarehouseTab:jest.fn(),
      setExpandedProject:jest.fn(),canAccess:id=>['warehouse','projects'].includes(id)};
    render(view({},false,actions));
    expect(screen.queryByText('Старый')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:/Север.*67%/}));
    expect(actions.setExpandedProject).toHaveBeenCalledWith(31);
    expect(actions.navigateTo).toHaveBeenCalledWith('projects');
    fireEvent.click(screen.getByRole('button',{name:/Мало на складе/}));
    expect(actions.setActivePage).toHaveBeenCalledWith('warehouse');
    expect(actions.setWarehouseTab).toHaveBeenCalledWith('main');
    const links=within(screen.getByRole('navigation',{name:'Разделы компании'}));
    expect(links.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(links.getByRole('button',{name:'Склад'}));
    expect(actions.navigateTo).toHaveBeenCalledWith('warehouse');
  });
});

describe('deputy working day', () => {
  const role = 'зам_директора';
  const user = {id:7, companyId:12, role};
  const context = {mode:'company', selectedCompanyId:12, selectedCompany:{companyId:12, role}};
  const projects = [
    {id:2, companyId:12, name:'Корпус', deadline:'2027-01-02T19:30:00Z', estimateSummary:{source:'confirmed',done:400}},
    {id:1, company_id:12, name:'Корпус', deadline:'2027-01-02'},
    {id:3, companyId:12, name:'Архив', archived:true, deadline:'2026-01-01'},
    {id:4, companyId:12, name:'Закрытый', status:'Завершён', deadline:'2026-01-01'},
    {id:5, companyId:15, name:'Другая компания', deadline:'2026-01-01'},
  ];
  const view = (overrides={}, actions={}, rows=projects) => (
    <CompanyTimeZone.Provider value="Asia/Yekaterinburg">
      <DashboardPage ui={{C:{},isMobile:true,darkMode:true}}
        data={{user,companyContext:{...context,...overrides},initialDataLoaded:true,projects:rows}}
        actions={{canAccess:page=>['projects','assignments','supply'].includes(page),
          navigateTo:jest.fn(),setExpandedProject:jest.fn(),projectBudgetSpent:()=>({total:100}),...actions}}/>
    </CompanyTimeZone.Provider>
  );
  beforeEach(()=>{jest.useFakeTimers(); jest.setSystemTime(new Date('2027-01-02T20:00:00Z'));});
  afterEach(()=>jest.useRealTimers());

  test('orders local deadlines, preserves the exact project ID and keeps director profit out', () => {
    const setExpandedProject=jest.fn();
    const navigateTo=jest.fn(()=>setExpandedProject(null));
    const {container}=render(view({}, {navigateTo,setExpandedProject}));
    expect(container.firstChild).toHaveAttribute('data-tone','dark');
    const deadlines=within(screen.getByRole('region',{name:'Сроки объектов'}));
    const buttons=deadlines.getAllByRole('button');
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toHaveAccessibleName(/Корпус.*Срок истёк.*02.01.2027/);
    expect(buttons[1]).toHaveAccessibleName(/Корпус.*Сегодня.*03.01.2027 00:30/);
    fireEvent.click(buttons[1]);
    expect(navigateTo).toHaveBeenCalledWith('projects');
    expect(setExpandedProject.mock.calls).toEqual([[null],[2]]);
    expect(screen.queryByText('Другая компания')).toBeNull();
    expect(screen.queryByText(/Прибыль/)).toBeNull();
    expect(screen.queryByRole('region',{name:'Финансовый баланс'})).toBeNull();
    expect(screen.getByRole('region',{name:'Поручения на главной'})).toBeVisible();
    expect(within(screen.getByRole('navigation',{name:'Разделы компании'})).getAllByRole('button')).toHaveLength(1);
  });

  test('no shortcuts to projects without an active matching company and page permission', () => {
    const {rerender}=render(view({}, {}, []));
    expect(screen.getByText(/нет указанных сроков/)).toBeVisible();
    for (const ctx of [{loading:true},{error:'Ошибка'},{mode:'all_companies'},{selectedCompanyId:18},
      {selectedCompany:{companyId:12,role,active:false}},{selectedCompany:{companyId:12,role:'бухгалтер'}}]) {
      rerender(view(ctx));
      expect(screen.queryByRole('region',{name:'Сроки объектов'})).toBeNull();
    }
    rerender(view({}, {canAccess:()=>false}));
    expect(screen.queryByRole('region',{name:'Сроки объектов'})).toBeNull();
  });

  test('rechecks projects access on click', () => {
    const canAccess=jest.fn(()=>true), navigateTo=jest.fn(), setExpandedProject=jest.fn();
    render(view({}, {canAccess,navigateTo,setExpandedProject}));
    canAccess.mockReturnValue(false);
    fireEvent.click(screen.getByRole('button',{name:'Все объекты'}));
    expect(navigateTo).not.toHaveBeenCalled();
    expect(setExpandedProject).not.toHaveBeenCalled();
  });

  test('director warning agrees with the card after midnight in the company zone', () => {
    render(view({selectedCompany:{companyId:12,role:'директор'}},{},projects.slice(0,2)));
    expect(screen.getByText('Срок истёк: Корпус (до 02.01.2027)')).toBeVisible();
    expect(screen.getByText('Срок · 02.01.2027')).toBeVisible();
    expect(screen.getAllByText(/Срок истёк:/)).toHaveLength(1);
  });
});

test.each([false, true])('accountant sees the same project count as the accounting summary (mobile: %s)', isMobile => {
  const Stats = jest.requireActual('../../components/DashboardStatsGrid').default;
  const Summary = jest.requireActual('../../components/AccountingSummaryPanel').default;
  mockStatsGrid.mockImplementationOnce(props => <Stats {...props}/>);
  const user = {role:'бухгалтер', companyId:4};
  const companyContext = {mode:'company', selectedCompanyId:4, selectedCompany:{companyId:4, role:user.role}};
  const projects = [
    {id:1, companyId:4, status:'В работе'},
    {id:2, company_id:'4', status:'В работе'},
    {id:3, companyId:4, status:'Приостановлен'},
    {id:4, companyId:4, status:'Завершён'},
    {id:5, companyId:4, status:'В работе', archived:true},
    {id:6, companyId:9, status:'В работе'},
  ];
  const actions = {canAccess:page => page === 'accounting', setAccountingTab:jest.fn(),
    visibleActiveProjects:rows => selectableActiveProjectsForUser(rows,user)};
  render(<DashboardPage ui={{C:{}, isMobile}} actions={actions}
    data={{initialDataLoaded:true, user, companyContext, projects}}/>);
  const card = screen.getByRole('button',{name:/Объекты/});
  expect(within(card).getByText('В работе')).toBeVisible();
  expect(within(card).getByText('2 из 4')).toBeVisible();
  render(<Summary C={{}} card={{}} projects={projects} selectedCompanyId={4} invoices={[]} projectPayments={[]}/>);
  expect(screen.getByText('Активных проектов').parentElement.querySelector('b')).toHaveTextContent(/^2 из 4$/);
});

test('accounting project count is scoped to a ready accountant with accounting access', () => {
  const user = {role:'бухгалтер'};
  const context = {mode:'company', selectedCompanyId:4, selectedCompany:{companyId:4, role:user.role}};
  const view = (companyContext, role, page) => <DashboardPage ui={{C:{}}}
    actions={{canAccess:key => page === key, setAccountingTab:jest.fn(), setSupplyTab:jest.fn()}}
    data={{initialDataLoaded:true, user:{role}, companyContext, projects:[]}}/>;
  const {rerender} = render(view(context,user.role,'accounting'));
  expect(mockStatsGrid).toHaveBeenLastCalledWith(expect.objectContaining({accountingProjectLabel:'0 из 0'}));
  for (const args of [[context,user.role,'supply'], [{...context,loading:true},user.role,'accounting'],
    [context,'прораб','accounting']]) {
    mockStatsGrid.mockClear();
    rerender(view(...args));
    expect(mockStatsGrid.mock.calls.some(([props]) => props.accountingProjectLabel != null)).toBe(false);
  }
});

test.each([true,false])('поиск сметчика работает за пределами первых карточек, телефон %s', isMobile => {
  const role = 'сметчик';
  const projects = [
    ...Array.from({length:6}, (_,i)=>({id:i+1,companyId:12,name:'Ангар '+(i+1)})),
    {id:7,companyId:12,name:'Цех ёмкостей'},
    {id:8,companyId:12,name:'Цех ёмкостей'},
    {id:9,companyId:12,name:'Цех старый',status:'Завершён'},
    {id:10,companyId:55,name:'Цех другой компании'},
  ];
  const actions = {canAccess:page=>['projects','estimates'].includes(page),navigateTo:jest.fn(),
    setExpandedProject:jest.fn(),setActiveProjectTab:jest.fn(),setActiveTabGroup:jest.fn(),
    setEstimatesTab:jest.fn(),setEstimateProjectFilter:jest.fn(),setEstimateSearch:jest.fn(),setSelectedEstimate:jest.fn()};
  const view = (companyId,id=3) => <DashboardPage ui={{C:{},isMobile}} actions={actions}
    data={{initialDataLoaded:true,user:{id,role,companyId},projects,
      companyContext:{mode:'company',selectedCompanyId:companyId,selectedCompany:{companyId,role}}}}/>;
  const {rerender}=render(view(12));
  const panel=()=>within(screen.getByRole('region',{name:'Сверка объёмов'}));
  const input=()=>panel().getByRole('searchbox',{name:'Поиск объекта для сверки'});
  const find=value=>fireEvent.change(input(),{target:{value}});
  expect(panel().queryByText(/Цех ёмкостей/)).toBeNull();
  find('  ЦЕХ   ЕМКОСТЕЙ ');
  expect(panel().getByText('Найдено 2 из 8')).toBeVisible();
  expect(panel().queryByText('Цех старый')).toBeNull();
  expect(panel().queryByText('Цех другой компании')).toBeNull();
  find('№8');
  fireEvent.click(panel().getByRole('button',{name:'Сметы по объекту'}));
  expect(actions.setEstimateProjectFilter).toHaveBeenCalledWith('project:12:8');
  find('Ангар');
  fireEvent.click(panel().getByRole('button',{name:/Показать ещё/}));
  expect(panel().getAllByRole('button',{name:'Сметы по объекту'})).toHaveLength(6);
  find('старый');
  expect(panel().getByText(/Объект не найден/)).toBeVisible();
  fireEvent.click(panel().getByRole('button',{name:'Очистить поиск'}));
  expect(input()).toHaveFocus();
  expect(panel().getAllByRole('button',{name:'Сметы по объекту'})).toHaveLength(isMobile?3:5);
  expect(panel().getByRole('button',{name:'Все объекты (8)'})).toBeVisible();
  find('Ангар');
  rerender(view(12,4));
  expect(input()).toHaveValue('');
  find('Ангар');
  rerender(view(55,4));
  expect(panel().getByText('Цех другой компании')).toBeVisible();
  expect(panel().queryByText('Ангар 1')).toBeNull();
  expect(panel().queryByRole('searchbox')).toBeNull();
});
