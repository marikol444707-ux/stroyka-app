import { createProjectCrudActions } from './projectCrudActions';
import { readApiResult } from '../../utils/appRuntimeUtils';

test('project creation does not create a second account or submit old password fields', async () => {
  const props = {
    API:'/api',newProject:{name:'Object',budget:0,clientEmail:'old@example.test',clientPassword:'old-secret'},
    readApiResult:async response=>response.json(),notify:jest.fn(),refreshData:jest.fn(),addActivity:jest.fn(),
    setNewProject:jest.fn(),setEditingItem:jest.fn(),setShowForm:jest.fn(),
  };
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({id:1,companyId:7,name:'Object'})}));
  await createProjectCrudActions(props).saveProject();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe('/api/projects');
  const body=JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.clientEmail).toBeUndefined();expect(body.clientPassword).toBeUndefined();
  expect(props.setShowForm).toHaveBeenCalledWith(false);
});

test('project creation sends exact selected customer id', async () => {
  const props = {
    API:'/api',newProject:{name:'Object',budget:0,clientId:12,client:'Displayed name'},
    readApiResult:async response=>response.json(),notify:jest.fn(),refreshData:jest.fn(),addActivity:jest.fn(),
    setNewProject:jest.fn(),setEditingItem:jest.fn(),setShowForm:jest.fn(),
  };
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({id:1,companyId:7,name:'Object'})}));
  await createProjectCrudActions(props).saveProject();
  const body=JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.clientId).toBe(12);
});

test('project creation sends the site address', async () => {
  const props = {
    API:'/api',newProject:{name:'Object',budget:0,address:'ул. Строителей, 7'},
    readApiResult:async response=>response.json(),notify:jest.fn(),refreshData:jest.fn(),addActivity:jest.fn(),
    setNewProject:jest.fn(),setEditingItem:jest.fn(),setShowForm:jest.fn(),
  };
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({id:1,name:'Object'})}));
  await createProjectCrudActions(props).saveProject();
  const body=JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.address).toBe('ул. Строителей, 7');
});

test('customer update does not submit server ownership fields', async () => {
  const props={
    API:'/api',editingItem:{id:12},newClient:{id:12,companyId:3,name:'ООО Заказчик',status:'Активный'},
    readApiResult:async response=>response.json(),refreshData:jest.fn(),
    setNewClient:jest.fn(),setEditingItem:jest.fn(),setShowForm:jest.fn(),
  };
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({ok:true})}));
  await createProjectCrudActions(props).saveClient();
  const body=JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.id).toBeUndefined();
  expect(body.companyId).toBeUndefined();
});

test.each([null, {id: 5}])('name conflict keeps the project form and avoids success actions (editing: %p)', async editingItem => {
  const priorFetch = global.fetch;
  const priorAlert = window.alert;
  const detail = 'Объект с таким названием уже существует. Введите другое название.';
  const props = {
    API:'/api',editingItem,newProject:{name:'Объект',budget:0},readApiResult,
    notify:jest.fn(),refreshData:jest.fn(),addActivity:jest.fn(),
    setNewProject:jest.fn(),setEditingItem:jest.fn(),setShowForm:jest.fn(),
  };
  global.fetch = jest.fn(async () => ({ok:false,status:409,text:async()=>JSON.stringify({detail})}));
  window.alert = jest.fn();
  try {
    await createProjectCrudActions(props).saveProject();
    expect(fetch).toHaveBeenCalledWith(editingItem ? '/api/projects/5' : '/api/projects',
      expect.objectContaining({method:editingItem ? 'PUT' : 'POST'}));
    expect(window.alert).toHaveBeenCalledWith('Не удалось сохранить проект: ' + detail);
    for (const action of ['notify','refreshData','addActivity','setNewProject','setEditingItem','setShowForm']) {
      expect(props[action]).not.toHaveBeenCalled();
    }
  } finally {
    global.fetch = priorFetch;
    window.alert = priorAlert;
  }
});
