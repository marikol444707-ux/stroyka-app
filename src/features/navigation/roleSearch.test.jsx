import {workflowNotifications} from '../notifications/workflowNotifications';
import AccountingActsPanel from '../../components/AccountingActsPanel';
import {RecordFocus} from './RecordFocus';
import React from 'react';
import {fireEvent, render, renderHook, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {ROLES} from '../../constants/roles';
import AppHeaderBar from '../../components/AppHeaderBar';
import useCompanySearch from './useCompanySearch';
import {useAppNavigationRuntime} from './appNavigationRuntime';

const user = {id: 7, role: 'кладовщик', companyId: 3};
const data = {
  projects: Array.from({length: 8}, (_, i) => ({id: i + 1, name: 'Цех ' + i, companyId: 3})),
  aiTasks: [{id: 15, title: 'Цех — приёмка', companyId: 3}],
  clients: [{id: 10, name: 'Цех — клиент', companyId: 3}],
  materials: [{id: 11, name: 'Цех — трубы', companyId: 3}, {id: 12, name: 'Цех — краска', companyId: 5}],
  tools: [{id: 13, name: 'Цех — пила', companyId: 3}],
};

test.each([
  ['кладовщик', ['assignment', 'material', 'tool']],
  ['снабженец', ['assignment', 'material', 'tool']],
  ['бухгалтер', ['assignment']],
  ['директор', Array(8).fill('project')],
])('%s — лимит в восемь совпадений применяется после отбора открываемых разделов', (role, types) => {
  const {result} = renderHook(() => useAppNavigationRuntime({
    ROLES, data, state: {user: {...user, role}, globalSearch: 'цех'},
  }));
  expect(result.current.searchResults.map(row => row.recordType)).toEqual(types);
  expect(result.current.searchResults.every(row => result.current.canAccess(row.page))).toBe(true);
});

test('поиск в шапке учитывает доступность перехода и после ответа компании', async () => {
  const original = global.fetch;
  const task = {id: 41, page: 'assignments', title: 'Цех — осмотр', recordType: 'assignment'};
  global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => [
    {id: 5, page: 'projects', title: 'Цех — объект'}, task,
  ]});
  const navigateTo = jest.fn();
  try {
    const {result} = renderHook(() => useAppNavigationRuntime({ROLES, state: {user}}));
    render(<AppHeaderBar API="/api" user={user} activePage="warehouse" globalSearch="цех"
      showSearch canAccess={result.current.canAccess} navigateTo={navigateTo}
      companyContext={{mode: 'company', selectedCompanyId: 3, selectedCompany: {role: user.role}}} />);
    const item = await screen.findByText(task.title);
    expect(screen.queryByText('Цех — объект')).toBeNull();
    fireEvent.click(item);
    expect(navigateTo).toHaveBeenCalledWith('assignments', task);
  } finally {
    global.fetch = original;
  }
});

