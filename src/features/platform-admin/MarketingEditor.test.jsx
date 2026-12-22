import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MarketingEditor from './MarketingEditor';
import SystemOwnerCabinet from './SystemOwnerCabinet';

const root='/system/marketing/drafts';
const result=(data,status=200)=>({ok:status===200,status,json:async()=>data});
const change=(name,value)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
const click=name=>fireEvent.click(screen.getByRole('button',{name}));
const original=global.fetch;
const cryptoDescriptor=Object.getOwnPropertyDescriptor(window,'crypto');
beforeEach(()=>Object.defineProperty(window,'crypto',{configurable:true,value:{
  randomUUID:jest.fn().mockReturnValueOnce('draft1').mockReturnValueOnce('draft2'),
}}));
afterEach(()=>{
  if (cryptoDescriptor) Object.defineProperty(window,'crypto',cryptoDescriptor);
  else delete window.crypto;
  global.fetch=original;
});

function editor(){
  const versions=[];
  const send=jest.fn(async (path,options)=>{
    if(path.includes('?offset=')) return result({items:versions.length ? [{id:'draft1',name:'Акция',version:versions.length}] : [],more:false});
    if(options?.method==='PUT'){
      const body=JSON.parse(options.body);
      if(body.version!==versions.length) return result({detail:'Есть новая версия'},409);
      const item={id:'draft1',version:versions.length+1,content:body.content,savedAt:'2026-12-20T00:00:00Z'};
      versions.push(item);
      return result(item);
    }
    return result(versions[Number(path.split('=')[1] || versions.length)-1]);
  });
  render(<MarketingEditor sendJson={send}/>);
  return {versions,send};
}

test('preview, save, reopen and restore an older version without overwriting history',async()=>{
  const {versions,send}=editor();
  change('Название черновика','Акция');
  change('Заголовок','Первый');
  change('Точные условия и срок','До 10%');
  click('Телефон');
  const preview=within(screen.getByLabelText('Предпросмотр баннера'));
  expect(preview.getByText('До 10%')).toBeVisible();
  click('Скрыть баннер');
  expect(preview.queryByText('Первый')).toBeNull();
  click('Вернуть баннер');
  click('Сохранить черновик');
  await screen.findByText('Сохранено · версия 1');
  change('Заголовок','Второй');
  click('Сохранить черновик');
  await screen.findByText('Сохранено · версия 2');
  click('＋ Новый баннер');
  change('Мои баннеры','draft1');
  await screen.findByDisplayValue('Второй');
  click('Предыдущая');
  await screen.findByDisplayValue('Первый');
  click('Восстановить новой версией');
  await screen.findByText('Сохранено · версия 3');
  expect(versions.map(v=>v.content.title)).toEqual(['Первый','Второй','Первый']);
  expect(send.mock.calls.every(([p])=>p.startsWith(root))).toBe(true);
});

test('a stale edit is retained and can be saved under a new id',async()=>{
  const {send,versions}=editor();
  change('Название черновика','Акция');
  click('Сохранить черновик');
  await screen.findByText('Сохранено · версия 1');
  versions.push({...versions[0],version:2});
  change('Заголовок','Моя правка');
  click('Сохранить черновик');
  await screen.findByText('Есть новая версия');
  expect(screen.getByDisplayValue('Моя правка')).toBeVisible();
  expect(screen.getByText('Сохранить черновик')).toBeDisabled();
  send.mockResolvedValueOnce(result({...versions[0],id:'draft2'}));
  click('Сохранить копию');
  await screen.findByText('Сохранено · версия 1');
  const call=send.mock.calls.find(([p])=>p.endsWith('draft2'));
  expect(JSON.parse(call[1].body)).toMatchObject({version:0,content:{title:'Моя правка'}});
});

