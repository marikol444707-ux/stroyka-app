import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react';
import {matchSearchFields} from "../utils/appRuntimeUtils";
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

const movements = [
  {id:1, project:'Цех', material:'Брус', issuedBy:'Северова', issuedTo:'Речной', type:'выдача'},
  {id:2, project:'Цех 2', material:'Доска', issuedBy:'Северова', type:'приход'},
  {id:3, material:'Песок', issuedBy:'Степной', type:'приход'},
];
function SearchPanel(props) {
  const [listSearch, setListSearch] = React.useState('');
  return panel({history:movements, matchSearch:matchSearchFields, listSearch, setListSearch, ...props});
}
const selectProject = name => {
  const option = screen.getByRole('option', {name});
  fireEvent.change(screen.getByLabelText('Объект движения'), {target:{value:option.value}});
};
const search = value => fireEvent.change(screen.getByRole('searchbox'), {target:{value}});

test.each([false,true])('history combines exact project, issuer and recipient with export, mobile %p', isMobile => {
  const exportToExcel = jest.fn();
  render(<SearchPanel {...{isMobile, exportToExcel}}/>);
  selectProject('Цех');
  search(' севЕР ');
  expect(screen.getByText('Брус')).toBeInTheDocument();
  expect(screen.queryByText('Доска')).toBeNull();
  search('речн');
  expect(screen.getByText('Брус')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Excel'));
  expect(exportToExcel).toHaveBeenCalledWith([expect.objectContaining({
    Проект:'Цех', Материал:'Брус', Кому:'Речной', Ответственный:'Северова',
  })], 'История_склада');
  selectProject('Цех 2');
  expect(screen.getByText('По выбранному фильтру движений нет')).toBeInTheDocument();
  expect(screen.getByText('Excel')).toBeDisabled();
  search('');
  expect(screen.getByText('Доска')).toBeInTheDocument();
  selectProject('Без объекта');
  expect(screen.getByText('Песок')).toBeInTheDocument();
  expect(screen.queryByText('Доска')).toBeNull();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('export includes matching unloaded page and excludes other types and projects', () => {
  const exportToExcel = jest.fn();
  const batch = Array.from({length:42}, (_,i) => ({...movements[1],id:10+i,material:'Лист '+i}));
  render(<SearchPanel isMobile history={[...batch, movements[2], {...movements[0],project:'Цех 2'}]} exportToExcel={exportToExcel}/>);
  selectProject('Цех 2');
  fireEvent.click(screen.getByRole('button',{name:/Приход/}));
  expect(screen.queryByText('Лист 41')).toBeNull();
  fireEvent.click(screen.getByText('Excel'));
  expect(exportToExcel.mock.calls[0][0].map(row=>row.Материал)).toEqual(batch.map(row=>row.material));
  fireEvent.click(screen.getByText(/Показать ещё 2/));
  expect(screen.getByText('Лист 41')).toBeInTheDocument();
});

test('company change clears project and type even when the names coincide', () => {
  const view = render(<SearchPanel/>);
  selectProject('Цех');
  fireEvent.click(screen.getByRole('button',{name:/Расход/}));
  view.rerender(<SearchPanel companyContext={{mode:'company', selectedCompanyId:3}}/>);
  expect(screen.getByLabelText('Объект движения')).toHaveDisplayValue('Все объекты');
  expect(screen.getByText('Доска')).toBeInTheDocument();
  view.rerender(<SearchPanel history={[]}/>);
  expect(screen.getByText('История пуста')).toBeInTheDocument();
});

test('filtering out the reversal keeps the original marked as cancelled', () => {
  render(<SearchPanel history={[{...entry,project:'Цех'},
    {id:24,companyId:2,sourceId:23,sourceType:'project_writeoff_reversal'}]}/>);
  selectProject('Цех');
  expect(screen.getByText(/Отменено/)).toBeInTheDocument();
  expect(screen.queryByText('Отменить списание')).toBeNull();
});

test('a refresh cannot silently broaden the export if the project disappears', () => {
  const view = render(<SearchPanel/>);
  selectProject('Цех');
  view.rerender(<SearchPanel history={movements.slice(1)}/>);
  expect(screen.getByLabelText('Объект движения')).toHaveDisplayValue('Цех (нет движений)');
  expect(screen.getByText('Excel')).toBeDisabled();
  selectProject('Все объекты');
  expect(screen.getByText('Доска')).toBeInTheDocument();
});
