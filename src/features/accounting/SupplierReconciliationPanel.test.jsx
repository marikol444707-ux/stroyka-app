import React from 'react';
import {act,fireEvent,render,screen} from '@testing-library/react';
import SupplierReconciliationPanel from './SupplierReconciliationPanel';

const companyContext={mode:'company',selectedCompanyId:2};
const profile={companyId:2,fullName:'ООО Учебное',inn:'1234567890'};
const suppliers=[{companyId:2,id:10,name:'Учебный поставщик',inn:'9876543210'},{companyId:2,id:11,name:'Другой поставщик',inn:'5555555555'}];
const pubPage={schemaVersion:1,companyId:2,hasMore:false,nextCursor:null,items:[{
  companyId:2,payerCompanyId:2,supplierId:10,operationId:5,projectPaymentId:15,documentKind:'warehouse',documentId:20,
  kind:'payment',amount:'100.00',signedAmount:'100.00',nonCash:false,paidAt:'2026-12-12',
}]};
const response=data=>({ok:true,json:async()=>data});
const props={API:'/api',companyContext,user:{id:5},role:'бухгалтер',card:{},button:{},showPreview:jest.fn()};
const change=(key,value)=>fireEvent.change(screen.getByLabelText(key),{target:{value}});
const open=()=>fireEvent.click(screen.getByText('Акт сверки с поставщиком'));
const loadParties=async()=>{open();fireEvent.click(screen.getByText('Загрузить поставщиков и реквизиты'));await screen.findByText(/ООО Учебное/);};
const loadHistory=async()=>{change('Поставщик для сверки','10');fireEvent.click(screen.getByText('Загрузить журнал оплат поставщика'));await screen.findByLabelText('Начальное сальдо, ₽');};
beforeEach(()=>{
  props.showPreview.mockClear();
  global.fetch=jest.fn(async url=>response(url.endsWith('/suppliers')?suppliers:url.endsWith('/company-requisites')?profile:pubPage));
});
afterEach(()=>jest.restoreAllMocks());

