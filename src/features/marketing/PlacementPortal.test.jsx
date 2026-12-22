import {placementCsv} from './placementCsv';
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import PlacementPortal,{Comparison,ProposalList} from './PlacementPortal';

const originalFetch=global.fetch;
const crypto=Object.getOwnPropertyDescriptor(window,'crypto');
const info={name:'ДемоБетон',today:'2028-02-01',until:'2029-01-31',busy:['2028-02-02'],items:[]};
const ok=value=>({ok:true,json:async()=>value});
const view=(id,change={},context={})=><PlacementPortal user={{id:22}} companyContext={{
  mode:'company',selectedCompanyId:id,selectedCompany:{companyId:id,role:'директор',isDemo:true,
    marketingAdvertiser:true,...change},...context}}/>;
const open=()=>fireEvent.click(screen.getByRole('button',{name:/Кабинет рекламодателя/}));
beforeEach(()=>{
  global.fetch=jest.fn(async()=>ok(info));
  Object.defineProperty(window,'crypto',{configurable:true,value:{randomUUID:()=> 'proposal'}});
  jest.spyOn(window,'confirm').mockReturnValue(true);
});
afterEach(()=>{
  global.fetch=originalFetch;
  if(crypto)Object.defineProperty(window,'crypto',crypto);
  else delete window.crypto;
  jest.restoreAllMocks();
});

test('closed by default, no access outside active demo director role, late reply after company switch ignored',async()=>{
  const {rerender}=render(view(7,{role:'мастер'}));
  expect(screen.queryByRole('button')).toBeNull();
  rerender(view(7,{isDemo:false}));
  expect(screen.queryByRole('button')).toBeNull();
  rerender(view(7,{}, {mode:'all_companies'}));
  expect(screen.queryByRole('button')).toBeNull();
  rerender(view(7));
  expect(global.fetch).not.toHaveBeenCalled();
  let finish;
  global.fetch.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  open();
  rerender(view(8));
  open();
  await screen.findByText('ДемоБетон');
  expect(global.fetch.mock.calls[1][1].headers['X-Company-Id']).toBe('8');
  await act(async()=>finish(ok({...info,name:'Чужая компания'})));
  expect(screen.queryByText('Чужая компания')).toBeNull();
});

test('calendar includes leap day, prevents occupied range and submits only the approved fields',async()=>{
  render(view(7));
  open();
  await screen.findByLabelText('2028-02-29 · свободно');
  fireEvent.click(screen.getByText('Подать заявку на размещение'));
  const fill=(label,value)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
  fill('Заголовок А','Поставка');
  fill('Описание предложения','Песок');
  fill('Условия предложения','До вечера');
  fill('Конец размещения','2028-02-03');
  const button=screen.getByText('Отправить на проверку');
  expect(button).toBeDisabled();
  fill('Начало размещения','2028-02-03');
  window.confirm.mockReturnValueOnce(false);
  await act(async()=>{fireEvent.click(button);});
  expect(global.fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByRole('status');
  const writes=global.fetch.mock.calls.filter(([,opts])=>opts.method==='PUT');
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0][1].body)).toEqual({title:'Поставка',description:'Песок',conditions:'До вечера',
    alternative:'',starts:'2028-02-03',ends:'2028-02-03',minimum:5,photo:'',confirmed:true});
});

test('only aggregate response and no declaration of a winner for insufficient sample',()=>{
  const {rerender}=render(<Comparison title="А" alternative="Б" minimum={5}/>);
  expect(screen.getByText('Недостаточно данных')).toBeInTheDocument();
  rerender(<Comparison title="А" alternative="Б" minimum={5}
    groups={[{arm:'A',opened:5,clicks:1},{arm:'B',opened:10,clicks:4}]}/>);
  expect(screen.getByText('А · 20,0 %')).toBeInTheDocument();
  expect(screen.getByText('Б · 40,0 %')).toBeInTheDocument();
});

test('owner receives a review request, acceptance can only create an order',async()=>{
  const accepted=jest.fn();
  const send=jest.fn(async(path,opts)=>ok(opts?{accepted:true}:{...info,items:[{id:'x',starts:info.today,ends:info.today,
    creative:{advertiser:'ДемоБетон',title:'Тест'},minimum:5}]}));
  render(<ProposalList owner send={send} onAccepted={accepted}/>);
  fireEvent.change(await screen.findByLabelText('Цена за весь период, ₽'),{target:{value:'9000'}});
  fireEvent.click(screen.getByText('Оформить заказ'));
  await waitFor(()=>expect(accepted).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[1][0]).toBe('/system/marketing/proposals/x');
  expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({price:'9000',confirmed:true});
  expect(screen.queryByText('Запустить учебный показ')).toBeNull();
});

