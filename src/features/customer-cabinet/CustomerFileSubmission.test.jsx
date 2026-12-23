import React from 'react';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import CustomerDocuments from './CustomerDocuments';
const props={project:{id:1,companyId:12},user:{id:8},C:{},card:{},refresh:jest.fn(async()=>{}),fileSrc:value=>value};
let oldFetch;
beforeEach(()=>{oldFetch=global.fetch;props.refresh.mockClear();});
afterEach(()=>{global.fetch=oldFetch;});
async function attach(){
 fireEvent.click(screen.getByRole('button',{name:'Отправить файл'}));
 fireEvent.change(screen.getByLabelText('Файл (до 50 МБ)'),{target:{files:[new File(['test'],'plan.pdf',{type:'application/pdf'})]}});
 await waitFor(()=>expect(screen.getByLabelText('Название').value).toBe('plan.pdf'));
}
test('uploads to exact project and sends owned file as incoming correspondence',async()=>{
 global.fetch=jest.fn(async(url,options)=>({ok:true,json:async()=>url.endsWith('/upload-photo')?{companyId:12,projectId:1,contentUrl:'/tenant-files/31/content'}:{ok:true,id:7}}));
 render(<CustomerDocuments {...props}/>);await attach();
 fireEvent.click(screen.getByRole('button',{name:'Отправить',exact:true}));
 await screen.findByText('Файл отправлен. Он доступен в переписке объекта.');
 const upload=fetch.mock.calls[0][1];expect(upload.body.get('projectId')).toBe('1');expect(upload.headers['X-Company-Id']).toBe('12');
 expect(fetch.mock.calls[1][0]).toMatch(/\/project-letters\/customer-files$/);
 expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({projectId:1,fileId:31,subject:'plan.pdf',body:''});
 expect(props.refresh).toHaveBeenCalledTimes(1);
});
test('rejects upload from another company',async()=>{
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({companyId:99,projectId:1,contentUrl:'/tenant-files/31/content'})}));
 render(<CustomerDocuments {...props}/>);
 fireEvent.click(screen.getByRole('button',{name:'Отправить файл'}));
 fireEvent.change(screen.getByLabelText('Файл (до 50 МБ)'),{target:{files:[new File(['test'],'plan.pdf')]}});
 await screen.findByRole('alert');expect(screen.getByRole('button',{name:'Отправить',exact:true}).disabled).toBe(true);
});
test('unknown save blocks a duplicate and keeps the description',async()=>{
 global.fetch=jest.fn(async url=>{if(url.endsWith('/upload-photo'))return {ok:true,json:async()=>({companyId:12,projectId:1,contentUrl:'/tenant-files/31/content'})};throw new Error('Network');});
 render(<CustomerDocuments {...props}/>);await attach();fireEvent.click(screen.getByRole('button',{name:'Отправить',exact:true}));
 await screen.findByRole('alert');expect(screen.getByLabelText('Название').value).toBe('plan.pdf');
 expect(screen.getByRole('button',{name:'Отправить',exact:true}).disabled).toBe(true);expect(fetch).toHaveBeenCalledTimes(2);
});
test('switching project drops draft and ignores late upload',async()=>{
 let resolve;global.fetch=jest.fn(()=>new Promise(r=>{resolve=r;}));
 const view=render(<CustomerDocuments {...props}/>);fireEvent.click(screen.getByRole('button',{name:'Отправить файл'}));
 fireEvent.change(screen.getByLabelText('Файл (до 50 МБ)'),{target:{files:[new File(['test'],'old.pdf')]}});
 view.rerender(<CustomerDocuments {...props} project={{id:2,companyId:12}}/>);
 resolve({ok:true,json:async()=>({companyId:12,projectId:1,contentUrl:'/tenant-files/31/content'})});
 fireEvent.click(screen.getByRole('button',{name:'Отправить файл'}));
 await waitFor(()=>expect(screen.getByLabelText('Название').value).toBe(''));
 expect(screen.getByRole('button',{name:'Отправить',exact:true}).disabled).toBe(true);
});
test('replacement keeps the original in history and identifies the correction request',async()=>{
 global.fetch=jest.fn(async(url)=>({ok:true,json:async()=>url.endsWith('/upload-photo')
  ?{companyId:12,projectId:1,contentUrl:'/tenant-files/42/content'}:{ok:true,id:8}}));
 render(<CustomerDocuments {...props} loadState={{documents:{scope:'8:12:1:',status:'ready'},letters:{scope:'8:12:1:',status:'ready'}}}
  letters={[{id:7,companyId:12,projectId:1,side:'customer',direction:'incoming',subject:'План',
   correctionReason:'Нужен весь подписанный лист',canSubmitCorrection:true,correctionRequestedAt:'2026-09-29'}]}/>);
 fireEvent.click(screen.getByRole('button',{name:'Загрузить исправленный файл'}));
 fireEvent.change(screen.getByLabelText('Исправленный файл (до 50 МБ)'),
  {target:{files:[new File(['fixed'],'fixed.pdf',{type:'application/pdf'})]}});
 await waitFor(()=>expect(screen.getByLabelText('Название').value).toBe('План — исправлено'));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Отправить исправленную версию'}).disabled).toBe(false));
 fireEvent.click(screen.getByRole('button',{name:'Отправить исправленную версию'}));
 await screen.findByText('Исправленная версия отправлена. Старый файл сохранён в истории.');
 expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({projectId:1,fileId:42,
  subject:'План — исправлено',body:'',replacesLetterId:7});
});