test('возврат в поиск до закрытия старой выдачи не сбрасывает новый запрос', () => {
  jest.useFakeTimers();
  const toggle = jest.fn();
  try {
    const {unmount} = render(<AppHeaderBar user={user} activePage="warehouse" globalSearch=""
      setShowSearch={toggle} />);
    const input = screen.getByPlaceholderText('Поиск...');
    fireEvent.focus(input);
    fireEvent.blur(input);
    fireEvent.focus(input);
    fireEvent.change(input, {target: {value: 'цех'}});
    jest.advanceTimersByTime(250);
    expect(toggle).toHaveBeenLastCalledWith(true);
    fireEvent.blur(input);
    jest.advanceTimersByTime(250);
    expect(toggle).toHaveBeenLastCalledWith(false);
    toggle.mockClear();
    fireEvent.focus(input);
    fireEvent.blur(input);
    unmount();
    jest.advanceTimersByTime(250);
    expect(toggle).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test.each(Object.keys(ROLES))('ПК: поле поиска по компании зависит от доступных разделов — %s', role => {
  const member = {...user, role};
  const {result} = renderHook(() => useAppNavigationRuntime({
    ROLES, state:{user:member},
  }));
  render(<AppHeaderBar user={member} activePage={ROLES[role].find(page => page !== 'dashboard')}
    canAccess={result.current.canAccess}/>);
  const input = screen.queryByRole('textbox', {name:'Поиск по компании'});
  if (['менеджер_crm', 'заказчик', 'поставщик', 'system_owner', 'platform_admin', 'platform_support',
    'billing_admin', 'account_owner', 'account_admin'].includes(role)) {
    expect(input).toBeNull();
  } else {
    expect(input).toBeVisible();
  }
  expect(screen.getByRole('button', {name:'Открыть меню'})).toBeVisible();
});

test('смена компании на ПК не повторяет запрос и очищает строку до новой выдачи', () => {
  const original = global.fetch;
  global.fetch = jest.fn();
  jest.useFakeTimers();
  function Header({companyId}) {
    const [globalSearch, setGlobalSearch] = React.useState('');
    const [showSearch, setShowSearch] = React.useState(false);
    return <AppHeaderBar API="/api" user={user} activePage="warehouse" canAccess={page => page === 'warehouse'}
      companyContext={{mode:'company', selectedCompanyId:companyId}}
      {...{globalSearch, setGlobalSearch, showSearch, setShowSearch}}/>;
  }
  try {
    const {rerender} = render(<Header companyId={3}/>);
    fireEvent.change(screen.getByLabelText('Поиск по компании'), {target:{value:'Север'}});
    rerender(<Header companyId={4}/>);
    jest.advanceTimersByTime(350);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Поиск по компании')).toHaveValue('');
  } finally {
    global.fetch = original;
    jest.useRealTimers();
  }
});

test('при переходе в CRM снимает общий запрос и не запрашивает недоступные разделы', () => {
  const original = global.fetch;
  global.fetch = jest.fn();
  jest.useFakeTimers();
  try {
    const setGlobalSearch = jest.fn();
    const setShowSearch = jest.fn();
    const view = role => <AppHeaderBar API="/api" user={{...user, role}} activePage={role === 'менеджер_crm' ? 'crm' : 'warehouse'}
      canAccess={page => ROLES[role].includes(page)} companyContext={{mode:'company',selectedCompanyId:3}}
      globalSearch="Север" showSearch setGlobalSearch={setGlobalSearch} setShowSearch={setShowSearch}/>;
    const {rerender} = render(view('кладовщик'));
    expect(screen.getByLabelText('Поиск по компании')).toBeVisible();
    rerender(view('менеджер_crm'));
    jest.advanceTimersByTime(300);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(setGlobalSearch).toHaveBeenCalledWith('');
    expect(setShowSearch).toHaveBeenCalledWith(false);
    expect(screen.queryByLabelText('Поиск по компании')).toBeNull();
  } finally {
    global.fetch = original;
    jest.useRealTimers();
  }
});

test('мобильный поиск прораба учитывает назначения до ограничения выдачи', () => {
  const foreman = {...user, role:'прораб', assignedProjects:['Цех 2']};
  const {result} = renderHook(() => useAppNavigationRuntime({
    ROLES, data, state: {user:foreman, isMobile:true, globalSearch:'цех'},
  }));
  expect(result.current.searchResults.filter(row => row.recordType === 'project').map(row => row.id)).toEqual([3]);
});

function PhoneSearch({navigateTo, member = user, activePage = 'warehouse', companyContext}) {
  const [showSearch, setShowSearch] = React.useState(false);
  const [globalSearch, setGlobalSearch] = React.useState('');
  const {canAccess, searchResults} = useAppNavigationRuntime({
    ROLES, data, state: {user: member, isMobile: true, globalSearch},
  });
  return <AppHeaderBar isMobile user={member} companyContext={companyContext} {...{activePage, navigateTo, showSearch, setShowSearch,
    globalSearch, setGlobalSearch, canAccess, searchResults}}/>;
}

test.each(['заказчик', 'поставщик', 'менеджер_crm', 'system_owner', 'platform_admin', 'platform_support',
  'billing_admin', 'account_owner', 'account_admin'])('нет пустой кнопки общего поиска у роли %s', role => {
  render(<PhoneSearch member={{...user, role}} activePage={ROLES[role][0]}/>);
  expect(screen.queryByRole('button', {name:'Открыть поиск по компании'})).toBeNull();
  expect(screen.getByRole('button', {name:'Открыть меню'})).toBeVisible();
});

test('на телефоне склад видит доступные результаты своей компании и открывает материал один раз', () => {
  const navigateTo = jest.fn();
  render(<PhoneSearch navigateTo={navigateTo}/>);
  const toggle = screen.getByRole('button', {name:'Открыть поиск по компании'});
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('textbox', {name:'Поиск по компании'})).toBeNull();
  userEvent.click(toggle);
  const input = screen.getByRole('textbox', {name:'Поиск по компании'});
  expect(input).toHaveFocus();
  userEvent.type(input, 'цех');
  expect(screen.queryByText('Цех 0')).toBeNull();
  expect(screen.queryByText('Цех — краска')).toBeNull();
  userEvent.click(screen.getByText('Цех — трубы'));
  expect(navigateTo).toHaveBeenCalledTimes(1);
  expect(navigateTo).toHaveBeenCalledWith('warehouse', expect.objectContaining({id:11, companyId:3}));
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(input).toHaveValue('');
});

test('на телефоне Escape закрывает поиск, смена роли или страницы скрывает прежнюю выдачу', () => {
  const navigateTo = jest.fn();
  const {rerender} = render(<PhoneSearch navigateTo={navigateTo}/>);
  const toggle = screen.getByRole('button', {name:'Открыть поиск по компании'});
  const search = () => {
    userEvent.click(toggle);
    userEvent.type(screen.getByRole('textbox', {name:'Поиск по компании'}), 'цех');
    expect(screen.getByText('Цех — трубы')).toBeVisible();
  };
  search();
  userEvent.keyboard('{ArrowDown}{Escape}');
  expect(toggle).toHaveFocus();
  search();
  rerender(<PhoneSearch navigateTo={navigateTo} member={{...user, role:'бухгалтер'}}/>);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  rerender(<PhoneSearch navigateTo={navigateTo}/>);
  expect(screen.queryByText('Цех — трубы')).toBeNull();
  search();
  rerender(<PhoneSearch navigateTo={navigateTo} companyContext={{mode:'company', selectedCompanyId:5}}/>);
  expect(screen.getByPlaceholderText('Поиск...')).toHaveValue('');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  rerender(<PhoneSearch navigateTo={navigateTo}/>);
  search();
  rerender(<PhoneSearch activePage="assignments" navigateTo={navigateTo}/>);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(navigateTo).not.toHaveBeenCalled();
});

const hits = [
  {page:'projects', id:1, title:'Цех — объект'},
  {page:'assignments', id:3, title:'Цех — проверка'},
  {page:'warehouse', id:7, title:'Цех — труба', subtitle:'3 шт'},
];

function SearchPage({navigateTo}) {
  const [showSearch, setShowSearch] = React.useState(true);
  const [globalSearch, setGlobalSearch] = React.useState('Цех');
  return <AppHeaderBar user={user} activePage="warehouse" searchResults={hits}
    canAccess={page=>ROLES[user.role].includes(page)} navigateTo={navigateTo}
    {...{showSearch, setShowSearch, globalSearch, setGlobalSearch}}/>;
}

test('Tab переводит фокус в доступную выдачу, Enter открывает выбранную запись один раз', () => {
  const navigateTo=jest.fn();
  render(<SearchPage navigateTo={navigateTo}/>);
  const input=screen.getByPlaceholderText('Поиск...');
  userEvent.click(input);
  userEvent.tab();
  expect(screen.getByRole('button',{name:'Цех — проверка'})).toHaveFocus();
  expect(screen.queryByText('Цех — объект')).toBeNull();
  userEvent.tab();
  expect(screen.getByRole('button',{name:/Цех — труба/})).toHaveFocus();
  userEvent.keyboard('{Enter}');
  expect(navigateTo).toHaveBeenCalledTimes(1);
  expect(navigateTo).toHaveBeenCalledWith('warehouse', hits[2]);
  expect(input).toHaveValue('');
  expect(screen.queryByText('Цех — проверка')).toBeNull();
});

test('стрелки и Escape возвращают к запросу без перехода, выдачу можно снова открыть', () => {
  const navigateTo=jest.fn();
  render(<SearchPage navigateTo={navigateTo}/>);
  const input=screen.getByPlaceholderText('Поиск...');
  userEvent.click(input);
  userEvent.keyboard('{ArrowDown}');
  const first=screen.getByRole('button',{name:'Цех — проверка'});
  expect(first).toHaveFocus();
  userEvent.keyboard('{ArrowDown}');
  expect(screen.getByRole('button',{name:/Цех — труба/})).toHaveFocus();
  userEvent.keyboard('{ArrowUp}');
  expect(first).toHaveFocus();
  userEvent.keyboard('{ArrowUp}');
  expect(input).toHaveFocus();
  userEvent.keyboard('{ArrowDown}{Escape}');
  expect(input).toHaveFocus();
  expect(input).toHaveValue('Цех');
  expect(screen.queryByText('Цех — проверка')).toBeNull();
  userEvent.keyboard('{ArrowDown}');
  expect(screen.getByText('Цех — проверка')).toBeVisible();
  expect(navigateTo).not.toHaveBeenCalled();
});

test('таймер закрытия срабатывает только после выхода из результатов', () => {
  jest.useFakeTimers();
  const toggle=jest.fn();
  try {
    render(<AppHeaderBar activePage="projects" showSearch globalSearch="Цех"
      searchResults={hits.slice(0,1)} setShowSearch={toggle}/>);
    userEvent.click(screen.getByRole('textbox',{name:'Поиск по компании'}));
    userEvent.tab();
    jest.advanceTimersByTime(300);
    expect(screen.getByRole('button',{name:'Цех — объект'})).toHaveFocus();
    expect(toggle).not.toHaveBeenCalled();
    userEvent.tab();
    jest.advanceTimersByTime(300);
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(toggle).toHaveBeenCalledWith(false);
  } finally {
    jest.useRealTimers();
  }
});

describe('версия в выдаче общего поиска', () => {
  test.each([
    ['Объект', 'Объект · версия 2'],
    ['Объект · версия 12', 'Объект · версия 12 · версия 2'],
    ['', 'версия 2'],
  ])('сохраняет подпись из общего ответа и добавляет недостающую версию %#', (subtitle, caption) => {
    const hit = {recordType:'contract', page:'projects', id:3, title:'Договор', subtitle, version:2};
    render(<AppHeaderBar user={director} activePage="projects" showSearch globalSearch="Договор" searchResults={[hit]}/>);
    expect(screen.getByText(caption)).toBeVisible();
  });

  const director = {...user, role:'директор'};
  const doc = {id:12, companyId:3, projectId:7, projectName:'Север', docType:'Договор', number:'К-12'};
  const search = (row, query) => renderHook(() => useAppNavigationRuntime({
    ROLES, data:{projectDocuments:[row]}, state:{user:director, globalSearch:query},
  })).result.current.searchResults;

  test.each([
    [{contractVersion:1}, 'Договор', 'Север · версия 1', 1],
    [{contract_version:'2'}, 'Север · версия 2', 'Север · версия 2', '2'],
    [{contractVersion:13, projectName:''}, 'версия 13', 'версия 13', 13],
    [{}, 'К-12', 'Север', ''],
  ])('подпись без повтора и переход с исходной версией %#', (fields, query, caption, version) => {
    const navigateTo = jest.fn();
    const rows = search({...doc, ...fields}, query);
    expect(rows).toHaveLength(1);
    render(<AppHeaderBar user={director} activePage="projects" globalSearch={query}
      showSearch navigateTo={navigateTo} searchResults={rows}/>);
    const button = screen.getByRole('button', {name:/Договор К-12/});
    expect(screen.getByText(caption)).toBeVisible();
    fireEvent.click(button);
    expect(navigateTo).toHaveBeenCalledWith('projects', expect.objectContaining({
      recordType:'document', id:12, projectId:7, companyId:3, version,
    }));
  });
});

describe('переход из поиска к объекту', () => {
  const project = {recordType: 'project', id: 1, companyId: 3};
  function open(target, overrides = {}, source = data) {
    const actions = {
      setActivePage: jest.fn(), setShowForm: jest.fn(), setEditingItem: jest.fn(),
      setExpandedProject: jest.fn(), setExpandedClient: jest.fn(), setEditingPlItem: jest.fn(),
      setShowPiecework: jest.fn(), setSelectedPricelist: jest.fn(), setPricelistItems: jest.fn(),
      setShowInvites: jest.fn(), setShowOffers: jest.fn(), setShowSearch: jest.fn(),
      setGlobalSearch: jest.fn(), setShowArchive: jest.fn(), setSelectedInventory: jest.fn(),
      setSidebarVisible: jest.fn(), setSelectedWarehouseProject: jest.fn(),
      setInlineEditPl: jest.fn(), setShowRoomForm: jest.fn(),
    };
    const state = {
      user: {...user, role: 'директор'}, activePage: 'projects', showForm: true,
      editingItem: data.projects[0], globalSearch: 'Цех',
      companyContext: {mode: 'company', selectedCompanyId: 3}, ...overrides,
    };
    const {result} = renderHook(() => useAppNavigationRuntime({ROLES, data: source, state, actions}));
    result.current.navigateTo('projects', target);
    expect(actions.setShowSearch).toHaveBeenCalledWith(false);
    expect(actions.setGlobalSearch).toHaveBeenCalledWith('');
    return actions;
  }

  const source = {projects: [
    {...data.projects[0], archived: true},
    {...data.projects[1], status: 'Завершён'},
    data.projects[2],
    {...data.projects[3], companyId: 4, archived: true},
  ]};
  const documentHit = {recordType: 'document', id: 82, projectId: 2, companyId: 3};

  test('назначенный объект доступен прорабу и после завершения', () => {
    const state = {user: {...user, role: 'прораб', assignedProjects: ['Цех 0']}, showForm: false};
    expect(open(project, state, source).setShowArchive).toHaveBeenCalledWith(true);
  });

  test.each([project, {...project, projectId: 1}, documentHit])(
    'открывает архив по состоянию объекта для %j', target => {
      expect(open(target, {showForm: false}, source).setShowArchive).toHaveBeenCalledWith(true);
    });

  test.each([
    [{...project, id: 3, archived: true}, {}],
    [{...documentHit, projectId: 3, archivedAt: '2026-01-01'}, {}],
    [{...documentHit, projectId: null, id: 1}, {}],
    [{...documentHit, projectId: 4}, {}],
    [{...documentHit, companyId: 4}, {}],
    [{...project, recordType: 'assignment', projectId: 1}, {}],
    [project, {companyContext: {mode: 'all_companies'}}],
    [project, {user: {...user, role: 'прораб', assignedProjects: ['Цех 2']}}],
  ])('не переключает список по чужому, активному или несвязанному результату %j', (target, state) => {
    expect(open(target, state, source).setShowArchive).toHaveBeenCalledWith(false);
  });

  test.each([project, {...project, projectId: '1'}])('не закрывает редактирование %j', target => {
    const actions = open(target);
    expect(actions.setShowForm).not.toHaveBeenCalled();
    expect(actions.setEditingItem).not.toHaveBeenCalled();
  });

  test.each([
    [undefined, {}],
    [{...project, id: 2}, {}],
    [{...project, companyId: 4}, {}],
    [project, {editingItem: {...data.projects[0], companyId: 4}}],
    [project, {editingItem: null}],
    [project, {activePage: 'clients'}],
    [project, {showForm: false}],
    [project, {companyContext: {mode: 'all_companies'}}],
  ])('сохраняет обычный сброс формы для %j и %j', (target, state) => {
    const actions = open(target, state);
    expect(actions.setShowForm).toHaveBeenCalledWith(false);
    expect(actions.setEditingItem).toHaveBeenCalledWith(null);
  });
});

describe('объект из двух источников поиска', () => {
  const project = {recordType:'project', page:'projects', id:21, projectId:21, companyId:3, title:'Север', subtitle:'Заказчик'};

  test.each(['директор', 'прораб'])('%s видит одну строку на объект и сохраняет переход', async role => {
    const original = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ok:true, json:async () => [
      {...project, companyId:'3', id:'21', projectId:'21', subtitle:'Объект'},
      {...project, id:22, projectId:22, subtitle:'Другой заказчик'},
    ]});
    const navigateTo = jest.fn();
    try {
      render(<AppHeaderBar API="/api" user={{...user, role}} activePage="projects" globalSearch="Север"
        showSearch companyContext={{mode:'company', selectedCompanyId:3}}
        navigateTo={navigateTo} searchResults={[project]}/>);
      await screen.findByText('Другой заказчик');
      expect(screen.getAllByText('Север')).toHaveLength(2);
      expect(screen.queryByText('Объект')).toBeNull();
      fireEvent.click(screen.getByText('Заказчик'));
      expect(navigateTo).toHaveBeenCalledWith('projects', project);
    } finally {
      global.fetch = original;
    }
  });

  test('не объединяет компании, конфликтующие ссылки и другие типы записей', () => {
    const rows = [project, {...project, companyId:4}, {...project, companyId:null},
      {...project, projectId:44}, {...project, recordType:'document'}];
    const {result} = renderHook(() => useCompanySearch('/api', user, null, 'Север', true, rows));
    expect(result.current.rows).toEqual(rows);
  });
});

