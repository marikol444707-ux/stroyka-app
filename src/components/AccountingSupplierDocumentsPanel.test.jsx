import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import AccountingSupplierDocumentsPanel from './AccountingSupplierDocumentsPanel';

const base={supplierId:7,supplierName:'Снабжение',companyId:2};
const invoice={...base,id:15,invoiceNumber:'СЧ-15',amount:1000,totalAmount:1000,paidAmount:500,warehouseInvoiceId:11};
const receipts=[600,400].map((total,i)=>({...base,id:10+i,number:'УПД-'+i,total,
  status:'Принята',project:'Школа',settlementInvoiceId:15}));
const panel=(bills,docs=receipts)=><AccountingSupplierDocumentsPanel C={{}} invoices={docs} supplierInvoices={bills}/>;
const group=()=>screen.getByRole('button',{name:/Снабжение/});

test('даты документов в русском формате сохраняют порядок от новых к старым',()=>{
  const bill={...base,id:16,invoiceNumber:'Сч-16',amount:150,invoiceDate:'2026-02-01'};
  const delivery={...base,id:17,number:'Н-17',total:200,date:'2026-01-31'};
  render(panel([bill],[delivery,{...delivery,id:18,number:'Н-18',date:null}]));
  fireEvent.click(group());
  const dates=screen.getAllByText(/^(01\.02\.2026|31\.01\.2026|без даты) ·/);
  expect(dates.map(row=>row.textContent.split(' · ')[0])).toEqual(['01.02.2026','31.01.2026','без даты']);
});

test('two partial deliveries share one settlement, including credit and its reversal',()=>{
  const {rerender}=render(panel([invoice]));
  expect(group()).toHaveTextContent('2 док. · к расчёту 1 000,00 ₽ · оплачено 500,00 ₽ · долг 500,00 ₽');
  expect(group()).not.toHaveTextContent(/расхождения|не связано/);
  rerender(panel([{...invoice,creditAmount:200,effectiveAmount:800,remainingAmount:300}]));
  expect(group()).toHaveTextContent('к расчёту 800,00 ₽ · оплачено 500,00 ₽ · долг 300,00 ₽');
  fireEvent.click(group());
  expect(screen.getAllByText(/Связано со счетом № СЧ-15/)).toHaveLength(2);
  expect(screen.getByText(/Школа · 600,00/)).toBeInTheDocument();
  expect(screen.getByText(/Школа · 400,00/)).toBeInTheDocument();
  rerender(panel([invoice]));
  expect(group()).toHaveTextContent('долг 500,00 ₽');
});

test('тысячи, копейки и знак рубля остаются вместе в шапке и документе',()=>{
  render(panel([{...base,id:16,invoiceNumber:'С-16',amount:32140,paidAmount:1500}],[]));
  expect(group().textContent).toContain('к расчёту 32 140,00 ₽ · оплачено 1 500,00 ₽ · долг 30 640,00 ₽');
  for (const amount of ['32 140,00 ₽','1 500,00 ₽','30 640,00 ₽']) {
    expect(within(group()).getByText(amount)).toHaveStyle({whiteSpace:'nowrap'});
  }
  fireEvent.click(group());
  expect(screen.getByText(/без даты · без объекта/).textContent).toContain('32\u00a0140,00\u00a0₽');
});

test('missing invoice cannot turn a linked shipment into new debt',()=>{
  const {rerender}=render(panel([]));
  expect(group()).not.toHaveTextContent(/долг/);
  rerender(panel([{...invoice,companyId:3,supplierId:78,supplierName:'Другой поставщик'}]));
  expect(group()).not.toHaveTextContent(/долг|оплачено/);
  fireEvent.click(group());
  expect(screen.queryByText(/Связано со счетом № СЧ-15/)).toBeNull();
  expect(screen.getAllByText(/Счёт недоступен для сверки/)).toHaveLength(2);
  expect(screen.queryByText(/Связать первичку/)).toBeNull();
});

test('excess on one invoice does not settle a different one and a cancelled bill has no debt',()=>{
  render(panel([{...invoice,effectiveAmount:375,overpaidAmount:125},
    {...base,id:16,amount:12.05}, {...base,id:17,amount:400,status:'Аннулирован'}]));
  expect(group()).toHaveTextContent('долг 12,05 ₽ · переплата 125,00 ₽');
});

