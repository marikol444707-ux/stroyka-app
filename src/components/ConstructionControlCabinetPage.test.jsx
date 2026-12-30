import AppRoleCabinetRoutes from './AppRoleCabinetRoutes';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import ConstructionControlCabinetPage from './ConstructionControlCabinetPage';

const project = { id: 9, companyId: 2, name: 'Школа', status: 'В работе' };
const user = {
  id: 4,
  name: 'Инспектор',
  role: 'стройконтроль',
  companyId: 2,
  assignedProjects: ['Школа'],
};

function renderCabinet(extra = {}) {
  const logout = jest.fn();
  const refreshData = jest.fn(async () => {});
  render(
    <ConstructionControlCabinetPage
      user={user}
      handleLogout={logout}
      projects={[project]}
      workJournal={[{
        id: 1, projectId: 9, companyId: 2, project: 'Школа',
        description: 'Кладка стен', status: 'Подтверждено', quantity: 2, unit: 'м3',
      }]}
      hiddenActs={[{
        id: 3, projectId: 9, companyId: 2, projectName: 'Школа',
        actNumber: 'АОСР-1', workName: 'Арматура', quantity: 1, unit: 'т',
      }]}
      projectDocuments={[{
        id: 8, projectId: 9, companyId: 2, docType: 'Договор', number: '15', docDate: '2026-01-01',
      }]}
      prescriptionsList={[{
        id: 6, projectId: 9, companyId: 2, violation: 'Нет ограждения', status: 'Открыто',
      }]}
      refreshData={refreshData}
      {...extra}
    />,
  );
  return { logout, refreshData };
}

test('shows works, acts, remarks and object documents with logout', () => {
  const { logout } = renderCabinet();
  expect(screen.getByText('Кладка стен')).toBeInTheDocument();
  expect(screen.getByText('АОСР-1 · Арматура')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Предписания' }));
  expect(screen.getByText('Нет ограждения')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Документы' }));
  expect(screen.getByText('Договор № 15')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
  expect(logout).toHaveBeenCalledTimes(1);
});

test('issues a remark for the selected object', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ id: 21, ok: true }) }));
  const { refreshData } = renderCabinet();
  fireEvent.click(screen.getByRole('button', { name: 'Предписания' }));
  fireEvent.change(screen.getByLabelText('Замечание'), { target: { value: 'Трещина в плите' } });
  fireEvent.click(screen.getByRole('button', { name: 'Выдать предписание' }));
  expect(await screen.findByText('Предписание выдано')).toBeInTheDocument();
  const post = global.fetch.mock.calls.find(([, init]) => init && init.method === 'POST');
  expect(String(post[0])).toContain('/prescriptions');
  const body = JSON.parse(post[1].body);
  expect(body).toMatchObject({
    projectId: 9,
    projectName: 'Школа',
    violation: 'Трещина в плите',
    issuedByRole: 'Стройконтроль',
    status: 'Открыто',
  });
  expect(refreshData).toHaveBeenCalledWith('project-prescriptions');
});

