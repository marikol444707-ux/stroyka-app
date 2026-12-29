import { act, fireEvent, render, screen, within } from '@testing-library/react';
import UsersPage from './UsersPage';
import { ROLES, ROLE_LABELS, ROLE_GROUPS } from '../constants/roles';

test('MAX binding is an optional extra channel and does not create a second task', async () => {
  global.fetch = jest.fn(async () => ({ok:true, json: async () => ({items:[]})}));
  const users=[{id:1,role:'директор',active:true,name:'Директор'},{id:2,role:'прораб',active:true,name:'Прораб'}];
  render(<UsersPage C={{}} users={users} projects={[]} user={users[0]} roleColor={()=>''} badge={()=>({})}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS} expandedGroup="инженер" searchUser=""/>);
  fireEvent.click(await screen.findByRole('button',{name:'MAX'}));
  expect(await screen.findByText(/дополнительный канал по выбору/)).toBeVisible();
  expect(screen.getByText(/не создаёт вторую задачу/)).toBeVisible();
});

test('new user password is masked', () => {
  render(<UsersPage C={{}} users={[]} projects={[]} user={{role:'директор'}}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS}
    searchUser="" showForm newUser={{name:'',email:'',password:'secret-pass',role:'бухгалтер'}} />);
  expect(screen.getByPlaceholderText('Пароль *')).toHaveAttribute('type', 'password');
});

test('new performer can create a settlement staff card and opt out; never on edit', () => {
  const change=jest.fn();
  const base={C:{},users:[],projects:[],user:{role:'директор'},ROLES,ROLE_LABELS,ROLE_GROUPS,
    searchUser:'',showForm:true,setNewUser:change};
  const form={name:'Мастер',email:'master@example.test',password:'',role:'прораб'};
  const {rerender}=render(<UsersPage {...base} newUser={form}/>);
  const label='Создать связанную карточку сотрудника для расчётов';
  expect(screen.queryByRole('checkbox',{name:label})).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Роль сотрудника'),{target:{value:'мастер'}});
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({role:'мастер',createStaffCard:true}));
  const performer={...form,role:'мастер',createStaffCard:true};
  rerender(<UsersPage {...base} newUser={performer}/>);
  const check=screen.getByRole('checkbox',{name:label});
  expect(check).toBeChecked();
  fireEvent.click(check);
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({createStaffCard:false}));
  rerender(<UsersPage {...base} editingItem={{id:1}} newUser={performer}/>);
  expect(screen.queryByRole('checkbox',{name:label})).not.toBeInTheDocument();
});

test('employee form offers company roles only', () => {
  render(<UsersPage C={{}} users={[]} projects={[]} user={{role:'директор'}}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS}
    searchUser="" showForm newUser={{name:'',email:'',password:'',role:'бухгалтер'}} />);
  const options = within(screen.getByLabelText('Роль сотрудника')).getAllByRole('option').map(option => option.value);
  expect(options).toContain('бухгалтер');
  expect(options).toContain('заказчик');
  for (const role of ['поставщик','system_owner','platform_admin','platform_support','billing_admin','account_owner','account_admin']) {
    expect(options).not.toContain(role);
  }
});

test('company invitation includes the selected project and excludes platform roles', () => {
  const createInvite = jest.fn();
  render(<UsersPage C={{}} users={[]} projects={[{id:7,name:'Test object'}]} user={{role:'директор'}}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS}
    searchUser="" showInvites inviteCodes={[]} newInviteRole="заказчик" createInvite={createInvite} />);
  const roleOptions = within(screen.getByLabelText('Роль приглашённого')).getAllByRole('option').map(option=>option.value);
  expect(roleOptions).not.toContain('system_owner');
  fireEvent.change(screen.getByLabelText('Объект приглашённого'), {target:{value:'7'}});
  fireEvent.click(screen.getByRole('button',{name:'Создать код'}));
  expect(createInvite).toHaveBeenCalledWith({projectId:'7',assignedPackages:[]});
});

