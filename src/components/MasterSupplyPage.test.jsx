import React from 'react';
import {fireEvent, render, screen, within} from '@testing-library/react';
import MasterSupplyPage from './MasterSupplyPage';
import SupplyRequestsList from './SupplyRequestsList';
import {parseSupplyItems, supplyRequestOrigin} from '../utils/supplyUtils';

jest.mock('./SupplyRequestForm', () => () => null);
jest.mock('../features/uploads/SupplierDocumentButton', () => () => null);

const request = (id, status) => ({
  id, status, requestedById:7, project:'Учебный объект',
  itemsJson:JSON.stringify([{materialName:'Кабель', quantity:2, unit:'м',
    estimateControl:{status:'over_estimate_need'}}]),
});
const props = {
  user:{id:7, name:'Мастер 7', role:'мастер'}, C:{}, badge:() => ({}),
  supplyCollapsedProjects:{}, parseSupplyItems, supplyRequestOrigin, renderSupplyRequestOrigin:() => null,
};

test.each([true, false])('поставка и проверка сметы различаются, мобильный режим %s', isMobile => {
  const toggle = jest.fn();
  render(<MasterSupplyPage {...props} isMobile={isMobile} setSupplyCollapsedProjects={toggle}
    supplyRequests={[request(1,'В пути'),request(2,'Поставлено'),{...request(3,'В пути'),requestedById:9}]}/>);
  const counts = within(screen.getByRole('region',{name:'Статусы моих заявок'}));
  for (const label of ['В пути','Поставлено']) {
    expect(counts.getByText(label).parentElement.querySelector('b')).toHaveTextContent(/^1$/);
  }
  expect(screen.queryByText(/Требуют проверки/)).not.toBeInTheDocument();
  expect(screen.getAllByText(/Сверх сметы/)).toHaveLength(2);
  expect(screen.getAllByRole('article')).toHaveLength(2);
  fireEvent.click(screen.getByText(/В пути · замечание по смете/));
  fireEvent.click(screen.getByText(/Поставлено · замечание по смете/));
  expect(toggle.mock.calls[0][0]).not.toEqual(toggle.mock.calls[1][0]);
  expect(screen.queryByRole('button',{name:/Утвердить|Запросить КП/})).toBeNull();
});

test('учитывает каждый этап ровно один раз и сохраняет подсказку при пустом списке', () => {
  const statuses = ['Новая','Подтверждена прорабом','Утверждена','КП запрошены',
    'Частично поставлено','Проблема поставки','Отклонена','Отменена'];
  const {rerender} = render(<MasterSupplyPage {...props}
    supplyRequests={statuses.map((status,i) => request(i+1,status))}/>);
  const counts = within(screen.getByRole('region',{name:'Статусы моих заявок'}));
  expect(counts.getByText('В работе').parentElement.querySelector('b')).toHaveTextContent(/^2$/);
  for (const label of ['Утверждено','КП запрошены','Частично поставлено','Проблема поставки','Отклонено','Отменено']) {
    expect(counts.getByText(label).parentElement.querySelector('b')).toHaveTextContent(/^1$/);
  }
  rerender(<MasterSupplyPage {...props} supplyRequests={[]}/>);
  expect(screen.getByText(/Заявок ещё нет/)).toBeVisible();
  expect(screen.queryByRole('region',{name:'Статусы моих заявок'})).toBeNull();
});

test('обычные заявки мастера сохраняют источник, а общая очередь сохраняет группу проверки', () => {
  const delivered = request(1,'Поставлено');
  const {rerender} = render(<MasterSupplyPage {...props}
    supplyRequests={[{...delivered, itemsJson:null, materialName:'Лента'}]}/>);
  expect(screen.getByText(/Вручную/)).toBeVisible();
  expect(screen.queryByText(/замечание по смете/)).toBeNull();
  rerender(<SupplyRequestsList {...props} user={{id:10,role:'снабженец'}}
    statusColors={() => []} list={[delivered,request(2,'В пути')]} supplyCollapsedProjects={{'Учебный объект|review':true}}/>);
  expect(screen.getByText(/Требуют проверки/)).toBeVisible();
  expect(screen.getByText('2 заявки')).toBeVisible();
  expect(screen.queryByRole('article')).toBeNull();
});
