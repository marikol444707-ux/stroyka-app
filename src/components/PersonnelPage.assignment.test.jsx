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

function admissionForm(draft, extra={}) {
  const setEditingItem=jest.fn();
  const saveStaff=jest.fn();
  const {setNewStaff}=openCard({emailWork:'work@stand.invalid'}, {
    showForm:true, ROLE_LABELS:{прораб:'Прораб',мастер:'Мастер'}, staffExpandedSections:{access:true}, newStaff:draft,
    projects:[{id:4,name:'Север'},{id:5,name:'Юг'}], estimatesList:[],
    saveStaff,setEditingItem, ...extra,
  });
  const submit=screen.getAllByRole('button',{name:'Добавить'}).slice(-1)[0];
  return {setNewStaff,setEditingItem,saveStaff,submit};
}

test.each([true,false])('email collision offers a scoped card and never copies login input, mobile=%s',isMobile=>{
  const {setNewStaff,setEditingItem,saveStaff,submit}=admissionForm({
    email:' WORK@stand.invalid ',name:'Другое имя',password:'draft-only',systemRole:'прораб',
    assignedProjects:['Другой объект']
  },{isMobile});
  expect(submit).toBeDisabled();
  const panel=screen.getByLabelText('Найденные карточки');
  expect(within(panel).getAllByRole('button')).toHaveLength(1);
  expect(setEditingItem).not.toHaveBeenCalled();
  fireEvent.click(within(panel).getByRole('button',{name:/Открыть №7/}));
  expect(setEditingItem).toHaveBeenCalledWith(expect.objectContaining({id:7,companyId:12}));
  expect(setNewStaff).toHaveBeenCalledWith(expect.objectContaining({
    id:7,password:'',assignedProjects:['Север','Юг'],systemRole:'мастер'
  }));
  expect(saveStaff).not.toHaveBeenCalled();
});

test('name alone does not prevent onboarding a different person',()=>{
  const {submit,setEditingItem}=admissionForm({name:'тестовый  сотрудник',email:'new@stand.invalid'});
  expect(screen.getByText(/сотрудник с таким именем/)).toBeInTheDocument();
  expect(submit).toBeEnabled();
  expect(setEditingItem).not.toHaveBeenCalled();
});

test('a prepared card without a login opens without inheriting draft role or password',()=>{
  const {setNewStaff,submit}=admissionForm({email:'ready@stand.invalid',systemRole:'прораб'},{
    staff:[{...staff,accessUserId:null,emailPersonal:'READY@stand.invalid',project:'Север'}]
  });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:/Открыть №7/}));
  expect(setNewStaff).toHaveBeenCalledWith(expect.objectContaining({
    id:7,systemRole:'',password:'',assignedProjects:['Север'],email:'READY@stand.invalid'
  }));
});

test('selected projects can be extended while editing the existing record',()=>{
  const {setNewStaff}=admissionForm({
    ...staff,email:'work@stand.invalid',systemRole:'прораб',assignedProjects:['Север']
  },{editingItem:staff});
  expect(screen.queryByLabelText('Найденные карточки')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox',{name:'Юг'}));
  expect(setNewStaff).toHaveBeenCalledWith(expect.objectContaining({id:7,assignedProjects:['Север','Юг']}));
});

const emptyProfile = {
  contracts: [], acts: [], pdConsents: [], tbJournal: [], customDocuments: [], workJournal: [],
};

test.each([true,false])('employee data and assignments have independent sections, mobile=%s', isMobile=>{
  const {summary,setNewStaff}=openCard({employmentType:'Трудовой договор',inn:'000000000000'}, {
    isMobile, staffProfile:emptyProfile, staffProfileLoading:false,
  });
  const sections=screen.getByLabelText('Карточка сотрудника');
  const data=within(sections).getByRole('button',{name:'Данные'});
  const assignments=within(sections).getByRole('button',{name:'Назначения'});
  expect(assignments).toHaveAttribute('aria-pressed','true');
  expect(summary).toBeInTheDocument();
  expect(within(sections).queryByText('Трудовой договор')).toBeNull();
  fireEvent.click(data);
  expect(data).toHaveAttribute('aria-pressed','true');
  expect(within(sections).getByText('Трудовой договор')).toBeInTheDocument();
  expect(within(sections).getByText('000000000000')).toBeInTheDocument();
  expect(within(sections).queryByLabelText('Компания и назначения сотрудника')).toBeNull();
  expect(screen.getByLabelText('Изменить сотрудника Тестовый сотрудник')).toBeInTheDocument();
  expect(isMobile ? screen.getByText('Договоры',{exact:true}) : screen.getByText(/Договоры \(0\)/)).toBeInTheDocument();
  expect(setNewStaff).not.toHaveBeenCalled();
  fireEvent.click(assignments);
  expect(within(sections).getByText('Север · Юг')).toBeInTheDocument();
  expect(within(sections).queryByText('000000000000')).toBeNull();
  expect(screen.queryByText('Другая компания')).toBeNull();
});

test('data unavailable does not present missing profile as confirmed empty',()=>{
  openCard({}, {staffProfileLoading:false, staffProfile:null});
  fireEvent.click(screen.getByRole('button',{name:'Данные'}));
  expect(screen.getByText('Не удалось загрузить данные')).toBeInTheDocument();
  expect(screen.queryByText('Тип занятости')).toBeNull();
});
