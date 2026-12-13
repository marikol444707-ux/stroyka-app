import {createProjectOperationActions} from './projectOperationActions';

const originalFetch = global.fetch;
const originalAlert = window.alert;
const refreshData = jest.fn();
const {approveUnexpectedWork} = createProjectOperationActions({
  API: '', user: {name: 'Тест'}, refreshData,
});
const work = {id: 31, price: 20, quantity: 1};

beforeEach(() => {
  refreshData.mockClear();
  global.fetch = jest.fn().mockResolvedValue({ok: true});
  window.alert = jest.fn();
});
afterEach(() => {
  global.fetch = originalFetch;
  window.alert = originalAlert;
});

test.each(['', null, 0, -1, '0.004', 'NaN'])('цена %p не позволяет утвердить допработу', async price => {
  await approveUnexpectedWork(work, price);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(window.alert).toHaveBeenCalledWith('Укажите цену');
  expect(refreshData).not.toHaveBeenCalled();
});

test('при положительной цене обновляем данные только после подтверждения', async () => {
  await approveUnexpectedWork(work, '12.34');
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({price: 12.34, total: 12.34});
  expect(refreshData).toHaveBeenCalledTimes(1);
});

test('прораб подтверждает только объём без цены',async()=>{
  const actions = createProjectOperationActions({API:'',user:{role:'прораб'},refreshData});
  await actions.approveUnexpectedWork(work);
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({status:'Утверждено отдельной допработой'});
});
