import React, {useState} from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import {CompanyTimeZone} from '../../utils/moscowTime';
import SupplierCabinetPage from './SupplierCabinetPage';
import {createOfferInvoiceForm, createShipmentForm} from './supplyInitialForms';

function Cabinet({shipped = false}) {
  const [invoicingOfferId, setInvoicingOfferId] = useState(null);
  const [newOfferInvoice, setNewOfferInvoice] = useState(createOfferInvoiceForm);
  const [shippingOfferId, setShippingOfferId] = useState(null);
  const [shipmentForm, setShipmentForm] = useState(createShipmentForm);
  const link = {companyId:1, supplierId:8, offerId:70, requestId:31};
  return <SupplierCabinetPage API="/api" C={{}} badge={()=>({})} user={{id:7,role:'поставщик'}}
    supplierTab="requests" suppliers={[]} supplierRequisites={{}}
    supplierOffers={[{...link,id:70,status:'Утверждено',paymentTerms:'Постоплата',totalPrice:200}]}
    supplyRequests={[{id:31,companyId:1,companyName:'Тест',materialName:'Кабель',quantity:2,unit:'м',project:'Объект'}]}
    supplyDeliveries={shipped ? [{...link,id:16,materialName:'Кабель',unit:'м',shippedQuantity:1,receivedQuantity:1,status:'Принято'}] : []}
    supplierInvoices={shipped ? [{...link,id:144,status:'На утверждении',amount:200}] : []}
    parseSupplyItems={r=>[r]} invoicingOfferId={invoicingOfferId} setInvoicingOfferId={setInvoicingOfferId}
    newOfferInvoice={newOfferInvoice} setNewOfferInvoice={setNewOfferInvoice}
    shippingOfferId={shippingOfferId} setShippingOfferId={setShippingOfferId}
    shipmentForm={shipmentForm} setShipmentForm={setShipmentForm}/>;
}

beforeEach(() => {
  window.history.replaceState({}, '', '/app?supplyRequestId=31');
  jest.useFakeTimers().setSystemTime(new Date('2026-12-31T20:59:59Z'));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  window.history.replaceState({}, '', '/app');
});

it('defaults both documents to the Moscow day and respects explicit dates', () => {
  expect(createShipmentForm().waybillDate).toBe('2026-12-31');
  expect(createOfferInvoiceForm().invoiceDate).toBe('2026-12-31');
  jest.setSystemTime(new Date('2026-12-31T21:00:00Z'));
  expect(createShipmentForm().waybillDate).toBe('2027-01-01');
  expect(createOfferInvoiceForm().invoiceDate).toBe('2027-01-01');
  expect(createShipmentForm({waybillDate:'2026-12-20'}).waybillDate).toBe('2026-12-20');
  expect(createOfferInvoiceForm({invoiceDate:''}).invoiceDate).toBe('');
});

it('sets the invoice date on opening, leaving a manual change intact', () => {
  render(<Cabinet/>);
  jest.setSystemTime(new Date('2026-12-31T21:00:00Z'));
  fireEvent.click(screen.getByRole('button',{name:/Выставить счёт/}));
  const date = screen.getByLabelText('Дата счёта');
  expect(date).toHaveValue('2027-01-01');
  fireEvent.change(date,{target:{value:'2026-12-27'}});
  fireEvent.change(screen.getByPlaceholderText(/^Описание/),{target:{value:'Проверка'}});
  expect(date).toHaveValue('2026-12-27');
});

it('uses the selected calendar when opening a shipment for the remainder', () => {
  const original = Object.getOwnPropertyDescriptor(window, 'crypto');
  Object.defineProperty(window,'crypto',{configurable:true,value:{randomUUID:()=> '12345678-1234-4234-8234-123456789012'}});
  try {
    render(<CompanyTimeZone.Provider value="Asia/Yekaterinburg"><Cabinet shipped/></CompanyTimeZone.Provider>);
    fireEvent.click(screen.getByRole('button',{name:/Отгрузить остаток/}));
    expect(screen.getByLabelText('Дата накладной')).toHaveValue('2027-01-01');
    expect(screen.getByLabelText('Отгрузить: Кабель')).toHaveValue(1);
  } finally {
    if (original) Object.defineProperty(window,'crypto',original);
    else delete window.crypto;
  }
});
