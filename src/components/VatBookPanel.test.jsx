import React from 'react';
import {act,fireEvent,render,screen} from '@testing-library/react';
import {createAppPrintBuilders} from '../utils/appPrintBuilders';
import {includedVat,vatBookRows,buildVATBookDocContent} from '../utils/print/vatBook';
import VatBookPanel from './VatBookPanel';

const sale={id:5,companyId:9,projectId:4,side:'customer',docType:'Акт КС-2',signStatus:'Подписан',
  partySnapshotHash:'saved',amount:122,partySnapshot:{bothSignaturesVerified:true,frozenBy:{role:'директор'},
    executor:{companyId:9},project:{id:4,name:'Склад'},customer:{fullName:'Заказчик <А>'},
    document:{id:5,number:'А-5',date:'2026-03-31',amount:'122.00'}}};
const invoice={id:1,companyId:9,status:'Частично оплачен',invoiceDate:'2026-01-01',
  amount:110,vatAmount:10,supplierName:'Тест <Б>'};
const from='2026-01-01', to='2026-03-31';
const sources={companyId:9,projectDocuments:[sale],supplierInvoices:[invoice],rates:{5:'22'}};

test.each([['22',12200,2200],['20',12000,2000],['10',11000,1000],['7',10700,700],
  ['5',10500,500],['none',11700,0],['0',11700,0],['22',10000,1803],['',10000,null]])(
  'НДС в сумме по ставке %s, сумма %i коп.', (rate,gross,expected)=>{
    expect(includedVat(gross,rate)).toBe(expected);
  });

test('выплаты бригадам, повторный КС-3, чужие и соседние периоды исключены, НДС поставщика из счёта',()=>{
  const second={...sale,id:6,amount:120,partySnapshot:{...sale.partySnapshot,document:{...sale.partySnapshot.document,id:6,amount:120,number:'А-6'}}};
  const context={...sources,rates:{5:'22',6:'20'},companyRequisites:{companyId:8,fullName:'Чужая организация'},
    supplierInvoices:[invoice,{...invoice,id:3,companyId:4},{...invoice,id:4,invoiceDate:'2025-12-31'}],
    projectDocuments:[sale,second,{...sale,companyId:4},{...sale,docType:'Акт КС-3'},{...sale,signStatus:'Черновик'},
      {...sale,partySnapshot:{...sale.partySnapshot,document:{date:'2026-04-01'}}}],
    interimActs:[{totalAmount:5000,periodEnd:to,masterName:'Бригада'}]};
  const html=buildVATBookDocContent(from,to,context);
  for(const text of ['242,00','42,00','10,00','20%','22%','Тест &lt;Б&gt;','Заказчик &lt;А&gt;']) expect(html).toContain(text);
  expect(html).not.toMatch(/5 000|Бригада|Чужая организация|<А>|НДС к уплате в бюджет/);
});

test('без ставки, при повторе или расхождении сумм не получаем фиктивный итог',()=>{
  expect(buildVATBookDocContent(from,to,{...sources,rates:{}})).toContain('role="alert"');
  for(const data of [{projectDocuments:[sale,sale]},{projectDocuments:[{...sale,amount:120}]},
    {supplierInvoices:[{...invoice,vatAmount:111}]},{projectDocuments:[{...sale,projectId:33}]}]) {
    expect(()=>vatBookRows(from,to,{...sources,...data})).toThrow();
  }
});

const original=global.fetch;
afterEach(()=>{global.fetch=original;});

function openPanel() {
  const showPreview=jest.fn();
  const {buildVATBookContent}=createAppPrintBuilders({printDocContext:()=>({companyRequisites:{companyId:9,fullName:'Компания А'}})});
  render(<VatBookPanel companyId={9} build={buildVATBookContent} showPreview={showPreview}/>);
  fireEvent.click(screen.getByText('Книга НДС · вся компания'));
  fireEvent.change(screen.getByLabelText('С'),{target:{value:from}});
  fireEvent.change(screen.getByLabelText('По'),{target:{value:to}});
  fireEvent.click(screen.getByRole('button',{name:'Сверить документы'}));
  return showPreview;
}

test('запрос компании, явная ставка для каждого КС-2 и сброс при смене периода',async()=>{
  global.fetch=jest.fn(async url=>({ok:true,json:async()=>url.endsWith('supplier-invoices')?[invoice]:[sale]}));
  const preview=openPanel();
  const button=await screen.findByRole('button',{name:'Предпросмотр книги НДС'});
  expect(button).toBeDisabled();
  expect(screen.getByText('122,00 ₽')).toHaveStyle({whiteSpace:'nowrap',overflowWrap:'normal'});
  for(const [,init] of global.fetch.mock.calls) expect(init.headers).toEqual({'X-Company-Mode':'company','X-Company-Id':'9'});
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'22'}});
  fireEvent.click(button);
  expect(preview.mock.calls[0][0]).toContain('22,00');
  expect(preview.mock.calls[0][0]).toContain('white-space:nowrap;overflow-wrap:normal">122,00 ₽</td>');
  expect(preview.mock.calls[0][0]).toContain('white-space:nowrap;overflow-wrap:normal">22,00 ₽</td>');
  expect(preview.mock.calls[0][0]).toContain('Компания А');
  fireEvent.change(screen.getByLabelText('По'),{target:{value:'2026-04-30'}});
  expect(screen.queryByText('Предпросмотр книги НДС')).toBeNull();
});

test('ошибка одной из загрузок блокирует печать',async()=>{
  global.fetch=jest.fn(async()=>({ok:false}));
  openPanel();
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось сверить');
  expect(screen.queryByText('Предпросмотр книги НДС')).toBeNull();
});

test('поздний ответ по старому периоду игнорируется',async()=>{
  let finish;
  const response=new Promise(resolve=>{finish=resolve;});
  global.fetch=jest.fn(()=>response);
  openPanel();
  fireEvent.change(screen.getByLabelText('По'),{target:{value:'2026-04-30'}});
  expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async()=>finish({ok:true,json:async()=>[]}));
  expect(screen.queryByText('Предпросмотр книги НДС')).toBeNull();
});

test('две небольшие суммы округляются по каждому КС-2 до сложения',()=>{
  const docs=[5,6].map(id=>({...sale,id,amount:0.03,partySnapshot:{...sale.partySnapshot,
    document:{...sale.partySnapshot.document,id,amount:'0.03'}}}));
  const html=buildVATBookDocContent(from,to,{...sources,projectDocuments:docs,rates:{5:'22',6:'22'}});
  expect(html).toContain('0,06');
  expect(html).toContain('0,02');
});