test('accountant can review a pending main receipt from supplier documents in the selected company only',async()=>{
  const original=global.fetch;
  const receipt={...base,id:11,number:'УПД-11',total:1000,location:'Основной склад',status:'Принята',
    supplierInvoiceId:15,mainReturnLines:[{name:'Труба',index:3,unit:'м',pending:1}]};
  const view=(mode,company,role='бухгалтер',bills=[invoice])=><AccountingSupplierDocumentsPanel
    C={{}} user={{id:22,role}} companyContext={{mode,selectedCompanyId:company}}
    invoices={[receipt]} supplierInvoices={bills}/>;
  try {
    global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({warehouseInvoiceId:11,invoiceLineIndex:3,lotId:26,canReturn:false,canAdjust:true,
      available:'4',returned:'2',number:'УПД-11',unit:'м',material:'Труба',items:[
        {id:8,documentNumber:'А-1',documentDate:'2026-12-15',quantity:'2',amount:'200.00',adjusted:false}]})});
    const {rerender}=render(view('company',2));
    expect(group()).toHaveTextContent(/ждут корректировки — 1/);
    fireEvent.click(group());
    fireEvent.click(screen.getByText('Возврат поставщику'));
    expect(await screen.findByText('Внести корректировку')).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/companies\/2\/supplier-returns\/main\/11\/3$/),
      expect.objectContaining({method:'GET'}));
    expect(screen.queryByText('Оформить передачу поставщику')).toBeNull();
    for (const changed of [view('all',2),view('company',3),view('company',2,'зам_директора'),view('company',2,'бухгалтер',[])]) {
      rerender(changed);
      expect(screen.queryByText(/ждут корректировки/)).toBeNull();
      expect(screen.queryByText('Возврат поставщику')).toBeNull();
      expect(screen.queryByText('Внести корректировку')).toBeNull();
    }
  } finally {global.fetch=original;}
});

test('B8-1: different legal identities sharing contact details and stale relations stay separate', () => {
  const suppliers = [
    {id: 6, companyId: 2, name: 'Карточка А', inn: '1111111111', phone: '80000000000', email: 'shared@example.test', relatedSupplierIds: [6, 7], canonicalSupplierId: 6},
    {id: 7, companyId: 2, name: 'Карточка Б', inn: '2222222222', phone: '80000000000', email: 'shared@example.test', relatedSupplierIds: [6, 7], canonicalSupplierId: 6},
  ];
  render(<AccountingSupplierDocumentsPanel C={{}} suppliers={suppliers}
    invoices={[{id: 101, companyId: 2, supplierId: 6, supplierName: 'Имя А в УПД', number: 'А-101', total: 120, status: 'Принята'}]}
    supplierInvoices={[{id: 202, companyId: 2, supplierId: 7, supplierName: 'Имя Б в счёте', invoiceNumber: 'Б-202', amount: 350}]}/>);
  const a = screen.getByRole('button', {name: /Карточка А/});
  const b = screen.getByRole('button', {name: /Карточка Б/});
  expect(a).toHaveTextContent('1 док. · к расчёту 120,00 ₽');
  expect(b).toHaveTextContent('1 док. · к расчёту 350,00 ₽');
  expect(screen.queryByText(/дублей:/)).toBeNull();
  fireEvent.click(a);
  expect(screen.getByText('Поставщик: Имя А в УПД')).toBeInTheDocument();
  expect(screen.queryByText('Поставщик: Имя Б в счёте')).toBeNull();
  fireEvent.click(b);
  expect(screen.getByText('Поставщик: Имя Б в счёте')).toBeInTheDocument();
  expect(screen.queryByText('Поставщик: Имя А в УПД')).toBeNull();
});

test('B8-1: truly identical legal cards group but each row keeps its original name and is searchable', () => {
  const identity = {companyId: 2, inn: '1111111111', kpp: '111111111', ogrn: '1111111111111'};
  const suppliers = [{...identity, id: 6, name: 'Основная карточка'}, {...identity, id: 7, name: 'Историческая карточка'}];
  render(<AccountingSupplierDocumentsPanel C={{}} suppliers={suppliers} listSearch="Историческое имя"
    supplierInvoices={[
      {id: 1, companyId: 2, supplierId: 6, supplierName: 'Первое имя', amount: 120},
      {id: 2, companyId: 2, supplierId: 7, supplierName: 'Историческое имя', amount: 350},
    ]}/>);
  const group = screen.getByRole('button', {name: /Основная карточка/});
  expect(group).toHaveTextContent('2 док. · к расчёту 470,00 ₽');
  expect(group).toHaveTextContent('дублей: 2');
  fireEvent.click(group);
  expect(screen.getByText('Поставщик: Первое имя')).toBeInTheDocument();
  expect(screen.getByText('Поставщик: Историческое имя')).toBeInTheDocument();
});

