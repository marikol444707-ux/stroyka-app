import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import MarketingPilot from './MarketingPilot';

const info={today:'2026-12-20',run:'run',companies:[{id:11,name:'Учебная'}],items:[]};
const head={id:'draft',version:5,content:{name:'Доставка',topic:'supply'}};
const send=jest.fn();
beforeEach(()=>{send.mockImplementation(async()=>({ok:true,json:async()=>info}));});
const approved=()=>screen.getByRole('checkbox');
const launch=()=>screen.getByRole('button',{name:'Назначить показ'});

test('a launch binds the saved version, exact demo target and confirmed audience',async()=>{
  render(<MarketingPilot sendJson={send} head={head}/>);
  fireEvent.change(await screen.findByLabelText('Учебная компания'),{target:{value:'11'}});
  expect(launch()).toBeDisabled();
  fireEvent.click(approved());
  expect(launch()).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Частота'),{target:{value:'7'}});
  expect(approved()).not.toBeChecked();
  fireEvent.click(approved());
  fireEvent.click(launch());
  await screen.findByText('Тестовый показ назначен.');
  expect(send.mock.calls[1][0]).toBe('/system/marketing/pilot/launch/draft');
  expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({
    companyId:11,audience:'director',version:5,starts:info.today,ends:info.today,interval:7,confirmed:true,run:'run',
  });
});

test('emergency stop is independent of unsaved or ineligible draft',async()=>{
  const {rerender}=render(<MarketingPilot sendJson={send} head={head} locked/>);
  await screen.findByText(/Откройте или сохраните/);
  expect(screen.queryByRole('checkbox')).toBeNull();
  rerender(<MarketingPilot sendJson={send} head={{...head,content:{topic:'partner'}}}/>);
  expect(screen.queryByRole('checkbox')).toBeNull();
  const confirm=jest.spyOn(window,'confirm').mockReturnValue(true);
  try{
    fireEvent.click(screen.getByText('Остановить все показы'));
    await waitFor(()=>expect(send).toHaveBeenCalledWith('/system/marketing/pilot/stop',
      {method:'POST',body:'{"stopAll":true}'}));
    await screen.findByText('Все тестовые показы остановлены.');
  }finally{confirm.mockRestore();}
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));

test('reviews the exact demo scope locally and prevents a period longer than 31 days', async () => {
  render(<MarketingPilot sendJson={send} head={head}/>);
  const company = await screen.findByLabelText('Учебная компания');
  expect(approved()).toBeDisabled();
  fireEvent.change(company, {target:{value:'11'}});
  fireEvent.change(screen.getByLabelText('Аудитория'), {target:{value:'leadership'}});
  const end = screen.getByLabelText('Последний день');
  fireEvent.change(end, {target:{value:'2027-01-19'}});
  const summary = screen.getByRole('region', {name:'Условия пробного показа'});
  expect(summary).toHaveTextContent('Учебная · №11');
  expect(summary).toHaveTextContent('Директор и заместитель');
  expect(summary).toHaveTextContent('20.12.2026 — 19.01.2027');
  expect(summary).toHaveTextContent('0 ₽');
  expect(summary).toHaveTextContent('Публичная карточка не изменится');
  fireEvent.click(approved());
  expect(launch()).toBeEnabled();
  fireEvent.change(end, {target:{value:'2027-01-20'}});
  expect(screen.getByRole('alert')).toHaveTextContent('31');
  expect(approved()).not.toBeChecked();
  expect(approved()).toBeDisabled();
  expect(launch()).toBeDisabled();
  fireEvent.click(launch());
  expect(send.mock.calls).toEqual([['/system/marketing/pilot']]);
  fireEvent.change(end, {target:{value:'2027-01-19'}});
  expect(launch()).toBeDisabled();
  fireEvent.change(company, {target:{value:''}});
  expect(screen.queryByRole('region', {name:'Условия пробного показа'})).toBeNull();
});

test('a failed launch cannot be retried with the previous approval', async () => {
  render(<MarketingPilot sendJson={send} head={head}/>);
  fireEvent.change(await screen.findByLabelText('Учебная компания'), {target:{value:'11'}});
  send.mockRejectedValueOnce(new TypeError('offline'));
  fireEvent.click(approved());
  fireEvent.click(launch());
  expect(await screen.findByRole('alert')).toHaveTextContent('Нет подтверждения');
  expect(approved()).not.toBeChecked();
  expect(launch()).toBeDisabled();
  expect(send).toHaveBeenCalledTimes(2);
});
