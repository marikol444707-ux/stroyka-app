import {createWorkJournalActions, WORK_SUBMIT_NOTICE} from './workJournalActions';


describe('createWorkJournalActions hidden-work photo rule', () => {
  const originalAlert = global.alert;
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.alert = jest.fn();
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.alert = originalAlert;
    global.fetch = originalFetch;
  });

  it.each([NaN, Infinity, -Infinity, 2, 1, 11])('rejects invalid or unavailable total volume %s before sending', async total => {
    const actions = createWorkJournalActions({
      denormalizeMeasure: Number, toNum: Number, fmtMeasure: String,
      masterProjectId: '3', projects: [{id: 3}], estimatesList: [{id: 7}],
    });
    await actions.submitEstimateWorkDone({estId: 7, quantity: 10, doneQuantity: 2, unit: 'м'}, total);
    expect(global.alert).toHaveBeenCalledWith(expect.stringMatching(/объём|осталось/i));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('keeps separate signed issues for two price-list jobs with the same material', async () => {
    const previous = process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
    process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = '0';
    try {
      const job = workPackage => ({quantity: 1, materials: [
        {name: 'Клей', unit: 'кг', quantity: 2, workPackage, personalOnly: true},
      ]});
      const validate = jest.fn(() => '');
      global.fetch.mockResolvedValue({ok: true});
      const actions = createWorkJournalActions({
        API: '/api', masterProjectId: 3, projects: [{id: 3, name: 'Школа'}],
        pricelistItems: [1, 2].map(id => ({id, name: 'Работа ' + id, unit: 'м', price: 10})),
        pricelists: [], selectedWorks: {1: job('A'), 2: job('B')}, rooms: [],
        user: {id: 1, name: 'Мастер'}, materialNameKey: String, toNum: Number,
        materialWriteoffBlockMessage: validate, materialNormOverrunReason: () => '',
        notify: jest.fn(), refreshData: jest.fn(), setSelectedWorks: jest.fn(),
        setMasterProjectId: jest.fn(), setPricelistItems: jest.fn(),
      });
      await actions.addMasterWorks();
      expect(validate.mock.calls[0][1].map(m => [m.workPackage, m.quantity])).toEqual([['A', 2], ['B', 2]]);
      const payloads = global.fetch.mock.calls.map(([, options]) => JSON.parse(options.body));
      expect(payloads).toMatchObject(['A', 'B'].map(workPackage => ({
        workPackage: 'Прайс', materialsUsed: [{workPackage, personalQuantity: 2}],
      })));
    } finally {
      if (previous === undefined) delete process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
      else process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = previous;
    }
  });

  it('stops a hidden estimate work before sending when its photo is missing', async () => {
    const actions = createWorkJournalActions({
      API: 'https://api.test',
      GENERAL_WORK_ROOM_NAME: 'Без помещения',
      denormalizeMeasure: Number,
      estimateWorkKey: () => 'estimate:7:item:2',
      estimateWorkParams: {'estimate:7:item:2': {photoUrl: ''}},
      estimatesList: [{id: 7, sections: []}],
      fmtMeasure: String,
      masterProjectId: '3',
      projects: [{id: 3, name: 'Лицей'}],
      rooms: [],
      toNum: Number,
    });

    await actions.submitEstimateWorkDone({
      estId: 7,
      sectionIdx: 0,
      itemIdx: 2,
      name: 'Гидроизоляция',
      quantity: 10,
      doneQuantity: 0,
      unit: 'м²',
      hiddenWork: true,
    }, 2);

    expect(global.alert).toHaveBeenCalledWith(expect.stringMatching(/скрыт.*фото/i));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('stops a supervisor from confirming hidden work without its photo', async () => {
    const actions = createWorkJournalActions({});

    await actions.confirmJ({
      id: 88,
      description: 'Гидроизоляция',
      hiddenWork: true,
      photoUrl: '',
    }, 1, 'Принято');

    expect(global.alert).toHaveBeenCalledWith(expect.stringMatching(/скрыт.*фото/i));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('binds material sources and contract params to the stable item key after estimate rows are filtered', async () => {
    const previousFlag = process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
    process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = '1';
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    const previousCrypto = window.crypto;
    Object.defineProperty(window, 'crypto', {configurable:true,value:{randomUUID:()=> '12345678-1234-4234-8234-123456789012'}});
    const material = {name:'Краска',quantity:2,unit:'кг',personalQuantity:1,warehouseQuantity:1,warehouseMaterialId:8};
    const draftKey = '7:0:0'; // Full estimate has a hidden material row before this work.
    const item = {id:'stable-work',estimateItemKey:'stable-work',name:'Покраска',quantity:10,doneQuantity:0,unit:'м²'};
    global.fetch.mockResolvedValue({ok:true,json:async()=>({ok:true})});
    const setWorkSubmitNotice = jest.fn();
    sessionStorage.clear();
    try {
      const actions = createWorkJournalActions({
        setWorkSubmitNotice, API:'',companyContext:{selectedCompanyId:2},user:{id:11},GENERAL_WORK_ROOM_NAME:'Без помещения',
        denormalizeMeasure:Number,estimatePackage:()=> 'Основная',estimateWorkKey:()=>draftKey,
        estimateDoneDrafts:{[draftKey]:1},estimateWorkMaterials:{[draftKey]:[material]},estimateWorkParams:{},
        estimatesList:[{id:7,sections:[{name:'Раздел',items:[item]}]}],fmtMeasure:String,
        masterProjectId:'3',projects:[{id:3,name:'Лицей'}],rooms:[],toNum:Number,
        isPersonalMaterialRole:()=>true,autoFillNormMaterialsForWork:()=>[material],
        applyMaterialOverNormReason:(_project,rows)=>rows,materialNormOverrunReason:()=>'',
        materialWriteoffBlockMessage:()=>'',prepareWorkMaterialGroups:()=>[[material]],
        setEstimateDoneDrafts:jest.fn(),setEstimateWorkMaterials:jest.fn(),setEstimateWorkParams:jest.fn(),
        setEstimatesList:jest.fn(),refreshData:jest.fn(),notify:jest.fn(),
      });
      const estimateDraftValueRef={current:{[draftKey]:1}};
      await actions.submitEstimateWorkDone({...item,estId:7,sectionIdx:0,itemIdx:0,contractItemId:5,executionPricePerUnit:10},1,estimateDraftValueRef);
      expect(global.fetch).toHaveBeenCalledTimes(1);
      const payload=JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(payload._workJournalMaterials['stable-work']).toEqual([material]);
      expect(payload._workJournalParams['stable-work']).toMatchObject({contractItemId:5,estimateItemKey:'stable-work'});
      expect(payload._workJournalMaterials[draftKey]).toBeUndefined();
      expect(estimateDraftValueRef.current).toEqual({});
      expect(setWorkSubmitNotice).toHaveBeenCalledWith('Работа отправлена на проверку. Расход материалов указан.');
    } finally {
      if (previousFlag === undefined) delete process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED;
      else process.env.REACT_APP_WORK_MATERIAL_ACCOUNTING_ENABLED = previousFlag;
      confirm.mockRestore();sessionStorage.clear();
      Object.defineProperty(window, 'crypto', {configurable:true,value:previousCrypto});
    }
  });

  it.each([true, false])('estimate without materials reports only a successful submission, saved=%s', async saved => {
    global.fetch.mockResolvedValue({ok: saved, json: async () => ({ok: saved, journalEntries: 1})});
    const setWorkSubmitNotice = jest.fn();
    const notices = [];
    const capture = event => notices.push(event.detail);
    const item = {id: 'paint', name: 'Покраска', quantity: 10, doneQuantity: 0, unit: 'м²', executionPricePerUnit: 10};
    const actions = createWorkJournalActions({
      API: 'https://api.test',
      setWorkSubmitNotice,
      companyContext: {selectedCompanyId: 4},
      GENERAL_WORK_ROOM_NAME: 'Без помещения',
      denormalizeMeasure: Number,
      estimatePackage: () => 'Основная',
      estimateWorkKey: () => '7:0:0',
      estimateWorkParams: {},
      estimateWorkMaterials: {},
      estimatesList: [{id: 7, sections: [{name: 'Раздел', items: [item]}]}],
      fmtMeasure: String,
      isPersonalMaterialRole: () => false,
      autoFillNormMaterialsForWork: () => [],
      materialNormOverrunReason: () => '',
      applyMaterialOverNormReason: (_project, rows) => rows,
      materialWriteoffBlockMessage: () => '',
      masterProjectId: '3',
      projects: [{id: 3, name: 'Лицей'}],
      rooms: [],
      toNum: Number,
      setEstimatesList: jest.fn(),
      setEstimateDoneDrafts: jest.fn(),
      setEstimateWorkMaterials: jest.fn(),
      setEstimateWorkParams: jest.fn(),
      refreshData: jest.fn(),
      notify: jest.fn(),
    });
    window.addEventListener(WORK_SUBMIT_NOTICE, capture);
    try {
      await actions.submitEstimateWorkDone({...item, estId: 7, sectionIdx: 0, itemIdx: 0}, 2);
    } finally {
      window.removeEventListener(WORK_SUBMIT_NOTICE, capture);
    }
    if (saved) {
      expect(notices).toEqual([expect.stringMatching(/без списка материалов.*оприходован.*остатка/i)]);
      expect(setWorkSubmitNotice).toHaveBeenCalledWith(notices[0]);
    } else {
      expect(notices).toEqual([]);
      expect(setWorkSubmitNotice).not.toHaveBeenCalled();
      expect(global.alert).toHaveBeenCalledWith(expect.stringContaining('Не удалось отправить работу'));
    }
    expect(global.fetch).toHaveBeenCalledWith('https://api.test/estimates/7', expect.objectContaining({
      method: 'PUT',
      headers: {'Content-Type': 'application/json', 'X-Company-Id': '4', 'X-Company-Mode': 'company'},
    }));
  });
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
