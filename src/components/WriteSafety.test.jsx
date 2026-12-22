import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {checkedWrite} from '../utils/checkedWrite';
import {createProjectOperationActions} from '../features/project-operations/projectOperationActions';
import {createGeoActions} from '../features/geolocation/geoActions';
import {confirmAction} from '../utils/actionDialogs';
import ManualExpenseModal from './ManualExpenseModal';
import SubmitButton from './common/SubmitButton';
import ActionDialogHost from './common/ActionDialogHost';

const orig=global.fetch,geo=navigator.geolocation;
beforeEach(()=>{global.fetch=jest.fn();jest.spyOn(window,'alert').mockImplementation(()=>{});});
afterEach(()=>{global.fetch=orig;jest.restoreAllMocks();Object.defineProperty(navigator,'geolocation',{configurable:true,value:geo});});

test.each([403,409,500])('an unsuccessful write reports status %i',async status=>{
  fetch.mockResolvedValue({ok:false,status,json:async()=>({detail:'Проверьте документ'})});
  expect(await checkedWrite('/test',{method:'POST'})).toBeNull();
  expect(window.alert).toHaveBeenCalledWith(expect.stringContaining(String(status)));
});

test.each(['Window','Door'])('failed %s mutations keep the old record and edit',async type=>{
  render(<ActionDialogHost/>);
  const change=jest.fn(), record={width:3,height:2,id:10};
  const actions=createProjectOperationActions({API:'', ['new'+type]:record,['room'+type+'s']:[record],
    ['setNew'+type]:change,['setEditing'+type]:change,['setRoom'+type+'s']:change});
  fetch.mockRejectedValueOnce(Error('offline')).mockResolvedValue({ok:false,status:500});
  await actions['save'+type](7);
  await actions['update'+type](record);
  let pending;
  await act(async()=>{pending=actions['delete'+type](10);});
  expect(fetch).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText('Да'));
  await pending;
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(change).not.toHaveBeenCalled();
});

test('manual expense keeps form on missing amount, double click and rejection',async()=>{
  const close=jest.fn(),load=jest.fn();
  const form=amount=><ManualExpenseModal C={{}} API="" addExpenseProject="Объект" projects={[{id:2,name:'Объект'}]}
    newManualExpense={{amount,category:'other'}} expenseCategories={[]} setAddExpenseProject={close} loadAll={load}/>;
  const {rerender}=render(form(''));
  fireEvent.click(screen.getByText('Добавить'));
  await waitFor(()=>expect(screen.getByText('Добавить')).toBeEnabled());
  expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('сумму'));
  expect(fetch).not.toHaveBeenCalled();
  rerender(form('15'));
  let resolve;
  fetch.mockImplementation(()=>new Promise(r=>{resolve=r;}));
  const button=screen.getByText('Добавить');
  fireEvent.click(button);fireEvent.click(button);
  expect(screen.getByText('Сохраняем…')).toBeDisabled();
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async()=>{resolve({ok:false,status:409});});
  expect(close).not.toHaveBeenCalled();expect(load).not.toHaveBeenCalled();
  expect(window.alert).not.toHaveBeenCalledWith('Расход добавлен!');
});

test('pending location requests are single flight and explain permission refusal',async()=>{
  let fail;
  const getCurrentPosition=jest.fn((ok,bad)=>{fail=bad;});
  Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition}});
  const {checkinGeo}=createGeoActions({masterProjectId:11});
  render(<SubmitButton onClick={checkinGeo} pendingLabel="Определяем координаты…">Отметиться</SubmitButton>);
  const b=screen.getByText('Отметиться');
  fireEvent.click(b);fireEvent.click(b);
  expect(screen.getByText('Определяем координаты…')).toBeDisabled();
  await act(async()=>fail({code:1}));
  expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/Разрешите геолокацию/));
  expect(getCurrentPosition).toHaveBeenCalledTimes(1);
});

test('missing project and date leave the weather draft untouched',()=>{
  const setWeatherLog=jest.fn();
  const actions=createProjectOperationActions({newWeather:{date:'',projectName:''},setWeatherLog});
  expect(actions.saveWeather()).toBe(false);
  expect(setWeatherLog).not.toHaveBeenCalled();
});

test('cancelling the application dialog really cancels',async()=>{
  render(<ActionDialogHost/>);
  let response;
  await act(async()=>{response=confirmAction('Удалить?');});
  fireEvent.click(screen.getByText('Отмена'));
  expect(await response).toBe(false);
});
