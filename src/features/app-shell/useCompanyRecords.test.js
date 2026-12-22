import {act,renderHook,waitFor} from '@testing-library/react';
import {createGeoActions} from '../geolocation/geoActions';
import {createProjectOperationActions} from '../project-operations/projectOperationActions';
import {clearPrivateBrowserStorage, privateStorageKey} from './privateBrowserStorage';
import {legacyRecords,migrateRecords,partitionRecords,useCompanyRecords} from './useCompanyRecords';

const scope={userId:7,companyId:2,role:'директор'};
const user={id:7,role:'директор'};
const month='2026-12';
const original=global.fetch;
const alert=window.alert;
beforeEach(()=>{window.alert=jest.fn();});
afterEach(()=>{localStorage.clear();global.fetch=original;window.alert=alert;});

test('imports all three registers once and skips a different account, company or missing owner',async()=>{
  const records={
    salaryEdits:{[month]:{4:{bonus:250,deduct:0}}},
    payrollExtras:{[month]:[{id:8,name:'Форма',amount:250}]},
    weatherLog:[{projectName:'Школа',date:'2026-12-21',windSpeed:0,temperature:-3,condition:'Снег'}],
    geoCheckins:[{userId:7,id:4,time:'12:00',date:'2026-12-21',lat:45,lng:41}],
  };
  Object.entries(records).forEach(([key,data])=>localStorage.setItem(privateStorageKey(key,scope),JSON.stringify(data)));
  const others=['weatherLog','stroyka.private.v1.2.8.weatherLog','stroyka.private.v1.3.7.weatherLog'];
  others.forEach(k=>localStorage.setItem(k,'[{"projectName":"Чужая"}]'));
  const send=jest.fn(async()=>true);
  for(const role of ['директор','мастер','директор','мастер']) await migrateRecords({...scope,role},send,localStorage,()=>true);
  expect(send.mock.calls.map(([row])=>row.kind).sort()).toEqual(['bonus','deduct','extras','geo','weather']);
  expect(send.mock.calls.every(([row])=>row.imported)).toBe(true);
  expect(JSON.stringify(send.mock.calls)).not.toContain('Чужая');
  others.forEach(k=>expect(localStorage.getItem(k)).toContain('Чужая'));
});

test('a failed or ambiguous import remains available after sign out',async()=>{
  localStorage.setItem('user',JSON.stringify(user));
  const key=privateStorageKey('salaryEdits',scope);
  localStorage.setItem(key,JSON.stringify({[month]:{1:{bonus:50}}}));
  expect(await migrateRecords(scope,async()=>{throw Error('offline');},localStorage,()=>true)).toBe(true);
  clearPrivateBrowserStorage();
  expect(localStorage.getItem(key)).toContain('bonus');
  expect(()=>legacyRecords('geoCheckins',[{userId:8}],scope)).toThrow();
  expect(()=>legacyRecords('salaryEdits',{[month]:{2:{unknown:0}}},scope)).toThrow();
  expect(()=>partitionRecords([{companyId:3,kind:'bonus'}],2)).toThrow();
});

test('after a company switch the former response and delayed writes are ignored',async()=>{
  const state={setSalaryEdits:jest.fn(),setPayrollExtras:jest.fn(),setWeatherLog:jest.fn(),setGeoCheckins:jest.fn()};
  let resolveOld;
  const response=rows=>({ok:true,json:async()=>rows});
  global.fetch=jest.fn().mockImplementationOnce(()=>new Promise(resolve=>{resolveOld=resolve;}))
    .mockResolvedValueOnce(response([{companyId:3,kind:'bonus',month,staffId:4,value:125,revision:5}]))
    .mockResolvedValueOnce({ok:false,status:409,json:async()=>({detail:'Конфликт версий'})});
  const {result,rerender}=renderHook(id=>useCompanyRecords('/api',user,{mode:'company',selectedCompanyId:id},state),{initialProps:2});
  await waitFor(()=>expect(global.fetch).toHaveBeenCalledTimes(1));
  const oldSave=result.current;
  rerender(3);
  await waitFor(()=>expect(state.setSalaryEdits).toHaveBeenLastCalledWith({[month]:{4:{bonus:125,bonusRevision:5}}}));
  await act(async()=>resolveOld(response([{companyId:2,kind:'weather'}])));
  expect(state.setWeatherLog).toHaveBeenLastCalledWith([]);
  expect(await oldSave({kind:'weather'})).toBe(false);
  expect(await result.current({kind:'bonus',month,staffId:4,value:130})).toBe(false);
  const call=global.fetch.mock.calls[2][1];
  expect(JSON.parse(call.body)).toMatchObject({revision:5,companyId:3});
  expect(call.headers['X-Company-Id']).toBe('3');
  expect(window.alert).toHaveBeenCalledWith('Конфликт версий');
});

