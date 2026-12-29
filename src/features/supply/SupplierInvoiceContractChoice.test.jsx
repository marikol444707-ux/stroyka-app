import React,{useState} from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import SupplierInvoiceContractChoice from './SupplierInvoiceContractChoice';
const flag='REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED';
let oldFlag,oldFetch;
beforeEach(()=>{oldFlag=process.env[flag];process.env[flag]='true';oldFetch=global.fetch;});
afterEach(()=>{global.fetch=oldFetch;if(oldFlag===undefined)delete process.env[flag];else process.env[flag]=oldFlag;});
const contract={id:8,companyId:1,offerId:4,partyVersion:2,version:1,status:'reviewed',snapshot:{number:'C-1',date:'2026-09-28',buyer:{fullName:'Buyer'},payer:{fullName:'Payer'}}};
function responses(item=contract,parties={companyId:1,offerId:4,version:2}){global.fetch=jest.fn(async url=>({ok:true,json:async()=>url.includes('/contracts')?{items:item?[item]:[]}:parties}));}
function Form(){const [id,setId]=useState(null);return <><SupplierInvoiceContractChoice API="/api" userId={3} companyId={1} offerId={4} value={id} onChange={setId}/><output data-testid="chosen">{id||'none'}</output></>;}
test('one checked company contract is tied to the quote before the invoice',async()=>{
 const bound={id:20,companyId:1,offerId:4,partyVersion:2,version:1,status:'reviewed',snapshot:{number:'ТЕСТ-Д1',date:'2026-12-01',buyer:{fullName:'Buyer'},payer:{fullName:'Payer'}}};
 const calls=[];
 global.fetch=jest.fn(async(url,{method}={})=>{
  calls.push(method||'GET');
  if(String(url).includes('/saved-contracts')&&method==='POST')return {ok:true,json:async()=>({id:20,offerId:4,companyId:1})};
  if(String(url).includes('/saved-contracts'))return {ok:true,json:async()=>({items:[{id:15,number:'ТЕСТ-Д1',date:'2026-12-01'}]})};
  if(String(url).includes('/parties'))return {ok:true,json:async()=>({companyId:1,offerId:4,version:2})};
  const items=calls.filter(item=>item==='POST').length? [bound] : [];
  return {ok:true,json:async()=>({items})};
 });
 render(<Form/>);
 await waitFor(()=>expect(screen.getByTestId('chosen').textContent).toBe('20'));
 expect(calls).toContain('POST');
 expect(screen.getByText('Договор выбран автоматически.')).toBeInTheDocument();
 expect(screen.getByText(/01\.12\.2026/)).toBeInTheDocument();
});
test('selects checked contract automatically and clears selection if refresh fails',async()=>{responses();render(<Form/>);await waitFor(()=>expect(screen.getByTestId('chosen').textContent).toBe('8'));expect(screen.queryByRole('checkbox')).toBeNull();responses(null);fireEvent.click(screen.getByRole('button'));await screen.findByRole('alert');expect(screen.getByTestId('chosen').textContent).toBe('none');});
test('refresh shows a support message when the contract response is HTML', async () => {
  const html = { ok: false, headers: { get: () => 'text/html' }, json: async () => { throw new SyntaxError("Unexpected token '<'"); } };
  global.fetch = jest.fn(async url => String(url).includes('/parties')
    ? { ok: true, json: async () => ({ companyId: 1, offerId: 4, version: 2 }) }
    : String(url).includes('/saved-contracts') ? html : { ok: true, json: async () => ({ items: [] }) });
  render(<Form/>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Сервер не принял запрос, обратитесь в поддержку');
  fireEvent.click(screen.getByRole('button', { name: 'Обновить договор' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Сервер не принял запрос, обратитесь в поддержку');
  expect(screen.getByTestId('chosen').textContent).toBe('none');
});
test('missing contract points the supplier to the customer check',async()=>{responses(null);render(<Form/>);expect(await screen.findByRole('alert')).toHaveTextContent('Бухгалтерия → Документы поставщиков → Договоры поставщиков');});
test.each([
 ['missing',null,{companyId:1,offerId:4,version:2}],
 ['stale',contract,{companyId:1,offerId:4,version:3}],
 ['foreign',{...contract,companyId:9},{companyId:1,offerId:4,version:2}],
 ['unreviewed',{...contract,status:'draft'},{companyId:1,offerId:4,version:2}],
])('does not allow %s contract',async(_,item,parties)=>{responses(item,parties);render(<Form/>);await screen.findByRole('alert');expect(screen.queryByRole('checkbox')).toBeNull();expect(screen.getByTestId('chosen').textContent).toBe('none');});

test('manual choice and refresh of an already attached contract do not claim automatic selection',async()=>{
 let selected=null;
 const calls=[];
 global.fetch=jest.fn(async(url,options={})=>{
  if(String(url).includes('/parties'))return {ok:true,json:async()=>({companyId:1,offerId:4,version:2})};
  if(String(url).includes('/saved-contracts')&&options.method==='POST'){
   selected=JSON.parse(options.body).contractId;
   calls.push(selected);
   return {ok:true,json:async()=>({id:8})};
  }
  if(String(url).includes('/saved-contracts'))return {ok:true,json:async()=>({items:[{id:15,number:'Д1'},{id:16,number:'Д2'}]})};
  return {ok:true,json:async()=>({items:selected?[contract]:[]})};
 });
 render(<Form/>);
 fireEvent.click(await screen.findByRole('button',{name:'Договор № Д2'}));
 await waitFor(()=>expect(screen.getByTestId('chosen').textContent).toBe('8'));
 expect(calls).toEqual([16]);
 expect(screen.getByText('Договор подключён.')).toBeInTheDocument();
 expect(screen.queryByText('Договор выбран автоматически.')).not.toBeInTheDocument();
 expect(screen.getByText(/28\.09\.2026/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Обновить договор'}));
 await screen.findByText('Договор подключён.');
 expect(calls).toEqual([16]);
});
