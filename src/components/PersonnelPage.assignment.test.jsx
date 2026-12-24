import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import PersonnelPage from './PersonnelPage';

const staff = {
  id:7, name:'Тестовый сотрудник', role:'Монтажник', status:'Активен',
  companyId:12, project:'База', accessUserId:33, accessRole:'мастер',
  accessAssignedProjects:['Север','Юг'], accessAssignedPackages:['Монтаж'],
};
function openCard(overrides = {}, options = {}) {
  const setNewStaff = jest.fn();
  const row = {...staff, ...overrides};
  render(<PersonnelPage
    C={{}} card={{}} tbl={{}} tblH={{}} tblC={{}} btnG={{}} btnR={{}} btnB={{}}
    companyContext={{mode:'company',selectedCompanyId:12,selectedCompany:{companyId:12,companyName:'Группа А',role:'директор'}}}
    currentUser={{role:'директор'}} staff={[row,{...row,id:9,companyId:13,name:'Другая компания'}]}
    findUserForStaff={()=>({id:33,role:'бухгалтер',assignedProjects:['Чужое назначение'],email:'sample@stand.invalid'})}
    personnelTab="staff" matchSearch={()=>true} calcSalary={()=>0} expandedStaffId={7}
    setEditingItem={jest.fn()} setShowForm={jest.fn()} setStaffExpandedSections={jest.fn()}
    setNewStaff={setNewStaff} staffProfileLoading users={[]} {...options}
  />);
  fireEvent.click(screen.getAllByText('Мастера',{exact:true}).slice(-1)[0]);
  return {setNewStaff, summary:screen.queryByLabelText('Компания и назначения сотрудника')};
}

test.each([true,false])('company membership and edit form agree, mobile=%s', isMobile=>{
  const {summary,setNewStaff}=openCard({}, {isMobile});
  for (const value of ['Группа А','Монтажник','Активен','База','Связана','Север · Юг','Монтаж']) {
    expect(within(summary).getByText(value)).toBeInTheDocument();
  }
  expect(within(summary).getByText(/Мастер/)).toBeInTheDocument();
  expect(screen.queryByText('Другая компания')).toBeNull();
  expect(screen.queryByText('Чужое назначение')).toBeNull();
  fireEvent.click(screen.getByLabelText('Изменить сотрудника Тестовый сотрудник'));
  expect(setNewStaff).toHaveBeenCalledWith(expect.objectContaining({
    role:'Монтажник',systemRole:'мастер',assignedProjects:['Север','Юг'],assignedPackages:['Монтаж'],
  }));
});

test('a suggested account is not treated as an active assignment',()=>{
  const {summary,setNewStaff}=openCard({accessUserId:null});
  expect(within(summary).getByText('Нет активной привязки')).toBeInTheDocument();
  expect(within(summary).queryByText('Роль в компании')).toBeNull();
  fireEvent.click(screen.getByLabelText('Изменить сотрудника Тестовый сотрудник'));
  expect(setNewStaff).toHaveBeenCalledWith(expect.objectContaining({email:'',systemRole:''}));
});

test('explicitly empty project list is not populated from the main site',()=>{
  const {summary,setNewStaff}=openCard({accessAssignedProjects:[],accessAssignedPackages:undefined});
  expect(within(summary).getByText('Не указаны')).toBeInTheDocument();
  expect(within(summary).getByText('Нет сведений')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Изменить сотрудника Тестовый сотрудник'));
  expect(setNewStaff).toHaveBeenCalledWith(expect.objectContaining({assignedProjects:[],project:'База'}));
});

test('a reduced staff record has no company assignment summary',()=>{
  const {summary}=openCard({companyId:undefined,accessUserId:undefined});
  expect(summary).toBeNull();
});