describe('одинаковые остатки в поиске', () => {
  const context = {mode:'company', selectedCompanyId:3};
  const projects = [{id:1, companyId:3, name:'Север'}, {id:2, companyId:3, name:'Юг'}];
  const item = {id:51, name:'Кабель', quantity:0, unit:'м', project:'Север', companyId:3};
  const search = (materials, visible = projects, companyContext = context) => renderHook(() =>
    useAppNavigationRuntime({ROLES, data:{projects:visible, materials}, state:{user, globalSearch:'каб', companyContext}})
  ).result.current.searchResults;

  test('различает склады при одинаковом названии и нулевом остатке', () => {
    const rows = search([item, {...item, id:52, project:'Юг'}, {...item, id:53, companyId:5}]);
    expect(rows.map(row => row.projectHint)).toEqual(['Север', 'Юг']);
    expect(rows.map(row => [row.id, row.subtitle])).toEqual([[51, 'Север · 0 м'], [52, 'Юг · 0 м']]);
  });

  test.each([
    [[projects[1]], item, context],
    [[...projects, {...projects[0], id:4}], item, context],
    [[{...projects[0], archived:true}], item, context],
    [[{...projects[0], companyId:5}], item, context],
    [projects, {...item, projectId:2}, context],
    [projects, item, {...context, loading:true}],
    [projects, item, {mode:'company'}],
  ])('не добавляет недостоверное название объекта %#', (visible, material, scope) => {
    expect(search([material], visible, scope)[0]).toMatchObject({subtitle:'0 м', projectHint:''});
  });

  test('не разбирает имя объекта по разделителю в оформленной подписи', () => {
    const name = 'Север · очередь 2';
    const [row] = search([{...item, project:name}], [{...projects[0], name}]);
    expect(row).toMatchObject({subtitle:'Север · очередь 2 · 0 м', projectHint:name});
  });

  test('ответ компании не дублирует позицию и сохраняет другие ID', async () => {
    const original = global.fetch;
    const row = {page:'warehouse', recordType:'material', title:'Кабель', companyId:3};
    global.fetch = jest.fn().mockResolvedValue({ok:true, json:async () => [
      {...row, id:'51', subtitle:'Север'}, {...row, id:52, subtitle:'Юг'},
    ]});
    const navigateTo = jest.fn();
    try {
      render(<AppHeaderBar API="/api" user={user} activePage="warehouse" globalSearch="каб" showSearch
        companyContext={context} navigateTo={navigateTo} searchResults={search([item])} />);
      await screen.findByText('Юг');
      expect(screen.getAllByText('Кабель')).toHaveLength(2);
      fireEvent.click(screen.getByText('Север · 0 м'));
      expect(navigateTo).toHaveBeenCalledWith('warehouse', expect.objectContaining({id:51, companyId:3, projectHint:'Север'}));
    } finally {
      global.fetch = original;
    }
  });
});

