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
  await waitFor(() => expect(screen.getByText('Предписание выдано')).toBeInTheDocument());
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
