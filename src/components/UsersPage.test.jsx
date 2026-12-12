import { fireEvent, render, screen, within } from '@testing-library/react';
import UsersPage from './UsersPage';
import { ROLES, ROLE_LABELS, ROLE_GROUPS } from '../constants/roles';

test('new user password is masked', () => {
  render(<UsersPage C={{}} users={[]} projects={[]} user={{role:'директор'}}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS}
    searchUser="" showForm newUser={{name:'',email:'',password:'secret-pass',role:'бухгалтер'}} />);
  expect(screen.getByPlaceholderText('Пароль *')).toHaveAttribute('type', 'password');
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

test.each(['снабженец', 'кладовщик'])('director can assign a project to %s', (role) => {
  const setNewUser = jest.fn();
  render(<UsersPage C={{}} users={[]} projects={[{id:7,name:'Test object'}]} user={{role:'директор'}}
    ROLES={ROLES} ROLE_LABELS={ROLE_LABELS} ROLE_GROUPS={ROLE_GROUPS}
    searchUser="" showForm newUser={{name:'',email:'',password:'',role,projectId:''}}
    setNewUser={setNewUser} />);
  fireEvent.change(screen.getByLabelText('Объект сотрудника'), {target:{value:'7'}});
  expect(setNewUser).toHaveBeenCalledWith(expect.objectContaining({
    role, projectId:'7', projectName:'Test object', assignedProjects:['Test object'],
  }));
});
