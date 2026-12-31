import {createWorkJournalActions} from './workJournalActions';

test.each([false, true])('confirmation respects evaluated finance capability: %s', async canEditMoney => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ok: true}));
  const updateProjectProgress = jest.fn();
  const role = jest.fn(() => canEditMoney);
  const actions = createWorkJournalActions({API:'/api', user:{name:'Прораб'}, isFinanceRole:role,
    toNum:Number, refreshData:jest.fn(), updateProjectProgress,
    setConfirmingEntry:jest.fn(),setConfirmAcceptedQty:jest.fn(),setConfirmComment:jest.fn(),
    notify:jest.fn(),addActivity:jest.fn()});
  try {
    await actions.confirmJ({id:1,quantity:3,executionPricePerUnit:50,customerPricePerUnit:100},3,'');
    const body=JSON.parse(fetch.mock.calls[0][1].body);
    expect(body).toMatchObject({status:'Подтверждено',quantity:3});
    expect(Object.hasOwn(body,'executionTotal')).toBe(canEditMoney);
    expect(role).toHaveBeenCalled();
    expect(updateProjectProgress).not.toHaveBeenCalled();
  } finally {global.fetch=originalFetch;}
});

test.each([
  [1, 176.40, 253.47],
  [0.5, 88.20, 126.74],
  [0.25, 44.10, 63.37],
])('confirmation preserves kopecks for accepted quantity %s', async (quantity, executionTotal, customerTotal) => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ok:true}));
  const actions = createWorkJournalActions({API:'/api', user:{name:'Директор'}, isFinanceRole:()=>true,
    toNum:Number, refreshData:jest.fn(),
    setConfirmingEntry:jest.fn(),setConfirmAcceptedQty:jest.fn(),setConfirmComment:jest.fn(),
    notify:jest.fn(),addActivity:jest.fn()});
  try {
    await actions.confirmJ({id:1,quantity:1,executionPricePerUnit:176.40,customerPricePerUnit:253.47},quantity,'Остаток на доработку');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      status:'Подтверждено', quantity, pricePerUnit:176.40, executionPricePerUnit:176.40,
      total:executionTotal, executionTotal, customerPricePerUnit:253.47, customerTotal,
    });
  } finally {global.fetch=originalFetch;}
});

test('confirmation sends edited proposed material consumption', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ok:true}));
  const actions = createWorkJournalActions({API:'/api', user:{name:'Мастер'}, isFinanceRole:()=>false,
    toNum:Number, refreshData:jest.fn(),
    setConfirmingEntry:jest.fn(),setConfirmAcceptedQty:jest.fn(),setConfirmComment:jest.fn(),
    notify:jest.fn(),addActivity:jest.fn()});
  try {
    await actions.confirmJ({id:9,quantity:3,executionPricePerUnit:50,workPackage:'Основная'},3,'',[
      {name:'ГКЛ',quantity:'2.25',unit:'лист',autoNorm:true},
    ]);
    expect(JSON.parse(fetch.mock.calls[0][1].body).materialsUsed).toEqual([
      {name:'ГКЛ',quantity:2.25,unit:'лист',workPackage:'Основная',autoNorm:true},
    ]);
  } finally {global.fetch=originalFetch;}
});
