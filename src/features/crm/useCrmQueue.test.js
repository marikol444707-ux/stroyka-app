import { useAppMainState } from '../app-shell/useAppMainState';
import { act, renderHook } from '@testing-library/react';
import { createCrmActions } from './crmActions';
import { useCrmQueue } from './useCrmQueue';

const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test('drops direct late updates even after returning to the first company', () => {
  const {result, rerender} = renderHook(key => useCrmQueue(key), {initialProps:'A'});
  const first = result.current.setLeads;
  act(() => first([{id:1}]));
  expect(result.current.leads).toEqual([{id:1}]);
  rerender('B');
  expect(result.current.leads).toEqual([]);
  rerender('A');
  act(() => {
    result.current.setLeads([{id:3}]);
    first([{id:2}]);
  });
  expect(result.current.leads).toEqual([{id:3}]);
});

test.each(['saveLead','deleteLead','createProjectFromLead'])('%s ignores a delayed refresh from a prior company', async operation => {
  let finish, started;
  const loading = new Promise(resolve => { started = resolve; });
  const ok = data => ({ok:true, json:async () => data});
  global.fetch = jest.fn(async url => {
    if (url === '/api/crm/lead-summaries') {
      return new Promise(resolve => {
        finish = () => resolve(ok([{id:1}]));
        started();
      });
    }
    return url === '/api/projects' ? ok([{id:4}]) : ok({project:{id:4}});
  });
  const {result, rerender} = renderHook(key => useCrmQueue(key), {initialProps:'A'});
  const notify = jest.fn();
  const setProjects = jest.fn();
  const actions = createCrmActions({
    API:'/api', notify, setProjects, user:{name:'Тест'},
    setLeads:result.current.setLeads, isCurrent:result.current.isCrmContextCurrent,
  });
  let pending;
  await act(async () => {
    pending = actions[operation](operation === 'deleteLead' ? 1 : {id:1,name:'Заявка'});
    await loading;
  });
  expect(finish).toBeDefined();
  rerender('B');
  act(() => result.current.setLeads([{id:2}]));
  await act(async () => {
    finish();
    expect((await pending).error).toMatch(/Компания изменилась/);
  });
  expect(result.current.leads).toEqual([{id:2}]);
  expect(setProjects).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
});

test('the same company can still refresh its queue after an edit', async () => {
  const {result, rerender} = renderHook(key => useCrmQueue(key), {initialProps:'A'});
  const {setLeads, isCrmContextCurrent} = result.current;
  global.fetch = jest.fn(async () => ({ok:true, json:async () => [{id:7}]}));
  const actions = createCrmActions({API:'/api', setLeads, isCurrent:isCrmContextCurrent});
  rerender('A');
  await act(async () => {
    expect(await actions.saveLead({id:7,name:'Тест'})).toEqual({ok:true});
  });
  expect(result.current.leads).toEqual([{id:7}]);
});

test('switching company clears the open CRM card but does not reset other pages', () => {
  const {result, rerender} = renderHook(key => useAppMainState(key), {initialProps:'manager:A'});
  const open = page => act(() => {
    result.current.setActivePage(page);
    result.current.setEditingItem({id:20});
    result.current.setShowForm(true);
    if (page === 'crm') result.current.setNewLead({id:20,name:'Пример'});
  });
  open('crm');
  rerender('manager:A');
  expect(result.current.newLead.name).toBe('Пример');
  rerender('manager:B');
  expect(result.current.showForm).toBe(false);
  expect(result.current.editingItem).toBeNull();
  expect(result.current.newLead.name).toBe('');
  open('projects');
  rerender('manager:A');
  expect(result.current.showForm).toBe(true);
  expect(result.current.editingItem).toEqual({id:20});
});
