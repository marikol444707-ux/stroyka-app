import { createWarehouseCrudActions } from './warehouseCrudActions';

const createActions = overrides => createWarehouseCrudActions({
  API: '/api',
  editingItem: null,
  newTool: {name: 'Штукатурная станция', inventoryNumber: '', cost: '1000', status: 'На складе', location: 'Основной склад', project: '', masterId: '', masterName: '', issueType: '', notes: ''},
  refreshData: jest.fn(),
  setEditingItem: jest.fn(),
  setNewTool: jest.fn(),
  setShowForm: jest.fn(),
  ...overrides,
});

beforeEach(() => {
  global.alert = jest.fn();
});

test('saveTool keeps the form open and explains a failed API response', async () => {
  global.fetch = jest.fn(async () => ({ok: false, json: async () => ({detail: 'Нет выбранной компании'})}));
  const refreshData = jest.fn();
  const setShowForm = jest.fn();
  const setNewTool = jest.fn();
  const actions = createActions({refreshData, setShowForm, setNewTool});

  const saved = await actions.saveTool();

  expect(saved).toBe(false);
  expect(setNewTool.mock.calls[0][0]({name: 'Штукатурная станция'})).toEqual(expect.objectContaining({
    name: 'Штукатурная станция',
    saveError: 'Нет выбранной компании',
  }));
  expect(global.alert).not.toHaveBeenCalled();
  expect(refreshData).not.toHaveBeenCalled();
  expect(setShowForm).not.toHaveBeenCalledWith(false);
});

test('saveTool refreshes the warehouse after a successful save', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({id: 4})}));
  const refreshData = jest.fn();
  const actions = createActions({refreshData});

  const saved = await actions.saveTool();

  expect(saved).toBe(true);
  expect(refreshData).toHaveBeenCalledWith('warehouse');
});

test('applyWarehouseMovement reports positions that need estimate review', async () => {
  global.fetch = jest
    .fn()
    .mockResolvedValueOnce({ok: true, json: async () => ({estimateControl: {needsReview: true}, estimateReviewTaskId: 81})})
    .mockResolvedValueOnce({ok: true, json: async () => ({estimateControl: {needsReview: false}})});
  const notify = jest.fn();
  const refreshData = jest.fn();
  const setNewMovement = jest.fn();
  const actions = createActions({
    newMovement: {
      fromLocation: 'Основной склад',
      toLocation: 'Объект 1',
      notes: 'Согласовано с заказчиком',
      selectedMaterials: [
        {name: 'Грунтовка', quantity: 5, unit: 'кг', workPackage: 'Отделка'},
        {name: 'Кабель', quantity: 20, unit: 'м', workPackage: 'Электрика'},
      ],
    },
    notify,
    refreshData,
    setNewMovement,
    user: {name: 'Кладовщик'},
  });

  const result = await actions.applyWarehouseMovement();

  expect(result).toEqual({
    success: true,
    moved: 2,
    movements: [
      {estimateControl: {needsReview: true}, estimateReviewTaskId: 81},
      {estimateControl: {needsReview: false}},
    ],
  });
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenCalledWith('Перемещение выполнено · требуют сметного разбора: 1 · задачи созданы: 1', 'ai');
  expect(refreshData).toHaveBeenCalled();
  expect(setNewMovement).toHaveBeenCalled();
});

test('applyWarehouseMovement keeps only unprocessed rows after a partial server failure', async () => {
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ok: true, json: async () => ({})})
    .mockResolvedValueOnce({ok: false, json: async () => ({detail: 'Недостаточный остаток'})});
  const refreshData = jest.fn();
  const setNewMovement = jest.fn();
  const draft = {
    fromLocation: 'Основной склад', toLocation: 'Объект 1', notes: '',
    selectedMaterials: [
      {name: 'Кабель', quantity: 20, unit: 'м'},
      {name: 'Краска', quantity: 5, unit: 'л'},
      {name: 'Грунт', quantity: 2, unit: 'кг'},
    ],
  };
  const actions = createActions({newMovement:draft, notify:jest.fn(), refreshData, setNewMovement, user:{name:'Кладовщик'}});

  const result = await actions.applyWarehouseMovement();

  expect(result).toEqual({success:false});
  expect(refreshData).toHaveBeenCalledTimes(1);
  expect(setNewMovement).toHaveBeenCalledWith(expect.objectContaining({
    selectedMaterials: [
      expect.objectContaining({name: 'Краска', quantity: 5, unit: 'л', requestId: expect.any(String)}),
      expect.objectContaining({name: 'Грунт', quantity: 2, unit: 'кг', requestId: expect.any(String)}),
    ],
    saveError: expect.stringContaining('Перемещено позиций: 1'),
    date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
  }));
  expect(global.alert).not.toHaveBeenCalled();
});

