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

function Workflow({initialTasks=tasks,ctx=companyContext,allowed=true,actor=user}) {
  const [page,setPage]=React.useState('dashboard');
  const link=React.useState(null);
  return <AssignmentLink.Provider value={link}>
    {page==='dashboard' ? <DashboardAssignmentsPanel role={ctx.selectedCompany?.role} companyContext={ctx}
      user={actor} tasks={initialTasks} navigateTo={setPage} canAccess={()=>allowed}/>
      : <AssignmentsPage C={{}} aiTasks={initialTasks} user={actor} selectedCompanyId={ctx.selectedCompanyId}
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

test.each(['бухгалтер', 'кладовщик'])('%s видит ссылки без ложных ошибок и нулей до получения поручений своей компании', role=>{
  const ctx={...companyContext,selectedCompany:{role}};
  const actor={...user,role};
  const {rerender}=render(<Workflow ctx={ctx} actor={actor} initialTasks={[]}/>);
  const panel=within(screen.getByRole('region',{name:'Поручения на главной'}));
  expect(panel.queryByText(/Счётчики недоступны/)).not.toBeInTheDocument();
  expect(panel.getByRole('button',{name:'Мои дела'})).toBeVisible();
  rerender(<Workflow ctx={ctx} actor={actor} initialTasks={[{...tasks[0],assignedRole:role}]}/>);
  expect(panel.getByRole('button',{name:'Мои дела 1'})).toBeVisible();
  fireEvent.click(panel.getByRole('button',{name:'Все поручения'}));
  expect(screen.getByText('Моё открытое')).toBeInTheDocument();
});

test('кладовщик открывает свои дела без счётчика и не получает числа по чужой компании',()=>{
  const ctx={...companyContext,selectedCompany:{role:'кладовщик'}};
  const actor={...user,role:'кладовщик'};
  const {rerender}=render(<Workflow ctx={ctx} actor={actor} allowed={false}/>);
  expect(screen.queryByRole('region',{name:'Поручения на главной'})).toBeNull();
  rerender(<Workflow ctx={ctx} actor={actor} initialTasks={[{...tasks[0],companyId:13,assignedRole:'кладовщик'}]}/>);
  const panel=within(screen.getByRole('region',{name:'Поручения на главной'}));
  expect(panel.getByRole('button',{name:'Мои дела'})).toBeVisible();
  rerender(<Workflow ctx={ctx} actor={actor} initialTasks={[]}/>);
  expect(panel.getByRole('button',{name:'Просрочены'})).toBeVisible();
  fireEvent.click(panel.getByRole('button',{name:'Мои дела'}));
  expect(screen.getByRole('heading',{name:'Поручения'})).toBeVisible();
  expect(screen.queryByText('Моё открытое')).toBeNull();
});

test('scope link cannot be applied after change of company or user or in a group context',()=>{
  const link={intent:'scope',scope:'mine',userId:7,companyId:12};
  expect(assignmentScopeFromLink(link,user,12,'company')).toBe('mine');
  expect(assignmentScopeFromLink(link,user,13,'company')).toBeNull();
  expect(assignmentScopeFromLink(link,{...user,id:9},12,'company')).toBeNull();
  expect(assignmentScopeFromLink(link,user,12,'all_companies')).toBeNull();
  expect(assignmentScopeFromLink({...link,scope:'unknown'},user,12,'company')).toBeNull();
});


const incomingTask = {id:10,companyId:12,title:'Отчёт на решение',status:'На проверке',
  assignedTo:'Другой',assignedRole:'мастер',createdById:7,ownerScope:'company',
  latestReport:{id:101,authorId:9,authorName:'Исполнитель',text:'Работа выполнена',createdAt:'2026-12-24'}};

test('incoming counts and dashboard link use the same ordinary reports in the existing register',()=>{
  const reviews=[incomingTask,
    {...incomingTask,id:11,title:'Свой отчёт',assignedTo:user.name,latestReport:{id:102,authorId:7}},
    {...incomingTask,id:12,title:'Возвращённый отчёт',status:'На доработке'},
    {...incomingTask,id:13,title:'Архивный отчёт',archivedAt:'2026-12-25'},
    {...incomingTask,id:14,title:'Системный отчёт',systemGenerated:true},
    {...incomingTask,id:15,title:'Отчёт платформы',ownerScope:'platform'},
    {...incomingTask,id:16,title:'Без записи отчёта',latestReport:null},
    {...incomingTask,id:17,title:'Отчёт своего автора',latestReport:{id:103,authorId:7}},
  ];
  expect(assignmentStats(reviews,user,'прораб').incoming).toBe(1);
  render(<Workflow initialTasks={[...tasks,...reviews]}/>);
  fireEvent.click(screen.getByRole('button',{name:'На согласование 1'}));
  expect(screen.getByRole('heading',{name:incomingTask.title})).toBeInTheDocument();
  expect(screen.getByText(/Исполнитель · № 101 · 24\.12\.2026/)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Принять отчёт и закрыть'})).toBeInTheDocument();
  reviews.slice(1).forEach(row=>expect(screen.queryByRole('heading',{name:row.title})).not.toBeInTheDocument());
  expect(screen.queryByText('Моё открытое')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:/Мои задачи/}));
  expect(screen.getByText('Моё открытое')).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:incomingTask.title})).not.toBeInTheDocument();
});

test('incoming reports use the existing creator decision rule, not a global review count',()=>{
  const other={...incomingTask,id:11,createdById:80};
  const creator={...user,role:'главный_инженер'};
  const outsider={...creator,id:80};
  expect(assignmentStats([incomingTask,other],creator).incoming).toBe(1);
  expect(assignmentStats([incomingTask],outsider).incoming).toBe(0);
  expect(assignmentStats([incomingTask],creator,undefined,undefined,99).incoming).toBe(0);
  expect(assignmentStats([incomingTask],{...creator,id:undefined}).incoming).toBe(0);
});

test('incoming navigation is bound to the current dashboard company and user',()=>{
  const link={intent:'scope',scope:'incoming',userId:7,companyId:12};
  expect(assignmentScopeFromLink(link,user,12,'company')).toBe('incoming');
  expect(assignmentScopeFromLink(link,user,13,'company')).toBeNull();
  expect(assignmentScopeFromLink(link,user,12,'all_companies')).toBeNull();
});
