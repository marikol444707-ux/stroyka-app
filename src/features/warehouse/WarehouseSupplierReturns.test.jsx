import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import WarehouseSupplierReturns from './WarehouseSupplierReturns';

const invoice = (id, companyId = 2) => ({
  id, companyId, number: 'Н-' + id, location: 'Основной склад', warehouseTarget: 'main',
  mainReturnLines: [{ index: 0, name: 'Кабель', unit: 'м', pending: 0 }],
});
const delivery = {
  id: 7, companyId: 2, materialName: 'Гипс', project: 'QA · Штукатурка',
  goodsReturnAvailable: true, status: 'Принято', qualityStatus: 'Принято',
};

test.each(['кладовщик', 'снабженец', 'зам_директора', 'директор'])('%s sees supplier returns for every invoice', role => {
  render(
    <WarehouseSupplierReturns
      API=""
      user={{ role, companyId: 2 }}
      companyContext={{ mode: 'company', selectedCompanyId: 2, selectedCompany: { role } }}
      invoices={[invoice(5), invoice(8), invoice(9, 3)]}
      supplyDeliveries={[delivery, { ...delivery, id: 8, companyId: 4 }]}
      btnG={{}}
      btnB={{}}
      card={{}}
      C={{ textSec: '#666' }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Возврат поставщику' }));
  expect(screen.getByText(/накладная № Н-5/)).toBeInTheDocument();
  expect(screen.getByText(/накладная № Н-8/)).toBeInTheDocument();
  expect(screen.queryByText(/Н-9/)).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Возврат поставщику' }).length).toBeGreaterThan(1);
  expect(screen.getByText(/^Гипс/)).toBeInTheDocument();
});

test.each(['прораб', 'главный_инженер', 'бухгалтер'])('%s does not get the warehouse supplier return control', role => {
  render(
    <WarehouseSupplierReturns
      user={{ role }}
      companyContext={{ mode: 'company', selectedCompanyId: 2, selectedCompany: { role } }}
      invoices={[invoice(5)]}
      supplyDeliveries={[delivery]}
    />,
  );
  expect(screen.queryByRole('button', { name: 'Возврат поставщику' })).toBeNull();
});

test.each(['кладовщик', 'зам_директора'])('%s • N254 posts one confirmed act across stock and linked receipts', async role => {
  const refreshData = jest.fn();
  const original = global.fetch;
  const uuid = jest.spyOn(require('../../utils/commandUuid'), 'commandUuid').mockReturnValue('batch-id');
  const stock = { id: 41, companyId: 2, number: 'QA-ПРИХ-1', status: 'Принята', location: 'Основной склад',
    stockReturnLines: [{ index: 0, lotId: 71, name: 'QA цемент тест', unit: 'шт', available: '7', returned: '0' }] };
  const billed = { ...invoice(42), supplierId: 9, mainReturnLines: [
    { index: 0, name: 'Кабель', unit: 'м', pending: 0 }, { index: 2, name: 'Труба', unit: 'м', pending: 0 },
  ] };
  const posts = [];
  global.fetch = jest.fn(async (path, options) => {
    if (options.method === 'POST') {
      posts.push(JSON.parse(options.body));
      if (posts.length === 1) throw new TypeError('network');
      return { ok: true, json: async () => ({ items: [{ id: 5 }, { id: 6 }] }) };
    }
    return { ok: true, json: async () => ({ canReturn: true, lotId: 87, warehouseInvoiceId: 42,
      invoiceLineIndex: 2, available: '4', returned: '1', unit: 'м' }) };
  });
  try {
    render(<WarehouseSupplierReturns API="/api" user={{ role: 'прораб', companyId: 3 }}
      companyContext={{ mode: 'company', selectedCompanyId: 2, selectedCompany: { role } }}
      suppliers={[{ id: 9, companyId: 2, name: 'Наш' }, { id: 10, companyId: 3, name: 'Чужой' }]}
      invoices={[stock, billed, { ...stock, id: 43, status: 'Аннулирована', number: 'Отменена' }]}
      refreshData={refreshData} />);
    fireEvent.click(screen.getByRole('button', { name: 'Возврат поставщику' }));
    expect(screen.queryByText('Чужой')).toBeNull();
    expect(screen.queryByText(/Отменена/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/QA-ПРИХ-1.*QA цемент тест/));
    fireEvent.change(screen.getByLabelText(/Количество до 7/), { target: { value: '2' } });
    expect(screen.getByLabelText(/Подтверждаю передачу/)).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Поставщик из справочника/), { target: { value: '9' } });
    fireEvent.click(screen.getByLabelText(/строка 3 · Труба/));
    fireEvent.change(await screen.findByLabelText(/Количество до 4/), { target: { value: '1,5' } });
    fireEvent.change(screen.getByLabelText('Номер акта'), { target: { value: 'А-7' } });
    fireEvent.change(screen.getByLabelText('Дата передачи'), { target: { value: '2026-12-20' } });
    const send = screen.getByRole('button', { name: 'Провести акт · строк 2' });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Подтверждаю передачу/));
    fireEvent.click(send);
    expect(await screen.findByRole('alert')).toHaveTextContent('Нет ответа');
    fireEvent.click(send);
    expect(await screen.findByRole('status')).toHaveTextContent('Долг и оплаты не изменились');
    expect(posts).toHaveLength(2);
    expect(posts[0]).toEqual(posts[1]);
    expect(uuid).toHaveBeenCalledTimes(1);
    expect(posts[0]).toEqual({ requestId: 'batch-id', confirmed: true, supplierId: 9,
      documentNumber: 'А-7', documentDate: '2026-12-20', rows: [
        { warehouseInvoiceId: 41, lineIndex: 0, lotId: 71, stockOnly: true, quantity: '2', expectedReturned: '0' },
        { warehouseInvoiceId: 42, lineIndex: 2, lotId: 87, quantity: '1,5', expectedReturned: '1' },
      ] });
    expect(global.fetch).toHaveBeenLastCalledWith('/api/companies/2/supplier-returns/batch',
      expect.objectContaining({ headers: expect.objectContaining({ 'X-Company-Id': '2' }) }));
    expect(refreshData).toHaveBeenCalledTimes(1);
  } finally { global.fetch = original; uuid.mockRestore(); }
});

