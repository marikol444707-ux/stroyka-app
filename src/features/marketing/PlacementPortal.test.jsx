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
  fireEvent.click(button);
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
