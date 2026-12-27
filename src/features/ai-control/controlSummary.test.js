import {controlSummary, controlText, summaryMaterials, taskDescription} from './controlSummary';

const task = (id,type,extra={}) => ({id,companyId:5,projectName:'Школа',actionPayload:{type,materialName:'Цемент',unit:'кг',...extra}});

test('eight independent controls count even with no findings, ignoring personal and closed tasks',()=>{
  const tasks = Array.from({length:8},(_,i)=>task(i,'estimate_norm_review',{severity:i===1?'Критично':'Проверить'}));
  tasks.push(task(10,'source_assignment'), {...task(11,'estimate_norm_review'),status:'Закрыто'});
  expect(controlSummary([],tasks)).toMatchObject({count:8,importantCount:1});
});
test('linked finding and single related movement are counted once with both actions available',()=>{
  const owner=task(1,'material_outside_estimate_review');
  const move=task(2,'warehouse_movement_estimate_review',{issues:['no_estimate_material']});
  const finding={id:22,companyId:5,projectName:'Школа',severity:'Критично'};
  const linked={...task(3,'source_assignment'),findingId:22};
  const result=controlSummary([finding],[owner,move,linked]);
  expect(result.count).toBe(2);
  expect(result.importantCount).toBe(1);
  expect(result.tasks).toHaveLength(3);
  expect(result.related.get(owner)).toEqual([move]);
  const changes=[{unit:'т'},{workPackage:'Второй'},{issues:['no_active_estimate']},{issues:['no_estimate_material','over_estimate_need']}];
  changes.forEach(change=>expect(controlSummary([],[owner,{...move,actionPayload:JSON.stringify({...move.actionPayload,...change})}]).count).toBe(2));
  expect(controlSummary([],[owner,{...move,companyId:6}]).count).toBe(2);
  expect(controlSummary([],[owner,{...move,projectName:'База'}]).count).toBe(2);
});
test('current stock replaces snapshot in outside-estimate card and markup is suppressed',()=>{
  const outside=task(1,'material_outside_estimate_review');
  expect(taskDescription(outside,outside.actionPayload,()=>[{name:'Цемент',unit:'кг',stock:15}])).toContain('15 кг');
  expect(controlText('**Текст** \nMATERIAL_RULE:test')).toBe('Текст');
});
test('plan totals use exact identity and stock once',()=>{
  const row={name:'Цемент М500',unit:'кг',plan:5};
  expect(summaryMaterials([row,row],[{...row,quantity:4},{...row,unit:'т',quantity:1},{...row,name:'Цемент М400',quantity:8},{...row,workPackage:'Б',quantity:2}])).toEqual([{...row,plan:10,stock:4,difference:6}]);
});
