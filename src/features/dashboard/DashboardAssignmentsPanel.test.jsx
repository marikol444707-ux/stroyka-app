import React from 'react';
import {fireEvent,render,screen,within} from '@testing-library/react';
import DashboardAssignmentsPanel from './DashboardAssignmentsPanel';
import AssignmentsPage from '../../components/AssignmentsPage';
import {AssignmentLink} from '../notifications/AssignmentLink';
import {assignmentScopeFromLink,assignmentStats,visibleAssignmentTasks} from '../assignments/assignmentListScope';

const user={id:7,name:'Сотрудник',role:'директор',companyId:12};
const companyContext={mode:'company',selectedCompanyId:12,selectedCompany:{role:'прораб'}};
const tasks=[
  {id:1,companyId:12,title:'Моё открытое',assignedRole:'прораб',status:'В работе',dueDate:'2000-01-01'},
  {id:2,companyId:12,title:'Чужое открытое',assignedTo:'Другой',assignedRole:'прораб',status:'Новое',dueDate:'2000-01-01'},
  {id:3,companyId:12,title:'Моё закрытое',assignedRole:'прораб',status:'Закрыто',dueDate:'2000-01-01'},
  {id:4,companyId:12,title:'Моё архивное',assignedRole:'прораб',status:'Новое',dueDate:'2000-01-01',archivedAt:'2000-01-02'},
  {id:5,companyId:12,title:'Системное',assignedRole:'прораб',status:'Новое',dueDate:'2000-01-01',systemGenerated:true},
  {id:6,companyId:12,title:'Чужое в будущем',assignedTo:'Другой',assignedRole:'прораб',status:'Новое',dueDate:'2099-01-01'},
];

function Workflow({initialTasks=tasks,ctx=companyContext,allowed=true}) {
  const [page,setPage]=React.useState('dashboard');
  const link=React.useState(null);
  return <AssignmentLink.Provider value={link}>
    {page==='dashboard' ? <DashboardAssignmentsPanel role={ctx.selectedCompany?.role} companyContext={ctx}
      user={user} tasks={initialTasks} navigateTo={setPage} canAccess={()=>allowed}/>
      : <AssignmentsPage C={{}} aiTasks={initialTasks} user={user} selectedCompanyId={ctx.selectedCompanyId}
        selectedCompanyRole={ctx.selectedCompany?.role} selectedCompanyMode={ctx.mode}/>}
  </AssignmentLink.Provider>;
}

test('my work and overdue share the register criteria, including Moscow due dates',()=>{
  expect(assignmentStats(visibleAssignmentTasks(tasks),user,'прораб','2026-12-25')).toMatchObject({
    mine:1,overdue:2,open:3,all:4,archived:1,
  });
});

test('dashboard my work opens the matching scope of the canonical register',()=>{
  render(<Workflow/>);
  fireEvent.click(screen.getByRole('button',{name:'Мои дела 1'}));
  expect(screen.getByRole('heading',{name:'Поручения'})).toBeInTheDocument();
  expect(screen.getByText('Моё открытое')).toBeInTheDocument();
  ['Чужое открытое','Моё закрытое','Моё архивное','Системное','Чужое в будущем'].forEach(title=>
    expect(screen.queryByText(title)).not.toBeInTheDocument());
});

test('dashboard overdue opens the actual overdue records, not the default review filter',()=>{
  render(<Workflow/>);
  fireEvent.click(screen.getByRole('button',{name:'Просрочены 2'}));
  expect(screen.getByText('Моё открытое')).toBeInTheDocument();
  expect(screen.getByText('Чужое открытое')).toBeInTheDocument();
  ['Моё закрытое','Моё архивное','Системное','Чужое в будущем'].forEach(title=>
    expect(screen.queryByText(title)).not.toBeInTheDocument());
});

test('all opens the existing list; closed records are retained, archive stays separate',()=>{
  render(<Workflow/>);
  fireEvent.click(screen.getByRole('button',{name:'Все поручения'}));
  expect(screen.getByText('Моё закрытое')).toBeInTheDocument();
  expect(screen.getByText('Чужое в будущем')).toBeInTheDocument();
  expect(screen.queryByText('Моё архивное')).not.toBeInTheDocument();
});

test('no permission or loading company hides the panel; unresolved counts are not zeroes',()=>{
  const {rerender}=render(<Workflow allowed={false}/>);
  expect(screen.queryByRole('region',{name:'Поручения на главной'})).not.toBeInTheDocument();
  rerender(<Workflow ctx={{...companyContext,loading:true}}/>);
  expect(screen.queryByRole('region',{name:'Поручения на главной'})).not.toBeInTheDocument();
  rerender(<Workflow initialTasks={[]}/>);
  const section=screen.getByRole('region',{name:'Поручения на главной'});
  expect(within(section).getByRole('button',{name:'Мои дела'})).toBeInTheDocument();
  expect(within(section).getByText('Счётчики недоступны — откройте реестр.')).toBeInTheDocument();
  rerender(<Workflow initialTasks={[...tasks,{id:99,companyId:99,title:'Другая компания'}]}/>);
  expect(within(section).getByRole('button',{name:'Просрочены'})).toBeInTheDocument();
  rerender(<Workflow ctx={{mode:'all_companies'}}/>);
  expect(within(section).getAllByRole('button').map(button=>button.textContent)).toEqual(['Реестр поручений']);
});

test('scope link cannot be applied after change of company or user or in a group context',()=>{
  const link={intent:'scope',scope:'mine',userId:7,companyId:12};
  expect(assignmentScopeFromLink(link,user,12,'company')).toBe('mine');
  expect(assignmentScopeFromLink(link,user,13,'company')).toBeNull();
  expect(assignmentScopeFromLink(link,{...user,id:9},12,'company')).toBeNull();
  expect(assignmentScopeFromLink(link,user,12,'all_companies')).toBeNull();
  expect(assignmentScopeFromLink({...link,scope:'unknown'},user,12,'company')).toBeNull();
});
