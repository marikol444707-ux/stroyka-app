import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AccountingIncomingDocumentsPanel, { invoiceGroups } from './AccountingIncomingDocumentsPanel';

const colors = {
  text: '#fff', textSec: '#bbb', textMuted: '#888', bg: '#111', bgAlt: '#181818', card: '#222',
  border: '#444', accent: '#f70', accentLight: '#321', accentBorder: '#f70', warning: '#fb0',
  warningLight: '#321', warningBorder: '#a70', success: '#0c8', successLight: '#123', successBorder: '#087',
  danger: '#f66', dangerLight: '#311', dangerBorder: '#933', info: '#59f', infoLight: '#123', infoBorder: '#357',
};

afterEach(() => jest.restoreAllMocks());

const renderPanel = (overrides = {}) => render(
  <AccountingIncomingDocumentsPanel
    C={colors}
    card={{}}
    btnO={{}}
    btnG={{}}
    btnB={{}}
    btnR={{}}
    btnGr={{}}
    inp={{}}
    invoices={[{
      id: 14555,
      number: '14555',
      date: '2026-08-10',
      supplierName: 'ООО "Старт-Строй"',
      supplierId: null,
      project: 'Кисловодск Лицей 4',
      location: 'Кисловодск Лицей 4',
      accountingStatus: 'Нужно уточнение',
      photos: ['/uploads/invoice-14555.jpg'],
      totalWithVat: 94380,
      items: [{name: 'Штукатурка', quantity: 1, unit: 'шт', price: 94380}],
    }]}
    supplierInvoices={[{
      id: 111,
      warehouseInvoiceId: 14555,
      invoiceNumber: '14555',
      supplierName: 'ООО "Старт-Строй"',
      supplierId: null,
      projectName: 'Кисловодск Лицей 4',
      amount: 94380,
    }]}
    suppliers={[]}
    warehouseInvoiceEstimateControl={() => []}
    fileSrc={value => value}
    uploadPhoto={jest.fn()}
    refreshData={jest.fn()}
    {...overrides}
  />,
);

test.each([
  ['На проверке', 0, 'К оплате'],
  ['Нужно уточнение', 0, 'К оплате'],
  ['К оплате', 0, 'Зафиксировать оплату'],
  ['Частично оплачена', 25, 'Зафиксировать оплату'],
])('без фото показана причина блокировки и нет запроса оплаты — %s', async (accountingStatus, paidAmount, name)=>{
  const previous=process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
  const original=global.fetch;
  process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED='false';
  global.fetch=jest.fn();
  try {
    const invoice={id:52,companyId:2,supplierId:4,number:'Т-52',accountingStatus,paidAmount,totalWithVat:100,photos:[' ']};
    renderPanel({invoices:[invoice],supplierInvoices:[]});
    const button=await screen.findByRole('button',{name});
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/фото накладной.*Добавить фото/);
    expect(screen.getByText('Добавить фото')).toBeVisible();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button',{name:'Открыть'}));
    expect(screen.getAllByText(/Перед оплатой прикрепите фото накладной/)).toHaveLength(1);
    expect(screen.getByRole('button',{name})).toBeDisabled();
    expect(global.fetch).not.toHaveBeenCalled();
  } finally {
    global.fetch=original;
    if(previous===undefined) delete process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
    else process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED=previous;
  }
});

test('a missing supplier keeps the payment action enabled for automatic resolution', async () => {
  renderPanel();

  expect(await screen.findByRole('button', {name: 'К оплате'})).toBeEnabled();
  expect(screen.queryByText(/Перед оплатой прикрепите фото накладной/)).not.toBeInTheDocument();
});

test('main warehouse invoice photo stays company-scoped even when a same-named project is listed', async () => {
  const uploadPhoto = jest.fn().mockResolvedValue('/tenant-files/41/content');
  const {container} = renderPanel({
    uploadPhoto,
    projects: [{id: 77, companyId: 2, name: 'Основной склад'}],
    invoices: [{
      id: 337,
      companyId: 2,
      number: 'UPD-YUG-337',
      date: '2026-12-30',
      supplierId: 4,
      supplierName: 'Поставщик',
      warehouseTarget: 'main',
      location: 'Основной склад',
      accountingStatus: 'Нет фото',
      photos: [],
      totalWithVat: 100,
      items: [{name: 'Материал', quantity: 1, unit: 'шт', price: 100}],
    }],
    supplierInvoices: [],
  });

  fireEvent.change(container.querySelector('input[type="file"]'), {
    target: {files: [new File(['photo'], 'upd.jpg', {type: 'image/jpeg'})]},
  });

  await waitFor(() => expect(uploadPhoto).toHaveBeenCalledWith(
    expect.any(File),
    {context: 'warehouse-invoices', projectScoped: false},
  ));
});

