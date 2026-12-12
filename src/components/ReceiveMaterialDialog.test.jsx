import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import ReceiveMaterialDialog from './ReceiveMaterialDialog';

test('manual receipt opens original review and preserves the current draft', () => {
  const setNewInvoice=jest.fn(),setShowScanInvoice=jest.fn(),setShowScannedInvoiceForm=jest.fn();
  render(<ReceiveMaterialDialog showReceiveDialog C={{}} setShowReceiveDialog={()=>{}}
    setNewInvoice={setNewInvoice} setShowScanInvoice={setShowScanInvoice}
    setShowScannedInvoiceForm={setShowScannedInvoiceForm}/>);
  fireEvent.click(screen.getByRole('button',{name:'Вручную'}));
  expect(setShowScanInvoice).toHaveBeenCalledWith(true);
  expect(setShowScannedInvoiceForm).not.toHaveBeenCalled();
  expect(setNewInvoice.mock.calls[0][0]({location:'Объект',items:[{name:'Цемент'}]}))
    .toEqual({location:'Объект',items:[{name:'Цемент'}],manualReceiptReview:true});
});

test('receive goods offers delivery, scan and manual paths', () => {
  const onChooseDelivery = jest.fn();
  const setShowReceiveDialog = jest.fn();
  const setShowScanInvoice = jest.fn();
  const setNewInvoice = jest.fn();
  render(<ReceiveMaterialDialog showReceiveDialog C={{ text: '#111', textSec: '#444' }} card={{}} btnB={{}} btnG={{}}
    setShowReceiveDialog={setShowReceiveDialog} setShowScanInvoice={setShowScanInvoice}
    setNewInvoice={setNewInvoice} onChooseDelivery={onChooseDelivery} />);
  expect(screen.getByRole('dialog', { name: 'Принять товар' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'По поставке' }));
  expect(onChooseDelivery).toHaveBeenCalledTimes(1);
  expect(setShowScanInvoice).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Сканом накладной' }));
  expect(setShowScanInvoice).toHaveBeenCalledWith(true);
  expect(setNewInvoice.mock.calls.at(-1)[0]({ items: [] })).toEqual({ items: [], manualReceiptReview: false });
});
