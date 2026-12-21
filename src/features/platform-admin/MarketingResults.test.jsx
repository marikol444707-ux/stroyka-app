import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import MarketingResults from './MarketingResults';

const ok=data=>({ok:true,json:async()=>data});
const root='/system/marketing/pilot';

test('inbox is separate from monthly stats, processing refreshes it, exports only aggregates',async()=>{
  let items=[{id:'uuid',company:'Первая фирма',title:'Учебная услуга'}];
  const send=jest.fn(async(path,options)=>{
    if(options?.method==='PUT'){items=[];return ok({handled:true});}
    if(path.endsWith('/requests'))return ok({items});
    if(path.endsWith('download=true'))return {ok:true,headers:{get:()=>'text/csv'},blob:async()=>new Blob()};
    return ok({month:'2026-12',pilot:{views:12,ctr:'25.00'},live:null});
  });
  render(<MarketingResults sendJson={send} today="2026-12-20"/>);
  await screen.findByText('Первая фирма');
  await screen.findByText('25,00 %');
  expect(screen.getByText('Недостаточно данных для отчёта.')).toBeInTheDocument();
  fireEvent.click(screen.getByText('Отметить обработанной'));
  await screen.findByText('Новых заявок нет.');
  expect(send).toHaveBeenCalledWith(root+'/requests/uuid/handled',{method:'PUT'});
  const click=jest.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  const original=URL.createObjectURL;
  const revoke=URL.revokeObjectURL;
  URL.revokeObjectURL=jest.fn();
  URL.createObjectURL=jest.fn(()=>'blob:csv');
  try{
    jest.useFakeTimers();
    await act(async()=>fireEvent.click(screen.getByText('Скачать CSV')));
    act(()=>jest.advanceTimersByTime(1000));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:csv');
    await waitFor(()=>expect(click).toHaveBeenCalledTimes(1));
    expect(send).toHaveBeenCalledWith(root+'/report?month=2026-12&download=true');
  }finally{jest.useRealTimers();click.mockRestore();URL.createObjectURL=original;URL.revokeObjectURL=revoke;}
});

test('late stats cannot replace a new month and failed requests cannot be exported',async()=>{
  let finish;
  const send=jest.fn(async path=>{
    if(path.endsWith('/requests'))return ok({items:[]});
    if(path.endsWith('12'))return new Promise(resolve=>{finish=resolve;});
    return {ok:false};
  });
  render(<MarketingResults sendJson={send} today="2026-12-20"/>);
  fireEvent.change(screen.getByLabelText('Месяц показа'),{target:{value:'2026-11'}});
  await screen.findByRole('alert');
  await act(async()=>finish(ok({month:'2026-12',pilot:{views:125}})));
  expect(screen.queryByText('125')).toBeNull();
  expect(screen.getByText('Скачать CSV')).toBeDisabled();
});