test('applyWarehouseMovement keeps the original date and requestId after a lost response', async () => {
  const posts = [];
  global.fetch = jest.fn(async (_url, options) => {
    posts.push(JSON.parse(options.body));
    throw new Error('Failed to fetch');
  });
  const setNewMovement = jest.fn();
  const draft = {
    fromLocation: 'Основной склад', toLocation: 'Объект 1', notes: '',
    selectedMaterials: [{name: 'Кабель', quantity: 20, unit: 'м'}],
  };
  const first = createWarehouseCrudActions({
    API: '/api', editingItem: null, refreshData: jest.fn(), setEditingItem: jest.fn(),
    setNewTool: jest.fn(), setShowForm: jest.fn(), newMovement: draft, notify: jest.fn(),
    setNewMovement, user: {name: 'Кладовщик'},
  });

  await first.applyWarehouseMovement();
  const retained = setNewMovement.mock.calls.map(call => call[0]).filter(value => value?.date && value?.selectedMaterials?.[0]?.requestId).pop();
  expect(retained.date).toBe(posts[0].date);
  expect(retained.selectedMaterials[0].requestId).toBe(posts[0].requestId);

  const retry = createWarehouseCrudActions({
    API: '/api', editingItem: null, refreshData: jest.fn(), setEditingItem: jest.fn(),
    setNewTool: jest.fn(), setShowForm: jest.fn(), newMovement: retained, notify: jest.fn(),
    setNewMovement: jest.fn(), user: {name: 'Кладовщик'},
  });
  global.fetch = jest.fn(async (_url, options) => {
    posts.push(JSON.parse(options.body));
    return {ok: true, json: async () => ({id: 17})};
  });
  await retry.applyWarehouseMovement();
  expect(posts[1]).toMatchObject({requestId: posts[0].requestId, date: posts[0].date});
});

test('applyWarehouseMovement sends a stable requestId and does not trust a client responsible name', async () => {
  const posts = [];
  global.fetch = jest.fn(async (_url, options) => {
    posts.push(JSON.parse(options.body));
    return {ok: true, json: async () => ({id: 17, createdBy: 'Кладовщик'})};
  });
  const draft = {
    fromLocation: 'Основной склад', toLocation: 'Объект 1', notes: 'На объект',
    selectedMaterials: [{name: 'Кабель', quantity: 20, unit: 'м', requestId: '11111111-1111-4111-8111-111111111111'}],
  };
  const actions = createActions({
    newMovement: draft, notify: jest.fn(), refreshData: jest.fn(), setNewMovement: jest.fn(),
    user: {name: 'Кладовщик'},
  });

  await actions.applyWarehouseMovement();
  await actions.applyWarehouseMovement();

  expect(posts).toHaveLength(2);
  expect(posts[0].requestId).toBe('11111111-1111-4111-8111-111111111111');
  expect(posts[1].requestId).toBe(posts[0].requestId);
  expect(posts[0]).not.toHaveProperty('createdBy');
});

test('applyWarehouseMovement reports a rejected operation and keeps the draft', async () => {
  global.fetch = jest.fn(async () => ({
    ok: false,
    status: 409,
    json: async () => ({detail: 'Используйте распределение конкретной партии'}),
  }));
  const refreshData = jest.fn();
  const setNewMovement = jest.fn();
  const actions = createActions({
    newMovement: {
      fromLocation: 'Основной склад',
      toLocation: 'Объект 1',
      notes: '',
      selectedMaterials: [{name: 'Кабель', quantity: 20, unit: 'м'}],
    },
    notify: jest.fn(),
    refreshData,
    setNewMovement,
    user: {name: 'Кладовщик'},
  });

  const result = await actions.applyWarehouseMovement();

  expect(result).toEqual({success: false});
  expect(setNewMovement).toHaveBeenCalledWith(expect.objectContaining({
    saveError: 'Используйте распределение конкретной партии',
    date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    selectedMaterials: [expect.objectContaining({name: 'Кабель', requestId: expect.any(String)})],
  }));
  expect(global.alert).not.toHaveBeenCalled();
  expect(refreshData).not.toHaveBeenCalled();
});

