import { createUserAccessActions } from './userAccessActions';
const setup=overrides=>({API:'/api',companyContext:{mode:'company',selectedCompanyId:7},user:{id:1},newUser:{name:'Person',email:'p@example.test',password:'test-password',role:'бухгалтер'},suppliers:[],refreshData:jest.fn(),setNewUser:jest.fn(),setEditingItem:jest.fn(),setShowForm:jest.fn(),...overrides});
beforeEach(()=>{window.confirm=jest.fn(()=>true);window.alert=jest.fn();});
test('a user limit is shown in the form instead of a browser alert', async () => {
 const setAccessMessage = jest.fn();
 const props = setup({ setAccessMessage });
 global.fetch = jest.fn(async () => ({ ok: false, status: 409, json: async () => ({ detail: 'Лимит пользователей: 12' }) }));
 await createUserAccessActions(props).saveUser();
 expect(setAccessMessage).toHaveBeenCalledWith('Лимит пользователей: 12');
 expect(alert).not.toHaveBeenCalled();
});
test('turning a user off asks to keep history and only deactivates the membership', async () => {
 const props = setup();
 global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
 await createUserAccessActions(props).deleteUser({ id: 9, name: 'Сметчик' });
 expect(window.confirm).toHaveBeenCalledWith('Отключить доступ пользователю? История останется в системе.');
 expect(fetch).toHaveBeenCalledWith('/api/users/9', expect.objectContaining({ method: 'DELETE' }));
 const body = fetch.mock.calls[0][1].body;
 expect(body).toBeUndefined();
});
test('access commands carry selected company and do not refresh after rejected write',async()=>{
 const props=setup();global.fetch=jest.fn(async()=>({ok:false,status:403,json:async()=>({detail:'Нет доступа'})}));
 await createUserAccessActions(props).toggleUserActive({id:9},false);
 expect(fetch.mock.calls[0][1].headers).toMatchObject({'X-Company-Id':'7','X-Company-Mode':'company'});
 expect(props.refreshData).not.toHaveBeenCalled();expect(alert).toHaveBeenCalledWith('Нет доступа');
});
test('a new password shorter than 8 characters is refused before the request', async () => {
 const props = setup({ newUser: { name: 'Person', email: 'p@example.test', password: 'short', role: 'бухгалтер' } });
 global.fetch = jest.fn();
 await createUserAccessActions(props).saveUser();
 expect(fetch).not.toHaveBeenCalled();
 expect(alert).toHaveBeenCalledWith('Пароль должен быть не короче 8 символов');
});
test('creating a storekeeper still requires an object, editing an existing one may clear objects', async () => {
  const createProps = setup({
    newUser: { name: 'Кладовщик', email: 'store@example.test', password: 'test-password', role: 'кладовщик', assignedProjects: [] },
  });
  global.fetch = jest.fn();
  await createUserAccessActions(createProps).saveUser();
  expect(fetch).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith('Назначьте хотя бы один объект');

  const editProps = setup({
    editingItem: { id: 12 },
    newUser: { name: 'Кладовщик', email: 'store@example.test', password: '', role: 'кладовщик', assignedProjects: [] },
  });
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
  await createUserAccessActions(editProps).saveUser();
  expect(fetch).toHaveBeenCalledWith('/api/users/12', expect.objectContaining({ method: 'PUT' }));
  expect(JSON.parse(fetch.mock.calls[0][1].body).assignedProjects).toEqual([]);
});
test('successful user creation is company scoped',async()=>{
 const props=setup();global.fetch=jest.fn(async()=>({ok:true,json:async()=>({id:8})}));
 await createUserAccessActions(props).saveUser();
 expect(fetch.mock.calls[0][1].headers['X-Company-Id']).toBe('7');
 expect(props.refreshData).toHaveBeenCalledTimes(1);
});
test('all-company mode cannot mutate an implicit default company',async()=>{
 const props=setup({companyContext:{mode:'all_companies'}});global.fetch=jest.fn();
 await createUserAccessActions(props).saveUser();
 expect(fetch).not.toHaveBeenCalled();expect(alert).toHaveBeenCalled();
});
test('supplier refusal returns safe diagnostic without browser alert or refresh',async()=>{
 const props=setup({supplierInviteForm:{supplierId:8},setGeneratedInviteLink:jest.fn()});
 global.fetch=jest.fn(async()=>({ok:false,status:409,json:async()=>({detail:'Кабинет уже существует',reasonCode:'SUPPLIER_ACCOUNT_EXISTS',diagnosticId:'synthetic'})}));
 const result=await createUserAccessActions(props).createSupplierInvite();
 expect(result.inviteFailure).toMatchObject({companyId:7,reasonCode:'SUPPLIER_ACCOUNT_EXISTS',diagnosticId:'synthetic'});
 expect(alert).not.toHaveBeenCalled();expect(props.refreshData).not.toHaveBeenCalled();
});
test('late successful invitation cannot populate another company form',async()=>{
 const props=setup({supplierInviteForm:{},setGeneratedInviteLink:jest.fn()});
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({code:'SYNTHETIC'})}));
 await createUserAccessActions(props).createSupplierInvite(()=>false);
 expect(props.setGeneratedInviteLink).not.toHaveBeenCalled();expect(props.refreshData).not.toHaveBeenCalled();
});
test('disable reason goes to the selected company, never into a URL', async()=>{
 const props=setup();
 global.fetch=jest.fn(async()=>({ok:true}));
 await createUserAccessActions(props).deleteUser({id:9},'Завершение работ');
 expect(fetch).toHaveBeenCalledWith('/api/users/9',expect.objectContaining({
   method:'DELETE',body:JSON.stringify({reason:'Завершение работ'}),
   headers:expect.objectContaining({'X-Company-Id':'7','Content-Type':'application/json'}),
 }));
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
