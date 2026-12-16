import {estimateProjectScope,projectIsClosed} from './estimateProjectScope';

const closed = {id:11,companyId:2,name:'Лицей',archived:true,status:'Завершён'};
const open = {id:12,companyId:2,name:'Лицей',archived:false};
const other = {id:13,companyId:3,name:'Лицей'};
const sample = {id:81,projectId:'11',companyId:2,projectName:'Имя до переименования',status:'Активная'};
const scope = estimateProjectScope([closed,open,other]);

test('archive follows the stored owner through rename, not a matching name',()=>{
  expect(scope.isClosed(sample)).toBe(true);
  expect(scope.belongsTo(sample,closed)).toBe(true);
  expect(scope.belongsTo(sample,open)).toBe(false);
  expect(scope.isClosed({...sample,projectId:12})).toBe(false);
  expect(scope.isClosed({...sample,projectId:13,companyId:3})).toBe(false);
  expect(scope.isClosed({...sample,companyId:3})).toBe(false);
  expect(scope.currentProjects).toEqual([open,other]);
});

test('legacy names only match within one company, ambiguous rows stay out of both archives',()=>{
  const legacy={company_id:'2',project_name:'  ЛИЦЕЙ '};
  expect(estimateProjectScope([closed,other]).belongsTo(legacy,closed)).toBe(true);
  expect(scope.belongsTo(legacy,closed)).toBe(false);
  expect(scope.belongsTo(legacy,open)).toBe(false);
  expect(scope.isClosed({...legacy,company_id:3})).toBe(false);
  expect(scope.isClosed({isTemplate:true})).toBe(false);
  expect(scope.isClosed({project_id:'11',company_id:'2'})).toBe(true);
  expect(scope.isClosed({projectName:'Без проекта'})).toBe(false);
});

test.each(['Завершён','Завершен','Закрыт','Архив'])('recognizes closed project status %s',status=>{
  expect(projectIsClosed({status})).toBe(true);
  expect(projectIsClosed({status:'В работе',archived:false})).toBe(false);
});
test('restoring the project restores every original estimate status and revision',()=>{
  const list=['Архив','Активная','Черновик'].map((status,i)=>Object.freeze({...sample,id:i+1,status,revision:8}));
  const active=estimateProjectScope([{...closed,archived:false,status:'В работе'}]);
  expect(list.filter(e=>!scope.isClosed(e))).toEqual([]);
  expect(list.filter(e=>!active.isClosed(e))).toEqual(list);
});