test('saveInvoiceNew preserves OCR supplier identity for automatic accounting linkage', async () => {
  const supplierIdentityError = 'Для новой карточки поставщика укажите ИНН (10 или 12 цифр) либо ОГРН/ОГРНИП (13 или 15 цифр)';
  global.fetch = jest.fn(async url => {
    if (url === '/api/suppliers') {
      return {ok: false, status: 422, json: async () => ({detail: supplierIdentityError})};
    }
    if (url === '/api/warehouse-invoices') {
      return {ok: true, status: 200, json: async () => ({id: 14555, accountingStatus: 'Нужно уточнение'})};
    }
    throw new Error('Unexpected request: ' + url);
  });
  const refreshData = jest.fn();
  const setNewInvoice = jest.fn();
  const setShowForm = jest.fn();
  const actions = createActions({
    addActivity: jest.fn(),
    calcVat: total => ({base: total / 1.22, vat: total - total / 1.22, total}),
    createInvoiceControlReviewTasksForInvoice: jest.fn(async () => 0),
    getProjectWorkPackageOptions: jest.fn(() => []),
    newInvoice: {
      number: '14555',
      date: '2026-08-13',
      supplierId: '',
      supplier: 'ООО "Старт-Строй"',
      newSupplierName: 'ООО "Старт-Строй"',
      supplierInn: '2632001234',
      supplierKpp: '263201001',
      supplierOgrn: '1022600001234',
      isNewSupplier: true,
      acceptedBy: 'Прораб',
      location: 'Кисловодск Лицей 4',
      project: 'Кисловодск Лицей 4',
      warehouseTarget: 'object',
      inventoryOnly: false,
      selectedAction: 'receive_to_warehouse',
      sourceType: 'scan_project_invoice',
      vat: 'С НДС 22%',
      totalBase: 77360.66,
      totalVat: 17019.34,
      totalWithVat: 94380,
      photos: ['/uploads/invoice-14555.jpg'],
      photoUrls: ['/uploads/invoice-14555.jpg'],
      pagesCount: 1,
      items: [{
        name: 'Штукатурка КНАУФ МП-75 30КГ',
        quantity: '270',
        unit: 'шт',
        price: '336',
        lineTotal: '90720',
        workPackage: 'Отделка',
      }],
    },
    notify: jest.fn(),
    refreshData,
    setNewInvoice,
    setShowForm,
    suppliers: [],
    user: {name: 'Прораб'},
  });

  const saved = await actions.saveInvoiceNew();

  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [url, request] = global.fetch.mock.calls[0];
  expect(url).toBe('/api/warehouse-invoices');
  expect(JSON.parse(request.body)).toEqual(expect.objectContaining({
    number: '14555',
    supplierId: null,
    supplierName: 'ООО "Старт-Строй"',
    supplierInn: '2632001234',
    supplierKpp: '263201001',
    supplierOgrn: '1022600001234',
    sourceType: 'scan_project_invoice',
    syncSupplierInvoice: true,
  }));
  expect(saved).toBe(true);
  expect(global.alert).not.toHaveBeenCalledWith(supplierIdentityError);
  expect(refreshData).toHaveBeenCalled();
  expect(setNewInvoice).toHaveBeenCalled();
  expect(setShowForm).toHaveBeenCalledWith(false);
});

