import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import SupplySuppliersPanel from './SupplySuppliersPanel';

jest.mock('./DocumentRecognitionPanel', () => () => null);
jest.mock('../features/supply/SupplierCardDetails', () => ({supplier}) => <div data-testid="opened-supplier">{supplier.id}:{supplier.companyId}</div>);

const primary = {id:12,companyId:2,companySupplierLinkId:21,name:'Основной',phone:'',category:'Прочее',relationshipVersion:2};
const source = {id:4,companyId:2,companySupplierLinkId:20,name:'Из накладной',phone:'',category:'Прочее',relationshipVersion:1};
const merged = [source, primary].map(row=>({...row,canonicalSupplierId:12,relatedSupplierIds:[4,12]}));
const props = () => ({C:{},card:{},inp:{},btnO:{},btnG:{},btnB:{},btnGr:{},btnR:{},
  user:{role:'директор'},companyId:2,suppliers:[source,primary],supplierCategories:['Прочее'],
  showForm:false,setShowForm:jest.fn(),editingItem:null,setEditingItem:jest.fn(),newSupplier:{},setNewSupplier:jest.fn(),
  saveSupplier:jest.fn(),deleteSupplier:jest.fn(),listSearch:'',setListSearch:jest.fn(),matchSearch:()=>true,
  setSupplierInviteForm:jest.fn(),setGeneratedInviteLink:jest.fn(),setShowSupplierInviteModal:jest.fn(),loadAll:jest.fn()});

test('only a director or deputy sees the supplier invite link', () => {
  const {rerender} = render(<SupplySuppliersPanel {...props()} user={{role:'кладовщик'}} />);
  expect(screen.queryByRole('button', {name: /Пригласить по ссылке/})).toBeNull();
  rerender(<SupplySuppliersPanel {...props()} user={{role:'прораб'}} />);
  expect(screen.queryByRole('button', {name: /Пригласить по ссылке/})).toBeNull();
  rerender(<SupplySuppliersPanel {...props()} user={{role:'директор'}} />);
  expect(screen.getByRole('button', {name: /Пригласить по ссылке/})).toBeTruthy();
});

test('merged catalog has one canonical row, both original document histories and a single total', () => {
  const invoices=[{id:41,supplierId:4,companyId:2,number:'OLD',date:'2026-10-01',totalWithVat:100},
    {id:42,supplierId:12,companyId:2,number:'NEW',date:'2026-10-02',totalWithVat:200},
    {id:43,supplierId:99,companyId:2,supplierName:'Основной',number:'UNRELATED',totalWithVat:500},
    {id:44,supplierId:4,companyId:3,number:'FOREIGN',totalWithVat:900}];
  const before=JSON.stringify(invoices);
  render(<SupplySuppliersPanel {...props()} suppliers={merged} invoices={invoices}/>);
  expect(screen.getByRole('button',{name:'Все · 1'})).toBeInTheDocument();
  expect(screen.getAllByRole('button',{name:'Редактировать поставщика'})).toHaveLength(1);
  expect(screen.getByText('300,00 ₽')).toBeInTheDocument();
  expect(screen.getByText('объединено карточек: 2')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.getByTestId('opened-supplier')).toHaveTextContent('12:2');
  expect(screen.getByText('Складская накладная · № OLD')).toBeInTheDocument();
  expect(screen.getByText('Складская накладная · № NEW')).toBeInTheDocument();
  expect(screen.queryByText(/№ UNRELATED|№ FOREIGN/)).not.toBeInTheDocument();
  expect(JSON.stringify(invoices)).toBe(before);
});

test('refresh after merge redirects an open source to canonical card and actions use canonical ID', () => {
  const p=props();
  const {rerender}=render(<SupplySuppliersPanel {...p}/>);
  fireEvent.click(screen.getByText('Из накладной'));
  expect(screen.getByTestId('opened-supplier')).toHaveTextContent('4:2');
  rerender(<SupplySuppliersPanel {...p} suppliers={merged}/>);
  expect(screen.getByTestId('opened-supplier')).toHaveTextContent('12:2');
  fireEvent.click(screen.getByRole('button',{name:'Редактировать поставщика'}));
  expect(p.setEditingItem.mock.calls[0][0].id).toBe(12);
  expect(p.setEditingItem.mock.calls[0][0].relationshipVersion).toBe(2);
});

