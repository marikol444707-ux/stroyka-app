import React from 'react';
import { fireEvent,render,screen } from '@testing-library/react';
import M2DraftPanel from './M2DraftPanel';

const project={companyId:2,id:7,name:'Школа'};
const projects=[project,{companyId:3,id:8,name:'Школа'}];
const supplier={id:10,companyId:2,name:'Поставка'};
const staff=[{id:20,companyId:2,name:'Сотрудник'},{id:21,companyId:3,name:'Чужой сотрудник'}];
const invoice={id:5,companyId:2,projectId:7,supplierId:10,number:'Свой',
  items:[{name:'Кирпич',unit:'шт',quantity:6,documentQuantity:8,documentUnit:'упак',price:999}]};
const invoices=[invoice,{...invoice,id:6,companyId:3,number:'Чужой'},
  {...invoice,id:7,projectId:8,number:'Другой объект'},
  {...invoice,id:8,supplierId:11,number:'Другой поставщик'},
  {...invoice,id:9,companyId:undefined,number:'Без компании'},
  {...invoice,id:10,location:'Основной склад',number:'Основной склад'},
  {...invoice,id:11,status:'Аннулирована',number:'Отменён'},
  {...invoice,id:12,number:'Без строк',items:[]}];
const props={project,projects,suppliers:[supplier,{id:11,companyId:2,name:'Второй'},{id:12,companyId:3,name:'Чужой поставщик'}],
  staff,invoices,C:{},card:{},button:{},onClose:jest.fn()};
const change=(label,value)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
const selectParties=()=>{
  change('Поставщик М-2','10');
  change('Сотрудник М-2','20');
  change('Паспорт получателя М-2','0000 000000');
};

test('source and recipient are explicitly scoped, rows are editable and only quantities go to preview',()=>{
  const preview=jest.fn();
  render(<M2DraftPanel {...props} onPreview={preview}/>);
  const button=screen.getByRole('button',{name:'Предпросмотр М-2'});
  expect(button).toBeDisabled();
  expect(screen.queryByRole('option',{name:/Чужой сотрудник/})).not.toBeInTheDocument();
  expect(screen.queryByRole('option',{name:/Чужой поставщик/})).not.toBeInTheDocument();
  selectParties();
  expect(screen.getAllByRole('option',{name:/Накладная склада/}).map(x=>x.textContent)).toEqual(['Накладная склада № Свой · без даты']);
  change('Источник материалов М-2','Накладная склада:5');
  expect(screen.getByLabelText('Наименование 1')).toHaveValue('Кирпич');
  expect(screen.getByLabelText('Количество 1')).toHaveValue('6');
  change('Количество 1','3,5');
  fireEvent.click(button);
  expect(preview).toHaveBeenCalledWith(supplier,[{name:'Кирпич',unit:'шт',quantity:'3.5',qtyText:'три целых пять десятых'}],
    'Школа','Сотрудник','0000 000000');
});

test('manual draft requires a finite positive quantity and supports multiple rows',()=>{
  const preview=jest.fn();
  render(<M2DraftPanel {...props} onPreview={preview}/>);
  selectParties();
  change('Наименование 1','Цемент');
  change('Ед. изм. 1','меш');
  const button=screen.getByRole('button',{name:'Предпросмотр М-2'});
  for(const qty of ['0','-1','1e9','Infinity','']) {
    change('Количество 1',qty);
    expect(button).toBeDisabled();
  }
  change('Количество 1','2');
  fireEvent.click(screen.getByRole('button',{name:'Добавить материал'}));
  change('Наименование 2','Песок');
  change('Ед. изм. 2','т');
  change('Количество 2','1,25');
  change('Количество прописью 2','Одна целая двадцать пять сотых');
  fireEvent.click(button);
  expect(preview.mock.calls[0][1]).toEqual([
    {name:'Цемент',unit:'меш',quantity:'2',qtyText:'два'},
    {name:'Песок',unit:'т',quantity:'1.25',qtyText:'Одна целая двадцать пять сотых'},
  ]);
});

test('supplier change clears copied lines and a disappearing source blocks preview',()=>{
  const preview=jest.fn();
  const view=render(<M2DraftPanel {...props} onPreview={preview}/>);
  selectParties();
  change('Источник материалов М-2','Накладная склада:5');
  view.rerender(<M2DraftPanel {...props} invoices={[]} onPreview={preview}/>);
  expect(screen.getByRole('alert')).toHaveTextContent('Источник больше недоступен');
  expect(screen.getByRole('button',{name:'Предпросмотр М-2'})).toBeDisabled();
  change('Поставщик М-2','11');
  expect(screen.getByLabelText('Наименование 1')).toHaveValue('');
  expect(preview).not.toHaveBeenCalled();
});


test('supplier invoice copies actual receipt rows, preserving normalized quantity and unit',()=>{
  const preview=jest.fn();
  const supplierInvoices=[{id:30,companyId:2,supplierId:10,projectName:'Школа',invoiceNumber:'С-30',
    warehouseInvoiceItems:[{name:'Цемент',quantity:500,unit:'кг',documentQuantity:20,documentUnit:'меш'}]},
    {id:31,companyId:3,supplierId:10,projectName:'Школа',invoiceNumber:'Чужой',warehouseInvoiceItems:[{name:'Чужой'}]}];
  render(<M2DraftPanel {...props} supplierInvoices={supplierInvoices} onPreview={preview}/>);
  selectParties();
  expect(screen.getAllByRole('option',{name:/Счёт поставщика/}).map(x=>x.textContent)).toEqual(['Счёт поставщика № С-30 · без даты']);
  change('Источник материалов М-2','Счёт поставщика:30');
  expect(screen.getByLabelText('Количество 1')).toHaveValue('500');
  expect(screen.getByLabelText('Ед. изм. 1')).toHaveValue('кг');
  fireEvent.click(screen.getByRole('button',{name:'Предпросмотр М-2'}));
  expect(preview.mock.calls[0][1]).toEqual([{name:'Цемент',unit:'кг',quantity:'500',qtyText:'пятьсот'}]);
});