test('saveInvoiceNew cancels a duplicate upload and shows the server explanation', async () => {
  const duplicateMessage = 'Эта накладная уже есть в базе. Повторная загрузка отменена.';
  global.fetch = jest.fn(async () => ({
    ok: false,
    status: 409,
    json: async () => ({detail: duplicateMessage}),
  }));
  const notify = jest.fn();
  const addActivity = jest.fn();
  const refreshData = jest.fn();
  const setNewInvoice = jest.fn();
  const setShowForm = jest.fn();
  const actions = createActions({
    addActivity,
    calcVat: total => ({base: total, vat: 0, total}),
    createInvoiceControlReviewTasksForInvoice: jest.fn(async () => 0),
    getProjectWorkPackageOptions: jest.fn(() => []),
    newInvoice: {
      number: '№ 14555',
      date: '2026-08-10',
      supplierId: '77',
      acceptedBy: 'Прораб',
      location: 'Объект 2',
      project: 'Объект 2',
      warehouseTarget: 'object',
      sourceType: 'scan_project_invoice',
      vat: 'Без НДС',
      totalBase: 94380,
      totalVat: 0,
      totalWithVat: 94380,
      items: [{name: 'Штукатурка', quantity: 270, unit: 'шт', price: 349.56, lineTotal: 94380}],
    },
    notify,
    refreshData,
    setNewInvoice,
    setShowForm,
    suppliers: [{id: 77, name: 'ООО Поставка'}],
    user: {name: 'Прораб'},
  });

  const saved = await actions.saveInvoiceNew();

  expect(saved).toBe(false);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(setNewInvoice).toHaveBeenCalledWith(expect.any(Function));
  expect(setNewInvoice.mock.calls[0][0]({})).toEqual(expect.objectContaining({ saveError: duplicateMessage }));
  expect(notify).not.toHaveBeenCalled();
  expect(addActivity).not.toHaveBeenCalled();
  expect(refreshData).not.toHaveBeenCalled();
  expect(setShowForm).not.toHaveBeenCalledWith(false);
});

test('saveInvoiceNew does not link a name-only OCR supplier to a colliding normalized supplier card', async () => {
  global.fetch = jest.fn(async url => {
    if (url === '/api/warehouse-invoices') {
      return {ok: true, status: 200, json: async () => ({id: 14556, accountingStatus: 'Нужно уточнение'})};
    }
    throw new Error('Unexpected request: ' + url);
  });
  const actions = createActions({
    addActivity: jest.fn(),
    calcVat: total => ({base: total, vat: 0, total}),
    createInvoiceControlReviewTasksForInvoice: jest.fn(async () => 0),
    getProjectWorkPackageOptions: jest.fn(() => []),
    newInvoice: {
      number: '14556',
      date: '2026-08-13',
      supplierId: '',
      supplier: 'ООО "Старт-Строй"',
      newSupplierName: 'ООО "Старт-Строй"',
      isNewSupplier: true,
      acceptedBy: 'Прораб',
      location: 'Кисловодск Лицей 4',
      project: 'Кисловодск Лицей 4',
      warehouseTarget: 'object',
      inventoryOnly: false,
      selectedAction: 'receive_to_warehouse',
      sourceType: 'scan_project_invoice',
      vat: 'Без НДС',
      totalBase: 1000,
      totalVat: 0,
      totalWithVat: 1000,
      photos: ['/uploads/invoice-14556.jpg'],
      photoUrls: ['/uploads/invoice-14556.jpg'],
      pagesCount: 1,
      items: [{name: 'Штукатурка', quantity: '10', unit: 'шт', price: '100', lineTotal: '1000'}],
    },
    notify: jest.fn(),
    refreshData: jest.fn(),
    setNewInvoice: jest.fn(),
    setShowForm: jest.fn(),
    suppliers: [{id: 77, name: 'ИП Старт-Строй'}],
    user: {name: 'Прораб'},
  });

  const saved = await actions.saveInvoiceNew();

  expect(saved).toBe(true);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [url, request] = global.fetch.mock.calls[0];
  expect(url).toBe('/api/warehouse-invoices');
  expect(JSON.parse(request.body)).toEqual(expect.objectContaining({
    supplierId: null,
    supplierName: 'ООО "Старт-Строй"',
  }));
});

