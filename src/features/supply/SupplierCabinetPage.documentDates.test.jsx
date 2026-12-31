import React from 'react';
import {render, screen} from '@testing-library/react';
import SupplierCabinetPage from './SupplierCabinetPage';

const invoice = {id:77, invoiceNumber:'Т-77', companyId:1, supplierId:8, amount:200, projectName:'Объект'};
const shipment = {id:12, companyId:1, supplierId:8, status:'В пути'};
function documents(fields, deliveries = []) {
  render(<SupplierCabinetPage API="/api" C={{}} badge={()=>({})} user={{id:7,role:'поставщик'}}
    supplierTab="documents" suppliers={[]} supplierRequisites={{}} supplierOffers={[]} supplyRequests={[]}
    supplyDeliveries={deliveries} supplierInvoices={[{...invoice,...fields}]} parseSupplyItems={r=>[r]}/>);
}

it('formats both business dates without shifting days or hiding an existing waybill', () => {
  documents({invoiceDate:'2028-02-29',warehouse_invoice_date:'2028-03-01',warehouseInvoiceNumber:'СК-77',
    deliveryStatus:'В пути'});
  expect(screen.getByText(/^29\\.02\\.2028 · .*Склад объекта «Объект»$/)).toBeVisible();
  expect(screen.getByText('Дата: 01.03.2028')).toBeVisible();
  expect(screen.getByText('СК-77')).toBeVisible();
  expect(screen.queryByText('Ожидается приёмка')).not.toBeInTheDocument();
});

it('distinguishes a shipment in transit from a missing link, even before the invoice status arrives', () => {
  documents({deliveryId:12,deliveryIds:[12],invoiceDate:'12.01.2027'}, [shipment]);
  expect(screen.getByText(/^12\.01\.2027 · /)).toBeVisible();
  expect(screen.getByText('Ожидается приёмка')).toBeVisible();
  expect(screen.getByText('В пути')).toBeVisible();
  expect(screen.queryByText('не связана')).not.toBeInTheDocument();
});

it('keeps explicit receipt status and does not infer a warehouse record after acceptance', () => {
  documents({deliveryId:12,deliveryStatus:'Принято'}, [shipment]);
  expect(screen.getByText('Принято')).toBeVisible();
  expect(screen.getByText('не связана')).toBeVisible();
  expect(screen.queryByText(/Ожидается приёмка|^Дата:|^·/)).not.toBeInTheDocument();
});

it('keeps multiple shipments separate', () => {
  documents({deliveryIds:[12,13]}, [shipment,{...shipment,id:13,status:'Принято'}]);
  expect(screen.getByText('По отдельным поставкам')).toBeVisible();
  expect(screen.getByText(/Поставка №12 · В пути/)).toBeVisible();
  expect(screen.getByText(/Поставка №13 · Принято/)).toBeVisible();
});

it('does not borrow a delivery status from a different company', () => {
  documents({deliveryId:12}, [{...shipment,companyId:2}]);
  expect(screen.getByText('не связана')).toBeVisible();
  expect(screen.queryByText(/Ожидается приёмка|В пути/)).not.toBeInTheDocument();
});