test('master invitation offers only the projects passed for this company', () => {
  const createInvite = jest.fn();
  render(<UsersPage C={{text:'#111',textSec:'#333',border:'#ccc'}} users={[]}
    projects={[{id:7,name:'Учебный объект'},{id:8,name:'Второй объект компании'}]} user={{role:'директор'}}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS}
    searchUser="" showInvites inviteCodes={[]} newInviteRole="мастер" createInvite={createInvite} />);
  expect(screen.getByRole('checkbox', {name:'Учебный объект'})).toBeInTheDocument();
  expect(screen.getByRole('checkbox', {name:'Второй объект компании'})).toBeInTheDocument();
  expect(screen.queryByRole('checkbox', {name:'Объект другой компании'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', {name:'Учебный объект'}));
  fireEvent.click(screen.getByRole('button', {name:'Создать код'}));
  expect(createInvite).toHaveBeenCalledWith({projectId:'', projectIds:[7], assignedPackages:[]});
});

beforeEach(() => { window.alert = jest.fn(); });

test.each(['снабженец', 'кладовщик'])('director assigns company objects to an existing %s', (role) => {
  const setNewUser = jest.fn();
  render(<UsersPage C={{text:'#111',textSec:'#333',border:'#ccc'}} users={[]}
    projects={[{id:7,name:'Учебный объект'},{id:8,name:'Второй объект'}]} user={{role:'директор'}}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS}
    searchUser="" showForm newUser={{name:'Снабжение',email:'supply@example.test',password:'',role,assignedProjects:[]}}
    setNewUser={setNewUser} />);
  expect(screen.queryByLabelText('Объект сотрудника')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', {name:'Учебный объект'}));
  expect(setNewUser).toHaveBeenCalledWith(expect.objectContaining({
    role, projectId:7, projectName:'Учебный объект', assignedProjects:['Учебный объект'],
  }));
  expect(screen.queryByRole('checkbox', {name:'Объект другой компании'})).not.toBeInTheDocument();
});

test.each(['снабженец', 'кладовщик'])('invitation of %s requires an object of this company', (role) => {
  const createInvite = jest.fn();
  render(<UsersPage C={{text:'#111',textSec:'#333',border:'#ccc'}} users={[]}
    projects={[{id:7,name:'Учебный объект'}]} user={{role:'директор'}}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS}
    searchUser="" showInvites inviteCodes={[]} newInviteRole={role} createInvite={createInvite} />);
  fireEvent.click(screen.getByRole('button', {name:'Создать код'}));
  expect(window.alert).toHaveBeenCalledWith('Назначьте хотя бы один объект');
  expect(createInvite).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', {name:'Учебный объект'}));
  fireEvent.click(screen.getByRole('button', {name:'Создать код'}));
  expect(createInvite).toHaveBeenCalledWith({projectId:'', projectIds:[7], assignedPackages:[]});
});

test('invitation shows author, dates and confirms revocation, expired codes cannot be copied', async () => {
  const remove=jest.fn();
  const confirm=jest.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    const invites=[
      {id:7,code:'CONTROL',role:'бухгалтер',created_by:'Автор кода',created_at:'2026-01-02T12:00:00',expires_at:'2099-01-09T12:00:00'},
      {id:9,code:'REVOKED',role:'мастер',used:true,revoked:true},
      {id:8,code:'EXPIRED',role:'директор',expires_at:'2020-02-02T12:00:00'},
    ];
    render(<UsersPage C={{}} users={[]} projects={[]} user={{role:'директор'}}
      ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS}
      searchUser="" showInvites inviteCodes={invites} newInviteRole="бухгалтер" deleteInvite={remove}/>);
    expect(screen.getByText(/Автор кода/)).toHaveTextContent('02.01.2026');
    expect(screen.getByText(/09.01.2099/)).toBeInTheDocument();
    expect(screen.getByText('Отозвано')).toBeInTheDocument();
    expect(screen.queryByText('REVOKED')).not.toBeInTheDocument();
    expect(screen.getByText(/Срок истёк/)).toBeInTheDocument();
    expect(screen.getAllByRole('button',{name:/Скопировать/})).toHaveLength(1);
    const button=screen.getByRole('button',{name:/Отозвать/});
    await act(async()=>{fireEvent.click(button);});
    expect(remove).not.toHaveBeenCalled();
    await act(async()=>{fireEvent.click(button);});
    expect(remove).toHaveBeenCalledWith(7);
  } finally { confirm.mockRestore(); }
});

test('company seat count and inactive users are actionable when the company is full', () => {
  const remove=jest.fn();
  const users=[
    {id:1,role:'директор',active:true,name:'Директор',userCapacity:{limit:2,used:2,available:0}},
    {id:2,role:'бухгалтер',active:true,name:'Сотрудник',lastLoginAt:'2020-01-02T09:30:00'},
    {id:3,role:'бухгалтер',active:false,name:'Другой',disabledAt:'2026-01-02T12:00:00',disabledBy:'Директор',disabledReason:'Завершение работ'},
  ];
  render(<UsersPage C={{}} users={users} projects={[]} user={users[0]} roleColor={()=>''} badge={()=>({})}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS} searchUser="" deleteUser={remove}/>);
  expect(screen.getByText(/Занято 2 из 2/)).toHaveTextContent('Свободно 0');
  fireEvent.click(screen.getByText(/Давно не входили/));
  expect(screen.getByText(/02.01.2020/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Освободить место — Сотрудник'}));
  fireEvent.change(screen.getByLabelText('Причина отключения'),{target:{value:'Завершение работ'}});
  fireEvent.click(screen.getByRole('button',{name:'Подтвердить отключение'}));
  expect(remove).toHaveBeenCalledWith(users[1],'Завершение работ');
});

test('director sees three occupied places and can unlock an account', async () => {
 const users=[{id:1,name:'Тест',role:'директор',userCapacity:{limit:3,used:3,available:0}},
   {id:2,name:'Тест 2',role:'бухгалтер',active:true,loginBlocked:true},{id:3,name:'Тест 3',role:'мастер'}];
 render(<UsersPage C={{}} users={users} projects={[]} user={users[0]} roleColor={()=>''} badge={()=>({})}
   ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS} searchUser="" />);
 expect(screen.getByText(/Занято 3 из 3/)).toHaveTextContent('Свободно 0');
 expect(screen.getByText(/Вход заблокирован/)).toBeInTheDocument();
});