test('panel participation is manual and interest is bound to the returned ticket',async()=>{
  global.fetch.mockImplementation(async()=>ok({available:true,card:{title:'Вариант Б'},ticket:'id',interested:global.fetch.mock.calls.length>1}));
  render(view(8,{marketingAdvertiser:false,marketingSample:true}));
  fireEvent.click(screen.getByRole('button',{name:/Проверка рекламы/}));
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Посмотреть учебный макет'));
  fireEvent.click(await screen.findByText('Интересно'));
  await screen.findByRole('status');
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({action:'interest',ticket:'id'});
});

test('rework preserves the original rejected request and sends a new one',async()=>{
  const rejected={id:'old',creative:{title:'Бетон',description:'Завод',conditions:'Самовывоз',photo:''},
    alternative:'Смесь',minimum:6,starts:info.today,ends:info.today,rejection:'Исправьте условия'};
  global.fetch.mockResolvedValue(ok({...info,items:[rejected]}));
  render(view(7));
  open();
  await screen.findByText(/На доработку/);
  const inputs=screen.getAllByLabelText('Условия предложения');
  expect(inputs[1]).toHaveValue('Самовывоз');
  fireEvent.change(inputs[1],{target:{value:'Самовывоз с 9 утра'}});
  fireEvent.click(screen.getAllByText('Отправить на проверку')[1]);
  await screen.findByRole('status');
  const [path,opts]=global.fetch.mock.calls.find(([,options])=>options.method==='PUT');
  expect(path).toBe('/users/marketing-advertiser/proposal');
  expect(JSON.parse(opts.body)).toMatchObject({title:'Бетон',conditions:'Самовывоз с 9 утра',minimum:6});
});

test('price confirmation is separate and refusal is available before registration',async()=>{
  const order={current:true,status:'blocked',starts:info.today,ends:info.today,revision:3,
    state:{history:[]},snapshot:{price:100000},priceAccepted:false};
  global.fetch.mockResolvedValue(ok({...info,items:[{id:'xyz',creative:{title:'Бетон'},order}]}));
  render(view(7));
  open();
  expect(await screen.findByText('Отклонить заказ')).toBeEnabled();
  expect(screen.queryByText(/Счёт · печать/)).toBeNull();
  fireEvent.click(screen.getByText('Подтвердить цену и срок'));
  await screen.findByRole('status');
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual(
    {revision:3,priceOnly:true,accept:true,confirmed:true});
});

test('archive and title search apply to the whole advertiser workspace',async()=>{
  render(view(7));open();
  fireEvent.change(await screen.findByLabelText('Поиск по заголовку'),{target:{value:'А&Б'}});
  fireEvent.change(screen.getByLabelText('Показать'),{target:{value:'archive'}});
  await waitFor(()=>expect(global.fetch.mock.calls.at(-1)[0]).toContain('q='+encodeURIComponent('А&Б')+'&tab=archive'));
});

test('completed period has a printable aggregate and a price based on the delivered amount',async()=>{
  const order={status:'closed',starts:info.today,ends:info.today,current:true,revision:5,paid:120000,refunded:20000,
    state:{history:[],closed:{provided:100000}},snapshot:{price:120000},
    stats:{opened:10,interested:4,views:8,requests:2,answers:1,selected:0,hidden:0,complaints:0}};
  global.fetch.mockResolvedValue(ok({...info,items:[{id:'xyz',creative:{title:'Бетон'},order}]}));
  render(view(7));
  open();
  expect(await screen.findByText('Распечатать отчёт')).toBeEnabled();
  expect(screen.getByText(/500,00/)).toBeInTheDocument();
  expect(screen.queryByText(/за вычетом/)).toBeNull();
});

const options={places:{sk:'Ставропольский край'},categories:{concrete:'Бетон'},
  roles:{директор:'Директор',снабженец:'Снабженец'}};

test('reach belongs to the current audience and comparison settings only',async()=>{
  let finish;
  global.fetch=jest.fn(async url=>url.includes('/reach?')?new Promise(resolve=>{finish=resolve;}):ok({...info,options}));
  render(view(7));
  open();
  fireEvent.click(await screen.findByText('Подать заявку на размещение'));
  const fill=(label,value)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
  fill('Территория поставки','sk');
  fill('Категория предложения','concrete');
  fill('Кому показать','снабженец');
  fireEvent.click(screen.getByText('Проверить охват'));
  const url=new URL(global.fetch.mock.calls[1][0],'https://test.invalid');
  expect(Object.fromEntries(url.searchParams)).toEqual({place:'sk',category:'concrete',role:'снабженец',minimum:'5',alternative:'false'});
  fill('Заголовок Б для сравнения (необязательно)','Другой заголовок');
  await act(async()=>finish(ok({enough:true})));
  expect(screen.queryByText(/Подходит достаточно/)).toBeNull();
  fireEvent.click(screen.getByText('Проверить охват'));
  await act(async()=>finish(ok({enough:false})));
  expect(screen.getByText(/Компаний не хватает/)).toBeInTheDocument();
  fill('Кому показать','');
  expect(screen.queryByText(/Компаний не хватает/)).toBeNull();
});