test('an uploaded invoice with a linked supplier bill hides recovery controls by default', async () => {
  renderPanel();

  fireEvent.click(await screen.findByRole('button', {name: 'Открыть'}));

  expect(await screen.findByText(/Счёт № 14555/)).toBeInTheDocument();
  expect(screen.queryByText('Поставщик не определен')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', {name: 'Связать поставщика'})).not.toBeInTheDocument();
  expect(screen.queryByRole('button', {name: 'Подтянуть распознанное'})).not.toBeInTheDocument();
  expect(screen.queryByText('Добавить фото')).not.toBeInTheDocument();
});

test('an opened invoice replaces its compact card instead of rendering twice', async () => {
  renderPanel();
  expect(await screen.findByText(/№ 14555 · 10\.08\.2026/)).toBeVisible();

  fireEvent.click(await screen.findByRole('button', {name: 'Открыть'}));

  expect(await screen.findByRole('button', {name: 'Свернуть'})).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryAllByRole('button', {name: 'Открыть'})).toHaveLength(0);
  expect(screen.getAllByText('ООО "Старт-Строй" · 10.08.2026 · Кисловодск Лицей 4')).toHaveLength(1);
});

test('an unreadable document opens only compact recovery actions', async () => {
  global.fetch = jest.fn().mockResolvedValue({ok: false});
  renderPanel({supplierInvoices: []});

  fireEvent.click(await screen.findByRole('button', {name: 'К оплате'}));

  expect(await screen.findByText('Не удалось прочитать документ')).toBeInTheDocument();
  expect(screen.getByText('Не удалось открыть файл накладной или связанного счёта')).toBeInTheDocument();
  expect(screen.getByRole('combobox', {name:'Выберите поставщика'})).toBeInTheDocument();
  expect(screen.getByText('Заменить фото')).toBeInTheDocument();
  expect(screen.queryByText('Распознавание документа')).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});

test('manual supplier recovery completes the original payment-ready action', async () => {
  jest.spyOn(window, 'alert').mockImplementation(() => {});
  global.fetch = jest.fn().mockResolvedValueOnce({ok: false, json: async () => ({})});
  renderPanel({suppliers: [{id: 77, name: 'ООО «Старт-Строй»', inn: '2632001234'}]});

  fireEvent.click(await screen.findByRole('button', {name: 'К оплате'}));
  fireEvent.change(await screen.findByRole('combobox', {name:'Выберите поставщика'}), {target: {value: '77'}});
  global.fetch.mockResolvedValueOnce({ok: true, json: async () => ({ok: true})});
  fireEvent.click(screen.getByRole('button', {name: 'Связать поставщика'}));

  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual(expect.objectContaining({
    accountingStatus: 'К оплате',
    supplierId: 77,
    supplierInvoiceId: 111,
  }));
  expect(await screen.findByRole('button', {name: 'Открыть'})).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('button', {name: 'Свернуть'})).not.toBeInTheDocument();
});

test('a linked supplier bill resolves the supplier on the server without reopening an old file', async () => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ok: true, supplierId: 77, supplierCreated: true}),
  });
  renderPanel();

  fireEvent.click(await screen.findByRole('button', {name: 'К оплате'}));

  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  const [url, request] = global.fetch.mock.calls[0];
  expect(url).toContain('/warehouse-invoices/14555/accounting');
  expect(JSON.parse(request.body)).toEqual(expect.objectContaining({
    accountingStatus: 'К оплате',
    supplierInvoiceId: 111,
    resolveLinkedSupplier: true,
  }));
  expect(global.fetch.mock.calls.map(([calledUrl]) => calledUrl)).not.toContain('/uploads/invoice-14555.jpg');
  expect(screen.queryByText('Не удалось прочитать документ')).not.toBeInTheDocument();
  expect(await screen.findByRole('button', {name: 'Открыть'})).toHaveAttribute('aria-expanded', 'false');
});

test('supplier resolution shows immediate progress while document recognition is pending', async () => {
  global.fetch = jest.fn(() => new Promise(() => {}));
  renderPanel();

  fireEvent.click(await screen.findByRole('button', {name: 'К оплате'}));

  const pendingButtons = await screen.findAllByRole('button', {name: 'Определяем поставщика…'});
  expect(pendingButtons.length).toBeGreaterThan(0);
  pendingButtons.forEach(button => expect(button).toBeDisabled());
  expect(screen.getByRole('status')).toHaveTextContent('Читаем связанный счёт и определяем поставщика');
});