test('scoped read-only draft, manual primary basis, preview gated by review and reset on company/supplier change',async()=>{
  const {rerender}=render(<SupplierReconciliationPanel {...props}/>);
  await loadParties();await loadHistory();
  change('Начало периода сверки','2026-12-01');change('Конец периода сверки','2026-12-31');
  change('Начальное сальдо, ₽','0');
  fireEvent.click(screen.getByText('Добавить операцию по первичке'));
  change('Дата операции 1','2026-12-12');change('Основание операции 1','Принятая накладная 1');
  change('Вид операции 1','credit');change('Сумма операции 1','500');
  const preview=screen.getByText('Предпросмотр акта сверки с поставщиком');
  expect(preview).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(preview).toBeEnabled();fireEvent.click(preview);
  expect(props.showPreview).toHaveBeenCalledWith(expect.stringContaining('400,00'),'Акт сверки с поставщиком · черновик');
  expect(fetch.mock.calls.map(c=>c[0])).toEqual(['/api/company-requisites','/api/suppliers',
    '/api/companies/2/supplier-payments?limit=100&payerCompanyId=2&supplierId=10']);
  for(const [url,options] of fetch.mock.calls) {
    expect(url).toMatch(/^\/api\//);expect(options.method).toBeUndefined();
    expect(options.headers).toEqual({'X-Company-Mode':'company','X-Company-Id':'2'});
  }
  change('Сумма операции 1','501');expect(preview).toBeDisabled();
  change('Поставщик для сверки','11');expect(screen.queryByText('Предпросмотр акта сверки с поставщиком')).not.toBeInTheDocument();
  rerender(<SupplierReconciliationPanel {...props} companyContext={{mode:'company',selectedCompanyId:3}}/>);
  expect(screen.queryByText(/ООО Учебное/)).not.toBeInTheDocument();
});
test('wrong scope cannot expose supplier names or enable preview',async()=>{
  fetch.mockImplementation(async url=>response(url.endsWith('/suppliers')?[{...suppliers[0],companyId:3,name:'Чужая карточка'}]:profile));
  render(<SupplierReconciliationPanel {...props}/>);
  open();fireEvent.click(screen.getByText('Загрузить поставщиков и реквизиты'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Предпросмотр недоступен');
  expect(screen.queryByText(/Чужая карточка/)).not.toBeInTheDocument();
  expect(screen.queryByText('Предпросмотр акта сверки с поставщиком')).not.toBeInTheDocument();
});
test('company switch aborts in-flight ledger response and clears preview',async()=>{
  let finish;
  fetch.mockImplementation(async url=>url.endsWith('/suppliers')?response(suppliers):
    url.endsWith('/company-requisites')?response(profile):new Promise(resolve=>{finish=resolve;}));
  const {rerender}=render(<SupplierReconciliationPanel {...props}/>);
  await loadParties();change('Поставщик для сверки','10');fireEvent.click(screen.getByText('Загрузить журнал оплат поставщика'));
  const signal=fetch.mock.calls.at(-1)[1].signal;
  rerender(<SupplierReconciliationPanel {...props} companyContext={{mode:'company',selectedCompanyId:3}}/>);
  expect(signal.aborted).toBe(true);
  await act(async()=>finish(response(pubPage)));
  expect(screen.queryByText('Предпросмотр акта сверки с поставщиком')).not.toBeInTheDocument();
});
test('not visible in all-company mode or to unrelated roles',()=>{
  const {rerender}=render(<SupplierReconciliationPanel {...props} role="прораб"/>);
  expect(screen.queryByText('Акт сверки с поставщиком')).not.toBeInTheDocument();
  rerender(<SupplierReconciliationPanel {...props} companyContext={{mode:'all_companies',selectedCompanyId:2}}/>);
  expect(screen.queryByText('Акт сверки с поставщиком')).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});

test('a failed or truncated journal cannot produce a partial act',async()=>{
  fetch.mockImplementation(async url=>response(url.endsWith('/suppliers')?suppliers:
    url.endsWith('/company-requisites')?profile:{...pubPage,hasMore:true,nextCursor:99}));
  render(<SupplierReconciliationPanel {...props}/>);
  await loadParties();
  change('Поставщик для сверки','10');fireEvent.click(screen.getByText('Загрузить журнал оплат поставщика'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Предпросмотр недоступен');
  expect(screen.queryByText('Предпросмотр акта сверки с поставщиком')).not.toBeInTheDocument();
});

test('refreshing ledger keeps primary inputs but invalidates prior review',async()=>{
  render(<SupplierReconciliationPanel {...props}/>);
  await loadParties();await loadHistory();
  change('Начало периода сверки','2026-12-01');change('Конец периода сверки','2026-12-31');
  change('Начальное сальдо, ₽','50');
  fireEvent.click(screen.getByText('Добавить операцию по первичке'));
  change('Дата операции 1','2026-12-12');change('Основание операции 1','Принятая накладная');
  change('Вид операции 1','credit');change('Сумма операции 1','200');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Обновить журнал оплат поставщика'));
  expect(await screen.findByLabelText('Сумма операции 1')).toHaveValue('200');
  expect(screen.getByLabelText('Начальное сальдо, ₽')).toHaveValue('50');
  expect(screen.getByText('Предпросмотр акта сверки с поставщиком')).toBeDisabled();
});

test('unavailable ledger explicitly blocks the reconciliation rather than treating it as empty',async()=>{
  fetch.mockImplementation(async url=>url.includes('/supplier-payments?')?{ok:false,status:404}:
    response(url.endsWith('/suppliers')?suppliers:profile));
  render(<SupplierReconciliationPanel {...props}/>);
  await loadParties();
  change('Поставщик для сверки','10');fireEvent.click(screen.getByText('Загрузить журнал оплат поставщика'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Журнал подтверждённых оплат недоступен (404)');
  expect(screen.queryByText('Предпросмотр акта сверки с поставщиком')).not.toBeInTheDocument();
});

test('ошибка журнала поясняет кнопку загрузки и исчезает после успешного повтора',async()=>{
  render(<SupplierReconciliationPanel {...props} role="директор"/>);
  await loadParties();
  change('Поставщик для сверки','10');
  const load=screen.getByRole('button',{name:'Загрузить журнал оплат поставщика'});
  fetch.mockResolvedValueOnce({ok:false,status:404});
  fireEvent.click(load);
  const problem=await screen.findByRole('alert');
  expect(load).toHaveAccessibleDescription(/Журнал подтверждённых оплат недоступен/);
  expect(load.nextElementSibling).toBe(problem);
  expect(load).toBeEnabled();
  expect(screen.queryByLabelText('Начальное сальдо, ₽')).not.toBeInTheDocument();
  fireEvent.click(load);
  expect(await screen.findByLabelText('Начальное сальдо, ₽')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(load).not.toHaveAttribute('aria-describedby');
  expect(screen.getByText('Предпросмотр акта сверки с поставщиком')).toBeDisabled();
  expect(props.showPreview).not.toHaveBeenCalled();
});

test('ошибка загрузки реквизитов остаётся у кнопки списка поставщиков',async()=>{
  fetch.mockResolvedValueOnce({ok:false,status:404});
  render(<SupplierReconciliationPanel {...props}/>);
  open();
  const load=screen.getByText('Загрузить поставщиков и реквизиты');
  fireEvent.click(load);
  const problem=await screen.findByRole('alert');
  expect(load.nextElementSibling).toBe(problem);
  expect(problem).not.toHaveTextContent('Журнал подтверждённых оплат');
  expect(screen.queryByLabelText('Поставщик для сверки')).not.toBeInTheDocument();
});
