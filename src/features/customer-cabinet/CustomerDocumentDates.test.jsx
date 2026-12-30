import React from 'react';
import {render, screen} from '@testing-library/react';
import {CompanyTimeZone} from '../../utils/moscowTime';
import CustomerDocuments from './CustomerDocuments';
import CustomerHiddenActs from './CustomerHiddenActs';
import CustomerPayments from './CustomerPayments';

const ready = {scope:'1:2:3:',status:'ready'};
const props = {project:{id:3,companyId:2},user:{id:1},C:{},card:{},
  loadState:{documents:ready,letters:ready,hiddenActs:ready}};
const row = {id:4,projectId:3,companyId:2,side:'customer'};

test('заказчик видит даты только доступных документов и писем своего объекта', () => {
  render(<CustomerDocuments {...props}
    documents={[{...row,docType:'Договор',docDate:'2028-02-29',signStatus:'Подписан'},
      {...row,id:5,projectId:9,docDate:'2028-02-28',number:'Чужой'},
      {...row,id:6,docType:'Акт КС-2',docDate:'2028-02-27',number:'Черновик'}]}
    letters={[{...row,subject:'Письмо',direction:'outgoing',letterDate:'2027-01-01'}]}/>);
  expect(screen.getByText('29.02.2028 · Подписан')).toBeVisible();
  expect(screen.getByText('От компании · 01.01.2027')).toBeVisible();
  expect(screen.queryByText(/Чужой|Черновик|27\.02|28\.02/)).toBeNull();
});

test('день работ не сдвигается, время подтверждения акта учитывает часовой пояс компании', () => {
  render(<CompanyTimeZone.Provider value="Asia/Yekaterinburg">
    <CustomerHiddenActs {...props} rows={[{...row,quantity:4,unit:'м',workDate:'2026-12-31',
      signedCustomer:'Заказчик',signedCustomerAt:'2026-12-31T20:30:00Z'}]}/>
  </CompanyTimeZone.Provider>);
  expect(screen.getByText(/м · 31\.12\.2026/)).toBeVisible();
  expect(screen.getByText(/Заказчик · 01\.01\.2027, 01:30 Asia\/Yekaterinburg/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'Подтвердить акт'})).toBeNull();
});

test('дата платежа необязательна, копейки сохранены', () => {
  render(<CustomerPayments C={{}} payments={[{id:1,date:'2026-12-31',amount:10.11},{id:2,amount:10.12}]}/>);
  expect(screen.getByText('31.12.2026')).toBeVisible();
  expect(screen.getByText('без даты')).toBeVisible();
  expect(screen.getByText('20,23 ₽')).toBeVisible();
  expect(screen.queryByText(/undefined|null/)).toBeNull();
});