test('keeps the menu when the object is not assigned', () => {
  render(
    <ConstructionControlCabinetPage
      user={{ id: 4, name: 'Инспектор', role: 'стройконтроль', assignedProjects: ['Чужой объект'] }}
      handleLogout={jest.fn()}
      projects={[project]}
      refreshData={jest.fn()}
    />,
  );
  expect(screen.getByRole('navigation', { name: 'Меню' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Выйти' })).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Объекты не назначены');
});

test('контроль может принять или вернуть устранение с комментарием',async()=>{
  renderCabinet({prescriptionsList:[{id:5,projectId:9,companyId:2,status:'На проверке',violation:'Проверить',fixNotes:'Выполнено'}]});
  fireEvent.click(screen.getByRole('button',{name:/Предписания/}));
  expect(screen.getByText('Выполнено')).toBeInTheDocument();
  expect(screen.getByText('Принять')).toBeInTheDocument();
  expect(screen.getByText('Вернуть')).toBeInTheDocument();
});

test('фотографии стройконтроля ограничены выбранным объектом, актами и журналом', () => {
  const open = jest.fn();
  renderCabinet({setShowPhotoModal:open,workJournal:[
    {id:1,projectId:9,companyId:2,photoUrl:'/a.jpg,/b.jpg'},
    {id:2,projectId:92,companyId:2,photoUrl:'/other.jpg'},
  ],hiddenActs:[{id:3,companyId:2,projectId:9,photos:'/c.jpg'}]});
  fireEvent.click(screen.getByRole('button',{name:'Фото'}));
  expect(screen.getAllByRole('img')).toHaveLength(3);
  fireEvent.click(screen.getAllByRole('img')[0]);
  expect(open).toHaveBeenCalledWith('/a.jpg');
  expect(screen.queryByText(/Загрузить/)).toBeNull();
});

test('черновик и связанная работа не переносятся на следующий объект', () => {
  renderCabinet({user:{...user,assignedProjects:['Школа','Корпус']},
    projects:[project,{id:10,name:'Корпус',companyId:2}]});
  fireEvent.click(screen.getByRole('button',{name:'Предписания'}));
  fireEvent.change(screen.getByLabelText('Замечание'),{target:{value:'Осмотр первого объекта'}});
  fireEvent.change(screen.getByLabelText('Работа'),{target:{value:'1'}});
  fireEvent.change(screen.getByLabelText('Объект'),{target:{value:'10'}});
  expect(screen.getByLabelText('Замечание')).toHaveValue('');
  expect(screen.getByLabelText('Работа')).toHaveValue('');
  expect(screen.queryByText('Нет ограждения')).toBeNull();
});

test('считает материалы выбранного объекта и ведёт к повторной проверке', () => {
  renderCabinet({
    user:{...user,assignedProjects:['Школа','Корпус']}, projects:[project,{id:10,name:'Корпус',companyId:2}],
    prescriptionsList:[
      {id:1,companyId:2,projectId:9,status:'На проверке',violation:'Осмотр А'},
      {id:2,companyId:3,projectId:9,status:'На проверке',violation:'Другой участок'},
      {id:3,companyId:2,projectId:10,status:'Открыто',violation:'Осмотр Б'},
    ],
  });
  expect(screen.getByRole('button',{name:'Работы и акты'})).toHaveTextContent('2');
  fireEvent.click(screen.getByRole('button',{name:'На проверке · 1'}));
  expect(screen.getByRole('button',{name:'Предписания'})).toHaveAttribute('aria-current','page');
  expect(screen.getByText('Осмотр А')).toBeVisible();
  expect(screen.queryByText('Другой участок')).toBeNull();
  fireEvent.change(screen.getByLabelText('Объект'),{target:{value:'10'}});
  expect(screen.queryByText(/На проверке ·/)).toBeNull();
  expect(screen.getByText('Осмотр Б')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Работы и акты'}));
  expect(screen.getByRole('button',{name:'Работы и акты'})).toHaveTextContent('0');
  expect(screen.queryByText('Кладка стен')).toBeNull();
});

const rows = (n, fields) => Array.from({length:n}, (_, i) => ({
  id:i+1, projectId:9, companyId:2, ...fields(i+1),
}));

test('доступно продолжение каждого списка, в том числе третья порция работ', () => {
  renderCabinet({
    workJournal:rows(61, id=>({description:'Работа №'+id})),
    hiddenActs:rows(21, id=>({actNumber:'А-'+id})),
    supervisorActs:rows(21, id=>({actNumber:'О-'+id})),
  });
  const more = name => screen.getByRole('button',{name});
  expect(screen.getAllByRole('article')).toHaveLength(70);
  fireEvent.click(more(/Показать ещё.*Работы/));
  expect(screen.getByText('Работа №60')).toBeVisible();
  expect(screen.queryByText('Работа №61')).toBeNull();
  expect(screen.queryByText('А-21')).toBeNull();
  fireEvent.click(more(/Показать ещё.*Работы/));
  fireEvent.click(more(/Показать ещё.*Акты скрытых работ/));
  fireEvent.click(more(/Показать ещё.*Акты осмотра/));
  expect(screen.getByText('Работа №61')).toBeVisible();
  expect(screen.getByText('О-21')).toBeVisible();
  expect(screen.getByText('А-21')).toBeVisible();
  expect(screen.queryByRole('button',{name:/Показать ещё/})).toBeNull();
});

test('поиск идёт по видимым данным до ограничения списка и сбрасывается при смене объекта', () => {
  renderCabinet({
    user:{...user,assignedProjects:['Школа','Корпус']}, projects:[project,{id:10,name:'Корпус',companyId:2}],
    workJournal:[...rows(31,id=>({description:'Работа №'+id,master_name:id===31?'Алёна':'Мастер',internal:'Скрыто'})),
      {id:32,projectId:10,companyId:2,description:'Скрыто в корпусе'}],
    hiddenActs:[...rows(21,id=>({actNumber:'А-'+id,workDate:'2026-01-10'})),
      {id:22,projectId:9,companyId:3,actNumber:'Скрыто в другой компании'}],
    supervisorActs:rows(21,id=>({actNumber:'О-'+id,description:id===21?'Испытание':'Обход'})),
  });
  const search = () => screen.getByRole('searchbox');
  const find = value => fireEvent.change(search(),{target:{value}});
  find('  АЛЕНА  ');
  expect(screen.getByText('Работа №31')).toBeVisible();
  expect(screen.getAllByRole('article')).toHaveLength(1);
  find('а-21');
  expect(screen.getByText('А-21')).toBeVisible();
  find('10.01.2026');
  expect(screen.getByText('А-1')).toBeVisible();
  find('испытание');
  expect(screen.getByText('О-21')).toBeVisible();
  find('Скрыто');
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.getByText(/Ничего не найдено/)).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Очистить поиск'}));
  expect(search()).toHaveFocus();
  expect(screen.getAllByRole('article')).toHaveLength(70);
  find('Мастер');
  fireEvent.change(screen.getByLabelText('Объект'),{target:{value:'10'}});
  expect(search()).toHaveValue('');
  expect(screen.getByText('Скрыто в корпусе')).toBeVisible();
  expect(screen.getAllByRole('article')).toHaveLength(1);
});

test('для пустого объекта нет лишнего поиска', () => {
  renderCabinet({workJournal:[],hiddenActs:[]});
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.getByText('По этому объекту работ пока нет.')).toBeVisible();
});

const member = { companyId: 2, role: 'стройконтроль', active: true, assignedProjects: ['Школа', 'Корпус'], assignedProjectTokens: [9, 'Корпус'] };
const company = { mode: 'company', selectedCompanyId: 2, selectedCompany: member };
const controlRoute = (data, actor = user, actions = {}) => (
  <AppRoleCabinetRoutes user={actor} ui={{}} state={{}} actions={actions} selectors={{}} builders={{}}
    data={{ companyContext: company, initialDataLoaded: true, projects: [project], ...data }} />
);

test('стройконтроль видит назначения выбранной компании по ID и имени, даже если в профиле прежние названия', () => {
  render(controlRoute({
    projects: [
      { ...project, name: 'Школа после переименования' },
      { id: 10, companyId: 2, name: 'Корпус' },
      { id: 11, companyId: 2, name: 'Школа' },
      { id: 12, companyId: 2, name: '9' },
      { id: 13, companyId: 3, name: 'Корпус' },
      { id: 16, companyId: 2, company_id: 3, name: 'Корпус' },
    ],
    workJournal: [{ id: 1, companyId: 2, projectId: 10, description: 'Монтаж перекрытий' }],
  }, { ...user, assignedProjects: ['Прежний объект'] }));
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['Школа после переименования', 'Корпус']);
  fireEvent.change(screen.getByLabelText('Объект'), { target: { value: '10' } });
  expect(screen.getByText('Монтаж перекрытий')).toBeInTheDocument();
});

