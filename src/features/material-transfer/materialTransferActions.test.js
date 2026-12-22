import {createMaterialTransferActions} from './materialTransferActions';

afterEach(() => jest.restoreAllMocks());

test.each([
  [403, {detail:'Передачу подтверждает только получатель'}],
  [200, {ok:false}],
  [200, {ok:true,detail:'Отказ'}],
  [200, {}],
  [500, {ok:true}],
])('failed receipt does not mark the handover as signed, HTTP %s',async (status, data) => {
  const update = jest.fn(), warn = jest.fn();
  const prior = global.fetch;
  global.fetch = jest.fn(async () => ({ok:status===200, json:async () => data}));
  try {
    const commands = createMaterialTransferActions({API:'/api', setMaterialTransfers:update, alertFn:warn});
    expect(await commands.confirmMaterialReceipt(9)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
  } finally { global.fetch = prior; }
});

test('only the confirmed row changes, network errors leave it pending', async () => {
  let records = [{id:8},{id:9}];
  const prior = global.fetch;
  global.fetch = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ok:true,json:async()=>({ok:true})});
  try {
    const commands = createMaterialTransferActions({API:'/api',setMaterialTransfers:fn => {records=fn(records);},alertFn:jest.fn()});
    expect(await commands.confirmMaterialReceipt(9)).toBe(false);
    expect(records).toEqual([{id:8},{id:9}]);
    expect(await commands.confirmMaterialReceipt(9)).toBe(true);
    expect(records).toEqual([{id:8},{id:9,signed:true}]);
  } finally { global.fetch = prior; }
});

test.each([{}, {ok:true}, {ok:true,historyIds:[]}, {ok:true,historyIds:[0]}, {ok:true,historyIds:[1],detail:'Отказ'}])(
  'a return without confirmation and movement IDs does not refresh or report success %j',async result=>{
    const old=global.fetch,refreshData=jest.fn(),notify=jest.fn();
    global.fetch=jest.fn(async()=>({ok:true,json:async()=>result}));
    try {
      const actions=createMaterialTransferActions({API:'/api',refreshData,notify,fmtMeasure:String});
      await expect(actions.returnMaterialToProject({name:'Кабель',unit:'м',project:'Школа'},
        {confirmed:true,companyId:2,projectId:3,quantity:1})).rejects.toThrow();
      expect(notify).not.toHaveBeenCalled();
      expect(refreshData).not.toHaveBeenCalled();
    } finally {global.fetch=old;}
  });

test.each([{companyId:5},{projectId:78},{returned:null},{ok:false}])('return preview must match the source and balance %j',async override=>{
  const prior=global.fetch;
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({sources:[],available:5,companyId:2,projectId:3,returned:'0',...override})}));
  try {
    const commands=createMaterialTransferActions({API:'/api'});
    await expect(commands.returnMaterialToProject({companyId:2,projectId:3,name:'Кабель',project:'Школа'},
      {previewOnly:true})).rejects.toThrow();
  } finally {global.fetch=prior;}
});

test.each([[[55]],[[55,55]],[[55,56,57]]])('a split return needs one distinct movement per lot (%j)', async (ids)=>{
  const prior=global.fetch, notify=jest.fn();
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>({ok:true,historyIds:ids})}));
  try {
    const commands=createMaterialTransferActions({API:'/api',notify,fmtMeasure:String,refreshData:jest.fn()});
    await expect(commands.returnMaterialToProject({companyId:2,projectId:3,name:'Кабель',project:'Школа'},
      {confirmed:true,companyId:2,projectId:3,quantity:2,returnSources:[{invoiceId:5},{invoiceId:6}]})).rejects.toThrow();
    expect(notify).not.toHaveBeenCalled();
  } finally {global.fetch=prior;}
});
