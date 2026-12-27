import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import SupplierCabinetPage from './SupplierCabinetPage';
const props = { API: '/api', C: {}, user: { id: 7, role: 'поставщик', name: 'Поставщик' }, supplierTab: 'requests', suppliers: [], supplierRequisites: {}, supplierOffers: [], supplyRequests: [] };
it.each(['loading', 'error'])('does not claim an empty inbox while %s', status => {
  const reload = jest.fn();
  render(<SupplierCabinetPage {...props} inboxState={{ status, error: 'Сервис недоступен', reload }} />);
  expect(screen.queryByText(/Запросов нет/)).not.toBeInTheDocument();
  expect(screen.getAllByText('—')).toHaveLength(3);
  if (status === 'error') {
    expect(screen.getByRole('alert')).toHaveTextContent('Сервис недоступен');
    fireEvent.click(screen.getByRole('button', { name: 'Обновить заявки' }));
    expect(reload).toHaveBeenCalledTimes(1);
  } else expect(screen.getByRole('status')).toHaveTextContent('Загружаем');
});
it('shows an empty message only after confirmed success', () => {
  render(<SupplierCabinetPage {...props} inboxState={{ status: 'ready', reload: jest.fn() }} />);
  expect(screen.getByText(/Запросов нет/)).toBeInTheDocument();
});
it.each(['deliveries','documents'])('does not report missing %s when the shared inbox failed',supplierTab=>{
 const reload=jest.fn();
 render(<SupplierCabinetPage {...props} supplierTab={supplierTab} inboxState={{status:'error',error:'Сервис недоступен',reload}}/>);
 expect(screen.queryByText(/Отгрузок пока нет|Счетов пока нет/)).not.toBeInTheDocument();
 expect(screen.getByRole('alert')).toHaveTextContent('Сервис недоступен');
 fireEvent.click(screen.getByRole('button',{name:'Обновить документы и отгрузки'}));
 expect(reload).toHaveBeenCalledTimes(1);
});
it.each(['deliveries','documents'])('hides old %s cards while refreshing permissions and data',supplierTab=>{
 render(<SupplierCabinetPage {...props} supplierTab={supplierTab} badge={()=>({})}
  supplierInvoices={[{id:3,invoiceNumber:'PRIVATE OLD INVOICE'}]}
  supplyDeliveries={[{id:2,materialName:'PRIVATE OLD DELIVERY'}]}
  inboxState={{status:'loading',reload:jest.fn()}}/>);
 expect(screen.queryByText(/PRIVATE OLD/)).not.toBeInTheDocument();
 expect(screen.getByRole('status')).toHaveTextContent('Загружаем документы');
 expect(screen.getByRole('button',{name:'Обновить документы и отгрузки'})).toBeDisabled();
});

it('orders refresh uses the same authorized snapshot as the approved count', () => {
 const reload=jest.fn();
 const requests=[{id:1,companyId:2,materialName:'Кабель',quantity:10,unit:'м',companyName:'Заказчик'}];
 const offers=[{id:4,requestId:1,companyId:2,supplierId:3,status:'Утверждено'}];
 const inboxState={status:'ready',reload,requests,offers,deliveries:[],invoices:[]};
 render(<SupplierCabinetPage {...props} supplierTab="orders" supplyRequests={requests} supplierOffers={offers}
  inboxState={inboxState} setSupplierTab={jest.fn()}/>);
 expect(screen.getByText('Утверждено').parentNode).toHaveTextContent('1');
 expect(screen.getByText(/Заказ по КП №4/)).toBeInTheDocument();
 fireEvent.click(screen.getByText('Обновить заказы'));
 expect(reload).toHaveBeenCalledTimes(1);
});

it('переходы поставщика используют тот же список и обновляют входящие ровно один раз', () => {
  const setSupplierTab = jest.fn();
  const reload = jest.fn();
  const offers = [{id:1,requestId:10,companyId:2,status:'Ожидает ответа'}, {id:2,requestId:20,companyId:5,status:'Утверждено'}];
  render(<SupplierCabinetPage {...props} supplierOffers={offers} setSupplierTab={setSupplierTab}
    teamContext={{status:'ready',suppliers:[{role:'manager',name:'Команда А'}]}} inboxState={{status:'ready',reload}}/>);
  expect(screen.queryByText(/карточку нужно связать/)).toBeNull();
  for (const [label,tab] of [['Новых заявок 1','requests'],['Моих предложений 2','offers'],['Утверждено 1','orders'],['К списку компаний','customers']]) {
    fireEvent.click(screen.getByRole('button',{name:label}));
    expect(setSupplierTab).toHaveBeenLastCalledWith(tab);
  }
  expect(reload).toHaveBeenCalledTimes(4);
  expect(screen.queryByRole('button',{name:/Мой каталог|Профиль|Команда/})).toBeNull();
});

it.each(['loading','error'])('при обновлении предложений не видна предыдущая сводка и карточки, %s', status => {
  const reload = jest.fn();
  render(<SupplierCabinetPage {...props} supplierTab="offers" inboxState={{status,reload}}
    supplierOffers={[{id:1,requestId:1,companyId:2,supplierName:'Старое название',status:'Ожидает ответа'}]}/>);
  expect(screen.queryByText(/Старое название|Предложений нет/)).toBeNull();
  expect(screen.getAllByText('—')).toHaveLength(3);
  const retry = screen.getByRole('button',{name:'Обновить предложения'});
  if (status==='loading') expect(retry).toBeDisabled();
  else {
    fireEvent.click(retry);
    expect(reload).toHaveBeenCalledTimes(1);
  }
});