test.each([
  { active: false }, { companyActive: false }, { companyId: 8 }, { role: 'прораб' },
  { assignedProjects: [], assignedProjectTokens: [] }, { assignedProjects: ['Школа'], assignedProjectTokens: [18] },
])('не подменяет назначения участника старым профилем %j', changes => {
  render(controlRoute({ companyContext: { ...company, selectedCompany: { ...member, ...changes } } }));
  expect(screen.getByRole('button', { name: 'Предписания' })).toBeDisabled();
  expect(screen.queryByText(/Школа/)).not.toBeInTheDocument();
});

test('при загрузке и временно пустом списке не сообщает об отсутствии назначений, даёт повторить загрузку', async () => {
  const refreshData = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const route = (loaded, projects) => controlRoute({ initialDataLoaded: loaded, projects }, user, { refreshData });
  const { rerender } = render(route(false, []));
  expect(screen.getByRole('status')).toHaveTextContent('Загружаем объекты');
  rerender(route(true, []));
  expect(screen.queryByText(/Объекты не назначены/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Обновить объекты' }));
  await waitFor(() => expect(refreshData).toHaveBeenCalledWith('projects'));
  rerender(route(true, [project]));
  expect(screen.getByRole('button', { name: 'Предписания' })).toBeEnabled();
});

test('стройконтроль не видит прошлую компанию во время смены контекста и при ошибке', () => {
  const { rerender } = render(controlRoute({}));
  expect(screen.getByRole('button', { name: 'Предписания' })).toBeEnabled();
  rerender(controlRoute({ companyContext: { ...company, loading: true } }));
  expect(screen.getByRole('button', { name: 'Предписания' })).toBeDisabled();
  rerender(controlRoute({ companyContext: { ...company, error: 'offline' } }));
  expect(screen.getByRole('button', { name: 'Предписания' })).toBeDisabled();
});

test('сохраняет старое одиночное назначение только в своей основной компании', () => {
  const selectedCompany = { ...member, assignedProjects: [], assignedProjectTokens: [], isDefault: true };
  const actor = { ...user, projectName: 'Школа', assignedProjects: [] };
  const { rerender } = render(controlRoute({ companyContext: { ...company, selectedCompany } }, actor));
  expect(screen.getByRole('button', { name: 'Предписания' })).toBeEnabled();
  rerender(controlRoute({ companyContext: { ...company, selectedCompany: { ...selectedCompany, isDefault: false } } }, actor));
  expect(screen.getByRole('button', { name: 'Предписания' })).toBeDisabled();
});

test('из общего обзора можно выбрать только активную компанию стройконтроля', () => {
  const setSelectedCompanyId = jest.fn();
  const companies = [
    { ...member, companyName: 'Участок А' },
    { ...member, companyId: 3, companyName: 'Участок Б', companyActive: false },
    { ...member, companyId: 4, companyName: 'Участок В', role: 'мастер' },
  ];
  render(controlRoute({ companyContext: { mode: 'all_companies', companies, setSelectedCompanyId } }));
  expect(screen.getByRole('button', { name: 'Предписания' })).toBeDisabled();
  expect(screen.queryByText(/Участок [БВ]/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Участок А' }));
  expect(setSelectedCompanyId).toHaveBeenCalledWith(2);
});

test('если профиль и компания расходятся, обновляет назначения без показа объектов из профиля', async () => {
  const refresh = jest.fn().mockResolvedValue(null);
  const selectedCompany = { ...member, assignedProjects: [], assignedProjectTokens: [] };
  render(controlRoute({ companyContext: { ...company, selectedCompany, refresh } }));
  expect(screen.getByRole('status')).toHaveTextContent('компания не подтвердила назначения');
  expect(screen.getByRole('button', { name: 'Предписания' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Обновить компании' }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
});
