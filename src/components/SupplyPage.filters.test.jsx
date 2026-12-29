import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import SupplyPage from './SupplyPage';
import { matchSearchFields } from '../utils/appRuntimeUtils';
import { parseSupplyItems, supplyRequestOrigin } from '../utils/supplyUtils';

const requests = ['Кабель','Труба','Крепёж'].map((materialName,index) => ({
  id:index+1, companyId:2, project:'Цех', materialName, quantity:1, unit:'м',
  createdBy:'Мастер', status:index === 2 ? 'Новая' : 'Утверждена',
}));

function Page({role = 'снабженец', initial = '', ...extra}) {
  const [query, setQuery] = React.useState(initial);
  const [tab, setTab] = React.useState('approved');
  return <SupplyPage C={{}} user={{id:5,name:'Пользователь',role}}
    companyContext={{mode:'company',selectedCompanyId:2,selectedCompany:{role}}}
    supplyTab={tab} setSupplyTab={setTab} setShowForm={()=>{}} setShowSupplyForm={()=>{}}
    supplyRequests={requests} supplyCollapsedProjects={{}} supplierOffers={[]} badge={()=>({})}
    parseSupplyItems={parseSupplyItems} supplyRequestOrigin={supplyRequestOrigin}
    renderSupplyRequestOrigin={()=>null} listSearch={query} setListSearch={setQuery}
    matchSearch={matchSearchFields} {...extra}/>;
}

const reset = () => screen.queryByRole('button',{name:'Сбросить фильтры заявок'});
const search = () => screen.getByLabelText('Поиск по материалу, объекту, автору');

test.each(['снабженец','кладовщик'])('поиск и источник можно сбросить, не покидая утверждённые заявки (%s)', role => {
  render(<Page role={role} initial="кабель"/>);
  expect(screen.getByText('Найдено 1 из 2')).toBeInTheDocument();
  expect(screen.getByText('Кабель')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:/Из сметы/}));
  expect(screen.queryByText('Заявок нет')).toBeNull();
  expect(screen.getByText(/Нет совпадений/)).toBeVisible();
  fireEvent.click(reset());
  expect(search()).toHaveFocus();
  expect(search()).toHaveValue('');
  expect(screen.getByRole('button',{name:/Утверждённые/})).toHaveAttribute('aria-pressed','true');
  expect(screen.getByText('Кабель')).toBeVisible();
  expect(screen.getByText('Труба')).toBeVisible();
  expect(screen.queryByText('Крепёж')).toBeNull();
  expect(reset()).toBeNull();
});

test('пустая вкладка и загрузка не показывают сообщение о фильтрах', () => {
  const {rerender} = render(<Page initial="бетон" loading/>);
  expect(screen.getByText('Загрузка…')).toBeVisible();
  expect(reset()).toBeNull();
  rerender(<Page supplyRequests={[requests[2]]} initial="бетон"/>);
  expect(screen.getByText('Заявок нет')).toBeVisible();
  expect(reset()).toBeNull();
  expect(screen.queryByText(/Нет совпадений/)).toBeNull();
});

test('сброс восстанавливает только свои заявки мастера', () => {
  const own = {...requests[0],requestedById:5};
  render(<Page role="мастер" initial="труба" supplyRequests={[own,requests[1]]}/>);
  expect(screen.getByText(/Нет совпадений/)).toBeVisible();
  fireEvent.click(reset());
  expect(screen.getByText('Кабель')).toBeVisible();
  expect(screen.queryByText('Труба')).toBeNull();
});