test('одна строка на документ или договор при разных подписях из двух источников', async () => {
  const original = global.fetch;
  const doc = {page:'projects', companyId:3, recordType:'document', id:21, projectId:5, version:2, title:'Реестр', subtitle:'Цех'};
  const contract = {...doc, recordType:'contract', title:'Д-21', version:''};
  const brigade = {...contract, recordType:'brigade_contract', title:'БР-21'};
  global.fetch = jest.fn().mockResolvedValue({ok:true, json:async () => [
    {...doc, id:'21', companyId:'3', version:'2', title:'Акт 21', subtitle:'Цех · Монтаж'},
    {...contract, projectId:null, subtitle:'Исполнитель · Цех'},
    {...brigade, projectId:null, title:'Договор бригады № 21'},
    {...doc, id:22, title:'Реестр'},
    {...doc, version:3, title:'Следующая версия'},
  ]});
  const navigateTo = jest.fn();
  try {
    render(<AppHeaderBar API="/api" user={{...user, role:'директор'}} activePage="projects" globalSearch="цех"
      showSearch companyContext={{mode:'company', selectedCompanyId:3}}
      navigateTo={navigateTo} searchResults={[doc, contract, brigade]} />);
    await screen.findByText('Следующая версия');
    const results = screen.getByRole('group', {name:'Результаты поиска'});
    expect(results.querySelectorAll('button')).toHaveLength(5);
    expect(screen.getAllByText('Реестр')).toHaveLength(2);
    expect(screen.queryByText('Акт 21')).toBeNull();
    expect(screen.queryByText('Договор бригады № 21')).toBeNull();
    fireEvent.click(screen.getByText('Д-21'));
    expect(navigateTo).toHaveBeenCalledWith('projects', contract);
  } finally {
    global.fetch = original;
  }
});

