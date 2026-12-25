import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PersonnelPage from './PersonnelPage';

const staff = {
  id:7, name:'Тестовый сотрудник', role:'Монтажник', status:'Активен',
  companyId:12, project:'База', accessUserId:33, accessActive:true, accessRole:'мастер',
  accessAssignedProjects:['Север','Юг'], accessAssignedPackages:['Монтаж'],
};

function renderPage(row, extras = {}) {
  const deleteStaff = jest.fn();
  const disableStaffLogin = jest.fn();
  const restoreStaff = jest.fn();
  render(<PersonnelPage
    C={{}} card={{}} tbl={{}} tblH={{}} tblC={{}} btnG={{}} btnR={{}} btnB={{}}
    API="/api" ROLE_LABELS={{мастер:'Мастер'}}
    companyContext={{mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,companyName:'Группа А',role:'директор'}}}
    currentUser={{role:'директор'}} staff={[row]}
    findUserForStaff={()=>({id:33,email:'sample@stand.invalid'})}
    personnelTab="staff" matchSearch={()=>true} calcSalary={()=>0} expandedStaffId={7}
    setEditingItem={jest.fn()} setShowForm={jest.fn()} setStaffExpandedSections={jest.fn()}
    setNewStaff={jest.fn()} staffProfileLoading users={[]}
    deleteStaff={deleteStaff} disableStaffLogin={disableStaffLogin} restoreStaff={restoreStaff}
    {...extras}
  />);
  fireEvent.click(screen.getAllByText('Мастера',{exact:true}).slice(-1)[0]);
  return {deleteStaff, disableStaffLogin, restoreStaff};
}

beforeEach(() => {
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({
      companyId: 12, companyName: 'Группа А', accessRole: 'мастер',
      assignedProjects: ['Север','Юг'], outstandingTools: [{inventoryNumber:'INV-3'}],
      hasOpenSettlements: true,
    }),
  }));
});

test('dismiss confirmation shows company, objects, role and open items', async () => {
  const {deleteStaff} = renderPage(staff);
  fireEvent.click(screen.getAllByLabelText('Уволить сотрудника Тестовый сотрудник').slice(-1)[0]);
  const dialog = await screen.findByRole('dialog', {name:'Уволить сотрудника'});
  expect(screen.getByRole('button', {name:'Уволить'})).toBeDisabled();
  expect(await screen.findByText(/Незакрытые выдачи инструмента/)).toBeInTheDocument();
  expect(dialog).toHaveTextContent('Группа А');
  expect(dialog).toHaveTextContent('Север · Юг');
  expect(dialog).toHaveTextContent('Мастер');
  fireEvent.click(screen.getByRole('button', {name:'Уволить'}));
  await waitFor(() => expect(deleteStaff).toHaveBeenCalledWith(7));
});

test('disable login is a separate action from dismissal', async () => {
  const {disableStaffLogin, deleteStaff} = renderPage(staff);
  fireEvent.click(screen.getAllByLabelText('Отключить вход Тестовый сотрудник').slice(-1)[0]);
  expect(await screen.findByRole('dialog', {name:'Отключить вход'})).toBeInTheDocument();
  expect(await screen.findByText(/Незакрытые выдачи инструмента/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name:'Отключить вход'}));
  await waitFor(() => expect(disableStaffLogin).toHaveBeenCalledWith(7));
  expect(deleteStaff).not.toHaveBeenCalled();
});

test('fired employee can be restored from the same card', async () => {
  const {restoreStaff} = renderPage({...staff, status:'Уволен', firedDate:'2026-12-01', accessActive:false, accessUserId:null});
  fireEvent.click(screen.getAllByLabelText('Восстановить сотрудника Тестовый сотрудник').slice(-1)[0]);
  expect(await screen.findByRole('dialog', {name:'Восстановить сотрудника'})).toBeInTheDocument();
  expect(await screen.findByText(/Незакрытые выдачи инструмента/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name:'Восстановить'}));
  await waitFor(() => expect(restoreStaff).toHaveBeenCalledWith(7));
});
