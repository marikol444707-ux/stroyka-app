import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import CompanyTraining from './CompanyTraining';

const original = global.fetch;
const ctx = (id=11, role='директор')=>({mode:'company',selectedCompanyId:id,selectedCompany:{companyId:id,role}});
const element = companyContext=><CompanyTraining user={{id:2}} API="" companyContext={companyContext}/>;
const response = (companyId=11,records={})=>({ok:true,json:async()=>({companyId,available:true,records})});
const entry = {name:'Плитка',quantity:10,price:20,amount:200,unit:'м²',date:'2026-01-03'};
const demo = {project:{name:'Учебный центр',deadline:'2026-01-03',budget:200},
  estimate:{items:[entry],total:200},request:entry,stock:entry,act:entry,expense:entry};
beforeEach(()=>{global.fetch=jest.fn();});
afterEach(()=>{global.fetch=original;});

test('one click creates six sections, cleanup is scoped to one company', async()=>{
  fetch.mockResolvedValueOnce(response()).mockResolvedValueOnce(response(11,demo)).mockResolvedValueOnce(response());
  render(element(ctx()));
  fireEvent.click(await screen.findByText('Создать демо-проект'));
  expect(await screen.findByText(/Демо · Учебный/)).toBeInTheDocument();
  for(const tab of ['Смета','Заявка','Склад','Акт','Финансы']) {
    fireEvent.click(screen.getByText(tab));
    expect(screen.getByText(/Плитка/)).toBeInTheDocument();
  }
  fireEvent.click(screen.getByText('Очистить демо-данные'));
  expect(await screen.findByText('Создать демо-проект')).toBeInTheDocument();
  expect(fetch.mock.calls.map(([url,o])=>[url,o.method,o.headers['X-Company-Id']]))
    .toEqual(['GET','POST','DELETE'].map(m=>['/projects/demo/training',m,'11']));
});

test('no action in aggregate, wrong role, disabled or stale membership', ()=>{
  for(const c of [{...ctx(),mode:'all_companies'},ctx(4,'прораб'),{...ctx(),readOnly:true},
    {...ctx(),selectedCompanyId:33},{...ctx(),loading:true},{...ctx(),error:true}])render(element(c));
  expect(fetch).not.toHaveBeenCalled();
});

test('company switch drops the old project and does not send cleanup', async()=>{
  fetch.mockResolvedValueOnce(response(11,demo)).mockResolvedValueOnce(response(12));
  const {rerender}=render(element(ctx()));
  await screen.findByText('Очистить демо-данные');
  rerender(element(ctx(12)));
  expect(screen.queryByText(/Учебный центр/)).toBeNull();
  await screen.findByText('Создать демо-проект');
  expect(fetch.mock.calls.map(([,o])=>o.headers['X-Company-Id'])).toEqual(['11','12']);
});

test('an unexpected company in a response cannot show a project',async()=>{
  fetch.mockResolvedValueOnce(response(12,demo));
  render(element(ctx()));
  await screen.findByRole('alert');
  expect(screen.queryByText(/Учебный центр/)).toBeNull();
});