test.each([{selectedCompany:null},{loading:true},{readOnly:true},{error:'Нет доступа'},{selectedCompany:{role:'директор',companyId:3}},
  {selectedCompany:{role:'директор',companyId:2,active:false}}])('block a stale or unavailable company %j', override=>{
  render(<WarehouseSupplierReturns user={{id:1,role:'директор'}} invoices={[invoice(8)]}
    companyContext={{mode:'company',selectedCompanyId:2,selectedCompany:{role:'директор'},...override}}/>);
  expect(screen.queryByText('Возврат поставщику')).toBeNull();
});

test.each([{}, {items:[]}, {items:[{id:0}]}, {items:[{id:7}],ok:false}, {items:[{id:7},{id:8}]}])(
  'the whole act needs confirmation and a failed reload does not suggest a second POST %j', async reply=>{
    const original=global.fetch;
    const uuid=jest.spyOn(require('../../utils/commandUuid'),'commandUuid').mockReturnValue('batch-id');
    const refreshData=jest.fn().mockRejectedValue(new TypeError('network'));
    const stock={...invoice(8),supplierId:9,mainReturnLines:[],stockReturnLines:[
      {index:0,lotId:71,name:'Труба',unit:'м',available:'10',returned:'0'}]};
    global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>reply})
      .mockResolvedValueOnce({ok:true,json:async()=>({items:[{id:7}]})});
    try {
      render(<WarehouseSupplierReturns user={{id:1,role:'кладовщик'}} invoices={[stock]}
        companyContext={{mode:'company',selectedCompanyId:2,selectedCompany:{role:'кладовщик'}}}
        refreshData={refreshData} suppliers={[{id:9,companyId:2,name:'Наш'}]}/>);
      fireEvent.click(screen.getByText('Возврат поставщику'));
      fireEvent.click(screen.getByLabelText(/строка 1 · Труба/));
      for(const [field,value] of [[/Количество до 10/,'3'],['Номер акта','А-1'],['Дата передачи','2026-12-20']]){
        fireEvent.change(screen.getByLabelText(field),{target:{value}});
      }
      fireEvent.click(screen.getByLabelText(/Подтверждаю передачу/));
      const send=screen.getByText(/Провести акт/);
      fireEvent.click(send);
      await screen.findByRole('alert');
      expect(screen.queryByText(/Акт проведён/)).toBeNull();
      expect(screen.getByLabelText('Номер акта')).toHaveValue('А-1');
      expect(refreshData).not.toHaveBeenCalled();
      fireEvent.click(send);
      expect(await screen.findByRole('status')).toHaveTextContent(/Акт проведён.*Обновите/);
      expect(screen.queryByText(/Повторите/)).toBeNull();
      expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[0][1].body);
    } finally {global.fetch=original; uuid.mockRestore();}
  });
