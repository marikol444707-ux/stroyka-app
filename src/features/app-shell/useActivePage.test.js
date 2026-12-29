import { act, renderHook } from '@testing-library/react';
import { ACTIVE_PAGE_PREFIX, useActivePage } from './useActivePage';
import { useAccountingTab } from '../accounting/useAccountingTab';

const user = {id: 7, role:'бухгалтер'};
const contextFor = (companyId, role = user.role, extra = {}) => ({
  mode:'company', context:{companies:[]}, selectedCompanyId:companyId,
  selectedCompany:{companyId, role, active:true, companyActive:true}, ...extra,
});
const key = (id=7, company=2, role=user.role, memberRole=role) =>
  ACTIVE_PAGE_PREFIX + [id, company, role, memberRole].join(':');
const usePage = ({actor=user, context}) => useActivePage(actor, context);

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState({}, '', '/app');
});

test('reload restores both accounting page and closing after company verification', () => {
  const useCombinedPage = ({context}) => ({
    page:useActivePage(user, context), tab:useAccountingTab(user, context),
  });
  const a = contextFor(2);
  const first = renderHook(useCombinedPage, {initialProps:{context:a}});
  act(() => {first.result.current.page[1]('accounting'); first.result.current.tab[1]('performerClosing');});
  expect(sessionStorage.getItem(key())).toBe('accounting');
  first.unmount();
  const next = renderHook(useCombinedPage, {initialProps:{context:contextFor(2,user.role,{loading:true})}});
  expect(next.result.current.page[0]).toBe('dashboard');
  next.rerender({context:a});
  expect(next.result.current.page[0]).toBe('accounting');
  expect(next.result.current.tab[0]).toBe('performerClosing');
  act(() => next.result.current.page[1]('dashboard'));
  expect(sessionStorage.getItem(key())).toBeNull();
  next.unmount();
  expect(renderHook(useCombinedPage,{initialProps:{context:a}}).result.current.page[0]).toBe('dashboard');
});

test.each([
  contextFor(3),
  contextFor(2,'кладовщик'),
  contextFor(2,'директор'),
  contextFor(2,user.role,{loading:true}),
  contextFor(2,user.role,{error:'context failed'}),
  contextFor(2,user.role,{context:null}),
  contextFor(2,user.role,{selectedCompany:{companyId:3,role:user.role}}),
  contextFor(2,user.role,{selectedCompany:{companyId:2,role:user.role,active:false}}),
  contextFor(2,user.role,{selectedCompany:{companyId:2,role:user.role,companyActive:false}}),
  contextFor(2,user.role,{mode:'all_companies',selectedCompanyId:null,selectedCompany:null}),
])('unverified or different scope does not restore accounting (%j)', context => {
  sessionStorage.setItem(key(),'accounting');
  expect(renderHook(usePage,{initialProps:{context}}).result.current[0]).toBe('dashboard');
});

test.each([{id:8,role:user.role},{...user,role:'кладовщик'},{...user,role:'директор'},{...user,supportDataSession:true}])
('different or unsupported actor does not restore accounting (%j)', actor => {
  sessionStorage.setItem(key(),'accounting');
  expect(renderHook(usePage,{initialProps:{actor,context:contextFor(2)}}).result.current[0]).toBe('dashboard');
});

test.each(['page=projects','quickAction=receiveInvoice'])
('link takes precedence even with saved accounting (%s)', search => {
  sessionStorage.setItem(key(),'accounting');
  window.history.replaceState({},'', '/app?'+search);
  const {result} = renderHook(usePage,{initialProps:{context:contextFor(2)}});
  expect(result.current[0]).toBe('dashboard');
  act(() => result.current[1]('projects'));
  window.history.replaceState({},'','/app');
  expect(result.current[0]).toBe('projects');
  expect(sessionStorage.getItem(key())).toBeNull();
});

test('explicit navigation while context loads wins over old preference, and functional setters compose', () => {
  sessionStorage.setItem(key(),'accounting');
  const {result,rerender} = renderHook(usePage,{initialProps:{context:contextFor(2,user.role,{loading:true})}});
  act(() => {
    result.current[1]('projects');
    result.current[1](page => page === 'projects' ? 'warehouse' : page);
  });
  rerender({context:contextFor(2)});
  expect(result.current[0]).toBe('warehouse');
  expect(sessionStorage.getItem(key())).toBeNull();
  expect(renderHook(usePage,{initialProps:{context:contextFor(2)}}).result.current[0]).toBe('dashboard');
});

test('quick action before first context clears the restored section after verification and reload', () => {
  sessionStorage.setItem(key(),'accounting');
  window.history.replaceState({},'','/app?quickAction=assignments');
  const first = renderHook(usePage,{initialProps:{context:{mode:'company',context:null,loading:true}}});
  act(() => first.result.current[1]('assignments'));
  window.history.replaceState({},'','/app');
  first.rerender({context:contextFor(2)});
  expect(first.result.current[0]).toBe('assignments');
  expect(sessionStorage.getItem(key())).toBeNull();
  first.unmount();
  expect(renderHook(usePage,{initialProps:{context:contextFor(2)}}).result.current[0]).toBe('dashboard');
});

