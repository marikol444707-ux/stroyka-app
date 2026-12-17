import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import SabyExchange from './SabyExchange';
import AccountingTabsNav from '../../components/AccountingTabsNav';

const original=global.fetch;
afterEach(()=>{global.fetch=original;});
const documentRow={documentId:12,number:'42',kind:'Акт КС-3',party:'ООО Заказчик',stamp:'version',amount:'120.10'};
const data={companyId:2,projectId:3,hasIdentity:true,configured:true,history:[],documents:[documentRow]};
const result=value=>({ok:true,json:async()=>value});
function open() {
  render(<SabyExchange projects={[{id:3,companyId:2,name:'Лицей'},{id:4,companyId:3,name:'Чужой объект'}]} API="" companyId={2}/>);
  expect(screen.queryByText(/Чужой/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Объект/),{target:{value:'3'}});
}

test('Saby tab belongs only to accountant and director',()=>{
  const {rerender}=render(<AccountingTabsNav role="зам_директора"/>);
  expect(screen.queryByText('СБИС')).toBeNull();
  for (const role of ['директор','бухгалтер']) {
    rerender(<AccountingTabsNav role={role}/>);
    expect(screen.getByText('СБИС')).toBeEnabled();
  }
});

test('outgoing draft requires confirmation of the frozen version with pinned company scope',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(result(data)).mockResolvedValueOnce(result({id:9})).mockResolvedValue(result(data));
  open();
  fireEvent.click(await screen.findByText('В СБИС'));
  fireEvent.click(screen.getByText('Создать черновик'));
  expect(global.fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Подтвердить передачу'));
  await screen.findByText(/Черновик создан в СБИС · №9/);
  const [url,req]=global.fetch.mock.calls[1];
  expect(url).toBe('/company-documents/saby/2/3/draft/12');
  expect(req.headers['X-Company-Id']).toBe('2');
  expect(JSON.parse(req.body)).toEqual({stamp:'version',confirm:true});
});

test('manual XML is previewed before any import, with no draft action without API keys',async()=>{
  const manual={...data,configured:false};
  global.fetch=jest.fn().mockResolvedValueOnce(result(manual))
    .mockResolvedValueOnce(result({...documentRow,filename:'upd.xml'}))
    .mockResolvedValueOnce(result({id:25,duplicate:true})).mockResolvedValue(result(manual));
  open();
  const file=new File(['<xml/>'],'upd.xml');
  fireEvent.change(await screen.findByLabelText(/Загрузить из файла/),{target:{files:[file]}});
  const save=await screen.findByText('Сохранить на объекте');
  expect(global.fetch.mock.calls[1][1].body.has('confirmation')).toBe(false);
  fireEvent.click(save);
  await screen.findByText('Запись уже существует · №25');
  expect(global.fetch.mock.calls[2][1].body.get('confirmation')).toBe('version');
  await waitFor(()=>expect(screen.getByText('В СБИС')).toBeEnabled());
  fireEvent.click(screen.getByText('В СБИС'));
  expect(screen.getByText('Скачать оригинал')).toBeEnabled();
  expect(screen.queryByText('Создать черновик')).toBeNull();
});