test('B8-1: documents without supplier ID are not attributed by name to a catalog card or each other', () => {
  render(<AccountingSupplierDocumentsPanel C={{}} suppliers={[{id: 6, companyId: 2, name: 'Одинаковое имя', inn: '1111111111'}]}
    supplierInvoices={[
      {id: 1, companyId: 2, supplierId: 6, supplierName: 'Привязан', amount: 120},
      {id: 2, companyId: 2, supplierName: 'Одинаковое имя', amount: 350},
      {id: 3, companyId: 2, supplierName: 'Одинаковое имя', amount: 210},
    ]}/>);
  const groups = screen.getAllByRole('button', {name: /Одинаковое имя/});
  expect(groups).toHaveLength(3);
  expect(screen.getAllByText('Нет привязки к карточке')).toHaveLength(2);
  [120, 210, 350].forEach(amount => expect(groups.some(el => el.textContent.includes(`1 док. · к расчёту ${amount},00 ₽`))).toBe(true));
});

const companyCards = [
  {companyId:2, id:4, companySupplierLinkId:20, name:'Из накладной', canonicalSupplierId:12, relatedSupplierIds:[4,12]},
  {companyId:2, id:12, companySupplierLinkId:21, name:'Основной', inn:'1111111111', canonicalSupplierId:12, relatedSupplierIds:[4,12]},
];
const historyPanel = (suppliers, owner = 2) => <AccountingSupplierDocumentsPanel C={{}} suppliers={suppliers}
  invoices={[{id:101, companyId:owner, supplierId:4, supplierName:'Первичное имя', number:'Н-81', total:81}]}
  supplierInvoices={[{id:202, companyId:2, supplierId:12, invoiceNumber:'С-35', amount:350}]}/>;

test('подтверждённое объединение сохраняет исходную накладную и ручной счёт в основной карточке', () => {
  render(historyPanel(companyCards));
  const button=screen.getByRole('button',{name:/Основной/});
  expect(button).toHaveTextContent('2 док. · к расчёту 431,00 ₽');
  expect(button).toHaveTextContent('объединено карточек: 2');
  fireEvent.click(button);
  expect(screen.getByText('Поставщик: Первичное имя')).toBeInTheDocument();
  expect(screen.getByText(/Н-81/)).toBeInTheDocument();
  expect(screen.getByText("Счет/УПД № С-35")).toBeInTheDocument();
});

test.each([
  ['обратной связи', {...companyCards[1], relatedSupplierIds:[12]}, 2],
  ['привязки к каталогу компании', {...companyCards[1], companySupplierLinkId:null}, 2],
  ['совпадения компании', companyCards[1], 3],
  ['компании в накладной', companyCards[1], null],
  ['совпадения ИНН', {...companyCards[1], inn:'2222222222'}, 2, '1111111111'],
])('не объединяет документы без %s', (_, target, owner, inn = '') => {
  const source = {...companyCards[0], inn};
  render(historyPanel([source,target], owner));
  expect(screen.getByRole('button',{name:/Основной/})).toHaveTextContent('1 док. · к расчёту 350,00 ₽');
  expect(screen.getByRole('button',{name:/1 док. · к расчёту 81,00/})).toBeInTheDocument();
  expect(screen.queryAllByText(/объединено карточек/)).toHaveLength(owner === 2 ? 0 : 1);
});

test('отдельная карточка с тем же ИНН не получает имя уже объединённого поставщика', () => {
  const third = {...companyCards[1], id:15, companySupplierLinkId:23, name:'Третий', canonicalSupplierId:15, relatedSupplierIds:[15]};
  render(<AccountingSupplierDocumentsPanel C={{}} suppliers={[...companyCards, third]}
    supplierInvoices={[{id:203, companyId:2, supplierId:15, invoiceNumber:'С-36', amount:460}]}/>);
  expect(screen.getByRole('button',{name:/Третий/})).toHaveTextContent('1 док. · к расчёту 460,00 ₽');
  expect(screen.queryByText(/Основной/)).toBeNull();
});