test('director chooses categories and viewer roles, supply staff have no company controls',async()=>{
  const preferences={place:'',roles:[],interests:[],revision:2};
  global.fetch=jest.fn(async()=>ok({options,preferences}));
  const panel={marketingSample:true,marketingAdvertiser:false};
  const {rerender}=render(view(8,panel));
  fireEvent.click(screen.getByText(/Проверка рекламы/));
  fireEvent.click(screen.getByText('Настройки компании'));
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Настроить интересы и доступ'));
  fireEvent.click(await screen.findByLabelText('Бетон'));
  fireEvent.click(screen.getByLabelText('Снабженец'));
  fireEvent.click(screen.getByText('Сохранить настройки'));
  await screen.findByText('Настройки компании сохранены.');
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({...preferences,action:'preferences',confirmed:true,
    interests:['concrete'],roles:['снабженец']});
  rerender(view(8,{...panel,role:'снабженец'}));
  fireEvent.click(screen.getByText(/Проверка рекламы/));
  expect(screen.queryByText('Настройки компании')).toBeNull();
  expect(screen.getByText('Посмотреть учебный макет')).toBeInTheDocument();
});

test('reminders refresh independently, navigate by id and stop after closing',async()=>{
  jest.useFakeTimers();
  try{
    global.fetch=jest.fn(async url=>ok(url.includes('alerts=true')?
      {alerts:[{title:'Цемент',id:'target',message:'Проверьте срок'}]}:{...info,alerts:[]}));
    render(view(7));
    await act(async()=>open());
    fireEvent.click(screen.getByText('Подать заявку на размещение'));
    fireEvent.change(screen.getByLabelText('Заголовок А'),{target:{value:'Черновик'}});
    await act(async()=>{jest.advanceTimersByTime(60000);});
    expect(screen.getByLabelText('Заголовок А')).toHaveValue('Черновик');
    expect(global.fetch).toHaveBeenCalledTimes(2);
    await act(async()=>fireEvent.click(screen.getByText('К заявке')));
    expect(global.fetch.mock.calls[2][0]).toContain('&focus=target');
    await act(async()=>fireEvent.click(screen.getByText('Ко всем заявкам')));
    expect(global.fetch.mock.calls[3][0]).not.toContain('focus=');
    open();
    await act(async()=>{jest.advanceTimersByTime(120000);});
    expect(global.fetch).toHaveBeenCalledTimes(4);
  }finally{jest.useRealTimers();}
});

test('export is aggregate only, safe for spreadsheets and uses the closing amount',()=>{
  const row={snapshot:{title:' =1+2;"A"',number:'DEMO-22',buyer:{bank:'secret'}},state:{
    closed:{provided:100000,fees:61735},payments:{secret:300000}},
    stats:{requests:3,opened:6,interested:1,internal:'secret'},groups:[{arm:'A',opened:6,clicks:1}]};
  const csv=placementCsv(row);
  expect(csv).toContain('333,33');
  expect(csv).toContain("'=1+2;"+'""A""');
  expect(csv).toContain('Открыли вариант A');
  expect(csv).not.toMatch(/secret|61735|300000/);
  expect(placementCsv({...row,stats:null})).toBe('');
  expect(placementCsv({...row,state:{}})).not.toContain('333,33');
  expect(placementCsv({...row,stats:{requests:0}})).not.toMatch(/Infinity|NaN/);
});

test('an expired card cannot show a successful complaint',async()=>{
  global.fetch.mockResolvedValueOnce(ok({available:true,card:{title:'Блок'},ticket:'id'}))
    .mockResolvedValueOnce(ok({available:false}));
  render(view(8,{marketingAdvertiser:false,marketingSample:true}));
  fireEvent.click(screen.getByText(/Проверка рекламы/));
  fireEvent.click(screen.getByText('Посмотреть учебный макет'));
  fireEvent.click(await screen.findByText('Пожаловаться'));
  await waitFor(()=>expect(screen.queryByText('Пожаловаться')).toBeNull());
  expect(screen.queryByText(/Жалоба зарегистрирована/)).toBeNull();
  expect(screen.getByRole('alert')).toBeInTheDocument();
});