test('company change closes merge review and opened card even when supplier ID is reused', () => {
  const p=props();
  const {rerender}=render(<SupplySuppliersPanel {...p} suppliers={[primary]}/>);
  fireEvent.click(screen.getByText('Основной'));
  fireEvent.click(screen.getByRole('button',{name:'Объединить'}));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  rerender(<SupplySuppliersPanel {...p} companyId={3} suppliers={[{...primary,companyId:3}]}/>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByTestId('opened-supplier')).not.toBeInTheDocument();
});

test('new company selection hides stale old-company catalog while refresh is pending', () => {
  const p=props();
  const {rerender}=render(<SupplySuppliersPanel {...p}/>);
  rerender(<SupplySuppliersPanel {...p} companyId={3}/>);
  expect(screen.queryByText('Основной')).not.toBeInTheDocument();
  expect(screen.queryByText('Из накладной')).not.toBeInTheDocument();
});

test('stale company-scoped link focus cannot open same supplier in the next company', () => {
  render(<SupplySuppliersPanel {...props()} companyId={3} suppliers={[{...primary,companyId:3}]}
    supplierLinkFocus={{supplierId:12,companyId:2}}/>);
  expect(screen.queryByTestId('opened-supplier')).not.toBeInTheDocument();
});

test('different original document IDs remain visible even when their printed fields agree', () => {
  const first={id:51,supplierId:4,companyId:2,invoiceNumber:'SAME',invoiceDate:'2026-11-09',supplierName:'Основной',amount:100};
  const second={...first,id:52,supplierId:12};
  render(<SupplySuppliersPanel {...props()} suppliers={merged} supplierInvoices={[first,second,{...first}]}/>);
  expect(screen.getByText('200,00 ₽')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.getAllByText('Счёт поставщика · № SAME')).toHaveLength(2);
});

test('late merge response after changing company cannot refresh or reopen the old catalog', async () => {
  const original=global.fetch;
  let resolve;
  const p=props();
  global.fetch=jest.fn(()=>new Promise(done=>{resolve=done;}));
  try {
    const {rerender}=render(<SupplySuppliersPanel {...p}/>);
    fireEvent.click(screen.getByText('Основной'));
    fireEvent.click(screen.getAllByRole('button',{name:'Объединить'})[1]);
    fireEvent.change(screen.getByRole('combobox',{name:'Карточка из накладной'}),{target:{value:'4'}});
    fireEvent.click(screen.getByRole('button',{name:'Проверить карточки'}));
    rerender(<SupplySuppliersPanel {...p} companyId={3} suppliers={[{...primary,companyId:3}]}/>);
    await act(async()=>resolve({ok:true,json:async()=>({targetId:12,sourceId:4,targetVersion:2,sourceVersion:1,reviewVersion:'old',documents:{}})}));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('opened-supplier')).not.toBeInTheDocument();
    expect(p.loadAll).not.toHaveBeenCalled();
  } finally {global.fetch=original;}
});

test.each(['прораб','кладовщик'])('%s does not see procurement money even with cached documents', role => {
  const invoices=[{id:42,supplierId:12,companyId:2,number:'TEST42',date:'2026-10-02',totalWithVat:60000}];
  const supplierInvoices=[{id:88,supplierId:12,companyId:2,invoiceNumber:'INV88',amount:60000,status:'Оплачен'}];
  render(<SupplySuppliersPanel {...props()} user={{role}} suppliers={[primary]} invoices={invoices} supplierInvoices={supplierInvoices}/>);
  fireEvent.click(screen.getByText('Основной'));
  expect(document.body).toHaveTextContent('TEST42');
  expect(document.body).not.toHaveTextContent(/60\s*000|Оплачен/);
});


const chain = {supplierId:12,companyId:2,offerId:31,requestId:21};
const bill = {id:63,...chain,invoiceNumber:'C-63',amount:1650,status:'На утверждении'};
const delivery = {id:93,...chain,materialName:'Кирпич',totalPrice:82.5,status:'В пути'};

