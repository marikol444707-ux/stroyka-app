import React from 'react';
import {render, screen} from '@testing-library/react';
import {OffersBlock} from './SupplyRequestsListParts';
import SuppliersPage from '../SuppliersPage';

const request = {id:31,companyId:4,materialName:'Кабель',project:'Тест'};
const offer = {id:72,companyId:4,requestId:31,status:'Получено',supplierName:'Поставщик',
  paymentTerms:'Постоплата',validUntil:'2028-02-29',pricePerUnit:100};
const props = {
  C:{}, badge:()=>({}), API:'/api', user:{id:7,role:'директор'}, request,
  supplierOffers:[offer],suppliers:[],compareResultByReq:{},parseOfferItems:()=>[],
};

it('shows the same validity date in the request and supplier offers list',()=>{
  const {unmount}=render(<OffersBlock {...props}/>);
  expect(screen.getByText(/Постоплата · с НДС · до 29\.02\.2028/)).toBeVisible();
  unmount();
  render(<SuppliersPage {...props} suppliersTab="offers" newRequest={{}} supplyRequests={[request]}
    parseSupplyItems={row=>[row]} renderSupplyRequestOrigin={()=>null}/>);
  expect(screen.getByText(/Постоплата · с НДС · до 29\.02\.2028/)).toBeVisible();
});

it('leaves the deadline out for a quote without a date',()=>{
  render(<OffersBlock {...props} supplierOffers={[{...offer,validUntil:null}]}/>);
  expect(screen.getByText(/Постоплата/)).toHaveTextContent(/с НДС$/);
});

it.each(['прораб','кладовщик','стройконтроль','технадзор'])('keeps terms and deadline hidden for %s',role=>{
  render(<OffersBlock {...props} user={{id:9,role}}/>);
  expect(screen.getByRole('group',{name:'КП №72'})).toBeVisible();
  expect(screen.queryByText(/Постоплата|2028/)).not.toBeInTheDocument();
});
