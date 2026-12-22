import React from 'react';
import {render, fireEvent, screen, waitFor} from '@testing-library/react';
import ProjectStockReturn from './ProjectStockReturn';

test('storekeeper returns a batch from the selected project without a supplier', async () => {
  const flag = process.env.REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED;
  const original = global.fetch;
  const crypto = window.crypto;
  Object.defineProperty(window, 'crypto', {configurable:true, value:{randomUUID: () => 'b5449ce9-be1d-4ceb-acc4-bca9e25ff54f'}});
  process.env.REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED = 'true';
  const list = [11,12].map(id => ({id, companyId:2, projectId:8, materialName:'Материал '+id, unit:'м',
    lotId:id, netQuantity:2, returnedQuantity:1, quantity:3}));
  global.fetch = jest.fn(async (path, options) => ({ok:true,json:async () => options.method === 'POST'
    ? {ok:true,requestId:JSON.parse(options.body).requestId,items:list.map((row,i) => ({...row,
        returns:[{id:20+i,movementId:30+i,quantity:JSON.parse(options.body).rows[i].quantity}]}))} : {items:list}}));
  try {
    const refreshData = jest.fn();
    render(<ProjectStockReturn user={{id:5}} API="/api" companyContext={{mode:'company',selectedCompanyId:2,
      selectedCompany:{companyId:2,role:'кладовщик'}}} projects={[{companyId:2,id:8,name:'Школа'},{companyId:3,id:9,name:'Чужой'}]} refreshData={refreshData}/>);
    fireEvent.click(screen.getByText('Возврат остатков с объекта'));
    expect(screen.queryByText('Чужой')).toBeNull();
    fireEvent.change(screen.getByRole('combobox'), {target:{value:'8'}});
    const inputs = await screen.findAllByPlaceholderText('Количество');
    const save = screen.getByText('Принять на основной склад');
    fireEvent.change(inputs[0],{target:{value:'3'}});
    expect(save).toBeDisabled();
    fireEvent.change(inputs[0],{target:{value:'1,5'}});
    fireEvent.change(inputs[1],{target:{value:'1'}});
    fireEvent.click(save);
    await waitFor(() => expect(refreshData).toHaveBeenCalled());
    const sent = JSON.parse(global.fetch.mock.calls[1][1].body);
    expect(sent.rows).toEqual([{allocationId:11,quantity:'1.5'},{allocationId:12,quantity:'1'}]);
    expect(sent).toMatchObject({companyId:2,projectId:8});
    expect(sent.supplierId).toBeUndefined();
  } finally {
    global.fetch = original;
    Object.defineProperty(window, 'crypto', {configurable:true, value:crypto});
    if (flag === undefined) delete process.env.REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED;
    else process.env.REACT_APP_WAREHOUSE_DISTRIBUTION_ENABLED = flag;
  }
});

test.each([
  ['другая компания', {companyId:9}], ['другой объект', {projectId:9}],
  ['другая выдача', {id:12}], ['нет движения', {returns:[]}],
  ['неверное количество', {returns:[{id:20,movementId:30,quantity:'2'}]}],
  ['нет номера движения', {returns:[{id:20,quantity:'1.5'}]}],
])('возврат с объекта не подтверждён, повтор с тем же номером — %s', async (_, mismatch) => {
  const original = global.fetch;
  const scope = 'project-return:5:2';
  const body = {companyId:2,projectId:8,requestId:'b5449ce9-be1d-4ceb-acc4-bca9e25ff54f',
    reason:'Возврат остатков с объекта',rows:[{allocationId:11,quantity:'1.50'}]};
  const row = {id:11,companyId:2,projectId:8,materialName:'Кабель',unit:'м',lotId:4,
    quantity:'2',netQuantity:'0.5',returnedQuantity:'1.5',returns:[{id:20,movementId:30,quantity:'1.5'}]};
  sessionStorage.setItem(scope, JSON.stringify(body));
  const attempts = [];
  global.fetch = jest.fn(async (_, options) => {
    if (options.method !== 'POST') return {ok:true,json:async () => ({items:[row]})};
    attempts.push(JSON.parse(options.body));
    return {ok:true,json:async () => ({ok:true,requestId:body.requestId,items:[attempts.length === 1 ? {...row,...mismatch} : row]})};
  });
  try {
    const refreshData = jest.fn();
    render(<ProjectStockReturn enabled user={{id:5}} API="/api" companyContext={{mode:'company',selectedCompanyId:2,
      selectedCompany:{companyId:2,role:'кладовщик'}}} projects={[{companyId:2,id:8,name:'Школа'}]} refreshData={refreshData}/>);
    const replay = await screen.findByText('Проверить возврат');
    await waitFor(() => expect(replay).toBeEnabled());
    fireEvent.click(replay);
    expect(await screen.findByText(/Ответ склада не подтверждён/)).toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem(scope))).toEqual(body);
    expect(refreshData).not.toHaveBeenCalled();
    fireEvent.click(replay);
    await waitFor(() => expect(refreshData).toHaveBeenCalledTimes(1));
    expect(attempts).toEqual([body,body]);
    expect(sessionStorage.getItem(scope)).toBeNull();
  } finally {
    global.fetch = original;
    sessionStorage.removeItem(scope);
  }
});

test('повреждённый возврат не отправляется и не перезаписывается', () => {
  const scope = 'project-return:5:2';
  const damaged = JSON.stringify({companyId:2,projectId:8,requestId:'b5449ce9-be1d-4ceb-acc4-bca9e25ff54f',
    rows:[{allocationId:11,quantity:{}}]});
  sessionStorage.setItem(scope,damaged);
  try {
    render(<ProjectStockReturn enabled user={{id:5}} API="/api" companyContext={{mode:'company',selectedCompanyId:2,
      selectedCompany:{companyId:2,role:'кладовщик'}}}/>);
    expect(screen.getByText('Возврат остатков с объекта')).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Сверьте историю');
    expect(sessionStorage.getItem(scope)).toBe(damaged);
  } finally { sessionStorage.removeItem(scope); }
});
