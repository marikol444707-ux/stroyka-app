import React from 'react';
import {render,screen,fireEvent} from '@testing-library/react';
import SupplierOfferContractPreparation from './SupplierOfferContractPreparation';
jest.mock('../supplier-payments/SupplierContractReviewPanel',()=>props=><button onClick={props.onSaved}>Save reviewed contract</button>);
const flag='REACT_APP_SUPPLIER_DOCUMENT_CONTRACT_BINDINGS_ENABLED';
let old;
const originalFetch=global.fetch;
const contract={id:7,companyId:1,offerId:4,status:'reviewed',partyVersion:1,sourceFileId:11,snapshot:{number:'362',date:'2026-09-22'}};
const mockHistory=items=>{global.fetch=jest.fn(async url=>({ok:true,json:async()=>url.includes('/contracts')?{items}:{companyId:1,offerId:4,version:1}}));};
beforeEach(()=>{old=process.env[flag];process.env[flag]='true';mockHistory([]);});
afterEach(()=>{global.fetch=originalFetch;if(old===undefined)delete process.env[flag];else process.env[flag]=old;});
const props={API:'/api',user:{id:1,role:'директор'},companyContext:{selectedCompanyId:1,selectedCompany:{companyId:1,role:'директор'}},request:{companyId:1},offer:{id:4,companyId:1,status:'Утверждено'}};
test('adds the contract once and displays the saved original after saving',async()=>{
 render(<SupplierOfferContractPreparation {...props}/>);
 expect(await screen.findByText(/Бухгалтерия → Документы поставщиков → Договоры поставщиков/)).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Открыть в бухгалтерии'})).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'Проверить договор'}));
 mockHistory([contract]);
 fireEvent.click(screen.getByText('Save reviewed contract'));
 expect(await screen.findByText(/Договор № 362 от 22\.09\.2026/)).toBeInTheDocument();
 expect(screen.getByRole('link',{name:'Открыть договор'})).toHaveAttribute('href','/api/tenant-files/11/content');
 expect(screen.queryByText('Проверить договор до выставления счёта')).not.toBeInTheDocument();
});
test('a saved contract stays connected after remount without another review',async()=>{
 mockHistory([contract]);
 const view=render(<SupplierOfferContractPreparation {...props}/>);
 await screen.findByText(/Договор № 362/);view.unmount();
 render(<SupplierOfferContractPreparation {...props}/>);
 await screen.findByText(/Договор № 362/);
 expect(screen.queryByRole('button',{name:'Проверить договор'})).not.toBeInTheDocument();
});
test('failed loading does not ask to upload or review the contract again',async()=>{
 global.fetch=jest.fn(async()=>({ok:false,json:async()=>({})}));
 render(<SupplierOfferContractPreparation {...props}/>);
 await screen.findByRole('alert');
 expect(screen.getByRole('button',{name:'Повторить загрузку'})).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Проверить договор'})).not.toBeInTheDocument();
});
test('a foreign contract is not displayed as connected',async()=>{
 mockHistory([{...contract,companyId:2}]);render(<SupplierOfferContractPreparation {...props}/>);
 await screen.findByRole('alert');expect(screen.queryByRole('link',{name:'Открыть договор'})).not.toBeInTheDocument();
});
test('a changed party version requires choosing a contract for the changed parties',async()=>{
 mockHistory([{...contract,partyVersion:2}]);render(<SupplierOfferContractPreparation {...props}/>);
 await screen.findByRole('button',{name:'Выбрать договор'});
 expect(screen.queryByText(/используется автоматически/)).not.toBeInTheDocument();
});
test('a checked supplier contract is attached to the quote without the review wizard',async()=>{
 global.fetch=jest.fn(async(url,options={})=>({ok:true,json:async()=>String(url).includes('/saved-contracts')&&options.method==='POST'?{id:15}:String(url).includes('/saved-contracts')?{items:[{id:15,number:'ТЕСТ-Д1',date:'2026-12-11'}]}:String(url).includes('/contracts')?{items:[]}:{companyId:1,offerId:4,version:1}}));
 render(<SupplierOfferContractPreparation {...props}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Прикрепить договор № ТЕСТ-Д1 от 11.12.2026'}));
 expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/saved-contracts'), expect.objectContaining({method:'POST'}));
 await screen.findByText('Загружаем договор…');
});
test('a supply specialist checks the contract on the quote without the accounting shortcut',async()=>{
 render(<SupplierOfferContractPreparation {...props} user={{id:3,role:'снабженец'}} companyContext={{...props.companyContext,selectedCompany:{companyId:1,role:'снабженец'}}}/>);
 expect(await screen.findByRole('button',{name:'Проверить договор'})).toBeInTheDocument();
 expect(screen.getByText(/Документы поставщиков/)).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Открыть в бухгалтерии'})).not.toBeInTheDocument();
});
test.each([
 {offer:{...props.offer,status:'Новое'}},
 {request:{companyId:2}},
 {companyContext:{...props.companyContext,mode:'all_companies'}},
 {companyContext:{...props.companyContext,selectedCompany:{role:'поставщик'}}},
 {companyContext:{...props.companyContext,selectedCompany:{role:'директор',readOnly:true}}},
])('hides preparation outside editable approved company scope %j',extra=>{render(<SupplierOfferContractPreparation {...props} {...extra}/>);expect(screen.queryByRole('button')).toBeNull();});

test('omits the date prefix for a linked contract without a date',async()=>{
 mockHistory([{...contract,snapshot:{number:'Д-9'}}]);
 render(<SupplierOfferContractPreparation {...props}/>);
 expect(await screen.findByText(/Договор № Д-9 проверен и подключён/)).toBeVisible();
});