test('enable through a single explicit dialog',()=>{
  const enable=jest.fn();
  const users=[{id:1,role:'директор',name:'Руководитель',active:true},{id:3,role:'мастер',name:'Пробный',active:false}];
  render(<UsersPage C={{}} users={users} projects={[]} user={users[0]} roleColor={()=>''} badge={()=>({})}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS} expandedGroup="рабочие" searchUser="" toggleUserActive={enable}/>);
  expect(screen.getByText(/История отключения не сохранилась/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:/Включить доступ Пробный/}));
  expect(enable).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Да'}));
  expect(enable).toHaveBeenCalledWith(users[1],true);
});

test('disable login confirmation shows company, objects and role',()=>{
  const remove=jest.fn();
  const users=[
    {id:1,companyId:12,role:'директор',active:true,name:'Директор'},
    {id:2,companyId:12,role:'мастер',active:true,name:'Мастер объекта',assignedProjects:['Север'],projectName:'Север'},
  ];
  render(<UsersPage C={{}} users={users} projects={[]} user={users[0]} roleColor={()=>''} badge={()=>({})}
    companyContext={{selectedCompanyId:12,selectedCompany:{companyId:12,companyName:'Группа А'}}}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS} expandedGroup="рабочие"
    searchUser="" deleteUser={remove}/>);
  fireEvent.click(screen.getByRole('button',{name:'Отключить доступ Мастер объекта'}));
  expect(screen.getByText(/Это отключение входа, а не увольнение/)).toBeInTheDocument();
  expect(screen.getByText(/Компания: Группа А/)).toBeInTheDocument();
  expect(screen.getByRole('dialog', {name:'Отключение доступа'})).toHaveTextContent('Объекты: Север');
  expect(screen.getByRole('dialog', {name:'Отключение доступа'})).toHaveTextContent('Полномочия: 👷 Мастер');
});

test('a slow activation can only be submitted once and releases the employee for a retry', async () => {
  let finish;
  const enable = jest.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const users = [
    {id:1,companyId:2,role:'директор',active:true,name:'Директор'},
    {id:2,companyId:2,role:'мастер',active:false,name:'Первый'},
    {id:3,companyId:2,role:'мастер',active:false,name:'Второй'},
  ];
  render(<UsersPage C={{}} users={users} projects={[]} user={users[0]} roleColor={()=>''} badge={()=>({})}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS} expandedGroup="рабочие"
    searchUser="" toggleUserActive={enable}/>);
  const first = screen.getByRole('button',{name:'Включить доступ Первый'});
  fireEvent.click(first);
  const yes = screen.getByRole('button',{name:'Да'});
  act(() => { yes.click(); yes.click(); });
  expect(enable).toHaveBeenCalledTimes(1);
  expect(first).toBeDisabled();
  expect(screen.getByRole('button',{name:'Включить доступ Второй'})).toBeEnabled();
  fireEvent.click(first);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await act(async () => { finish(); });
  expect(first).toBeEnabled();
  fireEvent.click(first);
  fireEvent.click(screen.getByRole('button',{name:'Да'}));
  expect(enable).toHaveBeenCalledTimes(2);
});

test('a pending deactivation blocks both the employee list and the seat shortcut', async () => {
  let finish;
  const remove = jest.fn(() => new Promise(resolve => { finish = resolve; }));
  const users = [
    {id:1,companyId:2,role:'директор',active:true,name:'Директор',userCapacity:{limit:2,used:2,available:0}},
    {id:2,companyId:2,role:'мастер',active:true,name:'Первый',lastLoginAt:'2020-01-02T09:30:00'},
  ];
  render(<UsersPage C={{}} users={users} projects={[]} user={users[0]} roleColor={()=>''} badge={()=>({})}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS} expandedGroup="рабочие"
    searchUser="" deleteUser={remove}/>);
  fireEvent.click(screen.getByText(/Давно не входили/));
  const seat = screen.getByRole('button',{name:'Освободить место — Первый'});
  const row = screen.getByRole('button',{name:'Отключить доступ Первый'});
  fireEvent.click(seat);
  fireEvent.change(screen.getByLabelText('Причина отключения'),{target:{value:'Объект сдан'}});
  fireEvent.click(screen.getByRole('button',{name:'Подтвердить отключение'}));
  expect(remove).toHaveBeenCalledWith(users[1],'Объект сдан');
  expect(row).toBeDisabled();
  expect(seat).toBeDisabled();
  await act(async () => { finish(); });
  expect(row).toBeEnabled();
  expect(seat).toBeEnabled();
});

jest.mock('../utils/actionDialogs', () => ({
  ...jest.requireActual('../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