test('saveInvoiceNew keeps an explicitly selected supplier card', async () => {
  global.fetch = jest.fn(async url => {
    if (url === '/api/warehouse-invoices') {
      return {ok: true, status: 200, json: async () => ({id: 14557})};
    }
    throw new Error('Unexpected request: ' + url);
  });
  const actions = createActions({
    addActivity: jest.fn(),
    calcVat: total => ({base: total, vat: 0, total}),
    createInvoiceControlReviewTasksForInvoice: jest.fn(async () => 0),
    getProjectWorkPackageOptions: jest.fn(() => []),
    newInvoice: {
      number: '14557',
      date: '2026-08-13',
      supplierId: '77',
      supplier: '',
      newSupplierName: '',
      isNewSupplier: false,
      acceptedBy: 'Прораб',
      location: 'Кисловодск Лицей 4',
      project: 'Кисловодск Лицей 4',
      warehouseTarget: 'object',
      inventoryOnly: false,
      selectedAction: 'receive_to_warehouse',
      sourceType: 'manual_project_invoice',
      photos: ['/tenant-files/9/content'],
      vat: 'Без НДС',
      totalBase: 1000,
      totalVat: 0,
      totalWithVat: 1000,
      items: [{name: 'Штукатурка', quantity: '10', unit: 'шт', price: '100'}],
    },
    notify: jest.fn(),
    refreshData: jest.fn(),
    setNewInvoice: jest.fn(),
    setShowForm: jest.fn(),
    suppliers: [{id: 77, name: 'ООО Проверенный', inn: '2312254452'}],
    user: {name: 'Прораб'},
  });

  expect(await actions.saveInvoiceNew()).toBe(true);

  expect(global.fetch).toHaveBeenCalledTimes(1);
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body).toEqual(expect.objectContaining({
    supplierId: 77,
    supplierName: 'ООО Проверенный',
  }));
});

test('receipt POST success remains success when subsequent refresh fails',async()=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({id:55,ok:true})}));
  const actions=createActions({newInvoice:{number:'REVIEW-1',date:'2026-11-10',location:'Основной склад',sourceType:'scan_main_invoice',supplier:'Test',isNewSupplier:true,items:[{name:'Материал',quantity:2,price:10,lineTotal:20}]},
    suppliers:[],user:{name:'Director'},getProjectWorkPackageOptions:()=>[],calcVat:total=>({base:total,vat:0,total}),
    createInvoiceControlReviewTasksForInvoice:async()=>0,notify:jest.fn(),addActivity:jest.fn(),setNewInvoice:jest.fn(),
    refreshData:jest.fn().mockRejectedValue(new Error('Refresh unavailable'))});
  await expect(actions.saveInvoiceNew()).resolves.toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(alert).toHaveBeenCalledWith(expect.stringMatching(/принята.*список/is));
});

test('manual invoice without an original stays in the form', async () => {
  global.fetch = jest.fn();
  const setNewInvoice = jest.fn();
  const actions = createActions({
    addActivity: jest.fn(),
    calcVat: total => ({base: total, vat: 0, total}),
    createInvoiceControlReviewTasksForInvoice: jest.fn(async () => 0),
    getProjectWorkPackageOptions: jest.fn(() => []),
    newInvoice: {
      number: '16',
      date: '2026-12-12',
      location: 'Объект 128',
      supplierId: '77',
      sourceType: 'manual_project_invoice',
      items: [{name: 'Кирпич', quantity: 10, unit: 'шт', price: 20}],
    },
    notify: jest.fn(),
    refreshData: jest.fn(),
    setNewInvoice,
    setShowForm: jest.fn(),
    suppliers: [{id: 77, name: 'ООО Поставка'}],
    user: {name: 'Кладовщик'},
  });

  expect(await actions.saveInvoiceNew()).toBe(false);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(setNewInvoice.mock.calls[0][0]({})).toEqual(expect.objectContaining({
    saveError: expect.stringMatching(/оригинал/),
  }));
});

test('a file-free main-warehouse receipt without a supplier is saved', async () => {
  global.fetch = jest.fn(async () => ({ok: true, json: async () => ({id: 9, ok: true})}));
  const setNewInvoice = jest.fn();
  const actions = createActions({
    addActivity: jest.fn(),
    calcVat: total => ({base: total, vat: 0, total}),
    createInvoiceControlReviewTasksForInvoice: jest.fn(async () => 0),
    getProjectWorkPackageOptions: jest.fn(() => []),
    newInvoice: {
      number: 'QA-SAND-1',
      date: '2026-12-12',
      location: 'Основной склад',
      manualEntry: true,
      manualQuantityConfirmed: true,
      physicalReceiptConfirmed: true,
      scanDocumentType: 'inventory_act',
      supplier: '',
      supplierId: '',
      originalUrls: [],
      photos: [],
      items: [{name: '&QA песок тест', quantity: 1, unit: 'шт', price: 10, lineTotal: 10}],
    },
    notify: jest.fn(),
    refreshData: jest.fn(),
    setNewInvoice,
    setShowForm: jest.fn(),
    suppliers: [],
    user: {name: 'Кладовщик', role: 'кладовщик'},
  });
  expect(await actions.saveInvoiceNew()).toBe(true);
  expect(global.fetch).toHaveBeenCalledWith('/api/warehouse-invoices', expect.objectContaining({method: 'POST'}));
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body).toEqual(expect.objectContaining({
    number: 'QA-SAND-1',
    inventoryOnly: true,
    supplierId: null,
    supplierName: '',
    selectedAction: 'receive_stock_without_supplier',
  }));
});

