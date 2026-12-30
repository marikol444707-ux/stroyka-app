import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import SupplySuppliersPanel from './SupplySuppliersPanel';

jest.mock('./DocumentRecognitionPanel', () => () => null);
const supplier = {id:12,companyId:2,companySupplierLinkId:21,name:'Основной',category:'Прочее'};
const doc = {id:7,companyId:2,supplierId:12};

test.each([
  ['накладная', {invoices:[{...doc,date:'2028-02-29'}]}, '29.02.2028'],
  ['счёт', {supplierInvoices:[{...doc,invoiceDate:'2027-01-01'}]}, '01.01.2027'],
  ['поставка', {supplyDeliveries:[{...doc,receivedAt:'2026-12-31T23:50:00+03:00'}]}, '31.12.2026'],
  ['русская дата', {invoices:[{...doc,date:'03.04.2026'}]}, '03.04.2026'],
  ['нет даты', {invoices:[doc]}, 'без даты'],
])('карточка и последняя операция показывают один календарный день — %s', (_, data, expected) => {
  render(<SupplySuppliersPanel C={{}} card={{}} inp={{}} btnG={{}} btnO={{}} user={{role:'директор'}}
    companyId={2} suppliers={[supplier]} supplierCategories={['Прочее']} newSupplier={{}}
    listSearch="" matchSearch={()=>true} setListSearch={jest.fn()} {...data}/>);
  fireEvent.click(screen.getByText('Основной'));
  expect(screen.getByText('Последняя операция')).toBeInTheDocument();
  expect(screen.getAllByText(expected)).toHaveLength(2);
});
