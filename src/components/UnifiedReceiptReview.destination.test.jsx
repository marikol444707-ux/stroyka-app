import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import UnifiedReceiptReview from './UnifiedReceiptReview';

const scan = {
  companyId: 7, location: 'Лицей', originalUrls: ['/original'],
  parsed: {documentType:'waybill', number:'12', date:'2026-10-18', supplierInn:'123',buyerInn:'456',
    items:[{name:'Цемент',unit:'т',quantity:10}]},
};

beforeEach(() => { global.fetch = jest.fn(); });
afterEach(() => jest.restoreAllMocks());

test('direct linked main delivery shows destination and cannot post quantity', () => {
  render(<UnifiedReceiptReview API="/api" scan={{...scan, originalUrls:[],
    delivery:{id:5,project:'Лицей',deliveryWarehouseTarget:'main',materialName:'Цемент',shippedQuantity:10,unit:'т'}}}/>);
  expect(screen.getByText('Склад назначения: Основной склад')).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Физическая приёмка пока недоступна');
  expect(screen.queryByRole('button',{name:'Подтвердить приёмку'})).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});

test('server matched main destination retains project but cannot post stock yet', async () => {
  fetch.mockResolvedValue({ok:true,json:async()=>({status:'match',postingAllowed:false,matchedBatch:{
    project:'Лицей',projectId:12,companyId:7,deliveryWarehouseTarget:'main',waybillNumber:'12',
    lines:[{id:5,materialName:'Цемент',unit:'т',shippedQuantity:10}]}})});
  render(<UnifiedReceiptReview API="/api" scan={scan}/>);
  expect(await screen.findByText('Склад назначения: Основной склад')).toBeInTheDocument();
  expect(screen.getByText('Объект учёта: Лицей')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Фактически принято: Цемент'),{target:{value:'10'}});
  fireEvent.click(screen.getByRole('checkbox'));
  const button = screen.getByRole('button',{name:'Подтвердить фактическую приёмку'});
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body).project).toBe('Лицей');
});
