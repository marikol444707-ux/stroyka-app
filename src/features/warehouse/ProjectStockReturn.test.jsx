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
    ? {ok:true,requestId:JSON.parse(options.body).requestId,items:list} : {items:list}}));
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