test('payment action resolves a new supplier from the attached invoice in one flow', async () => {
  const responses = [
    {ok: true, blob: async () => new Blob(['invoice'], {type: 'image/jpeg'})},
    {ok: true, json: async () => ({
      ok: true,
      data: {
        supplierName: 'ООО "Старт-Строй"',
        supplierInn: '2632001234',
        supplierKpp: '263201001',
        supplierOgrn: '1022600001234',
      },
    })},
    {ok: true, json: async () => ({ok: true, supplierId: 77, supplierCreated: true})},
  ];
  global.fetch = jest.fn(async () => responses.shift());
  renderPanel({supplierInvoices: []});

  fireEvent.click(await screen.findByRole('button', {name: 'К оплате'}));

  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(3));
  expect(global.fetch.mock.calls[1][0]).toContain('/scan-invoice');
  const updateRequest = global.fetch.mock.calls[2][1];
  expect(JSON.parse(updateRequest.body)).toEqual(expect.objectContaining({
    accountingStatus: 'К оплате',
    supplierRequisites: expect.objectContaining({
      name: 'ООО "Старт-Строй"',
      inn: '2632001234',
      kpp: '263201001',
      ogrn: '1022600001234',
    }),
  }));
});

test('payment action links the one existing supplier with the exact document name without rescanning', async () => {
  global.fetch = jest.fn().mockResolvedValue({ok: true, json: async () => ({ok: true})});
  renderPanel({
    suppliers: [{id: 77, name: 'ООО «Старт-Строй»'}],
  });

  fireEvent.click(await screen.findByRole('button', {name: 'К оплате'}));

  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
  const [url, request] = global.fetch.mock.calls[0];
  expect(url).toContain('/warehouse-invoices/14555/accounting');
  expect(JSON.parse(request.body)).toEqual(expect.objectContaining({
    accountingStatus: 'К оплате',
    supplierId: 77,
    supplierInvoiceId: 111,
  }));
});

test('payment action reads a warehouse document when no supplier bill is linked', async () => {
  const responses = [
    {ok: true, blob: async () => new Blob(['supplier invoice'], {type: 'application/pdf'})},
    {ok: true, json: async () => ({
      ok: true,
      data: {
        supplierName: 'ООО "Старт-Строй"',
        supplierInn: '2632001234',
        supplierKpp: '263201001',
        supplierOgrn: '1022600001234',
      },
    })},
    {ok: true, json: async () => ({ok: true, supplierId: 77, supplierCreated: true})},
  ];
  global.fetch = jest.fn(async () => responses.shift());
  renderPanel({
    supplierInvoices: [],
  });

  fireEvent.click(await screen.findByRole('button', {name: 'К оплате'}));

  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(3));
  expect(global.fetch.mock.calls[0][0]).toBe('/uploads/invoice-14555.jpg');
  expect(global.fetch.mock.calls[1][0]).toContain('/scan-invoice');
  expect(screen.queryByText('Поставщик не определен')).not.toBeInTheDocument();
});

test('activated ledger replaces the legacy payment action in accounting', () => {
  const previous = process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
  process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED = 'true';
  try {
    renderPanel({companyContext:{mode:'company',selectedCompanyId:2},user:{id:7},
      invoices:[{id:42,companyId:2,supplierId:3,supplierName:'Тест',project:'Объект',
        accountingStatus:'К оплате',photos:['/test.jpg'],totalWithVat:100,paidAmount:0,
        items:[{name:'Материал',quantity:1,unit:'шт',price:100}]}],supplierInvoices:[]});
    fireEvent.click(screen.getByRole('button',{name:/К оплате/}));
    expect(screen.queryByRole('button',{name:'Оплатить'})).not.toBeInTheDocument();
    expect(screen.getByRole('button',{name:'Оплата и история'})).toBeEnabled();
  } finally {
    if(previous===undefined) delete process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
    else process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED=previous;
  }
});

test('legacy accounting fallback requires confirmation of an already completed bank transfer', () => {
  const previous = process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
  process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED = 'false';
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  const prompt = jest.spyOn(window, 'prompt').mockReturnValue('100');
  global.fetch = jest.fn();
  try {
    renderPanel({
      companyContext: {mode: 'company', selectedCompanyId: 2}, user: {id: 7},
      invoices: [{id: 42, companyId: 2, supplierId: 3, supplierName: 'Тест', project: 'Объект',
        accountingStatus: 'К оплате', photos: ['/test.jpg'], totalWithVat: 100, paidAmount: 0,
        items: [{name: 'Материал', quantity: 1, unit: 'шт', price: 100}]}],
      supplierInvoices: [],
    });
    fireEvent.click(screen.getByRole('button', {name: 'Зафиксировать оплату'}));
    expect(confirm).toHaveBeenCalledWith('Деньги уже перечислены поставщику через банк? Программа только зафиксирует выполненную оплату.');
    expect(prompt).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  } finally {
    if (previous === undefined) delete process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED;
    else process.env.REACT_APP_SUPPLIER_PAYMENTS_ENABLED = previous;
  }
});

