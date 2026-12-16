import {createMaterialTransferActions} from './materialTransferActions';

afterEach(() => jest.restoreAllMocks());

test.each([
  [403, {detail:'Передачу подтверждает только получатель'}],
  [200, {ok:false}],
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
