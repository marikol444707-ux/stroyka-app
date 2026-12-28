import React from 'react';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import WaybillPrintPanel from './WaybillPrintPanel';

const context={mode:'company',selectedCompanyId:2,selectedCompany:{companyId:2,role:'бухгалтер'}};
const user={id:7};
const result=companyId=>({ok:true,json:async()=>({companyId,fullName:'ООО Тест',ogrn:'123'})});
const originalFetch=global.fetch;
afterEach(()=>{global.fetch=originalFetch;});

test('opens the paper form with a fresh exact company profile without settings',async()=>{
  global.fetch=jest.fn().mockResolvedValue(result(2));
  const showPreview=jest.fn();
  render(<WaybillPrintPanel API="/api" user={user} companyContext={context} showPreview={showPreview}/>);
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Путевой лист — бланк'}));
  await waitFor(()=>expect(showPreview).toHaveBeenCalledWith(expect.stringContaining('ООО Тест'),'Путевой лист — бланк'));
  expect(global.fetch).toHaveBeenCalledWith('/api/company-requisites',expect.objectContaining({
    headers:{'X-Company-Mode':'company','X-Company-Id':'2'},cache:'no-store',signal:expect.anything(),
  }));
});

test('mismatched and failed profile never open a preview',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(result(3)).mockResolvedValueOnce({ok:false});
  const showPreview=jest.fn();
  render(<WaybillPrintPanel API="/api" user={user} companyContext={context} showPreview={showPreview}/>);
  fireEvent.click(screen.getByRole('button',{name:'Путевой лист — бланк'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось получить');
  fireEvent.click(screen.getByRole('button',{name:'Путевой лист — бланк'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось получить');
  expect(showPreview).not.toHaveBeenCalled();
});

test('scope switch aborts in-flight response; global mode and unapproved role do not offer form',async()=>{
  let resolve;
  global.fetch=jest.fn(()=>new Promise(r=>{resolve=r;}));
  const showPreview=jest.fn();
  const view=render(<WaybillPrintPanel API="/api" user={user} companyContext={context} showPreview={showPreview}/>);
  fireEvent.click(screen.getByRole('button',{name:'Путевой лист — бланк'}));
  const signal=global.fetch.mock.calls[0][1].signal;
  view.rerender(<WaybillPrintPanel API="/api" user={user} companyContext={{...context,selectedCompanyId:3,selectedCompany:{companyId:3,role:'бухгалтер'}}} showPreview={showPreview}/>);
  expect(signal.aborted).toBe(true);
  await act(async()=>resolve(result(2)));
  expect(showPreview).not.toHaveBeenCalled();
  view.rerender(<WaybillPrintPanel API="/api" user={user} companyContext={{...context,mode:'all_companies'}} showPreview={showPreview}/>);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  view.rerender(<WaybillPrintPanel API="/api" user={user} companyContext={{...context,selectedCompany:{companyId:2,role:'прораб'}}} showPreview={showPreview}/>);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