test('archived invoices stay available, never inferred from an ambiguous site name', () => {
 const projects = [{id:1,companyId:5,name:'А',archived:true},{id:2,companyId:5,name:'А'}];
 const bills = [{id:3,companyId:5,projectId:1},{id:4,companyId:5,projectId:2},
   {id:5,companyId:5,project:'А'},{id:6,companyId:6,projectId:1}];
 const groups = invoiceGroups(bills,projects);
 expect(groups.get('active').invoices).toEqual(bills.slice(1));
 expect(groups.get('unassigned').invoices).toEqual(bills.slice(2));
 expect(groups.get('project-1').invoices).toEqual(bills.slice(0,1));
});

jest.mock('../utils/actionDialogs', () => ({
  ...jest.requireActual('../utils/actionDialogs'),
  confirmAction: (...args) => global.confirm(...args),
  askText: (...args) => global.prompt(...args),
}));

test.each(['директор','бухгалтер'])('приходный ордер для принятого и оплаченного поступления доступен %s',async role=>{
  const showPreview=jest.fn();
  const snapshot={companyId:5,invoiceId:14555,name:'Покупатель',inn:'1234567890',okpo:'00123456'};
  global.fetch=jest.fn()
    .mockResolvedValueOnce({ok:true,json:async()=>({snapshot:null,proposal:null})})
    .mockResolvedValueOnce({ok:true,json:async()=>({snapshot:null,proposal:snapshot})})
    .mockResolvedValueOnce({ok:true,json:async()=>({snapshot,proposal:null})});
  renderPanel({showPreview,companyContext:{mode:'company',selectedCompanyId:5,selectedCompany:{companyId:5,company_id:5,role}},
    supplierInvoices:[],invoices:[{id:14555,companyId:5,number:'П-1',date:'2026-12-01',
      status:'Оплачена',accountingStatus:'Оплачена',accountingRequired:true,project:'Объект А',location:'Объект А',
      items:[{invoiceLineIndex:0,name:'Краска',unit:'кг',quantity:1,price:100,lineTotal:100}],
      supplierName:'Поставщик',totalWithVat:100,totalBase:100,totalVat:0,vat:'Без НДС'}]});
  fireEvent.click(await screen.findByRole('button',{name:'Приходный ордер М-4'}));
  await waitFor(()=>expect(showPreview).toHaveBeenCalledTimes(1));
  expect(showPreview.mock.calls[0][0]).toContain('ПРИХОДНЫЙ ОРДЕР');
  expect(showPreview.mock.calls[0][0]).toContain('реквизиты М-4 не закреплены');
  fireEvent.click(screen.getByRole('button',{name:'Проверить реквизиты М-4'}));
  fireEvent.click(await screen.findByRole('button',{name:'Закрепить и открыть М-4'}));
  await waitFor(()=>expect(showPreview).toHaveBeenCalledTimes(2));
  const [html, title] = showPreview.mock.calls[1];
  expect(title).toBe('Приходный ордер М-4');
  expect(html).toContain('ПРИХОДНЫЙ ОРДЕР');
  expect(html).toContain('Реквизиты М-4 закреплены');
  expect(html).toContain('Краска');
  expect(html).toContain('Организация — Покупатель');
  expect(html).toContain('00123456');
});

test('непринятый товар не получает приходный ордер в бухгалтерии',()=>{
  renderPanel({showPreview:jest.fn(),companyContext:{mode:'company',selectedCompanyId:5,selectedCompany:{companyId:5,company_id:5,role:'бухгалтер'}},
    supplierInvoices:[],invoices:[{id:14555,companyId:5,status:'К оплате',receiptAccepted:false,
      accountingStatus:'К оплате',items:[{invoiceLineIndex:0,name:'Краска',unit:'кг',quantity:1}]}]});
  expect(screen.getByRole('button',{name:'Приходный ордер М-4'})).toBeDisabled();
  expect(screen.getByText('Нет подтверждённого прихода на склад.')).toBeVisible();
});

test.each([
  {mode:'company',selectedCompanyId:5,selectedCompany:{companyId:5,role:'прораб'}},
  {mode:'company',selectedCompanyId:6,selectedCompany:{companyId:6,role:'бухгалтер'}},
])('unauthorized context does not get the M-4 action or availability details (%j)', companyContext => {
  const invoice={id:14555,companyId:5,status:'К оплате',receiptAccepted:false,
    accountingStatus:'К оплате',items:[{invoiceLineIndex:0,name:'Краска',unit:'кг',quantity:1}]};
  renderPanel({showPreview:jest.fn(),companyContext,supplierInvoices:[],invoices:[invoice]});
  expect(screen.queryByRole('button',{name:'Приходный ордер М-4'})).not.toBeInTheDocument();
  expect(screen.queryByText('Нет подтверждённого прихода на склад.')).not.toBeInTheDocument();
});
