import React from 'react';
import {render,screen,renderHook} from '@testing-library/react';
import {createNotificationActions} from './notificationActions';
import {buildPendingMasterReportNotifications} from '../work-journal/masterReportNotifications';
import {moscowTime} from '../../utils/moscowTime';
import {useAppNavigationRuntime} from '../navigation/appNavigationRuntime';
import LoginPage from '../../pages/LoginPage';

const user={id:7,companyId:3,role:'директор',name:'Автор'};
const foreman={...user,id:6,name:'Получатель',role:'прораб',assignedProjects:['Участок']};
const task={id:11,companyId:3,assignedTo:foreman.name,assignedRole:foreman.role,status:'Новое',projectName:'Участок',title:'Проверить',createdById:user.id};
const inbox=(recipient,data)=>createNotificationActions({notifications:[],user:recipient,...data}).myNotifications([]);
test('new task goes to recipient only, reply and status go to author',()=>{
 const tasks=[task,{...task,id:12,companyId:4}];
 expect(inbox(foreman,{tasks}).map(n=>n.text)).toEqual([expect.stringContaining(task.title)]);
 expect(inbox(user,{tasks})).toEqual([]);
 for(const status of ['В работе','На проверке']){
   expect(inbox(user,{tasks:[{...task,status}]})).toHaveLength(1);
 }
});
test('customer remark appears in director and site foreman bells',()=>{
 const prescriptionsList=[{id:1,companyId:3,issuedByRole:'Заказчик',status:'Открыто',projectName:'Участок',violation:'Осмотр'}];
 for(const person of [user,foreman])expect(inbox(person,{prescriptionsList})).toHaveLength(1);
 expect(inbox({...foreman,assignedProjects:['Другое']},{prescriptionsList})).toHaveLength(0);
});
test('new work in director, estimator and relevant foreman inbox',()=>{
 const unexpectedWorksList=[{id:2,companyId:3,projectName:'Участок',description:'Работа',status:'Ожидает согласования'}];
 for(const person of [user,foreman,{...user,role:'сметчик'}])expect(inbox(person,{unexpectedWorksList})).toHaveLength(1);
 expect(inbox({...user,companyId:4},{unexpectedWorksList})).toEqual([]);
});
test('work review includes role and comment',()=>{
 const [item]=buildPendingMasterReportNotifications({user,workJournal:[{id:2,companyId:3,masterRole:'бригадир',status:'На проверке',masterId:4,comment:'Осмотр'}]});
 expect(item.text).toMatch(/Бригадир.*Осмотр/);
});
test('Russia, UTC rollover, offset, fractional seconds',()=>{
 expect(moscowTime('2026-12-12 23:57:22.907291+00:00')).toBe('13.12.2026 02:57');
 expect(moscowTime('2026-12-13T00:15:00Z')).toBe('13.12.2026 03:15');
});
test('project search excludes namesakes from another company',()=>{
 const {result}=renderHook(()=>useAppNavigationRuntime({ROLES:{директор:['projects']},state:{user,globalSearch:' УЧА '},data:{projects:[
 {name:'Участок', companyId:3}, {name:'Участок Б', companyId:4}, {name:'Другое',companyId:3}]}}));
 expect(result.current.searchResults.map(x=>x.title)).toEqual(['Участок']);
});
test('login does not prefill shared defaults',()=>{
 render(<LoginPage email="" password=""/>);
 expect(screen.getByRole('textbox')).toHaveAttribute('autocomplete','username');
 expect(screen.getByRole('textbox')).toHaveValue('');
});

test.each([['бр-34','БР-34'],['кс-2','КС-2'],['бригадир','Бригадир']])('search scopes %s to accessible records', (globalSearch,title)=>{
 const data={brigadeContracts:[{id:34,companyId:3}],projectDocuments:[{companyId:3,name:'КС-2'}],
   staff:[{name:'Бригадир',companyId:3},{name:'Бригадир другой компании',companyId:4},{name:'Бригадир без компании'}]};
 const {result}=renderHook(()=>useAppNavigationRuntime({ROLES:{директор:['projects','personnel']},state:{user,globalSearch},data}));
 expect(result.current.searchResults.map(row=>row.title)).toEqual([title]);
});

test('only the assigned customer is prompted for a published offer',()=>{
 const row={companyId:3,id:4,projectId:8,projectName:'Участок',description:'Монтаж',status:'Ожидает согласования',
   price:10,total:20,approvedAt:'2026-12-12',revision:'terms-1'};
 const data={unexpectedWorksList:[row]};
 expect(inbox(foreman,data)).toEqual([]);
 expect(inbox({...user,role:'заказчик',projectName:'Участок',projectId:8},data)).toHaveLength(1);
 expect(inbox({...user,role:'заказчик',projectName:'Участок',projectId:9},data)).toHaveLength(0);
});

test('старое время сервера UTC переводится в часовой пояс компании', () => {
  expect(moscowTime('13.12.2026, 23:40')).toBe('14.12.2026 02:40');
  expect(moscowTime('2026-12-13T20:40:00Z')).toBe('13.12.2026 23:40');
});

test('act to accounting and lead to director, exclude authors and other companies',()=>{
 const interimActs=[{id:2,companyId:3,project:'Объект',status:'На проверке'}];
 const leads=[{id:4,companyId:3,stage:'Новый',name:'Запрос',createdBy:'Менеджер'},
  {id:5,companyId:4,stage:'Новый',name:'Внешний'},{id:6,companyId:3,stage:'Новый',createdBy:user.name}];
 expect(inbox(user,{interimActs,leads}).map(r=>r.type)).toEqual(['act','crm']);
 expect(inbox({...user,role:'бухгалтер'},{interimActs,leads}).map(r=>r.type)).toEqual(['act']);
 expect(inbox(foreman,{interimActs,leads})).toEqual([]);
});
