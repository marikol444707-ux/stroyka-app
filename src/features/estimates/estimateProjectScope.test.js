import {estimateProjectScope,projectIsClosed,estimateRegisterScope,openProjectEstimateRegister} from './estimateProjectScope';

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


test('register uses stable identities for same-named active projects and excludes ambiguous legacy rows',()=>{
  const a={...closed,status:'В работе',archived:false};
  const b={...open};
  const c={...other,id:11,name:'Лицей'};
  const projects=[a,b,c,{id:99,companyId:2,name:'Архив',archived:true}];
  const scope=estimateProjectScope(projects);
  const register=estimateRegisterScope(projects,scope);
  expect(register.options.map(o=>o.value).sort()).toEqual(['project:2:11','project:2:12','project:3:11']);
  expect(new Set(register.options.map(o=>o.label)).size).toBe(3);
  expect(register.resolve('Лицей')).toBeNull();
  expect(register.resolve('project:2:11').project).toBe(a);
  expect(register.resolve('project:2:99')).toBeNull();
  expect(register.group(sample).key).toBe('project:2:11');
  expect(register.group({...sample,id:82,companyId:3}).key).toBe('project:3:11');
  expect(register.group({id:83,companyId:2,projectName:'Лицей'}).key).toBe('unassigned:83');
  const unique=estimateRegisterScope([b]);
  expect(unique.resolve('Лицей').project).toBe(b);
  expect(estimateRegisterScope([closed,b]).resolve('Лицей')).toBeNull();
  expect(unique.group({id:84,companyId:2,projectName:'Лицей'}).key).toBe('project:2:12');
});

test('enter the same canonical register with object scope, preserve selected detail when requested',()=>{
  const actions={setEstimateProjectFilter:jest.fn(),setEstimatesTab:jest.fn(),setSelectedEstimate:jest.fn(),setEstimateSearch:jest.fn(),navigateTo:jest.fn()};
  expect(openProjectEstimateRegister(open,actions)).toBe(true);
  expect(actions.setEstimateProjectFilter).toHaveBeenCalledWith('project:2:12');
  expect(actions.setEstimatesTab).toHaveBeenCalledWith('list');
  expect(actions.setSelectedEstimate).toHaveBeenCalledWith(null);
  expect(actions.setEstimateSearch).toHaveBeenCalledWith('');
  expect(actions.navigateTo).toHaveBeenCalledWith('estimates');
  Object.values(actions).forEach(fn=>fn.mockClear());
  expect(openProjectEstimateRegister(open,actions,true)).toBe(true);
  expect(actions.setSelectedEstimate).not.toHaveBeenCalled();
  expect(actions.setEstimateSearch).not.toHaveBeenCalled();
  Object.values(actions).forEach(fn=>fn.mockClear());
  expect(openProjectEstimateRegister(closed,actions)).toBe(false);
  Object.values(actions).forEach(fn=>expect(fn).not.toHaveBeenCalled());
});


test('a scoped list entry does not discard pending changes in the shared editor',()=>{
  const actions={hasUnsavedEstimateChanges:true,setEstimateProjectFilter:jest.fn(),
    setEstimatesTab:jest.fn(),setSelectedEstimate:jest.fn(),navigateTo:jest.fn()};
  expect(openProjectEstimateRegister(open,actions)).toBe(false);
  expect(actions.setSelectedEstimate).not.toHaveBeenCalled();
  expect(actions.setEstimateProjectFilter).not.toHaveBeenCalled();
  expect(actions.navigateTo).toHaveBeenCalledWith('estimates');
});
