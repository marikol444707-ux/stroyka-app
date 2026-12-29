import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import SupplyRequestsList from './SupplyRequestsList';

function rows(project, count, first = 1) {
  return Array.from({length:count}, (_, index) => ({
    id:first + index, project, status:'Утверждена', materialName:'Кабель', companyId:2,
  }));
}

function view(extra = {}) {
  return <SupplyRequestsList C={{}} card={{}} badge={()=>({})} statusColors={()=>[]}
    user={{id:4, name:'Снабжение', role:'снабженец'}} isMobile supplyCollapsedProjects={{}}
    parseSupplyItems={()=>[]} renderSupplyRequestOrigin={()=>null} supplyRequestOrigin={()=>null}
    supplierOffers={[]} list={rows('Цех', 21)} {...extra}/>;
}

const more = project => screen.getByLabelText(new RegExp('Показать ещё.*' + project));
const card = id => document.getElementById('supply-request-' + id);

test('на телефоне продолжение относится только к выбранной группе и доходит до последней заявки', () => {
  const openRequestKpModal = jest.fn();
  const list = [...rows('Цех',41), ...rows('Склад',21,101)];
  render(view({list, openRequestKpModal}));
  expect(card(20)).toBeInTheDocument();
  expect(card(21)).toBeNull();
  fireEvent.click(more('Цех'));
  expect(card(40)).toBeInTheDocument();
  expect(card(41)).toBeNull();
  expect(card(121)).toBeNull();
  fireEvent.click(more('Цех'));
  fireEvent.click(more('Склад'));
  expect(card(41)).toBeInTheDocument();
  expect(card(121)).toBeInTheDocument();
  expect(screen.queryByLabelText(/Показать ещё/)).toBeNull();
  expect(openRequestKpModal).not.toHaveBeenCalled();
});

test('выбранная заявка идёт первой без дублей, на компьютере список полный', () => {
  const list = rows('Цех',21);
  const {container,rerender} = render(view({list, supplyExpandedId:21}));
  expect(container.querySelector('article')).toBe(card(21));
  expect(card(20)).toBeNull();
  fireEvent.click(more('Цех'));
  expect(container.querySelectorAll('article')).toHaveLength(21);
  expect(card(20)).toHaveFocus();
  expect(card(20)).toBeInTheDocument();
  expect(container.querySelectorAll('#supply-request-21')).toHaveLength(1);
  rerender(view({list, isMobile:false, supplyExpandedId:null}));
  expect(container.querySelector('article')).toBe(card(1));
  expect(card(21)).toBeInTheDocument();
  expect(screen.queryByLabelText(/Показать ещё/)).toBeNull();
});

test('при смене компании размер списка сбрасывается, фильтр не возвращает старые заявки', () => {
  const scope = selectedCompanyId => ({selectedCompanyId, selectedCompany:{role:'кладовщик'}});
  const {rerender} = render(view({companyContext:scope(2)}));
  fireEvent.click(more('Цех'));
  expect(card(21)).toBeInTheDocument();
  const list = rows('Цех',21,51).map(row=>({...row,companyId:3}));
  rerender(view({list,companyContext:scope(3)}));
  expect(card(21)).toBeNull();
  expect(card(71)).toBeNull();
  fireEvent.click(more('Цех'));
  expect(card(71)).toBeInTheDocument();
  rerender(view({list:list.slice(0,1),companyContext:scope(3)}));
  expect(card(71)).toBeNull();
  expect(card(51)).toBeInTheDocument();
});

test('разные этапы мастера на одном объекте раскрываются отдельно', () => {
  const list = [...rows('Цех',21), ...rows('Цех',21,101)];
  const groupRequest = row => {
    const label = row.id > 100 ? 'В пути' : 'Принято';
    return {key:row.project + '|' + label, project:row.project, label, bucket:'review'};
  };
  const props = {list,groupRequest,user:{id:8,role:'мастер',name:'Мастер'}};
  const {rerender} = render(view(props));
  fireEvent.click(more('В пути'));
  expect(card(121)).toBeInTheDocument();
  expect(card(21)).toBeNull();
  rerender(view({...props, supplyCollapsedProjects:{'Цех|В пути':true}}));
  expect(card(101)).toBeNull();
  fireEvent.click(more('Принято'));
  expect(card(21)).toBeInTheDocument();
  expect(card(121)).toBeNull();
});

test('продолжение переводит фокус на первую добавленную заявку, даже если кнопка исчезла', () => {
  const list = [...rows('Цех',41), ...rows('Склад',21,101)];
  const {rerender} = render(view({list}));
  const first = more('Цех');
  first.focus();
  fireEvent.click(first);
  expect(card(21)).toHaveFocus();
  expect(card(21)).toHaveAttribute('tabindex','-1');

  more('Цех').focus();
  fireEvent.click(more('Цех'));
  expect(card(41)).toHaveFocus();
  more('Склад').focus();
  rerender(view({list:[...list]}));
  expect(more('Склад')).toHaveFocus();
  fireEvent.click(more('Склад'));
  expect(card(121)).toHaveFocus();
});