test('an accepted submission is no longer pending in the editor workspace',async()=>{
  global.fetch.mockResolvedValue(ok({...info,editorOnly:true,items:[{id:'x',creative:{title:'Бетон'},starts:info.today,ends:info.today,accepted:true}]}));
  render(view(7,{role:'зам_директора',marketingEditorOnly:true}));
  open();
  await screen.findByText(/Заявка принята/);
  expect(screen.queryByText('Передано на рассмотрение')).toBeNull();
  expect(screen.queryByText('Договор · печать')).toBeNull();
});

test('self-withdrawal is distinct from a return for edits',async()=>{
  global.fetch.mockResolvedValue(ok({...info,items:[{id:'x',creative:{title:'Блоки',conditions:'Доставка',description:'До пятницы'},
    starts:info.today,ends:info.today,alternative:'',minimum:5,rejection:'Заявка отозвана',withdrawn:true}]}));
  render(view(7));
  open();
  await screen.findByText('Заявка отозвана');
  expect(screen.queryByText('Исправить и подать заново')).toBeNull();
  expect(screen.queryByText(/На доработку/)).toBeNull();
});

test('blocked advertiser retains withdrawal and refusal but cannot submit or accept',async()=>{
  const order={current:true,status:'blocked',starts:info.today,ends:info.today,revision:1,blocked:true,
    state:{history:[]},snapshot:{price:100000},priceAccepted:false};
  global.fetch.mockResolvedValue(ok({...info,blocked:true,items:[{id:'x',creative:{title:'Бетон'},order},
    {id:'y',creative:{title:'Щебень'},starts:info.today,ends:info.today}]}));
  render(view(7));
  open();
  expect(await screen.findByText('Отозвать заявку')).toBeEnabled();
  expect(screen.getByText('Отклонить заказ')).toBeEnabled();
  expect(screen.queryByText('Подтвердить цену и срок')).toBeNull();
  expect(screen.queryByText('Подать заявку на размещение')).toBeNull();
  expect(screen.queryByText('Повторить размещение с новыми датами')).toBeNull();
});

test('selective restoration keeps the global restriction and unsaved interests',async()=>{
  const at='2026-12-15T14:01:55Z';
  const all={name:'Все партнёры',advertiser:0,at};
  const restrictions=[all,{advertiser:11,name:'ДемоБетон',at}];
  global.fetch.mockResolvedValueOnce(ok({options,restrictions,preferences:{place:'',roles:[],interests:[],revision:2}}))
    .mockResolvedValueOnce(ok({restrictions:[all]}));
  render(view(8,{marketingAdvertiser:false,marketingSample:true}));
  fireEvent.click(screen.getByText(/Проверка рекламы/));
  fireEvent.click(screen.getByText('Настройки компании'));
  fireEvent.click(screen.getByText('Настроить интересы и доступ'));
  fireEvent.click(await screen.findByLabelText('Бетон'));
  fireEvent.click(screen.getByText('Разрешить · ДемоБетон'));
  await screen.findByText(/Общий запрет действует/);
  expect(screen.getByLabelText('Бетон')).toBeChecked();
  expect(screen.getByText('Снять общий запрет')).toBeEnabled();
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({action:'unmute',at,advertiser:11,confirmed:true});
});

test.each([true,false])('director decision on an ended placement during a block, accept %s',async accept=>{
  const order={current:true,status:'ended',starts:info.today,ends:info.today,revision:8,blocked:true,
    state:{history:[]},snapshot:{price:100000},balance:100000,reconciliation:{
      planned:86400,actual:43200,suggested:50000,offer:{provided:50000,settlement:'Расчёт по времени',refund:50000,status:'pending'}}};
  const list={...info,blocked:true,items:[{id:'xyz',creative:{title:'Бетон'},order}]};
  global.fetch.mockImplementation(async(path,opts)=>opts?.method==='PUT'?ok({settlementStatus:accept?'accepted':'returned'}):ok(list));
  render(view(7));open();
  expect(await screen.findByText('Вернуть расчёт')).toBeDisabled();
  const reason=accept?'':'Пересчитайте срок';
  fireEvent.change(screen.getByLabelText('Причина возврата расчёта'),{target:{value:reason}});
  fireEvent.click(screen.getByText(accept?'Согласовать сумму':'Вернуть расчёт'));
  await screen.findByRole('status');
  const [path,opts]=global.fetch.mock.calls[1];
  expect(path).toContain('/xyz/decision');
  expect(JSON.parse(opts.body)).toEqual({revision:8,settlement:true,confirmed:true,accept,reason});
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