test('manual recovery keeps the invoice draft and opens the existing review', () => {
  const setNewInvoice = jest.fn();
  const setShowScanInvoice = jest.fn();
  const setShowReceiveDialog = jest.fn();
  const draft = { number: '16', items: [{ name: 'Кирпич', quantity: 10 }], originalUrls: ['/tenant-files/16/content'], saveError: 'нужен оригинал' };
  const actions = createActions({ newInvoice: draft, setNewInvoice, setShowScanInvoice, setShowReceiveDialog });

  actions.openReceiveInvoice('Объект 128', { mode: 'manual', keepDraft: true });

  expect(setShowScanInvoice).toHaveBeenCalledWith(true);
  expect(setShowReceiveDialog).toHaveBeenCalledWith(false);
  expect(setNewInvoice.mock.calls[0][0](draft)).toEqual({
    ...draft,
    manualReceiptReview: true,
    saveError: '',
  });
});


test('legacy return submits the old tool and one atomic request, no separate history call', async () => {
  global.fetch = jest.fn(async () => ({ok:true,json:async()=>({ok:true,historyId:19})}));
  const refreshData=jest.fn(), setShowReturnToolModal=jest.fn(), setReturnToolCondition=jest.fn();
  const actions=createActions({returnToolCondition:'Исправен',refreshData,setShowReturnToolModal,setReturnToolCondition});
  const tool={id:5,name:'Дрель',cost:500,status:'У мастера',location:'У мастера',masterId:77,masterName:'Мастер',project:'Объект',issueType:'Временно'};
  await actions.returnTool(tool);
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, options]=fetch.mock.calls[0];
  expect(url.split('?')[0]).toBe('/api/tools/5');
  const params=new URLSearchParams(url.split('?')[1]);
  expect(params.get('return_condition')).toBe('Исправен');
  expect(params.get('return_date')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(options.method).toBe('PUT');
  expect(JSON.parse(options.body)).toEqual(tool);
  expect(refreshData).toHaveBeenCalled();
  expect(setShowReturnToolModal).toHaveBeenCalledWith(null);
});


describe('tool issue and return use the business calendar', () => {
  const tool = {id: 5, name: 'Дрель', cost: 500, location: 'Основной склад'};
  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-12-28T21:15:00Z')));
  afterEach(() => jest.useRealTimers());
  test.each(['Временно', 'В счёт зарплаты'])('issue %s records Moscow date even across midnight during save', async issueType => {
    global.fetch = jest.fn(async (_url, {method}) => {
      if (method === 'PUT') jest.setSystemTime(new Date('2026-12-29T21:15:00Z'));
      return {ok:true,json:async()=>({ok:true})};
    });
    const actions = createActions({issueToolData:{masterName:'Мастер',project:'Объект',issueType},user:{name:'Кладовщик'},setIssueToolData:jest.fn(),setShowIssueToolModal:jest.fn()});
    await actions.issueTool(tool);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual(expect.objectContaining({date:'2026-12-29',issueType}));
  });
  test('selected company uses its confirmed business zone for both operations', async () => {
    jest.setSystemTime(new Date('2026-12-28T19:00:00Z'));
    global.fetch = jest.fn(async()=>({ok:true,json:async()=>({ok:true})}));
    const actions=createActions({businessZone:'Asia/Omsk',issueToolData:{masterName:'Мастер',project:'Объект',issueType:'Временно'},user:{name:'Кладовщик'},setIssueToolData:jest.fn(),setShowIssueToolModal:jest.fn(),returnToolCondition:'Исправен',setShowReturnToolModal:jest.fn(),setReturnToolCondition:jest.fn()});
    await actions.issueTool(tool);
    await actions.returnTool(tool);
    expect(JSON.parse(fetch.mock.calls[1][1].body).date).toBe('2026-12-29');
    expect(new URLSearchParams(fetch.mock.calls[2][0].split('?')[1]).get('return_date')).toBe('2026-12-29');
  });
});
