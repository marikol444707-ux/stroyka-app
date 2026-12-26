import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import ProjectsPage from './ProjectsPage';

const originalFetch = global.fetch;
beforeEach(() => { global.fetch = jest.fn(); });
afterEach(() => { global.fetch = originalFetch; });

const reply = (data, ok = true) => ({ok, json:async () => data});
const project = {id:11, companyId:2, name:'Секция А', status:'В работе'};
function context(role = 'директор', overrides = {}) {
  return {
    API:'/api', C:{}, user:{id:7,role:'директор'}, projects:[project], estimatesList:[],
    companyContext:{mode:'company', selectedCompanyId:2, selectedCompany:{companyId:2,role}, ...overrides},
    visibleProjects:rows=>rows, projectBudgetSpent:()=>({total:0}), projectAiSummaries:{},
    ProjectCardHeader:({onToggle})=><button onClick={onToggle}>Объект</button>,
    setActiveProjectTab:jest.fn(), setExpandedProject:jest.fn(), setProjectAiSummaries:jest.fn(),
  };
}
const open = async () => act(async () => {fireEvent.click(screen.getByText('Объект'));});

test.each([[false,true], [true,false], [null,true], ['true',true]])(
  'setting %p (response ok %p) leaves project open without a background summary', async (enabled,ok) => {
    const ctx = context();
    global.fetch.mockResolvedValue(reply({enabled},ok));
    render(<ProjectsPage ctx={ctx}/>);
    await open();
    expect(ctx.setExpandedProject).toHaveBeenCalledWith(11);
    expect(ctx.setActiveProjectTab).toHaveBeenCalledWith('Общее');
    expect(global.fetch.mock.calls.map(([url])=>url)).toEqual(['/api/company/ai-feature']);
    expect(ctx.setProjectAiSummaries).not.toHaveBeenCalled();
  }
);

test.each(['директор','зам_директора','бухгалтер'])('reads only a saved summary for the selected company (%s)',async role=>{
  const ctx = context(role);
  const data = {exists:true,summary:'Тест'};
  global.fetch.mockResolvedValueOnce(reply({enabled:true})).mockResolvedValueOnce(reply(data));
  render(<ProjectsPage ctx={ctx}/>);
  await open();
  expect(global.fetch.mock.calls.map(([url])=>url)).toEqual([
    '/api/company/ai-feature','/api/project-ai-summary/'+encodeURIComponent(project.name),
  ]);
  for (const [, init] of global.fetch.mock.calls) {
    expect(init.headers).toEqual({'X-Company-Id':'2','X-Company-Mode':'company'});
    expect(init.method || 'GET').toBe('GET');
  }
  const update = ctx.setProjectAiSummaries.mock.calls[0][0];
  const key = '2:11:'+role;
  expect(update({})).toEqual({[key]:data});
  const newer = {[key]:{loading:true}};
  expect(update(newer)).toBe(newer);
});

test.each([
  ['прораб',{}], ['директор',{mode:'all_companies'}], ['директор',{selectedCompanyId:5}],
  ['директор',{loading:true}], ['директор',{error:'Не загружено'}],
])('skip unconfirmed context or non-finance role %s %#',async (role,extra)=>{
  const ctx = context(role,extra);
  render(<ProjectsPage ctx={ctx}/>);
  await open();
  expect(ctx.setExpandedProject).toHaveBeenCalledWith(11);
  expect(global.fetch).not.toHaveBeenCalled();
});

test.each([1,2])('switching company during request %i prevents a stale read or write', async step=>{
  const ctx = context();
  let release;
  const pending = new Promise(resolve=>{release=resolve;});
  if (step === 2) global.fetch.mockResolvedValueOnce(reply({enabled:true}));
  global.fetch.mockReturnValueOnce(pending);
  const view = render(<ProjectsPage ctx={ctx}/>);
  await open();
  view.rerender(<ProjectsPage ctx={{...ctx,companyContext:{mode:'company',selectedCompanyId:5}}}/>);
  await act(async()=>release(reply({enabled:true,exists:true,summary:'Тест'})));
  expect(global.fetch).toHaveBeenCalledTimes(step);
  expect(ctx.setProjectAiSummaries).not.toHaveBeenCalled();
});

test('cached summary needs no background request',async()=>{
  const ctx = context();
  ctx.projectAiSummaries['2:11:директор'] = {exists:true,summary:'Уже загружено'};
  render(<ProjectsPage ctx={ctx}/>);
  await open();
  expect(global.fetch).not.toHaveBeenCalled();
});

test.each(['offline','absent','failed'])('optional read failure %s never replaces the card',async kind=>{
  const ctx = context();
  if (kind === 'offline') global.fetch.mockRejectedValueOnce(new Error('offline'));
  else global.fetch.mockResolvedValueOnce(reply({enabled:true}))
    .mockResolvedValueOnce(reply({exists:kind !== 'absent'},kind !== 'failed'));
  render(<ProjectsPage ctx={ctx}/>);
  await open();
  expect(ctx.setExpandedProject).toHaveBeenCalledWith(11);
  expect(ctx.setProjectAiSummaries).not.toHaveBeenCalled();
});