test('pending navigation bound to company A cannot overwrite company B preference', () => {
  sessionStorage.setItem(key(7,3),'accounting');
  const first = renderHook(usePage,{initialProps:{context:contextFor(2,user.role,{loading:true})}});
  act(() => first.result.current[1]('projects'));
  first.rerender({context:contextFor(3)});
  expect(first.result.current[0]).toBe('projects');
  expect(sessionStorage.getItem(key(7,3))).toBe('accounting');
});

test('other company does not overwrite stored preferred page and another login cannot inherit in-memory page', () => {
  const {result,rerender} = renderHook(usePage,{initialProps:{context:contextFor(2)}});
  act(() => result.current[1]('accounting'));
  rerender({context:contextFor(3)});
  expect(sessionStorage.getItem(key(7,3))).toBeNull();
  rerender({actor:{id:8,role:user.role},context:contextFor(2)});
  expect(result.current[0]).toBe('dashboard');
  rerender({actor:user,context:contextFor(2)});
  expect(result.current[0]).toBe('accounting');
});

test('unrecognized saved page is never reopened', () => {
  sessionStorage.setItem(key(),'activitylog');
  expect(renderHook(usePage,{initialProps:{context:contextFor(2)}}).result.current[0]).toBe('dashboard');
});

test('disabled sessionStorage does not prevent navigation', () => {
  const get = jest.spyOn(Storage.prototype,'getItem').mockImplementation(() => {throw Error('denied');});
  const put = jest.spyOn(Storage.prototype,'setItem').mockImplementation(() => {throw Error('denied');});
  try {
    const {result} = renderHook(usePage,{initialProps:{context:contextFor(2)}});
    expect(result.current[0]).toBe('dashboard');
    act(() => result.current[1]('accounting'));
    expect(result.current[0]).toBe('accounting');
  } finally {get.mockRestore();put.mockRestore();}
});

test.each([
  ['директор','warehouse'], ['кладовщик','warehouse'], ['снабженец','supply'],
  ['бухгалтер','personnel'], ['прораб','projects'], ['сметчик','estimates'],
  ['мастер','history'], ['бригадир','documents'], ['менеджер_crm','crm'],
])('reload keeps the allowed section for %s (%s)', (role, section) => {
  const actor = {id: 7, role};
  const context = contextFor(2, role);
  const first = renderHook(usePage, {initialProps:{actor,context}});
  act(() => first.result.current[1](section));
  expect(sessionStorage.getItem(key(7,2,role))).toBe(section);
  first.unmount();
  const next = renderHook(usePage,{initialProps:{actor,context:contextFor(2,role,{loading:true})}});
  expect(next.result.current[0]).toBe('dashboard');
  next.rerender({actor,context});
  expect(next.result.current[0]).toBe(section);
  act(()=>next.result.current[1]('dashboard'));
  expect(sessionStorage.getItem(key(7,2,role))).toBeNull();
});

test.each(['accounting','settings','receiveInvoice','warehouse:123','project/42','system_view','__proto__'])
('stockkeeper does not restore a forbidden or non-section value (%s)', value=>{
  const actor={id:7,role:'кладовщик'};
  sessionStorage.setItem(key(7,2,actor.role),value);
  expect(renderHook(usePage,{initialProps:{actor,context:contextFor(2,actor.role)}}).result.current[0]).toBe('dashboard');
});

test('both current actor role and exact verified membership must permit the saved screen',()=>{
  const actor={id:7,role:'директор'};
  const context=contextFor(2,'кладовщик');
  sessionStorage.setItem(key(7,2,actor.role,'кладовщик'),'accounting');
  const first=renderHook(usePage,{initialProps:{actor,context}});
  expect(first.result.current[0]).toBe('dashboard');
  act(()=>first.result.current[1]('warehouse'));
  expect(sessionStorage.getItem(key(7,2,actor.role,'кладовщик'))).toBe('warehouse');
});

test('company switch never persists the former company selection as the new preference',()=>{
  const actor={id:7,role:'директор'};
  const first=renderHook(usePage,{initialProps:{actor,context:contextFor(2,actor.role)}});
  act(()=>first.result.current[1]('warehouse'));
  sessionStorage.setItem(key(7,3,actor.role),'supply');
  first.rerender({actor,context:contextFor(3,actor.role)});
  expect(sessionStorage.getItem(key(7,3,actor.role))).toBe('supply');
  first.unmount();
  expect(renderHook(usePage,{initialProps:{actor,context:contextFor(3,actor.role)}}).result.current[0]).toBe('supply');
});
