import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import WarehouseOperationsPanel from './WarehouseOperationsPanel';

const inv={id:71,company_id:4,project:'Склад А',date:'2026-10-13'};
const row={id:21,company_id:4,inventory_id:71,material_name:'Кабель',expected:7,actual:4,unit:'м'};
const source=rows=>({inventory:{...inv,legacy:true},rows});
const props={C:{},warehouseTab:'inventory',inventory:[inv],materials:[],
  companyContext:{mode:'company',selectedCompanyId:4},showPreview:jest.fn()};
const original=global.fetch;
afterEach(()=>{ global.fetch=original; jest.clearAllMocks(); });

test('прежний журнал запрашивает сохранённые позиции выбранной компании только для чтения', async()=>{
  global.fetch=jest.fn(async()=>({ok:true,json:async()=>source([row])}));
  render(<WarehouseOperationsPanel {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'ИНВ-19 · Расхождения'}));
  await waitFor(()=>expect(props.showPreview).toHaveBeenCalledTimes(1));
  expect(props.showPreview.mock.calls[0][0]).toContain('Кабель');
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const [url,options]=global.fetch.mock.calls[0];
  expect(url).toMatch(/\/inventory\/71\/reconciliation$/);
  expect(options.method || 'GET').toBe('GET');
  expect(options.headers['X-Company-Id']).toBe('4');
});

test('прежний журнал не открывает ведомость с чужой строкой или после отказа API', async()=>{
  global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>source([{...row,company_id:7}])})
    .mockResolvedValueOnce({ok:false,status:403});
  render(<WarehouseOperationsPanel {...props}/>);
  const button=screen.getByRole('button',{name:'ИНВ-3 · Опись'});
  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('Проверьте выбранную компанию');
  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось получить позиции');
  expect(props.showPreview).not.toHaveBeenCalled();
});

test('смена компании отменяет незавершённую печать из открытой инвентаризации', async()=>{
  let finish;
  global.fetch=jest.fn(()=>new Promise(resolve=>{finish=resolve;}));
  const view=render(<WarehouseOperationsPanel {...props} inventory={[]} selectedInventory={inv}/>);
  fireEvent.click(screen.getByRole('button',{name:'ИНВ-3 · Опись'}));
  view.rerender(<WarehouseOperationsPanel {...props} inventory={[]} selectedInventory={inv}
    companyContext={{mode:'company',selectedCompanyId:7}}/>);
  expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(true);
  finish({ok:true,json:async()=>source([row])});
  await Promise.resolve();
  await Promise.resolve();
  expect(props.showPreview).not.toHaveBeenCalled();
});

test('пустой факт не превращается в ноль, во время сохранения печать недоступна', async()=>{
  let finish;
  global.fetch=jest.fn(()=>new Promise(resolve=>{finish=resolve;}));
  render(<WarehouseOperationsPanel {...props} inventory={[]} selectedInventory={inv}
    materials={[{id:2,project:inv.project,quantity:7,unit:'м',name:'Кабель'}]}/>);
  const input=screen.getByPlaceholderText('Факт');
  fireEvent.change(input,{target:{value:''}});
  fireEvent.blur(input);
  expect(global.fetch).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:'0'}});
  fireEvent.blur(input);
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).actual).toBe(0);
  const print=screen.getByRole('button',{name:'ИНВ-3 · Опись'});
  expect(print).toBeDisabled();
  finish({ok:true});
  await waitFor(()=>expect(print).toBeEnabled());
});
