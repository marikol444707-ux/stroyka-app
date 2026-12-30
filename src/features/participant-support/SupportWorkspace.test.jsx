import {act,fireEvent,render,screen} from '@testing-library/react';
import SupportWorkspace from './SupportWorkspace';
const props={API:'',C:{},btnG:{}};
const response=body=>({ok:true,json:async()=>body});
const access={id:'grant',companyId:2,companyName:'Организация А',ticketId:9,reasonLabel:'Приглашение недоступно',expiresAt:'2099-10-13T12:00:00Z'};
afterEach(()=>jest.restoreAllMocks());

test('only assigned diagnostics are offered and every open uses the capability path',async()=>{
  global.fetch=jest.fn(async url=>response(url.includes('/diagnostic')?{...access,comment:'Помогите подключиться',context:{participantName:'Поставщик'},result:''}:{items:[access],hasMore:false}));
  render(<SupportWorkspace {...props}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Открыть диагностику №9'}));
  expect(await screen.findByText('Помогите подключиться')).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith('/participant-support/workspace/grant/diagnostic',{cache:'no-store'});
  expect(screen.queryByRole('button',{name:/счёт|файл|оплат|объедин/i})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Закрыть диагностику'}));
  expect(screen.queryByText('Помогите подключиться')).not.toBeInTheDocument();
});

test('revoked access does not retain an earlier diagnostic',async()=>{
  let denied=false;
  global.fetch=jest.fn(async url=>url.includes('/diagnostic')?(denied?{ok:false,json:async()=>({detail:'Доступ отозван'})}:response({...access,comment:'OLD CONTEXT',context:{}})):response({items:[access],hasMore:false}));
  render(<SupportWorkspace {...props}/>);
  const open=await screen.findByRole('button',{name:'Открыть диагностику №9'});
  fireEvent.click(open);await screen.findByText('OLD CONTEXT');denied=true;fireEvent.click(open);
  expect(await screen.findByRole('alert')).toHaveTextContent('Доступ отозван');
  expect(screen.getByRole('alert')).toHaveFocus();
  expect(screen.queryByText('OLD CONTEXT')).not.toBeInTheDocument();
});

test('leaving the workspace ignores late diagnostics from the previous scope',async()=>{
  let late;
  global.fetch=jest.fn(url=>url.includes('/diagnostic')?new Promise(resolve=>{late=resolve;}):Promise.resolve(response({items:[access],hasMore:false})));
  const view=render(<SupportWorkspace {...props}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Открыть диагностику №9'}));
  global.fetch=jest.fn(async()=>response({items:[],hasMore:false}));
  view.rerender(<SupportWorkspace {...props} API="/new-session"/>);
  expect(await screen.findByText(/Назначенных обращений нет/)).toBeInTheDocument();
  await act(async()=>late(response({...access,comment:'PRIVATE OLD CONTEXT',context:{}})));
  expect(screen.queryByText('PRIVATE OLD CONTEXT')).not.toBeInTheDocument();
});

test.each([true,false])('закрытие по сроку убирает диагностику, фокус уже на другой кнопке — %s',async(moved)=>{
  jest.useFakeTimers();
  try {
    const expiring={...access,expiresAt:new Date(Date.now()+1000).toISOString(),comment:'EXPIRED CONTEXT',context:{}};
    global.fetch=jest.fn(async url=>response(url.includes('/diagnostic')?expiring:{items:[expiring],hasMore:false}));
    render(<SupportWorkspace {...props}/>);
    fireEvent.click(await screen.findByRole('button',{name:'Открыть диагностику №9'}));
    expect(await screen.findByText('EXPIRED CONTEXT')).toBeInTheDocument();
    const refresh = screen.getByRole('button',{name:'Обновить обращения'});
    if(moved) refresh.focus();
    act(()=>jest.advanceTimersByTime(1100));
    expect(screen.queryByText('EXPIRED CONTEXT')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Срок доступа закончился');
    expect(moved ? refresh : screen.getByRole('alert')).toHaveFocus();
  } finally {jest.useRealTimers();}
});

test('переход к диагностике и обратно сохраняет выбранное обращение в длинном списке', async () => {
  const items = Array.from({length:25}, (_,i)=>({...access,id:'demo-'+(i+1),ticketId:i+1}));
  global.fetch = jest.fn(async url=>response(url.includes('/diagnostic')
    ? {...items[12],context:{},comment:'Диагностика'}
    : {items,hasMore:false}));
  render(<SupportWorkspace {...props}/>);
  const selected = await screen.findByRole('button',{name:'Открыть диагностику №13'});
  selected.focus();
  fireEvent.click(selected);
  expect(await screen.findByRole('heading',{name:'Организация А · Обращение №13'})).toHaveFocus();
  fireEvent.click(screen.getByRole('button',{name:'Закрыть диагностику'}));
  expect(selected).toHaveFocus();
  expect(screen.queryByRole('article')).toBeNull();
  expect(fetch.mock.calls.map(([url])=>url)).toEqual([
    '/participant-support/workspace?offset=0','/participant-support/workspace/demo-13/diagnostic',
  ]);
});

test('поздний ответ не забирает фокус у пользователя, перешедшего к выходу',async()=>{
  let finish;
  global.fetch=jest.fn(url=>url.includes('/diagnostic')
    ? new Promise(resolve=>{finish=resolve;})
    : Promise.resolve(response({items:[access],hasMore:false})));
  render(<SupportWorkspace {...props} onLogout={jest.fn()}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Открыть диагностику №9'}));
  const exit=screen.getByRole('button',{name:'Выйти'});
  exit.focus();
  await act(async()=>finish(response({...access,context:{}})));
  expect(screen.getByRole('article')).toBeInTheDocument();
  expect(exit).toHaveFocus();
});

test('листание переводит фокус на первое обращение страницы без автоматического просмотра', async () => {
  const items = Array.from({length:26}, (_,i)=>({...access,id:'page-'+i,ticketId:i+1}));
  global.fetch = jest.fn(async url=>response(url.endsWith('offset=0')
    ? {items:items.slice(0,25),hasMore:true}
    : {items:items.slice(25),hasMore:false}));
  render(<SupportWorkspace {...props}/>);
  const first = await screen.findByRole('button',{name:'Открыть диагностику №1'});
  expect(first).not.toHaveFocus();
  const next = screen.getByRole('button',{name:'Далее'});
  next.focus();
  fireEvent.click(next);
  expect(await screen.findByRole('button',{name:'Открыть диагностику №26'})).toHaveFocus();
  fireEvent.click(screen.getByRole('button',{name:'Назад'}));
  expect(await screen.findByRole('button',{name:'Открыть диагностику №1'})).toHaveFocus();
  expect(fetch.mock.calls.map(([url])=>url)).toEqual([
    '/participant-support/workspace?offset=0','/participant-support/workspace?offset=25',
    '/participant-support/workspace?offset=0',
  ]);
});

test.each(['пусто','ошибка','смена фокуса'])('переход на следующую страницу — %s', async mode => {
  let finish;
  global.fetch = jest.fn(url=>url.endsWith('offset=0')
    ? Promise.resolve(response({items:[access],hasMore:true}))
    : new Promise(resolve=>{finish=resolve;}));
  render(<SupportWorkspace {...props} onLogout={jest.fn()}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Далее'}));
  const exit = screen.getByRole('button',{name:'Выйти'});
  if(mode==='смена фокуса') exit.focus();
  await act(async()=>finish(mode==='ошибка'
    ? {ok:false,json:async()=>({detail:'Обновите список'})}
    : response({items:mode==='пусто'?[]:[access],hasMore:false})));
  const target = mode==='пусто' ? screen.getByText(/На этой странице обращений нет/)
    : mode==='ошибка' ? screen.getByRole('alert') : exit;
  expect(target).toHaveFocus();
});

test('из пустого продолжения можно вернуться к первому обращению', async () => {
  global.fetch = jest.fn(async url=>response(url.endsWith('offset=0')
    ? {items:[access],hasMore:true} : {items:[],hasMore:false}));
  render(<SupportWorkspace {...props}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Далее'}));
  await screen.findByText(/На этой странице обращений нет/);
  fireEvent.click(screen.getByRole('button',{name:'Назад'}));
  expect(await screen.findByRole('button',{name:'Открыть диагностику №9'})).toHaveFocus();
});
