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
