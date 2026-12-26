import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import SabyExchange from './SabyExchange';
import AccountingTabsNav from '../../components/AccountingTabsNav';

const original=global.fetch;
afterEach(()=>{global.fetch=original;});
const documentRow={documentId:12,number:'42',kind:'Акт КС-3',party:'ООО Заказчик',stamp:'version',amount:'120.10'};
const data={companyId:2,projectId:3,hasIdentity:true,configured:true,history:[],documents:[documentRow]};
const result=value=>({ok:true,json:async()=>value});
function open() {
  render(<SabyExchange projects={[{id:3,companyId:2,name:'Лицей'},{id:4,companyId:3,name:'Чужой объект'}]} API="" companyId={2}/>);
  expect(screen.queryByText(/Чужой/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Объект/),{target:{value:'3'}});
}

test('Saby tab belongs only to accountant and director',()=>{
  const {rerender}=render(<AccountingTabsNav accountingTab="incoming" role="зам_директора"/>);
  expect(screen.queryByText('СБИС')).toBeNull();
  for (const role of ['директор','бухгалтер']) {
    rerender(<AccountingTabsNav accountingTab="incoming" role={role}/>);
    expect(screen.getByText('СБИС')).toBeEnabled();
  }
});

test('outgoing draft requires confirmation of the frozen version with pinned company scope',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(result(data)).mockResolvedValueOnce(result({id:9})).mockResolvedValue(result(data));
  open();
  fireEvent.click(await screen.findByText('В СБИС'));
  fireEvent.click(screen.getByText('Создать черновик'));
  expect(global.fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Подтвердить передачу'));
  await screen.findByText(/Черновик создан в СБИС · №9/);
  const [url,req]=global.fetch.mock.calls[1];
  expect(url).toBe('/company-documents/saby/2/3/draft/12');
  expect(req.headers['X-Company-Id']).toBe('2');
  expect(JSON.parse(req.body)).toEqual({stamp:'version',confirm:true});
});

test('manual XML is previewed before any import, with no draft action without API keys',async()=>{
  const manual={...data,configured:false};
  global.fetch=jest.fn().mockResolvedValueOnce(result(manual))
    .mockResolvedValueOnce(result({...documentRow,filename:'upd.xml'}))
    .mockResolvedValueOnce(result({id:25,duplicate:true})).mockResolvedValue(result(manual));
  open();
  const file=new File(['<xml/>'],'upd.xml');
  fireEvent.change(await screen.findByLabelText(/Загрузить из файла/),{target:{files:[file]}});
  const save=await screen.findByText('Сохранить на объекте');
  expect(global.fetch.mock.calls[1][1].body.has('confirmation')).toBe(false);
  fireEvent.click(save);
  await screen.findByText('Запись уже существует · №25');
  expect(global.fetch.mock.calls[2][1].body.get('confirmation')).toBe('version');
  await waitFor(()=>expect(screen.getByText('В СБИС')).toBeEnabled());
  fireEvent.click(screen.getByText('В СБИС'));
  expect(screen.getByText('Скачать оригинал')).toBeEnabled();
  expect(screen.queryByText('Создать черновик')).toBeNull();
});

test('pending XML is explicitly assigned and compared on the selected VAT basis',async()=>{
  const item={id:7,stamp:'digest',filename:'invoice.xml',number:'9'};
  const saved={...item,id:8,direction:'in',state:'received'};
  const report={number:'9',basis:'net',balanced:true,currency:'643',over:'20.00',compared:1,
    lines:[{index:1,name:'Труба',unit:'м',quantity:2,net:220,gross:264,actualPrice:110,planPrice:100,delta:20,requests:[]}],receipts:[]};
  global.fetch=jest.fn().mockResolvedValueOnce(result(data))
    .mockResolvedValueOnce(result({rows:[item]})).mockResolvedValueOnce(result({id:8}))
    .mockResolvedValueOnce(result({...data,history:[saved]})).mockResolvedValueOnce(result(report))
    .mockResolvedValueOnce(result({...report,basis:'gross',over:'64.00',lines:[{...report.lines[0],delta:64}]}));
  open();
  fireEvent.click(await screen.findByText('Очередь УПД'));
  const attach=await screen.findByText('Привязать к «Лицей» · №3');
  expect(global.fetch).toHaveBeenCalledTimes(2);
  fireEvent.click(attach);
  fireEvent.click(await screen.findByText('Сверить со сметой'));
  expect(JSON.parse(global.fetch.mock.calls[2][1].body)).toEqual({projectId:3,stamp:'digest'});
  await screen.findByText('Дороже на 20 ₽');
  fireEvent.change(screen.getByLabelText('Сравнить со сметой'),{target:{value:'gross'}});
  await screen.findByText('Дороже на 64 ₽');
  expect(global.fetch.mock.calls[5][0]).toBe('/company-documents/saby/2/3/review/8?basis=gross');
});

test('saved incoming XML waits for reconciliation and does not confirm payment',async()=>{
  const saved={id:25,direction:'in',state:'received',filename:'upd.xml',needsReview:true,paymentConfirmed:false};
  global.fetch=jest.fn().mockResolvedValueOnce(result(data))
    .mockResolvedValueOnce(result({...documentRow,filename:'upd.xml'}))
    .mockResolvedValueOnce(result({id:25})).mockResolvedValue(result({...data,history:[saved]}));
  open();
  const file=new File(['<xml/>'],'upd.xml');
  fireEvent.change(await screen.findByLabelText(/Загрузить из файла/),{target:{files:[file]}});
  fireEvent.click(await screen.findByText('Сохранить на объекте'));
  await screen.findByText(/Ждёт сверки/);
  expect(screen.getByText(/Документ ждёт сверки. Оплата не создана и не закрыта/)).toBeVisible();
});

test('unknown draft status requires reconciliation and blocks a blind retry',async()=>{
  const unknown={id:9,direction:'out',state:'unknown',kind:'Договор',needsReconcile:true,paymentConfirmed:false};
  global.fetch=jest.fn().mockResolvedValue(result({...data,history:[unknown]}));
  open();
  fireEvent.click(await screen.findByText('Журнал'));
  expect(await screen.findByText(/Неизвестный статус/)).toBeVisible();
  expect(screen.getAllByText(/Сначала сверьте результат/).length).toBeGreaterThan(0);
  expect(screen.getByText('Сверить без отправки')).toBeEnabled();
  expect(screen.queryByText('Создать черновик')).toBeNull();
});

test('connection check makes one read request and saves no documents',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(result(data)).mockResolvedValueOnce(result({ok:true,addressConfirmed:true}));
  open();
  fireEvent.click(await screen.findByText('Проверить связь с СБИС'));
  await screen.findByText(/СБИС ответил/);
  expect(global.fetch.mock.calls[1][0]).toBe('/company-documents/saby/2/3/connection');
  expect(global.fetch).toHaveBeenCalledTimes(2);
});
