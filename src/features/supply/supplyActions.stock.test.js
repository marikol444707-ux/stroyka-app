import {createSupplyActions} from './supplyActions';

const original = global.fetch;
afterEach(() => {global.fetch = original;});
test('совет использует дефицит по строкам и только для открытой заявки', async () => {
  const setSupplyAiText = jest.fn();
  const setSupplyAiLoading = jest.fn();
  const {askSupplyAi} = createSupplyActions({API:'', setSupplyAiText, setSupplyAiLoading});
  global.fetch = jest.fn(async () => ({ok:true, json:async () => ({response:'Совет'})}));
  const stock = {requestId:5, itemChecks:[
    {materialName:'Штукатурка',workPackage:'А',unit:'меш',needed:12,available:5,shortage:7},
    {materialName:'Кабель',workPackage:'Б',unit:'м',needed:40,available:50,shortage:0},
  ]};
  await askSupplyAi({id:9}, stock);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(setSupplyAiLoading).toHaveBeenLastCalledWith(false);
  await askSupplyAi({id:5}, stock);
  const payload = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(payload.skipContext).toBe(true);
  expect(payload.messages[0].content).toContain('меш, нужно 12, доступно 5, дефицит 7');
  expect(payload.messages[0].content).toContain('м, нужно 40, доступно 50, дефицит 0');
  expect(setSupplyAiText).toHaveBeenLastCalledWith('Совет');
});