test('registry total counts billed partial shipments once but preserves all document rows', () => {
  render(<SupplySuppliersPanel {...props()} suppliers={[primary]}
    supplierInvoices={[bill,{id:64,supplierId:12,companyId:2,amount:1000},{id:65,supplierId:12,companyId:2,amount:800}]}
    supplyDeliveries={[delivery,{...delivery,id:94,totalPrice:100}]} />);
  expect(screen.getByText('3 450,00 ₽')).toBeInTheDocument();
  expect(screen.queryByText('3 632,50 ₽')).not.toBeInTheDocument();
  expect(screen.getByText('Сумма документов:')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.getAllByText('Поставка · Кирпич')).toHaveLength(2);
});

test('different offers, missing identifiers and independent deliveries are not suppressed', () => {
  render(<SupplySuppliersPanel {...props()} suppliers={[primary]} supplierInvoices={[bill]}
    supplyDeliveries={[delivery,{...delivery,id:94,offerId:32,totalPrice:300},{...delivery,id:95,offerId:null,totalPrice:200},
      {...delivery,id:96,requestId:22,totalPrice:40},{...delivery,id:97,companyId:3,totalPrice:900}]} />);
  expect(screen.getByText('2 190,00 ₽')).toBeInTheDocument();
});

test('existing warehouse link keeps its priority and excludes only its linked delivery', () => {
  render(<SupplySuppliersPanel {...props()} suppliers={[primary]}
    supplierInvoices={[{...bill,warehouseInvoiceId:71}]}
    invoices={[{id:71,supplierId:12,companyId:2,totalWithVat:1650,supplyDeliveryId:93}]}
    supplyDeliveries={[delivery,{...delivery,id:94,offerId:32,totalPrice:100}]} />);
  expect(screen.getByText('1 750,00 ₽')).toBeInTheDocument();
});

test('uncertain partial coverage is not silently discarded and calls for review', () => {
  render(<SupplySuppliersPanel {...props()} suppliers={[primary]} supplierInvoices={[{...bill,amount:50}]} supplyDeliveries={[delivery]}/>);
  expect(screen.getByText('132,50 ₽')).toBeInTheDocument();
  expect(screen.getByText('Сумма до сверки:')).toBeInTheDocument();
  expect(screen.getByText('Связи требуют сверки')).toBeInTheDocument();
});

test('two active bills with the same chain are not assumed to cover shipment', () => {
  render(<SupplySuppliersPanel {...props()} suppliers={[primary]} supplierInvoices={[bill,{...bill,id:66,amount:100}]}
    supplyDeliveries={[delivery]} />);
  expect(screen.getByText('1 832,50 ₽')).toBeInTheDocument();
  expect(screen.getByText('Связи требуют сверки')).toBeInTheDocument();
});

test('an annulled invoice does not suppress a delivery', () => {
  render(<SupplySuppliersPanel {...props()} suppliers={[primary]} supplierInvoices={[{...bill,status:'Аннулирован'}]} supplyDeliveries={[delivery]}/>);
  expect(screen.getByText('1 732,50 ₽')).toBeInTheDocument();
});

const receipt = {id:71, companyId:2, number:'Н-81', totalWithVat:81, supplierName:'Основной'};
test.each([
  [{...receipt, settlementInvoiceId:63}, bill],
  [{...receipt, supplierInvoiceId:63}, bill],
  [receipt, {...bill, warehouseInvoiceId:71}],
])('показывает накладную по явной связи со счётом один раз без увеличения итога %#', (doc, linked) => {
  const docs=[{...doc,historySupplierId:12}, {...doc,historySupplierId:12}];
  const before=JSON.stringify(docs);
  render(<SupplySuppliersPanel {...props()} suppliers={[primary]} supplierInvoices={[linked]} invoices={docs}
    listSearch="Н-81" matchSearch={(query,...values)=>values.join(' ').includes(query)}/>);
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.getAllByText('Складская накладная · № Н-81')).toHaveLength(1);
  expect(screen.getByText('Накладные:')).toHaveTextContent(/^Накладные: 1$/);
  expect(screen.getByText('1 650,00 ₽')).toBeInTheDocument();
  expect(screen.getByText(/по счёту поставщика/)).toBeInTheDocument();
  expect(JSON.stringify(docs)).toBe(before);
});

