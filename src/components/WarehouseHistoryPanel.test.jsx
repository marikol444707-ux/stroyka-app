import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import {askText} from '../utils/actionDialogs';
import WarehouseHistoryPanel, {incoming} from './WarehouseHistoryPanel';

jest.mock('../utils/actionDialogs', () => ({askText:jest.fn()}));

test('supplies and returns are incoming, issue and use are separate outgoing operations', () => {
  const history = [
    {type:'приход (поставка)', sourceType:'supply_delivery'},
    {type:'расход', sourceType:'material_transfer'},
    {type:'расход (работа мастера)'},
    {type:'возврат от мастера', sourceType:'material_return_user'},
  ];
  expect(history.map(incoming)).toEqual([true,false,false,true]);
  expect(incoming({sourceType:'project_writeoff_reversal'})).toBe(true);
});

const originalFetch = global.fetch;
beforeEach(() => {
  global.fetch = jest.fn();
  askText.mockReset().mockResolvedValue('Ошибка');
});
afterEach(() => { global.fetch = originalFetch; });

const entry = {id:23, companyId:2, sourceType:'project_writeoff', material:'Кабель', quantity:2};
function panel(overrides = {}) {
  return <WarehouseHistoryPanel API="/api" history={[entry]} C={{}} badge={()=>({})}
    companyContext={{mode:'company', selectedCompanyId:2}} user={{id:1, role:'директор'}}
    matchSearch={()=>true} listSearch="" refreshData={jest.fn()} {...overrides}/>;
}
const reverse = () => screen.getByRole('button',{name:'Отменить списание'});

test.each([{}, {historyId:23,remaining:2}, {historyId:24}, {historyId:24,remaining:-1},
  {ok:false,historyId:24,remaining:2}, {detail:'Отказ',historyId:24,remaining:2}])(
  'reversal requires a new movement and confirmed balance %j', async data => {
    const refreshData=jest.fn();
    global.fetch.mockResolvedValue({ok:true,json:async()=>data});
    render(panel({refreshData}));
    fireEvent.click(reverse());
    expect(await screen.findByRole('status')).not.toHaveTextContent('Списание отменено');
    expect(refreshData).not.toHaveBeenCalled();
  });

test('mobile reversal locks before asking, preserves confirmation if reload fails and prevents a duplicate',async()=>{
  const refreshData=jest.fn().mockRejectedValue(new Error('offline'));
  global.fetch.mockResolvedValue({ok:true,json:async()=>({historyId:24,remaining:4})});
  render(panel({refreshData,isMobile:true}));
  const button = reverse();
  fireEvent.click(button);
  fireEvent.click(button);
  const status=await screen.findByRole('status');
  expect(status).toHaveTextContent('Списание отменено');
  expect(status).toHaveTextContent('№24');
  expect(status).toHaveTextContent('Обновите');
  expect(askText).toHaveBeenCalledTimes(1);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch.mock.calls[0][1].headers['X-Company-Id']).toBe('2');
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({reverseId:23,reason:'Ошибка'});
  expect(screen.queryByText('Отменить списание')).toBeNull();
});

test('a company switch while the reason dialog is open cancels the command even after switching back',async()=>{
  let answer;
  askText.mockImplementationOnce(()=>new Promise(resolve=>{answer=resolve;}));
  const view=render(panel());
  fireEvent.click(reverse());
  view.rerender(panel({companyContext:{mode:'company',selectedCompanyId:3}}));
  expect(screen.queryByText('Отменить списание')).toBeNull();
  view.rerender(panel());
  await act(async()=>answer('Ошибка'));
  expect(global.fetch).not.toHaveBeenCalled();
});

test('history shows the responsible person for a saved movement', () => {
  render(panel({history:[{...entry, issuedBy:'Кладовщик', type:'перемещение: приход'}]}));
  expect(screen.getAllByText(/Кладовщик/).length).toBeGreaterThan(0);
  expect(screen.getByText('Ответственный')).toBeInTheDocument();
});

test.each([{loading:true},{readOnly:true},{mode:'all'},{error:'Нет доступа'}])(
  'no reversal action outside a writable company %j', fields=>{
    render(panel({companyContext:{mode:'company',selectedCompanyId:2,...fields}}));
    expect(screen.queryByText('Отменить списание')).toBeNull();
  });
