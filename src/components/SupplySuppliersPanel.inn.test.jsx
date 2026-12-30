import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react';
import SupplySuppliersPanel from './SupplySuppliersPanel';
import {matchSearchFields as matchSearch} from '../utils/appRuntimeUtils';

jest.mock('./DocumentRecognitionPanel', () => () => null);
jest.mock('../features/supply/SupplierCardDetails', () => ({supplier}) => <div data-testid="opened-supplier">{supplier.id}:{supplier.companyId}</div>);

const primary = {id:12,companyId:2,companySupplierLinkId:21,name:'Основной',phone:'',category:'Прочее',relationshipVersion:2};
const source = {id:4,companyId:2,companySupplierLinkId:20,name:'Из накладной',phone:'',category:'Прочее',relationshipVersion:1};
const merged = [source, primary].map(row=>({...row,canonicalSupplierId:12,relatedSupplierIds:[4,12]}));
const props = () => ({C:{},card:{},inp:{},btnO:{},btnG:{},btnB:{},btnGr:{},btnR:{},
  user:{role:'директор'},companyId:2,suppliers:[source,primary],supplierCategories:['Прочее'],
  showForm:false,setShowForm:jest.fn(),editingItem:null,setEditingItem:jest.fn(),newSupplier:{},setNewSupplier:jest.fn(),
  saveSupplier:jest.fn(),deleteSupplier:jest.fn(),listSearch:'',setListSearch:jest.fn(),matchSearch:()=>true,
  setSupplierInviteForm:jest.fn(),setGeneratedInviteLink:jest.fn(),setShowSupplierInviteModal:jest.fn(),loadAll:jest.fn()});


const alpha = {...primary, name:'Альфа', inn:'1234567890'};
const beta = {...source, name:'Бета', inn:'987654321012'};
const foreign = {...alpha, id:81, companyId:3, name:'Другая компания', inn:'1111222233'};
const inputs = {name:'Новый поставщик', inn: '12345 67890', category:'Прочее'};

test.each(['1234567890','12345 67890','123456'])('registry finds a supplier by INN %s, not an unrelated row', listSearch => {
  render(<SupplySuppliersPanel {...props()} suppliers={[alpha,beta,foreign]} listSearch={listSearch} matchSearch={matchSearch}/>);
  expect(screen.getByText('Альфа')).toBeInTheDocument();
  expect(screen.getByText('ИНН: 1234567890')).toBeInTheDocument();
  expect(screen.queryByText('Бета')).not.toBeInTheDocument();
  expect(screen.queryByText('Другая компания')).not.toBeInTheDocument();
});

test('12-digit INN search preserves normal name search', () => {
  const p={...props(), suppliers:[alpha,beta],matchSearch};
  const {rerender}=render(<SupplySuppliersPanel {...p} listSearch="987654321012"/>);
  expect(screen.getByText('Бета')).toBeInTheDocument();
  expect(screen.queryByText('Альфа')).not.toBeInTheDocument();
  rerender(<SupplySuppliersPanel {...p} listSearch="Альфа"/>);
  expect(screen.getByText('Альфа')).toBeInTheDocument();
  expect(screen.queryByText('Бета')).not.toBeInTheDocument();
});

test('manual draft shows exact existing card before save, opens it without clearing draft or writing', () => {
  const p={...props(), suppliers:[alpha,beta,foreign],matchSearch,showForm:true,newSupplier:inputs};
  function Wrapper(){
    const [listSearch,setListSearch]=React.useState('does not match');
    return <SupplySuppliersPanel {...p} listSearch={listSearch} setListSearch={setListSearch}/>;
  }
  render(<Wrapper/>);
  expect(screen.getByRole('status')).toHaveTextContent('В реестре уже есть поставщик с ИНН 1234567890');
  expect(screen.queryByText('Альфа')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Показать карточку: Альфа'}));
  expect(screen.getByTestId('opened-supplier')).toHaveTextContent('12:2');
  expect(screen.getByPlaceholderText('Название *')).toHaveValue('Новый поставщик');
  expect(screen.getByPlaceholderText('ИНН (10 или 12 цифр) *')).toHaveValue('12345 67890');
  expect(p.setNewSupplier).not.toHaveBeenCalled();
  expect(p.setShowForm).not.toHaveBeenCalled();
  expect(p.saveSupplier).not.toHaveBeenCalled();
});

test.each(['123456','abc1234567890','1111222233',''])('no duplicate disclosure for incomplete, invalid or foreign-company INN %s', inn => {
  render(<SupplySuppliersPanel {...props()} suppliers={[alpha,beta,foreign]} showForm newSupplier={{...inputs,inn}}/>);
  expect(screen.queryByText(/В реестре уже есть поставщик с ИНН/)).not.toBeInTheDocument();
});

test('editing existing card does not warn about itself', () => {
  render(<SupplySuppliersPanel {...props()} suppliers={[alpha,beta]} showForm editingItem={alpha} newSupplier={alpha}/>);
  expect(screen.queryByText(/В реестре уже есть поставщик с ИНН/)).not.toBeInTheDocument();
});

test('lookup follows a linked historical row to the canonical card even if canonical INN is empty', () => {
  const [history,canonical]=merged;
  const p=props();
  render(<SupplySuppliersPanel {...p} suppliers={[{...history,inn:'1234567890'},{...canonical,inn:''}]}
    showForm newSupplier={inputs} listSearch="1234567890" matchSearch={matchSearch}/>);
  expect(screen.getByText('Основной')).toBeInTheDocument();
  expect(screen.queryByText('Из накладной',{selector:'b'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Показать карточку: Основной'}));
  expect(screen.getByTestId('opened-supplier')).toHaveTextContent('12:2');
});

test('company switch drops an existing match from the cached prior company', () => {
  const p={...props(), suppliers:[alpha,beta], showForm:true,newSupplier:inputs};
  const {rerender}=render(<SupplySuppliersPanel {...p}/>);
  expect(screen.getByRole('button',{name:'Показать карточку: Альфа'})).toBeInTheDocument();
  rerender(<SupplySuppliersPanel {...p} companyId={3}/>);
  expect(screen.queryByText(/В реестре уже есть поставщик с ИНН/)).not.toBeInTheDocument();
});
