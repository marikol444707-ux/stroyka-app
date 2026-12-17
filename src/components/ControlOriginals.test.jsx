import React from 'react';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import ControlOriginals from './ControlOriginals';

const row={documentId:7,docType:'Акт',fileId:9,number:'1',version:'2/3',requestId:4,requesterId:12,requester:'Инспектор'};
const response = state => ({ok:true,json:async()=>[{...row,state}]});
const original = global.fetch;
afterEach(()=>{global.fetch=original;});

test('only one request, then the inspector must wait for the director',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(response(null)).mockResolvedValueOnce({ok:true})
    .mockResolvedValueOnce(response('pending'));
  render(<ControlOriginals projectId={6} docs={[{id:7}]}/>);
  const request=await screen.findByText('Запросить у директора');
  fireEvent.click(request);
  fireEvent.click(request);
  await screen.findByText('У директора на согласовании');
  expect(global.fetch).toHaveBeenCalledTimes(3);
  expect(global.fetch.mock.calls[1][0]).toMatch(/control-originals\/6\/7\/request$/);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByText('Скачать один раз')).toBeNull();
});

test('director approves or rejects the exact request and file version',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(response('pending')).mockResolvedValueOnce({ok:true})
    .mockResolvedValueOnce({ok:true,json:async()=>[]});
  render(<ControlOriginals director projectId={6} docs={[{id:7}]}/>);
  await screen.findByText(/Инспектор/);
  expect(screen.getByRole('link').getAttribute('href')).toBe('/tenant-files/9/content');
  expect(screen.getByText('Отказать')).toBeEnabled();
  fireEvent.click(screen.getByText('Разрешить один раз'));
  await waitFor(()=>expect(screen.queryByText('Отказать')).toBeNull());
  expect(global.fetch.mock.calls[1][0]).toMatch(/control-originals\/6\/7\/approve$/);
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({fileId:9,version:'2/3',requestId:4});
});

test('consumed permission does not offer a second download',async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce(response('approved'))
    .mockResolvedValueOnce({ok:false,json:async()=>({detail:'Нет разрешения'})})
    .mockResolvedValueOnce(response('issued'));
  render(<ControlOriginals projectId={6} docs={[{id:7}]}/>);
  fireEvent.click(await screen.findByText('Скачать один раз'));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByText('Обновить статус'));
  await screen.findByText('Оригинал выдан');
  expect(screen.queryByText('Скачать один раз')).toBeNull();
});

test('print only selected approvals and never fetch raw files on packet refusal',async()=>{
  const list=[{...row,state:'approved'},{...row,state:'pending',documentId:8,requestId:10}];
  global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>list})
    .mockResolvedValueOnce({ok:false,json:async()=>({detail:'Оригинал изменился'})});
  render(<ControlOriginals projectId={6} docs={[{id:7},{id:8}]}/>);
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(screen.getByText(/Подготовить к печати/));
  await screen.findByRole('alert');
  expect(global.fetch).toHaveBeenCalledTimes(2);
  const [url,request]=global.fetch.mock.calls[1];
  expect(url).toMatch(/control-originals\/6\/print$/);
  expect(JSON.parse(request.body)).toEqual({items:[{documentId:7,requestId:4,fileId:9,version:'2/3'}]});
});
