import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import * as XLSX from 'xlsx';
import AccountingPaymentsPanel from './AccountingPaymentsPanel';

jest.mock('xlsx', () => ({...jest.requireActual('xlsx'), writeFile:jest.fn()}));

const act = {id:7, companyId:2, projectId:10, project:'Цех', masterName:'Мастер',
  periodEnd:'2026-12-01', totalAmount:80000, remainingAmount:80000, paidAmount:0};
function payments(interimActs) {
  return <AccountingPaymentsPanel C={{}} card={{}} inp={{}} btnO={{}} btnG={{}}
    matchSearch={()=>true} listSearch="" setListSearch={()=>{}} toNum={Number} user={{}}
    projects={[{id:10,companyId:2,name:'Цех'}]}
    companyContext={{companies:[{companyId:2,companyName:'Строй А'}]}}
    projectPaymentInAmount={row=>row.amount} interimActs={interimActs}/>;
}

const debt = () => screen.queryByText(/Долг по актам мастерам/);

test('FIN-06: a plan, a reviewed act and its scan do not create payable debt before signature', () => {
  const view = render(payments([]));
  for (const fields of [{status:'Черновик'},{status:'Новый',scanUrl:'test.pdf'},
    {status:'На проверке'},{status:'Проверен'}]) {
    view.rerender(payments([{...act,...fields}]));
    expect(debt()).toBeNull();
    expect(screen.getByText('Скачать Excel')).toBeDisabled();
  }
  view.rerender(payments([{...act,status:'Подписан'}]));
  expect(debt().parentElement).toHaveTextContent('80 000,00 ₽');
  expect(screen.getByText('Скачать Excel')).toBeEnabled();
  view.rerender(payments([{...act,status:'Частично оплачен',paidAmount:30000,remainingAmount:50000}]));
  expect(debt().parentElement).toHaveTextContent('50 000,00 ₽');
  view.rerender(payments([{...act,status:'Оплачен',paidAmount:80000,remainingAmount:0}]));
  expect(debt()).toBeNull();
});

test('FIN-06: exported act debt agrees with the panel after advance, retention and partial payment', async () => {
  const signed = {...act,status:'Подписан',paidAmount:20000,advanceAmount:10000,
    retentionAmount:5000,toolDeductionAmount:1000,remainingAmount:undefined};
  render(payments([signed,{...act,id:8,status:'Новый'},{...act,id:9,status:'Проверен'},
    {...act,id:10,status:'Аннулирован'},{...act,id:11,status:'Подписан',sourceType:'daily_work'}]));
  expect(debt().parentElement).toHaveTextContent('44 000,00 ₽');
  fireEvent.click(screen.getByText('Скачать Excel'));
  await waitFor(()=>expect(XLSX.writeFile).toHaveBeenCalledTimes(1));
  const workbook = XLSX.writeFile.mock.calls[0][0];
  const bytes = XLSX.write(workbook,{type:'array',bookType:'xlsx'});
  const sheet = XLSX.read(bytes,{type:'array'}).Sheets['Платежи'];
  const [columns,...rows] = XLSX.utils.sheet_to_json(sheet,{header:1});
  expect(rows).toHaveLength(1);
  expect(rows[0][columns.indexOf('Номер записи')]).toBe(7);
  expect(rows[0][columns.indexOf('Долг, ₽')]).toBe(44000);
});