test('weather draft resets only on confirmation and is identified by project',async()=>{
  const saveCompanyRecord=jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const setNewWeather=jest.fn();
  const {saveWeather}=createProjectOperationActions({saveCompanyRecord,setNewWeather,
    newWeather:{projectName:'Объект',projectId:9,date:'2026-12-21',temperature:'-5'}});
  expect(await saveWeather()).toBe(false);
  expect(setNewWeather).not.toHaveBeenCalled();
  expect(await saveWeather()).toBe(true);
  expect(saveCompanyRecord).toHaveBeenCalledWith(expect.objectContaining({kind:'weather',projectId:9,temperature:-5}));
  expect(setNewWeather).toHaveBeenCalledTimes(1);
});

test('coordinates are only saved upon deliberate action with project selected',async()=>{
  const before=Object.getOwnPropertyDescriptor(navigator,'geolocation');
  const saveCompanyRecord=jest.fn().mockResolvedValue(true);
  try {
    const getCurrentPosition=jest.fn(fn=>fn({coords:{latitude:45,longitude:41}}));
    Object.defineProperty(navigator,'geolocation',{configurable:true,value:{getCurrentPosition}});
    expect(createGeoActions({user,saveCompanyRecord}).checkinGeo()).toBe(false);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(await createGeoActions({user,saveCompanyRecord,masterProjectId:8}).checkinGeo()).toBe(true);
    expect(saveCompanyRecord).toHaveBeenCalledWith(expect.objectContaining({kind:'geo',projectId:8,lat:45,lng:41}));
  } finally {
    if(before) Object.defineProperty(navigator,'geolocation',before);
    else delete navigator.geolocation;
  }
});

test.each(['weather','geo'])('existing %s rows never turn a new entry into an update',async kind=>{
  const state={setSalaryEdits:jest.fn(),setPayrollExtras:jest.fn(),setWeatherLog:jest.fn(),setGeoCheckins:jest.fn()};
  const rows=[{kind,id:10,companyId:2,revision:1,date:'2026-12-21'}];
  const mock=data=>({ok:true,json:async()=>data});
  global.fetch=jest.fn().mockResolvedValueOnce(mock(rows))
    .mockResolvedValueOnce(mock({companyId:2,id:11,revision:1}))
    .mockResolvedValueOnce(mock([...rows,{kind,id:11,companyId:2,revision:1}]));
  const {result}=renderHook(()=>useCompanyRecords('/api',{id:7,role:kind==='geo'?'мастер':'директор'},
    {mode:'company',selectedCompanyId:2},state));
  const setter=kind==='geo'?state.setGeoCheckins:state.setWeatherLog;
  await waitFor(()=>expect(setter).toHaveBeenLastCalledWith(rows));
  expect(await result.current({kind,date:'2026-12-22',sourceId:11})).toBe(true);
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toMatchObject({revision:0,companyId:2,kind});
  expect(setter.mock.calls.at(-1)[0]).toHaveLength(2);
});

test('refresh cannot attach the newest revision to an older payroll list', async () => {
  const state={setSalaryEdits:jest.fn(),setPayrollExtras:jest.fn(),setWeatherLog:jest.fn(),setGeoCheckins:jest.fn()};
  const row={companyId:2,kind:'extras',month,items:[],revision:3};
  const items=[{id:10,name:'Обучение',amount:1200}];
  const response=data=>({ok:true,json:async()=>data});
  global.fetch=jest.fn().mockResolvedValueOnce(response([row]))
    .mockResolvedValueOnce(response([{...row,items,revision:4}]))
    .mockResolvedValueOnce({ok:false,status:409,json:async()=>({detail:'Конфликт'})});
  const {result}=renderHook(()=>useCompanyRecords('/api',user,{mode:'company',selectedCompanyId:2},state));
  await waitFor(()=>expect(state.setPayrollExtras).toHaveBeenLastCalledWith({[month]:{items:[],revision:3}}));
  const snapshot=state.setPayrollExtras.mock.calls.at(-1)[0][month];
  await act(async()=>window.dispatchEvent(new Event('focus')));
  expect(state.setPayrollExtras).toHaveBeenLastCalledWith({[month]:{items,revision:4}});
  expect(await result.current({kind:'extras',month,...snapshot})).toBe(false);
  expect(JSON.parse(fetch.mock.calls[2][1].body).revision).toBe(3);
  expect(state.setPayrollExtras).toHaveBeenLastCalledWith({[month]:{items,revision:4}});
});
