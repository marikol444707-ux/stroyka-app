import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import CompanyFeaturesPanel from './CompanyFeaturesPanel';
import { ModuleReceipt } from './ModuleSales';

const company = {companyId:42, companyName:'Мосты', companyActive:true, platformAccountId:3};
const contracts = [{id:4,company_id:42,platform_account_id:3,number:'Свой'},
  {id:5,company_id:41,platform_account_id:3,number:'Другой'}, {id:6,company_id:42,platform_account_id:8,number:'Чужой'}];
const response = data => ({ok:true,json:async()=>data});
const products = [{code:'extra_projects',name:'Дополнительные объекты',maximum:1000,unit:'объект'},
  {code:'extra_users',name:'Места',maximum:1000,unavailable:'Без ограничений'}];
const doc = {id:11,number:'MOD-11',company_id:42,company_name:'Мосты',status:'issued',amount:20.02,
  module_lines:[{code:'extra_projects',name:'Дополнительные объекты',quantity:2,price:'10.01'}]};
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks(); });
const edit = (name,value) => fireEvent.change(screen.getByLabelText(name), {target:{value}});

test('preview scopes contracts and sends exact period and price only after confirmation',async()=>{
  global.fetch = jest.fn(async()=>response({companyId:42,products,invoices:[]}));
  const send = jest.fn(async()=>response({document:doc}));
  render(<CompanyFeaturesPanel API="/api" data={{companies:[company],contracts}} sendJson={send}/>);
  fireEvent.click(screen.getByText('Услуги и счета'));
  fireEvent.click(await screen.findByLabelText('Дополнительные объекты'));
  expect(global.fetch).toHaveBeenCalledWith('/api/system/companies/42/module-catalog',expect.anything());
  expect(screen.getByLabelText('Места')).toBeDisabled();
  expect(screen.queryByText(/Другой|Чужой/)).toBeNull();
  edit('Договор услуги','4');
  edit(/Количество/,'2');
  edit('Цена за единицу, ₽','10,011');
  edit('Начало периода','2032-01-01');
  edit('Конец включительно','2032-01-31');
  expect(screen.getByText('Проверить счёт')).toBeDisabled();
  edit('Цена за единицу, ₽','10,01');
  fireEvent.click(screen.getByText('Проверить счёт'));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Выставить счёт'));
  expect(await screen.findByText(/Счёт MOD-11 выставлен/)).toBeInTheDocument();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toBe('/system/billing-documents');
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({companyId:42,clientContractId:4,
    periodStart:'2032-01-01',periodEnd:'2032-01-31',amount:'20.02',
    moduleLines:[{code:'extra_projects',quantity:2,price:'10.01'}]});
});

test('wrong company is never rendered and demo has no sale action',async()=>{
  global.fetch = jest.fn(async()=>response({companyId:41,products,invoices:[]}));
  render(<CompanyFeaturesPanel data={{companies:[company,{...company,companyId:14,isDemo:true}]}}/>);
  fireEvent.click(screen.getByText('Услуги и счета'));
  expect(await screen.findByText(/Не удалось загрузить услуги/)).toBeInTheDocument();
  expect(screen.queryByText('Проверить счёт')).toBeNull();
});

test('a retry uses the original payment identity and requires a bank receipt date',async()=>{
  const previous = window.crypto;
  window.crypto = {};
  window.crypto.randomUUID = jest.fn(()=> '12345678-1234-1234-1234-123456789012');
  try {
    const send=jest.fn().mockRejectedValueOnce(new Error('Нет сети')).mockResolvedValue(response({ok:true}));
    const reload=jest.fn();
    render(<ModuleReceipt doc={doc} sendJson={send} reload={reload}/>);
    fireEvent.click(screen.getByText(/Отметить поступление/));
    expect(screen.getByText('Деньги поступили полностью')).toBeDisabled();
    edit('Дата поступления','2026-10-01');
    fireEvent.click(screen.getByText('Деньги поступили полностью'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Нет сети');
    fireEvent.click(screen.getByText('Деньги поступили полностью'));
    await waitFor(()=>expect(reload).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
    expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({invoiceNumber:'MOD-11',companyId:42,amount:20.02});
    expect(window.crypto.randomUUID).toHaveBeenCalledTimes(1);
  } finally { window.crypto = previous; }
});

test('AI add-on uses the fixed price for full calendar months only',async()=>{
  global.fetch = jest.fn(async()=>response({companyId:42,products:[{
    code:'ai_assistants_12',name:'12 ИИ-помощников',maximum:1,monthlyFee:3000,calendarMonths:true,vatLabel:'Без НДС'
  }],invoices:[]}));
  const send = jest.fn(async()=>response({document:doc}));
  render(<CompanyFeaturesPanel API="/api" data={{companies:[company],contracts}} sendJson={send}/>);
  fireEvent.click(screen.getByText('Услуги и счета'));
  fireEvent.click(await screen.findByLabelText('12 ИИ-помощников'));
  edit('Начало периода','2032-01-02');
  edit('Конец включительно','2032-02-29');
  expect(screen.getByText('Проверить счёт')).toBeDisabled();
  edit('Начало периода','2032-01-01');
  expect(screen.queryByLabelText('Цена за единицу, ₽')).toBeNull();
  fireEvent.click(screen.getByText('Проверить счёт'));
  fireEvent.click(screen.getByText('Выставить счёт'));
  expect(await screen.findByText(/Счёт MOD-11 выставлен/)).toBeInTheDocument();
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({
    amount:'6000.00',moduleLines:[{code:'ai_assistants_12',quantity:1,price:'6000.00'}]
  });
});
