import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import SupplySuppliersPanel from './SupplySuppliersPanel';
import {matchSearchFields as matchSearch} from '../utils/appRuntimeUtils';

jest.mock('./DocumentRecognitionPanel', () => () => null);

const supplier = {id:12,companyId:2,companySupplierLinkId:21,name:'Основной',category:'Прочее'};
const receipts = Array.from({length:17}, (_, i) => ({
  companyId:2, supplierId:12, id:i+1, number:'Н-'+String(i+1).padStart(2,'0'),
  date:'2026-10-'+String(i+1).padStart(2,'0'), totalWithVat:135,
}));
const panel = (invoices = receipts, listSearch = '', role = 'директор') => (
  <SupplySuppliersPanel C={{}} card={{}} inp={{}} btnG={{}} btnO={{}} user={{role}}
    companyId={2} suppliers={[supplier]} supplierCategories={['Прочее']} newSupplier={{}}
    invoices={invoices} listSearch={listSearch} matchSearch={matchSearch} setListSearch={jest.fn()}/>
);
const toggle = () => fireEvent.click(screen.getByText('Основной'));
const older = () => screen.getByRole('button',{name:'Ранее'});
const newer = () => screen.getByRole('button',{name:'Новее'});
const titles = () => screen.getAllByText(/^Складская накладная · №/).map(el => el.textContent.split('№ ')[1]);

test('вся история доступна по восемь записей без повтора и изменения итога', () => {
  render(panel());
  toggle();
  expect(newer()).toBeDisabled();
  expect(screen.getByText('1–8 из 17')).toBeInTheDocument();
  const seen = titles();
  fireEvent.click(older());
  seen.push(...titles());
  fireEvent.click(older());
  expect(older()).toBeDisabled();
  expect(screen.getByText('17 из 17')).toBeInTheDocument();
  expect([...seen,...titles()]).toEqual([...receipts].reverse().map(doc => doc.number));
  expect(screen.getByText('2 295,00 ₽')).toBeInTheDocument();
  fireEvent.click(newer());
  expect(screen.getByText('9–16 из 17')).toBeInTheDocument();
  toggle();
  toggle();
  expect(newer()).toBeDisabled();
});

test('поиск номера открывает нужную страницу, после обновления пустой страницы нет', () => {
  const {rerender} = render(panel(receipts,'н-01'));
  toggle();
  expect(titles()).toEqual(['Н-01']);
  rerender(panel(receipts,'Н-09'));
  expect(titles()).toContain('Н-09');
  rerender(panel(receipts.slice(0,8)));
  expect(titles()).toHaveLength(8);
  expect(screen.queryByRole('button',{name:'Ранее'})).toBeNull();
});

test.each(['кладовщик','прораб'])('на старых страницах нет чужих накладных и сумм, роль %s', role => {
  render(panel([...receipts,{...receipts[0],id:100,companyId:3,number:'ЧУЖАЯ'}],'',role));
  toggle();
  fireEvent.click(older());
  fireEvent.click(older());
  expect(titles()).toEqual(['Н-01']);
  expect(document.body).not.toHaveTextContent(/ЧУЖАЯ|₽/);
});
