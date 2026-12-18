import {createCrmActions} from './crmActions';

const original = global.fetch;
afterEach(()=>{global.fetch=original;});

test.each(['saveLead','deleteLead'])('%s reports refused changes without clearing the list', async operation => {
  const setLeads=jest.fn();
  global.fetch=jest.fn(async()=>({ok:false,status:409,json:async()=>({detail:'Проверьте привязку'})}));
  const actions=createCrmActions({API:'/api', user:{name:'Директор'},setLeads});
  const result=await actions[operation](operation==='saveLead'?{id:3,name:'Заявка'}:3);
  expect(result).toEqual({error:'Проверьте привязку'});
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(setLeads).not.toHaveBeenCalled();
});
