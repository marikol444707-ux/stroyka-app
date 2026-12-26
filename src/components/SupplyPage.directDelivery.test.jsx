import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import SupplyPage from './SupplyPage';

jest.mock('../features/participant-support/MyParticipantTickets', () => () => null);
const scope = {companyId:2, requestId:7, supplierId:8, offerId:9};
const invoice = {...scope, id:10, invoiceNumber:'П-1', supplierName:'Тестовый завод', projectName:'Объект',
  status:'Утверждён', amount:1000};
const item = {materialName:'Кабель', unit:'м', quantity:100};
const offer = {...scope, id:9, status:'Утверждено'};
const membership = {companyId:2, role:'снабженец', active:true};
const context = {mode:'company', selectedCompanyId:2, selectedCompany:membership, companies:[membership]};
const projects = [1,2,3].map(id => ({id, companyId:2, name:'Точка '+id, address:'Адрес '+id}));
const props = {
  C:{}, badge:()=>({}), user:{id:12, role:'снабженец'}, supplyTab:'invoices', showPreview:jest.fn(),
  companyContext:context, expandedProject:'sup-Объект', matchSearch:()=>true, listSearch:'', setListSearch:jest.fn(),
  suppliers:[], supplierInvoices:[invoice], supplyRequests:[{id:7, companyId:2, items:[item]}],
  supplierOffers:[offer], supplyDeliveries:[], projects,
};
const summary = 'Распределить по адресам';
const open = () => fireEvent.click(screen.getByText(summary));
const change = (field, value) => fireEvent.change(field,{target:{value}});
const print = () => screen.getByRole('button',{name:'Печать плана'});
function fill(index, quantity) {
  if (index>1) fireEvent.click(screen.getByRole('button',{name:'Добавить адрес'}));
  const stop = within(screen.getByRole('group',{name:'Доставка '+index}));
  change(stop.getByLabelText('Объект'),String(index));
  change(stop.getByLabelText(/Кабель/),quantity);
  return stop;
}
beforeEach(() => props.showPreview.mockClear());

it('plans 60 + 30 + 10 on one invoice and prints twice without a write', () => {
  const original = global.fetch;
  global.fetch = jest.fn();
  try {
    render(<SupplyPage {...props}/>);
    open();
    fill(1,'60');
    expect(screen.getByText(/Осталось 40/)).toBeVisible();
    expect(print()).toBeDisabled();
    const second = fill(2,'30');
    expect(second.getByRole('option',{name:/Точка 1/})).toBeDisabled();
    const third = fill(3,'11');
    expect(screen.getByText(/Превышение 1/)).toBeVisible();
    expect(print()).toBeDisabled();
    change(third.getByLabelText(/Кабель/),'10');
    expect(print()).toBeEnabled();
    fireEvent.click(print());
    fireEvent.click(print());
    expect(props.showPreview.mock.calls[1]).toEqual(props.showPreview.mock.calls[0]);
    const [html,title] = props.showPreview.mock.calls[0];
    expect(title).toBe('План прямой доставки');
    expect(html.match(/Счёт № П-1/g)).toHaveLength(1);
    expect(html).toMatch(/Адрес 1.*>60<.*Адрес 2.*>30<.*Адрес 3.*>10<.*Кабель · м — 100/);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.getAllByText('Тестовый завод · № П-1')).toHaveLength(1);
  } finally { global.fetch = original; }
});

it('balances each awarded line separately and escapes a manually confirmed address', () => {
  const awarded = [{...item, quantity:0.3}, {materialName:'Короб',unit:'шт',quantity:2}];
  render(<SupplyPage {...props} supplierOffers={[{...offer,awardedItemsJson:JSON.stringify(awarded)}]}/>);
  open();
  const first = fill(1,'0,1');
  const second = fill(2,'0.2');
  expect(print()).toBeDisabled();
  change(second.getByLabelText(/Короб/),'2');
  expect(print()).toBeEnabled();
  change(first.getByLabelText('Адрес доставки'),'  ');
  expect(print()).toBeDisabled();
  change(first.getByLabelText('Адрес доставки'),'Площадка <А> & Б');
  fireEvent.click(print());
  expect(props.showPreview.mock.calls[0][0]).toContain('Площадка &lt;А&gt; &amp; Б');
  expect(props.showPreview.mock.calls[0][0]).not.toContain('Адрес 1');
  fireEvent.click(second.getByText('Убрать адрес'));
  expect(print()).toBeDisabled();
  expect(screen.getByText(/Осталось 0,2/)).toBeVisible();
});

it('rejects invalid values and stale, archived or foreign destinations', () => {
  const {rerender} = render(<SupplyPage {...props} projects={[...projects,
    {id:4,name:'Архивный',archived:true,companyId:2}, {id:5,name:'Чужой',companyId:9}]}/>);
  open();
  expect(screen.queryByText(/Архивный|Чужой/)).toBeNull();
  const first = fill(1,'100');
  for (const bad of ['-100','1e2','100,00001','0','100.1']) {
    change(first.getByLabelText(/Кабель/),bad);
    expect(print()).toBeDisabled();
  }
  change(first.getByLabelText(/Кабель/),'100');
  expect(print()).toBeEnabled();
  rerender(<SupplyPage {...props} projects={projects.slice(1)}/>);
  expect(print()).toBeDisabled();
  expect(screen.queryByDisplayValue('Адрес 1')).toBeNull();
  rerender(<SupplyPage {...props} companyContext={{...context,selectedCompanyId:9}}/>);
  expect(screen.queryByText(summary)).toBeNull();
});

it.each([
  {supplyDeliveries:[{...scope,id:22}]},
  {supplierInvoices:[{...invoice,warehouseInvoiceId:21}]},
  {supplierInvoices:[{...invoice,deliveryId:21}]},
  {supplierInvoices:[invoice,{...invoice,id:11,projectName:'Скрыт'}]},
  {supplierOffers:[{...offer,awardedItemsJson:'invalid'}]},
  {supplierOffers:[{...offer,supplierId:77}]},
  {supplierOffers:[{...offer,status:'Отклонено'}]},
  {companyContext:{...context,readOnly:true}},
  {companyContext:{...context,companies:[{...membership,role:'бухгалтер'}]}},
])('does not offer a plan without a unique eligible order and active role %#', overrides => {
  render(<SupplyPage {...props} {...overrides}/>);
  expect(screen.queryByText(summary)).toBeNull();
});
