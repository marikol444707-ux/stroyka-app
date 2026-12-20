import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import PilotOffer from './PilotOffer';

const oldFetch=global.fetch;
const oldCrypto=Object.getOwnPropertyDescriptor(window,'crypto');
const oldObserver=window.IntersectionObserver;
const payload={available:true,expiresIn:120,card:{theme:'pine',button:'Условия',title:'Тест',conditions:'По запросу'}};
const ok=data=>({ok:true,json:async()=>data});
const offer=(companyId,extra={},role='директор')=><PilotOffer user={{id:77}} companyContext={{
  mode:'company',selectedCompanyId:companyId,selectedCompany:{companyId,isDemo:true,marketingPilot:true,role},...extra,
}}/>;
let observe;
beforeEach(()=>{
  Object.defineProperty(window,'crypto',{configurable:true,value:{randomUUID:()=> 'issue'}});
  global.fetch=jest.fn(async()=>ok(payload));
  window.IntersectionObserver=class {
    constructor(callback){observe=ratio=>callback([{intersectionRatio:ratio}]);}
    observe(){}
    disconnect(){}
  };
});
afterEach(()=>{
  global.fetch=oldFetch;
  window.IntersectionObserver=oldObserver;
  if(oldCrypto) Object.defineProperty(window,'crypto',oldCrypto);
  else delete window.crypto;
  jest.useRealTimers();
});

test('no requests in aggregate, non-demo, support role, unlisted or loading mode',async()=>{
  const {rerender}=render(offer(11,{mode:'all_companies'}));
  rerender(offer(11,{loading:true}));
  rerender(offer(11,{},'platform_support'));
  rerender(offer(11,{selectedCompany:{companyId:11,isDemo:true,role:'директор'}}));
  rerender(offer(11,{selectedCompany:{companyId:11,isDemo:false,marketingPilot:true,role:'директор'}}));
  await act(()=>new Promise(resolve=>setTimeout(resolve,5)));
  expect(global.fetch).not.toHaveBeenCalled();
});

test('company switch aborts old request and ignores a late reply',async()=>{
  let finish;
  global.fetch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const {rerender}=render(offer(11));
  await waitFor(()=>expect(global.fetch).toHaveBeenCalledTimes(1));
  rerender(offer(12));
  await screen.findByText('Тест');
  expect(global.fetch.mock.calls[1][1].headers['X-Company-Id']).toBe('12');
  expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async()=>finish(ok({...payload,card:{...payload.card,title:'Старый'}})));
  expect(screen.queryByText('Старый')).toBeNull();
  rerender(offer(11,{loading:true}));
  expect(screen.queryByText('Тест')).toBeNull();
});

test('hide closes locally and does not load a replacement',async()=>{
  render(offer(11));
  fireEvent.click(await screen.findByLabelText('Скрыть предложение'));
  expect(screen.queryByText('Тест')).toBeNull();
  expect(global.fetch.mock.calls.map(([,o])=>JSON.parse(o.body).action)).toEqual(['offer','hide']);
});

test('recheck status before details, remove stopped card',async()=>{
  render(offer(11));
  await screen.findByText('Тест');
  global.fetch.mockResolvedValueOnce(ok({available:false}));
  fireEvent.click(screen.getByText('Условия'));
  await waitFor(()=>expect(screen.queryByText('Тест')).toBeNull());
  expect(JSON.parse(global.fetch.mock.calls[1][1].body).action).toBe('details');
});

test('only one continuous visible second counts, and a stop clears the screen',async()=>{
  jest.useFakeTimers();
  render(offer(11));
  await act(async()=>{jest.advanceTimersByTime(1);});
  observe(.6);
  act(()=>jest.advanceTimersByTime(900));
  observe(.4);
  act(()=>jest.advanceTimersByTime(900));
  expect(global.fetch).toHaveBeenCalledTimes(1);
  observe(.5);
  await act(async()=>{jest.advanceTimersByTime(1000);});
  expect(JSON.parse(global.fetch.mock.calls[1][1].body).action).toBe('visible');
  global.fetch.mockResolvedValueOnce(ok({available:false}));
  await act(async()=>{jest.advanceTimersByTime(15000);});
  expect(screen.queryByText('Тест')).toBeNull();
});

test('decline clears consent, repeat after network failure uses the same issue',async()=>{
  const details={...payload,company:'Учебная фирма',notice:'v1',ends:'2026-12-20',details:'Без оплаты'};
  const calls=()=>global.fetch.mock.calls.filter(([,o])=>JSON.parse(o.body).action==='confirm');
  global.fetch.mockImplementation(async (_,o)=> {
    const action=JSON.parse(o.body).action;
    if(action==='confirm' && calls().length===1) throw new TypeError();
    return ok(action==='details'?details:{...payload,submitted:action==='confirm'});
  });
  render(offer(11));
  fireEvent.click(await screen.findByText('Условия'));
  expect(await screen.findByText(/Владелец платформы/)).toHaveTextContent('Учебная фирма');
  expect(screen.getByText('Подтвердить заявку')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Отказаться'));
  expect(calls()).toHaveLength(0);
  fireEvent.click(screen.getByText('Условия'));
  expect(await screen.findByRole('checkbox')).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Подтвердить заявку'));
  await screen.findByRole('alert');
  const button=screen.getByText('Подтвердить заявку');
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText(/уже принята/);
  expect(calls()).toHaveLength(2);
  for(const [url,o] of calls()){
    expect(url).toBe('/users/marketing-pilot/issue');
    expect(JSON.parse(o.body)).toEqual({action:'confirm',notice:'v1',accepted:true});
  }
  expect(screen.queryByRole('checkbox')).toBeNull();
});
