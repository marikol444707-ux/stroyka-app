import {workflowNotifications} from './workflowNotifications';

test('only the intended recipient in the selected company gets the revision request',()=>{
  const task={id:7,companyId:2,title:'Монтаж',status:'На доработке',createdById:5,assignedTo:'Иван',
    latestReport:{id:300,authorId:9,status:'На доработке',text:'Покажите крепление'}};
  const inbox=user=>workflowNotifications({id:4,name:'Иван',companyId:2,...user},[task],[]);
  expect(inbox({})).toEqual([expect.objectContaining({
    taskId:7, text:'Монтаж · На доработке · Покажите крепление',read:false
  })]);
  expect(inbox({companyId:3})).toEqual([]);
  expect(inbox({id:5,name:'Автор'})).toEqual([]);
  expect(inbox({id:9,name:'Заместитель'})).toEqual([]);
});
