import {act, renderHook} from '@testing-library/react';
import useDocumentPreview from './useDocumentPreview';
import {PREVIEW_INVALIDATED} from './usePreviewInvalidation';

const member={companyId:2,role:'директор'};
const context={mode:'company',selectedCompanyId:2,selectedCompany:member,companies:[member]};
const profile={companyId:2,fullName:'ООО Подрядчик',inn:'1234567890',okpo:'12345678'};
const source={id:1,companyId:2};
const response=value=>({ok:true,json:async()=>value});
const original=global.fetch;
afterEach(()=>{global.fetch=original;});
const props=()=>({API:'/api',user:{id:5},companyContext:context,screenKey:'one',
  setPreviewContent:jest.fn(),setPreviewTitle:jest.fn(),onError:jest.fn()});

test('fresh scoped profile is passed to the draft builder without visiting settings',async()=>{
  global.fetch=jest.fn().mockResolvedValue(response(profile));
  const p=props(), build=jest.fn(r=>r.fullName+' '+r.okpo);
  const {result}=renderHook(()=>useDocumentPreview(p));
  await act(async()=>result.current(build,'КС-11',source));
  expect(global.fetch).toHaveBeenCalledWith('/api/company-requisites',expect.objectContaining({
    headers:{'X-Company-Mode':'company','X-Company-Id':'2'},cache:'no-store',signal:expect.anything(),
  }));
  expect(build).toHaveBeenCalledWith(profile);
  expect(p.setPreviewContent).toHaveBeenCalledWith('<section class="document-owned-requisites">ООО Подрядчик 12345678</section>');
  expect(p.setPreviewTitle).toHaveBeenCalledWith('КС-11');
  await act(async()=>result.current('existing HTML','existing document'));
  expect(p.setPreviewContent).toHaveBeenLastCalledWith('existing HTML');
  expect(global.fetch).toHaveBeenCalledTimes(1);
});

test('wrong company source or profile fails closed rather than substituting cached requisites',async()=>{
  global.fetch=jest.fn().mockResolvedValue(response({...profile,companyId:3}));
  const p=props(), build=jest.fn();
  const {result}=renderHook(()=>useDocumentPreview(p));
  await act(async()=>result.current(build,'АОСР',{companyId:3}));
  expect(global.fetch).not.toHaveBeenCalled();
  await act(async()=>result.current(build,'АОСР',source));
  expect(build).not.toHaveBeenCalled();
  expect(p.setPreviewContent).not.toHaveBeenCalled();
  expect(p.onError).toHaveBeenCalledTimes(2);
});

test.each(['screen','company','publish','direct'])('late request is ignored on %s invalidation',async kind=>{
  let resolve;
  global.fetch=jest.fn(()=>new Promise(r=>{resolve=r;}));
  const p=props(), build=jest.fn();
  const {result,rerender}=renderHook(value=>useDocumentPreview(value),{initialProps:p});
  let pending;
  act(()=>{pending=result.current(build,'ЖПР',source);});
  const signal=global.fetch.mock.calls[0][1].signal;
  if(kind==='screen') rerender({...p,screenKey:'two'});
  if(kind==='company') rerender({...p,companyContext:{...context,selectedCompanyId:3}});
  if(kind==='publish') act(()=>window.dispatchEvent(new Event(PREVIEW_INVALIDATED)));
  if(kind==='direct') await act(async()=>result.current('new preview','new'));
  expect(signal.aborted).toBe(true);
  await act(async()=>{resolve(response(profile));await pending;});
  expect(build).not.toHaveBeenCalled();
  expect(p.setPreviewContent.mock.calls).toEqual(kind==='direct'?[['new preview']]:[]);
});