const ready = { scope: '8:12:1:', status: 'ready' };
const letter = { id: 21, companyId: 12, projectId: 1, side: 'customer', direction: 'incoming',
  subject: 'План', correctionReason: 'Не видна подпись', canSubmitCorrection: true, correctionRequestedAt: '2026-12-01' };
function corrections(letters = [letter]) {
  return <CustomerDocuments {...props} loadState={{ documents: ready, letters: ready }} letters={letters}/>;
}
const uploadReply = id => ({ ok: true, json: async () => ({
  companyId: 12, projectId: 1, contentUrl: '/tenant-files/' + id + '/content',
}) });
const selectCorrection = () => fireEvent.change(screen.getByLabelText('Исправленный файл (до 50 МБ)'),
  { target: { files: [new File(['A'], 'plan-A.pdf', { type: 'application/pdf' })] } });

test('an in-flight upload cannot move to another correction with the same title', async () => {
  let finish;
  global.fetch = jest.fn(() => new Promise(resolve => { finish = resolve; }));
  render(corrections([letter, { ...letter, id: 22, correctionReason: 'Нет печати' }]));
  const [first, second] = screen.getAllByRole('button', { name: 'Загрузить исправленный файл' });
  fireEvent.click(first);
  selectCorrection();
  expect(second).toBeDisabled();
  fireEvent.click(second);
  finish(uploadReply(42));
  await screen.findByText('plan-A.pdf');
  expect(screen.getByText('Причина возврата: Не видна подпись')).toBeTruthy();
  global.fetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, id: 30 }) });
  fireEvent.click(screen.getByRole('button', { name: 'Отправить исправленную версию' }));
  await screen.findByText(/Старый файл сохранён/);
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ fileId: 42, replacesLetterId: 21 });
  expect(screen.getAllByRole('button', { name: 'Загрузить исправленный файл' })).toHaveLength(1);
});

test('closing a correction never converts it into an ordinary outgoing draft', async () => {
  global.fetch = jest.fn(async () => uploadReply(42));
  render(corrections());
  fireEvent.click(screen.getByRole('button', { name: 'Загрузить исправленный файл' }));
  selectCorrection();
  await screen.findByText('plan-A.pdf');
  fireEvent.change(screen.getByRole('textbox', { name: /Комментарий/ }), { target: { value: 'Старый текст' } });
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
  fireEvent.click(screen.getByRole('button', { name: 'Отправить файл' }));
  expect(screen.getByLabelText('Название')).toHaveValue('');
  expect(screen.getByRole('textbox', { name: /Комментарий/ })).toHaveValue('');
  expect(screen.queryByText('plan-A.pdf')).toBeNull();
  expect(screen.getByRole('button', { name: 'Отправить' })).toBeDisabled();
});

test('a late refresh that already has a replacement blocks a stale correction', async () => {
  global.fetch = jest.fn(async () => uploadReply(42));
  const view = render(corrections());
  fireEvent.click(screen.getByRole('button', { name: 'Загрузить исправленный файл' }));
  selectCorrection();
  await screen.findByText('plan-A.pdf');
  view.rerender(corrections([{ ...letter, correctedByLetterId: 23 }]));
  expect(screen.getByRole('button', { name: 'Отправить исправленную версию' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Закрыть' })).toBeEnabled();
});

test('automatic correction title fits the server limit and does not repeat the suffix', async () => {
  render(corrections([{ ...letter, subject: 'А'.repeat(242) + ' — исправлено' }]));
  fireEvent.click(screen.getByRole('button', { name: 'Загрузить исправленный файл' }));
  expect(screen.getByLabelText('Название').value).toBe('А'.repeat(242) + ' — исправлено');
});

test('the same project does not offer a correction to a different customer author', () => {
  render(corrections([{ ...letter, canSubmitCorrection: false }]));
  expect(screen.queryByRole('button', { name: 'Загрузить исправленный файл' })).toBeNull();
  expect(screen.getByText('Исправление может отправить автор исходного письма.')).toBeTruthy();
});

test('a different file updates an automatic title and keeps a manually entered one', async () => {
  global.fetch = jest.fn(async () => uploadReply(42));
  render(corrections());
  await attach();
  const select = name => fireEvent.change(screen.getByLabelText('Файл (до 50 МБ)'),
    { target: { files: [new File(['test'], name)] } });
  select('B.pdf');
  await screen.findByText('B.pdf');
  expect(screen.getByLabelText('Название')).toHaveValue('B.pdf');
  fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Согласованный план' } });
  select('C.pdf');
  await screen.findByText('C.pdf');
  expect(screen.getByLabelText('Название')).toHaveValue('Согласованный план');
});
