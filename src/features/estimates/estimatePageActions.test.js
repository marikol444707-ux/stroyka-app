import { buildEstimatePreviewHtml, createEstimatePageActions, ESTIMATE_IMPORT_MAX_BYTES, estimateHiddenWorksResultMessage, estimateImportFileError, estimateImportRequestError } from './estimatePageActions';

describe('estimate preview HTML', () => {
  test('encodes imported estimate text instead of turning it into markup', () => {
    const html = buildEstimatePreviewHtml({
      estimate: {
        name: '<img src=x onerror="window.__xss=1">',
        sections: [{
          name: '<script>window.__xss=2</script>',
          items: [{
            name: '<svg onload="window.__xss=3">',
            unit: '<iframe srcdoc="bad">',
            quantity: 1,
            priceWork: 10,
          }],
        }],
      },
      estimateItemMaterialSum: () => 0,
      estimateItemTotal: () => 10,
      estimateItemTypeMeta: () => ({label: '<b onclick="bad()">Работа</b>'}),
      normalizeEstimateItemType: () => 'work',
      estimateMeasurementBasisMeta: () => ({label: '<a href="javascript:bad()">Основание</a>'}),
      estimateMeasurementBasisOf: () => 'estimate',
    });

    expect(html).toContain('&lt;img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;svg');
    const preview = document.createElement('div');
    preview.innerHTML = html;
    expect(preview.querySelector('script, svg, iframe')).toBeNull();
    expect(preview.querySelector('[onerror], [onclick], [onload]')).toBeNull();
    expect(preview.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  test('keeps contractual and internal preview totals in separate rows', () => {
    const html = buildEstimatePreviewHtml({
      estimate: {
        name: 'Смета',
        sections: [{name: 'Отделка', items: [{name: 'Штукатурка', unit: 'м2', quantity: 10, priceWork: 500, executionPricePerUnit: 200}]}],
      },
      estimateItemMaterialSum: () => 0,
      estimateItemTotal: () => 5000,
      estimateItemInternalUnitPrice: () => 200,
      estimateItemInternalTotal: () => 2000,
      estimateInternalTotal: () => 2000,
      estimateItemTypeMeta: () => ({label: 'Работа'}),
      normalizeEstimateItemType: () => 'work',
      estimateMeasurementBasisMeta: () => ({label: 'Смета'}),
      estimateMeasurementBasisOf: () => 'estimate',
      showContractMoney: true,
      showInternalMoney: true,
    });
    expect(html).toContain('Сумма дог.');
    expect(html).toContain('Сумма внутр.');
    expect(html).toContain('Договорная стоимость:');
    expect(html).toContain('Внутренняя стоимость:');
    expect(html).not.toContain('ИТОГО:');
  });

  test('omits money columns from a restricted role preview', () => {
    const html = buildEstimatePreviewHtml({
      estimate: {
        name: 'Смета',
        sections: [{name: 'Отделка', items: [{name: 'Штукатурка', unit: 'м2', quantity: 10, priceWork: 500, executionPricePerUnit: 200}]}],
      },
      estimateItemMaterialSum: () => 0,
      estimateItemTotal: () => 5000,
      estimateItemTypeMeta: () => ({label: 'Работа'}),
      normalizeEstimateItemType: () => 'work',
      estimateMeasurementBasisMeta: () => ({label: 'Смета'}),
      estimateMeasurementBasisOf: () => 'estimate',
      showContractMoney: false,
      showInternalMoney: false,
    });
    expect(html).not.toContain('Цена работ');
    expect(html).not.toContain('Цена внутр.');
    expect(html).not.toContain('Договорная стоимость:');
  });
});

describe('hidden works detection result', () => {
  test('identifies the local model instead of reporting a keyword fallback', () => {
    expect(estimateHiddenWorksResultMessage({
      count: 4,
      method: 'local_ai_canary',
    })).toBe('🔒 Отмечено работ для АОСР: 4 (определила локальная модель)');
  });

  test('keeps the safe fallback message for keyword detection', () => {
    expect(estimateHiddenWorksResultMessage({
      count: 2,
      method: 'keywords',
    })).toBe('🔒 Отмечено работ для АОСР: 2 (по ключевым словам — ИИ был недоступен)');
  });
});

describe('estimate import file validation', () => {
  test('accepts the Excel formats supported by the backend parser', () => {
    expect(estimateImportFileError({name:'Корректировка.XLSX', size:1024})).toBe('');
    expect(estimateImportFileError({name:'Корректировка.xlsm', size:1024})).toBe('');
  });

  test('explains unsupported and oversized files before upload', () => {
    expect(estimateImportFileError({name:'Старая смета.xls', size:1024})).toMatch(/сохраните.*xlsx/i);
    expect(estimateImportFileError({name:'Большая смета.xlsx', size:ESTIMATE_IMPORT_MAX_BYTES + 1})).toMatch(/15 МБ/);
  });

  test('turns an nginx timeout page into an actionable import error', () => {
    expect(estimateImportRequestError(new Error('<html><h1>504 Gateway Time-out</h1></html>'))).toMatch(/Смета не сохранена/);
  });
});

describe('estimate import versioning', () => {
  test('a mismatched source total stays a draft even when activation is allowed', async () => {
    const warning = 'Строка 3 — количество × цена = 274,70 ₽, в файле 27,47 ₽';
    const data = {count:2, meta:{requiresReview:true,warning}, items:[{
      name:'Монтаж',section:'Работы',unit:'м',quantity:2,priceWork:137.35,
      sourceRow:3,total:27.47,lineTotal:27.47,type:'work',
    },{
      name:'Укладка кабеля',section:'Работы',unit:'м',quantity:250,priceWork:1.3735,
      sourceRow:4,total:343.38,lineTotal:343.38,type:'work',rawUnit:'100 м',rawQuantity:2.5,
      unitFactor:100,baseUnitPrice:137.35,
    }]};
    const fetchFn = jest.fn(async () => data);
    const alertFn = jest.fn();
    const actions = createEstimatePageActions({
      API:'', newEstimate:{projectId:1,projectName:'Объект',status:'Активная'},
      canActivateEstimate:true, nextEstimateVersionFor:()=> '1.0',
      enrichEstimateMeasurementBasis:sections=>sections, setImportValidating:jest.fn(),
      readApiResult:response=>response, fetchFn, alertFn,
    });
    const draft = await actions.handleEstimateImportFile({
      previewOnly:true, target:{files:[new File(['test'], 'grand.xlsx')]},
    });
    expect(fetchFn.mock.calls.map(([url])=>url)).toEqual(['/parse-smeta']);
    expect(alertFn).toHaveBeenCalledWith(warning);
    expect(draft.est.status).toBe('Черновик');
    expect(draft.est.sections[0].items[0]).toMatchObject({sourceRow:3,lineTotal:27.47});
    expect(draft.est.sections[0].items[1]).toMatchObject({quantity:250,unit:'м',priceWork:1.3735,lineTotal:343.38});
  });

  test('uses the next group version instead of stale form version', async () => {
    const fetchFn = jest.fn(async url => {
      if (url.endsWith('/parse-smeta')) return {data:{items:Array.from({length:5000}, (_,i)=>({section:i%2?'Раздел':'Объект',name:'Работа '+i,unit:'шт',quantity:1,type:'work'})),count:5000,meta:{}}};
      if (url.endsWith('/estimates')) return {data:{id:22}};
      return {json:async()=>({response:'{"warnings":[]}'})};
    });
    const noop = jest.fn();
    const actions = createEstimatePageActions({
      API:'', ROLE_LABELS:{}, applyEstimateActivationState:rows=>rows, aiMessages:[], autoReconcileEstimateChanges:noop,
      buildEstimateDiffContent:noop, contracts:[], createEstimateReconciliation:noop,
      enrichEstimateMeasurementBasis:sections=>sections, estimateDiffBaseFor:noop, estimateItemMaterialSum:noop,
      estimateItemTotal:noop, estimateItemTypeMeta:noop, estimateItemWorkSum:noop, estimateQualityRows:()=>[],
      executionPriceFillPercent:0, exportToExcel:noop, estimatesList:[], isGlobalEstimateTemplate:()=>false,
      isLeadership:true, isEstimateWorkItem:()=>true, materials:[], newEstimate:{projectId:'1',projectName:'Объект',version:'1.0',smetaType:'Заказчик',workPackage:'Отопление',status:'Черновик'},
      nextEstimateVersionFor:()=> '3.0', normalizeEstimateImportSections:sections=>sections, normalizeEstimateItemType:value=>value,
      projects:[{id:1,name:'Объект'}], queueEstimateDiffReviewTask:noop, queueEstimateNormReviewTask:noop,
      queueEstimateQualityReviewTask:noop, readApiResult:async response=>response.data, sameEstimateGroup:()=>true,
      setAiInput:noop, setAiLoading:noop, setAiMessages:noop,
      setEstimateChatHistoryLoading:noop, setEstimateChatInput:noop, setEstimateChatLoading:noop, setEstimateChatMessages:noop,
      setEstimateVersions:noop, setEstimatesList:noop, setEstimatesTab:noop, setExecutionPriceFillPercent:noop,
      setImportValidating:noop, setImportValidationWarnings:noop, setSelectedEstimate:noop, setSelectedVersionsToCompare:noop,
      setShowAiChat:noop, setShowEstimateChat:noop, setShowVersionHistory:noop, setShowWorkAssignment:noop,
      showPreview:noop, staff:[], toNum:Number, user:{role:'директор'}, fetchFn, alertFn:noop,
    });
    const target = {files:[new File(['x'], 'Отопление.xlsx')], value:'selected'};

    await actions.handleEstimateImportFile({target});

    const saveCall = fetchFn.mock.calls.find(([url]) => url.endsWith('/estimates'));
    const saved = JSON.parse(saveCall[1].body);
    expect(saved.version).toBe('3.0');
    const ids = saved.sections.flatMap(section => [section.id, ...section.items.map(item => item.id)]);
    expect(ids.every(Number.isSafeInteger)).toBe(true);
    expect(new Set(ids).size).toBe(5002);
  });

  test('file selection previews the import and does not save until confirmed', async () => {
    const fetchFn = jest.fn(async url => {
      if (url.endsWith('/parse-smeta')) return {data:{items:[{section:'Раздел',name:'Работа',unit:'шт',quantity:1,type:'work'}],count:1,meta:{}}};
      if (url.endsWith('/estimates')) return {data:{id:22}};
      return {json:async()=>({response:'{"warnings":[]}'})};
    });
    const noop = jest.fn();
    const actions = createEstimatePageActions({
      API:'', ROLE_LABELS:{}, applyEstimateActivationState:rows=>rows, aiMessages:[], autoReconcileEstimateChanges:noop,
      buildEstimateDiffContent:noop, contracts:[], createEstimateReconciliation:noop,
      enrichEstimateMeasurementBasis:sections=>sections, estimateDiffBaseFor:noop, estimateItemMaterialSum:noop,
      estimateItemTotal:noop, estimateItemTypeMeta:noop, estimateItemWorkSum:noop, estimateQualityRows:()=>[],
      executionPriceFillPercent:0, exportToExcel:noop, estimatesList:[], isGlobalEstimateTemplate:()=>false,
      isLeadership:true, isEstimateWorkItem:()=>true, materials:[], newEstimate:{projectId:'1',projectName:'Объект',version:'1.0',smetaType:'Заказчик',workPackage:'Основная',status:'Черновик'},
      nextEstimateVersionFor:()=> '1.0', normalizeEstimateImportSections:sections=>sections, normalizeEstimateItemType:value=>value,
      projects:[{id:1,name:'Объект'}], queueEstimateDiffReviewTask:noop, queueEstimateNormReviewTask:noop,
      queueEstimateQualityReviewTask:noop, readApiResult:async response=>response.data, sameEstimateGroup:()=>true,
      setAiInput:noop, setAiLoading:noop, setAiMessages:noop,
      setEstimateChatHistoryLoading:noop, setEstimateChatInput:noop, setEstimateChatLoading:noop, setEstimateChatMessages:noop,
      setEstimateVersions:noop, setEstimatesList:noop, setEstimatesTab:noop, setExecutionPriceFillPercent:noop,
      setImportValidating:noop, setImportValidationWarnings:noop, setSelectedEstimate:noop, setSelectedVersionsToCompare:noop,
      setShowAiChat:noop, setShowEstimateChat:noop, setShowVersionHistory:noop, setShowWorkAssignment:noop,
      showPreview:noop, staff:[], toNum:Number, user:{role:'сметчик'}, fetchFn, alertFn:noop,
    });
    const draft = await actions.handleEstimateImportFile({previewOnly: true, target: {files:[new File(['x'], 'ВК.xlsx')], value: 'selected'}});
    expect(fetchFn.mock.calls.some(([url]) => String(url).endsWith('/estimates'))).toBe(false);
    expect(draft.est.workPackage).toBe('Основная');
    expect(draft.lineCount).toBe(1);
    await actions.saveImportedEstimate(draft);
    expect(fetchFn.mock.calls.some(([url]) => String(url).endsWith('/estimates'))).toBe(true);
  });

  test('saves the reconciliation and loads full revisions before background comparison', async () => {
    const fetchFn = jest.fn(async url => {
      if (url.endsWith('/parse-smeta')) return {data:{items:[{section:'Стены',name:'Штукатурка',unit:'м2',quantity:90,type:'work'}],count:1,meta:{}}};
      if (url.endsWith('/estimates')) return {data:{id:22}};
      return {json:async()=>({response:'{"warnings":[]}'})};
    });
    const backgroundDone = {};
    backgroundDone.promise = new Promise(resolve => { backgroundDone.resolve = resolve; });
    const queueEstimateDiffReviewTask = jest.fn();
    const autoReconcileEstimateChanges = jest.fn(async () => backgroundDone.resolve());
    const createEstimateReconciliation = jest.fn(async () => ({id:44}));
    const baseSummary = {
      id: 21,
      projectId: 1,
      projectName: 'Объект',
      workPackage: 'Отделка',
      smetaType: 'Заказчик',
      status: 'Активная',
      sectionsLoaded: false,
      sections: [],
    };
    const fullBase = {
      ...baseSummary,
      sectionsLoaded: true,
      sections: [{name:'Стены',items:[{name:'Штукатурка',unit:'м2',quantity:80}]}],
    };
    const loadEstimateDetails = jest.fn(async estimates => [fullBase, estimates[1]]);
    const noop = jest.fn();
    const actions = createEstimatePageActions({
      API:'', ROLE_LABELS:{}, applyEstimateActivationState:rows=>rows, aiMessages:[], autoReconcileEstimateChanges,
      buildEstimateDiffContent:noop, contracts:[], createEstimateReconciliation,
      enrichEstimateMeasurementBasis:sections=>sections, estimateDiffBaseFor:noop, estimateItemMaterialSum:noop,
      estimateItemTotal:noop, estimateItemTypeMeta:noop, estimateItemWorkSum:noop, estimateQualityRows:()=>[],
      executionPriceFillPercent:0, exportToExcel:noop, estimatesList:[baseSummary], isGlobalEstimateTemplate:()=>false,
      isLeadership:true, isEstimateWorkItem:()=>true, loadEstimateDetails, materials:[], newEstimate:{projectId:'1',projectName:'Объект',version:'1.0',smetaType:'Заказчик',workPackage:'Отделка',status:'Активная'},
      nextEstimateVersionFor:()=> '2.0', normalizeEstimateImportSections:sections=>sections, normalizeEstimateItemType:value=>value,
      projects:[{id:1,name:'Объект'}], queueEstimateDiffReviewTask, queueEstimateNormReviewTask:noop,
      queueEstimateQualityReviewTask:noop, readApiResult:async response=>response.data, sameEstimateGroup:()=>true,
      setAiInput:noop, setAiLoading:noop, setAiMessages:noop,
      setEstimateChatHistoryLoading:noop, setEstimateChatInput:noop, setEstimateChatLoading:noop, setEstimateChatMessages:noop,
      setEstimateVersions:noop, setEstimatesList:noop, setEstimatesTab:noop, setExecutionPriceFillPercent:noop,
      setImportValidating:noop, setImportValidationWarnings:noop, setSelectedEstimate:noop, setSelectedVersionsToCompare:noop,
      setShowAiChat:noop, setShowEstimateChat:noop, setShowVersionHistory:noop, setShowWorkAssignment:noop,
      showPreview:noop, staff:[], toNum:Number, user:{role:'директор'}, fetchFn, alertFn:noop,
    });
    const target = {files:[new File(['x'], 'Отделка.xlsx')], value:'selected'};

    await actions.handleEstimateImportFile({target});
    await backgroundDone.promise;

    expect(createEstimateReconciliation).toHaveBeenCalledWith(
      baseSummary,
      expect.objectContaining({id:22, status:'Активная'}),
      {silent:true},
    );
    expect(loadEstimateDetails).toHaveBeenCalledWith([
      baseSummary,
      expect.objectContaining({id:22}),
    ]);
    expect(queueEstimateDiffReviewTask).toHaveBeenCalledWith(
      fullBase,
      expect.objectContaining({id:22}),
      'Импорт сметы',
    );
  });
});

describe('анализ сметы', () => {
  async function analyze(...responses) {
    const fetchFn = jest.fn(async () => ({ok:true, json:async () => ({response:responses.shift()})}));
    const setAiMessages = jest.fn();
    const setAiLoading = jest.fn();
    const actions = createEstimatePageActions({
      API:'', projects:[], fetchFn, setAiMessages, setAiLoading, setShowAiChat:jest.fn(),
      selectedEstimate:{name:'Объект', sections:[{name:'Фасад',items:[{name:'Окраска',quantity:2,priceWork:100}]}]},
      estimateItemTotal: item => item.priceWork * item.quantity,
    });
    await actions.handleEstimateAiAnalysis();
    expect(setAiLoading.mock.calls).toEqual([[true],[false]]);
    expect(setAiMessages).toHaveBeenCalledTimes(2);
    return {fetchFn, text:setAiMessages.mock.calls[1][0][1].content};
  }

  test('дожидается повтора и рассчитывает суммы самостоятельно', async () => {
    const {text, fetchFn} = await analyze('{"risks":[', '```json\n{"sections":[{"sum":999}],"risks":[{"where":"Фасад","problem":"Проверить объём"}],"actions":[]}\n```');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(text).toContain('Проверить объём');
    expect(text).toContain('Фасад — 200 ₽');
    expect(text).not.toMatch(/999|\{|\x60/);
  });

  test('повторяет запрос после пустого ответа шлюза с HTTP 200', async () => {
    const {text, fetchFn} = await analyze('Ошибка: ИИ вернул пустой ответ.', '{"risks":[],"actions":[]}');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(text).toContain('ИИ не отметил рисков');
    expect(text).not.toContain('Ошибка');
  });

  test('не выдаёт обрыв ответа за отсутствие рисков', async () => {
    const {text, fetchFn} = await analyze('{"risks":[]}', '{"actions":[null],"risks":[]}');
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(text).toContain('только расчёты');
    expect(text).not.toMatch(/не отметил рисков|\{|actions/);
  });
});