test('похожие документы разных компаний, объектов и версий остаются разными результатами', () => {
  const doc = {recordType:'document', page:'projects', id:9, companyId:3, projectId:2, version:'1', title:'Акт'};
  const rows = [doc, {...doc, companyId:4}, {...doc, projectId:3}, {...doc, version:'2'}];
  const {result} = renderHook(() => useCompanySearch('/api', user, null, 'акт', true, rows));
  expect(result.current.rows).toEqual(rows);
});

describe('акт из общего поиска', () => {
  const accountant = {...user, role:'бухгалтер'};
  const context = {mode:'company', selectedCompanyId:3, selectedCompany:{companyId:3, role:accountant.role}};
  const item = {id:25, companyId:3, project:'Сосны', masterName:'Исполнитель', status:'Черновик'};
  const hit = {page:'accounting', recordType:'interim_act', companyId:3, id:25, title:'Акт № 25'};
  function navigation(member = accountant, scope = context, state = {}, interimActs = [item]) {
    const actions = {
      setAccountingTab:jest.fn(), setRecordFocus:jest.fn(), setActivePage:jest.fn(),
      setShowForm:jest.fn(), setEditingItem:jest.fn(), setExpandedProject:jest.fn(),
      setExpandedClient:jest.fn(), setEditingPlItem:jest.fn(), setShowPiecework:jest.fn(),
      setSelectedPricelist:jest.fn(), setPricelistItems:jest.fn(), setShowInvites:jest.fn(),
      setShowOffers:jest.fn(), setShowSearch:jest.fn(), setGlobalSearch:jest.fn(),
      setShowArchive:jest.fn(), setSelectedInventory:jest.fn(), setSidebarVisible:jest.fn(),
      setSelectedWarehouseProject:jest.fn(), setInlineEditPl:jest.fn(), setShowRoomForm:jest.fn(),
    };
    const {result} = renderHook(() => useAppNavigationRuntime({ROLES, actions, data:{interimActs},
      state:{user:member, companyContext:scope, globalSearch:hit.title, ...state}}));
    return {...result.current, actions};
  }

  const review = {...item, status:'На проверке'};
  const noticeFor = member => workflowNotifications(member, [], [], [review])[0];

  test.each(['директор','бухгалтер'])('%s открывает точную строку по уведомлению, не теряя форму в актах', role => {
    const member = {...accountant, role};
    const scope = {...context, selectedCompany:{companyId:3, role}};
    const notice = noticeFor(member);
    const {navigateTo, actions} = navigation(member, scope,
      {activePage:'accounting', accountingTab:'acts', showForm:true}, [{...review, id:250}, review]);
    navigateTo('accounting', notice);
    expect(actions.setAccountingTab).toHaveBeenCalledWith('acts');
    expect(actions.setRecordFocus).toHaveBeenCalledWith({
      recordType:'interim_act', companyId:3, id:25, role, userId:member.id,
    });
    expect(actions.setShowForm).not.toHaveBeenCalled();
    expect(actions.setEditingItem).not.toHaveBeenCalled();
    expect(notice.id).toBe('act:3:25:На проверке');
  });

  test.each([
    ['заместитель', {...accountant, role:'зам_директора'}, {}, [review], {}],
    ['другой получатель', accountant, {}, [review], {recipientUserId:88}],
    ['другая компания', accountant, {selectedCompanyId:4}, [review], {}],
    ['сводный режим', accountant, {mode:'all_companies'}, [review], {}],
    ['другая запись', accountant, {}, [{...review, id:250}], {}],
    ['акт удалён', accountant, {}, [], {}],
    ['другой статус', accountant, {}, [{...review, status:'Подписан'}], {}],
    ['собственный акт', accountant, {}, [{...review, createdById:accountant.id}], {}],
    ['акт другой компании', accountant, {}, [{...review, companyId:4}], {}],
  ])('уведомление не меняет вкладку и форму — %s', (_, member, patch, acts, overrides) => {
    const scope = {...context, selectedCompany:{companyId:3, role:member.role}, ...patch};
    const {navigateTo, actions} = navigation(member, scope, {}, acts);
    navigateTo('accounting', {...noticeFor(member), ...overrides});
    expect(actions.setRecordFocus).not.toHaveBeenCalled();
    expect(actions.setAccountingTab).not.toHaveBeenCalled();
    expect(actions.setActivePage).not.toHaveBeenCalled();
    expect(actions.setShowForm).not.toHaveBeenCalled();
  });

  test('директор видит один акт с исполнителем и сохраняет фокус при ответе компании', async () => {
    const director = {...accountant, role:'директор'};
    const scope = {...context, selectedCompany:{companyId:3, role:director.role}};
    const {searchResults} = navigation(director, scope);
    const original = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ok:true, json:async () => [
      {...hit, id:'25', companyId:'3', projectId:null, subtitle:'Исполнитель · Сосны'},
      {...hit, companyId:4, subtitle:'Другая компания'},
      {...hit, id:251, title:'Акт № 251', subtitle:'Исполнитель · Сосны'},
    ]});
    const navigateTo = jest.fn();
    try {
      render(<AppHeaderBar API="/api" user={director} companyContext={scope} activePage="projects"
        showSearch globalSearch={hit.title} searchResults={searchResults} navigateTo={navigateTo}/>);
      const first = screen.getByRole('button', {name:/Акт № 25 Сосны/});
      first.focus();
      await screen.findByText('Акт № 251');
      expect(screen.getAllByText(hit.title)).toHaveLength(1);
      expect(first).toHaveFocus();
      expect(first).toHaveTextContent('Исполнитель · Сосны');
      expect(screen.queryByText('Другая компания')).not.toBeInTheDocument();
      fireEvent.click(first);
      expect(navigateTo).toHaveBeenCalledWith('accounting', expect.objectContaining({id:25, companyId:3}));
      expect(searchResults[0].subtitle).toBe('Сосны');
    } finally {
      global.fetch = original;
    }
  });

  test('разные компании, типы записей и акты без достоверного ID остаются раздельными', () => {
    const rows = [
      {...hit, subtitle:'Сосны'}, {...hit, id:'25', subtitle:'  '},
      {...hit, companyId:4, subtitle:'Сосны'}, {...hit, id:26, subtitle:'Сосны'},
      {...hit, recordType:'contract', page:'projects', subtitle:'Сосны'},
      {...hit, id:null}, {...hit, id:null},
    ];
    const {result} = renderHook(() => useCompanySearch('/api', accountant, context, '', false, rows));
    expect(result.current.rows).toEqual([rows[0], ...rows.slice(2)]);
  });

  test.each(['бухгалтер','директор'])('%s открывает вкладку актов и точную строку без записи', role => {
    const member = {...accountant, role};
    const scope = {...context, selectedCompany:{companyId:3, role}};
    const {navigateTo, searchResults, actions} = navigation(member, scope);
    expect(searchResults).toHaveLength(1);
    navigateTo('accounting', searchResults[0]);
    expect(actions.setAccountingTab).toHaveBeenCalledWith('acts');
    const intent = actions.setRecordFocus.mock.calls[0][0];
    const first = {...item, id:250};
    const clear = jest.fn();
    const view = focus => <RecordFocus.Provider value={[focus,clear]}>
      <AccountingActsPanel user={member} companyContext={scope} interimActs={[first,item]}
        C={{}} newAct={{}} matchSearch={()=>true} badge={()=>null} />
    </RecordFocus.Provider>;
    const {rerender} = render(view(null));
    const status = screen.getByLabelText('Фильтр статуса акта');
    fireEvent.change(status, {target:{value:'paid'}});
    rerender(view(intent));
    expect(status).toHaveValue('all');
    expect(screen.getByText(/№25 · Исполнитель/).closest('[tabindex="-1"]')).toHaveFocus();
    expect(clear).toHaveBeenCalledWith(null);
    rerender(view(null));
    fireEvent.change(status, {target:{value:'paid'}});
    expect(status).toHaveValue('paid');
  });

  test.each([
    [{...hit, companyId:4}, accountant, context],
    [{...hit, id:'25x'}, accountant, context],
    [hit, accountant, {...context,mode:'all_companies'}],
    [hit, accountant, {...context,selectedCompany:{...context.selectedCompany,active:false}}],
    [hit, accountant, {...context,selectedCompany:{...context.selectedCompany,role:'директор'}}],
    [hit, {...accountant,role:'зам_директора'}, {...context,selectedCompany:{companyId:3,role:'зам_директора'}}],
  ])('не открывает недоступный акт %#', (row, member, scope) => {
    const {actions,navigateTo} = navigation(member, scope);
    navigateTo('accounting', row);
    expect(actions.setAccountingTab).not.toHaveBeenCalled();
    expect(actions.setRecordFocus).not.toHaveBeenCalled();
    expect(actions.setActivePage).not.toHaveBeenCalled();
  });

  test('повторный поиск на вкладке актов не закрывает открытую форму', () => {
    const {navigateTo,actions} = navigation(accountant, context, {
      activePage:'accounting', accountingTab:'acts', showForm:true,
    });
    navigateTo('accounting', hit);
    expect(actions.setShowForm).not.toHaveBeenCalled();
    expect(actions.setEditingItem).not.toHaveBeenCalled();
    expect(actions.setAccountingTab).toHaveBeenCalledWith('acts');
  });

  test('у заместителя нет перехода к закрытой вкладке даже при совпадении из общего поиска', () => {
    const member = {...accountant, role:'зам_директора'};
    const scope = {...context, selectedCompany:{companyId:3, role:member.role}};
    const {canAccess,searchResults} = navigation(member, scope);
    expect(searchResults).toEqual([]);
    render(<AppHeaderBar user={member} activePage="accounting" canAccess={canAccess}
      companyContext={scope} showSearch globalSearch={hit.title} searchResults={[hit]}/>);
    expect(screen.queryByText(hit.title)).toBeNull();
  });

  test('не подменяет отсутствующий акт одноимённой записью другой компании', () => {
    const {navigateTo, actions} = navigation();
    navigateTo('accounting', hit);
    const intent = actions.setRecordFocus.mock.calls[0][0];
    const refreshData = jest.fn();
    render(<RecordFocus.Provider value={[intent,jest.fn()]}>
      <AccountingActsPanel user={accountant} companyContext={context} interimActs={[{...item,companyId:4}]}
        C={{}} newAct={{}} matchSearch={()=>true} badge={()=>null} refreshData={refreshData}/>
    </RecordFocus.Provider>);
    expect(screen.getByRole('status')).toHaveTextContent('Акт не найден');
    expect(document.activeElement).toBe(document.body);
    expect(refreshData).not.toHaveBeenCalled();
  });
});