test.each([
  ['одно имя',receipt,[bill]],
  ['совпала только заявка',{...receipt,supplyRequestId:21},[{...bill,warehouseInvoiceId:71}]],
  ['другая компания',{...receipt,companyId:3,historySupplierId:12,supplierInvoiceId:63},[bill]],
  ['счёт другой компании',{...receipt,settlementInvoiceId:63},[{...bill,companyId:3}]],
  ['нет компании',{...receipt,companyId:null,historySupplierId:12,supplierInvoiceId:63},[bill]],
  ['иной поставщик',{...receipt,supplierId:55,historySupplierId:12,supplierInvoiceId:63},[bill]],
  ['два счёта',{...receipt,supplierInvoiceId:63},[bill,{...bill,id:99,warehouseInvoiceId:71}]],
  ['расхождение ссылок',{...receipt,settlementInvoiceId:63,supplierInvoiceId:64},[bill]],
  ['нет счёта',{...receipt,supplierInvoiceId:88},[{...bill,warehouseInvoiceId:71}]],
])('нет связи с карточкой при неоднозначности — %s', (_, doc, bills) => {
  render(<SupplySuppliersPanel {...props()} suppliers={[primary]} supplierInvoices={bills} invoices={[doc]}/>);
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.queryByText(/Н-81/)).toBeNull();
  expect(screen.getByText('Накладные:')).toHaveTextContent(/^Накладные: 0$/);
});

test.each(['прораб','кладовщик'])('связь со счётом не открывает стоимость накладной для роли %s', role => {
  const physical = {id:71,companyId:2,number:'Н-81',supplierId:null,historySupplierId:12,
    items:[{name:'Кабель',unit:'м',quantity:3}]};
  render(<SupplySuppliersPanel {...props()} user={{role}} suppliers={[primary]} supplierInvoices={[]}
    invoices={[physical]} listSearch="Н-81" matchSearch={(query,...values)=>values.join(' ').includes(query)}/>);
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.getByText('Складская накладная · № Н-81')).toBeInTheDocument();
  expect(screen.getByText('Накладные:')).toHaveTextContent(/^Накладные: 1$/);
  expect(document.body).not.toHaveTextContent(/₽|На утверждении/);
});

test('две частичные накладные архивной карточки видны в основной, сумма счёта остаётся одна', () => {
  const first = {...receipt, settlementInvoiceId:63, historySupplierId:4};
  render(<SupplySuppliersPanel {...props()} suppliers={merged} supplierInvoices={[{...bill,supplierId:4}]}
    invoices={[first,{...first,id:72,number:'Н-82'},{...first,id:73,companyId:3,number:'ЧУЖАЯ'}]}/>);
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.getAllByText(/Складская накладная · № Н-8/)).toHaveLength(2);
  expect(screen.getByText('Накладные:')).toHaveTextContent(/^Накладные: 2$/);
  expect(screen.queryByText(/ЧУЖАЯ/)).toBeNull();
  expect(screen.getByText('1 650,00 ₽')).toBeInTheDocument();
});

test('неоднозначный повтор накладной или отсутствие подтверждения не устанавливает связь', () => {
  const first = {...receipt, historySupplierId:12};
  const second = {...first, historySupplierId:99};
  const {rerender} = render(<SupplySuppliersPanel {...props()} suppliers={[primary]} supplierInvoices={[bill]}
    invoices={[first,second]}/>);
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.queryByText(/Н-81/)).toBeNull();
  expect(screen.getByText('Накладные:')).toHaveTextContent(/^Накладные: 0$/);
  rerender(<SupplySuppliersPanel {...props()} suppliers={[primary]} supplierInvoices={[bill,{...bill,supplierId:99}]}
    invoices={[{...receipt,supplierInvoiceId:63}]}/>);
  expect(screen.queryByText(/Н-81/)).toBeNull();
  expect(screen.getByText('Накладные:')).toHaveTextContent(/^Накладные: 0$/);
});

test('счётчик учитывает и прямую, и связанную через счёт накладную без повторов', () => {
  const linked = {...receipt,historySupplierId:12};
  const direct = {...receipt,id:72,number:'Н-82',supplierId:12};
  render(<SupplySuppliersPanel {...props()} suppliers={[primary]} supplierInvoices={[bill]}
    invoices={[direct,linked,linked,direct]}/>);
  expect(screen.getByText('Накладные:')).toHaveTextContent(/^Накладные: 2$/);
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.getAllByText(/Складская накладная · № Н-8/)).toHaveLength(2);
  expect(screen.getByText('1 731,00 ₽')).toBeInTheDocument();
});