test('partner preview is inert, rejects bad images and exposes all 19 service topics',async()=>{
  const {send}=editor();
  expect(within(screen.getByLabelText('Что предлагаем')).getAllByRole('option')).toHaveLength(20);
  change('Что предлагаем','partner');
  change('Рекламодатель','Бетон');
  click('Узнать условия');
  expect(screen.getByText(/Заявка не отправлена/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Фон'),{target:{files:[new File(['bad'],'file.svg',{type:'image/svg+xml'})]}});
  await screen.findByText(/Выберите JPG/);
  expect(send).toHaveBeenCalledTimes(1);
});

test.each([['system_owner',true],['platform_admin',true],['billing_admin',false],['platform_support',false]])(
  'marketing access from the owner cabinet for %s',async(role,allowed)=>{
    global.fetch=jest.fn(async path=>result(path==='/system/dashboard' ? {marketingEditor:true} :
      path.startsWith(root) ? {items:[],more:false} : []));
    render(<SystemOwnerCabinet user={{id:12,name:'Демо',role}} API="" C={{}} badge={()=>({})} card={{}} btnG={{}}/>);
    await screen.findByText('🏢 Активные компании');
    if (allowed) {
      click('Маркетинг');
      await waitFor(()=>expect(global.fetch).toHaveBeenCalledWith(root+'?offset=0',expect.anything()));
    } else expect(screen.queryByText('Маркетинг')).toBeNull();
  });

const ai='/system/marketing/ai';
const rates={last:null,tones:['Деловой','Короче'],copy:53,image:230,task:230};
const variants=['Бетон','Миксер','Раствор'].map(title=>({
  name:'Реклама',title,description:'Для стройки',button:'Подробнее',background:'Миксер на объекте',
}));

async function assistant(handle) {
  const send=jest.fn(async (path,options)=>{
    if(path.startsWith(root)) return result({items:[],more:false,aiAvailable:true});
    if(path===ai) return result(rates);
    return handle(path,options);
  });
  render(<MarketingEditor sendJson={send}/>);
  await screen.findByText(/Идеи и фон/);
  click(/Идеи и фон/);
  await screen.findByLabelText('Тема для ИИ');
  change('Тема для ИИ','Бетон');
  return send;
}

test('a late reply is reviewed, locks and terms survive insertion, undo preserves manual edits',async()=>{
  let finish;
  const send=await assistant(()=>new Promise(resolve=>{finish=resolve;}));
  change('Точные условия и срок','Скидка до 10%');
  click(/Предложить три/);
  click(/Предложить три/);
  change('Заголовок','Вручную');
  expect(send.mock.calls.filter(([,opts])=>opts?.method==='PUT')).toHaveLength(1);
  expect(JSON.parse(send.mock.calls[2][1].body)).toEqual({brief:'Бетон',kind:'copy',tone:'Деловой',reserveKop:53});
  finish(result({id:'draft1',kind:'copy',status:'ready',result:{variants}}));
  await screen.findByText(/Сравните результат/);
  expect(screen.getByLabelText('Заголовок')).toHaveValue('Вручную');
  expect(screen.getByRole('button',{name:'✓ Заголовок'})).toHaveAttribute('aria-pressed','true');
  click('Вставить вариант 1');
  expect(screen.getByLabelText('Заголовок')).toHaveValue('Вручную');
  expect(screen.getByLabelText('Точные условия и срок')).toHaveValue('Скидка до 10%');
  expect(screen.getByLabelText('Описание')).toHaveValue('Для стройки');
  change('Описание','Моя правка');
  click('Отменить вставку');
  expect(screen.getByLabelText('Описание')).toHaveValue('Моя правка');
  expect(screen.getByLabelText('Название черновика')).toHaveValue('');
  fireEvent.click(screen.getAllByText('Взять идею фона')[0]);
  expect(screen.getByLabelText('Сюжет фона')).toHaveValue('Миксер на объекте');
  expect(send).toHaveBeenCalledTimes(3);
});

test('lost response uses GET with the same id, never repeats a paid image request',async()=>{
  const send=await assistant((path,opts)=>{
    if(opts.method==='PUT') throw new TypeError();
    return result({id:'draft1',kind:'image',status:'ready',result:{photo:'data:image/jpeg;base64,AAAA'}});
  });
  change('Сюжет фона','Миксер на стройке');
  click(/Создать один фон/);
  await screen.findByText(/Нет подтверждения/);
  expect(screen.getByText(/Создать один фон/)).toBeDisabled();
  click('Проверить операцию');
  await screen.findByText('Вставить фон');
  expect(screen.queryByText('Убрать фон')).toBeNull();
  click('Вставить фон');
  expect(screen.getByText('Убрать фон')).toBeVisible();
  expect(send.mock.calls.slice(2).map(([path,opts])=>[path,opts.method])).toEqual([
    [ai+'/draft1','PUT'],[ai+'/draft1','GET'],
  ]);
});

test('a disabled AI provider never blocks manual edits',async()=>{
  editor();
  expect(screen.queryByText(/Идеи и фон/)).toBeNull();
  change('Название черновика','Акция');
  click('Сохранить черновик');
  await screen.findByText('Сохранено · версия 1');
});

test('reuse one saved photo without importing its text',async()=>{
  const item={id:'asset-1',version:3,name:'Фон 1',hasPhoto:true,savedAt:'2026-12-20T00:00:00Z'};
  const send=jest.fn(async path=>path.includes('asset-1')?result({...item,
    content:{photo:'data:image/jpeg;base64,QQ==',title:'Другой текст'}}):result({items:[item]}));
  const confirm=jest.spyOn(window,'confirm').mockReturnValue(true);
  try{
    render(<MarketingEditor sendJson={send}/>);
    change('Заголовок','Исходный текст');
    fireEvent.click(await screen.findByText('Взять фон'));
    await waitFor(()=>expect(confirm).toHaveBeenCalled());
    expect(screen.getByLabelText('Заголовок')).toHaveValue('Исходный текст');
    expect(await screen.findByText('Убрать фон')).toBeInTheDocument();
  }finally{confirm.mockRestore();}
});

jest.mock('../../utils/actionDialogs', () => ({
  ...jest.requireActual('../../utils/actionDialogs'),
  confirmAction: (...args) => globalThis.confirm(...args),
  askText: (...args) => globalThis.prompt(...args),
}));
